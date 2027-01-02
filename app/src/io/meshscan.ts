/**
 * meshscan.ts: read the model file of a 3MF piece by piece.
 *
 * A detailed print is a hundred megabytes of XML. Handing that to the browser's XML reader takes
 * gigabytes, which a phone does not have. So the file is unpacked in small bites, corner and
 * triangle lists go straight into number arrays, and only what is left, a few kilobytes, is
 * returned as text for the XML reader.
 */
import { Inflate } from 'fflate';

export interface RawMesh { v: Float32Array; t: Uint32Array; /** filament painted on each triangle, as the slicer coded it */ codes?: (string | undefined)[]; /** the same for support paint, and with an S in front for seam paint */ marks?: (string | undefined)[]; /** property group and first index of a triangle, where given */ props?: Map<number, [string | null, number]> }

class Grow<T extends Float32Array | Uint32Array> {
  n = 0;
  constructor(private a: T) {}
  push(x: number, y: number, z: number): void { if (this.n + 3 > this.a.length) { const b = new (this.a.constructor as new (n: number) => T)(Math.ceil(this.a.length * 1.6)); b.set(this.a as never); this.a = b; } this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z; }
  done(): T { return this.a.slice(0, this.n) as T; }
}
const LT = 60, GT = 62, SLASH = 47, P10 = Array.from({ length: 23 }, (_, i) => 10 ** i);
const word = (b: Uint8Array, i: number, e: number): string => { let s = ''; for (; i < e; i++) s += String.fromCharCode(b[i]); return s; };
/** Number written in b[i…e). Up to 15 digits by hand, anything unusual by the browser. */
function num(b: Uint8Array, i: number, e: number): number {
  const from = i;
  let neg = false, m = 0, digits = 0, frac = 0, dot = false;
  while (i < e && b[i] <= 32) i++;
  if (b[i] === 45) { neg = true; i++; } else if (b[i] === 43) i++;
  for (; i < e; i++) { const c = b[i]; if (c >= 48 && c <= 57) { m = m * 10 + c - 48; if (m) digits++; if (dot) frac++; } else if (c === 46 && !dot) dot = true; else break; }
  if (i < e || digits > 15 || frac > 22) return Number(word(b, from, e));
  const v = frac ? m / P10[frac] : m;
  return neg ? -v : v;
}

export class ModelScan {
  readonly meshes: RawMesh[] = [];
  private text = '';
  private dec = new TextDecoder();
  private rest: Uint8Array | null = null;
  private where: 'text' | 'vertices' | 'triangles' = 'text';
  private v = new Grow(new Float32Array(3072)); private t = new Grow(new Uint32Array(3072));
  private codes: (string | undefined)[] | undefined; private marks: (string | undefined)[] | undefined; private props: RawMesh['props'];
  private names = new Map<number, string>();

