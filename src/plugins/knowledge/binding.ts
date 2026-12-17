/**
 * A binding says what enforces a record. When it names a rule kind (code with
 * blanks), the blanks must parse against that kind's schema — checked here, on
 * every write, so the store never holds a rule that no code could run.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { BindingSchema, RULE_KINDS, type KnowledgeRecord, type RuleKindId } from "../../kernel/protocol/harness";

type Binding = KnowledgeRecord["binding"];

/** Returns the binding with its blanks parsed (defaults filled in), or throws BAD_PARAMS saying which blank is wrong. */
export function checkedBinding(input: unknown): Binding {
  const parsed = BindingSchema.safeParse(input);
  if (!parsed.success) throw new KernelError("BAD_PARAMS", "The binding is not valid.", z.prettifyError(parsed.error));
  const b = parsed.data;
  if (b.ruleKind === undefined) return b;
  if (!Object.prototype.hasOwnProperty.call(RULE_KINDS, b.ruleKind)) {
    throw new KernelError("BAD_PARAMS", `"${b.ruleKind}" is not a rule kind.`, `The rule kinds are: ${Object.keys(RULE_KINDS).join(", ")} (knowledge.ruleKinds lists them with their blanks).`);
  }
  const kind = RULE_KINDS[b.ruleKind as RuleKindId];
  const blanks = kind.blanks.safeParse(b.blanks);
  if (!blanks.success) {
    throw new KernelError("BAD_PARAMS", `The blanks do not fit the rule kind "${b.ruleKind}" (${kind.label}).`, z.prettifyError(blanks.error));
  }
  return { ...b, blanks: blanks.data as Record<string, unknown> };
}
