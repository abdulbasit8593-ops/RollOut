/**
 * The harness layer's shared data model: the plan of record (playbooks,
 * plans, slots, takes, marks), checks (verdicts, subjects) and knowledge
 * (records, scopes, bindings, rule kinds). PROTOCOL: pure zod, no DOM,
 * no Tauri, no plugin imports. The `production`, `verify` and `knowledge`
 * plugins read and write these shapes; they talk to each other only
 * through commands and hub events.
 */
import { z } from "zod";
import { MediaHandleSchema } from "./media";
import { COMMAND_SOURCES, PRICE_UNITS } from "./commands";

// ── words ──────────────────────────────────────────────────────────────
export const REF_ROLES = ["cast", "product", "place", "style", "master"] as const;
export const RefRoleSchema = z
  .enum(REF_ROLES)
  .describe("what a reference is FOR: cast (a person or animal), product, place, style (a look or a reference-ad shot), master (the frame every other frame edits)");
export type RefRole = (typeof REF_ROLES)[number];

export const PART_KINDS = ["image", "frame", "end", "video", "line", "extra"] as const;
export const PartKindSchema = z
  .enum(PART_KINDS)
  .describe("what is made for a slot: image (a sheet or still), frame (start frame), end (end frame), video (a b-roll clip), line (an avatar line take), extra (an upload, 4K copy or cleaned picture kept from an imported kit)");
export type PartKind = (typeof PART_KINDS)[number];

export const MOTIONS = ["still", "move", "change"] as const;
export const SECTION_KINDS = ["hook", "body", "cta", "other"] as const;
export const CHECK_ANSWERS = ["PASS", "FAIL", "UNSURE", "NOT_CHECKED"] as const;
export type CheckAnswer = (typeof CHECK_ANSWERS)[number];
export const MARK_KINDS = ["pick", "approve", "redo", "reject", "clear", "note", "answer"] as const;
export const MARK_BY = ["person", "agent", "trust", "kit"] as const;
export const GATE_STATES = ["open", "waiting", "passed"] as const;

// ── playbooks (playbook/1) ─────────────────────────────────────────────
export const PlaybookPartSchema = z.object({
  kind: PartKindSchema,
  stage: z.string().describe("the stage that makes this part"),
  takes: z.number().int().min(1).max(4).default(2).describe("takes per request"),
  checks: z.array(z.string()).default([]).describe("check ids (verify plugin) that run on every arriving take"),
  after: z.array(PartKindSchema).default([]).describe("parts of the same slot a person must approve before this part may be made"),
  repairs: z.number().int().min(0).max(10).optional().describe("how many repairs an agent may make of a failed take of this part before the slot waits for a person (default 2)"),
});
export const SlotKindSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/).describe("slot kind id, e.g. broll"),
  label: z.string(),
  group: z.string().describe("the Storyboard group this kind is drawn in"),
  parts: z.array(PlaybookPartSchema).min(1),
  roles: z
    .object({ accepts: z.array(RefRoleSchema).default([]), requires: z.array(RefRoleSchema).default([]) })
    .default({ accepts: [], requires: [] }),
  silent: z.boolean().default(true).describe("nobody may speak in this kind's video (b-rolls)"),
  timed: z.boolean().default(true).describe("drawn on the ad's time strip"),
});
export const StageSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  label: z.string(),
  gate: z.boolean().default(true).describe("the work stops here until a person passes the gate"),
});
export const PlaybookSchema = z.object({
  schema: z.literal("playbook/1"),
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  version: z.number().int().min(1),
  label: z.string(),
  category: z.string().describe("the ad category this playbook makes"),
  description: z.string().default(""),
  projectCategories: z
    .array(z.string())
    .default([])
    .describe("the project categories (the gate's list: Ai UGC, Claymation …) a person may open for this playbook; none = the playbook opens no category by itself"),
  stages: z.array(StageSchema).min(1),
  groups: z.array(z.object({ id: z.string(), label: z.string() })).min(1),
  slotKinds: z.array(SlotKindSchema).min(1),
  prompt: z
    .object({ maxWords: z.number().int().positive().optional(), forbid: z.array(z.string()).default([]) })
    .default({ forbid: [] }),
  format: z
    .object({ aspect: z.string().default("9:16"), width: z.number().int().positive().optional(), height: z.number().int().positive().optional() })
    .default({ aspect: "9:16" }),
  provider: z.string().optional().describe("default generation provider id"),
  models: z.record(z.string(), z.string()).default({}).describe("part kind → default app model id"),
});
export type Playbook = z.infer<typeof PlaybookSchema>;
export type SlotKind = z.infer<typeof SlotKindSchema>;

