/** User-level commands shared by buttons, shortcuts and drag-and-drop. */
import * as THREE from 'three';
import { clock, filamentTotals } from '../engine/pipeline';
import { Filament, FILAMENTS, mergePrinter, mergeProfile, Printer, Process, PROCESSES } from '../engine/settings';
import { parseOBJ } from '../io/obj';
import { parseSTL } from '../io/stl';
import { parseSTEP } from '../io/step';
import { parse3MF, projectOf } from '../io/threemf';
import { ImportedObject } from '../io/types';
import { OutObject, write3MF, writeSTL } from '../io/write';
import { loadSample, SampleId } from '../samples';
import { arrange } from './arrange';
import { flowTiles, PrintTest, retractTower, tempTower, TestKind } from './calib';
import { centre, footprint, geos, register, shells, uid } from './geometry';
import type { TextConfig } from '../geometry/textBuilder';
import { bodyOf, busy, solid } from './model';
import { onto } from './marks';
import { keepSkin, skinOf } from './paint';
import { clonePart, current, mirrorPart, removePart } from './parts';
import { axis, moveText, scaleText } from './textframe';
import { savedText, saveFile } from './save';
import { addPlate, allPlates, goPlate, plateShift } from './plates';
import { hooks, openGcode } from './slicer';
import { twin } from './text';
import { boxOfObject, dropped, edit, editSelected, shownParts, fitSlots, get, matrixOf, patchFilament, patchPrinter, persistable, restore, SceneObject, ScenePart, set, Sup, toast, transformSelected, typing, goodHeights, type State } from './store';

/** Turn an imported mesh into a plate object, centred on the bed and resting at Z = 0. */
export function addObject(src: ImportedObject, opts: { sample?: string; select?: boolean; test?: PrintTest } = {}): SceneObject {
  const { size, mid } = centre(src);
  const { printer, objects } = get();
  const slots = Math.max(1, printer.slots);
  const drop = get().autoDrop;
  let o: SceneObject = {
    id: uid('o'), name: src.name, sample: opts.sample, test: opts.test,
    own: src.own,
    parts: src.parts.map((p) => { const geo = register(p.positions); return { id: uid('p'), name: p.name, geo, slot: Math.min(p.slot ?? 0, slots - 1), paint: p.paint, sup: p.marks && { geo, mark: p.marks }, own: p.own, words: p.words }; }),
    pos: [printer.bedX / 2, printer.bedY / 2, drop || opts.sample ? size.z / 2 : mid.z], quat: [0, 0, 0, 1], scale: [1, 1, 1],
  };
  if (drop) o = dropped(o);
  const tris = o.parts.reduce((a, p) => a + geos.get(p.geo)!.tris, 0);
  if (!tris) throw new Error('The file contains no triangles.');
  if (Math.max(size.x, size.y, size.z) < 1.5) toast(`${o.name} is only ${Math.max(size.x, size.y, size.z).toFixed(2)} mm across. If it was drawn in inches or metres, use Scale → Unit.`, 'warn', 8000);
  // Put newcomers beside what is already there.
  if (objects.length) {
    const all = [...objects, o];
    const r = pack(all, o.id);
    if (r) o = { ...o, pos: [r[0], r[1], o.pos[2]] }; // a new object: sizes are remembered per object
  }
  edit([...objects, o], opts.select === false ? get().selected : [o.id]);
  if (get().mode === 'preview') set({ mode: 'prepare' });
  return o;
}
/** Find a free spot for one object without moving the others. */
export function pack(all: SceneObject[], id: string): [number, number] | null {
  const { printer, clearance } = get();
  const o = all.find((q) => q.id === id)!, b = boxOfObject(o), w = b.max.x - b.min.x, d = b.max.y - b.min.y;
  const others = all.filter((q) => q.id !== id).map(boxOfObject);
  const ox = o.pos[0] - (b.min.x + b.max.x) / 2, oy = o.pos[1] - (b.min.y + b.max.y) / 2;
  let best: [number, number] | null = null, bd = Infinity;
  for (let x = w / 2 + 2; x <= printer.bedX - w / 2 - 2; x += 5) for (let y = d / 2 + 2; y <= printer.bedY - d / 2 - 2; y += 5) {
    const dist = Math.hypot(x - printer.bedX / 2, y - printer.bedY / 2);
    if (dist >= bd) continue;
    if (others.every((q) => x + w / 2 + clearance <= q.min.x || x - w / 2 - clearance >= q.max.x || y + d / 2 + clearance <= q.min.y || y - d / 2 - clearance >= q.max.y)) { bd = dist; best = [x + ox, y + oy]; }
  }
  return best;
}

