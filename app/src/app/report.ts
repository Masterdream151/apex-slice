/** report.ts: what a problem report says about the browser and the program. Nothing is sent from here; people see all of it first. */
import { VERSION } from '../engine/version';
import { allPlates } from './plates';
import { geos } from './geometry';
import { get, onBad } from './store';

export const SUPPORT = 'support@apexslice.com', HELP = 'https://apexslice.com/help/', NEWS = 'https://apexslice.com/whats-new/';
const seen: string[] = [], began = Date.now();
const note = (t: string): void => { const m = Math.round((Date.now() - began) / 60000), line = `${m} min in: ${t.replace(/\s+/g, ' ').slice(0, 220)}`; if (!seen.some((s) => s.endsWith(line.slice(line.indexOf(':'))))) seen.push(line); if (seen.length > 5) seen.shift(); };
/** Remember the last few errors, in this tab only. */
export function watchErrors(): void {
  window.addEventListener('error', (e) => { if (e.message) note(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`); });
  window.addEventListener('unhandledrejection', (e) => note(String((e.reason as Error)?.message ?? e.reason)));
  onBad.push(note);
}
function graphics(): string {
  try { const g = document.querySelector('canvas')?.getContext('webgl2'); if (!g) return 'no 3D view'; const x = g.getExtension('WEBGL_debug_renderer_info'); return String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER)).slice(0, 90); } catch { return 'unknown'; }
}
export function details(error?: string): string {
  const s = get(), all = allPlates(s), objects = all.flatMap((p) => p.objects), tris = objects.reduce((a, o) => a + o.parts.reduce((b, p) => b + (geos.get(p.geo)?.tris ?? 0), 0), 0), p = s.process;
  return [
    `ApexSlice ${VERSION} at ${location.protocol === 'file:' ? 'a saved copy' : location.host}`,
    `Browser: ${navigator.userAgent}`,
    `Screen: ${window.innerWidth} x ${window.innerHeight}, graphics: ${graphics()}`,
    `Printer: ${s.printer.name}, filament: ${s.filaments.map((f) => f.material).join(', ')}`,
    `Settings: ${p.layerHeight} mm layers, ${p.wallCount} walls, ${p.infillDensity} % ${p.infillPattern}${p.support ? `, ${p.supportType} supports` : ''}${p.vase ? ', vase mode' : ''}`,
    `On ${all.length > 1 ? `${all.length} plates` : 'the plate'}: ${objects.length} ${objects.length === 1 ? 'object' : 'objects'}, ${tris.toLocaleString('en')} triangles. Tool: ${s.tool}, view: ${s.mode}`,
    ...(error ? [`Error: ${error}`] : []), ...(seen.length ? ['Last messages:', ...seen.map((l) => `- ${l}`)] : []),
  ].join('\n');
}
/** Mail programs cut off long links, so the details come last and may be shortened. */
export function mailLink(words: string, facts: string): string {
  const body = `${words.trim() || '(What were you doing, and what went wrong?)'}\n\n---\n${facts}`;
  return `mailto:${SUPPORT}?subject=${encodeURIComponent('ApexSlice problem')}&body=${encodeURIComponent(body.slice(0, 1700))}`;
}
