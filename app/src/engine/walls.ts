/**
 * walls.ts: STAGE 2, perimeters.
 *
 * Bead model: a bead of width w occupies a w × h rectangle, so neighbouring beads sit
 * exactly w apart and extruded volume = length · w · h (the same formula that computes E).
 * The outer wall's centre-line is therefore inset w/2 from the model surface, and every
 * further wall is inset by the mean of its own width and its neighbour's.
 */
import { areaOf, diff, EdgeIndex, ExPoly, flat, offset, offset2, Path, Paths, Pt, SCALE, toExPolys } from './geom';
import { AxisNode, Bead, pushBead, thinBeads } from './medial';

/** `ws`, when present, gives a width per vertex; otherwise the whole loop is `w` wide. */
export interface WallLoop { pts: Path; w: number; ws?: number[]; depth: number; hole: boolean }
/** Variable-width bead. `outer` marks thin walls that are visible from outside. */
export interface WallBead extends Bead { outer: boolean }
export interface WallSet { loops: WallLoop[]; beads: WallBead[]; inner: Paths }

export interface WallParams {
  count: number;
  wOuter: number;
  wInner: number;
  /** variable-width beads in thin walls and gaps */
  arachne: boolean;
  /** thinnest wall that is still printed, units */
  minFeature: number;
  /** narrowest bead for visible thin walls, units */
  minBead: number;
  /** narrowest gap worth filling, units */
  minGap: number;
}

/** Narrowest gap worth closing by making the walls beside it a little wider. */
const HAIR = 0.035 * SCALE;

export function buildWalls(island: ExPoly, p: WallParams): WallSet {
  const P = flat(island);
  const loops: WallLoop[] = [], beads: WallBead[] = [];
  if (p.count <= 0) return { loops, beads, inner: P };
  const { wOuter: w0, wInner: w1 } = p;
  const e0 = w0 * 0.02, e1 = w1 * 0.02;
  let solid: EdgeIndex | undefined;

  /** `touching` = index of the first loop that borders the gap being filled. */
  const fillThin = (area: Paths, w: number, outer: boolean, touching = 0): void => {
    if (!area.length) return;
    const share = p.arachne && !outer, min = outer ? p.minFeature : share ? HAIR : p.minGap;
    const clean = offset2(area, -min / 2, min / 2);
    if (!clean.length) return;
    solid ??= new EdgeIndex(P);
    const absorb: AxisNode[] = [], shut: Paths = [];
    for (const ex of toExPolys(clean)) {
      if (areaOf(flat(ex)) < min * w * 1.2) continue;
      // Between the two sides of an outer wall, out of sight: a gap like any other.
      if (outer && loops.length && !ex.outer.some((q) => solid!.nearest(q.x, q.y, w * 0.25))) { shut.push(...flat(ex)); continue; }
      for (const b of thinBeads(ex, {
        width: w, minThickness: min * 0.9, minBead: outer ? p.minBead : min * 0.9,
        split: p.arachne ? 1.55 * w : 2.05 * w, minLength: outer ? 0.6 * w : 1.2 * w, dot: 0.4 * w, solid,
        absorbBelow: share ? p.minBead : 0, absorb,
      })) beads.push({ ...b, outer });
    }
    if (shut.length) fillThin(shut, w, false, touching);
    if (absorb.length) for (let i = touching; i < loops.length; i++) loops[i] = widen(loops[i], absorb);
  };

  // --- outer wall ------------------------------------------------------
  // Shrinking by a full width and growing back by half keeps the centre-line only where
  // two beads really fit side by side (thickness >= 2w). The rest becomes "thin area".
  let line = offset2(P, -(w0 - e0), w0 / 2 - e0);
  for (const l of line) loops.push(loop(l, w0, 0));
  fillThin(line.length ? diff(P, offset(line, w0 / 2)) : P, w0, true);

  // --- inner walls -----------------------------------------------------
  let wPrev = w0, ring = 0; // `ring` = index of the first loop of the previous wall
  let edge = offset(line, -w0 / 2); // inner boundary of the last wall
  for (let k = 1; k < p.count && line.length; k++) {
    const s = (wPrev + w1) / 2;
    const nx = offset2(line, -(s + w1 / 2 - e1), w1 / 2 - e1);
    const here = loops.length;
    for (const l of nx) loops.push(loop(l, w1, k));
    fillThin(nx.length ? diff(edge, offset(nx, w1 / 2)) : edge, w1, false, ring);
    ring = here;
    line = nx;
    wPrev = w1;
    edge = offset(line, -w1 / 2);
  }

  // --- leftover interior ------------------------------------------------
  // Pockets too narrow for infill lines are finished with variable-width beads as well.
  let inner = edge;
  if (inner.length) {
    const wide = offset2(inner, -w1 * 0.98, w1 * 0.98);
    fillThin(wide.length ? diff(inner, wide) : inner, w1, false, ring);
    inner = wide;
  }
  return { loops, beads, inner };
}

