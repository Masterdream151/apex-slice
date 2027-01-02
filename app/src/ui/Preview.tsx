/** Overlays of the Preview view: telemetry, legend, layer ruler, move timeline, G-code lines. */
import { ChevronDown, ChevronUp, CirclePause, Eye, EyeOff, Pause, Play, Replace, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Feat, FEATURES } from '../engine/features';
import type { LayerEvent } from '../engine/generate';
import type { Preview } from '../engine/parse';
import { clock, filamentTotals } from '../engine/pipeline';
import { addEvent, ColorBy, get, globalMove, movesIn, removeEvent, Result, set, setCursor, setLayers, useApp } from '../app/store';
import { css, lower, ramp, RAMP_CSS, scaleFor } from '../viewport/toolpaths';
import { Button, cx, IconButton, Menu, MenuItem, Select, Swatch, Toggle } from './bits';

const short = (s: number): string => { const t = clock(s); return s >= 3600 ? t.replace(/ \d+s$/, '') : t; };
const secs = (s: number): string => (s < 60 ? `${s.toFixed(1)} s` : clock(s));

/* ------------------------------------------------------------------ */
/* Telemetry + legend                                                   */
/* ------------------------------------------------------------------ */

const COLOR_BY: readonly (readonly [ColorBy, string])[] = [['feature', 'Feature'], ['layertime', 'Layer time'], ['speed', 'Speed'], ['flow', 'Flow'], ['width', 'Line width'], ['fan', 'Fan'], ['tool', 'Filament']];

export function Telemetry({ phone }: { phone?: boolean }) {
  const r = useApp((s) => s.result), by = useApp((s) => s.colorBy);
  const [open, setOpen] = useState(!phone);
  if (!r) return null;
  const st = r.preview.stats, fil = filamentTotals(r.preview, r.filaments), sum = (k: 'g' | 'mm' | 'cost'): number => fil.reduce((a, f) => a + f[k], 0);
  const cost = sum('cost') + (st.time / 3600) * r.printer.hourlyRate;
  const used = fil.map((f, i) => ({ ...f, i })).filter((f) => f.mm > 0);
  const cells = [['Weight', `${sum('g').toFixed(1)} g`], ['Length', `${(sum('mm') / 1000).toFixed(2)} m`], ['Cost', `$${cost.toFixed(2)}`]];
  return (
    <div className={cx('card pointer-events-auto flex min-h-0 flex-col', phone ? 'w-full' : 'w-[264px] max-h-full')}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex shrink-0 items-start gap-3 px-3 pb-2 pt-2.5 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-tight text-faint">Print time</span>
          <span className={cx('block whitespace-nowrap font-semibold leading-none', phone ? 'mt-0.5 text-[24px]' : 'mt-0.5 text-[30px]')}>{short(st.time)}</span>
          {phone && <span className="mt-1.5 flex gap-4 leading-tight text-dim">{cells.map(([k, v]) => <span key={k} aria-label={k}>{v}</span>)}</span>}
        </span>
        {open ? <ChevronUp size={16} className="mt-1 shrink-0 text-faint" /> : <ChevronDown size={16} className="mt-1 shrink-0 text-faint" />}
      </button>
      {!phone && <dl className="grid shrink-0 grid-cols-3 border-y border-line">{cells.map(([k, v], i) => <div key={k} className={cx('px-3 py-1.5', i > 0 && 'border-l border-line')}><dt className="text-[13px] leading-tight text-faint">{k}</dt><dd className="font-medium leading-tight">{v}</dd></div>)}</dl>}
      {open && (
        <div className={cx('scroll min-h-0 flex-1', phone && 'max-h-[42vh] border-t border-line')}>
          {used.length > 1 && (
            <ul className="border-b border-line px-3 py-2">{used.map((f) => <li key={f.i} className="flex items-center gap-2 leading-6"><Swatch color={r.filaments[f.i]?.color ?? '#ccc'} /><span className="min-w-0 flex-1 truncate">T{f.i} {r.filaments[f.i]?.material}</span><span className="text-dim">{f.g.toFixed(1)} g</span><span className="w-14 text-right text-dim">{(f.mm / 1000).toFixed(2)} m</span></li>)}</ul>
          )}
          <div className="flex items-center gap-2 px-3 pb-1.5 pt-2.5"><label htmlFor="color-by" className="shrink-0 text-dim">Color by</label><Select id="color-by" className="flex-1" value={by} options={COLOR_BY} onChange={(v) => set({ colorBy: v })} /></div>
          {by !== 'feature' && by !== 'tool' && <Scale p={r.preview} by={by} />}
          <Legend r={r} />
          <Facts r={r} />
        </div>
      )}
    </div>
  );
}

