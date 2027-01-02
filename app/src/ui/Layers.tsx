/** Layers.tsx: the Layer height tool: its settings, and the bar that shows every layer and lets one draw on it. */
import { useEffect, useReducer, useRef } from 'react';
import { dropDrawn, drawing, forgetDrawn, keepDrawn, layerAtZ, plan, pointAt, pointer, pull, reach, spread, tint, watch } from '../app/layers';
import { get, patchProcess, set, useApp } from '../app/store';
import { Button, cx, NumberField, Segmented, Slider } from './bits';
import { useCanvas } from './Preview';

/** Layers that get thinner towards the top. */
export const LayersIcon = ({ size = 18 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 20.5h18M3 14.5h18M5 9.5h14M7 5.8h10M9.5 3h5" /></svg>;
/** Draw again whenever the profile or the height one points at changes. */
const useLive = (): void => { const [, again] = useReducer((n: number) => n + 1, 0); useEffect(() => { let raf = 0; const off = watch(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; again(); }); }); return () => { cancelAnimationFrame(raf); off(); }; }, []); };
const Ends = ({ a, b }: { a: string; b: string }) => <div className="-mt-0.5 flex justify-between text-[13px] text-faint"><span>{a}</span><span>{b}</span></div>;

export function LayersPanel() {
  const s = useApp(), p = s.process, touch = matchMedia('(pointer: coarse)').matches;
  useLive();
  const now = plan(s), [lo, hi] = now ? spread(now.grid) : [0, 0], drawn = drawing() || !!s.heights, wide = reach(s);
  if (p.vase) return <div className="space-y-2"><p className="leading-snug text-dim">Vase mode winds up in one line, so all its layers have the same height.</p><Button className="w-full" onClick={() => patchProcess({ vase: false })}>Turn vase mode off</Button></div>;
  return (
    <div className="space-y-2">
      <Segmented value={p.adaptive ? 'auto' : 'same'} onChange={(v) => patchProcess({ adaptive: v === 'auto' })} options={[['same', 'All the same'], ['auto', 'Adaptive']]} />
      {now && <p className="text-[13px] leading-snug text-faint" data-layer-count={now.grid.count}><span className="text-ink">{now.grid.count} layers{hi - lo > 0.004 ? `, ${lo.toFixed(2)} to ${hi.toFixed(2)} mm` : ` of ${hi.toFixed(2)} mm`}</span>{now.grid.count !== now.even ? `. With ${p.layerHeight} mm throughout it would be ${now.even}.` : ''}{s.objects.length > 1 ? ' All objects on the plate share their layers.' : ''}</p>}
      {p.adaptive && <div><p className="leading-snug text-dim">Thin where it slopes, thick on upright walls</p><Slider label="Quality to speed" value={100 - p.adaptDetail} min={0} max={100} onChange={(v) => patchProcess({ adaptDetail: 100 - v })} /><Ends a="Quality" b="Speed" /></div>}
      {p.adaptive && <div><div className="flex min-h-8 items-center justify-between gap-2"><label htmlFor="lsoft" className="text-dim">Smoothing</label><NumberField id="lsoft" className="w-20" value={p.adaptSoft} min={0} max={30} step={1} digits={1} unit="mm" onChange={(v) => patchProcess({ adaptSoft: v })} /></div>
        <Slider label="Smoothing" value={Math.min(20, p.adaptSoft)} min={0} max={20} step={0.5} onChange={(v) => patchProcess({ adaptSoft: v })} /></div>}
      <div className="grid grid-cols-2 gap-1.5">{([['layerMin', 'Thinnest'], ['layerMax', 'Thickest']] as const).map(([k, l]) => <label key={k} className="min-w-0 text-[13px] text-dim">{l}<NumberField value={p[k]} min={0.04} max={0.9} step={0.02} digits={2} unit="mm" onChange={(v) => patchProcess({ [k]: v })} /></label>)}</div>
      <div className="border-t border-line pt-2">
        <p className="mb-1.5 leading-snug text-dim">Draw it yourself: rub up and down the model{touch ? ' with a finger' : ''}, or pull the curve on the right.</p>
        <Segmented value={s.layers.how} onChange={(how) => set({ layers: { ...s.layers, how } })} options={[['fine', 'Finer'], ['thick', 'Thicker'], ['back', 'Erase']]} />
        <div className="mt-1 flex min-h-8 items-center justify-between gap-2"><label htmlFor="lwide" className="text-dim">Reach</label><NumberField id="lwide" className="w-20" value={wide} min={0.5} max={60} step={0.5} digits={1} unit="mm" onChange={(v) => set({ layers: { ...s.layers, wide: v } })} /></div>
        <Slider label="Reach" value={Math.sqrt(Math.min(40, wide))} min={Math.SQRT1_2} max={Math.sqrt(40)} step={0.01} onChange={(v) => set({ layers: { ...s.layers, wide: Math.max(0.5, Math.round(v * v * 2) / 2) } })} />
      </div>
      {drawn && <Button className="w-full" onClick={forgetDrawn}>Take back what was drawn</Button>}
    </div>
  );
}

