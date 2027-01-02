/**
 * facetool.ts: push/pull in the 3D view.
 *
 * Point at a part and the face under the pointer lights up. Tap it to pick it, then drag the
 * arrow or the face itself. The mesh follows live; the step is written to the store on release.
 */
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { detailSolids, Face, faceAt, Field, LiveEdit, pullField, squareSides, sweepOf, V3, withDetails } from '../app/face';
import { geos, tree } from '../app/geometry';
import { Body, bodyOf, busy, commitPart, solid } from '../app/model';
import { skinOf } from '../app/paint';
import { get, SceneObject, ScenePart, set, State, toast } from '../app/store';
import { normalsOf, Topo, topoOf, wallAhead } from '../app/topology';
import { frameOf, Soup } from '../engine/solid';

export type PartMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
/** What the tools may use of the stage. */
export interface View {
  readonly canvas: HTMLCanvasElement;
  readonly cam: THREE.PerspectiveCamera;
  readonly gizmo: import('three/addons/controls/TransformControls.js').TransformControls;
  readonly pivot: THREE.Object3D;
  /** overlays drawn by tools, in bed space */
  readonly layer: THREE.Group;
  meshOf(object: string, part: string): PartMesh | null;
  pickAt(x: number, y: number): THREE.Intersection | null;
  rayAt(x: number, y: number): THREE.Ray;
  /** size of a screen pixel at a point, mm */
  pixel(at: THREE.Vector3): number;
  /** small text that follows a point; null hides it */
  label(text: string | null, at?: THREE.Vector3): void;
  invalidate(): void;
  /** slide the picture so that a point lies in this range of heights on the canvas, px */
  bring(at: THREE.Vector3, y0: number, y1: number): void;
  clear(): { l: number; r: number; t: number; b: number; w: number; h: number };
}
/** A modelling tool. Handlers return true when they take the pointer. */
export interface Tool3D {
  enter(): void; leave(): void;
  hover(x: number, y: number): void;
  down(e: PointerEvent, hit: THREE.Intersection | null): boolean;
  drag(e: PointerEvent): void;
  up(): void;
  /** two fingers came down one after the other: it was the view they wanted to move, so forget what the first one did */
  cancel?(): void;
  tap(hit: THREE.Intersection | null, e: PointerEvent): void;
  sync(s: State, p: State | null): void;
  /** after every drawn picture */
  drawn?(): void;
  gizmoStart?(): void; gizmoMove?(): void; gizmoEnd?(): void;
}

const CYAN = 0x22e6ff;
/** Face overlay: a tinted sheet, a bright outline where visible and a faint one where hidden. */
export class Glow {
  readonly group = new THREE.Group();
  private sheet: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private lines: LineSegments2[];
  constructor(color: number, opacity: number, width: number) {
    this.sheet = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    this.lines = [true, false].map((test) => { const l = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ color, linewidth: width, transparent: true, opacity: test ? 1 : 0.28, depthTest: test, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })); l.frustumCulled = false; return l; });
    this.sheet.renderOrder = 4; this.lines[0].renderOrder = 6; this.lines[1].renderOrder = 5; this.sheet.frustumCulled = false;
    this.group.add(this.sheet, ...this.lines); this.group.matrixAutoUpdate = false; this.group.visible = false;
  }
  /** Triangles (9 numbers each) and outline (6 numbers per segment), in the space of `m`. */
  show(tris: Float32Array, edges: Float32Array, m: THREE.Matrix4): void {
    this.sheet.geometry.dispose(); this.sheet.geometry = new THREE.BufferGeometry(); this.sheet.geometry.setAttribute('position', new THREE.BufferAttribute(tris, 3));
    const g = new LineSegmentsGeometry(); g.setPositions(edges.length ? edges : new Float32Array(6));
    this.lines[0].geometry.dispose(); for (const l of this.lines) l.geometry = g;
    this.group.matrix.copy(m); this.group.matrixWorldNeedsUpdate = true; this.group.visible = true;
  }
  hide(): void { this.group.visible = false; }
  dispose(): void { this.sheet.geometry.dispose(); this.sheet.material.dispose(); this.lines[0].geometry.dispose(); for (const l of this.lines) l.material.dispose(); }
}

