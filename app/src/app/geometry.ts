/** Registry of loaded meshes. Heavy buffers live here, outside React state; objects refer to them by id. */
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { convexHull } from '../engine/adhesion';
import { Clay } from '../engine/clay';
import { ImportedObject } from '../io/types';
import { shade } from './shade';
import { forget } from './topology';

THREE.Mesh.prototype.raycast = acceleratedRaycast;

/** How it is shaded: every triangle flat, bends of less than 35° as one surface (letters laid over a curve), or that only between small triangles (smoothed models). */
export type Soft = boolean | 'fine';
export interface Geo { soft?: Soft;
  id: string;
  /** centred on the object's bounding box; 9 floats per triangle */
  positions: Float32Array;
  geometry: THREE.BufferGeometry & { boundsTree?: MeshBVH };
  tris: number;
  volume: number;
}
export const geos = new Map<string, Geo>();
let serial = 0;
const visit = Math.floor(Math.random() * 36 ** 5).toString(36); // keeps ids apart from those of a plate restored from an earlier visit
export const uid = (p: string): string => `${p}${visit}-${(++serial).toString(36)}`;

/** The name of a mesh says if it is finely shaded, so that this is still known on the next visit. */
export function register(positions: Float32Array, id?: string, soft: Soft = !!id?.startsWith('fine') && 'fine'): string {
  id ??= uid(soft === 'fine' ? 'fine-g' : 'g');
  const geometry = new THREE.BufferGeometry() as Geo['geometry'];
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  light(geometry, soft);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  let volume = 0;
  const p = positions;
  for (let i = 0; i < p.length; i += 9) volume += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  geos.set(id, { id, positions, soft, geometry, tris: positions.length / 9, volume: Math.abs(volume) });
  return id;
}
/** Meshes that were only kept for undo have no normals until they are shown again. */
export function awake(g: Geo): Geo { if (!g.geometry.getAttribute('normal')) light(g.geometry, g.soft ?? false); return g; }
function light(geometry: THREE.BufferGeometry, soft: Soft): void {
  if (soft === 'fine') { const c = new Clay(geometry.getAttribute('position').array as Float32Array), N = new Float32Array(c.m * 9); shade(c, Array.from({ length: c.m }, (_, t) => t), N); geometry.setAttribute('normal', new THREE.BufferAttribute(N, 3)); }
  else if (soft) soften(geometry); else geometry.computeVertexNormals();
}
/** Normals averaged over the triangles around a corner, large ones counting more; sharp edges stay sharp. */
function soften(geometry: THREE.BufferGeometry): void {
  const P = geometry.getAttribute('position').array, n = P.length / 9, F = new Float32Array(n * 3), N = new Float32Array(P.length), at = new Map<string, number[]>(), keys: string[] = [];
  for (let t = 0; t < n; t++) {
    const i = t * 9, a = P[i + 3] - P[i], b = P[i + 4] - P[i + 1], c = P[i + 5] - P[i + 2], d = P[i + 6] - P[i], e = P[i + 7] - P[i + 1], f = P[i + 8] - P[i + 2];
    F[t * 3] = b * f - c * e; F[t * 3 + 1] = c * d - a * f; F[t * 3 + 2] = a * e - b * d;
    for (let k = 0; k < 9; k += 3) { const key = `${Math.round(P[i + k] * 1e4)},${Math.round(P[i + k + 1] * 1e4)},${Math.round(P[i + k + 2] * 1e4)}`, l = at.get(key); keys.push(key); if (l) l.push(t); else at.set(key, [t]); }
  }
  for (let v = 0; v < n * 3; v++) {
    const t = Math.floor(v / 3) * 3, x = F[t], y = F[t + 1], z = F[t + 2], l = Math.hypot(x, y, z);
    let a = 0, b = 0, c = 0;
    for (const q of at.get(keys[v])!) { const X = F[q * 3], Y = F[q * 3 + 1], Z = F[q * 3 + 2]; if (X * x + Y * y + Z * z >= 0.82 * l * Math.hypot(X, Y, Z)) { a += X; b += Y; c += Z; } }
    const m = Math.hypot(a, b, c) || 1;
    N[v * 3] = a / m; N[v * 3 + 1] = b / m; N[v * 3 + 2] = c / m;
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(N, 3));
}
let lent: { tree: MeshBVH; tris: number } | null = null;
/** The next mesh is this one with its corners moved a little: it can take over the search tree and only has to fit the boxes again. */
export const lend = (g: Geo): void => { lent = g.geometry.boundsTree ? { tree: g.geometry.boundsTree, tris: g.tris } : null; };
/** Search tree for fast picking; `indirect` keeps triangle order intact, which painting relies on. */
export function tree(g: Geo): MeshBVH {
  awake(g);
  if (lent && !g.geometry.boundsTree && lent.tris === g.tris) {
    const from = lent.tree; lent = null;
    try { const t = MeshBVH.deserialize(MeshBVH.serialize(from, { cloneBuffers: true }), g.geometry, { setIndex: false } as never); t.refit(); g.geometry.boundsTree = t; } catch { /* a new one, then */ }
  }
  return (g.geometry.boundsTree ??= new MeshBVH(g.geometry, { indirect: true } as never));
}