/**
 * Arachne's "distributed beading" for slivers. A gap of thickness t that is too narrow for its
 * own bead is split between the two walls facing it: each grows by t/2, and because its far
 * edge must stay put, its centre-line moves t/4 towards the gap.
 */
function widen(l: WallLoop, nodes: AxisNode[]): WallLoop {
  const n = l.pts.length, cell = 0.6 * SCALE, reach = l.w / 2 + 0.05 * SCALE;
  const grid = new Map<number, AxisNode[]>();
  const key = (x: number, y: number): number => Math.floor(x / cell) * 1048583 + Math.floor(y / cell);
  for (const a of nodes) { const k = key(a.x, a.y); (grid.get(k) ?? grid.set(k, []).get(k)!).push(a); }
  const find = (x: number, y: number): AxisNode | null => {
    let b: AxisNode | null = null, bd = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const a of grid.get(key(x + i * cell, y + j * cell)) ?? []) {
        const d = Math.hypot(a.x - x, a.y - y);
        if (d < bd && d <= reach + a.t / 2) { bd = d; b = a; }
      }
    }
    return b;
  };
  // Edges with no gap anywhere near them are passed through untouched.
  const touches = (a: Pt, b: Pt): boolean => {
    const x0 = Math.floor(Math.min(a.x, b.x) / cell) - 1, x1 = Math.floor(Math.max(a.x, b.x) / cell) + 1;
    const y0 = Math.floor(Math.min(a.y, b.y) / cell) - 1, y1 = Math.floor(Math.max(a.y, b.y) / cell) + 1;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return true;
    for (let u = x0; u <= x1; u++) for (let v = y0; v <= y1; v++) if (grid.has(u * 1048583 + v)) return true;
    return false;
  };
  const pts: Path = [], nx: number[] = [], ny: number[] = [], left: number[] = [], right: number[] = [];
  let any = false;
  for (let i = 0; i < n; i++) {
    const a = l.pts[i], b = l.pts[(i + 1) % n], len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (!touches(a, b)) { pts.push(a); nx.push(-(b.y - a.y) / len); ny.push((b.x - a.x) / len); left.push(0); right.push(0); continue; }
    const m = Math.max(1, Math.ceil(len / (0.25 * SCALE)));
    const ux = -(b.y - a.y) / len, uy = (b.x - a.x) / len; // left normal
    for (let j = 0; j < m; j++) {
      const x = a.x + ((b.x - a.x) * j) / m, y = a.y + ((b.y - a.y) * j) / m;
      const q = find(x, y);
      pts.push({ x, y }); nx.push(ux); ny.push(uy);
      const onLeft = q ? (q.x - x) * ux + (q.y - y) * uy > 0 : false;
      left.push(q && onLeft ? q.t : 0); right.push(q && !onLeft ? q.t : 0);
      if (q) any = true;
    }
  }
  if (!any) return l;
  const k = pts.length;
  const blur = (v: number[]): number[] => v.map((_, i) => (v[(i + k - 1) % k] + 2 * v[i] + v[(i + 1) % k]) / 4);
  const L = blur(left), R = blur(right);
  const moved = pts.map((q, i) => {
    // At a corner use the mean of both adjoining normals so the shift is continuous.
    const h = (i + k - 1) % k;
    let mx = nx[i] + nx[h], my = ny[i] + ny[h];
    const c = (mx * mx + my * my) / 2 || 1;
    mx /= c; my /= c;
    const s = (L[i] - R[i]) / 4;
    return { x: q.x + mx * s, y: q.y + my * s };
  });
  const tmp: Bead[] = [];
  pushBead([...moved, moved[0]], [...moved.map((_, i) => l.w + (L[i] + R[i]) / 2), l.w + (L[0] + R[0]) / 2], true, tmp);
  return tmp.length ? { ...l, pts: tmp[0].pts, ws: tmp[0].w } : l;
}

function loop(pts: Path, w: number, depth: number): WallLoop {
  let a = 0;
  for (let i = 0, n = pts.length, j = n - 1; i < n; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y);
  return { pts, w, depth, hole: a < 0 };
}
export const MIN_ISLAND = 0.02 * SCALE * SCALE;
