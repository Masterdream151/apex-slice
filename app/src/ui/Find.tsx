/** Find.tsx: the search behind the magnifying glass. One list of everything that can be done, set or picked. */
import { Box, BookOpen, CornerDownLeft, Droplets, Printer as PrinterIcon, Search, SlidersHorizontal, Wrench, X, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addSample, addTest, autoArrange, cloneSelected, exportGcode, exportModel, removeSelected } from '../app/actions';
import { BASICS } from '../app/basics';
import { addBasic } from '../app/combine';
import { orientSelected } from '../app/orient';
import { addPlate } from '../app/plates';
import { HELP, NEWS } from '../app/report';
import { slice } from '../app/slicer';
import { fitSlots, get, patchFilament, redo, set, State, toast, Tool, undo, useApp } from '../app/store';
import { FILAMENTS, PRINTERS } from '../engine/settings';
import { SAMPLES } from '../samples';
import { cx, IconButton } from './bits';
import { FILAMENT_SECTIONS, PRINTER_SECTIONS, PROCESS_SECTIONS } from './schema';

interface Item { kind: 'Tool' | 'Do' | 'Setting' | 'Printer' | 'Filament' | 'On the plate' | 'How-to'; name: string; note?: string; words?: string; go: () => void }
const ICON = { Tool: Wrench, Do: Zap, Setting: SlidersHorizontal, Printer: PrinterIcon, Filament: Droplets, 'On the plate': Box, 'How-to': BookOpen } as const;

const tool = (t: Tool, more: Partial<State> = {}): void => {
  const s = get();
  if (!s.objects.length) { toast('Add a model first, then use this tool on it.', 'info', 3500); return; }
  set({ mode: 'prepare', playing: false, tool: t, menu: true, side: 'tool', selected: s.selected.length ? s.selected : [s.objects[0].id], ...more });
};
const brush = (what: State['brush']['what']): void => { const b = get().brush; tool('paint', { brush: what === 'color' ? { ...b, what } : { ...b, what, kind: 'brush', mark: what === 'seam' ? 3 : 1 } }); };
const need = (f: () => unknown) => (): void => { if (!get().objects.length) toast('There is nothing on the plate yet.', 'info', 3000); else void f(); };
const picked = (f: () => unknown) => (): void => { const s = get(); if (!s.objects.length) { toast('There is nothing on the plate yet.', 'info', 3000); return; } if (!s.selected.length) set({ selected: [s.objects[0].id] }); void f(); };

