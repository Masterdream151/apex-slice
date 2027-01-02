/**
 * heights.ts: how high every layer is.
 *
 * All layers the same, by the zones an object may have, by the slope of the surface (adaptive), or
 * drawn by hand on top of any of these. The wish is written down for every 0.02 mm of height and
 * the layers are then laid through it, from the plate up.
 */
import type { IndexedMesh } from './mesh';
import type { Process } from './settings';
import type { Band } from './regions';

/** Vertical layout shared by all objects on the plate. */
export interface LayerGrid {
  count: number;
  /** nozzle height while printing layer i (top of the layer), mm */
  top: Float64Array;
  height: Float64Array;
  /** slicing plane (middle of the layer), mm */
  mid: Float64Array;
}
/** mm of height per entry of a hand-drawn profile; its values run from −100 (as thin as allowed) over 0 (leave it) to 100 (as thick as allowed) */
export const HAND_STEP = 0.5;
/** mm of height per entry of a profile */
export const BIN = 0.02;
const LEVELS = 48;
export const inBand = (b: Band, z: number): boolean => z > b.z0 - 1e-6 && z < b.z1 - 1e-6;
const isHand = (hand: number[] | null | undefined): hand is number[] => !!hand && hand.some((v) => v !== 0);
/** Layers differ in height for some reason other than zones. */
export const uneven = (p: Process, hand?: number[] | null): boolean => p.adaptive || isHand(hand);

/** How much surface leans how far at every height. Level faces leave no steps and are left out. */
export interface Slopes { bins: number; area: Float64Array[] }
export const newSlopes = (maxZ: number): Slopes => { const bins = Math.ceil(maxZ / BIN) + 2; return { bins, area: Array.from({ length: LEVELS }, () => new Float64Array(bins + 1)) }; };
/** Add triangles: corners `V` with triangles `T`, or loose ones without. `m`: column-major 4×4 that puts them on the plate. Ranges are added at their ends and summed up afterwards. */
export function addSlopes({ bins, area }: Slopes, V: ArrayLike<number>, T: ArrayLike<number> | null, m?: ArrayLike<number>): void {
  const n = T ? T.length : V.length / 3, flip = m ? [m[2], m[6], m[10], m[14]] : null, full = !!m && (Math.abs(m[1]) + Math.abs(m[2]) + Math.abs(m[4]) + Math.abs(m[6]) + Math.abs(m[8]) + Math.abs(m[9]) > 1e-9 || Math.abs(m[0] - m[10]) + Math.abs(m[5] - m[10]) > 1e-9);
  for (let t = 0; t < n; t += 3) {
    const a = (T ? T[t] : t) * 3, b = (T ? T[t + 1] : t + 1) * 3, c = (T ? T[t + 2] : t + 2) * 3;
    let ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2], za = V[a + 2], zb = V[b + 2], zc = V[c + 2];
    if (flip) {
      const z = (i: number): number => V[i] * flip[0] + V[i + 1] * flip[1] + V[i + 2] * flip[2] + flip[3];
      za = z(a); zb = z(b); zc = z(c);
      const on = (x: number, y: number, w: number, r: number): number => x * m![r] + y * m![4 + r] + w * m![8 + r], U = full ? [on(ux, uy, uz, 0), on(ux, uy, uz, 1), on(ux, uy, uz, 2)] : [ux * m![0], uy * m![0], uz * m![0]], W = full ? [on(vx, vy, vz, 0), on(vx, vy, vz, 1), on(vx, vy, vz, 2)] : [vx * m![0], vy * m![0], vz * m![0]];
      [ux, uy, uz] = U; [vx, vy, vz] = W;
    }
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z), nz = Math.abs(z) / (l || 1);
    if (!l || nz > 0.9995) continue;
    const z0 = Math.max(0, Math.floor(Math.min(za, zb, zc) / BIN)), z1 = Math.min(bins - 1, Math.floor(Math.max(za, zb, zc) / BIN));
    if (z1 < z0) continue;
    const q = l / 2 / (z1 - z0 + 1), g = area[Math.min(LEVELS - 1, Math.floor(nz * LEVELS))];
    g[z0] += q; g[z1 + 1] -= q;
  }
}

