/** Application state (zustand). Holds plain data only; meshes and G-code bytes are referenced, never cloned. */
import * as THREE from 'three';
import { create } from 'zustand';
import { Feat, FEATURES } from '../engine/features';
import type { LayerEvent } from '../engine/generate';
import type { Preview } from '../engine/parse';
import type { SliceReport } from '../engine/pipeline';
import type { Own } from '../engine/regions';
import { Filament, FILAMENTS, mergePrinter, mergeProfile, Printer, PRINTERS, Process, PROCESSES, SLOT_COLORS } from '../engine/settings';
import type { TextConfig } from '../geometry/textBuilder';
import { bounds, geos, prune } from './geometry';

export interface ScenePart {
  id: string; name: string;
  /** key into the geometry registry */
  geo: string;
  slot: number;
  /** per-triangle filament override; replaced (never mutated) on every stroke so undo stays cheap */
  paint?: Uint8Array;
  /** edge cuts the brush made to refine the mesh, replayed by paint.ts */
  cuts?: Uint32Array;
  /** surfaces painted for supports, or against them */
  sup?: Sup;
  /** print settings of this piece alone */
  own?: Own;
  /** a hollow part as it was before, to change the walls or to make it solid again */
  full?: Full;
  /** left out of the print and the view */
  hidden?: boolean;
  /** text and font the file named for this part */
  words?: import('../io/types').Words;
  /** id of the text this part was made from */
  text?: string;
  /** the part before text was cut into it; `with` = the paint it had right after, to notice later changes */
  bare?: Bare;
}
/** `mark` per triangle of a skin of its own: 1 = support here, 2 = none here, 3 = seam here, 4 = none here */
export interface Sup { geo: string; cuts?: Uint32Array; mark: Uint8Array }
/** Holds while the part is still the mesh `of` with the paint and marks it had right after. */
export interface Full { geo: string; paint?: Uint8Array; cuts?: Uint32Array; sup?: Sup; scale: [number, number, number]; wall: number; of: string; paintAfter?: Uint8Array; supAfter?: Sup }
export const fullOf = (p: ScenePart): Full | null => (p.full && p.full.of === p.geo && p.full.paintAfter === p.paint && !p.cuts ? p.full : null);
/** Settings of the Hollow tool. Spots are in the object's own space, before its scale. */
export interface Hollow {
  scope: 'all' | 'part'; wall: number; xray: boolean; /** keep automatic supports out of the inside */ clear: boolean;
  holes: boolean; dia: number; shape: import('../engine/hollow').HoleShape; where: 'low' | 'tap'; count: number; plugs: boolean; gap: number;
  spots: { o: string; at: [number, number, number]; out: [number, number, number] }[];
}
export interface Bare { geo: string; paint?: Uint8Array; cuts?: Uint32Array; with?: Uint8Array }
export interface SceneObject {
  id: string; name: string; parts: ScenePart[];
  pos: [number, number, number];
  quat: [number, number, number, number];
  /** negative components mirror */
  scale: [number, number, number];
  /** print settings of this object, where they differ from the plate's */
  own?: Own;
  /** built-in sample this came from, for session restore */
  sample?: string;
  /** texts on this object that can still be edited */
  texts?: TextConfig[];
  /** other settings between two heights above the plate */
  bands?: import('../engine/regions').Band[];
  /** a calibration print: what its steps stand for */
  test?: import('./calib').PrintTest;
  /** plugs for the drain holes of this object */
  plugOf?: string;
}
/** The text being typed right now. */
export interface TextEdit {
  obj: string; c: TextConfig;
  /** just placed, or typed over old lettering that was wiped off */
  from: 'edit' | 'new' | 'replace';
  info: { stroke: number; islands: boolean; missing: string[]; tooDeep: boolean; /** share of a wrapped text that has nothing under it */ lost?: number; error?: string } | null;
  /** what was read off the old lettering: `same` font, the `close`st one here, or `none` could be made out */
  read?: { how: 'same' | 'close' | 'none'; fontId: string; /** name in the file */ named?: string };
}
export interface Result {
  gcode: Uint8Array; preview: Preview; report: SliceReport | null;
  name: string;
  printer: Printer; filaments: Filament[]; process: Process | null;
}
export type Mode = 'prepare' | 'preview';
export type Tool = 'move' | 'rotate' | 'scale' | 'flat' | 'paint' | 'face' | 'edge' | 'stretch' | 'cut' | 'detail' | 'text' | 'hollow' | 'measure' | 'smooth' | 'layers';
export type FaceMode = 'pull' | 'move' | 'tilt' | 'size';
/** What the push/pull panel needs to know about the selected face. All lengths in mm. */
export interface FaceInfo {
  round: boolean;
  /** diameter of a round wall, and whether it is a hole */
  dia?: number; hole?: boolean;
  /** distance to the opposite side */
  thick?: number;
  /** room to move in (negative) and out; missing = no limit */
  min?: number; max?: number;
  /** the sides do not stand square on the face, so "straight" and "sloped" differ */
  sloped: boolean;
  /** engravings, pockets or bosses sit on the face */
  details: boolean;
  /** width and height of the face in its own plane */
  size: [number, number];
}
/** Lengthen and Cut share one plane. Positions are measured along its arrow from the near end of the object. */
export type PlaneAxis = 'x' | 'y' | 'z' | 'face';
export interface PlaneInfo { at: number; length: number; /** lean away from the chosen direction, degrees */ lean: [number, number] }
export interface CutOptions { keep: 'both' | 'far' | 'near'; /** stand every piece on its cut face */ stand: boolean; pins: boolean; /** sliding dovetails in place of loose pins */ dove: boolean; count: number; dia: number; /** pin hole is wider by this much */ gap: number }
export type Shape = 'screw' | 'circle' | 'rect' | 'hex' | 'slot' | 'picture';
/** Settings of the Detail tool: a shape, and what it does to the surface it is put on. */
export interface Detail {
  shape: Shape;
  dia: number; w: number; h: number; r: number; flats: number;
  screw: import('./outline').ScrewSize; head: import('./outline').ScrewHead;
  /** outlines traced from a picture, 100 mm wide, and the width wanted */
  art: { name: string; loops: [number, number][][]; ratio: number } | null; wide: number;
  act: 'raise' | 'cut' | 'inlay'; height: number; depth: number; through: boolean; slot: number | null;
  turn: number;
}
/** Where the shape is, measured from the middle of the face it lies on. */
export interface DetailInfo { x: number; y: number; round: boolean; thick: number | null }
export type ColorBy = 'feature' | 'layertime' | 'speed' | 'flow' | 'width' | 'fan' | 'tool';
export interface Toast { id: number; kind: 'info' | 'good' | 'warn' | 'bad'; text: string }

