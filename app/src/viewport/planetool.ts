/**
 * planetool.ts: the plane behind two tools.
 *
 *   Lengthen  pull the two sides of the plane apart; the gap is filled with the same cross-section
 *   Cut       take the object apart at the plane
 *
 * The plane is kept in bed space: unit normal `N` and distance `at` along it. A bright line shows
 * where it passes through the object; tapping the object moves the plane there.
 */
import * as THREE from 'three';
import { pack } from '../app/actions';
import { bodyOf, busy, commitObject } from '../app/model';
import { divide, extent, lengthen, section, turned } from '../app/plane';
import { hooks } from '../app/slicer';
import { dropped, edit, get, SceneObject, set, State, toast } from '../app/store';
import { frameOf, V3 } from '../engine/solid';
import { frameMatrix, Glow, PartMesh, spotOf, Tool3D, View } from './facetool';

export type PlaneMove = { by?: number; length?: number; at?: number; lean?: [number, number]; cut?: true };
const dirOf = (a: 'x' | 'y' | 'z'): THREE.Vector3 => new THREE.Vector3(+(a === 'x'), +(a === 'y'), +(a === 'z'));
const deg = THREE.MathUtils.radToDeg, rad = THREE.MathUtils.degToRad;

export class PlaneTool implements Tool3D {
  private o: SceneObject | null = null;
  private N = new THREE.Vector3(0, 0, 1);
  /** direction before leaning, and two directions across it: leaning turns around these */
  private base = { n: new THREE.Vector3(0, 0, 1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) };
  private at = 0; private lo = 0; private hi = 0;
  private centre = new THREE.Vector3();
  private glow = new Glow(0x22e6ff, 0.1, 3);
  private lines: Float32Array = new Float32Array(0);
  /** the object shown in two halves while it is being lengthened */
  private twin: { group: THREE.Group; far: THREE.Group; walls: { mesh: THREE.Mesh; seg: Float32Array }[]; clip: [THREE.Plane, THREE.Plane]; hidden: PartMesh[] } | null = null;
  private by = 0;
  private grab: { x: number; y: number; at: number; s: number; p: THREE.Vector3 } | null = null;
  private near = false;

  constructor(private v: View, private kind: 'stretch' | 'cut') { v.layer.add(this.glow.group); }

  enter(): void {
    this.v.gizmo.setColors(0xff5a67, 0x39ff88, 0x22e6ff, 0xffffff);
    const s = get(), o = s.objects.find((q) => s.selected.includes(q.id)) ?? s.objects[0];
    this.o = null;
    if (o) this.take(o, true);
  }
  leave(): void {
    this.endTwin(); this.glow.hide(); this.v.gizmo.detach(); this.v.label(null); this.v.canvas.style.cursor = '';
    this.v.gizmo.setColors(0xff5a67, 0x39ff88, 0x4aa8ff, 0x22e6ff); this.v.gizmo.showX = this.v.gizmo.showY = this.v.gizmo.showZ = true;
    this.o = null;
    set((s) => ({ plane: { ...s.plane, tilt: false, info: null } }));
  }

  /* ---- where the plane is ---------------------------------------------- */

