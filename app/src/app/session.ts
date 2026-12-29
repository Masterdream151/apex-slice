/**
 * session.ts: keep the plate between visits, in this browser only.
 *
 * Settings live in localStorage (store.ts). Meshes are too large for that, so the plate goes to
 * IndexedDB: one record per mesh, written once, plus a small record saying what stands where.
 */
import { geos, register } from './geometry';
import { ask, done, open } from './idb';
import { geosOf, get, SceneObject, set, useApp } from './store';

const LIMIT = 300e6; // bytes of mesh data worth keeping
let kept = new Set<string>(), timer = 0, last: SceneObject[] | null = null, running = false;
async function save(): Promise<void> {
  const objects = get().objects;
  if (running || objects === last) return;
  running = true;
  try {
    const d = await open(), need = new Set(geosOf(objects));
    if (!d || [...need].reduce((a, id) => a + geos.get(id)!.positions.byteLength, 0) > LIMIT) return;
    const t = d.transaction(['mesh', 'plate'], 'readwrite'), mesh = t.objectStore('mesh');
    for (const id of need) if (!kept.has(id)) mesh.put(geos.get(id)!.positions, id);
    for (const id of kept) if (!need.has(id)) mesh.delete(id);
    t.objectStore('plate').put(objects, 'now');
    if (await done(t)) { kept = need; last = objects; }
  } finally { running = false; if (get().objects !== objects) later(); }
}
const later = (): void => { clearTimeout(timer); timer = window.setTimeout(() => void save(), 1200); };

/** Put back the plate of the last visit. False if there is none. */
export async function recall(): Promise<boolean> {
  const d = await open();
  if (!d) return false;
  const t = d.transaction(['mesh', 'plate']), objects = (await ask(t.objectStore('plate').get('now'))) as SceneObject[] | undefined;
  if (!Array.isArray(objects)) return false;
  const ids = new Set(geosOf(objects)), found = new Map<string, Float32Array>();
  const all = await Promise.all([...ids].map(async (id) => [id, (await ask(t.objectStore('mesh').get(id))) as Float32Array | undefined] as const));
  for (const [id, p] of all) if (p instanceof Float32Array && p.length) found.set(id, p);
  if (found.size < ids.size) return false;
  for (const [id, p] of found) register(p, id);
  kept = ids; last = objects;
  set({ objects, selected: [], past: [], future: [], stale: false });
  return true;
}
/** Leave the plate empty for the next visit. */
export async function forgetPlate(): Promise<void> {
  clearTimeout(timer); running = true; // nothing is written after this
  const d = await open();
  if (!d) return;
  const t = d.transaction(['mesh', 'plate'], 'readwrite');
  t.objectStore('mesh').clear(); t.objectStore('plate').put([], 'now');
  await done(t);
}
/** Start watching the plate. */
export function remember(): void {
  useApp.subscribe((s, p) => { if (s.objects !== p.objects) later(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(timer); void save(); } });
}