/** The height every layer is meant to have, before smoothing and drawing: adaptive, by zones, or the same throughout. */
function wished(bins: number, p: Process, slopes: Slopes | null, bands: Band[]): Float64Array {
  const lo = Math.min(p.layerMin, p.layerMax), hi = Math.max(p.layerMin, p.layerMax), want = new Float64Array(bins).fill(p.adaptive ? hi : p.layerHeight);
  if (!p.adaptive) { for (const b of bands) if (b.layerHeight) for (let i = Math.max(0, Math.ceil(b.z0 / BIN)); i < bins && i * BIN < b.z1; i++) want[i] = Math.min(want[i] === p.layerHeight ? Infinity : want[i], b.layerHeight); return want; }
  if (!slopes) return want;
  // On a surface with unit normal n, a layer of height h leaves steps that stand h·|n.z| proud of it. Keeping that near
  // half the chosen layer height gives thin layers on shallow slopes and thick ones on upright walls. All the surface at
  // a height has a say, and the shallower it is, the louder: with the fourth power, a tenth of it still counts half.
  const proud = p.layerHeight * 0.5 * 2 ** ((50 - (p.adaptDetail ?? 50)) / 50), run = new Float64Array(LEVELS), loud = Float64Array.from(run, (_, k) => ((k + 0.5) / LEVELS) ** 4);
  for (let i = 0; i < bins; i++) {
    let all = 0, sum = 0;
    for (let q = 0; q < LEVELS; q++) { const a = (run[q] += slopes.area[q][i]); if (a > 1e-6) { all += a; sum += a * loud[q]; } } // adding and taking away again leaves crumbs, which may be negative
    if (all > 0.05) want[i] = Math.max(lo, Math.min(hi, proud / Math.sqrt(Math.sqrt(sum / all)))); // less than about 1 mm of outline is noise
  }
  return want;
}
/** Even a profile out over `r` mm. What is averaged is the number of layers per mm, so there are as many as before. */
function eased(want: Float64Array, r: number): Float64Array {
  const n = want.length, half = Math.round(r / 2 / BIN);
  if (half < 1) return want;
  let from = want.map((h) => 1 / h);
  for (let k = 0; k < 2; k++) { // two running averages make a soft bell
    const to = new Float64Array(n); let s = 0, c = 0;
    for (let j = 0; j < Math.min(n, half); j++) { s += from[j]; c++; }
    for (let i = 0; i < n; i++) { if (i + half < n) { s += from[i + half]; c++; } if (i - half - 1 >= 0) { s -= from[i - half - 1]; c--; } to[i] = s / c; }
    from = to;
  }
  return from.map((v) => 1 / v);
}
/** What was drawn at a height, −1 to 1. */
export const handAt = (hand: number[], z: number): number => { const q = Math.max(0, z / HAND_STEP), i = Math.floor(q), f = q - i; return ((hand[i] ?? 0) * (1 - f) + (hand[i + 1] ?? 0) * f) / 100; };
/** The limits layer heights may reach when drawn: those of adaptive layers, but always room around the normal height. */
export const limits = (p: Process): [number, number] => [Math.min(p.layerMin, p.layerMax, p.layerHeight), Math.max(p.layerMin, p.layerMax, p.layerHeight)];

/** Wanted layer height for every 0.02 mm of height. `plain`: as it is before anything is drawn. */
export function layerProfile(maxZ: number, p: Process, slopes: Slopes | null, bands: Band[], hand?: number[] | null): { want: Float64Array; plain: Float64Array } {
  const bins = Math.ceil(maxZ / BIN) + 2, [lo, hi] = limits(p), plain = eased(wished(bins, p, slopes, bands), p.adaptSoft ?? 0), want = plain.slice();
  if (isHand(hand)) for (let i = 0; i < bins; i++) { const e = handAt(hand, i * BIN); if (e < 0) want[i] += (Math.min(lo, want[i]) - want[i]) * -e; else if (e > 0) want[i] += (Math.max(hi, want[i]) - want[i]) * e; }
  // The height may change by a quarter of its value from one layer to the next, so no band stands out.
  for (let i = 1; i < bins; i++) want[i] = Math.min(want[i], want[i - 1] + 0.25 * BIN);
  for (let i = bins - 2; i >= 0; i--) want[i] = Math.min(want[i], want[i + 1] + 0.25 * BIN);
  return { want, plain };
}

