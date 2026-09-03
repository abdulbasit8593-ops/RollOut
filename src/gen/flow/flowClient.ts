/**
 * The FlowPilot transport. THE ONLY FILE THAT TALKS HTTP.
 *
 * Implements docs.html's "generate & get it back" flow against the localhost
 * FastAPI + Playwright service that drives Google Flow:
 *
 *   1. SUBMIT   POST /api/generate-and-return { prompt, settings, projectId? }
 *               → { success, accepted, jobId }  (HTTP 200 + accepted:false
 *                 means the validator refused it — nothing ran)
 *   2. POLL     GET /api/generation-job?jobId=…
 *               → job.status: queued → preparing → generating → downloading
 *                 → complete | failed  (job.error carries Google's own text)
 *   3. DOWNLOAD GET {baseUrl}{clips[0].clipUrl} → raw bytes
 *               (clipUrl/thumbUrl are RELATIVE paths; binary endpoints return
 *                the JSON envelope only on error)
 *
 * Wire rules honoured here (all from docs.html):
 *   • model strings are exact and MODE-SCOPED — image: Nano Banana Pro/2,
 *     Imagen 4 · video: Veo 3.1 tiers, Omni Flash. The testMode override in
 *     flowConfig.ts picks per mode.
 *   • image settings must NOT carry `seconds`/`subMode` (validation error).
 *   • quantity is "x1" per job — each canvas card is its own FlowPilot job,
 *     so the existing per-card lifecycle/undo/batch contract stays intact.
 *   • video frames mode requires a role:"start" reference. Reference upload
 *     is NOT plumbed yet, so a frames-mode video with no refs fails loudly
 *     with FlowPilot's exact field message on the card — the honest state
 *     until the refs pipeline lands (images were the mandate).
 *   • no auth: the service is localhost; the Google login lives in the
 *     Chrome profile FlowPilot drives.
 */
