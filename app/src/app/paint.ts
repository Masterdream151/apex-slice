/**
 * paint.ts: the paintable skin of a mesh.
 *
 * Filament paint is stored per triangle, which is far too coarse on CAD models where a whole
 * wall may be two triangles. The brush therefore refines the mesh where its rim passes: the
 * longest edge of a triangle is cut in half together with the triangle on the other side of
 * that edge. No T-junctions appear, the shape does not change, and the slicer simply sees a
 * slightly finer mesh.
 *
 * App state keeps only the list of cuts. Replaying it on the original mesh gives the same
 * triangles every time, so undo history stays small.
 */
import * as THREE from 'three';
import { awake, geos, tree } from './geometry';
import { linksOf } from './topology';

export class Skin {
  /** number of triangles in use; the arrays have room for more */
  n: number;
  pos: Float32Array; nor: Float32Array;
  /** adjacency, worked out on first use */
  private links: Int32Array | null = null;
  /** original triangle each one came from */
  private root: Int32Array;
  private kids = new Map<number, number[]>();
  readonly cuts: number[] = [];
  /** triangles whose corners changed since the buffers were last handed out */
  private moved: number[] = [];
  /** triangles whose color changed; the viewport empties this list */
  readonly touched: number[] = [];
  private attrs: { pos: THREE.BufferAttribute; nor: THREE.BufferAttribute } | null = null;

  constructor(readonly geo: string, cuts?: ArrayLike<number>) {
    const g = awake(geos.get(geo)!);
    this.n = g.tris;
    this.pos = g.positions; this.nor = g.geometry.getAttribute('normal').array as Float32Array;
    this.root = new Int32Array(0);
    if (cuts?.length) { this.own(cuts.length * 2); for (let i = 0; i < cuts.length; i++) this.cut(Math.floor(cuts[i] / 3), cuts[i] % 3); }
  }
  private get nb(): Int32Array { return (this.links ??= linksOf(geos.get(this.geo)!.positions).nb); }
  get capacity(): number { return this.pos.length / 9; }
  /** Independent copy that a brush stroke may refine. */
  fork(): Skin {
    const s: Skin = Object.create(Skin.prototype);
    Object.assign(s as object, { geo: this.geo, n: this.n, pos: this.pos, nor: this.nor, links: this.nb, root: this.root, kids: new Map([...this.kids].map(([k, v]) => [k, v.slice()])), cuts: this.cuts.slice(), moved: [], touched: [], attrs: null });
    s.own(4096);
    return s;
  }
  private own(extra: number): void {
    const cap = this.n + Math.max(64, extra), was = this.root.length;
    const grow = <T extends Float32Array | Int32Array>(a: T, k: number, fill?: number): T => { const b = new (a.constructor as new (n: number) => T)(cap * k); if (fill !== undefined) b.fill(fill); b.set(a.subarray(0, Math.min(a.length, this.n * k)) as never); return b; };
    this.pos = grow(this.pos, 9); this.nor = grow(this.nor, 9); this.links = grow(this.nb, 3, -1);
    const root = grow(this.root, 1);
    for (let t = was; t < this.n; t++) root[t] = t;
    this.root = root;
    this.attrs = null;
  }

