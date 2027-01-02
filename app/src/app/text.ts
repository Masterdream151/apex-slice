/**
 * text.ts: typing on a part.
 *
 * While a text is open, the plate always shows the real result: raised text is rebuilt on the
 * spot, text that is cut in goes through the modelling kernel in the background, newest version
 * first. The whole session, from the first tap to Done, is one undo step.
 *
 *   openText()     edit a text, or start one
 *   changeText()   new wording, font, size, mode …
 *   replaceAt()    wipe old baked lettering off a mesh and open an empty text in its place
 *   finishText()   keep it · cancelText() put everything back · removeText() delete it
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { ExPoly } from '../engine/geom';
import type { Tool } from '../engine/solid';
import { allFonts, fontNow, fontsNamed, loadFont } from '../fonts/fontRegistry';
import { Reading, readText, Shape, Sheet, sheetOf } from '../geometry/readText';
import { boundsOf, bridged, draped, eraseRelief, findRelief, Ground, hasIslands, isClosed, lineOf, missing, moved, outlineOf, placement, Relief, strokeOf, TextConfig, textMesh, wrapped, EMBED } from '../geometry/textBuilder';
import { cross, faceAt, unit, V3 } from './face';
import { geos, register, shells, uid } from './geometry';
import { buildMesh } from '../engine/mesh';
import { bareBody, Body, bodyOf, fresh, solid } from './model';
import { axis, frameFrom, local, point, scaleText } from './textframe';
import { Bare, book, dropped, get, SceneObject, ScenePart, set, showLive, Snap, TextEdit, toast, typing } from './store';
import { Topo, topoOf } from './topology';
import { scaledSup } from './marks';

type Style = Pick<TextConfig, 'fontId' | 'size' | 'depth' | 'bevel' | 'alignment' | 'curveRadius' | 'mode' | 'slot' | 'bridges'>;
/** The next new text starts out looking like the last one. */
let style: Style = { fontId: 'barlow-condensed', size: 8, depth: 1, bevel: 0, alignment: 'center', curveRadius: 0, mode: 'emboss', slot: null, bridges: true };
const cuts = (c: TextConfig): boolean => c.mode !== 'emboss';

interface Session {
  from: Snap;
  /** the object without this text, scale applied */
  home: SceneObject;
  /** host without this text but with all others, and the same before any text was cut into it */
  stem: ScenePart; bare: Bare | null;
  /** part that shows the text */
  own: string;
  /** letters this high unless they run off the face; null once a size was chosen by hand */
  auto: number | null;
  room: [number, number, number, number] | null;
  first: TextConfig;
  ready: Promise<void>;
  /** something on the plate already differs from `from` */
  touched: boolean;
}
let now: Session | null = null;

/* ------------------------------------------------------------------ */
/* Preparing                                                            */
/* ------------------------------------------------------------------ */

/** The same object with its scale worked into the meshes and texts, so 1 unit is 1 mm. */
function plain(o: SceneObject): SceneObject {
  if (o.scale.every((v) => v === 1)) return o;
  return {
    ...o, sample: undefined, scale: [1, 1, 1], texts: o.texts?.map((c) => scaleText(c, o.scale)),
    parts: o.parts.map((p) => { const b = bodyOf(o, p); return { ...p, geo: register(b.positions), cuts: undefined, sup: p.sup && scaledSup(p.sup, o.scale), bare: p.bare && fresh(p) ? { geo: register(bareBody(o, p, p.bare).positions), paint: p.bare.cuts ? bareBody(o, p, p.bare).paint : p.bare.paint, with: p.paint } : undefined }; }),
  };
}
const toolOf = async (c: TextConfig, ref: string): Promise<Tool | null> => {
  const font = await loadFont(c.fontId), ex = shapes(outlineOf(font, c), c);
  if (c.wrap) { const positions = ex.length ? wrapOf(ex, c, [ref]).mesh : null; return positions?.length ? { positions } : null; }
  return ex.length ? { positions: solidOf(ex, c, groundOf(ref, c, ex)) } : null;
};
const shapes = (ex: ExPoly[], c: TextConfig): ExPoly[] => (c.mode === 'cutout' && c.bridges ? bridged(ex) : ex);

const trees = new WeakMap<Float32Array, { mesh: THREE.BufferGeometry; bvh: MeshBVH; far: number }>();
function treeOf(geo: string): { bvh: MeshBVH; far: number } {
  const p = geos.get(geo)!.positions;
  let t = trees.get(p);
  if (!t) { const mesh = new THREE.BufferGeometry(); mesh.setAttribute('position', new THREE.BufferAttribute(p, 3)); mesh.computeBoundingSphere(); trees.set(p, (t = { mesh, bvh: new MeshBVH(mesh, { indirect: true } as never), far: mesh.boundingSphere!.radius * 2 + 2 })); }
  return t;
}
/** The surface under a text: height over the text plane at any point, how thick the wall is, how deep "through" must go. */
interface Land extends Ground { height: ((x: number, y: number) => number) | null }
function groundOf(geo: string, c: TextConfig, ex: ExPoly[]): Land {
  const { bvh, far } = treeOf(geo), n = new THREE.Vector3(...axis(c.localMatrix, 2)), down = n.clone().negate(), all = ex.flatMap((e) => e.outer), step = Math.max(1, Math.floor(all.length / 60)), at: [number, number][] = [[0, 0]];
  for (let i = 0; i < all.length; i += step) at.push([all[i].x / 1e4, all[i].y / 1e4]);
  const reach = Math.max(1, ...at.map(([x, y]) => Math.hypot(x, y))) + 1;
  /** height of the surface that faces out, nearest to the text plane; null past the edge */
  const probe = (x: number, y: number): number | null => {
    let z: number | null = null;
    for (const h of bvh.raycast(new THREE.Ray(new THREE.Vector3(...point(c.localMatrix, x, y, reach)), down), THREE.DoubleSide)) { const q = reach - h.distance; if (h.face!.normal.dot(n) > 0.15 && Math.abs(q) < reach && (z === null || Math.abs(q) < Math.abs(z))) z = q; }
    return z;
  };
  let thick = Infinity, mid = 0, through = 0, low = 0, bent = false;
  for (const [x, y] of at) {
    const z = probe(x, y);
    if (z === null) continue;
    const b = bvh.raycastFirst(new THREE.Ray(new THREE.Vector3(...point(c.localMatrix, x, y, z - 0.005)), down), THREE.DoubleSide), t = (b?.distance ?? far) + 0.005;
    low = Math.min(low, z); bent ||= Math.abs(z) > 0.02; thick = Math.min(thick, t); mid ||= t;
    if (t <= mid * 3) through = Math.max(through, t);
  }
  const seen = new Map<string, number>(), height = (x: number, y: number): number => { const k = `${x.toFixed(4)},${y.toFixed(4)}`; let z = seen.get(k); if (z === undefined) seen.set(k, (z = probe(x, y) ?? low)); return z; };
  return { thick: Number.isFinite(thick) ? thick : far, through: Math.min(far, (through || far) + 0.3), height: bent ? height : null };
}
/** The text as a solid in object space, laid over the surface if that is curved. */
function solidOf(ex: ExPoly[], c: TextConfig, g: Land, bevel = 0): Float32Array {
  const { z0, z1 } = placement(c, g), m = textMesh(ex, z0, z1, bevel);
  return moved(g.height ? draped(m, g.height, Math.max(0.5, Math.hypot(c.box[2] - c.box[0], c.box[3] - c.box[1]) / 70)) : m, c.localMatrix);
}

