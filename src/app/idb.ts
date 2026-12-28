/** idb.ts: the small database that keeps meshes and your fonts between visits, in this browser only. */
const NAME = 'apexslice';
let db: Promise<IDBDatabase | null> | null = null;
export const open = (): Promise<IDBDatabase | null> => (db ??= new Promise((ok) => {
  try {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('mesh'); r.result.createObjectStore('plate'); };
    r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null);
  } catch { ok(null); } // blocked in some private windows and sandboxes
}));
export const done = (t: IDBTransaction): Promise<boolean> => new Promise((ok) => { t.oncomplete = () => ok(true); t.onerror = t.onabort = () => ok(false); });
export const ask = <T>(r: IDBRequest<T>): Promise<T | undefined> => new Promise((ok) => { r.onsuccess = () => ok(r.result); r.onerror = () => ok(undefined); });