export interface Snap { objects: SceneObject[]; selected: string[]; /** only on steps that changed these */ filaments?: Filament[]; process?: Process; heights?: number[] | null }
/** One plate of the project. */
export interface Plate { id: string; objects: SceneObject[]; events: LayerEvent[]; /** layer heights drawn by hand, see engine/heights.ts */ heights?: number[] | null; past: Snap[]; future: Snap[] }
/** A measured point, on the bed. */
export interface MeasureSpot { o: string; at: number[]; /** away from the surface */ out: number[]; snap: 'corner' | 'edge' | null; flat: boolean; dia?: number; hole?: boolean; thick?: number }
export interface State {
  /** all plates; what is on the one in view is in `objects` and `events`, its entry here is out of date */
  plates: Plate[]; plate: number;
  /** one or two points of the Measure tool */
  measure: MeasureSpot[];
  objects: SceneObject[];
  selected: string[];
  /** one piece of the selected object; read it with pickedPart(), which knows when it no longer applies */
  part: string | null;
  /** goes up with every click on a model, also on the one that is picked already */
  clicks: number;
  past: Snap[]; future: Snap[];

  printer: Printer; filaments: Filament[]; process: Process;
  myPrinters: Printer[]; myFilaments: Filament[]; myProcesses: Process[];

