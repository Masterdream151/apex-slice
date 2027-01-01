/** Own.tsx: print settings of one object or piece, where they differ from the plate's. */
import { ChevronDown, ChevronRight, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { baseOf, setOwn } from '../app/parts';
import { SceneObject, ScenePart, useApp } from '../app/store';
import { Own, OWN_KEYS } from '../engine/regions';
import { Control } from './Sidebar';
import { Field, PROCESS_SECTIONS } from './schema';
import type { Process } from '../engine/settings';
import { Button, cx } from './bits';

const NAMES: Partial<Record<keyof Own, string>> = { infillDensity: 'Infill', infillPattern: 'Infill pattern', support: 'Automatic supports' };
const FIELDS = OWN_KEYS.map((k) => { const f = PROCESS_SECTIONS.flatMap((s) => s.fields).find((q) => q.key === k)!; return { ...f, label: NAMES[k] ?? f.label } as Field<Process>; });
const count = (own?: Own): number => Object.keys(own ?? {}).length;

/** In the list: this one has settings of its own. */
export const OwnSign = ({ own }: { own?: Own }) => (count(own) ? <SlidersHorizontal size={13} className="shrink-0 text-cyan" aria-label="Has its own print settings" /> : null);

export function OwnSettings({ o, p }: { o: SceneObject; p: ScenePart | null }) {
  const process = useApp((s) => s.process), own = (p ?? o).own, n = count(own), [open, setOpen] = useState(n > 0), base = baseOf({ process }, o, p);
  return (
    <div className="mb-2.5 rounded-md border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-8 w-full items-center gap-1.5 px-2 text-left hover:bg-raise/60 pointer-coarse:h-11">
        {open ? <ChevronDown size={14} className="text-faint" /> : <ChevronRight size={14} className="text-faint" />}<span className="flex-1">Print settings</span>
        <span className={cx('text-[13px]', n ? 'text-cyan' : 'text-faint')}>{n ? `${n} of its own` : 'As the plate'}</span>
      </button>
      {open && (
        <div className="space-y-1 border-t border-line px-2 py-1.5">
          {FIELDS.map((f) => {
            const k = f.key as keyof Own, mine = own?.[k] !== undefined;
            return (
              <div key={k} className="grid min-h-[30px] grid-cols-[minmax(0,1fr)_104px] items-center gap-2">
                <span className="flex min-w-0 items-center gap-1"><span className={cx('min-w-0 leading-tight', mine ? 'text-cyan' : 'text-dim')}>{f.label}</span>
                  {mine && <button type="button" aria-label={`${f.label}: back to the plate's setting`} title="Back to the plate's setting" onClick={() => setOwn(o, p, { [k]: undefined })} className="shrink-0 text-faint hover:text-ink pointer-coarse:p-2"><RotateCcw size={12} /></button>}</span>
                <div className="flex justify-end"><Control f={f} v={own?.[k] ?? base[k]} id={`own-${k}`} put={(v) => setOwn(o, p, { [k]: v })} /></div>
              </div>
            );
          })}
          {n > 0 && <Button className="w-full" onClick={() => setOwn(o, p, Object.fromEntries(OWN_KEYS.map((k) => [k, undefined])))}>Use the plate's settings</Button>}
          <p className="text-[13px] leading-snug text-faint">{p ? 'For this piece only.' : o.parts.length > 1 ? 'For all its pieces, unless one has its own.' : 'For this object only.'} Layer height is the same for the whole plate.</p>
        </div>
      )}
    </div>
  );
}
