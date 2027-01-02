/**
 * smooth.ts: evens out the surface of a mesh, all of it or only where the brush rubs.
 *
 * Both look for the same thing. Every corner moves by d, so that
 *
 *     d = s²·(bending of the new surface − c·n)
 *
 * which levels whatever is narrower than a few s. Plain smoothing (c = 0) also shrinks everything round,
 * as a ball is nothing but one big bump. So c, the usual curvature of the area around, is put back:
 * what bends the same all along, like a cylinder or a ball, stays exactly as it is. The brush does
 * this for a small patch around it and goes part of the way with every touch, so it takes off bumps and
 * leaves the shape alone, more so the longer one rubs.
 *
 * All of it works on a mesh whose triangles are laid out anew where they are too large or too thin to
 * bend, see clay.ts.
 */
import { Clay, clumsy, grown, relay, Surface } from './clay';

/** A plane that what stands on it must not leave, such as the bed: unit normal and distance from the origin. */
export interface Floor { n: [number, number, number]; d: number }

const scratch = new WeakMap<Clay, { no: Int32Array; hot: Float64Array }>();
/**
 * One touch of the brush around a point on or near triangle `t0`. `force` runs from 0 to 1: how much of the way
 * to the even surface everything goes at once. `sharp`: edges sharper than this many degrees stay. Returns a
 * triangle close by, to start from next time.
 */
export function rub(c: Clay, t0: number, [x, y, z]: [number, number, number], r: number, force: number, o: { floor?: Floor; sharp?: number; limit?: number } = {}): number {
  const s = brushReach(r), R = r * 1.3, size = Math.max(0.16, Math.min(1.4, s * 0.55)), keep = o.sharp !== undefined, cos = Math.cos(((o.sharp ?? 40) * Math.PI) / 180), N0 = o.floor?.n;
  let w = scratch.get(c); if (!w) scratch.set(c, (w = { no: new Int32Array(0), hot: new Float64Array(0) }));
  const low = (v: number): boolean => !!N0 && Math.abs(c.V[v * 3] * N0[0] + c.V[v * 3 + 1] * N0[1] + c.V[v * 3 + 2] * N0[2] - o.floor!.d) < 0.03, far2 = (v: number): number => (c.V[v * 3] - x) ** 2 + (c.V[v * 3 + 1] - y) ** 2 + (c.V[v * 3 + 2] - z) ** 2;
  /** Sharp sides among these triangles. */
  const hard = (l: number[]): [number, number][] => { const first = new Map<number, number>(), out: [number, number][] = []; for (const t of l) for (let k = 0; k < 3; k++) { const a = c.T[t * 3 + k], b = c.T[t * 3 + ((k + 1) % 3)], key = Math.min(a, b) * 2 ** 26 + Math.max(a, b), q = first.get(key); if (q === undefined) first.set(key, t); else if (c.bend(q, t) < cos) out.push([a, b]); } return out; };
  let t = c.near(t0, x, y, z), patch = c.ball(t, x, y, z, R);
  const within = (q: number): boolean => { for (let k = 0; k < 3; k++) if (far2(c.T[q * 3 + k]) < r * r) return true; return false; };
  if (patch.some((q) => clumsy(c, q, within(q) ? size : size * 3))) {
    const had = w.hot.length, hot = grown(w.hot, c.n); if (hot.length > had) hot.fill(Infinity, had);
    const mine: number[] = []; for (const q of patch) for (let k = 0; k < 3; k++) { const v = c.T[q * 3 + k]; if (hot[v] && far2(v) < r * r) { hot[v] = 0; mine.push(v); } }
    // A triangle may be larger than the brush and have no corner in it: split those first.
    if (!mine.length || patch.some((q) => clumsy(c, q, size * 3))) c.refine(patch, size * 2.5, (q) => c.far2(q, x, y, z) < R * R, o.limit ?? 2e6, (v) => { w!.hot = hot; if (v < hot.length && far2(v) < r * r) { hot[v] = 0; mine.push(v); } });
    const n0 = c.n, g = grown(hot, c.n); if (g !== hot) { g.fill(Infinity, hot.length); for (let v = hot.length; v < c.n; v++) if (far2(v) < r * r) { g[v] = 0; mine.push(v); } }
    t = c.near(t, x, y, z); patch = c.ball(t, x, y, z, R);
    const job = { size, slack: size * 0.03, hot: g, band: 1e-6, lines: clearLines(hard(patch), c.V, r / 2).lines, on: null, rounds: 1, limit: o.limit ?? 2e6, ground: low, list: patch };
    relay(c, job);
    w.hot = job.hot; for (const v of mine) w.hot[v] = Infinity; for (let v = n0; v < c.n; v++) w.hot[v] = Infinity; w.hot.fill(Infinity, c.n);
    t = c.near(c.from[t] < 0 ? patch.find((q) => c.from[q] >= 0) ?? 0 : t, x, y, z); patch = c.ball(t, x, y, z, R);
  }
  const m = patch.length, ids: number[] = [], tri = new Int32Array(m * 3), at = (w.no = grown(w.no, c.n)), { T, V } = c;
  for (let i = 0; i < m; i++) for (let k = 0; k < 3; k++) { const v = T[patch[i] * 3 + k]; if (ids[at[v]] !== v) { at[v] = ids.length; ids.push(v); } tri[i * 3 + k] = at[v]; }
  const n = ids.length, X = new Float64Array(n * 3), free = new Uint8Array(n).fill(1);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) X[i * 3 + k] = V[ids[i] * 3 + k]; if (far2(ids[i]) > (R * 0.97) ** 2 || low(ids[i])) free[i] = 0; } // what lies on the bed stays there
  // Hold still: the rim of the patch, the border of an open mesh, and sharp edges that are to stay.
  const g = pulls(n, tri, X);
  for (let i = 0; i < n; i++) if (g.rim[i]) free[i] = 0;
  if (keep) for (const v of clearLines(hard(patch), V, r / 2).lines.keys()) free[at[v]] = 0;
  const d = shift(g, tri, X, free, s, { tol: 1e-3, most: 1 });
  for (let i = 0; i < n; i++) {
    const v = ids[i], d2 = far2(v) / (r * r), f = d2 >= 1 || !free[i] ? 0 : (1 - d2) ** 2 * force;
    if (!f) continue;
    for (let k = 0; k < 3; k++) V[v * 3 + k] += f * d[i * 3 + k];
    const l = c.around(v);
    for (let j = 0; j < l.length; j++) c.touched.add(l[j]);
  }
  return t;
}

