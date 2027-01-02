/** Small building blocks used all over the interface. */
import { ChevronDown } from 'lucide-react';
import { ReactNode, useEffect, useRef, useState } from 'react';

export const cx = (...a: (string | false | null | undefined)[]): string => a.filter(Boolean).join(' ');

/** Two short rows side by side on phones, below each other in the narrow desktop panel. */
export const PAIR = 'space-y-2';

/** Tool or toolbar button with an icon. The label is spoken and shown as a tooltip. */
export function IconButton({ icon, label, on, onClick, disabled, danger, className, size = 'md', tool }: {
  icon: ReactNode; label: string; on?: boolean; onClick?: () => void; disabled?: boolean; danger?: boolean; className?: string; size?: 'sm' | 'md'; /** marks tool-rail entries */ tool?: boolean;
}) {
  return (
    <button
      type="button" data-tool={tool || undefined} title={label} aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick}
      className={cx(
        'grid shrink-0 place-items-center rounded-md transition-colors disabled:opacity-30',
        size === 'md' ? 'size-9 pointer-coarse:size-11' : 'size-7 pointer-coarse:size-10',
        on ? 'bg-cyan text-coal' : danger ? 'text-dim hover:bg-red/15 hover:text-red' : 'text-dim hover:bg-raise hover:text-ink', className)}
    >{icon}</button>
  );
}

export function Button({ children, onClick, tone = 'plain', disabled, className, title }: {
  children: ReactNode; onClick?: () => void; tone?: 'plain' | 'cyan' | 'orange' | 'ghost'; disabled?: boolean; className?: string; title?: string;
}) {
  const t = {
    plain: 'bg-raise border border-line hover:border-line2 text-ink', ghost: 'text-dim hover:text-ink hover:bg-raise',
    cyan: 'bg-cyan text-coal font-semibold hover:brightness-110', orange: 'bg-orange text-coal font-semibold hover:brightness-110',
  }[tone];
  return <button type="button" title={title} disabled={disabled} onClick={onClick} className={cx('inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 whitespace-nowrap transition pointer-coarse:h-11 disabled:opacity-40', t, className)}>{children}</button>;
}

/**
 * Number input that commits on blur / Enter, clamps to its range, and steps with the
 * arrow keys (Shift = ×10). `null` shows an empty field (mixed selection).
 */
export function NumberField({ value, onChange, min, max, step = 1, digits = 3, unit, id, label, className, live = true, soon }: {
  value: number | null; onChange: (v: number) => void; min?: number; max?: number; step?: number; digits?: number; unit?: string; id?: string; label?: string; className?: string; /** false: arrow keys only edit the text, Enter carries it out */ live?: boolean; /** carry out what is typed after a short pause, without Enter */ soon?: boolean;
}) {
  const shown = value === null ? '' : String(+value.toFixed(digits));
  const [text, setText] = useState(shown);
  const editing = useRef(false), wait = useRef(0);
  useEffect(() => () => clearTimeout(wait.current), []);
  useEffect(() => { if (!editing.current) setText(shown); }, [shown]);
  const clamp = (v: number): number => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v));
  const commit = (): void => {
    editing.current = false; clearTimeout(wait.current);
    const v = parseFloat(text.replace(',', '.'));
    if (Number.isFinite(v)) { const c = clamp(v); setText(String(+c.toFixed(digits))); if (c !== value) onChange(c); } else setText(shown);
  };
  return (
    <span className={cx('field flex min-w-0 items-center', className)}>
      <input
        id={id} aria-label={label} inputMode="decimal" value={text} className="w-full min-w-0 bg-transparent pl-2 pr-1 text-right"
        onFocus={(e) => { editing.current = true; e.currentTarget.select(); }}
        onChange={(e) => { setText(e.target.value); clearTimeout(wait.current); const v = parseFloat(e.target.value.replace(',', '.')); if (soon && v >= (min ?? -Infinity) && v <= (max ?? Infinity)) wait.current = window.setTimeout(() => onChange(v), 500); }} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur(); // leaving the field commits it
          if (e.key === 'Escape') { editing.current = false; setText(shown); e.currentTarget.blur(); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const v = clamp((Number.isFinite(parseFloat(text)) ? parseFloat(text) : 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            setText(String(+v.toFixed(digits))); if (live) onChange(+v.toFixed(digits));
          }
          e.stopPropagation();
        }}
      />
      {unit && <span className="shrink-0 pr-2 text-[13px] text-faint">{unit}</span>}
    </span>
  );
}

