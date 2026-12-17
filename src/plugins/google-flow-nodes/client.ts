/**
 * The Google Flow provider. THE ONLY FILE THAT TALKS HTTP (with media.ts,
 * which reuses its fetch helpers for uploads and quality downloads).
 *
 * FP1-1 decomposed the old one-promise-per-job `runJob` into the spec's
 * GenerationProvider shape — submit → poll → download — with the poll LOOP
 * living kit-side (`runProviderJob` / `runProviderBatch`): the provider only
 * answers one poll at a time, and cancellation behaves identically for every
 * provider by construction. The wire (docs/INTEGRATION_GUIDE.md of FlowPilot,
 * verified 2026-09-07; tests/flowEngine.test.ts pins the request bodies —
 * the money path):
 *
 *   1. SUBMIT   POST /api/generate-and-return
 *               { prompt, settings, references?, projectId?, clientRequestId, waitForSlot:true }
 *               → { success, accepted, jobId }  (HTTP 200 + accepted:false
 *                 means the validator refused it — nothing ran)
 *   2. POLL     GET /api/generation-job?jobId=…
 *               → job.status: queued → preparing → generating → downloading
 *                 → complete | failed  (job.error carries Google's own text;
 *                 job.result.clips[] is the WHOLE row, job.result.errors[] the
 *                 refused tiles, missingCount the ones Flow never delivered;
 *                 job.references[] the media ids of what we uploaded)
 *   3. DOWNLOAD GET {baseUrl}{clip.clipUrl} per clip (+ thumbUrl for videos)
 *
 * The batch rule (the user's correction of 2026-09-08): a Run click of ×4 is
 * ONE generation on Google Flow — `quantity: "x4"` in ONE request, one row of
 * four back — never four requests. `count` on the GenRequest becomes the
 * quantity; `downloadAll` hands every clip of the row back in order.
 *
 * Wire rules honoured here (all from the guide):
 *   • model strings are exact and MODE-SCOPED; the testMode override in
 *     config.ts picks per mode. veo-3-1 deliberately wires to the free Lite
 *     tier — upgrade WIRE_MODEL deliberately when a paid tier is intended.
 *   • image settings must NOT carry `seconds`/`subMode` (validation error).
 *   • references: `{ mediaName, role }` when the card already carries the
 *     provider's id (no re-upload), else `{ filename, fileData, role }` with
 *     the bytes as a data URL; frames mode uses roles start / end, ingredients
 *     and image mode use add. FlowPilot dedupes uploads by content hash and
 *     clears the prompt box's references before attaching ours.
 *   • clientRequestId = the Run click's batch id: a retry returns the same job.
 *   • no auth: the service is localhost; the Google login lives in the
 *     Chrome profile FlowPilot drives.
 */
import { effectiveModel, getFlowConfig } from "./config";
import { mediaService } from "../../kernel/media/mediaService";
import { getStorage } from "../../storage/storage";
import type { ProviderMediaRef } from "../../types";
import {
  cancelledError,
  GenApiError,
  isCancellation,
  type GenBatchOutcome,
  type GenBatchRequest,
  type GenImageRequest,
  type GenImageResult,
  type GenRef,
  type GenTransport,
  type GenVideoRequest,
  type GenVideoResult,
  type TransportCtx,
} from "../gen-kit/transport";
import { parseModelCatalog, runProviderBatch, type GenerationProvider, type GenPollStatus, type GenRequest, type ProviderBatch } from "../gen-kit/provider";
import { registerGenerationProvider, unregisterGenerationProvider } from "../gen-kit/registry";
import { configureProviderRuntime } from "../gen-kit/runtime";
import { SPEND_WORD } from "./settings";
import { term } from "../terminal/store";
import modelsJson from "./models.json";

export const PROVIDER_ID = "google-flow";

/** The declarative catalog — validated HERE, at module evaluation, so a bad
 *  entry is a terminal error naming the field before anything can run. */
