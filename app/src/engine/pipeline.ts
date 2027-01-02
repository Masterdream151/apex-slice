/** pipeline.ts: runs all stages in order and reports progress. Free of DOM and worker APIs, so it also runs in Node. */
import { areaOf, boxOf, hashPaths, inter, Paths, SCALE, U, union } from './geom';
import { generate, GenOutput, LayerEvent, limitsOf, Tune } from './generate';
import { MeshStats } from './mesh';
import { parseGcode, Preview } from './parse';
import { LayerGrid, layerGrid } from './heights';
import { coarse, computeSkins, computeWalls, meshOf, moveObject, ObjectInput, Skin, skinInputs, sliceObject, SlicedObject, wallJobs } from './regions';
import { AnyRound, skinRound, wallRound } from './share';
import type { WallSet } from './walls';
import { Filament, Printer, Process } from './settings';
import { buildSupports, SupportLayer } from './supports';

export interface SliceJob {
  objects: ObjectInput[];
  printer: Printer; filaments: Filament[]; process: Process;
  thumbnails?: { w: number; h: number; png: string }[];
  events?: LayerEvent[]; tune?: Tune[];
  /** layer heights drawn by hand, see heights.ts */
  heights?: number[] | null;
  stamp: string;
}
export interface SliceReport {
  layers: number;
  warnings: string[];
  meshes: { name: string; stats: MeshStats }[];
  tower: GenOutput['tower'];
  ms: Record<string, number>;
}
export interface SliceOutput { gcode: Uint8Array; preview: Preview; report: SliceReport }
export type Progress = (stage: string, fraction: number) => void;

/** Share of the progress bar each stage gets, measured on typical prints. */
const STAGES = { mesh: 0.05, slice: 0.08, walls: 0.3, skins: 0.07, supports: 0.12, gcode: 0.3, parse: 0.08 } as const;

