/**
 * textBuilder.ts: from a font and a string to a closed mesh, and from old baked letters back to a
 * plain surface.
 *
 *   outlineOf()     lay out the glyphs and merge them into clean polygons, in mm
 *   textMesh()      extrude them, optionally with a bevel on the visible edge
 *   placement()     how deep the text reaches into the surface for each mode
 *   findRelief()    which triangles of an imported mesh are old lettering
 *   eraseRelief()   remove them and close the surface flush
 *
 * Letters are merged before they are extruded, because script fonts overlap their glyphs and would
 * otherwise give a mesh that crosses itself. Side walls and caps share every corner, so the result
 * is closed by construction; isClosed() checks it all the same.
 */
import type { Font } from 'opentype.js';
import { areaOf, boxOf, diff, ExPoly, flat, opening, Path, Paths, SCALE, simplifyAll, toExPolys, U, union } from '../engine/geom';
import { buildMesh } from '../engine/mesh';
import { cross, Face, faceAt, loopsOf, unit, V3, withDetails } from '../app/face';
import { triangulate } from '../app/triangulate';
import { Topo } from '../app/topology';

export type TextMode = 'emboss' | 'engrave' | 'cutout' | 'inlay';
/** Everything needed to build a text again. Lengths in mm, in the object's own space at scale 1. */
export interface TextConfig {
  id: string;
  text: string;
  fontId: string;
  /** height of a capital letter */
  size: number;
  /** the height that counts as 100 %: what it had when it was put on */
  full?: number;
  /** how far it stands out, or how deep it goes in */
  depth: number;
  bevel: number;
  alignment: 'left' | 'center' | 'right';
  /** baseline radius: 0 = straight, + arches up, − sags down */
  curveRadius: number;
  mode: TextMode;
  /** part it sits on */
  hostMeshId: string;
  /** column-major 4 × 4: text plane (z = out of the surface) → object */
  localMatrix: number[];
  surfaceNormal: V3;
  /** filament slot; null = same as the host */
  slot: number | null;
  /** cut-through text: hold the insides of O, A, B… with small bridges */
  bridges: boolean;
  /** degrees it was turned from the upright position */
  turn: number;
  /** reversed like in a mirror, and turned upside down in one */
  mirrorX?: boolean; mirrorY?: boolean;
  /** outline box in the text plane, filled in when it is built */
  box: [number, number, number, number];
  /** drawn as a box over the model: the letters lie on whatever is under them, seen against the z axis of `localMatrix` */
  wrap?: boolean;
  /** how far the eye was from the text plane when it was drawn; the letters are laid out along the lines of sight from there */
  eye?: number;
  /** lowest and highest point of the surface under a wrapped text, over the text plane */
  span?: [number, number];
  /** spacing taken over from lettering that was read off a model; missing = as the font has it */
  fit?: Fit;
  /** cut into a surface that was changed later: only the shape is left, and Replace takes over */
  baked?: boolean;
}
/** `wide` stretches the letters sideways, `track` is extra space between them and `gap` the line pitch, both as a share of the height. */
export interface Fit { wide: number; track: number; gap: number }
/** How thick the wall under a text is, and how deep "through" must go. */
export interface Ground { thick: number; through: number }
/** Raised text sinks this far into the surface, so the first text layer is fused to the part. */
export const EMBED = 0.2;

/* ------------------------------------------------------------------ */
/* Outlines                                                             */
/* ------------------------------------------------------------------ */
interface Metrics { em: number; cap: number }
const metrics = new WeakMap<Font, Metrics>();
function measure(f: Font): Metrics {
  let m = metrics.get(f);
  if (!m) { const g = f.glyphs.get(glyphOf(f, 'H')), b = g.getBoundingBox(); metrics.set(f, (m = { em: f.unitsPerEm, cap: b.y2 - b.y1 > f.unitsPerEm * 0.2 ? b.y2 - b.y1 : f.unitsPerEm * 0.7 })); }
  return m;
}
/** Glyph number of a character. Many free fonts keep their letters in the symbol range, or only have capitals. */
function glyphOf(f: Font, ch: string): number {
  for (const c of [ch, ch.toUpperCase(), ch.toLowerCase()]) { if (c.length > 2) continue; const n = c.codePointAt(0)!, g = f.charToGlyphIndex(c) || (n < 256 ? f.charToGlyphIndex(String.fromCharCode(0xf000 + n)) : 0); if (g > 0) return g; }
  return 0;
}
/** Characters the font has no shape for. */
export const missing = (f: Font, text: string): string[] => [...new Set(Array.from(text).filter((c) => c.trim() && glyphOf(f, c) === 0))];

