/**
 * solid.ts: exact solid modelling (join, cut, split, stretch) on closed meshes.
 *
 * The heavy lifting is done by Manifold, a small WebAssembly kernel whose results are always
 * watertight. This file converts our loose triangles to and from it, closes holes in imperfect
 * files first, and carries filament paint through every operation.
 */
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { cavities, Drain, drill, HollowInfo } from './hollow';
import { buildMesh } from './mesh';

export type V3 = [number, number, number];
export interface Soup { positions: Float32Array; /** filament slot + 1 per triangle, 0 = the part's own */ paint?: Uint8Array }
/** Outlines in a plane, extruded from z0 to z1 along the plane's normal. Holes wind clockwise. */
export interface Prism { loops: [number, number][][]; /** column-major 4 × 4 matrix: plane → part */ frame: number[]; z0: number; z1: number; /** scale of the outline at z1, for cones */ top?: number; paint?: number; /** treat overlapping outlines like printed text: inside an odd number of loops = solid */ evenOdd?: boolean }
export type Tool = Prism | (Soup & { slot?: number });
export interface Pins { count: number; radius: number; depth: number; clearance: number; /** tongues that slide in sideways instead of round pins; `radius` is then half their width */ dove?: boolean }

export type SolidJob =
  /** add to or remove from a body; `inlay` also returns the part of the tool that lies inside */
  | { op: 'join' | 'cut' | 'inlay' | 'keep'; base: Soup; tools: Tool[] }
  /** cut in two along normal·p = offset; the first result lies on the side the normal points to */
  | { op: 'slice'; base: Soup; normal: V3; offset: number; pins?: Pins }
  /** pull the two sides of the plane apart by `by` mm and fill the gap (negative: take a slab out) */
  | { op: 'stretch'; base: Soup; normal: V3; offset: number; by: number }
  /** take the inside out of a group of bodies as if they were one; `keep` bodies count as solid but are left alone. `up` points away from the bed. */
  | { op: 'hollow'; bodies: (Soup & { keep?: boolean })[]; wall: number; up: V3; drain?: Drain };
export interface SolidResult { parts: Soup[]; /** dovetails that were made */ doves?: number; /** centres of alignment pins, for the loose pins */ pins?: { at: V3; radius: number; length: number }[]; repaired: number; /** hollow: what came out, and which triangles of each part are new */ hollow?: HollowInfo; inner?: Uint8Array[] }

const isPrism = (t: Tool): t is Prism => 'loops' in t;

