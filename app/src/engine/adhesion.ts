/** adhesion.ts: STAGE 7, skirt, brim and prime-tower geometry. */
import { area, areaOf, boxOf, boxPath, boxesTouch, diff, offset, Path, Paths, Pt, reversed, SCALE, U, union } from './geom';
import { Printer, Process } from './settings';

/** Brim loops around the first-layer footprint, ordered so the loop next to the part is printed last. */
export function brimLoops(foot: Paths, p: Process, w: number): Paths {
  const n = Math.max(1, Math.round(p.brimWidth / (w / SCALE)));
  const out: Paths = [];
  if (p.brimSide !== 'inner') {
    // Outside: fill all holes first, then grow outwards. Overlapping brims of neighbours merge.
    const hull = union(foot.filter((q) => area(q) > 0));
    for (let k = n - 1; k >= 0; k--) out.push(...offset(hull, U(p.brimGap) + w * (k + 0.5), 'round').filter((q) => area(q) > 0));
  }
  if (p.brimSide !== 'outer') {
    // Inside: every hole becomes a solid that is eroded from its rim inwards.
    const others = foot.filter((q) => area(q) > 0);
    for (const h of foot) if (area(h) < 0) {
      let room: Paths = [reversed(h)];
      const inside = others.filter((q) => boxesTouch(boxPath(q), boxPath(h)) && Math.abs(area(q)) < Math.abs(area(h)));
      if (inside.length) room = diff(room, inside);
      const loops: Paths[] = [];
      for (let k = 0; k < n; k++) { const l = offset(room, -(U(p.brimGap) + w * (k + 0.5)), 'round'); if (!l.length) break; loops.push(l); }
      for (const l of loops.reverse()) out.push(...l);
    }
  }
  return out;
}

/** Discs on the corners that lift most easily, filled with loops. */
export function earLoops(foot: Paths, p: Process, w: number): Paths {
  const discs: Path[] = [], r = U(p.earSize / 2), reach = U(2);
  for (const q of union(foot.filter((l) => area(l) > 0))) {
    if (area(q) <= 0) continue;
    const n = q.length, len = q.map((a, i) => Math.hypot(q[(i + 1) % n].x - a.x, q[(i + 1) % n].y - a.y)), total = len.reduce((a, b) => a + b, 0), step = Math.min(reach, total / 8);
    /** the point a distance further along the outline (negative: back) */
    const along = (i: number, d: number): Pt => { let k = i; if (d >= 0) { while (d > len[k]) { d -= len[k]; k = (k + 1) % n; } const t = len[k] ? d / len[k] : 0, a = q[k], b = q[(k + 1) % n]; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; } d = -d; for (;;) { const j = (k + n - 1) % n; if (d <= len[j]) { const t = len[j] ? d / len[j] : 0, a = q[k], b = q[j]; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; } d -= len[j]; k = j; } };
    const found: { p: Pt; angle: number }[] = [];
    q.forEach((c, i) => { const a = along(i, -step), b = along(i, step), ux = a.x - c.x, uy = a.y - c.y, vx = b.x - c.x, vy = b.y - c.y; if (ux * vy - uy * vx > 0) return; const angle = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)))) * 180) / Math.PI; if (angle < p.earAngle) found.push({ p: c, angle }); });
    found.sort((a, b) => a.angle - b.angle);
    const kept: Pt[] = [];
    for (const f of found) if (!kept.some((g) => Math.hypot(g.x - f.p.x, g.y - f.p.y) < r * 0.8)) kept.push(f.p);
    for (const c of kept) discs.push(Array.from({ length: 40 }, (_, i) => ({ x: Math.round(c.x + r * Math.cos((i * Math.PI) / 20)), y: Math.round(c.y + r * Math.sin((i * Math.PI) / 20)) })));
  }
  const room = discs.length ? diff(union(discs), offset(foot, U(p.brimGap), 'round')) : [], out: Paths = [];
  for (let d = w / 2; ; d += w) { const l = offset(room, -d, 'round'); if (!l.length || out.length > 5000) break; out.push(...l); }
  return out;
}

