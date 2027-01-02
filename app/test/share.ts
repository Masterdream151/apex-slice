/** Slicing with helpers must give the very same file as slicing alone. */
import { MessageChannel } from 'node:worker_threads';
import { loadSample, SampleId } from '../src/samples';
import { basic } from '../src/app/basics';
import { coord, num } from '../src/engine/generate';
import { runSlice, runSliceShared, SliceJob } from '../src/engine/pipeline';
import { Helper, share } from '../src/engine/pool';
import { FILAMENTS, PRINTERS, Process, PROCESSES } from '../src/engine/settings';
import { Chunk, work } from '../src/engine/share';

let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
void MessageChannel;
/** Answers later and out of order, like a thread. `bad`: fails now and then. */
const pretend = (delay: number, bad = false): Helper => { const h: Helper = { send: (k: number, c: Chunk) => { const q = structuredClone(c); setTimeout(() => h.onDone({ k, data: bad && k % 3 === 0 ? undefined : work(q) }), delay); }, onDone: () => undefined }; return h; };

{ let wrong = 0; for (let u = -30000; u < 30000; u++) if (coord(u) !== num(u / 10000, 3)) wrong++; for (let i = 0; i < 4e5; i++) { const u = Math.round((Math.random() - 0.1) * 4e6) + (i % 3 ? 0 : Math.random()); if (coord(u) !== num(u / 10000, 3)) wrong++; } check('quick numbers equal the exact ones', !wrong, `${wrong} differ`); }

const at = (x: number, y: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1];
async function compare(name: string, objects: SliceJob['objects'], over: Partial<Process> = {}): Promise<void> {
  const job: SliceJob = { objects, printer: PRINTERS[0], filaments: FILAMENTS.slice(0, 4), process: { ...PROCESSES[0], ...over }, stamp: 't' };
  const a = runSlice(job, () => {}), b = await runSliceShared(job, () => {}, (r, f) => share([pretend(0), pretend(3, true), pretend(1)], r, f));
  const same = a.gcode.length === b.gcode.length && a.gcode.every((v, i) => v === b.gcode[i]);
  check(`${name}: same file`, same && a.gcode.length > 1000, `${(a.gcode.length / 1e6).toFixed(2)} MB`);
}
const part = (positions: Float32Array, x = 175, y = 175, more = {}): SliceJob['objects'][0]['parts'][0] => ({ name: 'p', positions, matrix: at(x, y), slot: 0, ...more });
for (const id of ['cube', 'overhang', 'badge', 'comb'] as string[]) { let s; try { s = await loadSample(id as SampleId); } catch { continue; } if (s) await compare(id, [{ id, name: id, parts: s.parts.map((p) => part(p.positions, 175, 175, { slot: p.slot ?? 0 })) }], id === 'overhang' ? { support: true } : {}); }
await compare('ball', [{ id: 'a', name: 'a', parts: [part(basic('sphere'))] }]);
for (const infillPattern of ['grid', 'honeycomb', 'cubic', 'rectilinear'] as const) await compare(infillPattern, [{ id: 'a', name: 'a', parts: [part(basic('cone'))] }], { infillPattern });
await compare('two copies, a third with its own settings', [{ id: 'a', name: 'a', parts: [part(basic('tube'), 100)] }, { id: 'b', name: 'b', parts: [part(basic('tube'), 160)] }, { id: 'c', name: 'c', parts: [part(basic('hex'), 220, 175, { own: { infillDensity: 50, wallCount: 5 } })] }]);
await compare('zones, adaptive layers, ironing', [{ id: 'a', name: 'a', bands: [{ z0: 3, z1: 9, own: { infillDensity: 100 } }], parts: [part(basic('sphere'))] }], { adaptive: true, ironing: 'all' });
await compare('vase', [{ id: 'a', name: 'a', parts: [part(basic('cylinder'))] }], { vase: true });
console.log(failed ? `\n${failed} failed` : '\nall good');
process.exit(failed ? 1 : 0);
