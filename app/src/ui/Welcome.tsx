/** Introduction for first-time visitors, reopened with About: what this is, who made it, where files go. */
import { Download, FileInput, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button, IconButton } from './bits';
import { install, onSite, useInstall } from '../app/install';
import { HELP } from '../app/report';
import { Logo } from './Logo';

const KEY = 'apexslice.welcomed';
export const isNew = (): boolean => { try { return !localStorage.getItem(KEY); } catch { return true; } };
const seen = (): void => { try { localStorage.setItem(KEY, '1'); } catch { /* blocked: it shows again next time */ } };

export function Welcome({ first, close, pick }: { first: boolean; close: () => void; pick: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), inst = useInstall(), site = onSite(), apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); d.querySelector<HTMLElement>('#welcome')?.focus({ preventScroll: true }); return () => d.close(); }, []);
  const leave = (): void => { seen(); close(); };
  return (
    <dialog
      ref={ref} aria-labelledby="welcome" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); leave(); }}
      onClick={(e) => { if (e.target === e.currentTarget) leave(); }}
      className="scroll m-0 h-dvh max-h-none w-full max-w-none border-line2 bg-panel p-0 text-ink backdrop:bg-coal/45 sm:w-[500px] sm:border-r"
    >
      <div className="flex min-h-full flex-col px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(20px,env(safe-area-inset-top))] sm:px-10 sm:pt-8">
        <div className="flex items-center gap-2.5"><Logo /><span className="text-[19px] font-semibold tracking-[-0.01em]">ApexSlice</span><span className="flex-1" /><IconButton icon={<X size={18} />} label="Close" onClick={leave} className="-mr-2" /></div>

        <h2 id="welcome" tabIndex={-1} className="mt-8 text-[34px] font-semibold leading-[1.1] tracking-[-0.02em] !outline-none sm:mt-12 sm:text-[42px]">A 3D slicer and model editor with no paywall</h2>
        <p className="mt-4 text-[17px] leading-relaxed text-dim">Open an STL, 3MF or STEP file, reshape it, add text, then slice it for your printer. It all runs in your browser, with nothing to install and no account.</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button tone="cyan" className="!h-11 !px-4 text-[16px] sm:!px-5" onClick={() => { leave(); pick(); }}><FileInput size={17} className="max-[380px]:hidden" />Import a model</Button>
          <Button className="!h-11 !px-3 text-[16px] sm:!px-5" onClick={leave}>{first ? 'Try the sample boat' : 'Back to the plate'}</Button>
        </div>

        <section className="mt-10 border-t border-line pt-6">
          <h3 className="text-[19px] font-semibold">Who made this</h3>
          <div className="mt-2 space-y-3 text-[16px] leading-relaxed text-dim">
            <p>I’m a middle-aged guy who got sick of hitting a paywall every time I wanted to do something in a slicer or a 3D app. So I made my own.</p>
            <p>ApexSlice is 100% free to the public. It’s for anyone else with that mindset.</p>
          </div>
        </section>

        {site && !inst.done && <section className="mt-7">
          <h3 className="text-[19px] font-semibold">Keep it like an app</h3>
          <p className="mt-2 text-[16px] leading-relaxed text-dim">{inst.ask ? 'Put ApexSlice with your other apps. It opens in its own window and keeps working without internet.' : apple ? 'In Safari, tap the Share button, then Add to Home Screen. It opens full screen and keeps working without internet.' : 'It keeps working without internet once it has been open. In Chrome or Edge, the browser menu can install it like an app.'}</p>
          {inst.ask && <Button className="mt-3" onClick={() => void install()}><Download size={16} />Install ApexSlice</Button>}
        </section>}

        <section className="mt-7">
          <h3 className="text-[19px] font-semibold">Your files stay with you</h3>
          <p className="mt-2 text-[16px] leading-relaxed text-dim">Models open and slice on your own device and are never uploaded. Your plate and settings are saved in this browser only. Some fonts download from jsDelivr, a public font host, when you use them.</p>
        </section>

        <section className="mt-7">
          <h3 className="text-[19px] font-semibold">Help and contact</h3>
          <p className="mt-2 text-[16px] leading-relaxed text-dim"><a href={HELP} target="_blank" rel="noopener" className="text-cyan underline underline-offset-2 hover:brightness-110">Read the how-tos</a>. Found a bug or have an idea? Email <a href="mailto:support@apexslice.com" className="text-cyan underline underline-offset-2 hover:brightness-110">support@apexslice.com</a>.</p>
        </section>
      </div>
    </dialog>
  );
}
