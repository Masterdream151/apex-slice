/** Owns the slicing worker: start, cancel, progress, results. */
import SliceWorker from '../engine/worker?worker&inline';
import type { WorkerReply, WorkerRequest } from '../engine/worker';
import { Feat } from '../engine/features';
import { tunesOf } from './calib';
import { marksOf } from './marks';
import { skinOf } from './paint';
import { get, isOutside, matrixOf, movesIn, Result, SceneObject, ScenePart, set, toast, typing } from './store';

let worker: Worker | null = null, helpers: Worker[] = [];
/** Threads besides the slicing one. Phones get fewer: every thread needs memory. */
const HELPERS = Math.max(0, Math.min(matchMedia('(pointer: coarse)').matches ? 3 : 7, (navigator.hardwareConcurrency || 2) - 1));
function stop(): void { worker?.terminate(); helpers.forEach((h) => h.terminate()); worker = null; helpers = []; }
/** Helpers start with the first slice, not with the page. */
function hire(): void {
  if (helpers.length || !HELPERS) return;
  const ports: MessagePort[] = [];
  try { for (let i = 0; i < HELPERS; i++) { const c = new MessageChannel(), h = new SliceWorker(); h.onerror = (e) => e.preventDefault(); h.postMessage({ type: 'help', id: 0, port: c.port1 } satisfies WorkerRequest, [c.port1]); helpers.push(h); ports.push(c.port2); } } catch { /* as many as there are */ }
  boot().postMessage({ type: 'helpers', id: 0, ports } satisfies WorkerRequest, ports);
}
let seq = 0;
type Handler = (m: WorkerReply) => void;
const waiting = new Map<number, Handler>();

function boot(): Worker {
  if (worker) return worker;
  worker = new SliceWorker();
  worker.onmessage = (e: MessageEvent<WorkerReply>) => {
    const m = e.data;
    if (m.type === 'progress') { if (get().job) set({ job: { stage: m.stage, f: m.f } }); return; }
    waiting.get(m.id)?.(m); waiting.delete(m.id);
  };
  worker.onerror = (e) => { for (const [id, h] of waiting) h({ type: 'error', id, message: e.message || 'The slicing thread stopped unexpectedly.' }); waiting.clear(); stop(); };
  return worker;
}
const send = (m: WorkerRequest, h: Handler, t: Transferable[] = []): void => { waiting.set(m.id, h); boot().postMessage(m, t); };

/** Services of the viewport; it registers itself here to avoid a circular import. */
export const hooks: { thumbnail?: (w: number, h: number) => string; /** bring the whole plate into view */ fit?: () => void; /** move the picked face by typed values */ face?: (v: import('../viewport/facetool').FaceMove) => void; /** same for the plane of the Lengthen and Cut tools */ plane?: (v: import('../viewport/planetool').PlaneMove) => void; /** and for the shape of the Detail tool */ detail?: (v: import('../viewport/detailtool').DetailMove) => void; edge?: (v: import('../viewport/edgetool').EdgeMove) => void; /** font files dropped on the page */ fonts?: (l: File[]) => Promise<unknown>; /** the writing on a picked piece, and open it for editing */ letters?: (o: SceneObject, p: ScenePart) => import('../app/text').Target | null; rewrite?: (q: import('../app/text').Target) => void; /** the floating text bar, kept beside its text by the viewport */ textBar?: HTMLElement | null; /** to the middle of the face, or into the free part of a small screen */ text?: (v: { centre?: true; show?: 'keys' | 'all' }) => void } = {};

