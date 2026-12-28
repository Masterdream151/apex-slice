/**
 * geom.ts: 2D computational-geometry kernel shared by every slicing stage.
 *
 * COORDINATES
 *   All polygon maths runs on integers: 1 mm = SCALE units (0.1 µm resolution).
 *   Integers keep Clipper2's sweep-line predicates exact, so islands, holes and
 *   shared edges never develop floating-point cracks. A 350 mm bed is 3.5e6 units;
 *   the largest cross product is ~1.2e13, far below the 2^53 limit of a JS double.
 *
 * WINDING
 *   Y points up. Outer contours are counter-clockwise (positive area) and holes
 *   are clockwise (negative area). "Solid is always on the left of the path."
 */
import { Clipper64, ClipperOffset, ClipType, EndType, FillRule, JoinType, PathType } from 'clipper2-ts';

export const SCALE = 10000;
/** mm → integer units */
export const U = (mm: number): number => Math.round(mm * SCALE);
/** integer units → mm */
export const MM = (u: number): number => u / SCALE;

export interface Pt { x: number; y: number }
export type Path = Pt[];
export type Paths = Path[];
export interface Box { x0: number; y0: number; x1: number; y1: number }
/** One connected island: a CCW outer contour plus its CW holes. */
export interface ExPoly { outer: Path; holes: Paths }

/* ------------------------------------------------------------------ */
/* Measurement                                                         */
/* ------------------------------------------------------------------ */

/** Signed area by the shoelace formula (units²). Positive = CCW. */
export function area(p: Path): number {
  let a = 0;
  for (let i = 0, n = p.length, j = n - 1; i < n; j = i++) a += (p[j].x - p[i].x) * (p[j].y + p[i].y);
  return a / 2;
}
export function areaOf(ps: Paths): number {
  let a = 0;
  for (const p of ps) a += area(p);
  return a;
}
export function boxOf(ps: Paths): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ps) for (const q of p) {
    if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x;
    if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y;
  }
  return { x0, y0, x1, y1 };
}
export const boxPath = (p: Path): Box => boxOf([p]);
export const boxesTouch = (a: Box, b: Box, m = 0): boolean =>
  a.x0 - m <= b.x1 && b.x0 - m <= a.x1 && a.y0 - m <= b.y1 && b.y0 - m <= a.y1;
export function pathLength(p: Path, closed: boolean): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  if (closed && p.length > 1) l += Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y);
  return l;
}
export const reversed = (p: Path): Path => p.slice().reverse();

/* ------------------------------------------------------------------ */
/* Clipper2 wrappers                                                   */
/* ------------------------------------------------------------------ */

function sweep(op: ClipType, subj: Paths, clip: Paths | null, rule: FillRule): Paths {
  const c = new Clipper64();
  c.preserveCollinear = false;
  c.addPaths(subj as never, PathType.Subject);
  if (clip && clip.length) c.addPaths(clip as never, PathType.Clip);
  const out: Paths = [];
  c.execute(op, rule, out as never);
  return out;
}

/**
 * Sort paths into groups whose bounding boxes, `margin` apart, do not touch. Such groups cannot
 * influence each other, so each is solved alone. This matters because a sweep line slows down
 * sharply when thousands of small islands (tree branches, for example) lie side by side.
 */
function groupsOf(ps: Paths, margin: number): number[][] {
  const n = ps.length, box = ps.map(boxPath), root = new Int32Array(n);
  for (let i = 0; i < n; i++) root[i] = i;
  const find = (a: number): number => { while (root[a] !== a) { root[a] = root[root[a]]; a = root[a]; } return a; };
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => box[a].x0 - box[b].x0);
  let live: number[] = [];
  for (const i of order) {
    const b = box[i];
    let k = 0;
    for (const j of live) {
      const q = box[j];
      if (q.x1 + margin < b.x0) continue;
      live[k++] = j;
      if (q.y0 <= b.y1 + margin && b.y0 <= q.y1 + margin) { const r = find(i), t = find(j); if (r !== t) root[r] = t; }
    }
    live.length = k; live.push(i);
  }
  const out = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const r = find(i), g = out.get(r); if (g) g.push(i); else out.set(r, [i]); }
  return [...out.values()];
}

