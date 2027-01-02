/**
 * regions.ts: from raw cross-sections to printable areas.
 *
 *   object layer ─┬─ outline                 union of every part, used for overhangs & skins
 *                 └─ region per filament ──── islands ──┬─ walls / thin beads
 *                                                      └─ interior ─┬─ top surface
 *                                                                   ├─ bottom surface / bridge
 *                                                                   ├─ internal solid
 *                                                                   └─ sparse
 */
import {
  areaOf, diff, ExPoly, flat, hashPaths, inter, offset, offset2, opening, Path, Paths, Pt, SCALE, simplifyAll, thicken, toExPolys, U, union,
} from './geom';
import { IndexedMesh, buildMesh, MeshStats } from './mesh';
import { sliceMesh } from './slice';
import { Process } from './settings';
import type { WallJob } from './share';
import { Writer } from './codec';
import { sparseFill, SparseOptions } from './infill';
import { buildWalls, WallBead, WallParams, WallSet } from './walls';

export interface PartInput {
  name: string;
  /** local-space triangle corners, 9 floats per triangle */
  positions: Float32Array;
  /** column-major 4×4 world transform */
  matrix: number[];
  /** filament slot, 0-based */
  slot: number;
  /** per-triangle override: 0 = part filament, n = slot n-1 */
  paint?: Uint8Array;
  /** settings of this part that differ from the plate's */
  own?: Own;
  /** painted triangles, local space: 1 = put support under it, 2 = keep support away, 3 = seam here, 4 = no seam here */
  marks?: Marks;
}
export interface Marks { positions: Float32Array; kinds: Uint8Array }
/** What one object or piece may set for itself. Layer heights are shared by the whole plate. */
export const OWN_KEYS = ['infillDensity', 'infillPattern', 'wallCount', 'topLayers', 'bottomLayers', 'support', 'ironing', 'fuzzy', 'flowRatio'] as const;
export type Own = Partial<Pick<Process, (typeof OWN_KEYS)[number]>>;
export interface ObjectInput { id: string; name: string; parts: PartInput[]; /** other settings between two heights */ bands?: Band[] }
/** From `z0` up to `z1` mm above the plate an object may have settings of its own, and its own layer height. */
export interface Band { z0: number; z1: number; own: Own; layerHeight?: number }
const inBand = (b: Band, z: number): boolean => z > b.z0 - 1e-6 && z < b.z1 - 1e-6;

/** Vertical layout shared by all objects on the plate. */
export interface LayerGrid {
  count: number;
  /** nozzle height while printing layer i (top of the layer), mm */
  top: Float64Array;
  height: Float64Array;
  /** slicing plane (middle of the layer), mm */
  mid: Float64Array;
}
export function layerGrid(maxZ: number, p: Process, meshes: IndexedMesh[] = [], bands: Band[] = []): LayerGrid {
  // A layer exists when its mid-plane still cuts the model.
  const n = maxZ <= p.firstLayerHeight / 2 ? 0 : Math.max(1, Math.ceil((maxZ - p.firstLayerHeight - 1e-6) / p.layerHeight + 0.5));
  const list: [number, number][] = [];
  const high = bands.filter((b) => b.layerHeight);
  if (!p.adaptive && high.length && n) { // the thinnest wish wins; a layer ends where a band begins
    const edges = high.flatMap((b) => [b.z0, b.z1]);
    list.push([p.firstLayerHeight, p.firstLayerHeight]);
    for (let z = p.firstLayerHeight; z < maxZ;) {
      const wish = high.filter((b) => inBand(b, z + 0.005)).map((b) => b.layerHeight!);
      let h = wish.length ? Math.min(...wish) : p.layerHeight;
      const e = Math.min(...edges.filter((q) => q > z + 0.005)), left = e - z;
      if (left < h * 1.5 && left > 0.04) h = left <= h + 1e-6 ? left : left / 2 >= 0.04 ? left / 2 : h;
      h = Math.max(0.01, Math.round(h * 1000) / 1000); z = Math.round((z + h) * 1000) / 1000;
      list.push([z, h]);
    }
  } else if (p.adaptive && n) {
    const want = slopeProfile(maxZ, p, meshes);
    list.push([p.firstLayerHeight, p.firstLayerHeight]);
    for (let z = p.firstLayerHeight; z < maxZ;) {
      let h = want(z, z);
      for (let k = 0; k < 4; k++) h = Math.min(h, want(z, z + h));
      h = Math.max(0.01, Math.round(h * 100) / 100); // whole hundredths
      z = Math.round((z + h) * 1000) / 1000;
      list.push([z, h]);
    }
  } else for (let i = 0; i < n; i++) list.push([p.firstLayerHeight + i * p.layerHeight, i ? p.layerHeight : p.firstLayerHeight]);
  const top = Float64Array.from(list, (l) => l[0]), height = Float64Array.from(list, (l) => l[1]), mid = Float64Array.from(list, ([t, h]) => t - h / 2);
  let count = list.length;
  while (count > 1 && mid[count - 1] >= maxZ - 1e-6) count--;
  return { count, top, height, mid };
}
/**
 * Wanted layer height by altitude, for adaptive layers.
 *
 * On a surface with unit normal n, a layer of height h leaves steps that stand h·|n.z| proud of
 * it. Keeping that at half the chosen layer height gives thin layers on shallow slopes and thick
 * ones on upright walls. The height may change by a quarter of its value from one layer to the
 * next, so no band stands out.
 */
