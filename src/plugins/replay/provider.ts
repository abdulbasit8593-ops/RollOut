/**
 * The replay PROVIDER: a generation provider that makes nothing. It answers
 * every request with pictures and clips a past ad RECORDED (the kit folder of
 * the setting `sourcePath`, read only), so the harness runs from script to
 * first cut with no internet and no credits.
 *
 *   submit       reads the request's `extras.replay = { item, part }` (a plan's
 *                slot and part) and its prompt, chooses `count` recordings
 *                (recorded.ts) and keeps them under a job id
 *   poll         answers done at once
 *   downloadAll  reads each file (plugin-fs inside the desktop app; a test
 *                injects its own reader with `useReplayFs`) into a Blob with
 *                `provider: { id: "replay", mediaId }` and what the kit knows
 *                of it (size, a clip's length)
 *
 * Its two models, `replay-image` and `replay-video`, are priced from the
 * settings `creditsPerImage` / `creditsPerVideo` with the note "simulated:
 * nothing is spent", and the provider is `simulated`, so every quote of it
 * says so. It is registered `neverActive`: only a plan that names it uses it,
 * and the existing provider stays the active one. The provider object is ONE
 * module value (re-arming it is a no-op), whose settings come from the latest
 * `armReplayProvider` call. It never configures the provider runtime seam —
 * that slot belongs to the existing provider. Asked about an unfinished request
 * (`lookup`), it always answers "not found": its jobs live in memory and a
 * restart forgets them, and nothing it made cost anything. Its `account` is the
 * recorded kit folder's name.
 */
import { KernelError } from "../../kernel/protocol/errors";
import { newId } from "../../kernel/protocol/ids";
import { ASPECTS } from "../gen-kit/catalog";
import { parseModelCatalog, providerTransport, type GenerationProvider, type GenPollStatus, type ModelCatalog, type ProviderBatch } from "../gen-kit/provider";
import { registerGenerationProvider, unregisterGenerationProvider } from "../gen-kit/registry";
import { GenApiError } from "../gen-kit/transport";
import { throwIfAborted } from "../gen-kit/abortable";
import { chooseRecording, indexKit, normalPath, type Recording } from "./recorded";

export const REPLAY_PROVIDER_ID = "replay";
export const REPLAY_IMAGE_MODEL = "replay-image";
export const REPLAY_VIDEO_MODEL = "replay-video";
/** the clip lengths the video model offers (a slot's seconds round UP to one of them) */
export const REPLAY_DURATIONS = [4, 6, 8];
export const SIMULATED_NOTE = "simulated: nothing is spent";

export interface ReplaySettings {
  /** the recorded kit folder ("" = replay has nothing to answer with) */
  sourcePath: string;
  creditsPerImage: number;
  creditsPerVideo: number;
}

/* ------------------------------------------------------------ the files */

