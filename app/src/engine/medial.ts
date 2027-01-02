/**
 * medial.ts: variable-width beads for places where fixed-width walls don't fit.
 *
 * WHY
 *   A 0.42 mm bead cannot fill a 0.60 mm wall: one bead leaves a slot, two overlap by 40 %.
 *   Arachne-style slicing solves this by letting the bead width follow the geometry.
 *
 * HOW
 *   1. Sample the region's outline densely and build its Delaunay triangulation.
 *   2. The circumcentres of neighbouring triangles trace the region's MEDIAL AXIS, the
 *      set of centres of maximal inscribed circles. The circle's diameter is the exact
 *      local wall thickness.
 *   3. Keep only axis edges whose two contact points sit on (roughly) opposite sides.
 *      That discards the side branches that run into every convex corner.
 *   4. Chain the edges into polylines and lay beads on them: one bead of width t where
 *      t < 1.5 w, otherwise two parallel beads of width t/2.
 */
import Delaunator from 'delaunator';
import { areaOf, EdgeIndex, ExPoly, flat, offset, Path, pathLength, Pt, SCALE } from './geom';

/** An open or closed toolpath whose width varies along its length. */
export interface Bead { pts: Path; w: number[]; closed: boolean }

export interface BeadOptions {
  /** nominal bead width (units) */
  width: number;
  /** thinner than this: leave empty */
  minThickness: number;
  /** beads are never printed narrower than this */
  minBead: number;
  /** split into two beads above this thickness */
  split: number;
  /** drop beads shorter than this … */
  minLength: number;
  /** … unless they are at least this long and nearly as wide as a full line */
  dot?: number;
  /** full part outline; used to let a bead reach the wall it should fuse with */
  solid?: EdgeIndex;
  /** gaps thinner than this are not given a bead of their own; they are reported in `absorb` instead */
  absorbBelow?: number;
  absorb?: AxisNode[];
}
/** A point on the medial axis: position and local thickness (units). */
export interface AxisNode { x: number; y: number; t: number }

interface Axis { pts: Pt[]; t: number[]; closed: boolean; leaf0: boolean; leaf1: boolean }

const COS_LIMIT = Math.sin((118 / 2) * (Math.PI / 180)); // contact points must span >= 118° seen from the centre

export function thinBeads(region: ExPoly, o: BeadOptions): Bead[] {
  let axes = medialAxis(region, o);
  const beads: Bead[] = [];
  const even = uniformWall(region, axes, o);
  if (even) return even;
  if (o.absorbBelow && o.absorb) axes = splitAbsorbed(axes, o);
  for (const a of axes) layBeads(a, o, beads);
  return sparing(beads, o.width).filter((b) => {
    let l = 0;
    for (let i = 1; i < b.pts.length; i++) l += Math.hypot(b.pts[i].x - b.pts[i - 1].x, b.pts[i].y - b.pts[i - 1].y);
    return b.pts.length > 1 && (l >= o.minLength || (!!o.dot && l >= o.dot && b.w.reduce((a, q) => a + q, 0) >= 0.7 * o.width * b.w.length));
  });
}

/** In a pocket with several corners each corner gets a branch. Short ones that mostly lie on a longer neighbour add nothing but a start and a stop. */
function sparing(beads: Bead[], width: number): Bead[] {
  if (beads.length < 2 || beads.length > 60) return beads;
  const long = new Map(beads.map((b) => [b, pathLength(b.pts, b.closed)])), kept: Bead[] = [];
  for (const b of beads.slice().sort((p, q) => long.get(q)! - long.get(p)!)) {
    const l = long.get(b)!;
    if (!b.closed && l < width * 2.5 && kept.length) {
      let free = 0, n = 0;
      for (let i = 1; i < b.pts.length; i++) {
        const p = b.pts[i - 1], q = b.pts[i], m = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (width * 0.2)));
        for (let j = 0; j < m; j++) { const t = (j + 0.5) / m, x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t; n++; if (!kept.some((k) => covers(k, x, y))) free += l / m / (b.pts.length - 1); }
      }
      if (n && free < width * 0.5) continue;
    }
    kept.push(b);
  }
  return kept.length === beads.length ? beads : beads.filter((b) => kept.includes(b));
}
function covers(b: Bead, x: number, y: number): boolean {
  for (let i = b.closed ? 0 : 1, n = b.pts.length; i < n; i++) {
    const p = b.pts[(i + n - 1) % n], q = b.pts[i], dx = q.x - p.x, dy = q.y - p.y, l2 = dx * dx + dy * dy, t = l2 > 0 ? Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / l2)) : 0;
    if (Math.hypot(x - p.x - t * dx, y - p.y - t * dy) < b.w[i] * 0.45) return true;
  }
  return false;
}

