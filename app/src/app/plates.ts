/**
 * plates.ts: several plates in one project.
 *
 * The plate you see lives in `objects` and `events`, like before. The others wait in `plates`,
 * each with its own steps to go back to; the entry of the plate in view is only a placeholder.
 */
import { uid } from './geometry';
import { boxOfObject, get, Plate, SceneObject, set, State, toast, typing } from './store';
import { pack } from './actions';

const fresh = (): Plate => ({ id: uid('b'), objects: [], events: [], heights: null, past: [], future: [] });
const stored = (s: State): Plate[] => s.plates.map((p, i) => (i === s.plate ? { ...p, objects: s.objects, events: s.events, heights: s.heights, past: s.past, future: s.future } : p));
const shown = (list: Plate[], i: number): Partial<State> => ({
  plates: list, plate: i, objects: list[i].objects, events: list[i].events, heights: list[i].heights ?? null, past: list[i].past, future: list[i].future,
  selected: [], part: null, result: null, stale: true, mode: 'prepare', tool: 'move', playing: false, menu: false,
});
const ready = (): boolean => { typing.settle?.(); if (get().job) { toast('Wait until slicing is done, or cancel it, then change the plate.', 'info', 3000); return false; } return true; };

export function goPlate(i: number): void { const s = get(); if (i !== s.plate && s.plates[i] && ready()) set(shown(stored(get()), i)); }
export function addPlate(): boolean { if (!ready()) return false; const l = [...stored(get()), fresh()]; set(shown(l, l.length - 1)); return true; }
export function removePlate(): void {
  const s = get();
  if (s.plates.length < 2 || !ready()) return;
  const l = stored(get()).filter((_, i) => i !== s.plate);
  set(shown(l, Math.min(s.plate, l.length - 1)));
}
/** Move what is selected to another plate; `to` past the end makes a new one. */
export function sendToPlate(to: number): void {
  const s = get(), go = s.objects.filter((o) => s.selected.includes(o.id));
  if (!go.length || to === s.plate || !ready()) return;
  const l = stored(get()), goal = l[to] ?? fresh(), from = l[s.plate], put = goal.objects.slice();
  let full = false;
  for (const o of go) { const q = pack([...put, o], o.id); full ||= !q; put.push(q && put.length ? { ...o, pos: [q[0], q[1], o.pos[2]] } : o); }
  // Going back would bring the objects back here while they also stand there, so both plates start a new history.
  const next = l.map((p, i) => (i === s.plate ? { ...from, objects: from.objects.filter((o) => !go.includes(o)), past: [], future: [] } : i === to ? { ...goal, objects: put, past: [], future: [] } : p));
  if (!l[to]) next.push({ ...goal, objects: put });
  set(shown(next, s.plate));
  toast(`Moved ${go.length > 1 ? `${go.length} objects` : go[0].name} to plate ${Math.min(to, next.length - 1) + 1}.${full ? ' There was no free spot for everything: arrange that plate.' : ''}`, full ? 'warn' : 'good', 4000);
}
/** Everything in the project, plate by plate. */
export const allPlates = (s: State = get()): Plate[] => stored(s);
/** Where plate i stands when all of them are laid out side by side in one file, the way Bambu Studio and OrcaSlicer do it. */
export function plateShift(i: number, n: number, bedX: number, bedY: number): [number, number] {
  const cols = Math.ceil(Math.sqrt(n));
  return [(i % cols) * bedX * 1.2, -Math.floor(i / cols) * bedY * 1.2];
}
export const sizeOfPlate = (l: SceneObject[]): string => { let h = 0; for (const o of l) h = Math.max(h, boxOfObject(o).max.z); return `${l.length} ${l.length === 1 ? 'object' : 'objects'}${l.length ? `, ${h.toFixed(0)} mm tall` : ''}`; };
