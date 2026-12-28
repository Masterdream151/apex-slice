/**
 * mesh.ts: triangle soup → indexed, consistently wound, edge-connected mesh.
 *
 * STL files store every triangle separately. Slicing needs connectivity: when two
 * triangles share an edge, both must produce *exactly* the same intersection point
 * so cross-sections close without tolerance-based guessing.
 */

export interface IndexedMesh {
  /** xyz per vertex, millimetres */
  verts: Float64Array;
  /** 3 vertex indices per triangle, CCW seen from outside */
  tris: Uint32Array;
  /** 3 edge ids per triangle: edge k joins corner k and corner k+1 */
  triEdges: Uint32Array;
  nEdges: number;
  /** optional per-triangle filament slot from face painting (0 = object default, n = slot n-1) */
  paint?: Uint8Array;
  stats: MeshStats;
}
export interface MeshStats {
  triangles: number;
  vertices: number;
  openEdges: number;
  nonManifoldEdges: number;
  flippedTriangles: number;
  degenerate: number;
  shells: number;
  volume: number;
}

/** Open-addressing hash over integer triples. Several times faster than Map<string, …>. */
export class TripleHash {
  private mask: number;
  private keys: Int32Array; private vals: Int32Array;
  count = 0;
  constructor(expected: number) {
    let c = 16;
    while (c < expected * 2) c <<= 1;
    this.mask = c - 1;
    this.keys = new Int32Array(c * 3);
    this.vals = new Int32Array(c).fill(-1);
  }
  /** Returns the existing id for (a,b,c) or stores `next` and returns it. */
  put(a: number, b: number, c: number, next: number): number {
    // Badly welded files can hold six times more vertices than a clean mesh, so grow on demand.
    if (this.count * 3 > this.mask * 2) this.grow();
    let i = TripleHash.hash(a, b, c) & this.mask;
    const { keys, vals, mask } = this;
    for (;;) {
      const v = vals[i];
      if (v < 0) {
        vals[i] = next; keys[i * 3] = a; keys[i * 3 + 1] = b; keys[i * 3 + 2] = c; this.count++;
        return next;
      }
      if (keys[i * 3] === a && keys[i * 3 + 1] === b && keys[i * 3 + 2] === c) return v;
      i = (i + 1) & mask;
    }
  }
  private static hash(a: number, b: number, c: number): number {
    const h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) | 0;
    return h ^ (h >>> 15);
  }
  private grow(): void {
    const { keys, vals } = this, cap = vals.length * 2, mask = cap - 1;
    const k2 = new Int32Array(cap * 3), v2 = new Int32Array(cap).fill(-1);
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] < 0) continue;
      let j = TripleHash.hash(keys[i * 3], keys[i * 3 + 1], keys[i * 3 + 2]) & mask;
      while (v2[j] >= 0) j = (j + 1) & mask;
      v2[j] = vals[i]; k2[j * 3] = keys[i * 3]; k2[j * 3 + 1] = keys[i * 3 + 1]; k2[j * 3 + 2] = keys[i * 3 + 2];
    }
    this.keys = k2; this.vals = v2; this.mask = mask;
  }
}

/** Weld grid: 1e-4 mm. Well below print resolution, but coarse enough to absorb float32 noise. */
const WELD = 1e4;

/**
 * @param pos   9 floats per triangle (three xyz corners), already in world space (mm)
 * @param paint optional filament id per triangle
 * @param mirrored true when the object's transform flips handedness, so winding must be reversed
 */
