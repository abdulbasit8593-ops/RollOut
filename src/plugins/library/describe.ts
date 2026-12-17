/**
 * Describing clips (FR-LIB-03) and finding them again (FR-LIB-04): the
 * commands `library.describeQueue`, `describe`, `search`, `countUse` and
 * `uses`. The description belongs to the FILE (its fingerprint `hash`): the
 * item id derives from the hash, so a moved file keeps it and the same file
 * is never described twice. A person's description is never overwritten by
 * an agent or a plan. The queue makes the pictures an agent needs to look
 * at — a frame sheet per clip, the clip's words when it has sound — as ONE
 * tracked run per call on the Python worker's lane.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { isTauri } from "../../platform/platform";
import * as pythonJobs from "../../worker/pythonJobs";
import { getWorkerClient } from "../../worker/wiring";
import { ClipDescriptionSchema, type ClipDescription, type ClipUse, type LibraryItem } from "./types";
import { useLibrary } from "./libraryStore";
import { itemView, requireItem } from "./commands";
import { searchItems } from "./search";

/** clips longer than this are offered shot-by-shot parts */
export const LONG_CLIP_SEC = 12;
const SHEET_COUNT = 12;
const WORDS_CAP = 400;
const WORKER_LANE = "worker:python-worker";
/** the gateway cuts a tool at 25 s: the queue starts no new clip after this long, and answers with what is ready */
export const DESCRIBE_BUDGET_MS = 15_000;
/** prepared material by file fingerprint, kept for the session: a call the gateway cut leaves its finished clips for the next call */
const prepared = new Map<string, PreparedClip>();
export function clearDescribeCache(): void {
  prepared.clear();
}

export interface PreparedClip {
  itemId: string;
  name: string;
  mediaKind: "video" | "image" | "audio";
  durationSec?: number;
  path: string | null;
  /** the JPEG frame sheet (a still image is its own picture) */
  sheetPath?: string;
  /** what the clip says (only a clip with sound; capped) */
  words?: string;
  /** a long clip's shots as In / Out windows to describe one by one */
  suggestedParts: { inSec: number; outSec: number }[];
  /** why something is missing, in plain words */
  problem?: string;
}

/** What the queue needs from the world — injected so a test runs without a worker. */
export interface DescribeDeps {
  sheetDir(): Promise<string | null>;
  /** the clock the budget reads (default Date.now) */
  now?(): number;
  /** true when a sheet file is already on disk (it is not made again) */
  sheetExists?(path: string): Promise<boolean>;
  frameSheet(path: string, out: string, signal: AbortSignal): Promise<void>;
  hasSound(path: string, signal: AbortSignal): Promise<boolean>;
  transcribe(path: string, signal: AbortSignal): Promise<string>;
  /** absent until the worker has the `shots` kind */
  detectShots?(path: string, signal: AbortSignal): Promise<{ inSec: number; outSec: number }[]>;
}

export const realDeps: DescribeDeps = {
  async sheetDir() {
    if (!isTauri) return null;
    const [{ appDataDir, join }, fs] = await Promise.all([import("@tauri-apps/api/path"), import("@tauri-apps/plugin-fs")]);
    const dir = await join(await appDataDir(), "library", "sheets");
    if (!(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
    return dir;
  },
  async sheetExists(path) {
    const fs = await import("@tauri-apps/plugin-fs");
    return fs.exists(path);
  },
  async frameSheet(path, out, signal) {
    await pythonJobs.frameSheet({ path, out, count: SHEET_COUNT }, { signal });
  },
  async hasSound(path, signal) {
    const client = getWorkerClient();
    if (!client) return false;
    const r = await client.request<{ hasAudio?: boolean }>("peaks", { path, buckets: 16 }, { timeoutMs: 60_000, signal });
    return r?.hasAudio === true;
  },
  async transcribe(path, signal) {
    const t = await pythonJobs.transcribeFile({ path }, { signal });
    return t.words.slice(0, WORDS_CAP).map((w) => w.text).join(" ").trim();
  },
  // written against the S5 signature; used only when the export exists at runtime
  detectShots: (path, signal) => {
    const fn = (pythonJobs as unknown as { detectShots?: (p: string, o?: { signal?: AbortSignal }) => Promise<{ shots: { start: number; end: number }[] }> }).detectShots;
    if (!fn) return Promise.resolve([]);
    return fn(path, { signal }).then((r) => r.shots.map((s) => ({ inSec: s.start, outSec: s.end })));
  },
};

/** the items nobody described, oldest first — files that are really there; a described item never comes back */
export function undescribed(items: readonly LibraryItem[]): LibraryItem[] {
  return items.filter((i) => !i.desc && !i.missing).sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id));
}

const safeName = (id: string) => id.replace(/[^\w.-]+/g, "_");

