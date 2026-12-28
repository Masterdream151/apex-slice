/** FontPicker.tsx: searchable library; every card shows your own words in the real font. */
import { Check, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast, useApp } from '../app/store';
import { addFonts, allFonts, badgeOf, CATEGORIES, dropFont, FontCategory, FontEntry, previewFont } from '../fonts/fontRegistry';
import { hasIslands, outlineOf, strokeOf } from '../geometry/textBuilder';
import { cx } from '../ui/bits';

const TONE = { good: 'text-green', info: 'text-cyan', warn: 'text-orange' };
export function Badges({ font, size }: { font: FontEntry; size: number }) {
  const nozzle = useApp((s) => s.printer.nozzle), b = badgeOf(font, size, nozzle);
  return <span className="flex shrink-0 gap-2 whitespace-nowrap text-[12px] leading-none"><span className={TONE[b.tone]} title={b.hint}>{b.label}</span>{font.stencilSafe && <span className="text-dim" title="No loose centers when cut right through">Stencil-safe</span>}</span>;
}
/** A font in its own letters. The file is only read when the card comes into view. */
function Sample({ font, text }: { font: FontEntry; text: string }) {
  const ref = useRef<HTMLSpanElement>(null), [family, setFamily] = useState('');
  useEffect(() => {
    const o = new IntersectionObserver((e) => { if (e.some((q) => q.isIntersecting)) { o.disconnect(); previewFont(font.id).then(setFamily, () => undefined); } }, { rootMargin: '120px' });
    o.observe(ref.current!);
    return () => o.disconnect();
  }, [font.id]);
  return <span ref={ref} className={cx('block h-[34px] truncate text-[23px] leading-[34px] transition-opacity', !family && 'opacity-0')} style={{ fontFamily: family || undefined }}>{text}</span>;
}

/** Read font files or font archives and say what came of it. */
export async function takeFonts(l: Iterable<File>): Promise<FontEntry[]> {
  const { added, problems } = await addFonts(l, (font) => { const ex = (t: string) => outlineOf(font, { text: t, size: 10, alignment: 'center', curveRadius: 0 }); return { stroke: strokeOf(ex('HamburgefonstivRAEOS')) / 10, stencilSafe: !hasIslands(ex('OABDPRQabdegopq04689')) && ex('OAB').length > 0 }; });
  if (problems.length) toast(problems.slice(0, 2).join(' '), added.length ? 'warn' : 'bad', 7000);
  if (added.length) toast(`Added ${added.length > 1 ? `${added.length} fonts` : added[0].name}. Find ${added.length > 1 ? 'them' : 'it'} under Yours in the Text tool.`, 'good', 4500);
  return added;
}
export function FontPicker({ value, text, size, onPick, className }: { value: string; text: string; size: number; onPick: (id: string) => void; className?: string }) {
  const [find, setFind] = useState(''), [cat, setCat] = useState<FontCategory | 'all'>('all'), [, more] = useState(0), file = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'center' }); }, []);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } if (list.current) list.current.scrollTop = 0; }, [cat, find]);
  const words = find.toLowerCase().trim(), shown = allFonts().filter((f) => (cat === 'all' || f.category === cat) && (!words || `${f.name} ${CATEGORIES.find((c) => c[0] === f.category)![1]}${f.stencilSafe ? ' stencil-safe' : ''}`.toLowerCase().includes(words)));
  const add = async (l: File[]): Promise<void> => { const e = await takeFonts(l); if (e.length) { setCat('mine'); setFind(''); onPick(e[0].id); } more((n) => n + 1); };
  return (
    <div className={cx('flex min-h-0 flex-col', className)}>
      <div className="flex gap-1.5 p-2 pb-1.5">
        <label className="field search flex min-w-0 flex-1 items-center gap-1.5 px-2"><Search size={15} className="shrink-0 text-faint" /><input type="text" aria-label="Search fonts" placeholder={`Search ${allFonts().length} fonts`} value={find} onChange={(e) => setFind(e.target.value)} className="w-full min-w-0 bg-transparent" /></label>
        <button type="button" onClick={() => file.current?.click()} title="TTF, OTF, or a ZIP from a font site" className="field flex shrink-0 items-center gap-1.5 px-2.5"><Upload size={15} />Add font</button>
        <input ref={file} type="file" multiple hidden accept={matchMedia('(pointer: coarse)').matches ? undefined : '.ttf,.otf,.woff,.zip'} onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ''; if (l.length) void add(l); }} />
      </div>
      <div role="tablist" aria-label="Font category" className="flex shrink-0 gap-1 overflow-x-auto px-2 pb-2 [scrollbar-width:none]">
        {([['all', 'All', ''], ...CATEGORIES.filter((c) => c[0] === 'mine'), ...CATEGORIES.filter((c) => c[0] !== 'mine')] as const).filter((c) => c[0] !== 'mine' || allFonts().some((f) => f.category === 'mine')).map(([k, l, t]) => <button key={k} type="button" role="tab" title={t} aria-selected={cat === k} onClick={() => setCat(k)} className={cx('h-7 shrink-0 rounded-md px-2.5 pointer-coarse:h-9', cat === k ? 'bg-ink text-coal' : 'text-dim hover:bg-raise hover:text-ink')}>{l}</button>)}
      </div>
      <div ref={list} role="listbox" aria-label="Fonts" className="scroll min-h-0 flex-1 border-t border-line p-1">
        {shown.map((f) => (
          <div key={f.id} className="relative"><button type="button" role="option" aria-selected={f.id === value} onClick={() => onPick(f.id)} className={cx('block w-full rounded-md px-2.5 pb-2 pt-1 text-left', f.id === value ? 'bg-cyan/15' : 'hover:bg-raise')}>
            <Sample font={f} text={text.trim().split('\n')[0].slice(0, 28) || f.name} />
            <span className="flex items-center justify-between gap-3"><span className="flex min-w-0 items-center gap-1.5 truncate text-[13px] text-dim">{f.id === value && <Check size={13} className="shrink-0 text-cyan" />}{f.name}</span><Badges font={f} size={size} /></span>
          </button>{f.category === 'mine' && <button type="button" aria-label={`Remove ${f.name}`} title="Remove from your fonts" onClick={() => { dropFont(f.id); if (f.id === value) onPick('barlow-condensed'); more((n) => n + 1); }} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-md bg-panel text-dim hover:text-red pointer-coarse:size-9"><Trash2 size={14} /></button>}</div>
        ))}
        {!shown.length && <p className="p-4 text-dim">No font matches “{find}”. Clear the search, or add your own TTF, OTF or ZIP file.</p>}
      </div>
    </div>
  );
}
