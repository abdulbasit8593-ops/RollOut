/**
 * Review, gates and trust (namespace `plan`): a person approves a take or
 * sends it back with a note; an agent may PICK but never approve unless a
 * person switched "trust this phase" on for the stage that makes the part
 * (then the mark is `by: "trust"`); gates stop the work until a person says
 * yes; the script gate stops everything until a person confirms the script.
 * A person's words on a take sent back are also stored as a `redo` note
 * (notes.ts): one record an agent must answer.
 *
 * Who is a person: a dispatch from the UI or the keyboard. Every other source
 * (agent, plugin, recipe) is treated as an agent. Every mark carries the stage
 * that makes its part. The pure rules are in stages.ts.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { PartKindSchema, type Mark, type PartKind, type Plan, type Slot, type Take } from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { personOnly } from "./guards";
import { noteRecord } from "./notes";
import { locateTake, openProjectOf, planOf as planInProject } from "./planOf";
import type { PlanRepo } from "./repo";
import { BRIEF_STAGE, PART_STATES, blockersOf, latestStateMark, scriptGateReason, stageOfPart, stageView, partStateOf } from "./stages";

const isPerson = (source: CommandSource): boolean => source === "ui" || source === "keyboard";
/** the longest blocker list an answer carries; the true count rides beside it */
export const BLOCKER_CAP = 50;

