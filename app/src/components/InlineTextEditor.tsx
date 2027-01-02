/**
 * InlineTextEditor.tsx: the bar that floats beside an open text.
 *
 * It opens with everything selected, so the first key replaces the old words. The viewport moves
 * it along with the text (texttool.ts, drawn()); this file only knows what to show.
 */
import { AlignCenter, AlignLeft, AlignRight, Check, ChevronDown, CornerDownLeft, Crosshair, FlipHorizontal2, FlipVertical2, Minus, Plus, RotateCcw, RotateCw, SlidersHorizontal, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hooks } from '../app/slicer';
import { get, set, useApp } from '../app/store';
import { badgeOf, fontOf, previewFont } from '../fonts/fontRegistry';
import { TextMode } from '../geometry/textBuilder';
import { useTextSelection } from '../hooks/useTextSelection';
import { cx, NumberField, Segmented, Swatch, Toggle } from '../ui/bits';
import { FontPicker, takeFonts } from './FontPicker';

hooks.fonts = takeFonts;

const MODES: readonly (readonly [TextMode, string, string])[] = [['emboss', 'Raised', 'Stands out, rooted 0.2 mm deep in the part'], ['engrave', 'Engraved', 'Cut into the surface'], ['cutout', 'Cut through', 'Right through the wall'], ['inlay', 'Flush', 'Level with the surface, in another filament']];
const Field = ({ id, label, children }: { id?: string; label: string; children: React.ReactNode }) => <div className="flex min-h-8 min-w-0 items-center justify-between gap-2"><label htmlFor={id} className="truncate text-dim">{label}</label>{children}</div>;