/** A text laid over everything under it, as seen along its frame. `on` are the bodies it may lie on. */
function wrapOf(ex: ExPoly[], c: TextConfig, on: string[]): { mesh: Float32Array; lost: number; span: [number, number]; tooDeep: boolean } {
  const list = on.map(treeOf), m = c.localMatrix, eye = c.eye ?? 1e5, E = new THREE.Vector3(...point(m, 0, 0, eye)), n = new THREE.Vector3(...axis(m, 2)), ray = new THREE.Ray(E.clone(), new THREE.Vector3());
  const first = (): THREE.Intersection | null => { let h: THREE.Intersection | null = null; for (const { bvh } of list) { const q = bvh.raycastFirst(ray, THREE.DoubleSide); if (q && (!h || q.distance < h.distance)) h = q; } return h; };
  /** what the line of sight through this point of the text plane meets first */
  const under = (x: number, y: number): { z: number; lean: number } | null => {
    ray.origin.copy(E); ray.direction.set(...point(m, x, y, 0)).sub(E).normalize();
    const h = first();
    return h && { z: eye + h.distance * ray.direction.dot(n), lean: 1 / Math.max(0.05, Math.abs(h.face!.normal.dot(ray.direction))) };
  };
  const b = boundsOf(ex), all = ex.flatMap((e) => e.outer), step = Math.max(1, Math.floor(all.length / 60)), walls: number[] = [];
  for (let i = 0; i < all.length; i += step) { // how thick the wall is, along the line of sight
    const x = all[i].x / 1e4, y = all[i].y / 1e4, u = under(x, y);
    if (!u) continue;
    ray.origin.addScaledVector(ray.direction, (u.z - 0.01 - eye) / ray.direction.dot(n));
    const back = first();
    if (back) walls.push(back.distance);
  }
  walls.sort((p, q) => p - q);
  const far = Math.max(...list.map((t) => t.far)), mid = walls[walls.length >> 1] ?? far, thin = walls[Math.floor(walls.length * 0.1)] ?? far, through = Math.max(mid, ...walls.filter((v) => v <= mid * 3)) + 0.3, d = c.depth, over = (k: number): number => 0.3 * k;
  const to = c.mode === 'emboss' ? (k: number): number => d * k : over, from = c.mode === 'emboss' ? (k: number): number => -Math.min(EMBED * k, thin / 2) : c.mode === 'cutout' ? (): number => -through : (k: number): number => -d * k;
  const wide = Math.hypot(b[2] - b[0], b[3] - b[1]), r = wrapped(ex, under, from, to, Math.max(0.6, wide / 60), Math.max(0.2, wide / 260), Math.max(3, c.size * 0.8));
  // From the text plane onto the lines of sight: what is further away is as much larger as it looks smaller.
  for (let i = 0; i < r.mesh.length; i += 3) { const k = 1 - r.mesh[i + 2] / eye; r.mesh[i] *= k; r.mesh[i + 1] *= k; }
  return { mesh: r.mesh.length ? moved(r.mesh, m) : r.mesh, lost: r.lost, span: r.span, tooDeep: (c.mode === 'engrave' || c.mode === 'inlay') && d > thin - 0.2 };
}

/** Take the text out of its object and set aside what it is built on. */
async function prepare(s: Session, o: SceneObject, c: TextConfig): Promise<void> {
  const own = o.parts.find((p) => p.text === c.id), host = o.parts.find((p) => p.id === c.hostMeshId)!, others = (o.texts ?? []).filter((t) => t.id !== c.id), more = others.filter((t) => t.hostMeshId === host.id && cuts(t) && !t.baked);
  let stem = host;
  if (host.bare && fresh(host)) {
    s.bare = { geo: host.bare.geo, paint: host.bare.paint, cuts: host.bare.cuts };
    stem = { ...host, ...s.bare, cuts: s.bare.cuts, bare: undefined };
    if (more.length) {
      const tools = (await Promise.all(more.map((t) => toolOf(t, s.bare!.geo)))).filter((t): t is Tool => !!t), r = await solid({ op: 'cut', base: bareBody(o, host, host.bare), tools });
      stem = { ...host, geo: register(r.parts[0].positions), paint: r.parts[0].paint, cuts: undefined, bare: { ...s.bare, with: r.parts[0].paint } };
    }
  } else stem = { ...host, bare: undefined };
  s.stem = stem;
  s.home = { ...o, texts: others.length ? others : undefined, parts: o.parts.filter((p) => p !== own).map((p) => (p === host ? stem : p)) };
}