/** Make what looking at one clip needs. Never throws for a clip's own trouble — it says `problem`. */
export async function prepareClip(item: LibraryItem, path: string | null, dir: string | null, deps: DescribeDeps, signal: AbortSignal): Promise<PreparedClip> {
  const kind = item.mediaKind ?? "video";
  const out: PreparedClip = { itemId: item.id, name: item.name, mediaKind: kind, ...(item.durationSec !== undefined ? { durationSec: item.durationSec } : {}), path, suggestedParts: [] };
  if (!path) return { ...out, problem: "The file is not on disk (its bytes live inside the app), so there is no sheet to make." };
  try {
    if (kind === "image") return { ...out, sheetPath: path };
    if (kind === "video") {
      if (!dir) out.problem = "Sheets are made by the desktop app only.";
      else {
        const sheet = `${dir}/${safeName(item.id)}.jpg`;
        if (!(await deps.sheetExists?.(sheet).catch(() => false))) await deps.frameSheet(path, sheet, signal);
        out.sheetPath = sheet;
      }
    }
    if (await deps.hasSound(path, signal)) {
      const words = await deps.transcribe(path, signal);
      if (words) out.words = words;
    }
    if (kind === "video" && (item.durationSec ?? 0) > LONG_CLIP_SEC && deps.detectShots) out.suggestedParts = await deps.detectShots(path, signal);
  } catch (e) {
    if (signal.aborted) throw e;
    out.problem = e instanceof KernelError ? e.message : e instanceof Error ? e.message : String(e);
  }
  return out;
}

/** who is writing: a person at the app, an agent, or a plan's own code */
export function describerOf(source: string): ClipDescription["describedBy"] {
  return source === "ui" || source === "keyboard" ? "person" : source === "agent" ? "agent" : "plan";
}

const page = <T,>(all: T[], offset: number, limit: number) => {
  const items = all.slice(offset, offset + limit);
  const end = Math.min(offset, all.length) + items.length;
  return { items, total: all.length, returned: items.length, offset, next: end < all.length ? { offset: end, limit } : null };
};
const PageNext = z.object({ offset: z.number(), limit: z.number() }).nullable().describe("pass these to get the rest; null = nothing left");