export function InlineTextEditor({ phone }: { phone: boolean }) {
  const open = useApp((s) => s.text?.c.id);
  return open ? <Bar key={open} phone={phone} /> : null;
}
function Bar({ phone }: { phone: boolean }) {
  const { edit, change, done, cancel, remove } = useTextSelection(), fil = useApp((s) => s.filaments), nozzle = useApp((s) => s.printer.nozzle);
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), [fonts, setFonts] = useState(false), [more, setMore] = useState(false), [family, setFamily] = useState(''), [keys, setKeys] = useState(true), small = phone && keys && matchMedia('(pointer: coarse)').matches; // only what fits above a phone's keyboard
  useLayoutEffect(() => { hooks.textBar = box.current; input.current?.focus({ preventScroll: true }); input.current?.select(); return () => { hooks.textBar = null; }; }, []);
  // The bar changed its height: have the viewport place it again.
  useLayoutEffect(() => { set((s) => (s.text ? { text: { ...s.text } } : {})); if (phone) hooks.text?.({ show: keys ? 'keys' : 'all' }); }, [fonts, more, keys, phone]);
  useEffect(() => { // the keyboard came or went
    const v = window.visualViewport; let t = 0;
    const f = (): void => { set((s) => (s.text ? { text: { ...s.text } } : {})); clearTimeout(t); if (phone) t = window.setTimeout(() => hooks.text?.({ show: 'keys' }), 120); };
    v?.addEventListener('resize', f); return () => { clearTimeout(t); v?.removeEventListener('resize', f); };
  }, [phone]);
  const id = edit!.c.fontId;
  useEffect(() => { let on = true; previewFont(id).then((f) => { if (on) setFamily(f); }, () => undefined); return () => { on = false; }; }, [id]);
  if (!edit) return null;
  const { c, info } = edit, font = fontOf(c.fontId), stroke = info?.stroke ? info.stroke / c.size : font.stroke, badge = badgeOf({ stroke, stencilSafe: font.stencilSafe }, c.size, nozzle), rows = Math.min(3, c.text.split('\n').length), curved = c.curveRadius !== 0;
  const note = info?.error ?? (info?.missing.length ? `${font.name} has no ${info.missing.slice(0, 6).join(' ')}` : info?.tooDeep ? 'Deeper than the wall is thick. Use Cut through, or less depth.' : (info?.lost ?? 0) > 0.03 ? 'Part of the text is over a hole or past the edge, so it is left out. Drag it or make it smaller.' : info?.islands ? 'The centers of closed letters will fall out. Turn on bridges or pick a stencil font.' : null);
  const read = edit.read, was = read && c.fontId === read.fontId ? fontOf(read.fontId).name : null;
  const found = !read ? null : read.how === 'none' ? (c.text.trim() ? null : 'These letters could not be read. Type the words and pick a font.') : !was ? null : read.named && read.how !== 'same' ? `The file names the font ${read.named}. ${was} is the closest one here. If you have the font file, use Add font.` : read.how === 'same' ? `Same font as on the model: ${was}.` : `Closest font here: ${was}. If you have the original font file, use Add font.`;
  const press = (e: React.KeyboardEvent): void => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(); }
    if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !c.text) { e.preventDefault(); if (!e.repeat) remove(); }
  };
  const full = c.full ?? c.size, percent = (v: number): void => { const t = get().text?.c; if (t) change({ size: Math.max(0.5, Math.min(1000, ((t.full ?? t.size) * v) / 100)) }); };
  const step = (by: number): void => { const a = document.activeElement; if (a instanceof HTMLInputElement) a.blur(); const t = get().text!.c, now = (t.size / (t.full ?? t.size)) * 100; percent(Math.max(10, Math.min(1000, by > 0 ? Math.floor(now / 10 + 1.001) * 10 : Math.ceil(now / 10 - 1.001) * 10))); };
  const quarter = (by: number): void => { const a = get().text!.c.turn + by; change({ turn: a > 180 ? a - 360 : a <= -180 ? a + 360 : a }); };
  const newline = (): void => { const t = input.current!, a = t.selectionStart, b = t.selectionEnd; change({ text: `${c.text.slice(0, a)}\n${c.text.slice(b)}` }); t.focus(); requestAnimationFrame(() => t.setSelectionRange(a + 1, a + 1)); };
  return (
    <div ref={box} role="dialog" aria-label="Edit text" data-text-bar style={{ opacity: 0 }}
      onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('input,textarea,button,select')) e.preventDefault(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); if (fonts) setFonts(false); else cancel(); } }}
      className={cx('glass absolute left-0 top-0 z-20 rounded-xl', phone ? 'w-[calc(100%-16px)]' : 'w-[476px]')}>
      <div className="flex items-start gap-1.5 p-2">
        <textarea ref={input} aria-label="Text" rows={rows} value={c.text} placeholder="Type the new text" spellCheck={false} autoCapitalize="off" autoCorrect="off" enterKeyHint="done"
          onChange={(e) => change({ text: e.target.value })} onKeyDown={press} onFocus={() => { setKeys(true); if (phone) { setFonts(false); setMore(false); } }} onBlur={() => setKeys(false)} style={{ fontFamily: family || undefined }}
          className="min-w-0 flex-1 resize-none rounded-md border border-line2 bg-coal/70 px-2.5 py-1.5 !text-[20px] leading-[26px] selection:bg-cyan selection:text-coal placeholder:font-sans placeholder:text-faint focus:border-cyan focus-visible:outline-none" />
        <button type="button" aria-label="Delete text" title="Delete text" onClick={remove} className="grid size-10 shrink-0 place-items-center rounded-md text-red hover:bg-red/15 pointer-coarse:size-11"><Trash2 size={18} /></button>
        <button type="button" onClick={done} className="flex h-10 shrink-0 items-center gap-1.5 rounded-md bg-cyan px-3 font-semibold text-coal hover:brightness-110 pointer-coarse:h-11"><Check size={17} />Done</button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
        <button type="button" aria-expanded={fonts} aria-label={`Font: ${font.name}`} onClick={() => { setFonts(!fonts); setMore(false); }} className={cx('field flex min-w-0 items-center gap-1.5 px-2.5', phone ? 'flex-1' : 'w-[164px]', fonts && '!border-cyan')}><span className="flex-1 truncate text-left">{font.name}</span><ChevronDown size={14} className="shrink-0 text-faint" /></button>
        <Segmented value={c.mode} onChange={(mode) => change({ mode })} options={MODES} className={cx('[&_button]:px-2', phone ? 'order-last w-full [&_button]:px-1' : 'flex-1')} />
        {phone && <More on={more} flip={() => { setMore(!more); setFonts(false); }} />}
      </div>
      <div className="flex items-center gap-1.5 px-2 pb-2 [&_button]:grid [&_button]:h-[30px] [&_button]:place-items-center [&_button]:rounded-md [&_button]:bg-raise pointer-coarse:[&_button]:h-10">
        <label htmlFor="t-pct" className="text-dim">Size</label>
        <button type="button" aria-label="Smaller" title="10 % smaller" onClick={() => step(-1)} className="w-8 shrink-0 pointer-coarse:w-10"><Minus size={16} /></button>
        <span className={cx('min-w-0', phone ? 'flex-1' : 'w-[82px]')} onFocus={() => setKeys(true)} onBlur={() => setKeys(false)}><NumberField id="t-pct" label="Size in percent" value={(c.size / full) * 100} min={10} max={1000} step={5} digits={0} unit="%" soon onChange={percent} /></span>
        <button type="button" aria-label="Larger" title="10 % larger" onClick={() => step(1)} className="w-8 shrink-0 pointer-coarse:w-10"><Plus size={16} /></button>
        {!phone && <span className="flex-1" />}
      </div>
      <div role="group" aria-label="Turn and mirror" className="flex items-center gap-1.5 px-2 pb-2 [&_button]:h-[30px] [&_button]:flex-1 [&_button]:whitespace-nowrap [&_button]:rounded-md [&_button]:border [&_button]:border-transparent [&_button]:px-1 [&_button]:text-[13px] pointer-coarse:[&_button]:h-10">
        <label htmlFor="t-turn" className="text-dim">Turn</label>
        <span className="w-[62px] shrink-0" onFocus={() => setKeys(true)} onBlur={() => setKeys(false)}><NumberField id="t-turn" value={c.turn} min={-180} max={180} step={5} digits={0} unit="°" onChange={(turn) => change({ turn })} /></span>
        {([[90, RotateCcw, 'left'], [-90, RotateCw, 'right']] as const).map(([a, I, to]) => <button key={to} type="button" aria-label={`Turn 90° ${to}`} title={`Turn 90° to the ${to}`} onClick={() => quarter(a)} className="bg-raise"><span className="flex items-center justify-center gap-1"><I size={15} />90°</span></button>)}
        <button type="button" aria-pressed={!!c.mirrorY} title="Flip it top to bottom" onClick={() => change({ mirrorY: !c.mirrorY })} className={c.mirrorY ? '!border-cyan bg-raise text-cyan' : 'bg-raise'}><span className="flex items-center justify-center gap-1"><FlipHorizontal2 size={15} />Flip</span></button>
        <button type="button" aria-pressed={!!c.mirrorX} title="Reverse it left to right, like in a mirror. For stamps and molds." onClick={() => change({ mirrorX: !c.mirrorX })} className={c.mirrorX ? '!border-cyan bg-raise text-cyan' : 'bg-raise'}><span className="flex items-center justify-center gap-1"><FlipVertical2 size={15} />Reverse</span></button>
      </div>
      {!small && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 pb-2">
        <span className="flex items-center gap-1.5"><label htmlFor="t-size" className="text-dim">Height</label><NumberField id="t-size" className="w-[82px]" value={c.size} min={1} max={300} step={0.5} digits={2} unit="mm" onChange={(size) => change({ size })} /></span>
        {c.mode !== 'cutout' && <span className="flex items-center gap-1.5"><label htmlFor="t-depth" className="text-dim">Depth</label><NumberField id="t-depth" className="w-[82px]" value={c.depth} min={0.1} max={100} step={0.2} digits={2} unit="mm" onChange={(depth) => change({ depth })} /></span>}
        {c.mode === 'cutout' && <span className="flex items-center gap-1.5"><label htmlFor="t-br" className="text-dim">Bridges</label><Toggle id="t-br" value={c.bridges} onChange={(bridges) => change({ bridges })} /></span>}
        <span className="flex-1" />
        {(c.mode === 'emboss' || c.mode === 'inlay') && fil.length > 1 && <span role="group" aria-label="Filament" className="flex gap-0.5">{fil.map((f, i) => <button key={i} type="button" title={`T${i} ${f.name}`} aria-label={`Filament T${i}`} aria-pressed={c.slot === i} onClick={() => change({ slot: c.slot === i ? null : i })} className={cx('grid size-[30px] place-items-center rounded-md border pointer-coarse:size-9', c.slot === i ? 'border-cyan bg-raise' : 'border-transparent hover:border-line2')}><Swatch color={f.color} size={15} /></button>)}</span>}
        {!phone && <More on={more} flip={() => { setMore(!more); setFonts(false); }} />}
      </div>}
      {more && (
        <div className="grid grid-cols-2 gap-x-5 gap-y-1.5 border-t border-line2/70 p-2.5">
          <Field label="Bevel" id="t-bev"><NumberField id="t-bev" className={cx('w-[82px]', (c.mode !== 'emboss' || c.wrap) && 'pointer-events-none opacity-40')} value={c.mode === 'emboss' && !c.wrap ? c.bevel : 0} min={0} max={5} step={0.1} digits={2} unit="mm" onChange={(bevel) => change({ bevel })} /></Field>
          <Field label="On a curve" id="t-arc"><Toggle id="t-arc" value={curved} onChange={(v) => change({ curveRadius: v ? Math.max(5, Math.round((c.box[2] - c.box[0]) * 0.7)) : 0 })} /></Field>
          <Field label="Curve radius" id="t-rad"><NumberField id="t-rad" className={cx('w-[82px]', !curved && 'pointer-events-none opacity-40')} value={c.curveRadius} min={-2000} max={2000} step={1} digits={1} unit="mm" onChange={(curveRadius) => change({ curveRadius })} /></Field>
          <span className="flex gap-1" role="group" aria-label="Alignment">{([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([k, I]) => <button key={k} type="button" aria-label={`Align ${k}`} title={`Align lines ${k}`} aria-pressed={c.alignment === k} onClick={() => change({ alignment: k })} className={cx('grid h-8 flex-1 place-items-center rounded-md pointer-coarse:h-10', c.alignment === k ? 'bg-raise text-ink' : 'text-dim hover:text-ink')}><I size={16} /></button>)}</span>
          <span className="flex gap-1.5 [&_button]:flex [&_button]:h-8 [&_button]:flex-1 [&_button]:items-center [&_button]:justify-center [&_button]:gap-1.5 [&_button]:whitespace-nowrap [&_button]:rounded-md [&_button]:bg-raise [&_button]:text-[13px] pointer-coarse:[&_button]:h-10"><button type="button" onClick={newline} title="Shift Enter"><CornerDownLeft size={14} />New line</button><button type="button" disabled={c.wrap} onClick={() => hooks.text?.({ centre: true })} title="To the middle of the face"><Crosshair size={14} />Center</button></span>
          {curved && <p className="col-span-2 text-[13px] text-faint">A minus radius bends the line the other way.</p>}
        </div>
      )}
      {fonts && <FontPicker className={cx('border-t border-line2/70', phone ? 'h-[min(300px,38dvh)]' : 'h-[min(330px,40vh)]')} value={c.fontId} text={c.text} size={c.size} onPick={(fontId) => change({ fontId })} />}
      {(!small || note || found || badge.tone === 'warn') && <p role="status" className={cx('flex items-start gap-1.5 border-t border-line2/70 px-2.5 py-1.5 text-[13px] leading-snug', note || badge.tone === 'warn' ? 'text-orange' : 'text-dim')}>
        {(note || badge.tone === 'warn') && <TriangleAlert size={14} className="mt-0.5 shrink-0" />}
        <span>{note ?? (found && badge.tone !== 'warn' ? <span className={read!.how === 'same' ? 'text-green' : 'text-cyan'}>{found}</span> : c.text.trim() ? <><b className={cx('font-medium', badge.tone === 'good' ? 'text-green' : badge.tone === 'info' ? 'text-cyan' : '')}>{badge.label}.</b> {badge.hint}</> : edit.from === 'replace' ? 'The old text is wiped off. What you type takes its place.' : 'Backspace again deletes the text.')}</span>
      </p>}
    </div>
  );
}
const More = ({ on, flip }: { on: boolean; flip: () => void }) => <button type="button" aria-label="More text settings" title="Curve, bevel, alignment" aria-expanded={on} onClick={flip} className={cx('grid size-[30px] shrink-0 place-items-center rounded-md pointer-coarse:size-10', on ? 'bg-cyan text-coal' : 'text-dim hover:bg-raise hover:text-ink')}><SlidersHorizontal size={16} /></button>;

/** Settings of the Text tool while no text is open. */
export function TextPanel() {
  const kind = useApp((s) => s.textKind), wipe = useApp((s) => s.textWipe), open = useApp((s) => !!s.text), tap = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
  return (
    <div className="space-y-2">
      <Segmented value={kind} onChange={(textKind) => set({ textKind })} options={[['add', 'Tap'], ['box', 'Draw a box']]} className="[&_button]:px-1" />
      <p className="text-dim">{open ? 'Type, then press Done. Drag the text to move it.' : kind === 'add' ? `${tap} any text to edit it in its own font. ${tap} an empty surface to write something new.` : wipe ? 'Drag a box around old letters. They are taken off and you type new ones.' : 'Turn the item the way you want to read it, then drag a box over it. The words wrap onto every surface in the box and read straight from where you are looking.'}</p>
      {kind === 'box' && !open && <Field label="Remove old letters first" id="t-wipe"><Toggle id="t-wipe" value={wipe} onChange={(textWipe) => set({ textWipe })} /></Field>}
    </div>
  );
}