const PAD = { top: 24, bottom: 24, side: 8 };
const mix = (t: number): string => { const a = [195, 204, 217], b = t < 0 ? [34, 230, 255] : [255, 159, 46], k = Math.min(1, Math.abs(t)); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(' ')})`; };
/** Every layer as a line: the longer, the thicker. */
export function LayerBar() {
  const s = useApp(), p = s.process, box = useRef<HTMLDivElement>(null), held = useRef<{ z: number } | null>(null);
  useLive();
  const now = p.vase ? null : plan(s), z = pointer.z, wide = reach(s);
  const ref = useCanvas((k, w, h) => {
    if (!now) return;
    const { grid: g, maxZ, lo, hi, plain } = now, H = h - PAD.top - PAD.bottom, W = w - PAD.side * 2, x = (v: number): number => PAD.side + 4 + (W - 4) * ((v - lo * 0.5) / (hi - lo * 0.5)), y = (v: number): number => PAD.top + H * (1 - v / maxZ);
    const rows = Math.round(H);
    let i = 0;
    for (let r = rows - 1; r >= 0; r--) { // one line of pixels at a time, from the plate up
      const at = ((rows - r - 0.5) / rows) * maxZ;
      while (i < g.count - 1 && g.top[i] < at) i++;
      const v = g.height[i], seam = (g.height[i] / maxZ) * H > 3 && (at - (g.top[i] - v)) * (H / maxZ) < 1;
      k.globalAlpha = seam ? 0.45 : 1; k.fillStyle = mix(tint(v, p, [lo, hi])); k.fillRect(PAD.side, PAD.top + r, x(v) - PAD.side, 1.5);
    }
    k.globalAlpha = 1;
    // the normal height, and the profile as it would be without drawing
    k.strokeStyle = '#7c7c89'; k.setLineDash([2, 3]); k.beginPath(); k.moveTo(x(p.layerHeight), PAD.top); k.lineTo(x(p.layerHeight), PAD.top + H); k.stroke(); k.setLineDash([]);
    if (s.heights || drawing()) { k.strokeStyle = '#ffffff'; k.globalAlpha = 0.55; k.beginPath(); for (let r = 0; r <= rows; r += 2) { const q = plain[Math.max(0, Math.min(Math.floor(maxZ / 0.02) - 3, Math.round(((1 - r / rows) * maxZ) / 0.02)))]; k[r ? 'lineTo' : 'moveTo'](x(q), PAD.top + r); } k.stroke(); k.globalAlpha = 1; }
    if (z !== null) { k.fillStyle = '#ffffff'; k.globalAlpha = 0.16; const a = y(Math.min(maxZ, z + wide)), b = y(Math.max(0, z - wide)); k.fillRect(PAD.side, a, W, b - a); k.globalAlpha = 1; k.fillRect(PAD.side, Math.round(y(z)) - 0.5, W, 1.5); }
    k.font = '400 12px Barlow, system-ui, sans-serif'; k.fillStyle = '#a6a6b2'; k.textBaseline = 'middle';
    k.textAlign = 'left'; k.fillText(`${maxZ.toFixed(maxZ < 100 ? 1 : 0)} mm`, PAD.side, 13);
    k.textAlign = 'left'; k.fillText(lo.toFixed(2), PAD.side, h - 11); k.textAlign = 'right'; k.fillText(hi.toFixed(2), w - PAD.side, h - 11);
  }, [now, z, wide, p, s.heights]);
  if (!now) return null;
  const spot = (e: React.PointerEvent): { z: number; h: number } => { const r = box.current!.getBoundingClientRect(), { lo, hi, maxZ } = now, t = (e.clientX - r.left - PAD.side - 4) / (r.width - PAD.side * 2 - 4); return { z: Math.max(0, Math.min(maxZ, maxZ * (1 - (e.clientY - r.top - PAD.top) / (r.height - PAD.top - PAD.bottom)))), h: Math.max(lo, Math.min(hi, lo * 0.5 + t * (hi - lo * 0.5))) }; };
  const draw = (e: React.PointerEvent): void => {
    const q = spot(e), from = held.current!, n = Math.max(1, Math.min(30, Math.ceil(Math.abs(q.z - from.z) / (reach() * 0.3))));
    for (let i = 1; i <= n; i++) pull(from.z + ((q.z - from.z) * i) / n, q.h);
    from.z = q.z; pointAt(q.z);
  };
  const done = (keep: boolean): void => { if (!held.current) return; held.current = null; if (keep) keepDrawn(); else dropDrawn(); pointAt(null); };
  const at = z === null ? null : layerAtZ(now.grid, z);
  return (
    <div ref={box} data-layer-bar role="group" aria-label="Layer heights, drag to change them" className="card see pointer-events-auto relative min-h-[120px] w-[84px] flex-1 cursor-crosshair touch-none select-none"
      onPointerDown={(e) => { if (e.button || get().busy !== null) return; e.currentTarget.setPointerCapture(e.pointerId); held.current = { z: spot(e).z }; draw(e); }}
      onPointerMove={(e) => { if (held.current) draw(e); else if (e.pointerType === 'mouse') pointAt(spot(e).z); }}
      onPointerUp={() => done(true)} onPointerCancel={() => done(false)} onPointerLeave={() => { if (!held.current) pointAt(null); }}>
      <canvas ref={ref} className="absolute inset-0 h-full w-full" />
      {at && z !== null && <div className={cx('card pointer-events-none absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap px-2 py-1 text-[13px]')} style={{ top: `calc(${PAD.top}px + (100% - ${PAD.top + PAD.bottom}px) * ${1 - z / now.maxZ})` }}><b className="font-semibold text-ink">{at.h.toFixed(2)} mm</b><span className="ml-1.5 text-dim">at {z.toFixed(1)}</span></div>}
    </div>
  );
}