const MODELS = parseModelCatalog(PROVIDER_ID, modelsJson);

/* ------------------------------ wire shapes ------------------------------ */

interface SubmitResponse {
  success: boolean;
  accepted?: boolean;
  valid?: boolean;
  errors?: Record<string, string>;
  jobId?: string;
  status?: string;
  error?: string;
}

export interface JobClip {
  mediaName?: string;
  tileId?: string;
  isVideo?: boolean;
  localFile?: string;
  clipUrl?: string;
  thumbUrl?: string;
}

interface JobResult {
  expectedCount?: number;
  completedCount?: number;
  failedCount?: number;
  missingCount?: number;
  errors?: { tileId?: string; message?: string }[];
  clips?: JobClip[];
}

interface JobReference {
  mediaName?: string;
  deduped?: boolean;
  uploaded?: boolean;
  filename?: string;
}

interface GenerationJob {
  jobId: string;
  status: "queued" | "preparing" | "generating" | "downloading" | "complete" | "failed" | string;
  phase?: string;
  projectId?: string;
  error?: string;
  result?: JobResult;
  references?: JobReference[];
}

interface JobResponse {
  success: boolean;
  job?: GenerationJob;
  error?: string;
}

/** one reference as the wire takes it */
type WireReference = { mediaName: string; role: string } | { filename: string; fileData: string; role: string };

/* ------------------------------- plumbing -------------------------------- */

export function requireConfig(): { baseUrl: string; projectId: string } {
  const { baseUrl, projectId } = getFlowConfig();
  if (!baseUrl) {
    throw new GenApiError("FlowPilot base URL is not configured.", {
      code: "NOT_CONFIGURED",
      detail:
        "Set the FlowPilot URL in Settings → Google Flow — the " +
        "FlowPilot service default is http://127.0.0.1:8001 (run.py).",
    });
  }
  return { baseUrl: baseUrl.replace(/\/$/, ""), projectId };
}

/**
 * JSON fetch with normalized errors. FlowPilot's envelope: HTTP 2xx =>
 * { success:true, … }; failures come as non-2xx with { success:false, error }.
 * The response body always lands in `detail` for the terminal's copy button.
 */
export async function fetchJson<T extends { success: boolean; error?: string }>(url: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, signal ? { ...init, signal } : init);
  } catch (e) {
    // an abort is the owner's decision, not a network failure — check BEFORE wrapping (Phase 4, F3)
    if (isCancellation(e) || signal?.aborted) throw cancelledError("aborted while contacting FlowPilot");
    throw new GenApiError("Could not reach FlowPilot.", {
      code: "NETWORK",
      detail:
        `${e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e)}\n\n` +
        "Checklist: is FlowPilot running (run.py, http://127.0.0.1:8001)? If it is " +
        "and this is a browser/webview fetch, the service may need CORS headers " +
        "for this origin (FastAPI CORSMiddleware).",
    });
  }
  const body = await res.text();
  if (!res.ok) {
    let message = `FlowPilot responded ${res.status}.`;
    try {
      const env = JSON.parse(body) as { error?: string };
      if (env.error) message = env.error;
    } catch {
      /* keep the status message */
    }
    throw new GenApiError(message, { code: "HTTP", status: res.status, detail: body.slice(0, 4000) });
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new GenApiError("FlowPilot returned non-JSON.", { code: "BAD_RESPONSE", detail: body.slice(0, 4000) });
  }
}

/** Binary fetch (clip/thumbnail). On error the endpoint emits the envelope. */
export async function fetchBytes(url: string, signal?: AbortSignal): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(url, signal ? { signal } : undefined);
  } catch (e) {
    if (isCancellation(e) || signal?.aborted) throw cancelledError("aborted while downloading media bytes");
    throw new GenApiError("Could not reach FlowPilot for media bytes.", {
      code: "NETWORK",
      detail: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e),
    });
  }
  if (!res.ok) {
    const body = await res.text();
    let message = `Media fetch failed (${res.status}).`;
    try {
      const env = JSON.parse(body) as { error?: string };
      if (env.error) message = env.error;
    } catch {
      /* raw body stays in detail */
    }
    throw new GenApiError(message, { code: "HTTP", status: res.status, detail: body.slice(0, 4000) });
  }
  return res.blob();
}

