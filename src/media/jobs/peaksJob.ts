/**
 * The `peaks` job of the media scheduler (the media standard R3 / S6):
 * a clip's waveform, PERSISTED by content key and never decoded because a
 * card mounted.
 *
 * The record: `peaks:<mediaKey>` in the blob store (`peaksKeyOf` — a blob
 * clip by its key, a disk file by its path + size + mtime), a Blob of type
 * `application/x-bcv-peaks` holding `Float32Array(640)` (2.5 KB). A 0-byte
 * record means "over the in-page cap: no waveform"; a flat 0.06 fill means
 * "no audio" (`isFlatPeaks`). A media with no persistent identity (a session
 * `blob:` URL, a file that cannot be stat'ed) keeps its answer in memory for
 * the session.
 *
 * The order, in the `peaks` job (lane io — a record read is cheap):
 *   1. the session memory, then the persisted record;
 *   2. a disk file with the Python worker running: the worker's `peaks` kind
 *      streams the audio (PyAV, mono at 2 kHz, its LIGHT lane — never behind a
 *      transcription) — the `peaksWorker` sub-job, lane worker;
 *   3. bytes already in hand (a clip just generated): decoded in the page —
 *      the `peaksBytes` sub-job, lane decode;
 *   4. `allowInPageDecode` (the Inspector's AudioView, the Studio timeline, the
 *      Library pane — NEVER a canvas card): the whole file read and decoded in
 *      the page, once per media ever — the `peaksDecode` sub-job, lane decode;
 *   5. otherwise `DEFERRED`: the card draws its dotted "waveform when
 *      opened" line.
 * The sub-jobs are held while a gesture or playback is busy, and each one
 * WRITES the record it made, so a relaunch reads 2.5 KB instead of decoding
 * again. When a waveform becomes known, `onKnown` lets the wiring forget the
 * deferred answers of the same media, so a card that drew a dotted line
 * re-reads the record.
 *
 * Job keys wrap the handle id — `peaks(<id>)` (a card), `peaks.decode(<id>)`
 * (a surface allowed to decode), `peaks.bytes(<id>)` (bytes in hand) — so a
 * card's deferred answer never blocks an inspector's decode. Opaque, closed
 * by ")", never split.
 *
 * `decodePeaksInPage` / `decodePeaksFromBytes` (waveform.ts) are imported by
 * THIS file only (a test greps it).
 */
import type { JobCtx, JobHandler, JobResult, JobSpec, MediaScheduler } from "../../kernel/media/scheduler";
import { peaksKeyOf } from "../../kernel/media/pictureKeys";
import { handleId, type MediaHandle } from "../../kernel/protocol/media";
import { PeaksResultSchema } from "../../kernel/protocol/worker";
import { MediaJobError } from "../thumbs/encodeThumb";
import { WAVE_BUCKETS, decodePeaksFromBytes, decodePeaksInPage, flatPeaks, type InPageSource } from "../waveform";
import { getStorage } from "../../storage/storage";
import { statFile, toMediaSrc } from "../../platform/platform";
import { getWorkerClient } from "../../worker/wiring";
import { log } from "../../plugins/terminal/store";

export const PEAKS_KIND = "peaks";
export const PEAKS_WORKER_KIND = "peaksWorker";
export const PEAKS_DECODE_KIND = "peaksDecode";
export const PEAKS_BYTES_KIND = "peaksBytes";
/** the record's media type (a raw little-endian Float32Array) */
export const PEAKS_RECORD_TYPE = "application/x-bcv-peaks";
/** the worker's `peaks` task may stream a four-hour file */
export const PEAKS_WORKER_TIMEOUT_MS = 300_000;

export interface PeaksParams {
  handle: MediaHandle;
  durationSec: number;
  /** the Inspector / timeline / Library may decode a whole file in the page ONCE (persisted); a card never */
  allowInPageDecode: boolean;
  /** the clip's bytes, already in hand (a clip just generated) — decoded in the page, held while busy */
  bytes?: Blob;
}

/** what a sub-job makes (and persists) */
export interface PeaksMakeParams {
  handle: MediaHandle;
  /** the persisted record's key (null = the session memory) */
  recordKey: string | null;
  durationSec: number;
  bytes?: Blob;
}