function slopeProfile(maxZ: number, p: Process, meshes: IndexedMesh[]): (from: number, to: number) => number {
  const B = 0.02, N = Math.ceil(maxZ / B) + 2, LEVELS = 48, lo = Math.min(p.layerMin, p.layerMax), hi = Math.max(p.layerMin, p.layerMax);
  // Surface area per bin and steepness level; ranges are added at their ends and summed up afterwards.
  const area = Array.from({ length: LEVELS }, () => new Float32Array(N + 1));
  for (const { verts: V, tris: T } of meshes) for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3, ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z), nz = Math.abs(z) / (l || 1);
    if (!l || nz > 0.9995) continue; // level faces have no steps
    const z0 = Math.max(0, Math.floor(Math.min(V[a + 2], V[b + 2], V[c + 2]) / B)), z1 = Math.min(N - 1, Math.floor(Math.max(V[a + 2], V[b + 2], V[c + 2]) / B));
    if (z1 < z0) continue;
    const q = l / 2 / (z1 - z0 + 1), g = area[Math.min(LEVELS - 1, Math.floor(nz * LEVELS))];
    g[z0] += q; g[z1 + 1] -= q;
  }
  const want = new Float64Array(N).fill(hi), run = new Float64Array(LEVELS);
  for (let i = 0; i < N; i++) {
    let seen = 0, k = LEVELS - 1;
    for (let q = 0; q < LEVELS; q++) run[q] += area[q][i];
    for (; k >= 0; k--) { seen += run[k]; if (seen > 0.05) break; } // about 1 mm of outline
    if (k >= 0) want[i] = Math.max(lo, Math.min(hi, (p.layerHeight * 0.5) / ((k + 0.5) / LEVELS)));
  }
  for (let i = 1; i < N; i++) want[i] = Math.min(want[i], want[i - 1] + 0.25 * B);
  for (let i = N - 2; i >= 0; i--) want[i] = Math.min(want[i], want[i + 1] + 0.25 * B);
  return (from, to) => { let m = hi; for (let i = Math.max(0, Math.floor(from / B)); i <= Math.min(N - 1, Math.floor(to / B)); i++) if (want[i] < m) m = want[i]; return m; };
}
/** How many layers under layer i have to stay empty for an air gap of `gap` mm. */
export function gapLayers(grid: LayerGrid, i: number, gap: number): number {
  let g = 0;
  const air = (k: number): number => grid.top[i - 1] - (i - 1 - k < 0 ? 0 : grid.top[i - 1 - k]); // below the first layer is the plate
  while (g < i && Math.abs(air(g + 1) - gap) <= Math.abs(air(g) - gap) + 1e-9) g++;
  return g;
}

export interface Island {
  poly: ExPoly;
  walls: WallSet;
  inner: Paths;
  // interior split; filled in by computeSkins()
  top: Paths; bottom: Paths; bridge: Paths; solid: Paths; sparse: Paths;
  /** beads that finish solid pockets too narrow for zig-zag */
  narrow: WallBead[];
  /** sparse filling drawn ahead of time, see codec.ts */
  fill?: Float64Array;
}
export interface Region { slot: number; /** index into the object's `sets` */ set: number; area: Paths; islands: Island[] }
export interface ObjLayer { outline: Paths; hash: number; regions: Region[] }
export interface SlicedObject {
  id: string; name: string;
  layers: ObjLayer[];
  /** complete settings, one entry for every combination its parts use */
  sets: Process[];
  /** surface painted for supports that lies between the middle of the layer below and that of this one */
  add?: Paths[]; block?: Paths[];
  /** points on the walls painted for seams, per layer, and where none may be */
  seam?: Pt[][]; noSeam?: Pt[][];
  stats: MeshStats[];
  gapsClosed: number;
}

/** Apply a column-major 4×4 matrix to every corner. */
function transform(pos: Float32Array, m: number[]): Float64Array {
  const out = new Float64Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}
