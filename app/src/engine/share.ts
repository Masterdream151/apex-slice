/**
 * share.ts: the parts of slicing that several threads can do side by side.
 *
 * Laying walls, splitting the inside into skins and filling, and drawing the sparse filling look
 * at one layer at a time. They are cut into chunks here; whoever is free takes the next one.
 * Results are put back by number, so the file comes out the same however many threads helped.
 */
import { Reader, Writer } from './codec';
import type { ExPoly } from './geom';
import { Skin, SkinAround, SkinInput, skinOfIsland } from './regions';
import type { Process } from './settings';
import { buildWalls, WallParams, WallSet } from './walls';

export type Chunk =
  | { kind: 'walls'; n: number; data: Float64Array }
  | { kind: 'skins'; n: number; data: Float64Array; sets: Process[]; plate: Process; bed: [number, number] };
/** A round of work: `weigh` guesses how long each item takes, so chunks come out even. */
export interface Round<T, R> { items: T[]; weigh: (t: T) => number; pack: (l: T[]) => Chunk; unpack: (d: Float64Array, l: T[], r: R[]) => void; most: number }
export type AnyRound = Round<unknown, unknown>;

/* ---- walls ---- */
export interface WallJob { poly: ExPoly; params: WallParams }
const size = (p: ExPoly): number => p.holes.reduce((a, h) => a + h.length, p.outer.length) + 20;
export const wallRound = (items: WallJob[]): Round<WallJob, WallSet> => ({
  items, most: 24, weigh: (j) => size(j.poly),
  pack: (l) => { const w = new Writer(); for (const { poly: q, params: p } of l) { w.path(q.outer); w.paths(q.holes); for (const v of [p.count, p.wOuter, p.wInner, +p.arachne, p.minFeature, p.minBead, p.minGap]) w.num(v); } return { kind: 'walls', n: l.length, data: w.done() }; },
  unpack: (d, l, r) => { const q = new Reader(d); for (let i = 0; i < l.length; i++) r.push(q.walls()); },
});

/* ---- skins and sparse filling ---- */
export const skinRound = (items: SkinInput[], sets: Process[], plate: Process, bed: [number, number]): Round<SkinInput, Skin> => ({
  items, most: 24, weigh: (s) => s.inner.reduce((a, p) => a + p.length, 40),
  pack: (l) => {
    const w = new Writer();
    for (const s of l) { w.num(s.i); w.num(s.set); w.num(s.z); w.paths(s.inner); const a = s.around; w.num(+!!a.above); if (a.above) w.paths(a.above); w.num(+!!a.below); if (a.below) w.paths(a.below); w.paths(a.next); w.paths(a.prev); }
    return { kind: 'skins', n: l.length, data: w.done(), sets, plate, bed };
  },
  unpack: (d, l, r) => {
    const q = new Reader(d);
    for (let i = 0; i < l.length; i++) { const k = { top: q.paths(), bottom: q.paths(), bridge: q.paths(), solid: q.paths(), sparse: q.paths(), narrow: q.beads() } as Skin; if (q.num()) k.fill = Float64Array.from(q.nums()); r.push(k); }
  },
});

/** Do one chunk. Runs in any thread. */
export function work(c: Chunk): Float64Array {
  const r = new Reader(c.data), w = new Writer();
  if (c.kind === 'walls') for (let i = 0; i < c.n; i++) {
    const poly = { outer: r.path(), holes: r.paths() }, [count, wOuter, wInner, arachne, minFeature, minBead, minGap] = Array.from({ length: 7 }, () => r.num());
    w.walls(buildWalls(poly, { count, wOuter, wInner, arachne: !!arachne, minFeature, minBead, minGap }));
  } else for (let k = 0; k < c.n; k++) {
    const i = r.num(), set = r.num(), z = r.num(), inner = r.paths(), around: SkinAround = { above: r.num() ? r.paths() : null, below: r.num() ? r.paths() : null, next: r.paths(), prev: r.paths() };
    const s = skinOfIsland({ i, set, z, inner, around }, c.sets[set] ?? c.plate, c.plate, c.bed);
    w.paths(s.top); w.paths(s.bottom); w.paths(s.bridge); w.paths(s.solid); w.paths(s.sparse); w.beads(s.narrow); w.num(+!!s.fill); if (s.fill) w.nums(s.fill);
  }
  return w.done();
}

/** Cut a round into chunks of about the same weight. */
export function chunks(r: AnyRound, threads: number): unknown[][] {
  const w = r.items.map(r.weigh), all = w.reduce((a, b) => a + b, 0), each = all / (threads * r.most / 4), out: unknown[][] = [];
  let cur: unknown[] = [], sum = 0;
  r.items.forEach((t, i) => { cur.push(t); sum += w[i]; if (sum >= each) { out.push(cur); cur = []; sum = 0; } });
  if (cur.length) out.push(cur);
  return out;
}
