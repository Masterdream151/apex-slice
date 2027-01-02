import { BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Download, FileInput, FolderOpen, Home, Info, Layers2, Loader2, MessageSquareWarning, PanelRightOpen, Save, Search, Send as Plane, Shapes, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { marksOf } from '../app/marks';
import { bodyOf, commitPart } from '../app/model';
import { openSend, SendDialog } from './Send';
import { createElement, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { addSample, addTest, autoArrange, cloneSelected, exportGcode, exportModel, gcodeName, importFiles, removeSelected } from '../app/actions';
import { BASICS } from '../app/basics';
import { HELP } from '../app/report';
import { useNews } from '../app/news';
import { VERSION } from '../engine/version';
import { Find } from './Find';
import { ReportDialog } from './Report';
import { PlateRow } from './Extra';
import { addBasic } from '../app/combine';
import { cancelSlice, slice } from '../app/slicer';
import { brushSize } from '../app/smooth';
import { removeText } from '../app/text';
import { InlineTextEditor } from '../components/InlineTextEditor';
import { toast, boxOfObject, geos, get, pickedPart, redo, set, setCursor, setLayers, shownParts, undo, useApp } from '../app/store';
import { boxOfPart } from '../app/parts';
import { SAMPLES } from '../samples';
import { isClosed } from '../geometry/textBuilder';
import { tree } from '../app/geometry';
import { Stage } from '../viewport/stage';
import { Button, cx, IconButton, Menu, MenuItem, Segmented } from './bits';
import { LayerBar } from './Layers';
import { BackForward, PlatePanel, SaveItems, ToolPanel, ToolRail } from './Prepare';
import { CodeLines, LayerRuler, MoveReadout, Stops, Telemetry, Timeline } from './Preview';
import { Logo } from './Logo';
import { Sidebar } from './Sidebar';
import { isNew, Welcome } from './Welcome';

function useSize(): { phone: boolean; wide: boolean } {
  const read = () => ({ phone: window.innerWidth < 720, wide: window.innerWidth >= 1024 });
  const [s, setS] = useState(read);
  useEffect(() => { const f = (): void => setS((o) => { const n = read(); return n.phone === o.phone && n.wide === o.wide ? o : n; }); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return s;
}

export function App() {
  const { phone, wide } = useSize();
  const sidebar = useApp((s) => s.sidebar), sending = useApp((s) => s.sending), reporting = useApp((s) => s.reporting), finding = useApp((s) => s.finding), mode = useApp((s) => s.mode);
  const stage = useRef<Stage | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const coarse = matchMedia('(pointer: coarse)').matches;
  const any = useRef<HTMLInputElement>(null), open = (): void => picker.current?.click(), openAny = (): void => any.current?.click();
  const [intro, setIntro] = useState<'first' | 'about' | null>(() => (isNew() && location.hash !== '#report' ? 'first' : null)), fromIntro = useRef(false);
  /** A model picked in the introduction takes the place of the untouched sample boat. */
  const take = (files: Iterable<File>): void => {
    const s = get();
    if (fromIntro.current && s.objects.length === 1 && s.objects[0].sample === 'benchy' && !s.past.length) set({ objects: [], selected: [] });
    fromIntro.current = false; setIntro(null);
    void importFiles(files);
  };
  useShortcuts(stage);
  useEffect(() => { if (location.hash === '#report') { history.replaceState(null, '', location.pathname); set({ reporting: '' }); } }, []);

  useEffect(() => { // files may be dropped anywhere
    let depth = 0;
    const has = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent): void => { if (has(e)) { depth++; setOver(true); e.preventDefault(); } };
    const leave = (e: DragEvent): void => { if (has(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const overr = (e: DragEvent): void => { if (has(e)) e.preventDefault(); };
    const drop = (e: DragEvent): void => { if (!has(e)) return; e.preventDefault(); depth = 0; setOver(false); setIntro(null); void importFiles(Array.from(e.dataTransfer!.files)); };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('dragover', overr); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', overr); window.removeEventListener('drop', drop); };
  }, []);

  return (
    <div className="flex h-full flex-col pt-[env(safe-area-inset-top)]">
      <TopBar phone={phone} open={open} openAny={openAny} about={() => setIntro('about')} />
      <div className="relative flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 overflow-hidden">
          <Viewport stage={stage} phone={phone} />
          <Overlays phone={phone} stage={stage} open={openAny} />
          <InlineTextEditor phone={phone} />
          {over && <div className="pointer-events-none absolute inset-3 z-40 grid place-items-center rounded-lg border-2 border-dashed border-cyan bg-coal/75"><p className="text-center text-[20px] font-semibold">Drop to import<span className="block text-[14px] font-normal text-dim">STL, 3MF or STEP, several at once is fine</span></p></div>}
          {finding && <Find phone={phone} openFile={openAny} about={() => setIntro('about')} />}
          {sending && <SendDialog />}
          {reporting !== null && <ReportDialog about={reporting} />}
          <Toasts phone={phone} />
        </main>
        {sidebar && wide && <div className="w-[348px] shrink-0"><Sidebar /></div>}
        {sidebar && !wide && (
          <>
            <button type="button" aria-label="Close settings" className="absolute inset-0 z-30 bg-coal/60" onClick={() => set({ sidebar: false })} />
            <div className={cx('absolute z-40 shadow-2xl shadow-black', phone ? 'inset-x-0 bottom-0 top-[8vh] overflow-hidden rounded-t-xl border-t border-line2' : 'inset-y-0 right-0 w-[348px]')}><Sidebar phone={phone} about={() => { set({ sidebar: false }); setIntro('about'); }} /></div>
          </>
        )}
      </div>
      <input ref={picker} type="file" multiple hidden aria-label="Import 3D files" accept={coarse ? undefined : '.stl,.3mf,.step,.stp'} onChange={(e) => { if (e.target.files) take(Array.from(e.target.files)); e.target.value = ''; }} />
      <input ref={any} type="file" multiple hidden aria-label="Open a file" accept={coarse ? undefined : '.stl,.3mf,.step,.stp,.iges,.igs,.obj,.gcode,.gco,.json,.ttf,.otf,.zip'} onChange={(e) => { if (e.target.files) void importFiles(Array.from(e.target.files)); e.target.value = ''; }} />
      {intro && <Welcome first={intro === 'first'} close={() => setIntro(null)} pick={() => { fromIntro.current = intro === 'first'; open(); }} />}
      <span className="sr-only" aria-live="polite">{mode === 'preview' ? 'Preview' : 'Prepare'} view</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Top bar                                                              */
/* ------------------------------------------------------------------ */

function TopBar({ phone, open, openAny, about }: { phone: boolean; open: () => void; openAny: () => void; about: () => void }) {
  const { fresh, see: seeNews } = useNews();
  const drop = useApp((s) => s.autoDrop), full = useApp((s) => s.objects.length > 0), busy = useApp((s) => !!s.busy);
  const mode = useApp((s) => s.mode), result = useApp((s) => s.result), printer = useApp((s) => s.printer), sidebar = useApp((s) => s.sidebar), finding = useApp((s) => s.finding);
  return (
    <header className={cx('z-20 flex h-[52px] shrink-0 items-center border-b border-line bg-panel', phone ? 'gap-0 px-1.5' : 'gap-2 px-3 max-[820px]:gap-1 max-[820px]:px-2')}>
      {!phone && <span className="flex items-center gap-2.5"><Logo /><h1 className="text-[19px] font-semibold tracking-[-0.01em] max-[1023px]:sr-only">ApexSlice</h1></span>}
      <div className={cx('flex items-center', phone ? 'gap-1' : 'ml-3 gap-1.5')}>
        <span className="flex">
          <Button onClick={open} title="Import STL, 3MF or STEP files. You can also drop them on the plate." className={cx('!border-cyan/45 !bg-cyan/10 !text-cyan hover:!bg-cyan/20', phone ? '!px-2.5' : '!rounded-r-none')}><FileInput size={16} className={phone ? 'max-[379px]:hidden' : ''} />{phone ? 'Import' : 'Import 3D'}</Button>
          {!phone && (
            <Menu width={272} trigger={(o, t) => <button type="button" aria-label="Import options" aria-expanded={o} onClick={t} className="grid h-8 w-7 place-items-center rounded-r-md border border-l-0 border-cyan/45 bg-cyan/10 text-cyan hover:bg-cyan/20 pointer-coarse:h-11 pointer-coarse:w-9"><ChevronDown size={14} /></button>}>
              {(close) => (
                <>
                  <button type="button" role="menuitemcheckbox" aria-checked={drop} onClick={() => set({ autoDrop: !drop })} className="flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left hover:bg-raise pointer-coarse:py-2.5"><span className="w-[15px] shrink-0 text-cyan">{drop && <Check size={15} />}</span><span className="min-w-0"><span className="block">Drop to bed</span><span className="block text-[13px] text-faint">{drop ? 'Models land on the plate' : 'Models keep the height in the file'}</span></span></button>
                  <span className="mx-1 my-1 block h-px bg-line" />
                  <MenuItem icon={<FolderOpen size={15} />} note="OBJ, IGES, G-code, profile, fonts" onClick={() => { close(); openAny(); }}>Open another file type</MenuItem>
                </>
              )}
            </Menu>
          )}
        </span>
        <Menu width={272} trigger={(o, t) => <Button onClick={t} title="Shapes and samples" className={cx(o && '!border-line2', phone && '!px-3')}><Shapes size={16} /><span className={phone ? 'sr-only' : 'max-[1023px]:sr-only'}>Shapes</span></Button>}>
          {(close) => (
            <>
              <div className="grid grid-cols-4 gap-1 p-1"><Basics after={close} /></div>
              <span className="mx-1 my-1 block h-px bg-line" />
              {SAMPLES.map((s) => <MenuItem key={s.id} note={s.note} onClick={() => { close(); void addSample(s.id); }}>{s.name}</MenuItem>)}
              <span className="mx-1 my-1 block h-px bg-line" />
              <p className="px-2.5 pb-0.5 pt-1 text-[13px] text-faint">Tune your printer</p>
              <MenuItem note="Finds the best heat for a filament" onClick={() => { close(); void addTest('temp'); }}>Temperature tower</MenuItem>
              <MenuItem note="Finds how much plastic to push" onClick={() => { close(); void addTest('flow'); }}>Flow tiles</MenuItem>
              <MenuItem note="Gets rid of strings and hairs" onClick={() => { close(); void addTest('retract'); }}>Retraction test</MenuItem>
            </>
          )}
        </Menu>
        {!phone && <Menu width={256} trigger={(o, t) => <Button onClick={t} className={o ? '!border-line2' : ''} title="Save the shapes on the plate"><Save size={16} /><span className="max-[1023px]:sr-only">Save</span></Button>}>{(close) => <SaveItems close={close} />}</Menu>}
        <Button disabled={!full || busy} onClick={() => void exportModel('stl', 'plate')} title="Save everything on the plate as one STL" className={phone ? '!px-2.5' : ''}>{!phone && <Download size={16} />}{phone ? 'STL' : <><span className="max-[1023px]:sr-only">Export </span>STL</>}</Button>
        {!phone && <BackForward words={window.innerWidth >= 1180} />}
      </div>
      <span className="flex-1" />
      {!phone && <Segmented className="w-[196px] max-[900px]:w-[138px] max-[900px]:[&_button]:px-1" value={mode} onChange={(m) => switchMode(m)} options={[['prepare', 'Prepare'], ['preview', 'Preview', result ? undefined : 'Slice first to see toolpaths']]} />}
      <span className="flex-1" />
      {!phone && <button type="button" aria-label="Search" title="Search tools, settings, printers (/)" aria-pressed={finding} onClick={() => set({ finding: !finding })} className={cx('flex h-8 shrink-0 items-center gap-2 rounded-md border px-2.5 pointer-coarse:h-11', finding ? 'border-cyan text-cyan' : 'border-line2 text-ink hover:border-cyan hover:text-cyan')}><Search size={17} /><span className="max-[1179px]:sr-only">Search</span></button>}
      <button type="button" title={`${printer.name}. Click to change the printer.`} onClick={() => set({ sidebar: true, tab: 'printer' })} className="hidden h-8 min-w-0 max-w-[260px] shrink truncate rounded-md px-2 text-dim hover:bg-raise hover:text-ink min-[1320px]:block">{printer.name}</button>
      {!phone && (
        <Menu align="right" width={232} trigger={(o, t) => <span className="relative"><IconButton icon={<CircleHelp size={18} />} label="Help" on={o} onClick={t} />{fresh && <span aria-hidden className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-cyan" />}</span>}>
          {(close) => (
            <>
              <MenuItem icon={<BookOpen size={15} />} note="Short how-tos with pictures" onClick={() => { close(); window.open(HELP, '_blank', 'noopener'); }}>How to use it</MenuItem>
              <MenuItem icon={<Sparkles size={15} />} note={`Version ${VERSION}`} onClick={() => { close(); seeNews(); }}>{fresh ? <span className="flex items-center gap-2">What's new<span className="size-2 rounded-full bg-cyan" /></span> : "What's new"}</MenuItem>
              <MenuItem icon={<MessageSquareWarning size={15} />} note="Write to support" onClick={() => { close(); set({ reporting: '' }); }}>Report a problem</MenuItem>
              <MenuItem icon={<Info size={15} />} onClick={() => { close(); about(); }}>About ApexSlice</MenuItem>
            </>
          )}
        </Menu>
      )}
      {/* Supplied by claude.ai when hosted there; plain unknown elements anywhere else. */}
      {(phone ? ['claude-comment', 'claude-share'] : ['claude-people', 'claude-comment', 'claude-share']).map((t) => createElement(t, { key: t, class: 'shrink-0', style: { '--claude-color': '#a6a6b2', '--claude-background': 'transparent', '--claude-height': phone ? '36px' : '32px', '--claude-radius': '6px', '--claude-font-family': 'Barlow, sans-serif' } }))}
      {phone && <BackForward />}
      {phone && <IconButton icon={<Search size={20} />} label="Search" on={finding} onClick={() => set({ finding: !finding, sidebar: false })} />}
      {phone ? <IconButton icon={<SlidersHorizontal size={19} />} label="Settings" on={sidebar} onClick={() => set({ sidebar: !sidebar })} />
        : !sidebar && <Button onClick={() => set({ sidebar: true })}><PanelRightOpen size={16} /><span className="max-[1023px]:sr-only">Settings</span></Button>}
    </header>
  );
}
const Basics = ({ after }: { after?: () => void }) => <>{BASICS.map(([k, l]) => <Button key={k} className="!px-0 text-[13px]" onClick={() => { after?.(); addBasic(k); }}>{l}</Button>)}</>;
function switchMode(m: 'prepare' | 'preview'): void {
  if (m === 'preview' && !get().result) { slice(); return; }
  set({ mode: m, playing: false });
}

/* ------------------------------------------------------------------ */
/* Viewport and overlays                                                */
/* ------------------------------------------------------------------ */

function Viewport({ stage, phone }: { stage: React.RefObject<Stage | null>; phone: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [fail, setFail] = useState(false), [again, setAgain] = useState(0);
  const mode = useApp((s) => s.mode), any = useApp((s) => s.objects.length > 0);
  useEffect(() => {
    try { stage.current = new Stage(host.current!); if (again) stage.current.spare(); } catch (e) { console.error(e); setFail(true); }
    let wait = 0;
    if (stage.current) stage.current.onGone = () => {
      toast('The 3D view ran out of graphics memory. Bringing it back…', 'warn', 5000);
      clearTimeout(wait); wait = window.setTimeout(() => { if (stage.current?.gone) setAgain((n) => n + 1); }, 1500); // it did not come back by itself: start a new view
    };
    if (import.meta.env.DEV || location.hash === '#debug') Object.assign(window, { apex: { stage: stage.current, get, set, ...testing(stage.current) } });
    return () => { clearTimeout(wait); stage.current?.dispose(); stage.current = null; };
  }, [stage, again]);
  useEffect(() => {
    if (!any) stage.current?.setPadding(0, 0, 0, 40);
    else if (phone) { // keep the part above whatever is stacked at the bottom
      const f = (): void => stage.current?.setPadding(8, mode === 'preview' ? 88 : 8, mode === 'preview' ? 84 : 8, 12 + [...document.querySelectorAll<HTMLElement>('[data-dock]')].reduce((a, e) => a + e.offsetHeight + 12, 0));
      const o = new ResizeObserver(f);
      document.querySelectorAll('[data-dock]').forEach((e) => o.observe(e));
      f();
      return () => o.disconnect();
    } else stage.current?.setPadding(mode === 'preview' ? 276 : 200, mode === 'preview' ? 100 : 20, 12, 84);
  }, [mode, phone, any, stage, again]);
  const n = useApp((s) => s.objects.length), had = useRef(0);
  useEffect(() => { if (n && !had.current) stage.current?.home(true, true); had.current = n; }, [n, stage]);
  return (
    <div ref={host} className="absolute inset-0">
      {fail && <p role="alert" className="absolute inset-x-0 top-1/2 z-20 mx-auto w-[min(400px,calc(100%-32px))] -translate-y-1/2 rounded-lg border border-line2 bg-raise p-5 text-center leading-snug">The 3D view cannot start here, because this browser has 3D graphics (WebGL 2) turned off. Turn on hardware acceleration in its settings, or open ApexSlice in another browser.</p>}
    </div>
  );
}

/** Helpers for automated tests, only reachable with #debug in the address. */
const testing = (v: Stage | null) => ({
  /** open raised text: distance of its corners from the bodies below, along the line of sight and to the nearest point */
  geos,
  volumes: () => get().objects.map((o) => o.parts.map((q) => geos.get(q.geo)!.volume * Math.abs(o.scale[0] * o.scale[1] * o.scale[2]))),
  save3mf: () => exportModel('3mf', 'plate'),
  /** mm² marked for and against supports */
  markArea: () => { const a = [0, 0, 0, 0, 0]; for (const o of get().objects) for (const q of o.parts) if (q.sup) { const m = marksOf(q.sup), P = m.positions; m.kinds.forEach((k, t) => { const i = t * 9, u = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]], v = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]]; a[k] += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; }); } return a.slice(1); },
  /** a small change of shape, as any modelling tool makes it */
  reshape: () => { const o = get().objects[0], p = o.parts[0], b = bodyOf(o, p); commitPart(o.id, p.id, { positions: b.positions.slice(), paint: b.paint }); },
  textFit: () => {
    const t = get().text, o = get().objects.find((q) => q.id === t?.obj), own = o?.parts.find((q) => q.text === t?.c.id);
    if (!t || !o || !own) return null;
    const P = geos.get(own.geo)!.positions, hosts = o.parts.filter((q) => !q.text).map((q) => tree(geos.get(q.geo)!)), near = (x: number, y: number, z: number): number => Math.min(...hosts.map((b) => b.closestPointToPoint(new THREE.Vector3(x, y, z))!.distance)), d: number[] = [], sunk: number[] = [];
    for (let i = 0; i < P.length; i += 9) { const m = [0, 1, 2].map((k) => (P[i + k] + P[i + 3 + k] + P[i + 6 + k]) / 3), a = new THREE.Vector3(P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]).cross(new THREE.Vector3(P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2])).normalize(), n = a.dot(new THREE.Vector3(t.c.localMatrix[8], t.c.localMatrix[9], t.c.localMatrix[10])); if (n > 0.2) d.push(near(m[0], m[1], m[2])); else if (n < -0.2) { const r = new THREE.Raycaster(new THREE.Vector3(...m).addScaledVector(new THREE.Vector3(t.c.localMatrix[8], t.c.localMatrix[9], t.c.localMatrix[10]), 500), new THREE.Vector3(-t.c.localMatrix[8], -t.c.localMatrix[9], -t.c.localMatrix[10])), h = Math.min(...hosts.map((b) => b.raycastFirst(r.ray, THREE.DoubleSide)?.distance ?? Infinity)); sunk.push(500 - h); } }
    d.sort((a, b) => a - b); sunk.sort((a, b) => a - b);
    const at = (l: number[], q: number): number => +l[Math.min(l.length - 1, Math.floor(l.length * q))].toFixed(3);
    return { tris: P.length / 9, depth: t.c.depth, out: [0, 0.05, 0.5, 0.95, 1].map((q) => at(d, q)), sunk: [0, 0.01, 0.5, 1].map((q) => at(sunk, q)), gap: Math.max(0, -at(sunk, 0)), closed: isClosed(P) };
  },
  volume: (geo: string) => geos.get(geo)!.volume,
  pbox: (o: string, q: string) => { const x = get().objects.find((k) => k.id === o)!, b = boxOfPart(x, x.parts.find((k) => k.id === q)!); return [...b.min.toArray(), ...b.max.toArray()]; },
  meshes: () => [...geos.values()].map((g) => [g.tris, !!g.geometry.boundsTree, !!g.geometry.getAttribute('normal')]),
  box: (i: number) => { const b = boxOfObject(get().objects[i]); return b.getSize(new THREE.Vector3()).toArray(); },
  screen: (x: number, y: number, z: number) => { const p = new THREE.Vector3(x, y, z).project(v!.cam), r = v!.canvas.getBoundingClientRect(); return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height]; },
});

function Overlays({ phone, stage, open }: { phone: boolean; stage: React.RefObject<Stage | null>; open: () => void }) {
  const mode = useApp((s) => s.mode), any = useApp((s) => s.objects.length > 0), code = useApp((s) => s.showCode), result = useApp((s) => s.result);
  const preview = mode === 'preview' && !!result, typing = useApp((s) => !!s.text), layers = useApp((s) => s.tool === 'layers');
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
      <div className="flex min-h-0 flex-1 gap-3 [&>*]:min-h-0">
        {!preview && any && (
          <div className="flex min-h-0 min-w-0 gap-2">
            {!phone && <div className="relative z-10 h-full"><ToolRail /></div>}
            <SideMenu phone={phone} />
          </div>
        )}
        {preview && !phone && <div className="flex min-h-0 flex-col gap-3"><Telemetry />{code && <div className="w-[420px] shrink-0"><CodeLines /></div>}</div>}
        {preview && phone && <div className="min-w-0 flex-1"><Telemetry phone />{code && <div className="mt-2"><CodeLines rows={5} /></div>}</div>}
        {!(preview && phone) && <span className="flex-1" />}
        {!(preview && phone) && <div className="flex min-h-0 flex-col items-end gap-2"><ViewCube stage={stage} />{!preview && any && layers && <LayerBar />}</div>}
        {preview && <div className="flex min-h-0 flex-col gap-2"><div className="min-h-0 flex-1"><LayerRuler /></div><div className="pointer-events-auto rounded-md bg-panel"><Stops /></div></div>}
      </div>
      {!any && mode === 'prepare' && <Empty open={open} />}
      {phone && !preview && any && <PhoneTools />}
      <div data-dock className={cx('flex shrink-0 flex-col gap-2', phone && typing && 'hidden')}><PlateRow /><BottomBar phone={phone} /></div>
    </div>
  );
}

/** The menu at the left. It slides in when something is clicked, and its arrow slides it back into the edge. */
function SideMenu({ phone }: { phone: boolean }) {
  const menu = useApp((s) => s.menu), side = useApp((s) => s.side), tool = useApp((s) => s.tool), typing = useApp((s) => !!s.text), was = useRef(tool);
  useEffect(() => { if (tool !== was.current && tool !== 'move' && !phone) set({ menu: true }); was.current = tool; }, [tool, phone]); // a tool's settings are in here
  return (
    <div data-menu={menu ? 'open' : 'closed'} className={cx('relative flex min-h-0 w-[248px] max-w-[64vw] shrink-0 flex-col transition-[translate] duration-250 ease-out', phone && typing && 'hidden')} style={{ translate: menu ? 'none' : phone ? 'calc(-100% - 13px)' : 'calc(-100% - 9px)' }}>
      <div inert={!menu} className={cx('flex min-h-0 flex-1 flex-col justify-between gap-2 transition-[opacity,visibility] duration-250', !menu && 'invisible opacity-0')}>
        {phone ? side === 'plate' ? <PlatePanel phone /> : <ToolPanel phone /> : <><ToolPanel /><PlatePanel /></>}
      </div>
      <button type="button" aria-expanded={menu} aria-label={menu ? 'Hide the menu' : 'Show the menu'} title={menu ? 'Hide the menu' : 'Show the menu'} onClick={() => set({ menu: !menu })}
        className="card see pointer-events-auto absolute left-full top-3 -ml-px grid h-14 w-7 place-items-center !rounded-l-none text-ink hover:text-cyan pointer-coarse:h-16 pointer-coarse:w-9">
        {menu ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
      </button>
    </div>
  );
}
function PhoneTools() {
  const typing = useApp((s) => !!s.text), menu = useApp((s) => s.menu), side = useApp((s) => s.side); // the text bar needs the space, and so does the keyboard
  const show = (k: 'tool' | 'plate', again = true): void => set({ side: k, menu: !(again && menu && side === k) });
  return (
    <div data-dock className={cx(typing && 'hidden')}>
      <ToolRail row onTool={(_, again) => show('tool', again)}
        extra={<IconButton icon={<Layers2 size={18} />} label="Objects and filaments" on={menu && side === 'plate'} onClick={() => show('plate')} />} />
    </div>
  );
}

function Empty({ open }: { open: () => void }) {
  return (
    <div className="absolute inset-0 grid place-items-center p-4 pb-24">
      <div className="card pointer-events-auto w-full max-w-[400px] p-5">
        <h2 className="text-[20px] font-semibold leading-tight">{matchMedia('(pointer: coarse)').matches ? 'Add a model' : 'Drop a model on the plate'}</h2>
        <p className="mt-1 text-dim">STL, 3MF, STEP or OBJ. Nothing leaves this device.</p>
        <Button tone="cyan" className="mt-4 w-full" onClick={open}><FolderOpen size={16} />Open a file</Button>
        <p className="mb-1.5 mt-4 text-dim">Or start from a simple shape</p>
        <div className="grid grid-cols-4 gap-1.5"><Basics /></div>
        <p className="mb-1.5 mt-4 text-dim">Or load a sample</p>
        <div className="grid grid-cols-2 gap-1.5">{SAMPLES.map((s) => <Button key={s.id} className={s.id === 'cube' ? 'col-span-2' : ''} onClick={() => void addSample(s.id)}>{s.name}</Button>)}</div>
      </div>
    </div>
  );
}

function BottomBar({ phone }: { phone: boolean }) {
  const s = useApp();
  const preview = s.mode === 'preview' && !!s.result;
  if (s.job) return (
    <div className="card pointer-events-auto flex shrink-0 items-center gap-3 p-2 pl-3">
      <Loader2 size={18} className="shrink-0 animate-spin text-orange" />
      <div className="min-w-0 flex-1">
        <div className="flex justify-between gap-2"><span className="truncate">{s.job.stage}</span><span className="text-dim">{Math.round(s.job.f * 100)} %</span></div>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.job.f * 100)} aria-label="Slicing" className="mt-1 h-1.5 overflow-hidden rounded-full bg-raise"><div className="h-full rounded-full bg-orange transition-[width] duration-100" style={{ width: `${Math.max(2, s.job.f * 100)}%` }} /></div>
      </div>
      <Button onClick={cancelSlice}><X size={15} />Cancel</Button>
    </div>
  );
  const main = !preview || s.stale
    ? <Button tone="orange" disabled={!s.objects.length || !!s.busy} onClick={slice} className="!h-10 !px-5 text-[16px] pointer-coarse:!h-12">{preview ? 'Slice again' : 'Slice plate'}</Button> : null;
  const away = s.result?.printer.handoff ?? '', hand = preview && !s.stale && away;
  const send = preview && !s.stale && !away ? <Button onClick={openSend} title="Send it to a printer on your network" className={cx('!h-10 pointer-coarse:!h-12', phone ? '!px-3' : '!px-4 text-[16px]')}><Plane size={17} />{phone ? 'Send' : 'Send to printer'}</Button> : null;
  const save = hand ? <Button tone="cyan" onClick={() => void exportModel('3mf', 'plate')} title={`The ${s.result!.printer.name} needs G-code made by ${away}. Save the project and open it there.`} className="!h-10 !px-4 text-[16px] pointer-coarse:!h-12"><Download size={17} />{phone ? `For ${away}` : `Save for ${away}`}</Button> : preview && !s.stale ? <Button tone="cyan" onClick={() => void exportGcode()} title={gcodeName()} className="!h-10 !px-4 text-[16px] pointer-coarse:!h-12"><Download size={17} />{phone ? 'G-code' : 'Export G-code'}</Button> : null;
  if (preview) return (
    <div className="card pointer-events-auto shrink-0 p-2">
      <div className="flex items-center gap-2"><Timeline />{!phone && (main ?? <>{send}{save}</>)}</div>
      <div className={cx('flex items-center gap-2 px-2 pt-1', phone && 'pt-2')}><div className="min-w-0 flex-1"><MoveReadout /></div></div>
      {phone && <div className="mt-2 flex gap-2"><Button className={cx('!h-12 flex-1', !main && 'whitespace-nowrap !px-2')} onClick={() => switchMode('prepare')}>Back to plate</Button>{!main && send}<span className="flex flex-1 [&>button]:w-full">{main ?? save}</span></div>}
    </div>
  );
  return (
    <div className="card pointer-events-auto flex shrink-0 items-center gap-3 p-2 pl-3">
      {s.busy ? <span className="flex h-10 items-center gap-2.5" role="status"><Loader2 size={18} className="animate-spin text-cyan" />{s.busy}</span> : <Summary />}
      <span className="flex-1" />
      {s.result && !s.stale && <Button onClick={() => switchMode('preview')} className="pointer-coarse:!h-12">Preview</Button>}
      {main}
    </div>
  );
}
/** One line that says what Slice will do. */
function Summary() {
  const p = useApp((s) => s.process), f = useApp((s) => s.filaments), objects = useApp((s) => s.objects), stops = useApp((s) => s.events.length), drawn = useApp((s) => !!s.heights);
  const used = [...new Set(objects.flatMap((o) => shownParts(o).map((q) => Math.min(q.slot, f.length - 1))))].sort();
  const painted = objects.some((o) => o.parts.some((q) => !q.hidden && q.sup?.mark.includes(1))), own = p.vase ? 0 : objects.reduce((a, o) => a + (o.own ? 1 : 0) + o.parts.filter((q) => q.own).length, 0);
  return (
    <button type="button" onClick={() => set({ sidebar: true, tab: 'process' })} className="min-w-0 text-left">
      <span className="block truncate font-medium">{p.adaptive || drawn ? `${p.layerMin} to ${p.layerMax}` : p.layerHeight} mm layers, {p.vase ? 'vase mode' : `${p.infillDensity} % ${p.infillPattern}`}</span>
      <span className="block truncate text-[13px] text-faint">{p.vase ? 1 : p.wallCount} {p.vase || p.wallCount === 1 ? 'wall' : 'walls'}, {p.support && !p.vase ? `${p.supportType} supports` : painted ? 'painted supports' : 'no supports'}{own ? `, ${own} with own settings` : ''}{used.length ? `, ${used.map((i) => f[i]?.material).filter((v, i, a) => a.indexOf(v) === i).join(' + ')}` : ''}{stops ? `, ${stops} stop${stops > 1 ? 's' : ''}` : ''}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* View cube                                                            */
/* ------------------------------------------------------------------ */

const AXES = [
  { v: [1, 0, 0], c: '#ff5a67', l: 'X', view: 'right' }, { v: [0, 1, 0], c: '#39ff88', l: 'Y', view: 'back' }, { v: [0, 0, 1], c: '#6db8ff', l: 'Z', view: 'top' },
  { v: [-1, 0, 0], c: '#ff5a67', l: '', view: 'left' }, { v: [0, -1, 0], c: '#39ff88', l: '', view: 'front' }, { v: [0, 0, -1], c: '#6db8ff', l: '', view: 'bottom' },
] as const;
function ViewCube({ stage }: { stage: React.RefObject<Stage | null> }) {
  const [q, setQ] = useState(() => new THREE.Quaternion(0.45, 0.2, 0.3, 0.8));
  useEffect(() => {
    let raf = 0;
    const s = stage.current;
    if (!s) return;
    setQ(s.quaternion.clone());
    s.onCamera = (n) => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setQ(n.clone()); }); };
    return () => { cancelAnimationFrame(raf); s.onCamera = null; };
  }, [stage]);
  const inv = q.clone().invert();
  const pts = AXES.map((a) => { const p = new THREE.Vector3(...a.v).applyQuaternion(inv); return { ...a, x: 40 + p.x * 28, y: 40 - p.y * 28, z: p.z }; }).sort((a, b) => a.z - b.z);
  return (
    <div className="pointer-events-auto flex h-fit flex-col items-center">
      <svg width="80" height="80" viewBox="0 0 80 80" role="group" aria-label="View direction">
        <circle cx="40" cy="40" r="39.5" fill="#141416" opacity="0.6" />
        {pts.map((p) => (
          <g key={p.view} role="button" tabIndex={0} aria-label={`${p.view} view`} className="cursor-pointer" onClick={() => stage.current?.view(p.view)} onKeyDown={(e) => { if (e.key === 'Enter') stage.current?.view(p.view); }} opacity={0.55 + 0.45 * ((p.z + 1) / 2)}>
            <title>{p.view[0].toUpperCase() + p.view.slice(1)} view</title>
            {p.l && <line x1="40" y1="40" x2={p.x} y2={p.y} stroke={p.c} strokeWidth="2" />}
            <circle cx={p.x} cy={p.y} r={p.l ? 8 : 5.5} fill={p.l ? p.c : '#19191c'} stroke={p.c} strokeWidth="1.5" />
            {p.l && <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="#141416">{p.l}</text>}
          </g>
        ))}
      </svg>
      <IconButton size="sm" icon={<Home size={15} />} label="Fit view (0)" onClick={() => stage.current?.home()} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toasts and shortcuts                                                 */
/* ------------------------------------------------------------------ */

function Toasts({ phone }: { phone: boolean }) {
  const list = useApp((s) => s.toasts);
  return (
    <div className={cx('pointer-events-none absolute left-1/2 z-50 flex w-[min(440px,calc(100%-24px))] -translate-x-1/2 flex-col gap-2', phone ? 'top-3' : 'bottom-28')} role="status">
      {list.map((t) => (
        <div key={t.id} className="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-line2 bg-raise px-3 py-2.5 shadow-xl shadow-black/50">
          <span aria-hidden className="mt-[5px] size-2 shrink-0 rounded-full" style={{ background: { info: '#22e6ff', good: '#39ff88', warn: '#ffd257', bad: '#ff5a67' }[t.kind] }} />
          <p className="min-w-0 flex-1 leading-snug">{t.text}{t.kind === 'bad' && <button type="button" onClick={() => set((s) => ({ reporting: t.text, toasts: s.toasts.filter((x) => x.id !== t.id) }))} className="mt-1 block text-[13px] text-dim underline underline-offset-2 hover:text-ink pointer-coarse:py-1.5">Report this</button>}</p>
          <button type="button" aria-label="Dismiss" onClick={() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }))} className="text-faint hover:text-ink"><X size={15} /></button>
        </div>
      ))}
    </div>
  );
}

function useShortcuts(stage: React.RefObject<Stage | null>): void {
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
      const s = get(), k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      const run = (f: () => void): void => { e.preventDefault(); f(); };
      if (mod) {
        if (k === 'z') run(e.shiftKey ? redo : undo); else if (k === 'y') run(redo);
        else if (k === 'd') run(() => cloneSelected()); else if (k === 'a') run(() => set({ selected: s.objects.map((o) => o.id), part: null }));
        else if (k === 'k' || k === 'f') run(() => set({ finding: true }));
        else if (k === 's' && s.result) run(() => void exportGcode()); else if (k === 'r') return;
        return;
      }
      if (k === '/') return run(() => set({ finding: true }));
      if (k === '0' || k === 'home') return run(() => stage.current?.home());
      if (k === '7') return run(() => stage.current?.view('top'));
      if (k === '1') return run(() => stage.current?.view('front'));
      if (k === '3') return run(() => stage.current?.view('right'));
      if (k === 'tab' && t === document.body) return run(() => switchMode(s.mode === 'prepare' ? 'preview' : 'prepare'));
      if (s.mode === 'preview' && s.result) {
        const step = e.shiftKey ? 10 : 1;
        if (k === 'arrowup') return run(() => setLayers(s.lo, s.hi + step));
        if (k === 'arrowdown') return run(() => setLayers(Math.min(s.lo, Math.max(0, s.hi - step)), s.hi - step));
        if (k === 'arrowright') return run(() => setCursor(Math.ceil(s.cursor) + step));
        if (k === 'arrowleft') return run(() => setCursor(Math.ceil(s.cursor) - step));
        if (k === ' ' && t.tagName !== 'BUTTON') return run(() => set({ playing: !s.playing }));
        if (k === 'escape') return run(() => switchMode('prepare'));
        return;
      }
      if (k === 'delete' || k === 'backspace') return run(s.text ? () => void removeText() : removeSelected);
      if (k === 'escape') return run(s.text ? undo : pickedPart(s) ? () => set({ part: null }) : () => set({ selected: [], tool: 'move', menu: false }));
      if (k === 'a') return run(autoArrange);
      if (s.tool === 'paint' && (k === '[' || k === ']')) return run(() => set({ brush: { ...s.brush, kind: 'brush', radius: Math.round(Math.max(0.5, Math.min(50, s.brush.radius * (k === ']' ? 1.25 : 0.8))) * 2) / 2 || 0.5 } }));
      if (s.tool === 'smooth' && (k === '[' || k === ']')) return run(() => set({ smooth: { ...s.smooth, size: Math.max(0.5, Math.min(40, Math.round(brushSize(s) * (k === ']' ? 1.25 : 0.8) * 2 + (k === ']' ? 0.3 : -0.3)) / 2)) } }));
      const tool = ({ m: 'move', r: 'rotate', s: 'scale', f: 'flat', p: 'paint', e: 'face', l: 'stretch', c: 'cut', t: 'detail', b: 'edge', x: 'text', h: 'hollow', d: 'measure', g: 'smooth', v: 'layers' } as const)[k as 'm'];
      if (tool) run(() => set({ tool, selected: s.selected.length || !s.objects.length ? s.selected : [s.objects[0].id] }));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [stage]);
}