function run(op: ClipType, subj: Paths, clip: Paths | null, rule: FillRule): Paths {
  const all = clip?.length ? subj.concat(clip) : subj;
  if (all.length > 12) {
    const groups = groupsOf(all, 2);
    if (groups.length > 1) {
      const out: Paths = [];
      for (const g of groups) {
        const a: Paths = [], b: Paths = [];
        for (const i of g) (i < subj.length ? a : b).push(all[i]);
        if (!a.length || (op === ClipType.Intersection && !b.length)) continue;
        const alone = a.length === 1 && !b.length && (op === ClipType.Difference || isConvex(a[0]));
        for (const p of alone ? a : sweep(op, a, b, rule)) out.push(p);
      }
      return out;
    }
  }
  return sweep(op, subj, clip, rule);
}

/** Counter-clockwise and turning left at every corner. */
function isConvex(p: Path): boolean {
  const n = p.length;
  if (n < 3 || n > 64) return false;
  let turn = 0;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[i + 1 < n ? i + 1 : i + 1 - n], c = p[i + 2 < n ? i + 2 : i + 2 - n];
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y, s = ux * vy - uy * vx;
    if (s <= 0) return false;
    turn += Math.atan2(s, ux * vx + uy * vy);
  }
  return turn < 6.5; // one full turn, not a star that winds twice
}
/** Shift the edges of one convex polygon. Null when Clipper has to do it: an edge would vanish or a corner is too sharp for the miter limit. */
function offsetConvex(p: Path, d: number, limit: number): Paths | null {
  if (!isConvex(p)) return null;
  // The largest circle inside a convex shape has a radius of at most 2 · area / perimeter.
  if (d < 0 && -d >= (2 * area(p)) / pathLength(p, true)) return [];
  const n = p.length, q: Path = new Array(n);
  let a = p[n - 1], b = p[0], l = Math.hypot(b.x - a.x, b.y - a.y), px = (b.y - a.y) / l, py = (a.x - b.x) / l; // outward normal of the edge before
  for (let i = 0; i < n; i++) {
    a = p[i]; b = p[i + 1 < n ? i + 1 : 0]; l = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = (b.y - a.y) / l, ny = (a.x - b.x) / l, k = 1 + px * nx + py * ny;
    if (d > 0 && 2 > k * limit * limit) return null;
    q[i] = { x: Math.round(a.x + (d * (px + nx)) / k), y: Math.round(a.y + (d * (py + ny)) / k) };
    px = nx; py = ny;
  }
  if (d < 0) for (let i = 0; i < n; i++) { const u = p[i], v = p[i + 1 < n ? i + 1 : 0], s = q[i], t = q[i + 1 < n ? i + 1 : 0]; if ((t.x - s.x) * (v.x - u.x) + (t.y - s.y) * (v.y - u.y) <= 0) return null; }
  return [q];
}

/** Edges bucketed by y: quick winding numbers and box tests against a large clip shape. */
class Rows {
  private y0 = Infinity; private h: number; private rows: number[][]; private e: number[] = [];
  constructor(paths: Paths) {
    let y1 = -Infinity, n = 0;
    for (const p of paths) for (const q of p) { if (q.y < this.y0) this.y0 = q.y; if (q.y > y1) y1 = q.y; n++; }
    const k = Math.max(1, Math.min(800, Math.ceil(n / 6)));
    this.h = Math.max(1, (y1 - this.y0) / k + 1e-6);
    this.rows = Array.from({ length: k }, () => []);
    for (const p of paths) for (let i = 0, m = p.length; i < m; i++) {
      const a = p[i], b = p[i + 1 < m ? i + 1 : 0], id = this.e.length;
      this.e.push(a.x, a.y, b.x, b.y);
      for (let r = this.row(Math.min(a.y, b.y)), t = this.row(Math.max(a.y, b.y)); r <= t; r++) this.rows[r].push(id);
    }
  }
  private row(y: number): number { return Math.max(0, Math.min(this.rows.length - 1, Math.floor((y - this.y0) / this.h))); }
  winding(x: number, y: number): number {
    const { e } = this;
    let w = 0;
    for (const i of this.rows[this.row(y)]) {
      const ay = e[i + 1], by = e[i + 3];
      if (ay > y === by > y) continue;
      if (x < ((e[i + 2] - e[i]) * (y - ay)) / (by - ay) + e[i]) w += by > ay ? 1 : -1;
    }
    return w;
  }
  touches(b: Box): boolean {
    const { e } = this;
    for (let r = this.row(b.y0), t = this.row(b.y1); r <= t; r++) for (const i of this.rows[r])
      if (Math.min(e[i], e[i + 2]) <= b.x1 && Math.max(e[i], e[i + 2]) >= b.x0 && Math.min(e[i + 1], e[i + 3]) <= b.y1 && Math.max(e[i + 1], e[i + 3]) >= b.y0) return true;
    return false;
  }
}
/**
 * Clip many scattered islands against another shape. Only islands near one of its edges need
 * real clipping; the others are wholly inside or outside, which a single point decides.
 */
