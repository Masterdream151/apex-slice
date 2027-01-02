/**
 * clay.ts: a mesh that can be kneaded. Corners are welded, and sides can be split, collapsed and turned.
 *
 * Files are full of triangles that cannot bend: some span a whole face, others are forty times as long as
 * they are wide. `relay` lays them out anew where it matters, with sides of about one length and angles
 * near 60°, while the corners slide over the old surface and sharp lines stay lines.
 *
 * A triangle keeps the number of the one it was cut from, so paint can follow; nothing is ever done
 * across the border between two colors. Every step keeps a closed mesh closed.
 */

export const grown = <T extends Float64Array | Int32Array>(a: T, n: number): T => {
  if (n <= a.length) return a;
  const b = new (a.constructor as new (n: number) => T)(Math.max(n, Math.ceil(a.length * 1.4) + 300));
  b.set(a as never);
  return b;
};

export class Clay {
  /** corners: x, y, z */
  V: Float64Array; n = 0;
  /** three corners per triangle; a triangle that is gone has `from` = −1 */
  T: Int32Array; m = 0;
  /** the triangle of the original list each one was cut from */
  from: Int32Array;
  /** color per original triangle, if there is any */
  paint: Uint8Array | null = null;
  /** triangles that changed since this was last emptied */
  touched = new Set<number>();
  /** triangles around every corner: as built, and the lists that changed since */
  private start!: Int32Array; private items!: Int32Array; private built = 0; private over = new Map<number, number[]>();
  /** places of triangles that are gone */
  private gaps: number[] = [];

