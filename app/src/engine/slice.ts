/**
 * slice.ts: STAGE 1, plane-mesh intersection.
 *
 * Each layer of thickness h is represented by the cross-section at its MID-height
 * (z_bottom + h/2). Sampling the middle instead of the top or bottom halves the
 * worst-case stair-step error on slopes and never coincides with flat CAD faces,
 * which normally sit on multiples of the layer height.
 */
import { IndexedMesh } from './mesh';
import { area, Path, Paths, SCALE, simplifyClosed, unionPositive } from './geom';

/** A painted stretch of contour: polyline on the surface plus its filament slot. */
export interface PaintRun { pts: Path; slot: number }
export interface RawLayer { loops: Paths; paint: PaintRun[] }
export interface SliceResult { layers: RawLayer[]; gapsClosed: number }

/**
 * Intersect a mesh with every plane in `zs` (ascending, mm).
 *
 * For a triangle wound CCW from outside, walk its edges: the edge going DOWN through
 * the plane yields the segment's start, the edge going UP yields its end. That puts
 * the solid on the left, so outer contours come out CCW and holes CW automatically.
 *
 * Vertices exactly on the plane count as "above" (z >= plane). This half-open rule
 * means each crossed triangle gives exactly one segment, never zero or two.
 */
export function sliceMesh(mesh: IndexedMesh, zs: Float64Array, tolerance: number): SliceResult {
  const { verts: V, tris: T, triEdges: E, nEdges, paint } = mesh;
  const nL = zs.length, nT = T.length / 3;

  // ---- bucket (triangle → layers) ------------------------------------
  const first = new Int32Array(nT), last = new Int32Array(nT);
  const counts = new Uint32Array(nL + 1);
  const lower = (z: number): number => { // first index with zs[i] > z
    let a = 0, b = nL;
    while (a < b) { const m = (a + b) >> 1; if (zs[m] > z) b = m; else a = m + 1; }
    return a;
  };
  for (let t = 0; t < nT; t++) {
    const a = V[T[t * 3] * 3 + 2], b = V[T[t * 3 + 1] * 3 + 2], c = V[T[t * 3 + 2] * 3 + 2];
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c);
    const i0 = lower(lo), i1 = lower(hi); // planes with lo < z <= hi
    first[t] = i0; last[t] = i1;
    for (let i = i0; i < i1; i++) counts[i + 1]++;
  }
  for (let i = 0; i < nL; i++) counts[i + 1] += counts[i];
  const bucket = new Uint32Array(counts[nL]);
  const fill = counts.slice();
  for (let t = 0; t < nT; t++) for (let i = first[t]; i < last[t]; i++) bucket[fill[i]++] = t;

  // ---- per-layer stitching --------------------------------------------
  // Consecutive segments share a mesh edge, so linking is a table lookup on edge ids.
  const startSeg = new Int32Array(nEdges), stampS = new Int32Array(nEdges).fill(-1);
  const layers: RawLayer[] = new Array(nL);
  let gapsClosed = 0;
  const pt = (e: number, a: number, b: number, z: number): { x: number; y: number } => {
    // Always interpolate from the lower-numbered vertex so both neighbours get identical coordinates.
    if (a > b) { const t = a; a = b; b = t; }
    const za = V[a * 3 + 2], zb = V[b * 3 + 2], t = (z - za) / (zb - za);
    return {
      x: Math.round((V[a * 3] + (V[b * 3] - V[a * 3]) * t) * SCALE),
      y: Math.round((V[a * 3 + 1] + (V[b * 3 + 1] - V[a * 3 + 1]) * t) * SCALE),
    };
  };
  for (let L = 0; L < nL; L++) {
    const z = zs[L], b0 = counts[L], n = counts[L + 1] - b0;
    const from = new Int32Array(n), to = new Int32Array(n), next = new Int32Array(n).fill(-1);
    const P: Path = new Array(n);
    const Q: Path = new Array(n);
    const col = paint ? new Uint8Array(n) : null;
    const dup: number[] = [];
    let m = 0;
    for (let i = 0; i < n; i++) {
      const t = bucket[b0 + i], o = t * 3;
      const v = [T[o], T[o + 1], T[o + 2]];
      const up = [V[v[0] * 3 + 2] >= z, V[v[1] * 3 + 2] >= z, V[v[2] * 3 + 2] >= z];
      let s = -1, d = -1;
      for (let k = 0; k < 3; k++) {
        const k1 = k === 2 ? 0 : k + 1;
        if (up[k] && !up[k1]) s = k; else if (!up[k] && up[k1]) d = k;
      }
      if (s < 0 || d < 0) continue;
      const es = E[o + s], ed = E[o + d];
      P[m] = pt(es, v[s], v[s === 2 ? 0 : s + 1], z);
      Q[m] = pt(ed, v[d], v[d === 2 ? 0 : d + 1], z);
      from[m] = es; to[m] = ed;
      if (col) col[m] = paint![t];
      if (stampS[es] === L) dup.push(m); else { stampS[es] = L; startSeg[es] = m; }
      m++;
    }
    const usedStart = new Uint8Array(m);
    for (let i = 0; i < m; i++) {
      const e = to[i];
      if (stampS[e] === L) {
        let s = startSeg[e];
        if (usedStart[s]) { // non-manifold edge: look for another segment starting here
          s = -1;
          for (const k of dup) if (from[k] === e && !usedStart[k]) { s = k; break; }
        }
        if (s >= 0) { next[i] = s; usedStart[s] = 1; }
      }
    }
    // Walk chains: open ones first (from segments nobody points at), then closed loops.
    const seen = new Uint8Array(m);
    const loops: Path[] = [];
    const loopCols: number[][] = [];
    const open: { pts: Path; cols: number[] }[] = [];
    const walk = (s: number): { pts: Path; cols: number[]; closed: boolean } => {
      const pts: Path = [P[s]], cols: number[] = [];
      let i = s;
      for (;;) {
        seen[i] = 1;
        cols.push(col ? col[i] : 0);
        const j = next[i];
        if (j === s) return { pts, cols, closed: true };
        pts.push(Q[i]);
        if (j < 0 || seen[j]) return { pts, cols, closed: false };
        i = j;
      }
    };
    for (let i = 0; i < m; i++) if (!seen[i] && !usedStart[i]) { const w = walk(i); open.push(w); }
    for (let i = 0; i < m; i++) if (!seen[i]) {
      const w = walk(i);
      if (w.closed) { loops.push(w.pts); loopCols.push(w.cols); } else open.push(w);
    }
    if (open.length) gapsClosed += joinOpen(open, loops, loopCols);

    const runs: PaintRun[] = [];
    if (col) for (let k = 0; k < loops.length; k++) paintRuns(loops[k], loopCols[k], runs);
    const clean: Paths = [];
    for (const l of loops) {
      const s = simplifyClosed(dedupe(l), tolerance);
      if (s.length >= 3) clean.push(s);
    }
    layers[L] = { loops: unionPositive(clean).filter((p) => Math.abs(area(p)) > 0.0004 * SCALE * SCALE), paint: runs };
  }
  return { layers, gapsClosed };
}

