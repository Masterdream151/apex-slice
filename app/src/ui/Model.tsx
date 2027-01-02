/** Panels of the modelling tools. */
import { Circle, Hexagon, Image as Picture, Minus, Plus, RectangleHorizontal, Scissors } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { actOf } from '../app/detail';
import { SCREWS, ScrewHead, ScrewSize, silhouette } from '../app/outline';
import { hooks } from '../app/slicer';
import { CutOptions, Detail, FaceMode, set, Shape, toast, useApp } from '../app/store';
import { Button, cx, NumberField, PAIR, Segmented, Select, Swatch, Toggle } from './bits';
import { Line, Triple } from './Prepare';

/** A number that is carried out once and then starts again from its resting value. */
function Once({ id, value = 0, unit = 'mm', step = 1, min, max, onSet }: { id: string; value?: number; unit?: string; step?: number; min?: number; max?: number; onSet: (v: number) => void }) {
  const [n, again] = useState(0);
  return <NumberField key={`${n}:${value.toFixed(3)}`} id={id} className="w-[92px]" value={value} digits={3} step={step} unit={unit} min={min} max={max} live={false} onChange={(v) => { onSet(v); setTimeout(() => again((q) => q + 1), 60); }} />;
}

const MODES: readonly (readonly [FaceMode, string, string])[] = [['pull', 'Pull', 'Straight in or out'], ['move', 'Move', 'Any direction; the sides lean along'], ['tilt', 'Tilt', 'Change the angle'], ['size', 'Resize', 'Taper the sides']];

export function FacePanel() {
  const f = useApp((s) => s.face), snap = useApp((s) => s.snap), busy = useApp((s) => s.busy), i = f.info;
  const go = hooks.face!;
  const [shift, setShift] = useState<[number, number, number]>([0, 0, 0]);
  useEffect(() => setShift([0, 0, 0]), [i]);
  return (
    <div className="space-y-2">
      <Segmented value={f.mode} onChange={(mode) => set({ face: { ...f, mode } })} options={MODES} className="[&_button]:px-1" />
      {!i ? <p className="text-dim">{matchMedia('(pointer: coarse)').matches ? 'Tap a face to light it up, then drag it or its arrow.' : 'Point at a face to light it up, then drag it in or out.'}</p>
        : f.mode === 'pull' ? (
          <>
            <Line label="Pull by" id="f-by">
              <span className="flex items-center gap-1">
                <Button className="!w-8 !px-0" title="1 mm in" disabled={!!busy} onClick={() => go({ by: -1 })}><Minus size={15} /></Button>
                <Once id="f-by" min={i.min} max={i.max} onSet={(by) => go({ by })} />
                <Button className="!w-8 !px-0" title="1 mm out" disabled={!!busy} onClick={() => go({ by: 1 })}><Plus size={15} /></Button>
              </span>
            </Line>
            {i.dia !== undefined && <Line label={i.hole ? 'Hole diameter' : 'Diameter'} id="f-dia"><Once id="f-dia" value={i.dia} step={0.1} min={0.05} onSet={(dia) => go({ dia })} /></Line>}
            {i.thick !== undefined && <Line label="Thickness here" id="f-th"><Once id="f-th" value={i.thick} min={0.05} onSet={(thick) => go({ thick })} /></Line>}
            {i.sloped && <Segmented value={f.keep ? 'k' : 's'} onChange={(v) => set({ face: { ...f, keep: v === 'k' } })} options={[['s', 'Straight sides'], ['k', 'Keep slope']]} />}
          </>
        ) : f.mode === 'move' ? (
          <>
            <Triple label="Move by" v={shift} step={1} on={(a, v) => { const q = [...shift] as [number, number, number]; q[a] = v; setShift(q); }} />
            <Button className="w-full" tone="cyan" disabled={!!busy || shift.every((v) => !v)} onClick={() => go({ move: shift })}>Move face</Button>
          </>
        ) : f.mode === 'tilt' ? (
          <div className={PAIR}>
            <Line label="Up or down" id="f-t1"><Once id="f-t1" unit="°" step={5} min={-80} max={80} onSet={(v) => go({ tilt: [v, 0] })} /></Line>
            <Line label="Left or right" id="f-t2"><Once id="f-t2" unit="°" step={5} min={-80} max={80} onSet={(v) => go({ tilt: [0, v] })} /></Line>
          </div>
        ) : (
          <div className={PAIR}>
            <Line label="Width" id="f-w"><Once id="f-w" value={i.size[0]} min={0.05} onSet={(v) => go({ size: [v / i.size[0], 1] })} /></Line>
            <Line label="Height" id="f-h"><Once id="f-h" value={i.size[1]} min={0.05} onSet={(v) => go({ size: [1, v / i.size[1]] })} /></Line>
          </div>
        )}
      {i?.details && <Line label="Details move along" id="f-carry"><Toggle id="f-carry" value={f.carry} onChange={(carry) => set({ face: { ...f, carry } })} /></Line>}
      <div className={PAIR}>
        <Line label="Snap 0.5 mm" id="f-snap"><Toggle id="f-snap" value={snap} onChange={(v) => set({ snap: v })} /></Line>
        <Line label="Join curves" id="f-bend"><NumberField id="f-bend" className="w-[64px]" value={f.bend} min={0} max={80} step={5} digits={0} unit="°" onChange={(bend) => set({ face: { ...f, bend } })} /></Line>
      </div>
    </div>
  );
}

