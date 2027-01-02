/** Overlays of the Prepare view: tool rail, tool settings, plate contents. */
import { lettersSoon, live, openText } from '../app/text';
import { fontOf } from '../fonts/fontRegistry';
import { hooks } from '../app/slicer';
import { ArrowDownToLine, Blend, Box, Brush, Check, ChevronDown, ChevronRight, Copy, Combine, Download, Ellipsis, Eraser, Eye, EyeOff, FlipHorizontal2, Grid2x2, Layers2, Link2, Move, PaintBucket, Redo2, RotateCcw, Rotate3d, Ruler, Scaling, Scissors, Shapes, Split, SquareRoundCorner, SquaresSubtract, Trash2, TriangleAlert, Type, WandSparkles, Undo2, UnfoldVertical, Unlink2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { applyTest, autoArrange, clearPaint, cloneSelected, exportModel, mirror, removeSelected, resetTransform, rotateBy, setPartSlot, splitSelected } from '../app/actions';
import { group, join, subtract } from '../app/combine';
import { clearMarks } from '../app/marks';
import { HollowEntry, HollowIcon, HollowPanel } from './HollowPanel';
import { Heights, Lighter, MeasurePanel } from './Extra';
import { addPlate, sendToPlate } from '../app/plates';
import { OwnSettings, OwnSign } from './Own';
import { SmoothEntry, SmoothIcon, SmoothPanel } from './Smooth';
import { LayersIcon, LayersPanel } from './Layers';
import { orientSelected } from '../app/orient';
import { geos } from '../app/geometry';
import { boxOfPart, movePart, pick, recolor, removePart, rename, scalePart, slotsOf, toggleHidden, trisOf, turnPart } from '../app/parts';
import { boxOfObject, dropped, get, isOutside, patchFilament, patchProcess, pickedPart, redo, SceneObject, ScenePart, set, shownParts, Tool, transformSelected, undo, useApp } from '../app/store';
import { Button, cx, IconButton, Menu, MenuItem, NumberField, Segmented, Select, Swatch, Toggle } from './bits';
import { TextPanel } from '../components/InlineTextEditor';
import { DetailPanel, EdgePanel, FacePanel, PlanePanel } from './Model';

/** Part resting on the plate with an arrow into it; no stock icon says "lay flat". */
const FlatIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18" /><path d="M7 17h10l2-6H5z" /><path d="M12 2v5" /><path d="m9.5 5 2.5 2.5L14.5 5" /></svg>
);

/** Block with its top face lifted. */
const PullIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14.5v3.6l8 3.4 8-3.4v-3.6" /><path d="m4 14.5 8 3.4 8-3.4-8-3.4z" /><path d="M12 8.5v-6" /><path d="m9 5 3-3 3 3" /></svg>
);

type Entry = [Tool, string, React.ReactNode];
/** Where it stands, what shape it has, what colour it is. */
const TOOLS: Entry[][] = [
  [['move', 'Move (M)', <Move size={18} />], ['rotate', 'Rotate (R)', <Rotate3d size={18} />], ['scale', 'Scale (S)', <Scaling size={18} />], ['flat', 'Lay flat (F)', <FlatIcon />]],
  [['face', 'Push or pull a face (E)', <PullIcon />], ['edge', 'Round or bevel edges (B)', <SquareRoundCorner size={18} />], ['stretch', 'Lengthen (L)', <UnfoldVertical size={18} />], ['cut', 'Cut (C)', <Scissors size={18} />], ['hollow', 'Hollow out (H)', <HollowIcon />], ['smooth', 'Smooth (G)', <SmoothIcon />], ['detail', 'Add a hole, shape or logo (T)', <Shapes size={18} />], ['text', 'Add, edit or replace text (X)', <Type size={18} />]],
  [['paint', 'Paint filaments, supports or the seam (P)', <Brush size={18} />], ['layers', 'Layer height (V)', <LayersIcon />], ['measure', 'Measure (D)', <Ruler size={18} />]],
];

/** One step back and forward again. In the top bar, so they are there whatever is open. */
export function BackForward({ words }: { words?: boolean }) {
  const past = useApp((s) => s.past.length > 0 || !!s.text), future = useApp((s) => s.future.length > 0 && !s.text), busy = useApp((s) => !!s.busy);
  const b = 'flex h-8 items-center justify-center gap-1.5 text-ink hover:bg-raise disabled:cursor-default disabled:text-faint disabled:hover:bg-transparent pointer-coarse:h-11';
  return (
    <span role="group" aria-label="Back and forward" className="flex shrink-0 overflow-hidden rounded-md border border-line2">
      <button type="button" aria-label="Back (undo)" title="Back: undo the last change (Ctrl Z)" disabled={!past || busy} onClick={undo} className={cx(b, words ? 'px-2.5' : 'w-9')}><Undo2 size={18} />{words && 'Back'}</button>
      <span className="w-px bg-line2" />
      <button type="button" aria-label="Forward (redo)" title="Forward: bring back what you undid (Ctrl Y)" disabled={!future || busy} onClick={redo} className={cx(b, words ? 'px-2.5' : 'w-9')}>{words && 'Forward'}<Redo2 size={18} /></button>
    </span>
  );
}

