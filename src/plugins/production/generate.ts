/**
 * Generation from the plan (namespace `plan`): `plan.generate` makes the takes
 * of one part for the plan's slots, through the SAME transports the canvas
 * generators use (`transportFor(plan.provider)`: the placeholder painter in
 * placeholder mode, else the plan's provider — the replay provider for a demo).
 *
 *   price      the spend gate asks first (risk "spend"): every slot's request
 *              is priced by `quoteFor(provider, model, { count, seconds, kind })`
 *              and the sum names the plan, so the plan's own approvals pay
 *              first; a simulated provider's quote says so; the placeholder
 *              engine quotes 0 (nothing is sent). The price PINS the batch
 *              (and the transport, read at the same moment): the handler sends
 *              exactly what was quoted, never a second preparation
 *   refusals   before the money question: a plan of another project
 *              (NOT_FOUND), a read-only plan (REJECTED), an unknown provider
 *              (NOT_FOUND), the stage rules of stages.ts (`canMake`: the script
 *              gate, the plan gate, a part whose `after` part no person
 *              approved — NOT_READY), a slot with work already running (BUSY —
 *              asked again in the handler's first synchronous block, where the
 *              slots are marked live, so two dispatches never both pass)
 *   the run    ONE run per call (lane gen, "Generating"); each slot is ONE
 *              request in the kit's job queue (shared with the canvas, so the
 *              provider's queue width holds) asking for `count` takes, keyed
 *              `plan:<plan>:<slot>:<part>:<run>:<first take>` (a retry is a new
 *              request); the slots are marked live for the Storyboard while
 *              their request runs (liveSlots.ts)
 *   a take     each delivered item: the bytes stored once (an image through
 *              `storePicture`, a clip through `storeGeneratedVideo` with its
 *              proven poster kept in `settings.posterKey`), a copy on disk for
 *              the workers (desktop app only), and what made it — prompt,
 *              model, settings, references used, cost, run, request key,
 *              provider; an item the provider refused is a `failed` take, and
 *              a request that failed as a whole leaves a `failed` take for
 *              every take it asked for (its error in `settings.error`)
 *   checks     the new takes go to the checks when the run ends (the body of
 *              `plan.runChecks`, `sendTakesToChecks`, with the run's OWN plan —
 *              a project switch while the run goes loses no check)
 *
 * The handler answers at once with the run id; the takes arrive as the run
 * goes (`plan.changed`). `registerGenerateCommands` also registers the
 * commands the generated takes lead to: plan.runChecks and plan.cut.
 */
import { z } from "zod";
import type { PluginContext, RunHandle } from "../../kernel/plugins/context";
import type { PriceQuote } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { PartKindSchema, partSpecOf, slotKindOf, type Mark, type PartKind, type Plan, type Slot, type Take } from "../../kernel/protocol/harness";
import type { MediaHandle } from "../../kernel/protocol/media";
import { newId } from "../../kernel/protocol/ids";
import type { Aspect } from "../../types";
import { ASPECT_RENDER, DEFAULT_DURATION, defaultImageModelId, defaultVideoModelId, quoteFor } from "../gen-kit/catalog";
import { batchVia, getEngineMode, transportFor } from "../gen-kit/engine";
import { storeGeneratedVideo } from "../gen-kit/genFeature";
import { submitJob } from "../gen-kit/jobQueue";
import type { GenerationProvider, ModelEntry } from "../gen-kit/provider";
import { getGenerationProvider, listGenerationProviders } from "../gen-kit/registry";
import { errorParts, isCancellation, type GenBatchItem, type GenBatchOutcome, type GenBatchRequest, type GenRef, type GenTransport, type GenVideoResult } from "../gen-kit/transport";
import { storePicture } from "../../media/pictures";
import { isTauri } from "../../platform/platform";
import { clearLive, liveSlotsOf, markLive } from "./liveSlots";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";
import { canMake, latestStateMark, partStateOf } from "./stages";
import { registerRunChecksCommand, sendTakesToChecks } from "./checksBridge";
import { registerCutCommand } from "./cut";

