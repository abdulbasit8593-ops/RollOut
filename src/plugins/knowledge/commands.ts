/**
 * The knowledge.* commands (namespace `knowledge`): list, read and count the
 * records, import a file as PROPOSALS, propose one, and — person-only —
 * accept, drop and edit them; `knowledge.rulesFor` answers an agent the
 * ACTIVE rules that apply to its work; `knowledge.ruleKinds` lists the rule
 * kinds a person may bind a rule to. Every change goes through the repository
 * (whose writes announce `knowledge.changed`); a binding's blanks are checked
 * against its rule kind on every write.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import {
  BINDINGS,
  BindingSchema,
  KnowledgeRecordSchema,
  RECORD_KINDS,
  RECORD_STATUSES,
  RULE_KINDS,
  SCOPE_LEVELS,
  ScopeSchema,
  pageOf,
  pageSchema,
  type KnowledgeRecord,
} from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { checkedBinding } from "./binding";
import { readKnowledgeFile } from "./files";
import { personOnly } from "./guards";
import { parseImport, type Draft } from "./importers";
import type { KnowledgeRepo } from "./repo";
import { RULE_COUNTS, countsView, type RuleCounts } from "./lessons";
import { inScope } from "./scope";

const ScopeParam = ScopeSchema.describe("where the record applies: a level (global, provider, model, category, brand, product, project) and, except for global, the target (for example the brand's name)");
const BindingParam = BindingSchema.describe("what enforces the record: kind default / refusal / check / gate / guidance; a ruleKind (knowledge.ruleKinds) with its blanks when code enforces it");

const count = (items: readonly string[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const i of items) out[i] = (out[i] ?? 0) + 1;
  return out;
};
const isActiveRule = (r: KnowledgeRecord) => r.kind === "rule" && r.status === "active";
const guidanceOnly = (rules: KnowledgeRecord[]) => rules.filter((r) => r.binding.kind === "guidance").length;
const newestFirst = (a: KnowledgeRecord, b: KnowledgeRecord) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);

export function registerKnowledgeCommands(ctx: PluginContext, repo: KnowledgeRepo): void {
  ctx.commands.register(
    {
      name: "knowledge.list",
      title: "List knowledge records",
      description: "The facts, rules and lessons, newest first, as a page (total, returned and next say what is left). Filter by status (proposed, active …), kind, scope level and target, binding kind, or a search word in the title, text and codes.",
      params: z.object({
        status: z.enum(RECORD_STATUSES).optional().describe("only records with this status (proposed = waiting for a person)"),
        kind: z.enum(RECORD_KINDS).optional().describe("only facts, rules or lessons"),
        level: z.enum(SCOPE_LEVELS).optional().describe("only records scoped at this level"),
        target: z.string().optional().describe("only records whose scope target is this (case does not matter)"),
        binding: z.enum(BINDINGS).optional().describe("only records enforced this way"),
        query: z.string().optional().describe("a word or phrase searched in the title, the text and the source codes"),
        offset: z.number().int().min(0).optional().describe("the first record of the page (default 0)"),
        limit: z.number().int().min(1).max(500).optional().describe("records per page (default 100, at most 500)"),
      }),
      result: pageSchema(KnowledgeRecordSchema),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async (p) => {
      const q = p.query?.trim().toLowerCase();
      const hit = (await repo.all()).filter(
        (r) =>
          (p.status === undefined || r.status === p.status) &&
          (p.kind === undefined || r.kind === p.kind) &&
          (p.level === undefined || r.scope.level === p.level) &&
          (p.target === undefined || (r.scope.target ?? "").toLowerCase() === p.target.trim().toLowerCase()) &&
          (p.binding === undefined || r.binding.kind === p.binding) &&
          (!q || `${r.title}\n${r.text}\n${r.source.codes.join(" ")}`.toLowerCase().includes(q)),
      );
      return pageOf(hit.sort(newestFirst), p.offset, p.limit);
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.get",
      title: "Get a knowledge record",
      description: "One record, whole: title, text, the author's own words with dates, scope, binding, source codes, status and times.",
      params: z.object({ id: z.string().min(1).describe("the record id (knowledge.list)") }),
      result: KnowledgeRecordSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ id }) => {
      const r = await repo.get(id);
      if (!r) throw new KernelError("NOT_FOUND", `No knowledge record "${id}".`, "knowledge.list lists the records.");
      return r;
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.stats",
      title: "Knowledge counts",
      description: "How many records exist, counted by status, kind and binding; how many rules are active, and how many of those have only guidance (nothing but a sentence enforces them); and, per rule id, how often the rule fired (a plan check named it) and how often it was broken (a take failed a check bound to it).",
      params: z.object({}),
      result: z.object({
        total: z.number().int().describe("all records"),
        byStatus: z.record(z.string(), z.number().int()).describe("records per status"),
        byKind: z.record(z.string(), z.number().int()).describe("records per kind"),
        byBinding: z.record(z.string(), z.number().int()).describe("records per binding kind"),
        activeRules: z.number().int().describe("rules a person accepted"),
        guidanceOnly: z.number().int().describe("active rules whose only enforcement is a sentence of guidance"),
        ruleCounts: z
          .record(z.string(), z.object({ fired: z.number().int(), broken: z.number().int() }))
          .describe("per rule id: fired = how often a plan check named it, broken = how often a take failed a check bound to it (rules never counted are absent)"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async () => {
      const all = await repo.all();
      const active = all.filter(isActiveRule);
      const counts = await repo.meta<RuleCounts>(RULE_COUNTS);
      return {
        total: all.length,
        byStatus: count(all.map((r) => r.status)),
        byKind: count(all.map((r) => r.kind)),
        byBinding: count(all.map((r) => r.binding.kind)),
        activeRules: active.length,
        guidanceOnly: guidanceOnly(active),
        ruleCounts: countsView(counts),
      };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.import",
      risk: "change",
      title: "Import knowledge",
      description: "Read a rules/1 JSON file or a lessons markdown file and store every entry as a PROPOSED record — none is active until a person accepts it. An entry already stored (same ref, or the same lesson code) is skipped. Answers how many were created, skipped and found.",
      params: z.object({
        path: z.string().min(1).describe("the file's path on this computer"),
        format: z.enum(["auto", "rules-json", "lessons-md"]).optional().describe("auto (default) looks at the file; rules-json is the folder standard's rules.json; lessons-md is the lessons digest format"),
      }),
      result: z.object({
        created: z.number().int().describe("records stored as proposals"),
        skipped: z.number().int().describe("entries left out because the store already has them"),
        total: z.number().int().describe("entries the file holds"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ path, format }) => {
      const drafts = parseImport(await readKnowledgeFile(path), path, format ?? "auto");
      return importDrafts(repo, drafts);
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.propose",
      risk: "change",
      title: "Propose a knowledge record",
      description: "Add one fact, rule or lesson as a PROPOSAL for a person to review. A person accepts it later; until then it is not active and no rule list includes it.",
      params: z.object({
        kind: z.enum(RECORD_KINDS).describe("fact, rule or lesson"),
        title: z.string().min(1).describe("a short name for the record"),
        text: z.string().min(1).describe("the record itself, in plain words"),
        scope: ScopeParam,
        binding: BindingParam.optional().describe("what enforces it; default guidance (only a sentence)"),
        codes: z.array(z.string()).optional().describe("lesson codes this record comes from, for example WORK-001"),
      }),
      result: z.object({ id: z.string().describe("the new record's id") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async (p) => {
      const at = Date.now();
      const record = KnowledgeRecordSchema.parse({
        id: newId("kn"),
        kind: p.kind,
        title: p.title.trim(),
        text: p.text.trim(),
        words: [],
        status: "proposed",
        scope: p.scope,
        binding: checkedBinding(p.binding ?? { kind: "guidance" }),
        source: { codes: p.codes ?? [] },
        createdAt: at,
        updatedAt: at,
      });
      await repo.put([record]);
      return { id: record.id };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.accept",
      risk: "change",
      title: "Accept knowledge records",
      description: "Make proposed records active. A person's decision: refused for agents and plugins (\"Only a person can accept knowledge in the app.\"). Records already active stay as they are.",
      params: z.object({ ids: z.array(z.string().min(1)).min(1).describe("the ids of the records to accept") }),
      result: z.object({ accepted: z.number().int().describe("records that became active") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ ids }, cctx) => {
      personOnly(cctx.source, "accept knowledge");
      let accepted = 0;
      await repo.update(ids, (r, at) => {
        if (r.status === "active") return null;
        accepted++;
        return { ...r, status: "active", acceptedAt: at };
      });
      return { accepted };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.drop",
      risk: "change",
      title: "Drop knowledge records",
      description: "Mark records dropped: they stay in the store and in the list, but no rule list includes them. Nothing is deleted. A person's decision: refused for agents and plugins.",
      params: z.object({
        ids: z.array(z.string().min(1)).min(1).describe("the ids of the records to drop"),
        reason: z.string().optional().describe("why, in a few words (written to the Terminal; the record keeps no reason)"),
      }),
      result: z.object({ dropped: z.number().int().describe("records that were marked dropped") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ ids, reason }, cctx) => {
      personOnly(cctx.source, "drop knowledge");
      let dropped = 0;
      await repo.update(ids, (r) => {
        if (r.status === "dropped") return null;
        dropped++;
        return { ...r, status: "dropped" };
      });
      if (dropped > 0) ctx.log.info(`${dropped} knowledge record${dropped === 1 ? "" : "s"} dropped${reason ? `: ${reason}` : ""}`);
      return { dropped };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.update",
      risk: "change",
      title: "Edit a knowledge record",
      description: "Change a record's title, text, kind, scope, binding or status (a lesson becomes a rule by its kind). A binding that names a rule kind must fill its blanks as that kind asks (BAD_PARAMS says which blank is wrong). A person's decision: refused for agents and plugins.",
      params: z.object({
        id: z.string().min(1).describe("the record id"),
        patch: z
          .object({
            title: z.string().min(1).optional().describe("the new title"),
            text: z.string().min(1).optional().describe("the new text"),
            kind: z.enum(RECORD_KINDS).optional().describe("the new kind: a lesson a person accepts as a rule becomes kind rule"),
            scope: ScopeSchema.optional().describe("the new scope: level and target"),
            binding: BindingSchema.optional().describe("the new binding; the rule kind's blanks are checked"),
            status: z.enum(RECORD_STATUSES).optional().describe("the new status"),
          })
          .describe("only the fields to change"),
      }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ id, patch }, cctx) => {
      personOnly(cctx.source, "edit knowledge");
      const binding = patch.binding ? checkedBinding(patch.binding) : undefined;
      await repo.update([id], (r, at) => ({
        ...r,
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        ...(patch.text !== undefined ? { text: patch.text.trim() } : {}),
        ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
        ...(patch.scope ? { scope: patch.scope } : {}),
        ...(binding ? { binding } : {}),
        ...(patch.status !== undefined ? { status: patch.status, ...(patch.status === "active" && r.acceptedAt === undefined ? { acceptedAt: at } : {}) } : {}),
      }));
      return { ok: true as const };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.rulesFor",
      title: "Rules for a piece of work",
      description: "The ACTIVE rules that apply to a piece of work: every global rule, plus the rules scoped to the project, brand, category, provider, model or product you name. Proposed, dropped and replaced records are never included, nor a rule held back because it disagrees with another (heldBack counts them; knowledge.conflicts shows them). Says how many of the rules have only guidance. The answer is complete.",
      params: z.object({
        project: z.string().optional().describe("the project id or name"),
        brand: z.string().optional().describe("the brand's name"),
        category: z.string().optional().describe("the ad category, for example broll-only"),
        provider: z.string().optional().describe("the generation provider id"),
        model: z.string().optional().describe("the app model id"),
        product: z.string().optional().describe("the product's name"),
        stage: z.string().optional().describe("a stage id: leaves out guidance written for another stage"),
      }),
      result: z.object({
        rules: z.array(KnowledgeRecordSchema),
        total: z.number().int().describe("how many rules apply — all of them are listed"),
        guidanceOnly: z.number().int().describe("how many of them are enforced by nothing but a sentence"),
        heldBack: z.number().int().describe("rules in scope held back because they disagree with another rule — none of them is listed until a person settles the conflict"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async (q) => {
      const fits = (r: KnowledgeRecord) => inScope(r, q) && (q.stage === undefined || r.binding.stage === undefined || r.binding.stage === q.stage);
      const all = await repo.all();
      const rules = all.filter(isActiveRule).filter(fits).sort(newestFirst);
      const heldBack = all.filter((r) => r.kind === "rule" && r.status === "conflict" && fits(r)).length;
      return { rules, total: rules.length, guidanceOnly: guidanceOnly(rules), heldBack };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.ruleKinds",
      title: "List rule kinds",
      description: "The rule kinds a rule can be bound to: code with blanks, each with a label and the JSON Schema of its blanks. Binding a rule means choosing a kind and filling its blanks.",
      params: z.object({}),
      result: z.object({ kinds: z.array(z.object({ id: z.string(), label: z.string(), blanks: z.record(z.string(), z.unknown()).describe("the blanks as a JSON Schema") })) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    () => ({
      kinds: Object.entries(RULE_KINDS).map(([id, k]) => ({ id, label: k.label, blanks: z.toJSONSchema(k.blanks) as Record<string, unknown> })),
    }),
  );
}

/** stores drafts as proposals; an entry whose ref, or whose lesson's first code, is already stored (or came earlier in the same file) is skipped */
export async function importDrafts(repo: KnowledgeRepo, drafts: Draft[]): Promise<{ created: number; skipped: number; total: number }> {
  const existing = await repo.all();
  const refs = new Set(existing.map((r) => r.source.ref).filter((x): x is string => !!x));
  const codes = new Set(existing.filter((r) => r.kind === "lesson").map((r) => r.source.codes[0]).filter((x): x is string => !!x));
  const at = Date.now();
  const fresh: KnowledgeRecord[] = [];
  for (const d of drafts) {
    const ref = d.source.ref;
    const code = d.kind === "lesson" ? d.source.codes[0] : undefined;
    if ((ref && refs.has(ref)) || (code && codes.has(code))) continue;
    if (ref) refs.add(ref);
    if (code) codes.add(code);
    fresh.push(KnowledgeRecordSchema.parse({ ...d, id: newId("kn"), status: "proposed", createdAt: at, updatedAt: at }));
  }
  await repo.put(fresh);
  return { created: fresh.length, skipped: drafts.length - fresh.length, total: drafts.length };
}