/** Glyph contours as integer paths; `k` = mm per font unit. */
function contours(f: Font, index: number, k: number, wide = 1): Paths {
  const out: Paths = [], em = f.unitsPerEm;
  let cur: Path = [], x = 0, y = 0;
  const put = (a: number, b: number): void => { x = a; y = b; cur.push({ x: U(a * k * wide), y: U(b * k) }); };
  const steps = (l: number): number => Math.max(3, Math.min(24, Math.ceil(Math.sqrt((l * k) / 0.05))));
  // Drawn at the size of the em with y down, so units come out unscaled; y is flipped back here.
  for (const c of f.glyphs.get(index).getPath(0, 0, em).commands) {
    if (c.type === 'M') { if (cur.length > 2) out.push(cur); cur = []; put(c.x, -c.y); }
    else if (c.type === 'L') put(c.x, -c.y);
    else if (c.type === 'Q') { const a = x, b = y, n = steps(Math.hypot(c.x - a, -c.y - b)); for (let i = 1; i <= n; i++) { const t = i / n, s = 1 - t; put(s * s * a + 2 * s * t * c.x1 + t * t * c.x, s * s * b - 2 * s * t * c.y1 - t * t * c.y); } }
    else if (c.type === 'C') { const a = x, b = y, n = steps(Math.hypot(c.x - a, -c.y - b)); for (let i = 1; i <= n; i++) { const t = i / n, s = 1 - t; put(s ** 3 * a + 3 * s * s * t * c.x1 + 3 * s * t * t * c.x2 + t ** 3 * c.x, s ** 3 * b - 3 * s * s * t * c.y1 - 3 * s * t * t * c.y2 - t ** 3 * c.y); } }
  }
  if (cur.length > 2) out.push(cur);
  return out;
}

/** One character with capitals 10 mm high: clean paths, how far it moves the pen, or null if the font has none. */
export function glyphShape(f: Font, ch: string): { paths: Paths; advance: number } | null {
  const g = glyphOf(f, ch), k = 10 / measure(f).cap;
  return g ? { paths: union(contours(f, g, k)), advance: (f.glyphs.get(g).advanceWidth ?? 0) * k } : null;
}

type Look = Pick<TextConfig, 'text' | 'size' | 'alignment' | 'curveRadius' | 'fit' | 'mirrorX' | 'mirrorY'>;
/** Clean polygons of a text, centred on its middle. */
export function outlineOf(f: Font, c: Look): ExPoly[] {
  const { cap } = measure(f), k = c.size / cap, rows = c.text.replace(/\s+$/, '').split('\n'), wide1 = c.fit?.wide ?? 1, track = (c.fit?.track ?? 0) * c.size, gap = c.size * (c.fit?.gap ?? 1.55);
  const lines = rows.map((r) => {
    const glyphs = Array.from(r).map((ch) => glyphOf(f, ch)).filter((g, i) => g !== 0 || !Array.from(r)[i].trim());
    let x = 0;
    const at = glyphs.map((g, i) => { if (i) x += f.getKerningValue(f.glyphs.get(glyphs[i - 1]), f.glyphs.get(g)) * k * wide1 + track; const from = x, w = (f.glyphs.get(g).advanceWidth ?? 0) * k * wide1; x += w; return { g, from, w }; });
    return { at, w: x };
  });
  const wide = Math.max(0, ...lines.map((l) => l.w)), all: Paths = [], R = c.curveRadius;
  lines.forEach((l, row) => {
    const x0 = c.alignment === 'left' ? -wide / 2 : c.alignment === 'right' ? wide / 2 - l.w : -l.w / 2, y0 = -row * gap;
    for (const { g, from, w } of l.at) {
      const mid = x0 + from + w / 2, paths = contours(f, g, k, wide1);
      for (const p of paths) {
        if (!R) { all.push(p.map((q) => ({ x: q.x + U(x0 + from), y: q.y + U(y0) }))); continue; }
        // Each letter stays rigid and stands on the arc: above its center when it arches up, below when it sags.
        const up = R > 0 ? 1 : -1, big = Math.max(Math.abs(R), wide / (2 * Math.PI) + 0.1), r = big + up * y0, t = mid / big, cs = Math.cos(t), sn = Math.sin(t) * up;
        all.push(p.map((q) => { const u = q.x - U(w / 2), v = q.y; return { x: Math.round(U(Math.sin(t) * r) + u * cs + v * sn), y: Math.round(U(up * (cs * r - big)) - u * sn + v * cs) }; }));
      }
    }
  });
  const clean = simplifyAll(union(all), U(0.004), 0.005 * SCALE * SCALE);
  if (!clean.length) return [];
  const b = boxOf(clean), mx = Math.round((b.x0 + b.x1) / 2), my = Math.round((b.y0 + b.y1) / 2);
  const fx = c.mirrorX ? -1 : 1, fy = c.mirrorY ? -1 : 1;
  return toExPolys(clean.map((p) => { const r = p.map((q) => ({ x: (q.x - mx) * fx, y: (q.y - my) * fy })); return fx * fy < 0 ? r.reverse() : r; })); // one mirror turns outlines the other way round
}
export function boundsOf(ex: ExPoly[]): [number, number, number, number] { if (!ex.length) return [0, 0, 0, 0]; const b = boxOf(ex.map((e) => e.outer)); return [b.x0 / SCALE, b.y0 / SCALE, b.x1 / SCALE, b.y1 / SCALE]; }