/** How far the brush evens things out: bumps of about half its radius and less go. */
export const brushReach = (r: number): number => reachOf(r * 0.5);
/** The length s at which a quarter is left of bumps this wide. Narrower ones all but vanish. */
const reachOf = (bump: number): number => Math.max(0.05, bump * 0.55);

/* ------------------------------------------------------------------ */
/* The balance between near and even                                    */
/* ------------------------------------------------------------------ */

/** How corners pull on each other, row by row, and the area around each. With cotangent weights the pulls in a flat area cancel out, whatever its triangles look like. */
interface Pulls { n: number; row: Int32Array; col: Int32Array; val: Float64Array; mass: Float64Array; /** 1 = at a side with one triangle only */ rim: Uint8Array }
function pulls(n: number, T: Int32Array, V: Float64Array, m = T.length / 3): Pulls {
  const row = new Int32Array(n + 1);
  for (let i = 0; i < m * 3; i++) row[T[i] + 1] += 2;
  for (let v = 0; v < n; v++) row[v + 1] += row[v];
  const col = new Int32Array(row[n]), val = new Float64Array(row[n]), mass = new Float64Array(n), at = row.slice();
  for (let t = 0; t < m; t++) {
    const i0 = T[t * 3], i1 = T[t * 3 + 1], i2 = T[t * 3 + 2], a = i0 * 3, b = i1 * 3, c = i2 * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz, uv = ux * vx + uy * vy + uz * vz, area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2, f = 1 / (4 * Math.max(area, 1e-7));
    const put = (p: number, q: number, w: number): void => { col[at[p]] = q; val[at[p]++] = w; col[at[q]] = p; val[at[q]++] = w; }; // half the cotangent of the corner across
    put(i1, i2, uv * f); put(i2, i0, (uu - uv) * f); put(i0, i1, (vv - uv) * f);
    mass[i0] += area / 3; mass[i1] += area / 3; mass[i2] += area / 3;
  }
  // every neighbour came twice, once from each side; add those up
  const rim = new Uint8Array(n), times = new Uint8Array(row[n]);
  let k = 0;
  for (let v = 0, from = 0; v < n; v++) {
    const e = row[v + 1], first = k;
    for (let j = from; j < e; j++) { let h = first; while (h < k && col[h] !== col[j]) h++; if (h < k) { val[h] += val[j]; times[h] = 2; } else { const q = col[j], w = val[j]; col[k] = q; val[k] = w; times[k++] = 1; } }
    for (let h = first; h < k; h++) if (times[h] < 2) rim[v] = 1;
    from = e; row[v + 1] = k;
  }
  return { n, row, col: col.slice(0, k), val: val.slice(0, k), mass, rim };
}
/** Corners that can move, as a graph of their own: how strongly neighbours pull on each other, and how strongly each is held by what stands still. */
interface Net { n: number; row: Int32Array; col: Int32Array; w: Float64Array; q: Float64Array; x: Float64Array; /** the group each belongs to one level up */ up: Int32Array | null }
/** The same graph with every corner and the neighbours it is tied to most taken together as one. */
function grouped(f: Net): Net {
  const { n, row, col, w } = f, up = new Int32Array(n).fill(-1);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (up[i] >= 0) continue;
    let all = true, most = 0;
    for (let j = row[i]; j < row[i + 1]; j++) if (w[j] > most) most = w[j];
    for (let j = row[i]; j < row[i + 1]; j++) if (up[col[j]] >= 0 && w[j] >= most * 0.15) { all = false; break; }
    if (!all) continue;
    up[i] = k; for (let j = row[i]; j < row[i + 1]; j++) if (w[j] >= most * 0.15) up[col[j]] = k;
    k++;
  }
  const late: number[] = [];
  for (let i = 0; i < n; i++) if (up[i] < 0) { let best = -1, to = -1; for (let j = row[i]; j < row[i + 1]; j++) if (up[col[j]] >= 0 && w[j] > best) { best = w[j]; to = up[col[j]]; } late.push(i, to); }
  for (let i = 0; i < late.length; i += 2) up[late[i]] = late[i + 1] >= 0 ? late[i + 1] : k++;
  const x = new Float64Array(k * 3), q = new Float64Array(k), start = new Int32Array(k + 1), list = new Int32Array(n);
  for (let i = 0; i < n; i++) { const g = up[i]; start[g + 1]++; q[g] += f.q[i] / 2; for (let a = 0; a < 3; a++) x[g * 3 + a] += f.x[i * 3 + a]; }
  for (let g = 0; g < k; g++) { const c = start[g + 1] || 1; for (let a = 0; a < 3; a++) x[g * 3 + a] /= c; start[g + 1] += start[g]; }
  { const at = start.slice(); for (let i = 0; i < n; i++) list[at[up[i]]++] = i; }
  // pulls between groups: what crosses from one to the other, less the farther apart they are
  const R = new Int32Array(k + 1), C = new Int32Array(row[n]), W = new Float64Array(row[n]), slot = new Int32Array(k).fill(-1);
  let e = 0;
  for (let g = 0; g < k; g++) {
    const from = e;
    for (let m = start[g]; m < start[g + 1]; m++) {
      const i = list[m];
      for (let j = row[i]; j < row[i + 1]; j++) {
        const o = col[j], h = up[o];
        if (h === g) continue;
        const X = x[h * 3] - x[g * 3], Y = x[h * 3 + 1] - x[g * 3 + 1], Z = x[h * 3 + 2] - x[g * 3 + 2], l = X * X + Y * Y + Z * Z, d = (f.x[o * 3] - f.x[i * 3]) * X + (f.x[o * 3 + 1] - f.x[i * 3 + 1]) * Y + (f.x[o * 3 + 2] - f.x[i * 3 + 2]) * Z;
        if (slot[h] < from) { slot[h] = e; C[e] = h; W[e++] = 0; }
        W[slot[h]] += w[j] * Math.max(0.05, Math.min(1, d / (l || 1)));
      }
    }
    R[g + 1] = e;
  }
  f.up = up;
  return { n: k, row: R, col: C.slice(0, e), w: W.slice(0, e), q, x, up: null };
}
/**
 * Solves mass·x + l2·(pulls) = b with `k` values per corner. Conjugate gradients, guided by rough answers from
 * the coarse levels: those get the large waves right, and a sweep forth and back on each level the small ones.
 */
