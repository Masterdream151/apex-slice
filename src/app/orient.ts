/**
 * orient.ts: pick the side to print on.
 *
 * Every large face of the convex hull is tried as the bottom. A side is good when little of the
 * surface then hangs over at more than 45° (needs supports), much of it touches the plate, and
 * the part does not become taller than it has to be.
 */
import * as THREE from 'three';
import { hullFacets } from '../viewport/flat';
import { geos } from './geometry';
import { boxOfObject, dropped, edit, get, matrixOf, SceneObject, toast } from './store';

export function bestSide(o: SceneObject): THREE.Quaternion {
  const m = matrixOf(o), flip = Math.sign(m.determinant());
  // Triangles in bed space: normal × area, lowest corner decided later per direction.
  const list: { n: Float32Array; a: Float32Array; c: Float32Array }[] = [];
  let total = 0;
  for (const p of o.parts) {
    const P = geos.get(p.geo)!.positions, all = P.length / 9, step = Math.max(1, Math.floor(all / 60000)), N = Math.ceil(all / step), n = new Float32Array(N * 3), a = new Float32Array(N), c = new Float32Array(N * 9);
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], e = new THREE.Vector3(), f = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      const o9 = i * step * 9;
      for (let k = 0; k < 3; k++) v[k].fromArray(P, o9 + k * 3).applyMatrix4(m).toArray(c, i * 9 + k * 3);
      f.crossVectors(e.subVectors(v[1], v[0]).clone(), v[2].clone().sub(v[0])).multiplyScalar(flip);
      const l = f.length();
      a[i] = l / 2; total += l / 2;
      if (l) f.multiplyScalar(1 / l).toArray(n, i * 3);
    }
    list.push({ n, a, c });
  }
  const cost = (d: THREE.Vector3): number => { // d = direction that would point down
    let low = -Infinity, high = Infinity;
    for (const { c } of list) for (let i = 0; i < c.length; i += 3) { const h = c[i] * d.x + c[i + 1] * d.y + c[i + 2] * d.z; if (h > low) low = h; if (h < high) high = h; }
    let hang = 0, touch = 0, dents = 0;
    for (const { n, a, c } of list) for (let i = 0; i < a.length; i++) {
      const k = n[i * 3] * d.x + n[i * 3 + 1] * d.y + n[i * 3 + 2] * d.z;
      if (k < 0.7072) continue;
      const h = Math.min(...[0, 3, 6].map((q) => low - (c[i * 9 + q] * d.x + c[i * 9 + q + 1] * d.y + c[i * 9 + q + 2] * d.z)));
      if (h < 0.06 && k > 0.999) touch += a[i]; else { hang += a[i] * (0.4 + (k - 0.7072) * 2); if (h > 0.06) dents += a[i] * Math.min(1, h / 40); }
    }
    return (hang + dents * 0.4) / total + 0.12 * ((low - high) / Math.cbrt(boxVolume)) - 0.55 * Math.sqrt(touch / total) + (touch < 20 ? 0.5 : 0);
  };
  const size = boxOfObject(o).getSize(new THREE.Vector3()), boxVolume = Math.max(1, size.x * size.y * size.z);
  const down = new THREE.Vector3(0, 0, -1), dirs = [down, ...hullFacets(o.parts.map((p) => p.geo), m).map((f) => f.normal)];
  let best = down, bc = cost(down) - 0.02; // stay put unless another side is clearly better
  for (const d of dirs) { const c = cost(d); if (c < bc) { bc = c; best = d; } }
  return new THREE.Quaternion().setFromUnitVectors(best, down);
}
export function orientSelected(): void {
  const s = get(), sel = new Set(s.selected);
  let turned = 0;
  const next = s.objects.map((o) => {
    if (sel.size && !sel.has(o.id)) return o;
    const q = bestSide(o);
    if (Math.abs(q.w) > 0.99999) return o;
    turned++;
    const r = q.multiply(new THREE.Quaternion(...o.quat)).normalize();
    return dropped({ ...o, quat: [r.x, r.y, r.z, r.w] });
  });
  if (turned) edit(next); else toast('This is already the best side to print on.', 'info', 2600);
}
