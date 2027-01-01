/** HollowPanel.tsx: settings of the Hollow tool. */
import { Droplet } from 'lucide-react';
import { hollowOut, makeSolid, targetOf } from '../app/hollow';
import { fullOf, Hollow, pickedPart, SceneObject, ScenePart, set, useApp } from '../app/store';
import { Button, NumberField, Segmented, Toggle } from './bits';
import { Line } from './Prepare';

export const HollowIcon = ({ size = 18 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M8 8h8v8h-2.2M10.2 16H8V8" /><path d="M12 15v6" /></svg>;
const touch = (): boolean => matchMedia('(pointer: coarse)').matches;

export function HollowPanel() {
  const s = useApp(), h = s.hollow, t = targetOf(s), put = (d: Partial<Hollow>): void => set({ hollow: { ...h, ...d } }), tap = touch() ? 'Tap' : 'Click';
  if (!t) return <p className="text-dim">{tap} the model you want to hollow out.</p>;
  const { o, parts } = t, many = o.parts.length > 1, one = pickedPart(s), done = parts.length > 0 && parts.every((p) => fullOf(p)), some = parts.some((p) => fullOf(p)), spots = h.spots.filter((q) => q.o === o.id).length, busy = !!s.busy;
  return (
    <div className="space-y-2">
      {many && <Segmented value={h.scope} onChange={(scope) => put({ scope })} options={[['all', 'Whole model', `All ${o.parts.length} pieces as one`], ['part', 'One piece', 'Only the piece you pick']]} className="[&_button]:px-1" />}
      <p className="truncate text-[13px] text-faint">{many && h.scope === 'part' ? (one ? <>Piece: <span className="text-cyan">{one.p.name}</span></> : `${tap} the piece you want.`) : o.name}{done && ` is hollow, ${fullOf(parts[0])!.wall} mm walls`}</p>
      <Line label="Wall thickness" id="h-wall"><NumberField id="h-wall" className="w-[92px]" value={h.wall} min={0.4} max={50} step={0.5} digits={2} unit="mm" onChange={(wall) => put({ wall })} /></Line>
      <div className="rounded-md border border-line px-2 py-1">
        <div className="flex min-h-8 items-center justify-between gap-2"><label htmlFor="h-holes" className="flex items-center gap-1.5"><Droplet size={15} className={h.holes ? 'text-cyan' : 'text-faint'} />Drain holes</label><Toggle id="h-holes" value={h.holes} onChange={(holes) => put({ holes })} /></div>
        {h.holes && (
          <div className="space-y-2 border-t border-line pb-1 pt-2">
            <Segmented value={h.where} onChange={(where) => put({ where })} options={[['low', 'Lowest spot', 'Straight down, so everything runs out'], ['tap', touch() ? 'I tap them' : 'I place them', 'Put each hole where you want it']]} className="[&_button]:px-1" />
            {h.where === 'low' ? <Line label="Holes" id="h-count"><NumberField id="h-count" className="w-[92px]" value={h.count} min={1} max={12} step={1} digits={0} onChange={(count) => put({ count })} /></Line>
              : <div className="flex min-h-8 items-center justify-between gap-2 text-[13px] leading-snug"><span className={spots ? 'text-dim' : 'text-cyan'}>{spots ? `${spots} placed. ${tap} one again to remove it.` : `${tap} the model where a hole should go.`}</span>{spots > 0 && <Button className="!h-8 shrink-0 !px-2" onClick={() => put({ spots: h.spots.filter((q) => q.o !== o.id) })}>Clear</Button>}</div>}
            <Line label="Hole size" id="h-dia"><NumberField id="h-dia" className="w-[92px]" value={h.dia} min={0.5} max={100} step={0.5} digits={2} unit="mm" onChange={(dia) => put({ dia })} /></Line>
            <Segmented value={h.shape} onChange={(shape) => put({ shape })} options={[['round', 'Round'], ['hex', 'Hexagon'], ['square', 'Square']]} className="[&_button]:px-1" />
            <Line label="Make plugs for them" id="h-plugs"><Toggle id="h-plugs" value={h.plugs} onChange={(plugs) => put({ plugs })} /></Line>
            {h.plugs && <Line label="Gap around a plug" id="h-gap"><NumberField id="h-gap" className="w-[92px]" value={h.gap} min={0} max={2} step={0.05} digits={2} unit="mm" onChange={(gap) => put({ gap })} /></Line>}
          </div>
        )}
      </div>
      <Line label="No supports inside" id="h-clear"><Toggle id="h-clear" value={h.clear} onChange={(clear) => put({ clear })} /></Line>
      {some && <Line label="See through it" id="h-xray"><Toggle id="h-xray" value={h.xray} onChange={(xray) => put({ xray })} /></Line>}
      <Button className="w-full" tone="cyan" disabled={busy || !parts.length} onClick={() => void hollowOut()}>{some ? 'Update' : 'Hollow it out'}</Button>
      {some && <Button className="w-full" disabled={busy} onClick={makeSolid}>Make it solid again</Button>}
    </div>
  );
}

/** In the menu of whatever was clicked. */
export function HollowEntry({ o, p }: { o: SceneObject; p: ScenePart | null }) {
  const h = useApp((s) => s.hollow), list = p ? [p] : o.parts.filter((q) => !q.hidden && !q.text), f = list.length && list.every((q) => fullOf(q)) ? fullOf(list[0]) : null;
  return (
    <button type="button" onClick={() => set({ tool: 'hollow', menu: true, side: 'tool', hollow: { ...h, scope: p ? 'part' : 'all' } })} className="mb-2.5 flex h-8 w-full items-center gap-2 rounded-md border border-line px-2 text-left hover:border-line2 hover:bg-raise/60 pointer-coarse:h-11">
      <span className="text-cyan"><HollowIcon size={16} /></span><span className="flex-1">Hollow out</span><span className={f ? 'text-[13px] text-cyan' : 'text-[13px] text-faint'}>{f ? `${f.wall} mm walls` : p ? 'This piece' : o.parts.length > 1 ? 'Whole model' : ''}</span>
    </button>
  );
}