  constructor(P: Float32Array) {
    const k = P.length / 3;
    let size = 1024;
    while (size < k * 1.7) size *= 2;
    const table = new Int32Array(size).fill(-1), mask = size - 1, V = new Float64Array(P.length), T = new Int32Array(k);
    let n = 0;
    for (let i = 0; i < k; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], a = Math.round(x * 1e4), b = Math.round(y * 1e4), c = Math.round(z * 1e4);
      let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) >>> 0;
      h = (h ^ (h >>> 15)) & mask;
      for (;;) {
        const v = table[h];
        if (v < 0) { table[h] = n; V[n * 3] = x; V[n * 3 + 1] = y; V[n * 3 + 2] = z; T[i] = n++; break; }
        if (Math.round(V[v * 3] * 1e4) === a && Math.round(V[v * 3 + 1] * 1e4) === b && Math.round(V[v * 3 + 2] * 1e4) === c) { T[i] = v; break; }
        h = (h + 1) & mask;
      }
    }
    this.V = V.slice(0, n * 3); this.n = n; this.T = T; this.m = k / 3;
    this.from = Int32Array.from({ length: this.m }, (_, i) => i);
    this.index();
  }

  /** Write down which triangles meet at each corner. */
  index(): void {
    const { T, n, m, from } = this, start = new Int32Array(n + 1);
    for (let t = 0; t < m; t++) if (from[t] >= 0) for (let k = 0; k < 3; k++) start[T[t * 3 + k] + 1]++;
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const at = start.slice(), items = new Int32Array(start[n]);
    for (let t = 0; t < m; t++) if (from[t] >= 0) for (let k = 0; k < 3; k++) items[at[T[t * 3 + k]]++] = t;
    this.start = start; this.items = items; this.built = n; this.over.clear();
  }
  /** The list as it was built; only good until the next change. */
  table(): { start: Int32Array; items: Int32Array } { if (this.over.size || this.built !== this.n) this.index(); return { start: this.start, items: this.items }; }
  around(v: number): ArrayLike<number> { return this.over.get(v) ?? (v < this.built ? this.items.subarray(this.start[v], this.start[v + 1]) : []); }
  private list(v: number): number[] { let l = this.over.get(v); if (!l) this.over.set(v, (l = Array.from(this.around(v)))); return l; }
  has(t: number, v: number): boolean { const o = t * 3; return this.T[o] === v || this.T[o + 1] === v || this.T[o + 2] === v; }

  /** Close the gaps and leave out corners nobody uses. Returns the new number of every corner, −1 for those that are gone. */
  compact(): Int32Array {
    const { T, V, from } = this, no = new Int32Array(this.n).fill(-1);
    let m = 0, n = 0;
    for (let t = 0; t < this.m; t++) { if (from[t] < 0) continue; for (let k = 0; k < 3; k++) { const v = T[t * 3 + k]; if (no[v] < 0) no[v] = n++; T[m * 3 + k] = no[v]; } from[m++] = from[t]; }
    const W = new Float64Array(n * 3);
    for (let v = 0; v < this.n; v++) if (no[v] >= 0) for (let k = 0; k < 3; k++) W[no[v] * 3 + k] = V[v * 3 + k];
    this.V = W; this.n = n; this.m = m; this.gaps = []; this.T = T.slice(0, m * 3); this.from = from.slice(0, m);
    this.index();
    return no;
  }
  /** The mesh as loose triangles again. */
  soup(): Float32Array {
    const { V, T, m, from } = this, P = new Float32Array((m - this.gaps.length) * 9);
    let o = 0;
    for (let t = 0; t < m; t++) if (from[t] >= 0) for (let k = 0; k < 3; k++) { const v = T[t * 3 + k] * 3; P[o++] = V[v]; P[o++] = V[v + 1]; P[o++] = V[v + 2]; }
    return P;
  }
  /** Values given per original triangle, for the triangles there are now. */
  follow(paint: Uint8Array | undefined): Uint8Array | undefined {
    if (!paint) return undefined;
    const out = new Uint8Array(this.m - this.gaps.length);
    let o = 0;
    for (let t = 0; t < this.m; t++) if (this.from[t] >= 0) out[o++] = paint[this.from[t]];
    return out;
  }

  /* ---- measuring ---- */

  len2(a: number, b: number): number { const V = this.V, x = V[a * 3] - V[b * 3], y = V[a * 3 + 1] - V[b * 3 + 1], z = V[a * 3 + 2] - V[b * 3 + 2]; return x * x + y * y + z * z; }
  /** what the last cross() gave: twice the area as a vector, which points where the triangle faces, and its length */
  x = 0; y = 0; z = 0; l = 0;
  cross(a: number, b: number, c: number): void {
    const V = this.V, i = a * 3, j = b * 3, k = c * 3, ux = V[j] - V[i], uy = V[j + 1] - V[i + 1], uz = V[j + 2] - V[i + 2], vx = V[k] - V[i], vy = V[k + 1] - V[i + 1], vz = V[k + 2] - V[i + 2];
    const x = (this.x = uy * vz - uz * vy), y = (this.y = uz * vx - ux * vz), z = (this.z = ux * vy - uy * vx);
    this.l = Math.sqrt(x * x + y * y + z * z);
  }
  face(t: number): void { const o = t * 3; this.cross(this.T[o], this.T[o + 1], this.T[o + 2]); }
  /** Cosine of the angle between two triangles: 1 = flat. */
  bend(t: number, u: number): number { this.face(t); const { x, y, z, l } = this; this.face(u); return (x * this.x + y * this.y + z * this.z) / (l * this.l || 1); }
  /** Distance from a point to a triangle, squared; the nearest spot lands in `spot`. */
  spot = new Float64Array(3);
  far2(t: number, x: number, y: number, z: number, V = this.V, T = this.T): number {
    const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
    const abx = V[b] - V[a], aby = V[b + 1] - V[a + 1], abz = V[b + 2] - V[a + 2], acx = V[c] - V[a], acy = V[c + 1] - V[a + 1], acz = V[c + 2] - V[a + 2];
    const apx = x - V[a], apy = y - V[a + 1], apz = z - V[a + 2];
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    let u = 0, w = 0;
    if (d1 > 0 || d2 > 0) {
      const d3 = d1 - (abx * abx + aby * aby + abz * abz), bc = abx * acx + aby * acy + abz * acz, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - (acx * acx + acy * acy + acz * acz);
      if (d3 >= 0 && d4 <= d3) u = 1;
      else if (d6 >= 0 && d5 <= d6) w = 1;
      else {
        const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) u = d1 / (d1 - d3 || 1);
        else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6 || 1);
        else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { w = (d4 - d3) / (d4 - d3 + d5 - d6 || 1); u = 1 - w; }
        else { const s = va + vb + vc || 1; u = vb / s; w = vc / s; }
      }
    }
    const px = abx * u + acx * w, py = aby * u + acy * w, pz = abz * u + acz * w, s = this.spot;
    s[0] = V[a] + px; s[1] = V[a + 1] + py; s[2] = V[a + 2] + pz;
    return (apx - px) ** 2 + (apy - py) ** 2 + (apz - pz) ** 2;
  }
  private one = new Int32Array(3);
  /** marks for what has been looked at, by triangle and by corner */
  private seenT = new Int32Array(0); private seenV = new Int32Array(0); private look = 0;
  /** Triangles that reach into a ball and hang together with the one that was hit, so the far side of a thin wall is left alone. */
  ball(t0: number, x: number, y: number, z: number, r: number): number[] {
    const out = [t0], r2 = r * r, n = ++this.look, { T } = this, S = (this.seenT = grown(this.seenT, this.m)), C = (this.seenV = grown(this.seenV, this.n));
    S[t0] = n;
    for (let i = 0; i < out.length; i++) for (let k = 0; k < 3; k++) {
      const v = T[out[i] * 3 + k];
      if (C[v] === n) continue;
      C[v] = n;
      const l = this.around(v);
      for (let j = 0; j < l.length; j++) { const q = l[j]; if (S[q] !== n) { S[q] = n; if (this.far2(q, x, y, z) < r2) out.push(q); } }
    }
    return out;
  }
  /** The triangle nearest to a point, by walking there from `t`, which may be gone by now. */
  near(t: number, x: number, y: number, z: number): number {
    if (!(t < this.m) || this.from[t] < 0) { let d = Infinity; for (let q = 0; q < this.m; q++) if (this.from[q] >= 0) { const e = this.far2(q, x, y, z); if (e < d) { d = e; t = q; } } return t; }
    let d = this.far2(t, x, y, z);
    for (let more = true; more && d > 1e-12;) {
      more = false;
      const o = t * 3;
      for (let k = 0; k < 3; k++) { const l = this.around(this.T[o + k]); for (let j = 0; j < l.length; j++) { const e = this.far2(l[j], x, y, z); if (e < d) { d = e; t = l[j]; more = true; } } }
    }
    return t;
  }

  /* ---- kneading ---- */

  private add(a: number, b: number, c: number, from: number): number {
    const t = this.gaps.pop() ?? this.m++, T = (this.T = grown(this.T, this.m * 3));
    this.from = grown(this.from, this.m);
    T[t * 3] = a; T[t * 3 + 1] = b; T[t * 3 + 2] = c; this.from[t] = from; this.touched.add(t);
    return t;
  }
  /** Put a corner in the middle of a side and split every triangle there. */
  split(a: number, b: number): number {
    const V = (this.V = grown(this.V, (this.n + 1) * 3)), v = this.n++, mine: number[] = [], la = this.list(a), lb = this.list(b);
    for (let k = 0; k < 3; k++) V[v * 3 + k] = (V[a * 3 + k] + V[b * 3 + k]) / 2;
    for (const t of la.slice()) {
      if (!this.has(t, b)) continue;
      const o = t * 3, [p, q, r] = [this.T[o], this.T[o + 1], this.T[o + 2]], c = p !== a && p !== b ? p : q !== a && q !== b ? q : r;
      const u = this.add(p === a ? v : p, q === a ? v : q, r === a ? v : r, this.from[t]), T = this.T;
      for (let k = 0; k < 3; k++) if (T[o + k] === b) T[o + k] = v;
      if (c !== a && c !== b) this.list(c).push(u);
      lb[lb.indexOf(t)] = u;
      mine.push(t, u); this.touched.add(t);
    }
    this.over.set(v, mine);
    return v;
  }
  /** The triangles at a side. */
  at(a: number, b: number): number[] { const l = this.around(a), r: number[] = []; for (let i = 0; i < l.length; i++) if (this.has(l[i], b)) r.push(l[i]); return r; }
  third(t: number, a: number, b: number): number { const o = t * 3, p = this.T[o], q = this.T[o + 1]; return p !== a && p !== b ? p : q !== a && q !== b ? q : this.T[o + 2]; }
  /** All triangles around a corner have the same color. */
  plain(v: number): boolean { const { paint, from } = this; if (!paint) return true; const l = this.around(v); for (let i = 1; i < l.length; i++) if (paint[from[l[i]]] !== paint[from[l[0]]]) return false; return true; }

  /** Take corner `a` out by moving it onto its neighbour `b`, unless that would fold, tear or stretch anything. `most`: longest side there may be afterwards, `slack`: how far the surface may move. */
  collapse(a: number, b: number, most: number, slack: number): boolean {
    const both = this.at(a, b);
    if (both.length !== 2) return false;
    const c = this.third(both[0], a, b), d = this.third(both[1], a, b);
    if (c === d) return false;
    // Only those two may be neighbours of both, or a sheet would fold onto itself.
    const n = ++this.look, C = (this.seenV = grown(this.seenV, this.n)), la = this.around(a), lb = this.around(b), T = this.T;
    for (let i = 0; i < lb.length; i++) for (let k = 0; k < 3; k++) C[T[lb[i] * 3 + k]] = n;
    for (let i = 0; i < la.length; i++) for (let k = 0; k < 3; k++) { const v = T[la[i] * 3 + k]; if (v !== a && v !== b && v !== c && v !== d && C[v] === n) return false; }
    const m2 = most * most, ax = this.V[a * 3], ay = this.V[a * 3 + 1], az = this.V[a * 3 + 2];
    let off = this.len2(a, b) < slack * slack ? 0 : Infinity;
    for (let i = 0; i < la.length; i++) {
      const t = la[i];
      if (t === both[0] || t === both[1]) continue;
      const o = t * 3, p = T[o], q = T[o + 1], r = T[o + 2];
      this.cross(p, q, r); const { x, y, z, l: A } = this;
      this.cross(p === a ? b : p, q === a ? b : q, r === a ? b : r);
      if (this.l < 1e-9 || x * this.x + y * this.y + z * this.z < 0.7 * A * this.l) return false;
      for (let k = 0; k < 3; k++) { const v = T[o + k]; if (v !== a) { const l = this.len2(v, b); if (l > m2 && l > this.len2(v, a)) return false; } }
      if (off > slack * slack) { const one = this.one; one[0] = p === a ? b : p; one[1] = q === a ? b : q; one[2] = r === a ? b : r; off = Math.min(off, this.far2(0, ax, ay, az, this.V, one)); }
    }
    if (off > slack * slack) return false;
    for (const t of both) { // gone
      const v = this.third(t, a, b);
      for (const w of [v, b]) { const l = this.list(w); l.splice(l.indexOf(t), 1); }
      this.from[t] = -1; this.gaps.push(t); this.touched.add(t); T[t * 3] = T[t * 3 + 1] = T[t * 3 + 2] = b;
    }
    const l = this.list(b);
    for (const t of Array.from(this.around(a))) if (this.from[t] >= 0) { for (let k = 0; k < 3; k++) if (T[t * 3 + k] === a) T[t * 3 + k] = b; l.push(t); this.touched.add(t); }
    this.over.set(a, []);
    return true;
  }
  /** Cotangent of the angle at `v` in the triangle v, a, b. */
  private cot(v: number, a: number, b: number): number { const V = this.V, i = v * 3, j = a * 3, k = b * 3, ux = V[j] - V[i], uy = V[j + 1] - V[i + 1], uz = V[j + 2] - V[i + 2], wx = V[k] - V[i], wy = V[k + 1] - V[i + 1], wz = V[k + 2] - V[i + 2], x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; return (ux * wx + uy * wy + uz * wz) / (Math.sqrt(x * x + y * y + z * z) + 1e-12); }
  /** Turn a side so that it joins the other two corners of its two triangles, if that makes for better angles and the surface hardly changes. */
  flip(a: number, b: number): boolean {
    const both = this.at(a, b);
    if (both.length !== 2) return false;
    const T = this.T, next = (t: number): boolean => { const o = t * 3; return (T[o] === a && T[o + 1] === b) || (T[o + 1] === a && T[o + 2] === b) || (T[o + 2] === a && T[o] === b); };
    let [s, t] = both;
    if (next(s) === next(t)) return false;
    if (!next(s)) [s, t] = [t, s];
    if (this.paint && this.paint[this.from[s]] !== this.paint[this.from[t]]) return false;
    const c = this.third(s, a, b), d = this.third(t, a, b);
    if (c === d) return false;
    // the sum of the two angles across from it: beyond 180° the other way is better
    if (this.cot(c, a, b) + this.cot(d, a, b) > -1e-4) return false;
    const lc = this.around(c); for (let i = 0; i < lc.length; i++) if (this.has(lc[i], d)) return false; // joined already
    this.cross(a, b, c); let { x, y, z } = this; this.cross(b, a, d); x += this.x; y += this.y; z += this.z;
    const L = Math.sqrt(x * x + y * y + z * z);
    this.cross(a, d, c); if (this.l < 1e-10 || this.x * x + this.y * y + this.z * z < 0.94 * this.l * L) return false;
    this.cross(d, b, c); if (this.l < 1e-10 || this.x * x + this.y * y + this.z * z < 0.94 * this.l * L) return false;
    T[s * 3] = a; T[s * 3 + 1] = d; T[s * 3 + 2] = c; T[t * 3] = d; T[t * 3 + 1] = b; T[t * 3 + 2] = c;
    const la = this.list(a), lb = this.list(b); la.splice(la.indexOf(t), 1); lb.splice(lb.indexOf(s), 1); this.list(c).push(t); this.list(d).push(s);
    this.touched.add(s); this.touched.add(t);
    return true;
  }
  /** Side with the most length, 0 to 2. Equal sides: the one both neighbours agree on. */
  private longest(t: number): number {
    const T = this.T, o = t * 3;
    let best = -1, k = 0;
    for (let i = 0; i < 3; i++) {
      const a = T[o + i], b = T[o + ((i + 1) % 3)], l = this.len2(a, b) * (1 + 1e-9 * ((Math.min(a, b) * 7 + Math.max(a, b)) % 97));
      if (l > best) { best = l; k = i; }
    }
    return k;
  }
  /** Halve a triangle at its longest side. Neighbours that are longer still go first, which keeps all of them well shaped. */
  private halve(t: number, told: (v: number, a: number, b: number) => void): void {
    for (let guard = 0; guard < 60; guard++) {
      let q = t, a = 0, b = 0;
      for (let hop = 0; hop < 200; hop++) {
        const k = this.longest(q), o = q * 3, s = this.T[o + k], e = this.T[o + ((k + 1) % 3)], l = this.at(s, e);
        a = s; b = e;
        if (l.length !== 2) break;
        const u = l[0] === q ? l[1] : l[0], j = this.longest(u), w = this.T[u * 3 + j], x = this.T[u * 3 + ((j + 1) % 3)];
        if ((w === a && x === b) || (w === b && x === a)) break;
        q = u;
      }
      told(this.split(a, b), a, b);
      if (q === t) return;
    }
  }
  /** Split triangles that `want` asks for until none has a side longer than `most`. */
  refine(list: Iterable<number>, most: number, want: (t: number) => boolean, limit: number, told: (v: number, a: number, b: number) => void): void {
    const todo = Array.from(list);
    while (todo.length && this.m - this.gaps.length < limit) {
      const t = todo.pop()!;
      if (this.from[t] < 0) continue;
      const k = this.longest(t), o = t * 3, a = this.T[o + k], b = this.T[o + ((k + 1) % 3)];
      if (this.len2(a, b) <= most * most || !want(t)) continue;
      const was = this.touched; this.touched = new Set();
      this.halve(t, told);
      for (const q of this.touched) { todo.push(q); was.add(q); }
      this.touched = was;
    }
  }
}