/**
 * Walls of constant thickness (boxes, vases, ribs) are the common case. When the axis says the
 * region is evenly thick and needs two beads, plain polygon offsetting gives the same beads
 * with perfectly sharp corners, so prefer that.
 */
function uniformWall(region: ExPoly, axes: Axis[], o: BeadOptions): Bead[] | null {
  let total = 0, sum = 0;
  const each = (f: (l: number, t: number) => void): void => {
    for (const a of axes) for (let i = 1; i < a.pts.length; i++) f(Math.hypot(a.pts[i].x - a.pts[i - 1].x, a.pts[i].y - a.pts[i - 1].y), (a.t[i] + a.t[i - 1]) / 2);
  };
  each((l, t) => { total += l; sum += l * t; });
  if (total <= 0) return null;
  const mean = sum / total;
  if (mean <= o.split || mean > 2.02 * o.width) return null;
  let good = 0;
  each((l, t) => { if (Math.abs(t - mean) < 0.03 * SCALE) good += l; });
  if (good < 0.85 * total) return null;
  const P = flat(region), w = Math.round(mean / 2);
  const loops = offset(P, -mean / 4);
  let covered = 0;
  for (const l of loops) covered += pathLength(l, true) * w;
  const want = areaOf(P);
  if (Math.abs(covered - want) > 0.07 * want) return null;
  return loops.map((pts) => ({ pts, w: pts.map(() => w), closed: true }));
}

/** Cut the stretches out of every axis that are too thin for a bead and hand them to the neighbouring walls. */
function splitAbsorbed(axes: Axis[], o: BeadOptions): Axis[] {
  const lim = o.absorbBelow!;
  const out: Axis[] = [];
  for (const a of axes) {
    const n = a.pts.length;
    const thin = a.t.map((t) => t < lim);
    if (!thin.includes(true)) { out.push(a); continue; }
    for (let i = 0; i < n;) {
      let j = i;
      while (j + 1 < n && thin[j + 1] === thin[i]) j++;
      if (thin[i]) for (let k = i; k <= j; k++) o.absorb!.push({ x: a.pts[k].x, y: a.pts[k].y, t: a.t[k] });
      else if (j > i) {
        out.push({
          pts: a.pts.slice(i, j + 1), t: a.t.slice(i, j + 1), closed: a.closed && i === 0 && j === n - 1,
          leaf0: i === 0 ? a.leaf0 : false, leaf1: j === n - 1 ? a.leaf1 : false,
        });
      }
      i = j + 1;
    }
  }
  return out;
}