const det3 = (m: number[]): number =>
  m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);

export function meshOf(part: PartInput): IndexedMesh {
  return buildMesh(transform(part.positions, part.matrix), part.paint, det3(part.matrix) < 0);
}

/**
 * Slice one object. Parts are processed in order and later parts win where they overlap,
 * which is how modifier-style colour inlays are normally modelled.
 */
export function sliceObject(obj: ObjectInput, meshes: IndexedMesh[], grid: LayerGrid, p: Process, onProgress: (f: number) => void): SlicedObject {
  const n = grid.count;
  const perSlot: Map<number, Paths>[] = Array.from({ length: n }, () => new Map());
  const zs = grid.mid.slice(0, n);
  let gapsClosed = 0;
  const sets: Process[] = [], names: string[] = [];
  obj.parts.forEach((part, k) => {
    const setOf = (w: Own): number => {
      const own = Object.fromEntries(OWN_KEYS.filter((q) => w[q] !== undefined && w[q] !== p[q]).map((q) => [q, w[q]])), name = JSON.stringify(own);
      let s = names.indexOf(name);
      if (s < 0) { s = names.push(name) - 1; sets.push(names[s] === '{}' ? p : ({ ...p, ...own } as Process)); }
      return s;
    };
    const set = setOf(part.own ?? {}), bands = (obj.bands ?? []).filter((b) => Object.values(b.own).some((v) => v !== undefined));
    const perLayer = bands.length ? Array.from(zs, (z) => { const l = bands.filter((b) => inBand(b, z)); return l.length ? setOf(Object.assign({}, part.own, ...l.map((b) => Object.fromEntries(Object.entries(b.own).filter(([, v]) => v !== undefined))))) : set; }) : null;
    const wallDepth = U(p.outerWidth) + Math.max(1, sets[set].wallCount - 1) * U(p.lineWidth);
    const mesh = meshes[k];
    const res = sliceMesh(mesh, zs, U(p.resolution));
    gapsClosed += res.gapsClosed;
    const caps = mesh.paint ? paintedCaps(mesh, grid, sets[set]) : null;
    for (let i = 0; i < n; i++) {
      const R = res.layers[i].loops, mine = (perLayer ? perLayer[i] : set) * 256;
      if (!R.length) continue;
      const m = perSlot[i];
      if (k > 0) for (const [s, a] of m) { const rest = diff(a, R); if (rest.length) m.set(s, rest); else m.delete(s); }
      let base = R;
      if (mesh.paint) {
        // Painted surface → a band as deep as the walls, plus the shell under painted flats.
        const by = new Map<number, Paths>();
        for (const r of res.layers[i].paint) if (r.slot - 1 !== part.slot) {
          const a = by.get(r.slot - 1) ?? [];
          a.push(...thicken([r.pts], wallDepth, 'butt'));
          by.set(r.slot - 1, a);
        }
        for (const [slot, a] of caps![i]) if (slot !== part.slot) by.set(slot, (by.get(slot) ?? []).concat(a));
        // Fixed priority where two painted faces meet, so the corner is the same on every layer.
        for (const [slot, a] of [...by].sort((q, w) => q[0] - w[0])) {
          const got = opening(inter(union(a), base), U(0.1));
          if (!got.length) continue;
          base = diff(base, got);
          m.set(slot + mine, m.has(slot + mine) ? union(m.get(slot + mine)!, got) : got);
        }
      }
      if (base.length) m.set(part.slot + mine, m.has(part.slot + mine) ? union(m.get(part.slot + mine)!, base) : base);
    }
    onProgress((k + 1) / obj.parts.length);
  });

  const layers: ObjLayer[] = [];
  const comp = U(p.xyCompensation), foot = U(p.elephantFoot);
  for (let i = 0; i < n; i++) {
    let areas = [...perSlot[i]].sort((a, b) => a[0] - b[0]);
    let outline = areas.length === 1 ? areas[0][1] : union(areas.flatMap((a) => a[1]));
    const d = comp - (i === 0 ? foot : 0);
    if (d !== 0 && outline.length) {
      let shifted = offset(outline, d);
      // Never let compensation erase a feature completely.
      if (d < 0) for (const ex of toExPolys(outline)) if (!inter(shifted, flat(ex)).length) shifted = union(shifted, flat(ex));
      areas = areas.length === 1 ? [[areas[0][0], shifted]]
        : areas.map(([s, a]) => [s, inter(d > 0 ? diff(offset(a, d), areas.filter((q) => q[0] !== s).flatMap((q) => q[1])) : a, shifted)] as [number, Paths]);
      outline = shifted;
    }
    if (p.vase && outline.length) { // outer outlines only, in the filament most of the layer has
      const slot = areas.reduce((a, q) => (areaOf(q[1]) > areaOf(a[1]) ? q : a))[0];
      outline = union(outline.filter((l) => areaOf([l]) > 0)); areas = [[slot, outline]];
    }
    layers.push({
      outline, hash: hashPaths(outline),
      regions: areas.filter((a) => a[1].length).map(([key, area]) => ({ slot: key & 255, set: key >> 8, area, islands: [] })),
    });
  }
  const has = (kind: number): boolean => obj.parts.some((q) => q.marks?.kinds.includes(kind));
  return { id: obj.id, name: obj.name, layers, sets, stats: meshes.map((m) => m.stats), gapsClosed, add: has(1) ? markedAreas(obj.parts, 1, grid) : undefined, block: has(2) ? markedAreas(obj.parts, 2, grid) : undefined, seam: has(3) ? markedLines(obj.parts, 3, grid) : undefined, noSeam: has(4) ? markedLines(obj.parts, 4, grid) : undefined };
}