/** Slice in this thread alone. */
export function runSlice(job: SliceJob, progress: Progress): SliceOutput {
  const g = slicing(job, progress, false);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
/** Slice with help: `share` does a round of work on all threads there are and resolves with the results in order. */
export async function runSliceShared(job: SliceJob, progress: Progress, share: (r: AnyRound, at: (f: number) => void) => Promise<unknown[]>): Promise<SliceOutput> {
  const g = slicing(job, progress, true);
  let got: unknown[] | undefined;
  for (;;) { const r = g.next(got as never); if (r.done) return r.value; got = await share(r.value.round, r.value.at); }
}
interface Ask { round: AnyRound; at: (f: number) => void }
function* slicing(job: SliceJob, progress: Progress, shared: boolean): Generator<Ask, SliceOutput, unknown[]> {
  const { printer: M, filaments: F } = job;
  // A vase is a single wall: everything that would interrupt it is switched off.
  const P: Process = job.process.vase ? { ...job.process, wallCount: 1, topLayers: 0, infillDensity: 0, support: false, interfaceShells: false, ironing: 'off', fuzzy: 'off', adaptive: false } : job.process;
  const ms: Record<string, number> = {};
  let done = 0, t0 = now();
  const stage = (label: string, key: keyof typeof STAGES) => {
    progress(label, done);
    return {
      at: (f: number): void => progress(label, done + STAGES[key] * Math.max(0, Math.min(1, f))),
      end: (): void => { done += STAGES[key]; const t = now(); ms[key] = Math.round(t - t0); t0 = t; },
    };
  };

  // Clones differ only by an XY shift, so each distinct shape is computed once and copied.
  const plate = job.objects;
  if (P.vase) job = { ...job, objects: plate.map((o) => ({ ...o, bands: undefined, parts: o.parts.map((q) => ({ ...q, own: undefined, marks: undefined })) })) };
  const src = job.objects.map((o, i) => job.objects.findIndex((q, j) => j <= i && sameShape(q, o)));
  const uniq = job.objects.filter((_, i) => src[i] === i);

  const s1 = stage('Repairing and indexing meshes', 'mesh');
  const parts = uniq.reduce((a, o) => a + o.parts.length, 0);
  let k = 0;
  const meshes = uniq.map((o) => o.parts.map((p) => { const m = meshOf(p); s1.at(++k / parts); return m; }));
  let maxZ = 0;
  for (const m of meshes.flat()) for (let i = 2; i < m.verts.length; i += 3) if (m.verts[i] > maxZ) maxZ = m.verts[i];
  s1.end();
  const grid: LayerGrid = layerGrid(maxZ, P, meshes.flat(), job.objects.flatMap((o) => o.bands ?? []), P.vase ? null : job.heights);
  if (!grid.count) throw new Error('Nothing to slice: the model is thinner than half a layer.');

  const s2 = stage('Cutting layers', 'slice');
  const first: SlicedObject[] = uniq.map((o, i) => sliceObject(o, meshes[i], grid, P, (f) => s2.at((i + f) / uniq.length)));
  s2.end();
  if (!first.some((o) => o.layers.some((l) => l.outline.length))) throw new Error('No printable cross-sections found in this model.');

  const s3 = stage('Laying walls', 'walls');
  if (shared) {
    const jobs = first.map((o) => wallJobs(o, P, M.nozzle, grid)), made = (yield { round: wallRound(jobs.flat()) as AnyRound, at: s3.at }) as WallSet[];
    let k = 0;
    first.forEach((o) => computeWalls(o, P, M.nozzle, grid, () => undefined, () => made[k++]));
  } else first.forEach((o, i) => computeWalls(o, P, M.nozzle, grid, (f) => s3.at((i + f) / first.length)));
  s3.end();

  const s4 = stage('Finding top and bottom skins', 'skins');
  if (shared) for (const [i, o] of first.entries()) {
    const { islands, inputs } = skinInputs(o, P, grid), made = (yield { round: skinRound(inputs, o.sets, P, [U(M.bedX / 2), U(M.bedY / 2)]) as AnyRound, at: (f) => s4.at((i + f) / first.length) }) as Skin[];
    made.forEach((m, k) => Object.assign(islands[k], m));
  } else first.forEach((o, i) => computeSkins(o, P, grid, (f) => s4.at((i + f) / first.length)));
  s4.end();
  const objs: SlicedObject[] = job.objects.map((o, i) => {
    const base = first[uniq.indexOf(job.objects[src[i]])];
    if (src[i] === i) return base;
    const a = job.objects[src[i]].parts[0].matrix, b = o.parts[0].matrix;
    return { ...moveObject(base, U(b[12] - a[12]), U(b[13] - a[13])), id: o.id, name: o.name };
  });

  const s5 = stage('Growing supports', 'supports');
  let supports: SupportLayer[][] = objs.map(() => []);
  const wanted = objs.some((o) => o.sets.some((s) => s.support) || o.add?.some((a) => a.length));
  if (wanted) {
    const all: Paths[] = Array.from({ length: grid.count }, (_, i) => {
      const ls = objs.map((o) => o.layers[i].outline).filter((l) => l.length);
      return ls.length > 1 ? coarse(union(ls.flat())) : ls.length ? coarse(ls[0]) : [];
    });
    supports = objs.map((o, i) => buildSupports(o, all, grid, P, (f) => s5.at((i + f) / objs.length)));
  }
  s5.end();

  const s6 = stage('Writing G-code', 'gcode');
  const gen = generate({ objects: objs, supports, grid, printer: M, filaments: F, process: P, thumbnails: job.thumbnails, events: job.events, tune: job.tune, stamp: job.stamp, onProgress: s6.at });
  // Totals are appended in the PrusaSlicer dialect, which Klipper front-ends know how to read.
  const enc = new TextEncoder();
  const pieces = gen.chunks.map((c) => enc.encode(c));
  s6.end();

  const s7 = stage('Building preview from G-code', 'parse');
  const body = concat(pieces);
  const preview = parseGcode(body, { limits: limitsOf(M), diameters: F.map((f) => f.diameter), toolChangeTime: M.toolChangeTime, accel: P.accelFirst, onProgress: s7.at });
  const gcode = concat([body, enc.encode(summary(preview, F))]);
  preview.lineStart = extendLines(preview.lineStart, gcode, body.length);
  s7.end();
  progress('Done', 1);

  const warnings: string[] = [];
  const stats = objs.flatMap((o) => o.stats);
  const holes = stats.reduce((a, s) => a + s.openEdges, 0);
  if (holes) warnings.push(`Mesh has ${holes} open edges; gaps were closed automatically. Check the preview for missing surfaces.`);
  const flipped = stats.reduce((a, s) => a + (s.flippedTriangles && s.flippedTriangles < s.triangles ? s.flippedTriangles : 0), 0);
  if (flipped) warnings.push(`${flipped} inside-out triangles were turned around.`);
  for (const o of objs) {
    const z = o.layers.findIndex((l) => l.outline.length);
    if (z > 0 && !wanted) warnings.push(`${o.name} starts ${(grid.top[z] - grid.height[z]).toFixed(1)} mm above the bed with nothing under it. Drop it to the bed or turn supports on.`);
  }
  if (gen.broken) warnings.push(`Vase mode needs one closed outline per layer. ${gen.broken} layers have several and are printed with ordinary single walls.`);
  warnings.push(...overlaps(objs));
  const top = grid.top[grid.count - 1];
  if (top > M.bedZ) warnings.push(`Print is ${top.toFixed(1)} mm tall but the printer only reaches ${M.bedZ} mm.`);
  const b = preview.stats.bounds;
  if (b[0] < -0.01 || b[1] < -0.01 || b[3] > M.bedX + 0.01 || b[4] > M.bedY + 0.01) warnings.push('Some toolpaths leave the print bed. Move the parts, or shrink the skirt or brim.');
  if (wanted && !supports.some((s) => s.some((l) => l.base.length || l.iface.length))) warnings.push(P.support ? 'Supports are on, but no overhang exceeds the threshold angle.' : 'No support was needed: the painted surfaces do not hang over anything.');
  return {
    gcode, preview,
    report: { layers: grid.count, warnings, meshes: job.objects.flatMap((o, i) => o.parts.map((p, j) => ({ name: p.name, stats: objs[i].stats[j] }))), tower: gen.tower, ms },
  };
}

/** Objects placed into each other would be printed twice in the same spot. Checks up to 24 layers per pair. */
function overlaps(objs: SlicedObject[]): string[] {
  const out: string[] = [];
  const n = objs[0]?.layers.length ?? 0, step = Math.max(1, Math.floor(n / 24));
  for (let a = 0; a < objs.length; a++) for (let b = a + 1; b < objs.length && out.length < 3; b++) {
    for (let i = 0; i < n; i += step) {
      const p = objs[a].layers[i].outline, q = objs[b].layers[i].outline;
      if (!p.length || !q.length) continue;
      const u = boxOf(p), v = boxOf(q);
      if (u.x1 <= v.x0 || v.x1 <= u.x0 || u.y1 <= v.y0 || v.y1 <= u.y0) continue;
      if (areaOf(inter(p, q)) / SCALE / SCALE > 0.05) { out.push(`${objs[a].name} and ${objs[b].name} overlap and would be printed into each other. Use Arrange.`); break; }
    }
  }
  return out;
}

/** Same triangles, same filaments, same rotation/scale/height: only the XY position may differ. */
function sameShape(a: ObjectInput, b: ObjectInput): boolean {
  if (a === b) return true;
  if (a.parts.length !== b.parts.length || JSON.stringify(a.bands ?? []) !== JSON.stringify(b.bands ?? [])) return false;
  const dx = b.parts[0].matrix[12] - a.parts[0].matrix[12], dy = b.parts[0].matrix[13] - a.parts[0].matrix[13];
  return a.parts.every((p, i) => {
    const q = b.parts[i];
    return p.positions === q.positions && p.slot === q.slot && p.paint === q.paint && p.marks === q.marks && JSON.stringify(p.own ?? {}) === JSON.stringify(q.own ?? {}) &&
      p.matrix.every((v, k) => Math.abs(v + (k === 12 ? dx : k === 13 ? dy : 0) - q.matrix[k]) < 1e-9);
  });
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
function concat(a: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const c of a) n += c.length;
  const out = new Uint8Array(n);
  n = 0;
  for (const c of a) { out.set(c, n); n += c.length; }
  return out;
}
/** Index the lines appended after the parsed body. */
function extendLines(a: Uint32Array, g: Uint8Array, from: number): Uint32Array {
  const more: number[] = [];
  for (let i = from; i < g.length; i++) if (g[i] === 10) more.push(i + 1);
  const out = new Uint32Array(a.length + more.length);
  out.set(a); out.set(more, a.length);
  return out;
}
export function filamentTotals(p: Preview, F: Filament[]): { mm: number; cm3: number; g: number; cost: number }[] {
  return p.stats.toolE.map((mm, t) => {
    const f = F[t] ?? F[0], cm3 = (mm * Math.PI * (f.diameter / 2) ** 2) / 1000, g = cm3 * f.density;
    return { mm, cm3, g, cost: (g / 1000) * f.cost };
  });
}
export function clock(s: number): string {
  s = Math.round(s);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return (d ? `${d}d ` : '') + (d || h ? `${h}h ` : '') + `${m}m ${s % 60}s`;
}
function summary(p: Preview, F: Filament[]): string {
  const t = filamentTotals(p, F), used = t.filter((q) => q.mm > 0), list = (f: (q: (typeof t)[0]) => number, d: number): string => (used.length ? used : t).map((q) => f(q).toFixed(d)).join(', ');
  const sum = (f: (q: (typeof t)[0]) => number): number => t.reduce((a, q) => a + f(q), 0);
  return [
    '', `; filament used [mm] = ${list((q) => q.mm, 2)}`, `; filament used [cm3] = ${list((q) => q.cm3, 2)}`, `; filament used [g] = ${list((q) => q.g, 2)}`,
    `; filament cost = ${list((q) => q.cost, 2)}`, `; total filament used [g] = ${sum((q) => q.g).toFixed(2)}`, `; total filament cost = ${sum((q) => q.cost).toFixed(2)}`,
    `; total toolchanges = ${p.stats.toolChanges}`, `; estimated printing time (normal mode) = ${clock(p.stats.time)}`, '',
  ].join('\n');
}
export { hashPaths };