  mode: Mode; tool: Tool;
  /** the menu at the left is out: a click on the model brings it, its arrow or a click beside the model puts it away */
  menu: boolean;
  /** phones have room for one half of it: the tool's settings or the list of pieces */
  side: 'tool' | 'plate';
  /** right sidebar open (desktop) / settings sheet open (phone) */
  sidebar: boolean;
  tab: 'process' | 'filament' | 'printer';
  slotTab: number;
  basic: boolean;
  snap: boolean; autoDrop: boolean; uniform: boolean;
  showOverhangs: boolean;
  clearance: number;
  /** `what`: filament colors or supports; `mark`: 1 = support here, 2 = none here, 0 = erase */
  brush: { what: 'color' | 'support' | 'seam'; /** 1 support, 2 no support, 3 seam, 4 no seam */ mark: 0 | 1 | 2 | 3 | 4; slot: number; kind: 'fill' | 'brush'; radius: number; angle: number };
  /** the Send to printer window is open */
  sending: boolean;

  /** push/pull tool: how to move the face, how curved surfaces are grouped, and the current pick */
  face: { mode: FaceMode; keep: boolean; carry: boolean; bend: number; info: FaceInfo | null };
  plane: { axis: PlaneAxis; tilt: boolean; info: PlaneInfo | null };
  /** edge tool; `corners` = follow the outline of a face around its corners */
  edge: { kind: 'round' | 'bevel'; size: number; corners: boolean; info: { count: number; max: number } | null };
  cut: CutOptions;
  detail: Detail; placed: DetailInfo | null;
  hollow: Hollow;
  /** Smooth tool: the brush (radius in mm, null = by the size of the model; strength in %) or the whole model (light 0 to strong 2, or null = bumps up to `bump` mm wide); whether sharp edges stay, for each */
  smooth: { how: 'brush' | 'all'; size: number | null; force: number; edges: boolean; level: 0 | 1 | 2 | null; bump: number; keep: boolean };
  /** text tool: add or edit, or wipe old lettering and write anew */
  /** by a tap, or by a box drawn over the model; `textWipe`: the box takes old lettering off first */
  textKind: 'add' | 'box'; textWipe: boolean; text: TextEdit | null;
  /** label of a running modelling step; null = nothing is running */
  busy: string | null;

  /** pauses and filament changes by height */
  events: LayerEvent[];
  /** layer heights drawn by hand on the plate in view; null = none */
  heights: number[] | null;
  /** Layer height tool: what rubbing over the model does, and how far up and down it reaches (mm, null = by the size of the model) */
  layers: { how: 'fine' | 'thick' | 'back'; wide: number | null };

  job: { stage: string; f: number } | null;
  result: Result | null;
  /** plate or settings changed since the last slice */
  stale: boolean;

  lo: number; hi: number;
  /** moves shown in the top layer, fractional while playing */
  cursor: number;
  playing: boolean; rate: number;
  colorBy: ColorBy;
  /** bit set = feature hidden */
  hidden: number;
  dim: boolean; showSeams: boolean; showRetracts: boolean; showCode: boolean; ghost: boolean;

  toasts: Toast[];
  /** the search is open */
  finding: boolean;
  /** words in the search field of the settings */
  find: string;
  /** the Report window is open; text = the message it is about */
  reporting: string | null;
}
export const HIDE_DEFAULT = (1 << Feat.Travel) | (1 << Feat.Wipe);