function Scale({ p, by }: { p: Preview; by: ColorBy }) {
  const s = scaleFor(p, by), f = (v: number): string => (by === 'layertime' ? secs(Math.exp(v)) : by === 'width' ? `${v.toFixed(2)} mm` : by === 'speed' ? `${Math.round(v)} mm/s` : by === 'flow' ? `${v.toFixed(1)} mm³/s` : `${Math.round(v)} %`);
  return (
    <div className="px-3 pb-2 pt-1">
      <div className="h-2.5 rounded-sm" style={{ background: RAMP_CSS }} />
      <div className="mt-1 flex justify-between text-[13px] text-dim"><span>{f(s.min)}</span><span>{f((s.min + s.max) / 2)}</span><span>{f(s.max)}</span></div>
    </div>
  );
}

/** Legend doubles as filter and time breakdown: swatch, name, bar for share of print time. */
function Legend({ r }: { r: Result }) {
  const hidden = useApp((s) => s.hidden), by = useApp((s) => s.colorBy);
  const st = r.preview.stats, present = useMemo(() => { const c = new Uint32Array(FEATURES.length); for (const f of r.preview.feat) c[f]++; return c; }, [r]);
  const rows = FEATURES.filter((f) => present[f.id] > 0), top = Math.max(...rows.map((f) => st.featTime[f.id]));
  return (
    <ul className="px-1.5 pb-1.5">
      {rows.map((f) => {
        const off = ((hidden >> f.id) & 1) === 1, t = st.featTime[f.id];
        return (
          <li key={f.id}>
            <button type="button" aria-pressed={!off} title={off ? `Show ${f.label.toLowerCase()}` : `Hide ${f.label.toLowerCase()}`} onClick={() => set({ hidden: hidden ^ (1 << f.id) })}
              className={cx('group relative flex h-7 w-full items-center gap-2 rounded px-1.5 text-left hover:bg-raise pointer-coarse:h-10', off && 'opacity-45')}>
              <Swatch color={by === 'feature' ? f.color : '#6b6b76'} />
              <span className="min-w-0 flex-1 truncate">{f.label}</span>
              <span className="text-[13px] text-dim">{t < 60 ? `${Math.round(t)}s` : short(t)}</span>
              <span className="w-4 text-faint">{off ? <EyeOff size={14} /> : <Eye size={14} className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />}</span>
              <span aria-hidden className="absolute bottom-0 left-1.5 right-1.5 h-[2px] overflow-hidden rounded-full bg-line"><span className="block h-full rounded-full" style={{ width: `${Math.max(0.5, (t / top) * 100)}%`, background: by === 'feature' ? f.color : '#6b6b76' }} /></span>
            </button>
          </li>
        );
      })}
      {st.toolTime > 0 && <li className="flex h-7 items-center gap-2 px-1.5"><span className="size-3" /><span className="flex-1">Filament changes</span><span className="text-[13px] text-dim">{short(st.toolTime)}</span><span className="w-4" /></li>}
    </ul>
  );
}

