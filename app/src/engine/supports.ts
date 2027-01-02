/**
 * supports.ts: STAGE 6, overhang detection plus grid and tree supports.
 *
 * OVERHANG RULE
 *   A wall leaning θ from vertical shifts outward by h·tan θ per layer. Whatever sticks out
 *   further than h·tan(threshold) beyond the layer below is therefore steeper than the
 *   threshold and needs something underneath.
 */
import {
  areaOf, closing, diff, EdgeIndex, ExPoly, flat, inter, offset, opening, Path, pathLength, Paths, Pt, SCALE, simplifyAll, toExPolys, U, union,
} from './geom';
import type { LayerGrid } from './heights';
import { coarse, gapLayers, SlicedObject } from './regions';
import { Process } from './settings';

export interface SupportLayer {
  base: Paths;
  iface: Paths;
}

interface Ctx {
  p: Process;
  grid: LayerGrid;
  n: number;
  /** coarse outlines of everything on the plate, per layer */
  solid: Paths[];
  /** solid grown by the XY clearance */
  clear: Paths[];
  /** empty layers between support top and overhang */
  /** empty layers under each overhang, and above each surface support stands on */
  gapTop: number[];
  gapBottom: number[];
  ifaceN: number;
  onProgress: (f: number) => void;
}

/** Overhang islands per layer: the part of layer i that needs support from layer i-1-gap. */
export function findOverhangs(o: SlicedObject, grid: LayerGrid, p: Process): Paths[] {
  const n = o.layers.length;
  const out: Paths[] = new Array(n);
  out[0] = [];
  const tan = Math.tan((Math.min(89, Math.max(0, p.supportAngle)) * Math.PI) / 180), held = o.sets.map((s) => s.support), some = held.includes(true), all = !held.includes(false);
  for (let i = 1; i < n; i++) {
    const cur = o.layers[i], prev = o.layers[i - 1];
    if (cur.hash === prev.hash || !cur.outline.length) { out[i] = []; continue; }
    const reach = U(grid.height[i] * tan);
    let over = some ? diff(cur.outline, offset(prev.outline, reach)) : [];
    if (over.length) {
      // Grow the exposed rim back over the tolerated part so strips from successive layers
      // merge into one continuous area instead of a stack of slivers.
      over = opening(over, U(0.02));
      over = inter(offset(over, reach + U(0.15)), cur.outline);
      over = toExPolys(over).filter((e) => areaOf(flat(e)) > 0.3 * SCALE * SCALE && !(p.supportBridgeSkip > 0 && isShortBridge(e, prev.outline, U(p.supportBridgeSkip)))).flatMap(flat);
    }
    // Pieces that want no automatic support, and surfaces it is kept away from.
    if (over.length && !all) over = inter(over, union(cur.regions.filter((r) => held[r.set]).flatMap((r) => r.area)));
    if (over.length && o.block?.[i].length) over = opening(diff(over, offset(o.block[i], reach + U(0.3))), U(0.15));
    // Painted surfaces are held up however little they lean.
    if (o.add?.[i].length) {
      const want = inter(offset(opening(inter(diff(cur.outline, prev.outline), offset(o.add[i], U(0.1))), 10), U(0.6)), cur.outline);
      if (want.length) over = union(over, toExPolys(want).filter((e) => areaOf(flat(e)) > 0.3 * SCALE * SCALE).flatMap(flat));
    }
    out[i] = over;
  }
  return out;
}

/** A flat span is a printable bridge if, in some direction, both ends of every line land on solid. */
function isShortBridge(e: ExPoly, below: Paths, maxSpan: number): boolean {
  const b = bridgeAngle(flat(e), below, U(0.45));
  return b.coverage > 0.93 && b.span <= maxSpan;
}

/**
 * Best printing direction for a region over air: try 18 directions and prefer the one in
 * which the largest share of lines is anchored at both ends, then the shortest span.
 */
