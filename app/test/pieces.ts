/** Settings of single pieces, and supports that were painted on. Part of `npm test`. */
import { runSlice } from '../src/engine/pipeline';
import { FILAMENTS, PRINTERS, PROCESSES, Process } from '../src/engine/settings';
import type { PartInput } from '../src/engine/regions';
import { parseGcode } from '../src/engine/parse';
import { Feat } from '../src/engine/features';
void parseGcode;

let failed = 0;
const check = (name: string, ok: boolean, note: unknown = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note === '' ? '' : `  (${JSON.stringify(note)})`}`); };
/** Triangles of a box. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const c = (i: number): number[] => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  return new Float32Array([[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]].flat().flatMap(c));
}
const M = (x: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 175, 0, 1];
function run(objects: PartInput[][], over: Partial<Process> = {}) {
  return runSlice({ objects: objects.map((parts, i) => ({ id: `o${i}`, name: `o${i}`, parts })), printer: PRINTERS[0], filaments: FILAMENTS.slice(0, 2), process: { ...PROCESSES[0], adhesion: 'none', ...over }, stamp: 'test' }, () => {});
}
/** Length of everything of one kind, between two x positions. */
function length(r: ReturnType<typeof run>, feats: Feat[], a = -1e9, b = 1e9, z = 1e9): number {
  const p = r.preview; let l = 0;
  for (let i = 1; i < p.feat.length; i++) { if (!feats.includes(p.feat[i])) continue; const q = i * 3, x = (p.pos[q] + p.pos[q - 3]) / 2; if (x > a && x < b && p.pos[q + 2] < z) l += Math.hypot(p.pos[q] - p.pos[q - 3], p.pos[q + 1] - p.pos[q - 2]); }
  return l;
}
const part = (positions: Float32Array, x: number, more: Partial<PartInput> = {}): PartInput => ({ name: 'p', positions, matrix: M(x), slot: 0, ...more });

{ // two blocks that touch, one object: 15 % on the left, solid on the right
  const a = box(-20, -10, 0, 0, 10, 10), b = box(0, -10, 0, 20, 10, 10), same = run([[part(a, 175), part(b, 175)]]), r = run([[part(a, 175), part(b, 175, { own: { infillDensity: 100, wallCount: 5 } })]]);
  const fill = [Feat.Sparse, Feat.Solid];
  check('one piece solid, the other as the plate', length(r, [Feat.Sparse], 178) === 0 && length(r, [Feat.Sparse], 0, 172) > 500, [length(r, [Feat.Sparse], 0, 172), length(r, [Feat.Sparse], 178)]);
  check('more filling only there', length(r, fill, 178) > length(same, fill, 178) * 1.8 && Math.abs(length(r, fill, 0, 170) / length(same, fill, 0, 170) - 1) < 0.2, [length(same, fill, 178), length(r, fill, 178)]);
  check('more walls only there', length(r, [Feat.Inner], 178) > length(r, [Feat.Inner], 0, 172) * 1.7);
  const z = run([[part(a, 175)], [part(a, 220, { own: { infillDensity: 0, topLayers: 0 } })]]);
  check('whole objects as well', length(z, [Feat.Sparse], 195) === 0 && length(z, [Feat.Sparse], 0, 190) > 500 && length(z, [Feat.Top], 195) === 0);
  const same2 = run([[part(a, 175, { own: { infillDensity: 15 } })]]), plain = run([[part(a, 175)]]);
  check('a value like the plate\'s changes nothing', same2.gcode.length === plain.gcode.length);
  const vase = run([[part(a, 175, { own: { infillDensity: 100 } })]], { vase: true });
  check('vase mode leaves own settings out', length(vase, [Feat.Sparse]) === 0);
}
{ // a table: post in the middle, wings left and right 10 mm up
  const post = box(-5, -10, 0, 5, 10, 12), top = box(-25, -10, 10, 25, 10, 12), sup = [Feat.Support, Feat.Interface];
  const under = (x0: number, x1: number, kind: number) => ({ positions: new Float32Array([x0, -10, 10, x0, 10, 10, x1, 10, 10, x0, -10, 10, x1, 10, 10, x1, -10, 10]), kinds: new Uint8Array([kind, kind]) });
  const T = (more: Partial<PartInput> = {}): PartInput[] => [part(post, 175), part(top, 175, more)];
  for (const supportType of ['tree', 'grid'] as const) {
    const none = run([T()], { supportType }), add = run([T({ marks: under(-25, -5, 1) })], { supportType }), auto = run([T()], { supportType, support: true }), block = run([T({ marks: under(-25, -5, 2) })], { supportType, support: true });
    check(`${supportType}: nothing without paint`, length(none, sup) === 0);
    check(`${supportType}: painted side only`, length(add, sup, 0, 170) > 300 && length(add, sup, 180) === 0, [length(add, sup, 0, 170), length(add, sup, 180)]);
    check(`${supportType}: as much as automatic`, Math.abs(length(add, sup, 0, 170) / length(auto, sup, 0, 170) - 1) < 0.35, [length(add, sup, 0, 170), length(auto, sup, 0, 170)]);
    check(`${supportType}: blocked side stays free`, length(block, sup, 0, 168) === 0 && length(block, sup, 180) > 300, [length(block, sup, 0, 168), length(block, sup, 180)]);
    const small = run([T({ marks: under(10, 15, 1) })], { supportType });
    check(`${supportType}: a small patch`, length(small, sup, 180) > 40 && length(small, sup, 0, 175) === 0 && length(small, sup, 195) === 0, length(small, sup));
  }
  const off = run([T({ own: { support: false } }), [part(post, 250), part(top, 250)]], { support: true });
  check('supports off for one object', length(off, sup, 0, 205) === 0 && length(off, sup, 215) > 300);
  const on = run([T({ own: { support: true } })]);
  check('supports on for one piece', length(on, sup) > 300);
  const two = run([T({ marks: under(-25, -5, 1) }), T({ marks: under(-25, -5, 1) }).map((p) => ({ ...p, matrix: M(260) }))]);
  check('copies get theirs', length(two, sup, 0, 200) > 300 && length(two, sup, 230, 255) > 300);
  // a wall that leans only a little gets no automatic support, but a painted one does
  const s = 6, lean = box(-5, -10, 0, 5, 10, 12); for (let i = 0; i < lean.length; i += 3) lean[i] += (lean[i + 2] / 12) * s;
  const face = new Float32Array([5, -10, 0, 5, 10, 0, 5 + s, 10, 12, 5, -10, 0, 5 + s, 10, 12, 5 + s, -10, 12]);
  const l0 = run([[part(lean, 175)]], { support: true }), l1 = run([[part(lean, 175, { marks: { positions: face, kinds: new Uint8Array([1, 1]) } })]]);
  check('a leaning wall only if painted', length(l0, sup) === 0 && length(l1, sup) > 100, [length(l0, sup), length(l1, sup)]);
}
console.log(failed ? `${failed} checks failed` : 'Pieces and painted supports: all checks passed');
if (failed) process.exit(1);
