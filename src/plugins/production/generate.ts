/**
 * Generation from the plan (namespace `plan`): `plan.generate` makes the takes
 * of one part for the plan's slots, through the SAME transports the canvas
 * generators use (`transportFor(plan.provider)`: the placeholder painter in
 * placeholder mode, else the plan's provider — the replay provider for a demo).
 * `plan.repair` (repair.ts) goes through the SAME maker: one door for paid work.
 *
 *   price      the spend gate asks first (risk "spend"): every slot's request
 *              is priced by `quoteFor(provider, model, { count, seconds, kind })`
 *              and the sum names the plan, so the plan's own approvals pay
 *              first; the unit is the model's (credits or usd — slots priced in
 *              two units are refused); a simulated provider's quote says so;
 *              the placeholder engine quotes 0 (nothing is sent). The price
 *              PINS the batch (and the transport, read at the same moment): the
 *              handler sends exactly what was quoted, never a second preparation
 *   refusals   before the money question: a plan of another project
 *              (NOT_FOUND), a read-only plan (REJECTED), an unknown provider
 *              (NOT_FOUND), the stage rules of stages.ts (`canMake`: the script
 *              gate, the plan gate, a part whose `after` part no person
 *              approved — NOT_READY), a part that waits for a person after an
 *              agent's repairs (stages.ts `waitsForPerson`) or whose last paid
 *              request is in doubt (requestKeys.ts — NOT_READY, agents only;
 *              plan.generate without slotIds leaves such slots), a slot another agent
 *              claimed (BUSY, claims.ts), a slot with work already running (BUSY —
 *              asked again in the handler's first synchronous block, where the
 *              slots are marked live, so two dispatches never both pass), a
 *              provider signed in to another brand's account (REJECTED,
 *              accounts.ts)
 *   the run    ONE run per call (lane gen, "Generating"); each slot is ONE
 *              request in the kit's job queue (shared with the canvas, so the
 *              provider's queue width holds) asking for `count` takes, keyed
 *              `plan:<plan>:<slot>:<part>:<run>:<first take>` (a retry is a new
 *              request) and naming its plan (`planId`, so the ledger's intent
 *              line carries it); the slots are marked live for the Storyboard
 *              while their request runs (liveSlots.ts)
 *   a take     `takeOf` — each delivered item: the bytes stored once (an image
 *              through `storePicture`, a clip through `storeGeneratedVideo` with
 *              its proven poster kept in `settings.posterKey`), a copy on disk
 *              for the workers (desktop app only), and what made it — prompt,
 *              model, settings, references used, cost, run, request key,
 *              provider, who asked (`madeBy`) and, for a repair, which take it
 *              repairs; an item the provider refused is a `failed` take, and a
 *              request that failed as a whole leaves a `failed` take for every
 *              take it asked for (its error in `settings.error`). resume.ts
 *              writes a recovered request's takes through the same `takeOf`.
 *   checks     the new takes go to the checks when the run ends (the body of
 *              `plan.runChecks`, `sendTakesToChecks`, with the run's OWN plan —
 *              a project switch while the run goes loses no check)
 *
 * The handler answers at once with the run id; the takes arrive as the run
 * goes (`plan.changed`). `registerGenerateCommands` also registers the
 * commands the generated takes lead to: plan.runChecks and plan.cut, and
 * returns the maker plan.repair registers with.
 */
import { z } from "zod";
import type { CommandCtx } from "../../kernel/commands/bus";
import type { PluginContext, RunHandle } from "../../kernel/plugins/context";
import type { AgentCall } from "../../kernel/protocol/agentRoles";
import { PRICE_UNITS, type CommandSource, type CommandSpec, type PriceQuote, type PriceUnit } from "../../kernel/protocol/commands";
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
import { accountGuard } from "./accounts";
import { checkClaims, claimedByOthers } from "./claims";
import { clearLive, liveSlotsOf, markLive } from "./liveSlots";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";
import { inDoubtError, planKey, slotsInDoubt } from "./requestKeys";
import { canMake, latestStateMark, partStateOf, waitsForPerson } from "./stages";
import { registerRunChecksCommand, sendTakesToChecks } from "./checksBridge";
import { registerCutCommand } from "./cut";