export function bridgeAngle(region: Paths, below: Paths, width: number): { angle: number; coverage: number; span: number } {
  const idx = new EdgeIndex(offset(below, U(0.05)));
  let best = { angle: Math.PI / 4, coverage: -1, span: Infinity };
  let score = -Infinity;
  const all = region.flat();
  for (let k = 0; k < 18; k++) {
    const a = (k * Math.PI) / 18, c = Math.cos(a), s = Math.sin(a);
    let lo = Infinity, hi = -Infinity;
    for (const q of all) { const v = -q.x * s + q.y * c; if (v < lo) lo = v; if (v > hi) hi = v; }
    const step = Math.max(width, (hi - lo) / 40);
    let ok = 0, tot = 0, span = 0;
    for (let v = lo + step / 2; v < hi; v += step) {
      const xs: number[] = [];
      for (const p of region) for (let i = 0, m = p.length; i < m; i++) {
        const A = p[i], B = p[(i + 1) % m];
        const va = -A.x * s + A.y * c, vb = -B.x * s + B.y * c;
        if (va > v === vb > v) continue;
        const t = (v - va) / (vb - va);
        xs.push((A.x + (B.x - A.x) * t) * c + (A.y + (B.y - A.y) * t) * s);
      }
      xs.sort((m, n) => m - n);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const l = xs[i + 1] - xs[i], e = U(0.35);
        tot += l;
        const P = (x: number): boolean => idx.contains(x * c - v * s, x * s + v * c);
        if (P(xs[i] - e) && P(xs[i + 1] + e)) { ok += l; if (l > span) span = l; }
      }
    }
    const cov = tot > 0 ? ok / tot : 0;
    const sc = cov * 100 - (span / SCALE) * 0.2;
    if (sc > score) { score = sc; best = { angle: a, coverage: cov, span: ok > 0 ? span : Infinity }; }
  }
  return best;
}

export function buildSupports(o: SlicedObject, solid: Paths[], grid: LayerGrid, p: Process, onProgress: (f: number) => void): SupportLayer[] {
  const n = o.layers.length;
  const over = findOverhangs(o, grid, p);
  if (!over.some((a) => a.length)) return [];
  const xy = U(p.supportXY);
  const ctx: Ctx = {
    p, grid, n, solid, clear: solid.map((s) => (s.length ? offset(s, xy) : [])),
    gapTop: Array.from({ length: n }, (_, i) => (i ? gapLayers(grid, i, p.supportZGap) : 0)),
    gapBottom: Array.from({ length: n }, (_, i) => (i ? gapLayers(grid, i, p.supportBottomGap) : 0)),
    ifaceN: Math.max(0, Math.round(p.supportInterfaceLayers)),
    onProgress,
  };
  return p.supportType === 'tree' ? treeSupports(over, ctx) : gridSupports(over, ctx);
}

/** Interface pads: the overhang footprint, repeated over the topmost `ifaceN` support layers. */
function interfacePads(over: Paths[], c: Ctx): Paths[] {
  const pads: Paths[] = Array.from({ length: c.n }, () => []);
  if (!c.ifaceN) return pads;
  for (let i = 1; i < c.n; i++) {
    if (!over[i].length) continue;
    const top = i - 1 - c.gapTop[i];
    for (let k = 0; k < c.ifaceN; k++) if (top - k >= 0) pads[top - k].push(...over[i]);
  }
  for (let j = 0; j < c.n; j++) if (pads[j].length) {
    const a = opening(diff(offset(union(pads[j]), U(0.2)), c.clear[j]), U(0.2));
    pads[j] = toExPolys(a).filter((e) => areaOf(flat(e)) > 1.5 * SCALE * SCALE).flatMap(flat);
  }
  return pads;
}

/**
 * The area each overhang occupies when dropped straight down, layer by layer, cutting away
 * the model plus its clearance. `lag` starts the columns that many layers below the overhang.
 * Slim leftovers stay in the running shape (they widen as a sloped wall recedes) but are
 * hidden from the result until they are wide enough to print.
 */
