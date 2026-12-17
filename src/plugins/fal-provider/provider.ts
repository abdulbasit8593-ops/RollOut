/**
 * The fal PROVIDER (FR-GEN-08): a second generation provider on fal's official
 * queue API, added as a plugin with no change to the core. It implements the
 * kit's contract — submit → poll → download(All) → cancel — and the kit owns
 * the poll loop, the ledger lines and the media writes. It is registered
 * `neverActive`: only a plan that names `fal` uses it.
 *
 *   submit       builds the model's input from the request (refs and frames as
 *                data urls) and POSTs it to the queue; the job id is
 *                `<model>|<request id>`
 *   poll         IN_QUEUE → queued (with the queue position), IN_PROGRESS →
 *                running, COMPLETED → done
 *   downloadAll  reads the result (images[] or video) and downloads each file
 *   lookup       with a job id: fal's status endpoint; without one: "unknown"
 *   account      the `accountLabel` setting, or null; no `balance` (fal's
 *                account balance is not a call this app documents)
 *
 * `dedupesRequestKey` is NOT declared: fal's queue API gives every submit a new
 * request id and documents no key that answers the same job again, so a
 * request that did not reach fal is never re-sent by the kit.
 * The key is read at call time through `deps.key()` and never kept.
 */
import { parseModelCatalog, providerTransport, type GenerationProvider, type GenPollStatus, type GenRequest, type ProviderBatch } from "../gen-kit/provider";
import { registerGenerationProvider, unregisterGenerationProvider } from "../gen-kit/registry";
import { GenApiError } from "../gen-kit/transport";
import { throwIfAborted } from "../gen-kit/abortable";
import { cancelJob, fetchMedia, parseJobId, refDataUrl, requireKey, resultOf, statusOf, submitJob, type KeyReader } from "./http";
import modelsJson from "./models.json";

export const FAL_PROVIDER_ID = "fal";
const MODELS = parseModelCatalog(FAL_PROVIDER_ID, modelsJson);

export interface FalDeps {
  /** the key through the secrets door, read at call time (null = not set) */
  key: KeyReader;
  /** the `accountLabel` setting */
  accountLabel(): string;
}
let current: FalDeps | null = null;
const readKey: KeyReader = () => current?.key() ?? null;

/** the picture size each aspect asks for (custom sizes: the named presets give smaller pictures) */
const SIZES: Record<string, { width: number; height: number }> = {
  "9:16": { width: 1088, height: 1920 },
  "16:9": { width: 1920, height: 1088 },
  "1:1": { width: 1280, height: 1280 },
  "3:4": { width: 1152, height: 1536 },
  "4:3": { width: 1536, height: 1152 },
};

const wireOf = (modelId: string): string => {
  const m = MODELS.find((x) => x.id === modelId);
  if (!m) throw new GenApiError(`No model "${modelId}" in the fal catalog.`, { code: "BAD_RESPONSE", detail: `known: ${MODELS.map((x) => x.id).join(", ")}` });
  return m.wireId;
};

async function inputOf(req: GenRequest, signal: AbortSignal): Promise<Record<string, unknown>> {
  const entry = MODELS.find((x) => x.id === req.modelId)!;
  if (req.kind === "image") {
    const size = SIZES[req.aspect] ?? SIZES["9:16"];
    const input: Record<string, unknown> = { prompt: req.prompt, image_size: size, quality: "high", num_images: Math.max(1, Math.min(entry.capabilities.maxBatch, Math.round(req.count ?? 1))) };
    if (entry.capabilities.refs.image) {
      if (req.refs.length === 0) throw new GenApiError(`${entry.label} edits reference pictures and none was given.`, { code: "SPEC_MISSING", detail: "add a reference, or use the text model" });
      const urls: string[] = [];
      for (const r of req.refs.slice(0, entry.capabilities.refs.max)) urls.push(await refDataUrl(r, signal));
      input.image_urls = urls;
    }
    return input;
  }
  const first = req.frames?.first;
  if (!first) throw new GenApiError(`${entry.label} makes a clip from a first frame and none was given.`, { code: "SPEC_MISSING", detail: "give the clip a first frame" });
  const input: Record<string, unknown> = { prompt: req.prompt, resolution: "720p", aspect_ratio: req.aspect, start_image_url: await refDataUrl(first, signal) };
  if (entry.wireId.startsWith("alibaba/wan")) input.audio = false; // the quoted price is for a silent clip (the owner's notes list audio false)
  if (req.durationSec !== undefined) input.duration = req.durationSec;
  if (req.frames?.last) input.end_image_url = await refDataUrl(req.frames.last, signal);
  return input;
}

