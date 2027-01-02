/**
 * codec.ts: outlines as plain number arrays, which threads can hand to each other without copying.
 * A set of outlines that comes up several times in one message (a layer's outline, say) is written once.
 */
import type { Path, Paths } from './geom';
import type { WallBead, WallLoop, WallSet } from './walls';

export class Writer {
  private a = new Float64Array(4096); private n = 0;
  private known = new Map<Paths, number>();
  private room(k: number): void { if (this.n + k <= this.a.length) return; const b = new Float64Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b; }
  num(v: number): void { this.room(1); this.a[this.n++] = v; }
  nums(l: ArrayLike<number>): void { this.room(l.length + 1); this.a[this.n++] = l.length; for (let i = 0; i < l.length; i++) this.a[this.n++] = l[i]; }
  path(p: Path): void { this.room(p.length * 2 + 1); this.a[this.n++] = p.length; for (const q of p) { this.a[this.n++] = q.x; this.a[this.n++] = q.y; } }
  paths(ps: Paths): void {
    const k = this.known.get(ps);
    if (k !== undefined) { this.num(-1 - k); return; }
    this.known.set(ps, this.known.size);
    this.num(ps.length); for (const p of ps) this.path(p);
  }
  walls(w: WallSet): void {
    this.num(w.loops.length); for (const l of w.loops) { this.num(l.w); this.num(l.depth); this.num(+l.hole); this.num(+!!l.ws); if (l.ws) this.nums(l.ws); this.path(l.pts); }
    this.beads(w.beads); this.paths(w.inner);
  }
  beads(l: WallBead[]): void { this.num(l.length); for (const b of l) { this.num(+b.closed); this.num(+b.outer); this.nums(b.w); this.path(b.pts); } }
  done(): Float64Array { return this.a.slice(0, this.n); }
}

export class Reader {
  private i = 0; private seen: Paths[] = [];
  constructor(private a: Float64Array) {}
  num(): number { return this.a[this.i++]; }
  nums(): number[] { const n = this.num(), r = Array.from(this.a.subarray(this.i, this.i + n)); this.i += n; return r; }
  path(): Path { const n = this.num(), p: Path = new Array(n), a = this.a; let i = this.i; for (let k = 0; k < n; k++, i += 2) p[k] = { x: a[i], y: a[i + 1] }; this.i = i; return p; }
  paths(): Paths {
    const n = this.num();
    if (n < 0) return this.seen[-1 - n];
    const r: Paths = []; this.seen.push(r);
    for (let k = 0; k < n; k++) r.push(this.path());
    return r;
  }
  walls(): WallSet {
    const loops: WallLoop[] = [], n = this.num();
    for (let k = 0; k < n; k++) { const w = this.num(), depth = this.num(), hole = !!this.num(), ws = this.num() ? this.nums() : undefined, pts = this.path(); loops.push(ws ? { pts, w, ws, depth, hole } : { pts, w, depth, hole }); }
    return { loops, beads: this.beads(), inner: this.paths() };
  }
  beads(): WallBead[] { const n = this.num(), out: WallBead[] = []; for (let k = 0; k < n; k++) { const closed = !!this.num(), outer = !!this.num(), w = this.nums(); out.push({ pts: this.path(), w, closed, outer }); } return out; }
}
