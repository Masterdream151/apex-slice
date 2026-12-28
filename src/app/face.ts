/**
 * face.ts: push/pull editing of mesh faces.
 *
 *   faceAt()    which triangles belong to the face under the pointer
 *   pullField() how every corner of that face moves when it is pulled 1 mm
 *   LiveEdit    a working copy of the mesh that follows the pointer
 *
 * PULLING A FACE
 *   A corner belongs to several faces. When face n moves out by d, the corner must move by a
 *   vector v with n·v = d, and it should stay in the plane of every neighbour m it also
 *   belongs to: m·v = 0. Three planes meet in one point, so v is usually unique; with fewer
 *   planes we take the shortest v. The same rule covers flat faces with sloping sides and
 *   round walls (where several facets n₁, n₂ all move out by d), so pulling the inside of a
 *   hole changes its diameter evenly.
 */
import { Topo } from './topology';
import { triangulate } from './triangulate';

export type V3 = [number, number, number];
export interface Round { axis: V3; centre: V3; r: number; /** the material is outside, like the wall of a drilled hole */ hole: boolean }
export interface Edge { a: number; b: number; /** neighbour's slant: height of its far corner over the face per mm sideways; + rises above the face */ up: boolean; square: boolean; tri: number }
export interface Face {
  kind: 'flat' | 'round';
  tris: number[];
  /** 1 for every triangle of the face */
  mask: Uint8Array;
  /** where the face was touched, and the direction "out" means there */
  at: V3; normal: V3;
  area: number;
  /** outline as directed vertex pairs, face on the left */
  edges: Edge[];
  round?: Round;
  /** engravings, pockets and bosses that ride along with the face: their triangles, after `core` of its own */
  core: number;
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const at3 = (a: ArrayLike<number>, i: number): V3 => [a[i], a[i + 1], a[i + 2]];

/**
 * The face under a triangle: either everything in the same plane, or, on curved surfaces, the
 * whole smooth wall. Facets of one curve have similar width and bend; the step from a fillet to
 * the large flat face beside it shows as a sudden jump in width, and that is where the wall ends.
 */
export function faceAt(T: Topo, tri: number, at: V3, bend = 25): Face {
  const mask = new Uint8Array(T.n), tris: number[] = [], seen = new Set<number>([T.flat[tri]]), queue = [tri], COS = Math.cos((bend * Math.PI) / 180);
  let bent = false;
  while (queue.length) {
    const seed = queue.pop()!, id = T.flat[seed], own: number[] = [seed], next = new Map<number, { len: number; tri: number; dot: number }>();
    mask[seed] = 1;
    for (let i = 0; i < own.length; i++) {
      const t = own[i];
      for (let k = 0; k < 3; k++) {
        const c = T.nb[t * 3 + k];
        if (c < 0) continue;
        const q = Math.floor(c / 3), j = T.flat[q];
        if (j === id) { if (!mask[q]) { mask[q] = 1; own.push(q); } continue; }
        if (bend <= 0 || mask[q]) continue;
        const a = t * 9 + k * 3, b = t * 9 + ((k + 1) % 3) * 3, l = Math.hypot(T.pos[a] - T.pos[b], T.pos[a + 1] - T.pos[b + 1], T.pos[a + 2] - T.pos[b + 2]);
        const d = T.nor[t * 3] * T.nor[q * 3] + T.nor[t * 3 + 1] * T.nor[q * 3 + 1] + T.nor[t * 3 + 2] * T.nor[q * 3 + 2], m = next.get(j);
        if (m) { m.len += l; m.dot = Math.min(m.dot, d); } else next.set(j, { len: l, tri: q, dot: d });
      }
    }
    for (const t of own) tris.push(t);
    for (const [j, m] of next) {
      if (m.dot < COS) continue;
      const w0 = T.flatArea[id] / m.len, w1 = T.flatArea[j] / m.len;
      if (Math.max(w0, w1) / Math.max(1e-9, Math.min(w0, w1)) > 6) continue;
      bent = true;
      if (!seen.has(j)) { seen.add(j); queue.push(m.tri); }
    }
  }
  const kind = bent ? 'round' : 'flat', normal = at3(T.nor, tri * 3);
  let area = 0;
  for (const t of tris) area += T.area[t];
  const f: Face = { kind, tris, mask, at, normal, area, edges: [], core: tris.length };
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const c = T.nb[t * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3);
    if (q >= 0 && mask[q]) continue;
    const a = T.vid[t * 3 + k], b = T.vid[t * 3 + ((k + 1) % 3)];
    let up = false, square = true;
    if (q >= 0) {
      const o = q * 9 + (((c % 3) + 2) % 3) * 3, h = (T.pos[o] - T.pos[t * 9]) * T.nor[t * 3] + (T.pos[o + 1] - T.pos[t * 9 + 1]) * T.nor[t * 3 + 1] + (T.pos[o + 2] - T.pos[t * 9 + 2]) * T.nor[t * 3 + 2];
      up = h > 0;
      square = Math.abs(T.nor[q * 3] * T.nor[t * 3] + T.nor[q * 3 + 1] * T.nor[t * 3 + 1] + T.nor[q * 3 + 2] * T.nor[t * 3 + 2]) < 0.01;
    }
    f.edges.push({ a, b, up, square, tri: q });
  }
  if (kind === 'round') f.round = fitRound(T, tris) ?? undefined;
  return f;
}

