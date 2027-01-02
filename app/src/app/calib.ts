/**
 * calib.ts: small test prints that find the right temperature, flow and retraction.
 *
 * Every step of a test carries its value in raised digits. Temperature and retraction change with
 * the height while it prints (see `Tune` in generate.ts); flow differs from tile to tile.
 */
import type { Tune } from '../engine/generate';
import type { Own } from '../engine/regions';

export type TestKind = 'temp' | 'flow' | 'retract';
export interface PrintTest { kind: TestKind; /** value of each step; `z` is where it starts */ steps: { z: number; v: number }[] }
export interface TestModel { name: string; test: PrintTest; parts: { name: string; solids: Float32Array[]; own?: Own }[] }
type V3 = [number, number, number];

/** Solid between two rectangles, one above the other; the upper one may be larger or moved. */
function block([x0, y0, z0]: V3, [x1, y1, z1]: V3, top: [number, number] = [x0, x1]): Float32Array {
  const c: V3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [top[0], y0, z1], [top[1], y0, z1], [top[1], y1, z1], [top[0], y1, z1]];
  return new Float32Array([[0, 3, 2], [0, 2, 1], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].flatMap((t) => t.flatMap((i) => c[i])));
}
/* Digits made of bars: top, upper left, upper right, middle, lower left, lower right, bottom. */
const BARS: Record<string, string> = { 0: '1110111', 1: '0010010', 2: '1011101', 3: '1011011', 4: '0111010', 5: '1101011', 6: '1101111', 7: '1010010', 8: '1111111', 9: '1111011' };
const W = 2.6, H = 4.6, T = 0.8, STEP = W + 1;
const wide = (s: string): number => [...s].reduce((a, c) => a + (c === '.' ? T + 0.8 : STEP), 0) - (STEP - W);
/** Rectangles [x0, y0, x1, y1] of a number centred on the origin. */
function digits(s: string): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  let x = -wide(s) / 2;
  for (const c of s) {
    const y = -H / 2, m = y + H / 2 - T / 2;
    if (c === '.') { out.push([x - 0.2, y, x - 0.2 + T, y + T]); x += T + 0.8; continue; }
    const b: [number, number, number, number][] = [[x, y + H - T, x + W, y + H], [x, m, x + T, y + H], [x + W - T, m, x + W, y + H], [x, m, x + W, m + T], [x, y, x + T, m + T], [x + W - T, y, x + W, m + T], [x, y, x + W, y + T]];
    b.forEach((q, i) => { if (BARS[c][i] === '1') out.push(q); });
    x += STEP;
  }
  return out;
}
/** Raised on a wall that faces the front (−Y) at `y`, around x and z. */
const onWall = (s: string, x: number, y: number, z: number): Float32Array[] => digits(s).map(([a, b, c, d]) => block([x + a, y - 0.6, z + b], [x + c, y + 0.4, z + d]));
const onTop = (s: string, x: number, y: number, z: number): Float32Array[] => digits(s).map(([a, b, c, d]) => block([x + a, y + b, z - 0.4], [x + c, y + d, z + 0.6]));
const label = (v: number): string => String(+v.toFixed(2));

/** Hottest at the bottom, 5 °C less every 10 mm. */
export function tempTower(temp: number): TestModel {
  const from = Math.round(temp / 5) * 5 + 15, steps = Array.from({ length: 8 }, (_, i) => ({ z: 1.2 + i * 10, v: from - i * 5 })), s: Float32Array[] = [block([-27, -7, 0], [27, 7, 1.2])];
  for (const { z, v } of steps) {
    const a = z - 0.1, b = z + 10;
    s.push(block([-22, -5, a], [-8, 5, b - 0.8]), block([-21.4, -4.4, b - 1], [-8.6, 4.4, b])); // pillar with a groove between steps
    s.push(block([10, -5, a], [16, 5, b - 0.8]), block([10.6, -4.4, b - 1], [15.4, 4.4, b]));
    s.push(block([-9, -4, b - 3], [11, 4, b - 1.4])); // a bridge
    s.push(block([15, -4, z + 1], [16, 4, z + 7], [15, 22])); // and a lean of 45 degrees
    s.push(...onWall(label(v), -15, -5, z + 4.6));
  }
  steps[0] = { ...steps[0], z: 0 };
  return { name: `Temperature tower ${steps[7].v} to ${from}`, test: { kind: 'temp', steps }, parts: [{ name: 'Tower', solids: s }] };
}
/** Two posts with air between them; the retraction grows with the height. */
export function retractTower(length: number): TestModel {
  const by = length > 2.5 ? 1 : 0.2, list = Array.from({ length: 8 }, (_, i) => +(by * (i + 1)).toFixed(2)), steps = list.map((v, i) => ({ z: 1.2 + i * 7, v })), s: Float32Array[] = [block([-28, -8, 0], [28, 8, 1.2])];
  for (const { z, v } of steps) for (const x of [-20, 20]) {
    s.push(block([x - 5, -5, z - 0.1], [x + 5, 5, z + 6.4]), block([x - 4.4, -4.4, z + 6.2], [x + 4.4, 4.4, z + 7]));
    if (x < 0) s.push(...onWall(label(v), x, -5, z + 3.2));
  }
  steps[0] = { ...steps[0], z: 0 };
  return { name: `Retraction test ${list[0]} to ${list[7]} mm`, test: { kind: 'retract', steps }, parts: [{ name: 'Posts', solids: s }] };
}
/** Seven flat tiles; the best one has a closed, smooth top. */
export function flowTiles(): TestModel {
  const list = [94, 96, 98, 100, 102, 104, 106];
  return {
    name: 'Flow test 94 to 106 %', test: { kind: 'flow', steps: list.map((v) => ({ z: 0, v })) },
    parts: list.map((v, i) => { const x = (i < 4 ? i - 1.5 : i - 5) * 29, y = i < 4 ? 20 : -20; return { name: `${v} %`, solids: [block([x - 12, y - 6, 0], [x + 12, y + 16, 1.6]), block([x - 7, y - 15, 0], [x + 7, y - 5.5, 1.6]), ...onTop(String(v), x, y - 10.5, 1.6)], own: { flowRatio: v, infillDensity: 100 } }; }),
  };
}
/** What the slicer has to change on the way up. Only tests that stand on the plate at their own size count. */
export function tunesOf(tests: PrintTest[]): Tune[] {
  const t = tests.find((q) => q.kind !== 'flow');
  return t ? t.steps.map(({ z, v }) => (t.kind === 'temp' ? { z, temp: v } : { z, retract: v })) : [];
}