/** Null where storage is missing or blocked; in a sandboxed frame even reading the name throws. */
const store = (() => { try { localStorage.getItem('x'); return localStorage; } catch { return null; } })();
const KEY = 'apexslice.v1';
interface Saved { printer?: unknown; filaments?: unknown[]; process?: unknown; myPrinters?: unknown[]; myFilaments?: unknown[]; myProcesses?: unknown[]; basic?: boolean; clearance?: number; events?: unknown[]; heights?: unknown }
export function defaults(): Pick<State, 'printer' | 'filaments' | 'process'> {
  return { printer: PRINTERS[0], filaments: SLOT_COLORS.slice(0, 4).map((color, i) => ({ ...FILAMENTS[0], color, name: i ? FILAMENTS[0].name : FILAMENTS[0].name })), process: PROCESSES[0] };
}
/** Drawn layer heights from a file or an earlier visit, if they make sense. */
export function goodHeights(h: unknown): number[] | null { return Array.isArray(h) && h.length < 5000 && h.every((v) => Number.isFinite(v) && Math.abs(v as number) <= 100) ? (h as number[]) : null; }
export function restore(d: Saved | null | undefined): Partial<State> {
  if (!d) return {};
  const b = defaults(), list = <T extends object>(a: unknown[] | undefined, base: T): T[] => (Array.isArray(a) ? a.map((x) => mergeProfile(base, x)) : []);
  return {
    printer: d.printer ? mergePrinter(d.printer) : b.printer, process: mergeProfile(b.process, d.process),
    filaments: Array.isArray(d.filaments) && d.filaments.length ? d.filaments.map((f, i) => mergeProfile(b.filaments[i % 4], f)) : b.filaments,
    myPrinters: Array.isArray(d.myPrinters) ? d.myPrinters.map(mergePrinter) : [], myFilaments: list(d.myFilaments, FILAMENTS[0]), myProcesses: list(d.myProcesses, PROCESSES[0]),
    basic: d.basic ?? true, clearance: d.clearance ?? 6,
    events: (Array.isArray(d.events) ? d.events : []).filter((e): e is LayerEvent => !!e && typeof e === 'object' && Number.isFinite((e as LayerEvent).z) && ['pause', 'swap'].includes((e as LayerEvent).kind)), heights: goodHeights(d.heights),
  };
}
export const persistable = (s: State): Saved => ({ printer: s.printer, filaments: s.filaments, process: s.process, myPrinters: s.myPrinters, myFilaments: s.myFilaments, myProcesses: s.myProcesses, basic: s.basic, clearance: s.clearance, events: s.events, heights: s.heights });
function readSaved(): Partial<State> { try { return restore(JSON.parse(store?.getItem(KEY) ?? 'null')); } catch { return {}; } }

export const useApp = create<State>()(() => ({
  plates: [{ id: 'b0', objects: [], events: [], past: [], future: [] }], plate: 0, measure: [],
  objects: [], selected: [], part: null, clicks: 0, past: [], future: [],
  ...defaults(), myPrinters: [], myFilaments: [], myProcesses: [],
  mode: 'prepare', tool: 'move', menu: false, side: 'plate', sidebar: typeof window === 'undefined' || window.innerWidth >= 1024, tab: 'process', slotTab: 0, basic: true,
  snap: true, autoDrop: true, uniform: true, showOverhangs: false, clearance: 6,
  sending: false, brush: { what: 'color', mark: 1, slot: 1, kind: 'fill', radius: 3, angle: 25 },
  face: { mode: 'pull', keep: false, carry: true, bend: 25, info: null }, busy: null,
  edge: { kind: 'round', size: 2, corners: false, info: null },
  plane: { axis: 'z', tilt: false, info: null }, cut: { keep: 'both', stand: false, pins: false, dove: false, count: 2, dia: 5, gap: 0.2 },
  detail: { shape: 'screw', dia: 8, w: 20, h: 12, r: 2, flats: 10, screw: 'M3', head: 'plain', art: null, wide: 30, act: 'cut', height: 1, depth: 1, through: true, slot: null, turn: 0 }, placed: null, smooth: { how: 'brush', size: null, force: 50, edges: false, level: 1, bump: 1.5, keep: true }, hollow: { scope: 'all', wall: 2, xray: true, clear: true, holes: false, dia: 4, shape: 'round', where: 'low', count: 1, plugs: false, gap: 0.15, spots: [] }, textKind: 'add', textWipe: false, text: null,
  events: [], heights: null, layers: { how: 'fine', wide: null }, job: null, result: null, stale: false,
  lo: 0, hi: 0, cursor: 0, playing: false, rate: 10, colorBy: 'feature', hidden: HIDE_DEFAULT,
  dim: true, showSeams: false, showRetracts: false, showCode: false, ghost: false,
  toasts: [], reporting: null, finding: false, find: '',
  ...readSaved(),
}));
export const get = useApp.getState;
export const set = useApp.setState;

