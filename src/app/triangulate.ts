/**
 * triangulate.ts: fill a polygon with holes using every given corner.
 *
 * Common ear-clipping libraries drop corners that lie on a straight line. In a mesh those
 * corners also belong to the neighbouring faces, so dropping them would tear the surface.
 * Here each one is kept; the best-shaped ear is cut first, which avoids needles.
 *
 * @param x, y   coordinates
 * @param loops  index loops with the solid on the left: outline first, then holes
 */
export function triangulate(x: ArrayLike<number>, y: ArrayLike<number>, loops: number[][]): number[] {
  const turn = (a: number, b: number, c: number): number => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
  const same = (a: number, b: number): boolean => a === b || (x[a] === x[b] && y[a] === y[b]);
  /** do the open segments a–b and c–d touch, apart from shared end points? */
  const hits = (a: number, b: number, c: number, d: number): boolean => {
    if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) return false;
    const s = turn(a, b, c), t = turn(a, b, d), u = turn(c, d, a), v = turn(c, d, b);
    return ((s >= 0 && t <= 0) || (s <= 0 && t >= 0)) && ((u >= 0 && v <= 0) || (u <= 0 && v >= 0)) && !(s === 0 && t === 0 && (Math.max(x[a], x[b]) < Math.min(x[c], x[d]) || Math.max(x[c], x[d]) < Math.min(x[a], x[b]) || Math.max(y[a], y[b]) < Math.min(y[c], y[d]) || Math.max(y[c], y[d]) < Math.min(y[a], y[b])));
  };

  // 1. Join every hole to the outline with a double bridge, nearest free line of sight first.
  let ring = loops[0].slice();
  const holes = loops.slice(1).map((l) => ({ l, m: Math.max(...l.map((i) => x[i])) })).sort((a, b) => b.m - a.m).map((h) => h.l);
  while (holes.length) {
    const near: { h: number; i: number; j: number; d: number }[] = [];
    holes.forEach((l, h) => l.forEach((a, i) => { let bd = Infinity, bj = 0; ring.forEach((b, j) => { const d = (x[a] - x[b]) ** 2 + (y[a] - y[b]) ** 2; if (d < bd) { bd = d; bj = j; } }); near.push({ h, i, j: bj, d: bd }); }));
    near.sort((a, b) => a.d - b.d);
    const all = [ring, ...holes];
    const free = (a: number, b: number): boolean => all.every((l) => l.every((c, k) => !hits(a, b, c, l[(k + 1) % l.length])));
    /** the bridge must leave into the solid side of the ring at that corner */
    const inside = (j: number, b: number): boolean => { const n = ring.length, p = ring[(j + n - 1) % n], o = ring[j], q = ring[(j + 1) % n]; return turn(p, o, q) >= 0 ? turn(p, o, b) >= 0 && turn(o, q, b) >= 0 : !(turn(p, o, b) < 0 && turn(o, q, b) < 0); };
    let best = near.find((c) => inside(c.j, holes[c.h][c.i]) && free(ring[c.j], holes[c.h][c.i]));
    if (!best) { // rare: the nearest corner is hidden, so try every pair
      outer: for (let h = 0; h < holes.length; h++) for (let i = 0; i < holes[h].length; i++) for (let j = 0; j < ring.length; j++) if (inside(j, holes[h][i]) && free(ring[j], holes[h][i])) { best = { h, i, j, d: 0 }; break outer; }
    }
    const { h, i, j } = best ?? near[0], l = holes.splice(h, 1)[0];
    ring = [...ring.slice(0, j + 1), ...l.slice(i), ...l.slice(0, i + 1), ...ring.slice(j)];
  }

  // 2. Clip ears.
  const n = ring.length, prev = new Int32Array(n), next = new Int32Array(n), score = new Float64Array(n), out: number[] = [];
  for (let i = 0; i < n; i++) { prev[i] = (i + n - 1) % n; next[i] = (i + 1) % n; }
  const alive = new Uint8Array(n).fill(1);
  const rate = (i: number): number => {
    const a = ring[prev[i]], b = ring[i], c = ring[next[i]], s = turn(a, b, c);
    if (s <= 0) return s === 0 ? -1 : -2;
    const l = Math.max((x[a] - x[b]) ** 2 + (y[a] - y[b]) ** 2, (x[b] - x[c]) ** 2 + (y[b] - y[c]) ** 2, (x[c] - x[a]) ** 2 + (y[c] - y[a]) ** 2);
    const x0 = Math.min(x[a], x[b], x[c]), x1 = Math.max(x[a], x[b], x[c]), y0 = Math.min(y[a], y[b], y[c]), y1 = Math.max(y[a], y[b], y[c]);
    for (let k = next[next[i]]; k !== prev[i]; k = next[k]) {
      const p = ring[k];
      if (x[p] < x0 || x[p] > x1 || y[p] < y0 || y[p] > y1 || same(p, a) || same(p, b) || same(p, c)) continue;
      if (turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0) return -1.5;
    }
    return s / l;
  };
  for (let i = 0; i < n; i++) score[i] = rate(i);
  for (let left = n; left > 2; left--) {
    let b = -1;
    for (let i = 0; i < n; i++) if (alive[i] && (b < 0 || score[i] > score[b])) b = i;
    out.push(ring[prev[b]], ring[b], ring[next[b]]);
    alive[b] = 0;
    const p = prev[b], q = next[b];
    next[p] = q; prev[q] = p;
    // Cutting an ear can free others that contained its tip, so those that were blocked are asked again.
    if (left > 3) for (let i = 0; i < n; i++) if (alive[i] && (i === p || i === q || score[i] === -1.5)) score[i] = rate(i);
  }
  return out;
}