/** what a part is made as: a picture for a sheet or a frame, a clip for a video or an avatar line */
export const KIND_OF_PART: Partial<Record<PartKind, "image" | "video">> = { image: "image", frame: "image", end: "image", video: "video", line: "video" };
const TIER_RANK = { cheap: 0, standard: 1, premium: 2 } as const;

const isPerson = (source: CommandSource): boolean => source === "ui" || source === "keyboard";

/** who asks for paid work: the command's source and, for an agent, its session and role */
export interface Caller {
  source: CommandSource;
  agent?: AgentCall;
}

/** one slot's request: what is asked of the provider and what each of its takes will record */
export interface SlotRequest {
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

/** what `count` takes of a model cost (× seconds for a clip): the provider's catalog, or 0 in placeholder mode (nothing is sent) */
type PriceOf = (model: string, count: number, seconds?: number) => PriceQuote;

/** everything a paid plan command reads before it chooses its slots: the plan, the provider, the transport and the price rule */
export interface Basis {
  plan: Plan;
  part: PartKind;
  kind: "image" | "video";
  providerId: string;
  provider: GenerationProvider;
  /** the transport the requests go through, resolved at the SAME moment as the price rule (placeholder mode or the provider) */
  transport: GenTransport;
  /** the engine was in placeholder mode when this was priced: nothing is sent */
  placeholder: boolean;
  aspect: Aspect;
  priceOf: PriceOf;
  takes: Take[];
  marks: Mark[];
}

export interface Prepared extends Basis {
  requests: SlotRequest[];
  /** the sum the spend gate holds */
  quote: PriceQuote;
  /** what the answer says beside the run (the provider's account could not be checked …) */
  warnings: string[];
  /** set for plan.repair: the take repaired and which repair of the part this is */
  repair?: { of: string; try: number };
}

/** what one request changes for this request only (plan.repair): the plan's slot is never edited */
export interface RequestOverrides {
  prompt?: string;
  model?: string;
  refIds?: string[];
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

/** the sum of the requests' quotes: one amount (null when any is unknown) in ONE unit, the words per (model, seconds) joined by "+", simulated when all are */
function sumOf(requests: SlotRequest[], priceOf: PriceOf, planId: string): PriceQuote {
  const units = [...new Set(requests.map((r) => r.quote.unit))];
  if (units.length > 1) {
    throw new KernelError("BAD_PARAMS", `These slots are priced in different units (${units.join(" and ")}).`, "Make the slots of each unit in their own call (slotIds), so each sum is in one unit.");
  }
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
  return { amount, unit: units[0] ?? "credits", items, ...(requests.every((r) => r.quote.simulated === true) ? { simulated: true } : {}), planId };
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

/** what every take of one request records (the take writer's input) */
export interface TakeSpec {
  planId: string;
  slotId: string;
  part: PartKind;
  kind: "image" | "video";
  /** the number of the request's first take */
  firstN: number;
  /** how many takes the request asked for (each take's cost is its share) */
  count: number;
  prompt?: string;
  model: string;
  refsUsed: string[];
  /** the request's whole quote */
  quote: { amount: number | null; unit: PriceUnit; simulated?: boolean };
  runId: string;
  requestKey: string;
  providerId: string;
  /** the provider makes nothing real (a replay): the take's source is "replay" */
  simulatedProvider: boolean;
  /** made by the placeholder engine */
  placeholder: boolean;
  aspect: Aspect;
  durationSec?: number;
  madeBy?: Take["madeBy"];
  repair?: Take["repair"];
}

/**
 * THE take writer: one delivered (or refused) item of a request as a take — its bytes stored once, its disk copy
 * written (desktop app), what made it recorded. A refused item, or bytes that could not be stored, is a `failed` take
 * carrying the words. The caller stores the takes (`repo.putTakes`).
 */
export async function takeOf(s: TakeSpec, item: GenBatchItem, i: number, warn: (text: string, detail?: string) => void): Promise<Take> {
  const id = newId("take");
  const n = s.firstN + i;
  const settings: Record<string, unknown> = { aspect: s.aspect, ...(s.durationSec !== undefined ? { seconds: s.durationSec } : {}), count: s.count, provider: s.providerId, ...(s.placeholder ? { engine: "placeholder" } : {}) };
  const base = {
    id,
    planId: s.planId,
    slotId: s.slotId,
    part: s.part,
    n,
    kind: s.kind,
    ...(s.prompt ? { prompt: s.prompt } : {}),
    model: s.model,
    refsUsed: [...s.refsUsed],
    cost: { amount: s.quote.amount === null ? null : s.quote.amount / Math.max(1, s.count), unit: s.quote.unit, simulated: s.quote.simulated === true },
    runId: s.runId,
    requestKey: s.requestKey,
    source: s.simulatedProvider ? ("replay" as const) : ("provider" as const),
    createdAt: Date.now(),
    ...(s.madeBy ? { madeBy: structuredClone(s.madeBy) } : {}),
    ...(s.repair ? { repair: { ...s.repair } } : {}),
  };
  const failed = (error: string): Take => ({ ...base, status: "failed", settings: { ...settings, error }, provider: { id: s.providerId } });
  if (!item.ok) return failed(item.error);
  const result = item.result;
  const key = `take:${id}`;
  try {
    let width = result.width;
    let height = result.height;
    let durationSec: number | undefined;
    if (s.kind === "image") {
      await storePicture({ sourceKey: key, bytes: result.blob }); // a picture's own bytes: stored, primed, its thumbnail made
    } else {
      const video = result as GenVideoResult;
      const stored = await storeGeneratedVideo({ sourceKey: key, blob: video.blob, poster: video.poster, label: `${s.slotId} ${s.part} t${n}` });
      if (stored.posterKey) settings.posterKey = stored.posterKey;
      width = stored.width ?? width;
      height = stored.height ?? height;
      durationSec = video.durationSec ?? s.durationSec;
    }
    let diskPath: string | undefined;
    try {
      diskPath = await writeDiskCopy(id, result.blob, s.kind);
    } catch (e) {
      warn(`take ${id}: the copy on disk for the checks could not be written — it will not be checked`, errorParts(e).message);
    }
    const handle: MediaHandle = { src: "blob", key };
    return {
      ...base,
      status: "arrived",
      settings,
      handle,
      ...(diskPath ? { diskPath } : {}),
      provider: result.provider ? { id: result.provider.id, mediaId: result.provider.mediaId } : { id: s.providerId },
      ...(width > 0 ? { width } : {}),
      ...(height > 0 ? { height } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    };
  } catch (e) {
    return failed(`The delivered ${s.kind} could not be stored: ${errorParts(e).message}`);
  }
}

/** how a paid plan command runs once priced: the run's name and title, and its answer */
export interface PaidRun<R> {
  runName: string;
  title(p: Prepared): string;
  answer(p: Prepared, runId: string): R;
  /** after one slot's takes are stored (in the run, never in the price): what the command does with them (plan.repair flags a slot) */
  stored?(p: Prepared, takes: readonly Take[], madeBy: Take["madeBy"]): void;
}

/** The one door for paid plan work: shared by plan.generate and plan.repair. */
export interface PlanMaker {
  /** the plan's refusals that come before any slot (read-only, the part, the provider, the format, the transport) and its takes and marks */
  basis(plan: Plan, part: PartKind): Promise<Basis>;
  /** one slot's request (count capped by the model's batch); `over` changes the prompt, model or references for this request only */
  request(b: Basis, slot: Slot, count: number | undefined, over?: RequestOverrides): SlotRequest;
  /** the sum, the account check (the warnings it answers) — the last step of every price */
  finish(b: Basis, requests: SlotRequest[], extra?: { repair?: Prepared["repair"] }): Promise<Prepared>;
  /** registers a paid command whose price is `prepare` and whose handler starts ONE run of the pinned batch */
  registerPaid<P extends object, R>(spec: Omit<CommandSpec<P, R>, "price" | "risk">, prepare: (params: P, caller: Caller, projectId: string | null) => Promise<Prepared>, run: PaidRun<R>): void;
}

export function registerGenerateCommands(ctx: PluginContext, repo: PlanRepo): PlanMaker {
  const basis = async (plan: Plan, part: PartKind): Promise<Basis> => {
    if (plan.readOnly) throw new KernelError("REJECTED", "This plan is read-only (an imported kit): nothing is made for it.", "Start a new plan (plan.create) to make an ad; an imported kit is only shown.");
    const kind = KIND_OF_PART[part];
    if (!kind) throw new KernelError("BAD_PARAMS", `Nothing is generated for the part "${part}".`, "An extra is a file kept from a kit (an upload, a 4K copy); generate an image, frame, end, video or line.");
    const providerId = plan.provider ?? listGenerationProviders()[0]?.id;
    const provider = providerId !== undefined ? getGenerationProvider(providerId) : undefined;
    if (!providerId || !provider) {
      throw new KernelError("NOT_FOUND", providerId ? `No generation provider "${providerId}".` : "No generation provider is registered.", "The plan's provider must be a registered provider plugin (Settings → Plugins); plan.get shows the plan's provider.");
    }
    const pb = plan.playbook.frozen;
    const takes = await repo.takesOf(plan.id);
    const marks = await repo.marksOf(plan.id);
    const aspect = pb.format.aspect as Aspect;
    if (!(aspect in ASPECT_RENDER)) throw new KernelError("BAD_PARAMS", `The playbook's format ${pb.format.aspect} is not an aspect the generators make.`, `They make: ${Object.keys(ASPECT_RENDER).join(", ")}.`);
    // the engine mode, the transport and the price rule are read at ONE moment: what is quoted is what is sent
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
    return { plan, part, kind, providerId, provider, transport, placeholder, aspect, priceOf, takes, marks };
  };

  const request = (b: Basis, slot: Slot, count: number | undefined, over: RequestOverrides = {}): SlotRequest => {
    const { plan, part, kind, provider, providerId, aspect, takes, marks } = b;
    const pb = plan.playbook.frozen;
    const spec = partSpecOf(pb, slot.kind, part)!;
    const model: string | undefined = over.model ?? slot.models[part] ?? pb.models[part] ?? defaultModelOf(provider, kind);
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
    let refRows: Plan["references"];
    if (over.refIds) {
      if (first) throw new KernelError("BAD_PARAMS", `Slot ${slot.id}'s clip starts from its approved start frame, so it sends no references.`, "Leave refIds out, or change the prompt or the model instead.");
      refRows = over.refIds.map((id) => {
        const r = plan.references.find((x) => x.id === id);
        if (!r) throw new KernelError("NOT_FOUND", `No reference "${id}" in plan "${plan.id}".`, "plan.get shows the plan's references.");
        if (!r.handle) throw new KernelError("BAD_PARAMS", `The reference "${id}" has no picture to send.`, "Name a reference that has one (plan.get shows them).");
        return r;
      });
    } else {
      refRows = first ? [] : slot.refs.map((r) => plan.references.find((x) => x.id === r.refId)).filter((x): x is NonNullable<typeof x> => !!x?.handle);
    }
    return {
      slot,
      model,
      prompt: over.prompt ?? slot.prompts[part] ?? "",
      count: n,
      firstN: takes.filter((t) => t.slotId === slot.id && t.part === part).length + 1,
      ...(durationSec !== undefined ? { durationSec } : {}),
      refs: refRows.map((x) => ({ handle: x.handle as MediaHandle })),
      ...(first ? { frames: { first: { handle: first.handle! }, ...(last ? { last: { handle: last.handle! } } : {}) } } : {}),
      refsUsed: first ? [first.id, ...(last ? [last.id] : [])] : refRows.map((x) => x.id),
      quote: b.priceOf(model, n, durationSec),
    };
  };

  const finish = async (b: Basis, requests: SlotRequest[], extra: { repair?: Prepared["repair"] } = {}): Promise<Prepared> => {
    const quote = sumOf(requests, b.priceOf, b.plan.id);
    // the brand's account, before anything is held (nothing is sent in placeholder mode: no account is used)
    const warnings = b.placeholder ? [] : await accountGuard(ctx, b.plan, b.provider);
    return { ...b, requests, quote, warnings, ...(extra.repair ? { repair: extra.repair } : {}) };
  };

  /** a request's key — the provider's idempotency key: the plan, the slot, the part, the RUN and the first take. The run is
   *  in it so a retry after a failed request is a NEW request (the same key would hand the same failed job back). */
  const keyOf = (p: Prepared, r: SlotRequest, runId: string): string => planKey(p.plan.id, r.slot.id, p.part, runId, r.firstN);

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

  const specOf = (p: Prepared, r: SlotRequest, runId: string, madeBy: Take["madeBy"]): TakeSpec => ({
    planId: p.plan.id,
    slotId: r.slot.id,
    part: p.part,
    kind: p.kind,
    firstN: r.firstN,
    count: r.count,
    ...(r.prompt ? { prompt: r.prompt } : {}),
    model: r.model,
    refsUsed: r.refsUsed,
    quote: r.quote,
    runId,
    requestKey: keyOf(p, r, runId),
    providerId: p.providerId,
    simulatedProvider: p.provider.simulated === true,
    placeholder: p.placeholder,
    aspect: p.aspect,
    ...(r.durationSec !== undefined ? { durationSec: r.durationSec } : {}),
    ...(madeBy ? { madeBy } : {}),
    ...(p.repair ? { repair: p.repair } : {}),
  });

  /** the run's work, after the handler answered: one queued job per slot, the takes stored as each request ends, then the checks */
  const work = async (p: Prepared, run: RunHandle, madeBy: Take["madeBy"], stored?: PaidRun<unknown>["stored"]): Promise<void> => {
    const made: string[] = [];
    const failures: string[] = [];
    let ended = 0;
    const warn = (text: string, detail?: string) => ctx.log.warn(text, detail);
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
              // the plan rides with the request, so a paid request's ledger lines name it
              run: (jctx) => batchVia(p.transport, batchOf(p, r, run.runId), { signal: jctx.signal, progress: jctx.progress, ctx: jctx.ctx, planId: p.plan.id }),
            });
          } catch (e) {
            if (isCancellation(e) || run.signal.aborted) return; // a cancel is calm: nothing made, nothing failed
            // the WHOLE request failed: every take it asked for is a failed take with the provider's words — the
            // Storyboard shows it, and the next request's numbering moves on (its key names its own run anyway)
            whole = errorParts(e).message;
            outcome = { items: Array.from({ length: r.count }, () => ({ ok: false as const, error: whole! })) };
          }
          const spec = specOf(p, r, run.runId, madeBy);
          const takes: Take[] = [];
          for (const [i, item] of outcome.items.entries()) takes.push(await takeOf(spec, item, i, warn));
          await repo.putTakes(takes);
          stored?.(p, takes, madeBy);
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

  const registerPaid: PlanMaker["registerPaid"] = (spec, prepare, how) => {
    /** the batch each dispatch's price prepared, keyed by its params object (the bus hands the SAME object to the price and the handler) */
    const quoted = new WeakMap<object, Prepared>();
    ctx.commands.register(
      {
        ...spec,
        risk: "spend",
        // the spend gate's price pins the batch: the handler sends exactly what was quoted (a re-price after a person's
        // yes pins the newer one) — never a second prepare() whose slots may have grown in between
        price: async (params, pctx) => {
          const p = await prepare(params, { source: pctx.source, ...(pctx.agent ? { agent: pctx.agent } : {}) }, openProjectOf(ctx, { ctx: { ...(pctx.projectId ? { projectId: pctx.projectId } : {}) } }));
          quoted.set(params, p);
          return p.quote;
        },
      },
      (params, cctx: CommandCtx) => {
        const p = quoted.get(params);
        quoted.delete(params);
        if (!p) throw new KernelError("INTERNAL", `${spec.name} ran without the price the spend gate made: nothing was sent.`, "Dispatch it again; the bus prices every paid command before it runs.");
        const slotIds = p.requests.map((r) => r.slot.id);
        // ONE synchronous block, before anything awaits: the claims and the live slots read again and these marked live —
        // two dispatches for the same slots can both pass the price, but only the first gets past here (NFR-SAFE-02)
        checkClaims(p.plan.id, slotIds, cctx);
        const live = liveSlotsOf(p.plan.id);
        const busy = slotIds.filter((id) => live.has(id));
        if (busy.length > 0) throw new KernelError("BUSY", `Slot ${busy.join(", ")} is being made right now.`, "Wait for its run to end (Processes), then ask again.");
        markLive(p.plan.id, slotIds);
        const madeBy: Take["madeBy"] = { source: cctx.source, ...(cctx.agent?.session ? { session: cctx.agent.session } : {}) };
        let run: RunHandle;
        try {
          run = ctx.runs.start(how.runName, how.title(p), { lane: "gen", verb: "Generating" });
        } catch (e) {
          clearLive(p.plan.id, slotIds);
          throw e;
        }
        void work(p, run, madeBy, how.stored?.bind(how))
          .catch((e: unknown) => run.fail(e))
          .finally(() => clearLive(p.plan.id, slotIds));
        return how.answer(p, run.runId);
      },
    );
  };

  /** plan.generate's preparation: the slots, the refusals, the requests — the price runs exactly this */
  const prepareGenerate = async ({ planId, part, slotIds, count }: GenerateParams, caller: Caller, projectId: string | null): Promise<Prepared> => {
    const plan = await planOf(repo, planId, projectId); // the OPEN project's plan only: another project's budget never pays
    const b = await basis(plan, part);
    const { takes, marks } = b;
    const pb = plan.playbook.frozen;
    const candidates = plan.slots.filter((s) => partSpecOf(pb, s.kind, part) !== undefined).sort((a, b2) => a.order - b2.order);
    const live = liveSlotsOf(planId);
    const person = isPerson(caller.source);
    // an agent leaves a part that waits for a person (its repairs are used) and one whose last paid request is in doubt
    const waits = (s: Slot): boolean => !person && waitsForPerson(plan, s, part, takes, marks);
    const doubt = person ? new Set<string>() : await slotsInDoubt(ctx, planId, part);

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
      const waiting = chosen.filter(waits);
      if (waiting.length > 0) throw waitsError(waiting.map((s) => s.id));
      const doubted = chosen.filter((s) => doubt.has(s.id));
      if (doubted.length > 0) throw inDoubtError(doubted.map((s) => s.id), part);
      checkClaims(planId, chosen.map((s) => s.id), caller);
    } else {
      if (candidates.length === 0) throw new KernelError("BAD_PARAMS", `No slot of this plan makes a ${part}.`, "plan.get shows the slots and plan.playbooks the parts of each slot kind.");
      // the slots that need this part: none made yet, or sent back (a slot being made right now is in progress, not needy)
      const needy = candidates.filter((s) => {
        const st = partStateOf(plan, s, part, takes, marks, live);
        return st === "nothing" || st === "redo";
      });
      const verdicts = needy.map((s) => ({ s, v: canMake(plan, s.id, part, takes, marks) }));
      const others = claimedByOthers(planId, caller);
      const ready = verdicts.filter((x) => x.v.ok).map((x) => x.s);
      // a slot that waits for a person, whose last request is in doubt, or that another agent claimed is left for them
      chosen = ready.filter((s) => !waits(s) && !doubt.has(s.id) && !others.has(s.id));
      if (chosen.length === 0) {
        const first = verdicts.find((x) => !x.v.ok)?.v as { ok: false; reason: string } | undefined;
        if (first && ready.length === 0) throw new KernelError("NOT_READY", first.reason, "plan.stage shows what is waiting for a person.");
        const claimed = ready.filter((s) => others.has(s.id));
        if (claimed.length > 0) checkClaims(planId, claimed.map((s) => s.id), caller); // throws BUSY with the claim's time
        const waiting = ready.filter(waits);
        if (waiting.length > 0) throw waitsError(waiting.map((s) => s.id));
        const doubted = ready.filter((s) => doubt.has(s.id));
        if (doubted.length > 0) throw inDoubtError(doubted.map((s) => s.id), part);
        throw new KernelError("NOT_READY", `Nothing to make: every slot that makes a ${part} has one already.`, "Pass slotIds to make more takes of a slot, or send a take back (plan.redo).");
      }
    }
    const busy = chosen.filter((s) => live.has(s.id));
    if (busy.length > 0) throw new KernelError("BUSY", `Slot ${busy.map((s) => s.id).join(", ")} is being made right now.`, "Wait for its run to end (Processes), then ask again.");
    return finish(
      b,
      chosen.map((slot) => request(b, slot, count)),
    );
  };