function dedupe(p: Path): Path {
  const out: Path = [];
  for (const q of p) { const l = out[out.length - 1]; if (!l || l.x !== q.x || l.y !== q.y) out.push(q); }
  while (out.length > 1 && out[0].x === out[out.length - 1].x && out[0].y === out[out.length - 1].y) out.pop();
  return out;
}

/**
 * Close contours of non-watertight meshes. Loose ends are matched in rounds, first within
 * 20 µm (sloppy vertices), then in growing steps, finally at any distance: a missing flat
 * triangle leaves a gap whose correct repair is exactly the straight line across it.
 * Each round matches nearest pairs first and is close to linear in the number of chains.
 */
function joinOpen(open: { pts: Path; cols: number[] }[], loops: Path[], loopCols: number[][]): number {
  let list = open, closed = 0;
  for (const mm of [0.02, 0.1, 0.5, 2, Infinity]) {
    const n = list.length;
    if (!n) break;
    const tol = mm * SCALE, pairs: { d: number; i: number; j: number }[] = [];
    const end = (i: number): Path[0] => list[i].pts[list[i].pts.length - 1];
    if (mm === Infinity) {
      if (n > 700) break; // rubble, not a contour
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const e = end(i), s = list[j].pts[0]; pairs.push({ d: Math.hypot(e.x - s.x, e.y - s.y), i, j }); }
    } else {
      const grid = new Map<number, number[]>();
      const key = (x: number, y: number): number => x * 4194304 + y;
      list.forEach((c, j) => { const k = key(Math.floor(c.pts[0].x / tol), Math.floor(c.pts[0].y / tol)); (grid.get(k) ?? grid.set(k, []).get(k)!).push(j); });
      for (let i = 0; i < n; i++) {
        const e = end(i), cx = Math.floor(e.x / tol), cy = Math.floor(e.y / tol);
        for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const j of grid.get(key(cx + u, cy + v)) ?? []) {
          const s = list[j].pts[0], d = Math.hypot(e.x - s.x, e.y - s.y);
          // A short chain must not bite its own tail while longer neighbours are within reach.
          if (d <= tol && (i !== j || list[i].pts.length > 3)) pairs.push({ d, i, j });
        }
      }
    }
    pairs.sort((p, q) => p.d - q.d);
    const to = new Int32Array(n).fill(-1), from = new Int32Array(n).fill(-1);
    for (const p of pairs) if (to[p.i] < 0 && from[p.j] < 0) { to[p.i] = p.j; from[p.j] = p.i; closed++; }
    const next: typeof list = [], seen = new Uint8Array(n);
    const follow = (s: number): void => {
      const pts: Path = [], cols: number[] = [];
      let i = s;
      do {
        seen[i] = 1;
        for (const q of list[i].pts) pts.push(q);
        for (const c of list[i].cols) cols.push(c);
        i = to[i];
        if (i >= 0) cols.push(0); // the bridging segment carries no paint
      } while (i >= 0 && !seen[i]);
      if (i === s) { if (pts.length > 2) { loops.push(pts); loopCols.push(cols); } } else next.push({ pts, cols });
    };
    for (let i = 0; i < n; i++) if (!seen[i] && from[i] < 0) follow(i);
    for (let i = 0; i < n; i++) if (!seen[i]) follow(i);
    list = next;
  }
  return closed;
}

/** Group consecutive contour segments that carry the same painted filament. */
function paintRuns(loop: Path, cols: number[], out: PaintRun[]): void {
  const n = loop.length;
  if (!cols.some((c) => c > 0)) return;
  let s = 0;
  while (s < n && cols[s] === cols[(s + n - 1) % n]) s++;
  if (s === n) { out.push({ pts: [...loop, loop[0]], slot: cols[0] }); return; }
  for (let i = 0; i < n;) {
    const a = (s + i) % n, c = cols[a];
    const pts: Path = [loop[a]];
    let k = 0;
    while (i + k < n && cols[(a + k) % n] === c) { k++; pts.push(loop[(a + k) % n]); }
    if (c > 0) out.push({ pts, slot: c });
    i += k;
  }
}
