/**
 * seam.ts: STAGE 3, where each closed loop starts and stops.
 *
 * Starting a loop leaves a small blemish. Its position is a scoring problem over the
 * loop's vertices, except in "random" and "nearest" mode, which may use any point.
 */
import { Path, Pt, SCALE, U } from './geom';
import { SeamMode } from './settings';

export interface SeamSpot { edge: number; t: number; x: number; y: number }

/** Remembers last layer's seams per object so "aligned" can stack them into one clean line. */
export class SeamTracker {
  private prev: Pt[] = [];
  private cur: Pt[] = [];
  private rnd = 0x2f6e2b1;

  nextLayer(): void { if (this.cur.length) this.prev = this.cur; this.cur = []; }

  /** Deterministic pseudo-random numbers: slicing the same plate twice gives the same file. */
  private random(): number {
    let x = this.rnd;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rnd = x | 0;
    return (x >>> 0) / 4294967296;
  }

  pick(loop: Path, hole: boolean, mode: SeamMode, from: Pt): SeamSpot {
    const n = loop.length;
    const vertex = (i: number): SeamSpot => ({ edge: i, t: 0, x: loop[i].x, y: loop[i].y });
    let spot: SeamSpot;
    switch (mode) {
      case 'nearest': spot = closest(loop, from); break;
      case 'random': {
        let total = 0;
        const len = loop.map((p, i) => { const q = loop[(i + 1) % n], l = Math.hypot(q.x - p.x, q.y - p.y); total += l; return l; });
        let s = this.random() * total, e = 0;
        while (e < n - 1 && s > len[e]) s -= len[e++];
        const t = len[e] > 0 ? Math.min(1, s / len[e]) : 0, a = loop[e], b = loop[(e + 1) % n];
        spot = { edge: e, t, x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
        break;
      }
      case 'back': {
        let top = -Infinity;
        for (const p of loop) if (p.y > top) top = p.y;
        let bi = 0, bs = -Infinity;
        for (let i = 0; i < n; i++) if (loop[i].y > top - U(0.08)) {
          const s = Math.abs(turn(loop, i)) - loop[i].x / (1000 * SCALE);
          if (s > bs) { bs = s; bi = i; }
        }
        spot = vertex(bi);
        break;
      }
      case 'corner': spot = vertex(this.sharpest(loop, hole)); break;
      default: {
        // Aligned: follow the seam below; otherwise start a new line at the best corner.
        const p = this.last(loop, U(4));
        if (p) {
          spot = closest(loop, p);
          let bs = 0.6; // ignore corners gentler than ~35°
          for (let i = 0; i < n; i++) {
            const d = Math.hypot(loop[i].x - spot.x, loop[i].y - spot.y);
            if (d > U(1)) continue;
            const s = hidden(turn(loop, i)) - (d / SCALE) * 0.5;
            if (s > bs) { bs = s; const v = vertex(i); v.x = loop[i].x; v.y = loop[i].y; spot = v; }
          }
        } else spot = vertex(this.sharpest(loop, hole));
      }
    }
    this.cur.push({ x: spot.x, y: spot.y });
    return spot;
  }

  private last(loop: Path, reach: number): Pt | null {
    let best: Pt | null = null, bd = reach;
    for (const p of this.prev) {
      const c = closest(loop, p), d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /** Concave corners hide a seam best, convex ones second; ties go to the seam below, then to the rear. */
  private sharpest(loop: Path, _hole: boolean): number {
    let bi = 0, bs = -Infinity;
    const p = this.last(loop, U(30));
    for (let i = 0; i < loop.length; i++) {
      let s = hidden(turn(loop, i));
      s += p ? -(Math.hypot(loop[i].x - p.x, loop[i].y - p.y) / SCALE) * 0.02 : (loop[i].y / SCALE) * 0.0005 - (loop[i].x / SCALE) * 0.0001;
      if (s > bs) { bs = s; bi = i; }
    }
    return bi;
  }
}
const hidden = (t: number): number => (t < 0 ? -t * 1.4 : t);

/** Turning angle at vertex i measured over ~0.4 mm on both sides. Positive = convex (solid on the left). */
function turn(loop: Path, i: number): number {
  const n = loop.length, need = U(0.4), c = loop[i];
  let a = loop[(i + n - 1) % n], b = loop[(i + 1) % n];
  for (let k = 2; k < n && Math.hypot(a.x - c.x, a.y - c.y) < need; k++) a = loop[(i + n - k) % n];
  for (let k = 2; k < n && Math.hypot(b.x - c.x, b.y - c.y) < need; k++) b = loop[(i + k) % n];
  const ux = c.x - a.x, uy = c.y - a.y, vx = b.x - c.x, vy = b.y - c.y;
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

export function closest(loop: Path, p: Pt): SeamSpot {
  let bd = Infinity;
  let r: SeamSpot = { edge: 0, t: 0, x: loop[0].x, y: loop[0].y };
  for (let i = 0, n = loop.length; i < n; i++) {
    const a = loop[i], b = loop[i + 1 === n ? 0 : i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = a.x + t * dx, y = a.y + t * dy, d = (x - p.x) ** 2 + (y - p.y) ** 2;
    if (d < bd) { bd = d; r = { edge: i, t, x: Math.round(x), y: Math.round(y) }; }
  }
  return r;
}

/** Re-index a loop so it begins (and ends) at the chosen spot. Widths follow their vertices. */
export function rotateTo(loop: Path, ws: number[] | undefined, s: SeamSpot): { pts: Path; ws?: number[] } {
  const n = loop.length, pts: Path = [], out: number[] = [];
  const next = (s.edge + 1) % n;
  const snap = s.t < 1e-3 ? 0 : s.t > 1 - 1e-3 ? 1 : 2;
  const w = (i: number): number => (ws ? ws[i] : 0);
  let first = s.edge;
  if (snap === 1) first = next;
  if (snap === 2) {
    pts.push({ x: s.x, y: s.y }); out.push(w(s.edge) + (w(next) - w(s.edge)) * s.t);
    first = next;
  }
  for (let k = 0; k < n; k++) { const i = (first + k) % n; pts.push(loop[i]); out.push(w(i)); }
  return { pts, ws: ws ? out : undefined };
}
