/**
 * edgetool.ts: round or bevel edges in the 3D view.
 *
 * Edges light up under the pointer. Tap to pick them (more than one if you like), set the size in
 * the panel or by dragging away from a picked edge, then apply. The band shows how far it reaches.
 */
import * as THREE from 'three';
import { Chain, chainOf, creaseNear, endsOpen, rails, roomFor, stripOf } from '../app/edge';
import { V3 } from '../app/face';
import { geos, tree } from '../app/geometry';
import { Body, busy, commitPart, solid } from '../app/model';
import { get, SceneObject, ScenePart, set, State, toast } from '../app/store';
import { Topo } from '../app/topology';
import { Soup } from '../engine/solid';
import { frameMatrix, Glow, Spot, spotOf, Tool3D, View, warmUp } from './facetool';

export type EdgeMove = { apply?: true; clear?: true };

export class EdgeTool implements Tool3D {
  private o: SceneObject | null = null; private p: ScenePart | null = null;
  private body: Body | null = null; private T: Topo | null = null; private m = new THREE.Matrix4();
  private chains: Chain[] = []; private room = Infinity;
  private glow = new Glow(0x22e6ff, 0.4, 4); private hint = new Glow(0x22e6ff, 0.001, 4);
  private over = '';
  private pull: { x: number; y: number; size: number; px: number; moved: boolean; chain: Chain } | null = null;

  constructor(private v: View) { v.layer.add(this.glow.group, this.hint.group); }
  enter(): void { this.v.gizmo.detach(); warmUp(); }
  leave(): void { this.clear(); this.hint.hide(); this.over = ''; this.v.canvas.style.cursor = ''; }
  private clear(): void { this.chains = []; this.o = this.p = null; this.T = null; this.glow.hide(); this.v.label(null); this.v.invalidate(); if (get().edge.info) set((s) => ({ edge: { ...s.edge, info: null } })); }

  /** The edge near a screen point. Just outside the outline of a part the pointer hits nothing, so look around it too. */
  private find(x: number, y: number, reach: number): { s: Spot; c: Chain } | null {
    let hit = this.v.pickAt(x, y);
    for (let k = 0; !hit && k < 8; k++) hit = this.v.pickAt(x + Math.cos((k * Math.PI) / 4) * reach * 0.8, y + Math.sin((k * Math.PI) / 4) * reach * 0.8);
    const s = hit && spotOf(hit);
    if (!s) return null;
    const id = creaseNear(s.T, s.at, reach * this.v.pixel(hit!.point));
    return id < 0 ? null : { s, c: chainOf(s.T, id, get().edge.corners) };
  }
  private lines(list: V3[][]): Float32Array { const out: number[] = []; for (const l of list) for (let i = 0; i + 1 < l.length; i++) out.push(...l[i], ...l[i + 1]); return new Float32Array(out); }
  private wire(c: Chain): V3[] { return c.closed ? [...c.pts, c.pts[0]] : c.pts; }

  hover(x: number, y: number): void {
    const f = this.find(x, y, 14), key = f ? `${f.s.p.geo}:${Math.min(...f.c.ids)}:${f.c.ids.length}` : '';
    this.v.canvas.style.cursor = f ? 'pointer' : '';
    if (key === this.over) return;
    this.over = key;
    if (f) this.hint.show(new Float32Array(9), this.lines([this.wire(f.c)]), f.s.m); else this.hint.hide();
    this.v.invalidate();
  }
  private measure(): void {
    const e = get().edge, room = this.T && this.chains.length ? Math.min(...this.chains.map((c) => roomFor(this.T!, c, e.kind))) : Infinity;
    this.room = room;
    const info = this.chains.length ? { count: this.chains.length, max: Math.floor(room * 100) / 100 } : null;
    set((s) => ({ edge: { ...s.edge, info, size: info && s.edge.size > info.max ? Math.max(0.05, info.max) : s.edge.size } }));
  }
  private draw(): void {
    if (!this.chains.length) { this.glow.hide(); this.v.invalidate(); return; }
    const e = get().edge, size = Math.max(0.02, Math.min(e.size, this.room)), tris: number[] = [], lines: V3[][] = [];
    for (const c of this.chains) {
      const [a, b] = rails(c, e.kind, size), line = this.wire(c);
      lines.push(a, b);
      for (let i = 0; i + 1 < a.length; i++) tris.push(...line[i], ...line[i + 1], ...a[i + 1], ...line[i], ...a[i + 1], ...a[i], ...line[i], ...b[i + 1], ...line[i + 1], ...line[i], ...b[i], ...b[i + 1]);
    }
    this.glow.show(new Float32Array(tris), this.lines(lines), this.m);
    this.v.invalidate();
  }