export async function addSample(id: SampleId, replace = false): Promise<void> {
  const src = await loadSample(id);
  if (replace) set({ objects: [], selected: [] });
  addObject({ name: src.name, parts: src.parts.map((p) => ({ ...p })) }, { sample: id, select: !replace });
}

/** Put a calibration print on the plate. */
export async function addTest(kind: TestKind): Promise<void> {
  if (get().printer.handoff && kind !== 'flow') { toast(`This test changes the printer while it prints, and the ${get().printer.name} gets its G-code from ${get().printer.handoff}. Use the calibration tests in there for this one.`, 'warn', 9000); return; }
  const s = get(), f = s.filaments[0], m = kind === 'temp' ? tempTower(f.temp) : kind === 'retract' ? retractTower(s.printer.retractLength) : flowTiles();
  if (s.objects.length && s.objects.every((o) => o.sample === 'benchy') && s.objects.length === 1) set({ objects: [], selected: [] });
  const parts = await busy('Making the test', async () => { const out = []; for (const p of m.parts) out.push({ name: p.name, own: p.own, positions: (await solid({ op: 'join', base: { positions: p.solids[0] }, tools: p.solids.slice(1).map((positions) => ({ positions })) })).parts[0].positions }); return out; });
  addObject({ name: m.name, parts }, { test: m.test });
  const more = get().objects.length > 1;
  toast(`${kind === 'temp' ? `The tower prints hottest at the bottom, 5 °C cooler with every step, in ${f.name}.` : kind === 'retract' ? 'Retraction grows with every step up.' : 'Each tile gets a little more plastic than the one before.'} Slice, print, then click it here and pick the best number.${more && kind !== 'flow' ? ' Everything else on this plate would change along with it, so print it alone.' : ''}`, more && kind !== 'flow' ? 'warn' : 'good', 11000);
}
/** The best step of a test becomes the setting. */
export function applyTest(o: SceneObject, v: number): void {
  const s = get(), slot = Math.min(o.parts[0].slot, s.filaments.length - 1), f = s.filaments[slot];
  if (o.test?.kind === 'temp') { patchFilament(slot, { temp: v, tempFirst: Math.max(v, Math.min(f.tempFirst, v + 5)) }); toast(`${f.name} now prints at ${v} °C.`, 'good'); }
  else if (o.test?.kind === 'retract') { patchPrinter({ retractLength: v }); toast(`Retraction is now ${v} mm.`, 'good'); }
  else if (o.test) { const flow = Math.round(f.flow * v * 10) / 1000; patchFilament(slot, { flow }); toast(`Flow of ${f.name} is now ${Math.round(flow * 1000) / 10} %.`, 'good'); }
}

type Kind = 'stl' | 'obj' | '3mf' | 'gcode' | 'json' | 'step' | 'iges';
/** What a file is, by its name, else by its declared type, corrected by its first bytes. */
function kindOf(f: File, b: Uint8Array): Kind | null {
  const ext = /\.([^.]+)$/.exec(f.name)?.[1].toLowerCase() ?? '', zip = b[0] === 0x50 && b[1] === 0x4b;
  const k: Kind | null = ext === 'stl' || ext === 'obj' || ext === '3mf' || ext === 'json' ? ext : ext === 'step' || ext === 'stp' ? 'step' : ext === 'iges' || ext === 'igs' ? 'iges' : ['gcode', 'gco', 'g'].includes(ext) ? 'gcode' : /stl/i.test(f.type) ? 'stl' : /3mf/i.test(f.type) ? '3mf' : null;
  if (k === 'stl' && zip) return '3mf'; // renamed
  if (k === '3mf' && !zip) throw new Error(b[0] === 0x3c ? 'this is a web page, not a 3MF. The download probably needs a sign-in.' : 'this is not a 3MF file, whatever its name says.');
  if (k === 'stl' && b[0] === 0x3c) throw new Error('this is a web page, not an STL. The download probably needs a sign-in.');
  return k;
}
const rgb = (c: string): number[] => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
const apart = (a: string, b: string): number => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
/**
 * Fit the filaments of a file to the slots of this printer. A colour goes to a slot that already
 * has it, else to a slot nothing on the plate uses, which then takes the colour, else to the nearest.
 */
