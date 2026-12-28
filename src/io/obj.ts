import { ImportedObject, ImportedPart } from './types';

/** Wavefront OBJ: polygons are fanned into triangles; `o` / `g` statements become separate parts. */
export function parseOBJ(text: string, name: string): ImportedObject {
  const v: number[] = [];
  const parts: { name: string; tri: number[] }[] = [];
  let cur: { name: string; tri: number[] } | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const t = line.split(/\s+/);
      v.push(+t[1], +t[2], +t[3]);
    } else if (line.startsWith('o ') || line.startsWith('g ')) {
      const label = line.slice(2).trim() || name;
      cur = parts.find((p) => p.name === label) ?? null;
      if (!cur) parts.push((cur = { name: label, tri: [] }));
    } else if (line.startsWith('f ')) {
      if (!cur) parts.push((cur = { name, tri: [] }));
      const count = v.length / 3;
      const id = line.split(/\s+/).slice(1).map((s) => { const k = parseInt(s, 10); return k < 0 ? count + k : k - 1; });
      for (let i = 1; i + 1 < id.length; i++) cur.tri.push(id[0], id[i], id[i + 1]);
    }
  }
  const out: ImportedPart[] = parts.filter((p) => p.tri.length).map((p) => {
    const a = new Float32Array(p.tri.length * 3);
    p.tri.forEach((k, i) => { a[i * 3] = v[k * 3]; a[i * 3 + 1] = v[k * 3 + 1]; a[i * 3 + 2] = v[k * 3 + 2]; });
    return { name: p.name, positions: a };
  });
  if (!out.length) throw new Error('This OBJ contains no faces.');
  return { name, parts: out };
}