/** Where the middle of each layer crosses painted walls: points half a millimetre apart. */
function markedLines(parts: PartInput[], kind: number, grid: LayerGrid): Pt[][] {
  const out: Pt[][] = Array.from({ length: grid.count }, () => []), { mid } = grid;
  for (const q of parts) if (q.marks) {
    const V = transform(q.marks.positions, q.matrix);
    for (let t = 0; t < q.marks.kinds.length; t++) {
      if (q.marks.kinds[t] !== kind) continue;
      const v = [0, 1, 2].map((k) => [V[t * 9 + k * 3], V[t * 9 + k * 3 + 1], V[t * 9 + k * 3 + 2]]), z0 = Math.min(v[0][2], v[1][2], v[2][2]), z1 = Math.max(v[0][2], v[1][2], v[2][2]);
      let lo = 0, hi = grid.count;
      while (lo < hi) { const m = (lo + hi) >> 1; if (mid[m] >= z0) hi = m; else lo = m + 1; }
      for (let i = lo; i < grid.count && mid[i] <= z1; i++) {
        const c: number[][] = [];
        for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3]; if (a[2] <= mid[i] !== b[2] <= mid[i]) { const s = (mid[i] - a[2]) / (b[2] - a[2]); c.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]); } }
        if (c.length < 2) continue;
        const n = Math.max(1, Math.ceil(Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) / 0.5));
        for (let s = 0; s <= n; s++) out[i].push({ x: U(c[0][0] + ((c[1][0] - c[0][0]) * s) / n), y: U(c[0][1] + ((c[1][1] - c[0][1]) * s) / n) });
      }
    }
  }
  return out;
}

/** Painted triangles as seen from above, cut into the bands between the middles of neighbouring layers. */
function markedAreas(parts: PartInput[], kind: number, grid: LayerGrid): Paths[] {
  const out: Paths[] = Array.from({ length: grid.count }, () => []), { mid } = grid;
  for (const q of parts) if (q.marks) {
    const V = transform(q.marks.positions, q.matrix);
    for (let t = 0; t < q.marks.kinds.length; t++) {
      if (q.marks.kinds[t] !== kind) continue;
      const v = [0, 1, 2].map((k) => [V[t * 9 + k * 3], V[t * 9 + k * 3 + 1], V[t * 9 + k * 3 + 2]]), z0 = Math.min(v[0][2], v[1][2], v[2][2]), z1 = Math.max(v[0][2], v[1][2], v[2][2]);
      let lo = 1, hi = grid.count;
      while (lo < hi) { const m = (lo + hi) >> 1; if (mid[m] >= z0 - 1e-6) hi = m; else lo = m + 1; }
      for (let i = lo; i < grid.count && mid[i - 1] <= z1 + 1e-6; i++) {
        let poly = v;
        for (const [plane, sign] of [[mid[i - 1] - 1e-6, 1], [mid[i] + 1e-6, -1]] as const) {
          const r: number[][] = [];
          for (let a = 0; a < poly.length; a++) {
            const A = poly[a], B = poly[(a + 1) % poly.length], da = (A[2] - plane) * sign, db = (B[2] - plane) * sign;
            if (da >= 0) r.push(A);
            if (da >= 0 !== db >= 0) { const s = da / (da - db); r.push([A[0] + (B[0] - A[0]) * s, A[1] + (B[1] - A[1]) * s, plane]); }
          }
          poly = r;
        }
        if (poly.length < 3) continue;
        const path = poly.map((r) => ({ x: U(r[0]), y: U(r[1]) }));
        out[i].push(areaOf([path]) < 0 ? path.reverse() : path);
      }
    }
  }
  return out.map((a) => (a.length ? union(a) : a));
}

