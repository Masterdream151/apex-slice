/** Layer heights: adaptive, drawn by hand, and what the app shows against what gets sliced. */
import { basic } from '../src/app/basics';
import { addSlopes, HAND_STEP, layerGrid, LayerGrid, layerProfile, layThrough, newSlopes } from '../src/engine/heights';
import { buildMesh } from '../src/engine/mesh';
import { runSlice } from '../src/engine/pipeline';
import { FILAMENTS, PRINTERS, PROCESSES, Process } from '../src/engine/settings';

let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const tall = (P: ArrayLike<number>): number => { let m = 0; for (let i = 2; i < P.length; i += 3) m = Math.max(m, P[i]); return m; };
const up = (P: Float32Array): Float32Array => { let lo = Infinity; for (let i = 2; i < P.length; i += 3) lo = Math.min(lo, P[i]); return P.map((v, i) => (i % 3 === 2 ? v - lo : v)); };
const ball = up(basic('sphere')), box = up(basic('box'));
const at = (g: LayerGrid, z: number): number => { let i = 0; while (i < g.count - 1 && g.top[i] < z) i++; return g.height[i]; };
const sound = (g: LayerGrid, maxZ: number): boolean => g.top.every((t, i) => Math.abs(t - (i ? g.top[i - 1] : 0) - g.height[i]) < 1e-6) && g.mid[g.count - 1] < maxZ && g.top[g.top.length - 1] >= maxZ - 1e-6;
const p = (d: Partial<Process> = {}): Process => ({ ...PROCESSES[0], ...d }), H = tall(ball), B = tall(box), m = buildMesh(ball), k = buildMesh(box);

