/**
 * model.ts: changes to the shape of a part, as opposed to where it stands.
 *
 * All modelling happens in the object's own space with its scale already applied, so 1 unit is
 * always 1 mm. Every finished step registers a new mesh; the old one stays for undo.
 */
import * as THREE from 'three';
import type { SolidJob, SolidResult } from '../engine/solid';
import type { SolidReply } from '../engine/solid.worker';
import { geos, register, Soft, uid } from './geometry';
import { skinOf } from './paint';
import type { TextConfig } from '../geometry/textBuilder';
import { moveText, scaleText, seatOf } from './textframe';
import { Bare, dropped, edit, get, SceneObject, ScenePart, set, Sup } from './store';
import { scaledSup } from './marks';

/* ------------------------------------------------------------------ */
/* Kernel                                                               */
/* ------------------------------------------------------------------ */
let worker: Worker | null = null, serial = 0;
const waiting = new Map<number, { ok: (r: SolidResult) => void; no: (e: Error) => void }>();
/** Run one modelling step in the background. */
/** The kernel is large, so it is fetched with the first step that needs it. */
const kernel = (): Promise<{ default: new () => Worker }> => import('../engine/solid.worker?worker&inline');
export async function solid(job: SolidJob): Promise<SolidResult> {
  const { default: SolidWorker } = await kernel().catch(() => { throw new Error('The modelling tools could not be loaded. Check your connection and try again.'); });
  if (!worker) {
    worker = new SolidWorker();
    worker.onmessage = (e: MessageEvent<SolidReply>) => { const w = waiting.get(e.data.id); waiting.delete(e.data.id); if (e.data.result) w?.ok(e.data.result); else w?.no(new Error(e.data.error)); };
    worker.onerror = (e) => { for (const w of waiting.values()) w.no(new Error(e.message || 'The modelling step stopped unexpectedly.')); waiting.clear(); worker?.terminate(); worker = null; };
  }
  const id = ++serial;
  return new Promise((ok, no) => { waiting.set(id, { ok, no }); worker!.postMessage({ id, job }); });
}
/** Same, with a "working" mark in the interface for anything that takes a moment. `busy` is '' until then and null when idle. */
export async function busy<T>(label: string, f: () => Promise<T>): Promise<T> {
  set({ busy: '' });
  const t = setTimeout(() => set({ busy: label }), 180);
  try { return await f(); } finally { clearTimeout(t); set({ busy: null }); }
}
let line: Promise<unknown> = Promise.resolve();
/** Commands from the panels run one after the other, so quick clicks on "+" add up. */
export const inTurn = (f: () => Promise<unknown>): void => { line = line.then(f, f); };

/* ------------------------------------------------------------------ */
/* Meshes in object space                                               */
/* ------------------------------------------------------------------ */
export interface Body { positions: Float32Array; paint?: Uint8Array; /** marks in the same space; left out = as the part had them */ sup?: Sup }
const scaled = new WeakMap<Float32Array, { key: string; positions: Float32Array }>();
/** A part's triangles in millimetres: brush cuts and object scale applied. */
export function bodyOf(o: SceneObject, p: ScenePart): Body {
  const src = p.cuts ? skinOf(p).soup() : geos.get(p.geo)!.positions, [x, y, z] = o.scale;
  if (x === 1 && y === 1 && z === 1) return { positions: src, paint: p.paint };
  const key = o.scale.join(), old = scaled.get(src);
  if (old?.key === key) return { positions: old.positions, paint: p.paint };
  const q = new Float32Array(src.length), turn = x * y * z < 0; // mirroring turns triangles inside out; swap two corners
  for (let i = 0; i < src.length; i += 9) for (let k = 0; k < 3; k++) { const to = i + (turn && k ? 3 - k : k) * 3; q[to] = src[i + k * 3] * x; q[to + 1] = src[i + k * 3 + 1] * y; q[to + 2] = src[i + k * 3 + 2] * z; }
  scaled.set(src, { key, positions: q });
  return { positions: q, paint: p.paint };
}

export interface NewPart extends Body { id?: string; name: string; slot: number; own?: ScenePart['own']; /** how it is shaded; left out = as before if the shape is the same */ soft?: Soft }
/** Is the text cut into this part still what it was cut from? Paint added later belongs to the finished surface. */
export const fresh = (p: ScenePart): boolean => !!p.bare && !p.cuts && p.paint === p.bare.with;
export const bareBody = (o: SceneObject, p: ScenePart, b: Bare): Body => bodyOf(o, { ...p, geo: b.geo, paint: b.paint, cuts: b.cuts });
/**
 * Which texts survive a change of shape. Raised text is a body of its own and follows the surface
 * it sits on; text cut into a surface stays editable as long as that surface was left alone.
 */