export function registerReviewCommands(ctx: PluginContext, repo: PlanRepo): void {
  type Cctx = { ctx?: { projectId?: string } };
  /** a plan of the OPEN project only (planOf.ts): another project's plan is NOT_FOUND */
  const planOf = (planId: string, cctx: Cctx): Promise<Plan> => planInProject(repo, planId, openProjectOf(ctx, cctx));
  const writable = (plan: Plan): void => {
    if (plan.readOnly) throw new KernelError("REJECTED", "This plan is read-only (an imported kit): it takes no marks, gates or trust changes.", "Make a new plan to work on an ad; an imported kit is only shown.");
  };
  const stageOrThrow = (plan: Plan, stage: string) => {
    const s = plan.playbook.frozen.stages.find((x) => x.id === stage);
    if (!s) throw new KernelError("NOT_FOUND", `The plan's playbook has no stage "${stage}".`, `Its stages: ${plan.playbook.frozen.stages.map((x) => x.id).join(", ")}.`);
    return s;
  };
  /** the plan, slot and take a takeId names (searched in the open project's plans only) */
  const locate = (takeId: string, cctx: Cctx): Promise<{ plan: Plan; slot: Slot; take: Take }> => locateTake(repo, takeId, openProjectOf(ctx, cctx));
  const makeMark = (plan: Plan, slot: Slot, part: PartKind, kind: Mark["kind"], by: Mark["by"], extra: { takeId?: string; note?: string } = {}): Mark => {
    const stage = stageOfPart(plan.playbook.frozen, slot.kind, part);
    return { id: newId("mark"), planId: plan.id, slotId: slot.id, part, kind, by, at: Date.now(), ...(stage !== undefined ? { stage } : {}), ...(extra.takeId !== undefined ? { takeId: extra.takeId } : {}), ...(extra.note ? { note: extra.note } : {}) };
  };
  const trustOn = (plan: Plan, stage: string | undefined): boolean => stage !== undefined && plan.trust[stage]?.on === true;
  /** a person's approval is theirs to take back: an agent may not pick over it, send it back or clear it (a trust approval it may) */
  const guardPersonApproval = async (plan: Plan, slot: Slot, part: PartKind, source: CommandSource): Promise<void> => {
    if (isPerson(source)) return;
    const latest = latestStateMark(await repo.marksOf(plan.id), slot.id, part);
    if (latest?.kind === "approve" && latest.by === "person") throw new KernelError("FORBIDDEN", "A person approved this; only a person can send it back or clear it.", "Ask the person. plan.stage shows where the plan stands.");
  };
  const arrived = (take: Take): void => {
    if (take.status !== "arrived") throw new KernelError("REJECTED", `The take ${take.id} has no file (${take.status}).`, "Only a take that arrived can be picked, approved or sent back.");
  };

  ctx.commands.register(
    {
      name: "plan.approve",
      risk: "change",
      title: "Approve a take",
      description: "Approve a take: the part of that slot is done and what depends on it may be made. Only a person approves (a click or a key in the Storyboard). An agent is refused with FORBIDDEN unless a person switched \"trust this phase\" on for the stage that makes this part — then the mark is recorded as approved by trust. An agent's own choice is plan.pick.",
      params: z.object({ takeId: z.string().min(1).describe("the take to approve (plan.get lists the takes)"), note: z.string().max(2000).optional().describe("why, in plain words (kept with the mark)") }),
      result: z.object({ markId: z.string().describe("the approve mark's id"), by: z.enum(["person", "trust"]).describe("person = a person approved it; trust = an agent approved it under a trust switch") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ takeId, note }, cctx) => {
      const { plan, slot, take } = await locate(takeId, cctx);
      writable(plan);
      arrived(take);
      const stage = stageOfPart(plan.playbook.frozen, slot.kind, take.part);
      let by: "person" | "trust";
      if (isPerson(cctx.source)) by = "person";
      else if (trustOn(plan, stage)) by = "trust";
      else throw new KernelError("FORBIDDEN", `Only a person approves. Ask the person, or they can switch "trust this phase" on for ${stage ?? "this stage"}.`, "plan.pick records your choice for the person to approve; plan.stage shows the trust switches.");
      const mark = makeMark(plan, slot, take.part, "approve", by, { takeId, note });
      await repo.putMarks([mark]);
      return { markId: mark.id, by };
    },
  );

  ctx.commands.register(
    {
      name: "plan.pick",
      risk: "change",
      title: "Pick a take",
      description: "Choose a take as the one to use. A pick is NOT an approval: it is recorded as its own mark (by the agent or the person who made it) and the person still approves. When trust is on for the stage that makes this part, an agent's pick also records the approval, by trust.",
      params: z.object({ takeId: z.string().min(1).describe("the take to pick (plan.get lists the takes)") }),
      result: z.object({ markId: z.string().describe("the pick mark's id"), approvedByTrust: z.boolean().describe("true when trust was on and an approve mark by trust was written too") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ takeId }, cctx) => {
      const { plan, slot, take } = await locate(takeId, cctx);
      writable(plan);
      arrived(take);
      const stage = stageOfPart(plan.playbook.frozen, slot.kind, take.part);
      await guardPersonApproval(plan, slot, take.part, cctx.source);
      const person = isPerson(cctx.source);
      const pick = makeMark(plan, slot, take.part, "pick", person ? "person" : "agent", { takeId });
      const marks = [pick];
      const approvedByTrust = !person && trustOn(plan, stage);
      if (approvedByTrust) marks.push({ ...makeMark(plan, slot, take.part, "approve", "trust", { takeId }), at: pick.at + 1 });
      await repo.putMarks(marks);
      return { markId: pick.id, approvedByTrust };
    },
  );

  ctx.commands.register(
    {
      name: "plan.redo",
      risk: "change",
      title: "Send a take back",
      description: "Send a take back with a note saying what is wrong: the part of that slot goes to the state redo and is made again. A person or an agent may send a take back. A person's note is also stored as a redo note the agent must answer (plan.notes, plan.answerNote).",
      params: z.object({ takeId: z.string().min(1).describe("the take to send back (plan.get lists the takes)"), note: z.string().max(2000).optional().describe("what is wrong and what to change, in plain words") }),
      result: z.object({ markId: z.string().describe("the redo mark's id"), noteId: z.string().optional().describe("the redo note a person's words became (an agent answers it)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ takeId, note }, cctx) => {
      const { plan, slot, take } = await locate(takeId, cctx);
      writable(plan);
      await guardPersonApproval(plan, slot, take.part, cctx.source);
      const mark = makeMark(plan, slot, take.part, "redo", isPerson(cctx.source) ? "person" : "agent", { takeId, note });
      await repo.putMarks([mark]);
      // a person's words are ALSO a note the agent must answer (FR-REV-04); an agent's stay on its mark
      if (!note?.trim() || !isPerson(cctx.source)) return { markId: mark.id };
      const redoNote = noteRecord({ projectId: plan.projectId, planId: plan.id, slotId: slot.id, takeId, from: "redo", text: note.trim(), by: "person", at: mark.at });
      await repo.addNotes([redoNote]);
      return { markId: mark.id, noteId: redoNote.id };
    },
  );

  ctx.commands.register(
    {
      name: "plan.clearMark",
      risk: "change",
      title: "Clear a slot's mark",
      description: "Take a part's decision back: it records a clear mark, and the part returns to its take-based state (to review, or nothing). Earlier marks are kept in the history, never deleted.",
      params: z.object({ planId: z.string().min(1).describe("the plan id"), slotId: z.string().min(1).describe("the slot id"), part: PartKindSchema.describe("which part of the slot") }),
      result: z.object({ markId: z.string().describe("the clear mark's id") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, slotId, part }, cctx) => {
      const plan = await planOf(planId, cctx);
      writable(plan);
      const slot = plan.slots.find((s) => s.id === slotId);
      if (!slot) throw new KernelError("NOT_FOUND", `No slot "${slotId}" in plan "${planId}".`, "plan.get shows the plan's slots.");
      await guardPersonApproval(plan, slot, part, cctx.source);
      const mark = makeMark(plan, slot, part, "clear", isPerson(cctx.source) ? "person" : "agent");
      await repo.putMarks([mark]);
      return { markId: mark.id };
    },
  );

  ctx.commands.register(
    {
      name: "plan.setTrust",
      risk: "change",
      title: "Trust this phase",
      description: "Switch \"trust this phase\" on or off for one stage of a plan. While it is on, an agent's approval of a take made in that stage is accepted and recorded as approved by trust. A person's decision: refused for agents and plugins. The switch is written into the action log with its source.",
      params: z.object({ planId: z.string().min(1).describe("the plan id"), stage: z.string().min(1).describe("a stage id of the plan's playbook (plan.stage lists them)"), on: z.boolean().describe("true = trust the agent in this stage; false = only a person approves") }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ planId, stage, on }, cctx) => {
      personOnly(cctx.source, "switch trust on or off");
      const plan = await planOf(planId, cctx);
      writable(plan);
      stageOrThrow(plan, stage);
      await repo.updatePlan(planId, (p) => (p.trust[stage]?.on === on ? null : { ...p, trust: { ...p.trust, [stage]: { on, at: Date.now() } } }), "gates");
      return { ok: true as const };
    },
  );

  ctx.commands.register(
    {
      name: "plan.requestGate",
      risk: "change",
      title: "Ask a person to pass a gate",
      description: "Say a stage is ready for the person's yes: its gate goes to waiting and the Storyboard shows it. Nothing else changes; only a person passes a gate. An already passed gate stays passed. The note is written to the Terminal for the person to read.",
      params: z.object({ planId: z.string().min(1).describe("the plan id"), stage: z.string().min(1).describe("a stage id of the plan's playbook"), note: z.string().max(2000).optional().describe("what the person should look at") }),
      result: z.object({ state: z.enum(["open", "waiting", "passed"]).describe("the gate's state after the request") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, stage, note }, cctx) => {
      const plan = await planOf(planId, cctx);
      writable(plan);
      stageOrThrow(plan, stage);
      const stored = await repo.updatePlan(
        planId,
        (p) => {
          const g = p.gates[stage];
          if (g?.state === "passed" || g?.state === "waiting") return null;
          const at = Date.now();
          return { ...p, gates: { ...p.gates, [stage]: { state: "waiting", requestedBy: isPerson(cctx.source) ? "person" : "agent", requestedAt: at } } };
        },
        "gates",
      );
      if (note) ctx.log.info(`gate "${stage}" of plan ${planId}: ${note}`);
      return { state: stored.gates[stage]?.state ?? "open" };
    },
  );

  ctx.commands.register(
    {
      name: "plan.passGate",
      risk: "change",
      title: "Pass a gate",
      description: "Say yes at a stage's gate. Without force it lists the blockers (slots whose parts of that stage have no approved take) and refuses; with force: true it passes anyway and records the gate as forced. The brief gate passes only by confirming the script (plan.confirmScript). A person's decision: refused for agents and plugins.",
      params: z.object({ planId: z.string().min(1).describe("the plan id"), stage: z.string().min(1).describe("a stage id of the plan's playbook"), force: z.boolean().optional().describe("pass although blockers remain (the gate is then recorded as forced)") }),
      result: z.object({ state: z.literal("passed"), blockers: z.array(z.string()).describe("the blockers a forced pass overrode (empty when none); at most 50") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ planId, stage, force }, cctx) => {
      personOnly(cctx.source, "pass a gate");
      const plan = await planOf(planId, cctx);
      writable(plan);
      stageOrThrow(plan, stage);
      if (stage === BRIEF_STAGE) throw new KernelError("REJECTED", "The brief gate passes only by confirming the script.", "Use plan.confirmScript.");
      const script = scriptGateReason(plan);
      if (script) throw new KernelError("NOT_READY", script, "Confirm the script first (plan.confirmScript).");
      const takes = await repo.takesOf(planId);
      const marks = await repo.marksOf(planId);
      const blockers = blockersOf(plan, stage, takes, marks);
      if (blockers.length > 0 && !force) {
        throw new KernelError("NOT_READY", `The ${stage} gate has ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}: ${blockers.slice(0, 5).join(" ")}${blockers.length > 5 ? ` …and ${blockers.length - 5} more.` : ""}`, "Approve what is waiting, or pass with force: true to say yes anyway.");
      }
      await repo.updatePlan(
        planId,
        (p) => (p.gates[stage]?.state === "passed" ? null : { ...p, gates: { ...p.gates, [stage]: { ...p.gates[stage], state: "passed", at: Date.now(), ...(blockers.length > 0 ? { forced: true } : {}) } } }),
        "gates",
      );
      return { state: "passed" as const, blockers: blockers.slice(0, BLOCKER_CAP) };
    },
  );

  ctx.commands.register(
    {
      name: "plan.confirmScript",
      risk: "change",
      title: "Confirm the script",
      description: "A person says: this is the script (the file and first line shown at the script gate). It sets the script's confirmedAt and passes the brief gate; until then nothing is proposed, patched or made. A person's decision: refused for agents and plugins.",
      params: z.object({ planId: z.string().min(1).describe("the plan id") }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ planId }, cctx) => {
      personOnly(cctx.source, "confirm the script");
      const plan = await planOf(planId, cctx);
      writable(plan);
      await repo.updatePlan(
        planId,
        (p) => {
          if (p.script.confirmedAt !== undefined && p.gates[BRIEF_STAGE]?.state === "passed") return null;
          const at = Date.now();
          return { ...p, script: { ...p.script, confirmedAt: p.script.confirmedAt ?? at }, gates: { ...p.gates, [BRIEF_STAGE]: { state: "passed", at } } };
        },
        "gates",
      );
      return { ok: true as const };
    },
  );

  const StageRowSchema = z.object({
    id: z.string().describe("the stage id"),
    label: z.string(),
    gate: z.boolean().describe("the playbook says work stops here for a person's yes"),
    state: z.enum(["passed", "current", "waiting", "todo"]).describe("passed = a person said yes; current = the first stage not passed; waiting = the gate was requested; todo = later"),
    blockers: z.array(z.string()).describe("what keeps the gate from being honestly passed (at most 50)"),
    blockersTotal: z.number().int().describe("how many blockers there are in all"),
    trust: z.boolean().describe("\"trust this phase\" is on: an agent's approval of takes made here is accepted (by trust)"),
    requestedBy: z.enum(["person", "agent"]).optional().describe("who asked for the gate, when it is waiting"),
  });
  ctx.commands.register(
    {
      name: "plan.stage",
      title: "Where a plan is in its stages",
      description: "The stage machine of one plan: the current stage (the first whose gate is not passed), every stage with its gate state, its blockers and its trust switch, the script gate (the file and first line a person must confirm), and how many slots are in each part state.",
      params: z.object({ planId: z.string().min(1).describe("the plan id") }),
      result: z.object({
        planId: z.string(),
        current: z.string().describe("the current stage id"),
        stages: z.array(StageRowSchema),
        script: z.object({ source: z.string(), firstLine: z.string(), confirmed: z.boolean(), confirmedAt: z.number().optional() }).describe("the script gate's evidence"),
        parts: z.object({ total: z.number().int().describe("slot parts counted (the extra uploads of a kit are not)"), byState: z.record(z.enum(PART_STATES), z.number().int()) }),
        readOnly: z.boolean(),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ planId }, cctx) => {
      const plan = await planOf(planId, cctx);
      const takes = await repo.takesOf(planId);
      const marks = await repo.marksOf(planId);
      const view = stageView(plan, takes, marks);
      const byState = Object.fromEntries(PART_STATES.map((s) => [s, 0])) as Record<(typeof PART_STATES)[number], number>;
      let total = 0;
      for (const slot of plan.slots) {
        const kind = plan.playbook.frozen.slotKinds.find((k) => k.id === slot.kind);
        for (const spec of kind?.parts ?? []) {
          if (spec.kind === "extra") continue;
          byState[partStateOf(plan, slot, spec.kind, takes, marks)]++;
          total++;
        }
      }
      return {
        planId,
        current: view.current,
        stages: view.stages.map((s) => ({
          ...s,
          blockers: s.blockers.slice(0, BLOCKER_CAP),
          blockersTotal: s.blockers.length,
          trust: plan.trust[s.id]?.on === true,
          ...(plan.gates[s.id]?.state === "waiting" && plan.gates[s.id]?.requestedBy ? { requestedBy: plan.gates[s.id]!.requestedBy } : {}),
        })),
        script: { source: plan.script.source, firstLine: plan.script.firstLine, confirmed: plan.script.confirmedAt !== undefined, ...(plan.script.confirmedAt !== undefined ? { confirmedAt: plan.script.confirmedAt } : {}) },
        parts: { total, byState },
        readOnly: plan.readOnly,
      };
    },
  );
}