class Ladder {
  private M: Float64Array[] = []; private D: Float64Array[] = []; private R: Float64Array[] = []; private Z: Float64Array[] = []; private Y: Float64Array[] = [];
  constructor(private nets: Net[], mass: Float64Array, private l2: number, private k: 1 | 3) {
    nets.forEach(({ n, row, w, q }, a) => {
      const m = a ? this.M[a] : mass, d = new Float64Array(n);
      this.M[a] = m;
      for (let i = 0; i < n; i++) { let c = q[i]; for (let j = row[i], e = row[i + 1]; j < e; j++) c += w[j]; d[i] = Math.max(1e-12, m[i] + l2 * c); }
      this.D.push(d);
      for (const l of [this.R, this.Z, this.Y]) l.push(new Float64Array(a || l === this.Y ? n * k : 0));
      if (a + 1 < nets.length) { const c = new Float64Array(nets[a + 1].n), up = nets[a].up!; for (let i = 0; i < n; i++) c[up[i]] += m[i]; this.M[a + 1] = c; }
    });
  }
  /** r − A·z on one level */
  private rest(a: number, r: Float64Array, z: Float64Array, y: Float64Array): void {
    const { n, row, col, w } = this.nets[a], D = this.D[a], l2 = this.l2;
    if (this.k === 1) { for (let i = 0; i < n; i++) { let c = 0; for (let j = row[i], e = row[i + 1]; j < e; j++) c += w[j] * z[col[j]]; y[i] = r[i] - D[i] * z[i] + l2 * c; } return; }
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      let c = 0, d = 0, f = 0;
      for (let j = row[i], e = row[i + 1]; j < e; j++) { const p = col[j] * 3, u = w[j]; c += u * z[p]; d += u * z[p + 1]; f += u * z[p + 2]; }
      y[o] = r[o] - D[i] * z[o] + l2 * c; y[o + 1] = r[o + 1] - D[i] * z[o + 1] + l2 * d; y[o + 2] = r[o + 2] - D[i] * z[o + 2] + l2 * f;
    }
  }
  /** One sweep over a level, each corner settling between its neighbours. */
  private sweep(a: number, back: boolean): void {
    const { n, row, col, w } = this.nets[a], D = this.D[a], l2 = this.l2, r = this.R[a], z = this.Z[a];
    if (this.k === 1) { for (let t = 0; t < n; t++) { const i = back ? n - 1 - t : t; let c = 0; for (let j = row[i], e = row[i + 1]; j < e; j++) c += w[j] * z[col[j]]; z[i] = (r[i] + l2 * c) / D[i]; } return; }
    for (let t = 0; t < n; t++) {
      const i = back ? n - 1 - t : t, o = i * 3, v = 1 / D[i];
      let c = 0, d = 0, f = 0;
      for (let j = row[i], e = row[i + 1]; j < e; j++) { const p = col[j] * 3, u = w[j]; c += u * z[p]; d += u * z[p + 1]; f += u * z[p + 2]; }
      z[o] = (r[o] + l2 * c) * v; z[o + 1] = (r[o + 1] + l2 * d) * v; z[o + 2] = (r[o + 2] + l2 * f) * v;
    }
  }
  private rough(a: number): void {
    const { k } = this, { n, up } = this.nets[a];
    this.Z[a].fill(0);
    if (!up) { for (let t = 0; t < (this.nets.length > 1 ? 10 : 1); t++) { this.sweep(a, false); this.sweep(a, true); } return; }
    this.sweep(a, false);
    this.rest(a, this.R[a], this.Z[a], this.Y[a]);
    const y = this.Y[a], z = this.Z[a], rc = this.R[a + 1].fill(0), zc = this.Z[a + 1];
    for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) rc[up[i] * k + c] += y[i * k + c];
    this.rough(a + 1);
    for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) z[i * k + c] += zc[up[i] * k + c];
    this.sweep(a, true);
  }
  /** `x` is the first guess and gets the answer. `still`: these keep their third value. */
  solve(b: Float64Array, x: Float64Array, tol: number, most: number, still: Uint8Array | null = null): void {
    const { k } = this, N = b.length, D = this.D[0], r = new Float64Array(N), p = new Float64Array(N), z = new Float64Array(N), y = this.Y[0], none = new Float64Array(N);
    const keep = (v: Float64Array): void => { if (still) for (let i = 0; i < still.length; i++) if (still[i]) v[i * 3 + 2] = 0; };
    const size = (v: Float64Array): number => { let s = 0; if (k === 1) for (let i = 0; i < N; i++) s += (v[i] * v[i]) / D[i]; else for (let i = 0, o = 0; o < N; i++, o += 3) s += (v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2]) / D[i]; return s; };
    this.R[0] = r; this.Z[0] = z;
    this.rest(0, b, x, y); r.set(y); keep(r);
    const goal = Math.max(size(b) * tol, 1e-24);
    if (!(size(r) > goal)) return;
    this.rough(0); keep(z);
    let rz = 0;
    for (let i = 0; i < N; i++) { p[i] = z[i]; rz += r[i] * z[i]; }
    for (let it = 0; it < most; it++) {
      this.rest(0, none, p, y); // = −A·p
      let pq = 0; for (let i = 0; i < N; i++) pq -= p[i] * y[i];
      if (!(pq > 0)) return;
      const a = rz / pq;
      for (let i = 0; i < N; i++) { x[i] += a * p[i]; r[i] += a * y[i]; }
      keep(r);
      if (!(size(r) > goal)) return;
      this.rough(0); keep(z);
      let nz = 0; for (let i = 0; i < N; i++) nz += r[i] * z[i];
      const c = nz / rz; rz = nz;
      for (let i = 0; i < N; i++) p[i] = z[i] + c * p[i];
    }
  }
}
/**
 * How far each corner moves to reach the even surface. `X` are the corners, `moved` is how far those that
 * are not free went already, `s` the length over which things are evened out.
 */
