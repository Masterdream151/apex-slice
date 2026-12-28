/**
 * toolpaths.ts: draws every move of the parsed G-code.
 *
 * One bead template is instanced once per move. The nozzle's positions form a single chain
 * (point i → point i+1 is move i), so both ends of every instance are read from the same
 * buffer at different offsets: 20 bytes per move, no index, one draw call per ~100k moves.
 * Scrubbing only changes uniforms and instance counts; no buffer is touched.
 */
import * as THREE from 'three';
import { Feat, FEATURES } from '../engine/features';
import type { Preview } from '../engine/parse';
import { Filament } from '../engine/settings';
import type { ColorBy } from '../app/store';

const CHUNK = 100_000;

const VERT = /* glsl */ `
precision highp float; precision highp int;
in vec3 iA; in vec3 iB; in vec2 iDim; in vec4 iCol;
uniform int uBase, uMin, uMax, uMask, uActive;
uniform float uFrac, uDim;
out vec3 vN; out vec3 vCol; out vec3 vPos;
void main() {
  int id = uBase + gl_InstanceID;
  int feat = int(iCol.a * 255.0 + 0.5);
  if (id < uMin || id >= uMax || ((uMask >> feat) & 1) == 1 || iDim.x <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 b = id == uMax - 1 ? mix(iA, iB, uFrac) : iB;
  vec3 d = b - iA;
  float len = length(d.xy);
  vec3 dir = len > 1e-5 ? vec3(d.xy / len, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 side = vec3(-dir.y, dir.x, 0.0);
  // Template: x = sideways (-1..1), y = up (-1..1), z = 0 start / 1 end, plus a tip that rounds the joint.
  float w = iDim.x * 65.535 * 0.5 * 0.97, h = iDim.y * 65.535 * 0.5;
  vec3 p = (position.z > 0.5 ? b : iA) + side * position.x * w + dir * normal.z * w * 0.55;
  p.z += -h + position.y * h; // the nozzle rides on top of the bead
  vN = normalize(side * normal.x + vec3(0.0, 0.0, normal.y) + dir * normal.z);
  float k = id < uActive ? uDim : 1.0;
  vCol = mix(vec3(0.085, 0.085, 0.095), iCol.rgb, k);
  vPos = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const FRAG = /* glsl */ `