/** Forget meshes that nothing refers to any more; those only undo needs are cut down to their corner positions. */
export function prune(live: Set<string>, asleep: Set<string>): void {
  for (const [id, g] of geos) {
    if (live.has(id)) continue;
    g.geometry.dispose(); g.geometry.boundsTree = undefined; g.geometry.deleteAttribute('normal'); forget(g.positions);
    if (!asleep.has(id)) geos.delete(id);
  }
}

/** Shift all parts of a freshly read object so its bounding box is centred on the origin. The arrays are changed in place: a copy of a large mesh is more than a phone can spare. */
export function centre(o: ImportedObject): { size: THREE.Vector3; mid: THREE.Vector3 } {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const { positions: p } of o.parts) for (let i = 0; i < p.length; i += 3) { const x = p[i], y = p[i + 1], z = p[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  const b = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)), mid = b.getCenter(new THREE.Vector3());
  for (const p of new Set(o.parts.map((q) => q.positions))) for (let i = 0; i < p.length; i += 3) { p[i] -= mid.x; p[i + 1] -= mid.y; p[i + 2] -= mid.z; }
  return { size: b.getSize(new THREE.Vector3()), mid };
}

/** Exact world-space bounds of several meshes under one matrix. */
export function bounds(ids: string[], m: THREE.Matrix4): THREE.Box3 {
  const e = m.elements;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const id of ids) {
    const p = geos.get(id)!.positions;
    for (let i = 0; i < p.length; i += 3) {
      const a = p[i], b = p[i + 1], c = p[i + 2];
      const x = e[0] * a + e[4] * b + e[8] * c + e[12], y = e[1] * a + e[5] * b + e[9] * c + e[13], z = e[2] * a + e[6] * b + e[10] * c + e[14];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
  }
  return new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
}

/** Convex outline on the plate, mm, relative to the matrix translation. */
export function footprint(ids: string[], m: THREE.Matrix4): { x: number; y: number }[] {
  const e = m.elements;
  // Extreme points in 64 directions bound the hull closely; only those need sorting.
  const D = 64, best = new Float64Array(D).fill(-Infinity), pt = new Float64Array(D * 2);
  const cs = Array.from({ length: D }, (_, k) => [Math.cos((k / D) * 2 * Math.PI), Math.sin((k / D) * 2 * Math.PI)]);
  for (const id of ids) {
    const p = geos.get(id)!.positions;
    const step = p.length > 600000 ? 6 : 3;
    for (let i = 0; i < p.length; i += step) {
      const x = e[0] * p[i] + e[4] * p[i + 1] + e[8] * p[i + 2], y = e[1] * p[i] + e[5] * p[i + 1] + e[9] * p[i + 2];
      for (let k = 0; k < D; k++) { const d = x * cs[k][0] + y * cs[k][1]; if (d > best[k]) { best[k] = d; pt[k * 2] = x; pt[k * 2 + 1] = y; } }
    }
  }
  return convexHull(Array.from({ length: D }, (_, k) => ({ x: pt[k * 2], y: pt[k * 2 + 1] })));
}

/** Connected shells of a triangle soup (union-find over welded vertices). */
export function shells(pos: Float32Array): Float32Array[] {
  const n = pos.length / 9, key = new Map<string, number>(), root: number[] = [];
  const find = (a: number): number => { while (root[a] !== a) { root[a] = root[root[a]]; a = root[a]; } return a; };
  const first = new Int32Array(n);
  for (let t = 0; t < n; t++) {
    let r = -1;
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, s = `${Math.round(pos[o] * 1e4)},${Math.round(pos[o + 1] * 1e4)},${Math.round(pos[o + 2] * 1e4)}`;
      let v = key.get(s);
      if (v === undefined) { v = root.length; key.set(s, v); root.push(v); }
      if (r < 0) { r = v; first[t] = v; } else root[find(v)] = find(r);
    }
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < n; t++) { const r = find(first[t]); (groups.get(r) ?? groups.set(r, []).get(r)!).push(t); }
  return [...groups.values()].sort((a, b) => b.length - a.length).map((ts) => { const o = new Float32Array(ts.length * 9); ts.forEach((t, i) => o.set(pos.subarray(t * 9, t * 9 + 9), i * 9)); return o; });
}