/** `row` lays the rail out horizontally for phones; tapping the active tool there toggles its settings. */
export function ToolRail({ row, onTool, extra }: { row?: boolean; onTool?: (t: Tool, again: boolean) => void; extra?: React.ReactNode }) {
  const rule = (k: string) => <span key={k} className={cx('shrink-0 bg-line', row ? 'mx-1 my-2 w-px self-stretch' : 'mx-1.5 my-1 h-px')} />;
  const tool = useApp((s) => s.tool), any = useApp((s) => s.objects.length > 0), busy = useApp((s) => !!s.busy);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => { if (row) bar.current?.querySelector('[aria-pressed="true"][data-tool]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }, [row, tool]);
  const bin = <IconButton icon={<Trash2 size={18} />} label="Delete (Del)" danger className="!text-red" disabled={!any || busy} onClick={removeSelected} />;
  const tools = TOOLS.map((g, k) => [k ? rule(`r${k}`) : null, ...g.map(([t, l, i]) => <IconButton key={t} tool icon={i} label={l} on={tool === t} disabled={!any || busy} onClick={() => { onTool?.(t, tool === t); set({ tool: t, ...(row ? {} : { menu: true }) }); if (!get().selected.length && get().objects.length) set({ selected: [get().objects[0].id] }); }} />)]);
  if (row) return (
    <div className="card pointer-events-auto flex items-center gap-0.5 p-1" role="toolbar" aria-label="Tools">
      {extra}{bin}{rule('h')}
      <div ref={bar} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">{tools}</div>
    </div>
  );
  return (
    <div className="card see pointer-events-auto flex h-fit flex-col gap-0.5 p-1 [@media(max-height:800px)]:[&_button]:size-[30px] [@media(max-height:640px)]:[&_button]:!size-[24px]" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {tools}{rule('d')}{bin}
    </div>
  );
}

/** Files other programs can open. */
export function SaveItems({ close }: { close: () => void }) {
  const any = useApp((s) => s.objects.length > 0), sel = useApp((s) => s.selected.length > 0);
  return (
    <>
      <MenuItem icon={<Download size={15} />} note="All plates, filaments and settings" disabled={!any} onClick={() => { close(); void exportModel('3mf', 'plate'); }}>Save project (3MF)</MenuItem>
      <MenuItem icon={<Download size={15} />} note="Shape only, for any program" disabled={!sel} onClick={() => { close(); void exportModel('stl', 'selected'); }}>Save selected as STL</MenuItem>
    </>
  );
}

/** What can be done with whole objects, above the list they are in. */
function PlateActions({ phone }: { phone?: boolean }) {
  const objects = useApp((s) => s.objects), picked = useApp((s) => s.selected), any = objects.length > 0, sel = picked.length > 0, busy = useApp((s) => !!s.busy);
  const plates = useApp((s) => s.plates), at = useApp((s) => s.plate);
  const size = phone ? 'md' : 'sm', list = picked.map((id) => objects.find((o) => o.id === id)).filter((o): o is SceneObject => !!o), [a, b] = list;
  return (
    <div className="flex shrink-0 items-center gap-0.5 border-t border-line px-1.5 py-1" role="toolbar" aria-label="Object commands">
      <CloneMenu disabled={!sel} size={size} />
      <Menu width={176} float trigger={(o, t) => <IconButton size={size} icon={<FlipHorizontal2 size={16} />} label="Mirror" on={o} disabled={!sel} onClick={t} />}>
        {(close) => <div className="grid grid-cols-3 gap-1">{(['X', 'Y', 'Z'] as const).map((a, i) => <Button key={a} onClick={() => { mirror(i as 0 | 1 | 2); close(); }}>{a}</Button>)}</div>}
      </Menu>
      <ArrangeMenu disabled={!any} size={size} />
      <Menu width={264} float trigger={(o, t) => <IconButton size={size} icon={<Ellipsis size={16} />} label="More" on={o} disabled={!any || busy} onClick={t} />}>
        {(close) => {
          const go = (f: () => unknown) => (): void => { close(); void f(); };
          return (
            <>
              {list.length > 1 && <MenuItem icon={<Blend size={15} />} note="Overlaps melt together" onClick={go(join)}>Join into one solid</MenuItem>}
              {list.length === 2 && <MenuItem icon={<SquaresSubtract size={15} />} note={`Keeps ${a.name}`} onClick={go(() => subtract(a))}>Cut {b.name} out</MenuItem>}
              {list.length === 2 && <MenuItem icon={<SquaresSubtract size={15} />} note={`Keeps ${b.name}`} onClick={go(() => subtract(b))}>Cut {a.name} out</MenuItem>}
              {list.length > 2 && <MenuItem icon={<SquaresSubtract size={15} />} note={`Keeps ${a.name}`} onClick={go(() => subtract(a))}>Cut the others out</MenuItem>}
              {list.length > 1 && <MenuItem icon={<Combine size={15} />} note="Parts keep their filaments" onClick={go(group)}>Move as one</MenuItem>}
              {list.length === 1 && a.parts.length > 1 && <MenuItem icon={<Blend size={15} />} note="Colors stay as paint" onClick={go(join)}>Join parts into one solid</MenuItem>}
              {sel && <MenuItem icon={<Split size={15} />} note="Loose shells get their own filament" onClick={go(() => splitSelected('parts'))}>Split into parts</MenuItem>}
              {sel && <MenuItem icon={<Split size={15} />} note="Loose shells can be moved apart" onClick={go(() => splitSelected('objects'))}>Split into objects</MenuItem>}
              <span className="mx-1 my-1 block h-px bg-line" />
              <MenuItem icon={<Layers2 size={15} />} note="Another empty bed in this project" onClick={go(addPlate)}>New plate</MenuItem>
              {sel && plates.map((_, i) => i !== at && <MenuItem key={i} icon={<Layers2 size={15} />} onClick={go(() => sendToPlate(i))}>Move to plate {i + 1}</MenuItem>)}
              {sel && <MenuItem icon={<Layers2 size={15} />} onClick={go(() => sendToPlate(plates.length))}>Move to a new plate</MenuItem>}
              <span className="mx-1 my-1 block h-px bg-line" />
              <SaveItems close={close} />
            </>
          );
        }}
      </Menu>
    </div>
  );
}

function CloneMenu({ disabled, size }: { disabled: boolean; size: 'sm' | 'md' }) {
  const [n, setN] = useState(1);
  return (
    <Menu width={208} float trigger={(o, t) => <IconButton size={size} icon={<Copy size={16} />} label="Clone (Ctrl D)" on={o} disabled={disabled} onClick={t} />}>
      {(close) => (
        <div className="flex items-center gap-2 p-1.5">
          <label htmlFor="clone-n" className="text-dim">Copies</label>
          <NumberField id="clone-n" value={n} min={1} max={64} step={1} digits={0} onChange={setN} className="w-14" />
          <Button tone="cyan" onClick={() => { cloneSelected(n); close(); }}>Clone</Button>
        </div>
      )}
    </Menu>
  );
}
function ArrangeMenu({ disabled, size }: { disabled: boolean; size: 'sm' | 'md' }) {
  const c = useApp((s) => s.clearance);
  return (
    <Menu width={248} float trigger={(o, t) => <IconButton size={size} icon={<Grid2x2 size={16} />} label="Arrange plate (A)" on={o} disabled={disabled} onClick={t} />}>
      {(close) => (
        <div className="flex items-center gap-2 p-1.5">
          <label htmlFor="arr-c" className="text-dim">Clearance</label>
          <NumberField id="arr-c" value={c} min={0} max={100} step={1} unit="mm" onChange={(v) => set({ clearance: v })} className="w-[72px]" />
          <Button tone="cyan" onClick={() => { autoArrange(); close(); }}>Arrange</Button>
        </div>
      )}
    </Menu>
  );
}

/* ------------------------------------------------------------------ */
/* Tool settings                                                        */
/* ------------------------------------------------------------------ */

export const Triple = ({ v, on, unit, digits = 2, step = 1, min, label, bare }: { v: (number | null)[]; on: (axis: number, v: number) => void; unit?: string; digits?: number; step?: number; min?: number; label: string; bare?: boolean }) => (
  <div className="grid grid-cols-3 gap-1.5">
    {['X', 'Y', 'Z'].map((a, i) => (
      <label key={a} className="min-w-0">{!bare && <span className={cx('mb-0.5 block text-[13px]', ['text-red', 'text-green', 'text-[#6db8ff]'][i])}>{a}</span>}
        <NumberField label={`${label} ${a}`} value={v[i]} digits={digits} step={step} min={min} unit={unit} onChange={(x) => on(i, x)} /></label>
    ))}
  </div>
);
export const Line = ({ children, label, id }: { children: React.ReactNode; label: string; id?: string }) => <div className="flex min-h-8 items-center justify-between gap-2"><label htmlFor={id} className="text-dim">{label}</label>{children}</div>;

export function ToolPanel({ phone }: { phone?: boolean }) {
  const s = useApp();
  const sel = s.objects.filter((o) => s.selected.includes(o.id));
  const o = sel[0], one = pickedPart(s);
  if (!s.objects.length) return null;
  const title = { move: 'Move', rotate: 'Rotate', scale: 'Scale', flat: 'Lay flat', paint: 'Paint', face: 'Push or pull a face', edge: 'Round or bevel edges', stretch: 'Lengthen', cut: 'Cut', detail: 'Hole, shape or logo', text: 'Text', hollow: 'Hollow out', measure: 'Measure', smooth: 'Smooth', layers: 'Layer height' }[s.tool];
  return (
    <div className={cx('card see scroll pointer-events-auto p-3', phone ? 'max-h-full w-full' : 'min-h-0 w-[248px]')}>
      <h2 className={cx('mb-2 flex items-baseline justify-between gap-2 font-semibold', phone && s.tool === 'detail' && 'sr-only')}>{title}{one && ['move', 'rotate', 'scale'].includes(s.tool) && <span className="min-w-0 truncate text-[13px] font-normal text-cyan">{one.p.name}</span>}{sel.length > 1 && ['move', 'rotate', 'scale'].includes(s.tool) && <span className="text-[13px] font-normal text-faint">{sel.length} objects</span>}</h2>
      {s.tool === 'face' ? <FacePanel /> : s.tool === 'stretch' || s.tool === 'cut' ? <PlanePanel cut={s.tool === 'cut'} /> : s.tool === 'detail' ? <DetailPanel /> : s.tool === 'edge' ? <EdgePanel /> : s.tool === 'text' ? <TextPanel /> : s.tool === 'hollow' ? <HollowPanel /> : s.tool === 'measure' ? <MeasurePanel /> : s.tool === 'smooth' ? <SmoothPanel /> : s.tool === 'layers' ? <LayersPanel /> : !o && s.tool !== 'paint' && s.tool !== 'flat' ? <p className="text-dim">Select a part on the plate first.</p>
        : one && s.tool === 'move' ? <PartMove {...one} /> : one && s.tool === 'rotate' ? <PartTurn {...one} /> : one && s.tool === 'scale' ? <PartScale {...one} />
        : s.tool === 'move' ? <MovePanel o={o} many={sel.length > 1} />
          : s.tool === 'rotate' ? <RotatePanel o={o} />
            : s.tool === 'scale' ? <ScalePanel o={o} />
              : s.tool === 'flat' ? <div className="space-y-2"><p className="text-dim">Pick one of the highlighted faces. The part turns to rest on it.</p><Button className="w-full" onClick={orientSelected} title="Fewest supports, good grip on the plate"><WandSparkles size={15} />Find the best side</Button></div>
                : <PaintPanel />}
    </div>
  );
}

function MovePanel({ o, many }: { o: SceneObject; many: boolean }) {
  const b = boxOfObject(o), c = b.getCenter(new THREE.Vector3());
  const snap = useApp((s) => s.snap), drop = useApp((s) => s.autoDrop), pr = useApp((s) => s.printer);
  const shift = (axis: number, to: number): void => {
    const from = [c.x, c.y, b.min.z][axis];
    transformSelected((q) => { const p: [number, number, number] = [...q.pos]; p[axis] += to - from; return { ...q, pos: p }; });
  };
  return (
    <div className="space-y-2">
      <Triple label="Position" v={many ? [null, null, null] : [c.x, c.y, b.min.z]} on={shift} />
      <div className="flex gap-1.5">
        <Button className="flex-1" onClick={() => transformSelected((q) => { const bb = boxOfObject(q), m = bb.getCenter(new THREE.Vector3()); return { ...q, pos: [q.pos[0] + pr.bedX / 2 - m.x, q.pos[1] + pr.bedY / 2 - m.y, q.pos[2]] }; })}>Center</Button>
        <Button className="flex-1" onClick={() => transformSelected(dropped)}><ArrowDownToLine size={14} />Drop now</Button>
      </div>
      <Line label="Snap to 1 mm" id="snap"><Toggle id="snap" value={snap} onChange={(v) => set({ snap: v })} /></Line>
      <Line label="Drop to bed" id="drop"><Toggle id="drop" value={drop} onChange={(v) => { set({ autoDrop: v }); if (v) transformSelected(dropped); }} /></Line>
    </div>
  );
}

/** Move, turn and resize for one piece. The rest of the object stays where it is. */
type One = { o: SceneObject; p: ScenePart };
const Only = () => <p className="text-[13px] leading-snug text-faint">Only this piece changes. Click the object’s name to select all of it.</p>;
function PartMove({ o, p }: One) {
  const b = boxOfPart(o, p), c = b.getCenter(new THREE.Vector3()), at = [c.x, c.y, b.min.z], snap = useApp((s) => s.snap);
  return (
    <div className="space-y-2">
      <Triple label="Position" v={at} on={(k, v) => movePart(o, p, new THREE.Vector3(...[0, 1, 2].map((i) => (i === k ? v - at[k] : 0))))} />
      <Line label="Snap to 1 mm" id="snapp"><Toggle id="snapp" value={snap} onChange={(v) => set({ snap: v })} /></Line>
      <Only />
    </div>
  );
}
function PartTurn({ o, p }: One) {
  const [by, setBy] = useState(15);
  return (
    <div className="space-y-2">
      <Line label="Turn by" id="turnby"><NumberField id="turnby" className="w-20" value={by} min={0.1} max={360} step={5} digits={1} unit="°" onChange={setBy} /></Line>
      {(['X', 'Y', 'Z'] as const).map((a, i) => (
        <div key={a} className="flex items-center gap-1.5"><span className={cx('w-4', ['text-red', 'text-green', 'text-[#6db8ff]'][i])}>{a}</span>
          <Button className="flex-1" title={`Turn back around ${a}`} onClick={() => turnPart(o, p, i as 0 | 1 | 2, -by)}>−{by}°</Button><Button className="flex-1" title={`Turn around ${a}`} onClick={() => turnPart(o, p, i as 0 | 1 | 2, by)}>+{by}°</Button></div>
      ))}
      <Only />
    </div>
  );
}
function PartScale({ o, p }: One) {
  const uniform = useApp((s) => s.uniform), g = geos.get(p.geo)!.geometry.boundingBox!, now = g.getSize(new THREE.Vector3()).toArray().map((v, i) => v * Math.abs(o.scale[i]));
  const by = (k: number, f: number): void => { if (f > 0 && Number.isFinite(f) && Math.abs(f - 1) > 1e-6) scalePart(o, p, [0, 1, 2].map((i) => (uniform || i === k ? f : 1)) as [number, number, number]); };
  return (
    <div className="space-y-2">
      <Triple label="Size in mm" v={now} on={(k, v) => now[k] > 0 && by(k, v / now[k])} min={0.01} digits={2} />
      <button type="button" aria-pressed={uniform} onClick={() => set({ uniform: !uniform })} className="flex h-8 w-full items-center gap-2 text-dim hover:text-ink pointer-coarse:h-11">
        {uniform ? <Link2 size={15} className="text-cyan" /> : <Unlink2 size={15} />}{uniform ? 'Axes scale together' : 'Axes scale separately'}
      </button>
      <div className="grid grid-cols-4 gap-1.5">{[50, 90, 110, 200].map((v) => <Button key={v} className="!px-0" onClick={() => scalePart(o, p, [v / 100, v / 100, v / 100])}>{v} %</Button>)}</div>
      <Only />
    </div>
  );
}

function RotatePanel({ o }: { o: SceneObject }) {
  const snap = useApp((s) => s.snap);
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...o.quat), 'ZYX');
  const deg = [e.x, e.y, e.z].map((v) => { const d = Math.round(THREE.MathUtils.radToDeg(v) * 100) / 100; return Object.is(d, -0) ? 0 : d; });
  const put = (axis: number, v: number): void => {
    const a = deg.slice(); a[axis] = v;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(a.map(THREE.MathUtils.degToRad) as [number, number, number]), 'ZYX'));
    transformSelected((x) => ({ ...x, quat: [q.x, q.y, q.z, q.w] }));
  };
  return (
    <div className="space-y-2">
      <Triple label="Angle" v={deg} on={put} unit="°" step={5} digits={2} />
      <div className="grid grid-cols-3 gap-1.5">
        {(['x', 'y', 'z'] as const).map((a) => (
          <div key={a} className="flex overflow-hidden rounded-md border border-line">
            <button type="button" className="h-8 flex-1 text-dim hover:bg-raise hover:text-ink pointer-coarse:h-11" aria-label={`Rotate ${a.toUpperCase()} by minus 90 degrees`} onClick={() => rotateBy(a, -90)}>−90</button>
            <button type="button" className="h-8 flex-1 border-l border-line text-dim hover:bg-raise hover:text-ink pointer-coarse:h-11" aria-label={`Rotate ${a.toUpperCase()} by 90 degrees`} onClick={() => rotateBy(a, 90)}>+90</button>
          </div>
        ))}
      </div>
      <Line label="Snap to 5°" id="snapr"><Toggle id="snapr" value={snap} onChange={(v) => set({ snap: v })} /></Line>
      <div className="flex gap-1.5"><Button className="flex-1" onClick={() => set({ tool: 'flat' })}>Lay flat</Button><Button className="flex-1" onClick={resetTransform}><RotateCcw size={14} />Reset</Button></div>
    </div>
  );
}