/**
 * Painted faces that are closer to horizontal than vertical colour the solid shell beneath
 * (or above) them. For each layer we project the slice of the triangle lying within one
 * shell thickness of that layer.
 */
function paintedCaps(mesh: IndexedMesh, grid: LayerGrid, p: Process): Map<number, Paths>[] {
  const out: Map<number, Paths>[] = Array.from({ length: grid.count }, () => new Map());
  const { verts: V, tris: T, paint } = mesh;
  const topShell = Math.max(3, p.topLayers) * p.layerHeight, botShell = Math.max(3, p.bottomLayers) * p.layerHeight;
  for (let t = 0; t < paint!.length; t++) {
    if (!paint![t]) continue;
    const v = [0, 1, 2].map((k) => [V[T[t * 3 + k] * 3], V[T[t * 3 + k] * 3 + 1], V[T[t * 3 + k] * 3 + 2]]);
    const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
    const wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz);
    if (l < 1e-12 || Math.abs(nz / l) < 0.17) continue;
    const z0 = Math.min(v[0][2], v[1][2], v[2][2]), z1 = Math.max(v[0][2], v[1][2], v[2][2]);
    for (let i = 0; i < grid.count; i++) {
      const lo = nz > 0 ? grid.mid[i] : grid.mid[i] - botShell, hi = nz > 0 ? grid.mid[i] + topShell : grid.mid[i];
      if (z1 < lo || z0 > hi) continue;
      let poly = v;
      for (const [plane, sign] of [[lo, 1], [hi, -1]] as const) {
        const q: number[][] = [];
        for (let a = 0; a < poly.length; a++) {
          const P = poly[a], Q = poly[(a + 1) % poly.length];
          const dp = (P[2] - plane) * sign, dq = (Q[2] - plane) * sign;
          if (dp >= 0) q.push(P);
          if (dp >= 0 !== dq >= 0) { const s = dp / (dp - dq); q.push([P[0] + (Q[0] - P[0]) * s, P[1] + (Q[1] - P[1]) * s, plane]); }
        }
        poly = q;
      }
      if (poly.length < 3) continue;
      let path = poly.map((q) => ({ x: U(q[0]), y: U(q[1]) }));
      if (nz < 0) path = path.reverse();
      const slot = paint![t] - 1, m = out[i];
      (m.get(slot) ?? m.set(slot, []).get(slot)!).push(path);
    }
  }
  for (const m of out) for (const [s, a] of m) m.set(s, offset(union(a), 40));
  return out;
}

/* ------------------------------------------------------------------ */
/* Walls                                                                */
/* ------------------------------------------------------------------ */

/** Every outline that needs walls of its own, in the order computeWalls() comes to them. */
export function wallJobs(o: SlicedObject, p: Process, nozzle: number, grid: LayerGrid): WallJob[] {
  const jobs: WallJob[] = [];
  computeWalls(o, p, nozzle, grid, () => undefined, (poly, params) => { jobs.push({ poly, params }); return { loops: [], beads: [], inner: [] }; });
  for (const L of o.layers) for (const r of L.regions) r.islands = [];
  return jobs;
}
/**
 * How much further a bead reaches out than the box that holds the same plastic, mm.
 *
 * Squeezed between two others a bead fills its box, but on a free side it stays round: h high and
 * bulging out by h·(1 − π/4)/2. Walls are laid that much further in, so that a part comes out the
 * size it was drawn: 20.00 mm and not 20.04, and holes are as wide as they should be.
 */
export const bulge = (h: number): number => (h * (1 - Math.PI / 4)) / 2;
export function computeWalls(o: SlicedObject, p: Process, nozzle: number, grid: LayerGrid, onProgress: (f: number) => void, build: (poly: ExPoly, w: WallParams) => WallSet = buildWalls): void {
  const plate = p;
  let last: { hash: number; set: number; first: boolean; h: number; islands: Island[] }[] = [];
  o.layers.forEach((L, i) => {
    const cur: typeof last = [], round = U(bulge(grid.height[i]));
    // Where two filaments meet inside a part nothing bulges, so only the outside moves in.
    let body: Paths | null = null;
    for (const r of L.regions) {
      const h = hashPaths(r.area), first = i === 0, p = o.sets[r.set] ?? plate;
      const hit = last.find((q) => q.hash === h && q.set === r.set && q.first === first && q.h === round);
      if (hit) {
        // Prismatic stretch: same outline as the layer below, reuse its walls verbatim.
        r.islands = hit.islands.map((s) => ({ ...s, top: [], bottom: [], bridge: [], solid: [], sparse: [], narrow: [] }));
      } else {
        const w0 = first ? p.firstLayerWidth : p.outerWidth, w1 = first ? p.firstLayerWidth : p.lineWidth;
        const area = L.regions.length === 1 ? offset(r.area, -round) : inter(r.area, (body ??= offset(L.outline, -round)));
        for (const poly of toExPolys(area)) {
          if (areaOf(flat(poly)) < 0.03 * SCALE * SCALE) continue;
          const walls = build(poly, {
            count: p.wallCount, wOuter: U(w0), wInner: U(w1), arachne: p.arachne,
            minFeature: Math.max(U(0.03), U((p.minFeature / 100) * nozzle) - 2 * round), minBead: U((p.minBead / 100) * nozzle) - 2 * round, minGap: U(0.25 * nozzle),
          });
          r.islands.push({ poly, walls, inner: walls.inner, top: [], bottom: [], bridge: [], solid: [], sparse: [], narrow: [] });
        }
      }
      cur.push({ hash: h, set: r.set, first, h: round, islands: r.islands });
    }
    last = cur;
    if ((i & 7) === 0) onProgress(i / o.layers.length);
  });
}