/** Thinnest strokes in mm: the widest round brush that still paints nearly all of the text. */
export function strokeOf(ex: ExPoly[]): number {
  const p = ex.flatMap(flat), a = areaOf(p);
  if (!a) return 0;
  const b = boxOf(p);
  let lo = 0, hi = Math.max(b.x1 - b.x0, b.y1 - b.y0) / SCALE;
  for (let i = 0; i < 11; i++) { const m = (lo + hi) / 2; if (areaOf(opening(p, U(m / 2), 'round')) > a * 0.95) lo = m; else hi = m; }
  return lo;
}
/** Small upright bars that keep the insides of closed letters attached when text is cut right through. */
export function bridged(ex: ExPoly[]): ExPoly[] {
  const bars: Paths = [], s = strokeOf(ex);
  for (const e of ex) for (const h of e.holes) {
    const b = boxOf([h]), m = (b.x0 + b.x1) / 2, w = U(Math.max(0.6, Math.min(s * 0.45, 3))) / 2, up = boxOf([e.outer]);
    bars.push([{ x: m - w, y: up.y0 - 10 }, { x: m + w, y: up.y0 - 10 }, { x: m + w, y: up.y1 + 10 }, { x: m - w, y: up.y1 + 10 }].map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
  }
  return bars.length ? toExPolys(diff(ex.flatMap(flat), union(bars))) : ex;
}
export const hasIslands = (ex: ExPoly[]): boolean => ex.some((e) => e.holes.some((h) => Math.abs(areaOf([h])) > 0.02 * SCALE * SCALE));

/* ------------------------------------------------------------------ */
/* Solids                                                               */
/* ------------------------------------------------------------------ */
/** Depth range of a text, measured from the surface outward. */
export function placement(c: Pick<TextConfig, 'mode' | 'depth'>, g: Ground): { z0: number; z1: number } {
  if (c.mode === 'emboss') return { z0: -Math.min(EMBED, g.thick / 2), z1: c.depth };
  if (c.mode === 'inlay') return { z0: -c.depth, z1: 0.3 };
  return { z0: c.mode === 'cutout' ? -g.through : -c.depth, z1: 0.3 };
}
/** Extrude polygons from z0 to z1. With a bevel, the outline draws in towards the top edge. */
export function textMesh(ex: ExPoly[], z0: number, z1: number, bevel = 0): Float32Array {
  const out: number[] = [];
  for (const e of ex) {
    const loops = flat(e), x: number[] = [], y: number[] = [], ids = loops.map((l) => l.map((p) => { x.push(p.x / SCALE); y.push(p.y / SCALE); return x.length - 1; }));
    let b = Math.min(bevel, (z1 - Math.max(0, z0)) * 0.9), X = x, Y = y;
    for (let tries = 0; b > 0.02; b /= 2, tries++) { // corner by corner, so walls and cap keep the same corners
      const u = x.slice(), v = y.slice();
      for (const l of ids) l.forEach((i, k) => {
        const p = l[(k + l.length - 1) % l.length], q = l[(k + 1) % l.length], a = Math.hypot(x[i] - x[p], y[i] - y[p]) || 1, c = Math.hypot(x[q] - x[i], y[q] - y[i]) || 1;
        const n1 = [-(y[i] - y[p]) / a, (x[i] - x[p]) / a], n2 = [-(y[q] - y[i]) / c, (x[q] - x[i]) / c], d = Math.max(0.25, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
        u[i] = x[i] + (b * (n1[0] + n2[0])) / d; v[i] = y[i] + (b * (n1[1] + n2[1])) / d;
      });
      if (sound(ids, x, y, u, v)) { X = u; Y = v; break; }
      if (tries > 4) { b = 0; break; }
    }
    if (X === x) b = 0;
    const t = triangulate(x, y, ids), T = b ? triangulate(X, Y, ids) : t, zs = z1 - b;
    for (let i = 0; i < t.length; i += 3) out.push(x[t[i]], y[t[i]], z0, x[t[i + 2]], y[t[i + 2]], z0, x[t[i + 1]], y[t[i + 1]], z0);
    for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) out.push(X[T[i + k]], Y[T[i + k]], z1);
    for (const l of ids) l.forEach((i, k) => {
      const j = l[(k + 1) % l.length];
      out.push(x[i], y[i], z0, x[j], y[j], z0, x[j], y[j], zs, x[i], y[i], z0, x[j], y[j], zs, x[i], y[i], zs);
      if (b) out.push(x[i], y[i], zs, x[j], y[j], zs, X[j], Y[j], z1, x[i], y[i], zs, X[j], Y[j], z1, X[i], Y[i], z1);
    });
  }
  return new Float32Array(out);
}
/** The inset outline must not have folded: every edge keeps its direction and no two of them cross. */
function sound(ids: number[][], x: number[], y: number[], u: number[], v: number[]): boolean {
  const E: [number, number][] = [];
  for (const l of ids) for (let k = 0; k < l.length; k++) { const i = l[k], j = l[(k + 1) % l.length]; if ((x[j] - x[i]) * (u[j] - u[i]) + (y[j] - y[i]) * (v[j] - v[i]) <= 0) return false; E.push([i, j]); }
  const turn = (a: number, b: number, c: number): number => (u[b] - u[a]) * (v[c] - v[a]) - (v[b] - v[a]) * (u[c] - u[a]);
  E.sort((p, q) => Math.min(u[p[0]], u[p[1]]) - Math.min(u[q[0]], u[q[1]]));
  for (let a = 0; a < E.length; a++) { const [i, j] = E[a], r = Math.max(u[i], u[j]); for (let b = a + 1; b < E.length; b++) { const [k, l] = E[b]; if (Math.min(u[k], u[l]) > r) break; if (i === k || i === l || j === k || j === l) continue; if (turn(i, j, k) > 0 !== turn(i, j, l) > 0 && turn(k, l, i) > 0 !== turn(k, l, j) > 0) return false; } }
  return true;
}
/**
 * Lay a text over a curved surface: cut its triangles down to `max` mm and shift every corner by
 * the height of the surface there. An edge is split the same way in both triangles that share it,
 * so the mesh stays closed.
 */
export function draped(P: Float32Array, height: (x: number, y: number) => number, max: number): Float32Array {
  const out: number[] = [], todo: V3[][] = [], m2 = max * max;
  for (let i = 0; i < P.length; i += 9) todo.push([0, 3, 6].map((k) => [P[i + k], P[i + k + 1], P[i + k + 2]] as V3));
  const wide = (a: V3, b: V3): boolean => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 > m2, mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  while (todo.length) {
    const [a, b, c] = todo.pop()!, k = (wide(a, b) ? 1 : 0) + (wide(b, c) ? 2 : 0) + (wide(c, a) ? 4 : 0);
    if (!k) { for (const p of [a, b, c]) out.push(p[0], p[1], p[2] + height(p[0], p[1])); continue; }
    if (k === 7) { const x = mid(a, b), y = mid(b, c), z = mid(c, a); todo.push([a, x, z], [x, b, y], [z, y, c], [x, y, z]); continue; }
    const [p, q, r] = k === 1 || k === 3 ? [a, b, c] : k === 2 || k === 6 ? [b, c, a] : [c, a, b], x = mid(p, q); // p–q is split; q–r may be split too
    if (k === 1 || k === 2 || k === 4) todo.push([p, x, r], [x, q, r]);
    else { const y = mid(q, r); todo.push([x, q, y], [p, x, y], [p, y, r]); }
  }
  return new Float32Array(out);
}
/**
 * Wrap a text around any shape. The letters are cut out of a rubber sheet that falls onto the
 * surface along the line of sight, so from there they read straight, and they touch it everywhere.
 *
 * The sheet is divided finer where the surface bends. Where there is nothing under it, or the
 * surface drops away like a cliff, it is cut open. `lean` is how much longer a step along the line
 * of sight is than one straight out of the surface; `from` and `to` turn it into the two sides of
 * the solid, so letters are equally thick on a slope. Always closed: both sides use the same
 * triangles and the walls stand on their rim.
 */
export function wrapped(ex: ExPoly[], under: (x: number, y: number) => { z: number; lean: number } | null, from: (lean: number) => number, to: (lean: number) => number, coarse: number, fine: number, deep: number): { mesh: Float32Array; lost: number; span: [number, number] } {
  const X: number[] = [], Y: number[] = [], Z: number[] = [], K: number[] = [], tris: [number, number, number][] = [], todo: [number, number, number][] = [], mids = new Map<number, number>();
  /** How steep it is around a point, the same whatever triangles meet there: the top of a letter stays smooth over facets and edges. */
  const cell = coarse * 0.6, rays = new Map<number, number>(), nodes = new Map<number, number>(), keyOf = (i: number, j: number): number => (i + 32768) * 65536 + j + 32768;
  const seen = (i: number, j: number): number => { const k = keyOf(i, j); let v = rays.get(k); if (v === undefined) { const u = under(i * cell, j * cell); rays.set(k, (v = u ? Math.min(3, u.lean) : NaN)); } return v; };
  const node = (i: number, j: number, here: number): number => { const k = keyOf(i, j), was = nodes.get(k); if (was !== undefined) return was; let t = 0, n = 0; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const v = seen(i + a, j + b); if (v === v) { t += v; n++; } } const v = n ? t / n : Math.min(3, here); nodes.set(k, v); return v; };
  const slope = (x: number, y: number, here: number): number => { const u = x / cell, v = y / cell, i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j; return (node(i, j, here) * (1 - f) + node(i + 1, j, here) * f) * (1 - g) + (node(i, j + 1, here) * (1 - f) + node(i + 1, j + 1, here) * f) * g; };
  const add = (x: number, y: number): number => { X.push(x); Y.push(y); const u = under(x, y); Z.push(u ? u.z : NaN); K.push(u ? slope(x, y, u.lean) : 1); return X.length - 1; };
  for (const e of ex) {
    const x: number[] = [], y: number[] = [], ids = flat(e).map((l) => l.map((p) => { x.push(p.x / SCALE); y.push(p.y / SCALE); return x.length - 1; })), t = triangulate(x, y, ids), at = x.map((v, i) => add(v, y[i]));
    for (let i = 0; i < t.length; i += 3) todo.push([at[t[i]], at[t[i + 1]], at[t[i + 2]]]);
  }
  /** Middle of an edge that has to be split, or −1. Asked twice, once from either side, it answers the same. */
  const split = (a: number, b: number): number => {
    const key = a < b ? a * 4194304 + b : b * 4194304 + a, was = mids.get(key);
    if (was !== undefined) return was;
    const l = Math.hypot(X[a] - X[b], Y[a] - Y[b]);
    let m = -1;
    if (l > fine && X.length < 70000) { const i = add((X[a] + X[b]) / 2, (Y[a] + Y[b]) / 2), d = Math.abs(Z[i] - (Z[a] + Z[b]) / 2), none = +Number.isNaN(Z[a]) + +Number.isNaN(Z[b]) + +Number.isNaN(Z[i]); if (l > coarse || (none ? none < 3 : d > (l > coarse / 3 ? 0.02 : 0.04) || (l > coarse / 3 && Math.abs(to(K[i]) - (to(K[a]) + to(K[b])) / 2) > 0.03))) m = i; }
    mids.set(key, m);
    return m;
  };
  while (todo.length) {
    const t = todo.pop()!, m = [split(t[0], t[1]), split(t[1], t[2]), split(t[2], t[0])], n = m.filter((v) => v >= 0).length;
    if (!n) { tris.push(t); continue; }
    if (n === 3) { todo.push([t[0], m[0], m[2]], [m[0], t[1], m[1]], [m[2], m[1], t[2]], [m[0], m[1], m[2]]); continue; }
    const k = n === 1 ? m.findIndex((v) => v >= 0) : (m.findIndex((v) => v < 0) + 1) % 3, [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]], p = m[k], q = m[(k + 1) % 3];
    if (n === 1) todo.push([a, p, c], [p, b, c]); else todo.push([p, b, q], [a, p, q], [a, q, c]);
  }
  if (X.length >= 70000 && fine < coarse) return wrapped(ex, under, from, to, coarse, fine * 1.8, deep); // a rough surface: every hair would cost more than it shows
  const size = ([a, b, c]: number[]): number => ((X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a])) / 2;
  let all = 0, kept = tris.filter((t) => {
    const s = size(t); all += s;
    const z = t.map((i) => Z[i]), drop = Math.max(...z) - Math.min(...z), l = Math.max(...t.map((i, k) => Math.hypot(X[i] - X[t[(k + 1) % 3]], Y[i] - Y[t[(k + 1) % 3]])));
    return drop >= 0 && !(drop > 0.5 && drop > l * 7); // NaN fails too
  });
  // What lies far below a cliff is the inside of a hole, not a surface to write on.
  {
    const up = Int32Array.from(X, (_, i) => i), find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, near = new Map<number, number>(), on = new Set(kept), sides = new Set<number>();
    for (const [a, b, c] of kept) { up[find(a)] = find(b); up[find(b)] = find(c); }
    for (const t of kept) for (const i of t) sides.add(i);
    for (const t of tris) if (!on.has(t)) for (const i of t) for (const j of t) { if (!sides.has(i) || !sides.has(j) || Z[i] >= Z[j]) continue; const r = find(i); if (r !== find(j)) near.set(r, Math.min(near.get(r) ?? Infinity, Z[j] - Z[i])); }
    const area = new Map<number, number>();
    for (const t of kept) { const r = find(t[0]); area.set(r, (area.get(r) ?? 0) + size(t)); }
    kept = kept.filter((t) => { const r = find(t[0]); return (near.get(r) ?? 0) <= deep && area.get(r)! > 0.04; });
  }
  // Two pieces must not hang together by a single corner.
  const E = (a: number, b: number): number => a * 4194304 + b;
  let rim: [number, number][] = [];
  for (let round = 0; round < 30; round++) {
    const has = new Set(kept.flatMap((t) => t.map((a, k) => E(a, t[(k + 1) % 3])))), out = new Map<number, number>();
    rim = [];
    for (const t of kept) t.forEach((a, k) => { const b = t[(k + 1) % 3]; if (!has.has(E(b, a))) { rim.push([a, b]); out.set(a, (out.get(a) ?? 0) + 1); } });
    const bad = new Set([...out].filter(([, n]) => n > 1).map(([v]) => v));
    if (!bad.size) break;
    kept = kept.filter((t) => !t.some((v) => bad.has(v)));
  }
  // Even out how steep it is from corner to corner, so the top of a letter runs smoothly over an edge.
  let lean = Float64Array.from(K);
  for (let round = 0; round < 2; round++) { const s = lean.slice(), n = new Float64Array(X.length).fill(1); for (const t of kept) for (const i of t) for (const j of t) if (i !== j) { s[i] += lean[j]; n[i]++; } lean = s.map((v, i) => v / n[i]); }
  const lo = new Float64Array(X.length), hi = new Float64Array(X.length), span: [number, number] = [Infinity, -Infinity];
  let left = 0;
  for (const t of kept) { left += size(t); for (const i of t) if (!hi[i] && !lo[i]) { lo[i] = Z[i] + from(lean[i]); hi[i] = Z[i] + to(lean[i]); span[0] = Math.min(span[0], Z[i]); span[1] = Math.max(span[1], Z[i]); } }
  const mesh = new Float32Array((kept.length * 2 + rim.length * 2) * 9);
  let o = 0;
  const put = (i: number, z: Float64Array): void => { mesh[o++] = X[i]; mesh[o++] = Y[i]; mesh[o++] = z[i]; };
  for (const [a, b, c] of kept) { put(a, hi); put(b, hi); put(c, hi); put(a, lo); put(c, lo); put(b, lo); }
  for (const [a, b] of rim) { put(a, lo); put(b, lo); put(b, hi); put(a, lo); put(b, hi); put(a, hi); }
  return { mesh, lost: all ? Math.max(0, 1 - left / all) : 1, span: left ? span : [0, 0] };
}
export function moved(P: Float32Array, m: ArrayLike<number>): Float32Array { const o = new Float32Array(P.length); for (let i = 0; i < P.length; i += 3) for (let r = 0; r < 3; r++) o[i + r] = m[r] * P[i] + m[4 + r] * P[i + 1] + m[8 + r] * P[i + 2] + m[12 + r]; return o; }
/** Closed, every edge shared by two triangles, wound outward. */
export function isClosed(P: Float32Array): boolean { const s = buildMesh(P).stats; return s.openEdges === 0 && s.flippedTriangles === 0 && s.volume > 0; }

