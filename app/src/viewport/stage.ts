/**
 * stage.ts: the three.js side of the app. Plain class, no React inside. It subscribes to
 * the store, keeps the scene in step, and draws only when something changed.
 * World space is bed space: millimetres, Z up, origin at the front-left corner.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { layFlat } from '../app/actions';
import { geos, tree } from '../app/geometry';
import { inTurn } from '../app/model';
import { keepSkin, pruneSkins, Skin, skinOf } from '../app/paint';
import { HollowTool } from './hollowtool';
import { MeasureTool } from './measuretool';
import { SmoothTool } from './smoothtool';
import { LayerTool } from './layertool';
import { LAYER_FRAGMENT, LAYER_VERTEX, layerView } from './layerview';
import { marksOf, pickMarks, supSkin } from '../app/marks';
import type { Marks } from '../engine/regions';
import { hooks } from '../app/slicer';
import { fullOf, marking, boxOfObject, dropped, edit, get, globalMove, isOutside, matrixOf, pickedPart, SceneObject, ScenePart, set, shownParts, State, useApp } from '../app/store';
import { boxOfPart, transformPart } from '../app/parts';
import { buildBed, buildNozzle, disposeTree } from './bed';
import { DetailTool } from './detailtool';
import { EdgeTool } from './edgetool';
import { FaceTool, PartMesh, spotOf, Tool3D, View } from './facetool';
import { targetAt } from '../hooks/useTextSelection';
import { lettersAt, lettersSoon, lettersWait, type Target } from '../app/text';
import { facetMesh, hullFacets } from './flat';
import { PlaneTool } from './planetool';
import { TextTool } from './texttool';
import { rgb, Toolpaths } from './toolpaths';

const phoneLike = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
/** Default viewing direction: front left, looking down a little. */
const HOME = new THREE.Vector3(-0.42, -1, 0.62);

/** Colours of painted marks: support, no support, seam, no seam. */
const FILM: Record<number, [number, number, number]> = { 1: [10, 200, 70], 2: [255, 32, 60], 3: [60, 120, 255], 4: [255, 140, 20] };

