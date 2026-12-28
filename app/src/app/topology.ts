/**
 * topology.ts: what is connected to what.
 *
 * Meshes arrive as loose triangles. Editing needs to know which corners are the same point,
 * which triangles share an edge, and which triangles together form one flat face.
 * Results are cached per position array.
 */
import { TripleHash } from '../engine/mesh';

export interface Links {
  /** corner (triangle × 3 + k) → welded vertex */
  vid: Int32Array;
  /** number of welded vertices */
  nv: number;
  /** for every edge, the matching edge next door, coded triangle × 3 + edge (−1 = none) */
  nb: Int32Array;
}
const links = new WeakMap<Float32Array, Links>();
export function linksOf(p: Float32Array): Links {
  const old = links.get(p);
  if (old) return old;
  const n = Math.floor(p.length / 9), vh = new TripleHash(n), eh = new TripleHash(n * 1.6), first: number[] = [], uses: number[] = [];
  const nb = new Int32Array(n * 3).fill(-1), vid = new Int32Array(n * 3);
  for (let c = 0; c < n * 3; c++) vid[c] = vh.put(Math.round(p[c * 3] * 1e4), Math.round(p[c * 3 + 1] * 1e4), Math.round(p[c * 3 + 2] * 1e4), vh.count);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const a = vid[t * 3 + k], b = vid[t * 3 + ((k + 1) % 3)], code = t * 3 + k;
    if (a === b) continue;
    const e = eh.put(Math.min(a, b), Math.max(a, b), 0, eh.count);
    if (first[e] === undefined) { first[e] = code; uses[e] = 1; continue; }
    if (++uses[e] === 2) { nb[code] = first[e]; nb[first[e]] = code; } else if (uses[e] === 3) { nb[nb[first[e]]] = -1; nb[first[e]] = -1; } // three sheets meet: treat as a border
  }
  const r = { vid, nv: vh.count, nb };
  links.set(p, r);
  return r;
}

export interface Topo extends Links {
  n: number;
  pos: Float32Array;
  /** unit normal per triangle, 3 numbers each */
  nor: Float32Array;
  area: Float32Array;
  /** corners around each vertex: corners[start[v] … start[v + 1]] */
  start: Int32Array; corners: Int32Array;
  /** flat face each triangle belongs to, and the area of that face */
  flat: Int32Array; flatArea: Float64Array;
}
const topos = new WeakMap<Float32Array, Topo>();
/** Flat faces are found by growing from a triangle while neighbours stay in its plane. */
export function topoOf(p: Float32Array): Topo {
  const old = topos.get(p);
  if (old) return old;
  const l = linksOf(p), n = Math.floor(p.length / 9);
  const nor = new Float32Array(n * 3), area = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const o = t * 9, ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2], vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, s = Math.hypot(x, y, z);
    area[t] = s / 2;
    if (s > 0) { nor[t * 3] = x / s; nor[t * 3 + 1] = y / s; nor[t * 3 + 2] = z / s; }
  }
  const start = new Int32Array(l.nv + 1), corners = new Int32Array(n * 3);
  for (let c = 0; c < n * 3; c++) start[l.vid[c] + 1]++;
  for (let v = 0; v < l.nv; v++) start[v + 1] += start[v];
  const fill = start.slice();
  for (let c = 0; c < n * 3; c++) corners[fill[l.vid[c]]++] = c;

  // Largest triangles first: their normals are the most trustworthy seeds.
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => area[b] - area[a]);
  const flat = new Int32Array(n).fill(-1), sums: number[] = [], COS = Math.cos((0.75 * Math.PI) / 180);
  for (const s of order) {
    if (flat[s] >= 0) continue;
    const id = sums.length, nx = nor[s * 3], ny = nor[s * 3 + 1], nz = nor[s * 3 + 2], d = nx * p[s * 9] + ny * p[s * 9 + 1] + nz * p[s * 9 + 2];
    const stack = [s];
    flat[s] = id;
    let a = 0;
    while (stack.length) {
      const t = stack.pop()!;
      a += area[t];
      for (let k = 0; k < 3; k++) {
        const c = l.nb[t * 3 + k];
        if (c < 0) continue;
        const q = Math.floor(c / 3);
        if (flat[q] >= 0) continue;
        const dot = nor[q * 3] * nx + nor[q * 3 + 1] * ny + nor[q * 3 + 2] * nz;
        const o = q * 9;
        const off = Math.max(Math.abs(nx * p[o] + ny * p[o + 1] + nz * p[o + 2] - d), Math.abs(nx * p[o + 3] + ny * p[o + 4] + nz * p[o + 5] - d), Math.abs(nx * p[o + 6] + ny * p[o + 7] + nz * p[o + 8] - d));
        // Slivers have unreliable normals; lying in the plane is enough for them.
        if (off < 0.015 && (dot > COS || (area[q] < 1e-3 && dot > 0))) { flat[q] = id; stack.push(q); }
      }
    }
    sums.push(a);
  }
  const r: Topo = { ...l, n, pos: p, nor, area, start, corners, flat, flatArea: Float64Array.from(sums) };
  topos.set(p, r);
  return r;
}

/** Let go of what was worked out for a mesh; it is rebuilt when needed. */
export function forget(p: Float32Array): void { topos.delete(p); links.delete(p); }

const corner = new WeakMap<Topo, Float32Array>();
/** The triangle normals once per corner, as graphics cards want them. */
export function normalsOf(T: Topo): Float32Array {
  let n = corner.get(T);
  if (!n) { n = new Float32Array(T.n * 9); for (let t = 0; t < T.n; t++) for (let k = 0; k < 9; k++) n[t * 9 + k] = T.nor[t * 3 + (k % 3)]; corner.set(T, n); }
  return n;
}
/** Distance to the first wall met from inside the material, or null. */
export function wallAhead(T: Topo, o: ArrayLike<number>, d: ArrayLike<number>): number | null {
  const P = T.pos;
  let best = Infinity;
  for (let i = 0; i < T.n * 9; i += 9) {
    const n = (i / 9) * 3;
    if (T.nor[n] * d[0] + T.nor[n + 1] * d[1] + T.nor[n + 2] * d[2] <= 1e-6) continue;
    const ax = P[i + 3] - P[i], ay = P[i + 4] - P[i + 1], az = P[i + 5] - P[i + 2], bx = P[i + 6] - P[i], by = P[i + 7] - P[i + 1], bz = P[i + 8] - P[i + 2];
    const hx = d[1] * bz - d[2] * by, hy = d[2] * bx - d[0] * bz, hz = d[0] * by - d[1] * bx, det = ax * hx + ay * hy + az * hz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = o[0] - P[i], sy = o[1] - P[i + 1], sz = o[2] - P[i + 2], u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * az - sz * ay, qy = sz * ax - sx * az, qz = sx * ay - sy * ax, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (bx * qx + by * qy + bz * qz) / det;
    if (t > 1e-4 && t < best) best = t;
  }
  return best === Infinity ? null : best;
}