/** Part under the pointer in modelling space (object turned back, scale applied). */
export interface Spot { o: SceneObject; p: ScenePart; body: Body; T: Topo; tri: number; at: V3; /** modelling space → bed */ m: THREE.Matrix4 }
export const frameMatrix = (o: SceneObject): THREE.Matrix4 => new THREE.Matrix4().compose(new THREE.Vector3(...o.pos), new THREE.Quaternion(...o.quat), new THREE.Vector3(1, 1, 1));
export function spotOf(hit: THREE.Intersection): Spot | null {
  const o = get().objects.find((q) => q.id === hit.object.userData.object), p = o?.parts.find((q) => q.id === hit.object.userData.part);
  if (!o || !p || hit.faceIndex == null) return null;
  const body = bodyOf(o, p), T = topoOf(body.positions), m = frameMatrix(o), w = hit.point.clone().applyMatrix4(m.clone().invert());
  const tri = p.cuts ? skinOf(p).leafAt(hit.faceIndex, new THREE.Vector3(w.x / o.scale[0], w.y / o.scale[1], w.z / o.scale[2])) : hit.faceIndex;
  return { o, p, body, T, tri, at: [w.x, w.y, w.z], m };
}
/** Work out what is connected to what before the first tap needs it; takes a moment on large meshes. */
export function warmUp(): void {
  setTimeout(() => { const s = get(), o = s.objects.find((q) => s.selected.includes(q.id)); if (o && s.mode === 'prepare') for (const p of o.parts) topoOf(bodyOf(o, p).positions); }, 60);
}
export const upIn = (o: SceneObject): V3 => { const v = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...o.quat).invert()); return [v.x, v.y, v.z]; };

interface Pick extends Spot { /** what is highlighted */ f: Face; /** what moves: the face, with its engravings if they ride along */ g: Face; field: Field; /** new straight sides instead of longer old ones */ walls: boolean; frame: number[]; centre: V3 }
export type FaceMove = { by?: number; dia?: number; thick?: number; move?: V3; tilt?: [number, number]; size?: [number, number] };

export class FaceTool implements Tool3D {
  private pick: Pick | null = null;
  private over: { o: string; p: string; geo: string; f: Face } | null = null;
  private glow = new Glow(CYAN, 0.34, 3); private hint = new Glow(CYAN, 0.2, 2);
  private live: LiveEdit | null = null; private deep: LiveEdit | null = null;
  private body: PartMesh | null = null; private hidden: PartMesh | null = null;
  private pull: { s0: number; y0: number; x: number; y: number; moved: boolean; d: number } | null = null;
  private value = 0;
  private details = false;

  constructor(private v: View) { v.layer.add(this.glow.group, this.hint.group); }

  enter(): void { this.v.gizmo.setColors(0xff5a67, 0x39ff88, CYAN, 0xffffff); warmUp(); }
  leave(): void { this.clear(); this.hint.hide(); this.over = null; this.v.gizmo.setColors(0xff5a67, 0x39ff88, 0x4aa8ff, CYAN); this.v.gizmo.showX = this.v.gizmo.showY = this.v.gizmo.showZ = true; }
  private clear(): void {
    this.endLive();
    this.pick = null; this.glow.hide(); this.v.label(null); this.v.gizmo.detach();
    if (get().face.info) set((s) => ({ face: { ...s.face, info: null } }));
  }

  /* ---- picking ------------------------------------------------------- */

