/**
 * texttool.ts: placing, picking and moving text in the 3D view.
 *
 * The floating bar itself is a React component; this class keeps it next to the text, draws the
 * selection box, and turns taps and drags into calls of app/text.ts.
 */
import { fontOf, loadFont } from '../fonts/fontRegistry';
import * as THREE from 'three';
import { flushSync } from 'react-dom';
import { hooks } from '../app/slicer';
import { faceAt, V3 } from '../app/face';
import { changeText, finishText, lettersAt, lettersWait, openBook, moveTextTo, newText, openText, replaceAt, Target, wrapText } from '../app/text';
import { get, set, State, toast } from '../app/store';
import { axis, frameFrom, local, point } from '../app/textframe';
import { frameOf } from '../engine/solid';
import { peekRelief, pickText, rightOf, targetAt, targetIn } from '../hooks/useTextSelection';
import { frameMatrix, Glow, Spot, spotOf, Tool3D, upIn, View, warmUp } from './facetool';

export class TextTool implements Tool3D {
  private box = new Glow(0x22e6ff, 0.001, 2.5);
  private hint = new Glow(0xff9f2e, 0.55, 2.5);
  private band = document.createElement('div');
  private grab: { x: number; y: number; at: V3; moved: boolean; /** from the finger to the middle of a wrapped text, px */ off?: [number, number] } | null = null;
  private sweep: { x: number; y: number; x1: number; y1: number; hit: THREE.Intersection | null } | null = null;
  private seen: { p: Float32Array; tri: number; tris: Set<number> | null } | null = null;

  /** opened by a tap in the Move tool: go back there afterwards */
  private back = false;

