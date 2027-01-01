/** textframe.ts: moving, scaling and re-seating the plane a text lies in. */
import type { TextConfig } from '../geometry/textBuilder';
import { cross, unit, V3 } from './face';

export const axis = (m: number[], k: number): V3 => [m[k * 4], m[k * 4 + 1], m[k * 4 + 2]];
export const frameFrom = (x: V3, y: V3, n: V3, at: V3): number[] => [...x, 0, ...y, 0, ...n, 0, ...at, 1];
export const point = (m: number[], x: number, y: number, z: number): V3 => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]) as V3;
/** Object space → text plane. */
export function local(m: number[], p: ArrayLike<number>): V3 { const d = [p[0] - m[12], p[1] - m[13], p[2] - m[14]]; return [0, 1, 2].map((k) => d[0] * m[k * 4] + d[1] * m[k * 4 + 1] + d[2] * m[k * 4 + 2]) as V3; }

export function moveText(c: TextConfig, by: V3): TextConfig { const m = c.localMatrix.slice(); for (let k = 0; k < 3; k++) m[12 + k] += by[k]; return { ...c, localMatrix: m }; }
/** What a text becomes when its object was scaled. A mirrored object keeps readable text. */
export function scaleText(c: TextConfig, s: V3): TextConfig {
  if (s[0] === 1 && s[1] === 1 && s[2] === 1) return c;
  const m = c.localMatrix, mul = (a: V3): V3 => [a[0] * s[0], a[1] * s[1], a[2] * s[2]], raw: V3 = [axis(m, 2)[0] / s[0], axis(m, 2)[1] / s[1], axis(m, 2)[2] / s[2]], n = unit(raw), Y = mul(axis(m, 1)), h = Math.hypot(...Y), d = Y[0] * n[0] + Y[1] * n[1] + Y[2] * n[2];
  const y = unit([Y[0] - d * n[0], Y[1] - d * n[1], Y[2] - d * n[2]]), x = cross(y, n), k = 1 / Math.hypot(...raw);
  return { ...c, size: c.size * h, ...(c.full ? { full: c.full * h } : {}), depth: c.depth * k, bevel: c.bevel * k, curveRadius: c.curveRadius * h, box: c.box.map((v) => v * h) as TextConfig['box'], ...(c.eye ? { eye: c.eye * k } : {}), ...(c.span ? { span: [c.span[0] * k, c.span[1] * k] as [number, number] } : {}), localMatrix: frameFrom(x, y, n, mul(axis(m, 3))), surfaceNormal: n };
}
/** How far the surface under a raised text has moved along its normal. 0 if part of it is still where it was. */
export function seatOf(P: Float32Array, c: TextConfig): number {
  if (c.wrap) return 0; // lies on many surfaces at once; opening it lays it out anew
  const [x0, y0, x1, y1] = c.box, n = axis(c.localMatrix, 2), found: number[] = [];
  for (const [u, v] of [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]]) {
    const q = point(c.localMatrix, x0 + (x1 - x0) * u, y0 + (y1 - y0) * v, 0);
    let best = Infinity;
    for (let i = 0; i < P.length; i += 9) { // where the line through the text crosses a triangle facing the same way
      const a = [P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]] as V3, b = [P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]] as V3, w = cross(a, b), f = w[0] * n[0] + w[1] * n[1] + w[2] * n[2];
      if (f <= 0 || f < 0.999 * Math.hypot(...w)) continue;
      const s: V3 = [q[0] - P[i], q[1] - P[i + 1], q[2] - P[i + 2]], g = cross(s, n), e = -(b[0] * g[0] + b[1] * g[1] + b[2] * g[2]) / f, h = (a[0] * g[0] + a[1] * g[1] + a[2] * g[2]) / f;
      if (h < -1e-6 || e < -1e-6 || h + e > 1 + 1e-6) continue;
      const t = -(s[0] * w[0] + s[1] * w[1] + s[2] * w[2]) / f;
      if (Math.abs(t) < Math.abs(best)) best = t;
    }
    if (Math.abs(best) < 0.01) return 0;
    if (best !== Infinity) found.push(best);
  }
  return found.sort((a, b) => a - b)[found.length >> 1] ?? 0;
}