/** Flat room around the text plane, for letters that should not run over the edge. */
function roomOf(T: Topo, tri: number, m: number[]): Session['room'] {
  const at: V3 = [m[12], m[13], m[14]], f = faceAt(T, tri, at), r: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of f.tris) for (let k = 0; k < 3; k++) { const q = local(m, T.pos.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3)); r[0] = Math.min(r[0], q[0]); r[1] = Math.min(r[1], q[1]); r[2] = Math.max(r[2], q[0]); r[3] = Math.max(r[3], q[1]); }
  return r;
}

/* ------------------------------------------------------------------ */
/* Editing                                                              */
/* ------------------------------------------------------------------ */

/** Show the input at once (a phone only opens its keyboard inside the tap itself), then get ready. */
export function openText(o: SceneObject, c: TextConfig, how: { from: TextEdit['from']; undo?: Snap; auto?: number; room?: Session['room']; /** `c` is in millimetres already */ mm?: boolean; read?: TextEdit['read'] }): void {
  typing.settle?.();
  const g = get(), home = plain(o), was = o.parts.find((p) => p.text === c.id), host = o.parts.find((p) => p.id === c.hostMeshId);
  if (!host) return;
  if (home !== o && !how.mm) c = home.texts?.find((t) => t.id === c.id) ?? scaleText(c, o.scale);
  c = { ...c, full: c.full ?? c.size };
  if (was) c = { ...c, slot: was.slot === host.slot ? null : was.slot }; // the plate list may have changed it
  const s: Session = { from: how.undo ?? { objects: g.objects, selected: g.selected }, home, stem: home.parts.find((p) => p.id === c.hostMeshId)!, bare: null, own: was?.id ?? uid('p'), auto: how.auto ?? null, room: how.room ?? null, first: c, ready: Promise.resolve(), touched: how.from !== 'edit' };
  now = s;
  Object.assign(typing, { hold: () => (now ? [now.home] : []), settle: settleText, cancel: cancelText, finish: finishText });
  set({ tool: 'text', selected: [o.id], text: { obj: o.id, c, from: how.from, info: null, read: how.read } });
  if (how.from === 'replace') show(s, home); // the wiped surface
  s.ready = prepare(s, home, c).catch((e: Error) => { toast(e.message, 'bad', 7000); });
  want(how.from !== 'edit');
}
/** Start a new text on a surface. `m` is its plane. */
export function newText(o: SceneObject, p: ScenePart, T: Topo, tri: number, m: number[]): void {
  const c: TextConfig = { ...style, id: uid('t'), text: 'Text', hostMeshId: p.id, localMatrix: m, surfaceNormal: axis(m, 2), turn: 0, box: [0, 0, 0, 0] };
  openText(o, c, { from: 'new', mm: true, auto: style.size, room: roomOf(T, tri, m) });
}

/**
 * Start a text in a box drawn on the screen. `m` looks at the model the way the person does, `w` and
 * `h` are the size of the box in mm. The letters fill the box until a height is chosen.
 */
export function wrapText(o: SceneObject, p: ScenePart, m: number[], eye: number, w: number, h: number): void {
  const c: TextConfig = { ...style, bevel: 0, curveRadius: 0, id: uid('t'), text: 'Text', hostMeshId: p.id, localMatrix: m, surfaceNormal: axis(m, 2), turn: 0, box: [-w / 2, -h / 2, w / 2, h / 2], size: h, wrap: true, eye };
  openText(o, c, { from: 'new', mm: true, auto: h * 1.5, room: [-w / 1.8, -h / 1.8, w / 1.8, h / 1.8] });
}

let timer = 0, running: Promise<void> | null = null, again = false;
export function changeText(d: Partial<TextConfig>): void {
  const t = get().text;
  if (!t || !now) return;
  if (d.size !== undefined || d.localMatrix || d.turn !== undefined) now.auto = null; // from here on it keeps its size, turned or moved
  if (d.fontId && d.fontId !== t.c.fontId && t.c.fit) d = { ...d, fit: { wide: 1, track: 0, gap: t.c.fit.gap } }; // letter spacing belonged to the other font
  if (d.turn !== undefined && !d.localMatrix) {
    const a = ((d.turn - t.c.turn) * Math.PI) / 180, m = t.c.localMatrix, x = axis(m, 0), y = axis(m, 1), c = Math.cos(a), s = Math.sin(a);
    d = { ...d, localMatrix: frameFrom([0, 1, 2].map((k) => x[k] * c + y[k] * s) as V3, [0, 1, 2].map((k) => y[k] * c - x[k] * s) as V3, axis(m, 2), axis(m, 3)) };
  }
  const { fontId, size, depth, bevel, alignment, curveRadius, mode, slot, bridges } = { ...t.c, ...d };
  style = { ...style, fontId, depth, ...(t.c.wrap ? {} : { bevel, curveRadius }), alignment, mode, slot, bridges, ...(d.size !== undefined ? { size } : {}) };
  set({ text: { ...t, c: { ...t.c, ...d } } });
  if (d.localMatrix) follow(); else want(false);
}
/** Slide the text to another place, or another face. */
export function moveTextTo(m: number[], turn: number, eye?: number): void { changeText({ localMatrix: m, surfaceNormal: axis(m, 2), turn, ...(eye ? { eye } : {}) }); }

/** While it is dragged or turned: rebuild as often as there is time for, not only once the hand rests. */
function follow(): void { again = true; if (!running && !timer) timer = window.setTimeout(() => void run(), 30); }
/** Rebuild soon: 80 ms after the last key, and never two at once. */
function want(soon: boolean): void { clearTimeout(timer); again = true; timer = window.setTimeout(() => void run(), soon ? 0 : 80); }
function run(): Promise<void> {
  clearTimeout(timer); timer = 0;
  return (running ??= (async () => {
    try { while (again && now) { again = false; await build(now); } } finally { running = null; }
  })());
}

