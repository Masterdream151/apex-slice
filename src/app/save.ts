/**
 * save.ts: hand a generated file to the user.
 *
 * Opened as a normal web page, files are saved directly. Inside a claude.ai artifact the
 * page is sandboxed and must ask the host to save; the host accepts a fixed list of file
 * types that does not include .gcode, so there G-code travels inside a .zip.
 */
import { zipInWorker } from './slicer';

interface Downloads { save(r: { filename: string; data: Blob | Uint8Array | string }): Promise<{ status: string }> }
interface ClaudeHost { use(name: string): Promise<unknown> }
const host = (): ClaudeHost | undefined => (window as unknown as { claude?: ClaudeHost }).claude;
let pending: Promise<Downloads | null> | null = null;
/** Resolved early so the save call itself happens inside the click. */
export const downloads = (): Promise<Downloads | null> => (pending ??= host()?.use ? host()!.use('downloads').then((d) => d as Downloads | null).catch(() => null) : Promise.resolve(null));
export const hosted = (): boolean => !!host()?.use;

const HOST_TYPES = new Set(['json', 'txt', 'zip', 'csv', 'png', 'stl', '3mf', 'md']);

export type SaveOutcome = { ok: true; name: string; how: 'saved' | 'zipped' | 'copied' } | { ok: false; reason: string };
/** What to tell the user once a save went through. */
export const savedText = (o: { name: string; how: 'saved' | 'zipped' | 'copied' }): string =>
  o.how === 'zipped' ? `Saved ${o.name}. Unzip it to get the .gcode file for your printer.`
    : o.how === 'copied' ? `Files cannot be saved from this shared view, so the contents were copied. Paste them into a text file named ${o.name}.`
      : `Saved ${o.name}.`;

export async function saveFile(name: string, data: Uint8Array | string, mime = 'application/octet-stream'): Promise<SaveOutcome> {
  // The host may take a minute to say no; a click should not hang that long.
  const d = await Promise.race([downloads(), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
  if (d) {
    let body: Uint8Array | string = data, file = name, zipped = false;
    const ext = name.split('.').pop()!.toLowerCase();
    if (!HOST_TYPES.has(ext)) { body = await zipInWorker(name, typeof data === 'string' ? new TextEncoder().encode(data) : data); file = name + '.zip'; zipped = true; }
    try {
      await d.save({ filename: file, data: new Blob([body as BlobPart]) });
      return { ok: true, name: file, how: zipped ? 'zipped' : 'saved' };
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (code === 'declined') return { ok: false, reason: '' };
      if (code === 'rate_limited') return { ok: false, reason: 'A save prompt is already open. Answer it, then try again.' };
      if (code === 'host_unavailable') return { ok: false, reason: 'This app cannot save files. Open the page in a browser to export.' };
      return { ok: false, reason: 'Saving is not available in this view. Open the page in a browser to export.' };
    }
  }
  if (hosted() && /\.(stl|3mf)$/i.test(name)) return { ok: false, reason: 'Files cannot be saved from this shared view. Open the page while signed in to claude.ai to export.' };
  if (hosted()) { // guests of a shared page get no file saving, and the sandbox drops ordinary downloads silently
    try {
      await navigator.clipboard.writeText(typeof data === 'string' ? data : new TextDecoder().decode(data));
      return { ok: true, name, how: 'copied' };
    } catch { return { ok: false, reason: 'Files cannot be saved from this shared view. Open the page while signed in to claude.ai to export.' }; }
  }
  try {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return { ok: true, name, how: 'saved' };
  } catch { return { ok: false, reason: 'The browser blocked the download.' }; }
}