function scattered(op: ClipType.Difference | ClipType.Intersection, islands: Paths, clip: Paths): Paths {
  const groups = groupsOf(islands, 2);
  if (groups.length < 12) return run(op, islands, clip, FillRule.NonZero);
  const idx = new Rows(clip), out: Paths = [], cut: Paths = [];
  for (const g of groups) {
    const ps = g.map((i) => islands[i]), b = boxOf(ps);
    if (idx.touches({ x0: b.x0 - 2, y0: b.y0 - 2, x1: b.x1 + 2, y1: b.y1 + 2 })) for (const p of ps) cut.push(p);
    else if ((idx.winding(ps[0][0].x, ps[0][0].y) !== 0) === (op === ClipType.Intersection)) for (const p of ps.length > 1 ? sweep(ClipType.Union, ps, null, FillRule.NonZero) : ps) out.push(p);
  }
  if (cut.length) for (const p of run(op, cut, near(clip, boxOf(cut)), FillRule.NonZero)) out.push(p);
  return out;
}

/** Drop clip paths that cannot influence the subject's neighbourhood (a cheap, exact speed-up). */
function near(clip: Paths, b: Box): Paths {
  const out: Paths = [];
  for (const p of clip) if (p.length > 2 && boxesTouch(boxPath(p), b, 2)) out.push(p);
  return out;
}

export function union(a: Paths, b?: Paths): Paths {
  const all = b && b.length ? a.concat(b) : a;
  if (!all.length) return [];
  return run(ClipType.Union, all, null, FillRule.NonZero);
}
/** Union that keeps only regions with winding > 0; used to resolve raw mesh cross-sections. */
export function unionPositive(a: Paths): Paths {
  return a.length ? run(ClipType.Union, a, null, FillRule.Positive) : [];
}
export function unionEvenOdd(a: Paths): Paths {
  return a.length ? run(ClipType.Union, a, null, FillRule.EvenOdd) : [];
}
export function diff(a: Paths, b: Paths): Paths {
  if (!a.length) return [];
  const c = b.length ? near(b, boxOf(a)) : b;
  if (!c.length) return a;
  return a.length > 24 ? scattered(ClipType.Difference, a, c) : run(ClipType.Difference, a, c, FillRule.NonZero);
}
export function inter(a: Paths, b: Paths): Paths {
  if (!a.length || !b.length) return [];
  const bb = boxOf(b);
  if (!boxesTouch(boxOf(a), bb)) return [];
  const s = near(a, bb);
  if (!s.length) return [];
  const c = near(b, boxOf(s));
  if (!c.length) return [];
  if (Math.max(s.length, c.length) > 24) return s.length > c.length ? scattered(ClipType.Intersection, s, c) : scattered(ClipType.Intersection, c, s);
  return run(ClipType.Intersection, s, c, FillRule.NonZero);
}

export type Join = 'miter' | 'round' | 'square';
const JT: Record<Join, JoinType> = { miter: JoinType.Miter, round: JoinType.Round, square: JoinType.Square };

/**
 * Offset closed polygons. Positive grows the solid, negative shrinks it.
 * Miter joins reproduce sharp corners exactly, which keeps a cube a cube after
 * any number of inset passes; round joins are used for clearances and brims.
 */