const TOOLS: Item[] = ([
  ['Move', 'move', 'position place slide center drop bed', 'Put it somewhere else'], ['Rotate', 'rotate', 'turn spin angle degrees', 'Turn the model'], ['Scale', 'scale', 'size resize bigger smaller percent inch mm', 'Make it larger or smaller'], ['Lay flat', 'flat', 'orient side bed down face', 'Choose the face it stands on'],
  ['Push or pull a face', 'face', 'extrude thicker thinner edit wall stretch surface', 'Make a part thicker, thinner or wider'], ['Round or bevel edges', 'edge', 'fillet chamfer corner smooth', 'Soften sharp edges'], ['Lengthen', 'stretch', 'longer shorter extend elongate', 'Longer or shorter without stretching details'], ['Cut', 'cut', 'split half divide dovetail pins joint saw', 'Cut in parts, with pins or dovetails'],
  ['Smooth', 'smooth', 'sand polish soften even bumps facets rough round brush finger low poly noise', 'With a brush, or all of it at once'], ['Hollow out', 'hollow', 'shell empty inside drain holes plugs resin wall', 'Even walls, drain holes'], ['Hole, shape or logo', 'detail', 'screw countersink nut insert picture image svg emblem circle slot magnet', 'Screw holes, shapes, pictures'], ['Text', 'text', 'letters words name font write label engrave emboss', 'Write on a surface'], ['Layer height', 'layers', 'variable adaptive quality speed thin thick fine coarse draw paint steps lines profile', 'Thin layers on slopes, thick ones on walls'], ['Measure', 'measure', 'ruler distance diameter thickness dimension', 'Thickness, diameter, distance'],
] as const).map(([name, t, words, note]) => ({ kind: 'Tool', name, note, words, go: () => tool(t) }));
const MORE: Item[] = [
  { kind: 'Tool', name: 'Paint colors', note: 'Color parts of a surface', words: 'filament multicolor brush fill', go: () => brush('color') },
  { kind: 'Tool', name: 'Paint supports', note: 'Choose where supports go', words: 'overhang block add', go: () => brush('support') },
  { kind: 'Tool', name: 'Paint the seam', note: 'Choose where layers start', words: 'zits line mark hide', go: () => brush('seam') },
];
const actions = (openFile: () => void, about: () => void): Item[] => [
  { kind: 'Do', name: 'Import a model', note: 'STL, 3MF, STEP, OBJ', words: 'open file load add upload', go: openFile },
  { kind: 'Do', name: 'Slice plate', words: 'gcode layers preview start', go: () => slice() },
  { kind: 'Do', name: 'Export STL', note: 'Everything on the plate', words: 'save download', go: need(() => exportModel('stl', 'plate')) },
  { kind: 'Do', name: 'Save project', note: '3MF with colors and settings', words: '3mf download', go: need(() => exportModel('3mf', 'plate')) },
  { kind: 'Do', name: 'Export G-code', words: 'save download print', go: () => { if (get().result && !get().stale) void exportGcode(); else toast('Slice the plate first.', 'info', 3000); } },
  { kind: 'Do', name: 'Send to printer', words: 'wifi network klipper octoprint creality', go: () => { if (get().result && !get().stale) set({ sending: true }); else toast('Slice the plate first.', 'info', 3000); } },
  { kind: 'Do', name: 'Arrange plate', words: 'sort space auto layout', go: need(autoArrange) },
  { kind: 'Do', name: 'Find the best side', note: 'Turns the model for fewer supports', words: 'orient auto rotate', go: picked(orientSelected) },
  { kind: 'Do', name: 'Clone', words: 'copy duplicate', go: picked(() => cloneSelected(1)) },
  { kind: 'Do', name: 'Delete', words: 'remove trash', go: need(removeSelected) },
  { kind: 'Do', name: 'Back (undo)', words: 'undo revert mistake', go: undo }, { kind: 'Do', name: 'Forward (redo)', words: 'redo again', go: redo },
  { kind: 'Do', name: 'New plate', words: 'bed second another', go: () => { addPlate(); } },
  ...BASICS.map(([k, l]): Item => ({ kind: 'Do', name: `Add a ${l.toLowerCase()}`, note: 'Simple shape', words: `shape primitive ${k === 'sphere' ? 'sphere round' : k === 'box' ? 'cube square' : ''}`, go: () => addBasic(k) })),
  ...SAMPLES.map((s): Item => ({ kind: 'Do', name: `Add ${s.name}`, note: s.note, words: 'sample test model', go: () => void addSample(s.id) })),
  { kind: 'Do', name: 'Temperature tower', note: 'Finds the best heat', words: 'calibrate tune test', go: () => void addTest('temp') }, { kind: 'Do', name: 'Flow tiles', note: 'Finds how much plastic to push', words: 'calibrate tune test extrusion', go: () => void addTest('flow') }, { kind: 'Do', name: 'Retraction test', note: 'Gets rid of strings', words: 'calibrate tune stringing hairs', go: () => void addTest('retract') },
  { kind: 'Do', name: 'What is new', note: 'The latest changes', words: 'whats news changes update version release', go: () => window.open(NEWS, '_blank', 'noopener') },
  { kind: 'Do', name: 'Report a problem', words: 'bug help support email contact broken', go: () => set({ reporting: '' }) }, { kind: 'Do', name: 'About ApexSlice', words: 'who made install app home screen', go: about },
];
const settings = ([['process', 'Print', PROCESS_SECTIONS], ['filament', 'Filament', FILAMENT_SECTIONS], ['printer', 'Printer', PRINTER_SECTIONS]] as const).flatMap(([tab, l, secs]) => secs.flatMap((s) => (s.fields as { label: string; hint?: string; options?: readonly (readonly [string, string])[] }[]).map((f): Item => ({
  kind: 'Setting', name: /^(Density|Pattern|Direction|Type|Length|Name)$/.test(f.label) ? `${s.title} ${f.label.toLowerCase()}` : /^speed/i.test(s.title) && !/speed/i.test(f.label) ? `${f.label} speed` : f.label, note: `${l}, ${s.title}`, words: `${s.title} ${f.hint ?? ''} ${f.options?.map((o) => o[1]).join(' ') ?? ''}`, go: () => set({ sidebar: true, tab, find: f.label }),
}))));
const presets: Item[] = [
  ...PRINTERS.map((p): Item => ({ kind: 'Printer', name: p.name, note: `${p.bedX} x ${p.bedY} x ${p.bedZ} mm`, words: 'printer machine', go: () => { set({ printer: { ...p }, stale: true, sidebar: true, tab: 'printer', find: '' }); fitSlots(); toast(`Printer set to ${p.name}.`, 'good', 3000); } })),
  ...FILAMENTS.map((f): Item => ({ kind: 'Filament', name: f.name, note: `${f.temp} °C, bed ${f.bed} °C`, words: 'filament plastic material', go: () => { const s = get(), i = Math.min(s.slotTab, s.filaments.length - 1); patchFilament(i, { ...f, color: s.filaments[i].color }); set({ sidebar: true, tab: 'filament', find: '' }); toast(`T${i} is now ${f.name}.`, 'good', 3000); } })),
];
const HOWTO = ([['start', 'Import, slice, print'], ['supports', 'Add supports'], ['color', 'Print in several colors'], ['seam', 'Hide the seam'], ['lift', 'When corners lift off the bed', 'warping adhesion brim'], ['tune', 'Tune your printer', 'calibration'], ['smooth', 'Smooth a model', 'rough sand polish bumps low poly'], ['layers', 'Make layers thinner where it matters', 'adaptive variable height quality steps'], ['zones', 'Other settings for a piece or a height'], ['plates', 'Work with several plates'], ['send', 'Send it to the printer'], ['phone', 'Use it like an app', 'install iphone android offline'], ['slow', 'If a model is slow', 'heavy triangles lag'], ['trouble', 'If something goes wrong', 'bug error']] as [string, string, string?][])
  .map(([id, name, words]): Item => ({ kind: 'How-to', name, note: 'Opens the help page', words, go: () => window.open(`${HELP}#${id}`, '_blank', 'noopener') }));