function medialAxis(region: ExPoly, o: BeadOptions): Axis[] {
  const paths = flat(region);
  let per = 0;
  for (const p of paths) for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    per += Math.hypot(q.x - p[i].x, q.y - p[i].y);
  }
  // Opposite sides only see each other in the Delaunay graph if samples are closer than the wall is thick.
  const step = Math.max(Math.min(o.minThickness * 0.7, 0.1 * SCALE), 0.03 * SCALE, per / 24000);
  const xs: number[] = [], cont: number[] = [], ord: number[] = [], len: number[] = [];
  for (let c = 0; c < paths.length; c++) {
    const p = paths[c];
    let k = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
      for (let j = 0; j < n; j++) { xs.push(a.x + ((b.x - a.x) * j) / n, a.y + ((b.y - a.y) * j) / n); cont.push(c); ord.push(k++); }
    }
    len.push(k);
  }
  const N = cont.length;
  if (N < 6) return [];
  const x0 = xs[0], y0 = xs[1];
  const co = new Float64Array(N * 2);
  for (let i = 0; i < N; i++) { co[i * 2] = xs[i * 2] - x0; co[i * 2 + 1] = xs[i * 2 + 1] - y0; }
  const D = new Delaunator(co);
  const { triangles: T, halfedges: H } = D;
  const nT = T.length / 3;
  const idx = new EdgeIndex(paths);
  const cx = new Float64Array(nT), cy = new Float64Array(nT), cr = new Float64Array(nT);
  const ok = new Uint8Array(nT);
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3] * 2, b = T[t * 3 + 1] * 2, c = T[t * 3 + 2] * 2;
    const dx = co[b] - co[a], dy = co[b + 1] - co[a + 1], ex = co[c] - co[a], ey = co[c + 1] - co[a + 1];
    const den = 2 * (dx * ey - dy * ex);
    if (Math.abs(den) < 1e-6) continue;
    const bl = dx * dx + dy * dy, cl = ex * ex + ey * ey;
    const ux = (ey * bl - dy * cl) / den, uy = (dx * cl - ex * bl) / den;
    cx[t] = co[a] + ux; cy[t] = co[a + 1] + uy; cr[t] = Math.hypot(ux, uy);
    ok[t] = idx.contains(cx[t] + x0, cy[t] + y0) ? 1 : 0;
  }
  // Merge coincident centres (four co-circular samples give two triangles with one centre).
  const rep = new Int32Array(nT);
  for (let t = 0; t < nT; t++) rep[t] = t;
  const find = (a: number): number => { while (rep[a] !== a) { rep[a] = rep[rep[a]]; a = rep[a]; } return a; };
  const edges: [number, number][] = [];
  const eps = 0.003 * SCALE;
  for (let e = 0; e < T.length; e++) {
    const f = H[e];
    if (f < e) continue;
    const t = (e / 3) | 0, u = (f / 3) | 0;
    if (!ok[t] || !ok[u]) continue;
    const p = T[e], q = T[e % 3 === 2 ? e - 2 : e + 1];
    if (cont[p] === cont[q]) {
      const d = Math.abs(ord[p] - ord[q]);
      if (d === 1 || d === len[cont[p]] - 1) continue; // dual of an outline edge, not part of the axis
    }
    const l = Math.hypot(cx[t] - cx[u], cy[t] - cy[u]);
    const mx = (cx[t] + cx[u]) / 2, my = (cy[t] + cy[u]) / 2;
    const R = Math.hypot(mx - co[p * 2], my - co[p * 2 + 1]);
    const chord = Math.hypot(co[p * 2] - co[q * 2], co[p * 2 + 1] - co[q * 2 + 1]);
    if (chord < 2 * R * COS_LIMIT || 2 * R < o.minThickness) continue;
    if (l < eps) rep[find(t)] = find(u);
    else edges.push([t, u]);
  }
  // Contracted graph.
  let g = edges.map(([a, b]) => [find(a), find(b)] as [number, number]).filter(([a, b]) => a !== b);
  const uniq = new Set<string>();
  g = g.filter(([a, b]) => { const k = a < b ? a + '_' + b : b + '_' + a; if (uniq.has(k)) return false; uniq.add(k); return true; });
  let axes: Axis[] = [];
  for (let pass = 0; pass < 3; pass++) {
    const { lines, deg } = chains(g);
    axes = [];
    let pruned = false;
    const keepEdges: [number, number][] = [];
    for (const ln of lines) {
      const a = ln[0], b = ln[ln.length - 1];
      const closed = ln.length > 2 && a === b;
      let l = 0;
      for (let i = 1; i < ln.length; i++) l += Math.hypot(cx[ln[i]] - cx[ln[i - 1]], cy[ln[i]] - cy[ln[i - 1]]);
      const da = deg.get(a)!, db = deg.get(b)!;
      // A spur that never leaves its junction's inscribed circle is outline noise, not a feature.
      if (!closed && (da === 1) !== (db === 1)) {
        const j = da === 1 ? b : a;
        if (l < cr[j] * 1.3) { pruned = true; continue; }
      }
      for (let i = 1; i < ln.length; i++) keepEdges.push([ln[i - 1], ln[i]]);
      axes.push({
        pts: ln.map((k) => ({ x: cx[k] + x0, y: cy[k] + y0 })), t: ln.map((k) => 2 * cr[k]), closed,
        leaf0: da === 1, leaf1: db === 1,
      });
    }
    if (!pruned) break;
    g = keepEdges;
  }
  return joinStraight(axes).map(smooth);
}