function shift(g: Pulls, T: Int32Array, X: Float64Array, free: Uint8Array, s: number, o: { moved?: Float64Array; /** corners that keep their height */ level?: Uint8Array; tol: number; most: number; step?: (f: number) => void }, m = T.length / 3): Float64Array {
  const { moved } = o, out = moved ? moved.slice() : new Float64Array(g.n * 3), no = new Int32Array(g.n).fill(-1), on: number[] = [];
  for (let i = 0; i < g.n; i++) if (free[i] && g.mass[i] > 0) { no[i] = on.length; on.push(i); }
  const act = Int32Array.from(on), n = act.length, s2 = s * s;
  if (!n) return out;
  // where the surface faces; `size` is the area of the triangles, which the sum of their directions falls short of on an edge
  const N = new Float64Array(n * 3), size = new Float64Array(n);
  for (let t = 0; t < m; t++) {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3, ux = X[b] - X[a], uy = X[b + 1] - X[a + 1], uz = X[b + 2] - X[a + 2], vx = X[c] - X[a], vy = X[c + 1] - X[a + 1], vz = X[c + 2] - X[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
    for (let k = 0; k < 3; k++) { const i = no[T[t * 3 + k]]; if (i >= 0) { N[i * 3] += x; N[i * 3 + 1] += y; N[i * 3 + 2] += z; size[i] += l; } }
  }
  // the free corners by themselves, the pull at every one of them, and how much it bends there
  const row = new Int32Array(n + 1), x = new Float64Array(n * 3), mass = new Float64Array(n), held = new Float64Array(n), B = new Float64Array(n * 3), bend = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) { for (let j = g.row[act[i]], e = g.row[act[i] + 1]; j < e; j++) if (no[g.col[j]] >= 0) k++; row[i + 1] = k; }
  const col = new Int32Array(k), w = new Float64Array(k);
  k = 0;
  for (let i = 0; i < n; i++) {
    const v = act[i], a = v * 3, u = i * 3, l = Math.hypot(N[u], N[u + 1], N[u + 2]) || 1, flat = l / (size[i] || 1);
    N[u] /= l; N[u + 1] /= l; N[u + 2] /= l; mass[i] = g.mass[v];
    let px = 0, py = 0, pz = 0, hx = 0, hy = 0, hz = 0;
    for (let c = 0; c < 3; c++) x[u + c] = X[a + c];
    for (let j = g.row[v], e = g.row[v + 1]; j < e; j++) {
      const q = g.col[j], b = q * 3, p = g.val[j], t = Math.max(p, 0.03); // the pull has to be exact; how things even out does not, as long as nothing pushes
      px += p * (X[a] - X[b]); py += p * (X[a + 1] - X[b + 1]); pz += p * (X[a + 2] - X[b + 2]);
      if (no[q] >= 0) { col[k] = no[q]; w[k++] = t; } else { held[i] += t; if (moved) { hx += t * moved[b]; hy += t * moved[b + 1]; hz += t * moved[b + 2]; } }
    }
    const h = px * N[u] + py * N[u + 1] + pz * N[u + 2];
    bend[i] = h / mass[i];
    if (flat > 0.95) { px = h * N[u]; py = h * N[u + 1]; pz = h * N[u + 2]; } // away from edges only up and down counts; sideways is just the triangles
    if (Math.abs(px) + Math.abs(py) + Math.abs(pz) < 1e-9) px = py = pz = 0;
    B[u] = hx - px; B[u + 1] = hy - py; B[u + 2] = hz - pz;
  }
  const coarser = (f: Net): Net[] => { const l = [f]; while (l.length < 9 && f.n > 200) { const c = grouped(f); if (c.n > f.n * 0.8) { f.up = null; break; } l.push(f = c); } return l; };
  // The usual curvature. Held corners take no part, so nothing is averaged across a sharp edge. First over s, which
  // turns facets and bumps into what they are part of, then over some more. What bends tighter than that is an edge to be rounded, not a shape, and hardly counts.
  const alone = coarser({ n, row, col, w: w.map((v) => Math.min(v, 2)), q: new Float64Array(n), x, up: null });
  // An average over s needs no finer mesh than s/3, so with small triangles groups of them will do.
  const sum = (v: Float64Array, k: number): Float64Array => { const up = alone[k].up!, t = new Float64Array(alone[k + 1].n); for (let i = 0; i < up.length; i++) t[up[i]] += v[i]; return t; };
  let from = 0, M1: Float64Array = mass;
  for (let k = 0; k + 1 < alone.length; k++) { const m = sum(M1, k); let a = 0, b = 0; for (const v of m) { a += v; b += v * v; } if (Math.sqrt(b / a) * 3 > s) break; M1 = m; from = k + 1; }
  const nets = alone.slice(from), group = (v: Float64Array): Float64Array => { for (let k = 0; k < from; k++) v = sum(v, k); return v; };
  const rounds = Math.max(4, o.most), N1 = nets[0].n, all = group(bend.map((v, i) => v * mass[i])), b = new Float64Array(N1), near = new Float64Array(N1), W = new Float64Array(N1);
  new Ladder(nets, M1, s2, 1).solve(all, near, o.tol, rounds);
  const mean = near.slice(), weigh = (usual: Float64Array | null): void => { for (let i = 0; i < N1; i++) W[i] = M1[i] / (1 + (((near[i] - (usual ? usual[i] : 0)) * s) / 0.4) ** 4); };
  weigh(null); for (let i = 0; i < N1; i++) b[i] = W[i] * near[i];
  if (nets[0].up) { // roughly will do for a start
    const up = nets[0].up, l = nets[1].n, W1 = new Float64Array(l), b1 = new Float64Array(l), c1 = new Float64Array(l);
    for (let i = 0; i < N1; i++) { W1[up[i]] += W[i]; b1[up[i]] += b[i]; }
    new Ladder(nets.slice(1), W1, 3 * s2, 1).solve(b1, c1, 1e-3, 20);
    for (let i = 0; i < N1; i++) mean[i] = c1[up[i]];
  } else new Ladder(nets, W, 3 * s2, 1).solve(b, mean, o.tol, rounds);
  // Now by how far it is from usual, or dents would count for more than bumps and round shapes sink a little. What an edge
  // bends had spread to the level faces beside it, which would make those swell; so average once more without the edges.
  weigh(mean); for (let i = 0; i < N1; i++) b[i] = (W[i] / M1[i]) * all[i];
  new Ladder(nets, W, s2, 1).solve(b, near, o.tol, rounds);
  for (let i = 0; i < N1; i++) b[i] = W[i] * near[i];
  new Ladder(nets, W, 3 * s2, 1).solve(b, mean, o.tol, rounds);
  let c = mean; for (let k = from - 1; k >= 0; k--) { const up = alone[k].up!, t = new Float64Array(up.length); for (let i = 0; i < up.length; i++) t[i] = c[up[i]]; c = t; }
  o.step?.(0.4);
  const d = new Float64Array(n * 3), rhs = new Float64Array(n * 3), still = o.level ? Uint8Array.from(act, (v) => o.level![v]) : null, far = 2.5 * s; // nothing that is smoothed moves farther
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) rhs[i * 3 + a] = s2 * (mass[i] * c[i] * N[i * 3 + a] + B[i * 3 + a]);
  if (still) for (let i = 0; i < n; i++) if (still[i]) rhs[i * 3 + 2] = 0;
  new Ladder(coarser({ n, row, col, w, q: held, x, up: null }), mass, s2, 3).solve(rhs, d, o.tol, o.most, still);
  for (let i = 0; i < n; i++) { const v = act[i] * 3, u = i * 3, l = Math.hypot(d[u], d[u + 1], d[u + 2]), f = l <= far ? 1 : l < Infinity ? far / l : 0; for (let a = 0; a < 3; a++) out[v + a] = f ? d[u + a] * f : 0; }
  o.step?.(1);
  return out;
}

