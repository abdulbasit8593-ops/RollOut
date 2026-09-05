/**
 * The Google Flow provider. THE ONLY FILE THAT TALKS HTTP.
 *
 * FP1-1 decomposed the old one-promise-per-job `runJob` into the spec's
 * GenerationProvider shape — submit → poll → download — with the poll LOOP
 * living kit-side (`runProviderJob`): the provider only answers one poll at a
 * time, and cancellation behaves identically for every provider by
 * construction. THE WIRE IS UNCHANGED byte for byte (tests/flowEngine.test.ts
 * pins the request bodies — the money path, ask-first):
 *
 *   1. SUBMIT   POST /api/generate-and-return { prompt, settings, projectId? }
 *               → { success, accepted, jobId }  (HTTP 200 + accepted:false
 *                 means the validator refused it — nothing ran)
 *   2. POLL     GET /api/generation-job?jobId=…
 *               → job.status: queued → preparing → generating → downloading
 *                 → complete | failed  (job.error carries Google's own text)
 *   3. DOWNLOAD GET {baseUrl}{clips[0].clipUrl} → raw bytes (the clip URL is
 *               remembered from the COMPLETE poll — no extra wire read)
 *
 * Wire rules honoured here (all from docs.html):
 *   • model strings are exact and MODE-SCOPED; the testMode override in
 *     config.ts picks per mode. veo-3-1 deliberately wires to the free Lite
 *     tier — upgrade WIRE_MODEL deliberately when a paid tier is intended.
 *   • image settings must NOT carry `seconds`/`subMode` (validation error).
 *   • quantity is "x1" per job — each canvas card is its own FlowPilot job.
 *   • video frames mode requires a role:"start" reference. Reference upload
 *     is NOT plumbed yet, so a frames-mode video with no refs fails loudly
 *     with FlowPilot's exact field message on the card — the honest state
 *     until the refs pipeline lands.
 *   • no auth: the service is localhost; the Google login lives in the
 *     Chrome profile FlowPilot drives.
 */
import { effectiveModel, getFlowConfig } from "./config";
import {
  cancelledError,
  GenApiError,
  isCancellation,
  type GenImageRequest,
  type GenImageResult,
  type GenTransport,
  type GenVideoRequest,
  type GenVideoResult,
  type TransportCtx,
} from "../gen-kit/transport";
import { parseModelCatalog, runProviderJob, type GenerationProvider, type GenPollStatus, type GenRequest } from "../gen-kit/provider";
import { registerGenerationProvider, unregisterGenerationProvider } from "../gen-kit/registry";
import { configureProviderRuntime } from "../gen-kit/runtime";
import { SPEND_WORD } from "./settings";
import { term } from "../terminal/store";
import modelsJson from "./models.json";

/** The declarative catalog — validated HERE, at module evaluation, so a bad
 *  entry is a terminal error naming the field before anything can run. */
const MODELS = parseModelCatalog("google-flow", modelsJson);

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

