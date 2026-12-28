/** Built-in test models. The cube and test pieces are generated; 3DBenchy is the original CC0 mesh, packed. */
import { unzlibSync } from 'fflate';
import { ImportedObject } from '../io/types';
import { box, Builder, circle, fill, P2 } from './prism';

export type SampleId = 'cube' | 'benchy' | 'overhang' | 'inlay' | 'thin';
export const SAMPLES: { id: SampleId; name: string; note: string }[] = [
  { id: 'cube', name: 'Calibration cube', note: '20 mm, engraved X Y Z' },
  { id: 'benchy', name: '3DBenchy', note: 'Overhangs, bridges, curves' },
  { id: 'overhang', name: 'Overhang test', note: 'Try grid and tree supports' },
  { id: 'inlay', name: 'Two-color badge', note: 'Flush inlay, T0 + T1' },
  { id: 'thin', name: 'Thin-wall comb', note: 'Fins from 0.3 to 1.8 mm' },
];

export async function loadSample(id: SampleId): Promise<ImportedObject> {
  switch (id) {
    case 'cube': return cube();
    case 'benchy': return benchy();
    case 'overhang': return overhang();
    case 'inlay': return inlay();
    case 'thin': return thin();
  }
}

/* ---------------- calibration cube ---------------- */

const LETTER: Record<string, P2[]> = (() => {
  const w = 10, h = 12, t = 2.6, s = 3.2; // stroke widths: straight, slanted
  const k = (w - s) / h, y = (w - 2 * s) / (2 * k);
  return {
    X: [[0, 0], [s, 0], [w / 2, y], [w - s, 0], [w, 0], [(w + s) / 2, h / 2], [w, h], [w - s, h], [w / 2, h - y], [s, h], [0, h], [(w - s) / 2, h / 2]],
    Y: [[(w - t) / 2, 0], [(w + t) / 2, 0], [(w + t) / 2, h * 0.44], [w, h], [w - s, h], [w / 2, h * 0.62], [s, h], [0, h], [(w - t) / 2, h * 0.44]],
    Z: [[0, 0], [w, 0], [w, t], [s * 1.25, t], [w, h - t], [w, h], [0, h], [0, h - t], [w - s * 1.25, h - t], [0, t]],
  };
})();

function cube(): ImportedObject {
  const S = 20, d = 0.8, b = new Builder();
  // Every face is described in its own (u, v, depth) frame with u × v pointing outwards.
  const face = (map: (u: number, v: number, n: number) => [number, number, number], letter?: string): void => {
    const sq = box(0, 0, S, S), L = letter ? LETTER[letter].map(([x, y]): P2 => [x + 5, y + 4]) : null;
    for (const [p, q, r] of fill(sq, L ? [L] : [])) b.add(map(p[0], p[1], 0), map(q[0], q[1], 0), map(r[0], r[1], 0));
    if (!L) return;
    for (const [p, q, r] of fill(L)) b.add(map(p[0], p[1], -d), map(q[0], q[1], -d), map(r[0], r[1], -d));
    b.walls(L.slice().reverse(), -d, 0, map);
  };
  face((u, v, n) => [u, -n, v], 'X');
  face((u, v, n) => [S + n, u, v], 'Y');
  face((u, v, n) => [u, v, S + n], 'Z');
  face((u, v, n) => [S - u, S + n, v]);
  face((u, v, n) => [-n, S - u, v]);
  face((u, v, n) => [u, S - v, -n]);
  return { name: 'Calibration cube', parts: [{ name: 'Cube', positions: b.done() }] };
}

/* ---------------- overhang test ---------------- */

function overhang(): ImportedObject {
  // Side profile extruded 18 mm deep: a flat arm, a 55° slope, a bridge window and a round tunnel.
  const profile: P2[] = [[0, 0], [22, 0], [22, 18], [44, 33.4], [44, 40], [-20, 40], [-20, 34], [0, 34]];
  const window = box(4, 5, 18, 14);
  const b = new Builder().prism(profile, [window, circle(11, 26, 5, 72)], 0, 18, (x, y, z) => [x, 18 - z, y]);
  return { name: 'Overhang test', parts: [{ name: 'Overhang test', positions: b.done() }] };
}