/** Decompose a graph into maximal chains between nodes of degree ≠ 2 (plus pure cycles). */
function chains(edges: [number, number][]): { lines: number[][]; deg: Map<number, number> } {
  const adj = new Map<number, number[]>();
  edges.forEach(([a, b], i) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(i);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(i);
  });
  const deg = new Map<number, number>();
  for (const [k, v] of adj) deg.set(k, v.length);
  const used = new Uint8Array(edges.length);
  const lines: number[][] = [];
  const walk = (n0: number, e0: number): void => {
    const ln = [n0];
    let n = n0, e = e0;
    for (;;) {
      used[e] = 1;
      n = edges[e][0] === n ? edges[e][1] : edges[e][0];
      ln.push(n);
      if (n === n0 || deg.get(n) !== 2) break;
      const nx = adj.get(n)!.find((k) => !used[k]);
      if (nx === undefined) break;
      e = nx;
    }
    lines.push(ln);
  };
  for (const [n, es] of adj) if (es.length !== 2) for (const e of es) if (!used[e]) walk(n, e);
  for (let e = 0; e < edges.length; e++) if (!used[e]) walk(edges[e][0], e);
  return { lines, deg };
}

/** At every junction, fuse the straightest pair of branches and pull the others back so they butt against it. */
function joinStraight(axes: Axis[]): Axis[] {
  const key = (p: Pt): string => Math.round(p.x) + ',' + Math.round(p.y);
  const list: (Axis | null)[] = axes.slice();
  for (let guard = 0; guard < axes.length * 2; guard++) {
    const at = new Map<string, { i: number; end: 0 | 1 }[]>();
    list.forEach((a, i) => {
      if (!a || a.closed) return;
      const k0 = key(a.pts[0]), k1 = key(a.pts[a.pts.length - 1]);
      (at.get(k0) ?? at.set(k0, []).get(k0)!).push({ i, end: 0 });
      (at.get(k1) ?? at.set(k1, []).get(k1)!).push({ i, end: 1 });
    });
    let did = false;
    for (const inc of at.values()) {
      if (inc.length < 2) continue;
      let best = -0.5, bp: [number, number] | null = null;
      for (let m = 0; m < inc.length; m++) for (let n = m + 1; n < inc.length; n++) {
        if (inc[m].i === inc[n].i) continue;
        const u = tangent(list[inc[m].i]!, inc[m].end), v = tangent(list[inc[n].i]!, inc[n].end);
        const s = -(u.x * v.x + u.y * v.y);
        if (s > best) { best = s; bp = [m, n]; }
      }
      if (!bp) continue;
      const A = inc[bp[0]], B = inc[bp[1]];
      const a = A.end === 1 ? list[A.i]! : flipAxis(list[A.i]!), b = B.end === 0 ? list[B.i]! : flipAxis(list[B.i]!);
      list[A.i] = { pts: a.pts.concat(b.pts.slice(1)), t: a.t.concat(b.t.slice(1)), closed: false, leaf0: a.leaf0, leaf1: b.leaf1 };
      list[B.i] = null;
      did = true;
      break;
    }
    if (!did) break;
  }
  return list.filter((a): a is Axis => !!a);
}
const flipAxis = (a: Axis): Axis => ({ pts: a.pts.slice().reverse(), t: a.t.slice().reverse(), closed: a.closed, leaf0: a.leaf1, leaf1: a.leaf0 });
/** Unit direction pointing out of the polyline at the given end, measured over a few nodes. */
function tangent(a: { pts: Pt[] }, end: 0 | 1): Pt {
  const n = a.pts.length, e = end ? a.pts[n - 1] : a.pts[0];
  let k = 1, d = 0, q = e;
  while (k < n && d < 0.15 * SCALE) { q = end ? a.pts[n - 1 - k] : a.pts[k]; d = Math.hypot(e.x - q.x, e.y - q.y); k++; }
  return d > 0 ? { x: (e.x - q.x) / d, y: (e.y - q.y) / d } : { x: 0, y: 0 };
}