  constructor(private v: View) {
    v.layer.add(this.box.group, this.hint.group);
    this.band.style.cssText = 'position:fixed;display:none;z-index:25;pointer-events:none;border:1.5px dashed #ff9f2e;background:rgb(255 159 46 / .14);border-radius:3px';
    document.body.append(this.band);
    const k = this.knob;
    k.className = 'text-knob'; k.title = 'Drag to turn the text'; k.setAttribute('aria-hidden', 'true');
    k.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>';
    this.stem.className = 'text-stem';
    v.canvas.parentElement!.append(this.stem, k);
    k.addEventListener('pointerdown', (e) => this.hold(e)); k.addEventListener('pointermove', (e) => this.twist(e));
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) k.addEventListener(n, () => this.release());
  }
  /** Round handle under the text, and the line that ties it to the box. */
  private knob = document.createElement('div');
  private stem = document.createElement('div');
  private turning: { id: number; m: number[]; M: THREE.Matrix4; from: number; turn: number; /** the finger may pick the handle up beside its middle */ screen: boolean } | null = null;
  /** -1 = handle below the text, 1 = above, where that place is hidden */
  private side: 1 | -1 = -1;
  /** Direction from the middle of the text to the finger, in the text plane as it was at the start. */
  private aim(e: PointerEvent, m: number[], M: THREE.Matrix4, screen: boolean): number | null {
    const c = new THREE.Vector3(...axis(m, 3)).applyMatrix4(M);
    if (screen) { const r = this.v.canvas.getBoundingClientRect(), p = c.clone().project(this.v.cam); return Math.atan2(r.top + ((1 - p.y) / 2) * r.height - e.clientY, e.clientX - r.left - ((p.x + 1) / 2) * r.width); }
    const n = new THREE.Vector3(...axis(m, 2)).transformDirection(M), p = this.v.rayAt(e.clientX, e.clientY).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, c), new THREE.Vector3())?.applyMatrix4(M.clone().invert());
    if (!p) return null;
    const q = local(m, [p.x, p.y, p.z]); return Math.atan2(q[1], q[0]);
  }
  private hold(e: PointerEvent): void {
    const t = get().text, o = get().objects.find((q) => q.id === t?.obj);
    if (!t || !o || e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const M = frameMatrix(o), m = t.c.localMatrix, c = new THREE.Vector3(...axis(m, 3)).applyMatrix4(M), lean = Math.abs(new THREE.Vector3(...axis(m, 2)).transformDirection(M).dot(c.sub(this.v.cam.position).normalize())), screen = lean < 0.2, from = this.aim(e, m, M, screen);
    if (from === null) return;
    this.turning = { id: e.pointerId, m, M, from, turn: t.c.turn, screen };
    this.knob.setPointerCapture(e.pointerId); this.knob.dataset.on = '';
  }
  private twist(e: PointerEvent): void {
    const k = this.turning, t = get().text;
    if (!k || !t || e.pointerId !== k.id) return;
    const a = this.aim(e, k.m, k.M, k.screen);
    if (a === null) return;
    let turn = k.turn + ((a - k.from) * 180) / Math.PI;
    const straight = Math.round(turn / 45) * 45;
    turn = Math.abs(turn - straight) < 2.5 ? straight : Math.round(turn); // settles on straight and slanted by itself
    turn = ((((turn + 180) % 360) + 360) % 360) - 180; if (turn === -180) turn = 180;
    if (turn !== t.c.turn) changeText({ turn });
  }
  private release(): void { if (!this.turning) return; this.turning = null; delete this.knob.dataset.on; this.v.label(null); this.v.invalidate(); }
  private hideKnob(): void { this.release(); this.knob.style.display = this.stem.style.display = 'none'; }
  dispose(): void { this.band.remove(); this.knob.remove(); this.stem.remove(); }
  enter(): void { warmUp(); void openBook().catch(() => undefined); void loadFont(fontOf('').id).catch(() => undefined); }
  leave(): void { void finishText(); this.hideKnob(); this.box.hide(); this.hint.hide(); this.seen = null; this.band.style.display = 'none'; this.v.canvas.style.cursor = ''; this.v.label(null); }

  /* ---- picking ------------------------------------------------------------- */

  /** Open the text at a hit. Also used by the Move tool. */
  openAt(hit: THREE.Intersection | null, back = false): boolean {
    const t = pickText(hit);
    if (!t || get().busy !== null) return false;
    this.back = back;
    if (t.live) { flushSync(() => openText(t.o, t.c, { from: 'edit' })); return true; }
    // Its surface was changed since: wipe the shape off and type it again.
    return this.replace(targetAt(t.spot, this.v.cam), true);
  }
  /** Edit the writing at a spot, whatever tool is on. Also used by the menu. */
  rewrite(q: Target, back = false): boolean { this.back = back; return get().busy === null && this.replace(q); }
  private replace(q: Target | null, quiet = false): boolean {
    let ok = false;
    if (q) flushSync(() => { void replaceAt(q).then((found) => { if (!found && !quiet) toast(q.box ? 'There is no raised or sunk lettering in that box.' : 'No separate letters found here. Drag a box around the old text instead.', 'info', 5000); }); ok = !!get().text; });
    return ok;
  }
  /** Do it again once fonts that were missing have arrived, unless something else has begun by then. */
  private after(f: () => void): boolean { const w = lettersWait(), o = get().objects; if (!w) return false; void w.then(() => { const s = get(); if (s.tool === 'text' && s.objects === o && !s.text && s.busy === null) f(); }); return true; }
  tap(hit: THREE.Intersection | null, e?: PointerEvent): void {
    if (get().busy !== null) return;
    this.hint.hide(); this.seen = null;
    if (get().text) { // a tap beside the text ends typing; on another text it moves on to that one
      const at = e && [e.clientX, e.clientY];
      void finishText().then(() => { const h = at && this.v.pickAt(at[0], at[1]); if (h) this.openAt(h); });
      return;
    }
    if (this.openAt(hit)) return;
    const s = hit && spotOf(hit);
    if (!s) return;
    let q = targetAt(s, this.v.cam);
    const here = lettersAt(q)?.sure, again = (): void => this.tap(hit, e);
    if (this.after(again)) return;
    if (e && !here) { // between two letters, or just beside one
      const far = e.pointerType === 'touch' ? 16 : 8, near = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].map(([x, y]) => this.v.pickAt(e.clientX + x * far, e.clientY + y * far));
      for (const h of near) { const n = h && spotOf(h); if (!n || (n.p.id === s.p.id && n.T.flat[n.tri] === s.T.flat[s.tri])) continue; const t = targetAt(n, this.v.cam), sure = lettersAt(t)?.sure; if (this.after(again)) return; if (sure) { q = t; break; } }
    }
    if (lettersAt(q)?.sure) { this.replace(q); return; } // writing that came with the model opens with its own words and font
    flushSync(() => newText(s.o, s.p, s.T, s.tri, this.plane(s)));
  }
  /** Upright on walls; on level faces it reads left to right as seen now. */
  private plane(s: Spot, turn = 0): number[] {
    const n: V3 = [s.T.nor[s.tri * 3], s.T.nor[s.tri * 3 + 1], s.T.nor[s.tri * 3 + 2]], up = upIn(s.o), level = Math.abs(n[0] * up[0] + n[1] * up[1] + n[2] * up[2]) > 0.9;
    let a = 0;
    if (level) { const m = frameOf(n, 0, up, s.at), r = rightOf(this.v.cam, s), x = axis(m, 0), y = axis(m, 1), d = (p: V3): number => p[0] * r[0] + p[1] * r[1] + p[2] * r[2]; a = (Math.round(Math.atan2(d(y), d(x)) / (Math.PI / 2)) * Math.PI) / 2; }
    return turned(frameOf(n, 0, up, s.at), a + (turn * Math.PI) / 180);
  }
  /** To the middle of the face it lies on, or into view between the bar and a phone's keyboard. */
  apply(v: { centre?: true; show?: 'keys' | 'all' }): void {
    const t = get().text, o = get().objects.find((q) => q.id === t?.obj);
    if (t && o && v.show && hooks.textBar) {
      const h = this.v.clear().h, seen = Math.min(h, (window.visualViewport?.height ?? 1e4) - this.v.canvas.getBoundingClientRect().top), low = v.show === 'keys' && seen > h * 0.85 && h > 560 ? h * 0.54 : seen; // inside a frame the keyboard goes unreported
      this.v.bring(new THREE.Vector3(...point(t.c.localMatrix, 0, 0, 0)).applyMatrix4(frameMatrix(o)), hooks.textBar.offsetHeight + 16, low - 8);
      return;
    }
    if (!t || !o || !v.centre) return;
    const M = frameMatrix(o), m = t.c.localMatrix, n = new THREE.Vector3(...axis(m, 2)).transformDirection(M), host = this.v.meshOf(o.id, t.c.hostMeshId);
    if (!host) return;
    const ray = new THREE.Raycaster(new THREE.Vector3(...point(m, 0, 0, 0)).applyMatrix4(M).addScaledVector(n, 0.05), n.clone().negate()), [x0, y0] = t.c.box;
    let h = ray.intersectObject(host, false)[0];
    if (!h || h.distance > 0.1) { ray.ray.origin.copy(new THREE.Vector3(...point(m, x0 - 0.3, y0 - 0.3, 0.05)).applyMatrix4(M)); h = ray.intersectObject(host, false)[0]; } // the middle may be cut away
    const s = h && spotOf(h);
    if (!s) return;
    const f = faceAt(s.T, s.tri, s.at, 0), r = [Infinity, Infinity, -Infinity, -Infinity];
    for (const q of f.tris) for (let k = 0; k < 3; k++) { const p = local(m, s.T.pos.subarray(q * 9 + k * 3, q * 9 + k * 3 + 3)); r[0] = Math.min(r[0], p[0]); r[1] = Math.min(r[1], p[1]); r[2] = Math.max(r[2], p[0]); r[3] = Math.max(r[3], p[1]); }
    moveTextTo(frameFrom(axis(m, 0), axis(m, 1), axis(m, 2), point(m, (r[0] + r[2]) / 2, (r[1] + r[3]) / 2, 0)), t.c.turn);
  }

  /* ---- pointer -------------------------------------------------------------- */

  hover(x: number, y: number): void {
    if (this.sweep || this.grab) return;
    const hit = this.v.pickAt(x, y), t = pickText(hit), edit = get().text, s = hit && spotOf(hit);
    this.v.canvas.style.cursor = t ? (edit && t.c.id === edit.c.id ? 'move' : 'text') : hit ? (edit ? '' : 'crosshair') : '';
    if (edit || get().textKind !== 'box' || !get().textWipe || !s || t) { if (this.hint.group.visible) { this.hint.hide(); this.seen = null; this.v.invalidate(); } return; }
    if (this.seen && this.seen.p === s.T.pos && (this.seen.tri === s.tri || this.seen.tris?.has(s.tri))) return;
    const r = peekRelief(s, this.v.cam);
    this.seen = { p: s.T.pos, tri: s.tri, tris: r?.tris ?? null };
    if (!r) { this.hint.hide(); this.v.invalidate(); return; }
    const out = new Float32Array(r.tris.size * 9);
    let k = 0;
    for (const q of r.tris) { out.set(s.T.pos.subarray(q * 9, q * 9 + 9), k); k += 9; }
    this.hint.show(out, this.edges(r.frame, [-r.width / 2, -r.height / 2, r.width / 2, r.height / 2], r.mode === 'emboss' ? r.depth : 0), s.m);
    this.v.canvas.style.cursor = 'pointer';
    this.v.invalidate();
  }
  down(e: PointerEvent, hit: THREE.Intersection | null): boolean {
    const edit = get().text, s = hit && spotOf(hit);
    if (edit) {
      const t = pickText(hit);
      if (!t || t.c.id !== edit.c.id) return false;
      this.grab = { x: e.clientX, y: e.clientY, at: t.spot.at, moved: false };
      return true;
    }
    if (get().textKind !== 'box') return false;
    // A box may begin a little beside the model.
    if (!s && ![[1, 0], [0, 1], [-1, 0], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].some(([x, y]) => [24, 56].some((r) => this.v.pickAt(e.clientX + x * r, e.clientY + y * r)))) return false;
    this.sweep = { x: e.clientX, y: e.clientY, x1: e.clientX, y1: e.clientY, hit };
    return true;
  }
  drag(e: PointerEvent): void {
    const w = this.sweep, g = this.grab;
    if (w) {
      w.x1 = e.clientX; w.y1 = e.clientY;
      if (Math.hypot(w.x1 - w.x, w.y1 - w.y) < 6) return;
      this.hint.hide();
      Object.assign(this.band.style, { display: 'block', left: `${Math.min(w.x, w.x1)}px`, top: `${Math.min(w.y, w.y1)}px`, width: `${Math.abs(w.x1 - w.x)}px`, height: `${Math.abs(w.y1 - w.y)}px` });
      this.v.invalidate(); return;
    }
    const t = get().text, o = get().objects.find((q) => q.id === t?.obj);
    if (!g || !t || !o || (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5)) return;
    g.moved = true;
    if (t.c.wrap) { // it lands on whatever is under it now, facing the person as before
      const rect = this.v.canvas.getBoundingClientRect(), c = new THREE.Vector3(...axis(t.c.localMatrix, 3)).applyMatrix4(frameMatrix(o)).project(this.v.cam);
      g.off ??= [((c.x + 1) / 2) * rect.width + rect.left - g.x, ((1 - c.y) / 2) * rect.height + rect.top - g.y];
      const X = e.clientX + g.off[0], Y = e.clientY + g.off[1], hit = this.v.pickAt(X, Y) ?? this.v.pickAt(e.clientX, e.clientY);
      if (hit?.object.userData.object !== o.id) return;
      const ray = this.v.rayAt(X, Y), look = ray.direction.clone();
      const d = hit.point.clone().sub(ray.origin).dot(look);
      moveTextTo(this.facing(o, look, ray.at(d, new THREE.Vector3()), t.c.turn), t.c.turn, d);
      return;
    }
    const M = frameMatrix(o), m = t.c.localMatrix, n = new THREE.Vector3(...axis(m, 2)).transformDirection(M), hit = this.v.pickAt(e.clientX, e.clientY), s = hit && spotOf(hit);
    // Onto another face of the same part, or along the plane it is in.
    if (s && s.p.id === t.c.hostMeshId && hit.face && new THREE.Vector3(s.T.nor[s.tri * 3], s.T.nor[s.tri * 3 + 1], s.T.nor[s.tri * 3 + 2]).transformDirection(M).dot(n) < 0.999 && Math.abs(local(m, s.at)[2]) > 0.3 && !pickText(hit)) { g.at = s.at; moveTextTo(this.plane(s, t.c.turn), t.c.turn); return; }
    const p0 = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...g.at).applyMatrix4(M)), p = this.v.rayAt(e.clientX, e.clientY).intersectPlane(p0, new THREE.Vector3())?.applyMatrix4(M.clone().invert());
    if (!p) return;
    const a = local(m, [p.x, p.y, p.z]), b = local(m, g.at), q = get().snap ? 0.5 : 0.01, dx = Math.round((a[0] - b[0]) / q) * q, dy = Math.round((a[1] - b[1]) / q) * q;
    if (!dx && !dy) return;
    const by = [0, 1, 2].map((k) => m[k] * dx + m[4 + k] * dy);
    g.at = g.at.map((v, k) => v + by[k]) as V3;
    moveTextTo(frameFrom(axis(m, 0), axis(m, 1), axis(m, 2), point(m, dx, dy, 0)), t.c.turn);
  }
  up(): void {
    const w = this.sweep;
    this.sweep = null; this.grab = null; this.band.style.display = 'none';
    if (!w) return;
    if (Math.hypot(w.x1 - w.x, w.y1 - w.y) < 6) { this.tap(w.hit); return; }
    const b = [Math.min(w.x, w.x1), Math.min(w.y, w.y1), Math.max(w.x, w.x1), Math.max(w.y, w.y1)] as const, q = targetIn(...b, (x, y) => this.v.pickAt(x, y), (x, y) => this.v.rayAt(x, y), this.v.cam);
    if (get().textWipe) { this.replace(q); return; }
    this.boxed(q, b);
  }
  private boxed(q: Target | null, b: readonly [number, number, number, number]): void {
    const sure = q && q.T.n < 250000 && lettersAt(q)?.sure;
    if (sure !== null && this.after(() => this.boxed(q, b))) return;
    if (sure) { this.replace(q); return; } // a box around words that are there already edits them
    if (!this.wrap(...b)) toast('There is nothing under that box. Draw it over the item.', 'info', 4000);
  }
  /** Lay a new text over what the box covers, facing the person. */
  private wrap(x0: number, y0: number, x1: number, y1: number): boolean {
    if (get().busy !== null || x1 - x0 < 6 || y1 - y0 < 6) return false;
    const spots = new Map<string, { s: Spot; n: number }>(), deep: number[] = [], cam = this.v.cam, look = this.v.rayAt((x0 + x1) / 2, (y0 + y1) / 2).direction.clone();
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const h = this.v.pickAt(x0 + ((x1 - x0) * (i + 0.5)) / 9, y0 + ((y1 - y0) * (j + 0.5)) / 9), s = h && spotOf(h); if (!s) continue; const k = `${s.o.id} ${s.p.id}`, was = spots.get(k); if (was) was.n++; else spots.set(k, { s, n: 1 }); }
    const best = [...spots.values()].sort((a, b) => b.n - a.n)[0]?.s;
    if (!best) return false;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const h = this.v.pickAt(x0 + ((x1 - x0) * (i + 0.5)) / 9, y0 + ((y1 - y0) * (j + 0.5)) / 9); if (h?.object.userData.object === best.o.id) deep.push(h.point.clone().sub(cam.position).dot(look)); }
    const d = deep.sort((a, b) => a - b)[deep.length >> 1], at = cam.position.clone().addScaledVector(look, d), mm = this.v.pixel(at);
    flushSync(() => wrapText(best.o, best.p, this.facing(best.o, look, at, 0), d, (x1 - x0) * mm, (y1 - y0) * mm));
    return true;
  }
  /** A text plane that looks at the person: x to the right of the screen, z towards the eye. */
  private facing(o: State['objects'][0], look: THREE.Vector3, at: THREE.Vector3, turn: number): number[] {
    const z = look.clone().negate(), x = new THREE.Vector3(1, 0, 0).applyQuaternion(this.v.cam.quaternion).addScaledVector(z, -new THREE.Vector3(1, 0, 0).applyQuaternion(this.v.cam.quaternion).dot(z)).normalize(), y = z.clone().cross(x), inv = frameMatrix(o).invert(), v = (q: THREE.Vector3): V3 => { q.transformDirection(inv); return [q.x, q.y, q.z]; }, p = at.clone().applyMatrix4(inv);
    return turned(frameFrom(v(x), v(y), v(z), [p.x, p.y, p.z]), (turn * Math.PI) / 180);
  }

  /* ---- drawing ---------------------------------------------------------------- */

  sync(s: State, p: State | null): void {
    if (p?.text && !s.text && this.back) { this.back = false; setTimeout(() => { if (get().tool === 'text' && !get().text) set({ tool: 'move' }); }, 0); }
    if (p && (s.objects !== p.objects || s.textKind !== p.textKind || s.textWipe !== p.textWipe)) { this.hint.hide(); this.seen = null; }
    if (!p || s.text !== p.text || s.objects !== p.objects) this.draw();
  }
  private edges(m: number[], [x0, y0, x1, y1]: ArrayLike<number> & Iterable<number>, z: number, pad = 0.8): Float32Array {
    const c = [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad], [x0 - pad, y1 + pad]].map(([x, y]) => point(m, x, y, z + 0.05));
    return new Float32Array(c.flatMap((q, i) => [...q, ...c[(i + 1) % 4]]));
  }
  private draw(): void {
    const t = get().text, o = get().objects.find((q) => q.id === t?.obj);
    if (!t || !o) { this.box.hide(); this.hideKnob(); this.v.invalidate(); return; }
    this.box.show(new Float32Array(9), this.edges(t.c.localMatrix, this.bounds(), t.c.mode === 'emboss' ? t.c.depth : 0), frameMatrix(o));
    this.v.invalidate();
  }
  /** Outline box; an empty text keeps a slot as high as one letter. */
  private bounds(): [number, number, number, number] { const c = get().text!.c, b = c.box; return b[2] - b[0] > 0.1 ? b : [-c.size, -c.size / 2, c.size, c.size / 2]; }
  /** Keep the bar beside its text: above it if there is room, else below, always fully on screen. */
  drawn(): void {
    const bar = hooks.textBar, t = get().text, o = get().objects.find((q) => q.id === t?.obj);
    if (!bar || !t || !o) return;
    const M = frameMatrix(o), [x0, y0, x1, y1] = this.bounds(), { w, h, l, t: top } = this.v.clear(), v = new THREE.Vector3(), z = t.c.mode === 'emboss' ? t.c.depth : 0;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) { v.set(...point(t.c.localMatrix, x, y, z)).applyMatrix4(M).project(this.v.cam); const X = ((v.x + 1) / 2) * w, Y = ((1 - v.y) / 2) * h; a = Math.min(a, X); b = Math.min(b, Y); c = Math.max(c, X); d = Math.max(d, Y); }
    // The handle to turn it with hangs 46 px under the text, or stands over it where the lower place cannot be reached.
    const mid = new THREE.Vector3(...point(t.c.localMatrix, 0, 0, z)).applyMatrix4(M), mm = this.v.pixel(mid), px = (x: number, y: number): [number, number] => { v.set(...point(t.c.localMatrix, x, y, z)).applyMatrix4(M).project(this.v.cam); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]; };
    const spot = (s: 1 | -1): { foot: [number, number]; at: [number, number] } => { const edge = s > 0 ? y1 + 0.8 : y0 - 0.8, foot = px((x0 + x1) / 2, edge), far = px((x0 + x1) / 2, edge + s * mm * 46), dx = far[0] - foot[0], dy = far[1] - foot[1], l = Math.hypot(dx, dy) || 1, k = Math.max(l, 40) / l; return { foot, at: [foot[0] + dx * k, foot[1] + dy * k] }; };
    const shown = bar.getBoundingClientRect(), view = this.v.canvas.getBoundingClientRect(), free = ([x, y]: [number, number]): boolean => x > 24 && x < w - 24 && y > 24 && y < h - 24 && (w >= 720 || y > shown.bottom - view.top + 20) && y + view.top < (window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : 1e4) - 20;
    if (!this.turning) this.side = !free(spot(-1).at) && free(spot(1).at) ? 1 : -1;
    const { foot, at } = spot(this.side), len = Math.hypot(at[0] - foot[0], at[1] - foot[1]);
    Object.assign(this.knob.style, { display: 'grid', transform: `translate(${at[0] - 22}px, ${at[1] - 22}px)` });
    Object.assign(this.stem.style, { display: 'block', width: `${Math.max(0, len - 16)}px`, transform: `translate(${foot[0]}px, ${foot[1]}px) rotate(${Math.atan2(at[1] - foot[1], at[0] - foot[0])}rad)` });
    if (this.turning) this.v.label(`${Math.round(t.c.turn)}°`, mid);
    a = Math.min(a, at[0] - 24); b = Math.min(b, at[1] - 24); c = Math.max(c, at[0] + 24); d = Math.max(d, at[1] + 24);
    const vis = window.visualViewport, box = this.v.canvas.getBoundingClientRect(), low = Math.min(h, vis ? vis.offsetTop + vis.height - box.top : h) - 8, high = Math.max(8, vis ? vis.offsetTop - box.top + 8 : 8, Math.min(top, 12)), bw = bar.offsetWidth, bh = bar.offsetHeight, phone = w < 720, left = phone ? 8 : Math.min(l || 8, w - bw - 8), gap = 16;
    const x = Math.max(left, Math.min(w - bw - (phone ? 8 : 96), (a + c) / 2 - bw / 2)), above = b - gap - bh, y = phone ? high : above >= high ? above : d + gap + bh <= low ? d + gap : b - high > low - d ? high : low - bh;
    bar.style.transform = `translate(${Math.round(Math.max(phone ? 8 : 8, x))}px, ${Math.round(Math.max(high, Math.min(low - bh, y)))}px)`;
    bar.style.opacity = '1';
  }
}
function turned(m: number[], a: number): number[] {
  if (!a) return m;
  const c = Math.cos(a), s = Math.sin(a), x = axis(m, 0), y = axis(m, 1);
  return frameFrom([0, 1, 2].map((k) => x[k] * c + y[k] * s) as V3, [0, 1, 2].map((k) => y[k] * c - x[k] * s) as V3, axis(m, 2), axis(m, 3));
}