  /** Squared length and index of a triangle's longest edge. */
  private longest(t: number): [number, number] {
    const p = this.pos, o = t * 9, d = (a: number, b: number): number => (p[a] - p[b]) ** 2 + (p[a + 1] - p[b + 1]) ** 2 + (p[a + 2] - p[b + 2]) ** 2;
    const x = d(o, o + 3), y = d(o + 3, o + 6), z = d(o + 6, o);
    return x >= y && x >= z ? [x, 0] : y >= z ? [y, 1] : [z, 2];
  }
  /**
   * Halve the longest edge of `t`. If a neighbour has an even longer edge it goes first
   * (Rivara's longest-edge path), which keeps new triangles as well shaped as the old ones.
   */
  private split(t: number, made: (a: number, a2: number) => void): void {
    for (let guard = 0; guard < 200; guard++) {
      let x = t, [l, e] = this.longest(t);
      for (let step = 0; step < 200; step++) {
        const o = this.nb[x * 3 + e];
        if (o < 0) break;
        const u = Math.floor(o / 3), [m, f] = this.longest(u);
        if (f === o % 3 || m <= l * 1.0001) break;
        x = u; l = m; e = f;
      }
      const [a, a2, b, b2] = this.cut(x, e);
      made(a, a2);
      if (b >= 0) made(b, b2);
      if (x === t || a === t || b === t) return;
    }
  }
  /** Halve edge `e` of triangle `t` and of the triangle behind it. */
  private cut(t: number, e: number): [number, number, number, number] {
    if ((this.n + 2) * 9 > this.pos.length || !this.root.length) this.own(Math.max(4096, this.n >> 1));
    this.cuts.push(t * 3 + e);
    const p = this.pos, a = t * 9 + e * 3, b = t * 9 + ((e + 1) % 3) * 3;
    const ax = p[a], ay = p[a + 1], az = p[a + 2], m: [number, number, number] = [(ax + p[b]) / 2, (ay + p[b + 1]) / 2, (az + p[b + 2]) / 2];
    const other = this.nb[t * 3 + e], t2 = this.halve(t, e, m);
    if (other < 0) return [t, t2, -1, -1];
    const u = Math.floor(other / 3), u2 = this.halve(u, other % 3, m), nb = this.nb;
    // The two outer halves face each other crosswise, unless the neighbour is wound the wrong way round.
    const same = (p[u * 9] - ax) ** 2 + (p[u * 9 + 1] - ay) ** 2 + (p[u * 9 + 2] - az) ** 2 < (p[u2 * 9 + 3] - ax) ** 2 + (p[u2 * 9 + 4] - ay) ** 2 + (p[u2 * 9 + 5] - az) ** 2;
    const x = same ? u : u2, y = same ? u2 : u;
    nb[t * 3] = x * 3; nb[x * 3] = t * 3; nb[t2 * 3] = y * 3; nb[y * 3] = t2 * 3;
    return [t, t2, u, u2];
  }
  /** ABC with M on AB becomes AMC (in place) and MBC (new). */
  private halve(t: number, e: number, m: [number, number, number]): number {
    const { pos: p, nor, nb, root } = this, t2 = this.n++, o = t * 9, q = t2 * 9;
    const v = [e, (e + 1) % 3, (e + 2) % 3].map((k) => [p[o + k * 3], p[o + k * 3 + 1], p[o + k * 3 + 2]]);
    const bc = nb[t * 3 + ((e + 1) % 3)], ca = nb[t * 3 + ((e + 2) % 3)];
    p.set(v[0], o); p.set(m, o + 3); p.set(v[2], o + 6);
    p.set(m, q); p.set(v[1], q + 3); p.set(v[2], q + 6);
    for (let i = 0; i < 9; i++) nor[q + i] = nor[o + i];
    nb[t * 3] = -1; nb[t * 3 + 1] = t2 * 3 + 2; nb[t * 3 + 2] = ca; if (ca >= 0) nb[ca] = t * 3 + 2;
    nb[t2 * 3] = -1; nb[t2 * 3 + 1] = bc; nb[t2 * 3 + 2] = t * 3 + 1; if (bc >= 0) nb[bc] = t2 * 3 + 1;
    const r = (root[t2] = root[t]);
    (this.kids.get(r) ?? this.kids.set(r, [r]).get(r)!).push(t2);
    this.moved.push(t, t2);
    return t2;
  }