/**
 * The same face together with its details. A detail is a patch of surface that can only be
 * reached across the face itself: an engraving, a blind pocket, a boss. A through hole is not
 * one, because its wall leads to the far side.
 */
export function withDetails(T: Topo, f: Face): Face {
  if (f.kind !== 'flat') return f;
  const label = new Int32Array(T.n).fill(-1), groups: number[][] = [];
  for (const e of f.edges) if (e.tri >= 0 && label[e.tri] < 0) {
    const g = [e.tri], id = groups.length;
    label[e.tri] = id;
    for (let i = 0; i < g.length; i++) for (let k = 0; k < 3; k++) { const c = T.nb[g[i] * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3); if (q >= 0 && !f.mask[q] && label[q] < 0) { label[q] = id; g.push(q); } }
    groups.push(g);
  }
  if (groups.length < 2) return f;
  // The body is whatever hangs on the outline; every group that touches only inner loops is a detail.
  const size = (l: { verts: number[] }): number => { const u = unit(Math.abs(f.normal[2]) < 0.9 ? cross([0, 0, 1], f.normal) : cross([1, 0, 0], f.normal)), v = cross(f.normal, u), p = l.verts.map((i) => { const q = at3(T.pos, T.corners[T.start[i]] * 3); return [dot(q, u), dot(q, v)]; }); return p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0); };
  const body = new Set<number>();
  for (const l of loopsOf(f)) if (size(l) > 0) for (const e of l.edges) if (e.tri >= 0) body.add(label[e.tri]);
  const more = groups.filter((_, i) => !body.has(i)).flat();
  if (!more.length || !body.size) return f;
  const mask = f.mask.slice();
  for (const t of more) mask[t] = 1;
  return { ...f, tris: [...f.tris, ...more], mask, edges: f.edges.filter((e) => e.tri < 0 || !mask[e.tri]) };
}

/**
 * The details of a face as closed solids: what they take away (`plugs`) and what they add
 * (`bosses`). Each reaches a hair across the face, so that joining or cutting leaves no skin.
 */
export function detailSolids(T: Topo, f: Face, g: Face): { plugs: Float32Array[]; bosses: Float32Array[] } {
  const own = new Map<number, number>(), plugs: Float32Array[] = [], bosses: Float32Array[] = [], groups: number[][] = [], n = f.normal, E = 0.02;
  const extra = new Set(g.tris.slice(f.tris.length));
  for (const t0 of extra) {
    if (own.has(t0)) continue;
    const l = [t0], id = groups.length;
    own.set(t0, id);
    for (let i = 0; i < l.length; i++) for (let k = 0; k < 3; k++) { const c = T.nb[l[i] * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3); if (q >= 0 && extra.has(q) && !own.has(q)) { own.set(q, id); l.push(q); } }
    groups.push(l);
  }
  const loops = loopsOf(f).filter((l) => l.edges.every((e) => extra.has(e.tri))), u = unit(Math.abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : cross([1, 0, 0], n)), v = cross(u, n);
  groups.forEach((tris, id) => {
    const mine = loops.filter((l) => own.get(l.edges[0].tri) === id), up = mine.every((l) => l.edges.filter((e) => e.up).length * 2 > l.edges.length), out: number[] = [];
    for (const t of tris) for (let k = 0; k < 9; k++) out.push(T.pos[t * 9 + k]);
    for (const l of mine) {
      const P = l.verts.map((i) => at3(T.pos, T.corners[T.start[i]] * 3)), Q = P.map((p): V3 => [p[0] - n[0] * (up ? E : -E), p[1] - n[1] * (up ? E : -E), p[2] - n[2] * (up ? E : -E)]);
      P.forEach((a, i) => { const j = (i + 1) % P.length; out.push(...a, ...P[j], ...Q[j], ...a, ...Q[j], ...Q[i]); });
      const c = triangulate(Q.map((q) => dot(q, u)), Q.map((q) => dot(q, v)), [Q.map((_, i) => i)]);
      for (const i of c) out.push(...Q[i]);
    }
    let vol = 0;
    for (let i = 0; i < out.length; i += 9) vol += out[i] * (out[i + 4] * out[i + 8] - out[i + 5] * out[i + 7]) - out[i + 1] * (out[i + 3] * out[i + 8] - out[i + 5] * out[i + 6]) + out[i + 2] * (out[i + 3] * out[i + 7] - out[i + 4] * out[i + 6]);
    if (vol < 0) for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) { const q = out[i + 3 + k]; out[i + 3 + k] = out[i + 6 + k]; out[i + 6 + k] = q; }
    (up ? bosses : plugs).push(new Float32Array(out));
  });
  return { plugs, bosses };
}

