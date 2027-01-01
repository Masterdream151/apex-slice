/**
 * hollow.ts: take the inside out of a solid and leave walls of even thickness.
 *
 * The cavity is the set of points that lie deeper inside than the wall is thick, found with a
 * distance field. Cutting that out leaves the outside exactly as it was. Drain holes are drilled
 * from the lowest spots of each cavity, or wherever the person tapped.
 */
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { frameOf, invert, V3 } from './solid';
import { TriBox } from './tribox';

export type HoleShape = 'round' | 'hex' | 'square';
export interface Drain { dia: number; shape: HoleShape; /** per cavity, at its lowest spots */ count: number; /** chosen spots instead: a point on the surface and the direction out of it */ at?: { p: V3; n: V3 }[] }
export interface DrilledHole { at: V3; out: V3; /** thickness of the wall there */ deep: number }
export interface HollowInfo { /** separate hollow spaces */ spaces: number; /** of these, without a hole */ closed: number; holes: DrilledHole[]; /** chosen spots that do not lead into a hollow */ missed: number; before: number; after: number }

const SIDES: Record<HoleShape, number> = { round: 48, hex: 6, square: 4 };
/** Corner radius of a hole `dia` wide (across flats for the ones with corners). */
export const cornerRadius = (dia: number, shape: HoleShape): number => dia / 2 / (shape === 'round' ? 1 : Math.cos(Math.PI / SIDES[shape]));

const soupOf = (m: Manifold): Float64Array => { const g = m.getMesh64(), v = g.vertProperties, np = g.numProp, out = new Float64Array(g.numTri * 9); for (let i = 0; i < g.numTri * 3; i++) { const q = g.triVerts[i] * np; out[i * 3] = v[q]; out[i * 3 + 1] = v[q + 1]; out[i * 3 + 2] = v[q + 2]; } return out; };
type Keep = <T extends { delete(): void }>(x: T) => T;

/** The hollow spaces of a solid, largest first. */
export function cavities(M: ManifoldToplevel, solid: Manifold, wall: number, keep: Keep): Manifold[] {
  const b = solid.boundingBox(), lo = b.min.map((v) => v + wall * 0.9), hi = b.max.map((v) => v - wall * 0.9), d = lo.map((v, k) => hi[k] - v);
  if (Math.min(...d) <= 0.2) return [];
  const T = new TriBox(soupOf(solid)), V = d[0] * d[1] * d[2];
  // Fine enough that no groove of the outside slips between the samples, within reason for large parts.
  const e = Math.max(Math.min(wall * 0.7, Math.max(...d) / 24), Math.cbrt((2 * V) / 3e6), 0.25);
  // Blocks that lie deep inside or outside as a whole are answered from their middle.
  const B = e * 6, half = (B * Math.sqrt(3)) / 2, N = d.map((v) => Math.ceil(v / B) + 3), known = new Float32Array(N[0] * N[1] * N[2]).fill(NaN);
  const f = (p: ArrayLike<number>): number => {
    const x = p[0], y = p[1], z = p[2], i = Math.max(0, Math.min(N[0] - 1, Math.floor((x - lo[0]) / B) + 1)), j = Math.max(0, Math.min(N[1] - 1, Math.floor((y - lo[1]) / B) + 1)), k = Math.max(0, Math.min(N[2] - 1, Math.floor((z - lo[2]) / B) + 1)), c = (i * N[1] + j) * N[2] + k;
    let v = known[c];
    if (v !== v) { const mx = lo[0] + (i - 0.5) * B, my = lo[1] + (j - 0.5) * B, mz = lo[2] + (k - 0.5) * B; v = T.distance(mx, my, mz); known[c] = v = T.inside(mx, my, mz) ? v : -v; }
    if (v - half > wall + e * 2) return v - half - wall;
    if (v + half < 0) return -wall + v + half;
    const q = T.distance(x, y, z);
    if (q <= wall) return q - wall; // on either side of the surface this is not hollow
    return (Math.abs(v) > half ? v > 0 : T.inside(x, y, z)) ? q - wall : -q - wall;
  };
  const all = keep(M.Manifold.levelSet(f as never, { min: lo as V3, max: hi as V3 }, e, 0, Math.min(0.02, wall / 50)));
  if (all.isEmpty()) return [];
  return keep(all.simplify(Math.min(0.03, wall / 40))).decompose().map(keep).filter((c) => c.volume() > Math.max(8, wall ** 3)).sort((p, q) => q.volume() - p.volume());
}