const clean = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9%]+/g, ' ').trim();
/** One letter wrong, missing, extra or swapped. */
function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}
const ORDER: Item['kind'][] = ['On the plate', 'Tool', 'Do', 'Setting', 'Printer', 'Filament', 'How-to'];
/** Smaller is better; null = no match. Every word has to be found. */
export function rank(it: Pick<Item, 'kind' | 'name' | 'words' | 'note'>, q: string): number | null {
  const name = clean(it.name), rest = clean(`${it.words ?? ''} ${it.note ?? ''}`), A = name.split(' '), B = rest.split(' ');
  let sum = ORDER.indexOf(it.kind) * 0.3 + (name === q ? -6 : name.startsWith(q) ? -3 : 0);
  for (const w of q.split(' ')) {
    const at = A.findIndex((x) => x.startsWith(w));
    if (at >= 0) sum += at * 0.1 + (A[at] === w ? 0 : 0.2);
    else if (w.length > 2 && name.includes(w)) sum += 1;
    else if (B.some((x) => x.startsWith(w))) sum += 2;
    else if (w.length > 3 && A.some((x) => close(w, x) || close(w, x.slice(0, w.length)))) sum += 2.5;
    else if (w.length > 4 && B.some((x) => close(w, x))) sum += 3.5;
    else return null;
  }
  return sum;
}