  /**
   * Paint everything within `r` mm of the points `at` (mesh space, one or more per pointer move).
   * `k` is the object's scale and `look` the viewing direction in mesh space: only faces turned
   * to the viewer take paint, so a thin wall is not painted through. Returns the paint array,
   * which is a new one when refining outgrew it.
   */
  dab(at: THREE.Vector3[], r: number, k: THREE.Vector3, look: THREE.Vector3, slot: number, paint: Uint8Array): Uint8Array {
    const detail = Math.min(1.5, Math.max(0.25, r / 6)) ** 2, R = r * r, s = [Math.abs(k.x), Math.abs(k.y), Math.abs(k.z)];
    const reach = new THREE.Vector3(r / s[0], r / s[1], r / s[2]), boxes = at.map((c) => new THREE.Box3(c.clone().sub(reach), c.clone().add(reach)));
    const todo: number[] = [];
    tree(geos.get(this.geo)!).shapecast({
      intersectsBounds: (b) => boxes.some((q) => b.intersectsBox(q)),
      intersectsTriangle: (_, i) => { const l = this.kids.get(i); if (l) for (const t of l) todo.push(t); else todo.push(i); return false; },
    });
    const balls = at.map((c) => [c.x * s[0], c.y * s[1], c.z * s[2]]), w = new Float64Array(9), q = new Float64Array(9);
    while (todo.length) {
      const t = todo.pop()!, o = t * 9, p = this.pos, nor = this.nor;
      if (paint[t] === slot) continue; // already done, so its rim needs no refining either
      if (nor[o] * look.x + nor[o + 1] * look.y + nor[o + 2] * look.z >= 0) continue;
      for (let i = 0; i < 9; i++) w[i] = p[o + i] * s[i % 3];
      // Corners and centre against every ball of this move.
      let corners = 0, middle = false, near = false;
      for (const b of balls) {
        for (let i = 0; i < 9; i++) q[i] = w[i] - b[i % 3];
        for (let v = 0; v < 3; v++) if (q[v * 3] ** 2 + q[v * 3 + 1] ** 2 + q[v * 3 + 2] ** 2 <= R) corners |= 1 << v;
        middle ||= (q[0] + q[3] + q[6]) ** 2 + (q[1] + q[4] + q[7]) ** 2 + (q[2] + q[5] + q[8]) ** 2 <= R * 9;
        near ||= !corners && originDistance2(q) <= R;
        if (corners === 7) break;
      }
      if (!corners && !near) continue;
      const small = Math.max((w[0] - w[3]) ** 2 + (w[1] - w[4]) ** 2 + (w[2] - w[5]) ** 2, (w[3] - w[6]) ** 2 + (w[4] - w[7]) ** 2 + (w[5] - w[8]) ** 2, (w[6] - w[0]) ** 2 + (w[7] - w[1]) ** 2 + (w[8] - w[2]) ** 2) <= detail;
      if (corners === 7 || (small && middle)) { paint[t] = slot; this.touched.push(t); continue; }
      if (small) continue;
      this.split(t, (a, a2) => {
        if (paint.length < this.n) { const g = new Uint8Array(this.capacity); g.set(paint); paint = g; }
        paint[a2] = paint[a]; this.touched.push(a2); todo.push(a, a2);
      });
    }
    return paint;
  }

  /**
   * Take over values from somewhere else: `near` says whether a box touches anything, `at` what is at
   * a point. Triangles that are part one thing and part another are refined. `lists[0]` receives the
   * values; the others only follow the cuts. Returns the lists, longer if it was necessary.
   */
  adopt(near: (b: THREE.Box3) => boolean, at: (x: number, y: number, z: number) => number, lists: Uint8Array[]): Uint8Array[] {
    const todo = Array.from({ length: this.n }, (_, i) => i), b = new THREE.Box3(), most = this.n + 200000;
    while (todo.length) {
      const t = todo.pop()!, o = t * 9, p = this.pos;
      b.makeEmpty(); for (let k = 0; k < 9; k += 3) { b.min.set(Math.min(b.min.x, p[o + k]), Math.min(b.min.y, p[o + k + 1]), Math.min(b.min.z, p[o + k + 2])); b.max.set(Math.max(b.max.x, p[o + k]), Math.max(b.max.y, p[o + k + 1]), Math.max(b.max.z, p[o + k + 2])); }
      if (!near(b.expandByScalar(0.005))) { lists[0][t] = 0; continue; }
      const c = [0, 1, 2].map((k) => (p[o + k] + p[o + 3 + k] + p[o + 6 + k]) / 3), mid = at(c[0], c[1], c[2]), [l] = this.longest(t);
      let same = true;
      for (const w of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) { const q = [0, 1, 2].map((k) => (p[o + k] * w[0] + p[o + 3 + k] * w[1] + p[o + 6 + k] * w[2]) * 0.94 + c[k] * 0.06); if (at(q[0], q[1], q[2]) !== mid) { same = false; break; } }
      if ((same && (mid || l < 1)) || l < 0.25 || this.n > most) { lists[0][t] = mid; continue; }
      this.split(t, (a, a2) => {
        lists.forEach((q, i) => { if (q.length < this.n) { const g = new Uint8Array(this.capacity); g.set(q); lists[i] = g; } lists[i][a2] = lists[i][a]; });
        todo.push(a, a2);
      });
    }
    return lists;
  }

  /** The refined triangle at a point of an original one. */
  leafAt(base: number, at: THREE.Vector3): number {
    let start = base, best = Infinity;
    for (const t of this.kids.get(base) ?? [base]) {
      const w = new Float64Array(9);
      for (let i = 0; i < 9; i++) w[i] = this.pos[t * 9 + i] - (i % 3 === 0 ? at.x : i % 3 === 1 ? at.y : at.z);
      const d = originDistance2(w);
      if (d < best) { best = d; start = t; }
    }
    return start;
  }

