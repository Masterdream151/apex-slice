/** Smoothing, for a whole mesh and under the brush: takes bumps off, keeps the shape, never tears or spikes. */
import { loadSample } from '../src/samples';
import { Clay } from '../src/engine/clay';
import { brushReach, facetWidth, rub, smoothAll } from '../src/engine/smooth';
import { buildMesh } from '../src/engine/mesh';

let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const f = (n: number, d = 3): string => n.toFixed(d);
const volume = (P: ArrayLike<number>): number => { let v = 0; for (let i = 0; i < P.length; i += 9) v += (P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) + P[i + 1] * (P[i + 5] * P[i + 6] - P[i + 3] * P[i + 8]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6])) / 6; return v; };
/** sides that do not belong to exactly two triangles facing the same way */
const open = (P: Float32Array): number => { const e = new Map<string, number>(), k = (i: number): string => `${Math.round(P[i] * 1e4)},${Math.round(P[i + 1] * 1e4)},${Math.round(P[i + 2] * 1e4)}`; for (let i = 0; i < P.length; i += 9) for (let j = 0; j < 3; j++) { const a = k(i + j * 3), b = k(i + ((j + 1) % 3) * 3); if (a !== b) e.set(a < b ? `${a}|${b}` : `${b}|${a}`, (e.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0) + (a < b ? 1 : -1)); } return [...e.values()].filter((x) => x).length; };
const range = (P: ArrayLike<number>, a: number): [number, number] => { let lo = Infinity, hi = -Infinity; for (let i = a; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); } return [lo, hi]; };

/** Half a ball on a flat bottom, `bump` mm of dents and bumps about 2.3 mm wide. */
function ball(r: number, n: number, bump: number): Float32Array {
  const v = (i: number, j: number): number[] => { const a = ((j % (4 * n)) * Math.PI) / (2 * n), b = (i * Math.PI) / 2 / n, X = Math.sin(b) * Math.cos(a), Y = Math.sin(b) * Math.sin(a), Z = Math.cos(b), q = r + bump * 1.6 * Math.sin(X * 24) * Math.sin(Y * 24 + 1) * Math.sin(Z * 24 + 1) * Math.min(1, (n - i) / 6); return [q * X, q * Y, i === n ? 0 : q * Z]; }, P: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < 4 * n; j++) { if (i) P.push(...v(i, j), ...v(i + 1, j), ...v(i, j + 1)); P.push(...v(i, j + 1), ...v(i + 1, j), ...v(i + 1, j + 1)); }
  for (let j = 0; j < 4 * n; j++) P.push(0, 0, 0, ...v(n, j + 1), ...v(n, j));
  return Float32Array.from(P);
}
/** A column with `n` flat sides. */
function column(r: number, h: number, n: number): Float32Array {
  const P: number[] = [], at = (i: number, z: number): number[] => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n), z];
  for (let i = 0; i < n; i++) P.push(...at(i, 0), ...at(i + 1, 0), ...at(i + 1, h), ...at(i, 0), ...at(i + 1, h), ...at(i, h), 0, 0, 0, ...at(i + 1, 0), ...at(i, 0), 0, 0, h, ...at(i, h), ...at(i + 1, h));
  return Float32Array.from(P.map((x) => Math.round(x * 1e5) / 1e5));
}
const box = (x: number, y: number, z: number): Float32Array => { const q: number[] = [], v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]]; for (const t of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) for (const i of t) q.push(...v[i]); return Float32Array.from(q); };
/** how far corners are from a ball of radius r, on average and around that average, within `near` mm of the top */
const rough = (P: ArrayLike<number>, r: number, near: number): [number, number] => { let a = 0, b = 0, n = 0; for (let i = 0; i < P.length; i += 3) if (Math.hypot(P[i], P[i + 1]) < near && P[i + 2] > r / 3) { const d = Math.hypot(P[i], P[i + 1], P[i + 2]) - r; a += d; b += d * d; n++; } return [a / n, Math.sqrt(Math.max(0, b / n - (a / n) ** 2))]; };
const all = { sharp: 40, floor: true, limit: 600000 };