function pollOf(s: { status: string; queuePosition?: number }): GenPollStatus {
  if (s.status === "COMPLETED") return { state: "done" };
  if (s.status === "IN_QUEUE") return { state: "queued", note: s.queuePosition !== undefined ? `in fal's queue (place ${s.queuePosition + 1})` : "in fal's queue" };
  if (s.status === "IN_PROGRESS") return { state: "running" };
  return { state: "failed", error: `fal reported the status "${s.status}".` };
}

interface FalFile {
  url?: unknown;
  width?: unknown;
  height?: unknown;
}
const filesOf = (out: Record<string, unknown>): FalFile[] => {
  if (Array.isArray(out.images)) return out.images as FalFile[];
  if (out.video && typeof out.video === "object") return [out.video as FalFile];
  if (out.image && typeof out.image === "object") return [out.image as FalFile];
  return [];
};

export const falProvider: GenerationProvider = {
  id: FAL_PROVIDER_ID,
  label: "fal",
  models: MODELS,
  pollIntervalMs: 3000,
  pollTimeoutMs: 20 * 60_000,
  capabilities(modelId) {
    const m = MODELS.find((x) => x.id === modelId);
    if (!m) throw new GenApiError(`No model "${modelId}" in the fal catalog.`, { code: "BAD_RESPONSE", detail: `known: ${MODELS.map((x) => x.id).join(", ")}` });
    return m.capabilities;
  },

  async submit(req, signal) {
    throwIfAborted(signal, "submit");
    requireKey(readKey); // before anything is built or read
    const jobId = await submitJob(readKey, wireOf(req.modelId), await inputOf(req, signal), signal);
    return { jobId };
  },

  async poll(jobId, signal) {
    const s = await statusOf(readKey, jobId, signal);
    return s ? pollOf(s) : { state: "failed", error: "fal does not know this job any more." };
  },

  async download(jobId, signal) {
    const batch = await falProvider.downloadAll!(jobId, signal);
    const first = batch.items[0];
    if (!first) throw new GenApiError(batch.errors[0] ?? "fal delivered nothing.", { code: "JOB_FAILED" });
    return first.blob;
  },

  async downloadAll(jobId, signal): Promise<ProviderBatch> {
    const out = await resultOf(readKey, jobId, signal);
    const files = filesOf(out);
    const { requestId } = parseJobId(jobId);
    const items: ProviderBatch["items"] = [];
    const errors: string[] = [];
    for (const [i, f] of files.entries()) {
      if (typeof f.url !== "string") {
        errors.push(`fal's file ${i + 1} had no address.`);
        continue;
      }
      throwIfAborted(signal, "the download");
      items.push({
        blob: await fetchMedia(f.url, signal),
        provider: { id: FAL_PROVIDER_ID, mediaId: files.length > 1 ? `${requestId}#${i}` : requestId },
        ...(typeof f.width === "number" ? { width: f.width } : {}),
        ...(typeof f.height === "number" ? { height: f.height } : {}),
      });
    }
    if (files.length === 0) errors.push("fal's result held no picture or clip.");
    return { expected: Math.max(1, files.length), items, errors };
  },

  async cancel(jobId) {
    await cancelJob(readKey, jobId);
  },

  async lookup(q, signal) {
    if (!q.jobId) return { found: "unknown" }; // fal gives no way to ask by request number
    try {
      const s = await statusOf(readKey, q.jobId, signal);
      return s ? { found: true, jobId: q.jobId, status: pollOf(s) } : { found: false };
    } catch (e) {
      if (signal.aborted) throw e;
      return { found: "unknown" };
    }
  },

  account() {
    const label = current?.accountLabel().trim() ?? "";
    return label === "" ? null : label;
  },
};

export const falTransport = providerTransport(falProvider);

/**
 * Register the fal provider (from activate, only when it is switched on): `neverActive`, so the existing provider stays
 * the active one. The disposer unregisters it, unless a later arm took over.
 */
export function armFalProvider(deps: FalDeps): () => void {
  current = deps;
  registerGenerationProvider(falProvider, { transport: falTransport, neverActive: true });
  return () => {
    if (current !== deps) return;
    current = null;
    unregisterGenerationProvider(FAL_PROVIDER_ID);
  };
}
