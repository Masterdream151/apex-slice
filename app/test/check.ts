/**
 * Engine self-test: `npm test`. Slices the built-in samples with many settings and checks the
 * G-code text itself, so it catches mistakes in any stage from cutting to extrusion math.
 */
import { SampleId, loadSample } from '../src/samples';
import { runSlice, clock } from '../src/engine/pipeline';
import { buildMesh } from '../src/engine/mesh';
import { FILAMENTS, PRINTERS, PROCESSES, Process } from '../src/engine/settings';
import type { LayerEvent } from '../src/engine/generate';
import { basic, Basic } from '../src/app/basics';

const filaments = [FILAMENTS[0], FILAMENTS[2], { ...FILAMENTS[0], name: 'PLA 3' }, { ...FILAMENTS[0], name: 'PLA 4' }];
let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };

async function run(id: SampleId, over: Partial<Process> = {}, printerId = 'corexy350') {
  const printer = PRINTERS.find((p) => p.id === printerId)!, s = await loadSample(id);
  const objects = [{ id, name: s.name, parts: s.parts.map((p) => ({ name: p.name, positions: p.positions, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, printer.bedX / 2, printer.bedY / 2, 0, 1], slot: p.slot ?? 0 })) }];
  const process = { ...PROCESSES[0], ...over };
  const r = runSlice({ objects, printer, filaments, process, stamp: 'test' }, () => {});
  return { ...r, text: new TextDecoder().decode(r.gcode), printer, process, mesh: s.parts.map((p) => buildMesh(p.positions).stats) };
}

/** Walk the file as a printer would and add up what each feature extrudes and how far it travels. */
function walk(text: string): { type: string; width: number; height: number; length: number; e: number }[] {
  const out = new Map<string, { type: string; width: number; height: number; length: number; e: number }>();
  let x = 0, y = 0, e = 0, type = '', width = 0, height = 0, relative = false;
  for (const line of text.split('\n')) {
    if (line.startsWith(';TYPE:')) type = line.slice(6); else if (line.startsWith(';LINE_WIDTH:')) width = +line.slice(12); else if (line.startsWith(';HEIGHT:')) height = +line.slice(8);
    if (line === 'M83' || line.startsWith('M83 ')) relative = true; else if (line === 'M82' || line.startsWith('M82 ')) relative = false;
    const code = line.split(';')[0], v = (k: string): number | undefined => { const m = code.match(new RegExp(`${k}(-?[\\d.]+)`)); return m ? +m[1] : undefined; };
    if (/^G92 /.test(code)) { e = v('E') ?? e; continue; }
    if (!/^G[01] /.test(code)) continue;
    const nx = v('X') ?? x, ny = v('Y') ?? y, ne = v('E'), de = ne === undefined ? 0 : relative ? ne : ne - e, l = Math.hypot(nx - x, ny - y);
    if (ne !== undefined) e = relative ? e + ne : ne;
    x = nx; y = ny;
    if (de <= 0 || l === 0 || type === 'Custom') continue;
    const key = `${type}|${width}|${height}`;
    const q = out.get(key) ?? out.set(key, { type, width, height, length: 0, e: 0 }).get(key)!;
    q.length += l; q.e += de;
  }
  return [...out.values()];
}
const AREA = Math.PI * (1.75 / 2) ** 2;

