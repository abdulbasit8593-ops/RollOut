/**
 * The resume of a plan's paid request after a restart (FR-PAY-04): a request
 * plan.generate or plan.repair sent carries the key
 * `plan:<plan>:<slot>:<part>:<run>:<first take>`. When the app closed before
 * it ended, the ledger keeps its `intent` line with no outcome; a person asks
 * the provider about it (spend.resolve) and, when the result comes back, the
 * kit hands it here (`registerRequestResume("plan:", …)`).
 *
 * The recovered batch becomes takes of the slot and part the key names,
 * written by generate.ts's take writer (`takeOf`): its bytes stored once, the
 * model, prompt, size and cost from the stored request and its intent line,
 * the references it used found again from the request's handles (a plan
 * reference, or the start / end frame take). The takes are numbered after the
 * part's takes so far; a refused item is a failed take. A request whose
 * arrived takes are already stored is not placed twice. The new takes go to
 * the checks. The ledger keeps neither who asked nor a repair's try, so a
 * recovered take carries neither.
 */
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { PartKindSchema, type Plan, type Take } from "../../kernel/protocol/harness";
import type { MediaHandle } from "../../kernel/protocol/media";
import type { LedgerLine } from "../../kernel/spend/ledger";
import type { Aspect } from "../../types";
import { ASPECT_RENDER } from "../gen-kit/catalog";
import { registerRequestResume, type GenRequest, type ProviderBatch } from "../gen-kit/provider";
import { getGenerationProvider } from "../gen-kit/registry";
import type { GenBatchItem, GenImageResult, GenVideoResult } from "../gen-kit/transport";
import { sendTakesToChecks } from "./checksBridge";
import { KIND_OF_PART, takeOf, type TakeSpec } from "./generate";
import type { PlanRepo } from "./repo";

export const PLAN_KEY_PREFIX = "plan:";

/** the parts of a plan request key: plan:<planId>:<slotId>:<part>:<runId>:<firstN> (the slot id may hold a colon; the plan id may not) */
export function parsePlanKey(key: string, planId?: string): { planId: string; slotId: string; part: string; runId: string; firstN: number } | null {
  if (!key.startsWith(PLAN_KEY_PREFIX)) return null;
  const rest = key.slice(PLAN_KEY_PREFIX.length).split(":");
  if (rest.length < 5) return null;
  const firstN = Number(rest.pop());
  const runId = rest.pop()!;
  const part = rest.pop()!;
  let plan: string;
  if (planId && rest.join(":").startsWith(`${planId}:`)) {
    plan = planId;
    rest.splice(0, planId.split(":").length);
  } else plan = rest.shift()!;
  const slotId = rest.join(":");
  if (!plan || !slotId || !runId || !Number.isInteger(firstN)) return null;
  return { planId: plan, slotId, part, runId, firstN };
}

const sameHandle = (a: MediaHandle | undefined, b: MediaHandle | undefined): boolean => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** what the request used, found again from its handles: the plan's references, or the frame takes a clip started from */
function refsUsedOf(plan: Plan, takes: readonly Take[], req: Partial<GenRequest>): string[] {
  const frames = [req.frames?.first, req.frames?.last].filter((f): f is NonNullable<typeof f> => !!f?.handle);
  if (frames.length > 0) return frames.flatMap((f) => takes.filter((t) => sameHandle(t.handle, f.handle)).slice(0, 1).map((t) => t.id));
  return (req.refs ?? []).flatMap((r) => plan.references.filter((x) => sameHandle(x.handle, r.handle)).slice(0, 1).map((x) => x.id));
}

/** a provider's batch as the transport's items (as the kit's generic transport makes them): delivered, then refused, then missing */
function itemsOf(batch: ProviderBatch, kind: "image" | "video", size: { w: number; h: number }): GenBatchItem[] {
  const items: GenBatchItem[] = batch.items.map((it) => {
    const base: GenImageResult = { blob: it.blob, width: it.width ?? size.w, height: it.height ?? size.h, avgColor: "#3a3a3a", ...(it.provider ? { provider: it.provider } : {}) };
    if (kind === "image") return { ok: true as const, result: base };
    const video: GenVideoResult = { ...base, poster: it.poster ?? new Blob([], { type: "image/jpeg" }), ...(it.durationSec !== undefined ? { durationSec: it.durationSec } : {}) };
    return { ok: true as const, result: video };
  });
  for (const error of batch.errors) items.push({ ok: false, error: `JOB_FAILED: ${error}` });
  while (items.length < batch.expected) items.push({ ok: false, error: "JOB_FAILED: the provider delivered fewer items than requested." });
  return items.slice(0, Math.max(batch.expected, 1));
}