/** the bytes behind a media handle, for an UPLOAD (the one place whole
 *  media may be read: the bytes must travel to the provider). A blob handle
 *  reads the store directly (no object URL — Node-safe); a file or ephemeral
 *  handle goes through the media service's URL. */
export async function readHandleBytes(handle: GenRef["handle"], signal?: AbortSignal): Promise<Blob> {
  if (handle.src === "blob") {
    const blob = await getStorage().getPoster(handle.key);
    if (!blob) throw new GenApiError("A reference card has no bytes any more.", { code: "BAD_RESPONSE", detail: handle.key });
    return blob;
  }
  const url = await mediaService.url(handle);
  if (!url) throw new GenApiError("A reference card has no bytes any more.", { code: "BAD_RESPONSE", detail: JSON.stringify(handle) });
  return fetchBytes(url, signal);
}

/** a Blob as the data URL FlowPilot's upload endpoints take (chunked base64 — no FileReader, so it runs headless too) */
export async function blobToDataUrl(blob: Blob, fallbackType = "application/octet-stream"): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return `data:${blob.type || fallbackType};base64,${btoa(bin)}`;
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm" };
export function filenameFor(blob: Blob, stem: string, kind: "image" | "video"): string {
  return `${stem}.${EXT[blob.type] ?? (kind === "video" ? "mp4" : "png")}`;
}

/** App model id → FlowPilot's exact wire string, FROM THE CATALOG (review S4:
 *  models.json's wireId used to be dead data beside a hardcoded map — one
 *  authority now; the wire strings are byte-identical, flowEngine's request
 *  pins prove it, and veo-3-1's wireId deliberately stays the free Lite tier).
 *  Test mode still forces the cheapest tier per mode via effectiveModel
 *  (config.ts); an id the catalog doesn't know passes through unchanged. */
function wireModel(appId: string, mode: "image" | "video"): string {
  const entry = MODELS.find((m) => m.id === appId);
  return effectiveModel(entry?.wireId ?? appId, mode);
}

/** The app model whose PRICE applies to what this provider really sends for a request (the runtime seam's
 *  `pricedModel` — the spend gate prices what is sent): the wire string `settingsFor` sends (test mode's cheap tier
 *  included, via wireModel), mapped back to the catalog entry of that kind that wires to it — the requested entry
 *  itself when it does. An id the catalog does not list, or a wire string no entry has, answers the id unchanged
 *  (quoteFor then prices it as not known). Only the QUOTE reads this; the request is untouched. */
export function pricedModelFor(kind: "image" | "video", appId: string): string {
  const own = MODELS.find((m) => m.id === appId);
  if (!own) return appId;
  const wire = wireModel(appId, kind);
  if (own.kind === kind && own.wireId === wire) return appId;
  return MODELS.find((m) => m.kind === kind && m.wireId === wire)?.id ?? appId;
}

/* --------------------------- the provider proper -------------------------- */

interface FlowPilotSettings {
  mode: "image" | "video";
  modelName: string;
  aspectRatio: string;
  quantity: string;
  subMode?: string;
  seconds?: string;
}

/** Per-job bookkeeping between poll and download: the whole result row named
 *  by the COMPLETE poll (so download never re-reads the wire), the references
 *  we sent (in wire order, with their cards), narration state. */