function matchFilaments(list: ImportedObject[], colors: (string | undefined)[] = []): ImportedObject[] {
  const s = get(), n = Math.max(1, s.printer.slots), fil = s.filaments.slice(), used = new Set<number>(), to = new Map<number, number>(), all = new Set<number>();
  for (const o of allPlates(s).flatMap((q) => q.objects)) for (const p of o.parts) { used.add(Math.min(p.slot, n - 1)); p.paint?.forEach((v) => { if (v) used.add(Math.min(v - 1, n - 1)); }); }
  for (const o of list) for (const p of o.parts) { all.add(p.slot ?? 0); p.paint?.forEach((v) => { if (v) all.add(v - 1); }); }
  let changed = false;
  const order = [...all].sort((a, b) => a - b), slots = Array.from({ length: Math.min(n, fil.length) }, (_, i) => i);
  for (const f of order) {
    const c = colors[f];
    if (!c) { const k = Math.min(f, n - 1); to.set(f, k); used.add(k); continue; }
    const near = slots.filter((i) => used.has(i)).sort((a, b) => apart(fil[a].color, c) - apart(fil[b].color, c))[0];
    let k = near !== undefined && apart(fil[near].color, c) < 12 ? near : slots.find((i) => !used.has(i) && apart(fil[i].color, c) < 12) ?? (slots.includes(f) && !used.has(f) ? f : slots.find((i) => !used.has(i)));
    if (k === undefined) k = near ?? 0; else if (apart(fil[k].color, c) >= 12) { fil[k] = { ...fil[k], color: c }; changed = true; }
    to.set(f, k); used.add(k);
  }
  if (changed) set({ filaments: fil });
  return list.map((o) => ({ ...o, parts: o.parts.map((p) => ({ ...p, slot: to.get(p.slot ?? 0), paint: p.paint?.map((v) => (v ? to.get(v - 1)! + 1 : 0)) })) }));
}

export async function importFiles(files: Iterable<File>): Promise<void> {
  const all = Array.from(files), fonts = all.filter((f) => /\.(ttf|otf|woff2?|zip)$/i.test(f.name));
  if (fonts.length) await hooks.fonts?.(fonts);
  await typing.finish?.();
  const names: string[] = [], bad: string[] = [];
  let meshes = 0, count = 0;
  const old = get(), first = { objects: old.objects, selected: old.selected }, past = old.past;
  for (const f of all.filter((q) => !fonts.includes(q))) {
    const name = f.name.replace(/\.[^.]+$/, '');
    try {
      const buf = await f.arrayBuffer();
      if (!buf.byteLength) throw new Error('the file is empty.');
      const kind = kindOf(f, new Uint8Array(buf, 0, Math.min(8, buf.byteLength)));
      if (kind === 'json') { importProfile(new TextDecoder().decode(buf), f.name); continue; }
      if (kind === 'gcode') { openGcode(f.name, new Uint8Array(buf)); return; }
      let list: ImportedObject[];
      if (kind === 'stl') list = [parseSTL(buf, name)];
      else if (kind === 'obj') list = [parseOBJ(new TextDecoder().decode(buf), name)];
      else if (kind === 'step' || kind === 'iges') { const r = await busy(`Reading ${name}`, () => parseSTEP(buf, name, kind === 'iges')); list = r.colors.length ? matchFilaments(r.list, r.colors) : r.list; }
      else if (kind === '3mf') {
        const got = parse3MF(buf, name), plan = projectOf(buf);
        if (plan) { openProject(plan, buf, name); continue; }
        list = matchFilaments(got, got.colors);
        const on = got.plates, used = on ? [...new Set(on)].sort((a, b) => a - b) : [];
        if (on && used.length > 1) { spread(list, on, used); for (const o of list) { names.push(o.name); for (const p of o.parts) { meshes++; count += p.positions.length / 9; } } toast(`${name} has ${used.length} plates. They are at the bottom of the plate view.`, 'info', 6000); continue; }
      } else throw new Error('this file type is not supported. Use STL, 3MF, STEP, OBJ, G-code or a profile JSON.');
      for (const o of list) addObject(o);
      for (const o of list) { names.push(o.name); for (const p of o.parts) { meshes++; count += p.positions.length / 9; } }
    } catch (e) { const m = e instanceof Error ? e.message : String(e); bad.push(`${f.name}: ${m.replace(/\.$/, '')}.`); }
  }
  if (names.length > 1) { if (get().past.length > past.length) set({ past: [...past.slice(-60), first] }); hooks.fit?.(); } // one step to go back, and all of them in view
  if (names.length) toast(`Imported ${names.length > 1 ? `${names.length} objects` : names[0]}: ${meshes > names.length ? `${meshes} pieces, ` : ''}${Math.round(count).toLocaleString()} triangles.${meshes > names.length ? ' Click a piece to edit just that one.' : ''}`, 'good', meshes > names.length ? 7000 : 4500);
  if (bad.length) toast(`Could not import ${bad.slice(0, 4).join(' ')}${bad.length > 4 ? ` And ${bad.length - 4} more.` : ''}`, 'bad', 9000 + 1500 * bad.length);
}