/* ------------------------------------------------------------------ */
/* Skins                                                                */
/* ------------------------------------------------------------------ */

/**
 * coverage[i] = intersection of the outlines of layers i+1 … i+span (dir = +1) or
 * i-1 … i-span (dir = -1): everything that is still buried `span` layers away.
 *
 * Sliding-window trick: with running intersections from both ends of fixed blocks,
 * any window is the intersection of just two precomputed sets, so the cost per layer
 * is constant no matter how many solid layers are requested.
 */
function coverage(outline: Paths[], hash: number[], span: number | number[], dir: 1 | -1): (Paths | null)[] {
  const n = outline.length;
  if (typeof span !== 'number') return coverageBy(outline, hash, span, dir);
  if (span <= 0) return new Array(n).fill(null);
  const at = (i: number): number => (dir === 1 ? i : n - 1 - i);
  const O = (i: number): Paths => outline[at(i)], H = (i: number): number => hash[at(i)];
  const both = (a: Paths, ha: number, b: Paths, hb: number): [Paths, number] => {
    if (ha === hb) return [a, ha];
    const r = inter(a, b);
    return [r, hashPaths(r)];
  };
  const pre: [Paths, number][] = new Array(n), suf: [Paths, number][] = new Array(n);
  for (let i = 0; i < n; i++) pre[i] = i % span === 0 ? [O(i), H(i)] : both(pre[i - 1][0], pre[i - 1][1], O(i), H(i));
  for (let i = n - 1; i >= 0; i--) suf[i] = i === n - 1 || (i + 1) % span === 0 ? [O(i), H(i)] : both(O(i), H(i), suf[i + 1][0], suf[i + 1][1]);
  const res: (Paths | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = i + 1, b = i + span;
    let r: Paths;
    if (b >= n) r = [];
    else if (a % span === 0) r = pre[b][0];
    else r = both(suf[a][0], suf[a][1], pre[b][0], pre[b][1])[0];
    res[at(i)] = r;
  }
  return res;
}
/**
 * The same with a different number of layers everywhere. Intersecting a set twice changes
 * nothing, so any window is covered by two overlapping blocks whose length is a power of two.
 */
function coverageBy(outline: Paths[], hash: number[], span: number[], dir: 1 | -1): (Paths | null)[] {
  const n = outline.length, max = Math.max(1, ...span), rows: { p: Paths; h: number }[][] = [outline.map((p, i) => ({ p, h: hash[i] }))];
  const both = (a: { p: Paths; h: number }, b: { p: Paths; h: number }): { p: Paths; h: number } => { if (a.h === b.h) return a; const p = !a.p.length || !b.p.length ? [] : inter(a.p, b.p); return { p, h: hashPaths(p) }; };
  // rows[k][i] = layers i … i + 2^k − 1
  for (let k = 1; 1 << k <= max; k++) { const r = rows[k - 1], w = 1 << (k - 1); rows.push(r.map((a, i) => (i + w < n ? both(a, r[i + w]) : a))); }
  return outline.map((_, i) => {
    const s = span[i], a = dir === 1 ? i + 1 : i - s;
    if (s <= 0) return null;
    if (a < 0 || a + s > n) return []; // the window reaches past the end of the part, where nothing covers it
    const k = 31 - Math.clz32(s);
    return both(rows[k][a], rows[k][a + s - (1 << k)]).p;
  });
}