/** Much the same for lines, one coordinate at a time; `x0` are the places along them, ends keep theirs. Evens out the bending, so circles hold their size. */
function even(g: Pulls, x0: Float64Array, free: Uint8Array, s: number, tol: number, most: number): Float64Array {
  const { n, row, col, val, mass } = g, s2 = s * s, W2 = 3 * s2, on: number[] = [];
  for (let i = 0; i < n; i++) if (free[i]) on.push(i);
  const act = Int32Array.from(on), N = act.length, c = new Float64Array(n), D = new Float64Array(n), E = new Float64Array(n);
  if (!N) return x0.slice();
  // how much it bends, and the average of that; held corners do not take part, so nothing is averaged across a sharp edge
  const r = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
  {
    const H = new Float64Array(n);
    for (let k = 0; k < N; k++) { const i = act[k]; let a = 0, d = 0, f = 0; for (let j = row[i], e = row[i + 1]; j < e; j++) { a += val[j] * (x0[i] - x0[col[j]]); d += val[j]; if (free[col[j]]) f += val[j]; } H[i] = a; c[i] = a / mass[i]; D[i] = d; E[i] = 1 / (mass[i] + W2 * f); }
    const mul = (v: Float64Array): void => { for (let k = 0; k < N; k++) { const i = act[k], vi = v[i]; let a = 0; for (let j = row[i], e = row[i + 1]; j < e; j++) if (free[col[j]]) a += val[j] * (vi - v[col[j]]); q[i] = mass[i] * vi + W2 * a; } };
    for (let k = 0; k < N; k++) c[act[k]] *= 0.1;
    mul(c);
    let rz = 0;
    for (let k = 0; k < N; k++) { const i = act[k]; r[i] = H[i] - q[i]; p[i] = r[i] * E[i]; rz += r[i] * p[i]; }
    const goal = rz * tol * 10;
    for (let it = 0; it < most && rz > goal && rz > 1e-18; it++) {
      mul(p);
      let pq = 0; for (let k = 0; k < N; k++) { const i = act[k]; pq += p[i] * q[i]; }
      const a = rz / (pq || 1); let nz = 0;
      for (let k = 0; k < N; k++) { const i = act[k]; c[i] += a * p[i]; r[i] -= a * q[i]; nz += r[i] * r[i] * E[i]; }
      const b = nz / rz; rz = nz;
      for (let k = 0; k < N; k++) { const i = act[k]; p[i] = r[i] * E[i] + b * p[i]; }
    }
  }
  // the linked pair; the same steps with complex numbers
  const x = x0.slice(), y = new Float64Array(n), ri = new Float64Array(n), pi = new Float64Array(n), qi = new Float64Array(n), zr = new Float64Array(n), zi = new Float64Array(n);
  const mul = (u: Float64Array, v: Float64Array): void => { for (let k = 0; k < N; k++) { const i = act[k], ui = u[i], vi = v[i]; let a = 0, b = 0; for (let j = row[i], e = row[i + 1]; j < e; j++) { const w = val[j], o = col[j]; a += w * (ui - u[o]); b += w * (vi - v[o]); } q[i] = mass[i] * ui - s2 * b; qi[i] = mass[i] * vi + s2 * a; } };
  const scale = (i: number): void => { const a = mass[i], b = s2 * D[i], d = a * a + b * b || 1; zr[i] = (r[i] * a + ri[i] * b) / d; zi[i] = (ri[i] * a - r[i] * b) / d; };
  mul(x, y); p.fill(0);
  let er = 0, ei = 0, start = 0;
  for (let k = 0; k < N; k++) { const i = act[k]; r[i] = mass[i] * x0[i] - q[i]; ri[i] = mass[i] * s2 * c[i] - qi[i]; scale(i); p[i] = zr[i]; pi[i] = zi[i]; er += r[i] * zr[i] - ri[i] * zi[i]; ei += r[i] * zi[i] + ri[i] * zr[i]; start += r[i] * r[i] + ri[i] * ri[i]; }
  for (let it = 0; it < most; it++) {
    mul(p, pi);
    let ar = 0, ai = 0;
    for (let k = 0; k < N; k++) { const i = act[k]; ar += p[i] * q[i] - pi[i] * qi[i]; ai += p[i] * qi[i] + pi[i] * q[i]; }
    const d = ar * ar + ai * ai;
    if (!(d > 1e-60)) break;
    const al = (er * ar + ei * ai) / d, be = (ei * ar - er * ai) / d;
    let left = 0, nr = 0, ni = 0;
    for (let k = 0; k < N; k++) {
      const i = act[k];
      x[i] += al * p[i] - be * pi[i]; y[i] += al * pi[i] + be * p[i];
      r[i] -= al * q[i] - be * qi[i]; ri[i] -= al * qi[i] + be * q[i];
      left += r[i] * r[i] + ri[i] * ri[i]; scale(i);
      nr += r[i] * zr[i] - ri[i] * zi[i]; ni += r[i] * zi[i] + ri[i] * zr[i];
    }
    if (left < start * tol) break;
    const e = er * er + ei * ei || 1, br = (nr * er + ni * ei) / e, bi = (ni * er - nr * ei) / e;
    er = nr; ei = ni;
    for (let k = 0; k < N; k++) { const i = act[k], u = p[i], v = pi[i]; p[i] = zr[i] + br * u - bi * v; pi[i] = zi[i] + br * v + bi * u; }
  }
  return x;
}

