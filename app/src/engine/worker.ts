/// <reference lib="webworker" />
/**
 * worker.ts: thread boundary. Everything heavy (slicing, offsetting, G-code, parsing,
 * zipping) happens here so the viewport keeps its frame rate.
 */
import { zipSync } from 'fflate';
import { limitsOf } from './generate';
import { parseGcode, Preview } from './parse';
import { runSlice, SliceJob, SliceReport } from './pipeline';
import { Filament, Printer } from './settings';

export type WorkerRequest =
  | { type: 'slice'; id: number; job: SliceJob }
  | { type: 'parse'; id: number; gcode: Uint8Array; printer: Printer; filaments: Filament[] }
  | { type: 'zip'; id: number; name: string; data: Uint8Array };
export type WorkerReply =
  | { type: 'progress'; id: number; stage: string; f: number }
  | { type: 'sliced'; id: number; gcode: Uint8Array; preview: Preview; report: SliceReport }
  | { type: 'parsed'; id: number; gcode: Uint8Array; preview: Preview }
  | { type: 'zipped'; id: number; data: Uint8Array }
  | { type: 'error'; id: number; message: string };

const post = (m: WorkerReply, t: Transferable[] = []): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t);
/** Typed arrays are handed over, not copied. */
const buffers = (p: Preview): Transferable[] => [p.pos, p.feat, p.tool, p.width, p.height, p.speed, p.flow, p.fan, p.time, p.line, p.layerStart, p.layerZ, p.layerTime, p.lineStart, p.seams, p.seamMove, p.retracts, p.retractMove].map((a) => a.buffer as ArrayBuffer);

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data;
  let last = 0;
  const progress = (stage: string, f: number): void => {
    const t = performance.now();
    if (t - last > 40 || f >= 1 || f === 0) { last = t; post({ type: 'progress', id: m.id, stage, f }); }
  };
  try {
    if (m.type === 'slice') {
      const r = runSlice(m.job, progress);
      post({ type: 'sliced', id: m.id, ...r }, [r.gcode.buffer as ArrayBuffer, ...buffers(r.preview)]);
    } else if (m.type === 'parse') {
      const preview = parseGcode(m.gcode, {
        limits: limitsOf(m.printer), diameters: m.filaments.map((f) => f.diameter), toolChangeTime: m.printer.toolChangeTime, accel: 5000,
        onProgress: (f) => progress('Reading G-code', f),
      });
      if (!preview.n) throw new Error('No movements found in this G-code file.');
      post({ type: 'parsed', id: m.id, gcode: m.gcode, preview }, [m.gcode.buffer as ArrayBuffer, ...buffers(preview)]);
    } else {
      const data = zipSync({ [m.name]: m.data }, { level: 6 });
      post({ type: 'zipped', id: m.id, data }, [data.buffer as ArrayBuffer]);
    }
  } catch (e) {
    post({ type: 'error', id: m.id, message: e instanceof Error ? e.message : String(e) });
  }
};