// Remember settings between visits (this browser only).
let saveTimer = 0;
useApp.subscribe((s, p) => {
  if (s.printer === p.printer && s.filaments === p.filaments && s.process === p.process && s.myPrinters === p.myPrinters && s.myFilaments === p.myFilaments && s.myProcesses === p.myProcesses && s.basic === p.basic && s.clearance === p.clearance && s.events === p.events && s.heights === p.heights) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { try { store?.setItem(KEY, JSON.stringify(persistable(get()))); } catch { /* storage full or blocked */ } }, 400);
});

/* ------------------------------------------------------------------ */
/* Toasts                                                               */
/* ------------------------------------------------------------------ */
let tid = 0;
/** Told about every error message, for problem reports. */
export const onBad: ((text: string) => void)[] = [];
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 5200): void {
  const id = ++tid;
  if (kind === 'bad') for (const f of onBad) f(text);
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, text }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms);
}

/* ------------------------------------------------------------------ */
/* Scene editing                                                        */
/* ------------------------------------------------------------------ */

export const matrixOf = (o: Pick<SceneObject, 'pos' | 'quat' | 'scale'>): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(...o.pos), new THREE.Quaternion(...o.quat), new THREE.Vector3(...o.scale));
/** The single piece that is picked. Null while a whole object, several, or an object of one piece is selected. */
export function pickedPart(s: Pick<State, 'objects' | 'selected' | 'part'>): { o: SceneObject; p: ScenePart } | null {
  if (!s.part || s.selected.length !== 1) return null;
  const o = s.objects.find((q) => q.id === s.selected[0]), p = o && o.parts.length > 1 ? o.parts.find((q) => q.id === s.part) : undefined;
  return o && p ? { o, p } : null;
}
/** Pieces that will be printed; all of them if every one is hidden, so that the object still has a size. */
export const shownParts = (o: SceneObject): ScenePart[] => { const l = o.parts.filter((p) => !p.hidden); return l.length ? l : o.parts; };
const boxCache = new WeakMap<SceneObject, THREE.Box3>();
export function boxOfObject(o: SceneObject): THREE.Box3 {
  let b = boxCache.get(o);
  if (!b) boxCache.set(o, (b = bounds(shownParts(o).map((p) => p.geo), matrixOf(o))));
  return b;
}
/** Rest the object on the plate. */
export function dropped(o: SceneObject): SceneObject {
  const z = boxOfObject(o).min.z;
  if (Math.abs(z) < 1e-6) return o;
  return { ...o, pos: [o.pos[0], o.pos[1], o.pos[2] - z] };
}
export function isOutside(o: SceneObject, p: Printer): boolean {
  const b = boxOfObject(o), e = 0.01;
  return b.min.x < -e || b.min.y < -e || b.max.x > p.bedX + e || b.max.y > p.bedY + e || b.max.z > p.bedZ + e;
}

/** Every mesh a list of objects needs, shown or not. */
export const geosOf = (list: SceneObject[]): string[] => list.flatMap((o) => o.parts.flatMap((p) => [p.geo, ...(p.bare ? [p.bare.geo] : []), ...(p.sup ? [p.sup.geo] : []), ...(fullOf(p) ? [p.full!.geo, ...(p.full!.sup ? [p.full!.sup.geo] : [])] : [])]));
/** Supports are being painted: their marks show, and so do steep surfaces. */
export const marking = (s: Pick<State, 'mode' | 'tool' | 'brush'>): boolean => s.mode === 'prepare' && s.tool === 'paint' && s.brush.what !== 'color';
/** Set by the text editor: `settle` ends typing and books it as one undo step, `cancel` puts everything back, `finish` waits for the last letter first. */
export const typing: { /** objects whose meshes are still needed */ hold?: () => SceneObject[]; settle?: () => void; cancel?: () => void; finish?: () => Promise<void> } = {};
/** Show a step in between without an undo entry; `from` is what undo will return to. */
export function showLive(objects: SceneObject[], from: SceneObject[]): void {
  set({ objects, stale: true });
  shown = from;
  tidy();
}
/** Book what is on the plate now as one step after `from`. */
export function book(from: Snap): void { lastSetting = ''; set((s) => ({ past: remembered([...s.past.slice(-60), from], s.objects), future: [], stale: true })); }