/* ------------------------------------------------------------------ */
/* The whole model                                                      */
/* ------------------------------------------------------------------ */

export interface SmoothOptions {
  /** bumps up to about this wide are evened out, mm */
  bump: number;
  /** edges sharper than this stay, degrees; 180 = none do */
  sharp: number;
  /** keep what lies on the lowest level flat (z up) */
  floor: boolean;
  /** most triangles the result may have, unless there were more to begin with */
  limit: number;
}

/** Smooth a whole mesh. Sharp edges are smoothed along themselves first and then hold the rest. */
export function smoothAll(P: Float32Array, paint: Uint8Array | undefined, o: SmoothOptions, progress: (f: number) => void = () => undefined): { positions: Float32Array; paint?: Uint8Array } {
  const c = new Clay(P); c.paint = paint ?? null;
  const s = reachOf(o.bump), all = o.sharp >= 179, cos = Math.cos(((all ? 40 : o.sharp) * Math.PI) / 180), limit = Math.max(o.limit, c.m);
  progress(0.05);
  /** Every side once: nearly flat is left out, then bent (1), sharp or open (2). */
  const sides = (flat: number, f: (a: number, b: number, kind: 1 | 2, open?: boolean) => void): void => {
    const { T, V, m, n } = c, N = new Float32Array(m * 3), { start, items } = c.table();
    for (let t = 0; t < m; t++) {
      const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, d = T[t * 3 + 2] * 3, ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[d] - V[a], vy = V[d + 1] - V[a + 1], vz = V[d + 2] - V[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
      N[t * 3] = x / l; N[t * 3 + 1] = y / l; N[t * 3 + 2] = z / l;
    }
    for (let v = 0; v < n; v++) for (let i = start[v], e = start[v + 1]; i < e; i++) {
      const t = items[i];
      for (let k = 0; k < 3; k++) {
        const u = T[t * 3 + k];
        if (u <= v) continue;
        let other = -1, more = 0, earlier = false;
        for (let j = start[v]; j < e; j++) { const q = items[j], w = q * 3; if (j !== i && (T[w] === u || T[w + 1] === u || T[w + 2] === u)) { if (j < i) { earlier = true; break; } if (other < 0) other = q; else more++; } }
        if (earlier) continue; // seen from its other triangle already
        const g = other < 0 || more ? -2 : N[t * 3] * N[other * 3] + N[t * 3 + 1] * N[other * 3 + 1] + N[t * 3 + 2] * N[other * 3 + 2];
        if (g < cos || g === -2) f(v, u, 2, g === -2); else if (g < flat) f(v, u, 1);
      }
    }
  };
  const linesOf = (): Map<number, number[]> => {
    const pairs: [number, number][] = [], open = new Set<number>();
    sides(-3, (a, b, kind, edge) => { if (kind === 2) { pairs.push([a, b]); if (edge) { open.add(a); open.add(b); } } });
    return clearLines(pairs, c.V, o.bump, open).lines;
  };

  /** Lay triangles out anew, with sides of about `size`, where the surface bends by more than `turn` degrees and for `band` mm around. What is fine already and level areas stay as they are. */
  const finer = (size: number, band: number, turn: number, rounds: number): boolean => {
    const flat = Math.cos((turn * Math.PI) / 180), { start, items } = c.table();
    sides(flat, (a, b) => { if (!lines.get(a)?.includes(b)) hot[a] = hot[b] = 0; });
    for (const [v, l] of lines) if (all || (l.length === 2 && turnOf(c.V, l[0], v, l[1]) > Math.max(0.02, (turn * Math.PI) / 180))) hot[v] = 0; // sharp lines that turn a little are smoothed as well
    /** Distances along the sides, up to a limit. */
    const spread = (d: Float64Array, most: number): void => {
      let wave: number[] = [];
      for (let v = 0; v < c.n; v++) if (!d[v]) wave.push(v);
      while (wave.length) { // ring by ring; good enough, and each corner is looked at a few times at most
        const next: number[] = [];
        for (const v of wave) for (let i = start[v]; i < start[v + 1]; i++) for (let k = 0; k < 3; k++) { const u = c.T[items[i] * 3 + k], e = d[v] + Math.sqrt(c.len2(u, v)); if (e < most && e < d[u] * 0.999) { d[u] = e; next.push(u); } }
        wave = next;
      }
    };
    spread(hot, band);
    // Only where there is something wrong with the triangles, and a little around.
    const bad = new Float64Array(c.n).fill(Infinity), { T } = c; let some = 0;
    for (let t = 0; t < c.m; t++) if ((hot[T[t * 3]] < band || hot[T[t * 3 + 1]] < band || hot[T[t * 3 + 2]] < band) && clumsy(c, t, size)) { some++; for (let k = 0; k < 3; k++) bad[T[t * 3 + k]] = 0; }
    if (!some) { hot.fill(Infinity); return false; }
    spread(bad, size * 2.5);
    for (let v = 0; v < c.n; v++) if (bad[v] === Infinity) hot[v] = Infinity;
    const list: number[] = []; for (let t = 0; t < c.m; t++) if (hot[T[t * 3]] < band || hot[T[t * 3 + 1]] < band || hot[T[t * 3 + 2]] < band) list.push(t);
    let low = Infinity; for (let v = 0; v < c.n; v++) low = Math.min(low, c.V[v * 3 + 2]);
    const job = { size, slack: Math.max(0.004, Math.min(0.03, size * 0.03)), hot, band, lines, on: new Surface(c, list, size * 0.8), rounds, limit, list, ground: o.floor ? (v: number): boolean => c.V[v * 3 + 2] < low + 0.03 : undefined };
    relay(c, job);
    const no = c.compact(), moved = new Map<number, number[]>(); for (const [v, l] of lines) moved.set(no[v], l.map((u) => no[u])); lines = moved;
    hot = new Float64Array(c.n).fill(Infinity);
    return true;
  };
  let lines = linesOf(); // sharp lines, found once and then followed
  let hot = new Float64Array(c.n).fill(Infinity); // distance to the nearest bend, along the sides

  /** Move everything to the even surface for the length `s`. */
  const settle = (s: number, step: (f: number) => void): void => {
    // What holds still, and what only moves along a line. With no edges to keep, the clear ones are made round.
    const { V, T, n, m } = c, held = new Uint8Array(n); // 1 = fixed, 2 = on a sharp line
    if (!all) for (const [v, l] of lines) held[v] = l.length !== 2 || turnOf(V, l[0], v, l[1]) > 0.7 ? 1 : 2;
    let low = Infinity;
    for (let v = 0; v < n; v++) low = Math.min(low, V[v * 3 + 2]);
    const ground = new Uint8Array(n);
    if (o.floor) for (let v = 0; v < n; v++) if (V[v * 3 + 2] < low + 0.03) ground[v] = 1;
    // The bottom face pulls its rim inwards; without it the walls alone decide where that goes.
    const under = (t: number): boolean => !!(ground[T[t * 3]] && ground[T[t * 3 + 1]] && ground[T[t * 3 + 2]]), pick = (f: (t: number) => boolean): Int32Array => { const l: number[] = []; for (let t = 0; t < m; t++) if (f(t)) l.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]); return Int32Array.from(l); };
    const walls = o.floor ? pick((t) => !under(t)) : T.subarray(0, m * 3), g = pulls(n, walls, V), X = V.slice(0, n * 3), moved = new Float64Array(n * 3);
    step(0.15);
    // Sharp lines on their own: the same balance, along one line.
    const ids = all ? [] : [...lines.keys()].filter((v) => held[v] === 2);
    if (ids.length) {
      const chain = lineGraph(ids, lines, V), f = Uint8Array.from(chain.all, (v) => (held[v] === 2 ? 1 : 0)), g2 = Uint8Array.from(chain.all, (v, i) => (ground[v] ? 0 : f[i]));
      for (let k = 0; k < 3; k++) { const e = even(chain.g, Float64Array.from(chain.all, (v) => V[v * 3 + k]), k === 2 ? g2 : f, s, 1e-9, 500); chain.all.forEach((v, i) => { X[v * 3 + k] = e[i]; moved[v * 3 + k] = e[i] - V[v * 3 + k]; }); }
    }
    step(0.3);
    // Everything between them.
    const free = new Uint8Array(n);
    for (let v = 0; v < n; v++) free[v] = held[v] ? 0 : 1;
    const d = shift(g, walls, V, free, s, { moved, level: ground, tol: 1e-4, most: 300, step: (f) => step(0.3 + 0.65 * f) });
    if (o.floor) { // what lies inside the bottom face goes along with its rim
      const base = pick(under), rim = new Uint8Array(n), inner = new Uint8Array(n);
      for (const v of walls) rim[v] = 1;
      for (const v of base) inner[v] = rim[v] || held[v] ? 0 : 1;
      const e = shift(pulls(n, base, V), base, V, inner, s * 12, { moved: d, tol: 1e-4, most: 300 });
      for (let v = 0; v < n; v++) if (inner[v]) { d[v * 3] = e[v * 3]; d[v * 3 + 1] = e[v * 3 + 1]; d[v * 3 + 2] = 0; free[v] = 1; }
    }
    for (let v = 0; v < n; v++) if (free[v]) for (let k = 0; k < 3; k++) X[v * 3 + k] += d[v * 3 + k];
    c.V = X;
    step(1);
  };

  let most = Math.max(0.25, Math.min(2.5, s * 0.6));
  finer(most, s * 5, 1, 3);
  progress(0.15);
  settle(s, (f) => progress(0.15 + 0.5 * f));
  // Where one can still see what it is made of: halve those triangles and even that out too.
  for (let k = 0; k < 3 && most > 0.6 && c.m < limit; k++) {
    most /= 2;
    if (!finer(most, 1e-6, 5, 2)) break;
    settle(most * 1.3, (f) => progress(0.65 + 0.1 * (k + f)));
  }
  progress(0.96);
  return { positions: c.soup(), paint: c.follow(paint) };
}
/** How wide the flat bits are that round shapes in this model are made of, mm; 0 = none to speak of, or too fine to matter. */
export function facetWidth(P: Float32Array): number {
  if (P.length > 9 * 60000) return 0;
  const c = new Clay(P), { V, T, m } = c, list: [number, number][] = [], first = new Map<number, number>();
  const tri = (t: number): [number, number, number, number] => { const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, d = T[t * 3 + 2] * 3, ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[d] - V[a], vy = V[d + 1] - V[a + 1], vz = V[d + 2] - V[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l, l]; };
  let all = 0;
  for (let t = 0; t < m; t++) for (let k = 0; k < 3; k++) {
    const a = T[t * 3 + k], b = T[t * 3 + ((k + 1) % 3)], key = Math.min(a, b) * 2 ** 26 + Math.max(a, b), u = first.get(key);
    if (u === undefined) { first.set(key, t); continue; }
    const p = tri(t), q = tri(u), g = p[0] * q[0] + p[1] * q[1] + p[2] * q[2], l = Math.hypot(V[a * 3] - V[b * 3], V[a * 3 + 1] - V[b * 3 + 1], V[a * 3 + 2] - V[b * 3 + 2]);
    if (g < 0.998 && g > 0.64 && l > 1e-3) { list.push([Math.min(p[3], q[3]) / l, l]); all += l; }
  }
  list.sort((a, b) => a[0] - b[0]);
  let sum = 0;
  for (const [w, l] of list) { sum += l; if (sum >= all / 2) return w; }
  return 0;
}
/**
 * The sharp sides that form a line, as neighbours along it. Every line is followed from corner to
 * corner; rough surfaces are full of short sharp bits, and those are bumps, not edges.
 */
