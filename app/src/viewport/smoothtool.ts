/** smoothtool.ts: the smoothing brush. Rub over a surface and bumps, facets and edges under the brush even out. */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { Clay } from '../engine/clay';
import { Floor, rub } from '../engine/smooth';
import { geos, lend, tree } from '../app/geometry';
import { bodyOf, commitPart } from '../app/model';
import { shade } from '../app/shade';
import { brushSize } from '../app/smooth';
import { boxOfObject, get, SceneObject, ScenePart, set, State } from '../app/store';
import { frameMatrix, PartMesh, Tool3D, View } from './facetool';

interface Stroke {
  o: SceneObject; p: ScenePart; mesh: PartMesh; c: Clay; floor?: Floor;
  /** what is rubbed, drawn in place of the part while the stroke lasts, and a mesh to aim at */
  live: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; aim: THREE.Mesh; tris: number; capacity: number;
  /** filament per triangle of the part as it was */
  paint?: Uint8Array; colors: number[][];
  x: number; y: number; /** a triangle close to where it rubbed last */ near: number; /** the way the pointer went that is still to be rubbed */ path: [number, number][]; frame: number; r: number; touch: boolean; any: boolean; last: number; timer: number;
}
const flatNormals = (P: Float32Array, N: Float32Array, t: number): void => {
  const i = t * 9, a = P[i + 3] - P[i], b = P[i + 4] - P[i + 1], c = P[i + 5] - P[i + 2], d = P[i + 6] - P[i], e = P[i + 7] - P[i + 1], f = P[i + 8] - P[i + 2];
  const x = b * f - c * e, y = c * d - a * f, z = a * e - b * d, l = Math.hypot(x, y, z) || 1;
  for (let k = 0; k < 9; k += 3) { N[i + k] = x / l; N[i + k + 1] = y / l; N[i + k + 2] = z / l; }
};

