/**
 * outline.ts: flat shapes for the Detail tool, in millimetres around their own centre.
 *
 * Simple shapes are computed. Lettering and pictures are drawn to a canvas and traced, which
 * works for every font, script and image format the browser knows.
 */
import { triangulate } from './triangulate';

export type Loop = [number, number][];
/** What gets extruded: outlines plus the depth range they cover, measured from the surface (0) up. `top` widens the far end. */
export interface Layer { loops: Loop[]; z0?: number; z1?: number; top?: number }

const TAU = Math.PI * 2;
export function circle(d: number, sides = 0): Loop {
  const n = sides || Math.max(32, Math.min(200, Math.ceil((Math.PI * d) / 0.4)));
  return Array.from({ length: n }, (_, i) => [(d / 2) * Math.cos((i / n) * TAU), (d / 2) * Math.sin((i / n) * TAU)]);
}
/** @param af width across flats; one flat side is at the bottom */
export const hexagon = (af: number): Loop => Array.from({ length: 6 }, (_, i) => [(af / Math.sqrt(3)) * Math.cos((i / 6) * TAU), (af / Math.sqrt(3)) * Math.sin((i / 6) * TAU)]);
export function rectangle(w: number, h: number, r: number): Loop {
  r = Math.max(0, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3));
  if (r < 0.01) return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  const n = Math.max(6, Math.min(48, Math.ceil((r * TAU) / 4 / 0.4)));
  return ([[1, -1, -0.25], [1, 1, 0], [-1, 1, 0.25], [-1, -1, 0.5]] as const).flatMap(([x, y, a]) => Array.from({ length: n + 1 }, (_, i): [number, number] => [x * (w / 2 - r) + r * Math.cos((a + i / n / 4) * TAU), y * (h / 2 - r) + r * Math.sin((a + i / n / 4) * TAU)]));
}

/* ------------------------------------------------------------------ */
/* Screws                                                               */
/* ------------------------------------------------------------------ */
/** through: clearance hole, ISO 273 medium. cap: head of ISO 4762 plus 0.6 mm play and its height. sink: 90° head of ISO 10642 (M2: ISO 7046). nut: ISO 4032 across flats and height. insert: hole for brass heat-set inserts and its usual depth. */
export const SCREWS = {
  M2: { through: 2.4, cap: [4.4, 2], sink: 4.4, nut: [4, 1.6], insert: [3.2, 4.5] },
  'M2.5': { through: 2.9, cap: [5.1, 2.5], sink: 5.9, nut: [5, 2], insert: [4, 6.2] },
  M3: { through: 3.4, cap: [6.1, 3], sink: 6.7, nut: [5.5, 2.4], insert: [4, 6.2] },
  M4: { through: 4.5, cap: [7.6, 4], sink: 9, nut: [7, 3.2], insert: [5.6, 8.6] },
  M5: { through: 5.5, cap: [9.1, 5], sink: 11.2, nut: [8, 4.7], insert: [6.4, 10] },
  M6: { through: 6.6, cap: [10.6, 6], sink: 13.4, nut: [10, 5.2], insert: [8, 13.2] },
  M8: { through: 9, cap: [13.6, 8], sink: 17.9, nut: [13, 6.8], insert: [9.6, 13.2] },
} as const;
export type ScrewSize = keyof typeof SCREWS;
export type ScrewHead = 'plain' | 'sink' | 'cap' | 'nut' | 'insert';
/** Holes as a stack of layers going down from the surface; `deep` is how far the shank hole goes. */
export function screwHole(size: ScrewSize, head: ScrewHead, deep: number): Layer[] {
  const s = SCREWS[size];
  if (head === 'insert') return [{ loops: [circle(s.insert[0])], z0: -Math.min(deep, s.insert[1]) }];
  const shank: Layer = { loops: [circle(s.through)], z0: -deep };
  if (head === 'cap') return [shank, { loops: [circle(s.cap[0])], z0: -s.cap[1] - 0.2 }];
  if (head === 'nut') return [shank, { loops: [hexagon(s.nut[0] + 0.25)], z0: -s.nut[1] - 0.2 }];
  if (head === 'sink') { const d = (s.sink + 0.2 - s.through) / 2; return [shank, { loops: [circle(s.through, 96)], z0: -d, z1: 0, top: (s.sink + 0.2) / s.through }]; }
  return [shank];
}

/* ------------------------------------------------------------------ */
/* Tracing                                                              */
/* ------------------------------------------------------------------ */

/**
 * Outlines of everything brighter than 50 % in a grey picture (marching squares). Where a line
 * crosses a pixel edge is interpolated, so soft edges give positions finer than a pixel.
 * The solid side is on the left; y points up in the result.
 */
