/**
 * generate.ts: STAGES 8-10, from sliced areas to a G-code file.
 *
 * For every layer: decide the order of things, lay the toolpaths, connect them with travels,
 * work out cooling, then write text. Toolpaths are first collected as primitive moves
 * (LayerBuf) because the fan and the minimum-layer-time slowdown need to know how long the
 * layer takes before its first line can be written.
 */
import { Reader } from './codec';
import { fillOptions } from './regions';
import { VERSION } from './version';
import { brimLoops, convexHull, earLoops, planTower, purgeRows, rectPath, skirtLoops, Tower } from './adhesion';
import { Feat, FEATURES } from './features';
import { areaOf, boxOf, diff, EdgeIndex, ExPoly, flat, inter, Nearest, offset, opening, Path, Paths, Pt, SCALE, simplifyClosed, toExPolys, U, union } from './geom';
import { orderPaths, solidFill, sparseFill } from './infill';
import { MotionModel } from './motion';
import type { LayerGrid } from './heights';
import { bulge, gapLayers, Island, SlicedObject } from './regions';
import { closest, rotateTo, SeamTracker, turn } from './seam';
import { Filament, Printer, Process } from './settings';
import { bridgeAngle, SupportLayer } from './supports';
import { Comb } from './travel';
import { WallLoop } from './walls';

/* ================================================================== */
/* Extrusion maths                                                      */
/* ================================================================== */

/**
 * THE extrusion formula. A straight bead is a box of plastic:
 *
 *     volume = segmentLength × lineWidth × layerHeight                    [mm³]
 *
 * The extruder must push the same volume of filament, a cylinder of cross-section
 * π·(d/2)², so the filament length to feed is
 *
 *     E = (segmentLength × lineWidth × layerHeight) / (π × (filamentDiameter / 2)²)   [mm]
 *
 * Flow multipliers scale the result. Example: 100 mm of 0.42 × 0.20 mm bead with 1.75 mm
 * filament needs 100·0.42·0.2 / 2.405 = 3.49 mm of filament.
 */
export function extrusionLength(segmentLength: number, lineWidth: number, layerHeight: number, filamentDiameter: number): number {
  return (segmentLength * lineWidth * layerHeight) / filamentArea(filamentDiameter);
}
export const filamentArea = (d: number): number => Math.PI * (d / 2) ** 2;

/* ================================================================== */
/* Macro templates                                                      */
/* ================================================================== */