export function offset(ps: Paths, delta: number, join: Join = 'miter', miterLimit = 3): Paths {
  if (!ps.length) return [];
  if (Math.abs(delta) < 1) return ps;
  if (ps.length === 1) {
    const q = join === 'miter' || delta < 0 ? offsetConvex(ps[0], delta, miterLimit) : null;
    if (q) return q;
  } else if (ps.length > 8) {
    const groups = groupsOf(ps, delta > 0 ? 2 * delta * (join === 'miter' ? miterLimit : 1.5) + 4 : 2);
    if (groups.length > 1) return groups.flatMap((g) => offset(g.map((i) => ps[i]), delta, join, miterLimit));
  }
  const o = new ClipperOffset(miterLimit, join === 'round' ? 80 : 0);
  o.addPaths(ps as never, JT[join], EndType.Polygon);
  const out: Paths = [];
  o.execute(delta, out as never);
  return out;
}
/** Two consecutive offsets; the building block of morphological opening / closing. */
export function offset2(ps: Paths, d1: number, d2: number, join: Join = 'miter'): Paths {
  return offset(offset(ps, d1, join), d2, join);
}
/** Remove everything narrower than 2r. */
export const opening = (ps: Paths, r: number, join: Join = 'miter'): Paths => offset2(ps, -r, r, join);
/** Fill every slot narrower than 2r. */
export const closing = (ps: Paths, r: number, join: Join = 'miter'): Paths => offset2(ps, r, -r, join);

/** Thicken open polylines into closed polygons of half-width r. */
export function thicken(lines: Paths, r: number, end: 'butt' | 'round' | 'square' = 'butt'): Paths {
  if (!lines.length) return [];
  const o = new ClipperOffset(2, end === 'round' ? 80 : 0);
  o.addPaths(lines as never, end === 'round' ? JoinType.Round : JoinType.Miter,
    end === 'butt' ? EndType.Butt : end === 'round' ? EndType.Round : EndType.Square);
  const out: Paths = [];
  o.execute(r, out as never);
  return out;
}

/* ------------------------------------------------------------------ */
/* Nearest neighbour                                                    */
/* ------------------------------------------------------------------ */

/** Hands out points in greedy nearest-first order; a coarse grid keeps thousands of them quick. */
export class Nearest {
  private cells = new Map<number, number[]>(); private size = 1; private left: number; private built = 0;
  private gone: Uint8Array;
  constructor(private x: ArrayLike<number>, private y: ArrayLike<number>) { this.left = x.length; this.gone = new Uint8Array(x.length); this.build(); }
  private key(cx: number, cy: number): number { return cx * 1048576 + cy; }
  private build(): void {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.x.length; i++) if (!this.gone[i]) { x0 = Math.min(x0, this.x[i]); x1 = Math.max(x1, this.x[i]); y0 = Math.min(y0, this.y[i]); y1 = Math.max(y1, this.y[i]); }
    this.size = Math.max(1, Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / Math.max(1, this.left)) * 1.5, Math.max(x1 - x0, y1 - y0) / 500);
    this.cells.clear(); this.built = this.left;
    for (let i = 0; i < this.x.length; i++) if (!this.gone[i]) { const k = this.key(Math.floor(this.x[i] / this.size), Math.floor(this.y[i] / this.size)), c = this.cells.get(k); if (c) c.push(i); else this.cells.set(k, [i]); }
  }
  remove(i: number): void { if (!this.gone[i]) { this.gone[i] = 1; this.left--; } }
  /** Index of the closest remaining point, or -1. */
  find(px: number, py: number): number {
    if (!this.left) return -1;
    if (this.left < this.built / 4) this.build();
    let best = -1, bd = Infinity;
    const s = this.size, cx = Math.floor(px / s), cy = Math.floor(py / s);
    const test = (ux: number, uy: number): void => { for (const i of this.cells.get(this.key(ux, uy)) ?? []) if (!this.gone[i]) { const d = (this.x[i] - px) ** 2 + (this.y[i] - py) ** 2; if (d < bd) { bd = d; best = i; } } };
    for (let r = 0; r < 40; r++) {
      if (best >= 0 && ((r - 1) * s) ** 2 > bd) return best;
      for (let u = -r; u <= r; u++) { test(cx + u, cy - r); if (r) test(cx + u, cy + r); }
      for (let v = 1 - r; v < r; v++) { test(cx - r, cy + v); test(cx + r, cy + v); }
    }
    // Far from everything that is left: look at all of it once.
    for (let i = 0; i < this.x.length; i++) if (!this.gone[i]) { const d = (this.x[i] - px) ** 2 + (this.y[i] - py) ** 2; if (d < bd) { bd = d; best = i; } }
    return best;
  }
}

/* ------------------------------------------------------------------ */
/* Nesting                                                             */
/* ------------------------------------------------------------------ */

