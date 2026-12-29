/** If a part of the page fails, say so and offer a way on, instead of leaving a black screen. */
import { Component, type ReactNode } from 'react';
import { forgetPlate } from '../app/session';
import { cancelText } from '../app/text';
import { get, set } from '../app/store';

export class Rescue extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }
  private back = (): void => {
    try { cancelText(); } catch { /* already gone */ }
    const s = get(), p = s.past[s.past.length - 1];
    set({ ...(p ? { objects: p.objects, selected: [], past: s.past.slice(0, -1) } : { objects: [], selected: [] }), part: null, text: null, tool: 'move', mode: 'prepare', menu: false, busy: null });
    this.setState({ error: null });
  };
  private clear = (): void => { void forgetPlate().finally(() => location.reload()); };
  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const mail = `mailto:support@apexslice.com?subject=${encodeURIComponent('ApexSlice stopped')}&body=${encodeURIComponent(`What I was doing:\n\n\nError: ${error.message}\n${navigator.userAgent}`)}`;
    return (
      <div role="alert" className="grid h-dvh place-items-center overflow-y-auto bg-coal p-6">
        <div className="w-full max-w-[400px]">
          <h1 className="text-[23px] font-semibold">Something went wrong</h1>
          <p className="mt-2 text-dim">The last step could not be finished. Go back to how the plate was before it, or start with an empty one.</p>
          <div className="mt-6 flex flex-col gap-2">
            <button type="button" onClick={this.back} className="h-12 rounded-md bg-cyan font-semibold text-coal">Go back one step</button>
            <button type="button" onClick={this.clear} className="h-12 rounded-md border border-line2 bg-raise">Start with an empty plate</button>
            <a href={mail} className="grid h-12 place-items-center text-cyan underline underline-offset-2">Email support about it</a>
          </div>
          <p className="mt-4 text-[13px] text-faint">{error.message}</p>
        </div>
      </div>
    );
  }
}