export function solve(M: ManifoldToplevel, job: SolidJob): SolidResult {
  const trash: { delete(): void }[] = [], keep = <T extends { delete(): void }>(x: T): T => { trash.push(x); return x; };
  let repaired = 0;
  /** paint by face id; every input triangle gets its own id */
  const colour: number[] = [];
  let painted = false;

  const body = (s: Soup, slot = 0): Manifold => {
    const m = buildMesh(s.positions, s.paint);
    let tris = Array.from(m.tris);
    const paint: number[] = s.paint ? Array.from(m.paint!) : new Array(tris.length / 3).fill(slot);
    let verts = m.verts;
    const solid = (V: Float64Array, T: number[], P: number[]): Manifold | null => {
      const base = colour.length;
      for (const p of P) { colour.push(p); if (p) painted = true; }
      const mesh = new M.Mesh64({ numProp: 3, vertProperties: Float64Array.from(V), triVerts: Uint32Array.from(T), faceID: Uint32Array.from({ length: T.length / 3 }, (_, k) => base + k) });
      for (const merge of [false, true]) {
        try { const r = keep(new M.Manifold(merge ? mesh.merge(0.002) : mesh)); if (r.status() === 'NoError' && !r.isEmpty()) return r; } catch { /* not closed */ }
      }
      return null;
    };
    if (m.stats.openEdges) {
      // Corners that should be one point but are written slightly differently: weld them, then close what is really open.
      const mesh = new M.Mesh64({ numProp: 3, vertProperties: Float64Array.from(verts), triVerts: Uint32Array.from(tris) }).merge(0.02), to = new Map<number, number>();
      mesh.mergeFromVert?.forEach((a: number, k: number) => to.set(a, mesh.mergeToVert[k]));
      if (to.size) {
        const at = (v: number): number => { let q = v; for (let k = 0; k < 50 && to.has(q) && to.get(q) !== q; k++) q = to.get(q)!; return q; }, T: number[] = [], P: number[] = [];
        for (let t = 0; t < tris.length; t += 3) { const a = at(tris[t]), b = at(tris[t + 1]), c = at(tris[t + 2]); if (a !== b && b !== c && a !== c) { T.push(a, b, c); P.push(paint[t / 3]); } }
        tris = T; paint.length = 0; for (const p of P) paint.push(p);
      }
      const c = capHoles(verts, tris); repaired += c.holes; tris = c.tris; verts = c.verts; while (paint.length < tris.length / 3) paint.push(slot);
    }
    const r = solid(verts, tris, paint);
    // A body that lost most of its volume on the way was not repaired but shredded.
    if (!r || (m.stats.openEdges && r.volume() < m.stats.volume * 0.5)) throw new Error('This model has gaps or folded surfaces that could not be closed, so its shape cannot be changed cleanly.');
    return r;
  };
  const tool = (t: Tool): Manifold => {
    if (!isPrism(t)) return body(t, t.slot ?? 0);
    const cs = keep(t.evenOdd ? M.CrossSection.evenOdd(t.loops) : new M.CrossSection(t.loops));
    if (cs.isEmpty() || t.z1 - t.z0 <= 0) throw new Error('The shape is empty.');
    const p = keep(keep(M.Manifold.extrude(cs, t.z1 - t.z0, 0, 0, t.top ?? 1)).translate(0, 0, t.z0)), q = keep(p.transform(t.frame as never)), g = q.getMesh64();
    const base = colour.length, v = t.paint ?? 0;
    for (let i = 0; i < g.numTri; i++) colour.push(v);
    if (v) painted = true;
    return keep(new M.Manifold(new M.Mesh64({ numProp: 3, vertProperties: g.vertProperties, triVerts: g.triVerts, faceID: Uint32Array.from({ length: g.numTri }, (_, i) => base + i) })));
  };
  const out = (m: Manifold): Soup => {
    // Without paint the kernel may merge leftover triangles inside flat faces.
    const clean = painted ? m : keep(keep(m.asOriginal()).simplify(0.0005));
    const g = clean.getMesh(), v = g.vertProperties, n = g.numTri, np = g.numProp, positions = new Float32Array(n * 9), paint = painted ? new Uint8Array(n) : undefined;
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) { const i = g.triVerts[t * 3 + k] * np; positions[t * 9 + k * 3] = v[i]; positions[t * 9 + k * 3 + 1] = v[i + 1]; positions[t * 9 + k * 3 + 2] = v[i + 2]; }
      if (paint) paint[t] = colour[g.faceID[t]] ?? 0;
    }
    return { positions, paint: paint?.some((x) => x) ? paint : undefined };
  };
  const join = (list: Manifold[]): Manifold => (list.length === 1 ? list[0] : keep(M.Manifold.union(list)));

  try {
    if (job.op === 'hollow') {
      const all = job.bodies.map((b) => body(b)), whole = join(all), spaces = cavities(M, whole, job.wall, keep);
      if (!spaces.length) throw new Error(`There is no room inside for walls of ${job.wall} mm. Use thinner walls or make the model larger.`);
      const d = job.drain ? drill(M, whole, spaces, job.drain, job.up, keep) : { tools: [], holes: [], opened: new Set<number>(), missed: 0 };
      const mark = colour.length, cut = join([...spaces, ...d.tools].map((m) => { const g = m.getMesh64(), at = colour.length; for (let i = 0; i < g.numTri; i++) colour.push(0); return keep(new M.Manifold(new M.Mesh64({ numProp: 3, vertProperties: g.numProp === 3 ? g.vertProperties : Float64Array.from({ length: g.numVert * 3 }, (_, i) => g.vertProperties[Math.floor(i / 3) * g.numProp + (i % 3)]), triVerts: g.triVerts, faceID: Uint32Array.from({ length: g.numTri }, (_, i) => at + i) }))); }));
      const inner: Uint8Array[] = [];
      let after = 0;
      const parts = all.map((b, k): Soup => {
        if (job.bodies[k].keep) { inner.push(new Uint8Array(0)); return { positions: job.bodies[k].positions, paint: job.bodies[k].paint }; }
        const r = keep(b.subtract(cut)), g = r.getMesh(), n = g.numTri, v = g.vertProperties, np = g.numProp, positions = new Float32Array(n * 9), paint = new Uint8Array(n), isNew = new Uint8Array(n);
        after += r.volume();
        for (let t = 0; t < n; t++) { const id = g.faceID[t]; if (id >= mark) isNew[t] = 1; else paint[t] = colour[id] ?? 0; for (let q = 0; q < 3; q++) { const i = g.triVerts[t * 3 + q] * np; positions[t * 9 + q * 3] = v[i]; positions[t * 9 + q * 3 + 1] = v[i + 1]; positions[t * 9 + q * 3 + 2] = v[i + 2]; } }
        inner.push(isNew);
        return { positions, paint: paint.some((x) => x) ? paint : undefined };
      });
      return { parts, repaired, inner, hollow: { spaces: spaces.length, closed: spaces.length - d.opened.size, holes: d.holes, missed: d.missed, before: all.reduce((a, b, k) => a + (job.bodies[k].keep ? 0 : b.volume()), 0), after } };
    }
    const base = body(job.base);
    if (job.op === 'join' || job.op === 'cut' || job.op === 'inlay' || job.op === 'keep') {
      const t = join(job.tools.map(tool));
      const r = keep(job.op === 'join' ? base.add(t) : job.op === 'keep' ? base.intersect(t) : base.subtract(t)), parts = [out(r)];
      if (job.op === 'inlay') parts.push(out(keep(base.intersect(t))));
      if (!parts[0].positions.length) throw new Error('Nothing would be left of the part.');
      return { parts, repaired };
    }
    if (job.op === 'slice') {
      let [a, b] = base.splitByPlane(job.normal, job.offset).map(keep);
      if (a.isEmpty() || b.isEmpty()) throw new Error('The cut does not pass through the part.');
      const pins: SolidResult['pins'] = [];
      if (job.pins?.dove) {
        // Tongues on the near half, grooves in the far one. They run along the y axis of the cut, which points up wherever it can.
        const f = frameOf(job.normal, job.offset), flat = keep(keep(base.transform(invert(f) as never)).slice(0)), box = flat.bounds(), { radius: r, depth, clearance: c, count } = job.pins;
        const span = box.max[0] - box.min[0], long = box.max[1] - box.min[1], flare = depth * 0.32, tall = long + 4, mid = (box.min[1] + box.max[1]) / 2, tongues: Manifold[] = [], grooves: Manifold[] = [];
        /** trapezoid standing on the cut, narrow at the foot, pulled along y */
        const wedge = (x: number, grow: number): Manifold => {
          const foot = r - flare / 2, k = flare / depth, z1 = depth + grow, at = (z: number): number => foot + k * z + grow * Math.hypot(1, k), cs = keep(new M.CrossSection([[[-at(-0.01), -0.01], [at(-0.01), -0.01], [at(z1), z1], [-at(z1), z1]]]));
          return keep(keep(keep(M.Manifold.extrude(cs, tall)).transform([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, x, mid + tall / 2, 0, 1] as never)).transform(f as never));
        };
        const n = Math.max(1, Math.min(count, Math.floor(span / (r * 2 + flare + 3))));
        if (span > r * 2 + flare + 2) for (let k = 0; k < n; k++) { const x = box.min[0] + (span * (k + 0.5)) / n; tongues.push(wedge(x, 0)); grooves.push(wedge(x, c)); }
        if (tongues.length) {
          const t = keep(join(tongues).intersect(a)), g = join(grooves), far = keep(a.subtract(g));
          if (!t.isEmpty() && !far.isEmpty()) { b = keep(b.add(t)); a = far; }
          return { parts: [out(a), out(b)], pins, repaired, doves: t.isEmpty() ? 0 : tongues.length };
        }
      } else if (job.pins && job.pins.count > 0) {
        const f = frameOf(job.normal, job.offset), inv = invert(f), flat = keep(keep(base.transform(inv as never)).slice(0));
        const { radius: r, depth, clearance, count } = job.pins, room = keep(flat.offset(-(r + clearance + 1.2)));
        const spots = pinSpots(room.toPolygons() as [number, number][][], count);
        const holes = spots.map(([x, y]) => keep(keep(keep(M.Manifold.cylinder(depth * 2, r + clearance, r + clearance, 48, true)).translate(x, y, 0)).transform(f as never)));
        if (holes.length) { const h = join(holes); a = keep(a.subtract(h)); b = keep(b.subtract(h)); }
        for (const [x, y] of spots) pins.push({ at: [f[0] * x + f[4] * y + f[12], f[1] * x + f[5] * y + f[13], f[2] * x + f[6] * y + f[14]], radius: r, length: depth * 2 - 0.6 });
      }
      return { parts: [out(a), out(b)], pins, repaired };
    }
    const { normal: n, offset, by } = job as Extract<SolidJob, { op: 'stretch' }>, move = (m: Manifold, d: number): Manifold => keep(m.translate(n[0] * d, n[1] * d, n[2] * d)), minus: V3 = [-n[0], -n[1], -n[2]];
    const near = keep(base.trimByPlane(minus, -offset));
    let r: Manifold;
    if (by >= 0) {
      const f = frameOf(n, offset), cs = keep(keep(base.transform(invert(f) as never)).slice(0));
      if (cs.isEmpty()) throw new Error('The plane does not pass through the part.');
      // The new piece reaches a hair into both halves, so the three solids fuse without a seam.
      const mid = keep(keep(keep(M.Manifold.extrude(cs, by + 0.002)).translate(0, 0, -0.001)).transform(f as never)), far = move(keep(base.trimByPlane(n, offset)), by);
      r = join([near, mid, far]);
    } else r = join([keep(base.trimByPlane(minus, -(offset + 0.0005))), move(keep(base.trimByPlane(n, offset - by)), by)]);
    const s = out(r);
    if (!s.positions.length) throw new Error('Nothing would be left of the part.');
    return { parts: [s], repaired };
  } finally { for (const t of trash) try { t.delete(); } catch { /* already gone */ } }
}