const touch = (): boolean => matchMedia('(pointer: coarse)').matches;
/** Position and angle of the plane that Lengthen and Cut share, plus what to do with it. */
export function PlanePanel({ cut }: { cut?: boolean }) {
  const p = useApp((s) => s.plane), c = useApp((s) => s.cut), snap = useApp((s) => s.snap), busy = useApp((s) => !!s.busy), i = p.info, go = hooks.plane!;
  const opt = (d: Partial<CutOptions>): void => set({ cut: { ...c, ...d } });
  return (
    <div className="space-y-2">
      <Segmented value={p.axis} onChange={(axis) => set({ plane: { ...p, axis, tilt: false } })} options={[['x', 'X', 'Along the X axis'], ['y', 'Y', 'Along the Y axis'], ['z', 'Z', 'Along the Z axis'], ['face', 'A face', 'Straight out of a face you pick']]} className="[&_button]:px-1" />
      <p className="text-[13px] leading-snug text-faint">{p.axis === 'face' ? `${touch() ? 'Tap' : 'Click'} a face: the plane lines up with it.` : cut ? `${touch() ? 'Tap' : 'Click'} the part where the cut should go, or drag the arrow.` : `${touch() ? 'Tap' : 'Click'} the part where it should grow, then drag the arrow.`}</p>
      {i && (
        <>
          <div className={cut ? PAIR : 'space-y-2'}>
          <Line label="Position" id="pl-at"><NumberField id="pl-at" className="w-[92px]" value={i.at} digits={2} min={0.05} max={i.length} unit="mm" onChange={(at) => go({ at })} /></Line>
          {!cut && (
            <>
              <Line label="Add" id="pl-by">
                <span className="flex items-center gap-1">
                  <Button className="!w-8 !px-0" title="1 mm shorter" disabled={busy} onClick={() => go({ by: -1 })}><Minus size={15} /></Button>
                  <Once id="pl-by" onSet={(by) => go({ by })} />
                  <Button className="!w-8 !px-0" title="1 mm longer" disabled={busy} onClick={() => go({ by: 1 })}><Plus size={15} /></Button>
                </span>
              </Line>
              <Line label="Total length" id="pl-len"><Once id="pl-len" value={i.length} min={0.1} onSet={(length) => go({ length })} /></Line>
            </>
          )}
          <div className={cut ? undefined : PAIR}>
            <Line label="Tilt the plane" id="pl-tilt"><Toggle id="pl-tilt" value={p.tilt} onChange={(tilt) => set({ plane: { ...p, tilt } })} /></Line>
            {!cut && <Line label="Snap 0.5 mm" id="pl-snap"><Toggle id="pl-snap" value={snap} onChange={(v) => set({ snap: v })} /></Line>}
          </div>
          </div>
          {(p.tilt || i.lean.some((v) => v)) && (
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField label="Tilt one way" value={i.lean[0]} digits={1} min={-89} max={89} step={5} unit="°" onChange={(v) => go({ lean: [v, i.lean[1]] })} />
              <NumberField label="Tilt the other way" value={i.lean[1]} digits={1} min={-89} max={89} step={5} unit="°" onChange={(v) => go({ lean: [i.lean[0], v] })} />
            </div>
          )}
        </>
      )}
      {cut && (
        <>
          <Line label="Keep" id="cut-keep"><Segmented value={c.keep} onChange={(keep) => opt({ keep })} options={[['both', 'Both'], ['far', p.axis === 'z' ? 'Top' : 'Front', 'The side the arrow points to'], ['near', p.axis === 'z' ? 'Bottom' : 'Back', 'The other side']]} className="[&_button]:!px-2" /></Line>
          <div>
            <Line label="Stand on the cut" id="cut-stand"><Toggle id="cut-stand" value={c.stand} onChange={(stand) => opt({ stand })} /></Line>
            {c.keep === 'both' && <><p className="mb-1 mt-1.5 text-dim">Join the halves with</p><Segmented value={c.pins ? (c.dove ? 'dove' : 'pins') : 'none'} onChange={(v) => opt({ pins: v !== 'none', dove: v === 'dove', ...(v === 'dove' && !c.dove ? { dia: 12 } : v === 'pins' && c.dove ? { dia: 5 } : {}) })} options={[['none', 'Nothing'], ['pins', 'Pins', 'Round holes and loose pins that line the halves up'], ['dove', 'Dovetail', 'Tongues that slide into grooves and hold without glue']]} className="[&_button]:px-1" /></>}
          </div>
          {c.keep === 'both' && c.pins && (
            <div className="grid grid-cols-3 gap-1.5 text-[13px] text-faint">
              <label>Count<NumberField value={c.count} min={1} max={12} digits={0} onChange={(count) => opt({ count })} /></label>
              <label>{c.dove ? 'Width' : 'Diameter'}<NumberField value={c.dia} min={1} max={40} digits={2} onChange={(dia) => opt({ dia })} /></label>
              <label>Play<NumberField value={c.gap} min={0} max={2} step={0.05} digits={2} onChange={(gap) => opt({ gap })} /></label>
            </div>
          )}
          <Button className="w-full" tone="cyan" disabled={busy || !i} onClick={() => go({ cut: true })}><Scissors size={15} />Cut</Button>
        </>
      )}
    </div>
  );
}