/** Skirt loops around everything on the plate. */
export function skirtLoops(foot: Paths, p: Process, w: number): Paths {
  if (!foot.length) return [];
  const hull = [convexHull(foot.flat())];
  const out: Paths = [];
  for (let k = p.skirtLoops - 1; k >= 0; k--) out.push(...offset(hull, U(p.skirtDistance) + w * (k + 0.5), 'round'));
  return out;
}

/** Andrew's monotone chain, CCW. */
export function convexHull(pts: Path): Path {
  // Large sets first: whatever lies inside the octagon of the eight outermost points cannot be on the hull.
  if (pts.length > 400) {
    const D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]], far = D.map(() => pts[0]), v = D.map(() => -Infinity);
    for (const p of pts) for (let k = 0; k < 8; k++) { const d = p.x * D[k][0] + p.y * D[k][1]; if (d > v[k]) { v[k] = d; far[k] = p; } }
    const o = far.filter((p, k) => p !== far[(k + 7) % 8]);
    if (o.length > 2) pts = pts.filter((p) => o.some((a, k) => { const b = o[(k + 1) % o.length]; return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) <= 0; }));
  }
  const s = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (s.length < 3) return s;
  const half = (q: Path): Path => {
    const h: Path = [];
    for (const p of q) {
      while (h.length > 1 && (h[h.length - 1].x - h[h.length - 2].x) * (p.y - h[h.length - 2].y) - (h[h.length - 1].y - h[h.length - 2].y) * (p.x - h[h.length - 2].x) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return half(s).concat(half(s.slice().reverse()));
}

export interface Tower { x: number; y: number; w: number; d: number }
/** Rows of bead a purge of `volume` mm³ needs in a layer of height `h`. */
export const purgeRows = (volume: number, h: number, p: Process, w: number): number => Math.max(2, Math.ceil((volume / h) * SCALE * SCALE / ((U(p.primeWidth) - 2 * w) * w)));

/**
 * Prime tower footprint. Each tool change owns one strip of the tower; the strip must hold
 * primeVolume = strip area × layer height, which fixes its depth.
 */
export function planTower(rows: number, foot: Paths, printer: Printer, p: Process, w: number): Tower | null {
  if (!rows) return null;
  const W = U(p.primeWidth);
  const d = rows * w + 2 * w;
  const bedX = U(printer.bedX), bedY = U(printer.bedY), m = U(8);
  if (p.primeX >= 0 && p.primeY >= 0) return { x: U(p.primeX) - W / 2, y: U(p.primeY) - d / 2, w: W, d };
  // Automatic: slide around the parts' bounding box and take the closest free, on-bed spot.
  const b = foot.length ? boxOf(foot) : { x0: bedX / 2, y0: bedY / 2, x1: bedX / 2, y1: bedY / 2 };
  const gap = U(10);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const cand: [number, number][] = [
    [cx - W / 2, b.y1 + gap], [b.x1 + gap, cy - d / 2], [b.x0 - gap - W, cy - d / 2], [cx - W / 2, b.y0 - gap - d],
    [b.x1 + gap, b.y1 + gap], [b.x0 - gap - W, b.y1 + gap], [b.x1 + gap, b.y0 - gap - d], [b.x0 - gap - W, b.y0 - gap - d],
    [bedX - W - m, bedY - d - m], [m, bedY - d - m], [bedX - W - m, m], [m, m],
  ];
  const free = (x: number, y: number): boolean => {
    if (x < m || y < m || x + W > bedX - m || y + d > bedY - m) return false;
    const box = { x0: x - gap / 2, y0: y - gap / 2, x1: x + W + gap / 2, y1: y + d + gap / 2 };
    return !foot.some((q) => area(q) > 0 && boxesTouch(boxPath(q), box));
  };
  for (const [x, y] of cand) if (free(x, y)) return { x: Math.round(x), y: Math.round(y), w: W, d };
  return { x: Math.round(Math.max(m, bedX - W - m)), y: Math.round(Math.max(m, bedY - d - m)), w: W, d };
}
export const rectPath = (x0: number, y0: number, x1: number, y1: number): Path => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
export { areaOf };