function show(s: Session, o: SceneObject): void {
  const g = get(), live = g.objects.find((q) => q.id === o.id) ?? o, m = g.autoDrop ? dropped(o) : o; // stay where the object is now
  s.touched = true;
  showLive(g.objects.map((q) => (q === live ? m : q)), s.from.objects);
}

async function build(s: Session): Promise<void> {
  await s.ready;
  const t = get().text;
  if (s !== now || !t) return;
  let c = t.c, error: string | undefined;
  const font = await loadFont(c.fontId).catch((e: Error) => { toast(e.message, 'bad'); return null; });
  if (!font || s !== now) return;
  if (s.auto) c = { ...c, size: s.auto };
  let ex = outlineOf(font, c), box = boundsOf(ex);
  if (s.auto && s.room && ex.length) { // keep it on the face
    const w = 1.8 * Math.min(-s.room[0], s.room[2]), h = 1.8 * Math.min(-s.room[1], s.room[3]), k = Math.min(1, w / (box[2] - box[0]), h / (box[3] - box[1]));
    if (k < 1 && k > 0.02) { c = { ...c, size: Math.floor(s.auto * k * 20) / 20 || s.auto * k }; ex = outlineOf(font, c); box = boundsOf(ex); }
  }
  c = { ...c, box, ...(s.auto ? { full: c.size } : {}) };
  if (!ex.length) { show(s, s.home); note(s, c, { stroke: 0, islands: false, missing: missing(font, c.text), tooDeep: false }); return; }
  const ref = s.bare?.geo ?? s.stem.geo, cut = shapes(ex, c), wrap = c.wrap ? wrapOf(cut, c, [ref, ...(c.mode === 'emboss' ? s.home.parts.filter((p) => p.id !== s.stem.id && !p.hidden && !p.text).map((p) => p.geo) : [])]) : null, g = wrap ? null : groundOf(ref, c, ex), hostSlot = s.stem.slot, name = c.text.trim().split('\n')[0].slice(0, 24) || 'Text';
  const info: TextEdit['info'] = { stroke: strokeOf(ex), islands: c.mode === 'cutout' && hasIslands(cut), missing: missing(font, c.text), tooDeep: wrap ? wrap.tooDeep : (c.mode === 'engrave' || c.mode === 'inlay') && c.depth > g!.thick - 0.2, lost: wrap?.lost };
  if (wrap) c = { ...c, span: wrap.span };
  let host = s.stem, own: ScenePart | null = null;
  const mesh = wrap ? wrap.mesh : solidOf(cut, c, g!, c.mode === 'emboss' ? c.bevel : 0);
  if (wrap && !mesh.length) error = 'There is nothing under these letters. Drag the text onto the item.';
  else if (!isClosed(mesh)) error = 'These letters could not be made into a clean solid. Try another font or size.';
  else if (c.mode === 'emboss') own = { id: s.own, name, geo: register(mesh, undefined, !!wrap || !!g?.height), slot: c.slot ?? hostSlot, text: c.id };
  else {
    try {
      const r = await solid({ op: c.mode === 'inlay' ? 'inlay' : 'cut', base: bodyOf(s.home, s.stem), tools: [{ positions: mesh }] });
      if (s !== now) return;
      const b: Bare = s.bare ?? { geo: s.stem.geo, paint: s.stem.paint, cuts: s.stem.cuts };
      host = { ...s.stem, geo: register(r.parts[0].positions), paint: r.parts[0].paint, cuts: undefined, bare: { geo: b.geo, paint: b.paint, cuts: b.cuts, with: r.parts[0].paint } };
      if (c.mode === 'inlay' && r.parts[1]?.positions.length) own = { id: s.own, name, geo: register(r.parts[1].positions, undefined, !!wrap || !!g?.height), slot: c.slot ?? hostSlot, text: c.id };
    } catch (e) { error = (e as Error).message; }
  }
  if (s !== now) return;
  const parts = s.home.parts.map((p) => (p.id === s.stem.id ? host : p));
  if (own) parts.push(own);
  if (error) { show(s, s.home); note(s, c, { ...info, error }); return; }
  const live = get().objects.find((o) => o.id === s.home.id);
  show(s, { ...s.home, pos: live ? [live.pos[0], live.pos[1], s.home.pos[2]] : s.home.pos, sample: undefined, parts, texts: [...(s.home.texts ?? []), c] });
  note(s, c, info);
}
/** Tell the editor what came out, unless the person typed on in the meantime. */
function note(s: Session, c: TextConfig, info: TextEdit['info']): void { if (s === now) set((g) => (g.text ? { text: { ...g.text, info, c: { ...g.text.c, box: c.box, span: c.span, ...(s.auto ? { size: c.size, full: c.size } : {}) } } } : {})); }

function over(): void { clearTimeout(timer); timer = 0; now = null; again = false; delete typing.hold; delete typing.settle; delete typing.cancel; delete typing.finish; set({ text: null }); }
/** End typing with what is on the plate. */
function settleText(): void {
  const s = now, t = get().text;
  if (!s || !t) return;
  over();
  const same = (t.from === 'edit' || (t.from === 'replace' && !!s.first.text && !!t.read)) && (['text', 'fontId', 'size', 'depth', 'bevel', 'alignment', 'curveRadius', 'mode', 'slot', 'bridges', 'turn', 'mirrorX', 'mirrorY'] as const).every((k) => (t.c[k] || false) === (s.first[k] || false)) && t.c.localMatrix.every((v, i) => v === s.first.localMatrix[i]);
  if (!s.touched) return;
  if (same || (t.from === 'new' && !t.c.text.trim())) set({ objects: s.from.objects }); else book(s.from);
}
/** Keep the text, including keys pressed a moment ago. */
export async function finishText(): Promise<void> {
  const s = now;
  if (!s) return;
  if (again || running) await run();
  if (s !== now) return;
  const t = get().text!;
  settleText();
  if (t.from === 'replace' && !t.c.text.trim()) toast('The old text is gone. Undo brings it back.', 'info', 3600);
}
/** Put everything back as it was before the text was opened. */
export function cancelText(): void {
  const s = now;
  if (!s) return;
  over();
  if (s.touched) set({ objects: s.from.objects, selected: s.from.selected, stale: true });
}
/** Delete the open text. */
export async function removeText(): Promise<void> {
  const s = now, t = get().text;
  if (!s || !t) return;
  await s.ready;
  if (s !== now) return;
  if (t.from === 'new') { cancelText(); return; }
  show(s, s.home);
  over(); book(s.from);
  toast('Text deleted. Undo brings it back.', 'info', 3200);
}