interface JobTrack {
  result?: JobResult;
  projectId?: string;
  references?: JobReference[];
  sentRefs: GenRef[];
  count: number;
  lastStatus: string;
  unchangedPolls: number;
  t0: number;
  logTag: string;
  complete: boolean;
}
const jobs = new Map<string, JobTrack>();
const elapsed = (t: JobTrack) => `${Math.round((Date.now() - t.t0) / 1000)}s`;

const quantityOf = (count: number | undefined) => `x${Math.max(1, Math.min(4, Math.round(count ?? 1)))}`;

function settingsFor(req: GenRequest): FlowPilotSettings {
  if (req.kind === "image") {
    // image mode: seconds/subMode must be ABSENT (validator refuses them)
    return { mode: "image", modelName: wireModel(req.modelId, "image"), aspectRatio: req.aspect, quantity: quantityOf(req.count) };
  }
  return {
    mode: "video",
    modelName: wireModel(req.modelId, "video"),
    aspectRatio: req.aspect,
    quantity: quantityOf(req.count),
    subMode: String(req.extras.subMode ?? "frames"),
    seconds: `${req.durationSec ?? 8}s`,
  };
}

/** the references in wire order (frames first: start, end; then the ingredients) with the cards they came from */
function orderedRefs(req: GenRequest): { ref: GenRef; role: string }[] {
  const out: { ref: GenRef; role: string }[] = [];
  const frames = req.kind === "video" && String(req.extras.subMode ?? "frames") === "frames";
  if (frames) {
    if (req.frames?.first) out.push({ ref: req.frames.first, role: "start" });
    if (req.frames?.last) out.push({ ref: req.frames.last, role: "end" });
  }
  for (const ref of req.refs) out.push({ ref, role: "add" });
  return out;
}

async function wireReferences(refs: { ref: GenRef; role: string }[], signal: AbortSignal): Promise<WireReference[]> {
  const out: WireReference[] = [];
  for (const [i, { ref, role }] of refs.entries()) {
    if (ref.providerMediaId) {
      out.push({ mediaName: ref.providerMediaId, role }); // the provider already holds it — no bytes travel
      continue;
    }
    const blob = await readHandleBytes(ref.handle, signal);
    const kind = blob.type.startsWith("video/") ? "video" : "image";
    out.push({ filename: filenameFor(blob, `ref-${i + 1}`, kind), fileData: await blobToDataUrl(blob, kind === "video" ? "video/mp4" : "image/png"), role });
  }
  return out;
}

/** Flow's own words for a job it refused because of account activity — passed on the next try in the owner's test; the kit tries once more */
const TRANSIENT_REFUSAL = /unusual activity/i;
/** FlowPilot is on the home page and nothing pins a project — the words, and the fix */
const NO_PROJECT_PAGE = /not inside a flow project/i;
export const PROJECT_HINT = "FlowPilot is not on a project page and no project is pinned. Pin one: flow.listProjects, then flow.useProject { projectId } (or Settings → Google Flow → Flow project id).";
const withProjectHint = (text: string | undefined, detail: string): string => (text && NO_PROJECT_PAGE.test(text) ? `${PROJECT_HINT}\n\n${detail}` : detail);

