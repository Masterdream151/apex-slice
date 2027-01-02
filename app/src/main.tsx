import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { addSample } from './app/actions';
import { prepareInstall } from './app/install';
import { watchErrors } from './app/report';
import { downloads } from './app/save';
import { recall, remember } from './app/session';
import { recallFonts } from './fonts/fontRegistry';
import { dropped, get, persistable, restore, set } from './app/store';
import './index.css';
import { SampleId } from './samples';
import { App } from './ui/App';
import { Rescue } from './ui/Rescue';

/*
 * Session hand-over. When the hosted page is updated while someone has it open, the host
 * reloads it and passes back whatever snapshot() returned: settings plus any sample parts.
 * The plate itself comes back from the browser's own storage; the samples only matter where
 * that is blocked.
 */
interface Snapshot { saved?: Parameters<typeof restore>[0]; scene?: { sample: string; pos: [number, number, number]; quat: [number, number, number, number]; scale: [number, number, number]; slots: number[] }[] }
interface Hot { snapshot(f: () => unknown): void; ready?(f: (d: Snapshot) => void): void; data?: Snapshot }
const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;

prepareInstall();
watchErrors();
async function start(d: Snapshot): Promise<void> {
  if (d?.saved) set(restore(d.saved));
  createRoot(document.getElementById('root')!).render(<StrictMode><Rescue><App /></Rescue></StrictMode>);
  void downloads(); // resolve early, so saving later happens within the click
  void recallFonts().catch(() => undefined);
  const back = await Promise.race([recall().catch(() => false), new Promise<false>((r) => setTimeout(() => r(false), 4000))]);
  if (!back && d?.scene?.length) {
    for (const o of d.scene) {
      await addSample(o.sample as SampleId);
      const s = get(), last = s.objects[s.objects.length - 1];
      set({ objects: s.objects.map((q) => (q === last ? dropped({ ...q, pos: o.pos, quat: o.quat, scale: o.scale, parts: q.parts.map((p, i) => ({ ...p, slot: o.slots[i] ?? p.slot })) }) : q)) });
    }
    set({ past: [], selected: [] });
  } else if (!back && !get().objects.length) { await addSample('benchy', true); set({ past: [], stale: false }); }
  remember();
}
hot?.snapshot(() => {
  const s = get();
  return { saved: persistable(s), scene: s.objects.filter((o) => o.sample).map((o) => ({ sample: o.sample, pos: o.pos, quat: o.quat, scale: o.scale, slots: o.parts.map((p) => p.slot) })) };
});
if (hot?.ready) hot.ready((d) => void start(d ?? {})); else void start(hot?.data ?? {});
