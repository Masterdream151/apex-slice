/** Self-test of the modelling tools, part of `npm test`. Every result must be a closed mesh of the right volume. */
import Module from 'manifold-3d';
import type { ManifoldToplevel } from 'manifold-3d';
import { basic, BASICS } from '../src/app/basics';
import { chainOf, creaseNear, endsOpen, roomFor, stripOf, Trim } from '../src/app/edge';
import { faceAt, LiveEdit, pullField, squareSides, V3, withDetails } from '../src/app/face';
import { circle, extruded, hexagon, screwHole, trace } from '../src/app/outline';
import { normalsOf, topoOf } from '../src/app/topology';
import { buildMesh } from '../src/engine/mesh';
import { frameOf, Prism, SolidJob, solve } from '../src/engine/solid';

const M = await (Module as unknown as () => Promise<ManifoldToplevel>)();
M.setup();
let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const near = (a: number, b: number, e: number): boolean => Math.abs(a - b) < e;
const size = (p: Float32Array): number => buildMesh(p).stats.volume, closed = (p: Float32Array): boolean => buildMesh(p).stats.openEdges === 0;
const up = frameOf([0, 0, 1], 0), run = (job: SolidJob): Float32Array[] => solve(M, job).parts.map((p) => p.positions);
const prism = (loops: Prism['loops'], z0: number, z1: number, top?: number): Prism => ({ loops, z0, z1, top, frame: up });
/** first triangle a downward (or other) ray meets */
function hit(P: Float32Array, o: V3, d: V3): { tri: number; at: V3 } {
  let best = Infinity, tri = -1;
  for (let i = 0; i < P.length; i += 9) {
    const a: V3 = [P[i], P[i + 1], P[i + 2]], e: V3 = [P[i + 3] - a[0], P[i + 4] - a[1], P[i + 5] - a[2]], f: V3 = [P[i + 6] - a[0], P[i + 7] - a[1], P[i + 8] - a[2]];
    const h: V3 = [d[1] * f[2] - d[2] * f[1], d[2] * f[0] - d[0] * f[2], d[0] * f[1] - d[1] * f[0]], det = e[0] * h[0] + e[1] * h[1] + e[2] * h[2];
    if (Math.abs(det) < 1e-12) continue;
    const s: V3 = [o[0] - a[0], o[1] - a[1], o[2] - a[2]], u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det, q: V3 = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]], v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det, t = (f[0] * q[0] + f[1] * q[1] + f[2] * q[2]) / det;
    if (u >= 0 && v >= 0 && u + v <= 1 && t > 1e-6 && t < best) { best = t; tri = i / 9; }
  }
  return { tri, at: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best] };
}

// 1. Simple solids to start from.
for (const [kind, name] of BASICS) check(`${name} is closed`, closed(basic(kind)) && size(basic(kind)) > 1000, `${size(basic(kind)).toFixed(0)} mm³`);