/** Places a recovered plan request as takes (armed in activate; the disposer forgets the handler). */
export function armPlanResume(ctx: PluginContext, repo: PlanRepo): () => void {
  return registerRequestResume(PLAN_KEY_PREFIX, async (intent: LedgerLine, batch: ProviderBatch) => {
    const key = intent.requestKey ?? "";
    const parts = parsePlanKey(key, intent.planId);
    if (!parts) throw new KernelError("BAD_PARAMS", `"${key}" is not a plan request's number.`, "A plan request's number is plan:<plan>:<slot>:<part>:<run>:<take>.");
    const plan = await repo.getPlan(parts.planId);
    if (!plan) throw new KernelError("NOT_FOUND", `The plan "${parts.planId}" this request was for is not here.`, "Its result was not placed.");
    if (intent.projectId && intent.projectId !== plan.projectId) throw new KernelError("REJECTED", `The request was sent from another project than plan "${plan.id}"'s.`, "Its result was not placed.");
    const part = PartKindSchema.safeParse(parts.part);
    const kind = part.success ? KIND_OF_PART[part.data] : undefined;
    if (!part.success || !kind) throw new KernelError("BAD_PARAMS", `"${parts.part}" is not a part a request makes.`, key);
    const takes = await repo.takesOf(plan.id);
    if (takes.some((t) => t.requestKey === key && t.status === "arrived")) {
      ctx.log.info(`plan ${plan.id}: request ${key} already has its takes; the recovered result was not placed again`);
      return;
    }
    if (!plan.slots.some((s) => s.id === parts.slotId)) ctx.log.warn(`plan ${plan.id}: the slot ${parts.slotId} of a recovered request is no longer in the plan; its takes are kept anyway`);
    const req = (intent.request && typeof intent.request === "object" ? intent.request : {}) as Partial<GenRequest>;
    const aspect = (typeof req.aspect === "string" && req.aspect in ASPECT_RENDER ? req.aspect : plan.playbook.frozen.format.aspect) as Aspect;
    const size = ASPECT_RENDER[aspect] ?? { w: 0, h: 0 };
    const items = itemsOf(batch, kind, size);
    const provider = intent.providerId ? getGenerationProvider(intent.providerId) : undefined;
    const spec: TakeSpec = {
      planId: plan.id,
      slotId: parts.slotId,
      part: part.data,
      kind,
      firstN: takes.filter((t) => t.slotId === parts.slotId && t.part === part.data).length + 1,
      count: items.length,
      ...(typeof req.prompt === "string" && req.prompt ? { prompt: req.prompt } : {}),
      model: typeof req.modelId === "string" ? req.modelId : "unknown",
      refsUsed: refsUsedOf(plan, takes, req),
      quote: { amount: intent.amount ?? null, unit: intent.unit ?? "credits", ...(provider?.simulated ? { simulated: true } : {}) },
      runId: parts.runId,
      requestKey: key,
      providerId: intent.providerId ?? "unknown",
      simulatedProvider: provider?.simulated === true,
      placeholder: false,
      aspect,
      ...(typeof req.durationSec === "number" ? { durationSec: req.durationSec } : {}),
    };
    const made: Take[] = [];
    for (const [i, item] of items.entries()) made.push(await takeOf(spec, item, i, (text, detail) => ctx.log.warn(text, detail)));
    await repo.putTakes(made);
    const arrived = made.filter((t) => t.status === "arrived").map((t) => t.id);
    ctx.log.info(`plan ${plan.id}: a recovered request became ${made.length} take${made.length === 1 ? "" : "s"} of slot ${parts.slotId} (${part.data}), ${arrived.length} with a file`);
    if (arrived.length === 0) return;
    try {
      await sendTakesToChecks(ctx, repo, plan, arrived, (name, params) => ctx.commands.dispatch(name, params));
    } catch (e) {
      ctx.log.warn(`the recovered takes of plan ${plan.id} could not be sent to the checks`, e instanceof Error ? e.message : String(e));
    }
  });
}