  /** Work on this object; `fresh` puts the plane across its middle. */
  private take(o: SceneObject, fresh: boolean): void {
    this.o = o;
    if (!get().selected.includes(o.id)) set({ selected: [o.id] });
    if (fresh) {
      const size = (['x', 'y', 'z'] as const).map((a) => { this.N.copy(dirOf(a)); this.measure(); return { a, l: this.hi - this.lo }; });
      const axis = this.kind === 'cut' ? 'z' : size.reduce((m, q) => (q.l > m.l + 0.01 ? q : m), size[2]).a;
      this.aim(dirOf(axis));
      set((s) => ({ plane: { ...s.plane, axis, tilt: false } }));
    }
    this.measure();
    if (fresh) this.at = (this.lo + this.hi) / 2;
    this.draw();
  }
  private aim(n: THREE.Vector3): void {
    const f = frameOf([n.x, n.y, n.z], 0);
    this.base = { n: n.clone(), u: new THREE.Vector3(f[0], f[1], f[2]), v: new THREE.Vector3(f[4], f[5], f[6]) };
    this.N.copy(n);
  }
  private get lean(): [number, number] { const { n, u, v } = this.base; return [deg(Math.atan2(-this.N.dot(v), this.N.dot(n))), deg(Math.asin(Math.max(-1, Math.min(1, this.N.dot(u)))))]; }
  /** Plane in the object's modelling space. */
  private local(): { n: V3; d: number } {
    const n = this.N.clone().applyQuaternion(new THREE.Quaternion(...this.o!.quat).invert());
    return { n: [n.x, n.y, n.z], d: this.at - this.N.dot(new THREE.Vector3(...this.o!.pos)) };
  }
  private measure(): void {
    this.at = 0;
    const { n, d } = this.local();
    this.lo = Infinity; this.hi = -Infinity;
    for (const p of this.o!.parts) { const [a, b] = extent(bodyOf(this.o!, p).positions, n); this.lo = Math.min(this.lo, a - d); this.hi = Math.max(this.hi, b - d); }
  }
  private put(at: number): void { const e = Math.min(0.05, (this.hi - this.lo) / 4); this.at = Math.max(this.lo + e, Math.min(this.hi - e, at)); }
  private draw(): void {
    const o = this.o;
    if (!o) return;
    const { n, d } = this.local(), all = o.parts.map((p) => section(bodyOf(o, p).positions, n, d).seg), m = frameMatrix(o);
    const lines = new Float32Array(all.reduce((a, s) => a + s.length, 0));
    all.reduce((a, s) => { lines.set(s, a); return a + s.length; }, 0);
    const F = frameOf(n, d), X = new THREE.Vector3(F[0], F[1], F[2]), Y = new THREE.Vector3(F[4], F[5], F[6]), O = new THREE.Vector3(F[12], F[13], F[14]), p = new THREE.Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < lines.length; i += 3) { p.fromArray(lines, i).sub(O); const x = p.dot(X), y = p.dot(Y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < x0) { this.glow.hide(); this.v.gizmo.detach(); return; }
    const e = Math.max(3, Math.max(x1 - x0, y1 - y0) * 0.12), at = (x: number, y: number): THREE.Vector3 => O.clone().addScaledVector(X, x).addScaledVector(Y, y);
    const [a, b, c, q] = [at(x0 - e, y0 - e), at(x1 + e, y0 - e), at(x1 + e, y1 + e), at(x0 - e, y1 + e)];
    this.glow.show(new Float32Array([a, b, c, a, c, q].flatMap((w) => w.toArray())), lines, m);
    this.lines = lines;
    this.centre.copy(at((x0 + x1) / 2, (y0 + y1) / 2)).applyMatrix4(m);
    this.place();
    const lean = this.lean.map((w) => (Math.abs(w) < 0.005 ? 0 : w)) as [number, number];
    set((s) => ({ plane: { ...s.plane, info: { at: this.at - this.lo, length: this.hi - this.lo, lean } } }));
    this.v.invalidate();
  }
  private place(): void {
    const g = this.v.gizmo, tilt = get().plane.tilt;
    if (g.dragging) return;
    this.v.pivot.position.copy(this.centre);
    this.v.pivot.quaternion.setFromRotationMatrix(new THREE.Matrix4().fromArray(frameOf([this.N.x, this.N.y, this.N.z], 0)));
    this.v.pivot.scale.set(1, 1, 1); this.v.pivot.updateMatrixWorld();
    g.setMode(tilt ? 'rotate' : 'translate'); g.setSpace('local');
    g.showX = g.showY = tilt; g.showZ = !tilt;
    g.attach(this.v.pivot);
  }

  /* ---- lengthening, live ------------------------------------------------ */