// 2. Push and pull. Moves the picked face by d and returns the new mesh.
const box = basic('box');
const pull = (P: Float32Array, o: V3, d: V3, by: number, keep = false, bend = 25): { P: Float32Array; round?: number; min: number; max: number } => {
  const T = topoOf(P), s = hit(P, o, d), f = faceAt(T, s.tri, s.at, bend), g = withDetails(T, f), field = pullField(T, g, keep), walls = f.kind === 'flat' && !squareSides(g) && !keep, L = new LiveEdit(T, g, walls, normalsOf(T));
  const slot = new Map(Array.from(field.verts, (v, i) => [v, i] as [number, number]));
  L.move((i, p) => { const j = slot.get(L.verts[i])! * 3; for (let c = 0; c < 3; c++) p[c] += (walls ? f.normal[c] : field.dir[j + c]) * by; });
  return { P: L.result().positions, round: f.round?.r, min: field.min, max: field.max };
};
{
  const a = pull(box, [3, 2, 50], [0, 0, -1], 7); check('top of a box 7 mm up', near(size(a.P), 900 * 27, 0.01) && closed(a.P));
  const b = pull(box, [60, 2, 9], [-1, 0, 0], -4.5); check('side of a box 4.5 mm in', near(size(b.P), 25.5 * 600, 0.01) && closed(b.P));
  const c = pull(basic('cylinder'), [60, 0.1, 9], [-1, 0, 0], 1.5); check('cylinder found as one round wall and grown to 27 mm', near(c.round ?? 0, 12, 0.01) && near(size(c.P) / size(basic('cylinder')), (13.5 / 12) ** 2, 1e-3) && closed(c.P));
  const w = basic('wedge'), k = pull(w, [10, 10, 60], [0, 0, -1], 3, true); check('sloped face of a wedge, sides keep their angle', closed(k.P) && size(k.P) > size(w) + 300);
  const r = run({ op: 'cut', base: { positions: box }, tools: [prism([circle(10)], 14, 21)] })[0], s = pull(r, [12, 12, 50], [0, 0, -1], 5); check('a pocket rides along with its face', near(size(s.P) - size(r), 4500, 0.5) && closed(s.P));
}
// 3. Edges.
const inside = (P: Float32Array) => (p: V3): boolean => { let n = 0, o = p; for (;;) { const h = hit(P, o, [0.5773, 0.5774, 0.5774]); if (h.tri < 0) return n % 2 === 1; n++; o = [h.at[0] + 1e-4, h.at[1] + 1e-4, h.at[2] + 1e-4]; } };
const trim = (P: Float32Array, at: V3, kind: Trim, s: number, corners = false): { P: Float32Array; room: number } => {
  const T = topoOf(P), c = chainOf(T, creaseNear(T, at, 3), corners), strip = { positions: stripOf(c, kind, s, endsOpen(c, inside(P))) };
  return { P: run({ op: c.convex ? 'cut' : 'join', base: { positions: P }, tools: [strip] })[0], room: roomFor(T, c, kind) };
};
{
  const Q = 1 - Math.PI / 4, a = trim(box, [15, 15, 10], 'round', 3); check('upright edge rounded', near(size(box) - size(a.P), Q * 180, 0.6) && closed(a.P) && a.room > 25);
  const b = trim(box, [0, 15, 20], 'bevel', 2, true); check('top outline bevelled around its corners', near(size(box) - size(b.P), 240 - 4 * (8 / 3), 0.05) && closed(b.P));
  const c = trim(basic('cylinder'), [12, 0, 30], 'round', 2); check('rim of a cylinder rounded', near(size(basic('cylinder')) - size(c.P), Q * 4 * 2 * Math.PI * 11.55, 1.5) && closed(c.P));
  const boss = run({ op: 'join', base: { positions: basic('plate') }, tools: [prism([hexagon(20)], 3, 20)] })[0], d = trim(boss, [0, 10, 4], 'round', 2, true); check('inner corner filled', size(d.P) > size(boss) + 50 && closed(d.P));
}
// 4. Solid operations.
{
  const two = run({ op: 'slice', base: { positions: box }, normal: [0, 0, 1], offset: 8, pins: { count: 2, radius: 2.5, depth: 5, clearance: 0.1 } }); check('cut in two with pin holes', two.length === 2 && two.every(closed) && near(size(two[0]) + size(two[1]), 18000 - 2 * Math.PI * 2.6 ** 2 * 10, 6));
  const n: V3 = [0, Math.SQRT1_2, Math.SQRT1_2], long = run({ op: 'stretch', base: { positions: box }, normal: n, offset: 7, by: 10 })[0]; check('lengthened along a slanted plane', closed(long) && near(size(long), 18000 + 20 * Math.SQRT2 * 30 * 10, 0.5));
  const short = run({ op: 'stretch', base: { positions: box }, normal: [1, 0, 0], offset: -5, by: -8 })[0]; check('shortened', near(size(short), 22 * 600, 0.01) && closed(short));
  const screw = run({ op: 'cut', base: { positions: box }, tools: screwHole('M4', 'sink', 25).map((l) => ({ ...prism(l.loops, l.z0!, l.z1 ?? 0.02, l.top), frame: frameOf([0, 0, 1], 20) })) })[0]; check('countersunk M4 hole', closed(screw) && near(18000 - size(screw), Math.PI * (2.25 ** 2 * 20) + (Math.PI * 2.35 / 3) * (4.6 ** 2 + 4.6 * 2.25 + 2.25 ** 2) - Math.PI * 2.25 ** 2 * 2.35, 6));
  const inlay = run({ op: 'inlay', base: { positions: box }, tools: [prism([circle(12)], 19, 20)] }); check('inlay fills its pocket exactly', inlay.length === 2 && near(size(inlay[0]) + size(inlay[1]), 18000, 0.05));
  const grey = new Uint8Array(90 * 90).map((_, i) => 255 * Math.max(0, Math.min(1, 30.5 - Math.hypot((i % 90) - 45, Math.floor(i / 90) - 45)))), t = extruded({ loops: trace(grey, 90, 90) }, 0, 1); check('traced disc', closed(t) && near(size(t), Math.PI * 900, 12));
}
// Hollow.
{
  const H = (positions: Float32Array, wall: number, drain?: import('../src/engine/hollow').Drain) => solve(M, { op: 'hollow', bodies: [{ positions }], wall, up: [0, 0, 1], drain }), a = H(box, 2);
  check('hollow box', closed(a.parts[0].positions) && near(size(a.parts[0].positions), 18000 - 26 * 26 * 16, 120) && a.hollow!.spaces === 1 && a.hollow!.closed === 1);
  const b = H(box, 2, { dia: 4, shape: 'round', count: 1 }); check('with a drain hole in the middle of the floor', closed(b.parts[0].positions) && b.hollow!.closed === 0 && Math.hypot(b.hollow!.holes[0].at[0], b.hollow!.holes[0].at[1]) < 0.5 && near(size(a.parts[0].positions) - size(b.parts[0].positions), Math.PI * 8, 1.2));
  const c = H(box, 2, { dia: 5, shape: 'hex', count: 1, at: [{ p: [15, 0, 9], n: [1, 0, 0] }, { p: [14.5, 14.5, 20], n: [0, 0, 1] }] }); check('a placed hole, and one that leads nowhere', closed(c.parts[0].positions) && c.hollow!.holes.length === 1 && c.hollow!.missed === 1 && near(size(a.parts[0].positions) - size(c.parts[0].positions), 2 * 25 * Math.sqrt(3) / 2, 1.2));
  let said = ''; try { H(box, 12); } catch (e) { said = (e as Error).message; } check('walls too thick are refused', /no room/.test(said));
  const two = solve(M, { op: 'hollow', bodies: [{ positions: box, paint: new Uint8Array(12).fill(2) }, { positions: new Float32Array(box).map((v, i) => (i % 3 ? v : v + 30)) }], wall: 2, up: [0, 0, 1] }); check('two pieces as one: no wall between them, paint kept', two.hollow!.spaces === 1 && two.parts.every((q) => closed(q.positions)) && near(two.parts.reduce((v, q) => v + size(q.positions), 0), 36000 - 56 * 26 * 16, 200) && !!two.parts[0].paint?.includes(2));
}
console.log(failed ? `\n${failed} checks failed` : '\nAll modelling checks passed\n');
process.exit(failed ? 1 : 0);