/** what a part is made as: a picture for a sheet or a frame, a clip for a video or an avatar line */
const KIND_OF_PART: Partial<Record<PartKind, "image" | "video">> = { image: "image", frame: "image", end: "image", video: "video", line: "video" };
const TIER_RANK = { cheap: 0, standard: 1, premium: 2 } as const;

/** one slot's request: what is asked of the provider and what each of its takes will record */
interface SlotRequest {
  slot: Slot;
  model: string;
  prompt: string;
  count: number;
  /** the take number of the request's first take (the slot's takes of this part so far + 1) */
  firstN: number;
  durationSec?: number;
  refs: GenRef[];
  frames?: { first?: GenRef; last?: GenRef };
  /** what each take records in refsUsed: the reference ids sent, or the start / end frame takes */
  refsUsed: string[];
  quote: PriceQuote;
}

interface Prepared {
  plan: Plan;
  part: PartKind;
  kind: "image" | "video";
  providerId: string;
  provider: GenerationProvider;
  /** the transport the requests go through, resolved at the SAME moment as the price (placeholder mode or the provider) */
  transport: GenTransport;
  /** the engine was in placeholder mode when this was priced: nothing is sent */
  placeholder: boolean;
  aspect: Aspect;
  requests: SlotRequest[];
  /** the sum the spend gate holds */
  quote: PriceQuote;
}

export interface GenerateParams {
  planId: string;
  part: PartKind;
  slotIds?: string[];
  count?: number;
}

/** the provider's default model of a kind: the active provider's generator default, else its cheapest model */
function defaultModelOf(provider: GenerationProvider, kind: "image" | "video"): string | undefined {
  if (listGenerationProviders()[0]?.id === provider.id) {
    const d = kind === "image" ? defaultImageModelId() : defaultVideoModelId();
    if (d && provider.models.some((m) => m.id === d && m.kind === kind)) return d;
  }
  return [...provider.models.filter((m) => m.kind === kind)].sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier])[0]?.id;
}

/** a slot's seconds rounded UP to the model's nearest clip length (the longest when it is longer; the shortest when unknown) */
function clipLength(entry: ModelEntry | undefined, seconds: number | undefined): number {
  const durations = [...(entry?.capabilities.durations ?? [DEFAULT_DURATION])].sort((a, b) => a - b);
  if (seconds === undefined || !(seconds > 0)) return durations[0]!;
  return durations.find((d) => d >= seconds - 1e-9) ?? durations[durations.length - 1]!;
}

/** the approved take of a part of a slot, when the latest decision-mark is an approval of a take that arrived with its bytes */
function approvedTake(takes: readonly Take[], marks: readonly Mark[], slotId: string, part: PartKind): Take | undefined {
  const m = latestStateMark(marks, slotId, part);
  if (m?.kind !== "approve" || !m.takeId) return undefined;
  const t = takes.find((x) => x.id === m.takeId);
  return t && t.status === "arrived" && t.handle ? t : undefined;
}

/** what `count` takes of a model cost (× seconds for a clip): the provider's catalog, or 0 in placeholder mode (nothing is sent) */
type PriceOf = (model: string, count: number, seconds?: number) => PriceQuote;

/** the sum of the requests' quotes: one amount (null when any is unknown), the words per (model, seconds) joined by "+", simulated when all are */
function sumOf(requests: SlotRequest[], priceOf: PriceOf, planId: string): PriceQuote {
  let amount: number | null = 0;
  const groups = new Map<string, { model: string; seconds?: number; count: number }>();
  for (const r of requests) {
    amount = amount === null || r.quote.amount === null ? null : amount + r.quote.amount;
    const key = `${r.model}|${r.durationSec ?? ""}`;
    const g = groups.get(key);
    if (g) g.count += r.count;
    else groups.set(key, { model: r.model, ...(r.durationSec !== undefined ? { seconds: r.durationSec } : {}), count: r.count });
  }
  const items = [...groups.values()].map((g) => priceOf(g.model, g.count, g.seconds).items).join(" + ");
  return { amount, unit: "credits", items, ...(requests.every((r) => r.quote.simulated === true) ? { simulated: true } : {}), planId };
}