/** What replay reads from disk (plugin-fs in the desktop app; a test injects its own with `useReplayFs`). */
export interface ReplayFs {
  readTextFile(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
}

let fsOverride: ReplayFs | null = null;
/** Read through this instead of plugin-fs (tests). Returns the disposer. */
export function useReplayFs(fs: ReplayFs): () => void {
  fsOverride = fs;
  return () => {
    if (fsOverride === fs) fsOverride = null;
  };
}

/** the reader: the injected one, else plugin-fs (loaded on first use, so Node and the tests never need Tauri) */
export async function replayFs(): Promise<ReplayFs> {
  if (fsOverride) return fsOverride;
  try {
    const fs = await import("@tauri-apps/plugin-fs");
    return { readTextFile: (p) => fs.readTextFile(p), readFile: (p) => fs.readFile(p), exists: (p) => fs.exists(p) };
  } catch {
    throw new KernelError("NOT_AVAILABLE", "Replay reads a recorded kit folder, which needs the desktop app.", "Open the app on the desktop and retry.");
  }
}

/* ------------------------------------------------------------ the kit */

/** a recorded kit as replay reads it */
export interface RecordedKit {
  /** the folder (forward slashes, no trailing slash) */
  root: string;
  recordings: Recording[];
  /** project.json as it was (undefined when the kit has none) */
  project?: unknown;
  /** plan/plan.json as it was (undefined when the kit has none) — its `script` holds the words of each section */
  plan?: unknown;
  /** plan_slots.json as it was (undefined when the kit has none) */
  slots?: unknown;
  /** the aspects the kit's recordings were made in */
  aspects: string[];
}

const trimRoot = (path: string): string => normalPath(path.trim()).replace(/\/+$/, "");

async function readRecordedKit(root: string): Promise<RecordedKit> {
  const fs = await replayFs();
  const at = (rel: string) => `${root}/${rel}`;
  const parse = async (rel: string): Promise<unknown> => {
    let text: string;
    try {
      text = await fs.readTextFile(at(rel));
    } catch (e) {
      throw new KernelError("NOT_FOUND", `The recorded kit ${root} has no readable ${rel}.`, e instanceof Error ? e.message : String(e));
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new KernelError("BAD_PARAMS", `${rel} in the recorded kit ${root} is not valid JSON.`, "A recorded kit is a folder in the project standard project/1.");
    }
  };
  if (!(await fs.exists(at("media.json")))) throw new KernelError("NOT_FOUND", `The recorded kit ${root} has no media.json.`, "Point Settings → Plugins → Replay → Recorded kit folder at a kit folder (project standard project/1).");
  const media = await parse("media.json");
  const optional = async (rel: string): Promise<unknown> => ((await fs.exists(at(rel))) ? parse(rel) : undefined);
  const project = await optional("project.json");
  const plan = await optional("plan/plan.json");
  const slotsRel = (plan as { broll?: { slots?: unknown } } | undefined)?.broll?.slots;
  const slots = await optional(typeof slotsRel === "string" && slotsRel ? slotsRel : "plan/broll/plan_slots.json");
  const recordings = indexKit(media, slots, root);
  const aspects = [...new Set(recordings.map((r) => r.aspect).filter((a): a is string => typeof a === "string" && a.length > 0))];
  return { root, recordings, ...(project !== undefined ? { project } : {}), ...(plan !== undefined ? { plan } : {}), ...(slots !== undefined ? { slots } : {}), aspects };
}

let kitCache: { root: string; kit: Promise<RecordedKit>; done?: RecordedKit } | null = null;

/** The recorded kit of a folder, read once per folder (a failed read is forgotten); `fresh` reads it again. */
export function loadRecordedKit(sourcePath: string, o: { fresh?: boolean } = {}): Promise<RecordedKit> {
  const root = trimRoot(sourcePath);
  if (root === "") {
    return Promise.reject(new KernelError("NOT_CONFIGURED", "Replay has no recorded kit folder.", "Set Settings → Plugins → Replay → Recorded kit folder to the folder of a past ad (project standard project/1)."));
  }
  if (kitCache && kitCache.root === root && !o.fresh) return kitCache.kit;
  const entry: { root: string; kit: Promise<RecordedKit>; done?: RecordedKit } = { root, kit: readRecordedKit(root) };
  kitCache = entry;
  entry.kit.then(
    (k) => {
      entry.done = k;
    },
    () => {
      if (kitCache === entry) kitCache = null;
    },
  );
  return entry.kit;
}

/** how many times each request key was answered, per kit folder: the n-th request cycles to the n-th recording */
const used = new Map<string, Map<string, number>>();
const usedOf = (root: string): Map<string, number> => {
  let m = used.get(root);
  if (!m) used.set(root, (m = new Map()));
  return m;
};

/* ------------------------------------------------------------ the provider */

interface ReplayDeps {
  settings(): ReplaySettings;
}
let current: ReplayDeps | null = null;

const credits = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
function settingsNow(): ReplaySettings {
  const s = current?.settings();
  return { sourcePath: typeof s?.sourcePath === "string" ? s.sourcePath : "", creditsPerImage: credits(s?.creditsPerImage, 0), creditsPerVideo: credits(s?.creditsPerVideo, 10) };
}

let catalogCache: { key: string; models: ModelCatalog } | null = null;
/** the two models, priced from the settings, in the aspects of the kit last read (every aspect before one is read) */
function catalogNow(): ModelCatalog {
  const s = settingsNow();
  const kit = kitCache && kitCache.root === trimRoot(s.sourcePath) ? kitCache.done : undefined;
  const aspects = kit && kit.aspects.length > 0 ? kit.aspects : [...ASPECTS];
  const key = `${s.creditsPerImage}|${s.creditsPerVideo}|${aspects.join(",")}`;
  if (catalogCache?.key === key) return catalogCache.models;
  const models = parseModelCatalog(REPLAY_PROVIDER_ID, [
    {
      id: REPLAY_IMAGE_MODEL,
      wireId: REPLAY_IMAGE_MODEL,
      kind: "image",
      label: "Recorded",
      tier: "cheap",
      capabilities: { aspects, frames: { first: false, last: false }, refs: { image: true, video: false, max: 10 }, maxBatch: 4 },
      price: { unit: "credits", perItem: s.creditsPerImage, note: SIMULATED_NOTE },
    },
    {
      id: REPLAY_VIDEO_MODEL,
      wireId: REPLAY_VIDEO_MODEL,
      kind: "video",
      label: "Recorded",
      tier: "cheap",
      capabilities: { aspects, durations: [...REPLAY_DURATIONS], frames: { first: true, last: true }, refs: { image: true, video: false, max: 10 }, maxBatch: 4 },
      price: { unit: "credits", perItem: s.creditsPerVideo, note: SIMULATED_NOTE },
    },
  ]);
  catalogCache = { key, models };
  return models;
}

interface ReplayJob {
  picks: Recording[];
  errors: string[];
  expected: number;
}
const jobs = new Map<string, ReplayJob>();

const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska" };
const mimeOf = (r: Recording): string => MIME[r.path.split(".").pop()?.toLowerCase() ?? ""] ?? (r.kind === "video" ? "video/mp4" : "image/jpeg");

/** the replay provider — ONE object for the app's life (re-registering it is a no-op) */
export const replayProvider: GenerationProvider = {
  id: REPLAY_PROVIDER_ID,
  label: "Replay (recorded takes)",
  simulated: true,
  get models() {
    return catalogNow();
  },
  pollIntervalMs: 20,
  capabilities(modelId) {
    const m = catalogNow().find((x) => x.id === modelId);
    if (!m) throw new GenApiError(`No model "${modelId}" in the replay catalog.`, { code: "BAD_RESPONSE", detail: `known: ${REPLAY_IMAGE_MODEL}, ${REPLAY_VIDEO_MODEL}` });
    return m.capabilities;
  },

  async submit(req, signal) {
    throwIfAborted(signal, "submit");
    let kit: RecordedKit;
    try {
      kit = await loadRecordedKit(settingsNow().sourcePath);
    } catch (e) {
      const ke = e instanceof KernelError ? e : null;
      throw new GenApiError(ke?.message ?? (e instanceof Error ? e.message : String(e)), { code: "NOT_CONFIGURED", detail: ke?.detail });
    }
    const ask = (typeof req.extras.replay === "object" && req.extras.replay !== null ? req.extras.replay : {}) as { item?: unknown; part?: unknown };
    const count = Math.max(1, Math.min(4, Math.round(req.count ?? 1)));
    const picks: Recording[] = [];
    const errors: string[] = [];
    const counts = usedOf(kit.root);
    for (let i = 0; i < count; i++) {
      const r = chooseRecording(kit.recordings, { kind: req.kind, prompt: req.prompt, ...(typeof ask.item === "string" ? { item: ask.item } : {}), ...(typeof ask.part === "string" ? { part: ask.part } : {}) }, counts);
      if (r) picks.push(r);
      else errors.push(`The recorded kit has no ${req.kind} to replay.`);
    }
    const jobId = newId("replay");
    jobs.set(jobId, { picks, errors, expected: count });
    return { jobId };
  },

  async poll(jobId): Promise<GenPollStatus> {
    return jobs.has(jobId) ? { state: "done" } : { state: "failed", error: `Replay has no job ${jobId}.` };
  },

  async download(jobId, signal) {
    const batch = await replayProvider.downloadAll!(jobId, signal);
    const first = batch.items[0];
    if (!first) throw new GenApiError(batch.errors[0] ?? "Replay delivered nothing.", { code: "JOB_FAILED" });
    return first.blob;
  },

  async downloadAll(jobId, signal): Promise<ProviderBatch> {
    const job = jobs.get(jobId);
    if (!job) throw new GenApiError(`Replay has no job ${jobId}.`, { code: "BAD_RESPONSE", detail: jobId });
    jobs.delete(jobId); // consumed: no job outlives its delivery
    const fs = await replayFs();
    const items: ProviderBatch["items"] = [];
    const errors = [...job.errors];
    for (const r of job.picks) {
      throwIfAborted(signal, "the replay read");
      let bytes: Uint8Array;
      try {
        bytes = await fs.readFile(r.path);
      } catch (e) {
        errors.push(`The recorded file ${r.path} could not be read (${e instanceof Error ? e.message : String(e)}).`);
        continue;
      }
      items.push({
        blob: new Blob([new Uint8Array(bytes)], { type: mimeOf(r) }),
        provider: { id: REPLAY_PROVIDER_ID, mediaId: r.mediaId },
        ...(r.width !== undefined ? { width: r.width } : {}),
        ...(r.height !== undefined ? { height: r.height } : {}),
        ...(r.kind === "video" && r.seconds !== undefined ? { durationSec: r.seconds } : {}),
      });
    }
    return { expected: job.expected, items, errors };
  },

  async cancel(jobId) {
    jobs.delete(jobId);
  },

  // a replayed job lives in memory only: after a restart there is nothing to find (and nothing was spent)
  async lookup() {
    return { found: false };
  },

  account() {
    const root = trimRoot(settingsNow().sourcePath);
    return root === "" ? null : (root.split("/").pop() ?? null);
  },
};

/** the replay provider's transport: the kit's generic one (no pixels to inspect, no poster to fetch) */
export const replayTransport = providerTransport(replayProvider);

/**
 * Register the replay provider (from activate): its settings come from `deps.settings` at every request. It is
 * registered `neverActive`, so the existing provider stays the active one. The disposer unregisters it, unless a later
 * arm took over (two hosts in one test file).
 */
export function armReplayProvider(deps: ReplayDeps): () => void {
  current = deps;
  registerGenerationProvider(replayProvider, { transport: replayTransport, neverActive: true });
  return () => {
    if (current !== deps) return;
    current = null;
    unregisterGenerationProvider(REPLAY_PROVIDER_ID);
  };
}