export const googleFlowProvider: GenerationProvider = {
  id: PROVIDER_ID,
  label: "Google Flow (FlowPilot)",
  models: MODELS,
  retryDelayMs: 8000,
  dedupesRequestKey: false, // FlowPilot keeps clientRequestId in memory for its last 200 jobs only: after its restart a resend makes and charges a NEW job
  shouldRetry: (e) => e.code === "JOB_FAILED" && TRANSIENT_REFUSAL.test(`${e.message}\n${e.detail ?? ""}`),
  capabilities(modelId) {
    // no cross-kind fallback (review N6): answering an unknown VIDEO id with an
    // image model's capabilities would be a silent lie — unknown ids throw
    const m = this.models.find((x) => x.id === modelId);
    if (!m) throw new GenApiError(`No model "${modelId}" in the Google Flow catalog.`, { code: "BAD_RESPONSE", detail: `known: ${this.models.map((x) => x.id).join(", ")}` });
    return m.capabilities;
  },

  get pollIntervalMs() {
    return getFlowConfig().pollIntervalMs;
  },
  get pollTimeoutMs() {
    return getFlowConfig().pollTimeoutMs;
  },

  async submit(req, signal) {
    const { baseUrl, projectId } = requireConfig();
    const settings = settingsFor(req);
    const logTag = req.kind;
    const refs = orderedRefs(req);
    const references = refs.length ? await wireReferences(refs, signal) : undefined;
    const payload = {
      prompt: req.prompt,
      settings,
      ...(projectId ? { projectId } : {}),
      ...(references ? { references } : {}),
      ...(req.requestKey ? { clientRequestId: req.requestKey } : {}),
      waitForSlot: true,
    };
    // the narration never carries the bytes of a reference
    const shown = { ...payload, references: references?.map((r) => ("mediaName" in r ? r : { filename: r.filename, role: r.role, bytes: r.fileData.length })) };
    term.debug("flow", `POST /api/generate-and-return (${logTag} ${settings.quantity}${refs.length ? `, ${refs.length} reference(s)` : ""})`, JSON.stringify(shown, null, 2));
    const submit = await fetchJson<SubmitResponse>(
      `${baseUrl}/api/generate-and-return`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
      signal,
    );
    if (submit.accepted === false || !submit.jobId) {
      const fields = submit.errors ? Object.entries(submit.errors).map(([f, m]) => `${f}: ${m}`).join("\n") : "";
      throw new GenApiError(submit.error && NO_PROJECT_PAGE.test(submit.error) ? submit.error : "FlowPilot refused the request (settings validation).", {
        code: "JOB_FAILED",
        detail: withProjectHint(submit.error, fields || JSON.stringify(submit, null, 2)),
      });
    }
    term.info("flow", `${logTag} ${settings.quantity} job accepted → ${submit.jobId}, waiting for Google Flow`, JSON.stringify(submit, null, 2));
    jobs.set(submit.jobId, { sentRefs: refs.map((r) => r.ref), count: req.count ?? 1, lastStatus: "queued", unchangedPolls: 0, t0: Date.now(), logTag, complete: false });
    return { jobId: submit.jobId };
  },

  async poll(jobId, signal): Promise<GenPollStatus> {
    const { baseUrl } = requireConfig();
    const t = jobs.get(jobId) ?? { sentRefs: [], count: 1, lastStatus: "queued", unchangedPolls: 0, t0: Date.now(), logTag: "job", complete: false };
    jobs.set(jobId, t);
    const res = await fetchJson<JobResponse>(`${baseUrl}/api/generation-job?jobId=${encodeURIComponent(jobId)}`, undefined, signal);
    const j = res.job;
    if (!j) {
      throw new GenApiError("FlowPilot poll response had no job.", { code: "BAD_RESPONSE", detail: JSON.stringify(res, null, 2) });
    }
    // narrate every status change; tick while nothing changes so a long wait is visibly alive
    if (j.status !== t.lastStatus) {
      term.debug("flow", `job ${jobId}: ${t.lastStatus} → ${j.status}${j.phase ? ` (${j.phase})` : ""} (${elapsed(t)})`, JSON.stringify(j, null, 2));
      t.lastStatus = j.status;
      t.unchangedPolls = 0;
    } else if (++t.unchangedPolls % 10 === 0) {
      term.debug("flow", `job ${jobId}: still ${j.status} (${elapsed(t)})`);
    }
    if (j.status === "failed") {
      // the kit turns this into JOB_FAILED; keep Google's own text + payload
      throw new GenApiError(j.error || "Google Flow marked the generation failed.", { code: "JOB_FAILED", detail: withProjectHint(j.error, JSON.stringify(j, null, 2)) });
    }
    if (j.status === "complete") {
      const clips = j.result?.clips ?? [];
      if (clips.length === 0 || !clips[0].clipUrl) {
        const flowMsg = j.result?.errors?.find((e) => e.message)?.message;
        throw new GenApiError(flowMsg || "Job completed but delivered no media.", { code: "JOB_FAILED", detail: JSON.stringify(j, null, 2) });
      }
      t.result = j.result;
      t.projectId = j.projectId;
      t.references = j.references;
      t.complete = true;
      const failed = j.result?.failedCount ?? 0;
      const missing = j.result?.missingCount ?? 0;
      term.info("flow", `${t.logTag} job ${jobId} complete in ${elapsed(t)} — ${clips.length} clip(s)${failed ? `, ${failed} refused by Google` : ""}${missing ? `, ${missing} never delivered` : ""} — downloading media`);
      return { state: "done" };
    }
    // every poll is a progress heartbeat (a long Google queue never looks stalled — P4.5)
    return { state: j.status === "queued" ? "queued" : "running", note: `${j.phase ? `${j.phase} — ` : ""}still ${j.status} at Google, ${elapsed(t)}` };
  },

  async download(jobId, signal) {
    const { baseUrl } = requireConfig();
    const clip = jobs.get(jobId)?.result?.clips?.[0];
    if (!clip?.clipUrl) throw new GenApiError("Download asked for a job with no recorded clip.", { code: "BAD_RESPONSE", detail: jobId });
    return fetchBytes(`${baseUrl}${clip.clipUrl}`, signal);
  },

  /** the whole row: every delivered clip in order (+ its thumbnail for a video), Google's reason for every refused or missing slot */
  async downloadAll(jobId, signal): Promise<ProviderBatch> {
    const { baseUrl } = requireConfig();
    const t = jobs.get(jobId);
    if (!t?.result) throw new GenApiError("Download asked for a job with no recorded result.", { code: "BAD_RESPONSE", detail: jobId });
    const r = t.result;
    const clips = r.clips ?? [];
    const items: ProviderBatch["items"] = [];
    for (const clip of clips) {
      if (!clip.clipUrl) continue;
      const blob = await fetchBytes(`${baseUrl}${clip.clipUrl}`, signal);
      let poster: Blob | undefined;
      if (clip.isVideo && clip.thumbUrl) {
        try {
          poster = await fetchBytes(`${baseUrl}${clip.thumbUrl}`, signal);
        } catch (e) {
          if (isCancellation(e)) throw e; // a cancel is not a missing thumbnail
          term.warn("flow", `thumbnail fetch failed for ${clip.mediaName ?? "?"} — card shows a flat poster`, e instanceof Error ? e.message : String(e));
        }
      }
      const provider: ProviderMediaRef | undefined = clip.mediaName ? { id: PROVIDER_ID, mediaId: clip.mediaName, ...(t.projectId ? { projectId: t.projectId } : {}), ...(clip.tileId ? { tileId: clip.tileId } : {}) } : undefined;
      items.push({ blob, ...(poster ? { poster } : {}), ...(provider ? { provider } : {}) });
    }
    const errors = (r.errors ?? []).map((e) => e.message || "Google Flow refused this item.");
    const expected = r.expectedCount ?? t.count;
    const missing = Math.max(0, expected - items.length - errors.length);
    for (let i = 0; i < missing; i++) errors.push("Google Flow delivered fewer items than requested.");
    // the references FlowPilot uploaded for us, in the order we sent them
    const refs: ProviderBatch["refs"] = [];
    (t.references ?? []).forEach((ref, index) => {
      if (ref.mediaName && t.sentRefs[index]) refs.push({ index, provider: { id: PROVIDER_ID, mediaId: ref.mediaName, ...(t.projectId ? { projectId: t.projectId } : {}) } });
    });
    return { expected, items, errors, refs };
  },
};