/** Recognise cylinders: all normals lie in one plane, all corners at one distance from an axis. */
function fitRound(T: Topo, tris: number[]): Round | null {
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0, w = 0;
  for (const t of tris) { const a = T.area[t], x = T.nor[t * 3], y = T.nor[t * 3 + 1], z = T.nor[t * 3 + 2]; xx += a * x * x; xy += a * x * y; xz += a * x * z; yy += a * y * y; yz += a * y * z; zz += a * z * z; w += a; }
  const e = eigen(xx / w, xy / w, xz / w, yy / w, yz / w, zz / w);
  if (!e || e.least > 2e-4) return null;
  const axis = e.axis, u = unit(Math.abs(axis[2]) < 0.9 ? cross([0, 0, 1], axis) : cross([1, 0, 0], axis)), v = cross(axis, u);
  // Least-squares circle through the projected corners (Kåsa).
  const seen = new Set<number>(), P: [number, number][] = [];
  for (const t of tris) for (let k = 0; k < 3; k++) { const id = T.vid[t * 3 + k]; if (!seen.has(id)) { seen.add(id); const p = at3(T.pos, t * 9 + k * 3); P.push([dot(p, u), dot(p, v)]); } }
  if (P.length < 6) return null;
  let mx = 0, my = 0;
  for (const [x, y] of P) { mx += x; my += y; }
  mx /= P.length; my /= P.length;
  let a = 0, b = 0, c = 0, p = 0, q = 0;
  for (const [X, Y] of P) { const x = X - mx, y = Y - my, r = x * x + y * y; a += x * x; b += x * y; c += y * y; p += r * x; q += r * y; }
  const det = a * c - b * b;
  if (Math.abs(det) < 1e-12) return null;
  const cx = (p * c - q * b) / det / 2, cy = (q * a - p * b) / det / 2;
  let r = 0;
  for (const [x, y] of P) r += Math.hypot(x - mx - cx, y - my - cy);
  r /= P.length;
  for (const [x, y] of P) if (Math.abs(Math.hypot(x - mx - cx, y - my - cy) - r) > Math.max(0.02, r * 0.01)) return null;
  const at = at3(T.pos, tris[0] * 9), h = dot(at, axis), centre: V3 = [0, 1, 2].map((i) => u[i] * (mx + cx) + v[i] * (my + cy) + axis[i] * h) as V3;
  const m: V3 = [0, 1, 2].map((i) => (T.pos[tris[0] * 9 + i] + T.pos[tris[0] * 9 + 3 + i] + T.pos[tris[0] * 9 + 6 + i]) / 3 - centre[i]) as V3;
  return { axis, centre, r, hole: dot(m, at3(T.nor, tris[0] * 3)) < 0 };
}
/** Smallest eigenvalue and its direction for a symmetric 3 × 3 matrix (Jacobi). */
function eigen(xx: number, xy: number, xz: number, yy: number, yz: number, zz: number): { least: number; axis: V3 } | null {
  const A = [[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]], V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let s = 0; s < 24; s++) {
    let p = 0, q = 1;
    if (Math.abs(A[0][2]) > Math.abs(A[p][q])) { p = 0; q = 2; }
    if (Math.abs(A[1][2]) > Math.abs(A[p][q])) { p = 1; q = 2; }
    if (Math.abs(A[p][q]) < 1e-14) break;
    const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), sn = t * c;
    for (let k = 0; k < 3; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = c * a - sn * b; A[k][q] = sn * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = A[p][k], b = A[q][k]; A[p][k] = c * a - sn * b; A[q][k] = sn * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - sn * b; V[k][q] = sn * a + c * b; }
  }
  const i = [0, 1, 2].reduce((m, k) => (A[k][k] < A[m][m] ? k : m), 0);
  return { least: Math.max(0, A[i][i]), axis: unit([V[0][i], V[1][i], V[2][i]]) };
}

/** Every side of the face stands straight up on it, so pulling simply makes those sides longer. */
export const squareSides = (f: Face): boolean => f.kind === 'flat' && f.edges.every((e) => e.square);

