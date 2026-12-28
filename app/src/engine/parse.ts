/**
 * parse.ts: G-code → preview.
 *
 * The preview never sees the slicer's internal data. It is rebuilt from the very bytes that
 * the Export button saves: positions, widths, speeds, fan and time all come from this parser.
 * Whatever is on screen is therefore exactly what the printer will be told to do, and files
 * from other slicers can be dropped in and inspected the same way.
 */
import { Feat, FEATURES, TYPE_ALIASES } from './features';
import { MotionLimits, MotionModel } from './motion';

export interface Preview {
  /** number of straight moves */
  n: number;
  /** nozzle positions, xyz × (n+1); move i runs from point i to point i+1 */
  pos: Float32Array;
  feat: Uint8Array;
  tool: Uint8Array;
  /** bead width recovered from E: w = E·A / (length·height) */
  width: Float32Array;
  height: Float32Array;
  /** commanded speed, mm/s */
  speed: Float32Array;
  /** volumetric flow, mm³/s */
  flow: Float32Array;
  /** 0-100 % */
  fan: Uint8Array;
  /** cumulative print time at the end of each move, s */
  time: Float32Array;
  /** line number of each move */
  line: Uint32Array;
  /** first move of each layer, length = layers + 1 */
  layerStart: Uint32Array;
  layerZ: Float32Array;
  layerTime: Float32Array;
  /** byte offset of every line, length = lines + 1 */
  lineStart: Uint32Array;
  /** xyz per seam and the move that starts there */
  seams: Float32Array; seamMove: Uint32Array;
  /** xyz per retraction and the move after which it happens */
  retracts: Float32Array; retractMove: Uint32Array;
  stats: PreviewStats;
}
export interface PreviewStats {
  time: number;
  /** per feature: seconds and mm of filament */
  featTime: number[]; featE: number[];
  /** filament per tool, mm */
  toolE: number[];
  toolChanges: number; toolTime: number; retractions: number;
  travelDist: number; printDist: number;
  maxFlow: number; maxSpeed: number;
  bounds: [number, number, number, number, number, number];
}