/** Objects of a file with several plates: the first set goes on this plate, every other one on a plate of its own. */
function spread(list: ImportedObject[], on: number[], used: number[]): void {
  const first = get().plate;
  used.forEach((k, i) => { if (i) addPlate(); list.forEach((o, q) => { if (on[q] === k) addObject(o, { select: false }); }); });
  goPlate(first);
}
/** A plate saved by this app: parts return to their places, settings come along. */
function openProject(plan: string, buf: ArrayBuffer, name: string): void {
  let saved: Parameters<typeof restore>[0], texts: unknown, hidden: unknown, bands: unknown, tests: unknown, on: unknown, stops: unknown, heights: unknown;
  try { ({ saved, texts, hidden, bands, tests, on, stops, heights } = JSON.parse(plan)); } catch { saved = undefined; }
  const before = { events: get().events, heights: get().heights }, its = (l: unknown, i: number): unknown => (Array.isArray(l) ? l[i] : undefined), own = (i: number): Partial<State> => ({ events: restore({ events: (its(stops, i) ?? []) as unknown[] }).events ?? [], heights: goodHeights(its(heights, i)) });
  const at = Array.isArray(on) ? on.map(Number) : [], count = Math.max(1, ...at.map((k) => k + 1));
  if (saved) { const { myPrinters: _a, myFilaments: _b, myProcesses: _c, ...rest } = restore(saved); set({ ...rest, stale: true }); }
  const list = parse3MF(buf, name, Math.max(1, get().printer.slots)).map((src, k): SceneObject => {
    const { mid } = centre(src), [dx, dy] = plateShift(at[k] ?? 0, count, get().printer.bedX, get().printer.bedY);
    return unpackTexts({ id: uid('o'), name: src.name, own: src.own, bands: Array.isArray(bands) ? bands[k] ?? undefined : undefined, test: Array.isArray(tests) ? tests[k] ?? undefined : undefined, parts: src.parts.map((p, i) => { const geo = register(p.positions); return { id: uid('p'), name: p.name, geo, slot: p.slot ?? 0, paint: p.paint, sup: p.marks && { geo, mark: p.marks }, own: p.own, hidden: (Array.isArray(hidden) && Array.isArray(hidden[k]) && hidden[k].includes(i)) || undefined }; }), pos: [mid.x - dx, mid.y - dy, mid.z], quat: [0, 0, 0, 1], scale: [1, 1, 1] }, Array.isArray(texts) ? texts[k] : null, mid);
  });
  if (count > 1) { // a whole project: it replaces everything, plate by plate
    typing.settle?.();
    const was = get().plates.some((p, i) => i !== get().plate && p.objects.length);
    if (was) set(before); // what stands here stays as it is
    if (was) { for (let i = 0; i < count; i++) { addPlate(); edit(list.filter((_, k) => (at[k] ?? 0) === i), []); set(own(i)); } } else {
      edit(list.filter((_, k) => (at[k] ?? 0) === 0), []); set(own(0));
      for (let i = 1; i < count; i++) { addPlate(); edit(list.filter((_, k) => at[k] === i), []); set(own(i)); }
      goPlate(get().plates.length - count);
    }
  } else edit(list, []);
  set({ mode: 'prepare', tool: 'move' });
  hooks.fit?.();
  toast(`Opened ${name}. ${count > 1 ? `It has ${count} plates.` : 'Undo brings back the previous plate.'}`, 'good', 4200);
}
/** An STL knows no parts, so raised text is melted into its host: one closed shell instead of two that overlap. */
async function fused(o: OutObject, src: SceneObject): Promise<OutObject> {
  let parts = o.parts.slice();
  for (const t of src.texts ?? []) {
    const own = o.parts[src.parts.findIndex((p) => p.text === t.id)], host = src.parts.findIndex((p) => p.id === t.hostMeshId);
    if (t.mode !== 'emboss' || !own || host < 0) continue;
    const k = parts.findIndex((p) => p.name === o.parts[host].name && !src.parts[host].text);
    try { const r = await solid({ op: 'join', base: { positions: parts[k].positions }, tools: [{ positions: own.positions }] }); parts = parts.map((p, i) => (i === k ? { ...p, positions: r.parts[0].positions } : p)).filter((p) => p !== own); } catch { /* the host has gaps: overlapping shells still slice */ }
  }
  return { ...o, parts };
}
/** Texts in bed space with part numbers instead of ids, stored in the project file. */
const packTexts = (o: SceneObject): TextConfig[] => (o.texts ?? []).map((t) => {
  const c = scaleText(t, o.scale), m = matrixOf({ ...o, scale: [1, 1, 1] }).multiply(new THREE.Matrix4().fromArray(c.localMatrix)).toArray();
  return { ...c, id: String(o.parts.findIndex((p) => p.text === t.id)), hostMeshId: String(o.parts.findIndex((p) => p.id === t.hostMeshId)), localMatrix: m, surfaceNormal: axis(m, 2), ...(t.mode === 'emboss' ? {} : { baked: true }) };
});
/** The other way round. `mid` is where the object's own space begins on the bed. */
function unpackTexts(o: SceneObject, list: unknown, mid: THREE.Vector3): SceneObject {
  if (!Array.isArray(list)) return o;
  const parts = o.parts.slice(), texts: TextConfig[] = [];
  for (const t of list as TextConfig[]) {
    const k = Number(t?.id), h = parts[Number(t?.hostMeshId)];
    if (!h || !Array.isArray(t.localMatrix) || t.localMatrix.length !== 16 || !t.localMatrix.every(Number.isFinite) || typeof t.text !== 'string') continue;
    const id = uid('t');
    if (parts[k] && !t.baked) parts[k] = { ...parts[k], text: id }; else if (!t.baked) continue;
    texts.push(moveText({ ...t, id, hostMeshId: h.id }, [-mid.x, -mid.y, -mid.z]));
  }
  return texts.length ? { ...o, parts, texts } : o;
}
const outgoing = (list: SceneObject[], marks = false): OutObject[] => list.map((o) => ({ name: o.name, own: o.own, matrix: matrixOf({ ...o, scale: [1, 1, 1] }).elements, parts: o.parts.map((p) => ({ name: p.name, slot: p.slot, own: p.own, ...(marks && p.sup ? marked(o, p, p.sup) : bodyOf(o, p)) })) }));
/** A part's mesh, refined where filament paint or support paint ends, with both per triangle. */
function marked(o: SceneObject, p: ScenePart, s: Sup): { positions: Float32Array; paint?: Uint8Array; marks: Uint8Array } {
  const skin = skinOf(p).fork(), paint = new Uint8Array(skin.capacity);
  if (p.paint) paint.set(p.paint);
  const [m, c] = onto(s, skin, [paint]), b = bodyOf(o, { ...p, cuts: keepSkin(skin) });
  return { positions: b.positions, paint: p.paint && c.slice(0, skin.n), marks: m.slice(0, skin.n) };
}
/** Save shapes: chosen objects or the whole plate as STL, or everything with filaments and settings as 3MF. */
export async function exportModel(kind: 'stl' | '3mf', what: 'selected' | 'plate'): Promise<void> {
  await typing.finish?.();
  const s = get(), one = kind === 'stl' && what === 'selected' ? current() : null, chosen = what === 'selected' ? s.objects.filter((o) => s.selected.includes(o.id)) : s.objects;
  // An STL holds what would be printed; a project keeps hidden pieces and says that they are hidden.
  const all = kind === '3mf' && what === 'plate' ? allPlates(s) : [], several = all.length > 1 && all.filter((p) => p.objects.length).length > 1;
  const on = several ? all.flatMap((p, i) => p.objects.map(() => i)) : undefined;
  const list = several ? all.flatMap((p) => p.objects) : one ? [{ ...one.o, name: one.p.name, parts: [one.p] }] : kind === '3mf' ? chosen : chosen.filter((o) => o.parts.some((p) => !p.hidden)).map((o) => ({ ...o, parts: shownParts(o) }));
  if (!list.length) { toast(chosen.length ? 'Every piece is hidden. Show at least one to save it.' : 'There is nothing to save yet.', 'info'); return; }
  const name = safeName(list.length > 1 ? `${list[0].name} +${list.length - 1}` : list[0].name);
  const data = await busy('Preparing the file', async () => {
    await new Promise((r) => setTimeout(r, 30)); // let the interface show it
    const out3 = kind === '3mf' ? outgoing(list, true).map((o, k): OutObject => { if (!on) return o; const m = Array.from(o.matrix), [dx, dy] = plateShift(on[k], all.length, s.printer.bedX, s.printer.bedY); m[12] += dx; m[13] += dy; return { ...o, matrix: m, plate: on[k] }; }) : [];
    if (kind === '3mf') return write3MF(out3, s.filaments.map((f) => f.color), JSON.stringify({ app: 'ApexSlice', version: 1, saved: persistable(s), on, stops: several ? all.map((p) => p.events) : undefined, heights: several ? all.map((p) => p.heights ?? null) : undefined, bands: list.map((o) => o.bands ?? null), tests: list.map((o) => o.test ?? null), texts: list.map(packTexts), hidden: list.map((o) => o.parts.flatMap((p, i) => (p.hidden ? [i] : []))) }));
    const out = await Promise.all(outgoing(list).map((o, i) => fused(o, list[i])));
    // Around the origin and standing on Z = 0, as other programs expect.
    const b = new THREE.Box3(), c = new THREE.Vector3();
    for (const o of list) b.union(boxOfObject(o));
    b.getCenter(c);
    return writeSTL(out.map((o) => { const m = Array.from(o.matrix); m[12] -= c.x; m[13] -= c.y; m[14] -= b.min.z; return { ...o, matrix: m }; }), name);
  });
  const o = await saveFile(`${name}.${kind}`, data, kind === 'stl' ? 'model/stl' : 'model/3mf');
  if (o.ok) toast(savedText(o), 'good', 3000); else if (o.reason) toast(o.reason, 'bad', 7000);
}