interface JobClip {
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

interface GenerationJob {
  jobId: string;
  status: "queued" | "preparing" | "generating" | "downloading" | "complete" | "failed" | string;
  phase?: string;
  error?: string;
  result?: JobResult;
}

interface JobResponse {
  success: boolean;
  job?: GenerationJob;
  error?: string;
}

/* ------------------------------- plumbing -------------------------------- */

function requireConfig(): { baseUrl: string; projectId: string } {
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
async function fetchJson<T extends { success: boolean; error?: string }>(url: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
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
async function fetchBytes(url: string, signal?: AbortSignal): Promise<Blob> {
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

/* --------------------------- the provider proper -------------------------- */

interface FlowPilotSettings {
  mode: "image" | "video";
  modelName: string;
  aspectRatio: string;
  quantity: string;
  subMode?: string;
  seconds?: string;
}

/** Per-job bookkeeping between poll and download: the clip named by the
 *  COMPLETE poll (so download never re-reads the wire), narration state. */
interface JobTrack {
  clip?: JobClip;
  lastStatus: string;
  unchangedPolls: number;
  t0: number;
  logTag: string;
  complete: boolean;
}
const jobs = new Map<string, JobTrack>();
const elapsed = (t: JobTrack) => `${Math.round((Date.now() - t.t0) / 1000)}s`;

function settingsFor(req: GenRequest): FlowPilotSettings {
  if (req.kind === "image") {
    // image mode: seconds/subMode must be ABSENT (validator refuses them)
    return { mode: "image", modelName: wireModel(req.modelId, "image"), aspectRatio: req.aspect, quantity: "x1" };
  }
  return {
    mode: "video",
    modelName: wireModel(req.modelId, "video"),
    aspectRatio: req.aspect,
    quantity: "x1",
    subMode: String(req.extras.subMode ?? "frames"),
    seconds: `${req.durationSec ?? 8}s`,
  };
}

export const googleFlowProvider: GenerationProvider = {
  id: "google-flow",
  label: "Google Flow (FlowPilot)",
  models: MODELS,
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
    const payload = { prompt: req.prompt, settings, ...(projectId ? { projectId } : {}) };
    term.debug("flow", `POST /api/generate-and-return (${logTag})`, JSON.stringify(payload, null, 2));
    const submit = await fetchJson<SubmitResponse>(
      `${baseUrl}/api/generate-and-return`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
      signal,
    );
    if (submit.accepted === false || !submit.jobId) {
      const fields = submit.errors ? Object.entries(submit.errors).map(([f, m]) => `${f}: ${m}`).join("\n") : "";
      throw new GenApiError("FlowPilot refused the request (settings validation).", {
        code: "JOB_FAILED",
        detail: fields || JSON.stringify(submit, null, 2),
      });
    }
    term.info("flow", `${logTag} job accepted → ${submit.jobId}, waiting for Google Flow`, JSON.stringify(submit, null, 2));
    jobs.set(submit.jobId, { lastStatus: "queued", unchangedPolls: 0, t0: Date.now(), logTag, complete: false });
    return { jobId: submit.jobId };
  },

  async poll(jobId, signal): Promise<GenPollStatus> {
    const { baseUrl } = requireConfig();
    const t = jobs.get(jobId) ?? { lastStatus: "queued", unchangedPolls: 0, t0: Date.now(), logTag: "job", complete: false };
    jobs.set(jobId, t);
    const res = await fetchJson<JobResponse>(`${baseUrl}/api/generation-job?jobId=${encodeURIComponent(jobId)}`, undefined, signal);
    const j = res.job;
    if (!j) {
      throw new GenApiError("FlowPilot poll response had no job.", { code: "BAD_RESPONSE", detail: JSON.stringify(res, null, 2) });
    }
    // narrate every status change; tick while nothing changes so a long wait is visibly alive
    if (j.status !== t.lastStatus) {
      term.debug("flow", `job ${jobId}: ${t.lastStatus} → ${j.status} (${elapsed(t)})`, JSON.stringify(j, null, 2));
      t.lastStatus = j.status;
      t.unchangedPolls = 0;
    } else if (++t.unchangedPolls % 10 === 0) {
      term.debug("flow", `job ${jobId}: still ${j.status} (${elapsed(t)})`);
    }
    if (j.status === "failed") {
      // the kit turns this into JOB_FAILED; keep Google's own text + payload
      throw new GenApiError(j.error || "Google Flow marked the generation failed.", { code: "JOB_FAILED", detail: JSON.stringify(j, null, 2) });
    }
    if (j.status === "complete") {
      const clips = j.result?.clips ?? [];
      if (clips.length === 0 || !clips[0].clipUrl) {
        const flowMsg = j.result?.errors?.find((e) => e.message)?.message;
        throw new GenApiError(flowMsg || "Job completed but delivered no media.", { code: "JOB_FAILED", detail: JSON.stringify(j, null, 2) });
      }
      t.clip = clips[0];
      t.complete = true;
      term.info("flow", `${t.logTag} job ${jobId} complete in ${elapsed(t)} — downloading media`);
      return { state: "done" };
    }
    // every poll is a progress heartbeat (a long Google queue never looks stalled — P4.5)
    return { state: j.status === "queued" ? "queued" : "running", note: `still ${j.status} at Google, ${elapsed(t)}` };
  },

  async download(jobId, signal) {
    const { baseUrl } = requireConfig();
    const clip = jobs.get(jobId)?.clip;
    if (!clip?.clipUrl) throw new GenApiError("Download asked for a job with no recorded clip.", { code: "BAD_RESPONSE", detail: jobId });
    return fetchBytes(`${baseUrl}${clip.clipUrl}`, signal);
  },
};

/** The poster (video thumbnail) for a completed job — plugin-side extra, best-effort. */
async function downloadPoster(jobId: string, ctx: TransportCtx | undefined): Promise<Blob> {
  const { baseUrl } = requireConfig();
  const t = jobs.get(jobId);
  const clip = t?.clip;
  try {
    if (clip?.thumbUrl) {
      ctx?.progress?.(undefined, "downloading thumbnail…");
      return await downloadGuarded(`${baseUrl}${clip.thumbUrl}`, ctx, jobId, "thumbnail");
    }
    term.warn("flow", `video ${clip?.mediaName ?? "?"} came without a thumbUrl`);
    return new Blob([], { type: "image/jpeg" });
  } catch (e) {
    if (isCancellation(e)) throw e; // a cancel is not a missing thumbnail
    term.warn("flow", `thumbnail fetch failed for ${clip?.mediaName ?? "?"} — card shows a flat poster`, e instanceof Error ? e.message : String(e));
    return new Blob([], { type: "image/jpeg" });
  }
}

/** The download window: the job is COMPLETE server-side, so a cancel here means credits were spent — say so (review S7). */
async function downloadGuarded(url: string, ctx: TransportCtx | undefined, jobId: string, what: string): Promise<Blob> {
  ctx?.progress?.(undefined, `downloading ${what}…`); // a heartbeat, so a long download never looks stalled
  try {
    return await fetchBytes(url, ctx?.signal);
  } catch (e) {
    if (isCancellation(e)) term.withCtx(ctx?.ctx).info("flow", `${what} download cancelled — job ${jobId} finished server-side; the media exists and credits were spent`);
    throw e;
  }
}

/** Run one job through the KIT's loop, with the honest cancel narration either side of completion. */
async function runFlowJob(req: GenRequest, ctx: TransportCtx | undefined): Promise<{ blob: Blob; jobId: string }> {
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
    const blob = await runProviderJob(tracked, req, ctx);
    return { blob, jobId };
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
    // a job we gave up on keeps no bookkeeping (review S12) — EXCEPT a completed
    // one, whose clip the video path still needs for the poster (cleaned there)
    if (jobId && !jobs.get(jobId)?.complete) jobs.delete(jobId);
    throw e;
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

/** The provider's execution adapter — what the engine resolves for mode
 *  "flow". Built ON `runProviderJob` (the kit's loop) plus the plugin's own
 *  post-processing: pixel inspection and the best-effort poster. */
export const flowTransport: GenTransport = {
  async generateImage(req: GenImageRequest, ctx?: TransportCtx): Promise<GenImageResult> {
    term.debug("flow", `image submit → ${wireModel(String(req.model), "image")} ${req.aspect}`, `prompt: ${req.prompt}`);
    const genReq: GenRequest = { kind: "image", modelId: String(req.model), prompt: req.prompt, aspect: req.aspect, refs: [], extras: {} };
    const { blob, jobId } = await runFlowJob(genReq, ctx);
    jobs.delete(jobId); // the job is fully consumed — no per-job state outlives it (review S12)
    const { width, height, avgColor } = await inspectImage(blob, { w: req.width, h: req.height });
    term.debug("flow", `image done → ${width}×${height} (${Math.round(blob.size / 1024)} KB)`);
    return { blob, width, height, avgColor };
  },

  async generateVideo(req: GenVideoRequest, ctx?: TransportCtx): Promise<GenVideoResult> {
    term.debug("flow", `video submit → ${wireModel(String(req.model), "video")} ${req.aspect} ${req.durationSec}s ${req.subMode}`, `prompt: ${req.prompt}`);
    const genReq: GenRequest = {
      kind: "video",
      modelId: String(req.model),
      prompt: req.prompt,
      aspect: req.aspect,
      durationSec: req.durationSec,
      refs: [],
      extras: { subMode: req.subMode },
    };
    const { blob, jobId } = await runFlowJob(genReq, ctx);
    try {
      const poster = await downloadPoster(jobId, ctx);
      const { avgColor } = await inspectImage(poster, { w: req.width, h: req.height });
      term.debug("flow", `video done → ${Math.round(blob.size / 1024)} KB`);
      return { blob, poster, width: req.width, height: req.height, avgColor };
    } finally {
      jobs.delete(jobId); // the poster was the last reader — no per-job state outlives the job (review S12)
    }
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
  });
  return () => {
    unregisterGenerationProvider(googleFlowProvider.id);
    configureProviderRuntime(null); // back to the SAFE answers: test mode on, nothing can spend
  };
}
