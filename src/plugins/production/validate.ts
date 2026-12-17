/**
 * The plan check (FR-CHK-04) — pure. `validatePlan` judges a proposed set of
 * slots and references against the plan's script, its frozen playbook and the
 * ACTIVE rules, and answers EVERY fault at once (never just the first), so an
 * agent can fix a proposal in one round. Blocking faults make `ok` false;
 * warnings (`SAME_IDEA_TWICE`, `KNOWLEDGE_OFF`) never do.
 *
 * Rules arrive as knowledge records; only a record that is bound to a rule
 * kind whose blanks parse is enforced here (`prompt.forbids`,
 * `prompt.maxWords`, `slot.requiresRole`). The other kinds belong to the
 * moment a part is made, not to the plan's shape.
 */
import { RULE_KINDS, acceptsRole, slotKindOf, type KnowledgeRecord, type Playbook, type Reference, type Slot } from "../../kernel/protocol/harness";
import type { Script } from "./script";

export const FAULT_CODES = [
  "UNKNOWN_SLOT_KIND",
  "DUPLICATE_SLOT_ID",
  "UNKNOWN_REFERENCE",
  "ROLE_NOT_ACCEPTED",
  "ROLE_MISSING",
  "PRODUCT_WITHOUT_REFERENCE",
  "CHANGE_WITHOUT_END_FRAME",
  "PROMPT_TOO_LONG",
  "PROMPT_FORBIDDEN_WORD",
  "SCRIPT_MISMATCH",
  "SAME_IDEA_TWICE",
  "KNOWLEDGE_OFF",
] as const;
export type FaultCode = (typeof FAULT_CODES)[number];

/** faults that are advice: they are answered but never stop a proposal */
export const WARNING_CODES: readonly FaultCode[] = ["SAME_IDEA_TWICE", "KNOWLEDGE_OFF"];

export interface Fault {
  code: FaultCode;
  slotId?: string;
  message: string;
  /** the id of the knowledge rule that raised it */
  rule?: string;
  detail?: unknown;
}

export const isBlocking = (f: Fault): boolean => !WARNING_CODES.includes(f.code);

export interface ValidateInput {
  script: Script;
  references: Reference[];
  slots: Slot[];
  playbook: Playbook;
  rules: KnowledgeRecord[];
}