/* ------------------------------------------------------------------ */
/* Which text is this?                                                  */
/* ------------------------------------------------------------------ */

/** The text at a point of an object (in mm, object space), raised or cut in. */
export function textAt(o: SceneObject, p: ScenePart, at: V3): TextConfig | null {
  const own = p.text && o.texts?.find((t) => t.id === p.text);
  if (own) return own;
  for (const t of o.texts ?? []) {
    const c = scaleText(t, o.scale), q = local(c.localMatrix, at), e = 0.4;
    if (c.wrap && c.span) { const k = 1 - q[2] / (c.eye ?? 1e5); q[0] /= k; q[1] /= k; if (q[0] > c.box[0] - e && q[0] < c.box[2] + e && q[1] > c.box[1] - e && q[1] < c.box[3] + e && (c.mode === 'cutout' ? q[2] < c.span[1] + e : q[2] > c.span[0] - c.depth * 3 - e && q[2] < c.span[1] + c.depth * 3 + e)) return t; continue; }
    if (q[0] > c.box[0] - e && q[0] < c.box[2] + e && q[1] > c.box[1] - e && q[1] < c.box[3] + e && q[2] < c.depth + e && (c.mode === 'cutout' || q[2] > -c.depth - e - Math.hypot(c.box[2], c.box[3]) / 2)) return t;
  }
  return null;
}
/** Can its settings still be changed directly? If not, its shape is wiped off and written anew. */
export const live = (o: SceneObject, c: TextConfig): boolean => { const h = o.parts.find((p) => p.id === c.hostMeshId); return !!h && !c.baked && (!cuts(c) || fresh(h)); };

/* ------------------------------------------------------------------ */
/* Smart Replace                                                        */
/* ------------------------------------------------------------------ */

export interface Target { o: SceneObject; p: ScenePart; T: Topo; tri: number; at: V3; /** direction of writing as seen by the person */ right: V3; /** corners of the dragged box, on the surface */ box?: V3[] }
/** Wipe old lettering off and open a text of the same size in its place. False if there is none. */
export async function replaceAt(q: Target, known: Letters | null = lettersAt(q)): Promise<boolean> {
  const wait = lettersWait();
  if (wait) { await wait; known = await lettersSoon(q); }
  typing.settle?.();
  const s = get(), undo: Snap = { objects: s.objects, selected: s.selected }, r = known?.loose ? null : findRelief(q.T, q.tri, q.at, q.right, q.box);
  if (r) { const b = eraseRelief(q.T, r, bodyOf(q.o, q.p).paint); start(q, { ...q.p, ...skin(b) }, r, undo, [], null, known?.reading); return true; }
  if (loosePart(q, undo, known?.reading)) return true;
  const whole = await fused(q);
  if (whole) { const f = findRelief(whole.T, whole.tri, whole.at, q.right, q.box); if (f) { const look = (): Reading | null => read(reliefShape(whole.T, f), f.frame, q.right); let seen = look(); for (let i = 0, w = lettersWait(); w && i < 12; i++, w = lettersWait()) { await w; seen = look(); } start({ ...q, o: whole.o }, { ...whole.p, ...skin(eraseRelief(whole.T, f, bodyOf(whole.o, whole.p).paint)) }, f, undo, [], null, seen); return true; } }
  return q.box ? patch(q, undo) : false;
}
/** Letters that were only pushed into the part as loose shells, melted together with it. Null if it is one piece already. */
async function fused(q: Target): Promise<{ o: SceneObject; p: ScenePart; T: Topo; tri: number; at: V3 } | null> {
  await Promise.resolve(); // let the clean-up after the last step pass
  const o = plain(q.o), p = o.parts.find((k) => k.id === q.p.id)!, b = bodyOf(o, p), all = b.paint ? [] : shells(b.positions);
  if (all.length < 2 || all.length > 200) return null;
  const size = new Map(all.map((s) => [s, buildMesh(s).stats.volume])), [base, ...rest] = all.sort((x, y) => size.get(y)! - size.get(x)!);
  if (rest.some((s) => size.get(s)! <= 0)) return null; // a hollow inside, not a letter
  try {
    const r = await solid({ op: 'join', base: { positions: base }, tools: rest.map((positions) => ({ positions })) }), n = { ...p, geo: register(r.parts[0].positions), paint: undefined, cuts: undefined, bare: undefined }, at = q.box ? q.box[0] : q.at;
    return { o, p: n, T: topoOf(r.parts[0].positions), tri: nearest(n.geo, at), at };
  } catch { return null; }
}
const skin = (b: Body): Partial<ScenePart> => ({ geo: register(b.positions), paint: b.paint, cuts: undefined, bare: undefined });

