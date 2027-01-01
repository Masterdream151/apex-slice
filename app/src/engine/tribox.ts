/** tribox.ts: a small bounding-box tree over triangles: nearest distance, rays, inside or outside. No dependencies, so workers stay light. */

export class TriBox {
  private readonly P: Float64Array;
  private readonly order: Uint32Array;
  /** per node: 6 box numbers; leaf: first + count, else child index */
  private readonly box: Float64Array; private readonly info: Int32Array; private used = 0;
  private readonly stack = new Int32Array(128);

  constructor(positions: ArrayLike<number>) {
    const P = (this.P = Float64Array.from(positions)), n = P.length / 9, mid = new Float64Array(n * 3);
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) mid[t * 3 + k] = (P[t * 9 + k] + P[t * 9 + 3 + k] + P[t * 9 + 6 + k]) / 3;
    const most = Math.max(1, 2 * Math.ceil(n / 2) * 2 + 1);
    this.box = new Float64Array(most * 6); this.info = new Int32Array(most * 2);
    if (n) this.build(0, n, mid);
  }
  private build(a: number, b: number, mid: Float64Array): number {
    const me = this.used++, { P, order, box } = this, o = me * 6;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = a; i < b; i++) { const t = order[i] * 9; for (let k = t; k < t + 9; k += 3) { if (P[k] < x0) x0 = P[k]; if (P[k] > x1) x1 = P[k]; if (P[k + 1] < y0) y0 = P[k + 1]; if (P[k + 1] > y1) y1 = P[k + 1]; if (P[k + 2] < z0) z0 = P[k + 2]; if (P[k + 2] > z1) z1 = P[k + 2]; } }
    box[o] = x0; box[o + 1] = y0; box[o + 2] = z0; box[o + 3] = x1; box[o + 4] = y1; box[o + 5] = z1;
    if (b - a <= 4) { this.info[me * 2] = a; this.info[me * 2 + 1] = b - a; return me; }
    const d = [x1 - x0, y1 - y0, z1 - z0], k = d[0] >= d[1] && d[0] >= d[2] ? 0 : d[1] >= d[2] ? 1 : 2;
    const part = order.subarray(a, b).sort((p, q) => mid[p * 3 + k] - mid[q * 3 + k]), m = a + (part.length >> 1);
    this.build(a, m, mid); // the first child always comes right after its parent
    this.info[me * 2] = this.build(m, b, mid); this.info[me * 2 + 1] = 0;
    return me;
  }
  private far2(n: number, x: number, y: number, z: number): number {
    const b = this.box, o = n * 6, dx = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0, dy = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0, dz = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
    return dx * dx + dy * dy + dz * dz;
  }
  /** Distance to the nearest triangle. */
  distance(x: number, y: number, z: number): number {
    const { stack, info, order } = this;
    let best = Infinity, top = 0;
    if (!this.used) return best;
    stack[top++] = 0;
    while (top) {
      const n = stack[--top];
      if (this.far2(n, x, y, z) >= best) continue;
      const c = info[n * 2 + 1];
      if (c) { for (let i = info[n * 2]; i < info[n * 2] + c; i++) { const d = this.tri2(order[i] * 9, x, y, z); if (d < best) best = d; } continue; }
      const l = n + 1, r = info[n * 2];
      if (this.far2(l, x, y, z) < this.far2(r, x, y, z)) { stack[top++] = r; stack[top++] = l; } else { stack[top++] = l; stack[top++] = r; }
    }
    return Math.sqrt(best);
  }
  /** Squared distance to one triangle (Ericson, Real-Time Collision Detection, 5.1.5). */
  private tri2(o: number, x: number, y: number, z: number): number {
    const P = this.P, ax = P[o], ay = P[o + 1], az = P[o + 2], ux = P[o + 3] - ax, uy = P[o + 4] - ay, uz = P[o + 5] - az, vx = P[o + 6] - ax, vy = P[o + 7] - ay, vz = P[o + 8] - az, px = x - ax, py = y - ay, pz = z - az;
    const d1 = ux * px + uy * py + uz * pz, d2 = vx * px + vy * py + vz * pz;
    let s = 0, t = 0;
    if (!(d1 <= 0 && d2 <= 0)) {
      const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, d3 = d1 - uu, d4 = d2 - uv, d5 = d1 - uv, d6 = d2 - vv;
      const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
      if (d3 >= 0 && d4 <= d3) s = 1;
      else if (vc <= 0 && d1 >= 0 && d3 <= 0) s = d1 / (d1 - d3);
      else if (d6 >= 0 && d5 <= d6) t = 1;
      else if (vb <= 0 && d2 >= 0 && d6 <= 0) t = d2 / (d2 - d6);
      else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { t = (d4 - d3) / (d4 - d3 + d5 - d6); s = 1 - t; }
      else { const k = 1 / (va + vb + vc); s = vb * k; t = vc * k; }
    }
    return (ux * s + vx * t - px) ** 2 + (uy * s + vy * t - py) ** 2 + (uz * s + vz * t - pz) ** 2;
  }
  /** Calls `take` with the distance and facing (+1: the triangle looks along the ray) of everything a ray meets. */
  private cast(x: number, y: number, z: number, dx: number, dy: number, dz: number, limit: () => number, take: (t: number, along: number) => void): void {
    const { stack, info, order, P, box } = this, ix = 1 / (dx || 1e-300), iy = 1 / (dy || 1e-300), iz = 1 / (dz || 1e-300);
    if (!this.used) return;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const n = stack[--top], o = n * 6, a = (box[o] - x) * ix, b = (box[o + 3] - x) * ix, c = (box[o + 1] - y) * iy, d = (box[o + 4] - y) * iy, e = (box[o + 2] - z) * iz, f = (box[o + 5] - z) * iz;
      const near = Math.max(Math.min(a, b), Math.min(c, d), Math.min(e, f), 0), far = Math.min(Math.max(a, b), Math.max(c, d), Math.max(e, f));
      if (near > far + 1e-9 || near > limit()) continue;
      const count = info[n * 2 + 1];
      if (!count) { stack[top++] = n + 1; stack[top++] = info[n * 2]; continue; }
      for (let i = info[n * 2]; i < info[n * 2] + count; i++) {
        const q = order[i] * 9, ux = P[q + 3] - P[q], uy = P[q + 4] - P[q + 1], uz = P[q + 5] - P[q + 2], vx = P[q + 6] - P[q], vy = P[q + 7] - P[q + 1], vz = P[q + 8] - P[q + 2], hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
        if (Math.abs(det) < 1e-14) continue;
        const sx = x - P[q], sy = y - P[q + 1], sz = z - P[q + 2], u = (sx * hx + sy * hy + sz * hz) / det;
        if (u < 0 || u > 1) continue;
        const gx = sy * uz - sz * uy, gy = sz * ux - sx * uz, gz = sx * uy - sy * ux, v = (dx * gx + dy * gy + dz * gz) / det;
        if (v < 0 || u + v > 1) continue;
        const t = (vx * gx + vy * gy + vz * gz) / det;
        if (t > 0) take(t, det < 0 ? 1 : -1);
      }
    }
  }
  /** Distance to the first triangle along a ray of unit length, or Infinity. */
  first(x: number, y: number, z: number, dx: number, dy: number, dz: number): number { let best = Infinity; this.cast(x, y, z, dx, dy, dz, () => best, (t) => { if (t < best) best = t; }); return best; }
  /** Is a point inside the closed surface? */
  inside(x: number, y: number, z: number): boolean { let n = 0; this.cast(x, y, z, 0.5390123, 0.6180339, 0.5721347, () => Infinity, (_, a) => { n += a; }); return n > 0; }
}