function ScalePanel({ o }: { o: SceneObject }) {
  const uniform = useApp((s) => s.uniform), pr = useApp((s) => s.printer);
  // Sizes along the object's own axes, independent of its rotation.
  const local = new THREE.Box3();
  for (const p of o.parts) { const g = geos.get(p.geo)!.geometry; if (g.boundingBox) local.union(g.boundingBox); }
  const size = local.getSize(new THREE.Vector3()).toArray(), now = size.map((v, i) => v * Math.abs(o.scale[i]));
  const factor = (axis: number, k: number): void => transformSelected((q) => {
    const c = q.scale.map((v, i) => (uniform || i === axis ? v * k : v)) as [number, number, number];
    return { ...q, scale: c };
  });
  const all = (k: number): void => transformSelected((q) => ({ ...q, scale: q.scale.map((v) => v * k) as [number, number, number] }));
  const fit = (): void => { const s = boxOfObject(o).getSize(new THREE.Vector3()); all(Math.min((pr.bedX - 12) / s.x, (pr.bedY - 12) / s.y, (pr.bedZ - 2) / s.z)); transformSelected((q) => { const m = boxOfObject(q).getCenter(new THREE.Vector3()); return { ...q, pos: [q.pos[0] + pr.bedX / 2 - m.x, q.pos[1] + pr.bedY / 2 - m.y, q.pos[2]] }; }); };
  return (
    <div className="space-y-2">
      <Triple label="Size in mm" v={now} on={(a, v) => v > 0 && factor(a, v / now[a])} min={0.01} digits={2} />
      <Triple label="Percent" v={o.scale.map((v) => Math.abs(v) * 100)} on={(a, v) => v > 0 && factor(a, v / (Math.abs(o.scale[a]) * 100))} unit="%" min={0.1} step={5} digits={1} bare />
      <button type="button" aria-pressed={uniform} onClick={() => set({ uniform: !uniform })} className="flex h-8 w-full items-center gap-2 text-dim hover:text-ink pointer-coarse:h-11">
        {uniform ? <Link2 size={15} className="text-cyan" /> : <Unlink2 size={15} />}{uniform ? 'Axes scale together' : 'Axes scale separately'}
      </button>
      <div className="grid grid-cols-2 gap-1.5">
        <Button onClick={fit}>Fit to bed</Button>
        <Button onClick={() => transformSelected((q) => ({ ...q, scale: q.scale.map((v) => Math.sign(v)) as [number, number, number] }))}><RotateCcw size={14} />100 %</Button>
        <Button onClick={() => all(25.4)} title="For files drawn in inches">Unit: inch → mm</Button>
        <Button onClick={() => all(1000)} title="For files drawn in metres">Unit: m → mm</Button>
      </div>
    </div>
  );
}