/** Light Laplacian smoothing of position and thickness: removes sampling jitter, keeps the ends. */
function smooth(a: Axis): Axis {
  let { pts, t } = a;
  const n = pts.length;
  if (n < 5) return a;
  for (let it = 0; it < 3; it++) {
    const p2 = pts.slice(), t2 = t.slice();
    for (let i = a.closed ? 0 : 1; i < (a.closed ? n : n - 1); i++) {
      const u = pts[(i - 1 + n) % n], v = pts[(i + 1) % n];
      p2[i] = { x: (u.x + 2 * pts[i].x + v.x) / 4, y: (u.y + 2 * pts[i].y + v.y) / 4 };
      t2[i] = (t[(i - 1 + n) % n] + 2 * t[i] + t[(i + 1) % n]) / 4;
    }
    pts = p2; t = t2;
  }
  return { ...a, pts, t };
}

function layBeads(a: Axis, o: BeadOptions, out: Bead[]): void {
  const n = a.pts.length;
  if (n < 2) return;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(a.pts[i].x - a.pts[i - 1].x, a.pts[i].y - a.pts[i - 1].y));
  // One or two beads? Short flickers between the two are absorbed into the longer neighbour.
  const mode = a.t.map((t) => (t > o.split ? 2 : 1));
  const minRun = 2.5 * o.width;
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i < n;) {
      let j = i;
      while (j + 1 < n && mode[j + 1] === mode[i]) j++;
      const l = cum[Math.min(j + 1, n - 1)] - cum[i];
      if (l < minRun && (i > 0 || j < n - 1)) { const m = mode[i] === 2 ? 1 : 2; for (let k = i; k <= j; k++) mode[k] = m; changed = true; }
      i = j + 1;
    }
    if (!changed) break;
  }
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && mode[j + 1] === mode[i]) j++;
    const s = i, e = Math.min(n - 1, j + (j < n - 1 ? 1 : 0)); // share the transition point
    const whole = s === 0 && e === n - 1;
    const pts = a.pts.slice(s, e + 1), t = a.t.slice(s, e + 1);
    if (pts.length > 1) emit(pts, t, mode[i], whole && a.closed, s === 0 && !a.closed, e === n - 1 && !a.closed, o, out);
    i = j + 1;
  }
}

