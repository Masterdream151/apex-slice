/**
 * infill.ts: STAGE 5, solid and sparse fill.
 *
 * Every pattern is generated as infinite lines/curves in bed space, then clipped to the
 * interior polygon. Anchoring patterns to the bed (not to each region) is what makes
 * layer n+1's strands land on layer n's.
 *
 * DENSITY
 *   A strand of width w and length L covers L·w of area. For a target density ρ the
 *   pattern must therefore contain ρ/w millimetres of strand per mm². Each generator
 *   solves that for its own cell size, so 15 % means 15 % for every pattern.
 */
import { clipLine, EdgeIndex, Nearest, Path, Paths, Pt, SCALE, simplifyOpen } from './geom';
import { Bead, pushBead } from './medial';

export type Pattern = 'gyroid' | 'grid' | 'honeycomb' | 'cubic' | 'rectilinear';

/** A clipped strand. Ends that touch the region outline remember where, so neighbours can be linked along it. */
export interface Strand { pts: Path; a: number; b: number }

/* ------------------------------------------------------------------ */
/* Scan-line clipping of parallel lines                                */
/* ------------------------------------------------------------------ */

interface Seg { x0: number; x1: number; e0: number; e1: number }
interface Scan {
  rows: Seg[][];
  /** row pitch after fitting; this is the bead width that must be extruded */
  pitch: number;
  y: (k: number) => number;
  /** scan space → bed space */
  back: (x: number, y: number) => Pt;
  edges: EdgeLoops;
}
/** Polygon edges in scan space plus next/previous links, used to walk along the outline. */
interface EdgeLoops { vx: Float64Array; vy: Float64Array; next: Int32Array; prev: Int32Array }

/**
 * Intersect a family of parallel lines with a polygon set.
 * The polygon is rotated so the lines are horizontal; each edge then contributes one
 * crossing per row it spans, and sorted crossings pair up as (enter, leave).
 */
function scan(region: Paths, angle: number, spacing: number, origin: number, fit: boolean): Scan | null {
  const c = Math.cos(-angle), s = Math.sin(-angle);
  let n = 0;
  for (const p of region) n += p.length;
  const vx = new Float64Array(n), vy = new Float64Array(n), next = new Int32Array(n), prev = new Int32Array(n);
  let i = 0, y0 = Infinity, y1 = -Infinity;
  for (const p of region) {
    const b = i, m = p.length;
    for (let k = 0; k < m; k++, i++) {
      vx[i] = p[k].x * c - p[k].y * s; vy[i] = p[k].x * s + p[k].y * c;
      next[i] = k + 1 === m ? b : i + 1; prev[i] = k === 0 ? b + m - 1 : i - 1;
      if (vy[i] < y0) y0 = vy[i]; if (vy[i] > y1) y1 = vy[i];
    }
  }
  if (!(y1 > y0)) return null;
  let first: number, rowsN: number;
  if (fit) {
    // Solid fill: stretch the pitch slightly so the first and last bead touch both borders.
    const span = y1 - y0;
    const k = Math.max(1, Math.round(span / spacing));
    const sp = span / k;
    if (Math.abs(sp - spacing) < 0.12 * spacing) { spacing = sp; first = y0 + 1e-3 * spacing; rowsN = k + 1; }
    else { first = y0 + (span % spacing) / 2; rowsN = Math.floor((y1 - first) / spacing) + 1; }
    if (rowsN > 1 && first + (rowsN - 1) * spacing >= y1) spacing = (y1 - first - 2e-3 * spacing) / (rowsN - 1);
  } else {
    first = Math.ceil((y0 - origin) / spacing) * spacing + origin;
    rowsN = Math.max(0, Math.floor((y1 - first) / spacing) + 1);
  }
  if (rowsN > 200000 || rowsN <= 0) return null;
  const xs: { x: number; e: number }[][] = Array.from({ length: rowsN }, () => []);
  for (let e = 0; e < n; e++) {
    const f = next[e];
    const ya = vy[e], yb = vy[f];
    if (ya === yb) continue;
    const lo = Math.min(ya, yb), hi = Math.max(ya, yb);
    let k0 = Math.ceil((lo - first) / spacing), k1 = Math.floor((hi - first) / spacing);
    if (k0 < 0) k0 = 0; if (k1 >= rowsN) k1 = rowsN - 1;
    for (let k = k0; k <= k1; k++) {
      const y = first + k * spacing;
      if (ya > y === yb > y) continue; // half-open rule: a vertex on the row is counted once
      xs[k].push({ x: vx[e] + ((vx[f] - vx[e]) * (y - ya)) / (yb - ya), e });
    }
  }
  const rows = xs.map((r) => {
    r.sort((p, q) => p.x - q.x);
    const out: Seg[] = [];
    for (let k = 0; k + 1 < r.length; k += 2) out.push({ x0: r[k].x, x1: r[k + 1].x, e0: r[k].e, e1: r[k + 1].e });
    return out;
  });
  const ci = Math.cos(angle), si = Math.sin(angle);
  return {
    rows, pitch: spacing, y: (k) => first + k * spacing,
    back: (x, y) => ({ x: Math.round(x * ci - y * si), y: Math.round(x * si + y * ci) }),
    edges: { vx, vy, next, prev },
  };
}

