/** Small solid-modelling helpers for the built-in samples: watertight prisms and engraved plates. */
import { ShapeUtils, Vector2 } from 'three';

export type P2 = [number, number];
type V3 = [number, number, number];

const signed = (p: P2[]): number => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0) / 2;
const ccw = (p: P2[]): P2[] => (signed(p) > 0 ? p : p.slice().reverse());

/** Triangulate a polygon with holes. Returns CCW triangles as points. */
export function fill(outer: P2[], holes: P2[][] = []): P2[][] {
  const o = ccw(outer), h = holes.map((q) => ccw(q).slice().reverse());
  const all = [o, ...h].flat();
  return ShapeUtils.triangulateShape(o.map((q) => new Vector2(...q)), h.map((l) => l.map((q) => new Vector2(...q)))).map((f) => {
    const t = f.map((i) => all[i]);
    return signed(t) > 0 ? t : t.slice().reverse();
  });
}

export class Builder {
  readonly tri: number[] = [];
  add(a: V3, b: V3, c: V3): void { this.tri.push(...a, ...b, ...c); }
  /** Extrude a profile along +Z. */
  prism(outer: P2[], holes: P2[][], z0: number, z1: number, map: (x: number, y: number, z: number) => V3 = (x, y, z) => [x, y, z]): this {
    for (const [a, b, c] of fill(outer, holes)) {
      this.add(map(a[0], a[1], z1), map(b[0], b[1], z1), map(c[0], c[1], z1));
      this.add(map(a[0], a[1], z0), map(c[0], c[1], z0), map(b[0], b[1], z0));
    }
    for (const l of [ccw(outer), ...holes.map((h) => ccw(h).slice().reverse())]) this.walls(l, z0, z1, map);
    return this;
  }
  /** Side walls of a loop; the solid is on the left of the loop direction. */
  walls(l: P2[], z0: number, z1: number, map: (x: number, y: number, z: number) => V3): void {
    l.forEach((a, i) => {
      const b = l[(i + 1) % l.length];
      this.add(map(a[0], a[1], z0), map(b[0], b[1], z0), map(b[0], b[1], z1));
      this.add(map(a[0], a[1], z0), map(b[0], b[1], z1), map(a[0], a[1], z1));
    });
  }
  done(): Float32Array { return Float32Array.from(this.tri); }
}
export const circle = (x: number, y: number, r: number, n = 96): P2[] => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * 2 * Math.PI), y + r * Math.sin((i / n) * 2 * Math.PI)]);
export const box = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