const grid = (list: [number, number][], maxZ: number): LayerGrid => {
  const top = Float64Array.from(list, (l) => l[0]), height = Float64Array.from(list, (l) => l[1]), mid = Float64Array.from(list, ([t, h]) => t - h / 2);
  let count = list.length;
  while (count > 1 && mid[count - 1] >= maxZ - 1e-6) count--; // a layer exists when its mid-plane still cuts the model
  return { count, top, height, mid };
};
/** Lay layers through a profile. */
export function layThrough(maxZ: number, p: Process, want: Float64Array): LayerGrid {
  const list: [number, number][] = [], bins = want.length, least = (from: number, to: number): number => { let m = Infinity; for (let i = Math.max(0, Math.min(bins - 1, Math.floor(from / BIN))); i <= Math.min(bins - 1, Math.floor(to / BIN)); i++) if (want[i] < m) m = want[i]; return m; };
  if (maxZ <= p.firstLayerHeight / 2) return grid(list, maxZ);
  list.push([p.firstLayerHeight, p.firstLayerHeight]);
  for (let z = p.firstLayerHeight; z < maxZ;) {
    let h = least(z, z);
    for (let k = 0; k < 4; k++) h = Math.min(h, least(z, z + h));
    if (!(h > 0 && h < 10)) h = p.layerHeight;
    h = Math.abs(h - p.layerHeight) < 1e-4 ? p.layerHeight : Math.max(0.01, Math.round(h * 100) / 100); // whole hundredths
    z = Math.round((z + h) * 1000) / 1000;
    list.push([z, h]);
  }
  return grid(list, maxZ);
}
export function layerGrid(maxZ: number, p: Process, meshes: IndexedMesh[] = [], bands: Band[] = [], hand?: number[] | null): LayerGrid {
  const n = maxZ <= p.firstLayerHeight / 2 ? 0 : Math.max(1, Math.ceil((maxZ - p.firstLayerHeight - 1e-6) / p.layerHeight + 0.5));
  const list: [number, number][] = [], high = bands.filter((b) => b.layerHeight);
  if (!n) return grid(list, maxZ);
  if (uneven(p, hand)) {
    let slopes: Slopes | null = null;
    if (p.adaptive) { slopes = newSlopes(maxZ); for (const m of meshes) addSlopes(slopes, m.verts, m.tris); }
    return layThrough(maxZ, p, layerProfile(maxZ, p, slopes, high, hand).want);
  }
  if (!high.length) { for (let i = 0; i < n; i++) list.push([p.firstLayerHeight + i * p.layerHeight, i ? p.layerHeight : p.firstLayerHeight]); return grid(list, maxZ); }
  // Zones: the thinnest wish wins; a layer ends where a zone begins.
  const edges = high.flatMap((b) => [b.z0, b.z1]);
  list.push([p.firstLayerHeight, p.firstLayerHeight]);
  for (let z = p.firstLayerHeight; z < maxZ;) {
    const wish = high.filter((b) => inBand(b, z + 0.005)).map((b) => b.layerHeight!);
    let h = wish.length ? Math.min(...wish) : p.layerHeight;
    const e = Math.min(...edges.filter((q) => q > z + 0.005)), left = e - z;
    if (left < h * 1.5 && left > 0.04) h = left <= h + 1e-6 ? left : left / 2 >= 0.04 ? left / 2 : h;
    h = Math.max(0.01, Math.round(h * 1000) / 1000); z = Math.round((z + h) * 1000) / 1000;
    list.push([z, h]);
  }
  return grid(list, maxZ);
}
