/** Candidate resting faces for "lay flat": the large planar facets of an object's convex hull. */
import * as THREE from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { geos } from '../app/geometry';

export interface Facet { normal: THREE.Vector3; pts: THREE.Vector3[]; area: number }

export function hullFacets(ids: string[], m: THREE.Matrix4): Facet[] {
  // Extreme points along many directions reproduce the hull well and keep it small.
  const N = 900, dirs: number[] = [];
  for (let i = 0; i < N; i++) { const z = 1 - (2 * i + 1) / N, r = Math.sqrt(1 - z * z), a = i * 2.399963; dirs.push(r * Math.cos(a), r * Math.sin(a), z); }
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) { const l = Math.hypot(x, y, z); dirs.push(x / l, y / l, z / l); }
  const D = dirs.length / 3, best = new Float64Array(D).fill(-Infinity), at = new Float64Array(D * 3);
  const e = m.elements;
  // Thin the input first: only points extreme in at least one coarse direction bin matter.
  for (const id of ids) {
    const p = geos.get(id)!.positions, stride = Math.max(1, Math.floor(p.length / 3 / 60000)) * 3;
    for (let i = 0; i < p.length; i += stride) {
      const x = e[0] * p[i] + e[4] * p[i + 1] + e[8] * p[i + 2] + e[12], y = e[1] * p[i] + e[5] * p[i + 1] + e[9] * p[i + 2] + e[13], z = e[2] * p[i] + e[6] * p[i + 1] + e[10] * p[i + 2] + e[14];
      for (let k = 0; k < D; k++) { const d = x * dirs[k * 3] + y * dirs[k * 3 + 1] + z * dirs[k * 3 + 2]; if (d > best[k] + 1e-6) { best[k] = d; at[k * 3] = x; at[k * 3 + 1] = y; at[k * 3 + 2] = z; } }
    }
  }
  const seen = new Set<string>(), pts: THREE.Vector3[] = [];
  for (let k = 0; k < D; k++) { const s = `${at[k * 3].toFixed(3)},${at[k * 3 + 1].toFixed(3)},${at[k * 3 + 2].toFixed(3)}`; if (!seen.has(s)) { seen.add(s); pts.push(new THREE.Vector3(at[k * 3], at[k * 3 + 1], at[k * 3 + 2])); } }
  if (pts.length < 4) return [];
  const hull = new ConvexHull().setFromPoints(pts);
  // Merge hull triangles that share a plane.
  const groups: { n: THREE.Vector3; d: number; pts: THREE.Vector3[]; area: number }[] = [];
  for (const f of hull.faces) {
    const tri: THREE.Vector3[] = [];
    let edge = f.edge;
    do { tri.push(edge.head().point); edge = edge.next; } while (edge !== f.edge);
    const g = groups.find((q) => q.n.dot(f.normal) > 0.9995 && Math.abs(q.d - f.normal.dot(tri[0])) < 0.05);
    if (g) { g.pts.push(...tri); g.area += f.area; } else groups.push({ n: f.normal.clone(), d: f.normal.dot(tri[0]), pts: tri, area: f.area });
  }
  const total = groups.reduce((a, g) => a + g.area, 0);
  return groups.filter((g) => g.area > Math.max(8, total * 0.006)).sort((a, b) => b.area - a.area).slice(0, 28).map((g) => ({ normal: g.n, pts: outline(g.pts, g.n), area: g.area }));
}

/** Order coplanar points around their centre and drop duplicates. */
function outline(p: THREE.Vector3[], n: THREE.Vector3): THREE.Vector3[] {
  const c = p.reduce((a, q) => a.add(q), new THREE.Vector3()).divideScalar(p.length);
  const u = new THREE.Vector3().subVectors(p[0], c).normalize(), v = new THREE.Vector3().crossVectors(n, u);
  const seen = new Set<string>();
  return p.filter((q) => { const k = `${q.x.toFixed(3)},${q.y.toFixed(3)},${q.z.toFixed(3)}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((q) => ({ q, a: Math.atan2(q.clone().sub(c).dot(v), q.clone().sub(c).dot(u)) })).sort((a, b) => a.a - b.a).map((o) => o.q);
}

/** Slightly shrunken translucent patch lying just outside the facet. */
export function facetMesh(f: Facet, material: THREE.Material): THREE.Mesh {
  const c = f.pts.reduce((a, q) => a.add(q), new THREE.Vector3()).divideScalar(f.pts.length);
  const p = f.pts.map((q) => q.clone().lerp(c, 0.12).addScaledVector(f.normal, 0.12));
  const v: number[] = [];
  for (let i = 1; i + 1 < p.length; i++) v.push(...p[0].toArray(), ...p[i].toArray(), ...p[i + 1].toArray());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  const m = new THREE.Mesh(g, material);
  m.userData.facet = f;
  m.renderOrder = 3;
  return m;
}
