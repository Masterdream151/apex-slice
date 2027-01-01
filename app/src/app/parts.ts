/**
 * parts.ts: working on one piece of an object.
 *
 * A 3MF often holds several pieces, each with its own name and filament. They share the object's
 * position, so moving, turning or resizing a single piece is baked into its mesh.
 */
import * as THREE from 'three';
import { bounds, geos, uid } from './geometry';
import { bodyOf, commitObject, commitPart, NewPart } from './model';
import { edit, get, matrixOf, pickedPart, SceneObject, ScenePart, set, State, Sup, toast } from './store';
import { movedSup, scaledSup } from './marks';
import { Own, OWN_KEYS } from '../engine/regions';
import { live, openText, removeText } from './text';

const frame = (o: SceneObject): THREE.Matrix4 => matrixOf({ ...o, scale: [1, 1, 1] });
export const boxOfPart = (o: SceneObject, p: ScenePart): THREE.Box3 => bounds([p.geo], matrixOf(o));
/** Filaments a piece uses, its own first. Several only when it is painted. */
export function slotsOf(p: ScenePart): number[] {
  if (!p.paint) return [p.slot];
  const has = new Set<number>();
  for (const v of p.paint) has.add(v ? v - 1 : p.slot);
  return [...has].sort((a, b) => Number(b === p.slot) - Number(a === p.slot) || a - b);
}

/** Select a whole object, or one piece of it. */
export function pick(objId: string, partId: string | null = null): void { set({ selected: [objId], part: partId }); }

