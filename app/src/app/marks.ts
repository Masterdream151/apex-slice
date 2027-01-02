/**
 * marks.ts: where supports were painted on a part, and where they are kept away.
 *
 * Marks live on a skin of their own (mesh + brush cuts), apart from filament paint. So they keep
 * their place when the shape of the part changes, and the two kinds of paint never disturb each other.
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Marks } from '../engine/regions';
import { register } from './geometry';
import { Skin, skinOf } from './paint';
import { edit, get, ScenePart, Sup } from './store';

const loose = new WeakMap<Sup, Marks>();
/** Only the triangles that carry a mark, in the part's own space. */
export function marksOf(s: Sup): Marks {
  let m = loose.get(s);
  if (!m) { m = pickMarks(skinOf(s).soup(), s.mark); loose.set(s, m); }
  return m;
}
export function pickMarks(P: Float32Array, mark: Uint8Array): Marks {
  const on: number[] = [], n = Math.min(mark.length, P.length / 9);
  for (let t = 0; t < n; t++) if (mark[t]) on.push(t);
  const positions = new Float32Array(on.length * 9), kinds = new Uint8Array(on.length);
  on.forEach((t, i) => { positions.set(P.subarray(t * 9, t * 9 + 9), i * 9); kinds[i] = mark[t]; });
  return { positions, kinds };
}
/** The same marks after every point went through `f`. `turn`: the change turned the part inside out. */
export function movedSup(s: Sup, f: (p: THREE.Vector3) => THREE.Vector3, turn = false): Sup {
  const P = skinOf(s).soup(), q = new Float32Array(P.length), v = new THREE.Vector3();
  for (let i = 0; i < P.length; i += 9) for (let k = 0; k < 3; k++) f(v.fromArray(P, i + k * 3)).toArray(q, i + (turn && k ? 3 - k : k) * 3);
  return { geo: register(q), mark: s.mark };
}
export function scaledSup(s: Sup, [x, y, z]: readonly number[], by = [0, 0, 0]): Sup {
  return x === 1 && y === 1 && z === 1 && !by.some((v) => v) ? s : movedSup(s, (p) => p.set(p.x * x + by[0], p.y * y + by[1], p.z * z + by[2]), x * y * z < 0);
}

/** Carry marks over to a skin of the part as it is now. `more` holds other values per triangle that have to follow the cuts. */
export function onto(s: Sup, skin: Skin, more: Uint8Array[] = []): Uint8Array[] {
  const { positions, kinds } = marksOf(s), lists = [new Uint8Array(skin.capacity), ...more];
  if (!kinds.length) return lists;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const bvh = new MeshBVH(g, { indirect: true } as never), still = new THREE.Matrix4(), v = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  return skin.adopt((b) => bvh.intersectsBox(b, still), (x, y, z) => { const h = bvh.closestPointToPoint(v.set(x, y, z), hit, 0, 0.02); return h && h.distance < 0.02 ? kinds[h.faceIndex] : 0; }, lists);
}
/** The same marks and some more triangles of one kind. */
export function withMarks(s: Sup | undefined, P: Float32Array, pick: Uint8Array, kind: 1 | 2): Sup | undefined {
  const a = s ? marksOf(s) : { positions: new Float32Array(0), kinds: new Uint8Array(0) }, b = pickMarks(P, pick);
  if (!b.kinds.length) return s;
  const q = new Float32Array(a.positions.length + b.positions.length), mark = new Uint8Array(a.kinds.length + b.kinds.length).fill(kind);
  q.set(a.positions); q.set(b.positions, a.positions.length); mark.set(a.kinds);
  return { geo: register(q), mark };
}
/** A skin to paint marks on, with those that are there already. */
export function supSkin(p: ScenePart): { skin: Skin; mark: Uint8Array } {
  const s = p.sup;
  if (s && s.geo === p.geo) { const skin = skinOf(s).fork(), mark = new Uint8Array(skin.capacity); mark.set(s.mark); return { skin, mark }; }
  const skin = new Skin(p.geo).fork();
  return { skin, mark: s ? onto(s, skin)[0] : new Uint8Array(skin.capacity) };
}
/** Take one sort of paint off: that for supports, or that for seams. */
export function clearMarks(what: 'support' | 'seam' = 'support'): void {
  const gone = (k: number): boolean => (what === 'support' ? k === 1 || k === 2 : k > 2);
  const without = (q?: Sup): Sup | undefined => { if (!q?.mark.some(gone)) return q; const mark = q.mark.map((k) => (gone(k) ? 0 : k)); return mark.some((k) => k) ? { ...q, mark } : undefined; };
  const s = get(), all = s.objects.some((o) => s.selected.includes(o.id)) ? s.selected : s.objects.map((o) => o.id);
  if (s.objects.some((o) => all.includes(o.id) && o.parts.some((p) => p.sup?.mark.some(gone)))) edit(s.objects.map((o) => (all.includes(o.id) ? { ...o, parts: o.parts.map((p) => ({ ...p, sup: without(p.sup) })) } : o)));
}