export function buildMesh(pos: Float32Array | Float64Array, paint?: Uint8Array, mirrored = false): IndexedMesh {
  const nIn = Math.floor(pos.length / 9);
  const hash = new TripleHash(Math.max(64, nIn));
  const verts: number[] = [];
  let tris = new Uint32Array(nIn * 3);
  let outPaint = paint ? new Uint8Array(nIn) : undefined;
  let nt = 0, degenerate = 0, nv = 0;
  const id = [0, 0, 0];
  for (let t = 0; t < nIn; t++) {
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, x = pos[o], y = pos[o + 1], z = pos[o + 2];
      const v = hash.put(Math.round(x * WELD), Math.round(y * WELD), Math.round(z * WELD), nv);
      if (v === nv) { verts.push(x, y, z); nv++; }
      id[k] = v;
    }
    if (id[0] === id[1] || id[1] === id[2] || id[0] === id[2]) { degenerate++; continue; }
    tris[nt * 3] = id[0];
    tris[nt * 3 + 1] = mirrored ? id[2] : id[1];
    tris[nt * 3 + 2] = mirrored ? id[1] : id[2];
    if (outPaint) outPaint[nt] = paint![t];
    nt++;
  }
  tris = tris.slice(0, nt * 3);
  if (outPaint) outPaint = outPaint.slice(0, nt);
  const V = Float64Array.from(verts);

  // ---- shared edges -------------------------------------------------
  const eh = new TripleHash(Math.max(64, nt * 2));
  const triEdges = new Uint32Array(nt * 3);
  let ne = 0;
  // For each edge: up to two (triangle*4 + corner*... ) users, the rest only counted.
  const users = new Uint8Array(nt * 3);
  const e0 = new Int32Array(nt * 3).fill(-1), e1 = new Int32Array(nt * 3).fill(-1);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = tris[t * 3 + k], b = tris[t * 3 + ((k + 1) % 3)];
    const e = eh.put(Math.min(a, b), Math.max(a, b), 0, ne);
    if (e === ne) ne++;
    triEdges[t * 3 + k] = e;
    if (users[e] === 0) e0[e] = t * 3 + k; else if (users[e] === 1) e1[e] = t * 3 + k;
    if (users[e] < 255) users[e]++;
  }
  let openEdges = 0, nonManifoldEdges = 0;
  for (let e = 0; e < ne; e++) { if (users[e] === 1) openEdges++; else if (users[e] > 2) nonManifoldEdges++; }

  // ---- winding repair ---------------------------------------------------
  // Two neighbours agree when they traverse their common edge in opposite directions.
  // Triangles linked by agreeing edges form a patch; a healthy mesh is one big patch per
  // shell. Isolated flipped triangles show up as tiny patches that disagree with their
  // surroundings, and only those are turned around. (Flooding across *every* edge instead
  // would let a single bad edge flip half the model.)
  const partner = (me: number): number => { const e = triEdges[me]; return users[e] !== 2 ? -1 : e0[e] === me ? e1[e] : e0[e]; };
  const patch = new Int32Array(nt).fill(-1);
  const size: number[] = [];
  const stack: number[] = [];
  const clash: [number, number][] = [];
  for (let s = 0; s < nt; s++) {
    if (patch[s] >= 0) continue;
    const id2 = size.length;
    patch[s] = id2; stack.push(s);
    let count = 0;
    while (stack.length) {
      const t = stack.pop()!;
      count++;
      for (let k = 0; k < 3; k++) {
        const o = partner(t * 3 + k);
        if (o < 0) continue;
        const ot = Math.floor(o / 3);
        if (tris[t * 3 + k] === tris[o]) { if (t < ot) clash.push([t, ot]); continue; }
        if (patch[ot] < 0) { patch[ot] = id2; stack.push(ot); }
      }
    }
    size.push(count);
  }
  const flipPatch = new Uint8Array(size.length), seen = new Uint8Array(size.length);
  const links: number[][] = size.map(() => []);
  let patchLinks = 0;
  for (const [t, u] of clash) if (patch[t] !== patch[u]) { links[patch[t]].push(patch[u]); links[patch[u]].push(patch[t]); patchLinks++; }
  const order = patchLinks ? size.map((_, i) => i).sort((m, q) => size[q] - size[m]) : [];
  let shells = size.length;
  for (const r of order) {
    if (seen[r]) continue;
    seen[r] = 1;
    const queue = [r];
    for (let q = 0; q < queue.length; q++) for (const c of links[queue[q]]) if (!seen[c]) { seen[c] = 1; shells--; flipPatch[c] = flipPatch[queue[q]] ^ 1; queue.push(c); }
  }
  // Signed volume by the divergence theorem. An inside-out export comes out negative as a
  // whole; inner shells (cavities) are negative on their own and must stay that way.
  let volume = 0;
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const v = (V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c]) +
      V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c])) / 6;
    volume += flipPatch[patch[t]] ? -v : v;
  }
  const invertAll = volume < 0;
  if (invertAll) volume = -volume;
  let flippedTriangles = 0;
  for (let t = 0; t < nt; t++) {
    if ((flipPatch[patch[t]] === 1) !== invertAll) {
      const o = t * 3, b = tris[o + 1]; tris[o + 1] = tris[o + 2]; tris[o + 2] = b;
      // corner order a,b,c → a,c,b turns edges (ab,bc,ca) into (ac,cb,ba)
      const x = triEdges[o]; triEdges[o] = triEdges[o + 2]; triEdges[o + 2] = x;
      flippedTriangles++;
    }
  }
  return {
    verts: V, tris, triEdges, nEdges: ne, paint: outPaint,
    stats: { triangles: nt, vertices: nv, openEdges, nonManifoldEdges, flippedTriangles, degenerate, shells, volume },
  };
}