export interface Field {
  /** welded vertices that move, and by how much per mm of pull (3 numbers each) */
  verts: Int32Array; dir: Float64Array;
  /** the pull can go this far in (−) and out (+) before a neighbouring face collapses */
  min: number; max: number;
}
/** @param keep neighbours stay in their own planes (their angle does not change) */
export function pullField(T: Topo, f: Face, keep: boolean): Field {
  const set = new Set<number>();
  for (const t of f.tris) for (let k = 0; k < 3; k++) set.add(T.vid[t * 3 + k]);
  const verts = Int32Array.from(set), dir = new Float64Array(verts.length * 3);
  const straight = f.kind === 'flat' && !keep, own = new Set<number>();
  for (let i = 0; i < f.core; i++) for (let k = 0; k < 3; k++) own.add(T.vid[f.tris[i] * 3 + k]);
  const inner = new Set<number>(f.tris.slice(f.core).flatMap((t) => [T.vid[t * 3], T.vid[t * 3 + 1], T.vid[t * 3 + 2]]));
  for (let i = 0; i < verts.length; i++) {
    if (straight || !own.has(verts[i]) || inner.has(verts[i])) { dir.set(f.normal, i * 3); continue; } // details move as one piece
    const mine: V3[] = [], other: V3[] = [], v = verts[i];
    const add = (l: V3[], n: V3): void => { if (!l.some((m) => dot(m, n) > 0.99995)) l.push(n); };
    for (let c = T.start[v]; c < T.start[v + 1]; c++) { const t = Math.floor(T.corners[c] / 3); if (T.area[t] > 1e-6) add(f.mask[t] ? mine : other, at3(T.nor, t * 3)); }
    if (!mine.length) mine.push(f.normal);
    // Normal equations of { n·u = 1, m·u = 0 }; the small diagonal term picks the shortest answer.
    let a = 1e-7, b = 0, c = 0, d = 1e-7, e = 0, g = 1e-7, p = 0, q = 0, r = 0;
    const row = (n: V3, rhs: number): void => { a += n[0] * n[0]; b += n[0] * n[1]; c += n[0] * n[2]; d += n[1] * n[1]; e += n[1] * n[2]; g += n[2] * n[2]; p += n[0] * rhs; q += n[1] * rhs; r += n[2] * rhs; };
    for (const n of mine) row(n, 1);
    // A neighbour that is almost level with the face cannot hold it; it simply stretches.
    for (const m of other) if (mine.every((n) => Math.abs(dot(n, m)) < 0.94)) row(m, 0);
    const A = d * g - e * e, B = c * e - b * g, C = b * e - c * d, det = a * A + b * B + c * C;
    let u: V3 = [(A * p + B * q + C * r) / det, (B * p + (a * g - c * c) * q + (b * c - a * e) * r) / det, (C * p + (b * c - a * e) * q + (a * d - b * b) * r) / det];
    const l = Math.hypot(...u);
    if (!Number.isFinite(l) || l < 0.2) u = f.normal; else if (l > 5) u = u.map((x) => (x * 5) / l) as V3;
    dir.set(u, i * 3);
  }
  const { min, max } = limits(T, verts, dir, slidesOf(T, f));
  return { verts, dir, min, max };
}

/** A flat neighbour of the face. While its corners only slide within its plane, its outline changes but it stays flat. */
interface Slide { id: number; tris: number[]; normal: V3; u: V3; v: V3; /** vertex ids, outline first, then holes */ loops: number[][] }
function slidesOf(T: Topo, f: Face): Slide[] {
  const out: Slide[] = [], done = new Set<number>();
  for (const e of f.edges) {
    if (e.tri < 0 || done.has(T.flat[e.tri])) continue;
    const id = T.flat[e.tri], tris = [e.tri], seen = new Set(tris), from = new Map<number, number>();
    done.add(id);
    let sound = true, big = e.tri;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      if (T.area[t] > T.area[big]) big = t;
      for (let k = 0; k < 3; k++) {
        const c = T.nb[t * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3);
        if (q >= 0 && T.flat[q] === id) { if (!seen.has(q)) { seen.add(q); tris.push(q); } continue; }
        const a = T.vid[t * 3 + k];
        if (from.has(a)) sound = false; // outlines touch in a point; leave this face alone
        from.set(a, T.vid[t * 3 + ((k + 1) % 3)]);
      }
    }
    if (!sound) continue;
    const normal = at3(T.nor, big * 3), u = unit(Math.abs(normal[2]) < 0.9 ? cross([0, 0, 1], normal) : cross([1, 0, 0], normal)), v = cross(normal, u);
    const loops: number[][] = [];
    while (from.size && sound) {
      const a = from.keys().next().value!, l = [a];
      let b = from.get(a)!;
      from.delete(a);
      while (b !== a) { l.push(b); const c = from.get(b); if (c === undefined) { sound = false; break; } from.delete(b); b = c; }
      loops.push(l);
    }
    if (!sound) continue;
    const xy = (i: number): [number, number] => { const p = at3(T.pos, T.corners[T.start[i]] * 3); return [dot(p, u), dot(p, v)]; };
    const size = loops.map((l) => { const p = l.map(xy); return p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0); });
    if (size.filter((a) => a > 0).length !== 1) continue;
    const o = size.findIndex((a) => a > 0);
    out.push({ id, tris, normal, u, v, loops: [loops[o], ...loops.filter((_, i) => i !== o)] });
  }
  return out;
}
/** Do any two outline edges cross, or has a hole left its outline? Only edges with a moving corner need testing. */
function crossed(x: ArrayLike<number>, y: ArrayLike<number>, loops: number[][], moving: ArrayLike<number>): boolean {
  const E: [number, number][] = loops.flatMap((l) => l.map((a, i) => [a, l[(i + 1) % l.length]] as [number, number]));
  const turn = (a: number, b: number, c: number): number => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
  for (const [a, b] of E) if (moving[a] || moving[b]) for (const [c, d] of E) {
    if (a === c || a === d || b === c || b === d) continue;
    if (Math.max(x[a], x[b]) < Math.min(x[c], x[d]) || Math.max(x[c], x[d]) < Math.min(x[a], x[b]) || Math.max(y[a], y[b]) < Math.min(y[c], y[d]) || Math.max(y[c], y[d]) < Math.min(y[a], y[b])) continue;
    if (turn(a, b, c) > 0 !== turn(a, b, d) > 0 && turn(c, d, a) > 0 !== turn(c, d, b) > 0) return true;
  }
  const inside = (p: number, l: number[]): boolean => { let w = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (y[l[i]] > y[p] !== y[l[j]] > y[p] && x[p] < ((x[l[j]] - x[l[i]]) * (y[p] - y[l[i]])) / (y[l[j]] - y[l[i]]) + x[l[i]]) w = !w; return w; };
  return loops.slice(1).some((h) => !inside(h[0], loops[0]));
}