export function registerDescribeCommands(ctx: PluginContext, deps: DescribeDeps = realDeps): void {
  const all = () => Object.values(useLibrary.getState().items);

  ctx.commands.register(
    {
      name: "describeQueue",
      title: "Prepare undescribed clips",
      description: "The Library clips nobody has described yet, oldest first, each with a frame sheet picture (a JPEG path to look at), the clip's words when it has sound, and for a clip over 12 seconds its shots as suggestedParts. One tracked run per call (Processes shows 'Preparing N clips'). It starts no new clip after 15 seconds and answers with the clips ready (total says how many still have no description: call again; finished clips are kept for the session). Describe each with library.describe.",
      params: z.object({ limit: z.number().int().min(1).max(20).default(5).describe("at most this many clips; the call stops starting new clips after 15 seconds, so call again when returned is less than the clips waiting") }),
      result: z.object({ items: z.array(z.object({ itemId: z.string(), name: z.string(), mediaKind: z.enum(["video", "image", "audio"]), durationSec: z.number().optional(), path: z.string().nullable(), sheetPath: z.string().optional(), words: z.string().optional(), suggestedParts: z.array(z.object({ inSec: z.number(), outSec: z.number() })), problem: z.string().optional() })), total: z.number().describe("clips with no description"), returned: z.number(), runId: z.string().optional() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change", // it writes sheet pictures under the app's data folder
    },
    async ({ limit }) => {
      await useLibrary.getState().init();
      const st = useLibrary.getState();
      const queue = undescribed(all());
      const batch = queue.slice(0, limit);
      if (batch.length === 0) return { items: [], total: 0, returned: 0 };
      const began = (deps.now ?? Date.now)();
      const run = ctx.runs.start("library.describe", `Preparing ${batch.length} clip${batch.length === 1 ? "" : "s"}`, { lane: WORKER_LANE, verb: "Preparing" });
      try {
        run.started();
        const dir = await deps.sheetDir().catch(() => null);
        const items: PreparedClip[] = [];
        for (let i = 0; i < batch.length; i++) {
          const hit = prepared.get(batch[i].hash);
          if (hit) {
            items.push(hit);
            continue;
          }
          if (items.length > 0 && (deps.now ?? Date.now)() - began >= DESCRIBE_BUDGET_MS) break;
          run.progress(Math.round((i / batch.length) * 100), `${i + 1} of ${batch.length} · ${batch[i].name}`);
          const made = await prepareClip(batch[i], itemView(batch[i], st.roots).path, dir, deps, run.signal);
          if (!made.problem) prepared.set(batch[i].hash, made);
          items.push(made);
        }
        run.done();
        return { items, total: queue.length, returned: items.length, runId: run.runId };
      } catch (e) {
        run.fail(e);
        throw e;
      }
    },
  );

  ctx.commands.register(
    {
      name: "describe",
      title: "Describe a Library clip",
      description: "Write the fixed-field description of ONE Library clip: what it shows, who, the product, the action, the place, the quality 1-5, what it is good for, warnings, and (for a long clip) its parts. It belongs to the file, so it follows the file wherever it moves. An agent's description never replaces a person's.",
      params: z.object({ itemId: z.string().describe("library item id (br_…)"), desc: ClipDescriptionSchema.omit({ describedBy: true, describedAt: true }).describe("the description; who wrote it and when are filled in for you") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change",
    },
    async ({ itemId, desc }, cctx) => {
      const item = await requireItem(itemId);
      const by = describerOf(cctx.source);
      if (by !== "person" && item.desc?.describedBy === "person") {
        throw new KernelError("REJECTED", "A person described this clip.", "Leave it as it is; only a person changes a description a person wrote.");
      }
      prepared.delete(item.hash);
      useLibrary.getState().updateItem(item.id, { desc: { ...desc, describedBy: by, describedAt: Date.now() } });
    },
  );

  ctx.commands.register(
    {
      name: "search",
      title: "Search the Library by what clips show",
      description: "Find Library clips by their described fields (best first, as a page). Every word must be found in the name, the description or a described field (shows, who, product, action, place, goodFor, warnings, parts). Filters: kind, brand, product, minimum quality. Search before generating a b-roll.",
      params: z.object({
        words: z.string().optional().describe("words to find; all of them must match"),
        kind: z.enum(["video", "image", "audio"]).optional().describe("only this kind"),
        brand: z.string().optional().describe("only clips described for this brand"),
        product: z.string().optional().describe("only clips whose described product contains this"),
        minQuality: z.number().int().min(1).max(5).optional().describe("at least this quality (undescribed clips have none)"),
        offset: z.number().int().min(0).default(0).describe("skip this many (paging)"),
        limit: z.number().int().min(1).max(200).default(20).describe("at most this many"),
      }),
      result: z.object({ items: z.array(z.object({ itemId: z.string(), name: z.string(), score: z.number(), desc: ClipDescriptionSchema.optional(), durationSec: z.number().optional(), uses: z.number().describe("how many times a plan used this clip") })), total: z.number(), returned: z.number(), offset: z.number(), next: PageNext }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ words, kind, brand, product, minQuality, offset, limit }) => {
      await useLibrary.getState().init();
      const hits = searchItems(all().filter((i) => !i.missing), { words, kind, brand, product, minQuality });
      const p = page(hits, offset, limit);
      return { ...p, items: p.items.map(({ item, score }) => ({ itemId: item.id, name: item.name, score, ...(item.desc ? { desc: item.desc } : {}), ...(item.durationSec !== undefined ? { durationSec: item.durationSec } : {}), uses: item.uses?.length ?? 0 })) };
    },
  );

  ctx.commands.register(
    {
      name: "countUse",
      title: "Count a use of a Library clip",
      description: "Record that a plan's slot uses this clip. Counting the same plan and slot twice counts once. When the brand has 'no repeat' on (knowledge.brand), a second use of the same file for the same brand in another slot is REJECTED.",
      params: z.object({ itemId: z.string().describe("library item id (br_…)"), planId: z.string().describe("the plan that uses it"), slotId: z.string().describe("the slot that uses it"), brand: z.string().optional().describe("the brand the plan is for") }),
      result: z.object({ uses: z.number().describe("how many uses the clip has now") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change",
    },
    async ({ itemId, planId, slotId, brand }) => {
      const item = await requireItem(itemId);
      const uses = item.uses ?? [];
      if (uses.some((u) => u.planId === planId && u.slotId === slotId)) return { uses: uses.length };
      if (brand) {
        const clash = uses.find((u) => u.brand === brand);
        if (clash && (await brandRepeatsNotAllowed(ctx, brand))) {
          throw new KernelError("REJECTED", `Already used for this brand in ${clash.planId} ${clash.slotId}.`, "Pick another clip, or turn 'no repeat' off for the brand (knowledge.setBrand).");
        }
      }
      const next: ClipUse[] = [...uses, { planId, slotId, ...(brand ? { brand } : {}), at: Date.now() }];
      useLibrary.getState().updateItem(item.id, { uses: next });
      return { uses: next.length };
    },
  );

  ctx.commands.register(
    {
      name: "uses",
      title: "Read a Library clip's uses",
      description: "Every plan slot that has used this Library clip, oldest first.",
      params: z.object({ itemId: z.string().describe("library item id (br_…)") }),
      result: z.object({ uses: z.array(z.object({ planId: z.string(), slotId: z.string(), brand: z.string().optional(), at: z.number() })), total: z.number() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async ({ itemId }) => {
      const item = await requireItem(itemId);
      return { uses: item.uses ?? [], total: item.uses?.length ?? 0 };
    },
  );
}

/** the brand's `edit.noRepeat` through the knowledge plugin; no plugin, no brand or no answer = no rule */
async function brandRepeatsNotAllowed(ctx: PluginContext, brand: string): Promise<boolean> {
  if (!ctx.commands.has("knowledge.brand")) return false;
  try {
    const r = await ctx.commands.dispatch("knowledge.brand", { name: brand });
    if (!r.ok) return false; // UNKNOWN_COMMAND / NOT_FOUND = no brand rule
    return (r.value as { edit?: { noRepeat?: boolean } } | undefined)?.edit?.noRepeat === true;
  } catch {
    return false;
  }
}