function dropColumns(over: Paths[], c: Ctx, lag: number, f0: number, f1: number): Paths[] {
  const cols: Paths[] = new Array(c.n);
  let run: Paths = [];
  // Overhangs by the layer their column starts in.
  const from: number[][] = Array.from({ length: c.n }, () => []);
  for (let i = 1; i < c.n; i++) { const j = i - 1 - c.gapTop[i] - lag; if (j >= 0 && over[i].length) from[j].push(i); }
  for (let j = c.n - 1; j >= 0; j--) {
    for (const i of from[j]) run = union(run, offset(over[i], U(0.2)));
    if (run.length) run = simplifyAll(diff(run, c.clear[j]), U(0.02), 0.01 * SCALE * SCALE);
    cols[j] = run.length ? opening(run, U(0.2)) : run;
    if ((j & 15) === 0) c.onProgress(f0 + ((f1 - f0) * (c.n - j)) / c.n);
  }
  return cols;
}

/** Keep `gapBottom` empty layers above any model surface the support stands on. */
function liftOffModel(s: Paths, j: number, c: Ctx): Paths {
  for (let k = 1; k <= c.gapBottom[j] && j - k >= 0; k++) if (s.length) s = diff(s, c.solid[j - k]);
  return s;
}

/* ------------------------------------------------------------------ */
/* Grid                                                                 */
/* ------------------------------------------------------------------ */

/** Straight columns. What is left when a column meets the model stands on it; the rest reaches the plate. */
function gridSupports(over: Paths[], c: Ctx): SupportLayer[] {
  const pads = interfacePads(over, c);
  const cols = dropColumns(over, c, 0, 0, 0.5);
  if (c.p.supportPlateOnly) {
    // A column is only allowed where nothing solid lies below it.
    let blocked: Paths = [];
    for (let j = 0; j < c.n; j++) {
      if (cols[j].length && blocked.length) cols[j] = diff(cols[j], blocked);
      if (c.clear[j].length) blocked = simplifyAll(union(blocked, c.clear[j]), U(0.05));
    }
  }
  return cols.map((s, j) => {
    if ((j & 15) === 0) c.onProgress(0.5 + j / c.n / 2);
    if (!s.length) return { base: [], iface: [] };
    s = opening(liftOffModel(s, j, c), U(0.2));
    const iface = pads[j].length ? inter(pads[j], s) : [];
    return { iface: iface.length ? opening(iface, U(0.1)) : iface, base: iface.length ? opening(diff(s, iface), U(0.2)) : s };
  });
}

/* ------------------------------------------------------------------ */
/* Tree                                                                 */
/* ------------------------------------------------------------------ */

interface Node {
  x: number; y: number;
  /** current branch radius, units */
  r: number;
  /** layers travelled since the tip */
  age: number;
  layer: number;
  up: Node[];
  down: Node | null;
  /** heading for the plate (true) or allowed to land on the model */
  plate: boolean;
}

/**
 * Trees grow from the top down. Tips are seeded under every overhang; on each layer a
 * branch may slide sideways by at most h·tan(branch angle), and uses that freedom to
 *   (a) stay outside the model, and
 *   (b) lean towards its nearest neighbour until the two fuse into a thicker trunk.
 *
 * For (a) we need to know in advance where a branch can still reach the plate:
 *   avoid[0]   = clearance[0]
 *   avoid[j]   = clearance[j] ∪ shrink(avoid[j-1], maxStep)
 * A node outside avoid[j] is guaranteed a legal spot on layer j-1 within one step.
 */