/** What surrounds an island: layers of cover above and below, and the outlines next to it. */
export interface SkinAround { above: Paths | null; below: Paths | null; next: Paths; prev: Paths }
export interface SkinInput { /** layer */ i: number; /** index into the object's settings */ set: number; /** middle of the layer, units */ z: number; inner: Paths; around: SkinAround }
/** `fill`: the sparse filling, packed, where it could be drawn ahead of time. */
export type Skin = Pick<Island, 'top' | 'bottom' | 'bridge' | 'solid' | 'sparse' | 'narrow' | 'fill'>;

/** List every island that has an inside, with what surrounds it. Writing the skins back is up to the caller. */
export function skinInputs(o: SlicedObject, p: Process, grid: LayerGrid): { islands: Island[]; inputs: SkinInput[] } {
  const n = o.layers.length;
  // With layers of different height a shell is as thick as it would be with the normal height.
  const spans = (count: number, dir: 1 | -1): number | number[] => (!p.adaptive || !count ? count : Array.from({ length: n }, (_, i) => {
    const thick = count * p.layerHeight - 1e-6;
    let s = 1, t = 0;
    for (let k = dir === 1 ? i + 1 : i - 1; k >= 0 && k < n && (t += grid.height[k]) < thick; k += dir) s++;
    return s;
  }));
  const plate = p;
  const cover = (pick: (L: ObjLayer) => Paths, p: Process) => {
    const out = o.layers.map(pick), h = out.map(hashPaths), topSpan = spans(p.topLayers, 1), botSpan = spans(p.bottomLayers, -1);
    return {
      above: coverage(out, h, topSpan, 1), below: coverage(out, h, botSpan, -1),
      next: (i: number): Paths => (i + 1 < n ? out[i + 1] : []), prev: (i: number): Paths => (i > 0 ? out[i - 1] : []),
    };
  };
  const made = new Map<string, ReturnType<typeof cover>>();
  /** Parts with the same number of solid layers share the work. */
  const wholeOf = (p: Process): ReturnType<typeof cover> => { const k = `${p.topLayers} ${p.bottomLayers}`; let c = made.get(k); if (!c) made.set(k, (c = cover((L) => L.outline, p))); return c; };
  const bySlot = new Map<string, ReturnType<typeof cover>>();
  if (p.interfaceShells) {
    const slots = new Set(o.layers.flatMap((L) => L.regions.map((r) => r.slot)));
    if (slots.size > 1) for (const s of slots) o.sets.forEach((q, k) => bySlot.set(`${s} ${k}`, cover((L) => L.regions.filter((r) => r.slot === s).flatMap((r) => r.area), q)));
  }
  const islands: Island[] = [], inputs: SkinInput[] = [];
  for (let i = 0; i < n; i++) for (const r of o.layers[i].regions) {
    const whole = wholeOf(o.sets[r.set] ?? plate), c = bySlot.get(`${r.slot} ${r.set}`) ?? whole, around: SkinAround = { above: c.above[i], below: c.below[i], next: c.next(i), prev: whole.prev(i) };
    for (const s of r.islands) if (s.inner.length) { islands.push(s); inputs.push({ i, set: r.set, z: U(grid.mid[i]), inner: s.inner, around }); }
  }
  return { islands, inputs };
}
export function computeSkins(o: SlicedObject, p: Process, grid: LayerGrid, onProgress: (f: number) => void): void {
  const { islands, inputs } = skinInputs(o, p, grid);
  inputs.forEach((q, k) => { Object.assign(islands[k], skinOfIsland(q, o.sets[q.set] ?? p, p)); if ((k & 7) === 0) onProgress(k / inputs.length); });
}
/** Split one island into top, bottom, bridge, solid and sparse areas. `plate`: settings widths are taken from. With `bed`, the sparse filling is drawn as well. */
export function skinOfIsland({ i, z, inner: I, around: c }: SkinInput, p: Process, plate: Process, bed?: [number, number]): Skin {
  const w = U(plate.infillWidth), grow = U(plate.skinOverlap), minSparse = plate.minSparseArea * SCALE * SCALE;
  const s: Skin = { top: [], bottom: [], bridge: [], solid: [], sparse: [], narrow: [] };
  const none: Paths = [];
  // Anything not buried under `topLayers` layers (or above `bottomLayers`) is skin.
  const upSkin = c.above ? diff(I, c.above) : none;
  const dnSkin = c.below ? diff(I, c.below) : none;
  let solid = upSkin.length || dnSkin.length ? opening(union(upSkin, dnSkin), w * 0.12) : none;
  let sparse: Paths;
  if (p.infillDensity >= 99.5) { solid = I; sparse = none; }
  else {
    if (solid.length) solid = inter(offset(solid, grow), I);
    sparse = solid.length ? opening(diff(I, solid), w * 0.6) : I;
    // Tiny sparse pockets hold almost no strands: print them solid.
    if (sparse.length && minSparse > 0 && p.infillDensity > 0) {
      const keep = toExPolys(sparse).filter((e) => areaOf(flat(e)) >= minSparse);
      sparse = keep.flatMap(flat);
    }
    solid = sparse.length ? diff(I, sparse) : I;
    if (!sparse.length && p.topLayers === 0 && p.bottomLayers === 0) solid = none;
  }
  const topNow = p.topLayers > 0 ? opening(diff(solid, c.next), w * 0.3) : none;
  s.top = topNow.length ? inter(offset(topNow, w * 0.6), solid) : none;
  if (p.bottomLayers > 0) {
    if (i === 0) s.bottom = solid;
    else {
      // Directly above air: printed as a bridge, extended onto the rim it hangs from.
      const air = opening(diff(I, c.prev), w * 0.35);
      if (air.length) s.bridge = inter(offset(air, U(1.2)), I);
    }
  }
  if (s.bridge.length) { sparse = diff(sparse, s.bridge); s.top = diff(s.top, s.bridge); }
  s.sparse = sparse;
  let rest = solid;
  if (s.top.length) rest = diff(rest, s.top);
  if (s.bottom.length) rest = diff(rest, s.bottom);
  if (s.bridge.length) rest = diff(rest, s.bridge);
  rest = opening(rest, w * 0.2);
  // Slim ribbons (typical on curved hulls) are finished with concentric beads:
  // zig-zagging a 2 mm strip would only shake the printer.
  if (rest.length) {
    const wide = offset2(rest, -U(1.1), U(1.1));
    const slim = wide.length ? opening(diff(rest, wide), w * 0.3) : rest;
    rest = wide;
    for (const ex of toExPolys(slim)) {
      const ws = buildWalls(ex, { count: 12, wOuter: w, wInner: w, arachne: true, minFeature: U(0.12), minBead: U(0.3), minGap: U(0.12) });
      for (const l of ws.loops) s.narrow.push({ pts: l.pts, w: l.ws ?? l.pts.map(() => l.w), closed: true, outer: false });
      s.narrow.push(...ws.beads);
    }
  }
  s.solid = rest;
  if (bed && s.sparse.length && p.infillDensity > 0) {
    const fw = U(i ? p.infillWidth : p.firstLayerWidth), out = new Writer();
    out.paths(sparseFill(offset(s.sparse, -fw / 2 + (fw * p.infillOverlap) / 100), fillOptions(p, fw, i, z, bed)));
    s.fill = out.done();
  }
  return s;
}
/** The sparse pattern of a layer, tied to the middle of the bed. */
export const fillOptions = (p: Process, width: number, layer: number, z: number, [x, y]: [number, number]): SparseOptions => ({
  pattern: p.infillPattern, density: p.infillDensity / 100, width, angle: (p.infillAngle * Math.PI) / 180, layer, z, origin: { x, y }, maxLink: U(p.infillAnchor),
});