/**
 * How far corners can travel along `dir` before a triangle turns over. The normal of a triangle
 * whose corners move linearly is quadratic in the distance, so the first flip is a root.
 */
function limits(T: Topo, verts: Int32Array, dir: Float64Array, slides: Slide[]): { min: number; max: number } {
  const slot = new Map<number, number>(), done = new Set<number>();
  verts.forEach((v, i) => slot.set(v, i));
  let min = -Infinity, max = Infinity;
  const P = T.pos, note = (s: number): void => { if (s > 0) max = Math.min(max, s); else min = Math.max(min, s); };
  // Flat neighbours that stay flat are refilled later, so what counts there is outlines meeting.
  for (const s of slides) {
    const list = s.loops.flat(), at = new Map(list.map((v, i) => [v, i] as [number, number])), D = list.map((v) => { const i = slot.get(v); return i === undefined ? [0, 0, 0] as V3 : at3(dir, i * 3); });
    if (D.some((d) => Math.abs(dot(d, s.normal)) > 1e-3 * Math.max(1, Math.hypot(...d)))) continue;
    for (const t of s.tris) done.add(t);
    const q = list.map((v) => at3(P, T.corners[T.start[v]] * 3)), x = q.map((p) => dot(p, s.u)), y = q.map((p) => dot(p, s.v)), dx = D.map((d) => dot(d, s.u)), dy = D.map((d) => dot(d, s.v));
    const E = s.loops.flatMap((l) => l.map((a, i) => [at.get(a)!, at.get(l[(i + 1) % l.length])!] as [number, number]));
    for (let p = 0; p < list.length; p++) for (const [a, b] of E) {
      if (p === a || p === b || (!dx[p] && !dy[p] && !dx[a] && !dy[a] && !dx[b] && !dy[b])) continue;
      // Corner p meets line a–b when cross(b − a, p − a) = 0; both sides move linearly.
      const ex = x[b] - x[a], ey = y[b] - y[a], fx = x[p] - x[a], fy = y[p] - y[a], gx = dx[b] - dx[a], gy = dy[b] - dy[a], hx = dx[p] - dx[a], hy = dy[p] - dy[a];
      const A = gx * hy - gy * hx, B = ex * hy - ey * hx + gx * fy - gy * fx, C = ex * fy - ey * fx;
      if (Math.abs(C) < 1e-9 && Math.abs(B) < 1e-9) continue; // slides along the same line
      for (const r of roots(A, B, C)) {
        const X = ex + gx * r, Y = ey + gy * r, l = X * X + Y * Y, k = l > 0 ? ((fx + hx * r) * X + (fy + hy * r) * Y) / l : 0;
        if (k > -1e-6 && k < 1 + 1e-6 && Math.abs(r) > 1e-6) note(r * 0.998);
      }
    }
  }
  for (const v of verts) for (let c = T.start[v]; c < T.start[v + 1]; c++) {
    const t = Math.floor(T.corners[c] / 3);
    if (done.has(t)) continue;
    done.add(t);
    const o = t * 9, l = Math.max(Math.hypot(P[o] - P[o + 3], P[o + 1] - P[o + 4], P[o + 2] - P[o + 5]), Math.hypot(P[o + 3] - P[o + 6], P[o + 4] - P[o + 7], P[o + 5] - P[o + 8]), Math.hypot(P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]));
    if ((2 * T.area[t]) / Math.max(l, 1e-9) < 0.004) continue; // needles say nothing useful
    const u: V3[] = [0, 1, 2].map((k) => { const i = slot.get(T.vid[t * 3 + k]); return i === undefined ? [0, 0, 0] : at3(dir, i * 3); });
    const e: V3 = [P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]], g: V3 = [P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]];
    const de: V3 = [u[1][0] - u[0][0], u[1][1] - u[0][1], u[1][2] - u[0][2]], dg: V3 = [u[2][0] - u[0][0], u[2][1] - u[0][1], u[2][2] - u[0][2]];
    const N0 = cross(e, g), k = dot(N0, N0), x = cross(de, g), y = cross(e, dg), a = dot(cross(de, dg), N0) / k, b = (dot(x, N0) + dot(y, N0)) / k;
    for (const s of roots(a, b, 1 - 1e-3)) note(s);
  }
  return { min, max };
}
function roots(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-12) return Math.abs(b) < 1e-9 ? [] : [-c / b];
  const d = b * b - 4 * a * c;
  if (d < 0) return [];
  const q = -0.5 * (b + Math.sign(b || 1) * Math.sqrt(d));
  return q === 0 ? [] : [q / a, c / q];
}

