/** Auto-arrange: pack convex footprints around the bed centre with a guaranteed clearance. */
export interface Foot { id: string; hull: { x: number; y: number }[] }

/** Gap between two convex polygons along their best separating axis (negative = overlap). */
function gap(a: { x: number; y: number }[], b: { x: number; y: number }[], dx: number, dy: number): number {
  let best = -Infinity;
  const test = (p: typeof a, q: typeof a, ox: number, oy: number): void => {
    for (let i = 0; i < p.length; i++) {
      const u = p[i], v = p[(i + 1) % p.length], l = Math.hypot(v.x - u.x, v.y - u.y);
      if (l < 1e-9) continue;
      const nx = (v.y - u.y) / l, ny = -(v.x - u.x) / l, d0 = u.x * nx + u.y * ny;
      let m = Infinity;
      for (const w of q) { const d = (w.x + ox) * nx + (w.y + oy) * ny - d0; if (d < m) m = d; }
      if (m > best) best = m;
    }
  };
  test(a, b, dx, dy); test(b, a, -dx, -dy);
  return best;
}

export function arrange(items: Foot[], bedX: number, bedY: number, clearance: number, margin = 5): { placed: Map<string, [number, number]>; failed: string[] } {
  const area = (h: Foot['hull']): number => Math.abs(h.reduce((s, p, i) => { const q = h[(i + 1) % h.length]; return s + p.x * q.y - q.x * p.y; }, 0));
  const order = items.slice().sort((a, b) => area(b.hull) - area(a.hull));
  const done: { hull: Foot['hull']; x: number; y: number }[] = [];
  const placed = new Map<string, [number, number]>(), failed: string[] = [];
  // Candidate spots, nearest to the centre first.
  const step = Math.max(2, Math.min(bedX, bedY) / 110);
  const spots: [number, number][] = [];
  for (let x = -bedX / 2; x <= bedX / 2; x += step) for (let y = -bedY / 2; y <= bedY / 2; y += step) spots.push([x, y]);
  spots.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
  for (const it of order) {
    const xs = it.hull.map((p) => p.x), ys = it.hull.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const hit = spots.find(([sx, sy]) => {
      const x = bedX / 2 + sx - cx, y = bedY / 2 + sy - cy;
      if (x + x0 < margin || y + y0 < margin || x + x1 > bedX - margin || y + y1 > bedY - margin) return false;
      return done.every((d) => gap(it.hull, d.hull, d.x - x, d.y - y) >= clearance);
    });
    if (!hit) { failed.push(it.id); continue; }
    const x = bedX / 2 + hit[0] - cx, y = bedY / 2 + hit[1] - cy;
    done.push({ hull: it.hull, x, y });
    placed.set(it.id, [x, y]);
  }
  // Re-centre the finished cluster.
  let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
  for (const d of done) for (const p of d.hull) { a0 = Math.min(a0, p.x + d.x); a1 = Math.max(a1, p.x + d.x); b0 = Math.min(b0, p.y + d.y); b1 = Math.max(b1, p.y + d.y); }
  if (done.length) { const sx = bedX / 2 - (a0 + a1) / 2, sy = bedY / 2 - (b0 + b1) / 2; for (const [k, [x, y]] of placed) placed.set(k, [x + sx, y + sy]); }
  return { placed, failed };
}