/** Commit a scene change with undo. */
export function edit(objects: SceneObject[], selected = get().selected): void {
  typing.settle?.();
  lastSetting = '';
  const s = get();
  set({
    objects, selected: selected.filter((id) => objects.some((o) => o.id === id)),
    past: remembered([...s.past.slice(-60), { objects: s.objects, selected: s.selected }], objects), future: [], stale: true,
    ...(objects.length || !s.events.length ? {} : { events: [] }), ...(objects.length || !s.heights ? {} : { heights: null }), // stops and drawn layer heights belong to what stood on the plate
  });
}
/** what undo returns to while a text is typed */
let shown: SceneObject[] = [], tidying = false;
/**
 * Let go of meshes nobody needs. This waits until the scene has taken over the new list, and looks
 * at the plate as it is by then: several objects may have come in since it was asked for.
 */
function tidy(): void {
  if (tidying) return;
  tidying = true;
  queueMicrotask(() => {
    tidying = false;
    const s = get();
    const rest = s.plates.filter((_, i) => i !== s.plate).flatMap((p) => [p.objects, ...p.past.map((q) => q.objects), ...p.future.map((q) => q.objects)]).flat();
    prune(new Set(geosOf([...s.objects, ...(typing.hold?.() ?? [])])), new Set(geosOf([...rest, ...(typing.hold ? shown : []), ...s.past.flatMap((p) => p.objects), ...s.future.flatMap((p) => p.objects)])));
  });
}
/** Undo steps to keep: as many as fit in 8 million triangles (3 on phones) besides those on the plate. Meshes nobody needs any more are let go. */
function remembered(past: Snap[], objects: SceneObject[]): Snap[] {
  const used = geosOf, live = new Set(used(objects)), asleep = new Set<string>();
  let room = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 3e6 : 8e6, from = past.length;
  while (from > 0) {
    const more = used(past[from - 1].objects).filter((id) => !live.has(id) && !asleep.has(id)), cost = [...new Set(more)].reduce((a, id) => a + (geos.get(id)?.tris ?? 0), 0);
    if (cost > room && from < past.length) break;
    room -= cost; more.forEach((id) => asleep.add(id)); from--;
  }
  tidy();
  return past.slice(from);
}
export function editSelected(f: (o: SceneObject) => SceneObject): void {
  const s = get(), sel = new Set(s.selected);
  if (!sel.size) return;
  edit(s.objects.map((o) => (sel.has(o.id) ? f(o) : o)));
}
/** Apply a transform change and keep the object on the plate if auto-drop is on. */
export const transformSelected = (f: (o: SceneObject) => SceneObject): void => editSelected((o) => { const q = f(o); return get().autoDrop ? dropped(q) : q; });
/** The step to go back to, with the settings only if this step is about them. */
const here = (s: State, like: Snap): Snap => ({ objects: s.objects, selected: s.selected, ...(like.filaments ? { filaments: s.filaments } : {}), ...(like.process ? { process: s.process } : {}), ...(like.heights !== undefined ? { heights: s.heights } : {}) });
/** Changes to objects show in the 3D view, so go there. */
const goTo = (s: State, p: Snap): Partial<State> => ({ ...p, stale: true, ...(s.mode === 'preview' && p.objects !== s.objects ? { mode: 'prepare' as const, playing: false } : {}) });
export function undo(): void {
  if (typing.cancel) { typing.cancel(); return; }
  const s = get(), p = s.past[s.past.length - 1];
  lastSetting = '';
  if (p) set({ ...goTo(s, p), past: s.past.slice(0, -1), future: [here(s, p), ...s.future] });
  if (p?.filaments) fitSlots();
}
export function redo(): void {
  if (typing.cancel) return;
  const s = get(), f = s.future[0];
  lastSetting = '';
  if (f) set({ ...goTo(s, f), future: s.future.slice(1), past: [...s.past, here(s, f)] });
  if (f?.filaments) fitSlots();
}
/** Take over layer heights drawn by hand, as one step to go back to. */
export function drawHeights(next: number[] | null): void {
  const s = get(), heights = next?.some((v) => Math.round(v)) ? next.map(Math.round) : null;
  lastSetting = '';
  if (JSON.stringify(heights) !== JSON.stringify(s.heights)) set({ heights, past: remembered([...s.past.slice(-60), { objects: s.objects, selected: s.selected, heights: s.heights }], s.objects), future: [], stale: true });
}
let lastSetting = '', lastAt = 0;
/** Make a settings change one step to go back to; dragging a color or a number counts as one. */
function bookSetting(key: string, was: Pick<Snap, 'filaments' | 'process'>): void {
  const t = Date.now(), same = key === lastSetting && t - lastAt < 1500;
  lastSetting = key; lastAt = t;
  if (!same && !typing.cancel) set((s) => ({ past: [...s.past.slice(-60), { objects: s.objects, selected: s.selected, ...was }], future: [] }));
}
export const patchProcess = (d: Partial<Process>): void => { bookSetting(`p ${Object.keys(d)}`, { process: get().process }); set((s) => ({ process: { ...s.process, ...d }, stale: true })); };
export const patchPrinter = (d: Partial<Printer>): void => set((s) => ({ printer: { ...s.printer, ...d }, stale: true }));
export const patchFilament = (i: number, d: Partial<Filament>): void => { bookSetting(`f${i} ${Object.keys(d)}`, { filaments: get().filaments }); set((s) => ({ filaments: s.filaments.map((f, k) => (k === i ? { ...f, ...d } : f)), stale: true })); };