/** Even-odd ray cast against one contour. */
export function inPath(x: number, y: number, p: Path): boolean {
  let c = false;
  for (let i = 0, n = p.length, j = n - 1; i < n; j = i++) {
    const a = p[i], b = p[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
export function inPaths(x: number, y: number, ps: Paths): boolean {
  let c = false;
  for (const p of ps) if (inPath(x, y, p)) c = !c;
  return c;
}

/** Split a flat, non-overlapping path set into islands, handing each hole to its tightest parent. */
export function toExPolys(ps: Paths): ExPoly[] {
  const outers: { ex: ExPoly; box: Box; a: number }[] = [];
  const holes: Paths = [];
  for (const p of ps) {
    if (p.length < 3) continue;
    const a = area(p);
    if (a > 0) outers.push({ ex: { outer: p, holes: [] }, box: boxPath(p), a });
    else if (a < 0) holes.push(p);
  }
  if (outers.length === 1) { outers[0].ex.holes = holes; return [outers[0].ex]; }
  outers.sort((m, n) => m.a - n.a);
  for (const h of holes) {
    const hb = boxPath(h);
    for (const o of outers) {
      if (hb.x0 < o.box.x0 || hb.x1 > o.box.x1 || hb.y0 < o.box.y0 || hb.y1 > o.box.y1) continue;
      // A hole vertex may sit exactly on the parent's outline, so let several vertices vote.
      let vote = 0;
      const step = Math.max(1, Math.floor(h.length / 5));
      for (let i = 0; i < h.length; i += step) vote += inPath(h[i].x + 0.31, h[i].y + 0.17, o.ex.outer) ? 1 : -1;
      if (vote > 0) { o.ex.holes.push(h); break; }
    }
  }
  return outers.map((o) => o.ex);
}
export const flat = (e: ExPoly): Paths => [e.outer, ...e.holes];

/* ------------------------------------------------------------------ */
/* Simplification                                                      */
/* ------------------------------------------------------------------ */

/** Douglas-Peucker on an index range; marks survivors in `keep`. */
function dp(p: Path, i0: number, i1: number, tol2: number, keep: Uint8Array): void {
  const stack = [i0, i1];
  const n = p.length;
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!;
    if (b - a < 2) continue;
    const A = p[a % n], B = p[b % n];
    const dx = B.x - A.x, dy = B.y - A.y, l2 = dx * dx + dy * dy;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const q = p[i % n];
      let ex = q.x - A.x, ey = q.y - A.y;
      if (l2 > 0) {
        let t = (ex * dx + ey * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        ex -= t * dx; ey -= t * dy;
      }
      const d = ex * ex + ey * ey;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol2) { keep[bi % n] = 1; stack.push(a, bi, bi, b); }
  }
}
export function simplifyClosed(p: Path, tol: number): Path {
  const n = p.length;
  if (n < 5) return p;
  // Anchor on the extreme-x vertex and the vertex farthest from it: both are always on the hull.
  let a = 0;
  for (let i = 1; i < n; i++) if (p[i].x < p[a].x) a = i;
  let b = a, best = -1;
  for (let i = 0; i < n; i++) {
    const d = (p[i].x - p[a].x) ** 2 + (p[i].y - p[a].y) ** 2;
    if (d > best) { best = d; b = i; }
  }
  const keep = new Uint8Array(n);
  keep[a] = keep[b] = 1;
  if (b < a) { const t = a; a = b; b = t; }
  dp(p, a, b, tol * tol, keep);
  dp(p, b, a + n, tol * tol, keep);
  const out: Path = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i]);
  return out;
}
export function simplifyOpen(p: Path, tol: number): Path {
  const n = p.length;
  if (n < 3) return p;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  dp(p, 0, n - 1, tol * tol, keep);
  const out: Path = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i]);
  return out;
}
export function simplifyAll(ps: Paths, tol: number, minArea = 0): Paths {
  const out: Paths = [];
  for (const p of ps) {
    const q = simplifyClosed(p, tol);
    if (q.length >= 3 && Math.abs(area(q)) > minArea) out.push(q);
  }
  return out;
}

/** Order-independent fingerprint, used to skip boolean work between identical layers. */
export function hashPaths(ps: Paths): number {
  let h = 0;
  for (const p of ps) {
    let a = 0, b = 0;
    for (const q of p) { a = (a + Math.imul(q.x | 0, 73856093)) | 0; b = (b + Math.imul((q.y | 0) ^ (q.x | 0), 19349663)) | 0; }
    h = (h + Math.imul(a ^ (b << 7) ^ p.length, 83492791)) | 0;
  }
  return h;
}

