/**
 * THE ONE FILE THAT TALKS HTTP to fal (its queue API). Every call takes the
 * signal. The key rides only in the `Authorization: Key <key>` header of a call
 * to the queue host; it is never put in a URL, an error, a log or an answer
 * (`scrub` removes it from any text that leaves this file).
 *
 *   submit   POST   https://queue.fal.run/<model>                       { request_id, status_url, response_url, cancel_url }
 *   status   GET    https://queue.fal.run/<model-root>/requests/<id>/status   { status: IN_QUEUE | IN_PROGRESS | COMPLETED }
 *   result   GET    https://queue.fal.run/<model-root>/requests/<id>
 *   cancel   PUT    https://queue.fal.run/<model-root>/requests/<id>/cancel
 *
 * `<model-root>` is the first two segments of the model path (fal's rule for
 * status / result / cancel); the urls an answer to a submit names are kept for
 * the job's life and preferred. A job id is `<model>|<request id>`, so a
 * lookup after a restart still knows where to ask.
 */
import { mediaService } from "../../kernel/media/mediaService";
import { getStorage } from "../../storage/storage";
import { GenApiError, isCancellation, type GenRef } from "../gen-kit/transport";

export const QUEUE_HOST = "https://queue.fal.run";

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
let fetchOverride: FetchFn | null = null;
/** Talk through this instead of the global fetch (tests). Returns the disposer. */
export function useFalFetch(f: FetchFn): () => void {
  fetchOverride = f;
  return () => {
    if (fetchOverride === f) fetchOverride = null;
  };
}
const doFetch: FetchFn = (input, init) => (fetchOverride ?? fetch)(input, init);

/** the key, read at CALL time through the secrets door (null = not set) */
export type KeyReader = () => string | null;

export const KEY_SETTING_PATH = "Settings → Plugins → fal → fal key";

export function requireKey(read: KeyReader): string {
  const key = read();
  if (!key) throw new GenApiError(`fal has no key. Fill the setting ${KEY_SETTING_PATH}.`, { code: "NOT_CONFIGURED", detail: KEY_SETTING_PATH });
  return key;
}

const scrub = (text: string, key: string): string => (key ? text.split(key).join("<key>") : text);