function carry(o: SceneObject, parts: NewPart[]): { parts: NewPart[]; texts: TextConfig[]; bare: Map<string, Body>; own: Map<string, string> } {
  const texts: TextConfig[] = [], bare = new Map<string, Body>(), own = new Map<string, string>(), out = parts.slice();
  for (const t of o.texts ?? []) {
    let c = scaleText(t, o.scale);
    const old = o.parts.find((p) => p.id === c.hostMeshId), host = out.find((p) => p.id === c.hostMeshId), was = o.parts.find((p) => p.text === c.id), k = was ? out.findIndex((p) => p.id === was.id) : -1;
    if (!old || !host) continue;
    const body = bodyOf(o, old), same = host.positions === body.positions && host.paint === body.paint, mine = k >= 0 && out[k].positions === bodyOf(o, was!).positions;
    if (c.mode === 'emboss' && mine) {
      if (!same) { const d = seatOf(host.positions, c); if (d) { const n = c.surfaceNormal, by: [number, number, number] = [n[0] * d, n[1] * d, n[2] * d]; out[k] = { ...out[k], positions: out[k].positions.map((x, i) => x + by[i % 3]) }; c = moveText(c, by); } }
      own.set(was!.id, c.id); texts.push(c);
    } else if (c.mode !== 'emboss' && same && fresh(old) && (c.mode !== 'inlay' || mine) && !c.baked) {
      if (!bare.has(old.id)) bare.set(old.id, bareBody(o, old, old.bare!));
      if (was) own.set(was.id, c.id);
      texts.push(c);
    } else if (k < 0) { const d = seatOf(host.positions, c), n = c.surfaceNormal; texts.push({ ...moveText(c, [n[0] * d, n[1] * d, n[2] * d]), baked: true }); }
  }
  return { parts: out, texts, bare, own };
}
/** Build an object from finished bodies: centred on itself, standing where the old one stood. */
export function rebuilt(o: SceneObject, parts: NewPart[], place: Partial<SceneObject> = {}): SceneObject {
  const kept = carry(o, parts), b = new THREE.Box3(), v = new THREE.Vector3();
  parts = kept.parts;
  for (const p of parts) for (let i = 0; i < p.positions.length; i += 3) b.expandByPoint(v.set(p.positions[i], p.positions[i + 1], p.positions[i + 2]));
  const m = b.getCenter(new THREE.Vector3()), still = m.length() < 1e-5;
  const made = parts.map((p) => {
    let q = p.positions;
    if (!still) { q = new Float32Array(p.positions.length); for (let i = 0; i < q.length; i += 3) { q[i] = p.positions[i] - m.x; q[i + 1] = p.positions[i + 1] - m.y; q[i + 2] = p.positions[i + 2] - m.z; } }
    const bare = p.id ? kept.bare.get(p.id) : undefined, was = o.parts.find((w) => w.id === p.id), by = still ? [0, 0, 0] : [-m.x, -m.y, -m.z];
    const sup = p.sup ? scaledSup(p.sup, [1, 1, 1], by) : was?.sup && scaledSup(was.sup, o.scale, by);
    const soft = p.soft ?? (was && p.positions === bodyOf(o, was).positions ? geos.get(was.geo)?.soft : undefined);
    return { id: p.id ?? uid('p'), name: p.name, geo: register(q, undefined, soft), slot: p.slot, paint: p.paint, text: kept.own.get(p.id ?? ''), hidden: was?.hidden, words: was?.words, sup, own: p.own ?? was?.own, bare: bare && { geo: register(bare.positions.map((x, i) => x - [m.x, m.y, m.z][i % 3])), paint: bare.paint, with: p.paint } };
  });
  const base = { ...o, ...place }, shift = still ? new THREE.Vector3() : m.clone().applyQuaternion(new THREE.Quaternion(...base.quat));
  return { ...base, sample: undefined, scale: [1, 1, 1], parts: made, texts: kept.texts.length ? kept.texts.map((c) => moveText(c, [-m.x, -m.y, -m.z])) : undefined, pos: [base.pos[0] + shift.x, base.pos[1] + shift.y, base.pos[2] + shift.z] };
}
/** Replace all parts of an object. */
export function commitObject(objId: string, parts: NewPart[]): { o: SceneObject; lift: number } | null {
  const s = get(), o = s.objects.find((q) => q.id === objId);
  if (!o || !parts.length) return null;
  const n = rebuilt(o, parts), m = s.autoDrop ? dropped(n) : n;
  edit(s.objects.map((q) => (q.id === objId ? m : q)));
  return { o: m, lift: m.pos[2] - n.pos[2] };
}
/** Replace one part of an object (other parts are carried over, with the scale applied). `lift` is how far "keep on bed" raised or lowered it. */
export function commitPart(objId: string, partId: string, body: Body, extra: NewPart[] = [], soft?: Soft): { o: SceneObject; lift: number } | null {
  const s = get(), o = s.objects.find((q) => q.id === objId);
  if (!o) return null;
  return commitObject(objId, [...o.parts.map((p) => ({ ...(p.id === partId ? body : bodyOf(o, p)), id: p.id, name: p.name, slot: p.slot, soft: p.id === partId ? soft : undefined })), ...extra]);
}