/** Open the replacement on `host`, which already lost its old letters. */
function start(q: Target, host: ScenePart, r: Pick<Relief, 'frame' | 'width' | 'height' | 'depth'> & { mode: TextConfig['mode'] } & { line?: number }, undo: Snap, gone: string[] = [], slot: number | null = null, told: Reading | null = null, named?: string): void {
  const o = plain(q.o), n = axis(r.frame, 2), hint = (q.o.texts ?? []).map((t) => scaleText(t, q.o.scale)).find((t) => { const d = local(r.frame, axis(t.localMatrix, 3)); return axis(t.localMatrix, 2).every((v, k) => Math.abs(v - n[k]) < 0.02) && Math.abs(d[0]) < r.width / 2 + 0.5 && Math.abs(d[1]) < r.height / 2 + 0.5 && Math.abs(d[2]) < 3; });
  const base: SceneObject = { ...o, sample: undefined, texts: o.texts?.filter((t) => t.id !== hint?.id).map((t) => (t.hostMeshId === host.id && cuts(t) ? { ...t, baked: true } : t)), parts: o.parts.filter((p) => !gone.includes(p.id)).map((p) => (p.id === host.id ? host : p)) };
  const depth = r.mode === 'cutout' ? style.depth : Math.max(0.2, Math.round(r.depth * 20) / 20);
  const c: TextConfig = !hint && told && (told.score > POOR || named)
    ? { ...style, id: uid('t'), text: told.text, fontId: told.fontId, hostMeshId: host.id, localMatrix: turnedFrame(r.frame, told), surfaceNormal: n, turn: 0, box: [-r.width / 2, -r.height / 2, r.width / 2, r.height / 2], mode: r.mode, depth, bevel: 0, curveRadius: 0, size: Math.round(told.size * 1000) / 1000, fit: told.fit, alignment: told.alignment, slot }
    : hint
    ? { ...hint, id: uid('t'), hostMeshId: host.id, localMatrix: r.frame, surfaceNormal: n, baked: undefined }
    : { ...style, id: uid('t'), text: '', hostMeshId: host.id, localMatrix: r.frame, surfaceNormal: n, turn: 0, box: [-r.width / 2, -r.height / 2, r.width / 2, r.height / 2], mode: r.mode, depth, bevel: 0, curveRadius: 0, size: Math.round((r.line ?? r.height) * 20) / 20, slot };
  const T = topoOf(geos.get(host.geo)!.positions), at = axis(r.frame, 3), tri = nearest(host.geo, at);
  set({ objects: undo.objects.map((k) => (k.id === base.id ? base : k)) });
  openText(base, c, { from: 'replace', undo, read: hint ? undefined : { how: !told || (told.score <= POOR && !named) ? 'none' : told.score > SAME ? 'same' : 'close', fontId: c.fontId, named }, auto: hint || c.text ? undefined : c.size, room: tri < 0 ? null : roomOf(T, tri, r.frame) });
}
const nearest = (geo: string, at: V3): number => treeOf(geo).bvh.closestPointToPoint(new THREE.Vector3(...at))?.faceIndex ?? -1;

/** Lettering that is a part of its own, as in many 3MF files: take that part off. */
function loosePart(q: Target, undo: Snap, told?: Reading | null): boolean {
  const l = looseLetters(q);
  if (!l) return false;
  const { o, host, take, frame, hi, lo, w } = l, T = topoOf(geos.get(host.geo)!.positions), raised = hi > 0.05, O = axis(frame, 3), X = axis(frame, 0);
  // Level lettering leaves a pocket behind; close it too.
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => point(frame, x * (w.w / 2 + 0.2), y * (w.h / 2 + 0.2), 0)), pocket = raised ? null : findRelief(T, nearest(host.geo, l.from), O, X, corners), body = pocket && eraseRelief(T, pocket, bodyOf(o, host).paint);
  const slot = take[0].slot;
  start({ ...q, o }, body ? { ...host, ...skin(body) } : { ...host }, { frame, width: w.w, height: w.h, mode: raised ? 'emboss' : 'inlay', depth: raised ? hi : -lo }, undo, take.map((p) => p.id), slot === host.slot ? null : slot, told, take.find((p) => p.words)?.words?.font);
  return true;
}
interface Loose { o: SceneObject; host: ScenePart; take: ScenePart[]; frame: number[]; hi: number; lo: number; w: ReturnType<typeof lineOf>; from: V3 }
function looseLetters(q: Target): Loose | null {
  if (q.o.parts.length < 2) return null;
  const o = plain(q.o), size = (p: ScenePart): number => { const s = geos.get(p.geo)!.geometry.boundingBox!.getSize(new THREE.Vector3()); return s.x * s.y * s.z; }, host = o.parts.reduce((a, b) => (size(b) > size(a) ? b : a));
  const letters = o.parts.filter((p) => p !== host && size(p) < size(host) * 0.5), mid = (p: ScenePart): V3 => { const v = geos.get(p.geo)!.geometry.boundingBox!.getCenter(new THREE.Vector3()); return [v.x, v.y, v.z]; };
  if (!letters.length || (!q.box && !letters.some((p) => p.id === q.p.id))) return null;
  const from: V3 = q.box ? [0, 1, 2].map((k) => q.box!.reduce((a, p) => a + p[k], 0) / 4) as V3 : q.at, T = topoOf(geos.get(host.geo)!.positions), tri = nearest(host.geo, from);
  if (tri < 0) return null;
  const n: V3 = [T.nor[tri * 3], T.nor[tri * 3 + 1], T.nor[tri * 3 + 2]], dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], d = dot([T.pos[tri * 9], T.pos[tri * 9 + 1], T.pos[tri * 9 + 2]], n);
  let u = q.right.map((v, k) => v - dot(q.right, n) * n[k]) as V3;
  u = Math.hypot(...u) > 0.1 ? unit(u) : unit(cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], n));
  const v = cross(n, u), rect = (p: ScenePart): { pts: [number, number][]; b: number[]; lo: number; hi: number } => { const P = geos.get(p.geo)!.positions, pts: [number, number][] = [], b = [Infinity, Infinity, -Infinity, -Infinity]; let lo = Infinity, hi = -Infinity; for (let i = 0; i < P.length; i += 3) { const w: V3 = [P[i], P[i + 1], P[i + 2]], x = dot(w, u), y = dot(w, v), z = dot(w, n) - d; pts.push([x, y]); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); lo = Math.min(lo, z); hi = Math.max(hi, z); } return { pts, b, lo, hi }; };
  const all = letters.map((p) => ({ p, ...rect(p) })), B = q.box?.map((p) => [dot(p, u), dot(p, v)]);
  let take = B ? all.filter((l) => { const m = mid(l.p), x = dot(m, u), y = dot(m, v), xs = B.map((k) => k[0]), ys = B.map((k) => k[1]); return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys); }) : all.filter((l) => l.p.id === q.p.id);
  if (!take.length) return null;
  if (!B && !take[0].p.words) for (let i = 0; i < take.length; i++) for (const l of all) if (!take.includes(l) && Math.abs(l.hi - take[i].hi) < 0.2) { const a = take[i].b, b = l.b; if (Math.hypot(Math.max(a[0] - b[2], b[0] - a[2], 0), Math.max(a[1] - b[3], b[1] - a[3], 0)) < Math.max(a[3] - a[1], b[3] - b[1]) * 0.75) take = [...take, l]; }
  const hi = Math.max(...take.map((l) => l.hi)), lo = Math.min(...take.map((l) => l.lo)), w = lineOf(take.flatMap((l) => l.pts)), c = Math.cos(w.angle), s = Math.sin(w.angle), X = [0, 1, 2].map((k) => u[k] * c + v[k] * s) as V3, Y = cross(n, X), O = [0, 1, 2].map((k) => u[k] * w.x + v[k] * w.y + n[k] * d) as V3, frame = frameFrom(X, Y, n, O);
  return { o, host, take: take.map((l) => l.p), frame, hi, lo, w, from };
}

