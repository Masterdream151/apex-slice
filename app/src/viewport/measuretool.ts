/** measuretool.ts: tap one place for its thickness or diameter, two for everything between them. */
import * as THREE from 'three';
import { faceAt } from '../app/face';
import { wallAhead } from '../app/topology';
import { get, MeasureSpot, set, State } from '../app/store';
import { spotOf, Tool3D, View } from './facetool';

export class MeasureTool implements Tool3D {
  private group = new THREE.Group();
  constructor(private v: View) { v.layer.add(this.group); this.group.renderOrder = 9; }
  enter(): void { set({ measure: [] }); }
  leave(): void { this.clear(); this.v.label(null); this.v.canvas.style.cursor = ''; if (get().measure.length) set({ measure: [] }); }
  private clear(): void { for (const c of this.group.children) { const m = c as THREE.Mesh; m.geometry.dispose(); (m.material as THREE.Material).dispose(); } this.group.clear(); this.v.invalidate(); }
  hover(x: number, y: number): void { this.v.canvas.style.cursor = this.v.pickAt(x, y) ? 'crosshair' : ''; }
  down(): boolean { return false; }
  drag(): void { /* only taps */ }
  up(): void { /* only taps */ }
  tap(hit: THREE.Intersection | null, e: PointerEvent): void {
    if (!hit) return;
    const q = spotOf(hit);
    if (!q) return;
    const P = q.body.positions, at = new THREE.Vector3(...q.at), px = this.v.pixel(hit.point), reach = px * (e.pointerType === 'touch' ? 18 : 10);
    // Corners and edges pull the point in.
    const c = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(P, q.tri * 9 + k * 3));
    let snap: MeasureSpot['snap'] = null, near = c.map((v) => ({ v, d: v.distanceTo(at) })).sort((a, b) => a.d - b.d)[0];
    if (near.d < reach) { at.copy(near.v); snap = 'corner'; }
    else {
      const edges = [0, 1, 2].filter((k) => { const e = q.T.nb[q.tri * 3 + k], t = Math.floor(e / 3); if (e < 0) return true; const n = q.T.nor; return n[t * 3] * n[q.tri * 3] + n[t * 3 + 1] * n[q.tri * 3 + 1] + n[t * 3 + 2] * n[q.tri * 3 + 2] < 0.94; });
      near = edges.map((k) => { const v = new THREE.Line3(c[k], c[(k + 1) % 3]).closestPointToPoint(at, true, new THREE.Vector3()); return { v, d: v.distanceTo(at) }; }).sort((a, b) => a.d - b.d)[0];
      if (near && near.d < reach) { at.copy(near.v); snap = 'edge'; }
    }
    const f = faceAt(q.T, q.tri, q.at, 25), nor = new THREE.Vector3().fromArray(q.T.nor, q.tri * 3), thick = wallAhead(q.T, [q.at[0] - nor.x * 0.005, q.at[1] - nor.y * 0.005, q.at[2] - nor.z * 0.005], [-nor.x, -nor.y, -nor.z]);
    const spot: MeasureSpot = { o: q.o.id, at: at.clone().applyMatrix4(q.m).toArray(), out: nor.clone().transformDirection(q.m).toArray(), snap, flat: f.kind === 'flat', dia: f.round ? f.round.r * 2 : undefined, hole: f.round?.hole, thick: thick === null ? undefined : thick + 0.005 };
    const l = get().measure;
    set({ measure: l.length === 1 ? [l[0], spot] : [spot], menu: true, side: 'tool' });
  }
  sync(s: State, p: State | null): void {
    if (p && s.objects !== p.objects && s.measure.length) { set({ measure: [] }); return; } // what was measured has changed
    if (p && s.measure === p.measure) return;
    this.clear();
    const pts = s.measure.map((m) => new THREE.Vector3(...m.at)), mat = (c: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true });
    for (const v of pts) { const r = this.v.pixel(v) * 5, b = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat(0x22e6ff)); b.position.copy(v); b.renderOrder = 9; this.group.add(b); }
    if (pts.length === 2) {
      const d = pts[0].distanceTo(pts[1]);
      if (d > 1e-4) { const r = this.v.pixel(pts[0]) * 1.2, t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d, 8), mat(0x22e6ff)); t.position.copy(pts[0]).add(pts[1]).multiplyScalar(0.5); t.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pts[1].clone().sub(pts[0]).normalize()); t.renderOrder = 8; this.group.add(t); }
    }
    this.v.invalidate();
  }
  drawn(): void {
    const m = get().measure;
    if (!m.length) { this.v.label(null); return; }
    const a = new THREE.Vector3(...m[0].at);
    if (m.length === 1) this.v.label(m[0].dia ? `Ø ${m[0].dia.toFixed(2)} mm` : m[0].thick ? `${m[0].thick.toFixed(2)} mm thick` : 'Tap the second place', a);
    else { const b = new THREE.Vector3(...m[1].at); this.v.label(`${a.distanceTo(b).toFixed(2)} mm`, a.add(b).multiplyScalar(0.5)); }
  }
}
