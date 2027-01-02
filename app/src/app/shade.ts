/** shade.ts: how light falls on a mesh. Small triangles that hardly bend are shaded as the one curve they stand for; large ones stay flat, as they will be printed. */
import type { Clay } from '../engine/clay';

/** Normals for these triangles, nine numbers each. `most`: triangles with a longer side than this count as flat faces, mm. */
export function shade(c: Clay, list: Iterable<number>, N: Float32Array, most = 2.5): void {
  const { T } = c, m2 = most * most, large = (t: number): boolean => { const o = t * 3; return c.len2(T[o], T[o + 1]) > m2 || c.len2(T[o + 1], T[o + 2]) > m2 || c.len2(T[o + 2], T[o]) > m2; };
  for (const t of list) {
    c.face(t);
    const { x, y, z, l } = c, d = l || 1, nx = x / d, ny = y / d, nz = z / d, flat = !l || large(t);
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3;
      let a = x, b = y, e = z;
      if (!flat) {
        const r = c.around(T[t * 3 + k]);
        for (let j = 0; j < r.length; j++) { const q = r[j]; if (q === t) continue; c.face(q); const g = (c.x * nx + c.y * ny + c.z * nz) / (c.l || 1); if (g > 0.82 && (g > 0.9985 || !large(q))) { a += c.x; b += c.y; e += c.z; } }
      }
      const s = Math.sqrt(a * a + b * b + e * e) || 1;
      N[o] = a / s; N[o + 1] = b / s; N[o + 2] = e / s;
    }
  }
}