/* ------------------------------------------------------------------ */
/* Solid fill                                                          */
/* ------------------------------------------------------------------ */

export interface SolidOptions {
  angle: number;
  width: number;
  /** print all rows strictly in one direction (uniform sheen on top surfaces) */
  monotonic: boolean;
  /** current nozzle position, to start nearby */
  from?: Pt;
  minLength?: number;
  /** how far the wall is away from the region's border. Given, slivers left beside round walls are reported as beads. */
  reach?: number;
}

/**
 * Solid rectilinear fill as connected zig-zags.
 *
 * Rows are grouped into cells (maximal stacks of segments that overlap one-to-one), each
 * printed as a serpentine whose turns follow the region outline. In monotonic mode a
 * cell may only start once every cell below it is finished, so each bead is always laid
 * against the same side of its neighbour.
 */
export function solidFill(region: Paths, o: SolidOptions): { paths: Path[]; width: number; slivers: Bead[] } {
  if (!region.length) return { paths: [], width: o.width, slivers: [] };
  const sc = scan(region, o.angle, o.width, 0, true);
  if (!sc) return { paths: [], width: o.width, slivers: [] };
  const { rows, y, back, edges } = sc;
  const minL = o.minLength ?? o.width * 0.3;
  const cellOf: Int32Array[] = rows.map((r) => new Int32Array(r.length).fill(-1));
  interface Cell { r0: number; segs: Seg[]; deps: Set<number>; done: boolean }
  const cells: Cell[] = [];
  let prevRow: Seg[] = [];
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k];
    const up = row.map((s) => { const o2: number[] = []; prevRow.forEach((p, i) => { if (p.x0 < s.x1 && p.x1 > s.x0) o2.push(i); }); return o2; });
    const down = new Array(prevRow.length).fill(0);
    for (const u of up) for (const i of u) down[i]++;
    for (let j = 0; j < row.length; j++) {
      const u = up[j];
      if (u.length === 1 && down[u[0]] === 1) {
        const c = cellOf[k - 1][u[0]];
        cellOf[k][j] = c; cells[c].segs.push(row[j]);
      } else {
        cellOf[k][j] = cells.length;
        cells.push({ r0: k, segs: [row[j]], deps: new Set(u.map((i) => cellOf[k - 1][i])), done: false });
      }
    }
    prevRow = row;
  }
  const out: Path[] = [], joined = new Set<number>(); // row and edge where a turn starts that is printed along the border
  let pos = o.from ?? { x: 0, y: 0 };
  const total = cells.length;
  const ready = new Set<number>();
  const kids: number[][] = cells.map(() => []);
  const need = cells.map((c) => c.deps.size);
  cells.forEach((c, i) => { for (const d of c.deps) kids[d].push(i); if (!c.deps.size || !o.monotonic) ready.add(i); });
  for (let done = 0; done < total; done++) {
    let bi = -1, bd = Infinity, variant = 0;
    for (const i of ready) {
      const c = cells[i], n = c.segs.length;
      const s0 = c.segs[0], y0 = y(c.r0);
      const cand: [Pt, number][] = [[back(s0.x0, y0), 0], [back(s0.x1, y0), 1]];
      if (!o.monotonic && n > 1) { const s1 = c.segs[n - 1], yn = y(c.r0 + n - 1); cand.push([back(s1.x0, yn), 2], [back(s1.x1, yn), 3]); }
      for (const [p, v] of cand) { const d = (p.x - pos.x) ** 2 + (p.y - pos.y) ** 2; if (d < bd) { bd = d; bi = i; variant = v; } }
    }
    const c = cells[bi];
    ready.delete(bi);
    if (o.monotonic) for (const k of kids[bi]) if (--need[k] === 0) ready.add(k);
    const n = c.segs.length, rev = variant >= 2;
    let right = variant === 1 || variant === 3; // start side
    let cur: Path = [];
    for (let q = 0; q < n; q++) {
      const r = rev ? n - 1 - q : q, s = c.segs[r], yy = y(c.r0 + r);
      const a = back(right ? s.x1 : s.x0, yy), b = back(right ? s.x0 : s.x1, yy);
      if (s.x1 - s.x0 < minL && q > 0 && q < n - 1) { cur.push(a); right = !right; continue; }
      cur.push(a, b);
      right = !right; // now standing on the other side
      if (q + 1 < n) {
        const t = c.segs[rev ? r - 1 : r + 1];
        const link = outlineLink(edges, right ? s.e1 : s.e0, right ? t.e1 : t.e0, right !== rev);
        if (link === null) { flush(cur, out); cur = []; } else { joined.add(Math.min(c.r0 + r, c.r0 + (rev ? r - 1 : r + 1)) * 2 ** 26 + (rev ? (right ? t.e1 : t.e0) : right ? s.e1 : s.e0)); for (const v of link) cur.push(back(edges.vx[v], edges.vy[v])); }
      }
    }
    flush(cur, out);
    if (out.length) pos = out[out.length - 1][out[out.length - 1].length - 1];
  }
  return { paths: out, width: sc.pitch, slivers: o.reach === undefined ? [] : slivers(sc, o.width, o.reach, joined) };
}
/**
 * Where a round border runs almost along the lines, slivers stay empty: a crescent above the top of
 * a hole, where the row below was split in two and the next one passes a little too high, and slim
 * wedges between the ends of two rows. Both are stretches of border between one row crossing and the
 * next. The gap between the wall there and the line beside it is measured along the way and
 * filled with a bead of just that width.
 */