async function call(method: string, url: string, key: string, signal: AbortSignal, body?: unknown): Promise<Response> {
  try {
    return await doFetch(url, {
      method,
      signal,
      headers: { Authorization: `Key ${key}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), Accept: "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    if (isCancellation(e) || signal.aborted) throw e;
    throw new GenApiError("Could not reach fal (offline, or the browser refused the call).", { code: "NETWORK", detail: scrub(e instanceof Error ? e.message : String(e), key) });
  }
}

async function failure(res: Response, key: string, what: string): Promise<GenApiError> {
  const text = scrub(await res.text().catch(() => ""), key).slice(0, 4000);
  let detailMsg = "";
  try {
    const j = JSON.parse(text) as { detail?: unknown };
    detailMsg = typeof j.detail === "string" ? j.detail : j.detail !== undefined ? JSON.stringify(j.detail) : "";
  } catch {
    /* not JSON */
  }
  const hint = res.status === 401 || res.status === 403 ? ` Check the key in ${KEY_SETTING_PATH} (and the account's balance).` : "";
  return new GenApiError(`fal refused ${what} (HTTP ${res.status}${detailMsg ? `: ${detailMsg.slice(0, 200)}` : ""}).${hint}`, { code: "HTTP", status: res.status, detail: text });
}

async function json<T>(res: Response, key: string, what: string): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GenApiError(`fal answered ${what} with something that is not JSON.`, { code: "BAD_RESPONSE", detail: scrub(text, key).slice(0, 2000) });
  }
}

/* ------------------------------------------------------------ job ids */

const SEP = "|";
export const jobIdOf = (model: string, requestId: string): string => `${model}${SEP}${requestId}`;
export function parseJobId(jobId: string): { model: string; requestId: string } {
  const at = jobId.lastIndexOf(SEP);
  if (at <= 0 || at === jobId.length - 1) throw new GenApiError(`"${jobId}" is not a fal job id.`, { code: "BAD_RESPONSE", detail: jobId });
  return { model: jobId.slice(0, at), requestId: jobId.slice(at + 1) };
}
const modelRoot = (model: string): string => model.split("/").slice(0, 2).join("/");

interface JobUrls {
  status: string;
  result: string;
  cancel: string;
}
const urlsByJob = new Map<string, JobUrls>();
function urlsOf(jobId: string): JobUrls {
  const known = urlsByJob.get(jobId);
  if (known) return known;
  const { model, requestId } = parseJobId(jobId);
  const base = `${QUEUE_HOST}/${modelRoot(model)}/requests/${encodeURIComponent(requestId)}`;
  return { status: `${base}/status`, result: base, cancel: `${base}/cancel` };
}
/** only an https url on fal's own queue host is ever followed */
const queueUrl = (u: unknown): string | null => (typeof u === "string" && u.startsWith(`${QUEUE_HOST}/`) ? u : null);

/* ------------------------------------------------------------ the calls */

export async function submitJob(read: KeyReader, model: string, input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  const key = requireKey(read);
  const res = await call("POST", `${QUEUE_HOST}/${model}`, key, signal, input);
  if (!res.ok) throw await failure(res, key, "the request");
  const body = await json<{ request_id?: unknown; status_url?: unknown; response_url?: unknown; cancel_url?: unknown }>(res, key, "the request");
  if (typeof body.request_id !== "string" || !body.request_id) throw new GenApiError("fal accepted the request but named no job.", { code: "BAD_RESPONSE", detail: "no request_id" });
  const jobId = jobIdOf(model, body.request_id);
  const status = queueUrl(body.status_url);
  const result = queueUrl(body.response_url);
  const cancel = queueUrl(body.cancel_url);
  if (status && result && cancel) urlsByJob.set(jobId, { status, result, cancel });
  return jobId;
}

export interface FalStatus {
  status: string;
  queuePosition?: number;
}

/** one status read; a job fal does not know is `null` (404) */
export async function statusOf(read: KeyReader, jobId: string, signal: AbortSignal): Promise<FalStatus | null> {
  const key = requireKey(read);
  const res = await call("GET", urlsOf(jobId).status, key, signal);
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res, key, "the status question");
  const b = await json<{ status?: unknown; queue_position?: unknown }>(res, key, "the status question");
  if (typeof b.status !== "string") throw new GenApiError("fal's status answer had no status.", { code: "BAD_RESPONSE" });
  return { status: b.status, ...(typeof b.queue_position === "number" ? { queuePosition: b.queue_position } : {}) };
}

/** the finished job's output (fal answers a failed job with an error status here) */
export async function resultOf(read: KeyReader, jobId: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  const key = requireKey(read);
  const res = await call("GET", urlsOf(jobId).result, key, signal);
  if (!res.ok) {
    const e = await failure(res, key, "the result");
    // a 4xx here is fal saying the job itself failed
    if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403) throw new GenApiError(e.message, { code: "JOB_FAILED", status: res.status, detail: e.detail });
    throw e;
  }
  return json<Record<string, unknown>>(res, key, "the result");
}

export async function cancelJob(read: KeyReader, jobId: string): Promise<void> {
  const key = requireKey(read);
  const res = await call("PUT", urlsOf(jobId).cancel, key, new AbortController().signal);
  if (!res.ok && res.status !== 400) throw await failure(res, key, "the cancel"); // 400 = already finished
  urlsByJob.delete(jobId);
}

/** a produced file (fal's media host: public urls, no key sent) */
export async function fetchMedia(url: string, signal: AbortSignal): Promise<Blob> {
  if (!url.startsWith("https://")) throw new GenApiError("fal named a media address that is not https.", { code: "BAD_RESPONSE", detail: url.slice(0, 200) });
  let res: Response;
  try {
    res = await doFetch(url, { signal });
  } catch (e) {
    if (isCancellation(e) || signal.aborted) throw e;
    throw new GenApiError("Could not download the file from fal (offline, or the browser refused the call).", { code: "NETWORK", detail: e instanceof Error ? e.message : String(e) });
  }
  if (!res.ok) throw new GenApiError(`fal's media host refused the download (HTTP ${res.status}).`, { code: "HTTP", status: res.status });
  return res.blob();
}

/** a reference's bytes as a data URL (the upload: the one place whole media may be read) */
export async function refDataUrl(ref: GenRef, signal: AbortSignal): Promise<string> {
  let blob: Blob | null | undefined;
  if (ref.handle.src === "blob") blob = await getStorage().getPoster(ref.handle.key);
  else {
    const url = await mediaService.url(ref.handle);
    if (url) blob = await (await doFetch(url, { signal })).blob();
  }
  if (!blob) throw new GenApiError("A reference card has no bytes any more.", { code: "BAD_RESPONSE" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || "image/png"};base64,${btoa(bin)}`;
}