// 1. Extrusion math: E = length × width × height / filament area × flow, for M83 and M82.
for (const relativeE of [true, false]) {
  const r = await run('cube', { relativeE });
  const rows = walk(r.text).filter((q) => q.length > 5);
  const worst = Math.max(...rows.map((q) => Math.abs(q.e / ((q.length * q.width * q.height) / AREA * FILAMENTS[0].flow) - 1)));
  check(`extrusion math, ${relativeE ? 'relative (M83)' : 'absolute (M82)'}`, worst < 0.013, `largest deviation ${(worst * 100).toFixed(2)} %, widths are written with 2 decimals`);
}
// 2. A solid part must contain as much plastic as the mesh has volume.
for (const id of ['cube', 'overhang'] as const) {
  const r = await run(id, { infillDensity: 100, adhesion: 'none', elephantFoot: 0 });
  const got = walk(r.text).reduce((a, q) => a + q.e * AREA, 0) / FILAMENTS[0].flow, want = r.mesh.reduce((a, m) => a + m.volume, 0);
  check(`solid ${id} matches its volume`, Math.abs(got / want - 1) < 0.02, `${got.toFixed(0)} of ${want.toFixed(0)} mm³`);
}
// 3. The preview is read back from the file: same moves, same filament.
{
  const r = await run('inlay'), e = walk(r.text).reduce((a, q) => a + q.e, 0), total = r.preview.stats.toolE.reduce((a, q) => a + q, 0);
  check('preview shows every extrusion in the file', Math.abs(e / total - 1) < 0.03, `${e.toFixed(0)} and ${total.toFixed(0)} mm incl. start G-code`);
  check('tool changes are written', /^T1$/m.test(r.text) && /^T0$/m.test(r.text) && r.preview.stats.toolChanges > 0, `${r.preview.stats.toolChanges} changes`);
}
// 4. Special modes, on simple solids.
{
  const slice = (kind: Basic, over: Partial<Process>, events: LayerEvent[] = [], printerId = 'corexy350') => {
    const printer = PRINTERS.find((p) => p.id === printerId)!, positions = basic(kind), process = { ...PROCESSES[0], adhesion: 'none' as const, ...over };
    const r = runSlice({ objects: [{ id: kind, name: kind, parts: [{ name: kind, positions, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, printer.bedX / 2, printer.bedY / 2, 0, 1], slot: 0 }] }], printer, filaments, process, events, stamp: 'test' }, () => {});
    return { ...r, text: new TextDecoder().decode(r.gcode), volume: buildMesh(positions).stats.volume };
  };
  const plastic = (text: string, only?: string): number => (walk(text).filter((q) => !only || q.type === only).reduce((a, q) => a + q.e, 0) * AREA) / FILAMENTS[0].flow;
  const a = slice('sphere', { adaptive: true, infillDensity: 100, elephantFoot: 0 }), h = [...a.text.matchAll(/^;HEIGHT:([\d.]+)/gm)].map((m) => +m[1]), z = [...a.text.matchAll(/^;Z:([\d.]+)/gm)].map((m) => +m[1]);
  check('adaptive layers add up and stay within limits', z.every((v, i) => Math.abs(v - (z[i - 1] ?? 0) - h[i]) < 0.0015) && Math.min(...h) >= 0.08 && Math.max(...h) <= 0.28 && new Set(h).size > 5, `${h.length} layers, ${Math.min(...h)} to ${Math.max(...h)} mm`);
  check('adaptive layers hold the right amount of plastic', Math.abs(plastic(a.text) / a.volume - 1) < 0.02);
  const v = slice('cylinder', { vase: true }), up = [...v.text.slice(v.text.indexOf('\n;Z:1\n')).matchAll(/^G1 X.* Z([\d.]+) E/gm)].map((m) => +m[1]);
  check('vase mode climbs without stepping back', up.length > 5000 && up.every((q, i) => !i || q >= up[i - 1]) && !/^G0 /m.test(v.text.slice(v.text.indexOf('\n;Z:1.2\n'), v.text.lastIndexOf(';TYPE:Custom'))), `${up.length} moves`);
  const i = slice('plate', { ironing: 'all' }); check('ironing adds about a tenth of a layer', Math.abs(plastic(i.text, 'Ironing') / (80 * 50 * 0.2 * 0.1) - 1) < 0.15, `${plastic(i.text, 'Ironing').toFixed(0)} mm³`);
  const f = slice('cylinder', { fuzzy: 'all' }), g = slice('cylinder', {}); check('fuzzy skin keeps the amount of plastic', Math.abs(plastic(f.text) / plastic(g.text) - 1) < 0.03 && f.text !== g.text);
  const stop = (kind: LayerEvent['kind'], tool: number | null, at: number): LayerEvent => ({ id: `${at}`, z: at, kind, tool }), lineOf = (t: string, m: RegExp): string => t.slice(0, t.search(m)).match(/;Z:[\d.]+/g)!.pop()!;
  const s = slice('box', {}, [stop('pause', null, 5), stop('swap', null, 10)], 'marlin220'); check('pause and change by hand come before the right layer', lineOf(s.text, /^M0 /m) === ';Z:5.2' && lineOf(s.text, /^M600/m) === ';Z:10.2');
  const t = slice('box', {}, [stop('swap', 2, 8)]); check('another filament from a height up', lineOf(t.text, /^T2$/m) === ';Z:8.2' && t.preview.stats.toolChanges === 1);
}
// 5. No setting may produce broken G-code.
const sweep: [SampleId, Partial<Process>, string?][] = [
  ...(['gyroid', 'grid', 'honeycomb', 'cubic', 'rectilinear'] as const).map((infillPattern): [SampleId, Partial<Process>] => ['cube', { infillPattern, infillDensity: 25 }]),
  ...(['aligned', 'corner', 'back', 'nearest', 'random'] as const).map((seam): [SampleId, Partial<Process>] => ['cube', { seam }]),
  ['cube', { wallCount: 0 }], ['cube', { wallCount: 8 }], ['cube', { topLayers: 0, bottomLayers: 0, infillDensity: 0 }], ['cube', { layerHeight: 0.08 }], ['thin', {}], ['thin', { arachne: false }],
  ['overhang', { support: true, supportType: 'tree' }], ['overhang', { support: true, supportType: 'grid' }], ['overhang', { support: true, supportZGap: 0, supportInterfaceTool: 2 }],
  ['overhang', { wallOrder: 'outer-inner', adhesion: 'brim', brimSide: 'both' }], ['inlay', { primeTower: false, interfaceShells: true }], ['cube', { avoidWalls: false, objectLabels: false }],
  ['overhang', { adaptive: true, support: true }], ['overhang', { adaptive: true, support: true, supportType: 'grid', interfaceShells: true }], ['inlay', { ironing: 'last', fuzzy: 'outside' }], ['cube', { vase: true }, 'marlin220'],
  ['cube', {}, 'corexy256'], ['overhang', { support: true }, 'marlin220'],
];
for (const [id, over, printerId] of sweep) {
  const r = await run(id, over, printerId), b = r.preview.stats.bounds, body = r.text.replace(/;.*$/gm, '');
  const ok = !/NaN|undefined|Infinity|\de-\d/.test(body) && b[0] >= -0.01 && b[1] >= -0.01 && b[3] <= r.printer.bedX && b[4] <= r.printer.bedY && r.preview.stats.time > 60;
  check(`${id} ${JSON.stringify(over)}${printerId ? ' on ' + printerId : ''}`, ok, clock(r.preview.stats.time));
}
console.log(failed ? `\n${failed} checks failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