  /** Color the connected patch of one color around a point, stopping where the surface bends by more than `angle`. */
  fill(base: number, at: THREE.Vector3, angle: number, slot: number, paint: Uint8Array): void {
    const { nb, nor } = this, cos = Math.cos((angle * Math.PI) / 180), start = this.leafAt(base, at);
    const from = paint[start];
    if (from === slot) return;
    const stack = [start];
    paint[start] = slot; this.touched.push(start);
    while (stack.length) {
      const t = stack.pop()!;
      for (let k = 0; k < 3; k++) {
        const c = nb[t * 3 + k];
        if (c < 0) continue;
        const q = Math.floor(c / 3);
        if (paint[q] !== from || nor[t * 9] * nor[q * 9] + nor[t * 9 + 1] * nor[q * 9 + 1] + nor[t * 9 + 2] * nor[q * 9 + 2] < cos) continue;
        paint[q] = slot; stack.push(q); this.touched.push(q);
      }
    }
  }

  /** Buffers for drawing; replaced by new objects when the skin outgrows them. */
  buffers(): { pos: THREE.BufferAttribute; nor: THREE.BufferAttribute } {
    if (!this.attrs) {
      const g = geos.get(this.geo)!.geometry;
      this.attrs = this.root.length ? { pos: new THREE.BufferAttribute(this.pos, 3), nor: new THREE.BufferAttribute(this.nor, 3) } : { pos: g.getAttribute('position') as THREE.BufferAttribute, nor: g.getAttribute('normal') as THREE.BufferAttribute };
    } else if (this.moved.length) for (const a of [this.attrs.pos, this.attrs.nor]) { for (const t of this.moved) a.addUpdateRange(t * 9, 9); a.needsUpdate = true; }
    this.moved = [];
    return this.attrs;
  }
  /** Exactly the triangles in use, for the slicer. */
  soup(): Float32Array { return this.root.length ? this.pos.slice(0, this.n * 9) : this.pos; }
}

/** Squared distance from the origin to a triangle given as 9 numbers. */
function originDistance2(w: Float64Array): number {
  // Walk through the vertex, edge and face regions (Ericson, Real-Time Collision Detection, 5.1.5).
  const ax = w[0], ay = w[1], az = w[2], bx = w[3], by = w[4], bz = w[5], cx = w[6], cy = w[7], cz = w[8];
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  const d1 = -(ux * ax + uy * ay + uz * az), d2 = -(vx * ax + vy * ay + vz * az);
  const at = (s: number, t: number): number => (ax + ux * s + vx * t) ** 2 + (ay + uy * s + vy * t) ** 2 + (az + uz * s + vz * t) ** 2;
  if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const d3 = -(ux * bx + uy * by + uz * bz), d4 = -(vx * bx + vy * by + vz * bz);
  if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0);
  const d5 = -(ux * cx + uy * cy + uz * cz), d6 = -(vx * cx + vy * cy + vz * cz);
  if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const s = (d4 - d3) / (d4 - d3 + (d5 - d6)); return at(1 - s, s); }
  const k = 1 / (va + vb + vc);
  return at(vb * k, vc * k);
}

const none = new Uint32Array(0);
const skins = new Map<string, Map<Uint32Array, Skin>>();
/** Shared, finished skin of a part. Never refine it directly: fork it first. */
export function skinOf(p: { geo: string; cuts?: Uint32Array }): Skin {
  const m = skins.get(p.geo) ?? skins.set(p.geo, new Map()).get(p.geo)!, k = p.cuts ?? none;
  return m.get(k) ?? m.set(k, new Skin(p.geo, p.cuts)).get(k)!;
}
/** File a finished stroke under its list of cuts. */
export function keepSkin(s: Skin): Uint32Array | undefined {
  if (!s.cuts.length) return undefined;
  const cuts = Uint32Array.from(s.cuts);
  (skins.get(s.geo) ?? skins.set(s.geo, new Map()).get(s.geo)!).set(cuts, s);
  return cuts;
}
/** Free refined meshes that nothing on the plate uses; undo rebuilds them from their cuts. */
export function pruneSkins(parts: { geo: string; cuts?: Uint32Array }[]): void {
  const live = new Set<Uint32Array | string>(parts.flatMap((p) => [p.geo, p.cuts ?? none]));
  for (const [g, m] of skins) { if (!live.has(g)) { skins.delete(g); continue; } for (const k of m.keys()) if (k !== none && !live.has(k)) m.delete(k); }
}