const MARKS: readonly (readonly [string, React.ReactNode, string])[] = [['1', <><span className="size-3 rounded-sm bg-[#39ff88]" />Add</>, 'Put support under this surface'], ['2', <><span className="size-3 rounded-sm bg-[#ff5a67]" />Block</>, 'Keep automatic support away from this surface'], ['0', <><Eraser size={14} />Erase</>, 'Take the paint off again']];
const SEAMS: readonly (readonly [string, React.ReactNode, string])[] = [['3', <><span className="size-3 rounded-sm bg-[#3c78ff]" />Here</>, 'Put the seam on this part of the wall'], ['4', <><span className="size-3 rounded-sm bg-[#ff8c14]" />Not here</>, 'Keep the seam away from this part of the wall'], ['0', <><Eraser size={14} />Erase</>, 'Take the paint off again']];
function PaintPanel() {
  const b = useApp((s) => s.brush), fil = useApp((s) => s.filaments), auto = useApp((s) => s.process.support), sup = b.what === 'support', seam = b.what === 'seam';
  const put = (d: Partial<typeof b>): void => set({ brush: { ...b, ...d } });
  return (
    <div className="space-y-2">
      <Segmented value={b.what} onChange={(what) => put(what === 'color' ? { what } : { what, kind: 'brush', mark: what === 'seam' ? 3 : 1 })} options={[['color', 'Filaments'], ['support', 'Supports'], ['seam', 'Seam']]} className="[&_button]:px-1" />
      {sup ? <Segmented value={String(b.mark)} onChange={(v) => put({ mark: Number(v) as 0 | 1 | 2 })} options={MARKS} className="[&_button]:px-1" /> : seam ? <Segmented value={String(b.mark)} onChange={(v) => put({ mark: Number(v) as 0 | 3 | 4 })} options={SEAMS} className="[&_button]:px-1" /> : <div className="grid grid-cols-4 gap-1.5">
        {fil.map((f, i) => <button key={i} type="button" aria-pressed={b.slot === i} title={f.name} onClick={() => put({ slot: i })} className={cx('flex h-9 items-center justify-center gap-1 rounded-md border pointer-coarse:h-11', b.slot === i ? 'border-cyan bg-raise' : 'border-line hover:border-line2')}><Swatch color={f.color} />T{i}</button>)}
      </div>}
      <Segmented value={b.kind} onChange={(v) => put({ kind: v })} options={[['fill', <><PaintBucket size={14} />Fill</>], ['brush', <><Brush size={14} />Brush</>]]} />
      {b.kind === 'fill'
        ? <Line label="Stop at edges over" id="ba"><NumberField id="ba" className="w-20" value={b.angle} min={1} max={180} step={5} digits={0} unit="°" onChange={(v) => put({ angle: v })} /></Line>
        : <Line label="Brush radius" id="br"><NumberField id="br" className="w-20" value={b.radius} min={0.2} max={50} step={0.5} unit="mm" onChange={(v) => put({ radius: v })} /></Line>}
      {sup && <Line label="Automatic supports too" id="bauto"><Toggle id="bauto" value={auto} onChange={(support) => patchProcess({ support })} /></Line>}
      {sup ? <p className="text-[13px] leading-snug text-faint">{b.mark === 2 && !auto ? 'Block only matters while automatic supports are on.' : 'Paint undersides. Green gets support, red stays free of it. Yellow surfaces lean far enough to need some. Slice to see the result.'}</p> : seam ? <p className="text-[13px] leading-snug text-faint">Every layer starts somewhere and leaves a small mark. Draw a line up the wall where nobody looks, and the marks go there. Orange keeps them away.</p> : <p className="text-[13px] leading-snug text-faint">{b.kind === 'fill' ? 'Colors the surface up to the next edge or painted border.' : matchMedia('(pointer: coarse)').matches ? 'Drag over the part to paint.' : 'Drag over the part. The [ and ] keys resize the brush.'} Color goes as deep as the walls.</p>}
      <Button className="w-full" onClick={() => (sup ? clearMarks() : seam ? clearMarks('seam') : clearPaint())}>{sup ? 'Clear support paint' : seam ? 'Clear seam paint' : 'Clear paint'}</Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Plate contents                                                       */
/* ------------------------------------------------------------------ */

export function PlatePanel({ phone }: { phone?: boolean }) {
  const objects = useApp((s) => s.objects), sel = useApp((s) => s.selected), pr = useApp((s) => s.printer);
  const [open, setOpen] = useState(true);
  if (!objects.length) return null;
  const one = sel.length === 1 ? objects.find((o) => o.id === sel[0]) : null, part = useApp((s) => s.part), piece = pickedPart({ objects, selected: sel, part });
  return (
    <div className={cx('card see pointer-events-auto flex flex-col', phone ? 'max-h-full w-full' : 'max-h-[min(66vh,600px)] min-h-9 w-[248px] shrink-[60] overflow-hidden')}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-9 shrink-0 items-center gap-1.5 px-3 font-semibold pointer-coarse:h-11">
        {open ? <ChevronDown size={15} className="text-faint" /> : <ChevronRight size={15} className="text-faint" />}{objects.length} {objects.length > 1 ? 'objects' : 'object'} on plate
      </button>
      {open && <PlateActions phone={phone} />}
      {open && <div className={cx('scroll shrink-[999] border-t border-line py-1', objects.some((o) => o.parts.length > 1) ? 'min-h-[100px]' : 'min-h-[42px]')}>{objects.map((o) => <ObjectRow key={o.id} o={o} on={sel.includes(o.id)} bad={isOutside(o, pr)} several={objects.length > 1} />)}</div>}
      {open && one && <Details o={one} p={piece?.p ?? null} />}
    </div>
  );
}
function ObjectRow({ o, on, bad, several }: { o: SceneObject; on: boolean; bad: boolean; several: boolean }) {
  const [open, setOpen] = useState(o.parts.length <= 200);
  const many = o.parts.length > 1, part = useApp((s) => pickedPart(s)?.p.id ?? null), whole = on && !(part && o.parts.some((p) => p.id === part));
  const add = (): void => set((s) => ({ part: null, selected: on ? s.selected.filter((x) => x !== o.id) : [...s.selected, o.id] }));
  return (
    <div>
      <div className={cx('flex items-center gap-1 pl-1.5 pr-1.5', whole && 'bg-cyan/15')}>
        {several
          ? <button type="button" role="checkbox" aria-checked={on} aria-label={`Select ${o.name} as well`} onClick={add} className="grid size-6 shrink-0 place-items-center pointer-coarse:size-10"><span className={cx('grid size-3.5 place-items-center rounded-[3px] border', on ? 'border-cyan bg-cyan text-coal' : 'border-line2')}>{on && <Check size={11} strokeWidth={3.5} />}</span></button>
          : <Box size={14} className="mx-[5px] shrink-0 text-faint" />}
        <button type="button" aria-pressed={whole} title={many ? 'Select the whole object' : undefined} onClick={(e) => { if (e.shiftKey || e.ctrlKey || e.metaKey) add(); else pick(o.id); }} className="h-8 min-w-0 flex-1 truncate text-left pointer-coarse:h-11">{o.name}</button>
        <OwnSign own={o.own} />
        {bad && <TriangleAlert size={14} className="shrink-0 text-red" aria-label="Outside the print volume" />}
        {many && <button type="button" aria-label={open ? 'Hide the list of pieces' : 'List the pieces'} aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-6 shrink-0 items-center gap-0.5 px-1 text-[13px] text-faint hover:text-ink pointer-coarse:h-9">{o.parts.length}{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}
        {!many && <SlotPick p={o.parts[0]} onPick={(s) => setPartSlot(o.id, null, s)} />}
      </div>
      {many && open && o.parts.map((p) => <PartRow key={p.id} o={o} p={p} on={part === p.id} />)}
    </div>
  );
}
function PartRow({ o, p, on }: { o: SceneObject; p: ScenePart; on: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { if (on) row.current?.scrollIntoView({ block: 'nearest' }); }, [on]);
  return (
    <div ref={row} className={cx('flex items-center gap-1 pl-6 pr-1.5', on && 'bg-cyan/15')}>
      <button type="button" aria-pressed={on} onClick={() => pick(o.id, p.id)} className={cx('h-7 min-w-0 flex-1 truncate text-left pointer-coarse:h-11', p.hidden ? 'text-faint line-through' : on ? 'text-ink' : 'text-dim hover:text-ink')}>{p.name}</button>
      <OwnSign own={p.own} />
      <button type="button" aria-label={p.hidden ? `Show ${p.name}` : `Hide ${p.name}`} title={p.hidden ? 'Show and print it' : 'Hide it and leave it out of the print'} onClick={() => toggleHidden(o, p)} className={cx('grid size-6 shrink-0 place-items-center hover:text-ink pointer-coarse:size-10', p.hidden ? 'text-ink' : 'text-faint')}>{p.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
      <SlotPick p={p} onPick={(s) => setPartSlot(o.id, p.id, s)} />
    </div>
  );
}
/** Filament of a piece: its color, or its colors if it is painted. */
function SlotPick({ p, only, onPick }: { p: ScenePart; /** stand for this one filament of a painted piece */ only?: number; onPick: (s: number) => void }) {
  const fil = useApp((s) => s.filaments), cap = (s: number): number => Math.min(s, fil.length - 1);
  const u = useMemo(() => (only !== undefined ? [only] : slotsOf(p)), [p.paint, p.slot, only]);
  return (
    <span className="relative flex shrink-0 items-center gap-1 rounded border border-line px-1.5 py-1 hover:border-line2 has-[:focus-visible]:border-cyan">
      {u.slice(0, 4).map((s) => <Swatch key={s} color={fil[cap(s)]?.color ?? '#ccc'} />)}{u.length === 1 && <span className="text-[13px] text-dim">T{cap(u[0])}</span>}
      <select aria-label={`Filament of ${p.name}`} value={cap(only ?? p.slot)} onChange={(e) => onPick(Number(e.target.value))} className="absolute inset-0 cursor-pointer opacity-0">
        {fil.map((f, i) => <option key={i} value={i}>T{i} {f.name}</option>)}
      </select>
    </span>
  );
}
/** Everything about what is picked: one piece, or an object as a whole. */
function Details({ o, p }: { o: SceneObject; p: ScenePart | null }) {
  const piece = p ?? (o.parts.length === 1 ? o.parts[0] : null), all = piece ? [piece] : shownParts(o);
  const fil = useApp((s) => s.filaments), s = (p ? boxOfPart(o, p) : boxOfObject(o)).getSize(new THREE.Vector3());
  const vol = all.reduce((a, q) => a + geos.get(q.geo)!.volume, 0) * Math.abs(o.scale[0] * o.scale[1] * o.scale[2]);
  const used = useMemo(() => (piece ? slotsOf(piece) : []), [piece?.paint, piece?.slot]);
  return (
    <div className="scroll min-h-0 border-t border-line px-3 py-2.5">
      <div className="mb-2 flex items-center gap-1">
        <NameField key={(p ?? o).id} name={(p ?? o).name} label={p ? 'Name of this piece' : 'Name of this object'} onName={(n) => rename(o, p, n)} />
        {p && <IconButton size="sm" icon={p.hidden ? <EyeOff size={15} /> : <Eye size={15} />} label={p.hidden ? 'Show and print this piece' : 'Hide this piece and leave it out of the print'} onClick={() => toggleHidden(o, p)} />}
        {p && <IconButton size="sm" icon={<Trash2 size={15} />} danger label="Delete this piece" onClick={() => void removePart(o, p)} />}
      </div>
      {piece && <Writing o={o} p={piece} />}
      {piece && used.length === 1 && <Filaments piece={piece} onPick={(to) => setPartSlot(o.id, piece.id, to)} />}
      {piece && used.length > 1 && (
        <div className="mb-2 space-y-1">
          <p className="text-[13px] text-faint">Painted with {used.length} colors</p>
          {used.map((k) => { const f = fil[Math.min(k, fil.length - 1)]; return <div key={k} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{f.material} <span className="text-faint">{f.color}</span></span><SlotPick p={piece} only={k} onPick={(to) => recolor(o, piece, k, to)} /></div>; })}
        </div>
      )}
      {!piece && <p className="mb-2 text-[13px] leading-snug text-faint">{o.parts.length} pieces, selected together. Click one to edit only that piece.</p>}
      {!piece && <Line label="Print all in" id="allslot"><Select id="allslot" className="w-[118px]" value={o.parts.every((q) => q.slot === o.parts[0].slot) ? String(o.parts[0].slot) : ''} options={[...(o.parts.every((q) => q.slot === o.parts[0].slot) ? [] : [['', 'Own filaments'] as const]), ...fil.map((f, i) => [String(i), `T${i} ${f.material}`] as const)]} onChange={(v) => { if (v) setPartSlot(o.id, null, Number(v)); }} /></Line>}
      {o.test && <BestStep o={o} />}
      <HollowEntry o={o} p={p} />
      <SmoothEntry o={o} p={p} />
      <OwnSettings key={`own ${(p ?? o).id}`} o={o} p={p} />
      {(!p || o.parts.length === 1) && <Heights key={`high ${o.id}`} o={o} />}
      <Lighter key={`light ${(p ?? o).id}`} o={o} p={p} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
        <dt className="text-faint">Size</dt><dd className="text-right">{s.x.toFixed(1)} × {s.y.toFixed(1)} × {s.z.toFixed(1)} mm</dd>
        <dt className="text-faint">Volume</dt><dd className="text-right">{(vol / 1000).toFixed(2)} cm³</dd>
        <dt className="text-faint">Triangles</dt><dd className="text-right">{trisOf(all).toLocaleString()}</dd>
      </dl>
    </div>
  );
}
const ASK = { temp: ['Cleanest step, °C', 'Look for sharp digits, a flat bridge and no strings.'], flow: ['Best tile, %', 'The best tile has a closed top without gaps, ridges or rough edges.'], retract: ['Lowest step without strings, mm', 'More than needed only wears the filament.'] } as const;
/** After a calibration print: turn the best step into a setting. */
function BestStep({ o }: { o: SceneObject }) {
  const t = o.test!, [label, hint] = ASK[t.kind];
  return (
    <div className="mb-2.5 rounded-md border border-cyan/40 p-2">
      <p className="mb-1.5">{label}</p>
      <div className="grid grid-cols-4 gap-1">{t.steps.map(({ v }) => <Button key={v} className="!px-0 text-[13px]" onClick={() => applyTest(o, v)}>{v}</Button>)}</div>
      <p className="mt-1.5 text-[13px] leading-snug text-faint">{hint} Print it, then tap the winner to save it.</p>
    </div>
  );
}
/** Words on the picked piece, with the font they are in, and the way to change them. */
function Writing({ o, p }: { o: SceneObject; p: ScenePart }) {
  const clicks = useApp((s) => s.clicks), [l, setL] = useState<{ text: string; font: string; open: () => void } | null>(null);
  useEffect(() => {
    setL(null);
    const c = p.text ? o.texts?.find((t) => t.id === p.text) : undefined;
    if (c && live(o, c)) { setL({ text: c.text, font: fontOf(c.fontId).name, open: () => openText(o, c, { from: 'edit' }) }); return; }
    if ((geos.get(p.geo)?.tris ?? 1e9) > 25e4) return;
    let on = true;
    const t = setTimeout(async () => { // once the click itself has been answered
      const q = hooks.letters?.(o, p), r = q && await lettersSoon(q, true);
      if (on && q && r?.sure) setL({ text: r.reading!.text, font: fontOf(r.reading!.fontId).name, open: () => hooks.rewrite?.(q) });
    }, 90);
    return () => { on = false; clearTimeout(t); };
  }, [o, p, clicks]);
  if (!l) return null;
  return (
    <button type="button" onClick={l.open} className="mb-2.5 flex w-full items-center gap-2 rounded-md border border-cyan/45 bg-cyan/10 px-2.5 py-1.5 text-left hover:bg-cyan/20 pointer-coarse:py-2">
      <Type size={17} className="shrink-0 text-cyan" />
      <span className="min-w-0 flex-1"><span className="block font-semibold text-cyan">Edit text</span><span className="block truncate text-[13px] text-dim">{l.text.replace(/\n/g, ' ')}, {l.font}</span></span>
    </button>
  );
}
function NameField({ name, label, onName }: { name: string; label: string; onName: (n: string) => void }) {
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  return <span className="field flex min-w-0 flex-1 items-center"><input aria-label={label} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim()) onName(text); else setText(name); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(name); requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.blur()); } }} className="w-full min-w-0 bg-transparent px-2 font-medium" /></span>;
}
/** Which filament prints the piece, and what color that filament is. */
function Filaments({ piece, onPick }: { piece: ScenePart; onPick: (slot: number) => void }) {
  const fil = useApp((s) => s.filaments), objects = useApp((s) => s.objects), at = Math.min(piece.slot, fil.length - 1), f = fil[at];
  const others = objects.flatMap((o) => o.parts).filter((q) => q.id !== piece.id && slotsOf(q).some((k) => Math.min(k, fil.length - 1) === at)).length;
  return (
    <div className="mb-2.5">
      <div role="radiogroup" aria-label="Filament" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.min(4, Math.max(2, fil.length))}, minmax(0, 1fr))` }}>
        {fil.map((q, i) => <button key={i} type="button" role="radio" aria-checked={i === at} title={`${q.name}, ${q.color}`} onClick={() => { if (i !== at) onPick(i); }} className={cx('flex h-8 items-center justify-center gap-1 rounded-md border text-[13px] pointer-coarse:h-11', i === at ? 'border-cyan bg-raise' : 'border-line text-dim hover:border-line2')}><Swatch color={q.color} />T{i}</button>)}
      </div>
      <label className="relative mt-1.5 flex cursor-pointer items-center gap-2 rounded py-0.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cyan pointer-coarse:py-2">
        <Swatch color={f.color} size={18} /><span className="min-w-0 flex-1 truncate">{f.material} <span className="text-faint">{f.color}</span></span><span className="text-[13px] text-cyan">Change color</span>
        <input type="color" aria-label={`Color of filament T${at}`} value={f.color} onChange={(e) => patchFilament(at, { color: e.target.value })} className="absolute inset-0 size-full cursor-pointer opacity-0" />
      </label>
      {others > 0 && <p className="text-[13px] leading-snug text-faint">T{at} also colors {others} other {others > 1 ? 'pieces' : 'piece'}. Pick another T to change only this one.</p>}
    </div>
  );
}