// ── the plan of record (plan/1) ────────────────────────────────────────
export const ScriptSectionSchema = z.object({ id: z.string(), label: z.string(), kind: z.enum(SECTION_KINDS) });
export const ScriptLineSchema = z.object({
  id: z.string(),
  section: z.string(),
  text: z.string(),
  seconds: z.number().nonnegative().optional(),
  start: z.number().nonnegative().optional(),
});
export const ScriptSchema = z.object({
  source: z.string().describe("which file or document the script came from (shown at the script gate)"),
  firstLine: z.string(),
  confirmedAt: z.number().optional().describe("when a person confirmed this is the script; absent = the gate is waiting"),
  sections: z.array(ScriptSectionSchema),
  lines: z.array(ScriptLineSchema),
});
/** one "this reference is wrong" record: what, when, by whom; a person's clear stamps it (`clearedAt` / `clearedBy`) — never removed */
export const ReferenceFaultSchema = z.object({
  note: z.string().describe("what is wrong with the reference"),
  at: z.number().describe("when it was marked faulty"),
  by: z.enum(MARK_BY).describe("who marked it"),
  clearedAt: z.number().optional().describe("when a person cleared it (it was right after all, or replaced); absent = it stands"),
  clearedBy: z.enum(MARK_BY).optional().describe("who cleared it (always a person)"),
});
export type ReferenceFault = z.infer<typeof ReferenceFaultSchema>;
export const ReferenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: RefRoleSchema,
  handle: MediaHandleSchema.optional(),
  note: z.string().optional(),
  faulty: ReferenceFaultSchema.extend({
    earlier: z.array(ReferenceFaultSchema).optional().describe("the cleared records before this one, oldest first (a reference marked faulty again keeps them)"),
  })
    .optional()
    .describe("set when someone marked this reference faulty (plan.markReferenceFaulty): what is wrong with it, when, by whom; only a person clears it, which stamps the record (clearedAt) and keeps it — the reference is faulty while the newest record is not cleared (`isFaultyRef`)"),
});
export const SlotRefSchema = z.object({ refId: z.string(), role: RefRoleSchema });
export const SlotSchema = z.object({
  id: z.string(),
  section: z.string().describe("the script section (hook or body) this slot belongs to"),
  kind: z.string().describe("a slot kind id of the plan's pinned playbook"),
  order: z.number(),
  words: z.string().default("").describe("the words of the script this slot covers"),
  idea: z.string().default("").describe("what we want, in plain words"),
  why: z.string().default(""),
  motion: z.enum(MOTIONS).optional(),
  product: z.boolean().default(false).describe("the product is on screen"),
  start: z.number().nonnegative().optional().describe("seconds from the start of the ad"),
  seconds: z.number().nonnegative().optional(),
  refs: z.array(SlotRefSchema).default([]),
  prompts: z.record(z.string(), z.string()).default({}).describe("part kind → prompt"),
  models: z.record(z.string(), z.string()).default({}).describe("part kind → app model id"),
  lineId: z.string().optional(),
  needsPerson: z
    .array(z.object({ part: PartKindSchema, at: z.number() }))
    .optional()
    .describe("the parts of this slot that wait for a person: an agent used its repairs (plan.repair); any person's mark on the part clears it"),
});
export const GateSchema = z.object({
  state: z.enum(GATE_STATES),
  at: z.number().optional(),
  requestedBy: z.enum(["person", "agent"]).optional(),
  requestedAt: z.number().optional(),
  forced: z.boolean().optional(),
});
export const TrustSchema = z.object({ on: z.boolean(), at: z.number() });
export const PlanSchema = z.object({
  schema: z.literal("plan/1"),
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  brand: z.string().optional(),
  category: z.string(),
  playbook: z.object({ id: z.string(), version: z.number().int(), frozen: PlaybookSchema }),
  provider: z.string().optional().describe("generation provider id for this plan"),
  readOnly: z.boolean().default(false),
  archived: z.boolean().default(false),
  source: z.object({ kind: z.enum(["kit", "new"]), path: z.string().optional(), at: z.number() }),
  script: ScriptSchema,
  references: z.array(ReferenceSchema).default([]),
  slots: z.array(SlotSchema).default([]),
  gates: z.record(z.string(), GateSchema).default({}),
  trust: z.record(z.string(), TrustSchema).default({}),
  canvases: z.record(z.string(), z.string()).default({}).describe("script section id → derived canvas id"),
  createdAt: z.number(),
  updatedAt: z.number(),
  rev: z.number().int().default(0),
});
export type Plan = z.infer<typeof PlanSchema>;
export type Slot = z.infer<typeof SlotSchema>;
export type Reference = z.infer<typeof ReferenceSchema>;