function clearLines(pairs: [number, number][], V: ArrayLike<number>, bump: number, open?: Set<number>): { lines: Map<number, number[]>; drop: [number, number][] } {
  const l = new Map<number, number[]>(), put = (a: number, b: number): void => { const q = l.get(a); if (q) q.push(b); else l.set(a, [b]); };
  for (const [a, b] of pairs) { put(a, b); put(b, a); }
  const least = Math.max(1, bump * 0.8), seen = new Set<number>(), drop: [number, number][] = [], name = (a: number, b: number): number => Math.min(a, b) * 2 ** 26 + Math.max(a, b);
  const through = (v: number): boolean => { const q = l.get(v)!; return q.length === 2 && turnOf(V, q[0], v, q[1]) < 0.9; };
  for (const [v, q] of l) for (const u of q) {
    if (seen.has(name(v, u))) continue;
    const line: [number, number][] = [[v, u]]; seen.add(name(v, u));
    let len = 0;
    for (const end of [0, 1]) { let a = end ? u : v, b = end ? v : u; while (through(b)) { const w = l.get(b)!, x = w[0] === a ? w[1] : w[0]; if (seen.has(name(b, x))) break; seen.add(name(b, x)); line.push([b, x]); a = b; b = x; } }
    for (const [a, b] of line) len += Math.hypot(V[a * 3] - V[b * 3], V[a * 3 + 1] - V[b * 3 + 1], V[a * 3 + 2] - V[b * 3 + 2]);
    if (len < least && !(open && line.some(([a, b]) => open.has(a) && open.has(b)))) drop.push(...line);
  }
  for (const [a, b] of drop) for (const [x, y] of [[a, b], [b, a]]) { const q = l.get(x); if (!q) continue; const i = q.indexOf(y); if (i >= 0) q.splice(i, 1); if (!q.length) l.delete(x); }
  return { lines: l, drop };
}
/** Sharp lines as a graph of their own: pulls by length, and half the length around each corner. */
function lineGraph(ids: number[], lines: Map<number, number[]>, V: Float64Array): { all: number[]; g: Pulls } {
  const all = [...new Set([...ids, ...ids.flatMap((v) => lines.get(v)!)])], no = new Map(all.map((v, i) => [v, i])), n = all.length, row = new Int32Array(n + 1), col: number[] = [], val: number[] = [], mass = new Float64Array(n);
  all.forEach((v, i) => {
    for (const u of lines.get(v)!) { const j = no.get(u); if (j === undefined) continue; const l = Math.max(1e-4, Math.hypot(V[u * 3] - V[v * 3], V[u * 3 + 1] - V[v * 3 + 1], V[u * 3 + 2] - V[v * 3 + 2])); col.push(j); val.push(1 / l); mass[i] += l / 2; }
    row[i + 1] = col.length;
  });
  return { all, g: { n, row, col: Int32Array.from(col), val: Float64Array.from(val), mass, rim: new Uint8Array(n) } };
}
/** How much a line turns at its middle corner, radians. */
function turnOf(V: ArrayLike<number>, a: number, v: number, b: number): number {
  const x = V[v * 3] - V[a * 3], y = V[v * 3 + 1] - V[a * 3 + 1], z = V[v * 3 + 2] - V[a * 3 + 2], p = V[b * 3] - V[v * 3], q = V[b * 3 + 1] - V[v * 3 + 1], r = V[b * 3 + 2] - V[v * 3 + 2];
  return Math.acos(Math.max(-1, Math.min(1, (x * p + y * q + z * r) / (Math.hypot(x, y, z) * Math.hypot(p, q, r) || 1))));
}