export function trace(v: ArrayLike<number>, w: number, h: number): Loop[] {
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : v[y * w + x]) - 127.5;
  const W = w + 2, next = new Map<number, number>();
  // An edge between two pixels is named after its first pixel: ×2 = to the right, ×2 + 1 = downward.
  const id = (x: number, y: number, down: 0 | 1): number => ((y + 1) * W + x + 1) * 2 + down;
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const a = at(x, y) > 0, b = at(x + 1, y) > 0, c = at(x + 1, y + 1) > 0, d = at(x, y + 1) > 0, k = +a | (+b << 1) | (+c << 2) | (+d << 3);
    if (k === 0 || k === 15) continue;
    const T = id(x, y, 0), R = id(x + 1, y, 1), B = id(x, y + 1, 0), L = id(x, y, 1);
    const go = (p: number, q: number): void => { next.set(p, q); };
    // Seen with y down the solid is on the right-hand side; flipping y at the end puts it on the left.
    switch (k) {
      case 1: go(L, T); break; case 2: go(T, R); break; case 3: go(L, R); break; case 4: go(R, B); break;
      case 6: go(T, B); break; case 7: go(L, B); break; case 8: go(B, L); break; case 9: go(B, T); break;
      case 11: go(B, R); break; case 12: go(R, L); break; case 13: go(R, T); break; case 14: go(T, L); break;
      case 5: case 10: {
        const mid = at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1) > 0;
        if (k === 5) { if (mid) { go(L, B); go(R, T); } else { go(L, T); go(R, B); } } else if (mid) { go(T, L); go(B, R); } else { go(T, R); go(B, L); }
      }
    }
  }
  const spot = (e: number): [number, number] => { const down = e & 1, q = e >> 1, x = (q % W) - 1, y = Math.floor(q / W) - 1, a = at(x, y), b = down ? at(x, y + 1) : at(x + 1, y), t = a / (a - b); return down ? [x, -(y + t)] : [x + t, -y]; };
  const out: Loop[] = [];
  while (next.size) {
    const first = next.keys().next().value!, l: Loop = [];
    let e: number | undefined = first;
    while (e !== undefined) { const n: number | undefined = next.get(e); if (n === undefined) break; next.delete(e); l.push(spot(e)); e = n === first ? undefined : n; }
    if (l.length > 2) out.push(l);
  }
  return out;
}
/** Drop points that are closer than `tol` to the line without them (Douglas–Peucker on a closed line). */
export function thin(l: Loop, tol: number): Loop {
  if (l.length < 5) return l;
  let far = 0, fd = -1;
  l.forEach((p, i) => { const d = Math.hypot(p[0] - l[0][0], p[1] - l[0][1]); if (d > fd) { fd = d; far = i; } });
  const keep = new Uint8Array(l.length + 1), P = [...l, l[0]], stack: [number, number][] = [[0, far], [far, l.length]];
  keep[0] = keep[far] = keep[l.length] = 1;
  while (stack.length) {
    const [a, b] = stack.pop()!, dx = P[b][0] - P[a][0], dy = P[b][1] - P[a][1], q = Math.hypot(dx, dy) || 1e-9;
    let m = tol, k = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((P[i][0] - P[a][0]) * dy - (P[i][1] - P[a][1]) * dx) / q; if (d > m) { m = d; k = i; } }
    if (k > 0) { keep[k] = 1; stack.push([a, k], [k, b]); }
  }
  return l.filter((_, i) => keep[i]);
}
export const areaOf = (l: Loop): number => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
export function boundsOf(loops: Loop[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const l of loops) for (const [x, y] of l) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c, d];
}
/** Scale traced outlines to mm, centre them and leave out specks no nozzle could draw. */
function finish(raw: Loop[], k: number, tol: number): Loop[] {
  const l = raw.map((q) => thin(q, tol)).filter((q) => q.length > 2 && Math.abs(areaOf(q)) * k * k > 0.02), [a, b, c, d] = boundsOf(l);
  return l.map((q) => q.map(([x, y]) => [(x - (a + c) / 2) * k, (y - (b + d) / 2) * k]));
}
const sheet = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })!]; };

