/** Printers, calibration prints, brim ears and painted seams. */
import Module, { type ManifoldToplevel } from 'manifold-3d';
import { lighter } from '../src/engine/lighter';
import { buildMesh } from '../src/engine/mesh';
import { solve } from '../src/engine/solid';
import { basic } from '../src/app/basics';
import { flowTiles, retractTower, tempTower, TestModel, tunesOf } from '../src/app/calib';
import { runSlice } from '../src/engine/pipeline';
import { FILAMENTS, PRINTERS, Process, PROCESSES } from '../src/engine/settings';
import { purgeVolume } from '../src/engine/generate';
import type { Band, Marks } from '../src/engine/regions';

let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const join = (l: Float32Array[]): Float32Array => { const q = new Float32Array(l.reduce((a, b) => a + b.length, 0)); let n = 0; for (const p of l) { q.set(p, n); n += p.length; } return q; };
const at = (x: number, y: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1];
function slice(m: TestModel | Float32Array, over: Partial<Process> = {}, printer = PRINTERS[0], marks?: Marks): string {
  const parts = m instanceof Float32Array ? [{ name: 'box', positions: m, marks, own: undefined }] : m.parts.map((p) => ({ name: p.name, positions: join(p.solids), own: p.own, marks: undefined }));
  const r = runSlice({ objects: [{ id: 'a', name: 'test', parts: parts.map((p) => ({ ...p, matrix: at(printer.bedX / 2, printer.bedY / 2), slot: 0 })) }], printer, filaments: [FILAMENTS[0]], process: { ...PROCESSES[0], ...over }, tune: m instanceof Float32Array ? undefined : tunesOf([m.test]), stamp: 'test' }, () => {});
  return new TextDecoder().decode(r.gcode);
}

// every printer
const box = basic('box'), bad: string[] = [], out: string[] = [], fast: string[] = [];
for (const p of PRINTERS) {
  const g = slice(box, {}, p), code = g.split('\n').map((l) => l.split(';')[0]);
  if (code.some((l) => /[{}]|undefined|NaN/.test(l))) bad.push(p.name);
  const X = code.flatMap((l) => (/^G[01] /.test(l) ? [+(/X(-?[\d.]+)/.exec(l)?.[1] ?? 1)] : [])), Y = code.flatMap((l) => (/^G[01] /.test(l) ? [+(/Y(-?[\d.]+)/.exec(l)?.[1] ?? 1)] : []));
  if (Math.min(...X) < 0 || Math.max(...X) > p.bedX + 1 || Math.min(...Y) < -3 || Math.max(...Y) > p.bedY + 1) out.push(`${p.name} X ${Math.min(...X)}..${Math.max(...X)} Y ${Math.min(...Y)}..${Math.max(...Y)}`);
  const F = Math.max(...code.flatMap((l) => (/^G[01] .*[XY].*F(\d+)/.test(l) ? [+/F(\d+)/.exec(l)![1]] : [0])));
  if (F / 60 > Math.max(p.maxSpeed, 210) + 1) fast.push(`${p.name} ${F / 60}`);
  if (p.flavor === 'marlin' && /EXCLUDE_OBJECT|SET_PRINT/.test(g)) bad.push(`${p.name} speaks Klipper`);
  if (p.plain && /EXCLUDE_OBJECT|SET_PRINT/.test(code.join('\n'))) bad.push(`${p.name} gets commands it may not know`);
}
check(`${PRINTERS.length} printers: finished code, no placeholder left`, !bad.length, bad.join(', '));
check('nothing outside the bed', !out.length, out.join('; '));
check('no faster than the machine', !fast.length, fast.join('; '));
check('ids differ', new Set(PRINTERS.map((p) => p.id)).size === PRINTERS.length);