/** Closed loops of vertex ids around a flat face, face on the left. */
export function loopsOf(f: Face): { verts: number[]; edges: Edge[] }[] {
  const from = new Map<number, Edge[]>(), out: { verts: number[]; edges: Edge[] }[] = [];
  for (const e of f.edges) { const l = from.get(e.a); if (l) l.push(e); else from.set(e.a, [e]); }
  for (const e0 of f.edges) {
    if (!from.get(e0.a)?.includes(e0)) continue;
    const edges: Edge[] = [];
    let e: Edge | undefined = e0;
    while (e) { const l: Edge[] = from.get(e.a)!; l.splice(l.indexOf(e), 1); edges.push(e); e = from.get(e.b)?.[0]; }
    if (edges.length > 2 && edges[edges.length - 1].b === edges[0].a) out.push({ verts: edges.map((q) => q.a), edges });
  }
  return out;
}

/** Working copy of a mesh in which one face can be moved about freely. */
export class LiveEdit {
  readonly pos: Float32Array; readonly nor: Float32Array;
  readonly verts: Int32Array;
  /** original corner positions, 3 numbers per vertex */
  readonly rest: Float64Array;
  /** triangles that may change shape */
  readonly touched: Int32Array;
  /** triangles in the working copy: the original ones, then new walls, then refilled neighbours */
  readonly n: number;
  private corners: Int32Array[];
  private slides: (Slide & { x: Float64Array; y: Float64Array; moving: Int32Array; local: number[][]; first: number; room: number; mine: number[]; filled: boolean; bad: boolean })[] = [];

  /** @param walls the face leaves its neighbours behind and grows new straight sides */
  constructor(private T: Topo, f: Face, readonly walls: boolean, normals: Float32Array) {
    const slides = walls ? [] : slidesOf(T, f), roomFor = (s: Slide): number => s.loops.reduce((a, l) => a + l.length + 2, -4);
    const extra = (walls ? f.edges.length * 2 : 0) + slides.reduce((a, s) => a + roomFor(s), 0);
    this.n = T.n + extra;
    this.pos = new Float32Array(this.n * 9); this.pos.set(T.pos.subarray(0, T.n * 9));
    this.nor = new Float32Array(this.n * 9); this.nor.set(normals.subarray(0, T.n * 9));
    const set = new Map<number, number[]>();
    for (const t of f.tris) for (let k = 0; k < 3; k++) { const v = T.vid[t * 3 + k], c = t * 3 + k, l = set.get(v); if (l) l.push(c); else set.set(v, [c]); }
    if (!walls) for (const [v, l] of set) { l.length = 0; for (let c = T.start[v]; c < T.start[v + 1]; c++) l.push(T.corners[c]); }
    else f.edges.forEach((e, i) => {
      const t = T.n + i * 2, a = this.where(e.a), b = this.where(e.b);
      for (const [c, p] of [[0, a], [1, b], [2, b], [3, a], [4, b], [5, a]] as [number, V3][]) this.pos.set(p, (t * 3 + c) * 3);
      set.get(e.b)!.push(t * 3 + 2, t * 3 + 4); set.get(e.a)!.push(t * 3 + 5);
    });
    this.verts = Int32Array.from(set.keys()); this.corners = [...set.values()].map((l) => Int32Array.from(l));
    this.rest = new Float64Array(this.verts.length * 3);
    this.verts.forEach((v, i) => this.rest.set(this.where(v), i * 3));
    const tr = new Set<number>(), index = new Map<number, number>();
    for (const l of this.corners) for (const c of l) tr.add(Math.floor(c / 3));
    this.touched = Int32Array.from(tr).sort();
    this.verts.forEach((v, i) => index.set(v, i));
    let first = T.n + (walls ? f.edges.length * 2 : 0);
    for (const s of slides) {
      const list = s.loops.flat(), P = list.map((v) => this.where(v));
      let at = 0;
      this.slides.push({
        ...s, x: Float64Array.from(P, (p) => dot(p, s.u)), y: Float64Array.from(P, (p) => dot(p, s.v)), moving: Int32Array.from(list, (v) => (index.get(v) ?? -1) + 1),
        local: s.loops.map((l) => l.map(() => at++)), first, room: roomFor(s), mine: s.tris, filled: false, bad: false,
      });
      first += roomFor(s);
    }
  }
  private where(v: number): V3 { return at3(this.T.pos, this.T.corners[this.T.start[v]] * 3); }
  private renormal(t: number): void {
    const P = this.pos, N = this.nor, o = t * 9, ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    for (let k = 0; k < 9; k += 3) { N[o + k] = x / l; N[o + k + 1] = y / l; N[o + k + 2] = z / l; }
  }