/** Run one batch through the KIT's loop, with the honest cancel narration either side of completion. */
async function runFlowBatch(req: GenRequest, ctx: TransportCtx | undefined): Promise<{ batch: ProviderBatch; jobId: string }> {
  requireConfig(); // NOT_CONFIGURED before any network
  let jobId = "";
  // prototype wrapper: the live getters (poll cadence from config) stay live,
  // only submit is intercepted to learn the jobId + emit the accepted heartbeat
  const tracked: GenerationProvider = Object.create(googleFlowProvider, {
    submit: {
      value: async (r: GenRequest, s: AbortSignal) => {
        const out = await googleFlowProvider.submit(r, s);
        jobId = out.jobId;
        ctx?.progress?.(undefined, "job accepted — waiting for Google Flow");
        return out;
      },
    },
  });
  try {
    const batch = await runProviderBatch(tracked, req, ctx);
    return { batch, jobId };
  } catch (e) {
    if (isCancellation(e)) {
      const t = jobId ? jobs.get(jobId) : undefined;
      if (t?.complete) {
        term.withCtx(ctx?.ctx).info("flow", `media download cancelled — job ${jobId} finished server-side; the media exists and credits were spent`);
      } else if (t) {
        // the honest line: we can stop listening, we cannot recall a job Google already has
        term.withCtx(ctx?.ctx).info("flow", `${t.logTag} job ${jobId} cancelled after ${elapsed(t)} — FlowPilot may still finish it server-side; we stopped listening`);
      } else {
        // cancelled DURING submit: the POST may have been accepted before the
        // abort landed — an orphaned job is possible and the user must know (review S5)
        term.withCtx(ctx?.ctx).info("flow", "cancelled during submit — FlowPilot may have accepted a job we never learned the id of; check its queue if credits matter");
      }
    }
    throw e;
  } finally {
    if (jobId) jobs.delete(jobId); // a job is fully consumed at settle — no per-job state outlives it (review S12)
  }
}

