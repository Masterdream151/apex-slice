/** simplify.ts: the command that makes an object or piece lighter. */
import { bodyOf, busy, commitObject, NewPart } from './model';
import { SceneObject, ScenePart, toast } from './store';

export async function simplifyPart(o: SceneObject, p: ScenePart | null, error: number): Promise<void> {
  let before = 0, after = 0;
  const parts = await busy('Making it lighter', async () => {
    await new Promise((r) => setTimeout(r, 30));
    const out: NewPart[] = [], { lighter } = await import('../engine/lighter');
    for (const q of o.parts) {
      const b = bodyOf(o, q), base = { id: q.id, name: q.name, slot: q.slot };
      if ((p && p.id !== q.id) || q.hidden) { out.push({ ...b, ...base }); continue; }
      const r = await lighter(b.positions, b.paint, error), ok = r.positions.length >= 36 && r.positions.length < b.positions.length * 0.98;
      before += b.positions.length / 9; after += (ok ? r.positions : b.positions).length / 9;
      out.push({ ...b, ...(ok ? r : {}), ...base });
    }
    return out;
  });
  if (after >= before) { toast('There is nothing to take away at this setting: every triangle is needed for the shape.', 'info'); return; }
  commitObject(o.id, parts);
  toast(`${Math.round(before).toLocaleString()} → ${Math.round(after).toLocaleString()} triangles. The surface moved by ${error} mm at most.`, 'good', 5000);
}