export class Stage implements View {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(36, 1, 1, 6000);
  private orbit: OrbitControls;
  readonly gizmo: TransformControls;
  readonly pivot = new THREE.Object3D();
  readonly layer = new THREE.Group();
  /** modelling tools by name; the store's `tool` decides which one is active */
  private shapers: Partial<Record<State['tool'], Tool3D>> = {};
  private tool: Tool3D | null = null;
  private text!: TextTool;
  private note = document.createElement('div');
  private bed = new THREE.Group();
  private models = new THREE.Group();
  private meshes = new Map<string, { node: THREE.Group; parts: Map<string, PartMesh>; obj: SceneObject }>();
  private brackets = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x22e6ff }));
  private flats = new THREE.Group();
  private flatHover: THREE.Mesh | null = null;
  private paths = new Toolpaths();
  private nozzle = buildNozzle();
  private key = new THREE.DirectionalLight(0xffffff, 2.1);
  private rig = new THREE.Group();
  private brushRing = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.8 }));
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;
  private stop: () => void;
  private fly: { from: THREE.Vector3; to: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; s: number } | null = null;
  private lastTick = 0;
  /** the graphics were taken away and are not back yet */
  gone = false;
  onGone: (() => void) | null = null;
  /** No shadows, no extra sharpness: about half the graphics memory. */
  spare(): void { this.renderer.setPixelRatio(1); this.renderer.shadowMap.enabled = false; this.key.castShadow = false; this.resize(); }
  onCamera: ((q: THREE.Quaternion) => void) | null = null;
  /** share of the canvas hidden behind panels, px */
  private pad = { l: 0, r: 0, t: 0, b: 0 };

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.canvas = this.renderer.domElement;
    this.canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', '3D view of the build plate');
    host.append(this.canvas);
    // Phones send a made-up mouse press and click after every tap; those must not hit the bar that just opened.
    this.canvas.addEventListener('touchend', (e) => { if (get().text && e.cancelable) e.preventDefault(); }, { passive: false });
    this.canvas.addEventListener('mousedown', (e) => { if (get().text) e.preventDefault(); }); // or the tap that opens a text would take the focus, and a phone's keyboard, away again
    // A phone short of memory takes the graphics away. Ask for them back, and get by with less from then on.
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gone = true; this.onGone?.(); });
    this.canvas.addEventListener('webglcontextrestored', () => { this.gone = false; this.spare(); this.invalidate(); });
    this.scene.background = new THREE.Color(0x141416);
    this.cam.up.set(0, 0, 1);

    // Our pointer handlers must run before OrbitControls sees the event.
    this.canvas.addEventListener('pointerdown', this.down);
    this.canvas.addEventListener('pointermove', this.move);
    this.canvas.addEventListener('pointerup', this.up);
    this.canvas.addEventListener('pointercancel', this.up);
    this.canvas.addEventListener('pointerleave', () => { this.brushRing.visible = false; if (!this.shaping) this.tool?.hover(-1e5, -1e5); this.invalidate(); });

    this.orbit = new OrbitControls(this.cam, this.canvas);
    this.orbit.enableDamping = true; this.orbit.dampingFactor = 0.14; this.orbit.screenSpacePanning = true; this.orbit.zoomToCursor = true;
    this.orbit.minDistance = 6; this.orbit.maxDistance = 2500; this.orbit.maxPolarAngle = Math.PI * 0.98;
    this.orbit.addEventListener('change', () => { this.invalidate(); this.onCamera?.(this.cam.quaternion); });
    this.orbit.addEventListener('start', () => { this.fly = null; });

    this.gizmo = new TransformControls(this.cam, this.canvas);
    this.gizmo.setSize(matchMedia('(pointer: coarse)').matches ? 1.15 : 0.85);
    this.gizmo.setColors(0xff5a67, 0x39ff88, 0x4aa8ff, 0x22e6ff);
    // No free-floating middle handle: it moved the print up and down with the view, which nobody meant to do.
    { const g = (this.gizmo as unknown as { _gizmo: { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> } })._gizmo; for (const q of [g.gizmo.translate, g.picker.translate]) for (const c of q.children.filter((k) => k.name === 'XYZ')) q.remove(c); }
    this.gizmo.addEventListener('change', () => this.invalidate());
    this.gizmo.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; if (e.value) this.beginGizmo(); else this.endGizmo(); });
    this.gizmo.addEventListener('objectChange', () => this.applyGizmo());

    this.scene.add(new THREE.HemisphereLight(0xe6ecff, 0x26262c, 1.15), this.key, this.key.target, this.rig, this.bed, this.models, this.brackets, this.flats, this.paths.group, this.nozzle, this.pivot, this.layer, this.gizmo.getHelper(), this.brushRing);
    const fill = new THREE.DirectionalLight(0xbfe8ff, 0.7);
    fill.position.set(1, 0.4, 1); this.rig.add(fill);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048); this.key.shadow.bias = -0.0006; this.key.shadow.normalBias = 0.4;
    this.brackets.frustumCulled = false; this.nozzle.visible = false; this.brushRing.visible = false; this.brushRing.renderOrder = 6;

    this.note.className = 'pointer-events-none absolute left-0 top-0 z-10 hidden whitespace-nowrap rounded-md border border-line2 bg-panel px-2 py-1 font-medium shadow-lg shadow-black/50';
    host.append(this.note);
    const face = new FaceTool(this), stretch = new PlaneTool(this, 'stretch'), cut = new PlaneTool(this, 'cut'), detail = new DetailTool(this), edge = new EdgeTool(this), text = new TextTool(this), hollow = new HollowTool(this);
    this.shapers = { face, edge, stretch, cut, detail, text, hollow, measure: new MeasureTool(this), smooth: new SmoothTool(this), layers: new LayerTool(this) };
    this.text = text;
    hooks.text = (v) => text.apply(v);
    hooks.letters = (o, p) => this.spotOn(o, p);
    hooks.rewrite = (q) => { text.rewrite(q, get().tool !== 'text'); };
    hooks.edge = (v) => inTurn(() => edge.apply(v));
    hooks.detail = (v) => inTurn(() => detail.apply(v));
    hooks.face = (v) => inTurn(() => face.apply(v));
    hooks.plane = (v) => inTurn(() => (get().tool === 'cut' ? cut : stretch).apply(v));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.syncBed(get());
    this.sync(get(), null);
    this.stop = useApp.subscribe((s, p) => this.sync(s, p));
    hooks.thumbnail = (w, h) => this.thumbnail(w, h);
    hooks.fit = () => this.look(HOME, false, true);
    this.home(true);
    const loop = (t: number): void => { this.raf = requestAnimationFrame(loop); this.tick(t); };
    this.raf = requestAnimationFrame(loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf); this.stop(); this.ro.disconnect(); this.orbit.dispose(); this.gizmo.dispose(); this.paths.dispose(); disposeTree(this.bed);
    this.renderer.dispose(); this.canvas.remove();
    delete hooks.thumbnail; delete hooks.fit; delete hooks.face; delete hooks.plane; delete hooks.detail; delete hooks.edge; delete hooks.text; delete hooks.letters; delete hooks.rewrite;
    this.note.remove(); this.text.dispose();
  }
  invalidate(): void { this.dirty = true; }
  bring(at: THREE.Vector3, y0: number, y1: number): void {
    const w = this.host.clientWidth, h = this.host.clientHeight, p = at.clone().project(this.cam), x = ((p.x + 1) / 2) * w, y = ((1 - p.y) / 2) * h, my = Math.min(30, (y1 - y0) / 3), mx = w * 0.2;
    const dx = x < mx || x > w - mx ? x - w / 2 : 0, dy = y < y0 + my || y > y1 - my ? y - (y0 + y1) / 2 : 0;
    if (!dx && !dy) return;
    const k = this.pixel(at), by = new THREE.Vector3(dx * k, -dy * k, 0).applyQuaternion(this.cam.quaternion);
    this.fly = { from: this.cam.position.clone(), to: this.cam.position.clone().add(by), t0: this.orbit.target.clone(), t1: this.orbit.target.clone().add(by), s: 0 };
    this.invalidate();
  }
  /** part of the canvas not covered by panels, px */
  clear(): { l: number; r: number; t: number; b: number; w: number; h: number } { return { ...this.pad, w: this.host.clientWidth, h: this.host.clientHeight }; }
  meshOf(object: string, part: string): PartMesh | null { return this.meshes.get(object)?.parts.get(part) ?? null; }
  rayAt(x: number, y: number): THREE.Ray { this.aim(x, y); return this.ray.ray.clone(); }
  pixel(at: THREE.Vector3): number { return (2 * this.cam.position.distanceTo(at) * Math.tan(THREE.MathUtils.degToRad(this.cam.fov) / 2)) / Math.max(1, this.host.clientHeight); }
  label(text: string | null, at?: THREE.Vector3): void {
    this.note.classList.toggle('hidden', !text);
    if (!text || !at) return;
    const p = at.clone().project(this.cam), w = this.host.clientWidth, h = this.host.clientHeight;
    this.note.textContent = text;
    const nw = this.note.offsetWidth, x = Math.max(8, Math.min(w - nw - 8, ((p.x + 1) / 2) * w + 18)), y = Math.max(8, Math.min(h - 40, ((1 - p.y) / 2) * h - 44));
    this.note.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.offset();
    this.dirty = true;
    this.draw();
  }
  /** Shift the picture so the plate is centred in the part of the canvas not covered by panels. */
  setPadding(l: number, r: number, t: number, b: number): void {
    const more = b > this.pad.b + 40;
    this.pad = { l, r, t, b }; this.offset(); this.invalidate();
    if (more) this.keepInView(); // a panel opened at the bottom of a small screen
  }
  private offset(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight, { l, r, t, b } = this.pad;
    if (w && h) this.cam.setViewOffset(w, h, (r - l) / 2, (b - t) / 2, w, h);
    this.cam.updateProjectionMatrix();
  }

  private tick(t: number): void {
    const dt = Math.min(0.1, (t - this.lastTick) / 1000);
    this.lastTick = t;
    if (this.fly) {
      const f = this.fly;
      f.s = Math.min(1, f.s + dt / 0.32);
      const k = 1 - (1 - f.s) ** 3;
      this.orbit.target.lerpVectors(f.t0, f.t1, k);
      // Interpolate the offset on a sphere so quick views swing around the part.
      const a = f.from.clone().sub(f.t0), b = f.to.clone().sub(f.t1), r = THREE.MathUtils.lerp(a.length(), b.length(), k);
      const dir = a.normalize().lerp(b.normalize(), k).normalize();
      this.cam.position.copy(this.orbit.target).addScaledVector(dir, r);
      this.dirty = true;
      if (f.s >= 1) this.fly = null;
    }
    this.orbit.update(dt);
    this.turnAbout();
    const s = get();
    if (s.playing && s.result) this.play(s, dt);
    if (this.dirty && !this.gone) this.draw();
  }
  /** the point the view turns about: what was grabbed, or the middle of the print */
  private pin: THREE.Vector3 | null = null;
  private was = { q: new THREE.Quaternion(), p: new THREE.Vector3(), d: 0 };
  /** The camera control only turns about its own target; shift the picture so that `pin` stays where it is. */
  private turnAbout(): void {
    const c = this.cam, w = this.was, d = c.position.distanceTo(this.orbit.target);
    if (this.pin && !this.fly && 1 - Math.abs(c.quaternion.dot(w.q)) > 1e-10 && Math.abs(d - w.d) < d * 1e-5) {
      const seen = this.pin.clone().sub(w.p).applyQuaternion(w.q.clone().invert());
      if (seen.z < 0) { const by = this.pin.clone().sub(seen.applyQuaternion(c.quaternion)).sub(c.position); c.position.add(by); this.orbit.target.add(by); c.updateMatrixWorld(); this.dirty = true; }
    }
    w.q.copy(c.quaternion); w.p.copy(c.position); w.d = d;
  }
  private middle(): THREE.Vector3 | null { const s = get(), b = new THREE.Box3(), sel = s.objects.filter((o) => s.selected.includes(o.id)); for (const o of sel.length ? sel : s.objects) b.union(boxOfObject(o)); return b.isEmpty() ? null : b.getCenter(new THREE.Vector3()); }
  private draw(): void {
    this.dirty = false;
    this.rig.quaternion.copy(this.cam.quaternion);
    this.renderer.render(this.scene, this.cam);
    this.tool?.drawn?.();
  }

  /* ---------------------------------------------------------------- */
  /* Store → scene                                                      */
  /* ---------------------------------------------------------------- */

  private sync(s: State, p: State | null): void {
    const ch = (k: keyof State): boolean => !p || s[k] !== p[k];
    if (ch('printer') && (!p || s.printer.bedX !== p.printer.bedX || s.printer.bedY !== p.printer.bedY || s.printer.bedZ !== p.printer.bedZ)) { this.syncBed(s); if (p) this.home(); }
    if (ch('objects') || ch('filaments') || ch('selected') || ch('part') || ch('showOverhangs') || ch('printer') || ch('mode') || ch('ghost') || marking(s) !== marking(p!) || s.brush.what !== p!.brush.what || ((s.tool === 'hollow' || p?.tool === 'hollow') && (ch('tool') || ch('hollow'))) || ((s.showOverhangs || marking(s)) && ch('process'))) this.syncModels(s);
    if (ch('selected') || ch('part') || ch('objects') || ch('tool') || ch('mode')) this.syncTools(s);
    if (ch('tool')) this.syncBrackets(s);
    if (p && this.tool) this.tool.sync(s, p);
    if (ch('result')) { if (s.result) { this.paths.load(s.result.preview, s.result.filaments, s.colorBy); if (!s.result.report) this.home(); } else this.paths.dispose(); }
    else if (ch('colorBy') && s.result) this.paths.recolor(s.result.filaments, s.colorBy);
    if (ch('result') || ch('lo') || ch('hi') || ch('cursor') || ch('hidden') || ch('dim') || ch('showSeams') || ch('showRetracts') || ch('mode') || ch('colorBy')) this.syncPreview(s);
    this.invalidate();
  }

  private syncBed(s: State): void {
    disposeTree(this.bed);
    this.bed.clear();
    this.bed.add(buildBed(s.printer));
    const { bedX: X, bedY: Y } = s.printer, r = Math.max(X, Y);
    this.key.position.set(X / 2 - r * 0.5, Y / 2 - r * 0.65, r * 1.25);
    this.key.target.position.set(X / 2, Y / 2, 0);
    const c = this.key.shadow.camera;
    c.left = -r * 0.75; c.right = r * 0.75; c.top = r * 0.75; c.bottom = -r * 0.75; c.near = r * 0.3; c.far = r * 3; c.updateProjectionMatrix();
  }

  private syncModels(s: State): void {
    const live = new Set(s.objects.map((o) => o.id));
    for (const [id, m] of this.meshes) if (!live.has(id)) { this.models.remove(m.node); for (const q of m.parts.values()) this.freePart(q); this.meshes.delete(id); }
    const sel = new Set(s.selected), one = pickedPart(s);
    for (const o of s.objects) {
      let rec = this.meshes.get(o.id);
      if (!rec) { rec = { node: new THREE.Group(), parts: new Map(), obj: o }; rec.node.matrixAutoUpdate = false; rec.node.userData.id = o.id; this.models.add(rec.node); this.meshes.set(o.id, rec); }
      rec.obj = o;
      if (!this.dragging) { rec.node.matrix.copy(matrixOf(o)); rec.node.matrixWorldNeedsUpdate = true; }
      const bad = isOutside(o, s.printer);
      const ids = new Set(o.parts.map((q) => q.id));
      for (const [id, m] of rec.parts) if (!ids.has(id)) { rec.node.remove(m); this.freePart(m); rec.parts.delete(id); }
      for (const q of o.parts) {
        let m = rec.parts.get(q.id);
        if (!m || m.userData.geo !== q.geo) { if (m) { rec.node.remove(m); this.freePart(m); } m = this.makePart(q); rec.parts.set(q.id, m); rec.node.add(m); }
        m.userData.object = o.id; m.userData.part = q.id; m.userData.textConfig = q.text ? o.texts?.find((t) => t.id === q.text) : undefined;
        if (!this.dragging) { m.matrix.identity(); m.matrixWorldNeedsUpdate = true; }
        m.visible = !q.hidden;
        this.outline(m, one?.p.id === q.id && s.mode === 'prepare');
        this.paintPart(m, q, s);
        this.showMarks(m, q, marking(s) && !q.hidden && q.sup ? marksOf(q.sup) : null);
        const mat = m.material, painted = !!q.paint;
        mat.vertexColors = painted;
        const base = bad ? '#ff5a67' : painted ? '#ffffff' : s.filaments[Math.min(q.slot, s.filaments.length - 1)]?.color ?? '#cccccc';
        mat.color.set(base);
        mat.emissive.set(s.mode !== 'prepare' || s.tool === 'layers' || !sel.has(o.id) || (one && one.p.id !== q.id) ? '#000000' : one ? '#0f5260' : '#0b3a44');
        const ghost = s.mode === 'preview', clear = !ghost && s.tool === 'hollow' && s.hollow.xray && !!fullOf(q);
        mat.transparent = ghost || clear; mat.opacity = ghost ? 0.12 : clear ? 0.34 : 1; mat.depthWrite = !ghost && !clear; mat.side = clear ? THREE.DoubleSide : THREE.FrontSide;
        mat.userData.over.value = (s.showOverhangs || (marking(s) && s.brush.what === 'support')) && !ghost ? Math.sin((s.process.supportAngle * Math.PI) / 180) : 2;
        mat.userData.soft.value = marking(s) && s.brush.what === 'support' ? 1 : 0;
        m.castShadow = !ghost && !clear;
        mat.needsUpdate = mat.userData.was !== `${painted}${ghost}${clear}`; mat.userData.was = `${painted}${ghost}${clear}`;
      }
    }
    this.models.visible = s.mode === 'prepare' || s.ghost;
    // Shadows draw everything twice. On a phone, heavy models go without.
    const heavy = phoneLike && s.objects.reduce((a, o) => a + o.parts.reduce((b, q) => b + (geos.get(q.geo)?.tris ?? 0), 0), 0) > 5e5;
    if (this.key.castShadow === heavy && this.renderer.shadowMap.enabled) this.key.castShadow = !heavy;
    if (!this.stroke) pruneSkins(s.objects.flatMap((o) => o.parts.flatMap((q) => (q.sup ? [q, q.sup] : [q]))));
    this.syncBrackets(s);
  }
  private makePart(q: ScenePart): PartMesh {
    const g = geos.get(q.geo)!;
    tree(g);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.58, metalness: 0.04, flatShading: false });
    const over = { value: 2 }, soft = { value: 0 };
    mat.userData.over = over; mat.userData.soft = soft;
    // Overhang view: tint faces that lean further out than the support threshold.
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uOver = over; sh.uniforms.uSoft = soft;
      sh.uniforms.uLayerOn = layerView.on; sh.uniforms.uLayerTex = layerView.tex; sh.uniforms.uLayerTop = layerView.top; sh.uniforms.uLayerAt = layerView.at;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nvarying float vDown;\n${LAYER_VERTEX.declare}`).replace('#include <project_vertex>', `#include <project_vertex>\n${LAYER_VERTEX.main}`).replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvDown = -normalize(mat3(modelMatrix) * objectNormal * sign(determinant(mat3(modelMatrix)))).z;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vDown;\nuniform float uOver;\nuniform float uSoft;\n${LAYER_FRAGMENT.declare}`).replace('#include <color_fragment>', '#include <color_fragment>\nif (vDown > uOver) diffuseColor.rgb = uSoft > 0.5 ? vec3(1.0, 0.62, 0.05) : mix(vec3(1.0, 0.42, 0.05), vec3(1.0, 0.08, 0.16), clamp((vDown - uOver) / max(0.05, 1.0 - uOver), 0.0, 1.0));\n' + LAYER_FRAGMENT.main);
    };
    const m = new THREE.Mesh(g.geometry, mat) as PartMesh;
    m.userData.geo = q.geo; m.receiveShadow = true; m.matrixAutoUpdate = false;
    return m;
  }
  /** Bright edges around the one piece that is picked, so that it stands out whatever its color. */
  private outline(m: PartMesh, on: boolean): void {
    const old = m.children.find((c) => (c as THREE.LineSegments).isLineSegments) as THREE.LineSegments | undefined;
    if (!!old === on) return;
    if (old) { m.remove(old); old.geometry.dispose(); (old.material as THREE.Material).dispose(); return; }
    const g = geos.get(m.userData.geo as string)!;
    if (g.tris > 80000) return; // the glow and the corner marks have to do
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(g.geometry, 28), new THREE.LineBasicMaterial({ color: 0x22e6ff }));
    l.raycast = () => undefined;
    m.add(l);
  }
  /** Support and seam paint lies over the part like a film. */
  private showMarks(m: PartMesh, q: ScenePart, l: Marks | null): void {
    const old = m.userData.marks as THREE.Mesh | undefined;
    if (!l?.kinds.length) { if (old) { m.remove(old); old.geometry.dispose(); (old.material as THREE.Material).dispose(); m.userData.marks = undefined; m.userData.marksOf = null; } return; }
    if (old && m.userData.marksOf === l) return;
    const g = new THREE.BufferGeometry(), c = new Uint8Array(l.kinds.length * 9);
    l.kinds.forEach((k, t) => { for (let v = t * 9; v < t * 9 + 9; v += 3) { c.set(FILM[k] ?? FILM[2], v); } });
    g.setAttribute('position', new THREE.BufferAttribute(l.positions, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3, true)); g.computeVertexNormals();
    if (old) { old.geometry.dispose(); old.geometry = g; } else {
      const f = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      f.raycast = () => undefined; f.userData.part = q.id;
      m.add(f); m.userData.marks = f;
    }
    m.userData.marksOf = l;
  }
  private freePart(m: PartMesh): void { this.showMarks(m, null as never, null); this.outline(m, false); m.material.dispose(); this.freeOwn(m); }
  /** Dispose a private geometry without touching the position buffers it shares with others. */
  private freeOwn(m: PartMesh): void { if (!m.userData.own) return; m.geometry.deleteAttribute('position'); m.geometry.deleteAttribute('normal'); m.geometry.dispose(); m.userData.own = false; m.userData.paint = undefined; }

  /** Painted parts get a private geometry: positions from their (possibly refined) skin plus their own colors. */
  private paintPart(m: PartMesh, q: ScenePart, s: State, live?: { skin: Skin; paint: Uint8Array }): void {
    const g = geos.get(q.geo)!, paint = live?.paint ?? q.paint;
    if (!paint) { if (m.userData.own) { this.freeOwn(m); m.geometry = g.geometry; } return; }
    const skin = live?.skin ?? skinOf(q), { pos, nor } = skin.buffers(), key = s.filaments.map((f) => f.color).join() + q.slot;
    const fresh = !m.userData.own || m.geometry.getAttribute('position') !== pos;
    if (!fresh && !live && m.userData.paint === paint && m.userData.key === key) return;
    if (fresh) {
      const own = new THREE.BufferGeometry();
      own.setAttribute('position', pos); own.setAttribute('normal', nor);
      own.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(pos.array.length), 3, true));
      own.boundingBox = g.geometry.boundingBox; own.boundingSphere = g.geometry.boundingSphere;
      (own as unknown as { boundsTree: unknown }).boundsTree = tree(g); // refining never moves the surface, so picking can use the original
      this.freeOwn(m);
      m.geometry = own; m.userData.own = true;
    }
    const a = m.geometry.getAttribute('color') as THREE.BufferAttribute, c = a.array as Uint8Array;
    const pal = s.filaments.map((f) => { const l = new THREE.Color(f.color); return [l.r * 255, l.g * 255, l.b * 255]; });
    const put = (t: number): void => { const k = pal[Math.min(pal.length - 1, paint[t] ? paint[t] - 1 : q.slot)]; for (let v = t * 9; v < t * 9 + 9; v += 3) { c[v] = k[0]; c[v + 1] = k[1]; c[v + 2] = k[2]; } };
    if (live && !fresh && m.userData.key === key) for (const t of skin.touched) { put(t); a.addUpdateRange(t * 9, 9); }
    else { for (let t = 0; t < skin.n; t++) put(t); a.clearUpdateRanges(); }
    skin.touched.length = 0;
    a.needsUpdate = true;
    m.geometry.setDrawRange(0, skin.n * 3);
    m.userData.paint = paint; m.userData.key = key;
  }

  /** Corner brackets around each selected object, like selection marks in CAD. */
  private syncBrackets(s: State): void {
    const v: number[] = [];
    const one = pickedPart(s);
    if (s.mode === 'prepare' && !this.shapers[s.tool]) for (const o of s.objects) if (s.selected.includes(o.id)) {
      const rec = this.meshes.get(o.id), q = one && rec?.parts.get(one.p.id);
      const b = this.dragging && rec ? new THREE.Box3().setFromObject(q || rec.node, false) : one ? boxOfPart(one.o, one.p) : boxOfObject(o);
      const e = 1.2, x = [b.min.x - e, b.max.x + e], y = [b.min.y - e, b.max.y + e], z = [Math.max(0.05, b.min.z - e), b.max.z + e];
      const k = Math.min(8, Math.min(x[1] - x[0], y[1] - y[0], z[1] - z[0]) * 0.28);
      for (const i of [0, 1]) for (const j of [0, 1]) for (const l of [0, 1]) {
        const p = [x[i], y[j], z[l]];
        v.push(...p, p[0] + (i ? -k : k), p[1], p[2], ...p, p[0], p[1] + (j ? -k : k), p[2], ...p, p[0], p[1], p[2] + (l ? -k : k));
      }
    }
    this.brackets.geometry.dispose();
    this.brackets.geometry = new THREE.BufferGeometry();
    this.brackets.geometry.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    this.brackets.visible = v.length > 0;
  }

  private syncPreview(s: State): void {
    const on = s.mode === 'preview' && !!s.result;
    this.paths.group.visible = on;
    this.nozzle.visible = false;
    if (!on) return;
    const p = s.result!.preview, start = p.layerStart[s.hi], end = p.layerStart[s.hi + 1];
    const whole = Math.ceil(s.cursor), frac = s.cursor >= whole ? 1 : 1 - (whole - s.cursor);
    this.paths.view({ min: p.layerStart[s.lo], max: start + whole, frac, active: start, dim: s.dim && (s.hi < p.layerZ.length - 1 || whole < end - start), hidden: s.hidden }, s.showSeams, s.showRetracts);
    const m = globalMove(s);
    const q = (m + (whole ? 1 : 0)) * 3, a = Math.max(0, m) * 3;
    if (m >= 0 && q + 2 < p.pos.length) {
      this.nozzle.position.set(p.pos[a] + (p.pos[q] - p.pos[a]) * frac, p.pos[a + 1] + (p.pos[q + 1] - p.pos[a + 1]) * frac, p.pos[a + 2] + (p.pos[q + 2] - p.pos[a + 2]) * frac);
      this.nozzle.visible = !(s.hi === p.layerZ.length - 1 && whole >= end - start);
    }
  }

  /** Real-time playback: advance the clock and look up which move is being printed. */
  private play(s: State, dt: number): void {
    const p = s.result!.preview;
    const m = Math.max(0, globalMove(s)), w = Math.ceil(s.cursor), f = s.cursor >= w ? 1 : 1 - (w - s.cursor);
    const t0 = m > 0 ? p.time[m - 1] : 0, t = t0 + (p.time[m] - t0) * (w ? f : 0) + dt * s.rate;
    let lo = m, hi = p.n - 1;
    while (lo < hi) { const k = (lo + hi) >> 1; if (p.time[k] < t) lo = k + 1; else hi = k; }
    let layer = s.hi;
    while (layer + 1 < p.layerZ.length && lo >= p.layerStart[layer + 1]) layer++;
    const a = lo > 0 ? p.time[lo - 1] : 0, d = p.time[lo] - a;
    const cursor = lo - p.layerStart[layer] + (d > 0 ? Math.min(1, Math.max(0.001, (t - a) / d)) : 1);
    set(lo >= p.n - 1 && t >= p.time[p.n - 1] ? { hi: layer, cursor: p.layerStart[layer + 1] - p.layerStart[layer], playing: false } : { hi: layer, cursor });
  }

  /* ---------------------------------------------------------------- */
  /* Tools                                                              */
  /* ---------------------------------------------------------------- */

  private syncTools(s: State): void {
    const shaper = s.mode === 'prepare' ? this.shapers[s.tool] ?? null : null;
    const g = this.gizmo as unknown as { showXY: boolean; showYZ: boolean; showXZ: boolean };
    if (shaper !== this.tool) { this.tool?.leave(); this.tool = shaper; if (shaper) { this.gizmo.detach(); g.showYZ = g.showXZ = true; shaper.enter(); shaper.sync(s, null); } }
    if (shaper) { disposeTree(this.flats); this.flats.clear(); this.flatHover = null; return; }
    const one = s.mode === 'prepare' && s.selected.length > 0;
    const mode = s.tool === 'move' ? 'translate' : s.tool === 'rotate' ? 'rotate' : s.tool === 'scale' ? 'scale' : null;
    disposeTree(this.flats); this.flats.clear(); this.flatHover = null;
    if (s.mode === 'prepare' && s.tool === 'flat') for (const o of s.objects) if (!s.selected.length || s.selected.includes(o.id)) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
      for (const f of hullFacets(shownParts(o).map((q) => q.geo), matrixOf(o))) { const m = facetMesh(f, mat.clone()); m.userData.object = o.id; this.flats.add(m); }
    }
    if (!one || !mode) { this.gizmo.detach(); return; }
    if (this.dragging) return;
    this.placePivot(s);
    this.gizmo.setMode(mode);
    this.gizmo.setSpace(mode === 'scale' ? 'local' : 'world');
    // What rests on the bed slides over it; lifting it would only make it drop back.
    g.showYZ = g.showXZ = mode !== 'translate';
    this.gizmo.showZ = mode !== 'translate' || !s.autoDrop || !!pickedPart(s);
    this.gizmo.attach(this.pivot);
  }
  private placePivot(s: State): void {
    const b = new THREE.Box3(), one = pickedPart(s);
    const sel = s.objects.filter((o) => s.selected.includes(o.id));
    for (const o of sel) b.union(one ? boxOfPart(one.o, one.p) : boxOfObject(o));
    b.getCenter(this.pivot.position);
    if (one) this.pivot.quaternion.set(...one.o.quat);
    else if (sel.length === 1) { this.pivot.position.set(...sel[0].pos); this.pivot.quaternion.set(...sel[0].quat); } else this.pivot.quaternion.identity();
    if (s.tool !== 'scale') this.pivot.quaternion.identity();
    this.pivot.scale.set(1, 1, 1);
    this.pivot.updateMatrixWorld();
  }
  private dragging = false;
  private start: { inv: THREE.Matrix4; items: { id: string; m: THREE.Matrix4 }[]; /** only this piece moves */ one: { o: SceneObject; p: ScenePart } | null; by: THREE.Matrix4 } | null = null;
  /** Show the change `d` (bed space) while a handle or the part itself is dragged. */
  private preview(d: THREE.Matrix4): void {
    const st = this.start!, one = st.one;
    st.by.copy(d);
    if (one) { const m = this.meshes.get(one.o.id)?.parts.get(one.p.id), n = matrixOf(one.o); if (m) { m.matrix.copy(n).invert().multiply(d).multiply(n); m.matrixWorldNeedsUpdate = true; } }
    else for (const it of st.items) { const r = this.meshes.get(it.id); if (r) { r.node.matrix.multiplyMatrices(d, it.m); r.node.matrixWorldNeedsUpdate = true; } }
    this.models.updateMatrixWorld(true);
    this.syncBrackets(get());
    this.invalidate();
  }
  private finish(st: NonNullable<Stage['start']>): void {
    if (!st.one) { this.commit(st.items.map((i) => i.id)); return; }
    if (st.by.equals(new THREE.Matrix4())) this.sync(get(), null); else transformPart(st.one.o, st.one.p, st.by);
  }
  private beginGizmo(): void {
    const s = get();
    this.press = null; // on touch screens our own handler sees the handle first
    if (this.tool) { this.tool.gizmoStart?.(); return; }
    this.dragging = true;
    this.gizmo.setRotationSnap(s.snap ? THREE.MathUtils.degToRad(5) : null);
    this.gizmo.setTranslationSnap(s.snap ? 1 : null);
    this.gizmo.setScaleSnap(s.snap ? 0.05 : null);
    this.pivot.updateMatrixWorld();
    this.start = { inv: this.pivot.matrixWorld.clone().invert(), items: s.objects.filter((o) => s.selected.includes(o.id)).map((o) => ({ id: o.id, m: matrixOf(o) })), one: pickedPart(s), by: new THREE.Matrix4() };
  }
  private applyGizmo(): void {
    if (this.tool) { this.tool.gizmoMove?.(); this.invalidate(); return; }
    if (!this.start) return;
    const s = get();
    if (s.tool === 'scale') {
      const k = this.pivot.scale;
      if (s.uniform || s.selected.length > 1) { const axis = this.gizmo.axis ?? 'XYZ', v = axis.startsWith('X') && axis.length === 1 ? k.x : axis === 'Y' ? k.y : axis === 'Z' ? k.z : (k.x + k.y + k.z) / 3; k.setScalar(Math.max(0.01, Math.abs(v))); }
      else k.set(Math.max(0.01, Math.abs(k.x)), Math.max(0.01, Math.abs(k.y)), Math.max(0.01, Math.abs(k.z)));
    }
    this.pivot.updateMatrixWorld();
    this.preview(new THREE.Matrix4().multiplyMatrices(this.pivot.matrixWorld, this.start.inv));
  }
  private endGizmo(): void {
    if (this.tool) { this.tool.gizmoEnd?.(); return; }
    const st = this.start;
    this.dragging = false; this.start = null;
    if (!st) return;
    this.finish(st);
  }
  /** Read transforms back from the scene into the store. */
  private commit(ids: string[]): void {
    const s = get(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    let moved = false;
    const next = s.objects.map((o) => {
      const r = ids.includes(o.id) ? this.meshes.get(o.id) : null;
      if (!r) return o;
      const m = r.node.matrix;
      if (m.equals(matrixOf(o))) return o;
      moved = true;
      m.decompose(pos, q, sc);
      // decompose() puts any mirroring on X; restore the axis it came from.
      const want = o.scale.map(Math.sign);
      if (want[0] * want[1] * want[2] < 0 && want[0] > 0) {
        const axis = want[1] < 0 ? 1 : 2;
        const f = new THREE.Quaternion().setFromAxisAngle(axis === 1 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0), Math.PI);
        q.multiply(f); sc.x = Math.abs(sc.x); if (axis === 1) sc.y = -Math.abs(sc.y); else sc.z = -Math.abs(sc.z);
      }
      const o2: SceneObject = { ...o, pos: [pos.x, pos.y, pos.z], quat: [q.x, q.y, q.z, q.w], scale: [sc.x, sc.y, sc.z] };
      return s.autoDrop ? dropped(o2) : o2;
    });
    if (moved) edit(next); else this.sync(s, null);
  }

  /* ---------------------------------------------------------------- */
  /* Pointer                                                            */
  /* ---------------------------------------------------------------- */

  private ray = new THREE.Raycaster();
  private press: { x: number; y: number; id: string | null; part: string | null; hit: THREE.Vector3 | null; moved: boolean; drag: boolean; add: boolean; /** seen almost edge on, the bed gives no hold: go by the screen instead */ low: boolean; far: number; box: THREE.Box3 | null } | null = null;
  private fingers = new Set<number>();
  private lead = -1;
  private downAt = { t: 0, x: 0, y: 0, far: 0 };
  /** Drop a move that only just began, as if it had not. */
  private letGo(): void {
    this.start = null; this.press = null;
    if (this.gizmo.dragging) (this.gizmo as unknown as { pointerUp(p: null): void }).pointerUp(null);
    this.dragging = false; this.orbit.enabled = true;
    this.sync(get(), null);
  }
  private stroke: { object: string; part: ScenePart; mesh: PartMesh; skin: Skin; paint: Uint8Array; x: number; y: number; /** marks for supports instead of colors */ sup: boolean } | null = null;

  private aim(x: number, y: number): void {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.cam);
    (this.ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
  }
  pickAt(x: number, y: number): THREE.Intersection | null { this.aim(x, y); const l = this.ray.intersectObject(this.models, true).filter((h) => h.object.visible), size = (h: THREE.Intersection): number => (h.object as PartMesh).geometry.boundingSphere?.radius ?? 0; return l.filter((h) => h.distance - l[0].distance < 0.02).sort((a, b) => size(a) - size(b))[0] ?? null; } // flush lettering lies in the same plane as the part around it: take the smaller one
  private pick(e: PointerEvent): THREE.Intersection | null { return this.pickAt(e.clientX, e.clientY); }

  private down = (e: PointerEvent): void => {
    const s = get();
    if (e.pointerType === 'touch') {
      this.fingers.add(e.pointerId);
      if (this.fingers.size > 1) { // a second finger zooms; while something is being moved it is ignored
        if (e.timeStamp - this.downAt.t < 700 && this.downAt.far < 14 && this.dragging && !this.tool && !this.stroke) this.letGo(); // the fingers of a pinch rarely land together
        if (e.timeStamp - this.downAt.t < 350 && this.downAt.far < 14) { // nor does the first finger of a pinch want to paint or smooth anything
          if (this.stroke) { this.stroke = null; this.sync(get(), null); this.orbit.enabled = true; this.orbit.enableRotate = false; }
          else if (this.shaping && this.tool?.cancel) { this.tool.cancel(); this.shaping = false; this.orbit.enabled = true; this.orbit.enableRotate = false; }
        }
        if (this.dragging || this.shaping || this.stroke || this.gizmo.dragging) { e.stopImmediatePropagation(); return; }
        this.press = null; this.through = null;
        (this.gizmo as unknown as { enabled: boolean }).enabled = false; // the handles are not for a second finger
        return;
      }
    }
    this.lead = e.pointerId; this.downAt = { t: e.timeStamp, x: e.clientX, y: e.clientY, far: 0 };
    this.pin = this.middle();
    if (e.button !== 0) return;
    if (s.mode !== 'prepare') return;
    if (e.pointerType !== 'mouse' && this.gizmo.object) { // a finger never hovers, so ask the gizmo now
      const r = this.canvas.getBoundingClientRect();
      (this.gizmo as unknown as { pointerHover(p: { x: number; y: number; button: number }): void }).pointerHover({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, button: 0 });
    }
    if (this.gizmo.axis && (this.gizmo as unknown as { enabled: boolean }).enabled && this.gizmo.object) { this.through = this.tool ? null : { x: e.clientX, y: e.clientY }; return; } // on a gizmo handle
    this.through = null;
    const hit = this.pick(e), id = (hit?.object.userData.object as string) ?? null, part = (hit?.object.userData.part as string) ?? null;
    if (hit) this.pin = hit.point.clone();
    if (this.tool) {
      if (this.tool.down(e, hit)) { this.shaping = true; if (this.tool.cancel && e.pointerType === 'touch') this.orbit.enableRotate = false; else this.orbit.enabled = false; this.canvas.setPointerCapture(e.pointerId); }
      this.press = { x: e.clientX, y: e.clientY, id, part, hit: hit?.point.clone() ?? null, moved: false, drag: false, add: false, low: false, far: 0, box: null };
      return;
    }
    if (s.tool === 'paint' && hit && id) { if (e.pointerType === 'touch') this.orbit.enableRotate = false; else this.orbit.enabled = false; this.canvas.setPointerCapture(e.pointerId); this.beginStroke(hit, e); return; }
    const canDrag = !!id && s.tool === 'move' && (e.pointerType === 'mouse' || s.selected.includes(id));
    this.press = { x: e.clientX, y: e.clientY, id, part, hit: hit?.point.clone() ?? null, moved: false, drag: canDrag, add: e.shiftKey || e.ctrlKey || e.metaKey, low: Math.abs(this.ray.ray.direction.z) < 0.25, far: hit?.distance ?? 0, box: null };
    // With a finger, two of them may still follow to zoom, so only turning is held back until this one moves.
    if (canDrag) { if (e.pointerType === 'touch') this.orbit.enableRotate = false; else this.orbit.enabled = false; }
  };
  private shaping = false;
  /** where a handle was pressed: a click without a drag is meant for what lies under it */
  private through: { x: number; y: number } | null = null;
  private move = (e: PointerEvent): void => {
    const s = get();
    if (e.pointerId === this.lead) this.downAt.far = Math.max(this.downAt.far, Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y));
    if (this.lead >= 0 && e.pointerId !== this.lead) { if (this.dragging || this.shaping || this.stroke || this.gizmo.dragging) e.stopImmediatePropagation(); return; }
    if (this.tool && s.mode === 'prepare') {
      if (this.shaping) { this.tool.drag(e); return; }
      if (!this.press && e.pointerType === 'mouse' && !e.buttons && !this.gizmo.dragging) this.tool.hover(e.clientX, e.clientY);
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) >= 5) this.press.moved = true;
      return;
    }
    if (s.mode === 'prepare' && s.tool === 'flat' && !this.press?.moved) this.hoverFlat(e);
    if (s.mode === 'prepare' && s.tool === 'paint' && (this.stroke || e.pointerType === 'mouse')) {
      const hit = this.pick(e);
      this.brushRing.visible = !!hit && s.brush.kind === 'brush';
      if (hit) {
        const n = hit.normal?.clone() ?? new THREE.Vector3(0, 0, 1);
        this.brushRing.position.copy(hit.point).addScaledVector(n.transformDirection(hit.object.matrixWorld), 0.1);
        this.brushRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        this.brushRing.scale.setScalar(s.brush.radius);
      }
      this.invalidate();
      if (this.stroke) { this.strokeTo(e); return; }
    }
    const p = this.press;
    if (!p) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
    if (!p.moved) {
      p.moved = true;
      if (p.drag && p.id) {
        // Only the piece that is lit up moves by itself; anything else takes its whole object along.
        if (!s.selected.includes(p.id)) set({ selected: [p.id], part: null }); else if (pickedPart(s) && pickedPart(s)!.p.id !== p.part) set({ part: null });
        const t = get();
        this.dragging = true;
        this.orbit.enabled = false;
        this.gizmo.detach();
        p.box = new THREE.Box3();
        for (const o of t.objects) if (t.selected.includes(o.id)) p.box.union(boxOfObject(o));
        this.start = { inv: new THREE.Matrix4(), items: t.objects.filter((o) => t.selected.includes(o.id)).map((o) => ({ id: o.id, m: matrixOf(o) })), one: pickedPart(t), by: new THREE.Matrix4() };
        this.canvas.setPointerCapture(e.pointerId);
      }
    }
    if (p.drag && p.hit && this.start) {
      // Slide on the horizontal plane through the grabbed point.
      this.aim(e.clientX, e.clientY);
      let by: THREE.Vector3;
      if (p.low) {
        const k = this.pixel(p.hit), r = new THREE.Vector3(1, 0, 0).applyQuaternion(this.cam.quaternion).setZ(0).normalize(), f = new THREE.Vector3(-r.y, r.x, 0);
        by = r.multiplyScalar((e.clientX - p.x) * k).addScaledVector(f, (p.y - e.clientY) * k * 2);
      } else {
        const at = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -p.hit.z), new THREE.Vector3());
        if (!at || at.distanceTo(this.cam.position) > p.far * 4 + 200) return; // towards the horizon the bed runs off to infinity
        by = at.sub(p.hit);
      }
      // Never further than half a bed beside the bed, so nothing gets lost.
      const c = p.box!.getCenter(new THREE.Vector3()), { bedX, bedY } = s.printer, keep = (v: number, max: number): number => Math.max(-max / 2, Math.min(max * 1.5, v));
      this.preview(new THREE.Matrix4().makeTranslation(keep(c.x + by.x, bedX) - c.x, keep(c.y + by.y, bedY) - c.y, 0)); // smooth under the pointer; whole millimetres when let go
    }
  };
  private up = (e: PointerEvent): void => {
    this.fingers.delete(e.pointerId);
    if (!this.fingers.size) (this.gizmo as unknown as { enabled: boolean }).enabled = true;
    if (this.lead >= 0 && e.pointerId !== this.lead) return;
    this.lead = -1; this.orbit.enableRotate = true;
    if (this.stroke) { this.endStroke(); this.orbit.enabled = true; return; }
    const p = this.press, s = get(), t = this.through;
    this.press = null; this.through = null;
    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 4) {
      setTimeout(() => { const h = this.pickAt(t.x, t.y), u = h?.object.userData; if (u?.object && !this.dragging) this.click(u.object as string, u.part as string, h); }); // after the handles have let go
      return;
    }
    if (this.shaping) { this.shaping = false; this.orbit.enabled = true; this.tool?.up(); return; }
    if (!p) return;
    this.orbit.enabled = true;
    if (this.tool) { if (!p.moved) this.tool.tap(this.pick(e), e); return; }
    if (p.moved) {
      if (p.drag && this.start) { const st = this.start; if (s.snap) { const t = new THREE.Vector3().setFromMatrixPosition(st.by); this.preview(new THREE.Matrix4().makeTranslation(Math.round(t.x), Math.round(t.y), 0)); } this.dragging = false; this.start = null; this.finish(st); this.syncTools(get()); }
      return;
    }
    if (s.tool === 'flat') { this.hoverFlat(e); const m = this.flatHover; if (m) { layFlat(m.userData.object, m.userData.facet.normal); return; } }
    if (s.tool === 'move' && s.mode === 'prepare' && p.id && !p.add && this.text.openAt(this.pick(e), true)) { if (s.objects.find((o) => o.id === p.id)?.parts.find((q) => q.id === p.part)?.text) set({ part: p.part }); return; } // tapping a text edits it
    if (p.add && p.id) set({ part: null, menu: true, selected: s.selected.includes(p.id) ? s.selected.filter((q) => q !== p.id) : [...s.selected, p.id] });
    else if (p.id) this.click(p.id, p.part!, this.pick(e));
    else if (s.selected.length && s.tool !== 'paint') set({ selected: [], part: null, menu: false });
  };

  /** where the picked piece was last clicked, or its middle if it was picked in the list */
  private clicked: { o: string; p: string; geo: string; tri: number; at: THREE.Vector3 } | null = null;
  private last = { t: 0, key: '' };
  private spotOn(o: SceneObject, p: ScenePart): Target | null {
    const c = this.clicked;
    const m = this.meshes.get(o.id)?.parts.get(p.id), on = (tri: number, at: THREE.Vector3): Target | null => { const s = spotOf({ object: m, faceIndex: tri, point: m!.localToWorld(at.clone()), distance: 0, face: null } as unknown as THREE.Intersection); return s && targetAt(s, this.cam); };
    if (m && c && c.o === o.id && c.p === p.id && c.geo === p.geo) return on(c.tri, c.at);
    if (!m || o.parts.length < 2) return null;
    const g = m.geometry.boundingBox!.getCenter(new THREE.Vector3()), P = m.geometry.getAttribute('position').array;
    let best = Infinity, tri = 0;
    for (let i = 0; i < P.length; i += 9) { const d = Math.hypot((P[i] + P[i + 3] + P[i + 6]) / 3 - g.x, (P[i + 1] + P[i + 4] + P[i + 7]) / 3 - g.y, (P[i + 2] + P[i + 5] + P[i + 8]) / 3 - g.z); if (d < best) { best = d; tri = i / 9; } }
    const at = new THREE.Vector3((P[tri * 9] + P[tri * 9 + 3] + P[tri * 9 + 6]) / 3, (P[tri * 9 + 1] + P[tri * 9 + 4] + P[tri * 9 + 7]) / 3, (P[tri * 9 + 2] + P[tri * 9 + 5] + P[tri * 9 + 8]) / 3);
    return on(tri, at);
  }
  /** A click picks; a second one right after opens the writing there, if there is any. */
  private click(id: string, part: string, h: THREE.Intersection | null): void {
    const key = `${id} ${part}`, twice = performance.now() - this.last.t < 450 && this.last.key === key, p = get().objects.find((o) => o.id === id)?.parts.find((q) => q.id === part);
    this.last = { t: performance.now(), key };
    this.clicked = h && p && h.faceIndex != null ? { o: id, p: part, geo: p.geo, tri: h.faceIndex, at: h.object.worldToLocal(h.point.clone()) } : null;
    this.select(id, part);
    set((s) => ({ clicks: s.clicks + 1 }));
    if (!twice || get().tool !== 'move' || get().busy !== null) return;
    const o = get().objects.find((q) => q.id === id), t = o && p && (geos.get(p.geo)?.tris ?? 0) < 3e5 ? this.spotOn(o, p) : null;
    if (!t) return;
    const l = lettersAt(t), wait = lettersWait(), all = get().objects;
    if (!wait) { if (l?.sure) this.text.rewrite(t, true); } else void wait.then(() => lettersSoon(t)).then((r) => { if (r?.sure && get().objects === all && get().tool === 'move') this.text.rewrite(t, true); });
  }
  /** A click picks the piece that was hit; an object of one piece is picked as a whole. */
  private select(id: string, piece: string | null): void {
    const s = get(), part = (s.objects.find((o) => o.id === id)?.parts.length ?? 1) > 1 ? piece : null;
    if (!s.menu) set({ menu: true, ...(s.tool === 'move' ? { side: 'plate' as const } : {}) });
    if (s.selected.length !== 1 || s.selected[0] !== id || s.part !== part) set({ selected: [id], part });
  }
  private hoverFlat(e: PointerEvent): void {
    this.aim(e.clientX, e.clientY);
    const h = this.ray.intersectObjects(this.flats.children, false)[0], m = (h?.object as THREE.Mesh) ?? null;
    if (m === this.flatHover) return;
    if (this.flatHover) (this.flatHover.material as THREE.MeshBasicMaterial).opacity = 0.3;
    if (m) (m.material as THREE.MeshBasicMaterial).opacity = 0.75;
    this.flatHover = m;
    this.canvas.style.cursor = m ? 'pointer' : '';
    this.invalidate();
  }

  /* ---- painting ------------------------------------------------------ */

  private beginStroke(hit: THREE.Intersection, e: PointerEvent): void {
    const s = get(), obj = s.objects.find((o) => o.id === hit.object.userData.object), part = obj?.parts.find((q) => q.id === hit.object.userData.part);
    if (!obj || !part) return;
    const sup = marking(s), on = sup ? supSkin(part) : null, skin = on ? on.skin : s.brush.kind === 'brush' ? skinOf(part).fork() : skinOf(part), paint = on ? on.mark : new Uint8Array(skin.capacity);
    if (part.paint && !on) paint.set(part.paint);
    this.stroke = { object: obj.id, part, mesh: hit.object as PartMesh, skin, paint, x: e.clientX, y: e.clientY, sup };
    this.addStroke([hit]);
    this.showStroke();
  }
  /** Follow the pointer; fast moves are filled in with extra dabs so the line stays closed. */
  private strokeTo(e: PointerEvent): void {
    const st = this.stroke!, b = get().brush, x0 = st.x, y0 = st.y;
    const mm = (2 * this.cam.position.distanceTo(st.mesh.localToWorld(st.mesh.geometry.boundingSphere!.center.clone())) * Math.tan(THREE.MathUtils.degToRad(this.cam.fov) / 2)) / this.host.clientHeight; // size of a pixel at the part
    const n = b.kind === 'fill' ? 1 : Math.min(40, Math.max(1, Math.ceil((Math.hypot(e.clientX - x0, e.clientY - y0) * mm) / (b.radius * 0.4))));
    const hits: THREE.Intersection[] = [];
    for (let i = 1; i <= n; i++) { const hit = this.pickAt(x0 + ((e.clientX - x0) * i) / n, y0 + ((e.clientY - y0) * i) / n); if (hit) hits.push(hit); }
    this.addStroke(hits);
    st.x = e.clientX; st.y = e.clientY;
    this.showStroke();
  }
  private addStroke(hits: THREE.Intersection[]): void {
    const st = this.stroke!, { brush } = get(), on = hits.filter((h) => h.object === st.mesh && h.faceIndex != null);
    if (!on.length) return;
    const inv = st.mesh.matrixWorld.clone().invert(), at = on.map((h) => h.point.clone().applyMatrix4(inv));
    const v = st.sup ? brush.mark : brush.slot === st.part.slot ? 0 : brush.slot + 1; // the part's own filament erases
    if (brush.kind === 'fill') st.skin.fill(on[0].faceIndex!, at[0], brush.angle, v, st.paint);
    else st.paint = st.skin.dab(at, brush.radius, new THREE.Vector3().setFromMatrixScale(st.mesh.matrixWorld), this.ray.ray.direction.clone().transformDirection(inv), v, st.paint);
  }
  /** Show the stroke right away; the store is updated once, when it ends. */
  private showStroke(): void {
    const st = this.stroke!, mat = st.mesh.material;
    if (!st.skin.touched.length) return;
    if (st.sup) { st.skin.touched.length = 0; this.showMarks(st.mesh, st.part, pickMarks(st.skin.soup(), st.paint)); this.invalidate(); return; }
    this.paintPart(st.mesh, st.part, get(), st);
    mat.vertexColors = true; mat.color.set('#ffffff'); mat.needsUpdate = mat.userData.was !== 'truefalsefalse'; mat.userData.was = 'truefalsefalse';
    this.invalidate();
  }
  private endStroke(): void {
    const st = this.stroke, s = get();
    this.stroke = null;
    if (!st) return;
    if (st.sup) {
      const mark = st.paint.slice(0, st.skin.n), sup = mark.some((x) => x) ? { geo: st.part.geo, cuts: keepSkin(st.skin), mark } : undefined;
      edit(s.objects.map((o) => (o.id !== st.object ? o : { ...o, parts: o.parts.map((q) => (q.id === st.part.id ? { ...q, sup } : q)) })));
      return;
    }
    const any = st.paint.some((x) => x), paint = any ? st.paint.slice(0, st.skin.n) : undefined;
    const cuts = !any ? undefined : st.skin.cuts.length === (st.part.cuts?.length ?? 0) ? st.part.cuts : keepSkin(st.skin);
    edit(s.objects.map((o) => (o.id !== st.object ? o : { ...o, sample: undefined, parts: o.parts.map((q) => (q.id === st.part.id ? { ...q, paint, cuts } : q)) })));
  }

  /* ---------------------------------------------------------------- */
  /* Camera                                                             */
  /* ---------------------------------------------------------------- */

  /** Frame the parts on the plate, or the whole plate when it is empty. */
  home(jump = false, all = false): void { this.look(HOME, jump, all); }
  view(name: 'top' | 'front' | 'left' | 'right' | 'back' | 'bottom' | 'iso'): void {
    const d = { top: [0, -0.0008, 1], bottom: [0, -0.0008, -1], front: [0, -1, 0.0008], back: [0, 1, 0.0008], left: [-1, 0, 0.0008], right: [1, 0, 0.0008], iso: [-0.42, -1, 0.62] }[name];
    this.look(new THREE.Vector3(...(d as [number, number, number])), false);
  }
  private look(dir: THREE.Vector3, jump: boolean, all = false): void {
    this.pin = null;
    const s = get(), b = new THREE.Box3();
    const sel = s.objects.filter((o) => s.selected.includes(o.id));
    for (const o of sel.length && !all && s.mode === 'prepare' ? sel : s.objects) b.union(boxOfObject(o));
    // A G-code file opened from disk has no models behind it: frame its toolpaths.
    if (s.mode === 'preview' && s.result && !s.result.report) { const q = s.result.preview.stats.bounds; if (Number.isFinite(q[0])) b.set(new THREE.Vector3(q[0], q[1], 0), new THREE.Vector3(q[3], q[4], q[5])); }
    if (b.isEmpty()) b.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(s.printer.bedX, s.printer.bedY, s.printer.bedZ * 0.12));
    const c = b.getCenter(new THREE.Vector3()), r = Math.max(18, b.getSize(new THREE.Vector3()).length() / 2);
    const w = Math.max(80, this.host.clientWidth - this.pad.l - this.pad.r), h = Math.max(80, this.host.clientHeight - this.pad.t - this.pad.b);
    const v = THREE.MathUtils.degToRad(this.cam.fov) / 2, k = h / this.host.clientHeight, kw = w / this.host.clientHeight;
    const dist = (r * 1.12) / Math.sin(Math.atan(Math.tan(v) * Math.min(k, kw)));
    const to = c.clone().addScaledVector(dir.clone().normalize(), dist);
    if (jump) { this.fly = null; this.orbit.target.copy(c); this.cam.position.copy(to); this.orbit.update(); this.invalidate(); this.onCamera?.(this.cam.quaternion); return; }
    this.fly = { from: this.cam.position.clone(), to, t0: this.orbit.target.clone(), t1: c, s: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0 };
  }
  /** Step back, without turning, if panels now cover part of the selection. */
  private keepInView(): void {
    const s = get(), sel = s.objects.filter((o) => s.selected.includes(o.id));
    if (s.mode !== 'prepare' || !sel.length || this.dragging) return;
    const b = new THREE.Box3(), w = this.host.clientWidth, h = this.host.clientHeight, p = new THREE.Vector3(), { l, r, t, b: low } = this.pad;
    for (const o of sel) b.union(boxOfObject(o));
    this.cam.updateMatrixWorld();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) { p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(this.cam); const x = ((p.x + 1) / 2) * w, y = ((1 - p.y) / 2) * h; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const slack = 24;
    if (x0 > l - slack && x1 < w - r + slack && y0 > t - slack && y1 < h - low + slack) return;
    this.look(this.cam.position.clone().sub(this.orbit.target), false);
  }
  get quaternion(): THREE.Quaternion { return this.cam.quaternion; }

  /** Small PNG of the parts alone, embedded in the G-code for the printer's screen. */
  private thumbnail(w: number, h: number): string {
    const s = get(), b = new THREE.Box3();
    for (const o of s.objects) b.union(boxOfObject(o));
    if (b.isEmpty()) return '';
    const cam = new THREE.PerspectiveCamera(30, w / h, 1, 6000);
    cam.up.set(0, 0, 1);
    const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
    cam.position.copy(c).addScaledVector(new THREE.Vector3(-0.42, -1, 0.62).normalize(), (r * 1.06) / Math.sin(THREE.MathUtils.degToRad(15)));
    cam.lookAt(c); cam.updateMatrixWorld();
    const hide = [this.bed, this.brackets, this.flats, this.paths.group, this.nozzle, this.gizmo.getHelper(), this.brushRing] as THREE.Object3D[];
    const was = hide.map((o) => o.visible), mv = this.models.visible, bg = this.scene.background;
    hide.forEach((o) => { o.visible = false; }); this.models.visible = true; this.scene.background = null;
    const keep: [THREE.MeshStandardMaterial, number, boolean, number][] = [];
    for (const m of this.meshes.values()) for (const q of m.parts.values()) { const t = q.material; keep.push([t, t.opacity, t.transparent, t.emissive.getHex()]); t.opacity = 1; t.transparent = false; t.emissive.setHex(0); }
    const scale = 2, rt = new THREE.WebGLRenderTarget(w * scale, h * scale, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    const old = this.renderer.getClearAlpha();
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setRenderTarget(rt); this.renderer.clear(); this.rig.quaternion.copy(cam.quaternion); this.renderer.render(this.scene, cam);
    const px = new Uint8Array(w * h * scale * scale * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, w * scale, h * scale, px);
    this.renderer.setRenderTarget(null); this.renderer.setClearAlpha(old); rt.dispose();
    keep.forEach(([t, o, tr, em]) => { t.opacity = o; t.transparent = tr; t.emissive.setHex(em); });
    hide.forEach((o, i) => { o.visible = was[i]; }); this.models.visible = mv; this.scene.background = bg;
    this.invalidate();
    const big = document.createElement('canvas'); big.width = w * scale; big.height = h * scale;
    const img = new ImageData(w * scale, h * scale);
    for (let y = 0; y < h * scale; y++) img.data.set(px.subarray((h * scale - 1 - y) * w * scale * 4, (h * scale - y) * w * scale * 4), y * w * scale * 4);
    big.getContext('2d')!.putImageData(img, 0, 0);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const k = out.getContext('2d')!; k.imageSmoothingQuality = 'high'; k.drawImage(big, 0, 0, w, h);
    return out.toDataURL('image/png').split(',')[1] ?? '';
  }
}

export { rgb };