  push(c: Uint8Array, last: boolean): void {
    let b = c;
    if (this.rest?.length) { b = new Uint8Array(this.rest.length + c.length); b.set(this.rest); b.set(c, this.rest.length); }
    this.rest = null;
    let i = 0, kept = 0; // text up to `i` that still has to be copied starts at `kept`
    for (;;) {
      let a = i;
      while (a < b.length && b[a] !== LT) a++;
      let e = a + 1;
      const note = b[a + 1] === 33 && b[a + 2] === 45; // a comment may hold anything
      if (note) while (e < b.length && !(b[e] === GT && b[e - 1] === 45 && b[e - 2] === 45 && e > a + 5)) e++;
      else for (let q = 0; e < b.length && (q || b[e] !== GT); e++) if (b[e] === 34 || b[e] === 39) q = q ? (b[e] === q ? 0 : q) : b[e];
      if (e >= b.length) { // the tag goes on in the next bite
        if (this.where === 'text') this.text += this.dec.decode(b.subarray(kept, last ? b.length : a), { stream: !last });
        this.rest = last ? null : b.slice(a);
        return;
      }
      i = e + 1;
      if (note) continue;
      if (this.where === 'text') {
        const list = this.list(b, a, e);
        if (!list) continue;
        if (b[e - 1] === SLASH) { if (list === 'triangles') this.meshes.push({ v: new Float32Array(0), t: new Uint32Array(0) }); continue; }
        this.text += this.dec.decode(b.subarray(kept, i), { stream: true });
        this.where = list;
        if (list === 'vertices') { this.v = new Grow(new Float32Array(3072)); this.t = new Grow(new Uint32Array(3072)); this.codes = undefined; this.marks = undefined; this.props = undefined; }
      } else if (b[a + 1] === SLASH) {
        if (this.list(b, a + 1, e) !== this.where) continue;
        if (this.where === 'triangles') this.meshes.push({ v: this.v.done(), t: this.t.done(), codes: this.codes, marks: this.marks, props: this.props });
        this.where = 'text'; kept = a;
      } else this.item(b, a, e);
    }
  }
  /** `<vertices` and `<triangles`, with or without a prefix. */
  private list(b: Uint8Array, a: number, e: number): 'vertices' | 'triangles' | null {
    let s = a + 1, q = s;
    for (; q < e && b[q] > 32 && b[q] !== SLASH; q++) if (b[q] === 58) s = q + 1;
    if (q - s !== 8 && q - s !== 9) return null;
    const w = word(b, s, q);
    return w === 'vertices' || w === 'triangles' ? w : null;
  }
  private item(b: Uint8Array, a: number, e: number): void {
    let x = 0, y = 0, z = 0, code: string | undefined, sup: string | undefined, pid: string | null = null, p1 = -1, i = a + 1;
    while (i < e && b[i] > 32) i++;
    while (i < e) {
      while (i < e && (b[i] <= 32 || b[i] === SLASH)) i++;
      const s = i;
      let local = i;
      for (; i < e && b[i] !== 61 && b[i] > 32; i++) if (b[i] === 58) local = i + 1;
      const n = i;
      while (i < e && b[i] !== 34 && b[i] !== 39) i++;
      const quote = b[i], from = ++i;
      while (i < e && b[i] !== quote) i++;
      if (n === s || i >= e) break;
      const c = b[local];
      if (this.where === 'vertices') { if (n - local === 1) { if (c === 120) x = num(b, from, i); else if (c === 121) y = num(b, from, i); else if (c === 122) z = num(b, from, i); } }
      else if (n - local === 2 && c === 118) { const v = num(b, from, i), k = b[local + 1]; if (k === 49) x = v; else if (k === 50) y = v; else if (k === 51) z = v; }
      else { const w = this.name(b, local, n); if (w === 'p1') p1 = num(b, from, i); else if (w === 'pid') pid = this.name(b, from, i); else if ((w === 'paint_color' || w === 'mmu_segmentation') && i > from) code = i - from < 6 ? this.name(b, from, i) : word(b, from, i); else if ((w === 'paint_supports' || w === 'custom_supports') && i > from) sup = i - from < 6 ? this.name(b, from, i) : word(b, from, i); else if ((w === 'paint_seam' || w === 'custom_seam') && i > from) sup ??= `S${word(b, from, i)}`; }
      i++;
    }
    if (this.where === 'vertices') { this.v.push(x, y, z); return; }
    const k = this.t.n / 3;
    this.t.push(x, y, z);
    if (code) (this.codes ??= [])[k] = code;
    if (sup) (this.marks ??= [])[k] = sup;
    if (p1 >= 0) (this.props ??= new Map()).set(k, [pid, p1]);
  }
  /** The same few short words come back a million times: make each only once. */
  private name(b: Uint8Array, s: number, e: number): string {
    if (e - s > 5) return word(b, s, e);
    let k = 1;
    for (let i = s; i < e; i++) k = k * 128 + (b[i] & 127);
    let w = this.names.get(k);
    if (w === undefined) this.names.set(k, (w = word(b, s, e)));
    return w;
  }
  xml(): string { return this.text; }
}

/** Where each file in a ZIP archive begins, without unpacking any. */
export interface Entry { name: string; method: number; data: Uint8Array; size: number }
export function entriesOf(zip: Uint8Array): Entry[] {
  const d = new DataView(zip.buffer, zip.byteOffset, zip.byteLength), out: Entry[] = [];
  let e = zip.length - 22;
  while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('no directory');
  let n = d.getUint16(e + 10, true), at = d.getUint32(e + 16, true);
  if (at === 0xffffffff || n === 0xffff) { const q = Number(d.getBigUint64(e - 20 + 8, true)); n = Number(d.getBigUint64(q + 32, true)); at = Number(d.getBigUint64(q + 48, true)); }
  for (let i = 0; i < n; i++) {
    if (d.getUint32(at, true) !== 0x02014b50) throw new Error('damaged directory');
    const nl = d.getUint16(at + 28, true), xl = d.getUint16(at + 30, true), cl = d.getUint16(at + 32, true), name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nl));
    let packed = d.getUint32(at + 20, true), size = d.getUint32(at + 24, true), off = d.getUint32(at + 42, true);
    for (let x = at + 46 + nl, end = x + xl; x + 4 <= end; x += 4 + d.getUint16(x + 2, true)) if (d.getUint16(x, true) === 1) { let k = x + 4; const big = (): number => { const v = Number(d.getBigUint64(k, true)); k += 8; return v; }; if (size === 0xffffffff) size = big(); if (packed === 0xffffffff) packed = big(); if (off === 0xffffffff) off = big(); }
    const from = off + 30 + d.getUint16(off + 26, true) + d.getUint16(off + 28, true);
    if (from + packed > zip.length) throw new Error('cut short');
    out.push({ name, method: d.getUint16(at + 10, true), data: zip.subarray(from, from + packed), size });
    at += 46 + nl + xl + cl;
  }
  return out;
}
/** Unpack a file bite by bite. */
export function unpack(e: Entry, take: (b: Uint8Array, last: boolean) => void): void {
  const BITE = 1 << 16;
  if (e.method === 0) { for (let i = 0; i < e.data.length || i === 0; i += BITE) take(e.data.subarray(i, i + BITE), i + BITE >= e.data.length); return; }
  if (e.method !== 8) throw new Error('packed in an unknown way');
  const f = new Inflate(take);
  for (let i = 0; i < e.data.length || i === 0; i += BITE) f.push(e.data.subarray(i, i + BITE), i + BITE >= e.data.length);
}
