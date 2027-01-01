/** hollow.ts: the Hollow tool's commands: hollow out, change it later, make it solid again. */
import * as THREE from 'three';
import { cornerRadius } from '../engine/hollow';
import type { V3 } from '../engine/solid';
import { addObject } from './actions';
import { withMarks, scaledSup } from './marks';
import { Body, bodyOf, busy, NewPart, rebuilt, solid } from './model';
import { dropped, edit, Full, fullOf, get, Hollow, pickedPart, SceneObject, ScenePart, set, State, Sup, toast } from './store';

/** What the tool works on: the selected object, and the pieces of it that get hollow. */
export function targetOf(s: Pick<State, 'objects' | 'selected' | 'part' | 'hollow'>): { o: SceneObject; parts: ScenePart[] } | null {
  const o = s.objects.find((q) => q.id === s.selected[0]) ?? (s.objects.length === 1 ? s.objects[0] : undefined);
  if (!o) return null;
  if (s.hollow.scope === 'part' && o.parts.length > 1) { const one = pickedPart(s); return { o, parts: one ? [one.p] : [] }; }
  return { o, parts: o.parts.filter((p) => !p.hidden && !p.text) };
}
type Triple = [number, number, number];
const times = (a: Triple, b: Triple): Triple => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
/** A part before it was made hollow, if it is, else as it stands. Scale applied. */
function source(o: SceneObject, p: ScenePart): Body & { sup?: Sup } {
  const f = fullOf(p);
  if (!f) return { ...bodyOf(o, p), sup: p.sup && scaledSup(p.sup, o.scale) };
  const k = { ...o, scale: times(f.scale, o.scale) };
  return { ...bodyOf(k, { ...p, geo: f.geo, paint: f.paint, cuts: f.cuts }), sup: p.sup === f.supAfter ? f.sup && scaledSup(f.sup, k.scale) : p.sup && scaledSup(p.sup, o.scale) };
}
const others = (o: SceneObject): SceneObject[] => get().objects.filter((q) => q.plugOf !== o.id || q.id === o.id);
const row = (o: SceneObject, p: ScenePart): NewPart => ({ ...bodyOf(o, p), id: p.id, name: p.name, slot: p.slot });

/** A piece that was hollow before and was only carried along: it can still be changed later. */
function still(o: SceneObject, q: ScenePart): ScenePart {
  const p = o.parts.find((w) => w.id === q.id), f = p && fullOf(p);
  return p && f ? { ...q, full: { ...f, scale: times(f.scale, o.scale), of: q.geo, paintAfter: q.paint, supAfter: p.sup === f.supAfter ? q.sup : undefined } } : q;
}