function Facts({ r }: { r: Result }) {
  const s = useApp(), st = r.preview.stats;
  const b = st.bounds;
  const rows: [string, string][] = [
    ['Layers', String(r.preview.layerZ.length)], ['Moves', r.preview.n.toLocaleString()], ['Retractions', st.retractions.toLocaleString()],
    ...(st.toolChanges ? [['Filament changes', st.toolChanges.toLocaleString()] as [string, string]] : []),
    ['Peak flow', `${st.maxFlow.toFixed(1)} mm³/s`], ['Travel distance', `${(st.travelDist / 1000).toFixed(1)} m`],
    ...(Number.isFinite(b[0]) ? [['Footprint', `${(b[3] - b[0]).toFixed(1)} × ${(b[4] - b[1]).toFixed(1)} mm`] as [string, string]] : []),
    ['File size', `${(r.gcode.length / 1e6).toFixed(2)} MB`],
  ];
  const sw = (id: string, label: string, v: boolean, k: 'dim' | 'showSeams' | 'showRetracts' | 'showCode' | 'ghost') => <div key={id} className="flex min-h-8 items-center justify-between gap-2"><label htmlFor={id} className="text-dim">{label}</label><Toggle id={id} value={v} onChange={(x) => set({ [k]: x })} /></div>;
  return (
    <>
      <div className="border-t border-line px-3 py-1.5">
        <div className="flex min-h-8 items-center justify-between gap-2"><label htmlFor="v-heat" className="text-dim">Layer time heatmap</label><Toggle id="v-heat" value={s.colorBy === 'layertime'} onChange={(x) => set({ colorBy: x ? 'layertime' : 'feature' })} /></div>
        {sw('v-dim', 'Dim lower layers', s.dim, 'dim')}{sw('v-seam', 'Seams', s.showSeams, 'showSeams')}{sw('v-ret', 'Retractions', s.showRetracts, 'showRetracts')}{sw('v-ghost', 'Model outline', s.ghost, 'ghost')}{sw('v-code', 'G-code lines', s.showCode, 'showCode')}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-t border-line px-3 py-2 text-[13px]">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-faint">{k}</dt><dd className="text-right">{v}</dd></div>)}</dl>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Canvas helper                                                        */
/* ------------------------------------------------------------------ */

export function useCanvas(draw: (c: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null), fn = useRef(draw);
  fn.current = draw;
  const paint = (): void => {
    const c = ref.current;
    if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, d = Math.min(3, window.devicePixelRatio || 1);
    if (!w || !h) return;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const k = c.getContext('2d')!;
    k.setTransform(d, 0, 0, d, 0, 0); k.clearRect(0, 0, w, h);
    fn.current(k, w, h);
  };
  useLayoutEffect(paint, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const o = new ResizeObserver(paint); if (ref.current) o.observe(ref.current); void document.fonts?.ready.then(paint); return () => o.disconnect(); }, []);
  return ref;
}

/* ------------------------------------------------------------------ */
/* Layer ruler                                                          */
/* ------------------------------------------------------------------ */

const PAD = 14;
/**
 * Height gauge: millimetre scale on the left, one row per layer coloured by how long that
 * layer takes, and two cursors for the visible range.
 */
/** First layer that starts at this height. */
const layerAt = (z: number, zs: ArrayLike<number>): number => { let i = 0; while (i < zs.length && (i ? zs[i - 1] : 0) < z - 0.02) i++; return i; };

