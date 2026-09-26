/**
 * The card thumbnail encoder (the media standard S3): a picture (a 1280
 * poster, or an image's own bytes) in, a `THUMB_EDGE` (480 px) long-edge
 * WebP at `THUMB_QUALITY` out — a JPEG where the encoder cannot write WebP.
 *
 * Two paths, one result:
 * - the WORKER path (`thumb.worker.ts`, a Vite module worker — no
 *   dependency): `createImageBitmap` decodes, a second `createImageBitmap`
 *   resizes, `OffscreenCanvas.convertToBlob` encodes. Decode, resize and
 *   encode all run OFF the main thread. A small pool (one worker per encode
 *   lane slot) is spawned on first use and let go after a quiet spell.
 * - the MAIN-THREAD fallback (no Worker / OffscreenCanvas: Vitest's Node, a
 *   very old WebView, a worker that failed to load): decode, then the same
 *   halving chain the probe uses, then `canvas.toBlob`. Slower, correct.
 *
 * Both honour the AbortSignal before the encode. A picture that cannot be
 * decoded rejects with code `UNDECODABLE`; an abort with `CANCELLED`.
 */
import { THUMB_EDGE, THUMB_QUALITY, THUMB_TYPE, thumbSize } from "../tiers";
import { LANE_LIMITS } from "../../kernel/media/scheduler";

export interface ThumbEncodeOptions {
  edge: number;
  quality: number;
  /** the wanted type; anything else from the encoder is re-encoded as JPEG */
  type: string;
}
export const THUMB_ENCODE: Readonly<ThumbEncodeOptions> = Object.freeze({ edge: THUMB_EDGE, quality: THUMB_QUALITY, type: THUMB_TYPE });
/** what a thumbnail becomes when the encoder cannot write THUMB_TYPE */
export const THUMB_FALLBACK_TYPE = "image/jpeg";

/** an Error with the code the media scheduler reports (`JobResult.code`) */
export class MediaJobError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MediaJobError";
  }
}

const cancelled = (): MediaJobError => new MediaJobError("CANCELLED", "the thumbnail is no longer needed");

/* ------------------------------------------------------------------ the main-thread path */

export interface Ctx2DLike {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: string;
  drawImage(src: unknown, dx: number, dy: number, dw: number, dh: number): void;
}
export interface CanvasLike {
  width: number;
  height: number;
  getContext(kind: "2d"): Ctx2DLike | null;
  toBlob(cb: (b: Blob | null) => void, type?: string, quality?: number): void;
}
export interface DecodedPicture {
  source: unknown;
  width: number;
  height: number;
  close?(): void;
}
/** what the main-thread path is made of: the browser's, or fakes in tests */
export interface MainThreadEnv {
  decode(blob: Blob): Promise<DecodedPicture>;
  canvas(w: number, h: number): CanvasLike;
}

/** draw `src` (w × h) into a cw × ch canvas, halving step by step so a large reduction keeps its detail (the probe's rule) */
export function drawHalving(env: Pick<MainThreadEnv, "canvas">, src: unknown, w: number, h: number, cw: number, ch: number): CanvasLike {
  let from: unknown = src;
  let sw = w;
  let sh = h;
  while (sw / 2 >= cw && sh / 2 >= ch) {
    const step = env.canvas(Math.round(sw / 2), Math.round(sh / 2));
    const sctx = step.getContext("2d");
    if (!sctx) break;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(from, 0, 0, step.width, step.height);
    from = step;
    sw = step.width;
    sh = step.height;
  }
  const out = env.canvas(cw, ch);
  const ctx = out.getContext("2d");
  if (!ctx) throw new MediaJobError("UNDECODABLE", "no 2d canvas to draw the thumbnail");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(from, 0, 0, cw, ch);
  return out;
}

function toBlob(c: CanvasLike, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b), type, quality));
}

/** encode a drawn canvas as `type` (WebP), falling back to JPEG when the encoder answers with anything else */
export async function encodeCanvas(c: CanvasLike, opts: ThumbEncodeOptions = THUMB_ENCODE): Promise<Blob> {
  let out = await toBlob(c, opts.type, opts.quality);
  if (!out || out.type !== opts.type) out = await toBlob(c, THUMB_FALLBACK_TYPE, opts.quality);
  if (!out) throw new MediaJobError("UNDECODABLE", "the thumbnail could not be encoded");
  return out;
}

