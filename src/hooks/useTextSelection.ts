/**
 * useTextSelection.ts: which text is under the pointer.
 *
 * Tier A, text made in this app: the ray meets the text's own mesh, or a point inside the outline
 * box of a text that was cut in. Tier B, lettering baked into an imported mesh: the triangles that
 * stand out of or sink into a flat face, taken letter by letter or by a dragged box.
 *
 * The functions are plain so the viewport can use them; the hook gives components the open text.
 */
import * as THREE from 'three';
import { cancelText, changeText, finishText, live, removeText, Target, textAt } from '../app/text';
import { SceneObject, TextEdit, useApp } from '../app/store';
import { findRelief, Relief, TextConfig } from '../geometry/textBuilder';
import { V3 } from '../app/face';
import { Spot, spotOf } from '../viewport/facetool';

export interface TextHit { spot: Spot; o: SceneObject; c: TextConfig; /** settings can still be changed directly */ live: boolean }
/** Tier A. */
export function pickText(hit: THREE.Intersection | null): TextHit | null {
  const spot = hit && spotOf(hit), c = spot && textAt(spot.o, spot.p, spot.at);
  return spot && c ? { spot, o: spot.o, c, live: live(spot.o, c) } : null;
}
/** The way "right" points for the person looking, in the object's space. */
export function rightOf(cam: THREE.Camera, spot: Spot): V3 { const v = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).transformDirection(spot.m.clone().invert()); return [v.x, v.y, v.z]; }

const LIMIT = 250000; // triangles; larger meshes are only searched on a tap
/** Tier B, one tap: the lettering that would be replaced here, for highlighting. */
export function peekRelief(spot: Spot, cam: THREE.Camera): Relief | null { return spot.T.n > LIMIT ? null : findRelief(spot.T, spot.tri, spot.at, rightOf(cam, spot)); }
export const targetAt = (spot: Spot, cam: THREE.Camera): Target => ({ ...spot, right: rightOf(cam, spot) });
/** Tier B, dragged box: carry a rectangle on the screen over to the flat face below it. */
export function targetIn(x0: number, y0: number, x1: number, y1: number, pick: (x: number, y: number) => THREE.Intersection | null, ray: (x: number, y: number) => THREE.Ray, cam: THREE.Camera): Target | null {
  let best: Spot | null = null;
  const count = new Map<string, number>();
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) { // the plain surface is the largest flat face in the box
    const h = pick(x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * j) / 6), s = h && spotOf(h);
    if (!s) continue;
    const key = `${s.p.id}:${s.T.flat[s.tri]}`, edge = i === 0 || j === 0 || i === 6 || j === 6;
    count.set(key, (count.get(key) ?? 0) + (edge ? 1 : 0));
    const score = (q: Spot): number => q.T.flatArea[q.T.flat[q.tri]] * (0.2 + (count.get(`${q.p.id}:${q.T.flat[q.tri]}`) ?? 0));
    if (!best || score(s) > score(best)) best = s;
  }
  if (!best) return null;
  const n = new THREE.Vector3(best.T.nor[best.tri * 3], best.T.nor[best.tri * 3 + 1], best.T.nor[best.tri * 3 + 2]).transformDirection(best.m), plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...best.at).applyMatrix4(best.m)), inv = best.m.clone().invert(), box: V3[] = [];
  for (const [x, y] of [[x0, y1], [x1, y1], [x1, y0], [x0, y0]]) { const p = ray(x, y).intersectPlane(plane, new THREE.Vector3())?.applyMatrix4(inv); if (!p) return null; box.push([p.x, p.y, p.z]); }
  return { ...best, right: rightOf(cam, best), box };
}

/** The open text and what can be done with it. */
export function useTextSelection(): { edit: TextEdit | null; change: (d: Partial<TextConfig>) => void; done: () => void; cancel: () => void; remove: () => void } {
  return { edit: useApp((s) => s.text), change: changeText, done: () => void finishText(), cancel: cancelText, remove: () => void removeText() };
}
