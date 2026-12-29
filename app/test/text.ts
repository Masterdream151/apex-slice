/** text.ts: every font makes closed solids; letters written into plates are found again and wiped off without a trace. */
import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';
import Module from 'manifold-3d';
import { solve } from '../src/engine/solid';
import { buildMesh } from '../src/engine/mesh';
import { topoOf } from '../src/app/topology';
import { outlineOf, textMesh, moved, findRelief, eraseRelief, isClosed, boundsOf, strokeOf, hasIslands, bridged, draped } from '../src/geometry/textBuilder';
const M: any = await Module(); M.setup();
const font = (id: string, w: number) => { const b = readFileSync(`node_modules/@fontsource/${id.split('@')[0]}/files/${id.split('@')[0]}-latin-${w}-normal.woff`); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) as any; };
const F = { anton: font('anton', 400), pacifico: font('pacifico', 400), inter: font('inter', 700), allerta: font('allerta-stencil', 400) };
const box = (w: number, d: number, h: number) => { const e = [{ outer: [[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]].map(([x, y]) => ({ x: x * 1e4, y: y * 1e4 })), holes: [] }]; return textMesh(e as any, 0, h); };
const vol = (p: Float32Array) => buildMesh(p).stats.volume;
let bad = 0; const ok = (m: string, v: boolean, x = '') => { console.log(v ? 'ok  ' : 'FAIL', m, x); if (!v) bad++; };
for (const [name, f, text, mode, at] of [
  ['raised', F.anton, 'BOLD', 'raise', [0,0]], ['raised script', F.pacifico, 'Pacifico', 'raise', [3,2]], ['engraved', F.inter, 'Quad 80', 'cut', [0,0]], ['two lines', F.inter, 'Ab\nCd', 'cut', [0,0]],
  ['through', F.allerta, 'STOP', 'thru', [0,0]], ['turned', F.anton, 'TILT', 'raise', [0,0], 30], ['on wall', F.inter, 'side', 'raise', [0,0], 0, 1] ] as any[]) {
  const [, , , , , turn = 0, side = 0] = [name, f, text, mode, at, ...(({ turned: [30], 'on wall': [0, 1] } as any)[name] ?? [])];
  const a = (turn * Math.PI) / 180, base = box(80, side ? 10 : 40, side ? 40 : 5), m = side ? [1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,-5,20,1] : [Math.cos(a),Math.sin(a),0,0, -Math.sin(a),Math.cos(a),0,0, 0,0,1,0, at[0],at[1],5,1];
  const ex = outlineOf(f, { text, size: 10, alignment: 'center', curveRadius: 0 }), [z0, z1] = mode === 'raise' ? [-0.2, 1] : mode === 'cut' ? [-1, 0.02] : [-6, 0.02];
  const r = solve(M, { op: mode === 'raise' ? 'join' : 'cut', base: { positions: base }, tools: [{ positions: moved(textMesh(ex, z0, z1), m) }] }).parts[0].positions, T = topoOf(r), v0 = vol(base);
  // tap a triangle that belongs to a letter: its wall, and for raised its top
  const b = boundsOf(ex); let tri = -1;
  for (let t = 0; t < T.n; t++) { const h = side ? -r[t*9+1] - 5 : r[t*9+2] - 5; if (mode === 'raise' ? h > 0.9 && (side ? -T.nor[t*3+1] : T.nor[t*3+2]) > .9 : Math.abs(T.nor[t*3+2]) < .1 && Math.abs(r[t*9]) < 30 && Math.abs(r[t*9+1]) < 15) { tri = t; break; } }
  const n3 = (k: number) => r.subarray(tri*9 + k*3, tri*9 + k*3 + 3), spot = [0,1,2].map((k) => (n3(0)[k] + n3(1)[k] + n3(2)[k]) / 3) as any;
  for (const how of ['tap', 'box']) {
    let x;
    if (how === 'tap') x = findRelief(T, tri, spot, [1,0,0]);
    else { let g = -1; for (let t = 0; t < T.n; t++) if ((side ? -T.nor[t*3+1] > .99 && Math.abs(r[t*9+1]+5) < 1e-3 : T.nor[t*3+2] > .99 && Math.abs(r[t*9+2]-5) < 1e-3) && (g < 0 || T.area[t] > T.area[g])) g = t; const c = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j]) => side ? [i*39,-5,20+j*18] : [i*39,j*19,5]) as any; x = findRelief(T, g, [r[g*9],r[g*9+1],r[g*9+2]], [1,0,0], c); }
    if (!x) { ok(`${name} ${how}: found`, false); continue; }
    const e = eraseRelief(T, x).positions, dv = Math.abs(vol(e) - v0), closed = isClosed(e), c = [x.frame[12], x.frame[13], x.frame[14]], want = side ? [0,-5,20] : [at[0],at[1],5];
    ok(`${name} ${how}`, dv < 0.5 && closed && Math.hypot(c[0]-want[0], c[1]-want[1], c[2]-want[2]) < 0.3 && Math.abs(x.width-(b[2]-b[0])) < 0.3 && Math.abs(x.height-(b[3]-b[1])) < 0.3, `${x.mode} depth ${x.depth} size ${x.width.toFixed(1)}×${x.height.toFixed(1)} (${(b[2]-b[0]).toFixed(1)}×${(b[3]-b[1]).toFixed(1)}) angle ${(Math.atan2(x.frame[1], x.frame[0])*180/Math.PI).toFixed(0)} dv ${dv.toFixed(3)} closed ${closed} tris ${T.n}→${e.length/9}`);
  }
}
const reg = readFileSync('src/fonts/fontRegistry.ts', 'utf8');
for (const [id, name, cat, w] of JSON.parse(readFileSync('scripts/fonts.json', 'utf8'))) {
  const q = font(id, w), L = (text: string, curveRadius = 0) => outlineOf(q, { text, size: 10, alignment: 'center', curveRadius }), all = L('Quick & Brown\nFox 0189 @jgA'), said = Number(new RegExp(`f\\('${id}'.*?([\\d.]+)(?:, true)?\\),`).exec(reg)?.[1]), real = strokeOf(L('HamburgefonstivRAEOS 0123')) / 10, flat = textMesh(all, -0.2, 1);
  const solidOk = isClosed(flat) && isClosed(textMesh(all, -0.2, 1, 0.3)) && isClosed(textMesh(L('Curved Text', 30), 0, 1)) && isClosed(textMesh(L('Curved Text', -30), 0, 1)) && isClosed(draped(textMesh(L('Hi'), -0.2, 1), (x) => Math.sqrt(400 - Math.min(399, x * x)) - 20, 0.5));
  ok(`${name}`, solidOk && Math.abs(said - real) < 0.003 && !hasIslands(bridged(L('OABDPR8'))) && (cat !== 'stencil' || !hasIslands(L('OABDPRQabdegopq04689'))), `stroke ${real.toFixed(3)}`);
}
console.log(bad ? `${bad} text checks failed` : 'All text checks passed');
process.exit(bad ? 1 : 0);