/* ------------------------------------------------------------------ */
/* EdgeIndex: uniform-grid acceleration for point / segment queries    */
/* ------------------------------------------------------------------ */

export interface Hit { t: number; e: number }

/**
 * Every polygon edge is binned into a uniform grid. Each cell also stores whether
 * a reference point inside it is solid, so `contains()` only has to count edge
 * crossings between the query point and that reference: O(edges in one cell).
 */
export class EdgeIndex {
  readonly paths: Paths;
  readonly n: number;
  readonly ax: Float64Array; readonly ay: Float64Array;
  readonly bx: Float64Array; readonly by: Float64Array;
  /** owning path and vertex index of each edge */
  readonly pi: Int32Array; readonly vi: Int32Array;
  readonly box: Box;
  private cs: number; private nx: number; private ny: number;
  private start: Int32Array; private items: Int32Array;
  private inside: Uint8Array;
  private stamp: Int32Array; private tick = 0;

  constructor(paths: Paths, cellHint = 0) {
    this.paths = paths;
    let n = 0;
    for (const p of paths) n += p.length;
    this.n = n;
    const ax = (this.ax = new Float64Array(n)), ay = (this.ay = new Float64Array(n));
    const bx = (this.bx = new Float64Array(n)), by = (this.by = new Float64Array(n));
    const pi = (this.pi = new Int32Array(n)), vi = (this.vi = new Int32Array(n));
    let e = 0;
    for (let k = 0; k < paths.length; k++) {
      const p = paths[k];
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[i + 1 === p.length ? 0 : i + 1];
        ax[e] = a.x; ay[e] = a.y; bx[e] = b.x; by[e] = b.y; pi[e] = k; vi[e] = i; e++;
      }
    }
    const box = (this.box = n ? boxOf(paths) : { x0: 0, y0: 0, x1: 1, y1: 1 });
    const w = box.x1 - box.x0 + 2, h = box.y1 - box.y0 + 2;
    const cs = (this.cs = Math.max(cellHint, Math.sqrt((w * h) / Math.max(4, n * 0.8)), Math.max(w, h) / 400, 50));
    const nx = (this.nx = Math.max(1, Math.ceil(w / cs))), ny = (this.ny = Math.max(1, Math.ceil(h / cs)));
    const count = new Int32Array(nx * ny + 1);
    const visit = (f: (c: number, e: number) => void): void => {
      for (let i = 0; i < n; i++) this.walk(ax[i], ay[i], bx[i], by[i], (c) => { f(c, i); });
    };
    visit((c) => { count[c + 1]++; });
    for (let i = 0; i < nx * ny; i++) count[i + 1] += count[i];
    this.start = count;
    const fill = count.slice();
    const items = (this.items = new Int32Array(count[nx * ny]));
    visit((c, i) => { items[fill[c]++] = i; });
    this.stamp = new Int32Array(n).fill(-1);
    // Reference-point parity, one scanline per grid row.
    const inside = (this.inside = new Uint8Array(nx * ny));
    const rows: number[][] = Array.from({ length: ny }, () => []);
    for (let i = 0; i < n; i++) {
      const y0 = Math.min(ay[i], by[i]), y1 = Math.max(ay[i], by[i]);
      if (y0 === y1) continue;
      let r0 = Math.floor((y0 - box.y0) / cs - 0.5137) - 1, r1 = Math.floor((y1 - box.y0) / cs - 0.5137) + 1;
      if (r0 < 0) r0 = 0; if (r1 >= ny) r1 = ny - 1;
      for (let r = r0; r <= r1; r++) {
        const y = this.refY(r);
        if ((ay[i] > y) !== (by[i] > y)) rows[r].push(ax[i] + ((bx[i] - ax[i]) * (y - ay[i])) / (by[i] - ay[i]));
      }
    }
    for (let r = 0; r < ny; r++) {
      const xs = rows[r].sort((a, b) => a - b);
      let k = 0;
      for (let c = 0; c < nx; c++) {
        const x = this.refX(c);
        while (k < xs.length && xs[k] < x) k++;
        inside[r * nx + c] = k & 1;
      }
    }
  }
  private refX(c: number): number { return this.box.x0 + (c + 0.4871) * this.cs; }
  private refY(r: number): number { return this.box.y0 + (r + 0.5137) * this.cs; }

  /** Visit every grid cell a segment may touch (row-wise span rasterisation, slightly conservative). */
  private walk(x0: number, y0: number, x1: number, y1: number, f: (c: number) => boolean | void): void {
    const { cs, nx, ny } = this;
    const gx = this.box.x0, gy = this.box.y0;
    if (y0 > y1) { let t = y0; y0 = y1; y1 = t; t = x0; x0 = x1; x1 = t; }
    let r0 = Math.floor((y0 - gy - 1) / cs), r1 = Math.floor((y1 - gy + 1) / cs);
    if (r1 < 0 || r0 >= ny) return;
    if (r0 < 0) r0 = 0; if (r1 >= ny) r1 = ny - 1;
    const dy = y1 - y0, k = dy > 0 ? (x1 - x0) / dy : 0;
    for (let r = r0; r <= r1; r++) {
      let a: number, b: number;
      if (dy < 1e-9) { a = Math.min(x0, x1); b = Math.max(x0, x1); }
      else {
        const ya = Math.max(y0, gy + r * cs - 1), yb = Math.min(y1, gy + (r + 1) * cs + 1);
        a = x0 + k * (ya - y0); b = x0 + k * (yb - y0);
        if (a > b) { const t = a; a = b; b = t; }
      }
      let c0 = Math.floor((a - gx - 1) / cs), c1 = Math.floor((b - gx + 1) / cs);
      if (c1 < 0 || c0 >= nx) continue;
      if (c0 < 0) c0 = 0; if (c1 >= nx) c1 = nx - 1;
      for (let c = c0; c <= c1; c++) if (f(r * nx + c) === true) return;
    }
  }

  contains(x: number, y: number): boolean {
    const { box, cs, nx, ny } = this;
    if (!this.n || x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) return false;
    let c = Math.floor((x - box.x0) / cs), r = Math.floor((y - box.y0) / cs);
    if (c >= nx) c = nx - 1; if (r >= ny) r = ny - 1;
    const cell = r * nx + c;
    let ins = this.inside[cell] === 1;
    const rx = this.refX(c), ry = this.refY(r);
    const dx = rx - x, dy = ry - y;
    const { ax, ay, bx, by, items } = this;
    for (let k = this.start[cell], e = this.start[cell + 1]; k < e; k++) {
      const i = items[k];
      // Which side of the line (query → reference) does each edge endpoint fall on?
      const sa = dx * (ay[i] - y) - dy * (ax[i] - x) > 0, sb = dx * (by[i] - y) - dy * (bx[i] - x) > 0;
      if (sa === sb) continue;
      const ex = bx[i] - ax[i], ey = by[i] - ay[i];
      const p = ex * (y - ay[i]) - ey * (x - ax[i]) > 0, q = ex * (ry - ay[i]) - ey * (rx - ax[i]) > 0;
      if (p !== q) ins = !ins;
    }
    return ins;
  }

  /** Parameters t ∈ [0,1] at which segment P→Q crosses the polygon boundary, sorted. */
  crossings(x0: number, y0: number, x1: number, y1: number): Hit[] {
    const out: Hit[] = [];
    if (!this.n) return out;
    const { ax, ay, bx, by, items, start, stamp } = this;
    const tick = ++this.tick;
    const dx = x1 - x0, dy = y1 - y0;
    this.walk(x0, y0, x1, y1, (c) => {
      for (let k = start[c], e = start[c + 1]; k < e; k++) {
        const i = items[k];
        if (stamp[i] === tick) continue;
        stamp[i] = tick;
        const sa = dx * (ay[i] - y0) - dy * (ax[i] - x0), sb = dx * (by[i] - y0) - dy * (bx[i] - x0);
        if (sa > 0 === sb > 0) continue;
        const ex = bx[i] - ax[i], ey = by[i] - ay[i];
        const den = dx * ey - dy * ex;
        if (den === 0) continue;
        const t = ((ax[i] - x0) * ey - (ay[i] - y0) * ex) / den;
        if (t >= 0 && t <= 1) out.push({ t, e: i });
      }
    });
    if (out.length > 1) out.sort((a, b) => a.t - b.t);
    return out;
  }
  /** True if P→Q crosses the boundary anywhere strictly between t = eps and t = 1 - eps. */
  blocked(x0: number, y0: number, x1: number, y1: number, eps = 1e-6): boolean {
    if (!this.n) return false;
    const { ax, ay, bx, by, items, start, stamp } = this;
    const tick = ++this.tick;
    const dx = x1 - x0, dy = y1 - y0;
    let hit = false;
    this.walk(x0, y0, x1, y1, (c) => {
      for (let k = start[c], e = start[c + 1]; k < e; k++) {
        const i = items[k];
        if (stamp[i] === tick) continue;
        stamp[i] = tick;
        const sa = dx * (ay[i] - y0) - dy * (ax[i] - x0), sb = dx * (by[i] - y0) - dy * (bx[i] - x0);
        if (sa > 0 === sb > 0) continue;
        const ex = bx[i] - ax[i], ey = by[i] - ay[i];
        const den = dx * ey - dy * ex;
        if (den === 0) continue;
        const t = ((ax[i] - x0) * ey - (ay[i] - y0) * ex) / den;
        if (t > eps && t < 1 - eps) { hit = true; return true; }
      }
      return false;
    });
    return hit;
  }

  /** Closest boundary point within `maxD`, or null. */
  nearest(x: number, y: number, maxD = Infinity): { x: number; y: number; d: number; e: number; t: number } | null {
    if (!this.n) return null;
    const { cs, nx, ny, box, ax, ay, bx, by, items, start, stamp } = this;
    const tick = ++this.tick;
    const c0 = Math.floor((x - box.x0) / cs), r0 = Math.floor((y - box.y0) / cs);
    let bd = maxD === Infinity ? Infinity : maxD * maxD, be = -1, bxp = 0, byp = 0, bt = 0;
    // Distance (in rings) until the grid is reached at all.
    const far = Math.max(0, -c0, c0 - nx + 1, -r0, r0 - ny + 1);
    const maxRing = Math.max(nx, ny) + far + 1;
    for (let ring = far; ring <= maxRing; ring++) {
      if (be >= 0 || maxD !== Infinity) { const lim = (ring - 1) * cs; if (lim > 0 && lim * lim > bd) break; }
      for (let r = r0 - ring; r <= r0 + ring; r++) {
        if (r < 0 || r >= ny) continue;
        const edge = r === r0 - ring || r === r0 + ring;
        for (let c = c0 - ring; c <= c0 + ring; c += edge ? 1 : 2 * ring || 1) {
          if (c < 0 || c >= nx) continue;
          const cell = r * nx + c;
          for (let k = start[cell], e = start[cell + 1]; k < e; k++) {
            const i = items[k];
            if (stamp[i] === tick) continue;
            stamp[i] = tick;
            const ex = bx[i] - ax[i], ey = by[i] - ay[i], l2 = ex * ex + ey * ey;
            let t = l2 > 0 ? ((x - ax[i]) * ex + (y - ay[i]) * ey) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const px = ax[i] + t * ex, py = ay[i] + t * ey, d = (px - x) ** 2 + (py - y) ** 2;
            if (d < bd) { bd = d; be = i; bxp = px; byp = py; bt = t; }
          }
        }
      }
    }
    return be < 0 ? null : { x: bxp, y: byp, d: Math.sqrt(bd), e: be, t: bt };
  }
}

/** Clip an open polyline to the inside of an indexed polygon set. Returns the surviving pieces. */
export function clipLine(line: Path, idx: EdgeIndex): Path[] {
  const out: Path[] = [];
  let cur: Path | null = null;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    if (a.x === b.x && a.y === b.y) continue;
    const hits = idx.crossings(a.x, a.y, b.x, b.y);
    let t0 = 0;
    for (let k = 0; k <= hits.length; k++) {
      const t1 = k < hits.length ? hits[k].t : 1;
      if (t1 - t0 > 1e-9) {
        const tm = (t0 + t1) / 2;
        const ins = idx.contains(a.x + (b.x - a.x) * tm, a.y + (b.y - a.y) * tm);
        if (ins) {
          const p0 = { x: Math.round(a.x + (b.x - a.x) * t0), y: Math.round(a.y + (b.y - a.y) * t0) };
          const p1 = { x: Math.round(a.x + (b.x - a.x) * t1), y: Math.round(a.y + (b.y - a.y) * t1) };
          if (cur) cur.push(p1); else out.push((cur = [p0, p1]));
        } else cur = null;
      }
      t0 = t1;
    }
  }
  return out.filter((p) => p.length > 1);
}