export function Find({ phone, openFile, about }: { phone: boolean; openFile: () => void; about: () => void }) {
  const objects = useApp((s) => s.objects), [q, setQ] = useState(''), [at, setAt] = useState(0), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const close = (): void => set({ finding: false });
  const fixed = useMemo(() => [...TOOLS, ...MORE, ...actions(openFile, about), ...settings, ...presets, ...HOWTO], []);
  const all = useMemo(() => [...objects.flatMap((o) => [{ kind: 'On the plate', name: o.name, note: o.parts.length > 1 ? `${o.parts.length} pieces` : 'Selects it', go: () => set({ mode: 'prepare', selected: [o.id], part: null, menu: true, side: 'plate', tool: 'move' }) } as Item, ...(o.parts.length > 1 ? o.parts.map((p): Item => ({ kind: 'On the plate', name: p.name, note: `Piece of ${o.name}`, go: () => set({ mode: 'prepare', selected: [o.id], part: p.id, menu: true, side: 'plate', tool: 'move' }) })) : [])]), ...fixed], [objects, fixed]);
  const hits = useMemo(() => { const k = clean(q); return k ? all.map((it) => ({ it, r: rank(it, k) })).filter((x): x is { it: Item; r: number } => x.r !== null).sort((a, b) => a.r - b.r).slice(0, 30).map((x) => x.it) : [...TOOLS.slice(4), ...MORE]; }, [q, all]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setAt(0); list.current?.scrollTo(0, 0); }, [q]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const go = (it?: Item): void => { if (!it) return; close(); it.go(); };
  return (
    <div className="absolute inset-0 z-50 bg-coal/55" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-label="Search" className={cx('glass absolute flex flex-col overflow-hidden rounded-xl', phone ? 'inset-x-2 top-2 max-h-[min(70dvh,calc(100%-16px))]' : 'left-1/2 top-3 max-h-[min(560px,calc(100%-24px))] w-[min(560px,calc(100%-24px))] -translate-x-1/2')}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, Math.min(hits.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); } else if (e.key === 'Enter' && e.target === input.current) { e.preventDefault(); go(hits[at]); } }}>
        <div className="flex shrink-0 items-center gap-2 border-b border-line2/70 py-1.5 pl-3.5 pr-1.5">
          <Search size={19} className="shrink-0 text-cyan" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} role="combobox" aria-expanded aria-controls="find-list" aria-activedescendant={hits.length ? `find-${at}` : undefined} aria-label="Search" placeholder="Search tools, settings, printers" enterKeyHint="go" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} className="h-11 w-full min-w-0 bg-transparent !text-[18px] placeholder:text-faint focus-visible:outline-none" />
          <IconButton icon={<X size={18} />} label="Close search" onClick={close} />
        </div>
        <div ref={list} id="find-list" role="listbox" aria-label="Results" className="scroll min-h-0 flex-1 overflow-y-auto p-1.5">
          {hits.map((it, i) => { const I = ICON[it.kind]; return (
            <button key={`${it.kind} ${it.name} ${it.note} ${i}`} id={`find-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} onPointerMove={(e) => { if (e.pointerType === 'mouse' && i !== at) setAt(i); }} onClick={() => go(it)} className={cx('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left pointer-coarse:py-2.5', i === at && 'bg-raise')}>
              <I size={17} className={i === at ? 'shrink-0 text-cyan' : 'shrink-0 text-faint'} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[16px] leading-snug">{it.name}</span>{it.note && <span className="block truncate text-[13px] leading-snug text-faint">{it.note}</span>}</span>
              {i === at && !phone ? <CornerDownLeft size={15} className="shrink-0 text-faint" /> : <span className="shrink-0 text-[13px] text-faint">{it.kind}</span>}
            </button>); })}
          {!hits.length && <p className="px-3 py-4 text-dim">Nothing found for “{q.trim()}”. Try another word, like “hole” or “stick”.</p>}
        </div>
      </div>
    </div>
  );
}
