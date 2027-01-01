/**
 * send.ts: hand the finished G-code to a printer on the home network.
 *
 * A web page may only talk to such a device where the browser has a permission for it (Chrome and
 * Edge, "Local network access"). Most printers do not say that web pages may read their answers;
 * then the file still gets there, but the answer stays hidden, and this file says so instead of
 * claiming success. Creality printers list their files over a second channel, which can be read.
 */
import { hosted } from './save';

export type LinkKind = 'creality' | 'klipper' | 'octoprint';
export interface Link { kind: LinkKind; host: string; key: string }
/** Kept apart from the other settings, so address and key never end up in a shared project. */
const KEY = 'apexslice.link';
export function readLink(): Link {
  try { const l = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (l && ['creality', 'klipper', 'octoprint'].includes(l.kind)) return { kind: l.kind, host: String(l.host ?? ''), key: String(l.key ?? '') }; } catch { /* nothing stored */ }
  return { kind: 'creality', host: '', key: '' };
}
export function keepLink(l: Link): void { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* storage blocked */ } }

/** Can this page reach a device at home at all? */
export const reach = (): 'yes' | 'browser' | 'hosted' => (hosted() ? 'hosted' : location.protocol !== 'https:' || 'targetAddressSpace' in Request.prototype ? 'yes' : 'browser');

/** "http://192.168.1.50/files" → "192.168.1.50". Only addresses inside a home network are taken. */
export function hostOf(text: string): string | null {
  const t = text.trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').toLowerCase(), m = /^([a-z0-9.-]+)(:\d{1,5})?$/.exec(t);
  if (!m) return null;
  const q = m[1].split('.'), ip = q.length === 4 && q.every((v) => /^\d{1,3}$/.test(v) && +v < 256);
  if (ip) { const [a, b] = q.map(Number); return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b > 15 && b < 32) || (a === 169 && b === 254) || (a === 100 && b > 63 && b < 128) ? t : null; }
  return /\.(local|lan|home|internal|localdomain)$/.test(m[1]) || (!m[1].includes('.') && /[a-z]/.test(m[1])) ? t : null;
}
const bare = (host: string): string => host.replace(/:\d+$/, '');

export class SendError extends Error {}
const call = (url: string, init: RequestInit = {}, ms = 20000): Promise<Response> => fetch(url, { ...init, credentials: 'omit', signal: AbortSignal.timeout(ms), targetAddressSpace: /^https?:\/\/(127\.|localhost)/.test(url) ? 'loopback' : 'local' } as RequestInit);
/** `seen`: the answer could be read. `blind`: something answered, but the browser may not show it. */
type Probe = { how: 'seen'; status: number } | { how: 'blind' } | { how: 'none' };
async function probe(url: string, headers?: Record<string, string>): Promise<Probe> {
  try { return { how: 'seen', status: (await call(url, { headers }, 45000)).status }; } catch { /* no answer, or one we may not read */ }
  try { await call(url, { mode: 'no-cors' }, 8000); return { how: 'blind' }; } catch { return { how: 'none' }; }
}
async function unreachable(host: string): Promise<never> {
  let denied = false;
  for (const name of ['local-network-access', 'local-network']) try { denied ||= (await navigator.permissions.query({ name: name as PermissionName })).state === 'denied'; } catch { /* not known here */ }
  throw new SendError(denied ? 'The browser is not allowed to look for devices on your network. Click the icon beside the web address, allow "Local network access", then try again.' : `Nothing answered at ${host}. Check that the printer is on, that this device is on the same Wi-Fi, and that the address is right.`);
}

export interface Sent { /** the printer confirmed it */ sure: boolean; text: string }
export async function sendTo(link: Link, name: string, gcode: Uint8Array, start: boolean): Promise<Sent> {
  const host = hostOf(link.host);
  if (!host) throw new SendError("That is not an address on a home network. It looks like 192.168.1.50 and stands in the printer's network settings.");
  const file = new Blob([gcode as BlobPart], { type: 'application/octet-stream' });
  if (link.kind === 'creality') return creality(host, name.normalize('NFKD').replace(/[^\x21-\x7e]+/g, '_').replace(/[^\w.-]+/g, '_'), file);
  return link.kind === 'klipper' ? klipper(host, name, file, start, link.key.trim()) : octoprint(host, name, file, start, link.key.trim());
}

