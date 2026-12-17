/**
 * The lesson loop. A redo note, a client note or a failed check can become a
 * LESSON: `knowledge.proposeFrom` makes a `proposed` lesson whose
 * `source.ref` is "<kind>:<id>" (mark, note or verdict), so the same source
 * twice answers the proposal already made. The Knowledge tab's Lessons view
 * lists those proposals; a person accepts, edits (scope, binding, kind) or
 * drops them like any other.
 *
 * Then the loop counts: `knowledge.noteFired` (plugins and the system only —
 * the production plugin dispatches it) adds one to a rule's `fired` count
 * when a plan check names it, and to its `broken` count when a take failed a
 * check bound to it. The counts live in ONE meta row, `ruleCounts`; `ref`
 * names the incident, so the same incident counted twice counts once (the
 * last 200 refs of each rule are remembered). `knowledge.stats` answers them
 * per rule id.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { KnowledgeRecordSchema, ScopeSchema, type KnowledgeRecord } from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import type { KnowledgeRepo } from "./repo";

export const RULE_COUNTS = "ruleCounts";
export const LESSON_SOURCES = ["mark", "note", "verdict"] as const;
/** how many incident refs a rule remembers, newest kept */
export const SEEN_MAX = 200;

export interface RuleCount {
  fired: number;
  broken: number;
  lastAt: number;
  /** "<outcome>:<ref>" of the incidents counted, newest last */
  seen: string[];
}
export type RuleCounts = Record<string, RuleCount>;

/** a proposal that came from a mark, a note or a verdict (the Lessons inbox) */
export function isLessonProposal(r: Pick<KnowledgeRecord, "status" | "source">): boolean {
  return r.status === "proposed" && /^(mark|note|verdict):/.test(r.source.ref ?? "");
}

/** counts one incident for each rule (pure): a repeated "<outcome>:<ref>" of a rule is not counted again */
export function countIncident(counts: RuleCounts, ruleIds: readonly string[], outcome: "fired" | "broken", ref: string, at: number): { counts: RuleCounts; counted: string[]; repeated: string[] } {
  const next: RuleCounts = { ...counts };
  const counted: string[] = [];
  const repeated: string[] = [];
  const key = `${outcome}:${ref}`;
  for (const id of new Set(ruleIds)) {
    const cur = next[id] ?? { fired: 0, broken: 0, lastAt: 0, seen: [] };
    if (cur.seen.includes(key)) {
      repeated.push(id);
      continue;
    }
    next[id] = {
      fired: cur.fired + (outcome === "fired" ? 1 : 0),
      broken: cur.broken + (outcome === "broken" ? 1 : 0),
      lastAt: at,
      seen: [...cur.seen, key].slice(-SEEN_MAX),
    };
    counted.push(id);
  }
  return { counts: next, counted, repeated };
}

/** what knowledge.stats shows per rule */
export function countsView(counts: RuleCounts | undefined): Record<string, { fired: number; broken: number }> {
  const out: Record<string, { fired: number; broken: number }> = {};
  for (const [id, c] of Object.entries(counts ?? {})) out[id] = { fired: c.fired, broken: c.broken };
  return out;
}

