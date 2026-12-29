/**
 * readText.ts: which words stand on a model, and in which font.
 *
 * The letters come in as a picture seen straight from above. Each letter is shrunk to 16 × 16
 * dots and compared with every letter of every font in the library (glyphSheet.ts holds those as
 * the same kind of small picture). The few best fonts then write the whole text again, and the
 * one that covers the picture best wins. Joined-up lettering has no separate letters to compare;
 * there the letters are laid along the line one after the other until all of it is covered.
 */
import type { Font } from 'opentype.js';
import { ExPoly, flat, SCALE } from '../engine/geom';
import { Fit, glyphShape, outlineOf } from './textBuilder';

export const CHARS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join('');
const N = 16, WORDS = 8;
/** All letters of one font as small pictures. Lengths are shares of the height of a capital. */
export interface Sheet { id: string; /** left, bottom, right, top of each character; NaN if missing */ box: Float32Array; pen: Float32Array; bits: Uint32Array; space: number }

/* ------------------------------------------------------------------ */
/* Pictures                                                             */
/* ------------------------------------------------------------------ */
/** Dots, bottom row first; `k` dots per mm, dot 0 begins at x0, y0. */
export interface Mask { w: number; h: number; d: Uint8Array; k: number; x0: number; y0: number; /** true size in mm; the dots reach a little further */ W: number; H: number }
type Rect = [number, number, number, number];
type Line = [number, number, number, number];

function fillLines(l: Line[], b: Rect, k: number): Mask {
  const w = Math.max(1, Math.ceil((b[2] - b[0]) * k)), h = Math.max(1, Math.ceil((b[3] - b[1]) * k)), d = new Uint8Array(w * h), rows: number[][] = Array.from({ length: h }, () => []);
  for (const [x0, y0, x1, y1] of l) {
    if (y0 === y1) continue;
    const a = Math.min(y0, y1), c = Math.max(y0, y1);
    for (let r = Math.max(0, Math.ceil((a - b[1]) * k - 0.5)); r < h; r++) { const y = b[1] + (r + 0.5) / k; if (y >= c) break; if (y >= a) rows[r].push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0)); }
  }
  rows.forEach((q, r) => { q.sort((m, n) => m - n); for (let i = 0; i + 1 < q.length; i += 2) for (let x = Math.max(0, Math.ceil((q[i] - b[0]) * k - 0.5)), e = Math.min(w - 1, Math.floor((q[i + 1] - b[0]) * k - 0.5)); x <= e; x++) d[r * w + x] = 1; });
  return { w, h, d, k, x0: b[0], y0: b[1], W: b[2] - b[0], H: b[3] - b[1] };
}
const linesOf = (ex: ExPoly[]): Line[] => ex.flatMap((e) => flat(e).flatMap((p) => p.map((q, i): Line => { const n = p[(i + 1) % p.length]; return [q.x / SCALE, q.y / SCALE, n.x / SCALE, n.y / SCALE]; })));
function rectOf(l: Line[]): Rect { const b: Rect = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of l) for (const i of [0, 2]) { b[0] = Math.min(b[0], q[i]); b[1] = Math.min(b[1], q[i + 1]); b[2] = Math.max(b[2], q[i]); b[3] = Math.max(b[3], q[i + 1]); } return b; }
/** Lettering as triangles (6 numbers each) or as its rim (4 numbers a side), turned by `a` first. */
export interface Shape { tris?: Float64Array; rim?: Float64Array }
function draw(s: Shape, a: number, dots: number): Mask | null {
  const c = Math.cos(a), n = Math.sin(a), src = s.tris ?? s.rim!, P = new Float64Array(src.length), b: Rect = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < src.length; i += 2) { const x = src[i] * c + src[i + 1] * n, y = src[i + 1] * c - src[i] * n; P[i] = x; P[i + 1] = y; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  if (!(b[2] > b[0] && b[3] > b[1])) return null;
  const k = Math.min(dots / (b[3] - b[1]), 1800 / (b[2] - b[0]));
  if (s.rim) { const l: Line[] = []; for (let i = 0; i < P.length; i += 4) l.push([P[i], P[i + 1], P[i + 2], P[i + 3]]); return fillLines(l, b, k); }
  const w = Math.max(1, Math.ceil((b[2] - b[0]) * k)), h = Math.max(1, Math.ceil((b[3] - b[1]) * k)), d = new Uint8Array(w * h);
  for (let i = 0; i < P.length; i += 6) {
    const y0 = Math.min(P[i + 1], P[i + 3], P[i + 5]), y1 = Math.max(P[i + 1], P[i + 3], P[i + 5]);
    for (let r = Math.max(0, Math.ceil((y0 - b[1]) * k - 0.5)); r < h; r++) {
      const y = b[1] + (r + 0.5) / k;
      if (y > y1) break;
      let lo = Infinity, hi = -Infinity;
      for (let e = 0; e < 6; e += 2) { const f = (e + 2) % 6, ya = P[i + e + 1], yb = P[i + f + 1]; if (ya === yb || y < Math.min(ya, yb) || y > Math.max(ya, yb)) continue; const x = P[i + e] + ((P[i + f] - P[i + e]) * (y - ya)) / (yb - ya); lo = Math.min(lo, x); hi = Math.max(hi, x); }
      for (let x = Math.max(0, Math.ceil((lo - b[0]) * k - 0.51)), e = Math.min(w - 1, Math.floor((hi - b[0]) * k - 0.49)); x <= e; x++) d[r * w + x] = 1;
    }
  }
  return { w, h, d, k, x0: b[0], y0: b[1], W: b[2] - b[0], H: b[3] - b[1] };
}
/** Shrink what `on` finds in a box to 16 × 16 dots. */
function shrink(m: Mask, x0: number, y0: number, x1: number, y1: number, on: (i: number) => boolean, out: Uint32Array, at: number): void {
  const S = 4, sx = (x1 - x0) / (N * S), sy = (y1 - y0) / (N * S);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    let n = 0;
    for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) { const x = Math.min(m.w - 1, Math.floor(x0 + (c * S + j + 0.5) * sx)), y = Math.min(m.h - 1, Math.floor(y0 + (r * S + i + 0.5) * sy)); if (on(y * m.w + x)) n++; }
    if (n * 2 >= S * S) { const b = r * N + c; out[at + (b >> 5)] |= 1 << (b & 31); }
  }
}
export function sheetOf(id: string, f: Font): Sheet {
  const s: Sheet = { id, box: new Float32Array(94 * 4).fill(NaN), pen: new Float32Array(94), bits: new Uint32Array(94 * WORDS), space: (glyphShape(f, ' ')?.advance ?? 3) / 10 };
  for (let i = 0; i < 94; i++) {
    const g = glyphShape(f, CHARS[i]);
    if (!g?.paths.length) continue;
    const l = linesOf([{ outer: g.paths[0], holes: g.paths.slice(1) } as ExPoly]), b = rectOf(l), k = 64 / Math.max(b[2] - b[0], b[3] - b[1]), m = fillLines(l, b, k);
    b.forEach((v, q) => { s.box[i * 4 + q] = v / 10; }); s.pen[i] = g.advance / 10;
    shrink(m, 0, 0, (b[2] - b[0]) * k, (b[3] - b[1]) * k, (q) => m.d[q] === 1, s.bits, i * WORDS);
  }
  return s;
}
const ones = (v: number): number => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