  const QuoteSchema = z.object({
    amount: z.number().nullable().describe("in unit; null = the price is not known"),
    unit: z.enum(PRICE_UNITS).describe("credits (the provider's own) or usd"),
    items: z.string().describe("what is bought, in words"),
    simulated: z.boolean().optional().describe("true = nothing is really spent (a replay, the placeholder engine)"),
    planId: z.string().optional().describe("the plan whose approvals pay first"),
  });

  registerPaid(
    {
      name: "plan.generate",
      title: "Make takes for the plan",
      description:
        "Make takes of ONE part (frame, video, image, end or line) for the plan's slots through the plan's provider: one request per slot asking for count takes (default the playbook's), each take stored with its prompt, model, settings, references used, cost, run and who asked, then checked (plan.runChecks). Without slotIds it makes the slots that have no take of that part yet or were sent back (and leaves the slots another agent claimed). A video starts from its slot's approved start frame. It spends: the price is every request's model × count (× seconds) from the provider's catalog, and it runs only inside an amount a person approved (spend.list) — otherwise NEEDS_APPROVAL with the quote. Refused (NOT_READY) until a person confirmed the script and passed the plan gate, for a part whose earlier part (a video's start frame) no person approved, and for an agent on a part that waits for a person (it made its two repairs since a person last marked it) or whose last paid request has no known ending (a person resolves it in Activity first); BUSY for a slot another agent claimed (plan.claims); REJECTED when the provider is signed in to an account of another brand than the plan's. Answers at once with the run id; the takes arrive as the run goes (plan.changed, plan.get).",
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
        warnings: z.array(z.string()).optional().describe("what the app could not check (which account the provider uses …)"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    prepareGenerate,
    {
      runName: "plan.generate",
      title: (p) => {
        const total = p.requests.reduce((n, r) => n + r.count, 0);
        return `Make ${total} ${p.part}${total === 1 ? "" : "s"} · ${p.plan.title}`;
      },
      answer: (p, runId) => ({ runId, slots: p.requests.length, slotIds: p.requests.map((r) => r.slot.id), quote: p.quote, ...(p.warnings.length > 0 ? { warnings: p.warnings } : {}) }),
    },
  );

  registerRunChecksCommand(ctx, repo);
  registerCutCommand(ctx, repo);
  return { basis, request, finish, registerPaid };
}

/** NOT_READY for an agent's work on parts that wait for a person (the slot's needsPerson flag, FR-CHK-10) */
export function waitsError(slotIds: string[]): KernelError {
  return new KernelError("NOT_READY", `The slot waits for a person: ${slotIds.join(", ")}.`, "An agent used its repairs on this part; a person decides next (approve, send back or clear a take).", {
    meaning: "An agent may not make this part again until a person has looked at it.",
    next: "Leave the slot to the person: plan.addNote can tell them what you tried, and plan.notes shows their answer.",
  });
}
