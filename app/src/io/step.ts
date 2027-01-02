/**
 * step.ts: open STEP and IGES files from CAD programs.
 * The reader is large (8 MB), so it is a file of its own on the site and only fetched when needed.
 */
import type { ImportedObject } from './types';

interface Reply { error?: string; name?: string; list?: { name: string; color: [number, number, number] | null; positions: Float32Array }[] }
const hex = (c: number[]): string => `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

export async function parseSTEP(buf: ArrayBuffer, name: string, iges: boolean): Promise<{ list: ImportedObject[]; colors: string[] }> {
  const url = new URL('./step/reader.js', document.baseURI);
  if (!/^https?:$/.test(url.protocol)) throw new Error('STEP files can only be opened on apexslice.com, not in this saved copy.');
  let w: Worker;
  try { w = new Worker(url); } catch { throw new Error('STEP files can only be opened on apexslice.com itself.'); }
  const r = await new Promise<Reply>((ok, no) => {
    w.onmessage = (e: MessageEvent<Reply>) => ok(e.data);
    w.onerror = (e) => { e.preventDefault(); no(new Error('the STEP reader could not be loaded. Check your connection and try again.')); };
    w.postMessage({ bytes: new Uint8Array(buf), iges, fine: 0.03 });
  }).finally(() => w.terminate());
  if (r.error) throw new Error(r.error);
  const got = (r.list ?? []).filter((m) => m.positions.length);
  if (!got.length) throw new Error('the file holds no solid shapes, only lines or points.');
  const colors = [...new Set(got.map((m) => hex(m.color ?? [0.8, 0.8, 0.8])))], several = colors.length > 1;
  return {
    colors: several ? colors : [],
    list: [{ name, parts: got.map((m, i) => ({ name: m.name || (got.length > 1 ? `Body ${i + 1}` : name), positions: m.positions, slot: several ? colors.indexOf(hex(m.color ?? [0.8, 0.8, 0.8])) : undefined })) }],
  };
}