precision highp float;
in vec3 vN; in vec3 vCol; in vec3 vPos;
out vec4 outColor;
uniform vec3 uLight;
void main() {
  vec3 n = normalize(vN), v = normalize(cameraPosition - vPos);
  float key = max(dot(n, uLight), 0.0), head = max(dot(n, v), 0.0);
  float s = 0.30 + 0.42 * key + 0.34 * head;
  float spec = pow(max(dot(n, normalize(uLight + v)), 0.0), 24.0) * 0.14;
  outColor = vec4(vCol * s + spec, 1.0);
}`;

/** Hexagonal cross-section (cheap, reads as a rounded bead) with a tapered cap at each end. */
function template(lite: boolean): THREE.InstancedBufferGeometry {
  const ring: [number, number][] = lite ? [[1, 0], [0, 1], [-1, 0], [0, -1]] : [[1, 0], [0.62, 1], [-0.62, 1], [-1, 0], [-0.62, -1], [0.62, -1]];
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const m = ring.length;
  for (const e of [0, 1]) for (const [x, y] of ring) { const l = Math.hypot(x, y); pos.push(x, y, e); nor.push(x / l, y / l, 0); }
  for (let i = 0; i < m; i++) { const j = (i + 1) % m; idx.push(i, j, m + j, i, m + j, m + i); }
  for (const e of [0, 1]) { // caps
    const c = pos.length / 3;
    pos.push(0, 0, e); nor.push(0, 0, e ? 1 : -1);
    for (let i = 0; i < m; i++) { const j = (i + 1) % m, a = e * m + i, b = e * m + j; if (e) idx.push(a, b, c); else idx.push(b, a, c); }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

interface Uniforms { [k: string]: { value: unknown }; uBase: { value: number }; uMin: { value: number }; uMax: { value: number }; uMask: { value: number }; uActive: { value: number }; uFrac: { value: number }; uDim: { value: number } }
interface Chunk { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; u: Uniforms; from: number; to: number; col: THREE.InstancedBufferAttribute }

export interface ViewRange { min: number; max: number; frac: number; active: number; dim: boolean; hidden: number }

export class Toolpaths {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private p: Preview | null = null;
  private travel: THREE.LineSegments | null = null;
  private travelIds: Uint32Array = new Uint32Array();
  private seams: THREE.Points | null = null;
  private retracts: THREE.Points | null = null;

  dispose(): void {
    for (const c of this.chunks) { c.geo.dispose(); (c.mesh.material as THREE.Material).dispose(); }
    for (const o of [this.travel, this.seams, this.retracts]) if (o) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    this.chunks = []; this.travel = this.seams = this.retracts = null; this.p = null;
    this.group.clear();
  }

  load(p: Preview, filaments: Filament[], by: ColorBy): void {
    this.dispose();
    this.p = p;
    const lite = p.n > 700_000;
    const dim = new Uint16Array(p.n * 2);
    // Widths and heights in µm; moves that extrude nothing get width 0 and are skipped by the shader.
    for (let i = 0; i < p.n; i++) { dim[i * 2] = Math.min(65535, p.width[i] * 1000); dim[i * 2 + 1] = Math.min(65535, p.height[i] * 1000); }
    const light = new THREE.Vector3(-0.45, -0.55, 0.8).normalize();
    for (let from = 0; from < p.n; from += CHUNK) {
      const to = Math.min(p.n, from + CHUNK), geo = template(lite);
      const chain = new THREE.InstancedInterleavedBuffer(p.pos.subarray(from * 3, (to + 1) * 3), 3, 1);
      geo.setAttribute('iA', new THREE.InterleavedBufferAttribute(chain, 3, 0));
      geo.setAttribute('iB', new THREE.InterleavedBufferAttribute(chain, 3, 3));
      geo.setAttribute('iDim', new THREE.InstancedBufferAttribute(dim.subarray(from * 2, to * 2), 2, true));
      const col = new THREE.InstancedBufferAttribute(new Uint8Array((to - from) * 4), 4, true);
      geo.setAttribute('iCol', col);
      geo.instanceCount = to - from;
      const u: Uniforms = { uBase: { value: from }, uMin: { value: 0 }, uMax: { value: p.n }, uMask: { value: 0 }, uActive: { value: 0 }, uFrac: { value: 1 }, uDim: { value: 1 }, uLight: { value: light } };
      const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: u }));
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.chunks.push({ mesh, geo, u, from, to, col });
    }
    const list: number[] = [];
    for (let i = 0; i < p.n; i++) if (p.feat[i] >= Feat.Travel) list.push(i);
    this.travelIds = Uint32Array.from(list);
    this.recolor(filaments, by);
  }

  /** Lines are created on first use: most people never switch travels on. */
  private buildTravel(): void {
    const p = this.p!, ids = this.travelIds;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(ids.length * 6), col = new Uint8Array(ids.length * 6);
    ids.forEach((m, i) => {
      pos.set(p.pos.subarray(m * 3, m * 3 + 6), i * 6);
      const c = p.feat[m] === Feat.Wipe ? [229, 231, 235] : [96, 118, 150];
      col.set([...c, ...c], i * 6);
    });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    this.travel = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75 }));
    this.travel.frustumCulled = false;
    this.group.add(this.travel);
  }
  private points(xyz: Float32Array, color: number, size: number): THREE.Points {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(xyz, 3));
    const o = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: true }));
    o.position.z = 0.25; // sit just above the bead instead of inside it
    o.frustumCulled = false;
    this.group.add(o);
    return o;
  }

  recolor(filaments: Filament[], by: ColorBy): void {
    const p = this.p;
    if (!p) return;
    const feat = FEATURES.map((f) => rgb(f.color)), tool = Array.from({ length: 16 }, (_, i) => rgb(filaments[i]?.color ?? '#cccccc'));
    const s = scaleFor(p, by);
    let layer = 0;
    for (const c of this.chunks) {
      const a = c.col.array as Uint8Array;
      for (let i = c.from; i < c.to; i++) {
        while (layer + 1 < p.layerZ.length && i >= p.layerStart[layer + 1]) layer++;
        const o = (i - c.from) * 4;
        const k = by === 'feature' ? feat[p.feat[i]] : by === 'tool' ? tool[p.tool[i]] : ramp((valueOf(p, by, i, layer) - s.min) / (s.max - s.min || 1));
        a[o] = k[0]; a[o + 1] = k[1]; a[o + 2] = k[2]; a[o + 3] = p.feat[i];
      }
      c.col.needsUpdate = true;
    }
  }

  view(r: ViewRange, showSeams: boolean, showRetracts: boolean): void {
    const p = this.p;
    if (!p) return;
    for (const c of this.chunks) {
      const on = c.from < r.max && c.to > r.min;
      c.mesh.visible = on;
      if (!on) continue;
      c.geo.instanceCount = Math.min(c.to, r.max) - c.from;
      c.u.uMin.value = r.min; c.u.uMax.value = r.max; c.u.uMask.value = r.hidden; c.u.uActive.value = r.dim ? r.active : 0; c.u.uFrac.value = r.frac; c.u.uDim.value = 0.36;
    }
    const wantT = (r.hidden & (1 << Feat.Travel)) === 0;
    if (wantT && !this.travel && this.travelIds.length) this.buildTravel();
    if (this.travel) {
      this.travel.visible = wantT;
      const a = lower(this.travelIds, r.min), b = lower(this.travelIds, r.max);
      this.travel.geometry.setDrawRange(a * 2, (b - a) * 2);
    }
    if (showSeams && !this.seams && p.seams.length) this.seams = this.points(p.seams, 0xffffff, 1.1);
    if (this.seams) { this.seams.visible = showSeams; const a = lower(p.seamMove, r.min), b = lower(p.seamMove, r.max); this.seams.geometry.setDrawRange(a, b - a); }
    if (showRetracts && !this.retracts && p.retracts.length) this.retracts = this.points(p.retracts, 0xff3b6b, 1.1);
    if (this.retracts) { this.retracts.visible = showRetracts; const a = lower(p.retractMove, r.min), b = lower(p.retractMove, r.max); this.retracts.geometry.setDrawRange(a, b - a); }
  }
}

/** First index whose value is >= v. */
export function lower(a: Uint32Array, v: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; }
  return lo;
}

/* ------------------------------------------------------------------ */
/* Colour scales                                                        */
/* ------------------------------------------------------------------ */

export type Rgb = [number, number, number];
export const rgb = (h: string): Rgb => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
// Lightness rises steadily from start to end, so the scale still reads in greyscale and for colour-blind viewers.
const STOPS: Rgb[] = ['#2b2466', '#5a2a9c', '#a5309f', '#e34c78', '#ff8a4a', '#ffc95c', '#fff8c9'].map(rgb);
export function ramp(t: number): Rgb {
  t = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(t)), f = t - i, a = STOPS[i], b = STOPS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
export const css = (c: Rgb): string => `rgb(${c.map(Math.round).join(' ')})`;
export const RAMP_CSS = `linear-gradient(90deg, ${STOPS.map(css).join(', ')})`;

export function valueOf(p: Preview, by: ColorBy, i: number, layer: number): number {
  switch (by) {
    case 'layertime': return Math.log(Math.max(0.1, p.layerTime[layer]));
    case 'speed': return p.speed[i];
    case 'flow': return p.flow[i];
    case 'width': return p.width[i];
    case 'fan': return p.fan[i];
    default: return 0;
  }
}
const scaleCache = new WeakMap<Preview, Partial<Record<ColorBy, { min: number; max: number }>>>();
/** Range actually present among printing moves (start-up lines excluded). */
export function scaleFor(p: Preview, by: ColorBy): { min: number; max: number } {
  const c = scaleCache.get(p) ?? scaleCache.set(p, {}).get(p)!;
  if (c[by]) return c[by];
  let min = Infinity, max = -Infinity;
  if (by === 'fan') { min = 0; max = 100; }
  else if (by === 'layertime') { for (const t of p.layerTime) { const v = Math.log(Math.max(0.1, t)); if (v < min) min = v; if (v > max) max = v; } }
  else if (by !== 'feature' && by !== 'tool') {
    // Clip the outer 0.5 % so a few odd moves don't flatten the scale.
    const v: number[] = [], step = Math.max(1, Math.floor(p.n / 60000));
    for (let i = 0; i < p.n; i += step) if (p.width[i] > 0 && p.feat[i] !== Feat.Custom) v.push(valueOf(p, by, i, 0));
    v.sort((a, b) => a - b);
    if (v.length) { min = v[Math.floor(v.length * 0.005)]; max = v[Math.floor(v.length * 0.995)]; }
  }
  if (!(max > min)) { max = min + 1; if (!Number.isFinite(min)) { min = 0; max = 1; } }
  return (c[by] = { min, max });
}
