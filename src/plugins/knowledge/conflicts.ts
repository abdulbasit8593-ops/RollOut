/**
 * Rules that disagree (pure). Code can compare two rules only when code
 * enforces them, so a conflict is found ONLY between rules of the same rule
 * kind and the same scope whose blanks name the same target and set it to
 * different values:
 *
 *   setting.equals    the same `setting`, a different `value`
 *   number.max        the same `metric`, a different `limit`
 *   prompt.maxWords   the same `parts` (none = every part), a different `n`
 *
 * Free sentences (a rule with no rule kind) and the other rule kinds (their
 * blanks add up, they do not set one value) are never compared.
 *
 * A GROUP is every active, held-back or proposed rule on one target, when
 * they hold two or more values. `knowledge.conflicts` lists the groups; a
 * person settles one (`knowledge.settle`). The code never picks a winner:
 * when two rules IN FORCE disagree, `reconcileConflicts` holds both back
 * (status `conflict`, so `knowledge.rulesFor` hands out neither). A proposal
 * does nothing while it waits: a proposal that disagrees with an active rule
 * is listed in the group, and the active rule stays in force.
 *
 * The code remembers which records IT held back (`marked`, kept in the
 * store's meta). When the disagreement is gone — a person dropped, replaced
 * or edited the other rule — it lets those records go back to `active`. A
 * record a person set to `conflict` by hand is never touched.
 *
 * The pure functions come first, then the two commands: `knowledge.conflicts`
 * (read) and `knowledge.settle` (a person keeps one rule; the others become
 * `replaced`).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { RECORD_STATUSES, ScopeSchema, type KnowledgeRecord, type RuleKindId } from "../../kernel/protocol/harness";
import { personOnly } from "./guards";
import type { KnowledgeRepo } from "./repo";

/** the rule kinds code can compare, and how to read each one's target and value from its blanks */
const COMPARABLE: Partial<Record<RuleKindId, { target(b: Record<string, unknown>): string | null; value(b: Record<string, unknown>): unknown }>> = {
  "setting.equals": {
    target: (b) => (typeof b.setting === "string" && b.setting.trim() ? `setting ${b.setting.trim()}` : null),
    value: (b) => b.value,
  },
  "number.max": {
    target: (b) => (typeof b.metric === "string" && b.metric.trim() ? `metric ${b.metric.trim()}` : null),
    value: (b) => b.limit,
  },
  "prompt.maxWords": {
    target: (b) => {
      const parts = Array.isArray(b.parts) ? [...new Set(b.parts.filter((p): p is string => typeof p === "string"))].sort() : [];
      return parts.length ? `parts ${parts.join(",")}` : "every part";
    },
    value: (b) => b.n,
  },
};

/** the kinds of rule `findConflicts` compares (the docs and the tab name them) */
export const COMPARABLE_RULE_KINDS = Object.keys(COMPARABLE) as RuleKindId[];

export interface ConflictMember {
  id: string;
  title: string;
  status: KnowledgeRecord["status"];
  value: unknown;
}

export interface ConflictGroup {
  /** ruleKind | scope | target — stable while the rules keep their kind, scope and target */
  key: string;
  ruleKind: string;
  scope: KnowledgeRecord["scope"];
  /** what the rules set, in words: "setting voice.speed", "metric seconds", "parts video", "every part" */
  target: string;
  /** every rule on the target, oldest first */
  members: ConflictMember[];
  /** how many different values the members set */
  values: number;
}

const GROUP_STATUSES: ReadonlySet<KnowledgeRecord["status"]> = new Set(["active", "proposed", "conflict"]);
const norm = (s: string | undefined): string => (s ?? "").trim().toLowerCase();
const valueKey = (v: unknown): string => JSON.stringify(v ?? null);

function readRule(r: KnowledgeRecord): { key: string; target: string; value: unknown } | null {
  if (r.kind !== "rule" || !GROUP_STATUSES.has(r.status) || !r.binding.ruleKind) return null;
  const how = COMPARABLE[r.binding.ruleKind as RuleKindId];
  if (!how) return null;
  const blanks = r.binding.blanks ?? {};
  const target = how.target(blanks);
  if (target === null) return null;
  const scope = r.scope.level === "global" ? "global" : `${r.scope.level}:${norm(r.scope.target)}`;
  return { key: `${r.binding.ruleKind}|${scope}|${target}`, target, value: how.value(blanks) };
}

/** The groups of rules that set the same thing differently (active, held back or proposed), oldest member first. */
export function findConflicts(records: readonly KnowledgeRecord[]): ConflictGroup[] {
  const byKey = new Map<string, { group: ConflictGroup; values: Set<string>; firstAt: number }>();
  const sorted = [...records].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  for (const r of sorted) {
    const read = readRule(r);
    if (!read) continue;
    let slot = byKey.get(read.key);
    if (!slot) {
      slot = { group: { key: read.key, ruleKind: r.binding.ruleKind!, scope: r.scope, target: read.target, members: [], values: 0 }, values: new Set(), firstAt: r.createdAt };
      byKey.set(read.key, slot);
    }
    slot.group.members.push({ id: r.id, title: r.title, status: r.status, value: read.value });
    slot.values.add(valueKey(read.value));
  }
  return [...byKey.values()]
    .filter((s) => s.values.size > 1)
    .sort((a, b) => a.firstAt - b.firstAt || a.group.key.localeCompare(b.group.key))
    .map((s) => ({ ...s.group, values: s.values.size }));
}