/** Right-handed frame whose z axis is `n`, on the plane n·p = d (or through `at`). y points up as far as the plane allows. */
export function frameOf(n: V3, d: number, up: V3 = [0, 0, 1], at?: V3): number[] {
  let k = up[0] * n[0] + up[1] * n[1] + up[2] * n[2], y: V3 = up;
  if (Math.abs(k) > 0.9) { // facing up or down: "up" on the page is then away from the viewer
    y = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
    if (k < 0) y = [-y[0], -y[1], -y[2]];
    k = y[0] * n[0] + y[1] * n[1] + y[2] * n[2];
  }
  y = [y[0] - k * n[0], y[1] - k * n[1], y[2] - k * n[2]];
  const l = Math.hypot(...y); y = [y[0] / l, y[1] / l, y[2] / l];
  const x: V3 = [y[1] * n[2] - y[2] * n[1], y[2] * n[0] - y[0] * n[2], y[0] * n[1] - y[1] * n[0]], o = at ?? [n[0] * d, n[1] * d, n[2] * d];
  return [...x, 0, ...y, 0, ...n, 0, ...o, 1];
}
/** Inverse of a rotation + translation matrix. */
export function invert(m: number[]): number[] {
  const t = [m[12], m[13], m[14]], d = (i: number): number => -(m[i] * t[0] + m[i + 1] * t[1] + m[i + 2] * t[2]);
  return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, d(0), d(4), d(8), 1];
}