{ // all of it
  const P = ball(18, 60, 0.35), q = smoothAll(P, undefined, { ...all, bump: 2.7 }).positions, a = rough(P, 18, 12), b = rough(q, 18, 12);
  check('a bumpy ball gets smooth and keeps its size', b[1] < a[1] * 0.3 && Math.abs(b[0]) < 0.02 && Math.abs(volume(q) / volume(P) - 1) < 0.002, `${f(a[1])} → ${f(b[1])} mm rough, volume ${f(volume(P), 0)} → ${f(volume(q), 0)}`);
  check('it stays closed and its bottom flat', open(q) === 0 && range(q, 2)[0] === 0);
  const k = column(10, 12, 24), w = facetWidth(k), c = smoothAll(k, undefined, { ...all, bump: 3 }).positions, R: number[] = []; for (let i = 0; i < c.length; i += 3) if (c[i + 2] > 2 && c[i + 2] < 10 && Math.hypot(c[i], c[i + 1]) > 5) R.push(Math.hypot(c[i], c[i + 1]));
  check('a 24-sided column becomes round', Math.max(...R) - Math.min(...R) < 0.05 && Math.min(...R) > 9.85 && open(c) === 0, `radius ${f(Math.min(...R))} to ${f(Math.max(...R))}`);
  check('the width of its sides is found', Math.abs(w - 2.61) < 0.1, `${f(w, 2)} mm`);
  const B = box(20, 14, 9), same = smoothAll(B, undefined, { ...all, bump: 3 }).positions, round = smoothAll(B, undefined, { ...all, sharp: 180, bump: 3 }).positions;
  check('a box keeps its edges when asked to', Math.abs(volume(same) - 2520) < 0.01 && [0, 1, 2].every((i) => range(same, i)[0] === 0 && Math.abs(range(same, i)[1] - [20, 14, 9][i]) < 1e-4), `volume ${f(volume(same), 1)}`);
  check('and loses them when not', volume(round) < 2450 && volume(round) > 2250 && open(round) === 0, `volume ${f(volume(round), 1)}`);
  check('without its faces swelling', [0, 1, 2].every((i) => range(round, i)[0] > -0.08 && range(round, i)[1] < [20, 14, 9][i] + 0.08), [0, 1, 2].map((i) => f(range(round, i)[1] - [20, 14, 9][i])).join(', '));
  const color = new Uint8Array(P.length / 9).map((_, t) => (P[t * 9] + P[t * 9 + 3] + P[t * 9 + 6] > 0 ? 2 : 1)), r = smoothAll(P, color, { ...all, bump: 1 }); let wrong = 0;
  for (let t = 0; t < r.paint!.length; t++) { const x = (r.positions[t * 9] + r.positions[t * 9 + 3] + r.positions[t * 9 + 6]) / 3; if (Math.abs(x) > 0.8 && (x > 0 ? 2 : 1) !== r.paint![t]) wrong++; }
  check('paint stays where it was', r.paint!.length === r.positions.length / 9 && wrong === 0);
}
const spot = (c: Clay, x: number, y: number): [number, [number, number, number]] => { // the triangle from above
  for (let t = 0; t < c.m; t++) { const [a, b, d] = [0, 1, 2].map((k) => c.T[t * 3 + k] * 3), V = c.V, D = (V[b] - V[a]) * (V[d + 1] - V[a + 1]) - (V[d] - V[a]) * (V[b + 1] - V[a + 1]); if (D < 1e-12) continue; const u = ((x - V[a]) * (V[d + 1] - V[a + 1]) - (V[d] - V[a]) * (y - V[a + 1])) / D, w = ((V[b] - V[a]) * (y - V[a + 1]) - (x - V[a]) * (V[b + 1] - V[a + 1])) / D; if (u >= -1e-9 && w >= -1e-9 && u + w <= 1 + 1e-9) return [t, [x, y, V[a + 2] + u * (V[b + 2] - V[a + 2]) + w * (V[d + 2] - V[a + 2])]]; }
  throw new Error('nothing there');
};
{ // the brush
  const P = ball(18, 60, 0.35), c = new Clay(P), r = 4.5, start = rough(P, 18, 3);
  for (let i = 0; i < 24; i++) for (let j = 0; j < 6; j++) rub(c, ...spot(c, (i % 2 ? 1 : -1) * (j - 2.5) * 1.5, -3.5 + (i + j / 6) * 0.29), r, 0.2);
  const q = c.soup(), b = rough(q, 18, 3);
  check('rubbing takes the bumps off', b[1] < start[1] * 0.25, `${f(start[1])} → ${f(b[1])} mm rough`);
  check('without making it flat', Math.abs(b[0]) < 0.08, `${f(b[0])} mm`);
  for (let i = 0; i < 300; i++) rub(c, ...spot(c, 0.01, 0.01), r, 0.5);
  check('however long one rubs', Math.abs(rough(c.soup(), 18, 3)[0]) < 0.08, `${f(rough(c.soup(), 18, 3)[0])} mm`);
  const before = new Map<string, number>(); for (let i = 0; i < P.length; i += 3) before.set(`${P[i]},${P[i + 1]},${P[i + 2]}`, 1);
  let moved = 0; for (let i = 0; i < q.length; i += 3) if (Math.hypot(q[i], q[i + 1]) > 9.8 && !before.has(`${q[i]},${q[i + 1]},${q[i + 2]}`)) moved++;
  check('what the brush does not reach stays', moved === 0 && open(q) === 0);
  const k = new Clay(box(20, 20, 10)); for (let i = 0; i <= 40; i++) rub(k, ...spot(k, i / 2, 19.9), 3, 0.3, { sharp: 40 });
  const held = k.soup(); check('sharp edges stay when asked to', Math.abs(volume(held) - 4000) < 0.05, `volume ${f(volume(held), 2)}`);
  for (let i = 0; i <= 40; i++) rub(k, ...spot(k, 0.2 + i * 0.49, 19), 3, 0.3);
  const soft = k.soup(); check('and get round when not', volume(soft) < 3996 && volume(soft) > 3900 && open(soft) === 0, `volume ${f(volume(soft), 1)}`);
}
// Rub at random over shapes full of thin and sharp bits. They may melt, but nothing may shoot out or tear.
for (const id of ['overhang', 'cube', 'thin'] as const) {
  const P = (await loadSample(id)).parts[0].positions, v0 = volume(P), B = [0, 1, 2].map((a) => range(P, a));
  let seed = 7; const rnd = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  for (const r of id === 'thin' ? [0.8, 1.5, 3] : [1.5, 3, 6]) {
    const c = new Clay(P), t0 = performance.now(); let dabs = 0;
    for (let k = 0; k < 30; k++) { let t = Math.floor(rnd() * c.m); while (c.from[t] < 0) t = Math.floor(rnd() * c.m); for (let i = 0; i < 20; i++) { const at = [0, 1, 2].map((a) => (c.V[c.T[t * 3] * 3 + a] + c.V[c.T[t * 3 + 1] * 3 + a] + c.V[c.T[t * 3 + 2] * 3 + a]) / 3) as [number, number, number]; t = rub(c, t, at, r, 0.4); dabs++; for (let h = 0; h < 12; h++) { const l = c.around(c.T[t * 3 + Math.floor(rnd() * 3)]); t = l[Math.floor(rnd() * l.length)]; } } }
    const q = c.soup(), out = Math.max(...[0, 1, 2].map((a) => { const [lo, hi] = range(q, a); return Math.max(B[a][0] - lo, hi - B[a][1]); })), v = volume(q) / v0;
    check(`${id}, ${r} mm brush: no spikes, no tears`, out < brushReach(r) * 0.7 && v < 1.05 && v > 0.5 && open(q) === open(P) && q.every((x) => Number.isFinite(x)), `${f(out, 2)} mm out, volume ${f(v * 100, 1)} %, ${f((performance.now() - t0) / dabs, 1)} ms a touch`);
  }
  const w = smoothAll(P, undefined, { ...all, bump: 2 }), u = buildMesh(w.positions).stats;
  check(`${id}, all at once: still a proper mesh`, u.openEdges === buildMesh(P).stats.openEdges && u.nonManifoldEdges === buildMesh(P).stats.nonManifoldEdges && u.flippedTriangles === 0, `${u.triangles} triangles`);
}
console.log(failed ? `\n${failed} checks failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