function slivers({ rows, pitch, y, back, edges: E }: Scan, width: number, reach: number, joined: Set<number>): Bead[] {
  const n = E.next.length, at: { k: number; x: number }[][] = new Array(n), out: Bead[] = [], seen = new Uint8Array(n), least = width * 0.24;
  rows.forEach((r, k) => { for (const s of r) { (at[s.e0] ??= []).push({ k, x: s.x0 }); (at[s.e1] ??= []).push({ k, x: s.x1 }); } });
  for (let e0 = 0; e0 < n; e0++) {
    if (seen[e0]) continue;
    const ev: { k: number; x: number; e: number }[] = [];
    let e = e0;
    do { seen[e] = 1; const l = at[e]; if (l) { const up = E.vy[E.next[e]] > E.vy[e] ? 1 : -1; l.sort((a, b) => (a.k - b.k) * up); for (const q of l) ev.push({ ...q, e }); } e = E.next[e]; } while (e !== e0);
    for (let i = 0; i < ev.length && ev.length > 1; i++) {
      const A = ev[i], B = ev[(i + 1) % ev.length], yk = y(A.k), wedge = Math.abs(A.k - B.k) === 1;
      if (A.k !== B.k && !wedge) continue;
      // A wedge only counts when it is long, and when no turn of the lines runs through it already.
      if (wedge && (Math.abs(B.x - A.x) < width * 2.2 || joined.has(A.k < B.k ? A.k * 2 ** 26 + A.e : B.k * 2 ** 26 + B.e))) continue;
      const arc: Pt[] = [{ x: A.x, y: yk }];
      for (let v = A.e, g = 0; v !== B.e && g < n; g++) { v = E.next[v]; arc.push({ x: E.vx[v], y: E.vy[v] }); }
      arc.push({ x: B.x, y: y(B.k) });
      const far = arc.reduce((m, p) => (Math.abs(p.y - yk) > Math.abs(m) ? p.y - yk : m), 0);
      if (!far || Math.abs(B.x - A.x) < width) continue;
      // The filling lies to the left of the border: seen from there, the line beside it is the row above or the one below.
      const up = B.x > A.x, row = wedge ? (up ? Math.max(A.k, B.k) : Math.min(A.k, B.k)) : up ? (far > 0 ? A.k + 1 : A.k) : far > 0 ? A.k : A.k - 1, s = up ? 1 : -1;
      const over = rows[row], line = y(row) - (s * pitch) / 2, cap = !wedge && row === A.k;
      if (!over?.length || (cap && Math.abs(far) + reach - pitch / 2 < least)) continue;
      let pts: Pt[] = [], w: number[] = [], len = 0;
      const end = (): void => { if (len > width * 1.1) pushBead(pts, w, false, out); pts = []; w = []; len = 0; };
      const lo = Math.min(A.x, B.x) + width * (wedge ? 0.15 : 0.3), hi = Math.max(A.x, B.x) - width * (wedge ? 0.15 : 0.3);
      for (let v = 1; v < arc.length; v++) {
        const p = arc[v - 1], q = arc[v], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy);
        if (l < 1) continue;
        const m = Math.max(1, Math.ceil(l / (0.2 * SCALE)));
        for (let j = v === 1 ? 0 : 1; j <= m; j++) {
          const x = p.x + (dx * j) / m + (dy / l) * reach, wall = p.y + (dy * j) / m - (dx / l) * reach, gap = s * (line - wall) * (0.5 + Math.abs(dx / l) / 2);
          if (gap < least || (!cap && (x < lo || x > hi || !over.some((r) => r.x0 <= x && x <= r.x1)))) { end(); continue; }
          const c = back(x, (wall + line) / 2), b = pts[pts.length - 1];
          if (b) { const d = Math.hypot(c.x - b.x, c.y - b.y); if (d < 20) continue; len += d; }
          pts.push(c); w.push(Math.min(gap, width));
        }
      }
      end();
    }
  }
  return out;
}
function flush(p: Path, out: Path[]): void {
  const q: Path = [];
  for (const v of p) { const l = q[q.length - 1]; if (!l || l.x !== v.x || l.y !== v.y) q.push(v); }
  if (q.length > 1) out.push(q);
}
/** Outline vertices between two crossings that lie on the same boundary chain (null if they don't). */
function outlineLink(E: EdgeLoops, from: number, to: number, forward: boolean): number[] | null {
  const v: number[] = [];
  let e = from;
  for (let guard = 0; guard < 400; guard++) {
    if (e === to) return v;
    if (forward) { e = E.next[e]; v.push(e); } else { v.push(e); e = E.prev[e]; }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Sparse fill                                                         */
/* ------------------------------------------------------------------ */

export interface SparseOptions {
  pattern: Pattern;
  /** 0..1 */
  density: number;
  width: number;
  /** base direction, radians */
  angle: number;
  /** layer number, for patterns that alternate */
  layer: number;
  /** print height, integer units (3-D patterns move with Z) */
  z: number;
  /** pattern origin in bed space */
  origin: Pt;
  /** longest stretch of outline that may be used to join two strands */
  maxLink: number;
}

export function sparseFill(region: Paths, o: SparseOptions): Path[] {
  if (!region.length || o.density <= 0) return [];
  const idx = new EdgeIndex(region);
  let strands: Strand[] = [];
  const { width: w, density: d } = o;
  const lines = (angle: number, spacing: number, shift: number): void => {
    // Express the pattern origin in scan space so the lines stay put as regions change.
    const oy = o.origin.x * Math.sin(-angle) + o.origin.y * Math.cos(-angle);
    const sc = scan(region, angle, spacing, oy + shift, false);
    if (!sc) return;
    sc.rows.forEach((r, k) => {
      const y = sc.y(k);
      for (const s of r) if (s.x1 - s.x0 > w * 0.5) strands.push({ pts: [sc.back(s.x0, y), sc.back(s.x1, y)], a: s.e0, b: s.e1 });
    });
  };
  switch (o.pattern) {
    case 'rectilinear': lines(o.angle + (o.layer & 1 ? Math.PI / 2 : 0), w / d, 0); break;
    case 'grid': lines(o.angle, (2 * w) / d, 0); lines(o.angle + Math.PI / 2, (2 * w) / d, 0); break;
    case 'cubic': {
      // Cubes standing on one corner: three plane families 120° apart whose traces drift
      // sideways by z/√2, so the cells close above and below instead of forming tubes.
      const sp = (3 * w) / d, shift = o.z / Math.SQRT2;
      for (let k = 0; k < 3; k++) lines(o.angle + (k * 2 * Math.PI) / 3, sp, shift % sp);
      break;
    }
    case 'honeycomb': strands = curves(honeycomb(idx, o), idx); break;
    case 'gyroid': strands = curves(gyroid(idx, o), idx); break;
  }
  return link(strands, idx, o.maxLink, w);
}

/** Clip free-form curves and remember which outline edge each cut landed on. */
function curves(ls: Path[], idx: EdgeIndex): Strand[] {
  const out: Strand[] = [];
  for (const l of ls) for (const p of clipLine(l, idx)) {
    const a = idx.nearest(p[0].x, p[0].y, 40), b = idx.nearest(p[p.length - 1].x, p[p.length - 1].y, 40);
    out.push({ pts: p, a: a ? a.e : -1, b: b ? b.e : -1 });
  }
  return out;
}

/** Hexagons from zig-zag columns; the shared vertical walls are printed twice, side by side. */
function honeycomb(idx: EdgeIndex, o: SparseOptions): Path[] {
  // One column of side a covers col × 3a with two verticals and two diagonals. The doubled
  // verticals sit w/2 off-centre, which shortens the diagonals, so solve for a numerically.
  const w = o.width;
  const dens = (a: number): number => { const c = (Math.sqrt(3) / 2) * a; return (w * (2 * a + 2 * Math.hypot(Math.max(0, c - w), a / 2))) / (3 * a * c); };
  let lo = w * 1.2, hi = (4 * w) / o.density;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (dens(m) > o.density) lo = m; else hi = m; }
  const a = hi, col = (Math.sqrt(3) / 2) * a, H = 3 * a;
  const b = idx.box, out: Path[] = [];
  const k0 = Math.floor((b.x0 - o.origin.x) / col) - 1, k1 = Math.ceil((b.x1 - o.origin.x) / col) + 1;
  const m0 = Math.floor((b.y0 - o.origin.y) / H) - 1, m1 = Math.ceil((b.y1 - o.origin.y) / H) + 1;
  for (let k = k0; k < k1; k++) {
    const even = (k & 1) === 0, xl = o.origin.x + k * col + w / 2, xr = o.origin.x + (k + 1) * col - w / 2;
    const xa = even ? xl : xr, xb = even ? xr : xl;
    const p: Path = [];
    for (let m = m0; m < m1; m++) {
      const y = o.origin.y + m * H;
      p.push({ x: xa, y }, { x: xa, y: y + a }, { x: xb, y: y + 1.5 * a }, { x: xb, y: y + 2.5 * a });
    }
    p.push({ x: xa, y: o.origin.y + m1 * H });
    out.push(p.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })));
    if (even) out[out.length - 1].reverse();
  }
  return out;
}

