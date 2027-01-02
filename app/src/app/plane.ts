/** plane.ts: what a flat plane does to an object: where it passes through, and the two ways to use it (lengthen, cut). */
import * as THREE from 'three';
import type { Pins, V3 } from '../engine/solid';
import { uid } from './geometry';
import { bodyOf, NewPart, rebuilt, solid } from './model';
import { SceneObject } from './store';

/** Lowest and highest point along a direction. */
export function extent(P: Float32Array, n: ArrayLike<number>): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < P.length; i += 3) { const h = P[i] * n[0] + P[i + 1] * n[1] + P[i + 2] * n[2]; if (h < lo) lo = h; if (h > hi) hi = h; }
  return [lo, hi];
}
/** The line where the plane n·p = d passes through the surface: two points and an outward direction per crossed triangle. */
export function section(P: Float32Array, n: ArrayLike<number>, d: number): { seg: Float32Array; out: Float32Array } {
  const seg: number[] = [], out: number[] = [], h = [0, 0, 0];
  for (let i = 0; i < P.length; i += 9) {
    for (let k = 0; k < 3; k++) h[k] = P[i + k * 3] * n[0] + P[i + k * 3 + 1] * n[1] + P[i + k * 3 + 2] * n[2] - d;
    if ((h[0] >= 0) === (h[1] >= 0) && (h[1] >= 0) === (h[2] >= 0)) continue;
    const q: number[] = [];
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      if ((h[k] >= 0) === (h[j] >= 0)) continue;
      const f = h[k] / (h[k] - h[j]), a = i + k * 3, b = i + j * 3;
      q.push(P[a] + (P[b] - P[a]) * f, P[a + 1] + (P[b + 1] - P[a + 1]) * f, P[a + 2] + (P[b + 2] - P[a + 2]) * f);
    }
    const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, k = x * n[0] + y * n[1] + z * n[2], a = x - k * n[0], b = y - k * n[1], c = z - k * n[2], l = Math.hypot(a, b, c) || 1;
    out.push(a / l, b / l, c / l);
    // Wind every piece the same way round, so a wall raised on it faces outward.
    const ex = q[3] - q[0], ey = q[4] - q[1], ez = q[5] - q[2];
    if ((ey * n[2] - ez * n[1]) * a + (ez * n[0] - ex * n[2]) * b + (ex * n[1] - ey * n[0]) * c < 0) q.push(...q.splice(0, 3));
    seg.push(...q);
  }
  return { seg: new Float32Array(seg), out: new Float32Array(out) };
}

const shifted = (P: Float32Array, n: V3, d: number): Float32Array => { const q = P.slice(); for (let i = 0; i < q.length; i += 3) { q[i] += n[0] * d; q[i + 1] += n[1] * d; q[i + 2] += n[2] * d; } return q; };

/** Make an object longer (or shorter) at a plane. Everything on the far side moves along unchanged. */
export async function lengthen(o: SceneObject, n: V3, d: number, by: number): Promise<NewPart[]> {
  const out: NewPart[] = [];
  for (const p of o.parts) {
    const b = bodyOf(o, p), [lo, hi] = extent(b.positions, n), base = { id: p.id, name: p.name, slot: p.slot }, far = by >= 0 ? d : d - by;
    if (hi <= d + 1e-4) out.push({ ...b, ...base });
    else if (lo >= far - 1e-4) out.push({ paint: b.paint, positions: shifted(b.positions, n, by), ...base });
    else if (lo >= d && hi <= far) continue; // lies completely in the slab that is taken out
    else out.push({ ...(await solid({ op: 'stretch', base: b, normal: n, offset: d, by })).parts[0], ...base });
  }
  if (!out.length) throw new Error('Nothing would be left of the part.');
  return out;
}

export interface Pieces { near: SceneObject | null; far: SceneObject | null; pins: SceneObject | null; doves: number }
/** Cut an object in two. Both results stand where their half stood. */
export async function divide(o: SceneObject, n: V3, d: number, pins?: Pins, names: [string, string] = ['1', '2']): Promise<Pieces> {
  let doves = 0;
  const near: NewPart[] = [], far: NewPart[] = [], studs: { radius: number; length: number }[] = [];
  // Pins go through the part with the largest cut surface.
  const size = o.parts.map((p) => { const { seg } = section(bodyOf(o, p).positions, n, d); let l = 0; for (let i = 0; i < seg.length; i += 6) l += Math.hypot(seg[i] - seg[i + 3], seg[i + 1] - seg[i + 4], seg[i + 2] - seg[i + 5]); return l; }), main = size.indexOf(Math.max(...size));
  for (const [i, p] of o.parts.entries()) {
    const b = bodyOf(o, p), [lo, hi] = extent(b.positions, n), base = { name: p.name, slot: p.slot };
    if (hi <= d + 1e-4) near.push({ ...b, ...base });
    else if (lo >= d - 1e-4) far.push({ ...b, ...base });
    else {
      const r = await solid({ op: 'slice', base: b, normal: n, offset: d, pins: i === main ? pins : undefined });
      far.push({ ...r.parts[0], ...base }); near.push({ ...r.parts[1], ...base });
      studs.push(...(r.pins ?? [])); doves += r.doves ?? 0;
    }
  }
  if (!near.length || !far.length) throw new Error('The plane does not pass through the part.');
  const slot = o.parts[main].slot;
  return {
    doves,
    near: rebuilt(o, near, { id: uid('o'), name: `${o.name} (${names[0]})` }), far: rebuilt(o, far, { id: uid('o'), name: `${o.name} (${names[1]})` }),
    pins: studs.length ? rebuilt(o, [{ name: 'Pins', slot, positions: cylinders(studs) }], { id: uid('o'), name: `${o.name} pins`, quat: [0, 0, 0, 1] }) : null,
  };
}
/** Loose pins standing in a row, with a small bevel at both ends so they go in easily. */
function cylinders(list: { radius: number; length: number }[]): Float32Array {
  const out: number[] = [], N = 48;
  let x = 0;
  for (const { radius: r, length: l } of list) {
    x += r;
    const e = Math.min(0.5, r * 0.25), ring = ([[r - e, 0], [r, e], [r, l - e], [r - e, l]] as const).map(([q, z]) => Array.from({ length: N }, (_, i) => [x + q * Math.cos((i / N) * 2 * Math.PI), q * Math.sin((i / N) * 2 * Math.PI), z]));
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      for (let k = 0; k < 3; k++) out.push(...ring[k][i], ...ring[k][j], ...ring[k + 1][j], ...ring[k][i], ...ring[k + 1][j], ...ring[k + 1][i]);
      out.push(x, 0, 0, ...ring[0][j], ...ring[0][i], x, 0, l, ...ring[3][i], ...ring[3][j]);
    }
    x += r + 6;
  }
  return new Float32Array(out);
}
/** Turn an object so that a direction in bed space points somewhere else. */
export function turned(o: SceneObject, from: THREE.Vector3, to: THREE.Vector3): SceneObject {
  const q = new THREE.Quaternion().setFromUnitVectors(from, to).multiply(new THREE.Quaternion(...o.quat)).normalize();
  return { ...o, quat: [q.x, q.y, q.z, q.w] };
}
