/** layers.ts: layer heights as the slicer will lay them, worked out while one looks at them and draws. */
import { addSlopes, BIN, HAND_STEP, LayerGrid, layerProfile, layThrough, layerGrid, limits, newSlopes, Slopes, uneven } from '../engine/heights';
import type { Process } from '../engine/settings';
import { boxOfObject, drawHeights, geos, get, matrixOf, SceneObject, shownParts, State } from './store';

export interface Plan {
  maxZ: number; /** thinnest and thickest layer one can draw */ lo: number; hi: number;
  /** wanted height for every 0.02 mm, with and without what was drawn */
  want: Float64Array; plain: Float64Array;
  grid: LayerGrid; /** how many layers it would be if all had the normal height */ even: number;
}

/* ---- the surface of what is on the plate ---- */
const known = new Map<string, { bins: number; slopes: Slopes }>();
function slopesOf(objects: SceneObject[], maxZ: number): Slopes {
  const all = newSlopes(maxZ), used = new Set<string>();
  for (const o of objects) {
    const parts = shownParts(o), key = [parts.map((p) => p.geo), o.quat.map((v) => v.toFixed(6)), o.scale.map((v) => v.toFixed(5)), o.pos[2].toFixed(3)].join('|'), top = boxOfObject(o).max.z;
    used.add(key);
    let k = known.get(key);
    if (!k) { const slopes = newSlopes(Math.max(0.1, top)), m = matrixOf(o).elements; for (const p of parts) { const g = geos.get(p.geo); if (g) addSlopes(slopes, g.positions, null, m); } known.set(key, (k = { bins: slopes.bins, slopes })); }
    for (let q = 0; q < all.area.length; q++) { const a = all.area[q], b = k.slopes.area[q]; for (let i = 0; i < Math.min(a.length, b.length); i++) a[i] += b[i]; }
  }
  for (const key of known.keys()) if (!used.has(key)) known.delete(key);
  return all;
}

/* ---- the profile ---- */
let last: { objects: SceneObject[]; process: Process; hand: number[] | null; plan: Plan | null } | null = null;
/** while drawing: the profile as it is at the moment */
let draft: number[] | null = null;
export function plan(s: State = get()): Plan | null {
  const hand = draft ?? s.heights, p = s.process;
  if (last && last.objects === s.objects && last.process === p && last.hand === hand) return last.plan;
  const shown = s.objects.filter((o) => o.parts.some((q) => !q.hidden)), maxZ = shown.reduce((m, o) => Math.max(m, boxOfObject(o).max.z), 0), bands = shown.flatMap((o) => o.bands ?? []).filter((b) => b.layerHeight);
  let made: Plan | null = null;
  if (maxZ > p.firstLayerHeight) {
    const [lo, hi] = limits(p), slopes = p.adaptive ? slopesOf(shown, maxZ) : null, { want, plain } = layerProfile(maxZ, p, slopes, bands, hand);
    const grid = uneven(p, hand) ? layThrough(maxZ, p, want) : layerGrid(maxZ, p, [], bands);
    made = { maxZ, lo, hi, want, plain, grid, even: layerGrid(maxZ, { ...p, adaptive: false }).count };
  }
  last = { objects: s.objects, process: p, hand, plan: made };
  return made;
}
/** The layer at a height: its number and how high it is. */
export function layerAtZ(g: LayerGrid, z: number): { i: number; h: number } | null {
  let a = 0, b = g.count - 1;
  if (b < 0) return null;
  while (a < b) { const m = (a + b) >> 1; if (g.top[m] < z) a = m + 1; else b = m; }
  return { i: a, h: g.height[a] };
}
/** Thinnest and thickest layer there is, the first one aside. */
export function spread(g: LayerGrid): [number, number] { let lo = Infinity, hi = 0; for (let i = 1; i < g.count; i++) { lo = Math.min(lo, g.height[i]); hi = Math.max(hi, g.height[i]); } return hi ? [lo, hi] : [g.height[0] ?? 0, g.height[0] ?? 0]; }
/** −1 = the thinnest there may be, 0 = the normal height, 1 = the thickest. */
export const tint = (h: number, p: Process, [lo, hi] = limits(p)): number => (h < p.layerHeight ? -(p.layerHeight - h) / (p.layerHeight - lo || 1) : (h - p.layerHeight) / (hi - p.layerHeight || 1));

/* ---- the height one points at, in the view or on the bar ---- */
const watchers = new Set<() => void>();
export const pointer: { z: number | null } = { z: null };
export const watch = (f: () => void): (() => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
const tell = (): void => { for (const f of watchers) f(); };
export function pointAt(z: number | null): void { if (z !== pointer.z) { pointer.z = z; tell(); } }

/* ---- drawing ---- */
/** How far up and down a stroke reaches. */
export const reach = (s: State = get()): number => s.layers.wide ?? Math.max(1, Math.min(12, Math.round((plan(s)?.maxZ ?? 30) * 0.16) / 2));
const bell = (d: number, wide: number): number => (Math.abs(d) >= wide ? 0 : Math.cos((d / wide) * (Math.PI / 2)) ** 2);
function change(z: number, wide: number, f: (v: number, i: number, k: number) => number): void {
  const p = plan();
  if (!p) return;
  const n = Math.ceil(p.maxZ / HAND_STEP) + 2, hand = draft ?? Array.from({ length: Math.max(n, get().heights?.length ?? 0) }, (_, i) => get().heights?.[i] ?? 0), next = hand.slice(), w = Math.max(wide, HAND_STEP);
  for (let i = Math.max(0, Math.ceil((z - w) / HAND_STEP)); i < next.length && i * HAND_STEP < z + w; i++) next[i] = Math.max(-100, Math.min(100, f(next[i], i, bell(i * HAND_STEP - z, w))));
  draft = next;
  tell();
}
/** Make layers around a height finer or thicker, or take back what was drawn there, a bit at a time. */
export const push = (z: number, how: State['layers']['how'], amount: number): void => change(z, reach(), (v, _, k) => (how === 'back' ? v * (1 - Math.min(1, amount * 2) * k) : v + (how === 'fine' ? -100 : 100) * amount * k));
/** Pull the profile to a layer height. */
export function pull(z: number, h: number): void {
  const p = plan();
  if (!p) return;
  const { plain, lo, hi } = p;
  change(z, reach(), (v, i, k) => { const base = plain[Math.min(plain.length - 1, Math.round((i * HAND_STEP) / BIN))], e = h < base ? (-100 * (base - h)) / Math.max(1e-6, base - Math.min(lo, base)) : (100 * (h - base)) / Math.max(1e-6, Math.max(hi, base) - base); return v + (Math.max(-100, Math.min(100, Math.abs(h - base) < 0.004 ? 0 : e)) - v) * k; });
}
/** The stroke is over: keep it, as one step to go back to. */
export function keepDrawn(): void { const d = draft; draft = null; if (d) { const v = d.slice(); while (v.length && !Math.round(v[v.length - 1])) v.pop(); drawHeights(v); } tell(); }
export function dropDrawn(): void { if (draft) { draft = null; tell(); } }
export const drawing = (): boolean => draft !== null;
export const forgetDrawn = (): void => { draft = null; drawHeights(null); tell(); };