  hover(x: number, y: number): void {
    const hit = this.v.pickAt(x, y), s = hit && spotOf(hit), bend = get().face.bend;
    if (!s) { this.hint.hide(); this.over = null; this.v.invalidate(); return; }
    if (this.over && this.over.p === s.p.id && this.over.geo === s.p.geo && this.over.f.mask[s.tri]) return;
    const f = faceAt(s.T, s.tri, s.at, bend);
    this.over = { o: s.o.id, p: s.p.id, geo: s.p.geo, f };
    if (this.pick && this.pick.p.id === s.p.id && this.pick.f.mask[s.tri]) this.hint.hide(); else this.outline(this.hint, s.T.pos, f, s.T, s.m);
    this.v.invalidate();
  }
  private outline(g: Glow, P: Float32Array, f: Face, T: Topo, m: THREE.Matrix4): void {
    const tris = new Float32Array(f.tris.length * 9), edges = new Float32Array(f.edges.length * 6), first = new Map<number, number>();
    f.tris.forEach((t, i) => { tris.set(P.subarray(t * 9, t * 9 + 9), i * 9); for (let k = 0; k < 3; k++) first.set(T.vid[t * 3 + k], t * 3 + k); });
    f.edges.forEach((e, i) => { const a = first.get(e.a)! * 3, b = first.get(e.b)! * 3; edges.set(P.subarray(a, a + 3), i * 6); edges.set(P.subarray(b, b + 3), i * 6 + 3); });
    g.show(tris, edges, m);
  }
  private choose(s: Spot): void {
    this.clear();
    const st = get(), f = faceAt(s.T, s.tri, s.at, st.face.bend), all = withDetails(s.T, f), g = st.face.carry ? all : f, walls = f.kind === 'flat' && !squareSides(g) && !st.face.keep;
    // Middle of the face, unless that point lies off the face (rings, round walls).
    const c: V3 = [0, 0, 0];
    for (const t of f.tris) for (let k = 0; k < 9; k++) c[k % 3] += (s.T.pos[t * 9 + k] * s.T.area[t]) / 3 / f.area;
    const frame = frameOf(f.normal, 0, upIn(s.o), s.at);
    this.pick = { ...s, f, g, walls, field: pullField(s.T, g, st.face.keep), frame, centre: c };
    this.details = all !== f;
    if (!st.selected.includes(s.o.id)) set({ selected: [s.o.id] });
    this.outline(this.glow, s.T.pos, f, s.T, s.m); this.hint.hide();
    this.inform(); this.place();
  }
  /** Tell the panel about the face. */
  private inform(): void {
    const { T, f, at, field, frame, walls } = this.pick!, n = f.normal;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const t of f.tris) for (let k = 0; k < 9; k += 3) { const p = T.pos, i = t * 9 + k, x = p[i] * frame[0] + p[i + 1] * frame[1] + p[i + 2] * frame[2], y = p[i] * frame[4] + p[i + 1] * frame[5] + p[i + 2] * frame[6]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const thick = f.kind === 'flat' ? wallAhead(T, [at[0] - n[0] * 0.005, at[1] - n[1] * 0.005, at[2] - n[2] * 0.005], [-n[0], -n[1], -n[2]]) : null;
    set((s) => ({ face: { ...s.face, info: {
      round: f.kind === 'round', dia: f.round ? f.round.r * 2 : undefined, hole: f.round?.hole, thick: thick === null ? undefined : thick + 0.005,
      min: walls || !Number.isFinite(field.min) || f.kind === 'flat' ? undefined : field.min, max: walls || !Number.isFinite(field.max) ? undefined : field.max,
      sloped: f.kind === 'flat' && !squareSides(this.pick!.g), details: this.details, size: [x1 - x0, y1 - y0],
    } } }));
  }
  /** Put the handles on the face for the current mode. */
  private place(): void {
    const k = this.pick, g = this.v.gizmo;
    if (!k) { g.detach(); return; }
    const mode = get().face.mode, at = new THREE.Vector3(...(mode === 'pull' || mode === 'move' ? k.at : k.centre)), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(k.frame).setPosition(0, 0, 0));
    this.v.pivot.position.copy(at.applyMatrix4(k.m));
    this.v.pivot.quaternion.copy(new THREE.Quaternion(...k.o.quat)).multiply(q);
    if (mode === 'move') this.v.pivot.quaternion.identity();
    this.v.pivot.scale.set(1, 1, 1); this.v.pivot.updateMatrixWorld();
    g.setMode(mode === 'tilt' ? 'rotate' : mode === 'size' ? 'scale' : 'translate');
    g.setSpace(mode === 'move' ? 'world' : 'local');
    g.showX = g.showY = mode !== 'pull'; g.showZ = mode !== 'size';
    g.attach(this.v.pivot);
    this.v.invalidate();
  }

  /* ---- live preview --------------------------------------------------- */

  private start(walls: boolean): void {
    if (this.live || !this.pick) return;
    const k = this.pick, mesh = this.v.meshOf(k.o.id, k.p.id);
    this.live = new LiveEdit(k.T, k.g, walls, normalsOf(k.T));
    this.show(this.live, mesh);
    this.hidden = mesh; if (mesh) mesh.visible = false;
  }
  private show(l: LiveEdit, mesh: PartMesh | null): void {
    const k = this.pick!, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(l.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(l.nor, 3));
    if (k.body.paint && mesh) { // carry the colours of the original triangles; new sides take the part's own
      const fil = get().filaments, c = new Uint8Array(l.n * 9), pal = fil.map((f) => { const q = new THREE.Color(f.color); return [q.r * 255, q.g * 255, q.b * 255]; });
      for (let t = 0; t < l.n; t++) { const v = t < k.T.n ? k.body.paint[t] : 0, q = pal[Math.min(pal.length - 1, v ? v - 1 : k.p.slot)]; for (let i = 0; i < 9; i++) c[t * 9 + i] = q[i % 3]; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3, true));
    }
    if (this.body) { this.body.geometry.dispose(); this.v.layer.remove(this.body); }
    this.body = new THREE.Mesh(g, mesh?.material ?? new THREE.MeshStandardMaterial()) as PartMesh;
    this.body.castShadow = this.body.receiveShadow = true; this.body.frustumCulled = false;
    this.body.matrixAutoUpdate = false; this.body.matrix.copy(k.m); this.body.matrixWorldNeedsUpdate = true;
    this.v.layer.add(this.body);
  }
  private endLive(): void {
    if (this.body) { this.body.geometry.dispose(); this.v.layer.remove(this.body); this.body = null; }
    if (this.hidden) { this.hidden.visible = true; this.hidden = null; }
    this.live = this.deep = null; this.value = 0; this.v.label(null);
  }
  /** Copy the working mesh to the screen. */
  private refresh(l: LiveEdit): void {
    for (const n of ['position', 'normal'] as const) {
      const a = this.body!.geometry.getAttribute(n) as THREE.BufferAttribute;
      if (l.touched.length * 6 < l.n) { a.clearUpdateRanges(); for (const t of l.touched) a.addUpdateRange(t * 9, 9); a.addUpdateRange(this.pick!.T.n * 9, (l.n - this.pick!.T.n) * 9); }
      a.needsUpdate = true;
    }
    const k = this.pick!;
    this.outline(this.glow, l.pos, k.f, k.T, k.m);
    this.v.invalidate();
  }
  /** Move the face by d mm along its normal. Returns the distance that was possible. */
  private setPull(d: number): number {
    const k = this.pick!;
    this.start(k.walls);
    let l = this.live!;
    if (!k.walls) {
      d = Math.min(d, k.field.max);
      if (d < k.field.min) {
        // Deeper than the neighbours reach. A flat face can still cut its way in; a round one stops.
        if (k.f.kind === 'round' || get().face.keep) d = k.field.min;
        else { this.deep ??= new LiveEdit(k.T, k.g, true, normalsOf(k.T)); l = this.deep; }
      }
    }
    if (this.body!.geometry.getAttribute('position').array !== l.pos) this.show(l, this.hidden);
    const slot = this.slots(l), n = k.f.normal, straight = l.walls;
    l.move((i, p) => { const j = slot[i] * 3; for (let c = 0; c < 3; c++) p[c] += (straight ? n[c] : k.field.dir[j + c]) * d; });
    this.value = d;
    this.refresh(l);
    return d;
  }
  private order = new WeakMap<LiveEdit, Int32Array>();
  /** LiveEdit and Field list the same corners in their own order. */
  private slots(l: LiveEdit): Int32Array {
    let o = this.order.get(l);
    if (!o) { const at = new Map<number, number>(); this.pick!.field.verts.forEach((v, i) => at.set(v, i)); o = Int32Array.from(l.verts, (v) => at.get(v)!); this.order.set(l, o); }
    return o;
  }
  private setPose(f: (p: THREE.Vector3, s: number) => void): number {
    this.start(false);
    const l = this.live!, w = new THREE.Vector3();
    const share = l.to((_, p, s) => { w.set(p[0], p[1], p[2]); f(w, s); p[0] = w.x; p[1] = w.y; p[2] = w.z; });
    this.refresh(l);
    return share;
  }
  private poses = {
    move: (t: THREE.Vector3) => { const d = t.clone().applyQuaternion(new THREE.Quaternion(...this.pick!.o.quat).invert()); return (p: THREE.Vector3, s: number): void => { p.addScaledVector(d, s); }; },
    /** `q` in the frame of the face */
    tilt: (q: THREE.Quaternion) => { const { F, I, c } = this.local(), one = new THREE.Quaternion(), r = new THREE.Quaternion(); return (p: THREE.Vector3, s: number): void => { r.slerpQuaternions(one, q, s); p.sub(c).applyMatrix4(I).applyQuaternion(r).applyMatrix4(F).add(c); }; },
    size: (x: number, y: number) => { const { F, I, c } = this.local(); return (p: THREE.Vector3, s: number): void => { p.sub(c).applyMatrix4(I); p.x *= 1 + (x - 1) * s; p.y *= 1 + (y - 1) * s; p.applyMatrix4(F).add(c); }; },
  };
  private local(): { F: THREE.Matrix4; I: THREE.Matrix4; c: THREE.Vector3 } { const F = new THREE.Matrix4().fromArray(this.pick!.frame).setPosition(0, 0, 0); return { F, I: F.clone().invert(), c: new THREE.Vector3(...this.pick!.centre) }; }

  /* ---- committing ------------------------------------------------------ */

  private async commit(moved: (at: THREE.Vector3) => void): Promise<void> {
    const k = this.pick!, l = this.deep && this.value < k.field.min ? this.deep : this.live!, d = this.value, at = new THREE.Vector3(...k.at);
    let body: Body = l.result(k.body.paint);
    if (l.walls && Math.abs(d) > 1e-4) {
      const frame = frameOf(k.f.normal, 0, upIn(k.o), k.at), rides = k.g !== k.f, sweep = { ...sweepOf(k.T, k.g, d, frame), frame };
      if (d > 0 && rides) { /* the live mesh is already closed, and its engravings have moved along */ }
      else try {
        body = await busy('Updating the part', async () => {
          if (!rides) return (await solid({ op: d > 0 ? 'join' : 'cut', base: k.body, tools: [sweep] })).parts[0];
          // Too deep for the sides to follow: take the whole layer off, then make the details again further down.
          const { plugs, bosses } = detailSolids(k.T, k.f, k.g), n = k.f.normal, down = (P: Float32Array): Soup => { const q = P.slice(); for (let i = 0; i < q.length; i += 3) { q[i] += n[0] * d; q[i + 1] += n[1] * d; q[i + 2] += n[2] * d; } return { positions: q }; };
          let b: Soup = (await solid({ op: 'cut', base: k.body, tools: [sweep, ...bosses.map((positions) => ({ positions }))] })).parts[0];
          if (plugs.length) b = (await solid({ op: 'cut', base: b, tools: plugs.map(down) })).parts[0];
          return bosses.length ? (await solid({ op: 'join', base: b, tools: bosses.map(down) })).parts[0] : b;
        });
      } catch (e) { if (d < 0) { this.endLive(); this.outline(this.glow, k.T.pos, k.f, k.T, k.m); toast((e as Error).message, 'bad', 7000); this.place(); return; } } // pulling out also works without the kernel
    }
    // Where the picked spot went, and which way the face looks now.
    const X = at.clone().add(new THREE.Vector3(k.frame[0], k.frame[1], k.frame[2])), Y = at.clone().add(new THREE.Vector3(k.frame[4], k.frame[5], k.frame[6]));
    moved(at); moved(X); moved(Y);
    const face = X.sub(at).cross(Y.sub(at)).normalize();
    const world = at.applyMatrix4(k.m), out = face.transformDirection(k.m);
    this.pick = null; // the store update must not look at the old face
    const n = commitPart(k.o.id, k.p.id, body);
    this.endLive();
    if (n) this.again(n.o, k.p.id, world.setZ(world.z + n.lift), out);
  }
  /** Pick the same face again on the finished part. */
  private again(o: SceneObject, part: string, world: THREE.Vector3, out: THREE.Vector3): void {
    const p = o.parts.find((q) => q.id === part)!, g = geos.get(p.geo)!, m = frameMatrix(o), at = world.clone().applyMatrix4(m.clone().invert());
    const hit = tree(g).closestPointToPoint(at, { point: new THREE.Vector3(), distance: 0, faceIndex: -1 } as never) as { point: THREE.Vector3; distance: number; faceIndex: number } | null;
    if (!hit || hit.faceIndex < 0) { this.clear(); return; }
    const body = bodyOf(o, p), T = topoOf(body.positions), want = out.clone().transformDirection(m.clone().invert());
    // On an edge the closest triangle may belong to a neighbour: prefer one that faces the right way.
    let tri = hit.faceIndex;
    if (T.nor[tri * 3] * want.x + T.nor[tri * 3 + 1] * want.y + T.nor[tri * 3 + 2] * want.z < 0.9) for (let k = 0; k < 3; k++) for (let c = T.start[T.vid[tri * 3 + k]]; c < T.start[T.vid[tri * 3 + k] + 1]; c++) { const t = Math.floor(T.corners[c] / 3); if (T.nor[t * 3] * want.x + T.nor[t * 3 + 1] * want.y + T.nor[t * 3 + 2] * want.z > 0.99) tri = t; }
    this.choose({ o, p, body, T, tri, at: [hit.point.x, hit.point.y, hit.point.z], m });
  }
  /** Exact values typed into the panel. */
  async apply(v: FaceMove): Promise<void> {
    const k = this.pick;
    if (!k || get().busy !== null) return;
    const n = new THREE.Vector3(...k.f.normal);
    if (v.dia !== undefined && k.f.round) {
      let u = 0;
      for (let i = 0; i < k.field.dir.length; i += 3) u += Math.hypot(k.field.dir[i], k.field.dir[i + 1], k.field.dir[i + 2]);
      v = { by: ((v.dia / 2 - k.f.round.r) / (u / k.field.verts.length)) * (k.f.round.hole ? -1 : 1) };
    } else if (v.thick !== undefined && get().face.info?.thick !== undefined) v = { by: v.thick - get().face.info!.thick! };
    if (v.by !== undefined) {
      const d = this.setPull(v.by);
      if (Math.abs(d - v.by) > 0.01) toast(`Stopped after ${d.toFixed(2)} mm, where the neighbouring faces run out.`, 'warn');
      if (Math.abs(d) < 1e-4) { this.endLive(); return; }
      await this.commit((p) => p.addScaledVector(n, d));
      return;
    }
    const pose = v.move ? this.poses.move(new THREE.Vector3(...v.move)) : v.tilt ? this.poses.tilt(new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(v.tilt[0]), THREE.MathUtils.degToRad(v.tilt[1]), 0))) : this.poses.size(...(v.size ?? [1, 1]));
    const share = this.setPose(pose);
    if (share < 0.999) toast('Stopped where the sides would fold over each other.', 'warn');
    if (share > 0) await this.commit((p) => pose(p, share)); else this.endLive();
  }

  /* ---- pointer ----------------------------------------------------------- */

  /** Distance along the arrow that is closest to the pointer. */
  private along(x: number, y: number): number | null {
    const k = this.pick!, a = new THREE.Vector3(...k.at).applyMatrix4(k.m), n = new THREE.Vector3(...k.f.normal).transformDirection(k.m), r = this.v.rayAt(x, y);
    const b = n.dot(r.direction), w = a.clone().sub(r.origin), q = 1 - b * b;
    return q < 0.03 ? null : (b * r.direction.dot(w) - n.dot(w)) / q;
  }
  down(e: PointerEvent, hit: THREE.Intersection | null): boolean {
    if (get().busy !== null) return true;
    if (get().face.mode !== 'pull' || !hit) return false;
    const s = spotOf(hit);
    if (!s) return false;
    const mine = this.pick?.p.id === s.p.id && this.pick.p.geo === s.p.geo && this.pick.f.mask[s.tri];
    if (e.pointerType !== 'mouse' && !mine) return false; // on touch, the first tap picks and dragging elsewhere turns the view
    if (!mine) this.choose(s); else if (this.pick) { this.pick.at = s.at; this.place(); }
    this.pull = { s0: this.along(e.clientX, e.clientY) ?? 0, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, d: 0 };
    return true;
  }
  drag(e: PointerEvent): void {
    const p = this.pull;
    if (!p || !this.pick) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
    p.moved = true;
    const s = this.along(e.clientX, e.clientY), at = new THREE.Vector3(...this.pick.at).applyMatrix4(this.pick.m);
    this.go(s === null ? (p.y0 - e.clientY) * this.v.pixel(at) : s - p.s0);
  }
  private go(d: number): void {
    if (get().snap) d = Math.round(d * 2) / 2;
    d = this.setPull(d);
    const k = this.pick!, tip = new THREE.Vector3(...k.at).addScaledVector(new THREE.Vector3(...k.f.normal), d).applyMatrix4(k.m);
    this.v.pivot.position.copy(tip); this.v.pivot.updateMatrixWorld(); // the arrow rides on the face, also when it is snapped or stopped
    const r = k.f.round, t = get().face.info?.thick;
    this.v.label(`${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} mm${r ? `  ⌀ ${(2 * (r.r + (r.hole ? -d : d))).toFixed(2)}` : t !== undefined && t + d > 0 ? `  = ${(t + d).toFixed(2)}` : ''}`, tip);
  }
  up(): void {
    const p = this.pull;
    this.pull = null;
    if (!p?.moved || !this.pick) return;
    this.finish();
  }
  private finish(): void {
    const d = this.value, k = this.pick!;
    if (Math.abs(d) < 1e-4) { this.endLive(); this.outline(this.glow, k.T.pos, k.f, k.T, k.m); this.place(); return; }
    void this.commit((p) => p.addScaledVector(new THREE.Vector3(...k.f.normal), d));
  }
  tap(hit: THREE.Intersection | null): void { const s = hit && spotOf(hit); if (s) this.choose(s); else this.clear(); this.v.invalidate(); }

  /* ---- handles ------------------------------------------------------------- */

  private from = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  gizmoStart(): void { this.pull = null; const g = this.v.gizmo, s = get().snap; g.setTranslationSnap(null); g.setRotationSnap(s ? THREE.MathUtils.degToRad(1) : null); g.setScaleSnap(null); this.from.p.copy(this.v.pivot.position); this.from.q.copy(this.v.pivot.quaternion); }
  gizmoMove(): void {
    const k = this.pick, v = this.v, mode = get().face.mode;
    if (!k) return;
    const t = v.pivot.position.clone().sub(this.from.p);
    if (mode === 'pull') { this.go(t.dot(new THREE.Vector3(...k.f.normal).transformDirection(k.m))); return; }
    if (mode === 'move') {
      if (get().snap) t.set(Math.round(t.x * 2) / 2, Math.round(t.y * 2) / 2, Math.round(t.z * 2) / 2);
      const f = this.poses.move(t), s = this.setPose(f);
      v.pivot.position.copy(this.from.p).addScaledVector(t, s); v.pivot.updateMatrixWorld();
      this.last = { f, s }; v.label([t.x, t.y, t.z].map((x, i) => (Math.abs(x * s) > 0.004 ? `${'XYZ'[i]} ${(x * s).toFixed(2)}` : '')).filter(Boolean).join('  ') || '0', v.pivot.position);
    } else if (mode === 'tilt') {
      const q = this.from.q.clone().invert().multiply(v.pivot.quaternion), f = this.poses.tilt(q), s = this.setPose(f);
      this.last = { f, s }; v.label(`${THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(q.w))) * s).toFixed(1)}°`, v.pivot.position);
    } else {
      // One arrow stretches one way; the patch between them scales both alike, by how far it is dragged from the middle.
      const c = v.pivot.scale, g = v.gizmo as unknown as { pointStart: THREE.Vector3; pointEnd: THREE.Vector3 }, both = (v.gizmo.axis ?? '').length > 1, q = both ? (g.pointEnd.dot(g.pointStart) > 0 ? g.pointEnd.length() / Math.max(1e-6, g.pointStart.length()) : 0) : 1, x = Math.max(0.02, both ? q : c.x), y = Math.max(0.02, both ? q : c.y), f = this.poses.size(x, y), s = this.setPose(f), i = get().face.info!;
      this.last = { f, s }; v.label(`${(i.size[0] * (1 + (x - 1) * s)).toFixed(2)} × ${(i.size[1] * (1 + (y - 1) * s)).toFixed(2)} mm`, v.pivot.position);
    }
  }
  private last: { f: (p: THREE.Vector3, s: number) => void; s: number } | null = null;
  gizmoEnd(): void {
    if (!this.pick || !this.live) return;
    if (get().face.mode === 'pull') { this.finish(); return; }
    const l = this.last;
    this.last = null;
    if (!l || l.s <= 0) { this.endLive(); this.place(); return; }
    void this.commit((p) => l.f(p, l.s));
  }

  sync(s: State, p: State | null): void {
    if (this.pick) {
      const o = s.objects.find((q) => q.id === this.pick!.o.id), q = o?.parts.find((w) => w.id === this.pick!.p.id);
      if (!q || q.geo !== this.pick.p.geo || q.cuts !== this.pick.p.cuts || o!.scale.join() !== this.pick.o.scale.join()) this.clear(); // undone, deleted or changed elsewhere
      else if (o !== this.pick.o) { this.pick.o = o!; this.pick.p = q; this.pick.m = frameMatrix(o!); this.outline(this.glow, this.pick.T.pos, this.pick.f, this.pick.T, this.pick.m); }
    }
    if (p && this.pick && (s.face.keep !== p.face.keep || s.face.bend !== p.face.bend || s.face.carry !== p.face.carry)) { const { o, p: q, body, T, tri, at, m } = this.pick; this.choose({ o, p: q, body, T, tri, at, m }); }
    else if (!p || s.face.mode !== p.face.mode) this.place();
    if (p && s.face.bend !== p.face.bend) this.over = null;
  }
}