export const TakeSchema = z.object({
  id: z.string(),
  planId: z.string(),
  slotId: z.string(),
  part: PartKindSchema,
  n: z.number().int().min(1).describe("take number within (slot, part), oldest first"),
  kind: z.enum(["image", "video", "audio"]),
  status: z.enum(["arrived", "missing", "failed"]),
  handle: MediaHandleSchema.optional(),
  diskPath: z.string().optional().describe("a copy on disk the workers can read"),
  prompt: z.string().optional(),
  model: z.string().optional(),
  settings: z.record(z.string(), z.unknown()).default({}),
  refsUsed: z.array(z.string()).default([]).describe("reference ids, and take ids of start / end frames"),
  cost: z.object({ amount: z.number().nullable(), unit: z.enum(PRICE_UNITS), simulated: z.boolean().default(false) }).optional(),
  runId: z.string().optional(),
  requestKey: z.string().optional(),
  provider: z.object({ id: z.string(), mediaId: z.string().optional() }).optional(),
  source: z.enum(["kit", "replay", "provider", "upload"]),
  width: z.number().optional(),
  height: z.number().optional(),
  durationSec: z.number().optional(),
  createdAt: z.number(),
  kit: z.record(z.string(), z.unknown()).optional().describe("an imported kit's own records for this take, kept as they were"),
  madeBy: z
    .object({ source: z.enum(COMMAND_SOURCES), session: z.string().optional() })
    .optional()
    .describe("who asked for this take: the command's source, and the agent's session when an agent did"),
  repair: z.object({ of: z.string(), try: z.number().int().min(1) }).optional().describe("set on a repair (plan.repair): the failed take it repairs and which repair of the part this is"),
});
export type Take = z.infer<typeof TakeSchema>;

export const MarkSchema = z.object({
  id: z.string(),
  planId: z.string(),
  slotId: z.string(),
  part: PartKindSchema,
  takeId: z.string().optional(),
  kind: z.enum(MARK_KINDS),
  by: z.enum(MARK_BY),
  note: z.string().optional(),
  at: z.number(),
  stage: z.string().optional(),
  ms: z.number().nonnegative().optional().describe("how long the take was on show before the mark, in milliseconds"),
});
export type Mark = z.infer<typeof MarkSchema>;
export type MarkBy = (typeof MARK_BY)[number];