/** The surface as it was, for corners to slide on. */
export class Surface {
  private V: Float64Array; private T: Int32Array; private N: Float32Array; private start: Int32Array; private items: Int32Array; private mask: number; private seen: Int32Array; private look = 0;
  constructor(private c: Clay, list: ArrayLike<number>, private cell: number) {
    const V = (this.V = c.V.slice(0, c.n * 3)), T = (this.T = new Int32Array(list.length * 3)), keys: number[] = [], tris: number[] = [];
    this.N = new Float32Array(list.length * 3); this.seen = new Int32Array(list.length);
    let size = 1024; while (size < list.length * 2) size *= 2;
    this.mask = size - 1;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      for (let k = 0; k < 3; k++) T[i * 3 + k] = c.T[t * 3 + k];
      c.face(t); this.N[i * 3] = c.x / (c.l || 1); this.N[i * 3 + 1] = c.y / (c.l || 1); this.N[i * 3 + 2] = c.z / (c.l || 1);
      // mark every cell it runs through, by walking over it in steps of half a cell
      const a = T[i * 3] * 3, b = T[i * 3 + 1] * 3, d = T[i * 3 + 2] * 3, l = Math.max(Math.hypot(V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]), Math.hypot(V[d] - V[a], V[d + 1] - V[a + 1], V[d + 2] - V[a + 2])), w = Math.hypot(V[b] - V[d], V[b + 1] - V[d + 1], V[b + 2] - V[d + 2]), n = Math.max(1, Math.ceil(l / cell / 0.5));
      let last = -1;
      for (let p = 0; p <= n; p++) { const f = p / n, m = Math.max(1, Math.ceil((w * f) / cell / 0.5)); for (let q = 0; q <= m; q++) { const g = (f * q) / m, e = f - g, h = this.key(Math.floor((V[a] + (V[b] - V[a]) * e + (V[d] - V[a]) * g) / cell), Math.floor((V[a + 1] + (V[b + 1] - V[a + 1]) * e + (V[d + 1] - V[a + 1]) * g) / cell), Math.floor((V[a + 2] + (V[b + 2] - V[a + 2]) * e + (V[d + 2] - V[a + 2]) * g) / cell)); if (h !== last) { keys.push(h); tris.push(i); last = h; } } }
    }
    const start = (this.start = new Int32Array(size + 1)), items = (this.items = new Int32Array(keys.length));
    for (const k of keys) start[k + 1]++;
    for (let i = 0; i < size; i++) start[i + 1] += start[i];
    const at = start.slice(); for (let i = 0; i < keys.length; i++) items[at[keys[i]]++] = tris[i];
  }
  private key(x: number, y: number, z: number): number { const h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0; return (h ^ (h >>> 15)) & this.mask; }
  /** Nearest spot within `r` on a part of it that faces about the same way. */
  put(x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number): Float64Array | null {
    const { cell, start, items, seen, N, c, V, T } = this, n = ++this.look, lo = (v: number): number => Math.floor((v - r) / cell), hi = (v: number): number => Math.floor((v + r) / cell);
    let best = r * r, hit = -1;
    for (let i = lo(x); i <= hi(x); i++) for (let j = lo(y); j <= hi(y); j++) for (let k = lo(z); k <= hi(z); k++) {
      const h = this.key(i, j, k);
      for (let q = start[h]; q < start[h + 1]; q++) { const t = items[q]; if (seen[t] === n) continue; seen[t] = n; if (N[t * 3] * nx + N[t * 3 + 1] * ny + N[t * 3 + 2] * nz < 0.5) continue; const d = c.far2(t, x, y, z, V, T); if (d < best) { best = d; hit = t; if (d < 1e-10) return c.spot; } }
    }
    if (hit < 0) return null;
    c.far2(hit, x, y, z, V, T);
    return c.spot;
  }
}