{ // adaptive
  const g = [0, 50, 100].map((adaptDetail) => layerGrid(H, p({ adaptive: true, adaptDetail, adaptSoft: 0 }), [m])), same = layerGrid(H, p(), [m]);
  check('a ball gets thin layers at the top and thick ones at its waist', at(g[1], H - 1) <= 0.12 && at(g[1], H / 2) === 0.28 && sound(g[1], H), `${at(g[1], H - 1)} and ${at(g[1], H / 2)} mm`);
  check('quality costs layers, speed saves them', g[2].count > g[1].count * 1.3 && g[0].count < g[1].count * 0.8 && g[0].count < same.count, `${g.map((q) => q.count).join(', ')}, even ${same.count}`);
  check('upright walls are printed fast', layerGrid(B, p({ adaptive: true }), [k]).height.slice(2).every((h) => h === 0.28));
  const soft = layerGrid(H, p({ adaptive: true, adaptSoft: 6 }), [m]); let jump = 0, was = 0;
  for (let i = 2; i < soft.count; i++) jump = Math.max(jump, Math.abs(soft.height[i] - soft.height[i - 1])); for (let i = 2; i < g[1].count; i++) was = Math.max(was, Math.abs(g[1].height[i] - g[1].height[i - 1]));
  check('smoothing evens the change out with as many layers', Math.abs(soft.count / g[1].count - 1) < 0.05 && jump <= was + 1e-9 && sound(soft, H), `${g[1].count} → ${soft.count} layers, largest step ${was.toFixed(2)} → ${jump.toFixed(2)} mm`);
  // a little shallow bit on a tall wall must not make everything thin
  const s = newSlopes(20), wall: number[] = []; for (let i = 0; i < 40; i++) { const a = (i * Math.PI) / 20, b = ((i + 1) * Math.PI) / 20, q = (t: number, z: number): number[] => [30 * Math.cos(t), 30 * Math.sin(t), z]; wall.push(...q(a, 0), ...q(b, 0), ...q(b, 20), ...q(a, 0), ...q(b, 20), ...q(a, 20)); }
  addSlopes(s, wall, null); addSlopes(s, [40, 0, 0, 41, 0, 4, 40, 0.4, 0], null); const h = layThrough(20, p({ adaptive: true }), layerProfile(20, p({ adaptive: true }), s, []).want);
  check('a small slope beside a tall wall does not slow all of it down', at(h, 15) === 0.28 && h.count < 85, `${h.count} layers`);
  // adding and taking away thousands of small areas leaves crumbs, also negative ones, where there is nothing but upright wall
  const c = newSlopes(20); addSlopes(c, wall, null); c.area[40][200] -= 1e-7; c.area[3][600] += 1e-7; const w = layerProfile(20, p({ adaptive: true }), c, []).want;
  check('rounding crumbs never spoil the layers', w.every((v) => Math.abs(v - 0.28) < 1e-6), `${w.filter((v) => !(Math.abs(v - 0.28) < 1e-6)).length} of ${w.length} wrong`);
}
{ // turned, scaled and moved the way the app does it, or already in place: the same answer
  const c = Math.cos(0.5), d = Math.sin(0.5), M = [1.3, 0, 0, 0, 0, 1.3 * c, 1.3 * d, 0, 0, -1.3 * d, 1.3 * c, 0, 5, 6, 30, 1], Q = new Float32Array(box.length);
  for (let i = 0; i < box.length; i += 3) for (let r = 0; r < 3; r++) Q[i + r] = box[i] * M[r] + box[i + 1] * M[4 + r] + box[i + 2] * M[8 + r] + M[12 + r];
  const T = tall(Q), a = newSlopes(T), b = newSlopes(T); addSlopes(a, box, null, M); addSlopes(b, Q, null);
  const sum = (s: typeof a): number[] => s.area.map((l) => { let t = 0, r = 0; for (const v of l) { r += v; t += Math.abs(r); } return t; }), x = sum(a), y = sum(b);
  check('what the app shows is what the slicer does', x.every((v, i) => Math.abs(v - y[i]) < 0.02 * (1 + y[i])) && x.some((v) => v > 1));
}
{ // drawn by hand
  const n = Math.ceil(B / HAND_STEP) + 1, hand = Array.from({ length: n }, (_, i) => (Math.abs(i * HAND_STEP - 5) < 2 ? -100 : Math.abs(i * HAND_STEP - 14) < 2 ? 100 : 0)), g = layerGrid(B, p(), [k], [], hand);
  check('drawn layers: fine where drawn fine, thick where drawn thick, the rest as set', at(g, 5) === 0.08 && at(g, 14) === 0.28 && at(g, 10) === 0.2 && sound(g, B), `${at(g, 5)}, ${at(g, 10)}, ${at(g, 14)} mm`);
  check('nothing drawn changes nothing', JSON.stringify(layerGrid(B, p(), [k], [], new Array(n).fill(0))) === JSON.stringify(layerGrid(B, p(), [k])));
  const printer = PRINTERS[0], M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 100, 0, 1], r = runSlice({ objects: [{ id: 'a', name: 'box', parts: [{ name: 'box', positions: box, matrix: M, slot: 0 }] }], printer, filaments: [FILAMENTS[0]], process: p({ infillDensity: 100, elephantFoot: 0, adhesion: 'none' }), heights: hand, stamp: 'test' }, () => {});
  const text = new TextDecoder().decode(r.gcode), z = [...text.matchAll(/^;HEIGHT:([\d.]+)/gm)].map((q) => +q[1]);
  check('and they are sliced that way', r.preview.layerZ.length === g.count && Math.abs(Math.min(...z) - 0.08) < 1e-6 && Math.abs(Math.max(...z) - 0.28) < 1e-6, `${r.preview.layerZ.length} layers`);
  const v = runSlice({ objects: [{ id: 'a', name: 'box', parts: [{ name: 'box', positions: box, matrix: M, slot: 0 }] }], printer, filaments: [FILAMENTS[0]], process: p({ vase: true }), heights: hand, stamp: 'test' }, () => {});
  check('vase mode keeps its even layers', v.preview.layerZ.slice(2).every((q, i) => Math.abs(q - v.preview.layerZ[i + 1] - 0.2) < 1e-3));
}
console.log(failed ? `\n${failed} checks failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
