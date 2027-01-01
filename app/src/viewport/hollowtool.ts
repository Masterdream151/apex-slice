/** hollowtool.ts: the Hollow tool in the 3D view: pick what gets hollow, and place drain holes with a tap. */
import * as THREE from 'three';
import { cornerRadius } from '../engine/hollow';
import { frameOf } from '../engine/solid';
import { get, set, State } from '../app/store';
import { frameMatrix, spotOf, Tool3D, upIn, View } from './facetool';

export class HollowTool implements Tool3D {
  private group = new THREE.Group();
  private ring = new THREE.MeshBasicMaterial({ color: 0x22e6ff, side: THREE.DoubleSide, depthTest: false, transparent: true });
  private disc = new THREE.MeshBasicMaterial({ color: 0x22e6ff, side: THREE.DoubleSide, transparent: true, opacity: 0.45, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  constructor(private v: View) { v.layer.add(this.group); }
  enter(): void { /* nothing to prepare */ }
  leave(): void { this.clear(); this.v.canvas.style.cursor = ''; }
  private clear(): void { for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose(); this.group.clear(); this.v.invalidate(); }
  private placing(): boolean { const h = get().hollow; return h.holes && h.where === 'tap'; }
  hover(x: number, y: number): void { const h = this.v.pickAt(x, y); this.v.canvas.style.cursor = !h ? '' : this.placing() ? 'crosshair' : 'pointer'; }
  down(): boolean { return false; }
  drag(): void { /* only taps */ }
  up(): void { /* only taps */ }
  tap(hit: THREE.Intersection | null): void {
    if (get().busy !== null || !hit) return;
    const s = get(), id = hit.object.userData.object as string, part = hit.object.userData.part as string, o = s.objects.find((q) => q.id === id);
    if (!o) return;
    const mine = s.selected[0] === id && s.selected.length === 1, piece = s.hollow.scope === 'part' && o.parts.length > 1;
    if (!mine || (piece && s.part !== part && !this.placing()) || (piece && !s.part)) { set({ selected: [id], part: o.parts.length > 1 ? part : null, menu: true }); return; }
    if (!this.placing()) { if (!s.menu) set({ menu: true }); return; }
    const q = spotOf(hit);
    if (!q) return;
    const list = s.hollow.spots, k = o.scale, near = list.findIndex((w) => w.o === id && Math.hypot(w.at[0] * k[0] - q.at[0], w.at[1] * k[1] - q.at[1], w.at[2] * k[2] - q.at[2]) < Math.max(s.hollow.dia * 0.75, 1.5)); // tapping a spot takes it away again
    set({ hollow: { ...s.hollow, spots: near >= 0 ? list.filter((_, i) => i !== near) : [...list, { o: id, at: [q.at[0] / k[0], q.at[1] / k[1], q.at[2] / k[2]], out: [q.T.nor[q.tri * 3], q.T.nor[q.tri * 3 + 1], q.T.nor[q.tri * 3 + 2]] }] } });
  }
  sync(s: State, p: State | null): void {
    if (p && s.hollow === p.hollow && s.objects === p.objects) return;
    this.clear();
    const h = s.hollow;
    if (!h.holes || h.where !== 'tap') return;
    for (const q of h.spots) {
      const o = s.objects.find((w) => w.id === q.o);
      if (!o) continue;
      const R = cornerRadius(h.dia, h.shape), n = { round: 48, hex: 6, square: 4 }[h.shape], turn = h.shape === 'square' ? Math.PI / 4 : 0, at = q.at.map((v, i) => v * o.scale[i]) as [number, number, number];
      const m = frameMatrix(o).multiply(new THREE.Matrix4().fromArray(frameOf(q.out, 0, upIn(o), at))).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.05));
      for (const [g, mat, order] of [[new THREE.CircleGeometry(R, n, turn), this.disc, 7], [new THREE.RingGeometry(R * 0.9, R * 1.04, n, 1, turn), this.ring, 8]] as const) { const f = new THREE.Mesh(g, mat); f.matrixAutoUpdate = false; f.matrix.copy(m); f.renderOrder = order; f.raycast = () => undefined; this.group.add(f); }
    }
    this.v.invalidate();
  }
}
