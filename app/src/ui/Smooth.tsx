/** Smooth.tsx: settings of the Smooth tool, for the brush and for the whole model. */
import { Brush } from 'lucide-react';
import { brushSize, bumpOf, smoothModel, smoothTargets, strengths } from '../app/smooth';
import { pickedPart, SceneObject, ScenePart, set, State, useApp } from '../app/store';
import { Button, cx, NumberField, Segmented, Slider, Toggle } from './bits';

/** A jagged line that turns into a curve. */
export const SmoothIcon = ({ size = 18 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m2.5 14.5 2.6-6 2.8 7 2.6-6.5" /><path d="M10.5 9c1.7 7.5 6.5 7.5 11 1.5" /></svg>;
const Row = ({ label, id, children }: { label: string; id: string; children: React.ReactNode }) => <div className="flex min-h-8 items-center justify-between gap-2"><label htmlFor={id} className="text-dim">{label}</label>{children}</div>;

export function SmoothPanel() {
  const s = useApp(), m = s.smooth, put = (d: Partial<State['smooth']>): void => set({ smooth: { ...m, ...d } }), touch = matchMedia('(pointer: coarse)').matches, one = pickedPart(s), ready = smoothTargets(s).length > 0, size = brushSize(s);
  return (
    <div className="space-y-2">
      <Segmented value={m.how} onChange={(how) => put({ how })} options={[['brush', <><Brush size={14} />Brush</>], ['all', one ? 'Whole piece' : 'Whole model']]} />
      {m.how === 'brush' ? (
        <>
          <div><Row label="Brush radius" id="smr"><NumberField id="smr" className="w-20" value={size} min={0.5} max={40} step={0.5} digits={1} unit="mm" onChange={(v) => put({ size: v })} /></Row>
            <Slider label="Brush radius" value={Math.sqrt(size)} min={Math.SQRT1_2} max={Math.sqrt(40)} step={0.01} onChange={(v) => put({ size: Math.max(0.5, Math.round(v * v * 2) / 2) })} /></div>
          <div><Row label="Strength" id="smf"><NumberField id="smf" className="w-20" value={m.force} min={5} max={100} step={5} digits={0} unit="%" onChange={(v) => put({ force: v })} /></Row>
            <Slider label="Strength" value={m.force} min={5} max={100} step={1} onChange={(v) => put({ force: v })} /></div>
          <Row label="Keep sharp edges" id="sme"><Toggle id="sme" value={m.edges} onChange={(edges) => put({ edges })} /></Row>
          <p className="text-[13px] leading-snug text-faint">Rub a spot {touch ? 'with your finger' : 'with the mouse'} to smooth it. Rub again or hold still for more. A larger brush takes off larger bumps. Drag beside the model to turn the view.</p>
        </>
      ) : <Whole ready={ready} touch={touch} />}
    </div>
  );
}
function Whole({ ready, touch }: { ready: boolean; touch: boolean }) {
  const s = useApp(), m = s.smooth, put = (d: Partial<State['smooth']>): void => set({ smooth: { ...m, ...d } }), steps = strengths(s);
  return (
    <>
      <div className="grid grid-cols-3 gap-1.5">{(['Light', 'Medium', 'Strong'] as const).map((l, i) => <button key={l} type="button" aria-pressed={m.level === i} onClick={() => put({ level: i as 0 | 1 | 2, bump: steps[i] })} className={cx('h-8 rounded-md border pointer-coarse:h-11', m.level === i ? 'border-cyan bg-raise' : 'border-line hover:border-line2')}>{l}</button>)}</div>
      <Row label="Bumps up to" id="smb"><NumberField id="smb" className="w-20" value={bumpOf(s)} min={0.1} max={50} step={0.5} digits={1} unit="mm" onChange={(v) => put({ bump: v, level: null })} /></Row>
      <Row label="Keep sharp edges" id="smk"><Toggle id="smk" value={m.keep} onChange={(keep) => put({ keep })} /></Row>
      <Button tone="cyan" className="w-full" disabled={!ready || s.busy !== null} onClick={() => void smoothModel()}><SmoothIcon />Smooth it</Button>
      <p className="text-[13px] leading-snug text-faint">{ready ? `Evens out bumps and flat spots up to about this wide. The shape stays, and the bottom stays flat.${m.keep ? '' : ' Edges get rounded.'}` : `${touch ? 'Tap' : 'Click'} the model that should get smooth.`}</p>
    </>
  );
}

/** In the menu of whatever was clicked. */
export function SmoothEntry({ o, p }: { o: SceneObject; p: ScenePart | null }) {
  return (
    <button type="button" onClick={() => set((s) => ({ tool: 'smooth', menu: true, side: 'tool', smooth: { ...s.smooth, how: 'all' } }))} className="mb-2.5 flex h-8 w-full items-center gap-2 rounded-md border border-line px-2 text-left hover:border-line2 hover:bg-raise/60 pointer-coarse:h-11">
      <span className="text-cyan"><SmoothIcon size={16} /></span><span className="flex-1">Smooth</span><span className="text-[13px] text-faint">{p && o.parts.length > 1 ? 'This piece' : o.parts.length > 1 ? 'Whole model' : ''}</span>
    </button>
  );
}