export async function hollowOut(): Promise<void> {
  const s = get(), t = targetOf(s), h = s.hollow;
  if (!t || s.busy !== null) return;
  if (!t.parts.length) { toast('Tap the piece you want to hollow out first.', 'info', 3500); return; }
  const { o, parts } = t, whole = h.scope === 'all' || o.parts.length < 2, from = new Map(parts.map((p) => [p.id, source(o, p)]));
  const spots = h.spots.filter((q) => q.o === o.id).map((q) => ({ p: times(q.at, o.scale), n: q.out })), tapped = h.holes && h.where === 'tap';
  if (tapped && !spots.length) { toast('Tap the model where the drain holes should go, or let them go to the lowest spot.', 'info', 4500); return; }
  const up = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...o.quat).invert());
  const extra = whole ? o.parts.filter((p) => !p.hidden && p.text) : []; // raised letters belong to the outside, but stay as they are
  try {
    const r = await busy('Hollowing out', () => solid({ op: 'hollow', bodies: [...parts.map((p) => { const b = from.get(p.id)!; return { positions: b.positions, paint: b.paint }; }), ...extra.map((p) => ({ ...bodyOf(o, p), keep: true }))], wall: h.wall, up: up.toArray() as V3, drain: h.holes ? { dia: h.dia, shape: h.shape, count: h.count, at: tapped ? spots : undefined } : undefined }));
    if (!get().objects.includes(o)) return; // something else happened meanwhile
    const made = new Map<string, NewPart | null>();
    parts.forEach((p, i) => { const b = r.parts[i], sup = from.get(p.id)!.sup; made.set(p.id, b.positions.length ? { positions: b.positions, paint: b.paint, id: p.id, name: p.name, slot: p.slot, sup: h.clear ? withMarks(sup, b.positions, r.inner![i], 2) : sup } : null); });
    const lost = [...made.values()].filter((v) => !v).length, list = o.parts.flatMap((p) => { const m = made.get(p.id); return m === undefined ? [row(o, p)] : m ? [m] : []; });
    if (!list.length) { toast('Nothing would be left of the part.', 'bad'); return; }
    const n = rebuilt({ ...o, parts: o.parts.map((p) => (made.get(p.id) ? { ...p, sup: undefined } : p)) }, list);
    const done: SceneObject = { ...n, parts: n.parts.map((q) => {
      const p = parts.find((w) => w.id === q.id);
      if (!p) return still(o, q);
      const f = fullOf(p), full: Full = { ...(f ? { geo: f.geo, paint: f.paint, cuts: f.cuts, sup: p.sup === f.supAfter ? f.sup : undefined, scale: times(f.scale, o.scale) } : { geo: p.geo, paint: p.paint, cuts: p.cuts, sup: p.sup, scale: o.scale }), wall: h.wall, of: q.geo, paintAfter: q.paint, supAfter: q.sup };
      return { ...q, full };
    }) };
    edit(others(o).map((q) => (q.id === o.id ? (s.autoDrop ? dropped(done) : done) : q)));
    // The scale is part of the mesh now.
    if (o.scale.some((v) => v !== 1)) set((q) => ({ hollow: { ...q.hollow, spots: q.hollow.spots.map((w) => (w.o === o.id ? { ...w, at: times(w.at, o.scale) } : w)) } }));
    const i = r.hollow!, name = parts.length === 1 && o.parts.length > 1 ? parts[0].name : o.name;
    if (h.holes && h.plugs && i.holes.length) { addObject({ name: 'Drain plugs', parts: i.holes.map((q, k) => ({ name: `Plug ${k + 1}`, positions: plug(h, Math.max(0.8, q.deep), k), slot: parts[0].slot })) }, { select: false }); set((q) => ({ past: q.past.slice(0, -1), objects: q.objects.map((w, k) => (k === q.objects.length - 1 ? { ...w, plugOf: o.id } : w)) })); }
    const cm = (v: number): string => (v / 1000).toFixed(v < 10000 ? 2 : 1);
    toast(`${name} is hollow: ${cm(i.before)} → ${cm(i.after)} cm³.${h.holes && i.holes.length ? ` ${i.holes.length} drain ${i.holes.length > 1 ? 'holes' : 'hole'}.` : ''}`, 'good', 5000);
    if (i.missed) toast(`${i.missed} of the holes you placed ${i.missed > 1 ? 'do' : 'does'} not lead into the hollow and ${i.missed > 1 ? 'were' : 'was'} left out. Put ${i.missed > 1 ? 'them' : 'it'} where the part is thicker.`, 'warn', 8000);
    if (h.holes && i.closed) toast(`${i.closed} of ${i.spaces} separate hollows ${i.closed > 1 ? 'have' : 'has'} no drain hole.`, 'warn', 8000);
    if (lost) toast(`${lost} ${lost > 1 ? 'pieces were' : 'piece was'} completely inside the hollow and ${lost > 1 ? 'are' : 'is'} gone.`, 'warn', 7000);
  } catch (e) { toast((e as Error).message, 'bad', 8000); }
}

export function makeSolid(): void {
  const t = targetOf(get());
  if (!t) return;
  const { o } = t, back = new Map(t.parts.filter((p) => fullOf(p)).map((p) => [p.id, source(o, p)]));
  if (!back.size) return;
  const n = rebuilt({ ...o, parts: o.parts.map((p) => (back.has(p.id) ? { ...p, sup: undefined } : p)) }, o.parts.map((p) => (back.has(p.id) ? { ...back.get(p.id)!, id: p.id, name: p.name, slot: p.slot } : row(o, p))));
  // Pieces that stay hollow can still be changed.
  const kept = { ...n, parts: n.parts.map((q) => (back.has(q.id) ? q : still(o, q))) };
  edit(others(o).map((q) => (q.id === o.id ? kept : q)));
  toast('Solid again.', 'good', 2400);
}

/** A stopper that fits a drain hole with a little play. They stand in a row. */
function plug(h: Hollow, tall: number, k: number): Float32Array {
  const n = { round: 48, hex: 6, square: 4 }[h.shape], R = cornerRadius(Math.max(0.4, h.dia - h.gap * 2), h.shape), x0 = k * (h.dia + 4), out: number[] = [], p = (i: number, z: number): number[] => { const a = ((i + (h.shape === 'square' ? 0.5 : 0)) * 2 * Math.PI) / n; return [x0 + R * Math.cos(a), R * Math.sin(a), z]; };
  for (let i = 0; i < n; i++) out.push(...[x0, 0, 0], ...p(i + 1, 0), ...p(i, 0), ...[x0, 0, tall], ...p(i, tall), ...p(i + 1, tall), ...p(i, 0), ...p(i + 1, 0), ...p(i + 1, tall), ...p(i, 0), ...p(i + 1, tall), ...p(i, tall));
  return new Float32Array(out);
}