export function slice(): void {
  if (typing.finish) { void typing.finish().then(slice); return; }
  const all = get(), s = { ...all, objects: all.objects.filter((o) => o.parts.some((p) => !p.hidden)) };
  if (s.job) return;
  if (!all.objects.length) { toast('Add a model first, then slice.', 'warn'); return; }
  if (!s.objects.length) { toast('Every piece is hidden. Show at least one, then slice.', 'warn'); return; }
  const out = s.objects.filter((o) => isOutside(o, s.printer));
  if (out.length) { toast(`${out.map((o) => o.name).join(', ')} ${out.length > 1 ? 'reach' : 'reaches'} outside the print volume. Move, scale or arrange, then slice.`, 'bad', 7000); set({ selected: out.map((o) => o.id), mode: 'prepare' }); return; }
  const thumbs = s.process.thumbnails && hooks.thumbnail ? [[300, 300], [96, 96]].map(([w, h]) => ({ w, h, png: hooks.thumbnail!(w, h) })).filter((t) => t.png) : [];
  const d = new Date(), p2 = (n: number): string => String(n).padStart(2, '0');
  const id = ++seq;
  const { printer, filaments, process } = s;
  const name = s.objects.length > 1 ? `${s.objects[0].name} +${s.objects.length - 1}` : s.objects[0].name;
  set({ job: { stage: 'Preparing', f: 0 } });
  hire();
  // Clones share one position array, which lets the slicer compute them once.
  const soups = new Map<ReturnType<typeof skinOf>, Float32Array>();
  const soup = (p: ScenePart): Float32Array => { const k = skinOf(p); return soups.get(k) ?? soups.set(k, k.soup()).get(k)!; };
  send({
    type: 'slice', id,
    job: {
      objects: s.objects.map((o) => ({
        id: o.id, name: o.name, bands: o.bands,
        parts: o.parts.filter((p) => !p.hidden).map((p) => ({ name: p.name, positions: soup(p), matrix: matrixOf(o).elements.slice(), slot: Math.min(p.slot, filaments.length - 1), paint: p.paint, own: o.own || p.own ? { ...o.own, ...p.own } : undefined, marks: p.sup && marksOf(p.sup) })),
      })),
      printer, filaments, process, thumbnails: thumbs, events: s.events.filter((e) => e.tool === null || e.tool < filaments.length), heights: s.heights,
      tune: tunesOf(s.objects.filter((o) => o.test && o.scale[2] === 1 && Math.hypot(o.quat[0], o.quat[1]) < 1e-3).map((o) => o.test!)),
      stamp: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`,
    },
  }, (m) => {
    if (m.type === 'sliced') {
      show({ gcode: m.gcode, preview: m.preview, report: m.report, name, printer, filaments, process });
      for (const w of m.report.warnings) toast(w, 'warn', 9000);
    } else if (m.type === 'error') { set({ job: null }); toast(`Slicing stopped: ${m.message}`, 'bad', 9000); }
  });
}
function show(r: Result): void {
  const hi = r.preview.layerZ.length - 1;
  const hasTool = r.preview.stats.toolChanges > 0;
  set((s) => ({ job: null, result: r, stale: false, mode: 'preview', lo: 0, hi, cursor: movesIn(r.preview, hi), playing: false, colorBy: hasTool && s.colorBy === 'feature' ? 'tool' : s.colorBy === 'tool' && !hasTool ? 'feature' : s.colorBy, hidden: s.hidden & ~(1 << Feat.Custom) }));
}
export function cancelSlice(): void {
  if (!get().job) return;
  stop(); waiting.clear();
  set({ job: null });
  toast('Slicing cancelled.');
}
/** Preview a G-code file from disk (any slicer). */
export function openGcode(name: string, data: Uint8Array): void {
  const { printer, filaments } = get(), id = ++seq;
  set({ job: { stage: 'Reading G-code', f: 0 } });
  send({ type: 'parse', id, gcode: data, printer, filaments }, (m) => {
    if (m.type === 'parsed') show({ gcode: m.gcode, preview: m.preview, report: null, name: name.replace(/\.(gcode|gco|g)$/i, ''), printer, filaments, process: null });
    else if (m.type === 'error') { set({ job: null }); toast(`Could not read ${name}: ${m.message}`, 'bad'); }
  }, [data.buffer as ArrayBuffer]);
}
export function zipInWorker(name: string, data: Uint8Array): Promise<Uint8Array> {
  const id = ++seq;
  return new Promise((ok, no) => send({ type: 'zip', id, name, data }, (m) => (m.type === 'zipped' ? ok(m.data) : no(new Error(m.type === 'error' ? m.message : 'zip failed')))));
}
