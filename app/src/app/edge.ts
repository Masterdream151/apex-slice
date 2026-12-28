/**
 * edge.ts: rounding and bevelling the edges of a mesh.
 *
 * An edge of the part is a chain of mesh edges where two surfaces meet at a clear angle. The
 * corner strip between the surfaces and the new rounding is swept along the chain as a small
 * solid of its own, which is then cut off (outer edges) or filled in (inner corners).
 *
 *      face 1 ─────T1╮           T1, T2  where the rounding touches the faces
 *                    ╰╮  E       E       the old edge
 *                     T2
 *                      │ face 2
 */
import { cross, unit, V3 } from './face';
import { Topo } from './topology';

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);

/** One mesh edge between two surfaces, running a → b with face 1 on its left. */
interface Crease { a: number; b: number; t1: number; t2: number; turn: number; convex: boolean }
interface Creases { list: Crease[]; at: Map<number, number[]> }
const cache = new WeakMap<Topo, Creases>();
const where = (T: Topo, v: number): V3 => { const c = T.corners[T.start[v]] * 3; return [T.pos[c], T.pos[c + 1], T.pos[c + 2]]; };
const normal = (T: Topo, t: number): V3 => [T.nor[t * 3], T.nor[t * 3 + 1], T.nor[t * 3 + 2]];

/** All edges where the surface bends by more than 20°. */
export function creasesOf(T: Topo): Creases {
  const old = cache.get(T);
  if (old) return old;
  const list: Crease[] = [], at = new Map<number, number[]>(), COS = Math.cos((20 * Math.PI) / 180);
  for (let t = 0; t < T.n; t++) for (let k = 0; k < 3; k++) {
    const c = T.nb[t * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3);
    if (q <= t || T.area[t] < 1e-7 || T.area[q] < 1e-7) continue; // each edge once
    const d = T.nor[t * 3] * T.nor[q * 3] + T.nor[t * 3 + 1] * T.nor[q * 3 + 1] + T.nor[t * 3 + 2] * T.nor[q * 3 + 2];
    if (d > COS) continue;
    const a = T.vid[t * 3 + k], b = T.vid[t * 3 + ((k + 1) % 3)], o = q * 9 + (((c % 3) + 2) % 3) * 3, p = t * 9;
    const h = (T.pos[o] - T.pos[p]) * T.nor[t * 3] + (T.pos[o + 1] - T.pos[p + 1]) * T.nor[t * 3 + 1] + (T.pos[o + 2] - T.pos[p + 2]) * T.nor[t * 3 + 2];
    const id = list.push({ a, b, t1: t, t2: q, turn: Math.acos(Math.max(-1, d)), convex: h < 0 }) - 1;
    for (const v of [a, b]) { const l = at.get(v); if (l) l.push(id); else at.set(v, [id]); }
  }
  const r = { list, at };
  cache.set(T, r);
  return r;
}
/** Nearest edge to a point on the surface, not further away than `reach`. */
export function creaseNear(T: Topo, p: V3, reach: number): number {
  const { list } = creasesOf(T);
  let best = reach * reach, at = -1;
  for (let i = 0; i < list.length; i++) {
    const a = T.corners[T.start[list[i].a]] * 3, b = T.corners[T.start[list[i].b]] * 3, P = T.pos;
    const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2], wx = p[0] - P[a], wy = p[1] - P[a + 1], wz = p[2] - P[a + 2], l = ex * ex + ey * ey + ez * ez;
    const s = l ? Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / l)) : 0, d = (wx - ex * s) ** 2 + (wy - ey * s) ** 2 + (wz - ez * s) ** 2;
    if (d < best) { best = d; at = i; }
  }
  return at;
}

export interface Chain {
  /** key: the creases it consists of */
  ids: number[];
  pts: V3[]; closed: boolean; convex: boolean;
  /** per segment: direction, normals of the two faces, and the triangles on both sides */
  dir: V3[]; n1: V3[]; n2: V3[]; t1: number[]; t2: number[];
}
/**
 * Follow the edge both ways as long as it goes on smoothly. With `corners` it also turns around
 * corners, staying on the outline of the larger of its two faces.
 */