/* ------------------------- local pixel inspection ------------------------ */

/** Decode real dimensions + a cheap average color; fall back to the aspect's
 *  render size + neutral grey in DOM-less environments (tests). */
async function inspectImage(
  blob: Blob,
  fallback: { w: number; h: number },
): Promise<{ width: number; height: number; avgColor: string }> {
  if (typeof createImageBitmap === "undefined" || typeof document === "undefined") {
    return { width: fallback.w, height: fallback.h, avgColor: "#3a3a3a" };
  }
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    const hex = (n: number) => n.toString(16).padStart(2, "0");
    const out = { width: bmp.width, height: bmp.height, avgColor: `#${hex(r)}${hex(g)}${hex(b)}` };
    bmp.close();
    return out;
  } catch {
    return { width: fallback.w, height: fallback.h, avgColor: "#3a3a3a" };
  }
}

/* ------------------------------ the transport ---------------------------- */

function imageRequest(req: GenImageRequest, count: number): GenRequest {
  return { kind: "image", modelId: String(req.model), prompt: req.prompt, aspect: req.aspect, refs: req.refs ?? [], count, requestKey: req.requestKey, extras: {} };
}
function videoRequest(req: GenVideoRequest, count: number): GenRequest {
  return { kind: "video", modelId: String(req.model), prompt: req.prompt, aspect: req.aspect, durationSec: req.durationSec, refs: req.refs ?? [], frames: req.frames, count, requestKey: req.requestKey, extras: { subMode: req.subMode } };
}

/** The provider's execution adapter — what the engine resolves for mode
 *  "flow". Built ON `runProviderBatch` (the kit's loop) plus the plugin's own
 *  post-processing: pixel inspection and the poster. A single generateImage /
 *  generateVideo is a batch of one. */
