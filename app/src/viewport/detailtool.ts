/**
 * detailtool.ts: put a hole, a shape, lettering or a picture on a surface.
 *
 * Tap a face to place the shape, drag it to move it, turn it with the ring. Nothing changes until
 * it is applied; what is shown until then is a preview built from the same outlines.
 */
import * as THREE from 'three';
import { applyDetail, actOf, layersOf, reach } from '../app/detail';
import { Face, faceAt } from '../app/face';
import { busy, commitObject } from '../app/model';
import { boundsOf, extruded, Layer } from '../app/outline';
import { extent } from '../app/plane';
import { get, set, State, toast } from '../app/store';
import { wallAhead } from '../app/topology';
import { frameOf, V3 } from '../engine/solid';
import { frameMatrix, Glow, Spot, spotOf, Tool3D, upIn, View, warmUp } from './facetool';

export type DetailMove = { x?: number; y?: number; centre?: true; apply?: true; drop?: true };
interface Place extends Spot { f: Face; /** plane of the face with its origin in the middle of it */ F: THREE.Matrix4; bulge: number; deep: number; thick: number | null }

export class DetailTool implements Tool3D {
  private place: Place | null = null;
  private ghost: Place | null = null;
  private xy = new THREE.Vector2();
  private layers: Layer[] = [];
  private box: [number, number, number, number] = [0, 0, 0, 0];
  private group = new THREE.Group();
  private lines = new Glow(0x22e6ff, 0.001, 3);
  private body = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.04, side: THREE.DoubleSide }));
  private grab: { dx: number; dy: number; x: number; y: number; moved: boolean } | null = null;
  private serial = 0;

  constructor(private v: View) {
    this.group.add(this.body, this.lines.group); this.group.visible = false; this.group.matrixAutoUpdate = false; this.body.castShadow = true; this.body.frustumCulled = false; this.body.renderOrder = 3;
    v.layer.add(this.group);
  }
  enter(): void { this.v.gizmo.setColors(0xff5a67, 0x39ff88, 0x22e6ff, 0xffffff); warmUp(); void this.reshape(); }
  leave(): void { this.clear(); this.ghost = null; this.group.visible = false; const g = this.v.gizmo; g.setColors(0xff5a67, 0x39ff88, 0x4aa8ff, 0x22e6ff); g.showX = g.showY = g.showZ = true; this.v.canvas.style.cursor = ''; }
  private clear(): void { this.place = null; this.grab = null; this.group.visible = false; this.v.gizmo.detach(); this.v.label(null); if (get().placed) set({ placed: null }); }

  /* ---- where ------------------------------------------------------------- */

  private spot(s: Spot, old?: Place | null): Place {
    if (old && old.p.id === s.p.id && old.p.geo === s.p.geo && old.f.kind === 'flat' && old.f.mask[s.tri]) return { ...old, ...s }; // same flat face: same plane
    const f = faceAt(s.T, s.tri, s.at, 25), n: V3 = [s.T.nor[s.tri * 3], s.T.nor[s.tri * 3 + 1], s.T.nor[s.tri * 3 + 2]], F = new THREE.Matrix4().fromArray(frameOf(n, 0, upIn(s.o), s.at));
    if (f.kind === 'flat') { // measure from the middle of the face
      const I = F.clone().invert(), p = new THREE.Vector3(), b = new THREE.Box3();
      for (const t of f.tris) for (let k = 0; k < 9; k += 3) b.expandByPoint(p.fromArray(s.T.pos, t * 9 + k).applyMatrix4(I));
      F.setPosition(b.getCenter(p).applyMatrix4(F));
    }
    const [lo, hi] = extent(s.body.positions, n), thick = wallAhead(s.T, [s.at[0] - n[0] * 0.005, s.at[1] - n[1] * 0.005, s.at[2] - n[2] * 0.005], [-n[0], -n[1], -n[2]]);
    return { ...s, f, F, bulge: 0, deep: hi - lo + 2, thick: thick === null ? null : thick + 0.005 };
  }
  /** How far a curved surface bends away below the edge of the shape. */
  private bulgeOf(p: Place): number {
    if (p.f.kind === 'flat') return 0;
    const [a, b, c, d] = this.box, w = Math.hypot(Math.max(-a, c), Math.max(-b, d)), r = p.f.round?.r ?? Math.max(w, 5);
    return w >= r ? r : r - Math.sqrt(r * r - w * w);
  }
  private put(p: Place, x: number, y: number, commit: boolean): void {
    if (get().snap && p.f.kind === 'flat') { x = Math.round(x * 2) / 2; y = Math.round(y * 2) / 2; }
    this.xy.set(x, y);
    p.bulge = this.bulgeOf(p);
    if (commit) { this.place = p; set({ placed: { x, y, round: p.f.kind !== 'flat', thick: p.thick } }); } else this.ghost = p;
    this.draw();
  }
  /** Plane of the shape → part, with its position and rotation. */
  private frame(p: Place): THREE.Matrix4 { return p.F.clone().multiply(new THREE.Matrix4().makeTranslation(this.xy.x, this.xy.y, 0)).multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(get().detail.turn))); }
  private inPlane(p: Place, at: THREE.Vector3): THREE.Vector3 { return at.clone().applyMatrix4(p.m.clone().multiply(p.F).invert()); }

  /* ---- what --------------------------------------------------------------- */

  private async reshape(): Promise<void> {
    const n = ++this.serial, d = get().detail, p = this.place ?? this.ghost;
    let l: Layer[];
    try { l = await layersOf(d, p?.deep ?? 20); } catch (e) { toast((e as Error).message, 'bad'); l = []; }
    if (n !== this.serial) return;
    this.layers = l; this.version++; this.box = l.length ? boundsOf(l.flatMap((q) => q.loops.map((w) => (q.top ? w.map(([x, y]) => [x * q.top!, y * q.top!] as [number, number]) : w)))) : [0, 0, 0, 0];
    if (this.place) { this.place.bulge = this.bulgeOf(this.place); this.build(); }
    this.draw();
  }
  private built = ''; private version = 0;
  /** Preview mesh: the real extrusion when raised, a dark patch with its outline when cut in. */
  private build(): void {
    const d = get().detail, p = this.place ?? this.ghost;
    if (!p) return;
    const act = actOf(d), key = [this.version, act, d.height, d.depth, d.through, d.slot, p.bulge.toFixed(2), p.deep.toFixed(1), p.p.slot, p.f.kind].join();
    if (key === this.built) return;
    this.built = key;
    const raise = act === 'raise', at: number[] = [], line: number[] = [];
    for (const l of this.layers) {
      const { z0, z1 } = reach(d, l, p.deep, p.bulge), top = raise ? z1 : p.f.kind === 'flat' ? 0.02 : z1;
      for (const v of raise ? extruded(l, z0, z1) : extruded({ loops: l.loops.map((q) => q.map(([x, y]) => [x * (l.top ?? 1), y * (l.top ?? 1)])) }, p.f.kind === 'flat' ? 0.01 : -p.bulge - 0.05, top)) at.push(v);
      for (const q of l.loops) q.forEach(([x, y], i) => { const [a, b] = q[(i + 1) % q.length], s = l.top ?? 1; line.push(x * s, y * s, top, a * s, b * s, top); });
    }
    this.body.geometry.dispose(); this.body.geometry = new THREE.BufferGeometry(); this.body.geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); this.body.geometry.computeVertexNormals();
    const fil = get().filaments, m = this.body.material as THREE.MeshStandardMaterial;
    m.color.set(act === 'cut' ? '#0c0c0e' : fil[Math.min(fil.length - 1, d.slot ?? p.p.slot)]?.color ?? '#ccc');
    m.transparent = act !== 'raise'; m.opacity = act === 'cut' ? 0.62 : 1; m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -6; m.needsUpdate = true;
    this.lines.show(new Float32Array(9), new Float32Array(line), new THREE.Matrix4());
  }
  private draw(): void {
    const p = this.place ?? this.ghost;
    if (!p || !this.layers.length) { this.group.visible = false; this.v.gizmo.detach(); this.v.invalidate(); return; }
    this.build();
    this.group.matrix.copy(p.m).multiply(this.frame(p)); this.group.matrixWorldNeedsUpdate = true; this.group.visible = true;
    const g = this.v.gizmo;
    if (this.place && !this.grab) {
      if (!g.dragging) {
        this.group.matrix.decompose(this.v.pivot.position, this.v.pivot.quaternion, this.v.pivot.scale); this.v.pivot.updateMatrixWorld();
        g.setMode('rotate'); g.setSpace('local'); g.showX = g.showY = false; g.showZ = true; g.attach(this.v.pivot);
      }
    } else if (!g.dragging) g.detach();
    this.v.invalidate();
  }

  async apply(v: DetailMove): Promise<void> {
    const p = this.place;
    if (!p || get().busy !== null) return;
    if (v.drop) { this.clear(); this.v.invalidate(); return; }
    if (v.centre) this.put(p, 0, 0, true);
    if (v.x !== undefined || v.y !== undefined) { const snap = get().snap; set({ snap: false }); this.put(p, v.x ?? this.xy.x, v.y ?? this.xy.y, true); set({ snap }); }
    if (!v.apply || !this.layers.length) return;
    const d = get().detail, frame = this.frame(p).toArray(), layers = await layersOf(d, p.deep);
    try {
      const parts = await busy(actOf(d) === 'raise' ? 'Adding the shape' : 'Cutting the shape', () => applyDetail(p.o, p.p.id, d, layers, frame, p.deep, p.bulge));
      this.clear();
      commitObject(p.o.id, parts);
    } catch (e) { toast((e as Error).message, 'bad', 7000); }
  }

  /* ---- pointer --------------------------------------------------------------- */

  hover(x: number, y: number): void {
    if (this.place) { const on = !!this.over(x, y); this.v.canvas.style.cursor = on ? 'move' : ''; return; }
    const hit = this.v.pickAt(x, y), s = hit && spotOf(hit);
    if (!s) { if (this.ghost) { this.ghost = null; this.draw(); } return; }
    const p = this.spot(s, this.ghost), q = this.inPlane(p, hit.point);
    this.put(p, q.x, q.y, false);
  }
  /** Point in the plane of the face if the pointer is on the placed shape. */
  private over(x: number, y: number, slack = 6): THREE.Vector3 | null {
    const p = this.place;
    if (!p) return null;
    const M = p.m.clone().multiply(p.F), n = new THREE.Vector3(0, 0, 1).transformDirection(M), o = new THREE.Vector3().setFromMatrixPosition(M), at = this.v.rayAt(x, y).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, o), new THREE.Vector3());
    if (!at) return null;
    const q = at.clone().applyMatrix4(M.clone().invert()), e = slack * this.v.pixel(at), a = -THREE.MathUtils.degToRad(get().detail.turn), dx = q.x - this.xy.x, dy = q.y - this.xy.y, u = dx * Math.cos(a) - dy * Math.sin(a), w = dx * Math.sin(a) + dy * Math.cos(a), [x0, y0, x1, y1] = this.box;
    return u > x0 - e && u < x1 + e && w > y0 - e && w < y1 + e ? q : null;
  }
  down(e: PointerEvent): boolean {
    if (get().busy !== null) return true;
    const q = this.over(e.clientX, e.clientY, e.pointerType === 'mouse' ? 6 : 18);
    if (!q) return false;
    this.grab = { dx: this.xy.x - q.x, dy: this.xy.y - q.y, x: e.clientX, y: e.clientY, moved: false };
    return true;
  }
  drag(e: PointerEvent): void {
    const g = this.grab, p = this.place;
    if (!g || !p || (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4)) return;
    g.moved = true;
    const hit = this.v.pickAt(e.clientX, e.clientY), s = hit && spotOf(hit);
    if (!s) { // past the edge: keep sliding in the same plane
      const M = p.m.clone().multiply(p.F), at = this.v.rayAt(e.clientX, e.clientY).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).transformDirection(M), new THREE.Vector3().setFromMatrixPosition(M)), new THREE.Vector3());
      if (at) { const q = this.inPlane(p, at); this.put(p, q.x + g.dx, q.y + g.dy, true); }
      return;
    }
    const n = this.spot(s, p), q = this.inPlane(n, hit.point);
    if (n.F !== p.F) g.dx = g.dy = 0; // on another face the shape hangs from the pointer
    this.put(n, q.x + g.dx, q.y + g.dy, true);
    if (n.f.kind === 'flat') this.v.label(`X ${this.xy.x.toFixed(1)}  Y ${this.xy.y.toFixed(1)}`, new THREE.Vector3().setFromMatrixPosition(this.group.matrix));
  }
  up(): void { this.grab = null; this.v.label(null); this.draw(); }
  tap(hit: THREE.Intersection | null): void {
    const s = hit && spotOf(hit);
    if (!s || get().busy !== null) return;
    this.ghost = null;
    if (!get().selected.includes(s.o.id)) set({ selected: [s.o.id] });
    const p = this.spot(s), q = this.inPlane(p, hit.point), fresh = p.deep !== (this.place?.deep ?? 20);
    this.put(p, q.x, q.y, true);
    if (fresh && get().detail.shape === 'screw') void this.reshape();
  }

  private turn0 = 0; private q0 = new THREE.Quaternion();
  gizmoStart(): void { this.turn0 = get().detail.turn; this.q0.copy(this.v.pivot.quaternion); this.v.gizmo.setRotationSnap(get().snap ? THREE.MathUtils.degToRad(5) : null); }
  gizmoMove(): void {
    if (!this.place) return;
    const q = this.q0.clone().invert().multiply(this.v.pivot.quaternion), a = THREE.MathUtils.radToDeg(2 * Math.atan2(q.z, q.w));
    let t = Math.round((this.turn0 + a) * 10) / 10;
    t = ((((t + 180) % 360) + 360) % 360) - 180;
    set((s) => ({ detail: { ...s.detail, turn: t } }));
    this.v.label(`${t.toFixed(0)}°`, this.v.pivot.position);
  }
  gizmoEnd(): void { this.v.label(null); this.draw(); }

  sync(s: State, p: State | null): void {
    if (p && s.objects !== p.objects && this.place) {
      const o = s.objects.find((q) => q.id === this.place!.o.id), part = o?.parts.find((q) => q.id === this.place!.p.id);
      if (!o || part?.geo !== this.place.p.geo || o.scale.join() !== this.place.o.scale.join()) this.clear();
      else if (o !== this.place.o) { this.place.o = o; this.place.m = frameMatrix(o); this.draw(); }
    }
    if (p && s.objects !== p.objects) this.ghost = null;
    if (!p || s.detail === p.detail) { if (p && s.filaments !== p.filaments) { this.built = ''; this.draw(); } return; }
    const a = s.detail, b = p.detail, same = (Object.keys(a) as (keyof typeof a)[]).every((k) => a[k] === b[k] || ['act', 'height', 'slot', 'turn'].includes(k) || (k === 'depth' || k === 'through' ? a.shape !== 'screw' : false));
    if (same) this.draw(); else void this.reshape();
  }
}