/* ---------------- two-colour inlay ---------------- */

function inlay(): ImportedObject {
  const H = 3, deep = 1.2, R = 24;
  const star: P2[] = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 6.1 : 15, a = (i / 10) * 2 * Math.PI + Math.PI / 2; return [r * Math.cos(a), r * Math.sin(a)]; });
  const disc = circle(0, 0, R, 144), ringO = circle(0, 0, 20.5, 144), ringI = circle(0, 0, 18, 144);
  const base = new Builder(), top = new Builder();
  // Base: full disc below, disc minus pockets above. One closed surface, pockets included.
  const m = (x: number, y: number, z: number): [number, number, number] => [x, y, z];
  for (const [a, c, d] of fill(disc)) base.add(m(...a, 0), m(...d, 0), m(...c, 0));
  base.walls(disc, 0, H, m);
  const flat = (t: P2[][], z: number): void => { for (const [a, c, d] of t) base.add(m(...a, z), m(...c, z), m(...d, z)); };
  flat(fill(disc, [ringO]), H); flat(fill(ringI, [star]), H); flat(fill(ringO, [ringI]), H - deep); flat(fill(star), H - deep);
  base.walls(ringO.slice().reverse(), H - deep, H, m); base.walls(ringI, H - deep, H, m); base.walls(star.slice().reverse(), H - deep, H, m);
  top.prism(star, [], H - deep, H); top.prism(ringO, [ringI], H - deep, H);
  return { name: 'Two-color badge', parts: [{ name: 'Base', positions: base.done(), slot: 0 }, { name: 'Inlay', positions: top.done(), slot: 1 }] };
}

/* ---------------- thin walls ---------------- */

function thin(): ImportedObject {
  const b = new Builder().prism(box(0, 0, 46, 16), [], 0, 1.6);
  const fins = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.4, 1.6, 1.8];
  let x = 2;
  for (const t of fins) { b.prism(box(x, 2, x + t, 14), [], 0.4, 14); x += t + 2.6; }
  return { name: 'Thin-wall comb', parts: [{ name: 'Comb', positions: b.done() }] };
}

/* ---------------- 3DBenchy ---------------- */

let cached: ImportedObject | null = null;
async function benchy(): Promise<ImportedObject> {
  if (cached) return cached;
  const { default: b64 } = await import('./benchy.txt?raw');
  const raw = unzlibSync(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  return (cached = { name: '3DBenchy', parts: [{ name: '3DBenchy', positions: unpack(raw) }] });
}

/**
 * Packed mesh: header (vertex count, triangle count, step, origin), then byte planes of
 * delta-coded vertex coordinates and indices. Byte planes compress far better than floats.
 */
function unpack(b: Uint8Array): Float32Array {
  const h = new DataView(b.buffer, b.byteOffset, 24);
  const nv = h.getUint32(0, true), nt = h.getUint32(4, true), step = h.getFloat32(8, true), org = [12, 16, 20].map((o) => h.getFloat32(o, true));
  let o = 24;
  const plane = (n: number): Uint32Array => { const r = new Uint32Array(n); for (let k = 0; k < 3; k++, o += n) for (let i = 0; i < n; i++) r[i] |= b[o + i] << (8 * k); return r; };
  const d = plane(nv * 3), ix = plane(nt * 3);
  const v = new Float32Array(nv * 3);
  for (let a = 0; a < 3; a++) for (let i = 0, s = 0; i < nv; i++) { const z = d[a * nv + i]; s += z & 1 ? -((z + 1) >>> 1) : z >>> 1; v[i * 3 + a] = s * step + org[a]; }
  const out = new Float32Array(nt * 9);
  for (let i = 0, top = 0; i < ix.length; i++) { const id = top - ix[i]; if (id === top) top++; out[i * 3] = v[id * 3]; out[i * 3 + 1] = v[id * 3 + 1]; out[i * 3 + 2] = v[id * 3 + 2]; }
  return out;
}