export const flowTransport: GenTransport = {
  async generateImage(req: GenImageRequest, ctx?: TransportCtx): Promise<GenImageResult> {
    const out = await this.generateBatch!({ kind: "image", req, count: 1 }, ctx);
    const item = out.items[0];
    if (!item?.ok) throw new GenApiError(item?.error ?? "No image was delivered.", { code: "JOB_FAILED" });
    return item.result as GenImageResult;
  },

  async generateVideo(req: GenVideoRequest, ctx?: TransportCtx): Promise<GenVideoResult> {
    const out = await this.generateBatch!({ kind: "video", req, count: 1 }, ctx);
    const item = out.items[0];
    if (!item?.ok) throw new GenApiError(item?.error ?? "No video was delivered.", { code: "JOB_FAILED" });
    return item.result as GenVideoResult;
  },

  async generateBatch(breq: GenBatchRequest, ctx?: TransportCtx): Promise<GenBatchOutcome> {
    const { req, count } = breq;
    const kind = breq.kind;
    term.debug("flow", `${kind} submit ×${count} → ${wireModel(String(req.model), kind)} ${req.aspect}${kind === "video" ? ` ${(req as GenVideoRequest).durationSec}s ${(req as GenVideoRequest).subMode}` : ""}`, `prompt: ${req.prompt}`);
    const genReq = kind === "image" ? imageRequest(req as GenImageRequest, count) : videoRequest(req as GenVideoRequest, count);
    const { batch } = await runFlowBatch(genReq, ctx);
    const items: GenBatchOutcome["items"] = [];
    for (const it of batch.items) {
      if (kind === "image") {
        const { width, height, avgColor } = await inspectImage(it.blob, { w: req.width, h: req.height });
        items.push({ ok: true, result: { blob: it.blob, width, height, avgColor, ...(it.provider ? { provider: it.provider } : {}) } as GenImageResult });
      } else {
        const poster = it.poster ?? new Blob([], { type: "image/jpeg" });
        const { avgColor } = await inspectImage(poster, { w: req.width, h: req.height });
        items.push({ ok: true, result: { blob: it.blob, poster, width: req.width, height: req.height, avgColor, ...(it.provider ? { provider: it.provider } : {}) } as GenVideoResult });
      }
    }
    for (const error of batch.errors) items.push({ ok: false, error: `JOB_FAILED: ${error}` });
    while (items.length < count) items.push({ ok: false, error: "JOB_FAILED: Google Flow delivered fewer items than requested." });
    term.debug("flow", `${kind} batch done → ${batch.items.length}/${count} delivered (${Math.round(batch.items.reduce((n, i) => n + i.blob.size, 0) / 1024)} KB)`);
    // which cards the uploaded references belong to, in wire order
    const ordered = orderedRefs(genReq);
    const refs = (batch.refs ?? []).flatMap((r) => (ordered[r.index]?.ref.nodeId ? [{ nodeId: ordered[r.index].ref.nodeId, provider: r.provider }] : []));
    return { items: items.slice(0, count), ...(refs.length ? { refs } : {}) };
  },
};

/**
 * Arm the provider: registry + transport + the runtime seam (which answers
 * core's test-mode/concurrency/spend-word questions from THIS plugin's live
 * settings — I15). Called from activate() so DISABLING the plugin really
 * disables it (review M2: module-evaluation registration made "disabled"
 * a lie — the Settings section vanished while Run still hit the wire).
 * Returns the disposer deactivate() runs. Idempotent (same objects, no-op).
 */
export function armGoogleFlowProvider(): () => void {
  registerGenerationProvider(googleFlowProvider, { transport: flowTransport });
  configureProviderRuntime({
    testMode: () => getFlowConfig().testMode,
    concurrency: () => getFlowConfig().concurrency,
    spendWord: SPEND_WORD,
    pricedModel: pricedModelFor, // the quote prices what is sent: in test mode, the cheap tier effectiveModel swaps in
  });
  return () => {
    unregisterGenerationProvider(googleFlowProvider.id);
    configureProviderRuntime(null); // back to the SAFE answers: test mode on, nothing can spend
  };
}
