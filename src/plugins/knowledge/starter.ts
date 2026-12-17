/**
 * The starter pack: about twenty rules written in plain words, each pointing
 * at the owner's lesson codes, with a scope and a filled binding. They are
 * seeded ONCE per install (`meta.starterSeeded`) and every one is PROPOSED —
 * none is active until a person accepts it.
 */
import { z } from "zod";
import { BindingSchema, RECORD_KINDS, ScopeSchema } from "../../kernel/protocol/harness";
import { checkedBinding } from "./binding";
import raw from "./starter.json";
import type { Draft } from "./importers";

const StarterSchema = z.object({
  id: z.string(),
  kind: z.enum(RECORD_KINDS),
  title: z.string(),
  text: z.string(),
  scope: ScopeSchema,
  binding: BindingSchema,
  codes: z.array(z.string()),
});

export interface StarterRule {
  id: string;
  draft: Draft;
}

/** parsed once; a rule kind's blanks are checked here too, so the file cannot drift from RULE_KINDS */
export const STARTER_RULES: StarterRule[] = z.array(StarterSchema).parse(raw).map((s) => ({
  id: s.id,
  draft: { kind: s.kind, title: s.title, text: s.text, words: [], scope: s.scope, binding: checkedBinding(s.binding), source: { file: "starter pack", codes: s.codes } },
}));