/* ------------------------------------------------------------------ */
/* Letters in the picture                                               */
/* ------------------------------------------------------------------ */
interface Mark { box: Rect; bits: Uint32Array; ink: number }
interface Row { marks: Mark[]; y0: number; y1: number }
function rowsOf(m: Mask): Row[] {
  const lab = new Int32Array(m.w * m.h), list: { box: Rect; ink: number; ids: number[] }[] = [], stack: number[] = [];
  for (let i = 0; i < lab.length; i++) {
    if (!m.d[i] || lab[i]) continue;
    const id = list.length + 1, b: Rect = [m.w, m.h, 0, 0];
    let ink = 0;
    lab[i] = id; stack.push(i);
    while (stack.length) { const q = stack.pop()!, x = q % m.w, y = (q - x) / m.w; ink++; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy, n = v * m.w + u; if (u >= 0 && v >= 0 && u < m.w && v < m.h && m.d[n] && !lab[n]) { lab[n] = id; stack.push(n); } } }
    list.push({ box: b, ink, ids: [id] });
  }
  const most = Math.max(...list.map((q) => q.ink)), real = list.filter((q) => q.ink > Math.max(3, most * 0.004));
  if (!real.length || real.length > 160) return [];
  // Rows are what a gap runs right across; a row of dots belongs to the letters under it.
  const spans: [number, number][] = [];
  for (const q of real.slice().sort((a, b) => a.box[1] - b.box[1])) { const r = spans[spans.length - 1]; if (r && q.box[1] < r[1]) r[1] = Math.max(r[1], q.box[3]); else spans.push([q.box[1], q.box[3]]); }
  const tall = Math.max(...spans.map((s) => s[1] - s[0]));
  for (let i = 0; i < spans.length && spans.length > 1; ) { if (spans[i][1] - spans[i][0] >= tall * 0.42) { i++; continue; } const j = i === 0 ? 1 : i === spans.length - 1 ? i - 1 : spans[i][0] - spans[i - 1][1] <= spans[i + 1][0] - spans[i][1] ? i - 1 : i + 1; spans[j] = [Math.min(spans[i][0], spans[j][0]), Math.max(spans[i][1], spans[j][1])]; spans.splice(i, 1); }
  return spans.reverse().map(([y0, y1]) => {
    const l = real.filter((q) => q.box[1] >= y0 && q.box[3] <= y1).sort((a, b) => a.box[0] - b.box[0]);
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { // the dot of an i, both halves of a colon
      const a = l[i].box, b = l[j].box, over = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
      if (over < 0.4 * Math.min(a[2] - a[0], b[2] - b[0]) || Math.min(a[3], b[3]) > Math.max(a[1], b[1])) continue;
      l[i] = { box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], ink: l[i].ink + l[j].ink, ids: [...l[i].ids, ...l[j].ids] };
      l.splice(j, 1); j = i;
    }
    return { y0, y1, marks: l.map((q) => { const bits = new Uint32Array(WORDS), own = new Set(q.ids); shrink(m, ...q.box, (i) => own.has(lab[i]), bits, 0); return { box: q.box, ink: q.ink, bits }; }) };
  });
}