export function chainOf(T: Topo, id: number, corners: boolean): Chain {
  const { list, at } = creasesOf(T), c0 = list[id], used = new Set([id]);
  type Step = { id: number; flip: boolean };
  const start = (s: Step): number => (s.flip ? list[s.id].b : list[s.id].a), end = (s: Step): number => (s.flip ? list[s.id].a : list[s.id].b);
  const dirOf = (s: Step): V3 => unit(sub(where(T, end(s)), where(T, start(s))));
  // Face that stays on the left when following corners.
  const keep = T.flatArea[T.flat[c0.t1]] >= T.flatArea[T.flat[c0.t2]] ? T.flat[c0.t1] : T.flat[c0.t2];
  const touches = (c: Crease): boolean => T.flat[c.t1] === keep || T.flat[c.t2] === keep;
  const next = (s: Step): Step | null => {
    const v = end(s), d = dirOf(s), c = list[s.id];
    let best: Step | null = null, bend = corners ? -0.9 : Math.cos((35 * Math.PI) / 180);
    for (const q of at.get(v) ?? []) {
      const e = list[q];
      if (q === s.id || e.convex !== c.convex) continue;
      if (corners ? !touches(e) : Math.abs(e.turn - c.turn) > 0.45) continue;
      const n = { id: q, flip: e.b === v }, k = dot(d, dirOf(n));
      if (k > bend) { bend = k; best = n; }
    }
    return best;
  };
  const line: Step[] = [{ id, flip: false }];
  let closed = false;
  for (let s = next(line[0]); s; s = next(s)) { if (s.id === id) { closed = end(line[line.length - 1]) === start(line[0]); break; } if (used.has(s.id)) break; used.add(s.id); line.push(s); }
  if (!closed) for (let s = next({ id, flip: true }); s; s = next(s)) { if (used.has(s.id)) break; used.add(s.id); line.unshift({ id: s.id, flip: !s.flip }); }
  const pts = line.map((s) => where(T, start(s)));
  if (!closed) pts.push(where(T, end(line[line.length - 1])));
  const side = (s: Step, first: boolean): number => (first !== s.flip ? list[s.id].t1 : list[s.id].t2);
  return { ids: line.map((s) => s.id), pts, closed, convex: c0.convex, dir: line.map(dirOf), t1: line.map((s) => side(s, true)), t2: line.map((s) => side(s, false)), n1: line.map((s) => normal(T, side(s, true))), n2: line.map((s) => normal(T, side(s, false))) };
}

export type Trim = 'round' | 'bevel';
const EPS = 0.01;
/** Directions across the edge, into face 1 and face 2, and half the angle between them. */
const across = (c: Chain, i: number): { u: V3; v: V3; half: number } => { const u = unit(cross(c.n1[i], c.dir[i])), v = unit(cross(c.dir[i], c.n2[i])); return { u, v, half: Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) / 2 }; };
/** How far from the edge the change begins on both faces. */
const legOf = (kind: Trim, size: number, half: number): number => (kind === 'bevel' ? size : size / Math.tan(half));

/** Cross-section of the corner strip at segment i, relative to the edge: along face 1, over the new surface, back along face 2. */
function profile(c: Chain, i: number, kind: Trim, size: number, arcs: number): V3[] {
  const { u, v, half } = across(c, i), leg = legOf(kind, size, half), out = c.convex ? 1 : -1, w1 = c.n1[i], w2 = c.n2[i];
  const p: V3[] = [add([u[0] * leg, u[1] * leg, u[2] * leg], w1, EPS * out), [u[0] * leg, u[1] * leg, u[2] * leg]];
  if (kind === 'round') {
    const b = unit(add(u, v)), r = size, k = r / Math.sin(half), m: V3 = [b[0] * k, b[1] * k, b[2] * k], a0 = sub(p[1], m), a1 = sub([v[0] * leg, v[1] * leg, v[2] * leg], m), w = Math.acos(Math.max(-1, Math.min(1, dot(a0, a1) / r / r)));
    for (let q = 1; q < arcs; q++) { const s = q / arcs, x = Math.sin((1 - s) * w) / Math.sin(w), y = Math.sin(s * w) / Math.sin(w); p.push([m[0] + a0[0] * x + a1[0] * y, m[1] + a0[1] * x + a1[1] * y, m[2] + a0[2] * x + a1[2] * y]); }
  }
  p.push([v[0] * leg, v[1] * leg, v[2] * leg], add([v[0] * leg, v[1] * leg, v[2] * leg], w2, EPS * out));
  const b = unit(add(u, v)), e = EPS / Math.sin(half);
  p.push([-b[0] * e, -b[1] * e, -b[2] * e]);
  return p;
}
/** Profiles at every point of the chain; between two segments the strip is mitred. */
function stations(c: Chain, kind: Trim, size: number, arcs: number): V3[][] {
  const n = c.dir.length, P = c.dir.map((_, i) => profile(c, i, kind, size, arcs));
  return c.pts.map((p, i) => {
    const a = c.closed ? (i + n - 1) % n : Math.max(0, i - 1), b = c.closed ? i : Math.min(n - 1, i);
    if (a === b) return P[a].map((q) => add(p, q));
    const m = unit(add(c.dir[a], c.dir[b])), slide = (q: V3, d: V3): V3 => add(q, d, -dot(q, m) / Math.max(0.2, dot(d, m)));
    return P[a].map((q, k) => { const x = slide(q, c.dir[a]), y = slide(P[b][k], c.dir[b]); return add(p, [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]); });
  });
}
/**
 * The strip as a closed mesh. `open` tells for both ends of an open chain whether the part ends
 * there, in which case the strip reaches a little further so that no sliver is left standing.
 */
