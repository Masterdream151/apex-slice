/** smooth.ts: the command that evens out a whole model. The brush lives in viewport/smoothtool.ts. */
import * as THREE from 'three';
import type { SmoothJob, SmoothReply } from '../engine/smooth.worker';
import { facetWidth } from '../engine/smooth';
import { bodyOf, busy, NewPart, rebuilt } from './model';
import { boxOfPart } from './parts';
import { boxOfObject, dropped, edit, geos, get, pickedPart, SceneObject, ScenePart, set, State, toast } from './store';

let worker: Worker | null = null, serial = 0;
const waiting = new Map<number, { ok: (r: SmoothReply) => void; no: (e: Error) => void; at: (f: number) => void }>();
async function run(job: SmoothJob, at: (f: number) => void): Promise<SmoothReply> {
  const { default: SmoothWorker } = await import('../engine/smooth.worker?worker&inline').catch(() => { throw new Error('The smoothing tool could not be loaded. Check your connection and try again.'); });
  if (!worker) {
    worker = new SmoothWorker();
    worker.onmessage = (e: MessageEvent<SmoothReply>) => { const r = e.data, w = waiting.get(r.id); if (r.f !== undefined) { w?.at(r.f); return; } waiting.delete(r.id); if (r.error) w?.no(new Error(r.error)); else w?.ok(r); };
    worker.onerror = (e) => { for (const w of waiting.values()) w.no(new Error(e.message || 'Smoothing stopped unexpectedly.')); waiting.clear(); worker?.terminate(); worker = null; };
  }
  const id = ++serial;
  return new Promise((ok, no) => { waiting.set(id, { ok, no, at }); worker!.postMessage({ id, job }); });
}

/** What gets smoothed: the picked piece, or everything that is selected. Letters stay as they are. */
export function smoothTargets(s: State): { o: SceneObject; parts: ScenePart[] }[] {
  const one = pickedPart(s);
  return one ? [{ o: one.o, parts: [one.p] }] : s.objects.filter((o) => s.selected.includes(o.id)).map((o) => ({ o, parts: o.parts.filter((p) => !p.hidden && !p.text) })).filter((q) => q.parts.length);
}
const across = (s: State): number => {
  const one = pickedPart(s), o = s.objects.find((q) => s.selected.includes(q.id)) ?? s.objects[0];
  return (one ? boxOfPart(one.o, one.p) : o ? boxOfObject(o) : new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(30, 30, 30))).getSize(new THREE.Vector3()).length();
};
const widths = new WeakMap<Float32Array, number>();
/** Bump widths for a light, a medium and a strong smoothing: by the size of the model and, when it is made of visible flat bits, by theirs. */
export function strengths(s: State): [number, number, number] {
  const size = across(s);
  let flat = 0;
  for (const { o, parts } of smoothTargets(s)) for (const p of parts) {
    const P = geos.get(p.geo)?.positions;
    if (!P) continue;
    if (!widths.has(P)) widths.set(P, facetWidth(P));
    flat = Math.max(flat, widths.get(P)! * Math.cbrt(Math.abs(o.scale[0] * o.scale[1] * o.scale[2])));
  }
  flat = Math.min(flat, size * 0.12);
  return ([[0.009, 0.5], [0.02, 1.15], [0.05, 2.2]] as const).map(([a, b]) => Math.max(0.2, Math.round(Math.max(size * a, flat * b) * 10) / 10)) as [number, number, number];
}
/** The width that goes: one of the three above, or the one that was typed in. */
export const bumpOf = (s: State): number => (s.smooth.level === null ? s.smooth.bump : strengths(s)[s.smooth.level]);
/** Radius of the brush; until one is chosen it goes by the size of the model, smaller on very detailed ones. */
export const brushSize = (s: State): number => s.smooth.size ?? Math.max(1, Math.min(10, Math.round(across(s) * (smoothTargets(s).some((q) => q.parts.some((p) => (geos.get(p.geo)?.tris ?? 0) > 4e5)) ? 0.09 : 0.14)) / 2));

export async function smoothModel(): Promise<void> {
  const s = get(), aim = smoothTargets(s), list = aim.map((q) => q.o), { keep } = s.smooth, bump = bumpOf(s);
  if (!list.length || s.busy !== null) return;
  const mine = (o: SceneObject, id: string): boolean => aim.some((q) => q.o === o && q.parts.some((p) => p.id === id)), total = aim.reduce((a, q) => a + q.parts.length, 0), phone = matchMedia('(pointer: coarse)').matches;
  let done = 0, before = 0, after = 0;
  try {
    await busy('Smoothing', async () => {
      const made = new Map<string, SceneObject>(), at = (f: number): void => { if (get().busy) set({ busy: `Smoothing, ${Math.round((100 * (done + f)) / total)} %` }); };
      for (const o of list) {
        const parts: NewPart[] = [], m = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(...o.quat))), still = Math.abs(o.quat[3]) > 0.9999999;
        for (const p of o.parts) {
          const b = bodyOf(o, p), base = { ...b, id: p.id, name: p.name, slot: p.slot };
          if (!mine(o, p.id)) { parts.push(base); continue; }
          const r = await run({ P: b.positions, paint: b.paint, turn: still ? undefined : m.elements.slice(), o: { bump, sharp: keep ? 40 : 180, floor: true, limit: phone ? 250000 : 600000 } }, at);
          parts.push({ ...base, positions: r.positions!, paint: r.paint, soft: 'fine' }); done++; before += b.positions.length / 9; after += r.positions!.length / 9;
        }
        const n = rebuilt(o, parts); made.set(o.id, s.autoDrop ? dropped(n) : n);
      }
      edit(get().objects.map((o) => made.get(o.id) ?? o));
    });
    toast(`Smoothed. Bumps up to about ${bump} mm are evened out.${after > before * 1.5 ? ` ${Math.round(after).toLocaleString()} triangles now.` : ''}`, 'good', 4500);
  } catch (e) { toast(e instanceof Error ? e.message : String(e), 'bad', 7000); }
}
