/** install.ts: work without a connection, and live on the home screen or desktop like an app. */
import { create } from 'zustand';

interface Ask extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
/** `ask`: the browser can install right away. `done`: it runs as an app already. */
export const useInstall = create<{ ask: Ask | null; done: boolean }>()(() => ({ ask: null, done: typeof matchMedia !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true) }));
/** The website itself, not a saved copy or an embedded one. */
export const onSite = (): boolean => window.top === window && /^https?:$/.test(location.protocol) && !!document.querySelector('script[src*="assets/apexslice"]');

export function prepareInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); useInstall.setState({ ask: e as Ask }); });
  window.addEventListener('appinstalled', () => useInstall.setState({ ask: null, done: true }));
  if (onSite() && 'serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
}
export async function install(): Promise<void> {
  const { ask } = useInstall.getState();
  if (!ask) return;
  await ask.prompt();
  const { outcome } = await ask.userChoice;
  useInstall.setState({ ask: null, done: outcome === 'accepted' });
}