/** Creality's own service, as used by Creality Print: a form upload, and a WebSocket that lists the files. */
async function creality(host: string, name: string, file: Blob): Promise<Sent> {
  const base = `http://${bare(host)}`, seen = await probe(`${base}/info`);
  if (seen.how === 'none') return unreachable(host);
  const form = new FormData(); form.append('file', file, name);
  try {
    const r = await call(`${base}/upload/${encodeURIComponent(name)}`, { method: 'POST', body: form, ...(seen.how === 'blind' ? { mode: 'no-cors' as const } : {}) }, 600000);
    if (r.type !== 'opaque' && !r.ok) throw new SendError(`The printer refused the file (code ${r.status}).`);
  } catch (e) { if (e instanceof SendError) throw e; throw new SendError('The connection broke off while sending. Try again.'); }
  return (await listed(bare(host), name)) ? { sure: true, text: `${name} is on the printer. Start it on the printer's screen; that is also where you match the colors to the spools.` } : { sure: false, text: `${name} was sent, but the printer did not confirm it. Look for it in the file list on its screen.` };
}
function listed(host: string, name: string): Promise<boolean> {
  return new Promise((done) => {
    let ws: WebSocket, ask = 0;
    const end = (v: boolean): void => { clearTimeout(limit); clearInterval(ask); try { ws?.close(); } catch { /* closed already */ } done(v); }, limit = window.setTimeout(() => end(false), 12000);
    try { ws = new WebSocket(`ws://${host}:9999`); } catch { end(false); return; }
    const want = (): void => { if (ws.readyState === 1) ws.send(JSON.stringify({ method: 'get', params: { reqGcodeFile: 1 } })); };
    ws.onopen = () => { want(); ask = window.setInterval(want, 2500); }; // the list may lag a moment behind
    ws.onerror = () => end(false);
    ws.onmessage = (e) => { const t = String(e.data); if (t.includes('heart_beat')) ws.send('ok'); else if (t.includes('retGcodeFileInfo') && t.includes(name)) end(true); };
  });
}

/** Moonraker, behind Mainsail or Fluidd. */
async function klipper(host: string, name: string, file: Blob, start: boolean, key: string): Promise<Sent> {
  const head = key ? { 'X-Api-Key': key } : undefined;
  let base = '', how: Probe = { how: 'none' };
  for (const h of /:\d+$/.test(host) ? [host] : [`${host}:7125`, host]) { how = await probe(`http://${h}/server/info`, head); if (how.how === 'seen' ? how.status !== 404 : how.how === 'blind') { base = `http://${h}`; break; } }
  if (!base) return unreachable(host);
  if (how.how === 'seen' && (how.status === 401 || how.status === 403)) throw new SendError('This printer wants an API key. Its own page shows it at /access/api_key.');
  const form = new FormData(); form.append('root', 'gcodes'); form.append('print', String(start)); form.append('file', file, name);
  let r: Response;
  try { r = await call(`${base}/server/files/upload`, { method: 'POST', body: form, ...(how.how === 'seen' ? { headers: head } : { mode: 'no-cors' as const }) }, 600000); } catch { throw new SendError('The connection broke off while sending. Try again.'); }
  if (r.type === 'opaque') return { sure: false, text: `${name} was sent${start ? ' with the order to start' : ''}. This printer does not let web pages read its answer, so check its screen or its web page.` };
  if (!r.ok) throw new SendError(`The printer refused the file (code ${r.status}).`);
  const back = await r.json().catch(() => null) as { print_started?: boolean } | null;
  return start && back?.print_started === false ? { sure: true, text: `${name} is on the printer, but it did not start. It may be busy or not ready.` } : { sure: true, text: start ? `${name} is on the printer and starting.` : `${name} is on the printer.` };
}

async function octoprint(host: string, name: string, file: Blob, start: boolean, key: string): Promise<Sent> {
  if (!key) throw new SendError('OctoPrint needs an API key. You find it in OctoPrint under Settings, Application Keys.');
  const base = `http://${host}`, head = { 'X-Api-Key': key }, p = await probe(`${base}/api/version`, head);
  if (p.how === 'none') return unreachable(host);
  if (p.how === 'blind') throw new SendError('OctoPrint answered but does not let web pages in. In OctoPrint open Settings, API, turn on "Allow Cross Origin Resource Sharing (CORS)", and restart it.');
  if (p.status === 401 || p.status === 403) throw new SendError('OctoPrint did not accept the API key.');
  const form = new FormData(); form.append('file', file, name); form.append('print', String(start));
  let r: Response;
  try { r = await call(`${base}/api/files/local`, { method: 'POST', body: form, headers: head }, 600000); } catch { throw new SendError('The connection broke off while sending. Try again.'); }
  if (!r.ok) throw new SendError(r.status === 409 ? 'OctoPrint is printing a file with this name right now.' : `OctoPrint refused the file (code ${r.status}).`);
  return { sure: true, text: start ? `${name} is on OctoPrint and starting.` : `${name} is on OctoPrint.` };
}
/** The page the printer itself serves. */
export const pageOf = (l: Link): string | null => { const h = hostOf(l.host); return h && `http://${l.kind === 'creality' && !/:\d+$/.test(h) ? `${h}:4408` : h}`; };