/**
 * Gyroid: the level set  sin x·cos y + sin y·cos z + sin z·cos x = 0.
 *
 * At a fixed z this can be solved in closed form. Writing A·cos y + B·sin y = R·sin(y+φ)
 * gives two curve families per period. When |cos z| dominates they run along x (y as a
 * function of x), otherwise along y; the switch every quarter period produces the
 * pattern's famous isotropic strength.
 */
let gyroidLen = 0;
function gyroidCurve(z: number, n: number): { along: 'x' | 'y'; f: Float64Array[] } {
  const sz = Math.sin(z), cz = Math.cos(z);
  const f0 = new Float64Array(n + 1), f1 = new Float64Array(n + 1);
  if (Math.abs(cz) >= Math.abs(sz)) {
    const sg = cz >= 0 ? 1 : -1;
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * 2 * Math.PI, A = Math.sin(x) * sg, B = Math.abs(cz), R = Math.hypot(A, B) || 1e-9;
      const phi = Math.atan2(A, B), c = Math.max(-1, Math.min(1, (-sg * sz * Math.cos(x)) / R)), s = Math.asin(c);
      f0[i] = s - phi; f1[i] = Math.PI - s - phi;
    }
    return { along: 'x', f: [f0, f1] };
  }
  const sg = sz >= 0 ? 1 : -1;
  for (let i = 0; i <= n; i++) {
    const y = (i / n) * 2 * Math.PI, A = Math.abs(sz), B = Math.cos(y) * sg, R = Math.hypot(A, B) || 1e-9;
    const psi = Math.atan2(B, A), c = Math.max(-1, Math.min(1, (-sg * Math.sin(y) * cz) / R)), s = Math.acos(c);
    f0[i] = psi + s; f1[i] = psi - s;
  }
  return { along: 'y', f: [f0, f1] };
}
/** Mean strand length per unit area of the unit gyroid, integrated numerically once. */
function gyroidDensity(): number {
  if (gyroidLen) return gyroidLen;
  let sum = 0;
  const nz = 128, n = 256;
  for (let k = 0; k < nz; k++) {
    const g = gyroidCurve(((k + 0.5) / nz) * 2 * Math.PI, n);
    for (const f of g.f) for (let i = 0; i < n; i++) sum += Math.hypot((2 * Math.PI) / n, f[i + 1] - f[i]);
  }
  return (gyroidLen = sum / nz / (4 * Math.PI * Math.PI));
}
function gyroid(idx: EdgeIndex, o: SparseOptions): Path[] {
  // ρ = w·L̄/s  →  s = w·L̄/ρ  (s = bed units per radian of the pattern)
  const s = (o.width * gyroidDensity()) / o.density;
  const n = 40, T = 2 * Math.PI;
  const g = gyroidCurve((o.z / s) % T, n);
  const b = idx.box, X = g.along === 'x';
  const lo = X ? (b.x0 - o.origin.x) / s : (b.y0 - o.origin.y) / s, hi = X ? (b.x1 - o.origin.x) / s : (b.y1 - o.origin.y) / s;
  const lo2 = X ? (b.y0 - o.origin.y) / s : (b.x0 - o.origin.x) / s, hi2 = X ? (b.y1 - o.origin.y) / s : (b.x1 - o.origin.x) / s;
  const p0 = Math.floor(lo / T), p1 = Math.ceil(hi / T);
  const out: Path[] = [];
  for (let fam = 0; fam < 2; fam++) {
    const f = g.f[fam];
    // Simplify one period once, then stamp copies.
    const unit = simplifyOpen(Array.from(f, (v, i) => ({ x: (i / n) * T * s, y: v * s })), 0.012 * SCALE);
    let mn = Infinity, mx = -Infinity;
    for (const v of f) { if (v < mn) mn = v; if (v > mx) mx = v; }
    for (let k = Math.floor((lo2 - mx) / T); k <= Math.ceil((hi2 - mn) / T); k++) {
      const p: Path = [];
      for (let m = p0; m < p1; m++) for (let i = m === p0 ? 0 : 1; i < unit.length; i++) {
        const u = unit[i].x + m * T * s, v = unit[i].y + k * T * s;
        p.push({ x: Math.round(o.origin.x + (X ? u : v)), y: Math.round(o.origin.y + (X ? v : u)) });
      }
      if (p.length > 1) out.push(p);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Strand linking                                                      */
/* ------------------------------------------------------------------ */

/**
 * Join strand ends that are neighbours along the region outline by printing the short
 * stretch of outline between them. This anchors the infill to the walls and turns
 * hundreds of separate strands (each needing a travel) into a few long paths.
 */
export function link(strands: Strand[], idx: EdgeIndex, maxLink: number, width: number): Path[] {
  const n = strands.length;
  if (!n) return [];
  // Arc-length position of every outline edge.
  const arc = new Float64Array(idx.n + 1), total = new Float64Array(idx.paths.length), first = new Int32Array(idx.paths.length);
  for (let e = 0; e < idx.n; e++) {
    const k = idx.pi[e];
    if (idx.vi[e] === 0) { first[k] = e; arc[e] = 0; }
    const l = Math.hypot(idx.bx[e] - idx.ax[e], idx.by[e] - idx.ay[e]);
    total[k] = arc[e] + l;
    if (e + 1 < idx.n && idx.pi[e + 1] === k) arc[e + 1] = arc[e] + l;
  }
  interface End { id: number; s: number; e: number }
  const byPath: End[][] = idx.paths.map(() => []);
  for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) {
    const e = k ? strands[i].b : strands[i].a;
    if (e < 0) continue;
    const p = k ? strands[i].pts[strands[i].pts.length - 1] : strands[i].pts[0];
    byPath[idx.pi[e]].push({ id: i * 2 + k, s: arc[e] + Math.hypot(p.x - idx.ax[e], p.y - idx.ay[e]), e });
  }
  interface Cand { a: End; b: End; d: number; k: number }
  const cands: Cand[] = [];
  byPath.forEach((ends, k) => {
    if (ends.length < 2) return;
    ends.sort((p, q) => p.s - q.s);
    for (let i = 0; i < ends.length; i++) {
      const a = ends[i], b = ends[(i + 1) % ends.length];
      const d = i + 1 < ends.length ? b.s - a.s : b.s + total[k] - a.s;
      if (d <= maxLink) cands.push({ a, b, d, k });
    }
  });
  cands.sort((p, q) => p.d - q.d);
  const root = new Int32Array(n).map((_, i) => i);
  const find = (a: number): number => { while (root[a] !== a) { root[a] = root[root[a]]; a = root[a]; } return a; };
  const partner = new Int32Array(n * 2).fill(-1);
  const via: (Path | null)[] = new Array(n * 2).fill(null);
  for (const c of cands) {
    const i = c.a.id, j = c.b.id;
    if (partner[i] >= 0 || partner[j] >= 0) continue;
    const ra = find(i >> 1), rb = find(j >> 1);
    if (ra === rb) continue; // would close a ring
    root[ra] = rb;
    // Outline vertices strictly between the two ends, walking forward from a to b.
    const v: Path = [];
    if (!(c.a.e === c.b.e && c.b.s >= c.a.s)) {
      const p = idx.paths[c.k], m = p.length;
      let e = c.a.e - first[c.k];
      const stop = c.b.e - first[c.k];
      for (let g = 0; g < m; g++) { e = (e + 1) % m; v.push(p[e]); if (e === stop) break; }
    }
    partner[i] = j; partner[j] = i;
    via[i] = v; via[j] = v.slice().reverse();
  }
  // Emit chains, starting from free ends.
  const used = new Uint8Array(n);
  const out: Path[] = [];
  const emit = (end: number): void => {
    const p: Path = [];
    let i = end;
    for (;;) {
      const s = i >> 1;
      if (used[s]) break;
      used[s] = 1;
      const pts = i & 1 ? strands[s].pts.slice().reverse() : strands[s].pts;
      for (const q of pts) { const l = p[p.length - 1]; if (!l || l.x !== q.x || l.y !== q.y) p.push(q); }
      const o = i ^ 1;
      if (partner[o] < 0) break;
      for (const q of via[o]!) p.push(q);
      i = partner[o];
    }
    if (p.length > 1) out.push(p);
  };
  for (let i = 0; i < n; i++) if (!used[i]) { if (partner[i * 2] < 0) emit(i * 2); else if (partner[i * 2 + 1] < 0) emit(i * 2 + 1); }
  for (let i = 0; i < n; i++) if (!used[i]) emit(i * 2);
  return out.filter((p) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); return l > width; });
}