/** Copy a finished object to another spot on the plate. */
export function moveObject(o: SlicedObject, dx: number, dy: number): SlicedObject {
  const memo = new Map<unknown, unknown>();
  const path = (p: Path): Path => { let q = memo.get(p) as Path | undefined; if (!q) memo.set(p, (q = p.map((v) => ({ x: v.x + dx, y: v.y + dy })))); return q; };
  const all = (ps: Paths): Paths => { let q = memo.get(ps) as Paths | undefined; if (!q) memo.set(ps, (q = ps.map(path))); return q; };
  const bead = (b: WallBead): WallBead => ({ ...b, pts: path(b.pts) });
  const layers = o.layers.map((L) => ({
    outline: all(L.outline), hash: L.hash,
    regions: L.regions.map((r) => ({
      slot: r.slot, set: r.set, area: all(r.area),
      islands: r.islands.map((s) => ({
        poly: { outer: path(s.poly.outer), holes: all(s.poly.holes) },
        walls: { loops: s.walls.loops.map((l) => ({ ...l, pts: path(l.pts) })), beads: s.walls.beads.map(bead), inner: all(s.walls.inner) },
        inner: all(s.inner), top: all(s.top), bottom: all(s.bottom), bridge: all(s.bridge), solid: all(s.solid), sparse: all(s.sparse), narrow: s.narrow.map(bead),
      })),
    })),
  }));
  return { ...o, layers, add: o.add?.map(all), block: o.block?.map(all), seam: o.seam?.map(path), noSeam: o.noSeam?.map(path) };
}

/** Coarser outlines for support clearance tests, where 50 µm accuracy is plenty. */
export const coarse = (ps: Paths): Paths => simplifyAll(ps, U(0.05));