/** Pauses and filament changes, set at the layer the ruler stands on. */
export function Stops() {
  const r = useApp((s) => s.result), hi = useApp((s) => s.hi), events = useApp((s) => s.events), fil = useApp((s) => s.filaments), slots = useApp((s) => s.printer.slots);
  if (!r?.report) return null; // a file from disk cannot be changed
  const zs = r.preview.layerZ, z = hi ? Math.round(zs[hi - 1] * 1000) / 1000 : 0, can = hi > 0;
  const text = (e: LayerEvent): string => (e.kind === 'pause' ? 'Pause' : e.tool === null ? 'Change by hand' : `Go on with T${e.tool}`);
  return (
    <Menu width={248} float trigger={(o, t) => <Button className={cx('w-[84px] !px-0', o && '!border-line2')} title="Pause the print or change filament at a layer" onClick={t}><CirclePause size={15} />{events.length ? `${events.length} stop${events.length > 1 ? 's' : ''}` : 'Stop'}</Button>}>
      {(close) => {
        const add = (kind: LayerEvent['kind'], tool: number | null) => (): void => { addEvent({ z, kind, tool }); close(); };
        return (
          <>
            <p className="px-2.5 pb-1 pt-1.5 text-[13px] text-faint">{can ? `Before layer ${hi + 1}, at ${z.toFixed(2)} mm` : 'Drag the layer ruler to where the print should stop.'}</p>
            {can && <MenuItem icon={<CirclePause size={15} />} note="For magnets, nuts or a look inside" onClick={add('pause', null)}>Pause here</MenuItem>}
            {can && <MenuItem icon={<Replace size={15} />} note="Waits for the new spool" onClick={add('swap', null)}>Change filament by hand</MenuItem>}
            {can && slots > 1 && fil.map((f, i) => <MenuItem key={i} icon={<Swatch color={f.color} size={14} />} onClick={add('swap', i)}>Go on with T{i}</MenuItem>)}
            {events.length > 0 && <span className="mx-1 my-1 block h-px bg-line" />}
            {events.map((e) => (
              <div key={e.id} className="flex items-center gap-1.5 pl-2.5 pr-1">
                <button type="button" className="min-w-0 flex-1 truncate py-1.5 text-left text-dim hover:text-ink pointer-coarse:py-2.5" onClick={() => { const i = Math.min(zs.length - 1, layerAt(e.z, zs)); setLayers(Math.min(get().lo, i), i); }}>{text(e)}, {e.z.toFixed(2)} mm</button>
                <button type="button" aria-label={`Remove ${text(e)} at ${e.z.toFixed(2)} mm`} onClick={() => removeEvent(e.id)} className="grid size-7 place-items-center text-faint hover:text-red pointer-coarse:size-10"><X size={15} /></button>
              </div>
            ))}
          </>
        );
      }}
    </Menu>
  );
}