  tap(_: THREE.Intersection | null, e: PointerEvent): void { this.choose(e.clientX, e.clientY, e.pointerType === 'mouse' ? 14 : 30); }
  private choose(x: number, y: number, reach: number): void {
    if (get().busy !== null) return;
    const f = this.find(x, y, reach);
    if (!f) { this.clear(); return; }
    if (this.p?.id !== f.s.p.id || this.p.geo !== f.s.p.geo) { this.chains = []; this.o = f.s.o; this.p = f.s.p; this.body = f.s.body; this.T = f.s.T; this.m = f.s.m; if (!get().selected.includes(f.s.o.id)) set({ selected: [f.s.o.id] }); }
    const has = this.chains.findIndex((c) => c.ids.some((i) => f.c.ids.includes(i)));
    if (has >= 0) this.chains.splice(has, 1); else this.chains.push(f.c);
    if (!this.chains.length) { this.clear(); return; }
    this.measure(); this.draw(); this.hint.hide(); this.over = '';
  }

  down(e: PointerEvent): boolean {
    if (get().busy !== null) return true;
    const reach = e.pointerType === 'mouse' ? 12 : 26, f = this.find(e.clientX, e.clientY, reach);
    if (!f || this.p?.geo !== f.s.p.geo) return false;
    const chain = this.chains.find((c) => c.ids.some((i) => f.c.ids.includes(i)));
    if (!chain) return false;
    this.pull = { x: e.clientX, y: e.clientY, size: get().edge.size, px: this.v.pixel(new THREE.Vector3(...f.s.at).applyMatrix4(f.s.m)), moved: false, chain };
    return true;
  }
  drag(e: PointerEvent): void {
    const p = this.pull;
    if (!p) return;
    const d = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    if (!p.moved && d < 5) return;
    p.moved = true;
    let size = Math.max(0.1, Math.min(this.room, d * p.px));
    if (get().snap) size = Math.min(this.room, Math.max(0.5, Math.round(size * 2) / 2));
    set((s) => ({ edge: { ...s.edge, size } }));
    this.v.label(`${get().edge.kind === 'round' ? 'R ' : ''}${size.toFixed(2)} mm`, new THREE.Vector3(...p.chain.pts[0]).lerp(new THREE.Vector3(...p.chain.pts[Math.min(1, p.chain.pts.length - 1)]), 0.5).applyMatrix4(this.m));
  }
  up(): void { const p = this.pull; this.pull = null; this.v.label(null); if (p && !p.moved) this.choose(p.x, p.y, 26); }

  /** Is a point inside the part? Counts the walls on a ray to the outside. */
  private inside = (p: V3): boolean => {
    const s = this.o!.scale, ray = new THREE.Ray(new THREE.Vector3(p[0] / s[0], p[1] / s[1], p[2] / s[2]), new THREE.Vector3(0.61 / s[0], 0.53 / s[1], 0.59 / s[2]).normalize());
    return tree(geos.get(this.p!.geo)!).raycast(ray, THREE.DoubleSide).length % 2 === 1;
  };
  async apply(v: EdgeMove): Promise<void> {
    if (v.clear) { this.clear(); return; }
    const { o, p, body } = this, e = get().edge, size = Math.min(e.size, this.room);
    if (!o || !p || !body || !this.chains.length || get().busy !== null) return;
    const soup = (c: Chain): Soup => ({ positions: stripOf(c, e.kind, size, endsOpen(c, this.inside)) }), out = this.chains.filter((c) => c.convex).map(soup), fill = this.chains.filter((c) => !c.convex).map(soup);
    try {
      const done = await busy(e.kind === 'round' ? 'Rounding edges' : 'Bevelling edges', async () => {
        let b = body;
        if (fill.length) b = (await solid({ op: 'join', base: b, tools: fill })).parts[0];
        if (out.length) b = (await solid({ op: 'cut', base: b, tools: out })).parts[0];
        return b;
      });
      this.clear();
      commitPart(o.id, p.id, done);
    } catch (x) { toast((x as Error).message, 'bad', 7000); }
  }

  sync(s: State, p: State | null): void {
    if (this.p && p && s.objects !== p.objects) {
      const o = s.objects.find((q) => q.id === this.o!.id), q = o?.parts.find((w) => w.id === this.p!.id);
      if (!q || q.geo !== this.p.geo || q.cuts !== this.p.cuts || o!.scale.join() !== this.o!.scale.join()) this.clear();
      else { this.o = o!; this.p = q; this.m = frameMatrix(o!); this.draw(); }
    }
    if (!p || s.edge === p.edge) return;
    if (s.edge.corners !== p.edge.corners) {
      this.over = '';
      if (this.T) { // pick the same edges again under the new rule
        const T = this.T, ids = this.chains.map((c) => c.ids[Math.floor(c.ids.length / 2)]), list: Chain[] = [];
        for (const i of ids) { const c = chainOf(T, i, s.edge.corners); if (!list.some((q) => q.ids.some((k) => c.ids.includes(k)))) list.push(c); }
        this.chains = list; this.measure(); this.draw();
      }
    } else if (s.edge.kind !== p.edge.kind) { this.measure(); this.draw(); } else if (s.edge.size !== p.edge.size) this.draw();
  }
}