/** lower case, apostrophes removed, every other mark turned into a space, spaces collapsed */
export function normaliseWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/['\u2019\u2018`]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const wordsOf = (text: string): string[] => {
  const n = normaliseWords(text);
  return n === "" ? [] : n.split(" ");
};

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** whole-word, case-insensitive: "cure" does not match "secure" */
export function containsWord(text: string, word: string): boolean {
  const w = word.trim();
  if (w === "") return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const countWords = (text: string): number => text.split(/\s+/).filter((w) => w !== "").length;

type Bound<K extends keyof typeof RULE_KINDS> = { rule: KnowledgeRecord; blanks: ReturnType<(typeof RULE_KINDS)[K]["blanks"]["parse"]> };

/** the active rules of one kind whose blanks parse (a rule that does not parse is not enforced; the Knowledge tab shows it) */
function boundRules<K extends keyof typeof RULE_KINDS>(rules: KnowledgeRecord[], kind: K): Bound<K>[] {
  const out: Bound<K>[] = [];
  for (const rule of rules) {
    if (rule.status !== "active" || rule.binding.ruleKind !== kind) continue;
    const parsed = RULE_KINDS[kind].blanks.safeParse(rule.binding.blanks);
    if (parsed.success) out.push({ rule, blanks: parsed.data as Bound<K>["blanks"] });
  }
  return out;
}

const around = (words: string[], at: number): string => words.slice(at, at + 5).join(" ");

export function validatePlan(o: ValidateInput): { ok: boolean; faults: Fault[] } {
  const faults: Fault[] = [];
  const { playbook, slots, references } = o;
  const refIds = new Set(references.map((r) => r.id));

  const forbids = boundRules(o.rules, "prompt.forbids");
  const maxWords = boundRules(o.rules, "prompt.maxWords");
  const needRoles = boundRules(o.rules, "slot.requiresRole");

  const seen = new Set<string>();
  for (const slot of slots) {
    if (seen.has(slot.id)) faults.push({ code: "DUPLICATE_SLOT_ID", slotId: slot.id, message: `Two slots share the id "${slot.id}". Every slot needs its own id.` });
    seen.add(slot.id);

    const kind = slotKindOf(playbook, slot.kind);
    if (!kind) {
      faults.push({
        code: "UNKNOWN_SLOT_KIND",
        slotId: slot.id,
        message: `Slot ${slot.id} has the kind "${slot.kind}", which the playbook "${playbook.id}" does not have. Its kinds: ${playbook.slotKinds.map((k) => k.id).join(", ")}.`,
      });
    }

    // references: known, and of a role the kind accepts
    const roles = new Set<string>();
    for (const r of slot.refs) {
      roles.add(r.role);
      if (!refIds.has(r.refId)) faults.push({ code: "UNKNOWN_REFERENCE", slotId: slot.id, message: `Slot ${slot.id} uses the reference "${r.refId}", which the plan does not have. Add it to references first.`, detail: { refId: r.refId } });
      if (kind && !acceptsRole(kind, r.role)) {
        const accepted = [...new Set([...kind.roles.accepts, ...kind.roles.requires])];
        faults.push({
          code: "ROLE_NOT_ACCEPTED",
          slotId: slot.id,
          message: `Slot ${slot.id} (kind ${kind.id}) uses the reference "${r.refId}" as ${r.role}, but this kind accepts only: ${accepted.length ? accepted.join(", ") : "no references"}.`,
          detail: { refId: r.refId, role: r.role, accepts: accepted },
        });
      }
    }

    // roles the kind needs, then the rules that need one
    if (kind) {
      for (const need of kind.roles.requires) {
        if (!roles.has(need)) faults.push({ code: "ROLE_MISSING", slotId: slot.id, message: `Slot ${slot.id} (kind ${kind.id}) needs a ${need} reference and has none.`, detail: { role: need } });
      }
      for (const { rule, blanks } of needRoles) {
        if (blanks.slotKind !== kind.id) continue;
        if (blanks.when === "product" && !slot.product) continue;
        if (!roles.has(blanks.role) && !kind.roles.requires.includes(blanks.role)) {
          faults.push({ code: "ROLE_MISSING", slotId: slot.id, rule: rule.id, message: `Slot ${slot.id} needs a ${blanks.role} reference (rule: ${rule.title}).`, detail: { role: blanks.role } });
        }
      }
    }

    if (slot.product && !slot.refs.some((r) => r.role === "product")) {
      faults.push({ code: "PRODUCT_WITHOUT_REFERENCE", slotId: slot.id, message: `Slot ${slot.id} shows the product but has no reference with the role product.` });
    }

    if (slot.motion === "change") {
      const hasEndPart = kind?.parts.some((p) => p.kind === "end") ?? false;
      const end = slot.prompts.end;
      if (!end || end.trim() === "") {
        faults.push({
          code: "CHANGE_WITHOUT_END_FRAME",
          slotId: slot.id,
          message: hasEndPart || !kind ? `Slot ${slot.id} changes during the clip, so it needs an end frame prompt (prompts.end).` : `Slot ${slot.id} changes during the clip, but its kind (${kind.id}) has no end frame part, so the change cannot be made.`,
        });
      } else if (kind && !hasEndPart) {
        faults.push({ code: "CHANGE_WITHOUT_END_FRAME", slotId: slot.id, message: `Slot ${slot.id} has an end frame prompt, but its kind (${kind.id}) has no end frame part.` });
      }
    }

    // prompts
    for (const [part, prompt] of Object.entries(slot.prompts)) {
      const n = countWords(prompt);
      if (playbook.prompt.maxWords !== undefined && n > playbook.prompt.maxWords) {
        faults.push({ code: "PROMPT_TOO_LONG", slotId: slot.id, message: `The ${part} prompt of slot ${slot.id} has ${n} words; the playbook allows ${playbook.prompt.maxWords}.`, detail: { part, words: n, max: playbook.prompt.maxWords } });
      }
      for (const { rule, blanks } of maxWords) {
        if (blanks.parts && !blanks.parts.includes(part as never)) continue;
        if (n > blanks.n) faults.push({ code: "PROMPT_TOO_LONG", slotId: slot.id, rule: rule.id, message: `The ${part} prompt of slot ${slot.id} has ${n} words; a rule allows ${blanks.n} (${rule.title}).`, detail: { part, words: n, max: blanks.n } });
      }
      for (const word of playbook.prompt.forbid) {
        if (containsWord(prompt, word)) faults.push({ code: "PROMPT_FORBIDDEN_WORD", slotId: slot.id, message: `The ${part} prompt of slot ${slot.id} contains "${word}", which the playbook forbids.`, detail: { part, word } });
      }
      for (const { rule, blanks } of forbids) {
        if (blanks.parts && !blanks.parts.includes(part as never)) continue;
        for (const word of blanks.words) {
          if (containsWord(prompt, word)) faults.push({ code: "PROMPT_FORBIDDEN_WORD", slotId: slot.id, rule: rule.id, message: `The ${part} prompt of slot ${slot.id} contains "${word}", which a rule forbids (${rule.title}).`, detail: { part, word } });
        }
      }
    }
  }

  // the script rebuilt word for word, section by section (only sections that have a timed slot)
  const ordered = [...slots].sort((a, b) => a.order - b.order);
  for (const section of o.script.sections) {
    const timed = ordered.filter((s) => s.section === section.id && slotKindOf(playbook, s.kind)?.timed === true);
    if (timed.length === 0) continue;
    const expected = wordsOf(o.script.lines.filter((l) => l.section === section.id).map((l) => l.text).join(" "));
    const got = wordsOf(timed.map((s) => s.words).join(" "));
    let at = 0;
    while (at < expected.length && at < got.length && expected[at] === got[at]) at++;
    if (at < expected.length || at < got.length) {
      faults.push({
        code: "SCRIPT_MISMATCH",
        message: `The slots of section "${section.label}" do not rebuild its script word for word. They differ at word ${at + 1}: the script says "${around(expected, at) || "(the end)"}", the slots say "${around(got, at) || "(the end)"}".`,
        detail: { section: section.id, at, expected: around(expected, at), got: around(got, at) },
      });
    }
  }

  // advice: two neighbours with the same idea
  for (let i = 1; i < ordered.length; i++) {
    const a = normaliseWords(ordered[i - 1].idea);
    if (a !== "" && a === normaliseWords(ordered[i].idea)) {
      faults.push({ code: "SAME_IDEA_TWICE", slotId: ordered[i].id, message: `Slots ${ordered[i - 1].id} and ${ordered[i].id} have the same idea. Two shots in a row that show the same thing may feel flat.` });
    }
  }

  return { ok: !faults.some(isBlocking), faults };
}