/** Silhouette of a picture: whatever is not transparent or, if it has a background, whatever is dark. */
export async function silhouette(file: Blob, name = ''): Promise<{ loops: Loop[]; ratio: number }> {
  let blob = file;
  if (/svg/.test(file.type) || /\.svg$/i.test(name)) { // drawings without a size of their own cannot be put on a canvas in some browsers
    const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml'), el = doc.documentElement;
    const box = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number), w = box.length === 4 && box[2] > 0 ? box[2] : parseFloat(el.getAttribute('width') ?? '') || 100, h = box.length === 4 && box[3] > 0 ? box[3] : parseFloat(el.getAttribute('height') ?? '') || 100, k = 1600 / Math.max(w, h);
    if (box.length !== 4) el.setAttribute('viewBox', `0 0 ${w} ${h}`);
    el.setAttribute('width', String(Math.round(w * k))); el.setAttribute('height', String(Math.round(h * k)));
    blob = new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
  }
  const url = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => no(new Error('The picture could not be read.')); r.readAsDataURL(blob); });
  const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('This picture format is not supported.')); i.src = url; });
  const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), grow = Math.max(1, Math.min(4, 700 / Math.max(1, img.naturalWidth * s))), w = Math.max(2, Math.round(img.naturalWidth * s * grow)), h = Math.max(2, Math.round(img.naturalHeight * s * grow));
  const [, k] = sheet(w, h);
  k.imageSmoothingQuality = 'high'; k.drawImage(img, 0, 0, w, h);
  const d = k.getImageData(0, 0, w, h).data, v = new Uint8Array(w * h);
  const light = (i: number): number => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  let clear = 0, white = 0;
  for (let i = 0; i < v.length; i++) if (d[i * 4 + 3] < 40) clear++; else if (light(i) > 235) white++;
  const see = clear > v.length * 0.02, solid = v.length - clear, gaps = white > solid * 0.02 && white < solid * 0.9; // white on a transparent logo that also has darker areas means "nothing here"
  for (let i = 0; i < v.length; i++) v[i] = !see ? 255 - light(i) : gaps ? (d[i * 4 + 3] * Math.max(0, Math.min(1, (245 - light(i)) / 40))) : d[i * 4 + 3];
  const loops = finish(trace(v, w, h), 100 / w, 0.5);
  if (!loops.length) throw new Error('No shape was found in this picture. It needs a transparent or a light background.');
  const [a, b, c, e] = boundsOf(loops);
  return { loops, ratio: (e - b) / (c - a) };
}

/* ------------------------------------------------------------------ */
/* To triangles                                                         */
/* ------------------------------------------------------------------ */
const holds = (l: Loop, [x, y]: [number, number]): boolean => { let w = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i][1] > y !== l[j][1] > y && x < ((l[j][0] - l[i][0]) * (y - l[i][1])) / (l[j][1] - l[i][1]) + l[i][0]) w = !w; return w; };
/** Sort loops into solids with their holes, by how many other loops surround each. */
export function solids(loops: Loop[]): Loop[][] {
  const L = loops.map((l) => ({ l, a: Math.abs(areaOf(l)), box: boundsOf([l]) })).sort((p, q) => q.a - p.a), out: Loop[][] = [], home: (Loop[] | null)[] = [];
  L.forEach((p, i) => {
    const q = p.l[0], over = L.slice(0, i).map((o, k) => ({ o, k })).filter(({ o }) => q[0] >= o.box[0] && q[0] <= o.box[2] && q[1] >= o.box[1] && q[1] <= o.box[3] && holds(o.l, q));
    const turn = (ccw: boolean): Loop => (areaOf(p.l) > 0 === ccw ? p.l : p.l.slice().reverse());
    if (over.length % 2 === 0) { const s = [turn(true)]; out.push(s); home[i] = s; } else { const near = over.filter(({ k }) => home[k]).pop(); near && home[near.k]!.push(turn(false)); home[i] = null; }
  });
  return out;
}
/** Closed mesh of a layer, in the plane's own coordinates. */
export function extruded(layer: Layer, z0: number, z1: number): Float32Array {
  const out: number[] = [], s = layer.top ?? 1;
  for (const loops of solids(layer.loops)) {
    const x: number[] = [], y: number[] = [], ids = loops.map((l) => l.map(([a, b]) => { x.push(a); y.push(b); return x.length - 1; }));
    const t = triangulate(x, y, ids);
    for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i], t[i + 1], t[i + 2]]; out.push(x[a] * s, y[a] * s, z1, x[b] * s, y[b] * s, z1, x[c] * s, y[c] * s, z1, x[a], y[a], z0, x[c], y[c], z0, x[b], y[b], z0); }
    for (const l of ids) l.forEach((a, i) => { const b = l[(i + 1) % l.length]; out.push(x[a], y[a], z0, x[b], y[b], z0, x[b] * s, y[b] * s, z1, x[a], y[a], z0, x[b] * s, y[b] * s, z1, x[a] * s, y[a] * s, z1); });
  }
  return new Float32Array(out);
}