import { effectiveModel, getFlowConfig } from "./flowConfig";
import { abortableSleep, throwIfAborted } from "../../plugins/gen-kit/abortable";
import {
  cancelledError,
  FlowApiError,
  isCancellation,
  type FlowImageRequest,
  type FlowImageResult,
  type FlowTransport,
  type TransportCtx,
  type FlowVideoRequest,
  type FlowVideoResult,
} from "./flowTypes";
import { term } from "../../plugins/terminal/store";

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
    throw new FlowApiError("FlowPilot base URL is not configured.", {
      code: "NOT_CONFIGURED",
      detail:
        "Set baseUrl via setFlowConfig() in src/gen/flow/flowConfig.ts — the " +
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
    throw new FlowApiError("Could not reach FlowPilot.", {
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
    throw new FlowApiError(message, { code: "HTTP", status: res.status, detail: body.slice(0, 4000) });
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new FlowApiError("FlowPilot returned non-JSON.", { code: "BAD_RESPONSE", detail: body.slice(0, 4000) });
  }
}

/** Binary fetch (clip/thumbnail). On error the endpoint emits the envelope. */
async function fetchBytes(url: string, signal?: AbortSignal): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(url, signal ? { signal } : undefined);
  } catch (e) {
    if (isCancellation(e) || signal?.aborted) throw cancelledError("aborted while downloading media bytes");
    throw new FlowApiError("Could not reach FlowPilot for media bytes.", {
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
    throw new FlowApiError(message, { code: "HTTP", status: res.status, detail: body.slice(0, 4000) });
  }
  return res.blob();
}

/** Generic poll loop: calls `check` until it returns a value, the deadline, or an abort (the sleep is raced against the signal). */
async function pollUntil<T>(check: () => Promise<T | undefined>, label: string, signal?: AbortSignal): Promise<T> {
  const { pollIntervalMs, pollTimeoutMs } = getFlowConfig();
  const t0 = Date.now();
  for (;;) {
    throwIfAborted(signal, `polling ${label}`);
    const hit = await check();
    if (hit !== undefined) return hit;
    if (Date.now() - t0 > pollTimeoutMs) {
      throw new FlowApiError(`Timed out waiting for ${label}.`, {
        code: "TIMEOUT",
        detail: `Waited ${Math.round((Date.now() - t0) / 1000)}s (pollTimeoutMs=${pollTimeoutMs}).`,
      });
    }
    await abortableSleep(pollIntervalMs, signal);
  }
}

/** App model ids → FlowPilot's exact model strings (docs.html list). Only
 *  used when testMode is off; keep every production default on the free
 *  video tier so nothing ever silently burns credits — upgrade the map
 *  deliberately when a paid tier is intended. Unknown ids pass through. */
const WIRE_MODEL: Record<string, string> = {
  "nano-banana-pro": "Nano Banana Pro",
  "nano-banana-2": "Nano Banana 2",
  "veo-3-1": "Veo 3.1 - Lite [Lower Priority]",
  "omni-flash": "Omni Flash",
};

function wireModel(appId: string, mode: "image" | "video"): string {
  return effectiveModel(WIRE_MODEL[appId] ?? appId, mode);
}

/* ----------------------- submit / poll / download ------------------------ */

interface FlowPilotSettings {
  mode: "image" | "video";
  modelName: string;
  aspectRatio: string;
  quantity: string;
  subMode?: string;
  seconds?: string;
}

async function runJob(
  baseUrl: string,
  projectId: string,
  prompt: string,
  settings: FlowPilotSettings,
  ctx: TransportCtx | undefined,
  logTag: string,
): Promise<{ job: GenerationJob; clip: JobClip; jobId: string }> {
  const signal = ctx?.signal;
  // 1 · SUBMIT
  const payload = { prompt, settings, ...(projectId ? { projectId } : {}) };
  term.debug("flow", `POST /api/generate-and-return (${logTag})`, JSON.stringify(payload, null, 2));
  const submit = await fetchJson<SubmitResponse>(
    `${baseUrl}/api/generate-and-return`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
    signal,
  );
  if (submit.accepted === false || !submit.jobId) {
    const fields = submit.errors ? Object.entries(submit.errors).map(([f, m]) => `${f}: ${m}`).join("\n") : "";
    throw new FlowApiError("FlowPilot refused the request (settings validation).", {
      code: "JOB_FAILED",
      detail: fields || JSON.stringify(submit, null, 2),
    });
  }
  const jobId = submit.jobId;
  term.info("flow", `${logTag} job accepted → ${jobId}, waiting for Google Flow`, JSON.stringify(submit, null, 2));
  ctx?.progress?.(undefined, "job accepted — waiting for Google Flow");

  // 2 · POLL — narrate every status change; tick while nothing changes so a
  //     long wait is visibly alive; every poll is a progress note (a heartbeat
  //     for the run, so a long Google queue never looks stalled — P4.5).
  let lastStatus = "queued";
  let unchangedPolls = 0;
  const t0 = Date.now();
  const elapsed = () => `${Math.round((Date.now() - t0) / 1000)}s`;
  let job: GenerationJob;
  try {
  job = await pollUntil<GenerationJob>(async () => {
    const poll = await fetchJson<JobResponse>(`${baseUrl}/api/generation-job?jobId=${encodeURIComponent(jobId)}`, undefined, signal);
    const j = poll.job;
    if (!j) {
      throw new FlowApiError("FlowPilot poll response had no job.", {
        code: "BAD_RESPONSE",
        detail: JSON.stringify(poll, null, 2),
      });
    }
    if (j.status !== lastStatus) {
      term.debug("flow", `job ${jobId}: ${lastStatus} → ${j.status} (${elapsed()})`, JSON.stringify(j, null, 2));
      lastStatus = j.status;
      unchangedPolls = 0;
    } else if (++unchangedPolls % 10 === 0) {
      term.debug("flow", `job ${jobId}: still ${j.status} (${elapsed()})`);
    }
    if (j.status !== "complete" && j.status !== "failed") ctx?.progress?.(undefined, `still ${j.status} at Google, ${elapsed()}`); // never "still complete"
    if (j.status === "failed") {
      throw new FlowApiError(j.error || "Google Flow marked the generation failed.", {
        code: "JOB_FAILED",
        detail: JSON.stringify(j, null, 2),
      });
    }
    return j.status === "complete" ? j : undefined;
  }, `job ${jobId}`, signal);
  } catch (e) {
    // the honest line: we can stop listening, we cannot recall a job Google already has
    if (isCancellation(e)) term.withCtx(ctx?.ctx).info("flow", `${logTag} job ${jobId} cancelled after ${elapsed()} — FlowPilot may still finish it server-side; we stopped listening`);
    throw e;
  }
  term.info("flow", `${logTag} job ${jobId} complete in ${elapsed()} — downloading media`);

  // 3 · Pick the clip (quantity is x1 → exactly one expected)
  const clips = job.result?.clips ?? [];
  if (clips.length === 0 || !clips[0].clipUrl) {
    const flowMsg = job.result?.errors?.find((e) => e.message)?.message;
    throw new FlowApiError(flowMsg || "Job completed but delivered no media.", {
      code: "JOB_FAILED",
      detail: JSON.stringify(job, null, 2),
    });
  }
  return { job, clip: clips[0], jobId };
}

/** The download window: the job is COMPLETE server-side, so a cancel here means credits were spent — say so (review S7). */
async function downloadBytes(url: string, ctx: TransportCtx | undefined, jobId: string, what: string): Promise<Blob> {
  ctx?.progress?.(undefined, `downloading ${what}…`); // a heartbeat, so a long download never looks stalled
  try {
    return await fetchBytes(url, ctx?.signal);
  } catch (e) {
    if (isCancellation(e)) term.withCtx(ctx?.ctx).info("flow", `${what} download cancelled — job ${jobId} finished server-side; the media exists and credits were spent`);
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
    return { width: fallback.w, height: fallback.h, avgColor: "#3a3a44" };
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
    return { width: fallback.w, height: fallback.h, avgColor: "#3a3a44" };
  }
}

/* ------------------------------ the transport ---------------------------- */

export const flowTransport: FlowTransport = {
  async generateImage(req: FlowImageRequest, ctx?: TransportCtx): Promise<FlowImageResult> {
    const { baseUrl, projectId } = requireConfig();
    const modelName = wireModel(String(req.model), "image");
    // image mode: seconds/subMode must be ABSENT (validator refuses them)
    const settings: FlowPilotSettings = {
      mode: "image",
      modelName,
      aspectRatio: req.aspect,
      quantity: "x1",
    };
    term.debug("flow", `image submit → ${modelName} ${req.aspect}`, `prompt: ${req.prompt}`);

    const { clip, jobId } = await runJob(baseUrl, projectId, req.prompt, settings, ctx, "image");
    const blob = await downloadBytes(`${baseUrl}${clip.clipUrl}`, ctx, jobId, "media");
    const { width, height, avgColor } = await inspectImage(blob, { w: req.width, h: req.height });
    term.debug("flow", `image done → ${clip.mediaName ?? "?"} ${width}×${height} (${Math.round(blob.size / 1024)} KB)`);
    return { blob, width, height, avgColor };
  },

  async generateVideo(req: FlowVideoRequest, ctx?: TransportCtx): Promise<FlowVideoResult> {
    const { baseUrl, projectId } = requireConfig();
    const modelName = wireModel(String(req.model), "video");
    const settings: FlowPilotSettings = {
      mode: "video",
      modelName,
      aspectRatio: req.aspect,
      quantity: "x1",
      subMode: req.subMode,
      seconds: `${req.durationSec}s`,
    };
    term.debug(
      "flow",
      `video submit → ${modelName} ${req.aspect} ${req.durationSec}s ${req.subMode}`,
      `prompt: ${req.prompt}`,
    );

    const { clip, jobId } = await runJob(baseUrl, projectId, req.prompt, settings, ctx, "video");
    const blob = await downloadBytes(`${baseUrl}${clip.clipUrl}`, ctx, jobId, "media");

    // Poster: best-effort thumbnail — a missing thumb must not fail the job.
    let poster: Blob;
    try {
      poster = clip.thumbUrl
        ? await downloadBytes(`${baseUrl}${clip.thumbUrl}`, ctx, jobId, "thumbnail")
        : new Blob([], { type: "image/jpeg" });
      if (!clip.thumbUrl) term.warn("flow", `video ${clip.mediaName ?? "?"} came without a thumbUrl`);
    } catch (e) {
      if (isCancellation(e)) throw e; // a cancel is not a missing thumbnail
      term.warn("flow", `thumbnail fetch failed for ${clip.mediaName ?? "?"} — card shows a flat poster`,
        e instanceof Error ? e.message : String(e));
      poster = new Blob([], { type: "image/jpeg" });
    }
    const { avgColor } = await inspectImage(poster, { w: req.width, h: req.height });
    term.debug("flow", `video done → ${clip.mediaName ?? "?"} (${Math.round(blob.size / 1024)} KB)`);
    return { blob, poster, width: req.width, height: req.height, avgColor };
  },
};