export function LayerRuler() {
  const p = useApp((s) => s.result?.preview), events = useApp((s) => s.events), fil = useApp((s) => s.filaments), lo = useApp((s) => s.lo), hi = useApp((s) => s.hi);
  const box = useRef<HTMLDivElement>(null), drag = useRef<'lo' | 'hi' | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const n = p?.layerZ.length ?? 1;
  const ref = useCanvas((k, w, h) => {
    if (!p) return;
    const H = h - PAD * 2, y = (i: number): number => PAD + H - ((i + 0.5) / n) * H, s = scaleFor(p, 'layertime');
    const x0 = w - 20;
    const rows = Math.max(1, Math.round(H));
    for (let r = 0; r < rows; r++) { // one sample per pixel row, always the slowest layer in it
      const a = Math.floor((r / rows) * n), b = Math.max(a + 1, Math.ceil(((r + 1) / rows) * n));
      let t = 0;
      for (let i = a; i < b && i < n; i++) t = Math.max(t, p.layerTime[i]);
      const on = b > lo && a <= hi;
      k.globalAlpha = on ? 1 : 0.22;
      k.fillStyle = css(ramp((Math.log(Math.max(0.1, t)) - s.min) / (s.max - s.min)));
      k.fillRect(x0, PAD + H - ((r + 1) / rows) * H, 10, H / rows + 0.6);
    }
    k.globalAlpha = 1;
    const top = p.layerZ[n - 1] || 1, step = [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].find((q) => (q / top) * H > 34) ?? 100;
    k.font = '400 12px Barlow, system-ui, sans-serif'; k.textAlign = 'right'; k.textBaseline = 'middle'; k.lineWidth = 1;
    for (let m = 0; m * (step / 5) <= top + 1e-6; m++) {
      const z = m * (step / 5), yy = Math.round(PAD + H - (z / top) * H) + 0.5, big = m % 5 === 0;
      k.strokeStyle = big ? '#7c7c89' : '#3c3c43';
      k.beginPath(); k.moveTo(x0 - 3, yy); k.lineTo(x0 - (big ? 11 : 7), yy); k.stroke();
      if (big && Math.abs(yy - y(hi)) > 13 && Math.abs(yy - y(lo)) > (lo ? 13 : 0)) { k.fillStyle = '#7c7c89'; k.fillText(String(+z.toFixed(1)), x0 - 15, yy); }
    }
    for (const e of events) { // stops: a notch across the strip, in the filament's colour
      const i = layerAt(e.z, p.layerZ);
      if (i >= n) continue;
      const yy = Math.round(PAD + H - (i / n) * H);
      k.fillStyle = '#141416'; k.fillRect(x0 - 5, yy - 3, 20, 6);
      k.fillStyle = e.kind === 'swap' && e.tool !== null ? fil[e.tool]?.color ?? '#fff' : '#ffffff'; k.fillRect(x0 - 4, yy - 2, 18, 4);
    }
  }, [p, lo, hi, n, events, fil]);
  if (!p) return null;
  const at = (e: React.PointerEvent): number => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.floor((1 - (e.clientY - r.top - PAD) / (r.height - PAD * 2)) * n))); };
  const pos = (i: number): string => `calc(${PAD}px + (100% - ${PAD * 2}px) * ${1 - (i + 0.5) / n})`;
  const put = (v: number): void => { if (drag.current === 'lo') setLayers(Math.min(v, get().hi), get().hi); else setLayers(Math.min(get().lo, v), v); };
  const key = (which: 'lo' | 'hi') => (e: React.KeyboardEvent): void => {
    const d = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (d === undefined && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault(); e.stopPropagation();
    drag.current = which;
    put(e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, (which === 'lo' ? lo : hi) + d! * (e.shiftKey ? 10 : 1))));
    drag.current = null;
  };
  const thumb = (which: 'lo' | 'hi', i: number) => (
    <div role="slider" tabIndex={0} aria-label={which === 'hi' ? 'Top layer' : 'Bottom layer'} aria-orientation="vertical" aria-valuemin={1} aria-valuemax={n} aria-valuenow={i + 1} aria-valuetext={`Layer ${i + 1}, ${p.layerZ[i].toFixed(2)} mm`} onKeyDown={key(which)}
      className={cx('absolute right-0 flex -translate-y-1/2 cursor-ns-resize items-center rounded-md', which === 'hi' ? 'z-10' : '')} style={{ top: pos(i) }}>
      <span className={cx('mr-1 rounded px-1.5 py-0.5 text-right leading-tight', which === 'hi' ? 'bg-cyan text-coal' : 'bg-raise text-dim ring-1 ring-line2')}
        style={{ transform: `translateY(${which === 'hi' ? Math.max(0, 9 - (1 - (i + 0.5) / n) * 300) - Math.max(0, 9 - ((i + 0.5) / n) * 300) : 0}px)` }}>
        <span className="block font-semibold">{i + 1}</span>{which === 'hi' && <span className="block text-[13px]">{p.layerZ[i].toFixed(2)}</span>}
      </span>
      <span className={cx('h-[3px] w-6 rounded-full', which === 'hi' ? 'bg-cyan' : 'bg-dim')} />
    </div>
  );
  return (
    <div ref={box} className="card pointer-events-auto relative h-full w-[84px] touch-none select-none"
      onPointerDown={(e) => { if (e.button) return; const v = at(e); drag.current = lo > 0 && Math.abs(v - lo) < Math.abs(v - hi) ? 'lo' : 'hi'; if (lo === 0 && v < n * 0.03 && hi > n * 0.06) drag.current = 'lo'; e.currentTarget.setPointerCapture(e.pointerId); put(v); }}
      onPointerMove={(e) => { const v = at(e); if (drag.current) put(v); else if (e.pointerType === 'mouse') setHover(v); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => setHover(null)}
      onWheel={(e) => setLayers(Math.min(lo, hi - Math.sign(e.deltaY)), hi - Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1))}>
      <canvas ref={ref} className="absolute inset-0 h-full w-full" />
      {thumb('lo', lo)}{thumb('hi', hi)}
      {hover !== null && !drag.current && <div className="card pointer-events-none absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap px-2 py-1 text-[13px]" style={{ top: pos(hover) }}>Layer {hover + 1}<span className="ml-2 text-dim">{secs(p.layerTime[hover])}</span></div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Move timeline                                                        */
/* ------------------------------------------------------------------ */

const RATES = [1, 5, 10, 30, 100] as const;

export function Timeline() {
  const r = useApp((s) => s.result), hi = useApp((s) => s.hi), cursor = useApp((s) => s.cursor), playing = useApp((s) => s.playing), rate = useApp((s) => s.rate), by = useApp((s) => s.colorBy);
  const p = r?.preview, down = useRef(false), bar = useRef<HTMLDivElement>(null);
  const start = p ? p.layerStart[hi] : 0, count = p ? movesIn(p, hi) : 0;
  // Running clock of this layer. Pauses (filament changes) are cut short, or they would swallow the strip.
  const clk = useMemo(() => {
    const c = new Float32Array(count + 1);
    if (p) for (let i = 0; i < count; i++) { const d = p.time[start + i] - (start + i > 0 ? p.time[start + i - 1] : 0); c[i + 1] = c[i] + (p.feat[start + i] >= Feat.Travel ? Math.min(d, 0.5) : d); }
    return c;
  }, [p, start, count]);
  const dur = Math.max(1e-6, clk[count]);
  const ref = useCanvas((k, w, h) => {
    if (!p || !count) return;
    // The strip is a map of the layer: x is time, colour is what the nozzle is doing.
    let i = 0;
    for (let x = 0; x < w; x++) {
      const t = ((x + 0.5) / w) * dur;
      while (i < count - 1 && clk[i + 1] < t) i++;
      const f = p.feat[start + i];
      k.fillStyle = f >= Feat.Travel ? '#2f2f36' : by === 'tool' ? r!.filaments[p.tool[start + i]]?.color ?? '#ccc' : FEATURES[f].color;
      k.fillRect(x, 0, 1.2, h);
    }
  }, [p, hi, by]);
  if (!p) return null;
  const m = Math.min(count, Math.ceil(cursor)), now = m > 0 ? clk[m - 1] + (clk[m] - clk[m - 1]) * (cursor >= m ? 1 : 1 - (m - cursor)) : 0;
  const seek = (e: React.PointerEvent): void => {
    const b = bar.current!.getBoundingClientRect(), t = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * dur;
    let lo = 0, up = Math.max(0, count - 1);
    while (lo < up) { const k = (lo + up) >> 1; if (clk[k + 1] < t) lo = k + 1; else up = k; }
    setCursor(e.clientX <= b.left + 1 ? 0 : lo + 1);
  };
  const toggle = (): void => {
    if (!playing && cursor >= count && hi >= p.layerZ.length - 1) set({ hi: get().lo, cursor: 0, playing: true });
    else set({ playing: !playing });
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <IconButton icon={playing ? <Pause size={18} /> : <Play size={18} />} label={playing ? 'Pause (Space)' : 'Play the print (Space)'} on={playing} onClick={toggle} />
      <button type="button" title="Playback speed" aria-label={`Playback speed ${rate} times`} onClick={() => set({ rate: RATES[(RATES.indexOf(rate as 10) + 1) % RATES.length] })} className="h-9 w-11 shrink-0 rounded-md text-[13px] text-dim hover:bg-raise hover:text-ink pointer-coarse:h-11">{rate}×</button>
      <span className="hidden sm:contents"><IconButton size="sm" icon={<SkipBack size={15} />} label="Previous move (←)" onClick={() => setCursor(m - 1)} /></span>
      <div ref={bar} role="slider" tabIndex={0} aria-label="Move within layer" aria-valuemin={0} aria-valuemax={count} aria-valuenow={m} className="relative mx-1 h-9 min-w-0 flex-1 cursor-ew-resize touch-none pointer-coarse:h-11"
        onPointerDown={(e) => { if (e.button) return; down.current = true; e.currentTarget.setPointerCapture(e.pointerId); seek(e); }} onPointerMove={(e) => down.current && seek(e)} onPointerUp={() => { down.current = false; }} onPointerCancel={() => { down.current = false; }}
        onKeyDown={(e) => { const d = { ArrowRight: 1, ArrowLeft: -1, PageUp: 50, PageDown: -50 }[e.key]; if (d !== undefined) { e.preventDefault(); e.stopPropagation(); setCursor(m + d * (e.shiftKey ? 10 : 1)); } if (e.key === 'Home') setCursor(0); if (e.key === 'End') setCursor(count); }}>
        <canvas ref={ref} className="absolute inset-x-0 top-1/2 h-3.5 w-full -translate-y-1/2 rounded-[3px]" />
        <span className="pointer-events-none absolute inset-y-0 right-0 top-1/2 h-3.5 -translate-y-1/2 rounded-r-[3px] bg-coal/70" style={{ left: `${(now / dur) * 100}%` }} />
        <span className="pointer-events-none absolute top-1/2 h-7 w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-coal" style={{ left: `${(now / dur) * 100}%` }} />
      </div>
      <span className="hidden sm:contents"><IconButton size="sm" icon={<SkipForward size={15} />} label="Next move (→)" onClick={() => setCursor(m + 1)} /></span>
    </div>
  );
}

/** What the nozzle is doing right now, read from the current G-code move. */
export function MoveReadout() {
  const s = useApp(), p = s.result?.preview;
  if (!p) return null;
  const g = globalMove(s), start = p.layerStart[s.hi], count = movesIn(p, s.hi);
  const f = g >= start && g >= 0 ? FEATURES[p.feat[g]] : null, w = f ? p.width[g] : 0;
  const cell = (k: string, v: string, wide = '') => <span className={cx('whitespace-nowrap', wide)}><span className="text-faint">{k} </span>{v}</span>;
  return (
    <div className="flex min-w-0 items-center gap-x-4 overflow-hidden text-[13px]">
      {cell('Move', `${Math.ceil(s.cursor).toLocaleString()} / ${count.toLocaleString()}`)}
      {f && <span className="flex items-center gap-1.5 whitespace-nowrap"><Swatch color={f.color} size={10} />{f.label}</span>}
      {f && cell('Speed', `${Math.round(p.speed[g])} mm/s`, 'hidden sm:inline')}
      {f && w > 0 && cell('Width', `${w.toFixed(2)} mm`, 'hidden md:inline')}
      {f && w > 0 && cell('Flow', `${p.flow[g].toFixed(1)} mm³/s`, 'hidden md:inline')}
      {f && cell('Fan', `${p.fan[g]} %`, 'hidden lg:inline')}
      {g >= 0 && cell('Elapsed', short(p.time[g]), 'ml-auto')}
    </div>
  );
}

/** The exact lines of the exported file around the current move. */
export function CodeLines({ rows = 9 }: { rows?: number }) {
  const s = useApp(), r = s.result;
  if (!r) return null;
  const p = r.preview, g = Math.max(0, globalMove(s)), at = p.line[g] ?? 0, from = Math.max(0, Math.min(p.lineStart.length - 1 - rows, at - Math.floor(rows / 2)));
  const td = new TextDecoder(), lines = Array.from({ length: Math.min(rows, p.lineStart.length - 1 - from) }, (_, i) => ({ n: from + i, t: td.decode(r.gcode.subarray(p.lineStart[from + i], Math.min(p.lineStart[from + i + 1] - 1, p.lineStart[from + i] + 90))) }));
  const jump = (ln: number): void => { // first move on or after the clicked line
    const m = Math.min(p.n - 1, lower(p.line, ln));
    let l = Math.max(0, lower(p.layerStart, m + 1) - 1);
    l = Math.min(l, p.layerZ.length - 1);
    set({ hi: l, lo: Math.min(s.lo, l), cursor: m - p.layerStart[l] + 1, playing: false });
  };
  return (
    <div className="card pointer-events-auto overflow-hidden py-1 font-mono text-[13px] leading-[1.45]">
      {lines.map((l) => <button type="button" key={l.n} onClick={() => jump(l.n)} className={cx('flex w-full gap-3 px-2.5 text-left', l.n === at ? 'bg-cyan/15 text-ink' : 'text-faint hover:text-dim')}><span className="w-14 shrink-0 text-right opacity-60">{l.n + 1}</span><span className="truncate whitespace-pre">{l.t || ' '}</span></button>)}
    </div>
  );
}