export function Select<T extends string>({ value, options, onChange, id, label, className }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; id?: string; label?: string; className?: string }) {
  return (
    <span className={cx('field relative flex min-w-0 items-center', className)}>
      <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className="h-full w-full min-w-0 cursor-pointer truncate bg-transparent pl-2 pr-7">
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-2 text-faint" />
    </span>
  );
}

export function Toggle({ value, onChange, id, label }: { value: boolean; onChange: (v: boolean) => void; id?: string; label?: string }) {
  return (
    <button
      id={id} type="button" role="switch" aria-checked={value} aria-label={label} onClick={() => onChange(!value)}
      className={cx('relative h-5 w-9 shrink-0 rounded-full border transition-colors pointer-coarse:h-7 pointer-coarse:w-12', value ? 'border-cyan bg-cyan' : 'border-line2 bg-coal')}
    ><span className={cx('absolute top-1/2 size-3.5 -translate-y-1/2 rounded-full transition-all pointer-coarse:size-5', value ? 'right-0.5 bg-coal' : 'left-0.5 bg-dim')} /></button>
  );
}

/** For values that are found by feel; a number field beside it shows and takes the exact one. */
export function Slider({ value, min, max, step = 1, onChange, label, className }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; label: string; className?: string }) {
  return <input type="range" aria-label={label} value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} className={cx('slide', className)} style={{ '--f': `${((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100}%` } as React.CSSProperties} />;
}
export function Segmented<T extends string>({ value, options, onChange, className }: { value: T; options: readonly (readonly [T, ReactNode, string?])[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cx('flex rounded-md border border-line bg-coal p-0.5', className)}>
      {options.map(([v, t, title]) => (
        <button key={v} type="button" role="tab" aria-selected={v === value} title={title} onClick={() => onChange(v)}
          className={cx('flex h-7 flex-1 items-center justify-center gap-1.5 rounded px-2.5 whitespace-nowrap transition-colors pointer-coarse:h-9', v === value ? 'bg-raise text-ink' : 'text-dim hover:text-ink')}
        >{t}</button>
      ))}
    </div>
  );
}

export function Swatch({ color, size = 12, className }: { color: string; size?: number; className?: string }) {
  return <span aria-hidden className={cx('inline-block shrink-0 rounded-[3px] ring-1 ring-white/15', className)} style={{ width: size, height: size, background: color }} />;
}

/** Popover menu anchored to its trigger; closes on outside click or Escape. */
export function Menu({ trigger, children, align = 'left', width = 220, float }: { trigger: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; width?: number; /** centre above or below the trigger, where there is room, outside any scrolling parent */ float?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ left: number; bottom?: number; top?: number }>();
  useEffect(() => {
    if (!open || !float || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setSpot({ left: Math.max(12, Math.min(window.innerWidth - width - 12, r.left + r.width / 2 - width / 2)), ...(r.top > window.innerHeight / 2 ? { bottom: window.innerHeight - r.top + 10 } : { top: r.bottom + 6 }) });
  }, [open, float, width]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent): void => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }; // only closes the menu, the selection stays
    document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger(open, () => setOpen(!open))}
      {open && <div role="menu" className={cx('z-50 rounded-lg border border-line2 bg-panel p-1 shadow-xl shadow-black/50', float ? 'fixed' : 'absolute top-full mt-1.5', !float && (align === 'right' ? 'right-0' : 'left-0'))} style={{ width, maxWidth: 'calc(100vw - 24px)', ...(float ? spot ?? { visibility: 'hidden' } : {}) }}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
export function MenuItem({ children, onClick, note, icon, disabled }: { children: ReactNode; onClick: () => void; note?: string; icon?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left hover:bg-raise disabled:opacity-40 pointer-coarse:py-2.5">
      {icon && <span className="shrink-0 text-dim">{icon}</span>}
      <span className="min-w-0"><span className="block truncate">{children}</span>{note && <span className="block truncate text-[13px] text-faint">{note}</span>}</span>
    </button>
  );
}
