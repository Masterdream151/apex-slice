/// <reference lib="webworker" />
/** smooth.worker.ts: smooths a whole model off the main thread. */
import { smoothAll, SmoothOptions } from './smooth';

/** `turn`: column-major 3×3 that stands the part as it is on the bed, so that down is down. */
export interface SmoothJob { P: Float32Array; paint?: Uint8Array; o: SmoothOptions; turn?: number[] }
export type SmoothReply = { id: number; f?: number; positions?: Float32Array; paint?: Uint8Array; error?: string };

const turned = (P: Float32Array, m: number[], back: boolean): Float32Array => {
  const q = new Float32Array(P.length), [a, b, c, d, e, f, g, h, i] = back ? [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]] : m;
  for (let k = 0; k < P.length; k += 3) { const x = P[k], y = P[k + 1], z = P[k + 2]; q[k] = a * x + d * y + g * z; q[k + 1] = b * x + e * y + h * z; q[k + 2] = c * x + f * y + i * z; }
  return q;
};
self.onmessage = (e: MessageEvent<{ id: number; job: SmoothJob }>) => {
  const { id, job } = e.data, post = (m: SmoothReply, t: Transferable[] = []): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t);
  try {
    const r = smoothAll(job.turn ? turned(job.P, job.turn, false) : job.P, job.paint, job.o, (f) => post({ id, f })), positions = job.turn ? turned(r.positions, job.turn, true) : r.positions;
    post({ id, positions, paint: r.paint }, [positions.buffer as ArrayBuffer]);
  } catch (x) { post({ id, error: x instanceof Error ? x.message : String(x) }); }
};