  /** Send corner i to wherever `f` says (`f` gets the resting position and writes the new one). False if the mesh would fold. */
  move(f: (i: number, p: V3) => void): boolean {
    const p: V3 = [0, 0, 0], now = this.now;
    for (let i = 0; i < this.verts.length; i++) {
      p[0] = this.rest[i * 3]; p[1] = this.rest[i * 3 + 1]; p[2] = this.rest[i * 3 + 2];
      f(i, p);
      now[i * 3] = p[0]; now[i * 3 + 1] = p[1]; now[i * 3 + 2] = p[2];
      for (const c of this.corners[i]) { this.pos[c * 3] = p[0]; this.pos[c * 3 + 1] = p[1]; this.pos[c * 3 + 2] = p[2]; }
    }
    for (const s of this.slides) if (s.filled) this.restore(s);
    for (const t of this.touched) this.renormal(t);
    const calm = new Set<number>();
    let sound = true;
    for (const s of this.slides) {
      let level = true;
      for (let i = 0; i < s.moving.length && level; i++) if (s.moving[i]) { const k = (s.moving[i] - 1) * 3; level = Math.abs((now[k] - this.rest[k]) * s.normal[0] + (now[k + 1] - this.rest[k + 1]) * s.normal[1] + (now[k + 2] - this.rest[k + 2]) * s.normal[2]) < 2e-4; }
      if (!level) continue;
      calm.add(s.id);
      if (s.mine.some((t) => this.turned(t))) { this.refill(s); if (s.bad) sound = false; }
    }
    if (sound) for (const t of this.touched) if (t < this.T.n && !calm.has(this.T.flat[t]) && this.turned(t)) { sound = false; break; }
    return sound;
  }
  private get now(): Float64Array { return (this.buf ??= new Float64Array(this.rest.length)); }
  private buf: Float64Array | null = null;

  /**
   * Go towards a pose and stop at the last sound one on the way. `f` gets s from 0 (rest) to 1.
   * Returns how much of the way was possible.
   */
  to(f: (i: number, p: V3, s: number) => void): number {
    const at = (s: number): boolean => this.move((i, p) => f(i, p, s));
    if (at(1)) return 1;
    let lo = 0, hi = 1;
    for (let k = 1; k <= 10; k++) if (at(k / 10)) lo = k / 10; else { hi = k / 10; break; }
    for (let k = 0; k < 8; k++) { const m = (lo + hi) / 2; if (at(m)) lo = m; else hi = m; }
    at(lo);
    return lo;
  }