/** Greedy nearest-neighbour ordering; open paths may be printed from either end. */
export function orderPaths(paths: Path[], from: Pt): Path[] {
  const n = paths.length;
  if (n < 2) {
    if (n === 1) {
      const p = paths[0], a = p[0], b = p[p.length - 1];
      if ((b.x - from.x) ** 2 + (b.y - from.y) ** 2 < (a.x - from.x) ** 2 + (a.y - from.y) ** 2) return [p.slice().reverse()];
    }
    return paths;
  }
  const used = new Uint8Array(n), out: Path[] = [];
  let x = from.x, y = from.y;
  if (n > 60) { // both ends of every path go into one search grid: 2i = first point, 2i + 1 = last
    const ends = paths.flatMap((p) => [p[0], p[p.length - 1]]), grid = new Nearest(ends.map((q) => q.x), ends.map((q) => q.y));
    for (let k = 0; k < n; k++) {
      const e = grid.find(x, y), i = e >> 1, p = e & 1 ? paths[i].slice().reverse() : paths[i];
      grid.remove(2 * i); grid.remove(2 * i + 1);
      out.push(p); x = p[p.length - 1].x; y = p[p.length - 1].y;
    }
    return out;
  }
  for (let k = 0; k < n; k++) {
    let bi = -1, bd = Infinity, rev = false;
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      const p = paths[i], a = p[0], b = p[p.length - 1];
      const da = (a.x - x) ** 2 + (a.y - y) ** 2, db = (b.x - x) ** 2 + (b.y - y) ** 2;
      if (da < bd) { bd = da; bi = i; rev = false; }
      if (db < bd) { bd = db; bi = i; rev = true; }
    }
    used[bi] = 1;
    const p = rev ? paths[bi].slice().reverse() : paths[bi];
    out.push(p);
    x = p[p.length - 1].x; y = p[p.length - 1].y;
  }
  return out;
}
