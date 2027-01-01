/** Send.tsx: the window that sends a finished print to a printer at home. */
import { ExternalLink, Loader2, Send as Plane, Share, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { exportGcode, gcodeName } from '../app/actions';
import { keepLink, Link, LinkKind, pageOf, reach, readLink, SendError, sendTo } from '../app/send';
import { get, set, useApp } from '../app/store';
import { Button, cx, IconButton, Select, Toggle } from './bits';

const KINDS: readonly (readonly [LinkKind, string])[] = [['creality', 'Creality (K1, K2, Ender-3 V3)'], ['klipper', 'Klipper (Mainsail, Fluidd)'], ['octoprint', 'OctoPrint']];
const WHERE: Record<LinkKind, string> = { creality: "On the printer's screen: Settings, Network. It looks like 192.168.1.50.", klipper: 'What you type to open Mainsail or Fluidd, like 192.168.1.50 or printer.local.', octoprint: 'What you type to open OctoPrint, like 192.168.1.50 or octopi.local.' };
const iPhone = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const text = 'w-full min-w-0 bg-transparent px-2 focus-visible:outline-none';

export function SendDialog() {
  const r = useApp((s) => s.result), [link, setLink] = useState<Link>(readLink), [start, setStart] = useState(false), [state, setState] = useState<{ kind: 'idle' | 'busy' | 'good' | 'maybe' | 'bad'; text?: string }>({ kind: 'idle' });
  const box = useRef<HTMLDivElement>(null), can = reach(), name = gcodeName(), page = pageOf(link), busy = state.kind === 'busy', close = (): void => set({ sending: false });
  useEffect(() => { const was = document.activeElement as HTMLElement | null; box.current?.focus(); return () => was?.focus?.(); }, []);
  if (!r) return null;
  const put = (d: Partial<Link>): void => { const l = { ...link, ...d }; setLink(l); keepLink(l); if (!busy) setState({ kind: 'idle' }); };
  const go = async (): Promise<void> => {
    setState({ kind: 'busy' });
    try { const s = await sendTo(link, name, r.gcode, start && link.kind !== 'creality'); setState({ kind: s.sure ? 'good' : 'maybe', text: s.text }); setStart(false); }
    catch (e) { setState({ kind: 'bad', text: e instanceof SendError ? e.message : 'Sending did not work. Export the G-code and copy it over instead.' }); }
  };
  const file = (): File => new File([r.gcode as BlobPart], name, { type: 'text/plain' });
  const shares = can !== 'hosted' && !!navigator.canShare?.({ files: [file()] });
  return (
    <div className="fixed inset-0 z-50 grid grid-cols-[minmax(0,420px)] content-center justify-center overflow-y-auto bg-coal/70 p-3" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Send to printer" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape' && !busy) close(); }} className="card w-full max-w-[420px] p-4 outline-none">
        <div className="mb-3 flex items-center gap-2"><h2 className="flex-1 text-[18px] font-semibold">Send to printer</h2><IconButton size="sm" icon={<X size={17} />} label="Close" onClick={close} disabled={busy} /></div>
        <p className="mb-3 truncate text-[13px] text-faint" title={name}>{name}, sliced for {r.printer.name}</p>
        {can === 'yes' ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!busy && link.host.trim()) void go(); }}>
            <div><label htmlFor="sd-kind" className="mb-1 block text-dim">Printer software</label><Select id="sd-kind" className="w-full" value={link.kind} options={KINDS} onChange={(kind) => put({ kind })} /></div>
            <div><label htmlFor="sd-host" className="mb-1 block text-dim">Address on your network</label>
              <span className="field flex items-center"><input id="sd-host" className={text} value={link.host} placeholder="192.168.1.50" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => put({ host: e.target.value })} /></span>
              <p className="mt-1 text-[13px] leading-snug text-faint">{WHERE[link.kind]}</p></div>
            {link.kind !== 'creality' && <div><label htmlFor="sd-key" className="mb-1 block text-dim">API key{link.kind === 'klipper' ? ' (only if yours asks for one)' : ''}</label><span className="field flex items-center"><input id="sd-key" type="password" autoComplete="off" className={text} value={link.key} onChange={(e) => put({ key: e.target.value })} /></span></div>}
            {link.kind === 'creality' ? <p className="text-[13px] leading-snug text-faint">The file goes to the printer. You start it on the printer's screen, where you also match the colors.</p>
              : <div className="flex min-h-8 items-center justify-between gap-2"><label htmlFor="sd-start" className="text-dim">Start printing right away</label><Toggle id="sd-start" value={start} onChange={setStart} /></div>}
            {start && link.kind !== 'creality' && <p className="text-[13px] leading-snug text-orange">Make sure the bed is empty and clean.</p>}
            <Button tone="cyan" className="!h-11 w-full text-[16px]" disabled={busy || !link.host.trim()} onClick={() => void go()}>{busy ? <><Loader2 size={17} className="animate-spin" />Sending</> : <><Plane size={17} />{start && link.kind !== 'creality' ? 'Send and print' : 'Send'}</>}</Button>
            {busy && <p role="status" className="text-[13px] leading-snug text-faint">If the browser asks to look for devices on your local network, press Allow.</p>}
          </form>
        ) : (
          <div className="space-y-3">
            <p className="leading-snug text-dim">{can === 'hosted' ? 'This shared view may not talk to devices on your network. Open apexslice.com in Chrome or Edge to send straight to the printer.' : iPhone() ? 'Apple does not let websites talk to a printer on your Wi-Fi, in any browser on an iPhone or iPad. Chrome or Edge on a computer or an Android phone can send it directly.' : 'This browser does not let websites talk to a printer on your Wi-Fi. Chrome and Edge do.'}</p>
            {can === 'browser' && <p className="leading-snug text-dim">From here, save the file, open your printer's own page and upload it there.</p>}
            {shares && <Button tone="cyan" className="!h-11 w-full" onClick={() => void navigator.share({ files: [file()] }).catch(() => undefined)}><Share size={16} />Share or save the file</Button>}
            {!shares && <Button tone="cyan" className="!h-11 w-full" onClick={() => void exportGcode()}>Save the file</Button>}
            {can === 'browser' && <div><label htmlFor="sd-host" className="mb-1 block text-dim">Your printer's address</label><span className="field flex items-center"><input id="sd-host" className={text} value={link.host} placeholder="192.168.1.50" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => put({ host: e.target.value })} /></span></div>}
          </div>
        )}
        {state.text && <p role="status" className={cx('mt-3 rounded-md border px-3 py-2 leading-snug', state.kind === 'good' ? 'border-green/50 text-green' : state.kind === 'maybe' ? 'border-orange/50 text-orange' : 'border-red/50 text-red')}>{state.text}</p>}
        {can !== 'hosted' && page && !busy && <a href={page} target="_blank" rel="noreferrer" className="mt-3 flex items-center justify-center gap-1.5 text-[14px] text-cyan hover:underline pointer-coarse:py-2">Open the printer's page<ExternalLink size={14} /></a>}
      </div>
    </div>
  );
}
export const openSend = (): void => { if (get().result && !get().stale) set({ sending: true }); };