const titleOf = (text: string): string => {
  const first = text.trim().split(/(?<=[.!?])\s+|\n/)[0]?.trim() ?? "";
  const t = first || text.trim();
  return t.length > 80 ? `${t.slice(0, 77).trimEnd()}…` : t;
};
/** YYYY-MM-DD in the computer's own time zone (the day the person sees) */
export function localDay(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function onlyPluginOrSystem(source: CommandSource): void {
  if (source !== "plugin" && source !== "system") {
    throw new KernelError("REJECTED", "Only the app counts when a rule fired or was broken.", "The production plugin reports it when a plan check names a rule or a take fails a check bound to one; knowledge.stats shows the counts.");
  }
}

export function registerLessonCommands(ctx: PluginContext, repo: KnowledgeRepo): void {
  ctx.commands.register(
    {
      name: "knowledge.proposeFrom",
      title: "Make a lesson from a note",
      description: "Turn a redo note, a client note or a failed check into a PROPOSED lesson for a person to review (the Lessons inbox). Its source is \"<kind>:<id>\"; the same source twice answers the proposal already made (created false). Nothing is active until a person accepts it.",
      params: z.object({
        from: z
          .object({
            kind: z.enum(LESSON_SOURCES).describe("what it comes from: a mark (a redo or reject with a note), a note, or a verdict (a failed check)"),
            id: z.string().min(1).describe("the mark's, note's or verdict's id"),
            text: z.string().trim().min(1).describe("the words of the note, or the check's summary"),
            planId: z.string().optional().describe("the plan it belongs to"),
          })
          .describe("the note, mark or verdict the lesson comes from"),
        scope: ScopeSchema.optional().describe("where the lesson applies; default global — a person re-scopes it in review"),
      }),
      result: z.object({
        id: z.string().describe("the lesson's id"),
        created: z.boolean().describe("false = this source already had a proposal"),
        status: z.string().describe("the record's status now (a person may have accepted or dropped it already)"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "change",
    },
    async ({ from, scope }) => {
      const ref = `${from.kind}:${from.id}`;
      let existing: KnowledgeRecord | undefined;
      // inside the write lane: two calls for the same source never both make a proposal
      const [made] = await repo.insert((current, at) => {
        existing = current.find((r) => r.source.ref === ref);
        if (existing) return [];
        return [
          KnowledgeRecordSchema.parse({
            id: newId("kn"),
            kind: "lesson",
            title: titleOf(from.text),
            text: from.text,
            words: from.kind === "verdict" ? [] : [{ quote: from.text, date: localDay(at) }],
            date: localDay(at),
            status: "proposed",
            scope: scope ?? { level: "global" },
            binding: { kind: "guidance", blanks: {} },
            source: { ref, codes: [], ...(from.planId ? { file: `plan ${from.planId}` } : {}) },
            createdAt: at,
            updatedAt: at,
          }),
        ];
      });
      const found = existing as KnowledgeRecord | undefined;
      if (found) return { id: found.id, created: false, status: found.status };
      return { id: made.id, created: true, status: made.status };
    },
  );

  ctx.commands.register(
    {
      name: "knowledge.noteFired",
      title: "Count a rule firing",
      description: "Count one incident for each named rule: fired = a plan check named it, broken = a take failed a check bound to it. ref names the incident; the same incident twice counts once. Only the app reports this (plugins and the system); knowledge.stats shows the counts.",
      params: z.object({
        ruleIds: z.array(z.string().min(1)).min(1).describe("the ids of the rules the incident names"),
        outcome: z.enum(["fired", "broken"]).describe("fired = a plan check named the rule; broken = a take failed a check bound to it"),
        ref: z.string().min(1).describe("what happened, as one id: a plan and slot, a verdict, a take"),
      }),
      result: z.object({
        counted: z.array(z.string()).describe("the rules whose count moved"),
        repeated: z.array(z.string()).describe("the rules this incident was already counted for"),
        unknown: z.array(z.string()).describe("ids that name no record"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
      risk: "change",
    },
    async ({ ruleIds, outcome, ref }, cctx) => {
      onlyPluginOrSystem(cctx.source);
      const known = new Set((await repo.all()).map((r) => r.id));
      const ids = [...new Set(ruleIds)];
      const unknown = ids.filter((id) => !known.has(id));
      const real = ids.filter((id) => known.has(id));
      let counted: string[] = [];
      let repeated: string[] = [];
      if (real.length > 0) {
        await repo.updateMeta<RuleCounts>(RULE_COUNTS, (cur, at) => {
          const out = countIncident(cur ?? {}, real, outcome, ref, at);
          counted = out.counted;
          repeated = out.repeated;
          return out.counted.length ? out.counts : null;
        });
      }
      return { counted, repeated, unknown };
    },
  );
}