/** Fill {placeholders}; simple arithmetic such as {min(max_z+10,bed_z)} is allowed. Unknown names are left untouched. */
export function expand(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{([^{}]+)\}/g, (all, expr: string) => {
    const key = expr.trim();
    if (key in vars) return fmtVar(vars[key]);
    if (!/^[\w\s.,+\-*/()]+$/.test(key)) return all;
    let ok = true;
    const filled = key.replace(/[a-z_]\w*/gi, (id) => { if (id === 'min' || id === 'max') return id; const v = vars[id]; if (typeof v !== 'number') { ok = false; return id; } return `(${v})`; });
    const r = ok ? calc(filled) : null;
    return r === null ? all : fmtVar(r);
  });
}
const fmtVar = (v: string | number): string => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : v);
/** Tiny + - * / ( ) evaluator, so templates never reach eval(). */
function calc(s: string): number | null {
  let i = 0;
  const ws = (): void => { while (s[i] === ' ') i++; };
  const atom = (): number => {
    ws();
    if (s[i] === '-') { i++; return -atom(); }
    if (s[i] === '+') { i++; return atom(); }
    if (s[i] === '(') { i++; const v = sum(); ws(); if (s[i++] !== ')') throw 0; return v; }
    const f = /^(min|max)\(/.exec(s.slice(i));
    if (f) { i += f[0].length; const a = sum(); ws(); if (s[i++] !== ',') throw 0; const b = sum(); ws(); if (s[i++] !== ')') throw 0; return f[1] === 'min' ? Math.min(a, b) : Math.max(a, b); }
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const prod = (): number => { let v = atom(); for (;;) { ws(); if (s[i] === '*') { i++; v *= atom(); } else if (s[i] === '/') { i++; v /= atom(); } else return v; } };
  const sum = (): number => { let v = prod(); for (;;) { ws(); if (s[i] === '+') { i++; v += prod(); } else if (s[i] === '-') { i++; v -= prod(); } else return v; } };
  try { const v = sum(); ws(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

/* ================================================================== */
/* Move buffer                                                          */
/* ================================================================== */

enum K { Travel, Print, Wipe, E, Z, Text, Fan, Wait }

/** One layer's primitive moves, struct-of-arrays for speed. */
class LayerBuf {
  k: K[] = []; x: number[] = []; y: number[] = []; z: number[] = []; e: number[] = []; v: number[] = []; a: number[] = [];
  /** 1 = may be slowed down for cooling */
  slow: number[] = [];
  txt: (string | null)[] = [];
  push(k: K, x: number, y: number, z: number, e: number, v: number, a: number, slow = 0, txt: string | null = null): void {
    this.k.push(k); this.x.push(x); this.y.push(y); this.z.push(z); this.e.push(e); this.v.push(v); this.a.push(a); this.slow.push(slow); this.txt.push(txt);
  }
}

/** Something that happens at a certain height: the print stops, or goes on with another filament. */
export interface LayerEvent {
  id: string;
  /** height of the layer boundary, mm */
  z: number;
  /** tool: filament slot to continue with; null = changed by hand (Printer → swapGcode) */
  kind: 'pause' | 'swap'; tool: number | null;
}

/** From `z` on, print at another temperature or with another retraction. */
export interface Tune { z: number; temp?: number; retract?: number }

export interface GenInput {
  objects: SlicedObject[];
  tune?: Tune[];
  events?: LayerEvent[];
  /** per object, per layer */
  supports: SupportLayer[][];
  grid: LayerGrid;
  printer: Printer;
  filaments: Filament[];
  process: Process;
  thumbnails?: { w: number; h: number; png: string }[];
  stamp: string;
  onProgress: (f: number) => void;
}
export interface GenOutput {
  chunks: string[];
  tower: { x: number; y: number; w: number; d: number } | null;
  toolChanges: number;
  /** generator's own running total, printed into the file header */
  seconds: number;
  /** vase mode: layers that could not be printed as one climbing turn */
  broken: number;
}

/** What to do with a path besides its geometry. */
interface Style { feat: Feat; speed: number; accel: number; flow: number; slow: boolean }

/** Filament to flush when one follows another, mm³: dark into light takes the most, light into dark very little. */
export function purgeVolume(from: Filament, to: Filament, P: Pick<Process, 'primeVolume' | 'primeByColor'>): number {
  if (!P.primeByColor || from.material !== to.material) return P.primeVolume;
  const rgb = (c: string): number[] => [1, 3, 5].map((k) => (parseInt(c.slice(k, k + 2), 16) || 0) / 255), a = rgb(from.color), b = rgb(to.color), light = (c: number[]): number => 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
  const apart = Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 1.3), need = Math.max(light(b) - light(a), apart * light(b), 0);
  return P.primeVolume * Math.min(1, 0.3 + 0.75 * need);
}
export function generate(inp: GenInput): GenOutput { return new GcodeWriter(inp).run(); }

class GcodeWriter {
  private P: Process; private M: Printer; private F: Filament[];
  private readonly n: number;
  private buf = new LayerBuf();

  // --- nozzle state (x, y in integer units; z in mm)
  private pos: Pt = { x: 0, y: 0 };
  private z = 0;
  private known = false;          // false until the first travel after a custom macro
  private retracted = 0;          // mm of filament currently pulled back
  private layerPending = false;   // first travel of a layer also changes Z
  private tool = 0;
  private trail: Path = [];       // where to wipe: starts at the current position
  private feat: Feat | -1 = -1;
  /** bead width last written to the file */
  private width = '';

  // --- layer context
  private i = 0; private h = 0; private zTop = 0;
  private solidIdx: EdgeIndex = new EdgeIndex([]);
  private seams: SeamTracker[];

  // --- text state
  private lastF = -1; private lastA = -1; private lastFan = -1; private eAbs = 0; private eErr = 0;

  /** stops before a layer, and the filament everything is printed with from there on (−1 = as assigned) */
  private stops = new Map<number, LayerEvent[]>();
  private only: Int16Array;
  /** filaments and machine before a calibration test changes them by height */
  private F0: Filament[]; private M0: Printer; private tune: Tune[]; private tuned: Tune | null = null;
  /** rows of the tower each filament change of a layer fills */
  private purges: number[][] = [];
  private rings: (Path | null)[] = []; private broken = 0;

  private out: string[] = [];
  private total = 0;
  private marks: { chunk: number; at: number }[] = [];

  constructor(private inp: GenInput) {
    this.P = inp.process; this.M = inp.printer;
    this.F = Array.from({ length: Math.max(inp.filaments.length, 16) }, (_, i) => inp.filaments[i] ?? inp.filaments[0]);
    this.n = inp.grid.count; this.F0 = this.F; this.M0 = this.M;
    this.tune = [...(inp.tune ?? [])].sort((a, b) => a.z - b.z);
    this.seams = inp.objects.map(() => new SeamTracker());
    this.only = new Int16Array(this.n).fill(-1);
    for (const e of [...(inp.events ?? [])].sort((a, b) => a.z - b.z)) {
      // The first layer that starts at this height or closest above it.
      let i = 0;
      while (i < this.n && inp.grid.top[i] - inp.grid.height[i] < e.z - inp.grid.height[i] / 2) i++;
      if (i < 1 || i >= this.n) continue;
      if (e.kind === 'swap' && e.tool !== null) this.only.fill(Math.min(15, e.tool), i); else this.stops.set(i, [...(this.stops.get(i) ?? []), e]);
    }
    if (inp.process.vase) this.rings = this.planSpiral();
  }
  /** Filament a slot is printed with on layer i. */
  private slot(slot: number, i: number): number { return this.only[i] >= 0 ? this.only[i] : Math.min(slot, 15); }

  run(): GenOutput {
    const { P, M, inp, n } = this;
    const plan = this.planTools();
    const w1 = U(P.firstLayerWidth);
    // First-layer footprint of everything that touches the plate.
    const foot = union(inp.objects.flatMap((o, k) => [...(o.layers[0]?.outline ?? []), ...(inp.supports[k][0]?.base ?? []), ...(inp.supports[k][0]?.iface ?? [])]));
    const reach = union(foot, inp.objects.flatMap((o, k) => [o.layers.flatMap((l) => l.outline).flat(), (inp.supports[k] ?? []).flatMap((s) => s.base).flat()].filter((q) => q.length > 2).map(convexHull)));
    // Purging onto a tower pays off when filaments alternate; a change that lasts is flushed by the printer's own macro.
    const tower = P.primeTower && plan.maxChanges > 0 && plan.order.some((l) => l.length > 1) ? planTower(Math.max(...this.purges.map((l) => l.reduce((a, b) => a + b, 0))), reach, M, P, U(P.lineWidth)) : null;
    const all = tower ? union(foot, [rectPath(tower.x, tower.y, tower.x + tower.w, tower.y + tower.d)]) : foot;
    const brim = P.adhesion === 'brim' && foot.length ? brimLoops(foot, P, w1) : P.adhesion === 'ears' && foot.length ? earLoops(foot, P, w1) : [];
    const skirt = P.adhesion === 'skirt' && all.length ? skirtLoops(all, P, w1) : [];
    this.tool = plan.first;

    this.header(all.concat(brim, skirt), plan);
    for (let i = 0; i < n; i++) {
      this.layer(i, plan.order[i], tower, i <= plan.last ? plan.maxChanges : 0, brim, skirt);
      if ((i & 3) === 0) inp.onProgress(i / n);
    }
    this.footer();
    // Second pass: progress lines need the final total.
    for (const m of this.marks) {
      const pct = Math.min(100, Math.floor((m.at / this.total) * 100)), left = Math.max(0, Math.round((this.total - m.at) / 60));
      this.out[m.chunk] = `M73 P${pct} R${left}\n`;
    }
    return {
      chunks: this.out, seconds: this.total, toolChanges: plan.changes, broken: this.broken,
      tower: tower ? { x: tower.x / SCALE, y: tower.y / SCALE, w: tower.w / SCALE, d: tower.d / SCALE } : null,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Tool order                                                         */
  /* ---------------------------------------------------------------- */

  /** Print every filament once per layer, starting with the one already loaded. */
  private planTools(): { first: number; order: number[][]; maxChanges: number; last: number; changes: number } {
    const { P, inp, n } = this;
    const order: number[][] = [];
    let cur = -1, first = 0, maxChanges = 0, last = -1, changes = 0;
    for (let i = 0; i < n; i++) {
      const used = new Set<number>(), slot = (t: number): number => this.slot(t, i);
      inp.objects.forEach((o, k) => {
        for (const r of o.layers[i]?.regions ?? []) if (r.islands.length) used.add(slot(r.slot));
        const s = inp.supports[k][i];
        if (s?.base.length && P.supportTool > 0) used.add(slot(P.supportTool - 1));
        if (s?.iface.length && P.supportInterfaceTool > 0) used.add(slot(P.supportInterfaceTool - 1));
        else if (s?.iface.length && P.supportTool > 0) used.add(slot(P.supportTool - 1));
      });
      const l = [...used].sort((a, b) => a - b);
      if (cur < 0) { cur = l.length ? l[0] : inp.objects[0]?.layers.find((q) => q.regions.length)?.regions[0].slot ?? 0; first = cur; }
      if (!l.length) l.push(cur);
      const seq = l.includes(cur) ? [cur, ...l.filter((t) => t !== cur)] : l;
      const c = seq.length - (seq[0] === cur ? 1 : 0);
      this.purges.push(seq.flatMap((t, q) => { const from = q ? seq[q - 1] : cur; return t === from ? [] : [purgeRows(purgeVolume(this.F[from], this.F[t], P), inp.grid.height[i], P, U(P.lineWidth))]; }));
      if (c) last = i;
      changes += c; maxChanges = Math.max(maxChanges, c);
      cur = seq[seq.length - 1];
      order.push(seq);
    }
    return { first, order, maxChanges, last, changes };
  }

  /* ---------------------------------------------------------------- */
  /* Layer                                                              */
  /* ---------------------------------------------------------------- */

  private layer(i: number, tools: number[], tower: Tower | null, slots: number, brim: Paths, skirt: Paths): void {
    const { P, inp } = this;
    this.buf = new LayerBuf();
    this.i = i; this.h = inp.grid.height[i]; this.zTop = inp.grid.top[i];
    this.layerPending = true;
    this.feat = -1;
    this.loaded = this.tool;
    this.layerTools = tools.length ? tools : [this.tool];
    for (const s of this.seams) s.nextLayer();
    const outlines = inp.objects.map((o) => o.layers[i]?.outline ?? []);
    this.solidIdx = new EdgeIndex(outlines.flat());
    const combs: (Comb | null)[] = outlines.map(() => null);
    const comb = (k: number): Comb | null => (P.avoidWalls && outlines[k].length ? (combs[k] ??= new Comb(outlines[k], U(i ? P.outerWidth : P.firstLayerWidth))) : null);

    if (P.objectLabels || inp.objects.length > 1) this.text(`; printing layer ${i + 1} of ${this.n}`);
    for (const e of this.stops.get(i) ?? []) this.halt(e);
    if (this.tune.length) this.retune(i);
    const ring = this.rings[i];
    if (ring) { this.spiral(ring, i); this.commit(); return; }
    const startTool = this.tool;
    let slotAt = 0;
    tools.forEach((t, q) => {
      if (t !== this.tool) {
        this.changeTool(t);
        if (tower && slots) this.towerPrime(tower, slotAt++);
      } else if (q === 0 && tower && slots) {
        // The filament already loaded prints the tower's shell and the strips nobody needs.
        this.towerShell(tower);
      }
      if (q === 0) {
        if (i === 0 && brim.length) this.loops(brim, Feat.Brim, U(P.firstLayerWidth), P.speedFirst);
        if (i < Math.max(1, P.skirtHeight) && skirt.length) this.loops(skirt, Feat.Skirt, U(i ? P.lineWidth : P.firstLayerWidth), i ? P.speedInner * 0.6 : P.speedFirst);
        if (tower && slots && t !== startTool) this.towerShell(tower);
      }
      // Objects, nearest first.
      const todo = new Set(inp.objects.map((_, k) => k));
      while (todo.size) {
        let bk = -1, bd = Infinity;
        for (const k of todo) {
          const b = outlines[k].length ? boxOf(outlines[k]) : null;
          const d = b ? Math.hypot(Math.max(b.x0 - this.pos.x, 0, this.pos.x - b.x1), Math.max(b.y0 - this.pos.y, 0, this.pos.y - b.y1)) : 1e15;
          if (d < bd) { bd = d; bk = k; }
        }
        if (bk < 0) bk = [...todo][0];
        todo.delete(bk);
        this.object(bk, i, t, q === 0, comb);
      }
    });
    this.commit();
  }

  /** Calibration tests: another temperature, retraction or flow from this height on. */
  private retune(i: number): void {
    const z = this.zTop - this.h, t = this.tune.filter((q) => q.z <= z + this.h / 2).pop() ?? null;
    if (t === this.tuned || !t) return;
    this.tuned = t;
    if (t.temp !== undefined) { this.F = this.F0.map((f) => ({ ...f, temp: t.temp!, tempFirst: i ? f.tempFirst : t.temp! })); this.text(`M104 S${t.temp}`); }
    if (t.retract !== undefined) this.M = { ...this.M0, retractLength: t.retract, wipeDistance: 0 };
    this.text(`; test step from Z ${num(t.z, 2)}: ${t.temp !== undefined ? `${t.temp} C` : `retract ${t.retract} mm`}`);
  }

  /** Stop for the user. Whatever the macro does with the head, printing resumes with an explicit move. */
  private halt(e: LayerEvent): void {
    const { M } = this;
    this.retract(M.retractLength, true);
    if (this.z < this.zTop) this.moveZ(this.zTop + Math.max(M.zHop, 0.2));
    this.text(e.kind === 'pause' ? `; pause at Z ${num(this.zTop - this.h, 3)}` : `; change filament by hand at Z ${num(this.zTop - this.h, 3)}`);
    this.text(expand(e.kind === 'pause' ? M.pauseGcode : M.swapGcode, this.vars()));
    this.buf.push(K.Wait, 0, 0, 0, 0, 0, 0);
    this.known = false; this.layerPending = true; this.feat = -1; this.trail = [];
  }

  /* ---------------------------------------------------------------- */
  /* Vase mode                                                          */
  /* ---------------------------------------------------------------- */

  /** Bead centre-line of every layer that is printed as one climbing turn, or null where that is not possible. */
  private planSpiral(): (Path | null)[] {
    const { P, inp, n } = this, w = U(P.outerWidth), from = Math.max(1, P.bottomLayers);
    return Array.from({ length: n }, (_, i) => {
      if (i < from) return null;
      const all = inp.objects.map((o) => o.layers[i].outline).filter((l) => l.length);
      const ring = all.length === 1 ? offset(all[0], -w / 2 - U(bulge(inp.grid.height[i]))) : [];
      if (all.length > 1 || ring.length > 1) this.broken++;
      return ring.length === 1 && ring[0].length > 2 ? ring[0] : null;
    });
  }
  /**
   * One turn that starts at the height of the layer below and ends at its own, so there is no
   * seam and no step. The outline drifts from the previous one to this one along the way. The
   * first turn swells from nothing and an extra one at the end fades out, which leaves flat rims.
   */
  private spiral(ring: Path, i: number): void {
    const { P } = this, w = U(P.outerWidth), z1 = this.zTop, z0 = z1 - this.h, before = this.rings[i - 1], after = this.rings[i + 1];
    const st: Style = { feat: Feat.Outer, speed: P.speedOuter, accel: P.accelOuter, flow: 1, slow: true };
    const pts = rotateTo(ring, undefined, closest(ring, this.pos)).pts, turn = [...pts, pts[0]];
    let total = 0;
    for (let k = 1; k < turn.length; k++) total += Math.hypot(turn[k].x - turn[k - 1].x, turn[k].y - turn[k - 1].y);
    const climb = (rise: boolean, flow: (s: number) => number): void => {
      let at = 0;
      for (let k = 1; k < turn.length; k++) {
        const a = turn[k - 1], b = turn[k], l = Math.hypot(b.x - a.x, b.y - a.y), parts = Math.max(1, Math.ceil(l / U(2))); // short pieces, so height and flow change evenly
        for (let q = 1; q <= parts; q++) {
          const s = (at + (l * q) / parts) / total, m = (at + (l * (q - 0.5)) / parts) / total;
          let p: Pt = { x: a.x + ((b.x - a.x) * q) / parts, y: a.y + ((b.y - a.y) * q) / parts };
          if (rise && before) { const c = closest(before, p); if (Math.hypot(c.x - p.x, c.y - p.y) < w * 2) p = { x: c.x + (p.x - c.x) * s, y: c.y + (p.y - c.y) * s }; }
          if (rise) this.z = z0 + this.h * s;
          this.bead({ x: Math.round(p.x), y: Math.round(p.y) }, w, { ...st, flow: flow(m) }, 0);
        }
        at += l;
      }
    };
    if (!before || !this.known) { this.zTop = z0; this.goTo(pts[0], null); this.zTop = z1; } else this.layerPending = false;
    this.begin(Feat.Outer, w);
    climb(true, before ? () => 1 : (s) => s);
    this.z = z1;
    if (!after) { climb(false, (s) => 1 - s); this.trail = [this.pos, ...pts]; }
  }

  private object(k: number, i: number, tool: number, firstTool: boolean, comb: (k: number) => Comb | null): void {
    const { P, inp } = this;
    const o = inp.objects[k], L = o.layers[i];
    const regions = (L?.regions ?? []).filter((r) => this.slot(r.slot, i) === tool && r.islands.length);
    const s = inp.supports[k][i];
    const baseHere = !!s?.base.length && (P.supportTool > 0 ? this.slot(P.supportTool - 1, i) === tool : firstTool);
    const ifTool = P.supportInterfaceTool || P.supportTool;
    const ifaceHere = !!s?.iface.length && (ifTool > 0 ? this.slot(ifTool - 1, i) === tool : firstTool);
    if (!regions.length && !baseHere && !ifaceHere) return;
    const name = objectName(o, k);
    if (P.objectLabels) this.text(this.M.flavor === 'klipper' && !this.M.plain ? `EXCLUDE_OBJECT_START NAME=${name}` : `; printing object ${name}`);
    if (baseHere) this.support(s, i);
    if (ifaceHere) this.iface(s, i);
    const plate = this.P;
    for (const r of regions) {
      this.P = o.sets[r.set] ?? plate; // a piece may have walls and filling of its own
      const todo = r.islands.slice();
      while (todo.length) {
        let bi = 0, bd = Infinity;
        if (todo.length > 1) todo.forEach((q, j) => {
          const b = boxOf([q.poly.outer]);
          const d = Math.hypot(Math.max(b.x0 - this.pos.x, 0, this.pos.x - b.x1), Math.max(b.y0 - this.pos.y, 0, this.pos.y - b.y1)) + 0.05 * Math.hypot((b.x0 + b.x1) / 2 - this.pos.x, (b.y0 + b.y1) / 2 - this.pos.y);
          if (d < bd) { bd = d; bi = j; }
        });
        this.island(todo.splice(bi, 1)[0], k, i, comb(k));
      }
    }
    this.P = plate;
    if (P.objectLabels) this.text(this.M.flavor === 'klipper' && !this.M.plain ? `EXCLUDE_OBJECT_END NAME=${name}` : `; stop printing object ${name}`);
  }

  /* ---------------------------------------------------------------- */
  /* Island: walls, then fill                                           */
  /* ---------------------------------------------------------------- */

  private island(s: Island, k: number, i: number, comb: Comb | null): void {
    const { P, inp } = this;
    const first = i === 0;
    const below = first ? null : this.below(k, i);
    const outer: Style = { feat: Feat.Outer, speed: first ? P.speedFirst : P.speedOuter, accel: first ? P.accelFirst : P.accelOuter, flow: 1, slow: true };
    const inner: Style = { feat: Feat.Inner, speed: first ? P.speedFirst : P.speedInner, accel: first ? P.accelFirst : P.accelPrint, flow: 1, slow: true };

    // --- walls: every outer contour / hole is printed together with the inner walls hugging it
    const heads = s.walls.loops.filter((l) => l.depth === 0);
    const stacks = heads.map((h) => ({ h, inner: [] as WallLoop[] }));
    for (const l of s.walls.loops) if (l.depth > 0) {
      let b = 0;
      if (stacks.length > 1) {
        let bd = Infinity;
        stacks.forEach((st, q) => {
          let d = 0;
          for (let v = 0; v < 3; v++) { const p = l.pts[Math.floor((v * l.pts.length) / 3)], c = closest(st.h.pts, p); d += Math.hypot(c.x - p.x, c.y - p.y); }
          if (d < bd) { bd = d; b = q; }
        });
      }
      stacks[b]?.inner.push(l);
    }
    const printLoop = (l: WallLoop): void => {
      const isOuter = l.depth === 0;
      const spot = isOuter ? this.seams[k].pick(l.pts, l.hole, P.seam, this.pos, inp.objects[k].seam?.[i], inp.objects[k].noSeam?.[i]) : closest(l.pts, this.pos);
      const r = rotateTo(l.pts, l.ws, spot), rough = isOuter && !first && (P.fuzzy === 'all' || (P.fuzzy === 'outside' && !l.hole)) ? this.fuzz(r.pts, r.ws) : r;
      const ramp = isOuter && !first && rough === r ? this.rampOf(r.pts) : 0;
      if (ramp) this.scarf(r.pts, r.ws ?? l.w, outer, comb, below, ramp); else
      this.wall(rough.pts, rough.ws ?? l.w, isOuter ? outer : inner, comb, below, isOuter);
    };
    while (stacks.length) {
      let bi = 0, bd = Infinity;
      if (stacks.length > 1) stacks.forEach((st, q) => { const c = closest(st.h.pts, this.pos), d = Math.hypot(c.x - this.pos.x, c.y - this.pos.y); if (d < bd) { bd = d; bi = q; } });
      const st = stacks.splice(bi, 1)[0];
      const depth = Math.max(0, ...st.inner.map((l) => l.depth));
      let seq: number[] = [];
      for (let d = depth; d >= 0; d--) seq.push(d);
      if (P.wallOrder === 'outer-inner') seq.reverse();
      else if (P.wallOrder === 'inner-outer-inner' && depth >= 2) seq = [...seq.filter((d) => d >= 2), 0, 1];
      for (const d of seq) {
        if (d === 0) { printLoop(st.h); continue; }
        const same = st.inner.filter((l) => l.depth === d);
        while (same.length) {
          let q = 0, qd = Infinity;
          if (same.length > 1) same.forEach((l, m) => { const c = closest(l.pts, this.pos), dd = Math.hypot(c.x - this.pos.x, c.y - this.pos.y); if (dd < qd) { qd = dd; q = m; } });
          printLoop(same.splice(q, 1)[0]);
        }
      }
    }
    // --- variable-width beads
    const beads = (list: { pts: Path; w: number[]; closed: boolean }[], st: Style): void => {
      const todo = list.slice();
      while (todo.length) {
        let bi = 0, bd = Infinity, rev = false;
        todo.forEach((b, q) => {
          if (b.closed) { const c = closest(b.pts, this.pos), d = Math.hypot(c.x - this.pos.x, c.y - this.pos.y); if (d < bd) { bd = d; bi = q; rev = false; } return; }
          const a = b.pts[0], z = b.pts[b.pts.length - 1];
          const d0 = Math.hypot(a.x - this.pos.x, a.y - this.pos.y), d1 = Math.hypot(z.x - this.pos.x, z.y - this.pos.y);
          if (d0 < bd) { bd = d0; bi = q; rev = false; }
          if (d1 < bd) { bd = d1; bi = q; rev = true; }
        });
        const b = todo.splice(bi, 1)[0];
        if (b.closed) { const r = rotateTo(b.pts, b.w, st.feat === Feat.Outer ? this.seams[k].pick(b.pts, false, P.seam, this.pos, inp.objects[k].seam?.[i], inp.objects[k].noSeam?.[i]) : closest(b.pts, this.pos)); this.wall(r.pts, r.ws!, st, comb, below, st.feat === Feat.Outer); }
        else this.open(rev ? b.pts.slice().reverse() : b.pts, rev ? b.w.slice().reverse() : b.w, st, comb);
      }
    };
    const outerBeads = s.walls.beads.filter((b) => b.outer), gaps = s.walls.beads.filter((b) => !b.outer);
    if (outerBeads.length) beads(outerBeads, outer);
    const gapStyle: Style = { ...inner, feat: Feat.Gap, speed: first ? P.speedFirst : P.speedGap };
    if (gaps.length) beads(gaps, gapStyle);

    // --- fill
    const w = U(first ? P.firstLayerWidth : P.infillWidth);
    const inset = -w / 2 + (w * P.infillOverlap) / 100;
    const fast = first ? P.speedFirstInfill : 0;
    const fillAccel = first ? P.accelFirst : P.accelPrint;
    if (s.sparse.length && P.infillDensity > 0) {
      const paths = s.fill ? new Reader(s.fill).paths() : sparseFill(offset(s.sparse, inset), fillOptions(P, w, i, U(inp.grid.mid[i]), [U(this.M.bedX / 2), U(this.M.bedY / 2)]));
      s.fill = undefined; // drawn once, then no longer needed
      this.paths(orderPaths(paths, this.pos), w, { feat: Feat.Sparse, speed: fast || P.speedSparse, accel: fillAccel, flow: 1, slow: true }, comb);
    }
    if (s.narrow.length) beads(s.narrow, { ...inner, feat: Feat.Solid, speed: fast || P.speedSolid });
    const turnA = rad(P.infillAngle) + (i & 1 ? Math.PI / 2 : 0);
    const solid = (area: Paths, st: Style, angle: number, mono: boolean): void => {
      for (const ex of toExPolys(area)) {
        const f = solidFill(offset(flat(ex), inset), { angle, width: w, monotonic: mono, from: this.pos, reach: st.feat === Feat.Bridge ? undefined : -inset });
        this.paths(f.paths, f.width, st, comb);
        if (f.slivers.length) beads(f.slivers, { ...st, speed: Math.min(st.speed, first ? P.speedFirst : P.speedGap) });
      }
    };
    if (s.solid.length) {
      const st: Style = { feat: Feat.Solid, speed: fast || P.speedSolid, accel: fillAccel, flow: 1, slow: true }, hollow = first ? [] : this.hollow(k, i);
      const span: Style = { ...st, feat: Feat.Over, speed: Math.min(st.speed, P.speedOver), accel: P.accelOuter };
      for (const ex of toExPolys(s.solid)) {
        const all = flat(ex), over = hollow.length ? opening(inter(all, hollow), U(1)) : [], share = over.length ? areaOf(over) / areaOf(all) : 0;
        if (share > 0.35) { solid(all, span, turnA, false); continue; }
        // Only part of it lies over the filling: print that much slowly, resting on solid ground all around.
        const part = share && areaOf(over) > 25 * SCALE * SCALE ? inter(offset(over, U(1.2)), all) : [];
        if (!part.length) { solid(all, st, turnA, false); continue; }
        solid(diff(all, part), st, turnA, false); solid(part, span, turnA, false);
      }
    }
    if (s.bottom.length) solid(s.bottom, { feat: Feat.Bottom, speed: fast || P.speedSolid, accel: fillAccel, flow: 1, slow: true }, turnA, P.topPattern === 'monotonic');
    if (s.bridge.length) {
      // Spans that rest on support are ordinary bottom skin; only the rest is a true bridge.
      const held = this.supportBelow(k, i);
      const rests = held.length ? inter(s.bridge, offset(held, U(0.4))) : [];
      const span = rests.length ? diff(s.bridge, rests) : s.bridge;
      if (rests.length) solid(rests, { feat: Feat.Bottom, speed: P.speedSolid * 0.6, accel: fillAccel, flow: 1, slow: true }, turnA, true);
      for (const ex of toExPolys(span)) {
        const a = bridgeAngle(flat(ex), inp.objects[k].layers[i - 1].outline, w).angle;
        solid(flat(ex), { feat: Feat.Bridge, speed: P.speedBridge, accel: P.accelOuter / 2, flow: P.bridgeFlow, slow: false }, a, false);
      }
    }
    if (s.top.length) solid(s.top, { feat: Feat.Top, speed: first ? P.speedFirstInfill : P.speedTop, accel: first ? P.accelFirst : P.accelTop, flow: 1, slow: true }, turnA, P.topPattern === 'monotonic');
    // Ironing: the hot nozzle goes over the finished surface again, across the lines, feeding just enough to fill the grooves.
    if (s.top.length && !first && (P.ironing === 'all' || (P.ironing === 'last' && !inp.objects[k].layers[i + 1]?.outline.length))) {
      const gapW = U(Math.max(0.05, P.ironSpacing));
      for (const ex of toExPolys(offset(s.top, -w * 0.3))) {
        const f = solidFill(flat(ex), { angle: turnA + Math.PI / 2, width: gapW, monotonic: true, from: this.pos });
        this.paths(f.paths, f.width, { feat: Feat.Ironing, speed: P.ironSpeed, accel: P.accelTop, flow: P.ironFlow / 100, slow: true }, comb);
      }
    }
  }

  private dice = 1;
  /** Repeatable random number in 0 … 1. */
  private random(): number { this.dice = (Math.imul(this.dice, 1664525) + 1013904223) >>> 0; return this.dice / 4294967296; }
  /** Fuzzy skin: new points along the loop, each pushed in or out by a random amount. */
  private fuzz(pts: Path, ws?: number[]): { pts: Path; ws?: number[] } {
    const amp = U(this.P.fuzzyThickness), step = U(Math.max(0.1, this.P.fuzzyStep)), n = pts.length, out: Path = [], w: number[] = [];
    let left = step * this.random();
    for (let k = 0; k < n; k++) {
      const a = pts[k], b = pts[(k + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l < 1) continue;
      while (left < l) {
        const t = left / l, d = (this.random() - 0.5) * amp;
        out.push({ x: Math.round(a.x + (b.x - a.x) * t + ((b.y - a.y) / l) * d), y: Math.round(a.y + (b.y - a.y) * t - ((b.x - a.x) / l) * d) });
        if (ws) w.push(ws[k] + (ws[(k + 1) % n] - ws[k]) * t);
        left += step * (0.75 + this.random() * 0.5);
      }
      left -= l;
    }
    return out.length > 3 ? { pts: out, ws: ws ? w : undefined } : { pts, ws };
  }

  private belowCache = new Map<number, { i: number; idx: EdgeIndex }>();
  /** Outline of the previous layer; a wall whose centre-line leaves it hangs over by more than half its width. */
  private below(k: number, i: number): EdgeIndex | null {
    const L = this.inp.objects[k].layers;
    if (L[i].hash === L[i - 1].hash) return null; // straight up: nothing hangs over
    const c = this.belowCache.get(k);
    if (c && c.i === i) return c.idx;
    const idx = new EdgeIndex(offset(this.inp.objects[k].layers[i - 1].outline, U(0.03)));
    this.belowCache.set(k, { i, idx });
    return idx;
  }
  private hollowCache = new Map<number, { i: number; area: Paths }>();
  /** Where the previous layer only has sparse filling, so that lines on top of it have gaps to span. */
  private hollow(k: number, i: number): Paths {
    const c = this.hollowCache.get(k);
    if (c && c.i === i) return c.area;
    const o = this.inp.objects[k], area = o.layers[i - 1].regions.flatMap((r) => ((o.sets[r.set] ?? this.P).infillDensity < 60 ? r.islands.flatMap((s) => s.sparse) : []));
    this.hollowCache.set(k, { i, area });
    return area;
  }
  private supportBelow(k: number, i: number): Paths {
    const s = this.inp.supports[k][i - 1 - gapLayers(this.inp.grid, i, this.P.supportZGap)];
    return s ? s.base.concat(s.iface) : [];
  }

  /* ---------------------------------------------------------------- */
  /* Support, tower, loops                                              */
  /* ---------------------------------------------------------------- */

  /** Lazily yield islands so that each one is the closest to wherever the last one ended. */
  private *nearestFirst(list: ExPoly[]): Generator<ExPoly> {
    if (list.length > 60) { // many small islands: go by their centres
      const b = list.map((e) => boxOf([e.outer])), grid = new Nearest(b.map((q) => (q.x0 + q.x1) / 2), b.map((q) => (q.y0 + q.y1) / 2));
      for (let k = 0; k < list.length; k++) { const i = grid.find(this.pos.x, this.pos.y); grid.remove(i); yield list[i]; }
      return;
    }
    const todo = list.map((e) => ({ e, b: boxOf([e.outer]) }));
    while (todo.length) {
      let bi = 0, bd = Infinity;
      todo.forEach(({ b }, i) => {
        const d = Math.hypot(Math.max(b.x0 - this.pos.x, 0, this.pos.x - b.x1), Math.max(b.y0 - this.pos.y, 0, this.pos.y - b.y1));
        if (d < bd) { bd = d; bi = i; }
      });
      yield todo.splice(bi, 1)[0].e;
    }
  }

  private support(s: SupportLayer, i: number): void {
    const { P } = this;
    const first = i === 0, w = U(first ? P.firstLayerWidth : P.supportWidth);
    const st: Style = { feat: Feat.Support, speed: first ? P.speedFirst : P.speedSupport, accel: first ? P.accelFirst : P.accelPrint, flow: 1, slow: true };
    const origin = { x: U(this.M.bedX / 2), y: U(this.M.bedY / 2) };
    for (const ex of this.nearestFirst(toExPolys(s.base))) {
      const A = flat(ex);
      if (first) {
        const f = solidFill(offset(A, -w / 2), { angle: 0, width: w, monotonic: false, from: this.pos });
        if (f.paths.length) { this.paths(f.paths, f.width, st, null); continue; }
      }
      if (P.supportType === 'tree') {
        // Hollow branches: one wall, plus light bracing once a trunk is wide enough to wobble.
        const ring = offset(A, -w / 2);
        if (!ring.length) continue;
        for (const l of ring) { const r = rotateTo(l, undefined, closest(l, this.pos)); this.wall(r.pts, w, st, null, null, false); }
        const core = offset(A, -w * 1.45);
        if (core.length) this.paths(orderPaths(sparseFill(core, { pattern: 'grid', density: P.supportDensity / 200, width: w, angle: rad(45), layer: i, z: 0, origin, maxLink: U(6) }), this.pos), w, st, null);
      } else {
        const paths = sparseFill(offset(A, -w / 2), { pattern: 'grid', density: Math.max(0.02, P.supportDensity / 100), width: w, angle: 0, layer: i, z: 0, origin, maxLink: U(8) });
        this.paths(orderPaths(paths, this.pos), w, st, null);
      }
    }
  }

  private iface(s: SupportLayer, i: number): void {
    const { P } = this;
    const first = i === 0, w = U(first ? P.firstLayerWidth : P.supportWidth), d = Math.min(1, P.supportInterfaceDensity / 100);
    const st: Style = { feat: Feat.Interface, speed: first ? P.speedFirst : P.speedInterface, accel: first ? P.accelFirst : P.accelPrint, flow: 1, slow: true };
    for (const ex of this.nearestFirst(toExPolys(s.iface))) {
      const A = offset(flat(ex), -w / 2), angle = i & 1 ? Math.PI / 2 : 0;
      if (d > 0.95 || first) { const f = solidFill(A, { angle, width: w, monotonic: false, from: this.pos }); this.paths(f.paths, f.width, st, null); }
      else this.paths(orderPaths(sparseFill(A, { pattern: 'rectilinear', density: d, width: w, angle: 0, layer: i, z: 0, origin: { x: 0, y: 0 }, maxLink: U(2) }), this.pos), w, st, null);
    }
  }

  private loops(ls: Paths, feat: Feat, w: number, speed: number): void {
    const st: Style = { feat, speed, accel: this.i ? this.P.accelPrint : this.P.accelFirst, flow: 1, slow: false };
    for (const l of ls) { const r = rotateTo(l, undefined, closest(l, this.pos)); this.wall(r.pts, w, st, null, null, false); }
  }

  /** Purge strip for one tool change, just deep enough for the volume this pair of colours needs. */
  private towerPrime(t: Tower, slot: number): void {
    const { P } = this;
    const w = U(P.lineWidth), rows = this.purges[this.i] ?? [], y0 = t.y + w + rows.slice(0, slot).reduce((a, b) => a + b, 0) * w, deep = (rows[slot] ?? 2) * w;
    const st: Style = { feat: Feat.Prime, speed: this.i ? P.speedInner * 0.5 : P.speedFirst, accel: this.i ? P.accelPrint : P.accelFirst, flow: 1, slow: false };
    const f = solidFill([rectPath(t.x + w * 1.5, y0 + w / 2, t.x + t.w - w * 1.5, y0 + deep - w / 2)], { angle: 0, width: w, monotonic: false, from: this.pos });
    this.paths(f.paths, f.width, st, null);
  }
  /** Tower walls plus sparse filling for strips without a purge on this layer. */
  private towerShell(t: Tower): void {
    const { P } = this;
    const first = this.i === 0, w = U(P.lineWidth);
    const st: Style = { feat: Feat.Prime, speed: first ? P.speedFirst : P.speedInner * 0.5, accel: first ? P.accelFirst : P.accelPrint, flow: 1, slow: false };
    const box = [rectPath(t.x, t.y, t.x + t.w, t.y + t.d)];
    if (first) this.loops(Array.from({ length: 6 }, (_, k) => offset(box, w * (5.5 - k), 'round')).flat(), Feat.Prime, w, P.speedFirst);
    this.loops(offset(box, -w / 2), Feat.Prime, w, st.speed);
    const used = (this.purges[this.i] ?? []).reduce((a, b) => a + b, 0) * w, y0 = t.y + w + used, y1 = t.y + t.d - w;
    if (y1 - y0 > w * 1.5) {
      const area = [rectPath(t.x + w * 1.5, y0 + w / 2, t.x + t.w - w * 1.5, y1 - w / 2)];
      this.paths(orderPaths(sparseFill(area, { pattern: 'grid', density: first ? 0.6 : 0.2, width: w, angle: Math.PI / 4, layer: this.i, z: 0, origin: { x: t.x, y: t.y }, maxLink: U(20) }), this.pos), w, st, null);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Paths → moves                                                      */
  /* ---------------------------------------------------------------- */

  private paths(ps: Path[], w: number, st: Style, comb: Comb | null): void { for (const p of ps) this.open(p, w, st, comb); }

  private open(p: Path, w: number | number[], st: Style, comb: Comb | null): void {
    if (p.length < 2) return;
    this.goTo(p[0], comb);
    this.begin(st.feat, typeof w === 'number' ? w : w[0]);
    for (let i = 1; i < p.length; i++) this.bead(p[i], typeof w === 'number' ? w : (w[i - 1] + w[i]) / 2, st, 0);
    this.trail = p.slice().reverse();
  }

  /** Closed loop starting at pts[0]. Parts hanging over the layer below are slowed and cooled. */
  private wall(pts: Path, w: number | number[], st: Style, comb: Comb | null, below: EdgeIndex | null, seam: boolean): void {
    if (pts.length < 2) return;
    this.goTo(pts[0], comb);
    if (seam) this.text(`;SEAM`);
    this.begin(st.feat, typeof w === 'number' ? w : w[0]);
    const n = pts.length;
    const W = (i: number): number => (typeof w === 'number' ? w : (w[i] + w[(i + 1) % n]) / 2);
    // Stop a touch early: the bead's own width closes the gap without leaving a blob.
    const gap = (typeof w === 'number' ? w : w[0]) * 0.1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      let b = pts[(i + 1) % n];
      if (i === n - 1) {
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        if (l > gap * 2) b = { x: Math.round(b.x - ((b.x - a.x) / l) * gap), y: Math.round(b.y - ((b.y - a.y) / l) * gap) };
      }
      if (!below) { this.bead(b, W(i), st, 0); continue; }
      this.along(a, b, W(i), st, below);
    }
    // Wipe forward over the loop's own beginning.
    this.trail = [this.pos, ...pts.slice(1), pts[0]];
  }

  /**
   * One straight stretch of wall, cut where the layer below ends under it. A bead that hangs over
   * by up to a quarter of its width holds as well as any other. Beyond that it is slowed down step
   * by step, to the overhang speed at half its width and less where nothing is below at all.
   */
  private along(a: Pt, b: Pt, w: number, st: Style, below: EdgeIndex): void {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy), reach = w * 0.25;
    /** 0: at most a quarter hangs over … 4: nothing below */
    const level = (t: number): number => {
      const x = a.x + dx * t, y = a.y + dy * t, far = below.nearest(x, y, w * 0.5), out = !below.contains(x, y);
      if (!far) return out ? 4 : 0;
      const hang = 0.5 + (out ? far.d : -far.d) / w;
      return hang <= 0.25 ? 0 : hang <= 0.37 ? 1 : hang <= 0.5 ? 2 : hang <= 0.85 ? 3 : 4;
    };
    const step = (t: number, l: number): void => {
      const o = Math.min(st.speed, this.P.speedOverhang), s: Style = !l ? st : l < 3 ? { ...st, speed: st.speed * (o / st.speed) ** (l === 1 ? 0.35 : 0.75) } : { ...st, feat: Feat.Overhang, speed: l === 3 ? o : o * 0.7, slow: false };
      this.begin(s.feat, w);
      this.bead(t === 1 ? b : { x: Math.round(a.x + dx * t), y: Math.round(a.y + dy * t) }, w, s, 0);
    };
    if (len < U(1)) { step(1, level(0.5)); return; }
    const mid = below.nearest(a.x + dx / 2, a.y + dy / 2, len / 2 + reach);
    if (!mid) { step(1, below.contains(a.x + dx / 2, a.y + dy / 2) ? 0 : 4); return; }
    const n = Math.ceil(len / U(1)), cuts = [...below.crossings(a.x, a.y, b.x, b.y).map((h) => h.t), ...Array.from({ length: n }, (_, k) => (k + 1) / n)].sort((p, q) => p - q);
    let t0 = 0, done = 0, was = -1;
    for (const t1 of cuts) {
      if ((t1 - t0) * len < U(0.05) && t1 < 1) continue;
      const l = level((t0 + t1) / 2);
      if (was >= 0 && l !== was) { step(t0, was); done = t0; }
      was = l; t0 = t1;
    }
    if (done < 1) step(1, Math.max(0, was));
  }

  /** How long the ramps of a scarf seam may be on this loop; 0 = a plain seam. */
  private rampOf(pts: Path): number {
    const { P } = this;
    if (P.scarf === 'off' || (P.scarf === 'smooth' && Math.abs(turn(pts, 0)) > 0.5)) return 0;
    const all = pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + Math.hypot(q.x - p.x, q.y - p.y); }, 0), len = Math.min(U(P.scarfLength), all * 0.45);
    return len > U(2) ? len : 0;
  }
  /**
   * Scarf seam: the wall begins as a wedge that climbs from the layer below to full height, and
   * ends by running over that wedge while it fades out. So there is no spot where a bead stops.
   */
  private scarf(pts: Path, w: number | number[], st: Style, comb: Comb | null, below: EdgeIndex | null, len: number): void {
    const n = pts.length, parts = Math.max(4, Math.min(24, Math.round(len / U(1)))), ws = (i: number): number => (typeof w === 'number' ? w : w[i % n]);
    // the ramp, cut into short pieces
    const ramp: { p: Pt; w: number; s: number }[] = [{ p: pts[0], w: ws(0), s: 0 }], rest: { p: Pt; w: number }[] = [];
    let at = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y), on = (t: number): Pt => ({ x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) });
      if (at < len && l > 0) {
        const end = Math.min(len, at + l), k = Math.max(1, Math.ceil(((end - at) / len) * parts));
        for (let q = 1; q <= k; q++) { const d = at + ((end - at) * q) / k, t = (d - at) / l; ramp.push({ p: t > 0.9999 ? b : on(t), w: ws(i) + (ws(i + 1) - ws(i)) * t, s: d / len }); }
        if (end < at + l - 1) rest.push({ p: b, w: ws(i + 1) });
      } else rest.push({ p: b, w: ws(i + 1) });
      at += l;
    }
    this.goTo(pts[0], comb);
    this.text(';SEAM');
    const low = 0.15, z1 = this.zTop, z0 = z1 - this.h;
    this.moveZ(z0 + this.h * low);
    this.begin(st.feat, ws(0));
    for (let i = 1; i < ramp.length; i++) { const s = low + (1 - low) * ramp[i].s, m = low + ((1 - low) * (ramp[i].s + ramp[i - 1].s)) / 2; this.z = z0 + this.h * s; this.bead(ramp[i].p, (ramp[i].w + ramp[i - 1].w) / 2, { ...st, flow: st.flow * m }, 0); }
    this.z = z1;
    let prev = ramp[ramp.length - 1].w;
    for (const r of rest) {
      const W = (prev + r.w) / 2;
      if (below) this.along(this.pos, r.p, W, st, below); else { this.begin(st.feat, W); this.bead(r.p, W, st, 0); }
      prev = r.w;
    }
    this.begin(st.feat, ws(0));
    for (let i = 1; i < ramp.length; i++) this.bead(ramp[i].p, (ramp[i].w + ramp[i - 1].w) / 2, { ...st, flow: st.flow * (1 - low) * (1 - (ramp[i].s + ramp[i - 1].s) / 2) }, 0);
    this.trail = [this.pos, ...ramp.slice().reverse().map((r) => r.p)];
  }

  /** Announce a feature change (comment tags let any G-code viewer colour the file). */
  private begin(feat: Feat, w: number): void {
    if (feat !== this.feat) {
      this.feat = feat;
      this.text(`;TYPE:${FEATURES[feat].gcode}`);
      const cool = feat === Feat.Bridge || feat === Feat.Overhang;
      this.buf.push(K.Fan, 0, 0, 0, cool ? 1 : 0, this.tool, 0);
    }
    const label = (w / SCALE).toFixed(2);
    if (label !== this.width) { this.width = label; this.text(`;LINE_WIDTH:${label}`); }
  }

  /** Extrude a straight bead from the current position to p. */
  private bead(p: Pt, w: number, st: Style, _: number): void {
    const len = Math.hypot(p.x - this.pos.x, p.y - this.pos.y) / SCALE;
    if (len < 0.012) return; // finer than the outline itself: part of the next move
    const f = this.F[this.tool], wmm = w / SCALE;
    const flow = (st.flow * f.flow * this.P.flowRatio) / 100;
    const e = extrusionLength(len, wmm, this.h, f.diameter) * flow;
    // Volumetric ceiling: speed · width · height may not exceed what the hotend can melt.
    const vmax = (this.M.hotendFlow ? Math.min(f.maxFlow, this.M.hotendFlow) : f.maxFlow) / Math.max(1e-6, wmm * this.h * flow);
    this.buf.push(K.Print, p.x, p.y, this.z, e, Math.min(st.speed, vmax, this.M.maxSpeed), st.accel, st.slow ? 1 : 0);
    this.pos = p;
  }

  private text(s: string): void { this.buf.push(K.Text, 0, 0, 0, 0, 0, 0, 0, s); }

  /* ---------------------------------------------------------------- */
  /* Travel                                                             */
  /* ---------------------------------------------------------------- */

  private goTo(p: Pt, comb: Comb | null): void {
    const { P, M, buf } = this;
    const here = this.pos, dist = Math.hypot(p.x - here.x, p.y - here.y) / SCALE;
    if (this.known && !this.layerPending && dist < 0.02) { if (dist > 0) { this.pos = p; buf.push(K.Travel, p.x, p.y, this.z, 0, P.speedTravel, P.accelTravel); } this.unretract(); return; }
    let route: Path | null = null;
    if (this.known && comb && !this.layerPending) route = comb.route(here, p, U(P.maxDetour));
    let retract: boolean, hop: boolean;
    if (route) {
      let len = 0;
      for (let i = 1; i < route.length; i++) len += Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y);
      retract = len / SCALE > P.combNoRetract; hop = false;
    } else {
      route = [here, p];
      const crosses = !this.known || this.solidIdx.blocked(here.x, here.y, p.x, p.y);
      retract = this.layerPending || !this.known || (dist > M.retractMinTravel && (crosses || dist > 8));
      hop = retract && (crosses || this.layerPending);
    }
    const accel = this.i === 0 ? Math.min(P.accelTravel, P.accelFirst * 2) : P.accelTravel;
    const speed = Math.min(P.speedTravel, M.maxSpeed);
    if (retract) this.retract(M.retractLength, true);
    const lift = this.zTop + (hop ? M.zHop : 0);
    if (Math.abs(lift - this.z) > 1e-6 || !this.known) this.moveZ(lift);
    for (let i = 1; i < route.length; i++) buf.push(K.Travel, route[i].x, route[i].y, this.z, 0, speed, accel);
    this.pos = p;
    if (Math.abs(this.zTop - this.z) > 1e-6) this.moveZ(this.zTop);
    this.known = true; this.layerPending = false;
    this.unretract();
    this.trail = [];
  }

  private moveZ(z: number): void {
    this.z = z;
    this.buf.push(K.Z, this.pos.x, this.pos.y, z, 0, Math.min(this.P.speedTravelZ, this.M.maxSpeedZ), this.M.maxAccelZ);
  }

  /**
   * Pull filament back. With wipe enabled the nozzle keeps moving along the bead it has just
   * printed while the second part of the retraction happens, dragging any ooze over plastic
   * that is already there.
   */
  private retract(target: number, wipe: boolean): void {
    const { M, buf } = this;
    const need = target - this.retracted;
    if (need <= 1e-6) return;
    const trail = this.trail;
    const doWipe = wipe && this.known && M.wipeDistance > 0 && trail.length > 1;
    const still = doWipe ? (need * Math.min(100, Math.max(0, M.retractBeforeWipe))) / 100 : need;
    if (still > 1e-6) buf.push(K.E, this.pos.x, this.pos.y, this.z, -still, M.retractSpeed, 0);
    let done = still;
    if (doWipe) {
      let left = U(M.wipeDistance);
      const seg: { p: Pt; l: number }[] = [];
      let u = this.pos, total = 0;
      for (const v of trail) {
        const l = Math.hypot(v.x - u.x, v.y - u.y);
        if (l < 1) continue;
        if (l >= left) { seg.push({ p: { x: Math.round(u.x + ((v.x - u.x) * left) / l), y: Math.round(u.y + ((v.y - u.y) * left) / l) }, l: left }); total += left; break; }
        seg.push({ p: v, l }); total += l; left -= l; u = v;
      }
      const speed = Math.min(this.P.speedTravel * 0.8, M.maxSpeed);
      for (const s of seg) { const e = ((need - still) * s.l) / total; buf.push(K.Wipe, s.p.x, s.p.y, this.z, -e, speed, this.P.accelTravel); done += e; this.pos = s.p; }
      if (need - done > 1e-6) buf.push(K.E, this.pos.x, this.pos.y, this.z, -(need - done), M.retractSpeed, 0);
    }
    this.retracted = target;
  }
  private unretract(): void {
    if (this.retracted <= 1e-6) return;
    this.buf.push(K.E, this.pos.x, this.pos.y, this.z, this.retracted, this.M.unretractSpeed, 0);
    this.retracted = 0;
  }

  /* ---------------------------------------------------------------- */
  /* Tool change                                                        */
  /* ---------------------------------------------------------------- */

  private changeTool(t: number): void {
    const { M, F } = this;
    const prev = this.tool;
    this.retract(M.toolRetract, true);
    if (this.layerPending || this.z < this.zTop) this.z = this.zTop;
    this.moveZ(this.zTop + Math.max(M.zHop, 0.2));
    this.text(`; filament change T${prev} -> T${t} (${F[t].name})`);
    this.tool = t;
    this.text(expand(M.toolGcode, this.vars({ prev_tool: prev })));
    // Filaments differ in temperature (PETG on PLA, for example). Wait for it here unless the macro already does.
    if (!/M10[49]|\{temp/.test(M.toolGcode)) this.text(`M109 S${this.vars().temp}`);
    if (M.flavor === 'klipper' && F[t].pressureAdvance > 0) this.text(`SET_PRESSURE_ADVANCE ADVANCE=${F[t].pressureAdvance}`);
    if (M.flavor === 'marlin' && F[t].pressureAdvance > 0) this.text(`M900 K${F[t].pressureAdvance}`);
    this.buf.push(K.Wait, 0, 0, 0, 0, M.toolChangeTime, 0, 0, null);
    this.known = false; // the macro may have moved the head anywhere
    this.feat = -1;
    this.trail = [];
  }

  private vars(extra: Record<string, string | number> = {}): Record<string, string | number> {
    const { M, F, P, inp } = this;
    const f = F[this.tool];
    return {
      temp: this.i === 0 ? f.tempFirst : f.temp, temp_first: f.tempFirst, bed: f.bed, bed_first: f.bedFirst, chamber: f.chamber, material: f.material,
      tool: this.tool, prev_tool: this.tool, layer: this.i + 1, layers: this.n, z: this.zTop, max_z: inp.grid.top[this.n - 1] ?? 0,
      bed_x: M.bedX, bed_y: M.bedY, bed_z: M.bedZ, travel_f: Math.round(P.speedTravel * 60), nozzle: M.nozzle, layer_height: P.layerHeight, ...this.area, ...extra,
    };
  }
  private area: Record<string, number> = { min_x: 0, min_y: 0, max_x: 0, max_y: 0 };

  /* ---------------------------------------------------------------- */
  /* Cooling + text output                                              */
  /* ---------------------------------------------------------------- */

  /** Seconds this layer takes if slowable moves run at `factor` of their speed (never below `floor`). */
  private timeOf(b: LayerBuf, factor: number, floor: number, from: Pt, z0: number): number {
    const m = new MotionModel(limitsOf(this.M));
    let { x, y } = from, z = z0;
    for (let i = 0; i < b.k.length; i++) {
      switch (b.k[i]) {
        case K.Travel: case K.Print: case K.Wipe: {
          const v = b.slow[i] ? Math.max(Math.min(floor, b.v[i]), b.v[i] * factor) : b.v[i];
          m.move(i, (b.x[i] - x) / SCALE, (b.y[i] - y) / SCALE, b.k[i] === K.Print ? b.z[i] - z : 0, b.e[i], v, Math.min(b.a[i], this.M.maxAccel));
          x = b.x[i]; y = b.y[i]; if (b.k[i] === K.Print) z = b.z[i];
          break;
        }
        case K.Z: m.move(i, 0, 0, b.z[i] - z, 0, b.v[i], b.a[i]); z = b.z[i]; break;
        case K.E: m.move(i, 0, 0, 0, b.e[i], b.v[i], 0); break;
        case K.Wait: m.wait(b.v[i]); break;
        default:
      }
    }
    m.flush();
    return m.time;
  }

  private from: Pt = { x: 0, y: 0 };
  private fromZ = 0;
  /** filaments this layer prints with, and the one in the nozzle when it starts */
  private layerTools: number[] = [0];
  private loaded = 0;

  private commit(): void {
    const { buf: b, M, P, i } = this;
    const mix = this.layerTools.map((t) => this.F[t]), f = this.F[this.loaded];
    const minTime = Math.max(...mix.map((q) => q.minLayerTime)), minSpeed = Math.min(...mix.map((q) => q.minSpeed));
    // --- minimum layer time: slow the printing moves until the layer has had time to set
    let time = this.timeOf(b, 1, minSpeed, this.from, this.fromZ), factor = 1;
    if (i > 0 && time < minTime) {
      let lo = 0.02, hi = 1;
      for (let q = 0; q < 8; q++) { const m = (lo + hi) / 2; if (this.timeOf(b, m, minSpeed, this.from, this.fromZ) < minTime) hi = m; else lo = m; }
      factor = lo;
      time = this.timeOf(b, factor, minSpeed, this.from, this.fromZ);
    }
    // --- fan: the quicker the layer, the more air it needs. Linear ramp between the two times.
    const fanFor = (g: Filament, cool: boolean): number => {
      if (i < g.fanOffLayers) return 0;
      const k = (time - g.fanFullBelow) / Math.max(0.01, g.fanMinAbove - g.fanFullBelow);
      let v = g.fanMax + (g.fanMin - g.fanMax) * Math.max(0, Math.min(1, k));
      if (i === g.fanOffLayers && g.fanOffLayers > 0) v *= 0.6; // ease in
      return cool ? Math.max(v, g.fanBridge) : v;
    };

    const o: string[] = [];
    o.push(`;LAYER_CHANGE\n;Z:${num(this.zTop, 3)}\n;HEIGHT:${num(this.h, 3)}`);
    if (P.progress) {
      this.out.push(o.join('\n') + '\n'); o.length = 0;
      this.marks.push({ chunk: this.out.length, at: this.total });
      this.out.push('');
      if (M.flavor === 'klipper' && !M.plain) o.push(`SET_PRINT_STATS_INFO CURRENT_LAYER=${i + 1}`);
    }
    if (!P.relativeE) { o.push('G92 E0'); this.eAbs = 0; this.eErr = 0; }
    if (i === 1) {
      if (f.temp !== f.tempFirst) o.push(`M104 S${f.temp} ; nozzle to normal temperature`);
      if (f.bed !== f.bedFirst) o.push(`M140 S${f.bed} ; bed to normal temperature`);
    }
    if (M.layerGcode.trim()) o.push(expand(M.layerGcode, this.vars()));

    let lx = NaN, ly = NaN, lz = this.fromZ, atX = NaN, atY = NaN, oldX = '', oldY = '';
    const X = coord;
    const E = (e: number): string => {
      if (!P.relativeE) { this.eAbs += e; return num(this.eAbs, 5); }
      // Carry the rounding remainder forward so thousands of tiny moves never drift.
      const want = e + this.eErr, r = Math.round(want * 1e5) / 1e5;
      this.eErr = want - r;
      return num(r, 5);
    };
    const feed = (v: number): string => { const F = Math.max(1, Math.round(v * 60)); if (F === this.lastF) return ''; this.lastF = F; return ` F${F}`; };
    const accel = (a: number, travel: boolean): void => {
      const A = Math.round(Math.min(a, M.maxAccel));
      if (M.flavor === 'klipper') { if (A !== this.lastA) { this.lastA = A; o.push(`SET_VELOCITY_LIMIT ACCEL=${A}`); } } else if (!travel && A !== this.lastA) { this.lastA = A; o.push(`M204 P${A}`); }
    };
    const xy = (x: number, y: number): string => {
      if (lx !== atX) { atX = lx; oldX = X(lx); }
      if (ly !== atY) { atY = ly; oldY = X(ly); }
      const sx = X(x), sy = X(y);
      const s = (sx !== oldX || Number.isNaN(lx) ? ` X${sx}` : '') + (sy !== oldY || Number.isNaN(ly) ? ` Y${sy}` : '');
      lx = atX = x; ly = atY = y; oldX = sx; oldY = sy;
      return s;
    };
    if (!Number.isNaN(this.from.x)) { lx = this.from.x; ly = this.from.y; }
    if (!this.posValid) { lx = NaN; ly = NaN; }
    for (let q = 0; q < b.k.length; q++) {
      switch (b.k[q]) {
        case K.Travel: { accel(b.a[q], true); const s = xy(b.x[q], b.y[q]); if (s) o.push(`G0${s}${feed(b.v[q])}`); break; }
        case K.Print: {
          accel(b.a[q], false);
          const v = b.slow[q] ? Math.max(Math.min(minSpeed, b.v[q]), b.v[q] * factor) : b.v[q];
          const s = xy(b.x[q], b.y[q]), up = Math.abs(b.z[q] - lz) > 1e-6 ? ` Z${num(b.z[q], 4)}` : '';
          lz = b.z[q];
          if (s) o.push(`G1${s}${up} E${E(b.e[q])}${feed(v)}`); else this.eErr += b.e[q];
          break;
        }
        case K.Wipe: { const s = xy(b.x[q], b.y[q]); if (s) o.push(`G1${s} E${E(b.e[q])}${feed(b.v[q])}`); else o.push(`G1 E${E(b.e[q])}`); break; }
        case K.E: o.push(`G1 E${E(b.e[q])}${feed(b.v[q])}`); break;
        case K.Z: lz = b.z[q]; o.push(`G1 Z${num(b.z[q], 3)}${feed(b.v[q])}`); break;
        case K.Fan: {
          const s = Math.round(fanFor(this.F[b.v[q]], b.e[q] === 1) * 2.55);
          if (s !== this.lastFan) { this.lastFan = s; o.push(s > 0 ? `M106 S${s}` : 'M107'); }
          break;
        }
        case K.Text: o.push(b.txt[q]!); break;
        case K.Wait: lx = NaN; ly = NaN; this.lastF = -1; this.lastA = -1; this.lastFan = -1; this.eAbs = 0; this.eErr = 0; if (!P.relativeE) o.push('M82'); else o.push('M83'); o.push('G90'); break;
      }
    }
    this.out.push(o.join('\n') + '\n');
    this.total += time;
    this.from = this.pos; this.fromZ = this.z; this.posValid = true;
  }
  private posValid = false;

  /* ---------------------------------------------------------------- */
  /* Header / footer                                                    */
  /* ---------------------------------------------------------------- */

  private header(foot: Paths, plan: { order: number[][]; changes: number }): void {
    const { P, M, F, inp } = this;
    if (foot.length) { const b = boxOf(foot); this.area = { min_x: b.x0 / SCALE, min_y: b.y0 / SCALE, max_x: b.x1 / SCALE, max_y: b.y1 / SCALE }; }
    const used = [...new Set(plan.order.flat())].sort((a, b) => a - b);
    const o: string[] = [`; generated by ApexSlice ${VERSION} on ${inp.stamp}`, `; printer: ${oneLine(M.name)}`, `; process: ${oneLine(P.name)}`,
      `; filament: ${used.map((t) => `T${t} ${oneLine(F[t].name)}`).join(' | ')}`, `; total layers count = ${this.n}`, `; flavor: ${M.flavor}`, ''];
    if (P.thumbnails) for (const t of inp.thumbnails ?? []) {
      o.push(';', `; thumbnail begin ${t.w}x${t.h} ${t.png.length}`);
      for (let i = 0; i < t.png.length; i += 78) o.push(`; ${t.png.slice(i, i + 78)}`);
      o.push('; thumbnail end', ';', '');
    }
    if (P.objectLabels && M.flavor === 'klipper' && !M.plain) inp.objects.forEach((ob, k) => {
      const pts = ob.layers.flatMap((l) => l.outline).flat();
      if (pts.length < 3) return;
      const hull = simplifyClosed(convexHull(pts), U(0.2)), b = boxOf([hull]);
      o.push(`EXCLUDE_OBJECT_DEFINE NAME=${objectName(ob, k)} CENTER=${num((b.x0 + b.x1) / 2 / SCALE, 3)},${num((b.y0 + b.y1) / 2 / SCALE, 3)} POLYGON=[${hull.map((q) => `[${num(q.x / SCALE, 3)},${num(q.y / SCALE, 3)}]`).join(',')}]`);
    });
    o.push(';TYPE:Custom');
    if (M.flavor === 'klipper' && !M.plain && P.progress) o.push(`SET_PRINT_STATS_INFO TOTAL_LAYER=${this.n}`);
    this.zTop = inp.grid.top[0] ?? 0;
    o.push(expand(M.startGcode, this.vars()));
    // Multi-filament machines: select the first filament unless the start G-code already uses {tool}.
    if (M.slots > 1 && !M.startGcode.includes('{tool}')) o.push(`T${this.tool}`);
    const f = F[this.tool];
    o.push('G90 ; absolute XYZ', 'G21 ; millimetres', P.relativeE ? 'M83 ; relative extrusion' : 'M82 ; absolute extrusion', 'G92 E0');
    if (M.flavor === 'klipper') {
      o.push(`SET_VELOCITY_LIMIT VELOCITY=${M.maxSpeed} ACCEL=${Math.min(M.maxAccel, P.accelFirst)} SQUARE_CORNER_VELOCITY=${M.cornerVelocity}`);
      if (f.pressureAdvance > 0) o.push(`SET_PRESSURE_ADVANCE ADVANCE=${f.pressureAdvance}`);
    } else {
      o.push(`M203 X${M.maxSpeed} Y${M.maxSpeed} Z${M.maxSpeedZ} E${M.maxSpeedE}`, `M201 X${M.maxAccel} Y${M.maxAccel} Z${M.maxAccelZ} E${M.maxAccelE}`,
        `M204 P${Math.min(M.maxAccel, P.accelFirst)} T${Math.min(M.maxAccel, P.accelTravel)} R${M.maxAccelE}`, `M205 X${M.cornerVelocity} Y${M.cornerVelocity}`);
      if (f.pressureAdvance > 0) o.push(`M900 K${f.pressureAdvance}`);
    }
    o.push('M107');
    this.lastFan = 0;
    this.out.push(o.join('\n') + '\n');
  }

  private footer(): void {
    const { M, P, F, inp } = this;
    this.buf = new LayerBuf();
    this.i = Math.max(0, this.n - 1);
    const o: string[] = [';TYPE:Custom', `G1 E${P.relativeE ? num(-M.retractLength, 5) : num(this.eAbs - M.retractLength, 5)} F${Math.round(M.retractSpeed * 60)}`,
      `G1 Z${num(Math.min(M.bedZ, (inp.grid.top[this.n - 1] ?? 0) + Math.max(1, M.zHop)), 3)} F${Math.round(Math.min(P.speedTravelZ, M.maxSpeedZ) * 60)}`, 'M107'];
    o.push(expand(M.endGcode, this.vars()));
    if (P.progress) o.push('M73 P100 R0');
    // Settings travel with the file, so a print can always be traced back to its profile.
    o.push('', '; --- settings ---');
    for (const [k, v] of Object.entries(P)) o.push(`; ${k} = ${oneLine(String(v))}`);
    o.push(`; nozzle_diameter = ${M.nozzle}`, `; filament_diameter = ${F[0].diameter}`, `; filament_type = ${inp.filaments.map((q) => oneLine(q.material)).join(';')}`, '');
    this.out.push(o.join('\n') + '\n');
  }
}

/** Names come from profile files; a line break in one must not turn the rest into a command. */
const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ');
const rad = (d: number): number => (d * Math.PI) / 180;
export const limitsOf = (m: Printer): ConstructorParameters<typeof MotionModel>[0] => ({
  speed: m.maxSpeed, speedZ: m.maxSpeedZ, accelZ: m.maxAccelZ, corner: m.cornerVelocity, cruiseRatio: m.flavor === 'klipper' ? m.minCruiseRatio : 0, speedE: m.maxSpeedE, accelE: m.maxAccelE,
});
/** Fixed-point without trailing zeros; G-code never contains exponents this way. */
/** num(u / SCALE, 3), quicker: this is called for every corner in the file. */
export function coord(u: number): string {
  const t = u / 10, r = Math.round(t);
  // Halves are rounded the way toFixed() sees them, and that depends on the last binary digit.
  if (!(Math.abs(t) < 1e9) || Math.abs(Math.abs(t - Math.trunc(t)) - 0.5) < 1e-3) return num(u / SCALE, 3);
  if (r === 0) return '0';
  const a = r < 0 ? -r : r, q = Math.floor(a / 1000), f = a - q * 1000, sign = r < 0 ? '-' : '';
  if (f === 0) return sign + q;
  return sign + q + (f < 10 ? '.00' : f < 100 ? '.0' : '.') + (f % 100 === 0 ? f / 100 : f % 10 === 0 ? f / 10 : f);
}
export function num(v: number, d: number): string {
  const s = v.toFixed(d);
  if (d === 0) return s;
  let e = s.length;
  while (s.charCodeAt(e - 1) === 48) e--;
  if (s.charCodeAt(e - 1) === 46) e--;
  const r = s.slice(0, e);
  return r === '-0' ? '0' : r;
}
export function objectName(o: { name: string }, k: number): string {
  return `${o.name.replace(/\.[a-z0-9]+$/i, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'part'}_id_${k}`;
}