function treeSupports(over: Paths[], c: Ctx): SupportLayer[] {
  const { p, grid, n } = c;
  const pads = interfacePads(over, c);
  const tan = Math.tan((Math.min(70, p.treeAngle) * Math.PI) / 180);
  const step = grid.height.map((h) => U(h * tan));
  const tipR = U(p.treeTipDiameter / 2), branchR = U(p.treeBranchDiameter / 2), maxR = U(Math.max(p.treeBranchDiameter, 6));
  const spacing = U(Math.max(1, p.treeSpacing));

  // Clearance maps are cached per radius class; a branch uses the class that covers its radius.
  const classes = [tipR, (tipR + branchR) / 2, branchR, branchR * 1.6, branchR * 2.4, maxR].sort((a, b) => a - b);
  const classOf = (r: number): number => { let k = 0; while (k < classes.length - 1 && classes[k] < r - 1) k++; return k; };
  const hitMap = new Map<number, Paths>(), hitIdx = new Map<number, EdgeIndex>();
  const avMap = new Map<number, Paths>(), avIdx = new Map<number, EdgeIndex>();
  const collision = (j: number, k: number): Paths => {
    const key = j * 16 + k;
    let v = hitMap.get(key);
    if (!v) hitMap.set(key, (v = c.solid[j].length ? simplifyAll(offset(c.solid[j], classes[k] + U(p.supportXY)), U(0.05)) : []));
    return v;
  };
  const built = new Int32Array(classes.length).fill(-1);
  const avoid = (j: number, k: number): Paths => {
    for (let q = built[k] + 1; q <= j; q++) {
      const hit = collision(q, k), below = q > 0 ? avMap.get((q - 1) * 16 + k)! : [];
      const carry = below.length ? offset(below, -step[q]) : [];
      avMap.set(q * 16 + k, carry.length ? simplifyAll(union(hit, carry), U(0.05)) : hit);
      built[k] = q;
    }
    return avMap.get(j * 16 + k)!;
  };
  const index = (m: Map<number, EdgeIndex>, f: (j: number, k: number) => Paths, j: number, k: number): EdgeIndex => {
    const key = j * 16 + k;
    let v = m.get(key);
    if (!v) m.set(key, (v = new EdgeIndex(f(j, k))));
    return v;
  };
  const hitI = (j: number, k: number): EdgeIndex => index(hitIdx, collision, j, k);
  const avI = (j: number, k: number): EdgeIndex => index(avIdx, avoid, j, k);
  /** Push a point out of a forbidden zone. Null if the exit is further than `limit`. */
  const expel = (idx: EdgeIndex, x: number, y: number, limit: number): Pt | null => {
    if (!idx.contains(x, y)) return { x, y };
    const q = idx.nearest(x, y, limit);
    if (!q) return null;
    const l = Math.max(1, q.d), e = U(0.02);
    return { x: q.x + ((q.x - x) / l) * e, y: q.y + ((q.y - y) / l) * e };
  };

  // Where tips are wanted: the column area right below the interface pads.
  const want = dropColumns(over, c, c.ifaceN, 0, 0.2);

  const layers: Node[][] = Array.from({ length: n }, () => []);
  let live: Node[] = [];
  for (let j = n - 1; j >= 0; j--) {
    // ---- 1. move existing branches down one layer ----------------------
    if (live.length) {
      const moved: Node[] = [];
      const grid2 = new Map<number, number[]>(), cell = spacing * 2.5;
      const key = (x: number, y: number): number => Math.floor(x / cell) * 73856093 + Math.floor(y / cell);
      live.forEach((a, i) => { const k = key(a.x, a.y); (grid2.get(k) ?? grid2.set(k, []).get(k)!).push(i); });
      const heightLeft = grid.top[j];
      live.forEach((a, i) => {
        // Nearest neighbour that can still be met before the plate.
        let tx = 0, ty = 0, best = Infinity;
        for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const k of grid2.get(key(a.x + u * cell, a.y + v * cell)) ?? []) {
          if (k === i || live[k].plate !== a.plate) continue;
          const d = Math.hypot(live[k].x - a.x, live[k].y - a.y);
          if (d < best && d / 2 < U(heightLeft) * tan * 0.8) { best = d; tx = live[k].x - a.x; ty = live[k].y - a.y; }
        }
        const s = step[Math.min(n - 1, j + 1)];
        let x = a.x, y = a.y;
        if (best < Infinity && best > 1) {
          // Lean gently at first so tips stay upright, then use most of the allowed angle.
          const m = Math.min(best / 2, s * Math.min(0.85, 0.25 + a.age * 0.05));
          x += (tx / best) * m; y += (ty / best) * m;
        }
        // Radius: fast flare from tip to branch, then a slow 5° taper towards the base.
        // It only thickens where there is room: if the wider branch would have to jump aside, wait.
        let r = a.r < branchR ? Math.min(branchR, a.r + U(grid.height[j]) * 0.35) : Math.min(maxR, a.r + U(grid.height[j]) * 0.0437);
        let q: Pt | null = null;
        let plate = a.plate;
        const k0 = classOf(a.r);
        if (classOf(r) > k0 && !expel(plate ? avI(j, classOf(r)) : hitI(j, classOf(r)), x, y, s * 0.9)) r = Math.min(r, classes[k0]);
        const k = classOf(r);
        if (plate) {
          q = expel(avI(j, k), x, y, s * 2.5) ?? expel(avI(j, k), a.x, a.y, s * 2.5);
          if (!q) { const kk = classOf(a.r); r = a.r; q = expel(avI(j, kk), a.x, a.y, s * 3); }
          if (!q) { if (p.supportPlateOnly) return; plate = false; }
        }
        if (!q) {
          q = expel(hitI(j, k), x, y, s * 2) ?? expel(hitI(j, k), a.x, a.y, s * 2);
          if (!q) { const kk = classOf(tipR); r = Math.min(a.r, classes[Math.max(kk, 0)]); q = expel(hitI(j, kk), a.x, a.y, s * 2.5); }
          if (!q) return; // boxed in: the branch ends here, standing on the model
        }
        const b: Node = { x: q.x, y: q.y, r, age: a.age + 1, layer: j, up: [a], down: null, plate };
        moved.push(b);
      });
      // ---- 2. fuse branches that have met ---------------------------------
      moved.sort((a, b) => b.r - a.r);
      const kept: Node[] = [], reach = Math.max(step[j] * 0.7, U(0.25)), spots = new Spots<Node>(reach);
      for (const b of moved) {
        const near = spots.near(b.x, b.y, reach, (q) => q.plate === b.plate);
        if (near) {
          near.up.push(...b.up);
          near.r = Math.min(maxR, Math.cbrt(near.r ** 3 + b.r ** 3 * 0.5));
          near.age = Math.max(near.age, b.age);
        } else { kept.push(b); spots.add(b); }
      }
      for (const b of kept) for (const u of b.up) u.down = b;
      live = kept;
      layers[j].push(...kept);
    }
    // ---- 3. seed new tips under overhangs whose support starts here ------
    if (want[j].length) {
      // Only area that was not already there one layer up; the rest is held by existing tips.
      let need = j + 1 < n && want[j + 1].length ? opening(diff(want[j], offset(want[j + 1], U(0.03))), U(0.05)) : want[j];
      if (need.length && live.length) need = diff(need, live.map((a) => disc(a.x, a.y, Math.max(a.r, spacing * 0.9), 10)));
      if (need.length) for (const q of seeds(need, spacing)) {
        const k = classOf(tipR);
        const viaPlate = expel(avI(j, k), q.x, q.y, spacing * 0.9);
        let node: Node | null = null;
        if (viaPlate) node = { x: viaPlate.x, y: viaPlate.y, r: tipR, age: 0, layer: j, up: [], down: null, plate: true };
        else if (!p.supportPlateOnly) {
          const s = expel(hitI(j, k), q.x, q.y, spacing * 0.9);
          if (s) node = { x: s.x, y: s.y, r: tipR, age: 0, layer: j, up: [], down: null, plate: false };
        }
        if (node) { live.push(node); layers[j].push(node); }
      }
    }
    if ((j & 7) === 0) c.onProgress(0.2 + (0.6 * (n - j)) / n);
  }

  // ---- 4. organic smoothing along each branch -----------------------------
  for (let it = 0; it < 24; it++) for (let j = 1; j < n - 1; j++) for (const a of layers[j]) {
    if (!a.down || !a.up.length) continue;
    let ux = 0, uy = 0;
    for (const u of a.up) { ux += u.x; uy += u.y; }
    ux /= a.up.length; uy /= a.up.length;
    const x = a.x * 0.5 + (ux + a.down.x) * 0.25, y = a.y * 0.5 + (uy + a.down.y) * 0.25;
    if (!hitI(j, classOf(a.r)).contains(x, y)) { a.x = x; a.y = y; }
  }

  // ---- 5. branches → polygons ----------------------------------------------
  const foot = [1.6, 1, 0.5]; // extra radius (mm) on the first layers for plate adhesion
  return layers.map((ns, j) => {
    if ((j & 15) === 0) c.onProgress(0.8 + (0.2 * j) / n);
    let base: Paths = [];
    if (ns.length) {
      base = union(ns.map((a) => disc(a.x, a.y, a.r + (a.plate && j < foot.length ? U(foot[j]) : 0))));
      base = liftOffModel(diff(base, c.clear[j]), j, c);
    }
    const iface = pads[j];
    if (iface.length) base = diff(base, iface);
    return { base: base.length ? opening(base, U(0.12)) : base, iface: iface.length ? opening(iface, U(0.1)) : iface };
  });
}