/** a card's need and an inspector's need are different jobs (a deferred card result must not block the inspect decode) */
export const peaksJobKey = (h: MediaHandle, allowInPageDecode: boolean): string => `${PEAKS_KIND}${allowInPageDecode ? ".decode" : ""}(${handleId(h)})`;
/** a need that carries the bytes in hand */
export const peaksBytesJobKey = (h: MediaHandle): string => `${PEAKS_KIND}.bytes(${handleId(h)})`;
/** every top-level key of one media (the ones a newly known waveform refreshes) */
export const peaksKeysOf = (h: MediaHandle): string[] => [peaksJobKey(h, false), peaksJobKey(h, true), peaksBytesJobKey(h)];

export function peaksJob(h: MediaHandle, durationSec: number, allowInPageDecode: boolean, bytes?: Blob): JobSpec<PeaksParams> {
  return {
    kind: PEAKS_KIND,
    key: bytes ? peaksBytesJobKey(h) : peaksJobKey(h, allowInPageDecode),
    params: { handle: h, durationSec, allowInPageDecode, ...(bytes ? { bytes } : {}) },
  };
}

const subJob = (kind: string, p: PeaksMakeParams): JobSpec<PeaksMakeParams> => ({ kind, key: `${kind}(${handleId(p.handle)})`, params: p });

/**
 * A waveform became known (a maker persisted it): the DEFERRED / failed answers of the same media's other
 * needs are forgotten, so a card that drew its dotted line re-reads the record. Checked now and once more on
 * the next frame (a failure completed in this frame is flushed by then). Only FAILED results are touched — a
 * need still waiting gets the maker's answer itself.
 */
export function refreshPeaksOf(h: MediaHandle, sched: Pick<MediaScheduler, "peek" | "invalidate">, frame: (cb: () => void) => void): void {
  const forgetFailed = () => {
    for (const k of peaksKeysOf(h)) {
      const r = sched.peek(k);
      if (r && !r.ok) sched.invalidate(k);
    }
  };
  forgetFailed();
  frame(forgetFailed);
}

/**
 * A worker came up (the Python worker says hello a few seconds after the cards mounted): the disk files
 * answered DEFERRED are asked again, so their waveforms come from the worker instead of waiting for an
 * inspect. Only answers that are still DEFERRED are forgotten.
 */
export function retryDeferredPeaks(deferred: Set<string>, sched: Pick<MediaScheduler, "peek" | "invalidate">): void {
  for (const k of [...deferred]) {
    deferred.delete(k);
    const r = sched.peek(k);
    if (r && !r.ok && r.code === "DEFERRED") sched.invalidate(k);
  }
}

/* ------------------------------------------------------------ the record (pure) */

/** a waveform as its blob-store record: 640 floats (2.5 KB); an empty waveform = a 0-byte record */
export function encodePeaksRecord(p: Float32Array): Blob {
  if (p.length === 0) return new Blob([], { type: PEAKS_RECORD_TYPE });
  return new Blob([p.slice().buffer], { type: PEAKS_RECORD_TYPE });
}

/** a record back into a waveform; null = not a record this version understands (it is made again) */
export async function decodePeaksRecord(b: Blob): Promise<Float32Array | null> {
  if (b.size === 0) return new Float32Array(0);
  if (b.size !== WAVE_BUCKETS * 4) return null;
  return new Float32Array(await b.arrayBuffer());
}

/** the worker's answer as a waveform: validated, WAVE_BUCKETS long, 0..1; no audio → the flat line */
export function peaksFromWorker(v: unknown): Float32Array {
  const r = PeaksResultSchema.safeParse(v);
  if (!r.success) throw new MediaJobError("BAD_ANSWER", "the Python worker's peaks answer did not match the wire schema");
  if (!r.data.hasAudio || r.data.peaks.length === 0) return flatPeaks();
  const src = r.data.peaks;
  const out = new Float32Array(WAVE_BUCKETS);
  for (let b = 0; b < WAVE_BUCKETS; b++) {
    const i0 = Math.floor((b * src.length) / WAVE_BUCKETS);
    const i1 = Math.max(i0 + 1, Math.floor(((b + 1) * src.length) / WAVE_BUCKETS));
    let v2 = 0;
    for (let i = i0; i < i1 && i < src.length; i++) if (Number.isFinite(src[i]) && src[i] > v2) v2 = src[i];
    out[b] = Math.min(1, v2);
  }
  return out;
}

/* ------------------------------------------------------------ the handlers */