/** Cylinders (or prisms) from just outside the wall to just inside the cavity. */
export function drill(M: ManifoldToplevel, solid: Manifold, spaces: Manifold[], h: Drain, up: V3, keep: Keep): { tools: Manifold[]; holes: DrilledHole[]; opened: Set<number>; missed: number } {
  const r = h.dia / 2, R = cornerRadius(h.dia, h.shape), tools: Manifold[] = [], holes: DrilledHole[] = [], opened = new Set<number>();
  let missed = 0;
  const bore = (F: number[], z0: number, z1: number): void => { tools.push(keep(keep(keep(keep(M.Manifold.cylinder(z1 - z0, R, R, SIDES[h.shape])).rotate(0, 0, h.shape === 'square' ? 45 : 0)).translate(0, 0, z0)).transform(F as never))); };
  const on = (F: number[], x: number, y: number, z: number): V3 => [0, 1, 2].map((k) => F[k] * x + F[4 + k] * y + F[8 + k] * z + F[12 + k]) as V3, ring = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
  if (h.at) {
    const T = spaces.map((s) => new TriBox(soupOf(s))), S = new TriBox(soupOf(solid));
    for (const { p, n } of h.at) {
      const F = frameOf(n, 0, up, p), go = (i: number, x: number, y: number): number => { const q = on(F, x, y, 0.01); return T[i].first(q[0], q[1], q[2], -n[0], -n[1], -n[2]) - 0.01; };
      let best = -1, deep = Infinity;
      T.forEach((_, i) => { const d = go(i, 0, 0); if (d < deep) { deep = d; best = i; } });
      // Beyond the far side of the wall the drill would come out somewhere else first.
      const wall = ((): number => { const q = on(F, 0, 0, -0.01); return S.first(q[0], q[1], q[2], -n[0], -n[1], -n[2]); })();
      if (best < 0 || deep > wall) { missed++; continue; }
      let end = deep;
      for (const [x, y] of ring) { const d = go(best, x * r, y * r); if (d < deep + h.dia * 1.5) end = Math.max(end, d); }
      bore(F, -end - 0.3, r + 0.6);
      holes.push({ at: p, out: n, deep }); opened.add(best);
    }
    return { tools, holes, opened, missed };
  }
  // Turned so that the bed is below.
  const F = frameOf(up, 0, [0, 1, 0]), I = invert(F), S = new TriBox(soupOf(keep(solid.transform(I as never))));
  spaces.forEach((s, space) => {
    const t = keep(s.transform(I as never)), T = new TriBox(soupOf(t)), b = t.boundingBox(), z = b.min[2] - 1000, w = [b.max[0] - b.min[0], b.max[1] - b.min[1]], step = Math.max(0.5, Math.min(h.dia / 2, Math.max(...w) / 12), Math.max(...w) / 48);
    const list: { x: number; y: number; z0: number; z1: number; c: number; whole: boolean }[] = [];
    const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2, nx = Math.floor(w[0] / 2 / step), ny = Math.floor(w[1] / 2 / step);
    for (let i = -nx; i <= nx; i++) for (let j = -ny; j <= ny; j++) {
      const x = cx + i * step + 1e-4, y = cy + j * step + 2e-4;
      const c = T.first(x, y, z, 0, 0, 1) + z, a = S.first(x, y, z, 0, 0, 1) + z;
      if (!Number.isFinite(c) || !Number.isFinite(a) || a > c) continue;
      let z0 = a, z1 = c, whole = true;
      for (const [u, v] of ring) { const e = T.first(x + u * r, y + v * r, z, 0, 0, 1) + z, g = S.first(x + u * r, y + v * r, z, 0, 0, 1) + z; if (Number.isFinite(g)) z0 = Math.min(z0, g); if (Number.isFinite(e) && e - c < h.dia * 2) z1 = Math.max(z1, e); else whole = false; }
      list.push({ x, y, z0, z1, c, whole });
    }
    let fit = list.filter((q) => q.whole);
    if (!fit.length) fit = list;
    if (!fit.length) return;
    const low = Math.min(...fit.map((q) => q.c)), best = fit.filter((q) => q.c < low + Math.max(0.6, h.dia * 0.15)), mx = best.reduce((a, q) => a + q.x, 0) / best.length, my = best.reduce((a, q) => a + q.y, 0) / best.length;
    const gap = (q: { x: number; y: number }, l: { x: number; y: number }[]): number => Math.min(...l.map((p) => Math.hypot(p.x - q.x, p.y - q.y)));
    // One hole goes to the middle, several as far apart as the floor allows.
    const used = [best.reduce((a, q) => ((h.count > 1 ? Math.hypot(q.x - mx, q.y - my) > Math.hypot(a.x - mx, a.y - my) : Math.hypot(q.x - mx, q.y - my) < Math.hypot(a.x - mx, a.y - my)) ? q : a))];
    while (used.length < h.count) { const q = best.reduce((a, c) => (gap(c, used) > gap(a, used) ? c : a)); if (gap(q, used) < h.dia * 1.5) break; used.push(q); }
    for (const q of used) { bore(on16(F, q.x, q.y), q.z0 - 1, q.z1 + 0.3); const a = S.first(q.x, q.y, z, 0, 0, 1) + z; holes.push({ at: on(F, q.x, q.y, a), out: [-up[0], -up[1], -up[2]], deep: q.c - a }); }
    opened.add(space);
  });
  return { tools, holes, opened, missed };
}
/** A frame moved within its own plane. */
const on16 = (F: number[], x: number, y: number): number[] => [...F.slice(0, 12), F[0] * x + F[4] * y + F[12], F[1] * x + F[5] * y + F[13], F[2] * x + F[6] * y + F[14], 1];