// heights at which something changes
const steps = (g: string, re: RegExp): [number, number][] => { let z = 0; const l: [number, number][] = []; for (const s of g.split('\n')) { const q = /^;Z:([\d.]+)/.exec(s); if (q) z = +q[1]; const m = re.exec(s); if (m) l.push([z, +m[1]]); } return l; };
{
  const m = tempTower(220), g = slice(m), t = steps(g, /^; test step from Z [\d.]+: ([\d.]+) C/);
  check('temperature tower: 8 steps, 235 down to 200', t.length === 8 && t[0][1] === 235 && t[7][1] === 200, t.map((q) => q.join('→')).join(' '));
  const body = g.slice(g.lastIndexOf('M104', g.indexOf('; test step'))), last = [...body.matchAll(/^M10[49] S(\d+)/gm)].map((q) => +q[1]).filter((v) => v > 0);
  check('the heater follows', JSON.stringify([...new Set(last)]) === JSON.stringify(m.test.steps.map((s) => s.v)), last.join(' '));
}
for (const len of [0.8, 5]) {
  const m = retractTower(len), g = slice(m), t = steps(g, /^; test step from Z [\d.]+: retract ([\d.]+) mm/);
  check(`retraction test at ${len} mm: 8 steps`, t.length === 8 && t[0][1] === m.test.steps[0].v && t[7][1] === m.test.steps[7].v);
  const part = g.slice(g.indexOf(`retract ${m.test.steps[4].v} mm`), g.indexOf(`retract ${m.test.steps[5].v} mm`)), e = [...part.matchAll(/^G1 E-([\d.]+)/gm)].map((q) => +q[1]);
  check('  and the pull is that long', e.length > 10 && Math.abs(e[5] - m.test.steps[4].v) < 0.011, `${e[5]} for ${m.test.steps[4].v}, ${e.length} pulls`);
}
{ // flow: plastic per mm on the tiles
  const sum = (v: number): number => { const g = slice(basic('box'), { flowRatio: v }); let e = 0; for (const l of g.split('\n')) { const q = /^G1 X.* E([\d.]+)/.exec(l); if (q) e += +q[1]; } return e; };
  const a = sum(100), b = sum(110);
  check('flow 110 % pushes 10 % more', Math.abs(b / a - 1.1) < 0.01, (b / a).toFixed(3));
  check('flow tiles slice', slice(flowTiles()).length > 1e5);
}

// brim ears
{
  const g = slice(box, { adhesion: 'ears' }), brim = g.split(/^;TYPE:/m).filter((s) => /^Brim/.test(s)).join('\n'), c = PRINTERS[0].bedX / 2, xy = [...brim.matchAll(/X([\d.]+) Y([\d.]+) E/g)].map((m) => [+m[1] - c, +m[2] - c]);
  const near = xy.filter(([x, y]) => Math.hypot(Math.abs(x) - 15, Math.abs(y) - 15) < 6.1).length, quarters = new Set(xy.map(([x, y]) => `${x > 0}${y > 0}`)).size;
  check('ears sit on the four corners only', xy.length > 40 && near === xy.length && quarters === 4, `${near} of ${xy.length} moves, ${quarters} corners`);
  check('and stay out of the part', xy.every(([x, y]) => Math.abs(x) > 14.9 || Math.abs(y) > 14.9));
  check('a round part gets none', !/;TYPE:Brim/.test(slice(basic('cylinder'), { adhesion: 'ears' })));
}