function emit(pts: Pt[], t: number[], beads: number, closed: boolean, end0: boolean, end1: boolean, o: BeadOptions, out: Bead[]): void {
  pts = pts.slice(); t = t.slice();
  let reach0 = false, reach1 = false;
  if (!closed) {
    // The axis stops half a thickness short of the region's end. If solid material continues
    // beyond, run the bead up to it so a thin fin welds onto the body it grows from.
    if (end0) reach0 = extend(pts, t, 0, o);
    if (end1) reach1 = extend(pts, t, 1, o);
  }
  if (beads === 1) {
    const w = t.map((v) => Math.max(o.minBead, Math.min(v, o.split * 1.12)));
    pushBead(pts, w, closed, out);
    return;
  }
  const n = pts.length;
  const L: Pt[] = [], R: Pt[] = [], w = t.map((v) => Math.max(o.minBead * 0.6, v / 2));
  for (let i = 0; i < n; i++) {
    const u = closed ? pts[(i - 1 + n - (i === 0 ? 1 : 0)) % n] : pts[Math.max(0, i - 1)];
    const v = closed ? pts[(i + 1 + (i === n - 1 ? 1 : 0)) % n] : pts[Math.min(n - 1, i + 1)];
    let dx = v.x - u.x, dy = v.y - u.y;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    const q = t[i] / 4;
    L.push({ x: pts[i].x - dy * q, y: pts[i].y + dx * q });
    R.push({ x: pts[i].x + dy * q, y: pts[i].y - dx * q });
  }
  if (closed) { pushBead(L, w, true, out); pushBead(R, w, true, out); return; }
  // Free ends close into a U-turn, so an isolated 2-bead wall becomes one continuous thin loop.
  const cap = (end: 0 | 1): [Pt, Pt] => {
    const d = tangent({ pts }, end), i = end ? n - 1 : 0, q = t[i] / 4;
    return [{ x: L[i].x + d.x * q, y: L[i].y + d.y * q }, { x: R[i].x + d.x * q, y: R[i].y + d.y * q }];
  };
  const f0 = end0 && !reach0, f1 = end1 && !reach1;
  const Rr = R.slice().reverse(), wr = w.slice().reverse();
  if (f0 && f1) {
    const [a0, b0] = cap(0), [a1, b1] = cap(1);
    pushBead([a0, ...L, a1, b1, ...Rr, b0], [w[0], ...w, w[n - 1], w[n - 1], ...wr, w[0]], true, out);
  } else if (f1) {
    const [a1, b1] = cap(1);
    pushBead([...L, a1, b1, ...Rr], [...w, w[n - 1], w[n - 1], ...wr], false, out);
  } else if (f0) {
    const [a0, b0] = cap(0);
    pushBead([...Rr, b0, a0, ...L], [...wr, w[0], w[0], ...w], false, out);
  } else { pushBead(L, w, false, out); pushBead(Rr, wr, false, out); }
}

function extend(pts: Pt[], t: number[], end: 0 | 1, o: BeadOptions): boolean {
  if (!o.solid) return false;
  const d = tangent({ pts }, end), i = end ? pts.length - 1 : 0, th = t[i];
  const p = pts[i], probe = th / 2 + 0.08 * SCALE;
  if (!o.solid.contains(p.x + d.x * probe, p.y + d.y * probe)) return false;
  const q = { x: p.x + d.x * (th / 2), y: p.y + d.y * (th / 2) };
  if (end) { pts.push(q); t.push(th); } else { pts.unshift(q); t.unshift(th); }
  return true;
}

/** Drop vertices that change neither the path (10 µm) nor the width (15 µm) noticeably. */
export function pushBead(pts: Pt[], w: number[], closed: boolean, out: Bead[]): void {
  const n = pts.length;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [0, n - 1];
  const tol = 0.01 * SCALE, wt = 0.015 * SCALE;
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!;
    if (b - a < 2) continue;
    const dx = pts[b].x - pts[a].x, dy = pts[b].y - pts[a].y, l2 = dx * dx + dy * dy;
    let best = 1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      let u = l2 > 0 ? ((pts[i].x - pts[a].x) * dx + (pts[i].y - pts[a].y) * dy) / l2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const d = Math.hypot(pts[i].x - pts[a].x - u * dx, pts[i].y - pts[a].y - u * dy) / tol;
      const e = Math.abs(w[i] - (w[a] + (w[b] - w[a]) * u)) / wt;
      const s = Math.max(d, e);
      if (s > best) { best = s; bi = i; }
    }
    if (bi >= 0) { keep[bi] = 1; stack.push(a, bi, bi, b); }
  }
  const P: Path = [], W: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) {
    const q = { x: Math.round(pts[i].x), y: Math.round(pts[i].y) }, l = P[P.length - 1];
    if (l && l.x === q.x && l.y === q.y) continue;
    P.push(q); W.push(Math.round(w[i]));
  }
  if (closed && P.length > 2 && P[0].x === P[P.length - 1].x && P[0].y === P[P.length - 1].y) { P.pop(); W.pop(); }
  if (P.length > 1) out.push({ pts: P, w: W, closed: closed && P.length > 2 });
}
