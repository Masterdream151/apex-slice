/// <reference lib="webworker" />
/**
 * worker.ts: thread boundary. Everything heavy (slicing, offsetting, G-code, parsing,
 * zipping) happens here so the viewport keeps its frame rate.
 */
import { zipSync } from 'fflate';
import { limitsOf } from './generate';
import { parseGcode, Preview } from './parse';
import { runSlice, runSliceShared, SliceJob, SliceReport } from './pipeline';
import { Done, Helper, share } from './pool';
import { Chunk, work } from './share';
import { Filament, Printer } from './settings';

export type WorkerRequest =
  | { type: 'slice'; id: number; job: SliceJob }
  | { type: 'parse'; id: number; gcode: Uint8Array; printer: Printer; filaments: Filament[] }
  | { type: 'zip'; id: number; name: string; data: Uint8Array }
  /** be a helper: take chunks from this port */
  | { type: 'help'; id: number; port: MessagePort }
  /** helpers this thread may use from now on */
  | { type: 'helpers'; id: number; ports: MessagePort[] };
export type WorkerReply =
  | { type: 'progress'; id: number; stage: string; f: number }
  | { type: 'sliced'; id: number; gcode: Uint8Array; preview: Preview; report: SliceReport }
  | { type: 'parsed'; id: number; gcode: Uint8Array; preview: Preview }
  | { type: 'zipped'; id: number; data: Uint8Array }
  | { type: 'error'; id: number; message: string };

const post = (m: WorkerReply, t: Transferable[] = []): void => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t);
/** Typed arrays are handed over, not copied. */
const buffers = (p: Preview): Transferable[] => [p.pos, p.feat, p.tool, p.width, p.height, p.speed, p.flow, p.fan, p.time, p.line, p.layerStart, p.layerZ, p.layerTime, p.lineStart, p.seams, p.seamMove, p.retracts, p.retractMove].map((a) => a.buffer as ArrayBuffer);

let helpers: Helper[] = [];
const helperAt = (port: MessagePort): Helper => {
  const h: Helper = { send: (k, c) => port.postMessage({ k, c }, [c.data.buffer as ArrayBuffer]), onDone: () => undefined };
  port.onmessage = (e: MessageEvent<Done>) => h.onDone(e.data);
  return h;
};

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data;
  if (m.type === 'help') {
    m.port.onmessage = (e: MessageEvent<{ k: number; c: Chunk }>) => { let d: Float64Array | undefined; try { d = work(e.data.c); } catch { /* the asking thread does it again */ } m.port.postMessage({ k: e.data.k, data: d } satisfies Done, d ? [d.buffer as ArrayBuffer] : []); };
    return;
  }
  if (m.type === 'helpers') { helpers = m.ports.map(helperAt); return; }
  let last = 0;
  const progress = (stage: string, f: number): void => {
    const t = performance.now();
    if (t - last > 40 || f >= 1 || f === 0) { last = t; post({ type: 'progress', id: m.id, stage, f }); }
  };
  try {
    if (m.type === 'slice') {
      const r = helpers.length ? await runSliceShared(m.job, progress, (q, at) => share(helpers, q, at)) : runSlice(m.job, progress);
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