/* ------------------------------------------------------------------ */
/* Plate commands                                                       */
/* ------------------------------------------------------------------ */

/** Delete what is selected; a lone object needs no selecting first. */
export function removeSelected(): void {
  const one = current();
  if (one) { void removePart(one.o, one.p); return; }
  const s = get(), out = s.objects.length === 1 ? s.objects : s.objects.filter((o) => s.selected.includes(o.id));
  if (!out.length) { if (s.objects.length) toast('Pick the object you want to delete first.', 'info', 3000); return; }
  edit(s.objects.filter((o) => !out.includes(o)), []);
  toast(`Deleted ${out.length > 1 ? `${out.length} objects` : out[0].name}. Undo brings ${out.length > 1 ? 'them' : 'it'} back.`, 'info', 3200);
}
export function clearPlate(): void { if (get().objects.length) edit([], []); }
export function cloneSelected(n = 1): void {
  const one = current();
  if (one) { clonePart(one.o, one.p, n); return; }
  const s = get(), src = s.objects.filter((o) => s.selected.includes(o.id));
  if (!src.length) return;
  let all = s.objects;
  const made: string[] = [];
  let missed = 0;
  for (let k = 0; k < n; k++) for (const o of src) {
    const c = twin(o);
    const spot = pack([...all, c], c.id);
    if (!spot) { missed++; continue; }
    all = [...all, { ...c, pos: [spot[0], spot[1], c.pos[2]] }]; made.push(c.id);
  }
  if (made.length) { edit(all, made); if (n > 1) hooks.fit?.(); }
  if (missed) toast(`No room left for ${missed} ${missed > 1 ? 'copies' : 'copy'}.`, 'warn');
}
export function autoArrange(): void {
  const s = get();
  if (!s.objects.length) return;
  const r = arrange(s.objects.map((o) => ({ id: o.id, hull: footprint(shownParts(o).map((p) => p.geo), matrixOf(o)) })), s.printer.bedX, s.printer.bedY, s.clearance);
  edit(s.objects.map((o) => { const p = r.placed.get(o.id); return dropped(p ? { ...o, pos: [p[0], p[1], o.pos[2]] } : o); }));
  hooks.fit?.();
  if (r.failed.length) toast(`${r.failed.length} ${r.failed.length > 1 ? 'objects do' : 'object does'} not fit on the plate with ${s.clearance} mm clearance.`, 'warn');
}
export function mirror(axis: 0 | 1 | 2): void {
  const one = current();
  if (one) { mirrorPart(one.o, one.p, axis); return; }
  transformSelected((o) => {
    // Mirror in bed space: M = Mirror · R · S. For a pure reflection this equals conjugating R and flipping one scale sign.
    const q = new THREE.Quaternion(...o.quat);
    const n: [number, number, number, number] = axis === 0 ? [q.x, -q.y, -q.z, q.w] : axis === 1 ? [-q.x, q.y, -q.z, q.w] : [-q.x, -q.y, q.z, q.w];
    const sc: [number, number, number] = [...o.scale];
    sc[axis] *= -1;
    return { ...o, quat: n, scale: sc };
  });
}
export function rotateBy(axis: 'x' | 'y' | 'z', deg: number): void {
  const v = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  const r = new THREE.Quaternion().setFromAxisAngle(v, (deg * Math.PI) / 180);
  transformSelected((o) => { const q = r.clone().multiply(new THREE.Quaternion(...o.quat)).normalize(); return { ...o, quat: [q.x, q.y, q.z, q.w] }; });
}
/** Turn the object so that `normal` (world space) points straight down. */
export function layFlat(id: string, normal: THREE.Vector3): void {
  const r = new THREE.Quaternion().setFromUnitVectors(normal.clone().normalize(), new THREE.Vector3(0, 0, -1));
  const s = get();
  edit(s.objects.map((o) => { if (o.id !== id) return o; const q = r.clone().multiply(new THREE.Quaternion(...o.quat)).normalize(); return dropped({ ...o, quat: [q.x, q.y, q.z, q.w] }); }));
}
export function resetTransform(): void { transformSelected((o) => ({ ...o, quat: [0, 0, 0, 1], scale: [1, 1, 1] })); }
/** Give every separate shell its own filament assignment. */
export function splitSelected(into: 'parts' | 'objects'): void {
  const s = get();
  let made = 0, painted = false;
  const out: SceneObject[] = [];
  for (const o of s.objects) {
    if (!s.selected.includes(o.id)) { out.push(o); continue; }
    const pieces = o.parts.flatMap((p) => { const g = shells(geos.get(p.geo)!.positions); return g.length > 64 ? [{ p, pos: geos.get(p.geo)!.positions }] : g.map((pos) => ({ p, pos })); });
    if (pieces.length <= o.parts.length && !(into === 'objects' && pieces.length > 1)) { out.push(o); continue; }
    made += pieces.length; painted ||= o.parts.some((p) => p.paint || p.sup);
    if (into === 'parts') out.push({ ...o, sample: undefined, texts: undefined, parts: pieces.map(({ p, pos }, i) => ({ id: uid('p'), name: `${p.name} ${i + 1}`, geo: register(pos), slot: p.slot, own: p.own })) });
    else for (const [i, { p, pos }] of pieces.entries()) {
      // Re-centre each piece on itself but leave it where it was.
      const src: ImportedObject = { name: `${o.name} ${i + 1}`, parts: [{ name: p.name, positions: pos }] };
      const { mid } = centre(src);
      const w = mid.applyMatrix4(matrixOf(o));
      out.push(dropped({ id: uid('o'), name: src.name, parts: [{ id: uid('p'), name: p.name, geo: register(src.parts[0].positions), slot: p.slot }], own: o.own || p.own ? { ...o.own, ...p.own } : undefined, pos: [w.x, w.y, w.z], quat: o.quat, scale: o.scale }));
    }
  }
  if (!made) { toast('This object is a single shell; there is nothing to split.', 'info'); return; }
  edit(out, into === 'parts' ? s.selected : out.filter((o) => !s.objects.includes(o)).map((o) => o.id));
  toast(`Split into ${made} ${into}.${painted ? ' Paint was cleared.' : ''}`, 'good', painted ? 4500 : 2600);
}
export function setPartSlot(objId: string, partId: string | null, slot: number): void {
  const s = get();
  edit(s.objects.map((o) => (o.id !== objId ? o : { ...o, parts: o.parts.map((p) => (partId === null || p.id === partId ? { ...p, slot } : p)) })));
}
export function clearPaint(): void { editSelected((o) => ({ ...o, parts: o.parts.map((p) => ({ ...p, paint: undefined, cuts: undefined })) })); }

