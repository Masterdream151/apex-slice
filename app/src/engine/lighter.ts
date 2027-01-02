/** lighter.ts: fewer triangles for heavy meshes, without moving the surface further than allowed. */
import { MeshoptSimplifier as S } from 'meshoptimizer/simplifier';
import { buildMesh } from './mesh';

/** Edges where the paint changes stay where they are. */
export async function lighter(P: Float32Array, paint: Uint8Array | undefined, error: number): Promise<{ positions: Float32Array; paint?: Uint8Array }> {
  await S.ready;
  const m = buildMesh(P, paint), V = Float32Array.from(m.verts), T = Uint32Array.from(m.tris), n = V.length / 3, kinds = m.paint && m.paint.some((k) => k) ? [...new Set(m.paint)] : [0], lock = new Uint8Array(n);
  if (kinds.length > 1) { const seen = new Int16Array(n).fill(-1); T.forEach((v, i) => { const k = m.paint![Math.floor(i / 3)]; if (seen[v] >= 0 && seen[v] !== k) lock[v] = 1; seen[v] = k; }); }
  let total = 0;
  const res = kinds.map((k) => {
    const idx = kinds.length > 1 ? T.filter((_, i) => m.paint![Math.floor(i / 3)] === k) : T;
    const [r] = S.simplifyWithAttributes(idx, V, 3, new Float32Array(n), 1, [0], lock, 12, error, ['ErrorAbsolute', ...(kinds.length > 1 ? ['LockBorder' as const] : [])]);
    total += r.length; return r;
  });
  const positions = new Float32Array(total * 3), mark = new Uint8Array(total / 3);
  let at = 0;
  res.forEach((r, q) => { mark.fill(kinds[q], at / 3, (at + r.length) / 3); for (const v of r) { positions[at * 3] = V[v * 3]; positions[at * 3 + 1] = V[v * 3 + 1]; positions[at * 3 + 2] = V[v * 3 + 2]; at++; } });
  return { positions, paint: mark.some((x) => x) ? mark : undefined };
}