  /** Has this triangle turned over compared with the original mesh? */
  private turned(t: number): boolean {
    const T = this.T, o = t * 9, P = T.pos;
    const l = Math.max(Math.hypot(P[o] - P[o + 3], P[o + 1] - P[o + 4], P[o + 2] - P[o + 5]), Math.hypot(P[o + 3] - P[o + 6], P[o + 4] - P[o + 7], P[o + 5] - P[o + 8]), Math.hypot(P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]));
    if ((2 * T.area[t]) / Math.max(l, 1e-9) < 0.004) return false;
    return this.nor[o] * T.nor[t * 3] + this.nor[o + 1] * T.nor[t * 3 + 1] + this.nor[o + 2] * T.nor[t * 3 + 2] < 0.02;
  }
  /** Triangulate a flat neighbour afresh for its changed outline. */
  private refill(s: LiveEdit['slides'][number]): void {
    const now = this.now;
    for (let i = 0; i < s.moving.length; i++) if (s.moving[i]) { const p = at3(now, (s.moving[i] - 1) * 3); s.x[i] = dot(p, s.u); s.y[i] = dot(p, s.v); }
    s.bad = crossed(s.x, s.y, s.local, s.moving);
    if (s.bad) return;
    const tri = triangulate(s.x, s.y, s.local), list = s.loops.flat(), P = list.map((v, i) => (s.moving[i] ? at3(now, (s.moving[i] - 1) * 3) : this.where(v)));
    for (const t of s.mine) this.collapse(t);
    for (let t = 0; t < s.room; t++) {
      if (t * 3 >= tri.length) { this.collapse(s.first + t); continue; }
      for (let k = 0; k < 3; k++) { this.pos.set(P[tri[t * 3 + k]], (s.first + t) * 9 + k * 3); this.nor.set(s.normal, (s.first + t) * 9 + k * 3); }
    }
    s.filled = true;
  }
  private restore(s: LiveEdit['slides'][number]): void {
    for (let t = 0; t < s.room; t++) this.collapse(s.first + t);
    const now = this.now, moved = new Map<number, number>();
    this.verts.forEach((v, i) => moved.set(v, i));
    for (const t of s.mine) for (let k = 0; k < 3; k++) { const v = this.T.vid[t * 3 + k], i = moved.get(v); this.pos.set(i === undefined ? this.where(v) : at3(now, i * 3), t * 9 + k * 3); this.nor.set(s.normal, t * 9 + k * 3); }
    s.filled = false;
  }
  private collapse(t: number): void { this.pos.fill(0, t * 9, t * 9 + 9); }

  /** The finished mesh, with paint carried over where triangles were replaced. */
  result(paint?: Uint8Array): { positions: Float32Array; paint?: Uint8Array } {
    const P = this.pos, live: number[] = [];
    for (let t = 0; t < this.n; t++) { const o = t * 9; if (P[o] !== P[o + 3] || P[o + 1] !== P[o + 4] || P[o + 2] !== P[o + 5] || P[o] !== P[o + 6] || P[o + 1] !== P[o + 7] || P[o + 2] !== P[o + 8]) live.push(t); }
    const positions = new Float32Array(live.length * 9);
    live.forEach((t, i) => positions.set(P.subarray(t * 9, t * 9 + 9), i * 9));
    if (!paint) return { positions };
    const out = new Uint8Array(live.length), at = new Map<number, number>();
    for (const s of this.slides) if (s.filled) {
      const area = new Map<number, number>();
      for (const t of s.mine) area.set(paint[t], (area.get(paint[t]) ?? 0) + this.T.area[t]);
      const c = [...area].sort((a, b) => b[1] - a[1])[0][0];
      for (let t = 0; t < s.room; t++) at.set(s.first + t, c);
    }
    live.forEach((t, i) => { out[i] = t < this.T.n ? paint[t] : at.get(t) ?? 0; });
    return { positions, paint: out };
  }
}

/**
 * The volume between a flat face and its new place `d` mm away, as outlines for the kernel.
 * Pulling out sweeps the face as it is. Pushing in must also take what lies under pockets, so
 * those outlines are filled; a boss standing on the face keeps its place. Sides that stand
 * square on the face are widened by a hair, or a paper-thin skin could be left behind.
 */
export function sweepOf(T: Topo, f: Face, d: number, frame: number[]): { loops: [number, number][][]; z0: number; z1: number } {
  const X = at3(frame, 0), Y = at3(frame, 4), O = at3(frame, 12);
  const flat = (v: number): [number, number] => { const p = at3(T.pos, T.corners[T.start[v]] * 3), q: V3 = [p[0] - O[0], p[1] - O[1], p[2] - O[2]]; return [dot(q, X), dot(q, Y)]; };
  const all = loopsOf(f).map((l) => ({ p: l.verts.map(flat), e: l.edges })), size = (p: [number, number][]): number => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0);
  if (d >= 0) return { loops: all.map((l) => l.p), z0: -0.01, z1: d };
  const loops = all.filter((l) => size(l.p) > 0 || l.e.every((e) => e.up)).map((l) => {
    if (size(l.p) < 0) return l.p;
    const n = l.p.length, line = l.p.map((a, i) => { const b = l.p[(i + 1) % n], s = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / s, ny = (a[0] - b[0]) / s, w = l.e[i].square && !l.e[i].up ? 0.01 : 0; return { nx, ny, c: nx * a[0] + ny * a[1] + w }; });
    return l.p.map((a, i): [number, number] => { const g = line[(i + n - 1) % n], h = line[i], det = g.nx * h.ny - g.ny * h.nx; if (Math.abs(det) < 0.05) { const w = h.c - h.nx * a[0] - h.ny * a[1]; return [a[0] + h.nx * w, a[1] + h.ny * w]; } return [(g.c * h.ny - g.ny * h.c) / det, (g.nx * h.c - g.c * h.nx) / det]; });
  });
  return { loops, z0: d, z1: 0.01 };
}
