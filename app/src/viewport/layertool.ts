/** layertool.ts: rub over a model to make its layers finer or thicker at that height. */
import * as THREE from 'three';
import { dropDrawn, drawing, keepDrawn, layerAtZ, Plan, plan, pointAt, pointer, push, reach, watch } from '../app/layers';
import { get, State } from '../app/store';
import type { Tool3D, View } from './facetool';
import { layerView, showPlan } from './layerview';

export class LayerTool implements Tool3D {
  private on = false; private shown: Plan | null = null; private process: unknown = null;
  private rub: { z: number; timer: number; at: THREE.Vector3; touch: boolean } | null = null;
  constructor(private v: View) { watch(() => { if (this.on) this.look(); }); }
  enter(): void { this.on = true; layerView.on.value = 1; this.look(); }
  leave(): void { this.up(); this.on = false; layerView.on.value = 0; this.shown = null; pointAt(null); this.v.label(null); this.v.canvas.style.cursor = ''; this.v.invalidate(); }
  sync(_s: State, _p: State | null): void { this.look(); }
  /** Bring the picture up to date with the profile and with the height one points at. */
  private look(): void {
    const s = get(), p = plan(s);
    if (p && (p !== this.shown || s.process !== this.process)) { showPlan(p, s.process); this.shown = p; this.process = s.process; }
    layerView.on.value = p && !s.process.vase ? 1 : 0;
    layerView.at.value.set(pointer.z ?? 0, pointer.z === null ? 0 : Math.max(0.3, reach(s) * 0.9));
    this.v.invalidate();
  }
  private tell(at: THREE.Vector3 | null): void {
    const p = at && plan(), q = p && layerAtZ(p.grid, at.z);
    this.v.label(q ? `${q.h.toFixed(2)} mm layers` : null, at ?? undefined);
  }
  hover(x: number, y: number): void {
    const h = this.v.pickAt(x, y);
    this.v.canvas.style.cursor = h ? 'ns-resize' : '';
    pointAt(h ? h.point.z : null); this.tell(h ? h.point : null);
  }
  tap(): void { /* a tap is a short stroke */ }
  down(e: PointerEvent, hit: THREE.Intersection | null): boolean {
    const s = get();
    if (!hit || s.process.vase || s.busy !== null || !plan(s)) return false;
    this.rub = { z: hit.point.z, at: hit.point.clone(), timer: window.setInterval(() => this.step(0.035), 40), touch: e.pointerType === 'touch' };
    pointAt(hit.point.z); this.step(0.12);
    return true;
  }
  private step(amount: number): void { const r = this.rub; if (!r) return; push(r.z, get().layers.how, amount); this.tell(r.at); }
  drag(e: PointerEvent): void {
    const r = this.rub, h = r && this.v.pickAt(e.clientX, e.clientY);
    if (!r || !h) return;
    const way = h.point.z - r.z, n = Math.min(40, Math.floor(Math.abs(way) / (reach() * 0.3)));
    for (let i = 1; i <= n; i++) push(r.z + (way * i) / n, get().layers.how, 0.07);
    r.z = h.point.z; r.at.copy(h.point); pointAt(r.z); this.tell(r.at);
  }
  private stop(): boolean { const r = this.rub; if (!r) return false; clearInterval(r.timer); this.rub = null; if (r.touch) { pointAt(null); this.v.label(null); } return true; }
  up(): void { if (this.stop() && drawing()) keepDrawn(); }
  cancel(): void { if (this.stop()) dropDrawn(); }
}
