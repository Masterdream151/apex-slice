/** Report.tsx: the window for telling support about a problem. */
import { Check, Copy, Mail, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { details, mailLink, SUPPORT } from '../app/report';
import { set } from '../app/store';
import { Button, IconButton } from './bits';

export function ReportDialog({ about }: { /** the message that led here */ about: string }) {
  const [words, setWords] = useState(about ? `I got this message: ${about}\n\n` : ''), [facts] = useState(() => details()), [copied, setCopied] = useState(false), [opened, setOpened] = useState(false), box = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null);
  const close = (): void => set({ reporting: null });
  useEffect(() => { const was = document.activeElement as HTMLElement | null; const a = area.current; if (a && !matchMedia('(pointer: coarse)').matches) { a.focus(); a.setSelectionRange(a.value.length, a.value.length); } else box.current?.focus(); return () => was?.focus?.(); }, []);
  const copy = async (): Promise<void> => {
    const t = `${words.trim()}\n\n---\n${facts}`;
    try { await navigator.clipboard.writeText(t); } catch { const a = document.createElement('textarea'); a.value = t; box.current!.append(a); a.select(); document.execCommand('copy'); a.remove(); }
    setCopied(true); setTimeout(() => setCopied(false), 2500);
  };
  return (
    <div className="fixed inset-0 z-50 grid grid-cols-[minmax(0,460px)] content-center justify-center overflow-y-auto bg-coal/70 p-3" onPointerDown={(e) => { if (e.target === e.currentTarget && !words.trim()) close(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Report a problem" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }} className="card w-full p-4 outline-none">
        <div className="mb-3 flex items-center gap-2"><h2 className="flex-1 text-[18px] font-semibold">Report a problem</h2><IconButton size="sm" icon={<X size={17} />} label="Close" onClick={close} /></div>
        <label htmlFor="rp-words" className="mb-1 block text-dim">What were you doing, and what went wrong?</label>
        <textarea ref={area} id="rp-words" rows={5} value={words} onChange={(e) => setWords(e.target.value)} className="scroll w-full resize-y rounded-md border border-line bg-coal px-2.5 py-2 text-[16px] leading-snug focus-visible:border-cyan focus-visible:outline-none" />
        <p className="mb-1 mt-3 text-dim">These details go along with it</p>
        <pre tabIndex={0} aria-label="Details" className="scroll max-h-[160px] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-line px-2.5 py-2 font-sans text-[13px] leading-snug text-faint">{facts}</pre>
        <p className="mt-2 text-[13px] leading-snug text-faint">Your models are not sent. If one of them is the problem, attach the file to the email.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a href={mailLink(words, facts)} onClick={() => setOpened(true)} className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md bg-cyan px-3 text-[16px] font-semibold text-coal hover:brightness-110"><Mail size={17} />Open email</a>
          <Button className="!h-11 text-[16px]" onClick={() => void copy()}>{copied ? <><Check size={17} className="text-green" />Copied</> : <><Copy size={16} />Copy it all</>}</Button>
        </div>
        {opened && <p role="status" className="mt-3 leading-snug text-dim">Press send in your email app. If none opened, use Copy it all and mail it to <span className="text-ink">{SUPPORT}</span>.</p>}
      </div>
    </div>
  );
}
