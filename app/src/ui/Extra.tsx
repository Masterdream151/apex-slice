/** Smaller panels: measuring, settings by height, lighter meshes, and the row of plates. */
import { ChevronDown, ChevronRight, Feather, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import * as THREE from 'three';
import { simplifyPart } from '../app/simplify';
import { addPlate, allPlates, goPlate, removePlate, sizeOfPlate } from '../app/plates';
import { trisOf } from '../app/parts';
import { boxOfObject, edit, get, SceneObject, ScenePart, set, shownParts, useApp } from '../app/store';
import type { Band, Own } from '../engine/regions';
import type { Process } from '../engine/settings';
import { Button, cx, IconButton, NumberField } from './bits';
import { Field, PROCESS_SECTIONS } from './schema';
import { Control } from './Sidebar';

const touch = (): boolean => matchMedia('(pointer: coarse)').matches;
const Row = ({ l, v, big }: { l: string; v: string; big?: boolean }) => <><dt className={big ? 'self-center' : 'text-faint'}>{l}</dt><dd className={cx('whitespace-nowrap text-right tabular-nums', big && 'text-[18px] font-semibold text-cyan')}>{v}</dd></>;

export function MeasurePanel() {
  const m = useApp((s) => s.measure), mm = (v: number): string => `${v.toFixed(2)} mm`, [a, b] = m, word = touch() ? 'Tap' : 'Click';
  if (!a) return <p className="text-dim">{word} a place on a model for its thickness or diameter, then a second one for the distance. Corners and edges catch the point.</p>;
  const one = (q: typeof a): React.ReactNode => <>{q.dia !== undefined && <Row l={q.hole ? 'Hole diameter' : 'Diameter'} v={mm(q.dia)} big={!b} />}{q.thick !== undefined && <Row l="Thickness here" v={mm(q.thick)} big={!b && q.dia === undefined} />}</>;
  let two: React.ReactNode = null;
  if (b) {
    const A = new THREE.Vector3(...a.at), B = new THREE.Vector3(...b.at), n = new THREE.Vector3(...a.out), k = new THREE.Vector3(...b.out), d = B.clone().sub(A), dot = Math.max(-1, Math.min(1, n.dot(k))), flat = a.flat && b.flat;
    two = <><Row l="Distance" v={mm(d.length())} big /><Row l="Along X" v={mm(Math.abs(d.x))} /><Row l="Along Y" v={mm(Math.abs(d.y))} /><Row l="Along Z" v={mm(Math.abs(d.z))} />
      {flat && Math.abs(dot) > 0.9998 && Math.abs(d.dot(n)) > 0.005 && <Row l="Between the two faces" v={mm(Math.abs(d.dot(n)))} />}
      {flat && Math.abs(dot) <= 0.9998 && <Row l="Angle between faces" v={`${(180 - (Math.acos(dot) * 180) / Math.PI).toFixed(1)}°`} />}</>;
  }
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">{b ? two : one(a)}</dl>
      {!b ? <p className="text-[13px] leading-snug text-faint">{word} a second place to measure the distance.</p> : <p className="text-[13px] leading-snug text-faint">{word} again to start a new measurement.</p>}
      <Button className="w-full" onClick={() => set({ measure: [] })}>Clear</Button>
    </div>
  );
}

/* ---- settings by height --------------------------------------------- */