// ── checks ─────────────────────────────────────────────────────────────
export const EvidenceSchema = z.object({
  label: z.string(),
  value: z.string().optional(),
  path: z.string().optional().describe("a picture on disk: a crop, a side-by-side, a frame sheet"),
});
export const CheckExpectSchema = z.object({
  seconds: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  aspect: z.string().optional(),
  startFramePath: z.string().optional().describe("the APPROVED start frame on disk"),
  words: z.string().optional().describe("the words the take must say"),
  silent: z.boolean().optional().describe("nobody may speak"),
});
export const VerdictSchema = z.object({
  id: z.string(),
  planId: z.string(),
  takeId: z.string(),
  checkId: z.string(),
  checkVersion: z.number().int(),
  answer: z.enum(CHECK_ANSWERS),
  summary: z.string(),
  evidence: z.array(EvidenceSchema).default([]),
  notCovered: z.array(z.string()).default([]).describe("what this check did not look at"),
  measured: z.record(z.string(), z.unknown()).default({}),
  at: z.number(),
  runId: z.string().optional(),
  exampleId: z.string().optional().describe("set when the verdict is on a known example, not a real take"),
  subjectPath: z.string().optional().describe("the file the check looked at (the subject's path); a verdict on a file that is not the take's own copy never stands for the take"),
  subjectExpect: CheckExpectSchema.optional().describe("what the check judged against (the subject's expect); a verdict whose expectations are not what the plan expects of the take today never stands for the take"),
});
export type Verdict = z.infer<typeof VerdictSchema>;
export const CheckSubjectSchema = z.object({
  planId: z.string(),
  takeId: z.string(),
  slotId: z.string(),
  part: PartKindSchema,
  kind: z.enum(["image", "video", "audio"]),
  path: z.string().describe("a disk path the worker can read"),
  expect: CheckExpectSchema.default({}),
});
export type CheckSubject = z.infer<typeof CheckSubjectSchema>;

// ── knowledge ──────────────────────────────────────────────────────────
export const SCOPE_LEVELS = ["global", "provider", "model", "category", "brand", "product", "project"] as const;
export const BINDINGS = ["default", "refusal", "check", "gate", "guidance"] as const;
export const RECORD_KINDS = ["fact", "rule", "lesson"] as const;
export const RECORD_STATUSES = ["proposed", "active", "conflict", "replaced", "dropped"] as const;
export const ScopeSchema = z.object({ level: z.enum(SCOPE_LEVELS), target: z.string().optional() });
export const BindingSchema = z.object({
  kind: z.enum(BINDINGS),
  ruleKind: z.string().optional().describe("a RULE_KINDS id when the binding is enforced by code"),
  blanks: z.record(z.string(), z.unknown()).default({}),
  stage: z.string().optional().describe("the stage a guidance sentence belongs to"),
});
export const QuoteSchema = z.object({ quote: z.string(), date: z.string().optional() });
export const KnowledgeRecordSchema = z.object({
  id: z.string(),
  kind: z.enum(RECORD_KINDS),
  title: z.string(),
  text: z.string(),
  words: z.array(QuoteSchema).default([]).describe("the author's own words, with dates"),
  date: z.string().optional().describe("YYYY-MM-DD"),
  status: z.enum(RECORD_STATUSES),
  scope: ScopeSchema,
  binding: BindingSchema,
  source: z.object({ file: z.string().optional(), ref: z.string().optional(), codes: z.array(z.string()).default([]) }).default({ codes: [] }),
  conflict: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  acceptedAt: z.number().optional(),
});
export type KnowledgeRecord = z.infer<typeof KnowledgeRecordSchema>;

/** The rule kinds: code with blanks. Binding a rule = choosing a kind and filling its blanks (a person does it). */
export const RULE_KINDS = {
  "prompt.forbids": {
    label: "a prompt may not contain these words",
    blanks: z.object({ words: z.array(z.string()).min(1), parts: z.array(PartKindSchema).optional() }),
  },
  "prompt.maxWords": {
    label: "a prompt may have at most this many words",
    blanks: z.object({ n: z.number().int().positive(), parts: z.array(PartKindSchema).optional() }),
  },
  "slot.requiresRole": {
    label: "a slot of this kind needs a reference with this role",
    blanks: z.object({ slotKind: z.string(), role: RefRoleSchema, when: z.enum(["always", "product"]).default("always") }),
  },
  "part.requiresApproved": {
    label: "this part may not start before that part is approved",
    blanks: z.object({ part: PartKindSchema, before: PartKindSchema }),
  },
  "setting.equals": {
    label: "this setting must equal this value",
    blanks: z.object({ setting: z.string(), value: z.union([z.string(), z.number(), z.boolean()]) }),
  },
  "number.max": {
    label: "this number must stay under this limit",
    blanks: z.object({ metric: z.string(), limit: z.number() }),
  },
} as const;
export type RuleKindId = keyof typeof RULE_KINDS;

