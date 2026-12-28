/**
 * travel.ts: "avoid crossing perimeters".
 *
 * Ooze only matters where it lands on a visible surface. If a travel stays inside the part,
 * any string ends up in the infill, and retraction can be skipped altogether. So for every
 * travel we look for a route within the outline shrunk past the outer wall.
 */
import { EdgeIndex, offset, Path, Paths, Pt, U } from './geom';

export class Comb {
  /** travel corridor; visibility is tested against this */
  private lane: EdgeIndex;
  /** the same, a hair smaller; detours walk along this one so they never touch the lane itself */
  private rail: EdgeIndex;
  readonly outline: EdgeIndex;

  constructor(outline: Paths, inset: number) {
    this.outline = new EdgeIndex(outline);
    const lane = offset(outline, -inset);
    this.lane = new EdgeIndex(lane);
    this.rail = new EdgeIndex(offset(lane, -U(0.04)));
  }

  /** Route from a to b inside the part, or null when there is none worth taking. */
  route(a: Pt, b: Pt, maxDetour: number): Path | null {
    const { lane, rail, outline } = this;
    const direct = Math.hypot(b.x - a.x, b.y - a.y);
    if (direct < U(1.2) && !outline.blocked(a.x, a.y, b.x, b.y, 0.02)) return [a, b];
    if (!rail.n) return null;
    const p = this.enter(a), q = this.enter(b);
    if (!p || !q) return null;
    let mid: Path;
    if (!lane.blocked(p.x, p.y, q.x, q.y)) mid = [p, q];
    else {
      const w = this.follow(p, q);
      if (!w) return null;
      mid = this.shorten(w);
      // Different islands have no corridor between them: some leg still leaves the part.
      for (let i = 1; i < mid.length; i++) if (lane.blocked(mid[i - 1].x, mid[i - 1].y, mid[i].x, mid[i].y)) return null;
    }
    const out: Path = [a];
    for (const v of [...mid, b]) { const l = out[out.length - 1]; if (Math.hypot(v.x - l.x, v.y - l.y) > 20) out.push({ x: Math.round(v.x), y: Math.round(v.y) }); }
    if (out.length < 2) return [a, b];
    let len = 0;
    for (let i = 1; i < out.length; i++) len += Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y);
    if (len - direct > maxDetour) return null;
    out[out.length - 1] = b;
    return out;
  }

  /** Step off the wall we are standing on into the corridor. */
  private enter(p: Pt): Pt | null {
    if (this.rail.contains(p.x, p.y)) return p;
    const q = this.rail.nearest(p.x, p.y, U(3));
    if (!q || this.outline.blocked(p.x, p.y, q.x, q.y, 0.02)) return null;
    return { x: q.x, y: q.y };
  }

  /** Walk the straight line; at each obstacle follow its contour the short way round. */
  private follow(p: Pt, q: Pt): Path | null {
    const R = this.rail;
    const hits = R.crossings(p.x, p.y, q.x, q.y).filter((h) => h.t > 1e-7 && h.t < 1 - 1e-7);
    const out: Path = [p];
    const at = (t: number): Pt => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    let i = 0;
    while (i < hits.length) {
      const k = R.pi[hits[i].e];
      let j = i;
      for (let m = i + 1; m < hits.length; m++) if (R.pi[hits[m].e] === k) j = m;
      if (j === i) { i++; continue; }
      const loop = R.paths[k], n = loop.length, a = R.vi[hits[i].e], b = R.vi[hits[j].e];
      const A = at(hits[i].t), B = at(hits[j].t);
      const fwd: Path = [], bwd: Path = [];
      if (a !== b) {
        for (let v = (a + 1) % n; ; v = (v + 1) % n) { fwd.push(loop[v]); if (v === b) break; }
        for (let v = a; ; v = (v + n - 1) % n) { bwd.push(loop[v]); if (v === (b + 1) % n) break; }
      }
      const len = (c: Path): number => { let l = 0, u = A; for (const v of c) { l += Math.hypot(v.x - u.x, v.y - u.y); u = v; } return l + Math.hypot(B.x - u.x, B.y - u.y); };
      out.push(A, ...(len(fwd) <= len(bwd) ? fwd : bwd), B);
      i = j + 1;
      if (out.length > 4000) return null;
    }
    out.push(q);
    return out;
  }

  /** String-pulling: skip every vertex that can be bypassed in a straight line. */
  private shorten(p: Path): Path {
    const out: Path = [p[0]];
    let i = 0;
    while (i < p.length - 1) {
      let j = Math.min(p.length - 1, i + 1);
      // Gallop forward, then binary-search the last visible vertex.
      let step = 1, good = j;
      while (j < p.length && !this.lane.blocked(p[i].x, p[i].y, p[j].x, p[j].y)) { good = j; if (j === p.length - 1) break; step *= 2; j = Math.min(p.length - 1, i + step); }
      let lo = good, hi = j;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.lane.blocked(p[i].x, p[i].y, p[m].x, p[m].y)) hi = m; else lo = m; }
      out.push(p[lo]);
      i = lo;
    }
    return out;
  }
}