/* ------------------------------------------------------------------ */
/* Matching                                                             */
/* ------------------------------------------------------------------ */
interface Guess { sheet: Sheet; cost: number; /** height of a capital, dots */ cap: number; rows: number[][]; base: number[] }
function match(s: Sheet, rows: Row[], known: string[] | null): Guess | null {
  const D = rows.map((r) => r.marks.map((q) => {
    const c = new Float32Array(94).fill(9), ratio = Math.log((q.box[2] - q.box[0]) / (q.box[3] - q.box[1]));
    for (let i = 0; i < 94; i++) { const g = i * 4; if (!(s.box[g + 2] > s.box[g])) continue; let d = 0; for (let w = 0; w < WORDS; w++) d += ones(q.bits[w] ^ s.bits[i * WORDS + w]); c[i] = d / 256 + Math.min(0.4, 0.3 * Math.abs(ratio - Math.log((s.box[g + 2] - s.box[g]) / (s.box[g + 3] - s.box[g + 1])))); }
    return c;
  }));
  if (known) rows.forEach((r, i) => r.marks.forEach((_, j) => { const w = CHARS.indexOf(known[i][j]); D[i][j] = D[i][j].map((v, c) => (c === w ? v : 9)); }));
  /** heights the tallest marks would give a capital, with the line each stands on */
  const seeds = (i: number): { cap: number; base: number }[] => rows[i].marks.map((q, j) => ({ q, j })).sort((a, b) => b.q.box[3] - b.q.box[1] - a.q.box[3] + a.q.box[1]).slice(0, 3).flatMap(({ q, j }) => Array.from(D[i][j], (v, c) => ({ v, c })).sort((a, b) => a.v - b.v).slice(0, 3).filter((k) => k.v < 1).map(({ c }) => { const cap = (q.box[3] - q.box[1]) / (s.box[c * 4 + 3] - s.box[c * 4 + 1]); return { cap, base: q.box[1] - cap * s.box[c * 4 + 1] }; }));
  const row = (i: number, cap: number, base: number): { cost: number; pick: number[] } => {
    let cost = 0;
    const pick = rows[i].marks.map((q, j) => { let b = 9, at = -1; for (let c = 0; c < 94; c++) { if (D[i][j][c] >= b) continue; const v = D[i][j][c] + Math.min(0.5, Math.abs((q.box[3] - q.box[1]) / cap - s.box[c * 4 + 3] + s.box[c * 4 + 1])) + Math.min(0.5, Math.abs((q.box[1] - base) / cap - s.box[c * 4 + 1])); if (v < b) { b = v; at = c; } } cost += Math.min(b, 1.5); return at; });
    return { cost, pick };
  };
  let best: Guess | null = null;
  const lead = rows.reduce((a, r, i) => (r.y1 - r.y0 > rows[a].y1 - rows[a].y0 ? i : a), 0), n = rows.reduce((a, r) => a + r.marks.length, 0);
  for (const { cap, base } of seeds(lead)) {
    let cost = 0;
    const picks: number[][] = [], bases: number[] = [];
    for (let i = 0; i < rows.length; i++) {
      let r = i === lead ? { ...row(i, cap, base), base } : null;
      if (!r) for (const t of seeds(i)) { if (Math.abs(t.cap / cap - 1) > 0.2) continue; const u = row(i, cap, t.base); if (!r || u.cost < r.cost) r = { ...u, base: t.base }; }
      if (!r) { cost = Infinity; break; }
      cost += r.cost; picks.push(r.pick); bases.push(r.base);
    }
    if (cost / n < (best?.cost ?? 1)) best = { sheet: s, cost: cost / n, cap, rows: picks, base: bases };
  }
  return best;
}
/** Characters that look the same in many fonts: go by the neighbours. */
const TWINS = ['Il|1', 'O0o', 'S5s', 'Cc', 'Vv', 'Ww', 'Xx', 'Zz2', 'Uu', 'Pp', 'Kk', 'B8', "'`,", '-_'];
function settle(s: Sheet, rows: Row[], g: Guess): void {
  const all = g.rows.flat().map((c) => CHARS[c] ?? ''), sure = all.filter((c) => !TWINS.some((t) => t.includes(c)));
  const digits = sure.filter((c) => /\d/.test(c)).length > sure.filter((c) => /[a-z]/i.test(c)).length, lower = sure.some((c) => /[a-z]/.test(c));
  g.rows.forEach((r, i) => r.forEach((c, j) => {
    const t = TWINS.slice(0, 3).find((k) => k.includes(CHARS[c]));
    if (!t) return;
    const q = rows[i].marks[j], fits = (ch: string): boolean => { const k = CHARS.indexOf(ch) * 4, b = s.box; let d = 0; for (let w = 0; w < WORDS; w++) d += ones(q.bits[w] ^ s.bits[(k / 4) * WORDS + w]); return d < 30 && Math.abs((q.box[3] - q.box[1]) / g.cap - b[k + 3] + b[k + 1]) < 0.05 && Math.abs((q.box[2] - q.box[0]) / g.cap - b[k + 2] + b[k]) < 0.08; };
    const near = [j ? CHARS[r[j - 1]] : '', CHARS[r[j + 1]] ?? ''], num = near.some((n) => /[2-46-9]/.test(n)) || (digits && !near.some((n) => /[A-Za-z]/.test(n) && !'IlOoSs'.includes(n)));
    const first = j === 0, want = num ? { I: '1', O: '0', S: '5' }[t[0]]! : t[0] === 'I' ? (lower && !first ? 'lI' : 'I') : t[0] === 'O' ? 'O' : 'S';
    for (const ch of want) if (ch !== CHARS[c] && fits(ch)) { if (CHARS[c] === 'o' || CHARS[c] === 's') continue; r[j] = CHARS.indexOf(ch); break; } else if (ch === CHARS[c]) break;
  }));
}
/** Put the blanks back: a gap that is wider than the pen would move. */
function words(g: Guess, rows: Row[]): string {
  return rows.map((r, i) => {
    const s = g.sheet, extra = r.marks.slice(1).map((q, j) => { const a = g.rows[i][j], b = g.rows[i][j + 1]; return (q.box[0] - r.marks[j].box[2]) / g.cap - (s.pen[a] - s.box[a * 4 + 2] + s.box[b * 4]); });
    const usual = extra.slice().sort((x, y) => x - y)[Math.floor((extra.length - 1) * 0.4)] ?? 0, blank = Math.max(0.12, s.space);
    const over = Math.abs(usual) > 0.6 * blank && extra.length < 3 ? 0 : usual;
    return g.rows[i].map((c, j) => (j && extra[j - 1] - over > blank * 0.55 ? ' '.repeat(Math.max(1, Math.min(4, Math.round((extra[j - 1] - over) / blank)))) : '') + CHARS[c]).join('');
  }).join('\n');
}