/* ---- reading what is there ---- */
/** Above SAME the font covers the old letters as well as its own would; under POOR the words are a guess. */
const SAME = 0.9, POOR = 0.62;
const own = new Map<string, Sheet>();
/**
 * The pictures of all letters and the font files are only fetched when somebody has writing read.
 * Until then a reading is unfinished: `short` names what it lacked, lettersWait() gets it.
 */
let alphabet: (() => Sheet[]) | null = null;
const short = new Set<string>(), gone = new Set<string>(), BOOK = '';
const nowFont: typeof fontNow = (id) => { const f = fontNow(id); if (!f && !gone.has(id)) short.add(id); return f; };
export const openBook = (): Promise<void> => import('../fonts/glyphSheet').then((m) => { alphabet = m.sheets; });
/** Null if the last reading had all it needed, else a promise for the rest. */
export function lettersWait(): Promise<unknown> | null {
  if (!short.size) return null;
  const l = [...short]; short.clear();
  return Promise.all(l.map((id) => (id === BOOK ? openBook() : loadFont(id).then(() => undefined)).catch(() => { gone.add(id); setTimeout(() => gone.delete(id), 20000); })));
}
/** lettersAt() that fetches what it lacks. */
export async function lettersSoon(q: Target, quick = false): Promise<Letters | null> {
  for (let i = 0; i < 12; i++) { const l = lettersAt(q, quick), w = lettersWait(); if (!w) return l; await w; }
  return lettersAt(q, quick);
}
/** Your own fonts first: if one of them fits, it is the one. */
function library(): Sheet[] {
  const mine = allFonts().filter((e) => e.category === 'mine').flatMap((e) => { const f = fontNow(e.id); if (!f) return []; let q = own.get(e.id); if (!q) own.set(e.id, (q = sheetOf(e.id, f))); return [q]; });
  if (!alphabet && !gone.has(BOOK)) short.add(BOOK);
  return [...mine, ...(alphabet?.() ?? [])];
}
function read(shape: Shape, frame: number[], right: V3, words?: ScenePart['words'], patience?: number): Reading | null {
  const x = axis(frame, 0), y = axis(frame, 1), d = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], seen = Math.atan2(d(right, y), d(right, x)), turns = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const off = (a: number): number => Math.abs(Math.atan2(Math.sin(a - seen), Math.cos(a - seen)));
  // Writing mostly runs along the sides of the model; the tightest box around it is the second guess. As the person sees it comes first.
  const n = axis(frame, 2), side: V3 = Math.abs(n[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0], a0 = Math.atan2(d(side, y), d(side, x)), order = (l: number[]): number[] => l.sort((a, b) => off(a) - off(b)), A = order(turns.map((t) => t + a0)), B = order(turns.slice()), far = Math.abs(Math.atan2(Math.sin(4 * a0), Math.cos(4 * a0))) / 4 > 0.004;
  const angles = far ? [A[0], B[0], A[1], A[2], A[3], B[1], B[2], B[3]] : A;
  return readText(shape, angles, library(), nowFont, words && { text: words.text, fonts: fontsNamed(words.font, words.bold) }, patience);
}
const turnedFrame = (m: number[], r: Reading): number[] => { const c = Math.cos(r.angle), s = Math.sin(r.angle), x = axis(m, 0), y = axis(m, 1); return frameFrom([0, 1, 2].map((k) => x[k] * c + y[k] * s) as V3, [0, 1, 2].map((k) => y[k] * c - x[k] * s) as V3, axis(m, 2), point(m, r.x, r.y, 0)); };
/** Triangles that look out of the surface, laid flat in the text plane. */
function facing(P: ArrayLike<number>, m: number[], pick?: Iterable<number>, away = 0): Float64Array {
  const out: number[] = [], n = axis(m, 2), add = (t: number): void => {
    const i = t * 9, a = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]] as V3, b = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]] as V3, w = cross(a, b);
    if (w[0] * n[0] + w[1] * n[1] + w[2] * n[2] > 0.3 * Math.hypot(...w)) {
      const q = [0, 3, 6].map((k) => local(m, [P[i + k], P[i + k + 1], P[i + k + 2]]));
      if ((Math.abs(q[0][2]) + Math.abs(q[1][2]) + Math.abs(q[2][2])) / 3 >= away) for (const v of q) out.push(v[0], v[1]);
    }
  };
  if (pick) for (const t of pick) add(t); else for (let t = 0; t < P.length / 9; t++) add(t);
  return Float64Array.from(out);
}
function reliefShape(T: Topo, r: Relief): Shape {
  if (r.mode !== 'cutout') return { tris: facing(T.pos, r.frame, r.tris, r.depth * 0.15) }; // the middle of an O is level with the surface
  const rim: number[] = []; // cut through: there is only the edge to go by
  for (const t of r.tris) for (let k = 0; k < 3; k++) { const c = T.nb[t * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3); if (q >= 0 && r.face.mask[q]) for (const j of [k, (k + 1) % 3]) { const p = local(r.frame, T.pos.subarray(t * 9 + j * 3, t * 9 + j * 3 + 3)); rim.push(p[0], p[1]); } }
  return { rim: Float64Array.from(rim) };
}
export interface Letters { /** a part of its own, not a shape in the surface */ loose: boolean; reading: Reading | null; /** surely writing, not a row of studs or a ring */ sure: boolean }
let lately: { key: string; tris: number; geo: string; all: string; patient: boolean; l: Letters } | null = null;
/** What is written at a tapped spot or in a dragged box. Null if nothing there stands out or is cut in. `quick` gives up early, for a look in passing. */
export function lettersAt(q: Target, quick = false): Letters | null {
  short.clear();
  if (q.T.n > 400000) return null;
  const all = q.o.parts.map((p) => p.geo).join(), key = q.box ? q.box.flat().map((v) => v.toFixed(1)).join() : `${q.p.id}`;
  if (lately && lately.key === key && lately.all === all && (lately.tris === q.tri || q.box) && (lately.patient || quick)) return lately.l;
  const time = quick ? 300 : 1000, r = findRelief(q.T, q.tri, q.at, q.right, q.box);
  const wrap = (reading: Reading | null, loose: boolean, told = false): Letters => { const text = reading?.text.replace(/\s/g, '') ?? ''; return { loose, reading, sure: !!reading && (told || (reading.score > 0.74 && text.length > 1 && /[^\-Il1|_.,oO0'!:]/.test(text))) }; };
  const part = looseLetters(q), w = part?.take.find((p) => p.words)?.words;
  let l = r && !w ? wrap(read(reliefShape(q.T, r), r.frame, q.right, undefined, time), false) : null;
  if (part && !l?.sure) {
    const P = part.take.map((p) => facing(geos.get(p.geo)!.positions, part.frame)), tris = new Float64Array(P.reduce((a, p) => a + p.length, 0));
    let at = 0;
    for (const p of P) { tris.set(p, at); at += p.length; }
    const n = wrap(tris.length ? read({ tris }, part.frame, q.right, w, time) : null, true, !!w);
    if (!l || n.sure) l = n;
  }
  if (!l) return null;
  if (!short.size) lately = { key, tris: q.tri, geo: q.p.geo, all, patient: !quick || (l.reading?.score ?? 0) > 0.95, l };
  return l;
}

/**
 * When the letters cannot be told apart from the part (they are melted into other shapes, or are
 * loose shells pushed into it), level the whole box: shave off what stands out, fill what is sunk.
 */
async function patch(q: Target, undo: Snap): Promise<boolean> {
  await Promise.resolve(); // let the clean-up after the last step pass
  const o = plain(q.o), p = o.parts.find((k) => k.id === q.p.id)!, box = q.box!, n: V3 = [q.T.nor[q.tri * 3], q.T.nor[q.tri * 3 + 1], q.T.nor[q.tri * 3 + 2]], X = unit([0, 1, 2].map((k) => box[1][k] - box[0][k]) as V3), Y = cross(n, X), O = [0, 1, 2].map((k) => box.reduce((a, b) => a + b[k], 0) / 4) as V3, frame = frameFrom(X, Y, n, O);
  const pts = box.map((b) => local(frame, b)), hw = Math.min(...pts.map((b) => Math.abs(b[0]))), hh = Math.min(...pts.map((b) => Math.abs(b[1]))), { bvh, far } = treeOf(p.geo), down = new THREE.Vector3(-n[0], -n[1], -n[2]), N = 26, hits: [number, number, number][] = [];
  const wall = bvh.raycastFirst(new THREE.Ray(new THREE.Vector3(...point(frame, -hw, -hh, -0.01)), down), THREE.DoubleSide)?.distance ?? far;
  let hi = 0, lo = 0;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = hw * ((2 * i) / N - 1), y = hh * ((2 * j) / N - 1), h = bvh.raycastFirst(new THREE.Ray(new THREE.Vector3(...point(frame, x, y, 25)), down), THREE.DoubleSide), z = h ? 25 - h.distance : -wall;
    if (z > 24) continue;
    if (z > 0.05) hi = Math.max(hi, z); else if (z < -0.05) lo = Math.min(lo, Math.max(z, -wall));
    if (Math.abs(z) > 0.05) hits.push([x, y, z]);
  }
  if (!hits.length) return false;
  const raised = hits.filter((h) => h[2] > 0).length * 2 >= hits.length, loops: [number, number][][] = [[[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]], xs = hits.map((h) => h[0]), ys = hits.map((h) => h[1]);
  try {
    let b: Body = bodyOf(o, p);
    if (hi) b = (await solid({ op: 'cut', base: b, tools: [{ loops, frame, z0: 0, z1: hi + 0.5 }] })).parts[0];
    if (lo) b = (await solid({ op: 'join', base: b, tools: [{ loops, frame, z0: lo, z1: 0 }] })).parts[0];
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    start({ ...q, o }, { ...p, ...skin(b) }, { frame: frameFrom(X, Y, n, point(frame, cx, cy, 0)), width: Math.max(...xs) - Math.min(...xs), height: Math.max(2, Math.max(...ys) - Math.min(...ys)), mode: raised ? 'emboss' : lo <= -wall + 0.02 ? 'cutout' : 'engrave', depth: raised ? hi : -lo }, undo);
    return true;
  } catch (e) { toast((e as Error).message, 'bad', 7000); return false; }
}

/** Another object with the same looks; its texts get ids of their own. */
export function twin(o: SceneObject): SceneObject {
  const part = new Map(o.parts.map((p) => [p.id, uid('p')])), text = new Map((o.texts ?? []).map((t) => [t.id, uid('t')]));
  return { ...o, id: uid('o'), parts: o.parts.map((p) => ({ ...p, id: part.get(p.id)!, text: p.text && text.get(p.text) })), texts: o.texts?.map((t) => ({ ...t, id: text.get(t.id)!, hostMeshId: part.get(t.hostMeshId)! })) };
}