/** Points in a hash grid, to ask "is anything within d of here?". */
class Spots<T extends Pt> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}
  private key(u: number, v: number): number { return u * 1048576 + v; }
  add(p: T): void { const k = this.key(Math.floor(p.x / this.size), Math.floor(p.y / this.size)), c = this.cells.get(k); if (c) c.push(p); else this.cells.set(k, [p]); }
  near(x: number, y: number, d: number, ok?: (p: T) => boolean): T | null {
    const u = Math.floor(x / this.size), v = Math.floor(y / this.size), m = Math.ceil(d / this.size);
    let best: T | null = null, bd = d * d;
    for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) for (const p of this.cells.get(this.key(u + i, v + j)) ?? []) {
      const q = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (q < bd && (!ok || ok(p))) { bd = q; best = p; }
    }
    return best;
  }
}

/** Corners needed to draw a circle within 0.05 mm. */
const corners = (r: number): number => Math.max(8, Math.min(28, Math.ceil(Math.PI / Math.acos(1 - Math.min(0.5, U(0.05) / r)))));
function disc(x: number, y: number, r: number, n = corners(r)): Path {
  const p: Path = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; p.push({ x: Math.round(x + r * Math.cos(a)), y: Math.round(y + r * Math.sin(a)) }); }
  return p;
}

/** Sample an area with points at most ~`gap` apart: concentric rings, so slim strips get a row of tips too. */
function seeds(area: Paths, gap: number): Pt[] {
  const out: Pt[] = [], spots = new Spots<Pt>(gap);
  for (const e of toExPolys(area)) {
    let ring = offset(flat(e), -U(0.35));
    if (!ring.length) {
      // Sliver: walk its outline instead.
      ring = [e.outer];
    }
    for (let guard = 0; ring.length && guard < 200; guard++) {
      for (const p of ring) {
        const L = pathLength(p, true), m = Math.max(1, Math.round(L / gap));
        let acc = 0, k = 0;
        for (let i = 0; i < p.length && k < m; i++) {
          const a = p[i], b = p[(i + 1) % p.length], l = Math.hypot(b.x - a.x, b.y - a.y);
          while (k < m && (k * L) / m <= acc + l) {
            const t = l > 0 ? ((k * L) / m - acc) / l : 0, q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
            if (!spots.near(q.x, q.y, gap * 0.62)) { out.push(q); spots.add(q); }
            k++;
          }
          acc += l;
        }
      }
      if (ring[0] === e.outer) break;
      ring = offset(ring, -gap);
    }
  }
  return out;
}

export { closing, coarse };