/* ------------------------------------------------------------------ */
/* Old lettering in imported meshes                                     */
/* ------------------------------------------------------------------ */
interface Piece { tris: number[]; box: [number, number, number, number]; pts: [number, number][]; lo: number; hi: number }
export interface Relief {
  face: Face;
  tris: Set<number>;
  /** text plane for the replacement: middle of the old letters, x along the line */
  frame: number[];
  width: number; height: number;
  /** height of one line; smaller than `height` when there are several */
  line: number;
  mode: 'emboss' | 'engrave' | 'cutout'; depth: number;
}
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (T: Topo, t: number, k: number): V3 => [T.pos[t * 9 + k * 3], T.pos[t * 9 + k * 3 + 1], T.pos[t * 9 + k * 3 + 2]];

/** Everything that stands on, sinks into or passes through one flat face, piece by piece. */
function piecesOn(T: Topo, f: Face, u: V3, v: V3): Piece[] {
  const n = f.normal, d = dot(at(T, f.tris[0], 0), n), done = new Uint8Array(T.n), out: Piece[] = [], extra = withDetails(T, f).tris.slice(f.tris.length), isDetail = new Uint8Array(T.n);
  for (const t of extra) isDetail[t] = 1;
  const collect = (t0: number, stop: (t: number) => boolean, max: number): number[] | null => {
    const l = [t0], seen = new Set(l);
    for (let i = 0; i < l.length; i++) for (let k = 0; k < 3; k++) { const c = T.nb[l[i] * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3); if (q >= 0 && !f.mask[q] && !stop(q) && !seen.has(q)) { seen.add(q); l.push(q); if (l.length > max) return null; } }
    return l;
  };
  const note = (tris: number[]): void => {
    const p: Piece = { tris, box: [Infinity, Infinity, -Infinity, -Infinity], pts: [], lo: 0, hi: 0 };
    for (const t of tris) { done[t] = 1; for (let k = 0; k < 3; k++) { const q = at(T, t, k), x = dot(q, u), y = dot(q, v), z = dot(q, n) - d; p.box = [Math.min(p.box[0], x), Math.min(p.box[1], y), Math.max(p.box[2], x), Math.max(p.box[3], y)]; p.pts.push([x, y]); p.lo = Math.min(p.lo, z); p.hi = Math.max(p.hi, z); } }
    out.push(p);
  };
  for (const e of f.edges) {
    if (e.tri < 0 || done[e.tri]) continue;
    if (isDetail[e.tri]) { const l = collect(e.tri, () => false, T.n); if (l) note(l); continue; }
    // Cut right through: the walls end at a face looking the other way.
    if (T.nor[e.tri * 3] * n[0] + T.nor[e.tri * 3 + 1] * n[1] + T.nor[e.tri * 3 + 2] * n[2] > 0.3) continue;
    const l = collect(e.tri, (t) => T.nor[t * 3] * n[0] + T.nor[t * 3 + 1] * n[1] + T.nor[t * 3 + 2] * n[2] < -0.98, 6000);
    if (l && !l.includes(-1)) note(l);
  }
  // The outside walls of the part look like a cut-through piece too; they enclose the whole face.
  const W = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of f.tris) for (let k = 0; k < 3; k++) { const q = at(T, t, k), x = dot(q, u), y = dot(q, v); W[0] = Math.min(W[0], x); W[1] = Math.min(W[1], y); W[2] = Math.max(W[2], x); W[3] = Math.max(W[3], y); }
  return out.filter((p) => !(p.box[0] <= W[0] + 1e-3 && p.box[2] >= W[2] - 1e-3) && !(p.box[1] <= W[1] + 1e-3 && p.box[3] >= W[3] - 1e-3) && Math.max(p.hi, -p.lo) > 0.02);
}