export const addEvent = (e: Omit<LayerEvent, 'id'>): void => set((s) => ({ events: [...s.events.filter((q) => Math.abs(q.z - e.z) > 0.01 || q.kind !== e.kind), { ...e, id: `${Date.now().toString(36)}${s.events.length}` }].sort((a, b) => a.z - b.z), stale: true }));
export const removeEvent = (id: string): void => set((s) => ({ events: s.events.filter((e) => e.id !== id), stale: true }));

/** Number of filament slots in use follows the printer. */
export function fitSlots(): void {
  const { filaments, printer } = get(), n = Math.max(1, printer.slots);
  if (filaments.length === n) return;
  set({ filaments: Array.from({ length: n }, (_, i) => filaments[i] ?? { ...FILAMENTS[0], color: SLOT_COLORS[i % SLOT_COLORS.length] }), slotTab: Math.min(get().slotTab, n - 1) });
}

/* ------------------------------------------------------------------ */
/* Preview position                                                     */
/* ------------------------------------------------------------------ */
export const movesIn = (p: Preview, layer: number): number => p.layerStart[layer + 1] - p.layerStart[layer];
export function setLayers(lo: number, hi: number): void {
  const p = get().result?.preview;
  if (!p) return;
  const max = p.layerZ.length - 1;
  hi = Math.max(0, Math.min(max, Math.round(hi))); lo = Math.max(0, Math.min(hi, Math.round(lo)));
  set({ lo, hi, cursor: movesIn(p, hi), playing: false });
}
export function setCursor(c: number): void {
  const { result, hi } = get();
  if (result) set({ cursor: Math.max(0, Math.min(movesIn(result.preview, hi), c)), playing: false });
}
/** Index of the last visible move in the whole file. */
export const globalMove = (s: State): number => (s.result ? s.result.preview.layerStart[s.hi] + Math.ceil(s.cursor) - 1 : -1);
export { FEATURES, geos };
