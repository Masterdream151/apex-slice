/// <reference lib="webworker" />
/** solid.worker.ts: runs the modelling kernel off the main thread. The WebAssembly file is embedded, so nothing is fetched. */
import Module from 'manifold-3d';
import type { ManifoldToplevel } from 'manifold-3d';
import wasm from 'manifold-3d/manifold.wasm?base64';
import { solve, SolidJob, SolidResult } from './solid';

export type SolidRequest = { id: number; job: SolidJob };
export type SolidReply = { id: number; result?: SolidResult; error?: string };

let kernel: Promise<ManifoldToplevel> | null = null;
const load = (): Promise<ManifoldToplevel> => (kernel ??= (async () => {
  const text = atob(wasm), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const M = await (Module as unknown as (o: object) => Promise<ManifoldToplevel>)({ wasmBinary: bytes });
  M.setup();
  return M;
})());

self.onmessage = async (e: MessageEvent<SolidRequest>) => {
  const post = (m: SolidReply, t: Transferable[] = []): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t);
  try {
    const result = solve(await load(), e.data.job);
    post({ id: e.data.id, result }, result.parts.flatMap((p) => [p.positions.buffer as ArrayBuffer, ...(p.paint ? [p.paint.buffer as ArrayBuffer] : [])]));
  } catch (x) { post({ id: e.data.id, error: x instanceof Error ? x.message : String(x) }); }
};