/* ------------------------------------------------------------------ */
/* Files                                                                */
/* ------------------------------------------------------------------ */

export const safeName = (s: string): string => s.replace(/[^\p{L}\p{N} ._-]+/gu, '').replace(/\s+/g, '_').slice(0, 80) || 'print';
export function gcodeName(): string {
  const r = get().result;
  if (!r) return 'print.gcode';
  const used = filamentTotals(r.preview, r.filaments).map((t, i) => (t.mm > 0 ? r.filaments[i]?.material : '')).filter(Boolean);
  const time = clock(r.preview.stats.time).replace(/ \d+s$/, '').replace(/\s/g, '') || '0m';
  return `${safeName(r.name)}_${[...new Set(used)].join('-') || 'PLA'}_${time}.gcode`;
}
export async function exportGcode(): Promise<void> {
  const r = get().result;
  if (!r) return;
  const o = await saveFile(gcodeName(), r.gcode, 'text/x-gcode');
  if (o.ok) toast(savedText(o), o.how === 'copied' ? 'warn' : 'good', o.how === 'copied' ? 12000 : 7000);
  else if (o.reason) toast(o.reason, 'bad', 8000);
}

interface Bundle { app: 'ApexSlice'; version: 1; printer?: Printer; filaments?: Filament[]; process?: Process }
export async function exportProfile(what: 'all' | 'printer' | 'filament' | 'process'): Promise<void> {
  const s = get();
  const b: Bundle = { app: 'ApexSlice', version: 1 };
  if (what === 'all' || what === 'printer') b.printer = s.printer;
  if (what === 'all') b.filaments = s.filaments;
  if (what === 'filament') b.filaments = [s.filaments[s.slotTab]];
  if (what === 'all' || what === 'process') b.process = s.process;
  const label = what === 'printer' ? s.printer.name : what === 'filament' ? s.filaments[s.slotTab].name : what === 'process' ? s.process.name : 'ApexSlice profiles';
  const o = await saveFile(`${safeName(label)}.json`, JSON.stringify(b, null, 2), 'application/json');
  if (o.ok) toast(savedText(o), o.how === 'copied' ? 'warn' : 'good', o.how === 'copied' ? 12000 : 3000); else if (o.reason) toast(o.reason, 'bad');
}
export function importProfile(text: string, file: string): void {
  let b: Partial<Bundle>;
  try { b = JSON.parse(text); } catch { toast(`${file} is not valid JSON.`, 'bad'); return; }
  if (!b || typeof b !== 'object' || !(b.printer || b.filaments || b.process)) { toast(`${file} holds no ApexSlice profile.`, 'bad'); return; }
  const got: string[] = [];
  const s = get();
  if (b.printer) { set({ printer: mergePrinter(b.printer), stale: true }); got.push('printer'); fitSlots(); }
  if (b.process) { set({ process: mergeProfile(PROCESSES[0], b.process), stale: true }); got.push('print settings'); }
  if (Array.isArray(b.filaments) && b.filaments.length) {
    const list = b.filaments.map((f) => mergeProfile(FILAMENTS[0], f));
    set({ filaments: get().filaments.map((f, i) => (list.length === 1 ? (i === s.slotTab ? list[0] : f) : list[i] ?? f)), stale: true });
    got.push(list.length > 1 ? 'filaments' : 'filament');
  }
  toast(`Loaded ${got.join(', ')} from ${file}.`, 'good', 3500);
}
/** Store the current values as a named preset in this browser. */
export function savePreset(kind: 'printer' | 'filament' | 'process', name: string): void {
  const s = get(), id = uid('my');
  if (kind === 'printer') { const p = { ...s.printer, id, name }; set({ printer: p, myPrinters: [...s.myPrinters.filter((q) => q.name !== name), p] }); }
  if (kind === 'process') { const p = { ...s.process, id, name }; set({ process: p, myProcesses: [...s.myProcesses.filter((q) => q.name !== name), p] }); }
  if (kind === 'filament') { const p = { ...s.filaments[s.slotTab], id, name }; set({ filaments: s.filaments.map((f, i) => (i === s.slotTab ? p : f)), myFilaments: [...s.myFilaments.filter((q) => q.name !== name), p] }); }
  toast(`Saved preset “${name}”.`, 'good', 2600);
}
export function deletePreset(kind: 'printer' | 'filament' | 'process', id: string): void {
  if (kind === 'printer') set((s) => ({ myPrinters: s.myPrinters.filter((p) => p.id !== id) }));
  if (kind === 'process') set((s) => ({ myProcesses: s.myProcesses.filter((p) => p.id !== id) }));
  if (kind === 'filament') set((s) => ({ myFilaments: s.myFilaments.filter((p) => p.id !== id) }));
}
