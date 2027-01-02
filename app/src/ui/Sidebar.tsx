/** Right-hand parameter panel: presets on top, then sections generated from schema.ts. */
import { BookOpen, ChevronDown, ChevronRight, Download, Info, MessageSquareWarning, MoreHorizontal, PanelRightClose, RotateCcw, Save, Search, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { deletePreset, exportProfile, importFiles, savePreset } from '../app/actions';
import { fitSlots, get, patchFilament, patchPrinter, patchProcess, set, useApp } from '../app/store';
import { FILAMENTS, Filament, Printer, PRINTERS, Process, PROCESSES } from '../engine/settings';
import { useNews } from '../app/news';
import { HELP } from '../app/report';
import { BRAND_NAMES } from '../engine/brands';
import { MAKERS } from '../engine/printers';
import { Button, cx, IconButton, Menu, MenuItem, NumberField, Segmented, Select, Swatch, Toggle } from './bits';
import { Field, FILAMENT_SECTIONS, PRINTER_SECTIONS, PROCESS_SECTIONS, Section } from './schema';

type Any = Record<string, unknown>;

export function Sidebar({ phone, about }: { phone?: boolean; about?: () => void }) {
  const tab = useApp((s) => s.tab), basic = useApp((s) => s.basic);
  const { fresh, see } = useNews(), q = useApp((s) => s.find), setQ = (find: string): void => set({ find });
  useEffect(() => () => set({ find: '' }), []);
  return (
    <aside aria-label="Settings" className={cx('flex h-full min-h-0 flex-col bg-panel', !phone && 'border-l border-line')}>
      <div className="flex items-center gap-2 border-b border-line p-2.5">
        <Segmented className="flex-1" value={tab} onChange={(v) => set({ tab: v })} options={[['process', 'Print'], ['filament', 'Filament'], ['printer', 'Printer']]} />
        <IconButton icon={phone ? <X size={18} /> : <PanelRightClose size={18} />} label="Close settings" onClick={() => set({ sidebar: false })} />
      </div>
      <Presets tab={tab} />
      <div className="flex items-center gap-2 border-b border-line px-2.5 pb-2.5">
        <label className="search field flex min-w-0 flex-1 items-center gap-1.5 px-2">
          <Search size={14} className="shrink-0 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Find a setting" aria-label="Find a setting" className="w-full min-w-0 bg-transparent placeholder:text-faint focus-visible:outline-none" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')} className="text-faint hover:text-ink"><X size={14} /></button>}
        </label>
        <Segmented value={basic ? 'b' : 'a'} onChange={(v) => set({ basic: v === 'b' })} options={[['b', 'Basic'], ['a', 'All']]} />
      </div>
      <div className="scroll min-h-0 flex-1 pb-[max(16px,env(safe-area-inset-bottom))]">
        {tab === 'process' && <ProcessForm q={q} basic={basic} />}
        {tab === 'filament' && <FilamentForm q={q} basic={basic} />}
        {tab === 'printer' && <PrinterForm q={q} basic={basic} />}
        {about && (
          <div className="mx-3 mt-4 border-t border-line pt-3 [&>*]:flex [&>*]:h-11 [&>*]:w-full [&>*]:items-center [&>*]:gap-2 [&>*]:rounded-md [&>*]:px-2 [&>*]:text-dim hover:[&>*]:bg-raise hover:[&>*]:text-ink">
            <a href={HELP} target="_blank" rel="noopener"><BookOpen size={17} />How to use it</a>
            <button type="button" onClick={see}><Sparkles size={17} />What's new{fresh && <span className="size-2 rounded-full bg-cyan" />}</button>
            <button type="button" onClick={() => set({ sidebar: false, reporting: '' })}><MessageSquareWarning size={17} />Report a problem</button>
            <button type="button" onClick={about}><Info size={17} />About ApexSlice</button>
          </div>
        )}
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------ */
/* Presets                                                              */
/* ------------------------------------------------------------------ */

function Presets({ tab }: { tab: 'process' | 'filament' | 'printer' }) {
  const s = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const cur = tab === 'process' ? s.process : tab === 'printer' ? s.printer : s.filaments[Math.min(s.slotTab, s.filaments.length - 1)];
  const built: { id: string; name: string }[] = tab === 'process' ? PROCESSES : tab === 'printer' ? PRINTERS : FILAMENTS;
  const mine: { id: string; name: string }[] = tab === 'process' ? s.myProcesses : tab === 'printer' ? s.myPrinters : s.myFilaments;
  const base = [...built, ...mine].find((p) => p.id === cur.id) as Any | undefined;
  const changed = base ? Object.keys(cur).some((k) => k !== 'color' && k !== 'name' && (cur as unknown as Any)[k] !== base[k]) : true;
  const pick = (id: string): void => {
    const p = [...built, ...mine].find((x) => x.id === id);
    if (!p) return;
    if (tab === 'process') set({ process: { ...(p as Process) }, stale: true });
    else if (tab === 'printer') { set({ printer: { ...(p as Printer) }, stale: true }); fitSlots(); }
    else patchFilament(s.slotTab, { ...(p as Filament), color: s.filaments[s.slotTab].color });
  };
  const groups = tab !== 'process' ? [...built.reduce((m, p) => { const g = BRAND_NAMES.find((b) => p.name.startsWith(b)) ?? (tab === 'filament' ? 'Generic' : p.name.split(' ')[0]); return m.set(g, [...(m.get(g) ?? []), p]); }, new Map<string, typeof built>())] : [['Built-in', built] as const];
  const isMine = mine.some((p) => p.id === cur.id);
  return (
    <div className="p-2.5">
      {tab === 'filament' && <Slots />}
      <div className="flex items-center gap-1.5">
        <span className="field relative flex min-w-0 flex-1 items-center">
          <select aria-label="Preset" value={base ? cur.id : ''} onChange={(e) => pick(e.target.value)} className="h-full w-full min-w-0 cursor-pointer truncate bg-transparent pl-2 pr-7 font-medium">
            {!base && <option value="">{cur.name}</option>}
            {groups.map(([g, l]) => <optgroup key={g} label={g}>{l.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>)}
            {mine.length > 0 && <optgroup label="Yours">{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
          </select>
          <ChevronDown size={14} className="pointer-events-none absolute right-2 text-faint" />
        </span>
        {changed && base && <IconButton size="sm" icon={<RotateCcw size={15} />} label="Undo changes to this preset" onClick={() => pick(cur.id)} />}
        <Menu align="right" width={232} trigger={(open, t) => <IconButton size="sm" on={open} icon={<MoreHorizontal size={17} />} label="Preset actions" onClick={t} />}>
          {(close) => (
            <>
              <MenuItem icon={<Save size={15} />} onClick={() => { setNaming(changed && base ? `${cur.name} (mine)` : cur.name); close(); }}>Save as preset</MenuItem>
              {isMine && <MenuItem icon={<Trash2 size={15} />} onClick={() => { deletePreset(tab, cur.id); close(); }}>Delete this preset</MenuItem>}
              <MenuItem icon={<Download size={15} />} onClick={() => { void exportProfile(tab); close(); }}>Export as JSON</MenuItem>
              <MenuItem icon={<Download size={15} />} onClick={() => { void exportProfile('all'); close(); }} note="All three tabs in one file">Export everything</MenuItem>
              <MenuItem icon={<Upload size={15} />} onClick={() => { file.current?.click(); close(); }}>Import JSON</MenuItem>
            </>
          )}
        </Menu>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { if (e.target.files) void importFiles(Array.from(e.target.files)); e.target.value = ''; }} />
      </div>
      {tab === 'printer' && s.printer.handoff && <p className="mt-2 rounded-md border border-orange/40 px-2.5 py-2 text-[13px] leading-snug text-dim">This printer needs start commands that only {s.printer.handoff} knows. Prepare and preview here, then save the project and open it in {s.printer.handoff} to print.</p>}
      {tab === 'printer' && !s.printer.handoff && MAKERS.some((p) => p.id === s.printer.id) && <p className="mt-2 text-[13px] leading-snug text-faint">Sizes and limits come from the maker. The start commands have not been tried on a real one yet, so stay close for the first print.</p>}
      {naming !== null && (
        <form className="mt-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (naming.trim()) savePreset(tab, naming.trim()); setNaming(null); }}>
          <span className="field flex min-w-0 flex-1 items-center px-2"><input autoFocus value={naming} aria-label="Preset name" onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setNaming(null); }} className="w-full min-w-0 bg-transparent focus-visible:outline-none" /></span>
          <button type="submit" className="h-[30px] rounded-md bg-cyan px-3 font-semibold text-coal pointer-coarse:h-10">Save</button>
        </form>
      )}
    </div>
  );
}

function Slots() {
  const fil = useApp((s) => s.filaments), at = useApp((s) => s.slotTab);
  return (
    <div className="mb-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(4, fil.length)}, minmax(0, 1fr))` }}>
      {fil.map((f, i) => (
        <button key={i} type="button" onClick={() => set({ slotTab: i })} aria-pressed={i === at} className={cx('flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left pointer-coarse:py-2.5', i === at ? 'border-cyan bg-raise' : 'border-line hover:border-line2')}>
          <Swatch color={f.color} size={14} /><span className="min-w-0"><span className="block font-medium leading-tight">T{i}</span><span className="block truncate text-[13px] leading-tight text-faint">{f.material}</span></span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Forms                                                                */
/* ------------------------------------------------------------------ */

function ProcessForm({ q, basic }: { q: string; basic: boolean }) {
  const v = useApp((s) => s.process), mine = useApp((s) => s.myProcesses);
  return <Form sections={PROCESS_SECTIONS} v={v} base={[...PROCESSES, ...mine].find((p) => p.id === v.id) ?? PROCESSES[0]} put={patchProcess} q={q} basic={basic} />;
}
function FilamentForm({ q, basic }: { q: string; basic: boolean }) {
  const at = useApp((s) => Math.min(s.slotTab, s.filaments.length - 1)), v = useApp((s) => s.filaments[Math.min(s.slotTab, s.filaments.length - 1)]), mine = useApp((s) => s.myFilaments);
  return <Form key={at} sections={FILAMENT_SECTIONS} v={v} base={{ ...([...FILAMENTS, ...mine].find((p) => p.id === v.id) ?? FILAMENTS[0]), color: v.color, name: v.name }} put={(d) => patchFilament(at, d)} q={q} basic={basic} />;
}
function PrinterForm({ q, basic }: { q: string; basic: boolean }) {
  const v = useApp((s) => s.printer), mine = useApp((s) => s.myPrinters);
  return <Form sections={PRINTER_SECTIONS} v={v} base={{ ...([...PRINTERS, ...mine].find((p) => p.id === v.id) ?? PRINTERS[0]), name: v.name }} put={(d) => { patchPrinter(d); if ('slots' in d) fitSlots(); }} q={q} basic={basic} />;
}

function Form<T extends object>({ sections, v, base, put, q, basic }: { sections: Section<T>[]; v: T; base: T; put: (d: Partial<T>) => void; q: string; basic: boolean }) {
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const find = q.trim().toLowerCase();
  const plate = useApp((x) => x.objects);
  const list = useMemo(() => sections.map((s) => ({
    ...s, fields: s.fields.filter((f) => (find ? `${f.label} ${s.title} ${f.hint ?? ''}`.toLowerCase().includes(find) : (!basic || f.basic) && (!f.show || f.show(v)))),
  })).filter((s) => s.fields.length), [sections, find, basic, v, plate]);
  if (!list.length) return <p className="p-4 text-dim">No setting matches “{q}”. Try a shorter word.</p>;
  return (
    <>
      {list.map((s) => {
        const open = !!find || !shut[s.id];
        const edits = s.fields.filter((f) => v[f.key] !== base[f.key]).length;
        return (
          <section key={s.id} className="border-b border-line">
            <h3>
              <button type="button" aria-expanded={open} onClick={() => setShut({ ...shut, [s.id]: open })} className="flex h-9 w-full items-center gap-1.5 px-3 text-left font-semibold hover:bg-raise/60 pointer-coarse:h-12">
                {open ? <ChevronDown size={15} className="text-faint" /> : <ChevronRight size={15} className="text-faint" />}{s.title}
                {edits > 0 && <span className="ml-auto text-[13px] font-normal text-cyan">{edits} changed</span>}
              </button>
            </h3>
            {open && <div className="pb-2">{s.fields.map((f) => <Row key={f.key} f={f} v={v[f.key]} base={base[f.key]} put={(x) => put({ [f.key]: x } as Partial<T>)} />)}</div>}
          </section>
        );
      })}
    </>
  );
}

function Row<T>({ f, v, base, put }: { f: Field<T>; v: unknown; base: unknown; put: (x: unknown) => void }) {
  const [hint, setHint] = useState(false);
  const id = `set-${f.key}`, changed = v !== base;
  const label = (
    <span className="flex min-w-0 items-center gap-1.5">
      <button type="button" disabled={!f.hint} onClick={() => setHint(!hint)} title={f.hint} aria-expanded={f.hint ? hint : undefined} className={cx('min-w-0 text-left leading-tight disabled:cursor-default', changed ? 'text-cyan' : 'text-dim', f.hint && 'hover:text-ink')}>{f.label}</button>
      {changed && <button type="button" onClick={() => put(base)} aria-label={`Reset ${f.label}`} title="Reset to preset value" className="shrink-0 text-faint hover:text-ink pointer-coarse:p-2"><RotateCcw size={12} /></button>}
    </span>
  );
  if (f.code) return (
    <div className="px-3 py-1.5">
      <div className="mb-1">{label}</div>
      <textarea id={id} aria-label={f.label} spellCheck={false} value={String(v)} onChange={(e) => put(e.target.value)} onKeyDown={(e) => e.stopPropagation()} rows={Math.min(12, Math.max(2, String(v).split('\n').length))} className="scroll block w-full resize-y rounded-md border border-line bg-coal p-2 font-mono text-[13px] leading-snug whitespace-pre focus-visible:border-cyan focus-visible:outline-none" />
      {(hint || f.key === 'startGcode') && f.hint && <p className="mt-1 text-[13px] leading-snug text-faint">{f.hint}</p>}
    </div>
  );
  return (
    <div className="px-3 py-[3px]">
      <div className="grid min-h-[30px] grid-cols-[minmax(0,1fr)_132px] items-center gap-2">
        {label}
        <div className="flex justify-end"><Control f={f} v={v} put={put} id={id} /></div>
      </div>
      {hint && f.hint && <p className="pb-1.5 pr-2 pt-0.5 text-[13px] leading-snug text-faint">{f.hint}</p>}
    </div>
  );
}

export function Control<T>({ f, v, put, id }: { f: Field<T>; v: unknown; put: (x: unknown) => void; id: string }) {
  if (typeof v === 'boolean') return <Toggle id={id} label={f.label} value={v} onChange={put} />;
  if (f.options) return <Select id={id} label={f.label} className="w-full" value={String(v)} options={f.options} onChange={put} />;
  if (f.slot) return <SlotSelect id={id} label={f.label} v={Number(v)} put={put} />;
  if (f.color) return (
    <label className="field flex w-full cursor-pointer items-center gap-2 px-2"><Swatch color={String(v)} size={16} /><span className="text-dim">{String(v)}</span>
      <input id={id} type="color" aria-label={f.label} value={String(v)} onChange={(e) => put(e.target.value)} className="sr-only" /></label>
  );
  if (typeof v === 'number') return <NumberField id={id} label={f.label} className="w-full" value={v} min={f.min} max={f.max} step={f.step} digits={f.digits} unit={f.unit} onChange={put} />;
  return <span className="field flex w-full items-center px-2"><input id={id} aria-label={f.label} value={String(v)} onChange={(e) => put(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="w-full min-w-0 bg-transparent focus-visible:outline-none" /></span>;
}
function SlotSelect({ v, put, id, label }: { v: number; put: (x: number) => void; id: string; label: string }) {
  const fil = useApp((s) => s.filaments);
  return <Select id={id} label={label} className="w-full" value={String(Math.min(v, fil.length))} onChange={(x) => put(Number(x))} options={[['0', 'Same as part'], ...fil.map((f, i) => [String(i + 1), `T${i} ${f.material}`] as const)]} />;
}
export { Button, get };