export interface PeaksJobDeps {
  /** session answers of media with no persistent key (a session URL, a file that cannot be stat'ed) */
  memory: Map<string, Float32Array>;
  /** a disk file's identity — null off the desktop or when the file is gone */
  stat(path: string): Promise<{ size: number; mtime: number } | null>;
  readRecord(key: string): Promise<Blob | null>;
  writeRecord(key: string, record: Blob): Promise<void>;
  /** the Python worker's `peaks` kind — null when no running worker declared it */
  worker(): ((path: string, signal: AbortSignal) => Promise<unknown>) | null;
  /** what an in-page decode reads: the blob-store bytes, or a URL for a disk / session file (null = the bytes are gone) */
  inPageSource(h: MediaHandle): Promise<InPageSource | null>;
  decodeInPage(label: string, src: InPageSource, durationSec: number, signal: AbortSignal): Promise<Float32Array>;
  decodeBytes(label: string, bytes: Blob, durationSec: number): Promise<Float32Array>;
  /** a waveform of this media is now known — the wiring forgets the deferred answers of its other keys */
  onKnown?(h: MediaHandle): void;
  /** a record that could not be written (the answer still holds for the session) */
  warn?(text: string): void;
  /** the job keys of disk files answered DEFERRED — retried when a worker comes up (`retryDeferredPeaks`) */
  deferred?: Set<string>;
}

/** the session's counts (the HUD's `peaks` cell): records read, waveforms made (worker or page) */
const counts = { read: 0, made: 0 };
export const peaksStats = (): { read: number; made: number } => ({ ...counts });

/** a label for the Terminal: the file's name or the blob key */
const labelOf = (h: MediaHandle): string => (h.src === "file" ? (h.path.split(/[\\/]/).pop() ?? h.path) : h.src === "blob" ? h.key : "a session clip");

async function recordKeyOf(h: MediaHandle, deps: PeaksJobDeps): Promise<string | null> {
  if (h.src !== "file") return peaksKeyOf(h);
  const ident = await deps.stat(h.path).catch(() => null);
  return ident ? peaksKeyOf(h, ident) : null;
}

async function keep(p: PeaksMakeParams, peaks: Float32Array, deps: PeaksJobDeps): Promise<Float32Array> {
  const id = handleId(p.handle);
  if (p.recordKey) {
    try {
      await deps.writeRecord(p.recordKey, encodePeaksRecord(peaks));
    } catch (e) {
      deps.warn?.(`${labelOf(p.handle)}: the waveform could not be stored (${e instanceof Error ? e.message : String(e)}) — it holds for this session`);
      deps.memory.set(id, peaks);
    }
  } else deps.memory.set(id, peaks);
  counts.made++;
  deps.onKnown?.(p.handle);
  return peaks;
}

function unwrap(r: JobResult<Float32Array>): Float32Array {
  if (r.ok) return r.value;
  throw new MediaJobError(r.code, r.message);
}