/** Section through a countersunk hole. */
const ScrewIcon = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 5h3l4 5v9" /><path d="M22 5h-3l-4 5v9" /><path d="M2 19h7" /><path d="M15 19h7" /></svg>;
const SlotIcon = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="7.5" width="20" height="9" rx="4.5" /></svg>;
const SHAPES: [Shape, string, React.ReactNode][] = [
  ['screw', 'Screw hole', <ScrewIcon />], ['circle', 'Circle', <Circle size={17} />], ['rect', 'Rectangle', <RectangleHorizontal size={17} />], ['slot', 'Slot', <SlotIcon />],
  ['hex', 'Hexagon', <Hexagon size={17} />], ['picture', 'Picture or logo', <Picture size={17} />],
];
const HEADS: readonly (readonly [ScrewHead, string])[] = [['plain', 'Clearance hole'], ['sink', 'Countersunk'], ['cap', 'Cap head, sunk in'], ['nut', 'Nut trap'], ['insert', 'Heat-set insert']];

/** Holes, shapes and pictures. */
export function DetailPanel() {
  const d = useApp((s) => s.detail), at = useApp((s) => s.placed), busy = useApp((s) => !!s.busy), fil = useApp((s) => s.filaments), snap = useApp((s) => s.snap), go = hooks.detail!;
  const file = useRef<HTMLInputElement>(null), put = (p: Partial<Detail>): void => set({ detail: { ...d, ...p } }), act = actOf(d);
  const num = (id: string, label: string, k: 'dia' | 'w' | 'h' | 'r' | 'flats' | 'wide' | 'height' | 'depth', min = 0.1, step = 1) => <Line label={label} id={id}><NumberField id={id} className="w-[92px]" value={d[k]} min={min} max={400} step={step} digits={2} unit="mm" onChange={(v) => put({ [k]: v })} /></Line>;
  const pick = (f: File | undefined): void => { if (f) void silhouette(f, f.name).then((r) => put({ art: { name: f.name.replace(/\.[^.]+$/, ''), ...r } })).catch((e: Error) => toast(e.message, 'bad', 7000)); };
  return (
    <div className="space-y-2">
      <div className="flex justify-between rounded-md border border-line bg-coal p-0.5" role="tablist" aria-label="Shape">
        {SHAPES.map(([k, l, i]) => <button key={k} type="button" role="tab" title={l} aria-label={l} aria-selected={d.shape === k} onClick={() => put({ shape: k, ...(k === 'picture' ? (d.shape === 'picture' ? {} : { act: 'raise' as const, through: false }) : d.shape === 'picture' || d.shape === 'screw' ? { act: 'cut' as const, through: true } : {}) })} className={cx('grid h-8 flex-1 place-items-center rounded pointer-coarse:h-11', d.shape === k ? 'bg-raise text-ink' : 'text-dim hover:text-ink')}>{i}</button>)}
      </div>
      {d.shape === 'screw' && (
        <div className="space-y-2">
          <Line label="Thread" id="d-screw"><Select id="d-screw" className="w-[92px]" value={d.screw} options={Object.keys(SCREWS).map((k) => [k as ScrewSize, k] as const)} onChange={(screw) => put({ screw })} /></Line>
          <Line label="Type" id="d-head"><Select id="d-head" className="w-[150px]" value={d.head} options={HEADS} onChange={(head) => put({ head })} /></Line>
        </div>
      )}
      {d.shape === 'circle' && num('d-dia', 'Diameter', 'dia')}
      {d.shape === 'rect' && <><div className={PAIR}>{num('d-w', 'Width', 'w')}{num('d-h', 'Height', 'h')}</div>{num('d-r', 'Corner radius', 'r', 0, 0.5)}</>}
      {d.shape === 'slot' && <div className={PAIR}>{num('d-w', 'Length', 'w')}{num('d-h', 'Width', 'h')}</div>}
      {d.shape === 'hex' && num('d-hex', 'Across flats', 'flats')}
      {d.shape === 'picture' && (
        <>
          <Button className="w-full" onClick={() => file.current?.click()}><Picture size={15} /><span className="truncate">{d.art?.name ?? 'Choose a picture'}</span></Button>
          <input ref={file} type="file" hidden accept="image/*,.svg" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          {d.art ? num('d-wide', 'Width', 'wide', 1) : <p className="text-[13px] leading-snug text-faint">SVG or PNG. The dark or solid areas become the shape.</p>}
        </>
      )}
      {d.shape !== 'screw' && <Segmented value={d.act} onChange={(a) => put({ act: a })} options={[['raise', 'Raise', 'Build it up from the surface'], ['cut', 'Cut in', 'Take it out of the part'], ['inlay', 'Inlay', 'Level with the surface, in another filament']]} className="[&_button]:px-1" />}
      <div className={PAIR}>
        {act === 'raise' && num('d-height', 'Height', 'height', 0.1, 0.2)}
        {act === 'cut' && !(d.shape === 'screw' && d.head === 'insert') ? <Line label="Right through" id="d-thr"><Toggle id="d-thr" value={d.through} onChange={(through) => put({ through })} /></Line> : null}
        {(act === 'inlay' || (act === 'cut' && !d.through && !(d.shape === 'screw' && d.head === 'insert'))) && num('d-depth', 'Depth', 'depth', 0.1, 0.2)}
        {act !== 'cut' && fil.length > 1 && (
          <div className="flex min-h-8 items-center justify-between gap-2">
            <span className="text-dim max-[719px]:sr-only">Filament</span>
            <span className="flex flex-1 justify-end gap-1">{fil.map((f, i) => <button key={i} type="button" title={`T${i} ${f.name}`} aria-label={`Filament T${i}`} aria-pressed={d.slot === i} onClick={() => put({ slot: d.slot === i ? null : i })} className={cx('grid size-8 place-items-center rounded-md border pointer-coarse:size-9', d.slot === i ? 'border-cyan bg-raise' : 'border-line hover:border-line2')}><Swatch color={f.color} size={14} /></button>)}</span>
          </div>
        )}
        <Line label="Rotation" id="d-turn"><NumberField id="d-turn" className="w-[92px]" value={d.turn} min={-180} max={180} step={5} digits={1} unit="°" onChange={(turn) => put({ turn })} /></Line>
        <Line label="Snap 0.5 mm" id="d-snap"><Toggle id="d-snap" value={snap} onChange={(v) => set({ snap: v })} /></Line>
      </div>
      {at && !at.round && (
        <div className="flex items-center gap-1.5">
          <span className="text-[13px] leading-tight text-faint">From middle</span>
          <NumberField className="flex-1" label="Right of the middle" value={at.x} digits={2} onChange={(x) => go({ x })} />
          <NumberField className="flex-1" label="Above the middle" value={at.y} digits={2} onChange={(y) => go({ y })} />
          <Button className="!h-[30px] !px-2 pointer-coarse:!h-10" title="To the middle of the face" onClick={() => go({ centre: true })}>Center</Button>
        </div>
      )}
      <div className="sticky -bottom-3 -mx-3 -mb-3 bg-panel px-3 pb-3 pt-1">
        <Button className="w-full" tone="cyan" disabled={!at || busy} onClick={() => go({ apply: true })}>{!at ? `${touch() ? 'Tap' : 'Click'} a face to place it` : act === 'raise' ? 'Add to part' : act === 'cut' ? 'Cut out' : 'Set in'}</Button>
      </div>
    </div>
  );
}