  private startTwin(): NonNullable<PlaneTool['twin']> {
    if (this.twin) return this.twin;
    const o = this.o!, { n, d } = this.local(), m = frameMatrix(o), group = new THREE.Group(), far = new THREE.Group(), clip: [THREE.Plane, THREE.Plane] = [new THREE.Plane(), new THREE.Plane()], hidden: PartMesh[] = [], walls: { mesh: THREE.Mesh; seg: Float32Array }[] = [];
    group.add(far);
    for (const p of o.parts) {
      const mesh = this.v.meshOf(o.id, p.id);
      if (!mesh) continue;
      for (const [i, to] of [group, far].entries()) {
        const mat = mesh.material.clone(); mat.clippingPlanes = [clip[i]]; mat.clipShadows = true; mat.side = THREE.DoubleSide;
        const q = new THREE.Mesh(mesh.geometry, mat); q.matrixAutoUpdate = false; q.matrix.copy(mesh.matrixWorld); q.castShadow = q.receiveShadow = true; q.frustumCulled = false;
        to.add(q);
      }
      const { seg, out } = section(bodyOf(o, p).positions, n, d);
      if (seg.length) {
        const w = new THREE.Vector3(), S = new Float32Array(seg.length), g = new THREE.BufferGeometry(), nor = new Float32Array((seg.length / 6) * 18);
        for (let i = 0; i < seg.length; i += 3) w.fromArray(seg, i).applyMatrix4(m).toArray(S, i);
        for (let i = 0; i < out.length; i += 3) { w.fromArray(out, i).transformDirection(m); for (let k = 0; k < 6; k++) w.toArray(nor, i * 6 + k * 3); }
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nor.length), 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        const mat = mesh.material.clone(); mat.vertexColors = false; mat.color.set(get().filaments[Math.min(p.slot, get().filaments.length - 1)]?.color ?? '#ccc'); mat.side = THREE.DoubleSide;
        const wall = new THREE.Mesh(g, mat); wall.frustumCulled = false; wall.castShadow = wall.receiveShadow = true;
        group.add(wall); walls.push({ mesh: wall, seg: S });
      }
      mesh.visible = false; hidden.push(mesh);
    }
    this.v.layer.add(group);
    return (this.twin = { group, far, walls, clip, hidden });
  }
  private spread(by: number): number {
    by = Math.max(by, this.at - this.hi + 0.05);
    const t = this.startTwin(), N = this.N, w = N.clone().multiplyScalar(Math.max(0, by));
    t.far.position.copy(N).multiplyScalar(by);
    t.clip[0].set(N.clone().negate(), this.at); t.clip[1].set(N.clone(), -(this.at + Math.max(0, by)));
    for (const { mesh, seg } of t.walls) {
      const a = mesh.geometry.getAttribute('position') as THREE.BufferAttribute, P = a.array as Float32Array;
      mesh.visible = by > 0;
      for (let i = 0, k = 0; i < seg.length; i += 6) for (const [q, up] of [[0, 0], [3, 0], [3, 1], [0, 0], [3, 1], [0, 1]] as const) { P[k++] = seg[i + q] + w.x * up; P[k++] = seg[i + q + 1] + w.y * up; P[k++] = seg[i + q + 2] + w.z * up; }
      a.needsUpdate = true;
    }
    this.by = by;
    this.v.pivot.position.copy(this.centre).addScaledVector(N, by); this.v.pivot.updateMatrixWorld();
    this.v.label(`${by >= 0 ? '+' : '−'}${Math.abs(by).toFixed(2)} mm  = ${(this.hi - this.lo + by).toFixed(2)}`, this.v.pivot.position);
    this.v.invalidate();
    return by;
  }
  private endTwin(): void {
    const t = this.twin;
    if (!t) return;
    t.group.traverse((q) => { if (q instanceof THREE.Mesh) (q.material as THREE.Material).dispose(); });
    for (const w of t.walls) w.mesh.geometry.dispose();
    this.v.layer.remove(t.group);
    for (const m of t.hidden) m.visible = true;
    this.twin = null; this.by = 0; this.v.label(null);
  }

  /* ---- results ------------------------------------------------------------ */

  private async stretch(by: number): Promise<void> {
    const o = this.o, { n, d } = this.local();
    if (!o || Math.abs(by) < 1e-3) { this.endTwin(); this.draw(); return; }
    this.spread(by); by = this.by;
    try {
      const parts = await busy(by > 0 ? 'Making it longer' : 'Making it shorter', () => lengthen(o, n, d, by)), at = this.at;
      this.o = null; // the store update must not look at the old plane
      const r = commitObject(o.id, parts);
      this.endTwin();
      if (r) { this.o = r.o; this.measure(); this.put(at + this.N.z * r.lift); this.draw(); }
    } catch (e) { this.o = o; this.endTwin(); this.draw(); toast((e as Error).message, 'bad', 7000); }
  }
  private async cut(): Promise<void> {
    const o = this.o, c = get().cut;
    if (!o) return;
    const { n, d } = this.local(), N = this.N.clone(), up = Math.abs(N.z) > 0.7, names: [string, string] = up === N.z > 0 || !up ? (up ? ['bottom', 'top'] : ['1', '2']) : ['top', 'bottom'];
    try {
      const r = await busy('Cutting', () => divide(o, n, d, c.pins ? { count: c.count, radius: c.dia / 2, depth: c.dove ? c.dia * 0.6 : Math.max(4, c.dia * 1.4), clearance: c.gap / 2, dove: c.dove } : undefined, names));
      let near = c.keep !== 'far' ? r.near : null, far = c.keep !== 'near' ? r.far : null;
      const down = new THREE.Vector3(0, 0, -1);
      if (c.stand && near) near = turned(near, N, down);
      if (c.stand && far) far = turned(far, N.clone().negate(), down);
      const s = get(), rest = s.objects.filter((q) => q.id !== o.id), made = [near, far, r.pins].filter((q): q is SceneObject => !!q).map((q) => (s.autoDrop || q === r.pins ? dropped(q) : q));
      // The first piece stays where it is; the others go to free spots beside it.
      const all = [...rest, made[0]];
      let full = false;
      for (const q of made.slice(1)) { const spot = pack([...all, q], q.id); if (!spot) full = true; all.push(spot ? { ...q, pos: [spot[0], spot[1], q.pos[2]] } : q); }
      this.o = null;
      const i = s.objects.findIndex((q) => q.id === o.id), pieces = all.slice(rest.length);
      edit([...rest.slice(0, i), ...pieces, ...rest.slice(i)], pieces.map((q) => q.id));
      set({ tool: 'move' });
      if (made.length > 1) hooks.fit?.();
      if (c.pins && c.dove) toast(r.doves ? `${r.doves > 1 ? `${r.doves} dovetails` : 'A dovetail'} made. Slide the halves together ${up ? 'from the side' : 'from above'}.` : 'The cut is too narrow for dovetails of this width, so none were made.', r.doves ? 'good' : 'warn', 6000);
      else if (c.pins && !r.pins) toast('The cut surface is too narrow for pins of this size, so none were made.', 'warn');
      if (full) toast('There was no free spot for every piece. Arrange the plate or move them by hand.', 'warn');
    } catch (e) { this.o = o; toast((e as Error).message, 'bad', 7000); }
  }
  async apply(v: PlaneMove): Promise<void> {
    if (!this.o || get().busy !== null) return;
    if (v.at !== undefined) { this.put(this.lo + v.at); this.draw(); }
    if (v.lean) this.tip(v.lean);
    if (v.length !== undefined) v = { by: v.length - (this.hi - this.lo) };
    if (v.by !== undefined) await this.stretch(v.by);
    if (v.cut) await this.cut();
  }
  private tip([a, b]: [number, number]): void {
    const { n, u, v } = this.base, A = rad(a), B = rad(b);
    this.steer(n.clone().multiplyScalar(Math.cos(A) * Math.cos(B)).addScaledVector(u, Math.sin(B)).addScaledVector(v, -Math.sin(A) * Math.cos(B)));
  }
  /** Turn the plane about its centre. */
  private steer(n: THREE.Vector3): void { const c = this.centre.clone(); this.N.copy(n).normalize(); this.measure(); this.put(this.N.dot(c)); this.draw(); }

  /* ---- pointer --------------------------------------------------------------- */

  /** Is the pointer on the bright line? */
  private onLine(x: number, y: number, reach: number): THREE.Vector3 | null {
    if (!this.o || !this.glow.group.visible) return null;
    const r = this.v.canvas.getBoundingClientRect(), m = this.v.cam.projectionMatrix.clone().multiply(this.v.cam.matrixWorldInverse).multiply(frameMatrix(this.o)), a = new THREE.Vector3(), b = new THREE.Vector3(), L = this.lines, step = Math.max(6, Math.floor(L.length / 6 / 6000) * 6);
    let best = reach, at = -1;
    for (let i = 0; i < L.length; i += step) {
      a.fromArray(L, i).applyMatrix4(m); b.fromArray(L, i + 3).applyMatrix4(m);
      const ax = r.left + ((a.x + 1) / 2) * r.width, ay = r.top + ((1 - a.y) / 2) * r.height, bx = r.left + ((b.x + 1) / 2) * r.width, by = r.top + ((1 - b.y) / 2) * r.height;
      const l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0, q = Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y);
      if (q < best) { best = q; at = i; }
    }
    return at < 0 ? null : a.fromArray(L, at).applyMatrix4(frameMatrix(this.o)).clone();
  }
  private along(p: THREE.Vector3, x: number, y: number): number | null {
    const r = this.v.rayAt(x, y), b = this.N.dot(r.direction), w = p.clone().sub(r.origin), q = 1 - b * b;
    return q < 0.03 ? null : (b * r.direction.dot(w) - this.N.dot(w)) / q;
  }
  hover(x: number, y: number): void {
    const on = !!this.onLine(x, y, 10);
    if (on !== this.near) { this.near = on; this.v.canvas.style.cursor = on ? 'move' : ''; }
  }
  down(e: PointerEvent): boolean {
    if (get().busy !== null) return true;
    const p = this.onLine(e.clientX, e.clientY, e.pointerType === 'mouse' ? 10 : 26);
    if (!p) return false;
    this.grab = { x: e.clientX, y: e.clientY, at: this.at, s: this.along(p, e.clientX, e.clientY) ?? 0, p };
    return true;
  }
  drag(e: PointerEvent): void {
    const g = this.grab;
    if (!g || Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return;
    const s = this.along(g.p, e.clientX, e.clientY);
    if (s !== null) this.slide(g.at + s - g.s);
  }
  private slide(at: number): void {
    this.put(get().snap ? this.lo + Math.round((at - this.lo) * 2) / 2 : at); this.draw();
    this.v.label(`${(this.at - this.lo).toFixed(2)} mm`, this.centre);
  }
  up(): void { this.grab = null; this.v.label(null); }
  tap(hit: THREE.Intersection | null): void {
    const s = hit && spotOf(hit);
    if (!s || get().busy !== null) return;
    if (this.o?.id !== s.o.id) { this.take(s.o, true); return; }
    if (get().plane.axis === 'face') {
      const n = new THREE.Vector3(...(s.T.nor.slice(s.tri * 3, s.tri * 3 + 3) as unknown as V3)).transformDirection(s.m);
      this.aim(n.normalize()); this.measure(); this.put((this.lo + this.hi) / 2);
    } else this.put(this.N.dot(hit.point));
    this.draw();
  }

  /* ---- handles ----------------------------------------------------------------- */

  private from = new THREE.Vector3(); private fromAt = 0;
  gizmoStart(): void {
    this.grab = null; this.from.copy(this.v.pivot.position); this.fromAt = this.at;
    this.v.gizmo.setTranslationSnap(null); this.v.gizmo.setRotationSnap(get().snap ? rad(5) : null);
  }
  gizmoMove(): void {
    if (!this.o) return;
    if (get().plane.tilt) {
      this.steer(new THREE.Vector3(0, 0, 1).applyQuaternion(this.v.pivot.quaternion));
      const [a, b] = this.lean;
      this.v.label(`${a.toFixed(0)}°  ${b.toFixed(0)}°`, this.centre);
      return;
    }
    const t = this.v.pivot.position.clone().sub(this.from).dot(this.N);
    if (this.kind === 'cut') { this.slide(this.fromAt + t); this.v.pivot.position.copy(this.centre); this.v.pivot.updateMatrixWorld(); return; }
    this.spread(get().snap ? Math.round(t * 2) / 2 : t);
  }
  gizmoEnd(): void {
    this.v.label(null);
    if (!this.o) return;
    if (this.kind === 'stretch' && !get().plane.tilt && this.twin) { void this.stretch(this.by); return; }
    this.draw();
  }

  sync(s: State, p: State | null): void {
    if (p && s.plane.axis !== p.plane.axis && this.o && s.plane.axis !== 'face') { this.aim(dirOf(s.plane.axis)); this.measure(); this.put((this.lo + this.hi) / 2); this.draw(); return; }
    if (p && s.plane.tilt !== p.plane.tilt) this.place();
    if (p && s.objects !== p.objects) {
      const o = this.o && s.objects.find((q) => q.id === this.o!.id);
      if (this.o && !o) { this.o = null; this.endTwin(); this.glow.hide(); this.v.gizmo.detach(); set((q) => ({ plane: { ...q.plane, info: null } })); } // undone or deleted
      else if (o && o !== this.o) { const at = this.at; this.o = o; this.measure(); this.put(at); this.draw(); }
    }
    if (!this.o && s.objects.length && p && s.objects !== p.objects) { const o = s.objects.find((q) => s.selected.includes(q.id)); if (o) this.take(o, false); }
    else if (p && s.selected !== p.selected && s.selected.length === 1 && this.o && s.selected[0] !== this.o.id) { const o = s.objects.find((q) => q.id === s.selected[0]); if (o) this.take(o, true); }
  }
}