/**
 * Old lettering at a tapped triangle, or inside a box (4 corners given as points on the face).
 * Tapping one letter takes in its neighbours: pieces that are close, and raised or sunk alike.
 */
export function findRelief(T: Topo, tri: number, spot: V3, right: V3, box?: V3[]): Relief | null {
  // Candidates for the plain surface: flat faces around the tapped spot, largest first.
  const near = new Map<number, number>(), queue = [tri], seen = new Set(queue);
  for (let i = 0; i < queue.length && queue.length < 6000; i++) { const t = queue[i]; if (!near.has(T.flat[t]) || T.area[t] > T.area[near.get(T.flat[t])!]) near.set(T.flat[t], t); for (let k = 0; k < 3; k++) { const c = T.nb[t * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3); if (q >= 0 && !seen.has(q)) { seen.add(q); queue.push(q); } } }
  const faces: [number, number][] = box ? [[T.flat[tri], tri]] : [...near].sort((a, b) => T.flatArea[b[0]] - T.flatArea[a[0]]).slice(0, 14);
  for (const [, t] of faces) {
    const f = faceAt(T, t, spot, 0), n = f.normal, r = unit([right[0] - dot(right, n) * n[0], right[1] - dot(right, n) * n[1], right[2] - dot(right, n) * n[2]]), u: V3 = Number.isFinite(r[0]) && Math.hypot(...r) > 0.5 ? r : unit(Math.abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : [1, 0, 0]), v = cross(n, u);
    const all = piecesOn(T, f, u, v);
    if (!all.length) continue;
    let take: Piece[];
    if (box) {
      const q = box.map((p) => [dot(p, u), dot(p, v)]), inside = (x: number, y: number): boolean => { let w = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i][1] > y !== q[j][1] > y && x < ((q[j][0] - q[i][0]) * (y - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) w = !w; return w; };
      take = all.filter((p) => inside((p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2));
    } else {
      const first = all.find((p) => p.tris.includes(tri)) ?? (f.mask[tri] ? all.find((p) => { const x = dot(spot, u), y = dot(spot, v); return x > p.box[0] && x < p.box[2] && y > p.box[1] && y < p.box[3]; }) : undefined);
      if (!first) continue;
      take = [first];
      const kind = (p: Piece): boolean => p.hi > -p.lo, level = Math.max(first.hi, -first.lo);
      for (let i = 0; i < take.length; i++) for (const p of all) {
        if (take.includes(p) || kind(p) !== kind(first) || Math.abs(Math.max(p.hi, -p.lo) - level) > Math.max(0.15, level * 0.3)) continue;
        const a = take[i].box, b = p.box, dx = Math.max(a[0] - b[2], b[0] - a[2], 0), dy = Math.max(a[1] - b[3], b[1] - a[3], 0), h = Math.max(a[3] - a[1], b[3] - b[1], a[2] - a[0], b[2] - b[0]);
        if (Math.hypot(dx, dy) < h * 0.75) take.push(p);
      }
    }
    if (!take.length) continue;
    const tris = new Set(take.flatMap((p) => p.tris)), raised = take.filter((p) => p.hi > -p.lo).length * 2 >= take.length, D = Math.max(...take.map((p) => (raised ? p.hi : -p.lo))), wide = lineOf(take.flatMap((p) => p.pts));
    const c = Math.cos(wide.angle), s = Math.sin(wide.angle), X: V3 = [0, 1, 2].map((i) => u[i] * c + v[i] * s) as V3, Y = cross(n, X), h = dot(at(T, f.tris[0], 0), n), O: V3 = [0, 1, 2].map((i) => u[i] * wide.x + v[i] * wide.y + n[i] * h) as V3;
    // Cut through when the letters open on the far side as well.
    const through = !raised && take.some((p) => p.tris.every((t2) => T.nor[t2 * 3] * n[0] + T.nor[t2 * 3 + 1] * n[1] + T.nor[t2 * 3 + 2] * n[2] < 0.5));
    return { face: f, tris, frame: [...X, 0, ...Y, 0, ...n, 0, ...O, 1], width: wide.w, height: wide.h, line: lineHeight(take, wide.angle), mode: raised ? 'emboss' : through ? 'cutout' : 'engrave', depth: Math.round(D * 100) / 100 };
  }
  return null;
}
/** Height of the tallest row of letters; rows are what a gap runs right across. */
function lineHeight(take: Piece[], a: number): number {
  const c = Math.cos(a), s = Math.sin(a), spans = take.map((p) => { let lo = Infinity, hi = -Infinity; for (const [x, y] of p.pts) { const v = y * c - x * s; lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; }).sort((p, q) => p[0] - q[0]), rows: number[][] = [];
  for (const [lo, hi] of spans) { const r = rows[rows.length - 1]; if (r && lo < r[1]) r[1] = Math.max(r[1], hi); else rows.push([lo, hi]); }
  return Math.max(...rows.map((r) => r[1] - r[0]));
}
/** Tightest rectangle around points; its long side is the line of writing, turned to read left to right. */
export function lineOf(p: [number, number][]): { angle: number; w: number; h: number; x: number; y: number } {
  const fit = (a: number): { a: number; w: number; h: number; x: number; y: number } => { const c = Math.cos(a), s = Math.sin(a); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const [x, y] of p) { const q = x * c + y * s, r = y * c - x * s; x0 = Math.min(x0, q); x1 = Math.max(x1, q); y0 = Math.min(y0, r); y1 = Math.max(y1, r); } const mx = (x0 + x1) / 2, my = (y0 + y1) / 2; return { a, w: x1 - x0, h: y1 - y0, x: mx * c - my * s, y: mx * s + my * c }; };
  let best = fit(0);
  const straight = best.w * best.h;
  for (let k = 1; k < 90; k++) { const f = fit((k * Math.PI) / 180); if (f.w * f.h < Math.min(best.w * best.h, straight * 0.9)) best = f; }
  let r = best;
  if (best.h > best.w * 1.6) r = fit(best.a - Math.PI / 2);
  if (Math.cos(r.a) < -1e-6) r = fit(r.a + Math.PI);
  return { angle: r.a, w: r.w, h: r.h, x: r.x, y: r.y };
}
/** Take the letters off and close every opening flush with the surface around it. */
export function eraseRelief(T: Topo, r: Relief, paint?: Uint8Array): { positions: Float32Array; paint?: Uint8Array } {
  const out: number[] = [], colour: number[] = [];
  for (let t = 0; t < T.n; t++) if (!r.tris.has(t)) { for (let k = 0; k < 9; k++) out.push(T.pos[t * 9 + k]); if (paint) colour.push(paint[t]); }
  // Openings: edges of remaining triangles whose neighbour is gone, by the flat face they lie in.
  const sides = new Map<number, Face['edges']>();
  for (const t0 of r.tris) for (let k = 0; k < 3; k++) {
    const c = T.nb[t0 * 3 + k], q = c < 0 ? -1 : Math.floor(c / 3);
    if (q < 0 || r.tris.has(q)) continue;
    const id = T.flat[q], a = T.vid[q * 3 + (c % 3)], b = T.vid[q * 3 + (((c % 3) + 1) % 3)], l = sides.get(id) ?? sides.set(id, []).get(id)!;
    l.push({ a, b, up: false, square: true, tri: t0 });
  }
  for (const [id, edges] of sides) {
    let big = -1;
    for (let t = 0; t < T.n; t++) if (T.flat[t] === id && !r.tris.has(t) && (big < 0 || T.area[t] > T.area[big])) big = t;
    const n: V3 = [T.nor[big * 3], T.nor[big * 3 + 1], T.nor[big * 3 + 2]], u = unit(Math.abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : cross([1, 0, 0], n)), v = cross(n, u);
    for (const l of loopsOf({ ...r.face, edges })) {
      const P = l.verts.map((i) => { const c = T.corners[T.start[i]] * 3; return [T.pos[c], T.pos[c + 1], T.pos[c + 2]] as V3; }).reverse(); // the opening lies on the other side of its rim
      for (const i of triangulate(P.map((p) => dot(p, u)), P.map((p) => dot(p, v)), [P.map((_, k) => k)])) out.push(...P[i]);
      if (paint) while (colour.length < out.length / 9) colour.push(paint[big]);
    }
  }
  return { positions: new Float32Array(out), paint: paint && Uint8Array.from(colour) };
}
