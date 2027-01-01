/** combine.ts: several objects become one, or one takes a bite out of another. */
import * as THREE from 'three';
import { addObject } from './actions';
import { basic, Basic, BASICS } from './basics';
import { bodyOf, busy, NewPart, rebuilt, solid } from './model';
import { movedSup, scaledSup } from './marks';
import { dropped, edit, get, SceneObject, set, toast } from './store';

const place = (o: SceneObject): THREE.Matrix4 => new THREE.Matrix4().compose(new THREE.Vector3(...o.pos), new THREE.Quaternion(...o.quat), new THREE.Vector3(1, 1, 1));
/** An object's parts as seen from another one. */
function partsIn(o: SceneObject, home: SceneObject): NewPart[] {
  const m = place(home).invert().multiply(place(o)), v = new THREE.Vector3();
  return o.parts.map((p) => {
    const b = bodyOf(o, p);
    if (o === home) return { ...b, id: p.id, name: p.name, slot: p.slot };
    const q = new Float32Array(b.positions.length);
    for (let i = 0; i < q.length; i += 3) v.fromArray(b.positions, i).applyMatrix4(m).toArray(q, i);
    return { positions: q, paint: b.paint, sup: p.sup && movedSup(scaledSup(p.sup, o.scale), (w) => w.applyMatrix4(m)), own: o.own || p.own ? { ...o.own, ...p.own } : undefined, id: p.id, name: o.parts.length > 1 ? `${o.name} ${p.name}` : o.name, slot: p.slot };
  });
}
const chosen = (): SceneObject[] => { const s = get(); return s.selected.map((id) => s.objects.find((o) => o.id === id)).filter((o): o is SceneObject => !!o); };
function finish(used: SceneObject[], home: SceneObject, parts: NewPart[], name = home.name): void {
  const s = get(), n = rebuilt(home, parts, { name }), o = s.autoDrop ? dropped(n) : n;
  edit(s.objects.filter((q) => q === home || !used.includes(q)).map((q) => (q === home ? o : q)), [home.id]);
}
/** Keep the parts and their filaments, but move them as one. */
export function group(): void {
  const all = chosen();
  if (all.length < 2) return;
  finish(all, all[0], all.flatMap((o) => partsIn(o, all[0])));
  toast(`${all.length} objects now move as one. “Split into objects” takes them apart again.`, 'good', 3600);
}
/** Melt the selected objects into one solid. With a single object, its parts are melted together. */
export async function join(): Promise<void> {
  const all = chosen();
  if (!all.length || get().busy !== null) return;
  const parts = all.flatMap((o) => partsIn(o, all[0])), [a, ...rest] = parts;
  if (!rest.length) { toast('Select two or more overlapping objects to join them.', 'info'); return; }
  try {
    // Every other part keeps its colour as paint on the finished solid.
    const slotPaint = (p: NewPart): Uint8Array | undefined => p.paint ?? (p.slot === a.slot ? undefined : new Uint8Array(p.positions.length / 9).fill(p.slot + 1));
    const r = await busy('Joining', () => solid({ op: 'join', base: a, tools: rest.map((p) => ({ positions: p.positions, paint: slotPaint(p) })) }));
    finish(all, all[0], [{ ...r.parts[0], id: a.id, name: a.name, slot: a.slot }]);
  } catch (e) { toast((e as Error).message, 'bad', 7000); }
}
/** Take the other selected objects out of `home`; they disappear, their hollow stays. */
export async function subtract(home: SceneObject): Promise<void> {
  const all = chosen(), tools = all.filter((o) => o !== home).flatMap((o) => partsIn(o, home));
  if (!tools.length || get().busy !== null) return;
  try {
    const parts = await busy('Cutting out', async () => {
      const out: NewPart[] = [];
      for (const p of partsIn(home, home)) { try { out.push({ ...(await solid({ op: 'cut', base: p, tools: tools.map((t) => ({ positions: t.positions })) })).parts[0], id: p.id, name: p.name, slot: p.slot }); } catch (e) { if (!/Nothing would be left/.test((e as Error).message)) throw e; } }
      return out;
    });
    if (!parts.length) { toast('Nothing would be left of the part.', 'bad'); return; }
    finish(all, home, parts);
  } catch (e) { toast((e as Error).message, 'bad', 7000); }
}

/** Put a simple solid on the plate; an empty plate goes straight to push/pull. */
export function addBasic(kind: Basic): void {
  const name = BASICS.find((b) => b[0] === kind)![1];
  addObject({ name, parts: [{ name, positions: basic(kind) }] });
  if (get().objects.length === 1) { set({ tool: 'face' }); toast('Pick a face, then drag it in or out.', 'info', 4200); }
}