export class SmoothTool implements Tool3D {
  private ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 64), new THREE.MeshBasicMaterial({ color: 0x22e6ff, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.9 }));
  private ray = new THREE.Raycaster();
  private st: Stroke | null = null;
  /** the welded mesh of the part rubbed last; building it takes a moment on heavy models */
  private kept: { of: Float32Array; c: Clay; aim: THREE.BufferGeometry | null } | null = null;
  constructor(private v: View) { this.ring.visible = false; this.ring.renderOrder = 9; v.layer.add(this.ring); (this.ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true; }

  enter(): void { /* the first touch gets things ready */ }
  leave(): void { this.up(); this.kept = null; clearTimeout(this.soon); this.ring.visible = false; this.v.canvas.style.cursor = ''; this.v.invalidate(); }
  sync(s: State): void {
    if (this.st) return;
    if (this.ring.visible) this.ring.scale.setScalar(brushSize(s));
    // heavy models take a moment to get ready; do that before the first touch
    const o = s.selected.length === 1 ? s.objects.find((q) => q.id === s.selected[0]) : undefined, p = o && (o.parts.length === 1 ? o.parts[0] : o.parts.find((q) => q.id === s.part)), g = p && geos.get(p.geo);
    clearTimeout(this.soon);
    if (s.smooth.how === 'brush' && s.busy === null && o && p && g && g.tris > 1e5 && this.kept?.of !== g.positions) this.soon = window.setTimeout(() => { if (get().tool === 'smooth' && !this.st && geos.get(p.geo) === g) { this.weld(bodyOf(o, p).positions); tree(g); } }, 250);
  }
  private soon = 0;
  private weld(P: Float32Array): Clay { if (this.kept?.of !== P) this.kept = { of: P, c: new Clay(P), aim: null }; return this.kept.c; }

  /** The brush is a ball, so from every side it looks like a circle. */
  private show(at: THREE.Vector3 | null): void {
    this.ring.visible = !!at && get().smooth.how === 'brush';
    if (at) { this.ring.position.copy(at); this.ring.quaternion.copy(this.v.cam.quaternion); this.ring.scale.setScalar(this.st?.r ?? brushSize(get())); }
    this.v.invalidate();
  }
  hover(x: number, y: number): void {
    const brush = get().smooth.how === 'brush', h = this.v.pickAt(x, y);
    this.v.canvas.style.cursor = h ? (brush ? 'none' : 'pointer') : '';
    this.show(h && h.point);
  }
  tap(hit: THREE.Intersection | null): void {
    if (get().smooth.how !== 'all' || !hit) return;
    const id = hit.object.userData.object as string, o = get().objects.find((q) => q.id === id);
    if (o) set({ selected: [id], part: o.parts.length > 1 ? (hit.object.userData.part as string) : null, menu: true });
  }

  down(e: PointerEvent, hit: THREE.Intersection | null): boolean {
    const s = get();
    if (s.smooth.how !== 'brush' || s.busy !== null || !hit) return false;
    const id = hit.object.userData.object as string, part = hit.object.userData.part as string, o = s.objects.find((q) => q.id === id), p = o?.parts.find((q) => q.id === part);
    if (!o || !p) return false;
    const pick = o.parts.length > 1 ? part : null;
    if (s.selected.length !== 1 || s.selected[0] !== id || s.part !== pick) set({ selected: [id], part: pick });
    if (innerWidth < 640 && s.menu) set({ menu: false }); // the model is under that menu; the arrow brings it back
    const mesh = this.v.meshOf(id, part);
    if (!mesh) return false;
    const body = bodyOf(o, p), g = geos.get(p.geo)!, same = body.positions === g.positions, n = body.positions.length / 9;
    const c = this.weld(body.positions), kept = this.kept!;
    // a copy to draw, with room for the triangles that get split
    const capacity = Math.ceil(n * 1.12) + 24000, P = new Float32Array(capacity * 9), N = new Float32Array(capacity * 9);
    P.set(body.positions);
    const old = same ? g.geometry.getAttribute('normal') : null;
    if (old) N.set(old.array as Float32Array); else for (let t = 0; t < n; t++) flatNormals(P, N, t);
    const geo = new THREE.BufferGeometry(), m = frameMatrix(o), mat = mesh.material.clone();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); geo.setDrawRange(0, n * 3);
    mat.onBeforeCompile = () => undefined; mat.userData = {};
    const colors = s.filaments.map((f) => { const l = new THREE.Color(f.color); return [l.r * 255, l.g * 255, l.b * 255]; });
    if (!kept.aim) { if (same) kept.aim = g.geometry; else { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(body.positions, 3)); (q as unknown as { boundsTree: unknown }).boundsTree = new MeshBVH(q, { indirect: true } as never); kept.aim = q; } }
    if (same) tree(g);
    const aim = new THREE.Mesh(kept.aim), live = new THREE.Mesh(geo, mat);
    for (const q of [aim, live]) { q.matrixAutoUpdate = false; q.matrix.copy(m); q.matrixWorld.copy(m); }
    live.receiveShadow = true; live.castShadow = mesh.castShadow; live.frustumCulled = false; live.raycast = () => undefined;
    this.v.layer.add(live); mesh.visible = false;
    const up = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...o.quat).invert());
    this.st = { o, p, mesh, c, live, aim, tris: n, capacity, paint: p.paint, colors, x: e.clientX, y: e.clientY, near: -1, path: [], frame: 0, r: brushSize(s), touch: e.pointerType === 'touch', any: false, last: performance.now(), timer: 0, floor: boxOfObject(o).min.z < 0.05 ? { n: up.toArray(), d: -o.pos[2] } : undefined };
    if (p.paint) { geo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(capacity * 9), 3, true)); for (let t = 0; t < n; t++) this.tint(t); }
    c.touched.clear(); c.paint = p.paint ?? null;
    this.touch(e.clientX, e.clientY, 1);
    this.redraw();
    // holding still goes on smoothing the same spot
    this.st.timer = window.setInterval(() => { const q = this.st; if (!q || q.path.length || performance.now() - q.last < 90) return; this.touch(q.x, q.y, 0.6); this.redraw(); }, 70);
    return true;
  }
  private tint(t: number): void {
    const st = this.st!, a = st.live.geometry.getAttribute('color').array as Uint8Array, k = st.paint![st.c.from[t]], c = st.colors[Math.min(st.colors.length - 1, k ? k - 1 : st.p.slot)];
    for (let v = t * 9; v < t * 9 + 9; v += 3) { a[v] = c[0]; a[v + 1] = c[1]; a[v + 2] = c[2]; }
  }
  /** Where a screen point meets the part as it was when the stroke began. */
  private find(x: number, y: number): { tri: number; at: THREE.Vector3 } | null {
    this.ray.ray.copy(this.v.rayAt(x, y)); this.ray.near = 0; this.ray.far = Infinity;
    const h = this.ray.intersectObject(this.st!.aim, false)[0];
    return h?.faceIndex != null ? { tri: h.faceIndex, at: h.point } : null;
  }
  private touch(x: number, y: number, k: number): void {
    const st = this.st!, { force, edges } = get().smooth, h = this.find(x, y);
    if (!h) return;
    const inv = st.live.matrix.clone().invert(), q = h.at.clone().applyMatrix4(inv), f = (0.05 + 0.6 * (force / 100) ** 1.2) * k;
    st.near = rub(st.c, st.near >= 0 && st.c.from[h.tri] !== h.tri ? st.near : h.tri, [q.x, q.y, q.z], st.r, f, { floor: st.floor, sharp: edges ? 40 : undefined, limit: matchMedia('(pointer: coarse)').matches ? 9e5 : 2.5e6 });
    st.any = true; st.last = performance.now();
    this.show(h.at);
  }
  drag(e: PointerEvent): void {
    if (!this.st) return;
    this.st.path.push([e.clientX, e.clientY]);
    this.follow(24);
  }
  /** Rub along the way the pointer went, for so many milliseconds; what is left comes with the next picture. */
  private follow(ms: number): void {
    const st = this.st!, t0 = performance.now();
    while (st.path.length) {
      const [x, y] = st.path[0], far = Math.hypot(x - st.x, y - st.y), from = this.find(st.x, st.y), step = (st.r * 0.32) / (from ? this.v.pixel(from.at) : 0.1);
      if (far < step) { st.path.shift(); if (!st.path.length && far >= 1) { st.x = x; st.y = y; this.touch(x, y, far / step); } continue; }
      st.x += ((x - st.x) * step) / far; st.y += ((y - st.y) * step) / far;
      this.touch(st.x, st.y, 1);
      if (performance.now() - t0 > ms) break;
    }
    this.redraw();
    if (st.path.length && !st.frame) st.frame = requestAnimationFrame(() => { st.frame = 0; if (this.st === st) this.follow(24); });
  }
  /** Hand the triangles that changed to the graphics card. */
  private redraw(): void {
    const st = this.st!, { c, live } = st, { V, T } = c;
    if (!c.touched.size) return;
    if (c.m > st.capacity) { // out of room: a larger buffer
      const cap = Math.ceil(c.m * 1.25) + 24000, g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'color']) { const a = live.geometry.getAttribute(k) as THREE.BufferAttribute | undefined; if (!a) continue; const b = new (a.array.constructor as new (n: number) => Float32Array)(cap * 9); b.set(a.array as Float32Array); g.setAttribute(k, new THREE.BufferAttribute(b, 3, a.normalized).setUsage(THREE.DynamicDrawUsage)); }
      g.boundingSphere = live.geometry.boundingSphere; live.geometry.dispose(); live.geometry = g; st.capacity = cap;
    }
    const pos = live.geometry.getAttribute('position') as THREE.BufferAttribute, nor = live.geometry.getAttribute('normal') as THREE.BufferAttribute, col = live.geometry.getAttribute('color') as THREE.BufferAttribute | undefined, P = pos.array as Float32Array, N = nor.array as Float32Array;
    for (const t of [...c.touched]) for (let k = 0; k < 3; k++) { const l = c.around(T[t * 3 + k]); for (let j = 0; j < l.length; j++) c.touched.add(l[j]); } // light changes around them, too
    const list = Int32Array.from(c.touched).sort();
    c.touched.clear();
    for (const t of list) for (let k = 0; k < 3; k++) { const v = T[t * 3 + k] * 3, i = t * 9 + k * 3; P[i] = V[v]; P[i + 1] = V[v + 1]; P[i + 2] = V[v + 2]; }
    shade(c, list, N);
    if (col) for (const t of list) this.tint(t);
    // neighbours in space are mostly neighbours in the list, so a few stretches cover them
    const runs: [number, number][] = [];
    for (const t of list) { const l = runs[runs.length - 1]; if (l && t - l[1] < 400) l[1] = t; else runs.push([t, t]); }
    for (const a of [pos, nor, ...(col ? [col] : [])]) { a.clearUpdateRanges(); if (runs.length < 250) for (const [f, l] of runs) a.addUpdateRange(f * 9, (l - f + 1) * 9); a.needsUpdate = true; }
    live.geometry.setDrawRange(0, c.m * 3); st.tris = c.m;
    this.v.invalidate();
  }
  private stop(): Stroke | null {
    const st = this.st;
    if (!st) return null;
    clearInterval(st.timer); cancelAnimationFrame(st.frame);
    this.st = null;
    this.v.layer.remove(st.live); st.live.geometry.dispose(); st.live.material.dispose();
    st.mesh.visible = !st.p.hidden;
    if (st.touch) this.ring.visible = false;
    this.v.invalidate();
    return st;
  }
  cancel(): void { if (this.stop()) this.kept = null; }
  up(): void {
    if (this.st?.path.length) this.follow(500);
    const st = this.stop();
    if (!st) return;
    const now = get().objects.find((q) => q.id === st.o.id);
    if (!st.any || !now || now !== st.o) { this.kept = null; return; } // something else changed it meanwhile
    const g = geos.get(st.p.geo)!, { c } = st, P = c.soup(), paint = c.follow(st.paint);
    if (this.kept?.of === g.positions && P.length === g.positions.length) lend(g);
    const r = commitPart(st.o.id, st.p.id, { positions: P, paint }, [], 'fine'), n = r?.o.parts.find((q) => q.id === st.p.id), now2 = n && geos.get(n.geo);
    // go on with the same mesh next time: only its origin may have moved
    if (now2 && now2.positions.length === P.length) {
      const d = [0, 1, 2].map((k) => now2.positions[k] - P[k]);
      if (d.some((q) => q)) for (let v = 0; v < c.n * 3; v++) c.V[v] += d[v % 3];
      c.compact(); for (let t = 0; t < c.m; t++) c.from[t] = t;
      this.kept = { of: now2.positions, c, aim: null };
    } else this.kept = null;
  }
}