const LETTERS = Array.from(CHARS, (c, i) => ({ c, i })).filter((q) => /[A-Za-z0-9&!?.,'-]/.test(q.c)).map((q) => q.i);
/** Lays letters of a font on the picture, one after the other, so that they stay on the writing and cover it. */
class Trail {
  private col: Float64Array;
  constructor(private m: Mask) { this.col = new Float64Array(m.w + 1); for (let x = 0; x < m.w; x++) { let n = 0; for (let y = 0; y < m.h; y++) n += m.d[y * m.w + x]; this.col[x + 1] = this.col[x] + n; } }
  ink(a: number, b: number): number { const c = (v: number): number => this.col[Math.max(0, Math.min(this.m.w, Math.round(v)))]; return c(b) - c(a); }
  /** share of a letter that lies on the writing; 0 once it is sure to stay under `floor` */
  lay(s: Sheet, c: number, pen: number, base: number, cap: number, floor: number): number {
    const b = c * 4, { m } = this, x0 = pen + s.box[b] * cap, y0 = base + s.box[b + 1] * cap, sx = ((s.box[b + 2] - s.box[b]) * cap) / N, sy = ((s.box[b + 3] - s.box[b + 1]) * cap) / N;
    let on = 0, off = 0;
    for (let w = 0; w < WORDS; w++) on += ones(s.bits[c * WORDS + w]);
    if (!on) return 0;
    const most = on * (1 - floor);
    for (let r = 0; r < N; r++) {
      const line = (s.bits[c * WORDS + (r >> 1)] >>> ((r & 1) * 16)) & 0xffff, y = Math.floor(y0 + (r + 0.5) * sy);
      for (let q = 0; q < N; q++) if ((line >>> q) & 1) { const x = Math.floor(x0 + (q + 0.5) * sx); if (x < 0 || y < 0 || x >= m.w || y >= m.h || !m.d[y * m.w + x]) if (++off > most) return 0; }
    }
    return 1 - off / on;
  }
  area(s: Sheet, c: number, cap: number): number { let n = 0; for (let w = 0; w < WORDS; w++) n += ones(s.bits[c * WORDS + w]); return (n / 256) * (s.box[c * 4 + 2] - s.box[c * 4]) * (s.box[c * 4 + 3] - s.box[c * 4 + 1]) * cap * cap; }
  /** Best run of letters between two columns. */
  run(s: Sheet, cap: number, base: number, x0: number, x1: number, first: number[] | null, wide = 8, every?: { t: number[]; cost: number }[]): { t: number[]; cost: number } | null {
    type B = { t: number[]; pen: number; end: number; sum: number; n: number; cover: number };
    const all = Math.max(1, this.ink(x0, x1)), rate = (q: B): number => q.sum / q.n - Math.abs(1 - q.cover / Math.max(1, this.ink(x0, q.end))) * 0.35;
    const put = (b: B | null, c: number, out: B[]): void => {
      const g = c * 4, at = b ? b.pen : x0 - s.box[g] * cap;
      if (!(s.box[g + 2] > s.box[g]) || at + s.box[g + 2] * cap > x1 + cap * 0.12) return;
      let v = 0, pen = at;
      for (const d of b ? [0, -0.05, 0.05] : [0]) { const q = this.lay(s, c, at + d * cap, base, cap, Math.max(0.78, v)); if (q > v) { v = q; pen = at + d * cap; } }
      if (v) out.push({ t: [...(b?.t ?? []), c], pen: pen + s.pen[c] * cap, end: pen + s.box[g + 2] * cap, sum: (b?.sum ?? 0) + v, n: (b?.n ?? 0) + 1, cover: (b?.cover ?? 0) + this.area(s, c, cap) });
    };
    let beam: B[] = [], done: { t: number[]; cost: number } | null = null;
    for (const c of first ?? LETTERS) put(null, c, beam);
    for (let step = 0; step < 26 && beam.length; step++) {
      const next: B[] = [];
      for (const b of beam.sort((p, q) => rate(q) - rate(p)).slice(0, wide)) {
        if (b.end > x1 - cap * 0.12) { const cost = 1 - b.sum / b.n + Math.abs(1 - b.cover / all) * 0.4 + (Math.abs(b.end - x1) / cap) * 0.5; every?.push({ t: b.t, cost }); if (!done || cost < done.cost) done = { t: b.t, cost }; }
        for (const c of LETTERS) put(b, c, next);
        const blank = Math.max(0.15, s.space) * cap;
        if (b.t[b.t.length - 1] !== -1 && b.pen + blank < x1 && this.ink(b.end + cap * 0.06, b.pen + blank * 0.8) === 0) for (const c of LETTERS) put({ ...b, t: [...b.t, -1], pen: b.pen + blank }, c, next);
      }
      beam = next;
    }
    return done;
  }
}
/** Joined-up writing, and letters made of loose pieces. */
function follow(m: Mask, sheets: Sheet[], until: number, wide = 4): Guess[] {
  const T = new Trail(m), out: Guess[] = [], todo: { s: Sheet; starts: { cap: number; base: number; c: number; v: number }[] }[] = [];
  for (const s of sheets) {
    const have = LETTERS.filter((c) => s.box[c * 4 + 2] > s.box[c * 4]), pack = (l: number[]): number[] => { const o: number[] = []; for (const v of l.sort((a, b) => a - b)) if (!o.length || v - o[o.length - 1] > 0.05) o.push(v); return o; };
    const tops = pack(have.map((c) => s.box[c * 4 + 3]).filter((v) => v > 0.55)), lows = pack(have.map((c) => s.box[c * 4 + 1]).filter((v) => v < 0.12)), starts: { cap: number; base: number; c: number; v: number }[] = [];
    for (const t of tops) for (const l of lows) {
      const cap = m.h / (t - l), base = -l * cap;
      for (const c of have) { if (s.box[c * 4 + 3] > t + 0.06 || s.box[c * 4 + 1] < l - 0.06) continue; const v = T.lay(s, c, -s.box[c * 4] * cap, base, cap, 0.86); if (v) starts.push({ cap, base, c, v: v - Math.max(0, 1 - T.area(s, c, cap) / (0.14 * cap * cap)) * 0.12 }); }
    }
    starts.sort((a, b) => b.v - a.v);
    if (starts.length) todo.push({ s, starts: starts.slice(0, 8) });
  }
  // Likeliest fonts first, for as long as nobody minds waiting.
  for (const { s, starts } of todo.sort((a, b) => b.starts[0].v - a.starts[0].v)) {
    if (performance.now() > until) break;
    let best: Guess | null = null;
    for (const q of starts) { const every: { t: number[]; cost: number }[] = [], r = T.run(s, q.cap, q.base, 0, m.w, [q.c], wide, every); if (wide > 4) { if (performance.now() > until) break; for (const e of every.sort((a, b) => a.cost - b.cost).slice(0, 24)) out.push({ sheet: s, cost: e.cost, cap: q.cap, rows: [e.t], base: [q.base] }); } else if (r && r.cost < (best?.cost ?? 0.45)) best = { sheet: s, cost: r.cost, cap: q.cap, rows: [r.t], base: [q.base] }; }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.cost - b.cost);
}
/** Neighbours that touch come in as one mark: take it apart with the letters of the font found for the rest. */
function split(g: Guess, m: Mask, rows: Row[]): { g: Guess; rows: Row[] } | null {
  const T = new Trail(m), s = g.sheet;
  let any = false;
  const picks: number[][] = [], marks = rows.map((r, i): Row => {
    const l: Mark[] = [], p: number[] = [];
    r.marks.forEach((q, j) => {
      const c = g.rows[i][j], w = (q.box[2] - q.box[0]) / g.cap;
      let d = 0;
      for (let k = 0; k < WORDS; k++) d += ones(q.bits[k] ^ s.bits[c * WORDS + k]);
      const alone = d / 256 < 0.13 && Math.abs(w - s.box[c * 4 + 2] + s.box[c * 4]) < 0.12, t = alone || w < 0.45 ? null : T.run(s, g.cap, g.base[i], q.box[0], q.box[2], null, 6);
      if (!t || t.t.length < 2 || t.t.includes(-1) || t.cost > 0.3) { l.push(q); p.push(c); return; }
      any = true;
      let pen = q.box[0] - s.box[t.t[0] * 4] * g.cap;
      for (const n of t.t) { l.push({ ...q, box: [pen + s.box[n * 4] * g.cap, q.box[1], pen + s.box[n * 4 + 2] * g.cap, q.box[3]] }); p.push(n); pen += s.pen[n] * g.cap; }
    });
    picks.push(p);
    return { ...r, marks: l };
  });
  return any ? { g: { ...g, rows: picks }, rows: marks } : null;
}

/* ------------------------------------------------------------------ */
/* Checking: write it again and compare                                 */
/* ------------------------------------------------------------------ */
export interface Reading {
  text: string; fontId: string;
  /** 0…1, how well this font covers the old letters */
  score: number;
  size: number; fit: Fit; alignment: 'left' | 'center' | 'right';
  /** turn and middle of the text in the frame the letters came in */
  angle: number; x: number; y: number;
  /** dots that differ, by column */
  miss?: Uint16Array;
}
function check(m: Mask, f: Font, text: string, angle: number, id: string, rows: Row[]): Reading | null {
  const { W, H } = m, many = rows.length > 1, look = { text, size: 10, alignment: 'center' as const, curveRadius: 0 };
  let fit: Fit = { wide: 1, track: 0, gap: 1.55 }, size = 10, alignment: Reading['alignment'] = 'center';
  if (many) {
    const spread = (v: (r: Row) => number): number => { const l = rows.map(v); return Math.max(...l) - Math.min(...l); }, L = (r: Row): number => r.marks[0].box[0], R = (r: Row): number => r.marks[r.marks.length - 1].box[2], a = [spread((r) => L(r) + R(r)) / 2, spread(L), spread(R)], q = a.indexOf(Math.min(...a));
    alignment = q === 1 ? 'left' : q === 2 ? 'right' : 'center';
  }
  const ink = (): { l: Line[]; b: Rect } | null => { const l = linesOf(outlineOf(f, { ...look, size, fit, alignment })); return l.length ? { l, b: rectOf(l) } : null; };
  let r = ink();
  if (!r) return null;
  // Height first (line by line if there are several), then width: stretched letters or wider spacing.
  if (many) { const one = outlineOf(f, { ...look, text: text.split('\n')[0] }), h = rectOf(linesOf(one)); if (!one.length) return null; size = (10 * (rows[0].y1 - rows[0].y0)) / m.k / (h[3] - h[1]); r = ink()!; const spare = H - (r.b[3] - r.b[1]); fit = { ...fit, gap: Math.max(0.6, 1.55 + spare / (rows.length - 1) / size) }; }
  else size = (10 * H) / (r.b[3] - r.b[1]);
  r = ink()!;
  const gaps = Math.max(...text.split('\n').map((q) => q.length)) - 1, over = W - (r.b[2] - r.b[0]);
  let best: Reading | null = null;
  for (const how of gaps > 0 ? ['none', 'wide', 'track'] : ['none', 'wide']) {
    if (how !== 'none' && Math.abs(over) < 0.004 * W) break;
    const g: Fit = how === 'wide' ? { ...fit, wide: W / (r.b[2] - r.b[0]) } : how === 'track' ? { ...fit, track: over / gaps / size } : fit;
    if (g.wide < 0.5 || g.wide > 2 || Math.abs(g.track) > 1.5) continue;
    const l = linesOf(outlineOf(f, { ...look, size, fit: g, alignment })), b = rectOf(l), cx = (b[0] + b[2]) / 2 - W / 2, cy = (b[1] + b[3]) / 2 - H / 2, t = fillLines(l, [cx, cy, cx + m.w / m.k - 1e-9, cy + m.h / m.k - 1e-9], m.k);
    const miss = new Uint16Array(m.w);
    let both = 0, any = 0;
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { const p = m.d[y * m.w + x], q = x < t.w && y < t.h ? t.d[y * t.w + x] : 0; both += p & q; any += p | q; miss[x] += p ^ q; }
    const score = both / any - (how === 'none' ? 0 : 0.004), px = m.x0 + W / 2, py = m.y0 + H / 2, c = Math.cos(angle), s = Math.sin(angle);
    if (!best || score > best.score) best = { text, fontId: id, score, size, fit: g, alignment, angle, x: px * c - py * s, y: px * s + py * c, miss };
  }
  return best;
}

/** Letters that are easily taken for one another. */
const MIXED: Record<string, string> = { a: 'dou', b: 'hko6', c: 'eo', d: 'uaqol', e: 'co', f: 't', g: 'qy9', h: 'nbkl', i: 'lj!', j: 'i', k: 'hbK', l: 'Ii1!', m: 'nw', n: 'rhumd', o: 'eacdOD0', p: 'nyP', q: 'gd', r: 'ntv', s: '5S', t: 'frlE', u: 'dnyahr', v: 'yru', w: 'vmW', y: 'uvgp', z: '2Z', A: 'R4', B: '8RED', C: 'GOc', D: 'O0dB', E: 'BFt', F: 'EP', G: 'C6O', H: 'NMK', I: 'lNH1!', J: 'jU', K: 'HXR', L: 'I', M: 'NH', N: 'HMK', O: 'D0QG', P: 'FRp', Q: 'O', R: 'KAB', S: '586s', T: 'I7', U: 'V', V: 'U', W: 'M', X: 'K', Y: 'V', Z: '2', 0: 'O6', 1: 'Il', 2: 'Z', 3: '85', 4: 'A', 5: 'S63', 6: 'G5', 8: 'B36', 9: 'g', '!': 'Iil1', '.': '', "'": '', '`': '', ',': '' };
const PAIRS: [string, string][] = [['II', 'H'], ['I1', 'H'], ['1h', 'H'], ['Ii', 'H'], ['ii', 'H'], ['Iv', 'N'], ['IV', 'N'], ['rn', 'm'], ['r.', 'n'], ['Ei', 'Bi'], ['i.', 'k'], ['HI', 'H'], ['CI', 'C'], ['mina', 'mma'], ['in', 'm'], ['oi', 'm'], ['ni', 'm'], ['iv', 'w'], ["'", ''], ['`', '']];

export interface Known { text: string; fonts: string[] }
/**
 * Read lettering. `angles` are the ways it may be turned, likeliest first. `known` holds the words
 * and font names if the file told them; then only the look has to be worked out.
 */
export function readText(shape: Shape, angles: number[], sheets: Sheet[], fontNow: (id: string) => Font | null, known?: Known, patience = 1000): Reading | null {
  const tries: { g: Guess; a: number; m: Mask; rows: Row[]; text: string; cost: number }[] = [], rest: { m: Mask; a: number }[] = [], lines = known?.text.split('\n').map((l) => l.replace(/\s/g, ''));
  const begun = performance.now(), late = (k: number): boolean => performance.now() - begun > patience * k;
  (patience < 500 ? angles.slice(0, 3) : angles).forEach((a, turn) => {
    if (turn && late(1.5)) return;
    let m = draw(shape, a, 72);
    if (!m) return;
    let rows = rowsOf(m);
    if (rows.length > 1) { m = draw(shape, a, Math.min(700, 64 * rows.length * 1.6))!; rows = rowsOf(m); }
    if (!rows.length || rows.reduce((n, r) => n + r.marks.length, 0) > 60) return;
    if (rows.length === 1) rest.push({ m, a });
    const fits = lines && lines.length === rows.length && lines.every((l, i) => l.length === rows[i].marks.length);
    if (lines && !fits) return;
    for (const s of sheets) { const g = match(s, rows, fits ? lines : null); if (g) { if (!known) settle(s, rows, g); tries.push({ g, a, m, rows, text: known?.text ?? words(g, rows), cost: g.cost + turn * 0.012 }); } }
  });
  const seen = new Set<string>(), tested: Reading[] = [];
  let best: Reading | null = null;
  const test = (id: string, text: string, m: Mask, a: number, rows: Row[], plus = 0): void => { const key = `${id}|${text}|${a}`; if (seen.has(key) || (best && late(2.4))) return; seen.add(key); const f = fontNow(id), r = f && check(m, f, text, a, id, rows); if (r) tested.push(r); if (r && r.score + plus > (best?.score ?? 0)) best = r; };
  if (known) for (const id of known.fonts) for (const { m, a } of rest.length ? rest : tries.slice(0, 1)) test(id, known.text, m, a, rowsOf(m), 0.05);
  tries.sort((a, b) => a.cost - b.cost);
  const good = (): boolean => (best?.score ?? 0) > 0.86;
  for (const t of tries.slice(0, 10)) test(t.g.sheet.id, t.text, t.m, t.a, t.rows);
  if (!good() && !known) for (const t of tries.slice(0, 6)) { const q = split(t.g, t.m, t.rows); if (q) test(t.g.sheet.id, words(q.g, q.rows), t.m, t.a, t.rows); }
  const stop = performance.now() + patience;
  if (!good() && !known) for (const { m, a } of rest.slice(0, 2)) { const rows = rowsOf(m); for (const g of follow(m, sheets, stop).slice(0, 12)) test(g.sheet.id, g.rows[0].map((c) => (c < 0 ? ' ' : CHARS[c])).join(''), m, a, rows, -0.02);
    // The font is settled sooner than the words: go over them again, slowly, with the best two.
    if (!good()) { const two = [...new Set([(best as Reading | null)?.fontId, ...tested.slice().sort((p, q) => q.score - p.score).map((q) => q.fontId)])].slice(0, 2); for (const id of two) { const s = sheets.find((q) => q.id === id); if (s) for (const g of follow(m, [s], performance.now() + patience * 0.6, 40).slice(0, 60)) test(id!, g.rows[0].map((c) => (c < 0 ? ' ' : CHARS[c])).join(''), m, a, rows, -0.02); } }
    if (good()) break; }
  // The right font by now, perhaps with a letter or two mistaken: swap doubtful ones while that covers more.
  const now = best as Reading | null, src = now && tries.concat(rest.map((q) => ({ ...q, g: null!, rows: [], text: '', cost: 0 }))).find((q) => q.a === now.angle);
  if (now && src && !known && now.score > 0.4 && now.score < 0.975) {
    const until = performance.now() + patience * 0.7, f = fontNow(now.fontId)!, rows = src.rows.length ? src.rows : rowsOf(src.m);
    let top = now;
    const go = (text: string): boolean => { if (!text.trim() || performance.now() > until) return false; const r = check(src.m, f, text, src.a, now.fontId, rows); if (!r || r.score < top.score + 0.004) return false; top = r; return true; };
    for (let again = true, n = 0; again && n < 3; n++) {
      again = false;
      const sh = sheets.find((q) => q.id === top.fontId), row = !top.text.includes('\n') && sh ? Array.from(top.text, (c) => (c === ' ' ? sh.space : sh.pen[CHARS.indexOf(c)] || 0.5)) : null, sum = row?.reduce((p, q) => p + q, 0) ?? 1, w = top.miss!.length;
      let at = 0;
      const wrong = Array.from(top.text, (_, i) => { if (!row) return 1; const x0 = Math.floor((at / sum) * w), x1 = Math.ceil(((at + row[i]) / sum) * w); at += row[i]; let e = 0; for (let x = x0; x < x1; x++) e += top.miss![x] ?? 0; return e / Math.max(1, x1 - x0) / src.m.h; });
      for (const i of wrong.map((_, k) => k).sort((p, q) => wrong[q] - wrong[p])) { if (wrong[i] < 0.012 || i >= top.text.length) continue; const c = top.text[i]; for (const q of (MIXED[c] ?? '') + (wrong[i] > 0.05 ? 'aeionrtlsudhmcgpybBCDEGHNRSUPMO023568' : '')) if (go(top.text.slice(0, i) + q + top.text.slice(i + 1))) again = true; if (/[^A-Za-z0-9\s]/.test(c) && go(top.text.slice(0, i) + top.text.slice(i + 1))) again = true; }
      for (const [x, y] of PAIRS) for (let i = top.text.indexOf(x); i >= 0; i = top.text.indexOf(x, i + 1)) if (go(top.text.slice(0, i) + y + top.text.slice(i + x.length))) again = true;
    }
    best = top;
  }
  if (known && !best) for (const { m, a } of rest.slice(0, 1)) for (const s of sheets.map((q) => ({ q, w: Array.from(known.text.replace(/\n/g, '')).reduce((n, c) => n + (c === ' ' ? q.space : q.pen[CHARS.indexOf(c)] || 0.6), 0) })).sort((p, q) => Math.abs(p.w - m.w / m.h) - Math.abs(q.w - m.w / m.h)).slice(0, 24)) test(s.q.id, known.text, m, a, rowsOf(m));
  if (best && !known) { // a font of capitals only: small letters look the same, so call them what they look like
    const b = best as Reading, sh = sheets.find((q) => q.id === b.fontId)!, twin = (c: string): boolean => { const x = CHARS.indexOf(c), y = CHARS.indexOf(c.toLowerCase()); let d = 0; for (let w = 0; w < WORDS; w++) d += ones(sh.bits[x * WORDS + w] ^ sh.bits[y * WORDS + w]); return d < 12 && Math.abs(sh.box[x * 4 + 3] - sh.box[y * 4 + 3]) < 0.05; };
    if (['D', 'R', 'E', 'A'].every(twin)) b.text = b.text.toUpperCase();
  }
  return best;
}