export function stripOf(c: Chain, kind: Trim, size: number, open: [boolean, boolean] = [true, true]): Float32Array {
  const turn = Math.max(...c.dir.map((_, i) => Math.PI - 2 * across(c, i).half)), arcs = Math.max(4, Math.min(28, Math.ceil((turn / (Math.PI / 2)) * Math.max(8, Math.sqrt(size) * 8)))), S = stations(c, kind, size, arcs), K = S[0].length, M = S.length, far = 0.05;
  if (!c.closed) { // past the ends by a hair, or stop short of whatever stands there
    S[0] = S[0].map((q) => add(q, c.dir[0], open[0] ? -far : 0)); S[M - 1] = S[M - 1].map((q) => add(q, c.dir[c.dir.length - 1], open[1] ? far : 0));
  }
  const out: number[] = [], tri = (a: V3, b: V3, d: V3): void => { out.push(...a, ...b, ...d); };
  for (let i = 0; i < (c.closed ? M : M - 1); i++) { const A = S[i], B = S[(i + 1) % M]; for (let k = 0; k < K; k++) { const l = (k + 1) % K; tri(A[k], B[k], B[l]); tri(A[k], B[l], A[l]); } }
  if (!c.closed) for (let k = 1; k + 1 < K; k++) { // the last point sees all others
    const o = K - 1; tri(S[0][o], S[0][k], S[0][k - 1]); tri(S[M - 1][o], S[M - 1][k - 1], S[M - 1][k]);
  }
  if (!c.closed) { const o = K - 1, k = K - 2; tri(S[0][o], S[0][k], S[0][k - 1]); tri(S[M - 1][o], S[M - 1][k - 1], S[M - 1][k]); out.splice(-18); }
  let vol = 0;
  for (let i = 0; i < out.length; i += 9) vol += out[i] * (out[i + 4] * out[i + 8] - out[i + 5] * out[i + 7]) - out[i + 1] * (out[i + 3] * out[i + 8] - out[i + 5] * out[i + 6]) + out[i + 2] * (out[i + 3] * out[i + 7] - out[i + 4] * out[i + 6]);
  if (vol < 0) for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) { const q = out[i + 3 + k]; out[i + 3 + k] = out[i + 6 + k]; out[i + 6 + k] = q; }
  return new Float32Array(out);
}
/** The two lines where the change begins, for showing it on the part. */
export function rails(c: Chain, kind: Trim, size: number): V3[][] {
  const S = stations(c, kind, size, 4), K = S[0].length, close = (l: V3[]): V3[] => (c.closed ? [...l, l[0]] : l);
  return [close(S.map((s) => s[1])), close(S.map((s) => s[K - 3]))];
}