/** the fallback: decode → halving chain → toBlob, on the main thread */
export async function encodeOnMainThread(blob: Blob, signal: AbortSignal | undefined, env: MainThreadEnv, opts: ThumbEncodeOptions = THUMB_ENCODE): Promise<Blob> {
  if (signal?.aborted) throw cancelled();
  let pic: DecodedPicture;
  try {
    pic = await env.decode(blob);
  } catch (e) {
    throw new MediaJobError("UNDECODABLE", `the picture could not be decoded: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const [tw, th] = thumbSize(pic.width, pic.height, opts.edge);
    const drawn = drawHalving(env, pic.source, pic.width, pic.height, tw, th);
    if (signal?.aborted) throw cancelled();
    return await encodeCanvas(drawn, opts);
  } finally {
    pic.close?.();
  }
}

/** the browser's main-thread env (createImageBitmap where it exists, else an <img>) */
export const browserMainThread: MainThreadEnv = {
  async decode(blob) {
    if (typeof createImageBitmap === "function") {
      const b = await createImageBitmap(blob);
      return { source: b, width: b.width, height: b.height, close: () => b.close() };
    }
    if (typeof Image === "undefined" || typeof URL === "undefined") throw new Error("no image decoder here");
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth || 1, height: img.naturalHeight || 1 };
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  canvas(w, h) {
    if (typeof document === "undefined") throw new MediaJobError("UNDECODABLE", "no canvas here");
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c as unknown as CanvasLike;
  },
};

/* ------------------------------------------------------------------ the worker wire */

export interface ThumbRequest extends ThumbEncodeOptions {
  id: number;
  blob: Blob;
}
export interface ThumbCancel {
  cancel: number;
}
export type ThumbReply = { id: number; ok: true; blob: Blob } | { id: number; ok: false; code: string; message: string };

/** the part of a Worker the pool uses (a fake in tests) */
export interface WorkerLike {
  postMessage(m: ThumbRequest | ThumbCancel): void;
  addEventListener(type: "message", cb: (e: { data: ThumbReply }) => void): void;
  addEventListener(type: "error", cb: (e: unknown) => void): void;
  terminate(): void;
}

export interface ThumbEncoderDeps {
  /** a new worker, or null where there is none (the fallback runs) */
  spawn(): WorkerLike | null;
  mainThread(blob: Blob, signal: AbortSignal | undefined, opts: ThumbEncodeOptions): Promise<Blob>;
  /** workers in the pool (the encode lane's limit) */
  poolSize: number;
  /** a pool with nothing to do for this long lets its workers go (0 = never) */
  idleMs: number;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

export interface ThumbEncoderStats {
  /** workers alive right now */
  workers: number;
  /** a worker failed to load or said it cannot encode: the main thread does the work from now on */
  broken: boolean;
  viaWorker: number;
  viaMainThread: number;
}

export interface ThumbEncoder {
  encode(blob: Blob, signal?: AbortSignal, opts?: ThumbEncodeOptions): Promise<Blob>;
  stats(): ThumbEncoderStats;
  /** let every worker go (in-flight encodes reject CANCELLED) */
  dispose(): void;
}

interface Slot {
  w: WorkerLike;
  busy: number;
}
interface Pending {
  slot: Slot;
  blob: Blob;
  opts: ThumbEncodeOptions;
  signal: AbortSignal | undefined;
  resolve(b: Blob): void;
  reject(e: unknown): void;
  offAbort(): void;
}

export function createThumbEncoder(deps: ThumbEncoderDeps): ThumbEncoder {
  const slots: Slot[] = [];
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let broken = false;
  let idleTimer: unknown = null;
  const counts = { viaWorker: 0, viaMainThread: 0 };

  const viaMain = (blob: Blob, signal: AbortSignal | undefined, opts: ThumbEncodeOptions): Promise<Blob> => {
    counts.viaMainThread++;
    return deps.mainThread(blob, signal, opts);
  };

  function settle(id: number): Pending | undefined {
    const p = pending.get(id);
    if (!p) return undefined;
    pending.delete(id);
    p.offAbort();
    p.slot.busy--;
    armIdle();
    return p;
  }

  /** a worker that cannot do the job: every job it holds goes to the main thread, and no worker is spawned again */
  function breakPool(): void {
    broken = true;
    const held = [...pending.entries()];
    for (const [id] of held) {
      const p = settle(id);
      if (p) viaMain(p.blob, p.signal, p.opts).then(p.resolve, p.reject);
    }
    for (const s of slots.splice(0)) s.w.terminate();
  }

  function armIdle(): void {
    if (!deps.idleMs || pending.size > 0 || slots.length === 0) return;
    if (idleTimer !== null) deps.clearTimeout(idleTimer);
    idleTimer = deps.setTimeout(() => {
      idleTimer = null;
      if (pending.size > 0) return;
      for (const s of slots.splice(0)) s.w.terminate();
    }, deps.idleMs);
  }

  function slot(): Slot | null {
    if (broken) return null;
    const free = slots.find((s) => s.busy === 0);
    if (free) return free;
    if (slots.length < Math.max(1, deps.poolSize)) {
      let w: WorkerLike | null = null;
      try {
        w = deps.spawn();
      } catch {
        w = null;
      }
      if (!w) {
        broken = true;
        return null;
      }
      const s: Slot = { w, busy: 0 };
      w.addEventListener("message", (e) => {
        const r = e.data;
        if (!r.ok && r.code === "UNSUPPORTED") {
          // this WebView's worker has no OffscreenCanvas / createImageBitmap: the job (and every later one) runs on the main thread
          breakPool();
          return;
        }
        const p = settle(r.id);
        if (!p) return;
        if (r.ok) p.resolve(r.blob);
        else p.reject(new MediaJobError(r.code, r.message));
      });
      w.addEventListener("error", () => breakPool()); // the worker script failed to load (or crashed)
      slots.push(s);
      return s;
    }
    return slots.reduce((a, b) => (b.busy < a.busy ? b : a));
  }

  return {
    encode(blob, signal, opts = THUMB_ENCODE) {
      if (signal?.aborted) return Promise.reject(cancelled());
      const s = slot();
      if (!s) return viaMain(blob, signal, opts);
      if (idleTimer !== null) {
        deps.clearTimeout(idleTimer);
        idleTimer = null;
      }
      counts.viaWorker++;
      const id = nextId++;
      return new Promise<Blob>((resolve, reject) => {
        const onAbort = () => {
          const p = settle(id);
          if (!p) return;
          s.w.postMessage({ cancel: id }); // the worker checks before its encode
          p.reject(cancelled());
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        const offAbort = () => signal?.removeEventListener("abort", onAbort);
        pending.set(id, { slot: s, blob, opts, signal, resolve, reject, offAbort });
        s.busy++;
        s.w.postMessage({ id, blob, edge: opts.edge, quality: opts.quality, type: opts.type });
      });
    },
    stats: () => ({ workers: slots.length, broken, ...counts }),
    dispose() {
      for (const id of [...pending.keys()]) settle(id)?.reject(cancelled());
      for (const s of slots.splice(0)) s.w.terminate();
      if (idleTimer !== null) deps.clearTimeout(idleTimer);
      idleTimer = null;
    },
  };
}

/** the app's worker: a Vite module worker (bundled; no dependency), or null where workers or OffscreenCanvas are missing */
function spawnThumbWorker(): WorkerLike | null {
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
  return new Worker(new URL("./thumb.worker.ts", import.meta.url), { type: "module", name: "thumbs" }) as unknown as WorkerLike;
}

/** a quiet pool lets its workers go after this long */
export const THUMB_WORKER_IDLE_MS = 30_000;
/** one worker per encode-lane slot (LANE_LIMITS.encode = 2 jobs at once) */
export const THUMB_WORKERS = LANE_LIMITS.encode;

/** THE app encoder */
export const thumbEncoder: ThumbEncoder = createThumbEncoder({
  spawn: spawnThumbWorker,
  mainThread: (blob, signal, opts) => encodeOnMainThread(blob, signal, browserMainThread, opts),
  poolSize: THUMB_WORKERS,
  idleMs: THUMB_WORKER_IDLE_MS,
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
});

/** a picture in, its card thumbnail out (off the main thread where it can) */
export function encodeThumb(blob: Blob, signal?: AbortSignal): Promise<Blob> {
  return thumbEncoder.encode(blob, signal);
}
