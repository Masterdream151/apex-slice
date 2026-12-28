/** basics.ts: simple closed solids to start a model from, in millimetres. */
import { circle, extruded, hexagon, Loop, rectangle } from './outline';

export const BASICS = [['box', 'Box'], ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['sphere', 'Ball'], ['hex', 'Hexagon'], ['wedge', 'Wedge'], ['tube', 'Tube'], ['plate', 'Plate']] as const;
export type Basic = (typeof BASICS)[number][0];
export function basic(kind: Basic): Float32Array {
  const up = (loops: Loop[], h: number): Float32Array => extruded({ loops }, 0, h);
  switch (kind) {
    case 'box': return up([rectangle(30, 30, 0)], 20);
    case 'plate': return up([rectangle(80, 50, 5)], 4);
    case 'cylinder': return up([circle(24, 120)], 30);
    case 'tube': return up([circle(30, 128), circle(22, 128)], 30);
    case 'hex': return up([hexagon(24)], 20);
    case 'cone': return turned(120, [[15, 0], [0, 30]]);
    case 'sphere': return turned(96, Array.from({ length: 49 }, (_, i): [number, number] => [i % 48 ? 15 * Math.sin((i / 48) * Math.PI) : 0, 15 - 15 * Math.cos((i / 48) * Math.PI)]));
    case 'wedge': { // right triangle lying on its long side
      const p = up([[[0, 0], [30, 0], [0, 20]]], 20), q = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 3) { q[i] = p[i]; q[i + 1] = 20 - p[i + 2]; q[i + 2] = p[i + 1]; }
      return q;
    }
  }
}
/** Solid of revolution from [radius, height] pairs going up. */
function turned(n: number, line: [number, number][]): Float32Array {
  const out: number[] = [], at = ([r, z]: [number, number], i: number): number[] => [r * Math.cos(((i % n) / n) * 2 * Math.PI), r * Math.sin(((i % n) / n) * 2 * Math.PI), z];
  const full: [number, number][] = [...(line[0][0] > 0 ? [[0, line[0][1]] as [number, number]] : []), ...line, ...(line[line.length - 1][0] > 0 ? [[0, line[line.length - 1][1]] as [number, number]] : [])];
  for (let k = 0; k + 1 < full.length; k++) for (let i = 0; i < n; i++) {
    const [a, b] = [full[k], full[k + 1]];
    if (a[0] > 0) out.push(...at(a, i), ...at(a, i + 1), ...at(b, i + 1));
    if (b[0] > 0) out.push(...at(a, i), ...at(b, i + 1), ...at(b, i));
  }
  return new Float32Array(out);
}