const KEYS = ['infillDensity', 'infillPattern', 'wallCount', 'support'] as const;
const FIELDS = KEYS.map((k) => { const f = PROCESS_SECTIONS.flatMap((s) => s.fields).find((q) => q.key === k)!; return { ...f, label: { infillDensity: 'Infill', infillPattern: 'Infill pattern', wallCount: 'Wall loops', support: 'Automatic supports' }[k] } as Field<Process>; });
const HIGH = PROCESS_SECTIONS[0].fields.find((f) => f.key === 'layerHeight')! as Field<Process>;
export function Heights({ o }: { o: SceneObject }) {
  const p = useApp((s) => s.process), list = o.bands ?? [], [open, setOpen] = useState(list.length > 0), top = boxOfObject(o).max.z;
  const put = (bands: Band[]): void => edit(get().objects.map((q) => (q.id === o.id ? { ...q, bands: bands.length ? bands : undefined } : q)));
  const change = (i: number, d: Partial<Band>): void => put(list.map((b, k) => (k === i ? { ...b, ...d } : b)));
  const add = (): void => { const z0 = list.length ? Math.min(list[list.length - 1].z1, top * 0.9) : 0, z1 = Math.round(Math.max(z0 + 1, list.length ? top : top / 2) * 10) / 10; put([...list, { z0, z1, own: {} }]); setOpen(true); };
  return (
    <div className="mb-2.5 rounded-md border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-8 w-full items-center gap-1.5 px-2 text-left hover:bg-raise/60 pointer-coarse:h-11">
        {open ? <ChevronDown size={14} className="text-faint" /> : <ChevronRight size={14} className="text-faint" />}<span className="flex-1">Settings by height</span><span className={cx('text-[13px]', list.length ? 'text-cyan' : 'text-faint')}>{list.length ? `${list.length} ${list.length > 1 ? 'zones' : 'zone'}` : 'None'}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-2 py-2">
          {list.map((b, i) => (
            <div key={i} className="space-y-1 rounded-md bg-raise/50 p-1.5" role="group" aria-label={`Zone ${i + 1}`}>
              <div className="flex items-end gap-1.5">
                <label className="min-w-0 flex-1 text-[13px] text-faint">From<NumberField id={`z0-${i}`} value={b.z0} min={0} max={2000} step={1} digits={2} unit="mm" onChange={(z0) => change(i, { z0, z1: Math.max(b.z1, z0 + 0.1) })} /></label>
                <label className="min-w-0 flex-1 text-[13px] text-faint">To<NumberField id={`z1-${i}`} value={b.z1} min={0.1} max={2000} step={1} digits={2} unit="mm" onChange={(z1) => change(i, { z1, z0: Math.min(b.z0, z1 - 0.1) })} /></label>
                <IconButton size="sm" icon={<Trash2 size={15} />} label={`Delete zone ${i + 1}`} danger onClick={() => put(list.filter((_, k) => k !== i))} />
              </div>
              {[HIGH, ...FIELDS].map((f) => {
                const high = f === HIGH, v = high ? b.layerHeight : b.own[f.key as keyof Own], mine = v !== undefined;
                const go = (x: unknown): void => change(i, high ? { layerHeight: x as number | undefined } : { own: Object.fromEntries(Object.entries({ ...b.own, [f.key]: x }).filter(([, q]) => q !== undefined)) as Own });
                if (high && p.adaptive) return null;
                return (
                  <div key={f.key} className="grid min-h-[30px] grid-cols-[minmax(0,1fr)_96px] items-center gap-2">
                    <span className="flex min-w-0 items-center gap-1"><span className={cx('leading-tight', mine ? 'text-cyan' : 'text-dim')}>{f.label}</span>{mine && <button type="button" aria-label={`${f.label}: same as the rest`} title="Same as the rest" onClick={() => go(undefined)} className="text-faint hover:text-ink pointer-coarse:p-2"><X size={12} /></button>}</span>
                    <div className="flex justify-end"><Control f={f} v={v ?? p[f.key as keyof Process]} id={`z-${i}-${f.key}`} put={go} /></div>
                  </div>
                );
              })}
            </div>
          ))}
          <Button className="w-full" onClick={add}><Plus size={14} />Add a zone</Button>
          <p className="text-[13px] leading-snug text-faint">Measured from the plate. {p.adaptive ? 'Layer heights are set by Adaptive layers.' : 'Everything on the plate shares its layers, so a zone with thinner ones counts for all objects.'}</p>
        </div>
      )}
    </div>
  );
}

/* ---- lighter meshes -------------------------------------------------- */

export function Lighter({ o, p }: { o: SceneObject; p: ScenePart | null }) {
  const n = trisOf(p ? [p] : shownParts(o)), busy = useApp((s) => !!s.busy), [open, setOpen] = useState(false);
  if (n < 2000) return null;
  return (
    <div className="mb-2.5 rounded-md border border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-8 w-full items-center gap-2 px-2 text-left hover:bg-raise/60 pointer-coarse:h-11"><Feather size={15} className="text-cyan" /><span className="flex-1">Make it lighter</span><span className="text-[13px] text-faint">{n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : `${Math.round(n / 1000)} k`} triangles</span></button>
      {open && <div className="space-y-1.5 border-t border-line p-2"><div className="grid grid-cols-3 gap-1">{([['Finest', 0.01], ['Fine', 0.03], ['Strong', 0.1]] as const).map(([l, e]) => <Button key={l} disabled={busy} className="!px-0 text-[13px]" title={`The surface may move by ${e} mm`} onClick={() => void simplifyPart(o, p, e)}>{l}</Button>)}</div>
        <p className="text-[13px] leading-snug text-faint">Takes out triangles that hardly matter, so editing and slicing go faster. The surface moves by at most 0.01, 0.03 or 0.1 mm. A layer is about 0.2 mm.</p></div>}
    </div>
  );
}

/* ---- plates ----------------------------------------------------------- */

/** Shown once there is more than one plate. */
export function PlateRow() {
  const s = useApp(), [sure, setSure] = useState(-1), n = s.plates.length;
  if (n < 2 || s.mode !== 'prepare') return null;
  const all = allPlates(s), here = all[s.plate];
  return (
    <div className="card pointer-events-auto flex max-w-full items-center gap-1 self-start p-1" role="toolbar" aria-label="Plates">
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {all.map((p, i) => <button key={p.id} type="button" aria-pressed={i === s.plate} title={`Plate ${i + 1}: ${sizeOfPlate(p.objects)}`} disabled={!!s.job} onClick={() => { setSure(-1); goPlate(i); }} className={cx('flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 pointer-coarse:h-11', i === s.plate ? 'bg-cyan/15 font-medium text-cyan' : 'text-dim hover:bg-raise hover:text-ink')}>Plate {i + 1}<span className="text-[13px] text-faint">{p.objects.length}</span></button>)}
      </div>
      <IconButton size="sm" icon={<Plus size={16} />} label="New plate" disabled={!!s.job} onClick={() => { addPlate(); }} />
      {sure === s.plate ? <Button tone="ghost" className="!text-red" onClick={() => { setSure(-1); removePlate(); }}>Delete plate {s.plate + 1}?</Button>
        : <IconButton size="sm" icon={<Trash2 size={15} />} label="Delete this plate" disabled={!!s.job} onClick={() => { if (here.objects.length) setSure(s.plate); else removePlate(); }} />}
    </div>
  );
}
