/**
 * pool.ts: hands chunks of work to helper threads and does some of them itself.
 * A helper that fails or never answers costs time, not the result: its chunk is done here instead.
 */
import { AnyRound, Chunk, chunks, work } from './share';

export interface Done { k: number; data?: Float64Array }
export interface Helper { send: (k: number, c: Chunk) => void; onDone: (d: Done) => void }
/** Let messages from the helpers through. */
const breath = (): Promise<void> => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });

export async function share(helpers: Helper[], r: AnyRound, at: (f: number) => void): Promise<unknown[]> {
  const parts = chunks(r, helpers.length + 1), got: (Float64Array | undefined)[] = new Array(parts.length), busy = new Map<Helper, number>();
  let next = 0, done = 0, wake: (() => void) | null = null;
  const put = (k: number, d: Float64Array): void => { if (!got[k]) { got[k] = d; done++; at(done / parts.length); } };
  const feed = (h: Helper): void => { if (next < parts.length) { const k = next++; busy.set(h, k); h.send(k, r.pack(parts[k])); } else busy.delete(h); };
  for (const h of helpers) { h.onDone = (d) => { put(d.k, d.data ?? work(r.pack(parts[d.k]))); feed(h); wake?.(); }; feed(h); }
  while (next < parts.length) { const k = next++; put(k, work(r.pack(parts[k]))); await breath(); }
  while (done < parts.length) {
    const before = done;
    await new Promise<void>((ok) => { const t = setTimeout(ok, 15000); wake = () => { clearTimeout(t); ok(); }; });
    if (done === before) { const k = parts.findIndex((_, i) => !got[i]); if (k >= 0) put(k, work(r.pack(parts[k]))); } // no word for a long time
  }
  for (const h of helpers) h.onDone = () => undefined;
  const out: unknown[] = [];
  parts.forEach((l, k) => r.unpack(got[k]!, l, out));
  return out;
}