/** `peaks`: the persisted record, else the worker, else bytes in hand, else (if allowed) an in-page decode, else DEFERRED */
export function peaksHandler(deps: PeaksJobDeps): JobHandler<PeaksParams, Float32Array> {
  return {
    kind: PEAKS_KIND,
    lane: "io",
    holdWhileBusy: true,
    async run(p, ctx: JobCtx) {
      const mem = deps.memory.get(handleId(p.handle));
      if (mem) return mem;
      const recordKey = await recordKeyOf(p.handle, deps);
      let overCap = false;
      if (recordKey) {
        const rec = await deps.readRecord(recordKey).catch(() => null);
        const peaks = rec ? await decodePeaksRecord(rec) : null;
        if (peaks && peaks.length > 0) {
          counts.read++;
          return peaks;
        }
        overCap = !!peaks; // a 0-byte record: the in-page decode gave up — the streaming worker may still make it
      }
      const make: PeaksMakeParams = { handle: p.handle, recordKey, durationSec: p.durationSec };
      if (p.handle.src === "file" && deps.worker()) {
        const r = await ctx.need<Float32Array>(subJob(PEAKS_WORKER_KIND, make));
        if (r.ok) return r.value;
        if (r.code === "CANCELLED" || ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the waveform is no longer needed");
        // a worker failure (a damaged file, a stale worker) falls through to the page — never persisted
      }
      if (overCap) return new Float32Array(0);
      if (p.bytes) return unwrap(await ctx.need<Float32Array>(subJob(PEAKS_BYTES_KIND, { ...make, bytes: p.bytes })));
      if (p.allowInPageDecode) return unwrap(await ctx.need<Float32Array>(subJob(PEAKS_DECODE_KIND, make)));
      // a disk file may get its waveform from a worker that is still starting (the cards mount before its hello)
      if (p.handle.src === "file") deps.deferred?.add(peaksJobKey(p.handle, p.allowInPageDecode));
      throw new MediaJobError("DEFERRED", "the waveform is made when the clip is opened");
    },
  };
}

/** `peaksWorker`: the Python worker streams the file; the answer is persisted */
export function peaksWorkerHandler(deps: PeaksJobDeps): JobHandler<PeaksMakeParams, Float32Array> {
  return {
    kind: PEAKS_WORKER_KIND,
    lane: "worker",
    holdWhileBusy: true,
    async run(p, ctx) {
      const call = deps.worker();
      if (!call || p.handle.src !== "file") throw new MediaJobError("WORKER_UNAVAILABLE", "no running worker makes waveforms");
      const peaks = peaksFromWorker(await call(p.handle.path, ctx.signal));
      if (ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the waveform is no longer needed");
      return keep(p, peaks, deps);
    },
  };
}

/** `peaksDecode`: the whole file read and decoded in the page — only for a surface that allows it */
export function peaksDecodeHandler(deps: PeaksJobDeps): JobHandler<PeaksMakeParams, Float32Array> {
  return {
    kind: PEAKS_DECODE_KIND,
    lane: "decode",
    holdWhileBusy: true,
    async run(p, ctx) {
      const src = await deps.inPageSource(p.handle);
      if (!src) throw new MediaJobError("MISSING", `no bytes for ${labelOf(p.handle)}`);
      const peaks = await deps.decodeInPage(labelOf(p.handle), src, p.durationSec, ctx.signal);
      if (ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the waveform is no longer needed");
      return keep(p, peaks, deps);
    },
  };
}

/** `peaksBytes`: the bytes in hand decoded in the page (a clip just generated) */
export function peaksBytesHandler(deps: PeaksJobDeps): JobHandler<PeaksMakeParams, Float32Array> {
  return {
    kind: PEAKS_BYTES_KIND,
    lane: "decode",
    holdWhileBusy: true,
    async run(p, ctx) {
      if (!p.bytes) throw new MediaJobError("MISSING", `no bytes in hand for ${labelOf(p.handle)}`);
      const peaks = await deps.decodeBytes(labelOf(p.handle), p.bytes, p.durationSec);
      if (ctx.signal.aborted) throw new MediaJobError("CANCELLED", "the waveform is no longer needed");
      return keep(p, peaks, deps);
    },
  };
}

/* ------------------------------------------------------------ the app's deps */

const sessionMemory = new Map<string, Float32Array>();
/** the disk files answered DEFERRED this session (retried when a worker comes up) */
export const deferredPeaks = new Set<string>();

/** the app's peaks deps: the blob store, the fs stat, the Python worker, the page decode; `onKnown` comes from the wiring */
export function appPeaksJobDeps(onKnown?: (h: MediaHandle) => void): PeaksJobDeps {
  return {
    memory: sessionMemory,
    deferred: deferredPeaks,
    stat: async (path) => {
      const st = await statFile(path);
      return st ? { size: st.size, mtime: st.lastModified } : null;
    },
    readRecord: (key) => getStorage().getPoster(key),
    writeRecord: (key, record) => getStorage().setPoster(key, record),
    worker: () => {
      const c = getWorkerClient();
      const id = c?.workerFor(PEAKS_KIND);
      if (!c || !id || !c.available(id)) return null;
      return (path, signal) => c.request(PEAKS_KIND, { path, buckets: WAVE_BUCKETS }, { timeoutMs: PEAKS_WORKER_TIMEOUT_MS, signal });
    },
    inPageSource: async (h) => {
      if (h.src === "blob") {
        const blob = await getStorage().getPoster(h.key);
        return blob && blob.size > 0 ? { blob } : null;
      }
      if (h.src === "file") return { url: toMediaSrc(h.path, false), path: h.path };
      return { url: h.url };
    },
    decodeInPage: (label, src, durationSec, signal) => decodePeaksInPage(label, src, durationSec, signal),
    decodeBytes: (label, bytes, durationSec) => decodePeaksFromBytes(label, bytes, durationSec),
    ...(onKnown ? { onKnown } : {}),
    warn: (text) => log("waveform", text),
  };
}