/** Spread pins over the cut: the first two as far apart as the shape allows, more in between. */
function pinSpots(room: [number, number][][], count: number): [number, number][] {
  const all = room.flat();
  if (!all.length) return [];
  const cx = all.reduce((a, p) => a + p[0], 0) / all.length, cy = all.reduce((a, p) => a + p[1], 0) / all.length;
  const d = (p: [number, number], q: [number, number]): number => Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (count === 1) { return [all.reduce((m, p) => (d(p, [cx, cy]) < d(m, [cx, cy]) ? p : m))]; }
  const out: [number, number][] = [all.reduce((m, p) => (d(p, [cx, cy]) > d(m, [cx, cy]) ? p : m))];
  while (out.length < count) {
    const far = (p: [number, number]): number => Math.min(...out.map((q) => d(p, q))), p = all.reduce((m, q) => (far(q) > far(m) ? q : m));
    if (far(p) < 6) break;
    out.push(p);
  }
  return out;
}

/** Close every open loop with a fan around its middle, so slightly broken files can still be edited. */
function capHoles(verts: Float64Array, tris: number[]): { verts: Float64Array; tris: number[]; holes: number } {
  const open = new Map<string, [number, number]>();
  for (let t = 0; t < tris.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = tris[t + k], b = tris[t + ((k + 1) % 3)], back = `${b},${a}`;
    if (open.has(back)) open.delete(back); else open.set(`${a},${b}`, [a, b]);
  }
  const next = new Map<number, number[]>();
  for (const [a, b] of open.values()) { const l = next.get(b); if (l) l.push(a); else next.set(b, [a]); } // walk against the edge direction
  const add: number[] = [], pts: number[] = [];
  let holes = 0;
  for (const s of [...next.keys()]) while (next.get(s)?.length) {
    const loop = [s];
    let v = next.get(s)!.pop()!;
    while (v !== s && loop.length < 100000) { loop.push(v); const l = next.get(v); if (!l?.length) break; v = l.pop()!; }
    if (v !== s || loop.length < 3) continue;
    holes++;
    if (loop.length === 3) { add.push(loop[0], loop[1], loop[2]); continue; }
    const c = verts.length / 3 + pts.length / 3, m = [0, 0, 0];
    for (const i of loop) for (let k = 0; k < 3; k++) m[k] += verts[i * 3 + k] / loop.length;
    pts.push(...m);
    loop.forEach((a, i) => add.push(a, loop[(i + 1) % loop.length], c));
  }
  const V = new Float64Array(verts.length + pts.length);
  V.set(verts); V.set(pts, verts.length);
  return { verts: V, tris: tris.concat(add), holes };
}
