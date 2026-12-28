import { ImportedObject } from './types';

/** Binary and ASCII STL. Binary files often start with "solid" too, so trust the byte count, not the header. */
export function parseSTL(buf: ArrayBuffer, name: string): ImportedObject {
  const o = read(buf, name);
  for (const v of o.parts[0].positions) if (!Number.isFinite(v)) throw new Error('the STL is damaged: some corners have no valid position.');
  if (!o.parts[0].positions.length) throw new Error('the STL contains no triangles.');
  return o;
}
function read(buf: ArrayBuffer, name: string): ImportedObject {
  const view = new DataView(buf);
  const n = buf.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const exact = n > 0 && 84 + n * 50 === buf.byteLength;
  const looksText = isText(new Uint8Array(buf, 0, Math.min(512, buf.byteLength)));
  if (exact || (!looksText && n > 0 && 84 + n * 50 <= buf.byteLength + 50)) return { name, parts: [{ name, positions: binary(view, n) }] };
  return { name, parts: [{ name, positions: ascii(new Uint8Array(buf)) }] };
}

function binary(v: DataView, n: number): Float32Array {
  n = Math.min(n, Math.floor((v.byteLength - 84) / 50));
  const out = new Float32Array(n * 9);
  let o = 0;
  for (let i = 0, p = 84; i < n; i++, p += 50) for (let k = 12; k < 48; k += 4) out[o++] = v.getFloat32(p + k, true);
  return out;
}

const isText = (b: Uint8Array): boolean => { for (const c of b) if (c === 0 || c > 127) return false; return true; };

/** Scan bytes for `vertex x y z` without building a giant string first. */
function ascii(b: Uint8Array): Float32Array {
  const out: number[] = [];
  const n = b.length;
  let i = 0;
  const num = (): number => {
    while (i < n && b[i] <= 32) i++;
    const s = i;
    while (i < n && b[i] > 32) i++;
    let t = '';
    for (let k = s; k < i; k++) t += String.fromCharCode(b[k]);
    return parseFloat(t);
  };
  while (i < n) {
    // "vertex" = 118 101 114 116 101 120, case-insensitive on the first letter
    if ((b[i] | 32) === 118 && (b[i + 1] | 32) === 101 && (b[i + 2] | 32) === 114 && (b[i + 3] | 32) === 116 && (b[i + 5] | 32) === 120) {
      i += 6;
      out.push(num(), num(), num());
    } else i++;
  }
  if (out.length < 9 || out.some(Number.isNaN)) throw new Error('This STL contains no readable triangles.');
  return Float32Array.from(out.slice(0, out.length - (out.length % 9)));
}