/** Largest size that stays on both faces and does not fold the strip over itself. */
export function roomFor(T: Topo, c: Chain, kind: Trim): number {
  let leg = Infinity;
  const mine = new Set(c.ids), { list } = creasesOf(T), own = new Set<string>();
  for (const i of mine) { own.add(`${list[i].a},${list[i].b}`); own.add(`${list[i].b},${list[i].a}`); }
  const outline = new Map<number, [V3, V3, boolean][]>();
  const edges = (t: number): [V3, V3, boolean][] => {
    const f = T.flat[t], old = outline.get(f);
    if (old) return old;
    const o: [V3, V3, boolean][] = [], seen = new Set([t]), stack = [t];
    while (stack.length) { const q = stack.pop()!; for (let k = 0; k < 3; k++) { const n = T.nb[q * 3 + k], w = n < 0 ? -1 : Math.floor(n / 3); if (w >= 0 && T.flat[w] === f) { if (!seen.has(w)) { seen.add(w); stack.push(w); } continue; } const a = T.vid[q * 3 + k], b = T.vid[q * 3 + ((k + 1) % 3)]; o.push([where(T, a), where(T, b), own.has(`${a},${b}`)]); } }
    outline.set(f, o);
    return o;
  };
  const step = Math.max(1, Math.floor(c.dir.length / 80)), n = c.dir.length;
  for (let i = 0; i < n; i += step) {
    const { u, v } = across(c, i), p = c.pts[i], q = c.pts[(i + 1) % c.pts.length];
    for (const s of [0.05, 0.5, 0.95]) for (const [t, d, nn] of [[c.t1[i], u, c.n1[i]], [c.t2[i], v, c.n2[i]]] as [number, V3, V3][]) {
      const o = add(p, sub(q, p), s), side = cross(nn, d);
      for (const [a, b, same] of edges(t)) { // where the line across the face leaves it
        const A = sub(a, o), B = sub(b, o), ya = dot(A, side), yb = dot(B, side);
        if (ya > 0 === yb > 0) continue;
        const f = ya / (ya - yb), x = dot(A, d) + (dot(B, d) - dot(A, d)) * f;
        if (x > 1e-3) leg = Math.min(leg, same ? x / 2 : x);
      }
    }
  }
  // On the inside of a bend the strip gets shorter; it must not turn around.
  const sound = (l: number): boolean => {
    const S = c.pts.map((_, i) => i), at = (i: number, k: 0 | 1): V3 => { const a = c.closed ? (i + n - 1) % n : Math.max(0, i - 1), b = c.closed ? i : Math.min(n - 1, i), off = (j: number): V3 => { const w = across(c, j), d = k ? w.v : w.u; return [d[0] * l, d[1] * l, d[2] * l]; }; if (a === b) return add(c.pts[i], off(a)); const m = unit(add(c.dir[a], c.dir[b])), sl = (x: V3, d: V3): V3 => add(x, d, -dot(x, m) / Math.max(0.2, dot(d, m))), x = sl(off(a), c.dir[a]), y = sl(off(b), c.dir[b]); return add(c.pts[i], [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]); };
    for (let i = 0; i < n; i++) for (const k of [0, 1] as const) if (dot(sub(at((i + 1) % S.length, k), at(i, k)), c.dir[i]) < len(sub(c.pts[(i + 1) % c.pts.length], c.pts[i])) * 0.02) return false;
    return true;
  };
  leg = Math.min(leg, 200);
  if (!sound(leg)) { let a = 0, b = leg; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (sound(m)) a = m; else b = m; } leg = a; }
  const half = Math.min(...c.dir.map((_, i) => across(c, i).half));
  return (kind === 'bevel' ? leg : leg * Math.tan(half)) * 0.985;
}
/** Is the material finished beyond both ends of an open chain? Asks `inside` a little past each end. */
export function endsOpen(c: Chain, inside: (p: V3) => boolean): [boolean, boolean] {
  if (c.closed) return [true, true];
  const probe = (i: number, d: V3, p: V3): boolean => { const { u, v } = across(c, i), b = unit(add(u, v)), k = c.convex ? 0.03 : 0.03; return inside(add(add(p, d, 0.03), b, k)); };
  const n = c.dir.length, a = probe(0, [-c.dir[0][0], -c.dir[0][1], -c.dir[0][2]], c.pts[0]), z = probe(n - 1, c.dir[n - 1], c.pts[n]);
  // Outer edge: open when there is no material beyond. Inner corner: the filler may only reach into material.
  return c.convex ? [!a, !z] : [a, z];
}