/** a picture or clip's file extension for the disk copy */
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

/** a copy on disk the workers can read, at <appData>/production/takes/<takeId>.<ext> — the desktop app only (the one documented second copy of a take's bytes) */
async function writeDiskCopy(takeId: string, blob: Blob, kind: "image" | "video"): Promise<string | undefined> {
  if (!isTauri) return undefined;
  const [{ appDataDir, join }, fs] = await Promise.all([import("@tauri-apps/api/path"), import("@tauri-apps/plugin-fs")]);
  const dir = await join(await appDataDir(), "production", "takes");
  if (!(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
  const path = await join(dir, `${takeId.replace(/[^\w.-]+/g, "_")}.${EXT[blob.type] ?? (kind === "video" ? "mp4" : "png")}`);
  await fs.writeFile(path, new Uint8Array(await blob.arrayBuffer()));
  return path;
}

export function registerGenerateCommands(ctx: PluginContext, repo: PlanRepo): void {
  /** Everything a call needs, checked: the refusals come here, so the price refuses exactly what the handler would. */
  const prepare = async ({ planId, part, slotIds, count }: GenerateParams, projectId: string | null): Promise<Prepared> => {
    const plan = await planOf(repo, planId, projectId); // the OPEN project's plan only: another project's budget never pays
    if (plan.readOnly) throw new KernelError("REJECTED", "This plan is read-only (an imported kit): nothing is made for it.", "Start a new plan (plan.create) to make an ad; an imported kit is only shown.");
    const kind = KIND_OF_PART[part];
    if (!kind) throw new KernelError("BAD_PARAMS", `Nothing is generated for the part "${part}".`, "An extra is a file kept from a kit (an upload, a 4K copy); generate an image, frame, end, video or line.");
    const providerId = plan.provider ?? listGenerationProviders()[0]?.id;
    const provider = providerId !== undefined ? getGenerationProvider(providerId) : undefined;
    if (!providerId || !provider) {
      throw new KernelError("NOT_FOUND", providerId ? `No generation provider "${providerId}".` : "No generation provider is registered.", "The plan's provider must be a registered provider plugin (Settings → Plugins); plan.get shows the plan's provider.");
    }
    const pb = plan.playbook.frozen;
    const takes = await repo.takesOf(planId);
    const marks = await repo.marksOf(planId);
    const candidates = plan.slots.filter((s) => partSpecOf(pb, s.kind, part) !== undefined).sort((a, b) => a.order - b.order);
    const live = liveSlotsOf(planId);

    let chosen: Slot[];
    if (slotIds) {
      chosen = [];
      for (const id of [...new Set(slotIds)]) {
        const s = plan.slots.find((x) => x.id === id);
        if (!s) throw new KernelError("NOT_FOUND", `No slot "${id}" in plan "${planId}".`, "plan.get shows the plan's slots.");
        if (!partSpecOf(pb, s.kind, part)) throw new KernelError("BAD_PARAMS", `A ${s.kind} slot makes no ${part} (slot ${s.id}).`, `Its parts: ${slotKindOf(pb, s.kind)?.parts.map((p) => p.kind).join(", ") ?? "none"}.`);
        chosen.push(s);
      }
      const refused = chosen.map((s) => canMake(plan, s.id, part, takes, marks)).filter((v): v is { ok: false; reason: string } => !v.ok);
      if (refused.length > 0) throw new KernelError("NOT_READY", refused[0]!.reason, refused.length > 1 ? refused.map((r) => r.reason).join("\n") : "plan.stage shows what is waiting for a person.");
    } else {
      if (candidates.length === 0) throw new KernelError("BAD_PARAMS", `No slot of this plan makes a ${part}.`, "plan.get shows the slots and plan.playbooks the parts of each slot kind.");
      // the slots that need this part: none made yet, or sent back (a slot being made right now is in progress, not needy)
      const needy = candidates.filter((s) => {
        const st = partStateOf(plan, s, part, takes, marks, live);
        return st === "nothing" || st === "redo";
      });
      const verdicts = needy.map((s) => ({ s, v: canMake(plan, s.id, part, takes, marks) }));
      chosen = verdicts.filter((x) => x.v.ok).map((x) => x.s);
      if (chosen.length === 0) {
        const first = verdicts.find((x) => !x.v.ok)?.v as { ok: false; reason: string } | undefined;
        if (first) throw new KernelError("NOT_READY", first.reason, "plan.stage shows what is waiting for a person.");
        throw new KernelError("NOT_READY", `Nothing to make: every slot that makes a ${part} has one already.`, "Pass slotIds to make more takes of a slot, or send a take back (plan.redo).");
      }
    }
    const busy = chosen.filter((s) => live.has(s.id));
    if (busy.length > 0) throw new KernelError("BUSY", `Slot ${busy.map((s) => s.id).join(", ")} is being made right now.`, "Wait for its run to end (Processes), then ask again.");

    const aspect = pb.format.aspect as Aspect;
    if (!(aspect in ASPECT_RENDER)) throw new KernelError("BAD_PARAMS", `The playbook's format ${pb.format.aspect} is not an aspect the generators make.`, `They make: ${Object.keys(ASPECT_RENDER).join(", ")}.`);
    // the engine mode, the transport and the price are read at ONE moment: what is quoted is what is sent
    let transport: GenTransport;
    try {
      transport = transportFor(providerId);
    } catch (e) {
      throw new KernelError("NOT_CONFIGURED", e instanceof Error ? e.message : String(e), `The plan's provider "${providerId}" has no transport — is its plugin on (Settings → Plugins)?`);
    }
    const placeholder = getEngineMode() === "placeholder";
    const priceOf: PriceOf = placeholder
      ? (_model, n) => ({ amount: 0, unit: "credits", items: `${n} ${kind}${n === 1 ? "" : "s"} (placeholder engine: nothing is sent)`, simulated: true })
      : (model, n, seconds) => quoteFor(providerId, model, { count: n, kind, ...(seconds !== undefined ? { seconds } : {}) });
    const requests: SlotRequest[] = [];
    for (const slot of chosen) {
      const spec = partSpecOf(pb, slot.kind, part)!;
      const model: string | undefined = slot.models[part] ?? pb.models[part] ?? defaultModelOf(provider, kind);
      if (!model) throw new KernelError("BAD_PARAMS", `The provider "${providerId}" has no ${kind} model.`, "Choose a provider that makes this kind of media, or name a model in the slot (plan.patch).");
      const entry: ModelEntry | undefined = provider.models.find((m) => m.id === model);
      if (entry && entry.kind !== kind) throw new KernelError("BAD_PARAMS", `The model "${model}" makes ${entry.kind}s, not ${kind}s (slot ${slot.id}).`, "Name a model of the right kind in the slot (plan.patch).");
      if (entry && !entry.capabilities.aspects.includes(aspect)) throw new KernelError("BAD_PARAMS", `The model "${model}" makes no ${aspect} ${kind}s (slot ${slot.id}).`, `It makes: ${entry.capabilities.aspects.join(", ")}.`);
      const n = Math.max(1, Math.min(entry?.capabilities.maxBatch ?? 4, count ?? spec.takes));
      const durationSec = kind === "video" ? clipLength(entry, slot.seconds) : undefined;
      // a clip starts from its APPROVED start frame (and end frame) when it has one — frames mode sends no
      // ingredients, as the canvas generator does; a picture, or a clip with no frame, takes the slot's references
      const first = kind === "video" ? approvedTake(takes, marks, slot.id, "frame") : undefined;
      const last = first ? approvedTake(takes, marks, slot.id, "end") : undefined;
      const refRows = first ? [] : slot.refs.map((r) => plan.references.find((x) => x.id === r.refId)).filter((x): x is NonNullable<typeof x> => !!x?.handle);
      requests.push({
        slot,
        model,
        prompt: slot.prompts[part] ?? "",
        count: n,
        firstN: takes.filter((t) => t.slotId === slot.id && t.part === part).length + 1,
        ...(durationSec !== undefined ? { durationSec } : {}),
        refs: refRows.map((x) => ({ handle: x.handle as MediaHandle })),
        ...(first ? { frames: { first: { handle: first.handle! }, ...(last ? { last: { handle: last.handle! } } : {}) } } : {}),
        refsUsed: first ? [first.id, ...(last ? [last.id] : [])] : refRows.map((x) => x.id),
        quote: priceOf(model, n, durationSec),
      });
    }
    return { plan, part, kind, providerId, provider, transport, placeholder, aspect, requests, quote: sumOf(requests, priceOf, planId) };
  };

  /** a request's key — the provider's idempotency key: the plan, the slot, the part, the RUN and the first take. The run is
   *  in it so a retry after a failed request is a NEW request (the same key would hand the same failed job back). */
  const keyOf = (p: Prepared, r: SlotRequest, runId: string): string => `plan:${p.plan.id}:${r.slot.id}:${p.part}:${runId}:${r.firstN}`;

  /** the transport request of one slot: ONE request for `count` takes */
  const batchOf = (p: Prepared, r: SlotRequest, runId: string): GenBatchRequest => {
    const { w, h } = ASPECT_RENDER[p.aspect];
    const common = {
      prompt: r.prompt,
      model: r.model,
      aspect: p.aspect,
      width: w,
      height: h,
      seed: Date.now() % 100000,
      priority: "normal" as const,
      refs: r.refs,
      requestKey: keyOf(p, r, runId),
      extras: { replay: { item: r.slot.id, part: p.part } },
    };
    if (p.kind === "image") return { kind: "image", count: r.count, req: common };
    return { kind: "video", count: r.count, req: { ...common, subMode: r.frames ? "frames" : "ingredients", durationSec: r.durationSec ?? DEFAULT_DURATION, ...(r.frames ? { frames: r.frames } : {}) } };
  };

  /** one delivered (or refused) item as a take: its bytes stored, its disk copy written, what made it recorded */
  const takeOf = async (p: Prepared, r: SlotRequest, item: GenBatchItem, i: number, runId: string): Promise<Take> => {
    const id = newId("take");
    const n = r.firstN + i;
    const settings: Record<string, unknown> = { aspect: p.aspect, ...(r.durationSec !== undefined ? { seconds: r.durationSec } : {}), count: r.count, provider: p.providerId, ...(p.placeholder ? { engine: "placeholder" } : {}) };
    const base = {
      id,
      planId: p.plan.id,
      slotId: r.slot.id,
      part: p.part,
      n,
      kind: p.kind,
      ...(r.prompt ? { prompt: r.prompt } : {}),
      model: r.model,
      refsUsed: [...r.refsUsed],
      cost: { amount: r.quote.amount === null ? null : r.quote.amount / r.count, unit: "credits" as const, simulated: r.quote.simulated === true },
      runId,
      requestKey: keyOf(p, r, runId),
      source: p.provider.simulated === true ? ("replay" as const) : ("provider" as const),
      createdAt: Date.now(),
    };
    const failed = (error: string): Take => ({ ...base, status: "failed", settings: { ...settings, error }, provider: { id: p.providerId } });
    if (!item.ok) return failed(item.error);
    const result = item.result;
    const key = `take:${id}`;
    try {
      let width = result.width;
      let height = result.height;
      let durationSec: number | undefined;
      if (p.kind === "image") {
        await storePicture({ sourceKey: key, bytes: result.blob }); // a picture's own bytes: stored, primed, its thumbnail made
      } else {
        const video = result as GenVideoResult;
        const stored = await storeGeneratedVideo({ sourceKey: key, blob: video.blob, poster: video.poster, label: `${r.slot.id} ${p.part} t${n}` });
        if (stored.posterKey) settings.posterKey = stored.posterKey;
        width = stored.width ?? width;
        height = stored.height ?? height;
        durationSec = video.durationSec ?? r.durationSec;
      }
      let diskPath: string | undefined;
      try {
        diskPath = await writeDiskCopy(id, result.blob, p.kind);
      } catch (e) {
        ctx.log.warn(`take ${id}: the copy on disk for the checks could not be written — it will not be checked`, errorParts(e).message);
      }
      const handle: MediaHandle = { src: "blob", key };
      return {
        ...base,
        status: "arrived",
        settings,
        handle,
        ...(diskPath ? { diskPath } : {}),
        provider: result.provider ? { id: result.provider.id, mediaId: result.provider.mediaId } : { id: p.providerId },
        ...(width > 0 ? { width } : {}),
        ...(height > 0 ? { height } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
      };
    } catch (e) {
      return failed(`The delivered ${p.kind} could not be stored: ${errorParts(e).message}`);
    }
  };

  /** the run's work, after the handler answered: one queued job per slot, the takes stored as each request ends, then the checks */
  const work = async (p: Prepared, run: RunHandle): Promise<void> => {
    const made: string[] = [];
    const failures: string[] = [];
    let ended = 0;
    await Promise.all(
      p.requests.map(async (r) => {
        try {
          let outcome: GenBatchOutcome;
          let whole: string | null = null;
          try {
            outcome = await submitJob<GenBatchOutcome>({
              label: `plan ${p.part} ×${r.count} ${r.slot.id}`,
              signal: run.signal,
              ctx: { runId: run.runId, pluginId: ctx.id },
              onPhase: (phase) => {
                if (phase === "generating") run.started();
              },
              onProgress: (_pct, note) => run.progress(undefined, note ? `${r.slot.id}: ${note}` : undefined),
              run: (jctx) => batchVia(p.transport, batchOf(p, r, run.runId), { signal: jctx.signal, progress: jctx.progress, ctx: jctx.ctx }),
            });
          } catch (e) {
            if (isCancellation(e) || run.signal.aborted) return; // a cancel is calm: nothing made, nothing failed
            // the WHOLE request failed: every take it asked for is a failed take with the provider's words — the
            // Storyboard shows it, and the next request's numbering moves on (its key names its own run anyway)
            whole = errorParts(e).message;
            outcome = { items: Array.from({ length: r.count }, () => ({ ok: false as const, error: whole! })) };
          }
          const takes: Take[] = [];
          for (const [i, item] of outcome.items.entries()) takes.push(await takeOf(p, r, item, i, run.runId));
          await repo.putTakes(takes);
          if (whole !== null) failures.push(`${r.slot.id}: ${whole}`);
          for (const t of takes) {
            if (t.status === "arrived") made.push(t.id);
            else if (whole === null) failures.push(`${r.slot.id} take ${t.n}: ${String(t.settings.error)}`);
          }
        } catch (e) {
          if (!isCancellation(e) && !run.signal.aborted) failures.push(`${r.slot.id}: ${errorParts(e).message}`);
        } finally {
          clearLive(p.plan.id, [r.slot.id]);
          ended++;
          run.progress(Math.round((ended / p.requests.length) * 100), `${ended} of ${p.requests.length} slot${p.requests.length === 1 ? "" : "s"} done`);
        }
      }),
    );
    if (run.finished) return; // cancelled: what arrived before the cancel is kept, nothing more is checked
    if (made.length > 0) {
      // the run's OWN plan (read again: its slots and marks as they are now), never "the open project's": the person may
      // have switched projects while the run went (plan.runChecks would answer NOT_FOUND from there)
      try {
        const plan = (await repo.getPlan(p.plan.id)) ?? p.plan;
        const v = await sendTakesToChecks(ctx, repo, plan, made, (name, params) => ctx.commands.dispatch(name, params));
        ctx.log.debug(`plan ${p.plan.id}: ${made.length} new ${p.part} take${made.length === 1 ? "" : "s"}, ${v.queued} check verdict${v.queued === 1 ? "" : "s"} queued${v.note ? ` — ${v.note}` : ""}`);
      } catch (e) {
        ctx.log.warn(`the new takes of plan ${p.plan.id} could not be sent to the checks: ${errorParts(e).message}`);
      }
    }
    if (made.length === 0 && failures.length > 0) {
      run.fail(new KernelError("JOB_FAILED", `Nothing was made: ${failures[0]}`, failures.join("\n")));
      return;
    }
    if (failures.length > 0) ctx.log.warn(`plan ${p.plan.id}: ${failures.length} ${p.part} take${failures.length === 1 ? "" : "s"} could not be made`, failures.join("\n"));
    run.done();
  };

  /** the batch each dispatch's price prepared, keyed by its params object (the bus hands the SAME object to the price and the handler) */
  const quoted = new WeakMap<object, Prepared>();

  const QuoteSchema = z.object({
    amount: z.number().nullable().describe("credits; null = the price is not known"),
    unit: z.literal("credits"),
    items: z.string().describe("what is bought, in words"),
    simulated: z.boolean().optional().describe("true = nothing is really spent (a replay, the placeholder engine)"),
    planId: z.string().optional().describe("the plan whose approvals pay first"),
  });

  ctx.commands.register(
    {
      name: "plan.generate",
      title: "Make takes for the plan",
      description:
        "Make takes of ONE part (frame, video, image, end or line) for the plan's slots through the plan's provider: one request per slot asking for count takes (default the playbook's), each take stored with its prompt, model, settings, references used, cost and run, then checked (plan.runChecks). Without slotIds it makes the slots that have no take of that part yet or were sent back. A video starts from its slot's approved start frame. It spends: the price is every request's model × count (× seconds) from the provider's catalog, and it runs only inside an amount a person approved (spend.list) — otherwise NEEDS_APPROVAL with the quote. Refused (NOT_READY) until a person confirmed the script and passed the plan gate, and for a part whose earlier part (a video's start frame) no person approved. Answers at once with the run id; the takes arrive as the run goes (plan.changed, plan.get).",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        part: PartKindSchema.describe("which part to make: frame (start frame), end, video, image (a sheet) or line"),
        slotIds: z.array(z.string().min(1)).min(1).optional().describe("only these slots (plan.get lists them); default every slot whose part has no take yet or was sent back"),
        count: z.number().int().min(1).max(4).optional().describe("takes per slot, in ONE request; default the playbook's takes for the part"),
      }),
      result: z.object({
        runId: z.string().describe("the run that makes the takes (Processes shows it)"),
        slots: z.number().int().describe("how many slots get a request"),
        slotIds: z.array(z.string()).describe("those slots, in plan order"),
        quote: QuoteSchema.describe("what the run costs, as the spend gate priced it"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "spend",
      // the spend gate's price pins the batch: the handler sends exactly what was quoted (a re-price after a person's
      // yes pins the newer one) — never a second prepare() whose slots may have grown in between
      price: async (params, pctx) => {
        const p = await prepare(params, openProjectOf(ctx, { ctx: { ...(pctx.projectId ? { projectId: pctx.projectId } : {}) } }));
        quoted.set(params, p);
        return p.quote;
      },
    },
    (params) => {
      const p = quoted.get(params);
      quoted.delete(params);
      if (!p) throw new KernelError("INTERNAL", "plan.generate ran without the price the spend gate made: nothing was sent.", "Dispatch it again; the bus prices every paid command before it runs.");
      const slotIds = p.requests.map((r) => r.slot.id);
      // ONE synchronous block, before anything awaits: the live slots read again and these marked live — two dispatches
      // for the same slots can both pass the price, but only the first gets past here (NFR-SAFE-02)
      const live = liveSlotsOf(p.plan.id);
      const busy = slotIds.filter((id) => live.has(id));
      if (busy.length > 0) throw new KernelError("BUSY", `Slot ${busy.join(", ")} is being made right now.`, "Wait for its run to end (Processes), then ask again.");
      markLive(p.plan.id, slotIds);
      const total = p.requests.reduce((n, r) => n + r.count, 0);
      let run: RunHandle;
      try {
        run = ctx.runs.start("plan.generate", `Make ${total} ${p.part}${total === 1 ? "" : "s"} · ${p.plan.title}`, { lane: "gen", verb: "Generating" });
      } catch (e) {
        clearLive(p.plan.id, slotIds);
        throw e;
      }
      void work(p, run)
        .catch((e: unknown) => run.fail(e))
        .finally(() => clearLive(p.plan.id, slotIds));
      return { runId: run.runId, slots: p.requests.length, slotIds, quote: p.quote };
    },
  );

  registerRunChecksCommand(ctx, repo);
  registerCutCommand(ctx, repo);
}