// painted seams: a strip up the middle of the front wall
{
  const s: number[] = [], strip = (x0: number, x1: number): void => { s.push(x0, -15, 0, x1, -15, 0, x1, -15, 20, x0, -15, 0, x1, -15, 20, x0, -15, 20); };
  strip(-1, 1);
  const starts = (g: string): [number, number][] => { const l: [number, number][] = [], c = PRINTERS[0].bedX / 2; let x = 0, y = 0, on = false; for (const t of g.split('\n')) { if (t.startsWith(';TYPE:')) { on = t === ';TYPE:Outer wall'; if (on) l.push([NaN, 0]); } const X = /X([\d.]+)/.exec(t), Y = /Y([\d.]+)/.exec(t); if (on && l.length && Number.isNaN(l[l.length - 1][0]) && /^G[123] .*E[\d.]/.test(t) && X) l[l.length - 1] = [x - c, y - c]; if (X) x = +X[1]; if (Y) y = +Y[1]; } return l.filter((q) => !Number.isNaN(q[0])); };
  const marks = (k: number): Marks => ({ positions: new Float32Array(s), kinds: new Uint8Array(s.length / 9).fill(k) });
  const plain = starts(slice(box)), here = starts(slice(box, {}, PRINTERS[0], marks(3)));
  check('without paint the seam is in a corner', plain.filter(([x]) => Math.abs(x) > 13).length > plain.length * 0.9, `${plain.length} layers`);
  check('with paint it runs up the painted strip', here.length > 90 && here.every(([x, y]) => Math.abs(x) < 1.3 && y < -14), `${here.length} layers, x ${Math.min(...here.map((q) => q[0])).toFixed(2)} to ${Math.max(...here.map((q) => q[0])).toFixed(2)}`);
  s.length = 0; for (const sx of [-1, 1]) for (const sy of [-1, 1]) { // all four corners are forbidden
    const X = 15 * sx, Y = 15 * sy, a = X - 3 * sx, b = Y - 3 * sy;
    s.push(X, Y, 0, a, Y, 0, a, Y, 20, X, Y, 0, a, Y, 20, X, Y, 20, X, Y, 0, X, b, 0, X, b, 20, X, Y, 0, X, b, 20, X, Y, 20);
  }
  const not = starts(slice(box, {}, PRINTERS[0], marks(4)));
  check('"not here" keeps it out of the corners', not.length > 90 && not.every(([x, y]) => Math.hypot(Math.abs(x) - 15, Math.abs(y) - 15) > 2), `${not.length} layers, nearest ${Math.min(...not.map(([x, y]) => Math.hypot(Math.abs(x) - 15, Math.abs(y) - 15))).toFixed(2)} mm`);
}
// soft seams
{
  const plain = slice(basic('cylinder')), g = slice(basic('cylinder'), { scarf: 'smooth' }), sum = (t: string): number => t.split('\n').reduce((a, l) => a + (/^G1 X.* E([\d.]+)/.test(l) ? +/E([\d.]+)/.exec(l)![1] : 0), 0);
  const climbs = (g.match(/^G1 X\S+ Y\S+ Z\S+ E/gm) ?? []).length;
  check('soft seam climbs while printing', climbs > 500 && !/^G1 X\S+ Y\S+ Z\S+ E/m.test(plain), `${climbs} climbing moves`);
  check('and uses the same amount of plastic', Math.abs(sum(g) / sum(plain) - 1) < 0.004, (sum(g) / sum(plain)).toFixed(4));
  const zs = [...g.matchAll(/^G1 X\S+ Y\S+ Z([\d.]+) E/gm)].map((m) => +m[1]); check('heights stay inside the print', Math.min(...zs) > 0.2 && Math.max(...zs) <= 30.001, `${Math.min(...zs)} to ${Math.max(...zs)}`);
  check('a square corner keeps the plain seam', !/^G1 X\S+ Y\S+ Z\S+ E/m.test(slice(box, { scarf: 'smooth' })));
  check('everywhere means corners too', /^G1 (X\S+ )?(Y\S+ )?Z\S+ E/m.test(slice(box, { scarf: 'all' })));
}
// settings by height
{
  const P = PRINTERS[0], run = (bands: Band[], over: Partial<Process> = {}): string => new TextDecoder().decode(runSlice({ objects: [{ id: 'a', name: 'b', bands, parts: [{ name: 'b', positions: box, matrix: at(175, 175), slot: 0 }] }], printer: P, filaments: [FILAMENTS[0]], process: { ...PROCESSES[0], ...over }, stamp: 't' }, () => {}).gcode);
  const g = run([{ z0: 5, z1: 10, own: { wallCount: 6 }, layerHeight: 0.1 }]), tops = [...new Set([...g.matchAll(/^;Z:([\d.]+)/gm)].map((m) => +m[1]))], inside = tops.filter((z) => z > 5.001 && z <= 10.001), outside = tops.filter((z) => z <= 5.001);
  check('thinner layers from 5 to 10 mm only', inside.length === 50 && outside.length === 25, `${outside.length} below, ${inside.length} inside, ${tops.length} in all, ${outside.slice(-3)}, ${outside.slice(0,3)}`);
  const inner = (z0: number, z1: number): number => { let z = 0, type = '', e = 0, x = 0, y = 0; for (const l of g.split('\n')) { const q = /^;Z:([\d.]+)/.exec(l); if (q) z = +q[1]; if (l.startsWith(';TYPE:')) type = l.slice(6); const X = /X([\d.]+)/.exec(l), Y = /Y([\d.]+)/.exec(l), nx = X ? +X[1] : x, ny = Y ? +Y[1] : y; if (/^G1 .*E[\d.]/.test(l) && type === 'Inner wall' && Math.abs(z - z1) < 0.06) e += Math.hypot(nx - x, ny - y); x = nx; y = ny; } return e; };
  check('and six walls there', inner(0, 7.5) > inner(0, 15) * 2, `${inner(0, 7.5).toFixed(0)} mm of inner wall at 7.5, ${inner(0, 15).toFixed(0)} at 15`);
}
// purging by colour
{
  const F = (color: string, material = 'PLA'): typeof FILAMENTS[0] => ({ ...FILAMENTS[0], color, material }), q = { primeVolume: 100, primeByColor: true }, v = (a: string, b: string): number => purgeVolume(F(a), F(b), q);
  check('black to white takes the most, white to black the least', v('#000000', '#ffffff') === 100 && v('#ffffff', '#000000') < 35, `${v('#000000', '#ffffff')} and ${v('#ffffff', '#000000')}`);
  check('red to white is a lot, red to blue in between', v('#ff0000', '#ffffff') > 80 && v('#ff0000', '#0000ff') < 60, `${v('#ff0000', '#ffffff').toFixed(0)} and ${v('#ff0000', '#0000ff').toFixed(0)}`);
  check('another material is flushed fully', purgeVolume(F('#ffffff'), F('#000000', 'PETG'), q) === 100);
  const two = (primeByColor: boolean): { g: string; tower: number } => { const r = runSlice({ objects: [0, 1].map((i) => ({ id: `o${i}`, name: 'b', parts: [{ name: 'b', positions: box, matrix: at(140 + i * 40, 175), slot: i }] })), printer: PRINTERS[0], filaments: [F('#ffffff'), F('#101010')], process: { ...PROCESSES[0], primeByColor }, stamp: 't' }, () => {}), g = new TextDecoder().decode(r.gcode); let type = '', e = 0; for (const l of g.split('\n')) { if (l.startsWith(';TYPE:')) type = l.slice(6); const m = /^G1 X.* E([\d.]+)/.exec(l); if (m && /rime/.test(type)) e += +m[1]; } return { g, tower: e }; };
  const a = two(false), b = two(true); check('less plastic in the tower', b.tower < a.tower * 0.85 && b.tower > 0, `${(a.tower / 1000).toFixed(2)} m before, ${(b.tower / 1000).toFixed(2)} m now`);
}
// dovetails and lighter meshes
{
  const M = await (Module as unknown as () => Promise<ManifoldToplevel>)(); M.setup();
  const vol = (P: Float32Array): number => buildMesh(P).stats.volume, open = (P: Float32Array): number => buildMesh(P).stats.openEdges;
  for (const [name, normal, offset] of [['upright cut', [1, 0, 0], 0], ['level cut', [0, 0, 1], 10]] as const) {
    const r = solve(M, { op: 'slice', base: { positions: box }, normal: [...normal], offset, pins: { dove: true, count: 1, radius: 6, depth: 7, clearance: 0.1 } }), [far, near] = r.parts;
    check(`dovetail, ${name}: closed halves, tongue and groove`, r.doves === 1 && !open(far.positions) && !open(near.positions) && vol(near.positions) > 9000 + 300 && vol(far.positions) < 9000 - 300, `${vol(near.positions).toFixed(0)} + ${vol(far.positions).toFixed(0)} of 18000 mm³`);
    const gone = 18000 - vol(near.positions) - vol(far.positions); check('  with a little play and no overlap', gone > 5 && gone < 200, `${gone.toFixed(1)} mm³ of air`);
    let over = 0; try { over = vol(solve(M, { op: 'keep', base: far, tools: [near] }).parts[0].positions); } catch { /* nothing in common */ } check('  halves do not run into each other', over < 0.01, `${over} mm³`);
  }
}
{
  const ball = basic('sphere'), r = await lighter(ball, undefined, 0.03), r2 = await lighter(ball, undefined, 0.1);
  check('a ball gets lighter and stays closed', r.positions.length < ball.length * 0.6 && !buildMesh(r.positions).stats.openEdges && r2.positions.length < r.positions.length, `${ball.length / 9} → ${r.positions.length / 9} → ${r2.positions.length / 9} triangles`);
  let worst = 0; for (let i = 0; i < r.positions.length; i += 9) { const c = [0, 1, 2].map((k) => (r.positions[i + k] + r.positions[i + 3 + k] + r.positions[i + 6 + k]) / 3); worst = Math.max(worst, Math.abs(Math.hypot(c[0], c[1], c[2] - 15) - 15)); }
  check('and round', worst < 0.1, `${worst.toFixed(3)} mm off at most`);
  const paint = new Uint8Array(ball.length / 9); for (let t = 0; t < paint.length; t++) paint[t] = ball[t * 9] + ball[t * 9 + 3] + ball[t * 9 + 6] > 0 ? 2 : 0;
  const p = await lighter(ball, paint, 0.03), side = (q: number): boolean => p.positions[q * 9] + p.positions[q * 9 + 3] + p.positions[q * 9 + 6] > 0; let wrong = 0; p.paint!.forEach((k, t) => { if ((k === 2) !== side(t)) wrong++; });
  check('paint keeps its border', p.positions.length < ball.length * 0.7 && !buildMesh(p.positions).stats.openEdges && !wrong, `${p.positions.length / 9} triangles, ${wrong} on the wrong side`);
}
console.log(failed ? `\n${failed} failed` : '\nall good');
process.exit(failed ? 1 : 0);