export interface Relay {
  /** wanted length of a side, mm */
  size: number;
  /** how far the surface may move when a corner is taken out, mm; keeps tight curves finer */
  slack: number;
  /** may be changed: corners for which this is finite; the distance to what is going to bend, grows with new corners */
  hot: Float64Array; band: number;
  /** lines that stay, as the neighbours along them */
  lines: Map<number, number[]>;
  on: Surface | null; rounds: number; limit: number;
  /** what lies on the bed stays on it */
  ground?: (v: number) => boolean;
  /** where to work */
  list: number[];
}
/** A triangle that cannot bend well: too large, or thin for its length. */
export function clumsy(c: Clay, t: number, size: number): boolean {
  const o = t * 3, { T } = c, l2 = Math.max(c.len2(T[o], T[o + 1]), c.len2(T[o + 1], T[o + 2]), c.len2(T[o + 2], T[o]));
  if (l2 > (size * 1.8) ** 2) return true;
  if (l2 <= (size * 0.5) ** 2) return false;
  c.face(t);
  return c.l < l2 * 0.2;
}
/** Lay triangles out anew, see above. */
export function relay(c: Clay, o: Relay): void {
  const { size, band, lines, limit } = o, zone = (v: number): boolean => o.hot[v] < band, low = (size * 0.75) ** 2, pair = (a: number, b: number): boolean => !!lines.get(a)?.includes(b);
  const turn = (v: number): number => { const [a, b] = lines.get(v)!, V = c.V, ux = V[v * 3] - V[a * 3], uy = V[v * 3 + 1] - V[a * 3 + 1], uz = V[v * 3 + 2] - V[a * 3 + 2], wx = V[b * 3] - V[v * 3], wy = V[b * 3 + 1] - V[v * 3 + 1], wz = V[b * 3 + 2] - V[v * 3 + 2]; return (ux * wx + uy * wy + uz * wz) / (Math.hypot(ux, uy, uz) * Math.hypot(wx, wy, wz) || 1); };
  /** 0 = goes anywhere on the surface, 1 = on a line, 2 = stays */
  const kind = (v: number): number => { if (!zone(v) || !c.plain(v)) return 2; const l = lines.get(v); return !l ? (o.ground?.(v) ? 1 : 0) : l.length === 2 && turn(v) > 0.8 ? 1 : 2; };
  const told = (v: number, a: number, b: number): void => {
    o.hot = grown(o.hot, v + 1);
    o.hot[v] = Math.min(o.hot[a], o.hot[b]) + (o.hot[a] === 0 && o.hot[b] === 0 ? 0 : Math.sqrt(c.len2(a, b)) / 2);
    if (pair(a, b)) { const la = lines.get(a)!, lb = lines.get(b)!; la[la.indexOf(b)] = v; lb[lb.indexOf(a)] = v; lines.set(v, [a, b]); }
  };
  const was = c.touched, mine = new Set(o.list); c.touched = new Set();
  let tris: number[] = [];
  const gather = (): void => { for (const t of c.touched) mine.add(t); tris = []; const { T, from } = c; for (const t of mine) if (from[t] >= 0 && (zone(T[t * 3]) || zone(T[t * 3 + 1]) || zone(T[t * 3 + 2]))) tris.push(t); };
  /** Every side between two triangles of a list; those at its rim once at most. */
  const sides = (list: Iterable<number>, f: (a: number, b: number) => void): void => { for (const t of list) for (let k = 0; k < 3; k++) { if (c.from[t] < 0) break; const a = c.T[t * 3 + k], b = c.T[t * 3 + ((k + 1) % 3)]; if (a < b) f(a, b); } };
  gather();
  for (let round = 0; round < o.rounds; round++) {
    // 1. Too short: take one end out.
    sides(tris, (a, b) => {
      if (c.len2(a, b) > low) return;
      let ka = kind(a), kb = kind(b);
      if (ka > kb) { [a, b] = [b, a]; [ka, kb] = [kb, ka]; }
      if (ka === 2) return;
      const l = lines.get(a);
      if (l) { // only along its line, and only where that is nearly straight
        if (!l.includes(b)) return;
        const e = l[0] === b ? l[1] : l[0], V = c.V, ux = V[e * 3] - V[b * 3], uy = V[e * 3 + 1] - V[b * 3 + 1], uz = V[e * 3 + 2] - V[b * 3 + 2], wx = V[a * 3] - V[b * 3], wy = V[a * 3 + 1] - V[b * 3 + 1], wz = V[a * 3 + 2] - V[b * 3 + 2];
        if (Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / (Math.hypot(ux, uy, uz) || 1) > 0.008 || lines.get(b)?.includes(e)) return;
        if (c.collapse(a, b, size * 1.5, o.slack)) { const lb = lines.get(b)!, le = lines.get(e)!; lb[lb.indexOf(a)] = e; le[le.indexOf(a)] = b; lines.delete(a); o.hot[b] = Math.min(o.hot[a], o.hot[b]); }
      } else if (ka === 1 ? kb >= 1 && o.ground!(b) : true) { if (c.collapse(a, b, size * 1.5, o.slack)) o.hot[b] = Math.min(o.hot[a], o.hot[b]); }
    });
    // 2. Too long: split.
    c.refine(tris, size * 1.35, (t) => zone(c.T[t * 3]) || zone(c.T[t * 3 + 1]) || zone(c.T[t * 3 + 2]), limit, told);
    gather();
    // 3. The better of two ways to join four corners.
    let look: Iterable<number> = tris;
    for (let k = 0; k < 4; k++) { // the first time all of them, then around those that were turned
      const was = c.touched, turned = (c.touched = new Set<number>()), near = new Set<number>();
      const f = (a: number, b: number): void => { if ((zone(a) || zone(b)) && !pair(a, b)) c.flip(a, b); };
      if (k) for (const t of look) { if (c.from[t] >= 0) for (let q = 0; q < 3; q++) { const a = c.T[t * 3 + q], b = c.T[t * 3 + ((q + 1) % 3)]; f(Math.min(a, b), Math.max(a, b)); } } else sides(look, f);
      c.touched = was; for (const t of turned) { was.add(t); near.add(t); }
      if (near.size < 4) break;
      look = near;
    }
    // 4. Every corner towards the middle of its neighbours, along the surface.
    if (round + 1 < o.rounds || !o.on) slide(c, tris, kind, o.on, size);
  }
  for (const t of c.touched) was.add(t);
  c.touched = was;
}
function slide(c: Clay, tris: number[], kind: (v: number) => number, on: Surface | null, size: number): void {
  const seen = new Uint8Array(c.n), { T, V } = c; let was = new Float64Array(96);
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const v = T[t * 3 + k];
    if (c.from[t] < 0 || seen[v]) continue;
    seen[v] = 1;
    if (kind(v)) continue;
    const l = c.around(v), i = v * 3, L = l.length;
    if (L * 3 > was.length) was = new Float64Array(L * 6);
    let x = 0, y = 0, z = 0, A = 0, nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < L; j++) {
      const o = l[j] * 3, p = T[o] * 3, q = T[o + 1] * 3, r = T[o + 2] * 3;
      c.face(l[j]);
      const a = c.l, d = a || 1; nx += c.x; ny += c.y; nz += c.z; A += a; was[j * 3] = c.x / d; was[j * 3 + 1] = c.y / d; was[j * 3 + 2] = c.z / d;
      x += a * (V[p] + V[q] + V[r]); y += a * (V[p + 1] + V[q + 1] + V[r + 1]); z += a * (V[p + 2] + V[q + 2] + V[r + 2]);
    }
    const N = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!(A > 0) || N < 0.3 * A) continue;
    nx /= N; ny /= N; nz /= N;
    let dx = (x / A / 3 - V[i]) * 0.7, dy = (y / A / 3 - V[i + 1]) * 0.7, dz = (z / A / 3 - V[i + 2]) * 0.7;
    const h = dx * nx + dy * ny + dz * nz; dx -= h * nx; dy -= h * ny; dz -= h * nz;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < size * 0.01 && !on) continue;
    const ox = V[i], oy = V[i + 1], oz = V[i + 2], back = (): void => { V[i] = ox; V[i + 1] = oy; V[i + 2] = oz; };
    V[i] = ox + dx; V[i + 1] = oy + dy; V[i + 2] = oz + dz;
    if (on) { const s = on.put(V[i], V[i + 1], V[i + 2], nx, ny, nz, size * 0.35); if (!s) { back(); continue; } V[i] = s[0]; V[i + 1] = s[1]; V[i + 2] = s[2]; }
    for (let j = 0; j < L; j++) { c.face(l[j]); if (c.x * was[j * 3] + c.y * was[j * 3 + 1] + c.z * was[j * 3 + 2] < 0.5 * c.l) { back(); break; } }
    for (let j = 0; j < L; j++) c.touched.add(l[j]);
  }
}