export function EdgePanel() {
  const e = useApp((s) => s.edge), snap = useApp((s) => s.snap), busy = useApp((s) => !!s.busy), i = e.info, go = hooks.edge!;
  return (
    <div className="space-y-2">
      <Segmented value={e.kind} onChange={(kind) => set({ edge: { ...e, kind } })} options={[['round', 'Round'], ['bevel', 'Bevel']]} />
      <p className="text-[13px] leading-snug text-faint">{!i ? `${touch() ? 'Tap' : 'Click'} the edges you want. Outer edges are taken off, inner corners are filled.` : `${i.count} ${i.count > 1 ? 'edges' : 'edge'} picked. Drag one to change the size.`}</p>
      <Line label={e.kind === 'round' ? 'Radius' : 'Width'} id="e-size"><NumberField id="e-size" className="w-[92px]" value={e.size} min={0.05} max={i ? i.max : 200} step={0.5} digits={2} unit="mm" onChange={(size) => set({ edge: { ...e, size } })} /></Line>
      <div className={PAIR}>
        <Line label="Around corners" id="e-loop"><Toggle id="e-loop" value={e.corners} onChange={(corners) => set({ edge: { ...e, corners } })} /></Line>
        <Line label="Snap 0.5 mm" id="e-snap"><Toggle id="e-snap" value={snap} onChange={(v) => set({ snap: v })} /></Line>
      </div>
      <Button className="w-full" tone="cyan" disabled={!i || busy} onClick={() => go({ apply: true })}>{e.kind === 'round' ? 'Round' : 'Bevel'}{i && i.count > 1 ? ` ${i.count} edges` : ''}</Button>
    </div>
  );
}
