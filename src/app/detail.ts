/** detail.ts: what the Detail tool puts on or into a part. */
import * as THREE from 'three';
import type { Prism, SolidJob, V3 } from '../engine/solid';
import { invert } from '../engine/solid';
import { bodyOf, NewPart, solid } from './model';
import { boundsOf, circle, extruded, hexagon, Layer, Loop, rectangle, screwHole } from './outline';
import { Detail, SceneObject } from './store';

/** Outlines for the current settings. `deep` stands in for "right through". */
export async function layersOf(d: Detail, deep: number): Promise<Layer[]> {
  const one = (l: Loop[]): Layer[] => (l.length ? [{ loops: l }] : []);
  switch (d.shape) {
    case 'screw': return screwHole(d.screw, d.head, d.through ? deep : d.depth);
    case 'circle': return one([circle(d.dia)]);
    case 'rect': return one([rectangle(d.w, d.h, d.r)]);
    case 'slot': return one([rectangle(Math.max(d.w, d.h), Math.min(d.w, d.h), Math.min(d.w, d.h) / 2)]);
    case 'hex': return one([hexagon(d.flats)]);
    case 'picture': return one(d.art ? d.art.loops.map((l) => l.map(([x, y]) => [(x * d.wide) / 100, (y * d.wide) / 100])) : []);
  }
}
/** Screw holes are always cut; everything else does what is chosen. */
export const actOf = (d: Detail): Detail['act'] => (d.shape === 'screw' ? 'cut' : d.act);
/** Depth range of a layer. `bulge` is how far the surface curves away under the shape. */
export function reach(d: Detail, l: Layer, deep: number, bulge: number): { z0: number; z1: number } {
  const act = actOf(d);
  if (act === 'raise') return { z0: -bulge - 0.01, z1: d.height };
  if (l.z0 !== undefined && l.top !== undefined) return { z0: l.z0, z1: l.z1 ?? 0 };
  return { z0: l.z0 ?? (act === 'cut' && d.through ? -deep : -d.depth), z1: act === 'inlay' ? 0 : bulge + 0.02 };
}

/** Does the tool touch this part at all? Compared as boxes in the plane of the shape. */
function touches(P: Float32Array, frame: number[], box: [number, number, number, number], z0: number, z1: number): boolean {
  const m = invert(frame), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i] * m[k] + P[i + 1] * m[4 + k] + P[i + 2] * m[8 + k] + m[12 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  return lo[0] < box[2] && hi[0] > box[0] && lo[1] < box[3] && hi[1] > box[1] && lo[2] < z1 && hi[2] > z0;
}

/** Carry the detail out on every part of the object it reaches. `part` is the one it was put on. */
export async function applyDetail(o: SceneObject, part: string, d: Detail, layers: Layer[], frame: number[], deep: number, bulge: number): Promise<NewPart[]> {
  const act = actOf(d), prisms = layers.map((l): Prism => ({ loops: l.loops, evenOdd: true, frame, top: l.top, ...reach(d, l, deep, bulge) }));
  const host = o.parts.find((p) => p.id === part)!, slot = d.slot ?? host.slot, box = boundsOf(layers.flatMap((l) => l.loops)), z0 = Math.min(...prisms.map((p) => p.z0)), z1 = Math.max(...prisms.map((p) => p.z1));
  const name = d.shape === 'picture' ? d.art?.name ?? 'Picture' : 'Detail';
  const out: NewPart[] = [], filler: Float32Array[] = [];
  for (const p of o.parts) {
    const b = bodyOf(o, p), base = { id: p.id, name: p.name, slot: p.slot };
    if ((act === 'raise' && p !== host) || !touches(b.positions, frame, box, z0, z1)) { out.push({ ...b, ...base }); continue; }
    if (act === 'raise') {
      if (slot === p.slot && !b.paint) { out.push({ ...(await solid({ op: 'join', base: b, tools: prisms })).parts[0], ...base }); continue; }
      // Another filament: a body of its own that starts at the surface.
      out.push({ ...b, ...base });
      const solidLayers = prisms.map((q, i) => { const e = extruded(layers[i], q.z0, q.z1), v = new THREE.Vector3(), m = new THREE.Matrix4().fromArray(frame); for (let k = 0; k < e.length; k += 3) v.fromArray(e, k).applyMatrix4(m).toArray(e, k); return e; });
      for (const e of solidLayers) out.push({ ...(await solid({ op: 'cut', base: { positions: e }, tools: [{ positions: b.positions }] })).parts[0], name, slot });
      continue;
    }
    const r = await solid({ op: act === 'inlay' ? 'inlay' : 'cut', base: b, tools: prisms } as SolidJob);
    out.push({ ...r.parts[0], ...base });
    if (r.parts[1]?.positions.length) filler.push(r.parts[1].positions);
  }
  if (act === 'inlay') {
    if (!filler.length) throw new Error('The shape does not reach into the part here.');
    const all = new Float32Array(filler.reduce((a, f) => a + f.length, 0));
    filler.reduce((a, f) => { all.set(f, a); return a + f.length; }, 0);
    out.push({ positions: all, name, slot });
  }
  return out;
}
export type { V3 };