function moved(positions: Float32Array, m: THREE.Matrix4): Float32Array {
  const e = m.elements, q = new Float32Array(positions.length), turn = m.determinant() < 0; // mirroring turns triangles inside out
  for (let i = 0; i < q.length; i += 9) for (let k = 0; k < 3; k++) {
    const f = i + k * 3, t = i + (turn && k ? 3 - k : k) * 3, x = positions[f], y = positions[f + 1], z = positions[f + 2];
    q[t] = e[0] * x + e[4] * y + e[8] * z + e[12]; q[t + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; q[t + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return q;
}
const supBy = (o: SceneObject, p: ScenePart, l: THREE.Matrix4): Sup | undefined => p.sup && movedSup(scaledSup(p.sup, o.scale), (v) => v.applyMatrix4(l), l.determinant() < 0);
/** Apply a change given in bed space to one piece only. */
export function transformPart(o: SceneObject, p: ScenePart, d: THREE.Matrix4): void {
  const w = frame(o), l = w.clone().invert().multiply(d).multiply(w), b = bodyOf(o, p);
  commitPart(o.id, p.id, { positions: moved(b.positions, l), paint: b.paint, sup: supBy(o, p, l) });
}
/** The same about the middle of the piece. */
function aboutMiddle(o: SceneObject, p: ScenePart, m: THREE.Matrix4): void {
  const c = boxOfPart(o, p).getCenter(new THREE.Vector3());
  transformPart(o, p, new THREE.Matrix4().makeTranslation(c).multiply(m).multiply(new THREE.Matrix4().makeTranslation(c.clone().negate())));
}
export const movePart = (o: SceneObject, p: ScenePart, by: THREE.Vector3): void => transformPart(o, p, new THREE.Matrix4().makeTranslation(by));
export function turnPart(o: SceneObject, p: ScenePart, axis: 0 | 1 | 2, deg: number): void {
  aboutMiddle(o, p, new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(...[0, 1, 2].map((k) => Number(k === axis)) as [number, number, number]), THREE.MathUtils.degToRad(deg)));
}
/** Factors along the object's own axes. */
export function scalePart(o: SceneObject, p: ScenePart, k: [number, number, number]): void {
  const r = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(...o.quat));
  aboutMiddle(o, p, r.clone().multiply(new THREE.Matrix4().makeScale(...k)).multiply(r.clone().invert()));
}
export function mirrorPart(o: SceneObject, p: ScenePart, axis: 0 | 1 | 2): void {
  aboutMiddle(o, p, new THREE.Matrix4().makeScale(axis === 0 ? -1 : 1, axis === 1 ? -1 : 1, axis === 2 ? -1 : 1));
}

const put = (o: SceneObject, p: ScenePart, d: Partial<ScenePart>): SceneObject => ({ ...o, parts: o.parts.map((q) => (q.id === p.id ? { ...q, ...d } : q)) });
const swap = (o: SceneObject): void => edit(get().objects.map((q) => (q.id === o.id ? o : q)));

export function rename(o: SceneObject, p: ScenePart | null, name: string): void {
  const n = name.trim().slice(0, 80);
  if (!n || n === (p ?? o).name) return;
  swap(p ? put(o, p, { name: n }) : { ...o, name: n });
}
/** Settings an object or a piece starts from, before its own are applied. */
export const baseOf = (s: Pick<State, 'process'>, o: SceneObject, p: ScenePart | null): Required<Own> => { const all = { ...s.process, ...(p ? o.own : undefined) }; return Object.fromEntries(OWN_KEYS.map((k) => [k, all[k]])) as Required<Own>; };
/** Give an object or one piece print settings of its own. A value of undefined goes back to what it is based on. */
export function setOwn(o: SceneObject, p: ScenePart | null, d: Partial<Own>): void {
  const q = { ...(p ?? o).own, ...d }, own = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as Own, n = Object.keys(own).length ? own : undefined;
  swap(p ? put(o, p, { own: n }) : { ...o, own: n });
}
/** Take a piece off the print, or put it back. */
export function toggleHidden(o: SceneObject, p: ScenePart): void {
  const n = put(o, p, { hidden: !p.hidden });
  swap(n);
}
/** Give everything on one piece that is filament `from` the filament `to`. */
export function recolor(o: SceneObject, p: ScenePart, from: number, to: number): void {
  if (from === to) return;
  if (!p.paint) { swap(put(o, p, { slot: to })); return; }
  const slot = p.slot === from ? to : p.slot;
  const paint = p.paint.map((v) => { const e = v ? v - 1 : p.slot, n = e === from ? to : e; return n === slot ? 0 : n + 1; });
  const any = paint.some((v) => v);
  swap(put(o, p, { slot, paint: any ? paint : undefined, cuts: any ? p.cuts : undefined }));
}
const bodies = (o: SceneObject): NewPart[] => o.parts.map((p) => ({ ...bodyOf(o, p), id: p.id, name: p.name, slot: p.slot }));

export async function removePart(o: SceneObject, p: ScenePart): Promise<void> {
  const t = p.text ? o.texts?.find((c) => c.id === p.text) : undefined;
  if (t && live(o, t)) { const { tool } = get(); set({ part: null }); openText(o, t, { from: 'edit' }); await removeText(); set({ tool }); return; } // closes the pocket of an inlay as well
  const left = bodies(o).filter((q) => q.id !== p.id);
  if (!left.length) return;
  commitObject(o.id, left);
  set({ part: null });
  toast(`Deleted ${p.name}. Undo brings it back.`, 'info', 3200);
}
export function clonePart(o: SceneObject, p: ScenePart, n = 1): void {
  const w = frame(o), b = bodyOf(o, p), s = boxOfPart(o, p).getSize(new THREE.Vector3()), made: NewPart[] = [];
  for (let k = 1; k <= n; k++) {
    const l = w.clone().invert().multiply(new THREE.Matrix4().makeTranslation((s.x + 2) * k, 0, 0)).multiply(w);
    made.push({ positions: moved(b.positions, l), paint: b.paint, sup: supBy(o, p, l), own: p.own, id: uid('p'), name: `${p.name} copy${n > 1 ? ` ${k}` : ''}`, slot: p.slot });
  }
  commitObject(o.id, [...bodies(o), ...made]);
  set({ part: made[made.length - 1].id! });
}
/** The one piece being worked on, if any, for commands that otherwise act on whole objects. */
export const current = (): { o: SceneObject; p: ScenePart } | null => pickedPart(get());
export const trisOf = (list: ScenePart[]): number => list.reduce((a, p) => a + geos.get(p.geo)!.tris, 0);