/**
 * Holds back the active rules that disagree with another rule in force, and lets go the ones the code held back
 * whose disagreement is gone. "In force" = active, or held back by the code (`marked`). Returns the records whose
 * status changes (stamped `at`) and the ids the code now holds back.
 */
export function reconcileConflicts(records: readonly KnowledgeRecord[], marked: readonly string[], at: number): { changed: KnowledgeRecord[]; marked: string[] } {
  const marks = new Set(marked);
  const byId = new Map(records.map((r) => [r.id, r]));
  const inForce = (id: string): boolean => {
    const r = byId.get(id);
    return !!r && (r.status === "active" || (r.status === "conflict" && marks.has(id)));
  };
  const hold = new Set<string>();
  for (const g of findConflicts(records)) {
    const live = g.members.filter((m) => inForce(m.id));
    if (new Set(live.map((m) => valueKey(m.value))).size > 1) for (const m of live) hold.add(m.id);
  }
  const changed: KnowledgeRecord[] = [];
  for (const r of records) {
    if (r.status === "active" && hold.has(r.id)) {
      changed.push({ ...r, status: "conflict", updatedAt: at });
      marks.add(r.id);
    } else if (r.status === "conflict" && marks.has(r.id) && !hold.has(r.id)) {
      changed.push({ ...r, status: "active", updatedAt: at });
      marks.delete(r.id);
    } else if (r.status !== "conflict" && marks.has(r.id)) {
      marks.delete(r.id); // a person moved it on (settled, dropped, edited): no longer the code's
    }
  }
  for (const id of [...marks]) if (!byId.has(id)) marks.delete(id);
  return { changed, marked: [...marks].sort() };
}

// ── commands ───────────────────────────────────────────────────────────

const ConflictGroupSchema = z.object({
  key: z.string().describe("ruleKind | scope | target"),
  ruleKind: z.string().describe("the rule kind every member is bound to"),
  scope: ScopeSchema.describe("the scope every member has"),
  target: z.string().describe("what the members set, in words: setting …, metric …, parts …, every part"),
  members: z
    .array(
      z.object({
        id: z.string().describe("the record id"),
        title: z.string().describe("the record's title"),
        status: z.enum(RECORD_STATUSES).describe("active, conflict (held back), proposed …"),
        value: z.unknown().describe("the value this rule sets"),
      }),
    )
    .describe("every rule on the target, oldest first"),
  values: z.number().int().describe("how many different values the members set"),
});

export function registerConflictCommands(ctx: PluginContext, repo: KnowledgeRepo): void {
  ctx.commands.register(
    {
      name: "knowledge.conflicts",
      title: "Rules that disagree",
      description: "The groups of rules (active, held back or proposed) that set the same thing differently: the same rule kind, the same scope and the same target (setting.equals with the same setting, number.max with the same metric, prompt.maxWords with the same parts). Two active rules that disagree are both held back (status conflict) until a person settles the group; free sentences are never compared. The answer is complete.",
      params: z.object({}),
      result: z.object({
        groups: z.array(ConflictGroupSchema),
        total: z.number().int().describe("how many groups — all of them are listed"),
        heldBack: z.number().int().describe("how many rules are held back (status conflict); knowledge.rulesFor hands out none of them"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read",
    },
    async () => {
      const all = await repo.all();
      const groups = findConflicts(all);
      return { groups, total: groups.length, heldBack: all.filter((r) => r.kind === "rule" && r.status === "conflict").length };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.settle",
      title: "Settle a rule conflict",
      description: "Settle rules that disagree: keep one (it becomes active) and the others become replaced (kept in the store, handed out by no rule list, each noting what replaced it). A person's decision: refused for agents and plugins.",
      params: z.object({
        keepId: z.string().min(1).describe("the record to keep"),
        replaceIds: z.array(z.string().min(1)).min(1).describe("the records it replaces"),
      }),
      result: z.object({
        kept: z.string().describe("the record kept"),
        replaced: z.number().int().describe("records that became replaced"),
        stillInConflict: z.boolean().describe("true = another rule in force still disagrees with the one kept, so it is held back again"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
      risk: "change",
    },
    async ({ keepId, replaceIds }, cctx) => {
      personOnly(cctx.source, "settle a rule conflict");
      if (replaceIds.includes(keepId)) throw new KernelError("BAD_PARAMS", "The record kept cannot also be replaced.", "Leave the kept id out of replaceIds.");
      const keep = await repo.get(keepId);
      if (!keep) throw new KernelError("NOT_FOUND", `No knowledge record "${keepId}".`, "knowledge.conflicts lists the rules that disagree.");
      const replace = new Set(replaceIds);
      let replaced = 0;
      const stored = await repo.update([keepId, ...replaceIds], (r, at) => {
        if (r.id === keepId) return { ...r, status: "active", ...(r.acceptedAt === undefined ? { acceptedAt: at } : {}) };
        if (!replace.has(r.id) || r.status === "replaced") return null;
        replaced++;
        const note = `Replaced by "${keep.title}" (${keep.id}).`;
        return { ...r, status: "replaced", conflict: r.conflict ? `${r.conflict} · ${note}` : note };
      });
      const kept = stored.find((r) => r.id === keepId);
      return { kept: keepId, replaced, stillInConflict: kept?.status === "conflict" };
    },
  );
}