/** A complete-or-says-what-it-left-out list answer (FR-AGT-06), used by every list command of the harness plugins. */
export interface Page<T> {
  items: T[];
  total: number;
  returned: number;
  offset: number;
  next: { offset: number; limit: number } | null;
}
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int().describe("how many exist"),
    returned: z.number().int().describe("how many are in this answer"),
    offset: z.number().int(),
    next: z.object({ offset: z.number().int(), limit: z.number().int() }).nullable().describe("pass these to get the rest; null = nothing left"),
  });
}
export function pageOf<T>(all: readonly T[], offset = 0, limit = 100, max = 500): Page<T> {
  const lim = Math.max(1, Math.min(limit, max));
  const off = Math.max(0, Math.min(offset, all.length));
  const items = all.slice(off, off + lim);
  const end = off + items.length;
  return { items, total: all.length, returned: items.length, offset: off, next: end < all.length ? { offset: end, limit: lim } : null };
}

/** Helpers every plugin uses (pure). */
export function acceptsRole(kind: SlotKind, role: RefRole): boolean {
  return kind.roles.accepts.includes(role) || kind.roles.requires.includes(role);
}
export function slotKindOf(playbook: Playbook, kindId: string): SlotKind | undefined {
  return playbook.slotKinds.find((k) => k.id === kindId);
}
export function partSpecOf(playbook: Playbook, kindId: string, part: PartKind) {
  return slotKindOf(playbook, kindId)?.parts.find((p) => p.kind === part);
}