export function parseGcode(
  data: Uint8Array,
  opt: { limits: MotionLimits; diameters: number[]; toolChangeTime: number; accel: number; onProgress?: (f: number) => void },
): Preview {
  const len = data.length;
  let cap = Math.max(1024, Math.floor(len / 22));
  let pos = new Float32Array((cap + 1) * 3), feat = new Uint8Array(cap), tool = new Uint8Array(cap), width = new Float32Array(cap), height = new Float32Array(cap);
  let speed = new Float32Array(cap), flow = new Float32Array(cap), fan = new Uint8Array(cap), time = new Float32Array(cap), line = new Uint32Array(cap);
  const grow = (): void => {
    cap = Math.floor(cap * 1.6);
    const g = <T extends Float32Array | Uint8Array | Uint32Array>(o: T, n: number): T => { const x = new (o.constructor as new (n: number) => T)(n); x.set(o as never); return x; };
    pos = g(pos, (cap + 1) * 3); feat = g(feat, cap); tool = g(tool, cap); width = g(width, cap); height = g(height, cap);
    speed = g(speed, cap); flow = g(flow, cap); fan = g(fan, cap); time = g(time, cap); line = g(line, cap);
  };
  let lineCap = Math.max(1024, Math.floor(len / 18)), lineStart = new Uint32Array(lineCap);
  const area = opt.diameters.map((d) => Math.PI * (d / 2) ** 2);
  const A = (t: number): number => area[t] ?? area[0] ?? 2.405;

  // machine state
  let x = 0, y = 0, z = 0, e = 0, ox = 0, oy = 0, oz = 0; // o* = G92 offsets
  let absXYZ = true, absE = true, F = 20, accel = opt.accel, tAccel = 0, T = 0, fanNow = 0;
  let cur: Feat = Feat.Custom, h = 0.2, layerH = 0.2, zPrint = 0;
  let homed = false; // position is unknown until the first complete move
  let n = 0, ln = 0;
  let debt = 0; // retracted filament waiting to be pushed back
  let pendingSeam = false, sawLayers = false;
  const layerStart: number[] = [], layerZ: number[] = [];
  const seams: number[] = [], seamMove: number[] = [], retr: number[] = [], retrMove: number[] = [];
  const featE = new Array(FEATURES.length).fill(0), toolE: number[] = [];
  let toolChanges = 0, toolTime = 0, retractions = 0, travelDist = 0, printDist = 0, maxFlow = 0, maxSpeed = 0;
  let bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;

  const model = new MotionModel(opt.limits);
  const extra = new Map<number, number>(); // seconds spent standing still after move i
  model.sink = (id, t) => { if (id >= 0) time[id] = t; else if (t > 0) extra.set(-id - 2, (extra.get(-id - 2) ?? 0) + t); };

  const td = new TextDecoder();
  // number scanner
  let p = 0;
  const num = (): number => {
    let s = 1, v = 0;
    let c = data[p];
    if (c === 45) { s = -1; c = data[++p]; } else if (c === 43) c = data[++p];
    while (c >= 48 && c <= 57) { v = v * 10 + (c - 48); c = data[++p]; }
    if (c === 46) { let f = 0.1; c = data[++p]; while (c >= 48 && c <= 57) { v += (c - 48) * f; f *= 0.1; c = data[++p]; } }
    return s * v;
  };
  const newLayer = (zz: number): void => { layerStart.push(n); layerZ.push(zz); };

  const move = (nx: number, ny: number, nz: number, de: number): void => {
    const dx = nx - x, dy = ny - y, dz = nz - z, dist = Math.hypot(dx, dy, dz);
    if (de !== 0) {
      if (de < 0) debt -= de;
      else { const pay = Math.min(debt, de), net = de - pay; debt -= pay; toolE[T] = (toolE[T] ?? 0) + net; featE[dist > 1e-6 ? cur : Feat.Travel] += net; }
    }
    if (dist < 1e-6) {
      if (de !== 0) {
        model.move(-(n - 1) - 2, 0, 0, 0, de, F, accel);
        if (de < 0) { retractions++; retr.push(x, y, z); retrMove.push(n); }
      }
      return;
    }
    if (!homed) { // first known position: jump there without drawing a line from the origin
      pos[0] = nx; pos[1] = ny; pos[2] = nz; homed = true; x = nx; y = ny; z = nz;
      return;
    }
    if (n >= cap) grow();
    const flat = Math.hypot(dx, dy);
    const printing = de > 0 && flat > 1e-6;
    if (n === 0) { pos[0] = x; pos[1] = y; pos[2] = z; }
    const i = n++;
    const o = (i + 1) * 3;
    pos[o] = nx; pos[o + 1] = ny; pos[o + 2] = nz;
    tool[i] = T; fan[i] = fanNow; speed[i] = F; line[i] = ln;
    if (printing) {
      if (!sawLayers && nz > zPrint + 0.004) { h = zPrint > 0 && nz - zPrint < 1 ? nz - zPrint : Math.min(nz, 0.6); layerH = h; zPrint = nz; newLayer(nz); }
      feat[i] = cur; height[i] = layerH;
      const w = (de * A(T)) / (flat * layerH);
      width[i] = w > 3 ? 3 : w;
      const q = ((de * A(T)) / flat) * F;
      flow[i] = q;
      printDist += flat;
      if (cur !== Feat.Custom) {
        if (q > maxFlow && flat > 0.3) maxFlow = q; // E is rounded to 5 digits, so hair-short moves read noisy
        const r = w / 2;
        if (nx - r < bx0) bx0 = nx - r; if (ny - r < by0) by0 = ny - r; if (nz < bz0) bz0 = nz;
        if (nx + r > bx1) bx1 = nx + r; if (ny + r > by1) by1 = ny + r; if (nz > bz1) bz1 = nz;
      }
      if (pendingSeam) { seams.push(x, y, z); seamMove.push(i); pendingSeam = false; }
    } else {
      feat[i] = de < 0 ? Feat.Wipe : Feat.Travel;
      height[i] = layerH;
      travelDist += dist;
      if (de < 0) { retractions++; }
    }
    if (F > maxSpeed) maxSpeed = F;
    model.move(i, dx, dy, dz, de, F, printing || !tAccel ? accel : tAccel);
    x = nx; y = ny; z = nz;
  };

  let next = 0;
  while (next < len) {
    if (ln + 1 >= lineCap) { lineCap = Math.floor(lineCap * 1.6); const g = new Uint32Array(lineCap); g.set(lineStart); lineStart = g; }
    lineStart[ln] = next;
    let end = data.indexOf(10, next);
    if (end < 0) end = len;
    p = next;
    next = end + 1;
    if (opt.onProgress && (ln & 65535) === 0) opt.onProgress(p / len);
    while (p < end && (data[p] === 32 || data[p] === 9)) p++;
    const c = data[p];
    if (c === 71 /* G */) {
      p++;
      const g = num();
      if (g === 1 || g === 0 || g === 2 || g === 3) {
        let nx = x, ny = y, nz = z, de = 0, i = 0, j = 0;
        while (p < end) {
          const k = data[p++];
          if (k === 59) break;
          if (k === 88) { const v = num(); nx = absXYZ ? v + ox : x + v; }
          else if (k === 89) { const v = num(); ny = absXYZ ? v + oy : y + v; }
          else if (k === 90) { const v = num(); nz = absXYZ ? v + oz : z + v; }
          else if (k === 69) { const v = num(); if (absE) { de = v - e; e = v; } else de = v; }
          else if (k === 70) F = num() / 60;
          else if (k === 73) i = num();
          else if (k === 74) j = num();
        }
        if (g < 2 || (!i && !j)) move(nx, ny, nz, de);
        else {
          // Arc: split into chords no longer than 0.5 mm so everything downstream stays linear.
          const cx = x + i, cy = y + j, r = Math.hypot(i, j), a0 = Math.atan2(y - cy, x - cx);
          let da = Math.atan2(ny - cy, nx - cx) - a0;
          if (g === 2 && da >= -1e-9) da -= 2 * Math.PI; if (g === 3 && da <= 1e-9) da += 2 * Math.PI;
          const m = Math.max(1, Math.min(200, Math.ceil((Math.abs(da) * r) / 0.5))), z0 = z;
          for (let q = 1; q <= m; q++) { const a = a0 + (da * q) / m; move(q === m ? nx : cx + r * Math.cos(a), q === m ? ny : cy + r * Math.sin(a), z0 + ((nz - z0) * q) / m, de / m); }
        }
      } else if (g === 92) {
        let any = false;
        while (p < end) {
          const k = data[p++];
          if (k === 59) break;
          if (k === 69) { e = num(); any = true; } else if (k === 88) { ox = x - num(); any = true; } else if (k === 89) { oy = y - num(); any = true; } else if (k === 90) { oz = z - num(); any = true; }
        }
        if (!any) e = 0;
      } else if (g === 90) { absXYZ = true; } else if (g === 91) absXYZ = false;
      else if (g === 28) { x = y = z = 0; homed = true; if (n === 0) { pos[0] = pos[1] = pos[2] = 0; } }
      else if (g === 4) { let s = 0; while (p < end) { const k = data[p++]; if (k === 59) break; if (k === 80) s += num() / 1000; else if (k === 83) s += num(); } model.wait(s); if (s) extra.set(n - 1, (extra.get(n - 1) ?? 0) + s); }
    } else if (c === 59 /* ; */) {
      // Only a handful of tags matter; look at the first letters before decoding.
      const k = data[p + 1] === 32 ? data[p + 2] : data[p + 1];
      if (k === 84 || k === 76 || k === 90 || k === 72 || k === 83 || k === 67 || k === 70) {
        const s = td.decode(data.subarray(p + 1, Math.min(end, p + 80))).trim();
        if (s.startsWith('TYPE:') || s.startsWith('FEATURE:')) { const t = TYPE_ALIASES[s.slice(s.indexOf(':') + 1).trim().toLowerCase()]; cur = t ?? Feat.Custom; }
        else if (s === 'LAYER_CHANGE' || s === 'CHANGE_LAYER' || /^LAYER:\d+/.test(s)) {
          if (!sawLayers) { sawLayers = true; layerStart.length = 0; layerZ.length = 0; }
          newLayer(z);
        } else if (s.startsWith('Z:') || s.startsWith('Z_HEIGHT:')) { const v = parseFloat(s.slice(s.indexOf(':') + 1)); if (layerZ.length && v > 0) layerZ[layerZ.length - 1] = v; }
        else if (s.startsWith('HEIGHT:') || s.startsWith('LAYER_HEIGHT:')) { const v = parseFloat(s.slice(s.indexOf(':') + 1)); if (v > 0) layerH = v; }
        else if (s === 'SEAM') pendingSeam = true;
      }
    } else if (c === 77 /* M */) {
      p++;
      const m = num();
      if (m === 83) absE = false; else if (m === 82) absE = true;
      else if (m === 107) fanNow = 0;
      else if (m === 106 || m === 204 || m === 205) {
        const w: Record<number, number> = {};
        while (p < end) { const k = data[p++]; if (k === 59) break; if (k >= 65 && k <= 90) w[k] = num(); }
        if (m === 106 && !(w[80] > 0)) fanNow = Math.round((w[83] ?? 255) / 2.55);
        if (m === 204) { if (w[83]) { accel = w[83]; tAccel = 0; } if (w[80]) accel = w[80]; if (w[84]) tAccel = w[84]; }
        if (m === 205 && w[88]) model.corner = w[88];
      }
    } else if (c === 84 /* T */ && data[p + 1] >= 48 && data[p + 1] <= 57) {
      p++;
      const t = num();
      if (t !== T) { if (n > 0 && sawLayers) { toolChanges++; toolTime += opt.toolChangeTime; model.wait(opt.toolChangeTime); extra.set(n - 1, (extra.get(n - 1) ?? 0) + opt.toolChangeTime); debt = 0; } T = t; }
    } else if (c === 83 /* S */) {
      const s = td.decode(data.subarray(p, Math.min(end, p + 160)));
      if (s.startsWith('SET_VELOCITY_LIMIT')) {
        const a = /\bACCEL=([\d.]+)/.exec(s), q = /SQUARE_CORNER_VELOCITY=([\d.]+)/.exec(s);
        if (a) accel = parseFloat(a[1]);
        if (q) model.corner = parseFloat(q[1]);
      }
    }
    ln++;
  }
  model.flush();
  lineStart[ln] = len;

  // ---- totals -----------------------------------------------------------
  if (!layerStart.length) newLayer(0);
  layerStart[0] = 0; // start-up moves belong to the first layer
  const L = layerStart.length;
  const ls = new Uint32Array(L + 1);
  ls.set(layerStart); ls[L] = n;
  const layerTime = new Float32Array(L), featTime = new Array(FEATURES.length).fill(0);
  let t = extra.get(-1) ?? 0, l = 0;
  for (let i = 0; i < n; i++) {
    while (l + 1 < L && i >= ls[l + 1]) l++;
    const pause = extra.get(i) ?? 0;
    featTime[feat[i]] += time[i]; featTime[Feat.Travel] += pause;
    layerTime[l] += time[i] + pause;
    t += time[i] + pause;
    time[i] = t;
  }
  featTime[Feat.Travel] = Math.max(0, featTime[Feat.Travel] - toolTime);
  const cut = <T2 extends Float32Array | Uint8Array | Uint32Array>(a: T2, m: number): T2 => a.slice(0, m) as T2;
  return {
    n, pos: cut(pos, (n + 1) * 3), feat: cut(feat, n), tool: cut(tool, n), width: cut(width, n), height: cut(height, n), speed: cut(speed, n), flow: cut(flow, n),
    fan: cut(fan, n), time: cut(time, n), line: cut(line, n), layerStart: ls, layerZ: Float32Array.from(layerZ), layerTime, lineStart: cut(lineStart, ln + 1),
    seams: Float32Array.from(seams), seamMove: Uint32Array.from(seamMove), retracts: Float32Array.from(retr), retractMove: Uint32Array.from(retrMove),
    stats: {
      time: t, featTime, featE, toolE: Array.from({ length: Math.max(toolE.length, 1) }, (_, i) => toolE[i] ?? 0), toolChanges, toolTime, retractions, travelDist, printDist, maxFlow, maxSpeed,
      bounds: [bx0, by0, bz0, bx1, by1, bz1],
    },
  };
}
