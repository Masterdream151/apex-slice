/** Printers, calibration prints, brim ears and painted seams. */
import { basic } from '../src/app/basics';
import { flowTiles, retractTower, tempTower, TestModel, tunesOf } from '../src/app/calib';
import { runSlice } from '../src/engine/pipeline';
import { FILAMENTS, PRINTERS, Process, PROCESSES } from '../src/engine/settings';
import type { Marks } from '../src/engine/regions';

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
console.log(failed ? `\n${failed} failed` : '\nall good');
process.exit(failed ? 1 : 0);