// ── brand packs and product truth (brand/1) ────────────────────────────
/** What a product fact is about: its size against something held, the exact printed label line, how it is used, how its name is said, words a prompt must / must not hold, how it looks. */
export const FACT_KEYS = ["size.ratio", "label.line", "usage", "say.as", "prompt.must", "prompt.mustNot", "look"] as const;
export type FactKey = (typeof FACT_KEYS)[number];
/** What a `size.ratio` fact measures the product against. */
export const SIZE_AGAINST = ["hand", "head", "thumb", "finger", "other"] as const;
export const FactEvidenceSchema = z.object({
  path: z.string().optional().describe("a photo or file on disk that shows the fact"),
  handle: MediaHandleSchema.optional().describe("a stored picture that shows the fact"),
  from: z.string().describe("who gave it: the client, the owner, a measurement"),
  validFrom: z.string().optional().describe("YYYY-MM-DD"),
  note: z.string().optional().describe("anything else a person should know about the evidence"),
});
export type FactEvidence = z.infer<typeof FactEvidenceSchema>;
/** The value of a `size.ratio` fact: the product is `ratio` times the size of `against`, give or take `tolerance` (a share, 0.15 = 15 %). */
export const SizeRatioSchema = z.object({
  ratio: z.number().positive().describe("the product's size divided by the size of what it is held against"),
  against: z.enum(SIZE_AGAINST).describe("what the product is measured against"),
  tolerance: z.number().min(0).max(1).default(0.15).describe("how far off a picture may be, as a share (0.15 = 15 %)"),
});
export type SizeRatio = z.infer<typeof SizeRatioSchema>;
export const ProductFactSchema = z.object({
  id: z.string(),
  key: z.enum(FACT_KEYS),
  value: z.unknown().describe("size.ratio: { ratio: number, against: SIZE_AGAINST, tolerance?: number (default 0.15) }; label.line: the exact printed line; others: a string"),
  evidence: FactEvidenceSchema.nullable(),
  status: z.enum(["proposed", "confirmed"]),
  createdAt: z.number(),
  confirmedAt: z.number().optional(),
});
export type ProductFact = z.infer<typeof ProductFactSchema>;
export const ProductSchema = z.object({ id: z.string(), name: z.string(), facts: z.array(ProductFactSchema).default([]) });
export type Product = z.infer<typeof ProductSchema>;
export const BrandAccountSchema = z.object({ providerId: z.string(), account: z.string() });
export type BrandAccount = z.infer<typeof BrandAccountSchema>;
export const BrandPackSchema = z.object({
  schema: z.literal("brand/1"),
  id: z.string(),
  name: z.string(),
  products: z.array(ProductSchema).default([]),
  accounts: z.array(BrandAccountSchema).default([]),
  edit: z.object({ speed: z.number().default(1.04), noRepeat: z.boolean().default(true) }).default({ speed: 1.04, noRepeat: true }),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type BrandPack = z.infer<typeof BrandPackSchema>;

/** A fact may drive a check only when it is confirmed AND has evidence (who gave it, at least). */
/** Is the reference marked faulty now? (its newest fault record stands: not cleared by a person) */
export function isFaultyRef(r: Pick<Reference, "faulty">): boolean {
  return r.faulty !== undefined && r.faulty.clearedAt === undefined;
}
export function factUsable(f: ProductFact): boolean {
  return f.status === "confirmed" && f.evidence !== null && f.evidence.from.trim() !== "";
}

// ── notes, the brief and reference ads (note/1, brief/1, refad/1) ──────
/** Who a note is from: the client (through the person), the person, a redo mark's note, an agent, or a check (a faulty reference). */
export const NOTE_FROM = ["client", "person", "redo", "agent", "check"] as const;
export type NoteFrom = (typeof NOTE_FROM)[number];
/** What a note is about. */
export const NOTE_KINDS = ["picture", "text", "timing", "sound", "other"] as const;
export const NOTE_STATES = ["open", "answered", "done"] as const;
export type NoteState = (typeof NOTE_STATES)[number];
/** Where in the ad a note points: some slots, and / or a stretch of the script's words (word numbers, from 0). */
export const NoteRangeSchema = z.object({
  slotIds: z.array(z.string()).optional().describe("the slots the note is about"),
  fromWord: z.number().int().nonnegative().optional().describe("the first script word the note is about, counted from 0"),
  toWord: z.number().int().nonnegative().optional().describe("the last script word the note is about, counted from 0"),
});
/** A note that must be answered: open until someone answers it, done when a person closes it. */
export const NoteSchema = z.object({
  schema: z.literal("note/1"),
  id: z.string(),
  projectId: z.string(),
  planId: z.string().optional(),
  slotId: z.string().optional(),
  takeId: z.string().optional(),
  from: z.enum(NOTE_FROM),
  kind: z.enum(NOTE_KINDS).default("other"),
  text: z.string(),
  range: NoteRangeSchema.optional(),
  meaning: z.string().optional(),
  answers: z.array(z.object({ text: z.string(), by: z.enum(MARK_BY), at: z.number(), session: z.string().optional() })).default([]),
  state: z.enum(NOTE_STATES).default("open"),
  at: z.number(),
  by: z.enum(MARK_BY),
});
export type Note = z.infer<typeof NoteSchema>;
/** One project's brief: the client's brief as written, and ONE box of instructions for the agent. */
export const BriefSchema = z.object({
  schema: z.literal("brief/1"),
  projectId: z.string(),
  clientBrief: z.string().default(""),
  agentInstructions: z.string().default(""),
  updatedAt: z.number(),
});
export type Brief = z.infer<typeof BriefSchema>;
/** A reference ad: a finished ad to learn from, with its shots, its words and its beats (what each stretch shows and why). */
export const RefAdSchema = z.object({
  schema: z.literal("refad/1"),
  id: z.string(),
  projectId: z.string(),
  path: z.string(),
  name: z.string(),
  durationSec: z.number().optional(),
  shots: z.array(z.object({ start: z.number(), end: z.number(), keyframePath: z.string().optional() })).default([]),
  words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })).default([]),
  beats: z.array(z.object({ id: z.string(), start: z.number(), end: z.number(), words: z.string(), shows: z.string().default(""), purpose: z.string().default("") })).default([]),
  at: z.number(),
});
export type RefAd = z.infer<typeof RefAdSchema>;
