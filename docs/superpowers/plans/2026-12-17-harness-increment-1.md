# The harness, first increment — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task is done by ONE agent in its OWN git worktree (see "How a task is run"). Read **Global constraints** and **Shared contracts** before your task section; they bind every task.

**Goal:** Turn B-Roll Canvas into the harness for ad production: a plan of record per ad (slots → parts → takes), a Storyboard tab that shows it, checks that judge every arriving take, a knowledge store of rules and lessons, a replay provider, agent approvals and spending that go through a person, and a canvas drawn from the plan.

**Architecture:** Three new core plugins (`production` = the plan, `knowledge` = rules and lessons, `verify` = checks), one provider plugin (`replay`), new Python worker kinds, and four named core changes: (1) a canvas can be "drawn from a plan" and then refuses structure commands, (2) commands carry a risk label, (3) a spend gate in the command bus, (4) new agent tools and complete answers. All shared shapes live in `src/kernel/protocol/harness.ts`. Plugins talk to each other only through commands (`ctx.commands.dispatch`) and hub events, never by importing each other.

**Tech stack:** TypeScript 5.9, React 19, zod 4, zustand 5, Vitest 4 (node env, `fake-indexeddb` per file), Tauri 2 (plugin-fs, plugin-dialog), Python 3.14 worker with PyAV 18 + numpy (no Pillow, no OpenCV, no ffmpeg binary).

**Spec:** the owner's plan `docs/fyp/PLAN.md` (Parts 7, 9, 11.2) and the requirement list of the SRS v1.0 (`docs/fyp/papers/SRS.md`). Both are UNTRACKED files of the main working tree and are not in your worktree: every requirement this plan implements is quoted below, word for word, in the task that implements it. If you need more context, read them from the main tree by absolute path (`C:\Users\Nimra\Desktop\B Roll Software\New folder\docs\fyp\...`) — read only; never copy them into the repo.

---

## Global constraints

Copied from the repo's `CLAUDE.md` and the owner's instructions. Every task includes these.

- Gate: `npm run check` (tsc + vitest + theme tokens + skills drift) must pass before your commit. Run `node scripts/sync-skills.mjs` first whenever you touched a plugin's `docs/`. Never `--no-verify`. The owner asked for minimal testing in this crunch: write the tests this plan names (each title carries its requirement id, e.g. `it("FR-REV-02: an agent's approval is refused", …)`), no more.
- Do NOT edit `CLAUDE.md`, `CHANGELOG.md`, `docs/architecture/00-start-here.md`, `01-the-big-picture.md` or `18-glossary.md` — the controller merges those once per wave. DO update the chapters and handbook pages your task owns (named in each task) and your plugin's `docs/index.md`.
- ALL user-initiated mutations go through `dispatch()`; every new user action is a command with a zod schema, every field `.describe()`d, description over 20 characters, names `<namespace>.<verb>` (exactly one dot). New plugin commands get a row `` `name` *(plugin: <id>)* `` in `docs/handbook/command-catalog.md` under their namespace section (insert sections alphabetically; never touch the `_154 commands._` line unless your task adds CORE commands).
- Media moves as `MediaHandle`s only (`src/kernel/protocol/media.ts`); commands and events never carry Blobs; bytes are written once (a disk copy for a worker is the one documented exception, as `python-models` already does).
- A tab, panel, setting or node type is a plugin CONTRIBUTION through `ctx`. A tab id is read from the manifest, never compared as a literal (C20, `tests/tabsRegistry.test.ts`).
- A new colour is a token in `:root` + `DEFAULT_TOKENS` (`src/theme/themes.ts`); the theme gate refuses a raw colour literal in `src/styles.css`. Plugin CSS uses only `var(--…)`.
- No `keydown`/`keyup` listener anywhere: keys are bindings on a surface (`ctx.surfaces`), the Studio's `src/plugins/studio/timeline/surfaces.ts` is the model.
- No component selects over `s.nodes` (the selector gate); only `src/state/` subscribes to the canvas store.
- Card pictures go through the card media layer (`CardPicture` / `CardMedia` from `src/media/card/`, `cardMediaFrom(...)`), off-canvas with `zoomAware={false}`, an owner of your own built with `useId()`, a controlled `hovered`. Never `usePosterUrl(` in a tile.
- Plugin registrations happen in `activate()` only, never at module evaluation. `activate` must succeed in Node with no DOM, no Tauri and no `indexedDB` (`tests/pluginHost.test.ts:595` activates every core plugin on a bare host): open your database lazily and catch the failure, never await it inside `activate`.
- I15: nothing provider-specific outside `src/plugins/google-flow-nodes/`. `tests/providerIsolation.test.ts` refuses (case-insensitive, comments included) `FlowPilot|WIRE_MODEL|flowClient|flowConfig|nano[- ]banana|veo[- ]3|omni[- ]flash|Google Flow` in any other `src/**/*.{ts,tsx}`, and bare `"imageGen"`/`"videoGen"` literals. Write "the provider", never a provider's name.
- Ask-first items stay untouched: WIRE_MODEL / `flowConfig.testMode` / the FlowPilot wire; data deletion; security posture (gateway auth, ACL, secrets, which programs the app may start); new npm or pip dependencies; changing an existing invariant beyond what this plan names; skipping a gate. If your task seems to need one, stop and report instead.
- Never delete user data. "Archive" hides; nothing in this plan deletes a plan, a take, a mark, a record or a file.
- The owner's real data under `D:\Studio\Projects\` (EL WK 41 is `D:\Studio\Projects\elwk41`) is READ-ONLY for every task: read it, never write into it. Test fixtures are synthetic (no client names, no quotes from chats).
- Commit message style: `<area>: <what> (<why>)`, ending with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Words: write docs in present tense, simple English, every term defined once (the owner is a CS student who wants very simple docs). A decision is a row in the owning chapter's Decisions table (decision · why · rejected), never a dated diary entry.

## How a task is run

1. The controller created your worktree: `C:\Users\Nimra\Desktop\B Roll Software\New folder\.claude\worktrees\<task>` on branch `hw/<task>`. Work ONLY there: `cd` into it in every shell command, and give the file tools absolute paths inside it. Never edit the main tree (`...\New folder\src`, etc.).
2. `node_modules` resolves from the main tree automatically (Node and TypeScript walk up the folders); `npm run check` works inside the worktree. The Python venv is only in the main tree: `C:\Users\Nimra\Desktop\B Roll Software\New folder\src-tauri\python\.venv\Scripts\python.exe`.
3. The worktree's git hooks may not run; run `node scripts/sync-skills.mjs` and `npm run check` yourself before committing. Commit on your branch (one or a few commits). Do not merge, rebase or push.
4. Report: the branch name, the final commit sha, the files you changed, the commands and events you added, the test titles you added, and anything you could not do (with the reason).

---

## Shared contracts

### C1. `src/kernel/protocol/harness.ts` (Task D writes it exactly; everyone imports it)

```ts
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
export const ReferenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: RefRoleSchema,
  handle: MediaHandleSchema.optional(),
  note: z.string().optional(),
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
  cost: z.object({ amount: z.number().nullable(), unit: z.literal("credits"), simulated: z.boolean().default(false) }).optional(),
  runId: z.string().optional(),
  requestKey: z.string().optional(),
  provider: z.object({ id: z.string(), mediaId: z.string().optional() }).optional(),
  source: z.enum(["kit", "replay", "provider", "upload"]),
  width: z.number().optional(),
  height: z.number().optional(),
  durationSec: z.number().optional(),
  createdAt: z.number(),
  kit: z.record(z.string(), z.unknown()).optional().describe("an imported kit's own records for this take, kept as they were"),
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
});
export type Mark = z.infer<typeof MarkSchema>;

// ── checks ─────────────────────────────────────────────────────────────
export const EvidenceSchema = z.object({
  label: z.string(),
  value: z.string().optional(),
  path: z.string().optional().describe("a picture on disk: a crop, a side-by-side, a frame sheet"),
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
});
export type Verdict = z.infer<typeof VerdictSchema>;
export const CheckExpectSchema = z.object({
  seconds: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  aspect: z.string().optional(),
  startFramePath: z.string().optional().describe("the APPROVED start frame on disk"),
  words: z.string().optional().describe("the words the take must say"),
  silent: z.boolean().optional().describe("nobody may speak"),
});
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
```

### C2. Plugin ids, namespaces, tabs, databases, events

| Plugin (folder = id) | Namespace | Tab | Database | Events it emits |
| --- | --- | --- | --- | --- |
| `production` | `plan` | `storyboard` "Storyboard", scope project, order 12, icon `Storyboard` | `broll-production` (stores `plans`, `takes`, `marks`, keyPath `id`) | `plan.changed { planId, what: "plan" \| "takes" \| "marks" \| "gates" }` |
| `knowledge` | `knowledge` | `knowledge` "Knowledge", scope global, order 25, icon `Knowledge` | `broll-knowledge` (stores `records`, `meta`) | `knowledge.changed { ids: string[] }` |
| `verify` | `check` | none | `broll-verify` (stores `verdicts`, `examples`, `calibrations`) | `check.verdict { planId, takeId, checkId, answer }` |
| `replay` | `replay` | none (a settings section) | none | none |

`CORE_PLUGINS` order (`src/plugins/registerCore.ts`): `[processes, prompts, settings, terminal, docsHub, studio, library, googleFlowNodes, pythonModels, sequenceNode, knowledge, verify, production, replay]` — `replay` registers its provider AFTER the existing provider, so the existing provider stays the active one (gen-kit uses the first registered).

Databases go through `ctx.databases.open(name, { version, stores })` (`src/kernel/services/pluginDb.ts`: get/getAll/put/delete/clear/count; no index queries — load with `getAll` and filter in memory; memoize the open promise; open lazily; catch failures).

### C3. Commands every task may call (names and params are fixed here)

Producer task in brackets. Person-only = `agentVisible: false` AND the handler refuses unless `cctx.source` is `"ui"` or `"keyboard"` (`REJECTED`, "Only a person can … in the app."). "Refuses agents" = the handler refuses `cctx.source === "agent"` with `FORBIDDEN`.

| Command | Params | Result | Notes |
| --- | --- | --- | --- |
| `plan.list` [D] | `{ includeArchived?: boolean }` | `{ plans: PlanSummary[], total }` | projectOpen, agent |
| `plan.get` [D] | `{ planId, include?: ("takes"\|"marks")[], offset?: number, limit?: number }` | `{ plan, takes?: Page<Take>, marks?: Page<Mark> }` | agent; Page = `{ items, total, returned, offset, next: {offset,limit}\|null }` |
| `plan.playbooks` [D] | `{}` | `{ playbooks: PlaybookSummary[], total }` | always, agent |
| `plan.create` [D] | `{ title, playbookId, version?, provider?, script: { source, text } }` | `{ planId }` | agent; the script gate starts waiting |
| `plan.archive` [D] | `{ planId, archived: boolean }` | `{ ok: true }` | person-only |
| `plan.importKit` [E] | `{ path }` | `{ planId, report }` | agent; read-only plan |
| `plan.propose` [I] | `{ planId, slots: Slot[], references?: Reference[] }` | `{ ok, faults, stored }` | agent; stored only when valid |
| `plan.validate` [I] | `{ planId }` | `{ ok, faults }` | agent |
| `plan.patch` [I] | `{ planId, ops: PlanOp[] }` | `{ ok, faults, stored }` | agent; undoable |
| `plan.approve` [J] | `{ takeId, note? }` | `{ markId, by }` | agent-visible; an agent is refused unless trust is on (then `by: "trust"`) |
| `plan.pick` [J] | `{ takeId }` | `{ markId, approvedByTrust }` | agent |
| `plan.redo` [J] | `{ takeId, note? }` | `{ markId }` | agent |
| `plan.clearMark` [J] | `{ planId, slotId, part }` | `{ markId }` | agent |
| `plan.setTrust` [J] | `{ planId, stage, on }` | `{ ok: true }` | person-only |
| `plan.requestGate` [J] | `{ planId, stage, note? }` | `{ state }` | agent |
| `plan.passGate` [J] | `{ planId, stage, force?: boolean }` | `{ state, blockers }` | person-only |
| `plan.confirmScript` [J] | `{ planId }` | `{ ok: true }` | person-only |
| `plan.briefing` [J] | `{ planId, stage? }` | `Briefing` | agent, read |
| `plan.stage` [J] | `{ planId }` | `StageView` | agent, read |
| `plan.buildCanvas` [K] | `{ planId, section? }` | `{ canvases: { section, canvasId, nodes, edges }[] }` | agent |
| `plan.showTake` [K] | `{ takeId }` | `{ canvasId, nodeId }` | agent (opens the canvas tab) |
| `plan.takeChain` [K] | `{ takeId }` | `TakeChain` | agent, read |
| `plan.generate` [L] | `{ planId, part, slotIds?: string[], count?: number }` | `{ runId, slots: number, quote }` | agent; **risk spend** |
| `plan.runChecks` [L] | `{ planId, takeIds?: string[] }` | `{ queued }` | agent |
| `plan.cut` [L] | `{ planId, name? }` | `{ sequenceId, clips }` | agent |
| `knowledge.list` [F] | `{ status?, kind?, level?, target?, binding?, query?, offset?, limit? }` | `Page<KnowledgeRecord>` | always, agent |
| `knowledge.get` [F] | `{ id }` | `KnowledgeRecord` | agent |
| `knowledge.stats` [F] | `{}` | `{ total, byStatus, byKind, byBinding, activeRules, guidanceOnly }` | agent |
| `knowledge.import` [F] | `{ path, format?: "auto"\|"rules-json"\|"lessons-md" }` | `{ created, skipped, total }` | agent; everything arrives as `proposed` |
| `knowledge.propose` [F] | `{ kind, title, text, scope, binding?, codes?: string[] }` | `{ id }` | agent; status `proposed` |
| `knowledge.accept` [F] | `{ ids: string[] }` | `{ accepted }` | person-only |
| `knowledge.drop` [F] | `{ ids: string[], reason? }` | `{ dropped }` | person-only (status `dropped`; nothing deleted) |
| `knowledge.update` [F] | `{ id, patch: { title?, text?, scope?, binding?, status? } }` | `{ ok: true }` | person-only |
| `knowledge.rulesFor` [F] | `{ project?, brand?, category?, provider?, model?, product?, stage? }` | `{ rules: KnowledgeRecord[], total, guidanceOnly }` | agent, read; ACTIVE rules only |
| `knowledge.ruleKinds` [F] | `{}` | `{ kinds: { id, label, blanks: JSONSchema }[] }` | always, agent |
| `check.list` [G] | `{}` | `{ checks: CheckInfo[] }` (id, version, title, appliesTo, notCovered, accuracy?) | always, agent |
| `check.run` [G] | `{ subjects: CheckSubject[], checks?: string[] }` | `{ runId, queued }` | agent |
| `check.verdicts` [G] | `{ planId?, takeIds?, offset?, limit? }` | `Page<Verdict>` | agent |
| `check.examples` [G] | `{ checkId? }` | `{ examples, total }` | agent |
| `check.seed` [G] | `{ subjects: CheckSubject[], faults?: ("black"\|"freeze"\|"cut"\|"wrongStart")[] }` | `{ created }` | agent |
| `check.addExamples` [G] | `{ examples: { subject, checkId, expected: CheckAnswer, kind: "seeded"\|"flagged"\|"approved", note? }[] }` | `{ created }` | agent |
| `check.calibrate` [G] | `{ checkId }` | `{ runId }` | agent |
| `spend.approve` [A2] | `{ amount, planId?, note? }` | `{ approvalId }` | CORE, person-only |
| `spend.list` [A2] | `{ planId? }` | `{ approvals, approved, used, held, remaining }` | CORE, agent |
| `spend.revoke` [A2] | `{ approvalId }` | `{ ok: true }` | CORE, person-only |
| `studio.createSequenceFromMedia` [L] | `{ name, clips: { handle, kind: "video"\|"image"\|"audio", label?, durationSec? }[], open?: boolean }` | `{ sequenceId, clipIds }` | plugin studio, agent |
| `replay.status` [L] | `{}` | `{ sourcePath, items, images, videos }` | agent |
| `replay.newDemoPlan` [L] | `{}` | `{ planId }` | agent |
| `replay.proposePlan` [L] | `{ planId }` | `{ ok, faults, stored }` | agent |

### C4. Core seams (later tasks depend on these names)

- [A1] `src/types.ts`: `export interface DerivedFrom { planId: string; section?: string; builtAt: number }`; `CanvasDoc.derivedFrom?: DerivedFrom`; `CanvasMeta.derivedFrom?: { planId: string; section?: string }`.
- [A1] `src/state/canvasStore.ts`: `export function withDerivedWrite<T>(fn: () => T): T` and `export function isDerivedCanvasOpen(): boolean`.
- [A1] `src/state/controller.ts`: `export async function upsertDerivedCanvas(doc: CanvasDoc): Promise<{ canvasId: string; created: boolean }>` — saves the doc inside the canvas lane (new id when `doc.id` is empty or unknown), keeps the workspace index and the tab strip current, and when the doc is the OPEN canvas applies it live in one store write through `withDerivedWrite` (no undo snapshot).
- [A1] `src/kernel/protocol/errors.ts`: `export const DERIVED_CANVAS_MESSAGE = "This canvas is drawn from the plan. Change the plan.";` and the error code `DERIVED_CANVAS`.
- [A2] `src/kernel/protocol/commands.ts`: `COMMAND_RISKS`, `CommandRisk`, `PriceQuote { amount: number | null; unit: "credits"; items: string; simulated?: boolean; planId?: string }`, `PriceCtx { projectId?: string; canvasId?: string; source: CommandSource }`, `CommandSpec.risk?` and `CommandSpec.price?(params, ctx) => PriceQuote | null | Promise<PriceQuote | null>`.
- [A2] `src/plugins/gen-kit/catalog.ts`: `export function quoteFor(providerId: string, modelId: string, o: { count: number; seconds?: number }): PriceQuote` (amount `null` when the catalog has no price).
- [B] `src/kernel/agent/briefing.ts`: `export type BriefingSource = (p: { planId?: string; stage?: string }) => Promise<unknown>; export function registerBriefingSource(fn: BriefingSource): () => void; export function getBriefingSource(): BriefingSource | null;`
- [C] `src/worker/pythonJobs.ts`: `frameSheet`, `compareImages`, `scanVideo`, `seedFault`, `transcribeFile` — each `(payload, opts?: { signal?: AbortSignal; timeoutMs?: number }) => Promise<Result>`, throwing `KernelError("WORKER_UNAVAILABLE", …)` when no worker; payload/result zod schemas in `src/kernel/protocol/worker.ts` (Task C, section C5).
- [L] `src/plugins/gen-kit/engine.ts`: `export function transportFor(providerId?: string): GenTransport` (placeholder engine mode wins; otherwise the named provider's transport, default the active one) and `src/plugins/gen-kit/genFeature.ts` (or `src/media/`): `export async function storeGeneratedVideo(o: { sourceKey: string; blob: Blob; poster?: Blob }): Promise<{ blobKey: string; posterKey?: string }>` extracted from the existing video settle so both paths share it.

### C5. Python worker kinds (Task C writes them; G and L call them)

All paths are absolute disk paths. `diff` is the mean absolute difference of two 64×64 grayscale pictures (0..1); `hamming` is the Hamming distance of two 64-bit difference hashes (dHash, 9×8). Light lane: `frameSheet`, `compareImages`, `scanVideo`. Heavy lane: `seedFault`.

```ts
export const FrameSheetPayloadSchema = z.object({ path: z.string(), out: z.string(), count: z.number().int().min(1).max(36).default(12), cols: z.number().int().min(1).max(8).default(4), width: z.number().int().min(64).max(640).default(240) });
export const FrameSheetResultSchema = z.object({ out: z.string(), times: z.array(z.number()), durationSec: z.number(), width: z.number(), height: z.number() });
export const CompareImagesPayloadSchema = z.object({ a: z.string(), b: z.string(), aAtSec: z.number().min(0).default(0), bAtSec: z.number().min(0).default(0), out: z.string().optional() });
export const CompareImagesResultSchema = z.object({ diff: z.number(), hamming: z.number().int(), aSize: z.tuple([z.number(), z.number()]), bSize: z.tuple([z.number(), z.number()]), out: z.string().optional() });
export const ScanVideoPayloadSchema = z.object({ path: z.string(), sampleFps: z.number().positive().max(30).default(10), blackLuma: z.number().default(16), minBlackSec: z.number().default(0.25), freezeDiff: z.number().default(0.0015), minFreezeSec: z.number().default(0.5) });
export const ScanVideoResultSchema = z.object({ durationSec: z.number(), width: z.number(), height: z.number(), fps: z.number(), sampled: z.number().int(), black: z.array(z.object({ start: z.number(), end: z.number() })), frozen: z.array(z.object({ start: z.number(), end: z.number() })), meanLuma: z.number(), hasAudio: z.boolean() });
export const SeedFaultPayloadSchema = z.object({ path: z.string(), out: z.string(), fault: z.enum(["black", "freeze", "cut"]), atSec: z.number().min(0).optional(), lenSec: z.number().positive().optional() });
export const SeedFaultResultSchema = z.object({ out: z.string(), durationSec: z.number(), fault: z.enum(["black", "freeze", "cut"]) });
```

A JPEG is written with PyAV's `mjpeg` encoder, no Pillow (tested on this PC):

```py
import av, fractions
def _write_jpeg(rgb, path):  # rgb: HxWx3 uint8 numpy array
    cc = av.CodecContext.create("mjpeg", "w")
    cc.width, cc.height, cc.pix_fmt = rgb.shape[1], rgb.shape[0], "yuvj420p"
    cc.time_base = fractions.Fraction(1, 25)
    vf = av.VideoFrame.from_ndarray(rgb, format="rgb24").reformat(format="yuvj420p")
    data = b"".join(bytes(p) for p in cc.encode(vf)) + b"".join(bytes(p) for p in cc.encode(None))
    with open(path, "wb") as f:
        f.write(data)
```

(Width and height must be even for yuvj420p: crop one pixel when odd.) A video is encoded with `libx264` (fallback `mpeg4`), `yuv420p`, the source frame rate; a picture file (JPEG/PNG/WebP) is decoded with `av.open(path)` like a one-frame video.

### C6. The two bundled playbooks (Task D writes them as JSON under `src/plugins/production/playbooks/`)

`broll-voiceover.v1.json` — "B-rolls over a voice-over", category `broll-only`:
- stages: `brief` "Brief", `plan` "Plan", `sheets` "Cast & product", `frames` "Start frames", `videos` "Videos", `cut` "Cut", `deliver` "Deliver" (gate false).
- groups: `sheets` "Cast & product", `brolls` "B-rolls", `assets` "Other media".
- slotKinds: `sheet` (group sheets, parts `[{image, stage sheets, takes 2}]`, roles accepts cast/product/style/master, silent true, timed false); `broll` (group brolls, parts `[{frame, stage frames, takes 2}, {video, stage videos, takes 1, checks ["startFrame","mediaShape","noSpeech"], after ["frame"]}]`, roles accepts cast/product/place/style/master, silent true, timed true); `asset` (group assets, parts `[{extra, stage plan, takes 1}]`, timed false).
- prompt `{ maxWords: 60, forbid: [] }`, format `{ aspect: "9:16" }`.

`avatar-broll.v1.json` — "AI avatar + b-rolls", category `avatar-broll`:
- stages: `brief`, `plan`, `cast` "Cast & product", `lines` "Avatar lines", `frames` "Start frames", `videos` "Videos", `cut`, `deliver` (gate false).
- groups: `sheets` "Cast & product", `lines` "Avatar lines", `brolls` "B-rolls", `assets` "Other media".
- slotKinds: `sheet` (as above but stage `cast`), `line` (group lines, parts `[{line, stage lines, takes 1, checks ["mediaShape","lineWords"]}]`, roles accepts master/cast, silent false, timed true), `broll` (as above), `asset` (as above).
- prompt `{ maxWords: 60, forbid: [] }`, format `{ aspect: "9:16" }`.

### C7. The stage rules (Task J implements; others rely on them)

- The `brief` gate passes only through `plan.confirmScript` (a person). Until then `plan.propose`, `plan.patch` and `plan.generate` refuse with `NOT_READY` and the sentence "Waiting for a person to confirm the script: <source> — "<firstLine>"".
- The `plan` gate must be passed before any `plan.generate`.
- A part with `after` parts (from the playbook) may be made for a slot only when each `after` part of THAT slot has an approved take (refusal sentence: "No <part> from a <before> a person has not approved (slot <id>).").
- The later gates (`sheets`/`cast`, `lines`, `frames`, `videos`) are checkpoints: passing records the person's yes; `plan.passGate` lists blockers (slots whose parts of that stage have no approved take) and refuses unless `force: true`. `plan.cut` refuses until the `videos` gate is passed.
- The current stage = the first stage (in playbook order) whose gate is not passed.
- A part's state: `nothing` (no take) · `in-progress` (a live run names the slot) · `to-review` (takes, no mark) · `picked` (an agent's or person's pick, no approval) · `approved` (an approve mark on a take) · `redo` (the latest mark is redo). The latest mark wins; `clear` resets to the take-based state.
- Trust: `plan.trust[stage].on` true → an agent's `plan.approve` or `plan.pick` on a take whose part is made in that stage records an `approve` mark with `by: "trust"`.

---

## Waves

| Wave | Tasks (parallel, one worktree each) |
| --- | --- |
| 1 | A1 derived canvases · A2 spend gate · B agent door · C worker kinds · D harness skeleton |
| 2 | E kit importer · F knowledge · G verify |
| 3 | H Storyboard · I validate / propose / patch · J review, gates, trust, script, briefing |
| 4 | K canvas builder and take chain · L replay, generate, cut |
| 5 | Controller: tabs (Brief / Activity / Prompts retired), docs, CLAUDE.md, CHANGELOG, final gates, real-data smoke |

The controller merges each wave into `harness-increment-1` and runs `npm run check` before the next wave starts.

---

## Task A1: Derived canvases (core change 1)

**Requirement (SRS FR-CMP-02, M, Next):** "draw every arrow of a production canvas from the typed slots of the plan, so that an agent never connects ports by hand". This task builds the core half: a canvas can be flagged "drawn from a plan", and then every structure command refuses it. Task K builds the drawing.

**Files:**
- Modify: `src/types.ts` (DerivedFrom, `CanvasDoc.derivedFrom?`, `CanvasMeta.derivedFrom?`, `SCHEMA_VERSION = 15` with its trailing comment)
- Modify: `src/storage/migrations.ts` (header paragraph: v15 is stamp-only; nothing to rewrite — the generic stamp covers it)
- Modify: `src/state/canvasStore.ts` (state field `derivedFrom`; `loadDoc` copies it; `serialize()` writes it only when set; `withDerivedWrite`; `isDerivedCanvasOpen`; the backstop)
- Modify: `src/state/contentRev.ts` (`derivedFrom` is content: a change bumps `rev`)
- Modify: `src/storage/storage.ts` (`canvasMetaOf` carries `derivedFrom: { planId, section }` when set)
- Modify: `src/canvas/canvasJson.ts` (an imported canvas never carries `derivedFrom`)
- Modify: `src/state/controller.ts` (`upsertDerivedCanvas`; `duplicateActiveCanvas` drops the flag; `deleteActiveCanvas` in `safe` mode never merges into a derived canvas — pick the nearest free canvas; if none exists, refuse with `REJECTED` "No free canvas to move the cards to.")
- Modify: `src/kernel/protocol/commands.ts` (`structural?: boolean` on `CommandSpec` — add it right after `availableWhen`, with a doc comment)
- Modify: `src/kernel/protocol/errors.ts` (`DERIVED_CANVAS_MESSAGE`)
- Modify: `src/kernel/commands/bus.ts` + `src/commands/hooks.ts` (a bus hook `isDerivedCanvasOpen?(): boolean`; after the availability check, a `structural` command on a derived open canvas answers `{ ok:false, error:{ code:"DERIVED_CANVAS", message: DERIVED_CANVAS_MESSAGE, detail:"Change the plan (plan.patch or the Storyboard); the app redraws this canvas." } }`)
- Modify (mark `structural: true`): core `canvas.ingestFiles`, `canvas.importViaPicker`, `canvas.addGenerator`, `canvas.addTextNote`, `canvas.deleteSelection`, `canvas.deleteNodes`, `canvas.duplicateSelection`, `canvas.connect`, `canvas.deleteEdge`, `canvas.pasteGraph`, `gen.run`, `gen.rerun`, `gen.newGeneratorFrom`, `gen.addReferenceUploads`, `gen.setFrameUpload`, `gen.assignFrame`, `gen.assignFrameFromSpec`, `gen.spawnFrameGenerators`, `gen.spawnIngredientGenerators`, `gen.deleteUnpicked`, `media.screenshot`; plugins `library.addItemToCanvas`, `library.screenshotToCanvas`, `library.assignItemFrame`, `py.addNode`, `py.extractAudio`, `py.transcribeVideos`, `py.insertAudioNode`, `py.transcribe`, `seq.create`, `seq.new`, `prompts.sendImageToCanvas`, `flow.downloadMedia`.
- Optional: the canvas tab strip shows a small glyph on a derived canvas's tab (use an existing icon; no raw colour).
- Create: `tests/derivedCanvas.test.ts`
- Modify: `tests/migrations.test.ts` (the pin becomes 15; a stamp-only test in the style of the v12 one), `tests/serialize.characterization.test.ts` (the 8-key list is unchanged for a free canvas; a derived canvas round-trips with its flag)
- Docs: `docs/architecture/05-state-controller-and-storage.md` (the document shape gains `derivedFrom`; a Decisions row), `docs/architecture/06-the-canvas.md` or `08-how-a-node-gets-onto-the-canvas.md` (structure commands refuse a derived canvas; a Decisions row), `docs/handbook/commands.md` (the `structural` flag), `docs/handbook/errors.md` (`DERIVED_CANVAS`).

**The backstop.** Inside the canvas store's single `setState` funnel: when the CURRENT document is derived, and the write is not inside `withDerivedWrite`, and the set of node ids or the set of edge ids would change, throw `new KernelError("DERIVED_CANVAS", DERIVED_CANVAS_MESSAGE, …)` and leave the state unchanged. `loadDoc`, `reset`, `undo` and `redo` are exempt (they replace or restore). Position, selection, measurement, data and edge-data writes are never refused. `withDerivedWrite` is synchronous and re-entrant (a counter).

- [ ] **Step 1: Write the failing tests** in `tests/derivedCanvas.test.ts`:
  - `it("FR-CMP-02: a structure command on a derived canvas is refused with DERIVED_CANVAS")` — load a doc with `derivedFrom`, dispatch `canvas.addTextNote` and `canvas.connect`, expect `{ ok:false, error.code:"DERIVED_CANVAS" }` and the message exactly `DERIVED_CANVAS_MESSAGE`; the node count is unchanged.
  - `it("FR-CMP-02: moving and selecting stay free on a derived canvas")` — a position change and a selection go through.
  - `it("FR-CMP-02: the store refuses a node-set change outside withDerivedWrite and allows it inside")`.
  - `it("FR-CMP-02: a free canvas is unaffected")` — the same commands succeed.
  - `it("upsertDerivedCanvas creates a canvas, then replaces it in place")` — the second call keeps the id, `created:false`.
  - `it("an imported or duplicated canvas never carries derivedFrom")`.
- [ ] **Step 2:** run `npx vitest run tests/derivedCanvas.test.ts` → they fail.
- [ ] **Step 3:** implement (types, migration header, store, contentRev, meta, json, controller, protocol, bus, hooks, flags).
- [ ] **Step 4:** add the migration and serialize tests; run the three files → pass.
- [ ] **Step 5:** docs; `npm run check` → green.
- [ ] **Step 6: Commit** `canvas: a canvas drawn from a plan refuses structure commands (core change 1 of the harness: SCHEMA_VERSION 15 stamp-only, a structural flag on 32 commands, a store backstop, upsertDerivedCanvas for the builder)`

---

## Task A2: The spend gate and person approvals (core changes 2 and 3)

**Requirements:**
- FR-PAY-03 (M, Next): "send no paid request without an amount that a person approved, shown as a sum before the yes".
- NFR-SAFE-02, approval part (Next): "send no paid request without an approval record".
- Core change 2 (spend label now; read / change / outward labels at the Open House): "Every command carries a label: read, change, spend or outward".
- It closes the open fault O-14: "an agent can spend once test mode is off".

**Files:**
- Modify: `src/kernel/protocol/commands.ts` — `COMMAND_RISKS = ["read","change","spend","outward"] as const`, `CommandRisk`, `PriceQuote`, `PriceCtx`, and on `CommandSpec`: `risk?: CommandRisk` and `price?: (params: P, ctx: PriceCtx) => PriceQuote | null | Promise<PriceQuote | null>`. Add these AFTER `agentVisible`, with doc comments.
- Create: `src/kernel/spend/spendBook.ts` (pure, in memory; exported types below)
- Modify: `src/kernel/commands/bus.ts` (the spend step), `src/kernel/kernel.ts` (the kernel owns ONE book: `kernel.spend`), `src/commands/hooks.ts` (bus hooks `confirmSpend?`)
- Create: `src/commands/defs/spend.ts` (`spend.approve`, `spend.list`, `spend.revoke`) and register it where the other core defs are registered
- Modify: the core event list (`EVENT_NAMES` and its schema file) + `docs/handbook/events.md`: one core event `spend.changed { projectId }`
- Modify: `src/plugins/gen-kit/provider.ts` (model catalog entry gains optional `price: { unit: "credits", perItem?: number, perSecond?: number, note?: string, asOf?: string }`), `src/plugins/gen-kit/catalog.ts` (`quoteFor`)
- Modify: `src/plugins/google-flow-nodes/models.json` — prices from the owner's FlowPilot notes of December 2026: both image models `{ unit:"credits", perItem:0, note:"free on the owner's plan", asOf:"2026-12" }`; the Omni video model `{ unit:"credits", perSecond:3, note:"3 credits a second up to 10 s", asOf:"2026-12" }`; the Veo video model has NO price (unknown: "a few credits").
- Modify: `src/commands/defs/gen.ts` — `gen.run` and `gen.rerun`: `risk:"spend"`, `price` = the generator card's model × batch (× duration for a per-second price) through `quoteFor`; amount 0 when the engine mode is placeholder ("placeholder engine: nothing is sent").
- Modify: `src/plugins/google-flow-nodes/media.ts` — `flow.downloadMedia`: `risk:"spend"`; price 0 for a download that needs no upscale, else unknown (`amount: null`).
- Modify: the app shell boot (`initApp` or wherever the bus hooks are wired) — register `confirmSpend` with `confirmDialog` from `src/ui/dialogs.tsx`: title "Approve spending", message "<items>. <amount> credits<(simulated: nothing is spent)>?" or "<items>. The price is not known." , ok "Approve", cancel "Cancel".
- Modify: `docs/handbook/command-catalog.md` (three core rows; the count line `_154 commands._` becomes `_157 commands._`), `tests/coreCommands.test.ts` (`EXPECTED` roster)
- Create: `tests/spend.test.ts`
- Docs: `docs/handbook/commands.md` (risk + price), `docs/handbook/errors.md` (`NEEDS_APPROVAL`), `docs/architecture/04-the-kernel.md` (the spend book and the bus step; Decisions rows: in-memory approvals that last the session; a click is an approval of exactly that run; agents need a budget a person set), `docs/architecture/10-generation.md` (prices in the catalog), `docs/architecture/17-agents-and-automation.md` (an agent cannot spend without an approved amount).

**spendBook (kernel, pure):**

```ts
export interface SpendApproval { id: string; projectId: string | null; planId?: string; amount: number; used: number; held: number; note: string; at: number }
export interface SpendBook {
  approve(a: { projectId: string | null; planId?: string; amount: number; note: string }): SpendApproval;
  list(projectId: string | null, planId?: string): SpendApproval[];
  revoke(id: string): boolean;
  /** reserve quote.amount (a number) from the best approval in scope: the plan's own first, then the project-wide ones; null when none covers it */
  hold(q: PriceQuote, scope: { projectId: string | null }): string | null;
  settle(holdId: string): void;   // held → used
  release(holdId: string): void;  // held → free again
  totals(projectId: string | null, planId?: string): { approved: number; used: number; held: number; remaining: number };
}
export function createSpendBook(deps?: { now?: () => number; newId?: () => string }): SpendBook;
```

**The bus step** (only for `spec.risk === "spend"`, after params are parsed, before the handler):
1. `quote = spec.price ? await spec.price(params, priceCtx) : { amount: null, unit: "credits", items: spec.title }`.
2. `quote.amount === 0` → run normally.
3. A number → `hold`; held → run; on success `settle`, on failure `release`.
4. Not held (or unknown amount): source `ui`/`keyboard` and a `confirmSpend` hook → await it; yes → `approve` exactly `quote.amount ?? 0` with note `"approved at the click: " + quote.items`, hold, run; no → `REJECTED` "Not approved." Any other source → error `NEEDS_APPROVAL`, message "This costs <amount> credits (<items>). A person must approve an amount first." (or "The price of this is not known (<items>). Only a person can run it."), `detail` = the quote as JSON.
5. Emit `spend.changed` after every approve / settle / release / revoke.

- [ ] **Step 1: Write the failing tests** in `tests/spend.test.ts`:
  - `it("FR-PAY-03: a paid command without an approval is refused for an agent")` — a test command `risk:"spend"` with price 30; dispatch with `source:"agent"` → `NEEDS_APPROVAL`, the handler never ran.
  - `it("FR-PAY-03: a person's click shows the sum and runs once approved")` — `confirmSpend` stub receives the quote (amount 30, items) and returns true → the handler ran, `spend.list` shows used 30.
  - `it("FR-PAY-03: an approved budget lets an agent spend inside it and no further")` — `spend.approve {amount: 50}` from `ui`; an agent spends 30 (ok), then 30 again (`NEEDS_APPROVAL`).
  - `it("NFR-SAFE-02: a failed paid command releases its hold")`.
  - `it("a free quote (0) needs no approval; an unknown price is refused for an agent")`.
  - `it("spend.approve refuses every caller but a person")`.
- [ ] **Step 2:** run → fail. **Step 3:** implement. **Step 4:** run → pass; update the catalog, roster and events tests.
- [ ] **Step 5:** docs; `npm run check` → green.
- [ ] **Step 6: Commit** `kernel: no paid request without a person's approved amount (core changes 2 and 3 of the harness: a spend label and a price on commands, the spend book, the bus step, spend.approve / list / revoke; closes O-14)`

---

## Task B: The agent door: complete answers and the briefing tool

**Requirements:**
- FR-AGT-06 (M, Next): "give every answer complete, or say exactly what was left out: how many exist, how many were returned, how to get the rest". Verified by "a size test on every tool".
- FR-KNW-07 (M, Next) needs the door: "give an agent a briefing for one project and stage: the state, the rules in scope, the budget, what is waiting". This task adds the tool and its seam; Task J fills the seam.

**Files:**
- Create: `src/agent/paging.ts` — `export interface Page<T> { items: T[]; total: number; returned: number; offset: number; next: { offset: number; limit: number } | null; note?: string }` and `export function pageOf<T>(all: T[], o: { offset?: number; limit?: number; max: number; defaultLimit: number }): Page<T>`.
- Create: `src/kernel/agent/briefing.ts` (C4).
- Modify: `src/agent/tools.ts`, `src/agent/wiring.ts`:
  - `get_runs`: params `{ scope?: "active"|"recent"|"history", offset?, limit? }`; `history` reads the durable run history (2,000 per project, `src/kernel/services/history.ts` / `historyIdb.ts`) through a new `AgentToolDeps` field; every answer is a `Page`.
  - `get_terminal`: `{ offset?, limit? }` (offset counts back from the newest line); answer `{ lines: Page }` plus `dropped` = lines the 2,500-line ring already evicted, when known.
  - `get_action_log`: `{ offset?, limit?, source?: "ring"|"history" }`; `history` reads the durable tail (2,000) via `tailActions`; a `note` explains that parameters are summarised at 200 characters when recorded and cannot be fetched whole.
  - `docs_list`: entries without `markdown` and `body`, with `bytes`; a `Page`.
  - `docs_get`: the page once (`body`); `markdown` only with `{ raw: true }`.
  - `docs_search`: `{ query, offset?, limit? (1..50, default 20) }` → `Page` with `total`.
  - `list_commands`: `{ namespace?, offset?, limit?, brief?: boolean }`; default stays every command with its schema; the answer adds `total`, `returned`, `next`; `brief:true` drops the schemas ("describe_command gives one in full").
  - `get_state`: `recentErrors` keeps the last 3 and adds `recentErrorsTotal` + `note: "get_action_log gives the rest"`.
  - `get_graph` (and `graph.get` in `src/commands/graphView.ts`): every node carries `omittedKeys: string[]` — the data keys it has that the agent view does not show (names only, never values); the answer carries a `note` saying so.
  - `briefing` (NEW, guarded, a read: never touches the bus): `{ planId?, stage? }` → `getBriefingSource()?.(params)`; none → `NOT_AVAILABLE` "No plan source: the production plugin is off."
- Modify: `src/plugins/terminal/commands.ts` (`terminal.read`: `offset` + `next`), `src/plugins/library/commands.ts` (`library.list`: `returned` + `next`).
- Modify: `tests/agentBridge.test.ts` (15 tools; `briefing` joins the read tools; the fake deps), `tests/pluginTerminal.test.ts`, `tests/library.plugin.test.ts` where they pin shapes.
- Create: `tests/agentAnswers.test.ts`.
- Docs: `docs/handbook/agent-gateway.md` (15 tools, the Page shape, every cap and how to get the rest), `docs/architecture/17-agents-and-automation.md` (tools table, Decisions row "every list answer says total, returned and next"), `docs/architecture/03-the-desktop-shell.md` and `16-shortcuts-tests-and-styling.md` where they count tools.

- [ ] **Step 1: Write the failing tests** in `tests/agentAnswers.test.ts`:
  - `it("FR-AGT-06: every list-shaped tool answer says total, returned and next")` — build fake deps with 1,000 runs, 3,000 terminal lines, 500 actions, 300 docs, 400 commands; call every tool with no params; for each list in the answer assert `total ≥ returned` and `next !== null` whenever `returned < total`.
  - `it("FR-AGT-06: following next returns the rest without overlap")` — page through `get_terminal` and `docs_search` and compare with the full list.
  - `it("FR-AGT-06: docs_list carries no page bodies")` — no `markdown`/`body` keys, the answer under 64 KB for 300 docs of 10 KB each.
  - `it("FR-AGT-06: get_graph names the data keys it leaves out")`.
  - `it("FR-KNW-07: the briefing tool answers from the registered source, and NOT_AVAILABLE without one")`.
- [ ] **Step 2–4:** fail → implement → pass; fix the pinned tests.
- [ ] **Step 5:** docs; `npm run check` → green.
- [ ] **Step 6: Commit** `agent: every answer is complete or says what it left out, and a briefing tool (FR-AGT-06: total, returned and next on every list, the durable run and action history readable, docs_list without bodies, get_graph names hidden keys; core change 4's first tool)`

---

## Task C: Python worker kinds: frame sheets, picture comparison, video scan, seeded faults

**Requirement (FR-LOC-03, M, Next):** "make frame sheets of a clip and compare two pictures, as worker jobs". The video scan serves FR-CHK-11 and the seeded faults serve FR-CHK-03 (Task G).

**Files:**
- Modify: `src/kernel/protocol/worker.ts` — `PYTHON_WORKER_KINDS` gains `frameSheet`, `compareImages`, `scanVideo`, `seedFault`; `PYTHON_LIGHT_KINDS` gains the first three; the eight schemas of C5.
- Modify: `src-tauri/python/worker/broll_worker.py` — `KINDS`, `LIGHT_KINDS`, `HANDLERS`, and `kind_frame_sheet`, `kind_compare_images`, `kind_scan_video`, `kind_seed_fault` (PyAV + numpy, heavy imports inside the handler, `task.check()` for cancel every ~30 frames, `task.progress()` on long work, `FileNotFoundError` for a missing input, output folders created with `os.makedirs(..., exist_ok=True)`, the output written atomically (temp file + `os.replace`)). Never overwrite the input; refuse `out == path`.
- Create: `src/worker/pythonJobs.ts` (C4; uses `getWorkerClient()` from `src/worker/wiring.ts`; `request(kind, payload, { timeoutMs, signal })`; default timeouts 60 s light, 300 s seedFault, 4 h transcribe; parses the result with the zod schema; `transcribeFile(p: { path: string; model?: string; language?: string })` wraps the existing `transcribe` kind and returns `{ words: { text, start, end, prob? }[], durationSec, language }`).
- Fix: `src/worker/wiring.ts` — `teeable()` forwards `cancel` too (today an abort or timeout never reaches the worker).
- Modify: `tests/pythonModels.test.ts` (the kinds lists; a regex check per new handler: `HANDLERS[^\n]*"frameSheet": kind_frame_sheet` etc.), `tests/protocol.test.ts` (light kinds ⊂ worker kinds; `seedFault` and `transcribe` not light).
- Create: `tests/pythonJobs.test.ts` (with a fake worker client).
- Create: `src-tauri/python/worker/selftest_kinds.py` — a manual self-test, NOT part of `npm run check`: it makes a 3-second test clip with a black second and a frozen second in a temp folder, runs the four handlers directly (no pipes), and prints PASS/FAIL lines. Run it with the main tree's venv and paste its output into your report.
- Docs: `docs/architecture/12-local-models.md` (the four kinds; a Decisions row: JPEG through PyAV's mjpeg encoder, no Pillow), `docs/handbook/workers.md` (the kinds table), `src/plugins/python-models/docs/index.md` if it lists kinds (then `node scripts/sync-skills.mjs`).

**Behaviour:**
- `frameSheet`: `count` frames evenly spaced over the duration (centre of each slice), each scaled to `width` (keep aspect), tiled `cols` wide on a dark gray background with 4 px gaps, written as JPEG; `times` = the seconds of each frame.
- `compareImages`: each side may be a picture or a video (frame at `aAtSec`/`bAtSec`, nearest decoded frame); both converted to grayscale, resized to 64×64 (area average with numpy) → `diff`; dHash 9×8 → `hamming`; when `out` is given, write a side-by-side JPEG (both scaled to 360 px high, 8 px gap).
- `scanVideo`: decode every frame (skip by `sampleFps` when the source is faster), luma mean per sampled frame on a ⅛-scale grayscale; black = luma < `blackLuma` for ≥ `minBlackSec`; frozen = consecutive mean abs diff < `freezeDiff` for ≥ `minFreezeSec`; `durationSec` from the stream (else the last frame's time); `hasAudio` = an audio stream exists.
- `seedFault`: re-encode the input video into `out` with one fault: `black` (frames in `[atSec, atSec+lenSec)` → black; defaults at = 40 % of the duration, len = 0.6 s), `freeze` (repeat the frame at `atSec` for `lenSec`, default 0.8 s), `cut` (keep only the first `max(0.5, duration − lenSec)` seconds, default len = 1.5 s); no audio track.

- [ ] **Step 1:** write `tests/pythonJobs.test.ts` (each wrapper sends the right kind and payload, parses a good result, throws `WORKER_UNAVAILABLE` with no client, rejects a malformed result) and extend the two pinned tests → fail.
- [ ] **Step 2:** implement the protocol, the wrappers, the cancel fix → TS tests pass.
- [ ] **Step 3:** implement the Python handlers; run `selftest_kinds.py` with the venv → every line PASS.
- [ ] **Step 4:** docs; `npm run check` → green.
- [ ] **Step 5: Commit** `workers: frame sheets, picture comparison, a black/frozen scan and seeded faults as Python worker kinds (FR-LOC-03; PyAV + numpy only; a cancel now reaches the worker)`

---

## Task D: The harness skeleton: protocol, four plugins, playbooks, the plan store

**Requirements:**
- FR-PLN-01 (M, Next): "keep one plan of record per ad: script → slots → parts → takes, with picks, approvals, notes and check results". Verified by schema tests.
- FR-PLN-02 (M, Next), the data half: "give every reference a role (cast, product, place, style, master) and let a slot accept only the roles its kind declares". Verified by "a wrong role is refused" (the refusal itself is Task I's validator; this task gives `acceptsRole` and the schemas).
- FR-EXT-05 (M, Next): "describe an ad category as a playbook file with a version; a project pins the version it started with". Verified by "an old project is unchanged by a new playbook version".
- FR-GEN-07 (M, Next), the data half: "store with every take what made it: prompt, model, settings, references, cost and run" (the `Take` schema; Task L records them).

**Files:**
- Create: `src/kernel/protocol/harness.ts` exactly as C1.
- Create with `node scripts/scaffold.mjs <id> "<Name>"`, then fill: `src/plugins/production/`, `src/plugins/knowledge/`, `src/plugins/verify/`, `src/plugins/replay/` (manifest, `index.ts`, `docs/index.md`, a test) per C2. `verify` and `replay` stay minimal here (manifest, docs page, an empty `activate` returning a no-op disposer); `replay` declares its settings: `sourcePath` (string, "Recorded kit folder", default ""), `creditsPerVideo` (number, "Simulated credits per video", default 10), `creditsPerImage` (number, "Simulated credits per image", default 0).
- Modify: `src/plugins/registerCore.ts` (C2 order), `src/sidebar/icons.ts` (two new names: `Storyboard` → Phosphor `FilmStrip`, `Knowledge` → Phosphor `Brain`; per-path imports `@phosphor-icons/react/dist/csr/<Name>`).
- Create: `src/plugins/production/playbooks/broll-voiceover.v1.json`, `avatar-broll.v1.json` (C6) and `src/plugins/production/playbooks.ts`: `bundledPlaybooks(): Playbook[]` (parsed with `PlaybookSchema` once), `latestPlaybook(id)`, `findPlaybook(id, version)`, `registerPlaybook(p)` (for tests and the optional user folder), and `userPlaybooks()` that reads `<appData>/playbooks/*.json` with plugin-fs inside Tauri (skipped elsewhere; a bad file is logged and skipped).
- Create: `src/plugins/production/repo.ts` — the plan repository over `ctx.databases.open("broll-production", { version: 1, stores: { plans:{keyPath:"id"}, takes:{keyPath:"id"}, marks:{keyPath:"id"} } })`: `listPlans(projectId)`, `getPlan(id)`, `putPlan(plan)` (bumps `rev` and `updatedAt`), `takesOf(planId)`, `putTakes(takes)`, `marksOf(planId)`, `putMarks(marks)`; a per-session cache per plan; every write emits `plan.changed`. Parse every record with its schema on read (an unparseable record is logged and skipped, never deleted).
- Create: `src/plugins/production/script.ts` — `parseScriptText(text: string, source: string): Script`: headings `Hook 1`/`H1`/`Hook:` → hook sections (`H1`, `H2`…), `Body`/`B` → `B`, `CTA` → `CTA`; text without headings is one body section `B`; lines = sentences (split after `.`, `!`, `?` followed by a space), ids `<section>-L01`…; `firstLine` = the first non-empty line of the text.
- Create: `src/plugins/production/commands.ts` — `plan.list`, `plan.get`, `plan.playbooks`, `plan.create`, `plan.archive` (C3). `plan.create` pins `{ id, version, frozen: <the whole playbook> }`, sets `provider` (param, else the playbook's, else undefined), `gates.brief = { state: "waiting" }`, `source.kind = "new"`.
- Create: `src/plugins/production/ui/StoryboardPlaceholder.tsx` and `src/plugins/knowledge/ui/KnowledgePlaceholder.tsx` — minimal tab bodies ("Plans of this project: …" list from `plan.list`; "Knowledge arrives in the next step") so the tabs exist; Tasks H and F replace them.
- Modify: `docs/handbook/command-catalog.md` (a `## plan.*` section with the five rows).
- Create: `tests/harness.protocol.test.ts`, `tests/production.plugin.test.ts`, `tests/playbooks.test.ts`; extend the skeleton tests the scaffold made for the four plugins.
- Docs: each plugin's `docs/index.md` (Agent-Skills frontmatter: `name: bcv-plugin-<id>`, a third-person trigger `description` over 40 characters; body Purpose / Words first / What it contributes / How it works / Decisions / How to extend it); then `node scripts/sync-skills.mjs`. Create `docs/architecture/19-the-harness.md` with the chapter template (Purpose · Words you need · How it works · Decisions · Rules that must hold · Where it lives · Things that trip people up · Terms for the glossary), covering the protocol and the plan store; later tasks add their parts to it.

- [ ] **Step 1: Write the failing tests:**
  - `tests/harness.protocol.test.ts`: `it("FR-PLN-01: a plan, a take and a mark round-trip through their schemas")`, `it("FR-PLN-01: a take keeps prompt, model, settings, references, cost and run")` (FR-GEN-07 data half), `it("FR-PLN-02: a slot kind accepts only the roles it declares")` (`acceptsRole`), `it("every RULE_KINDS entry parses its own example blanks")`.
  - `tests/playbooks.test.ts`: `it("both bundled playbooks parse and declare every stage their parts name")`, `it("FR-EXT-05: an old plan is unchanged by a new playbook version")` — create a plan on v1, `registerPlaybook` a v2 of the same id with an extra stage, `plan.get` still shows v1's stages and `playbook.version === 1`.
  - `tests/production.plugin.test.ts` (with `import "fake-indexeddb/auto"`): the four plugins activate on a fresh host; the Storyboard and Knowledge tabs exist; `plan.create` → `plan.list` → `plan.get` round trip; `plan.archive` refuses `source:"agent"`; `parseScriptText` cases (headings, no headings, first line).
- [ ] **Step 2:** run → fail. **Step 3:** implement. **Step 4:** run → pass, and `tests/pluginHost.test.ts` (all core plugins active, in order), `tests/commandCatalog.test.ts`, `tests/docsIndex.test.ts` pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `harness: the plan of record, two versioned playbooks and four plugin skeletons (FR-PLN-01, FR-PLN-02 data, FR-EXT-05 pinning: production / knowledge / verify / replay, src/kernel/protocol/harness.ts, the broll-production store)`

---

## Task E: The kit importer

**Requirement (FR-PLN-04, M, Next):** "import a finished kit in the folder standard of 29 October 2026 as a read-only plan". Verified by "EL WK 41 arrives with 1,174 media records and 188 marks".

**The folder standard `project/1`** (read `D:\Studio\Projects\PROJECT_STANDARD.md` and `D:\Studio\Projects\_schemas\*.json` — read only). The files the importer reads, all relative to the kit folder, all optional except `project.json` and `media.json`:
- `project.json` — `{ schema:"project/1", id, title, category, brand, sections:[{id,label,kind}], format:{aspect,…} }`.
- `plan/plan.json` — `{ schema:"plan/1", script:{<sectionId>: text}, refs:{"@Name": "relative/path"}, avatar:[{id,name,file,aspect,note}], lines:[{id, section, lead, seconds, frame, text, note}], broll:{slots:"plan/broll/plan_slots.json"} }`.
- `plan/broll/plan_slots.json` — an array of `{ id, section, words, idea, ref, frame_prompt, video_prompt, video_model, video_seconds, existing, time, seconds }`.
- `media.json` — `{ schema:"media/1", media:[{ media_id, media8, kind, section, item, part, take, file, status, prompt, model, aspect, created, source, sha256, bytes, width, height }] }`; `file` is relative or null (`status:"missing"`); parts are `frame`, `end`, `video`, `line`, `image`, `clean`, `4k`, `upload`.
- `review/marks.json` — `{ schema:"marks/1", marks:{ "<section>:<item>:<part>": { mark: "approve"|"redo"|"reject"|"", note, media, at, by, answered?, answered_at?, was?: [{mark, media, at, by}] } } }`.
- `review/checks.json` — `{ <media_id>: { line, wer, missing, extra, heard, flags, engine, at, … } }` (word checks of avatar lines).
- `brief/script.txt` — the script text.

**Files:**
- Create: `src/plugins/production/kit/importKit.ts` (pure): `importKit(files: KitFiles, o: { planId: string; projectId: string; root: string; now: number; newId: () => string }): { plan: Plan; takes: Take[]; marks: Mark[]; report: ImportReport }` with `KitFiles = { project: unknown; plan?: unknown; slots?: unknown; media: unknown; marks?: unknown; checks?: unknown; script?: string }` and `ImportReport = { mediaRecords: number; takes: number; missingFiles: number; marks: number; slots: Record<string, number>; references: number; warnings: string[] }`.
- Create: `src/plugins/production/kit/readKit.ts` — reads the files with plugin-fs (`readTextFile`, `exists`), tolerant of missing optional files; throws `NOT_FOUND` naming the folder when `project.json` or `media.json` is missing.
- Modify: `src/plugins/production/commands.ts` (+ the manifest's command list): `plan.importKit { path }` → reads, imports, stores, returns `{ planId, report }`; the plan is `readOnly: true`, `source: { kind:"kit", path, at }`, `script.confirmedAt` = the import time (a finished kit's script is the delivered one), every gate `passed` except none.
- Create: `tests/fixtures/kit-mini/` — a synthetic kit (`project.json` with 2 hook sections and 1 body section, `plan/plan.json` with 2 avatar items and 3 lines, `plan/broll/plan_slots.json` with 4 b-roll slots, `media.json` with about 20 records including one `missing`, one `upload`, one `4k`, `review/marks.json` with approvals, a redo with a note, and a cleared mark with `was` history, `review/checks.json` with one record). No client names, no real quotes.
- Create: `tests/kitImport.test.ts`.
- Docs: `src/plugins/production/docs/index.md` (importing a kit), `docs/architecture/19-the-harness.md` (the import mapping; Decisions rows: every media record becomes a take, unknown items become `asset` slots, imported plans are read-only).

**Mapping (decided):**
- Playbook: category `avatar-broll` → `avatar-broll` v1; `broll-only` → `broll-voiceover` v1; anything else → `avatar-broll` v1 with a warning.
- Script: sections from `project.json` (`kind` hook/body/other); lines from `plan.lines` (avatar kits) else from `plan.script` split into sentences; `source` = `"<kit folder>/brief/script.txt"` when that file exists, else `project.json`; `firstLine` = the first non-empty line.
- References: every `plan.refs` entry → `{ id: name without "@", name, role, handle: { src:"file", path } }` with the role guessed from the name: `/bottle|product|label|pack/i` → product; `/sheet|owner|avatar|cast|dog|person|woman|man/i` → cast; `/refshot|shot|scene|style/i` → style; `/room|kitchen|place|location|set/i` → place; `/master|start/i` → master; else style. Paths are absolute, made canonical with `canonicalPath` (`src/kernel/media/probeCache.ts`).
- Slots (order = sheets, then lines and b-rolls in script order by section then id):
  - `plan.avatar[]` → kind `sheet`, section `"cast"`, words = name, idea = note.
  - `plan.lines[]` → kind `line`, section = line.section, words = text, seconds = line.seconds, `lineId` = id, prompts `{ line: lead + " " + text }`.
  - `plan_slots[]` → kind `broll`, section, words, idea, `start` = time, `seconds`, prompts `{ frame: frame_prompt ?? "", video: video_prompt ?? "" }`, models `{ video: video_model }`, `refs` = the reference whose name ends with `_<ref>` (e.g. `RefShot_R01` for `R01`) as role `style`, `motion` = `"move"`.
  - Every media `item` that is no slot → a slot of kind `asset`, section `"assets"`, words = the item id (listed in `report.warnings` once as a count).
- Takes: EVERY media record → one take. Part: `frame`/`end`/`video`/`line`/`image` keep their name; `clean`/`4k`/`upload` → `extra` (the kit's part kept in `settings.kitPart`). `n` = the record's `take` (else the order of `created`). `kind` = image or video from the record. `status` = `"missing"` when `file` is null or the record says missing, else `"arrived"`. `handle` = `{ src:"file", path: canonical(root + "/" + file) }`, `diskPath` = the same path. `prompt`, `model`, `settings: { aspect, kitPart }`, `width`, `height`, `source: "kit"`, `provider: { id: source.engine ?? "kit", mediaId: media_id }`, `createdAt` = `Date.parse(created)` (else the import time), `kit: { media: <the record>, check?: <its checks.json entry> }`.
- Marks: for each key `<section>:<item>:<part>`: first the `was` entries oldest first, then the current one when its `mark` is not empty; `approve` → kind approve; `redo` → redo (with `note`); `reject` → reject; an empty current mark after `was` → kind `clear`; `answered` → an extra `answer` mark with the answer text. `by`: `"page"` and `"user"` → `"person"`, anything else → `"kit"`. `takeId` = the take whose `provider.mediaId` equals the mark's `media`. Part `image`/`frame`/`end`/`video`/`line` as in the key.
- `report.marks` counts the keys of `marks.json` (188 for EL WK 41), `report.mediaRecords` counts `media.json` records (1,174).

- [ ] **Step 1: Write the failing tests** in `tests/kitImport.test.ts`:
  - `it("FR-PLN-04: a kit becomes a read-only plan with every media record as a take")` (fixture counts).
  - `it("FR-PLN-04: marks keep their history, notes and answers, and point at their takes")`.
  - `it("FR-PLN-04: a missing file becomes a missing take, never an error")`.
  - `it("FR-PLN-04: roles are guessed from reference names")`.
  - `it.skipIf(!existsSync("D:/Studio/Projects/elwk41/media.json"))("FR-PLN-04: EL WK 41 arrives with 1,174 media records and 188 marks")` — reads the real kit with Node's `fs` (read only) and calls `importKit` directly: `report.mediaRecords === 1174`, `takes.length === 1174`, `report.marks === 188`.
  - `it("plan.importKit refuses a folder without project.json")` (fake reader).
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `production: import a finished kit as a read-only plan (FR-PLN-04: every media record a take, marks with their history, roles guessed from names; EL WK 41 = 1,174 takes and 188 marks)`

---

## Task F: The knowledge plugin

**Requirements:**
- FR-KNW-01 (M, Next): "keep every fact, rule and lesson as one record with a scope, the author's words, a date and a status". Verified by schema tests.
- FR-KNW-02 (M, Next): "record for every rule what enforces it (a default, a refusal, a check, a gate or only guidance), and show how many rules have only guidance". Verified by a unit test.
- FR-KNW-03 (M, Next): "import the existing lessons as proposed rules, and make none of them active before a person accepts it". Verified by "an import count test".

**Files:**
- Create: `src/plugins/knowledge/repo.ts` (database `broll-knowledge`, stores `records` and `meta`; same rules as the plan repo), `src/plugins/knowledge/commands.ts` (C3: list, get, stats, import, propose, accept, drop, update, rulesFor, ruleKinds), `src/plugins/knowledge/importers.ts` (pure), `src/plugins/knowledge/scope.ts` (pure: `inScope(record, q)`), `src/plugins/knowledge/starter.json` + seeding, `src/plugins/knowledge/ui/KnowledgeView.tsx` (+ its store and CSS), replacing the placeholder.
- Modify: `src/plugins/knowledge/manifest.ts`, `index.ts`, `docs/index.md`; `docs/handbook/command-catalog.md` (`## knowledge.*`).
- Create: `tests/fixtures/knowledge/rules-mini.json` (a synthetic `rules/1` file: 3 rules incl. one `conflict`, 2 mistakes, 1 conflict row) and `tests/fixtures/knowledge/lessons-mini.md` (4 synthetic lessons in the research format below), `tests/knowledge.test.ts`.
- Docs: plugin page; `docs/architecture/19-the-harness.md` (the knowledge part; Decisions rows: imports arrive as proposals; a person binds a rule by choosing a rule kind; dropped records are kept).

**Importers (pure):**
- `rules/1` JSON (the folder standard's `rules.json`, schema in `D:\Studio\Projects\_schemas\rules.schema.json`): every `rules[]` → a `rule` record (title, text, `words` from `user_words`, `date` = `since`, `scope` = `{ level: scope.kind, target: scope.id }`, `source.ref` = `ref`, `source.file` = the path, `conflict` = `status_note` when `status === "conflict"`); every `mistakes[]` → a `lesson` record (text = what_happened + " Correction: " + correction); binding `{ kind: "guidance" }`. Status ALWAYS `proposed`, whatever the file says.
- Lessons markdown (the research digests' format): blocks that start with a line `**CODE-NNN. Title.**` (regex `^\*\*([A-Z]+-\d{3})\. (.+?)\*\*\s*$`), followed by bullet lines `- Rule: …`, `- Incident: …`, `- Detection: …`, `- Check today: …`, `- Software: …`, `- Scope: …`, `- Source: …` (labels may carry text in brackets, e.g. `- Rule (newest, 12-11): …`). → a `lesson` record: title, text = the Rule line, `source.codes = [CODE-NNN]`, `scope` from the Scope line (`/brand|TREVO|ELORA|Tavio|Aurivita|OnlyHuman|Spartan/i` → level brand with the name as target; `/category|b-?roll|avatar|animation|drama/i` → category; `/model|Veo|Omni|Nano|Kling/i` → model; else global — the importer is data-driven and must not be in a provider-word file path: keep these regexes in a JSON or as plain strings without the forbidden words, see I15), and a SUGGESTED binding from the Software line (`deterministic`/`audio` → check, `vision` → check, `human` → gate, else guidance) stored in `binding.kind`; status `proposed`. The Incident text is NOT stored (it quotes private chats); only `source.file` and the code point at it.
- Dedupe: a record whose `source.ref` or first code already exists is skipped (`skipped` count).

**Starter pack (`starter.json`):** about 20 PROPOSED rules written in plain words (no quotes from chats), each with `source.codes` from the owner's lesson list, a scope and a filled binding: "Only a person approves" (refusal, codes WORK-001, TOOL-001), "No paid work without an approved amount" (refusal, `number.max` metric `spend.unapproved` limit 0, codes WORK-002, TRV-009), "No video from a start frame a person has not approved" (refusal, `part.requiresApproved` `{ part: "video", before: "frame" }`, codes POST-013, BRAND-008), "Image prompts are minimal" (check, `prompt.maxWords` `{ n: 60, parts: ["image","frame"] }`, codes UGC-011, POST-010), "A b-roll's clip starts on its approved start frame" (check, codes ANIM-015), "Nobody talks in a silent b-roll" (check, codes ANIM-050), "The words said are the script's words" (check, codes UGC-004, POST-092), "Every product shot carries the product reference" (refusal, `slot.requiresRole` `{ slotKind: "broll", role: "product", when: "product" }`, codes TRV-007), "Clips at 1.04× in the cut" (default, `setting.equals` `{ setting: "cut.speed", value: 1.04 }`, codes TRV-104, BRAND-029), "One or two takes per picture" (default, `number.max` `{ metric: "takes.image", limit: 2 }`, codes POST-015, ANIM-010), "A small first batch" (guidance, codes UGC-017), "Change only what the note asks" (guidance, codes WORK-005), "Read labels at full size, never on a thumbnail" (gate, codes UGC-027, TRV-008), "Does this person look real" (gate, UGC-010), "Never send a paid request twice" (refusal, PLAT-008), "Never re-send a refused prompt unchanged" (refusal, TOOL-006), "A text note never causes a re-generation" (refusal, TRV-002), "Cut by the sound, not by the word timer" (guidance, UGC-003), "A check must be able to fail and say what it did not cover" (guidance, WORK-018), "Ask before paid work and say the price" (refusal, WORK-002). Seeded once per install (`meta.starterSeeded`), all `proposed`.

**The Knowledge tab:**
- Header: "N records · A active rules · G have only guidance" (`knowledge.stats`), buttons "Import…" (a path prompt via `promptDialog`; Tauri's open dialog when available) and a filter bar (kind, status, scope level, binding, search).
- Two views: **Inbox** (status `proposed`, newest first, multi-select, "Accept", "Drop", "Edit" — person-only commands dispatched as UI) and **All records**; a detail pane: title, text, words with dates, scope, binding (a person can change kind, rule kind and blanks; blanks edited as JSON text validated against the rule kind), source codes, status history.
- A **Checks** section at the bottom: `check.list` results (title, what it does not cover, accuracy "bad caught x/y · good passed x/y · let through: …"); when `check.list` is unknown, the line "The verify plugin is off."
- Windowed list past 200 rows (in-house, like the Navigator). No keydown listeners; a surface `knowledge.view` with `/` focusing the search and `A`/`D` on the selected proposal (repeat "ignore").

- [ ] **Step 1: Write the failing tests** in `tests/knowledge.test.ts`:
  - `it("FR-KNW-01: a record keeps scope, words, date and status through the store")`.
  - `it("FR-KNW-02: stats count the rules that have only guidance")`.
  - `it("FR-KNW-03: an import makes every record a proposal and none active")` — rules-mini (3 rules + 2 mistakes → 5 proposals) and lessons-mini (4 → 4); a second import skips all 9.
  - `it("FR-KNW-03: only a person accepts")` — `knowledge.accept` with `source:"agent"` → `REJECTED`; with `ui` → active.
  - `it("rulesFor returns only active rules in scope")` — global + the matching brand, not another brand's.
  - `it("a binding's blanks are checked against its rule kind")` — `knowledge.update` with bad blanks → `BAD_PARAMS`.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `knowledge: one store for facts, rules and lessons, imported as proposals a person accepts (FR-KNW-01, 02, 03: scopes, bindings and rule kinds, the Knowledge tab, a starter pack of proposed rules)`

---

## Task G: The verify plugin: four checks, known examples, honest answers

**Requirements:**
- FR-CHK-01 (M, Next): "give every check one of four answers (PASS, FAIL, UNSURE, NOT CHECKED), with its evidence and with what it did not look at".
- FR-CHK-02 (M, Next): "answer NOT CHECKED, never PASS, when a check crashed or could not run". Verified by "a check that throws gives NOT CHECKED".
- FR-CHK-03 (M, Next): "test every check on known good and known bad examples, show beside the check how many of each it got right, and list every known bad example it let through".
- FR-CHK-05 (M, Next): "check every arriving clip against its start frame: the clip's first frame is the frame that was approved".
- FR-CHK-06 (M, Next): "check the sound: nobody speaks in a silent b-roll; the words said are the words of the line".
- FR-CHK-11 (M, Next): "check every arriving take's length and pixel size against the plan, and that it holds no black or frozen stretch".
- NFR-HON-01 (Next): "never report PASS for a check that did not run, and show each check's measured accuracy".

**Files:**
- Create: `src/plugins/verify/checks/types.ts` — `interface CheckDef { id; version; title; appliesTo(s: CheckSubject): boolean; notCovered: string[]; run(s: CheckSubject, io: CheckIO, signal: AbortSignal): Promise<Omit<Verdict, "id"|"planId"|"takeId"|"checkId"|"checkVersion"|"at"|"runId">> }`, `interface CheckIO { compareImages; scanVideo; transcribeFile; evidenceDir(): string }` (the Task C wrappers, injected).
- Create: `src/plugins/verify/checks/startFrame.ts`, `mediaShape.ts`, `noSpeech.ts`, `lineWords.ts` (the decision rules below, each a pure function of the worker result plus the subject), `src/plugins/verify/checks/index.ts` (the registry).
- Create: `src/plugins/verify/runner.ts` — runs a batch: ONE run per `check.run` call (`ctx.runs.start("check.run", "Checking N takes", { lane: "worker:python-worker", verb: "Checking" })`, `started()` when the first check starts, `progress(pct, "<checkId> · <takeId>")`), every (subject × applicable check) in order; a throw, a timeout, a cancel or a missing worker → a `NOT_CHECKED` verdict whose summary names the reason ("the worker is not running", "timed out after 60 s", "the file is missing", the error message); stores each verdict and emits `check.verdict`.
- Create: `src/plugins/verify/repo.ts` (`broll-verify`: `verdicts`, `examples`, `calibrations`), `src/plugins/verify/commands.ts` (C3: list, run, verdicts, examples, seed, addExamples, calibrate), `src/plugins/verify/calibrate.ts` (pure scoring).
- Modify: the verify manifest, `index.ts`, `docs/index.md`; the catalog (`## check.*`).
- Create: `tests/verify.test.ts`.
- Docs: plugin page; `docs/architecture/19-the-harness.md` (checks part; Decisions rows: four answers; thresholds are parameters measured by calibration; a batch is one run).

**The four checks (version 1 each):**

| id | applies to | worker | PASS | FAIL | UNSURE | evidence | notCovered |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `startFrame` | kind video, part video or line, `expect.startFramePath` set | `compareImages { a: path, aAtSec: 0, b: startFramePath, out }` | diff ≤ 0.06 and hamming ≤ 10 | diff ≥ 0.15 or hamming ≥ 20 | otherwise | the side-by-side picture, diff, hamming | "colour and motion after the first frame" |
| `mediaShape` | kind video | `scanVideo { path }` | none of the faults | length off by more than max(0.5 s, 15 %) from `expect.seconds`; aspect off by more than 2 % from `expect.aspect` (or width/height when given); a black stretch; a frozen stretch | `expect.seconds` absent → judge the rest and add "length not planned" to notCovered | measured duration, size, the stretches with times | "sound", "what the picture shows" |
| `noSpeech` | kind video, `expect.silent === true` | `transcribeFile { path }` | no word | ≥ 2 words with prob ≥ 0.5 (or no prob given) | exactly 1 word, or only low-probability words | the words heard with times | "music and sound effects", "speech under 0.5 s" |
| `lineWords` | part line, `expect.words` set | `transcribeFile { path }` | after dropping a spoken lead-in of up to 4 words before the first matching word, word error rate 0 | any missing script word | only extra words after the lead-in | heard text, missing, extra, WER | "how the words sound", "timing" |

Words are normalised: lower case, apostrophes removed, punctuation removed, digits kept as written. WER = Levenshtein distance over word arrays / script word count.

**Known examples and calibration:**
- An example: `{ id, checkId, kind: "seeded"|"flagged"|"approved", expected: CheckAnswer, subject: CheckSubject, note?, sourceTakeId? }`.
- `check.seed { subjects, faults? }`: for each subject (normally an approved take), creates `approved` examples expecting PASS for every check that applies, and seeded bad copies through the worker's `seedFault` into `<appData>/verify/examples/<id>.mp4` — `black` and `freeze` → `mediaShape` expects FAIL; `cut` → `mediaShape` expects FAIL (length) when `expect.seconds` is set; `wrongStart` (no new file: the subject paired with ANOTHER subject's start frame) → `startFrame` expects FAIL.
- `check.addExamples` stores examples a caller built (Task L adds the `flagged` ones from imported kit checks).
- `check.calibrate { checkId }`: one run over that check's examples → a calibration `{ checkId, version, at, good: { right, total }, bad: { right, total }, unsure, notChecked, letThrough: string[] }` (a bad example answered PASS is "let through"; UNSURE on a bad example is not counted right and not let through). `check.list` returns each check with its latest calibration as `accuracy`.

- [ ] **Step 1: Write the failing tests** in `tests/verify.test.ts` (fake `CheckIO`, `fake-indexeddb`):
  - `it("FR-CHK-01: every verdict has an answer, a summary, evidence and what it did not cover")`.
  - `it("FR-CHK-02: a check that throws gives NOT CHECKED, never PASS")` and `it("FR-CHK-02: a missing worker gives NOT CHECKED with the reason")`.
  - `it("FR-CHK-05: a clip whose first frame differs from the approved frame fails")`, `…a matching one passes`, `…an in-between one is UNSURE`.
  - `it("FR-CHK-06: speech in a silent b-roll fails with the words heard")`, `it("FR-CHK-06: a take that drops a script word fails; a lead-in is allowed")`.
  - `it("FR-CHK-11: a black or frozen stretch fails; a wrong length fails; a wrong aspect fails")`.
  - `it("FR-CHK-03: calibration counts right answers on good and bad examples and lists the bad ones let through")`.
  - `it("NFR-HON-01: check.list shows each check's measured accuracy")`.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `verify: four honest checks on every arriving take, with known examples that measure them (FR-CHK-01, 02, 03, 05, 06, 11, NFR-HON-01: start frame, length/size/black/frozen, no speech, the line's words)`

---

## Task H: The Storyboard tab

**Requirements:**
- FR-PLN-05 (M, Next): "show the plan as one card per slot in script order: the words, what is wanted and why, the references, every take, the checks".
- FR-PLN-06 (S, Next): "draw the ad to scale: a lane per hook and a bar per slot as wide as its seconds, coloured by state".
- FR-REV-01 (M, Next), the keys: "let a person approve a take, or send it back with a note, with one key each" (the commands are Task J's; this task binds the keys and the buttons).
- NFR-PERF-03 (Next): "open a Storyboard of 400 slots in under one second, with no frame longer than 50 ms while scrolling, and fewer than 2,000 elements on the page".

**Files (all under `src/plugins/production/ui/` unless named):**
- Create: `storyboardStore.ts` (zustand: current planId per project (also kept in `localStorage` key `bcv:storyboard:<projectId>`), the loaded plan + takes + marks + verdicts + spend totals, filter, query, selection `{ slotId, part?, takeId? }`, loading state; loaders that page through `plan.get` and `check.verdicts` until `next` is null; reloads on `plan.changed`, `check.verdict`, `spend.changed` events (`ctx.events.on`)).
- Create: `derive.ts` (pure): `rowsOf(plan, takes, marks, verdicts, filter, query)` → rows in script order grouped by the playbook's groups; `partStateOf` — Task J writes the real one in `src/plugins/production/stages.ts` in parallel with you, so do NOT create `stages.ts`: put a local `partStateOf` following C7 inside `derive.ts` with the comment `// replaced by stages.ts after the wave-3 merge` (the controller switches it); `stripOf(plan, takes, marks)` → lanes (one per hook section, one "Body" lane for body/cta/other) and bars `{ slotId, start, seconds, state }` (start = slot.start, else cumulative by order within the lane; seconds = slot.seconds ?? 2); `countsOf(rows)` for the filter bar.
- Create: `windowing.ts` (pure): `visibleRange(scrollTop, viewportHeight, rowHeights: number[], overscan = 4): [start, end]` with prefix sums (binary search).
- Create: `StoryboardView.tsx` (the tab; replaces the placeholder), `PlanHeader.tsx`, `AdStrip.tsx`, `FilterBar.tsx`, `SlotRow.tsx`, `TakeThumb.tsx`, `CheckChips.tsx`, `Player.tsx`, `NewPlanDialog.tsx`, `ImportKitDialog.tsx`, `storyboard.css` (tokens only).
- Create: `src/plugins/production/surface.ts` — surface `plan.storyboard` (`ctx.surfaces.register`, `defaultFor: [<storyboard tab id from the manifest>]`, `history: "plan"`), bindings: `ArrowDown`/`ArrowUp` (next / previous slot, repeat allowed), `ArrowRight`/`ArrowLeft` (next / previous take, repeat allowed), `a` (`plan.approve` on the selected take), `r` (`promptDialog` for a note, then `plan.redo`), `p` (`plan.pick`), `g` (`plan.showTake`, Task K), `/` (focus the search). Toggle-like keys declare `repeat: "ignore"`. A key whose command is unknown (a later task not merged yet) answers `null` (not consumed).
- Modify: `src/plugins/production/index.ts` (mount the view and the surface), the manifest.
- Create: `tests/storyboard.test.ts` (pure functions only — the suite has no DOM).
- Docs: plugin page; `docs/architecture/19-the-harness.md` (the Storyboard part; Decisions rows: in-house windowing; one player; the strip's lanes).

**Look and behaviour (the owner's kit page and Ad Factory storyboard, inside the app):**

```text
 [plan ▾] EL WK 41 · AI avatar + b-rolls v1 · read-only            [New plan…] [Import kit…]
 Brief ✓ ─ Plan ✓ ─ Cast & product ✓ ─ Frames ● 14 to review ─ Videos ○ ─ Cut ○        trust: off
 Spend 212 of 400 approved [Approve spend…]                              [Request gate] [Pass gate]
 Script: brief/script.txt — "Shelters have this trick…"  [This is the script]   (only while waiting)
──────────────────────────────────────────────────────────────────────────────────────────────
 THE AD, TO SCALE   0s      5s      10s      15s      20s
 Hook 1  ▓▓▓▓░░▓▓▓
 Body    ▓▓▓▓▓▓░░░▓▓▓▓▓▓▓▓░░▓▓▓▓      ▓ approved ░ to review ▒ redo · nothing yet
──────────────────────────────────────────────────────────────────────────────────────────────
 All 212 · To review 14 · Redo 3 · Approved 188 · In progress 7 · Check flags 5     [ / search ]
──────────────────────────────────────────────────────────────────────── ┬ PLAYER ───────────
 B-041  0:12.4 – 0:14.9  "...the serum goes straight to the root..."  ● │ (the selected take)
 WHAT WE WANT       │ BUILT FROM        │ TAKES                │ CHECKS  │ B-041 · video t1
 Close on the top…  │ ① Product (prod.) │ Frame [t1][t2 pick]  │ ✓ start │ prompt · model
 Why: …             │ ② Mark (cast)     │ Video [t1 ✓][t2]     │ ? words │ refs used
 move · 4 s         │                   │                      │ ✗ size  │
 A approve · R redo with note · P pick · G open on canvas                │
```

- One row per slot, fixed height per row (the slot kind decides: 196 px for `broll`/`line`, 150 px for `sheet`/`asset`), windowed with `visibleRange` (overscan 4). Take thumbnails through `CardPicture` + `cardMediaFrom({ kind, handle, … })` (`zoomAware={false}`, owner `storyboard:<takeId>:<useId>`, controlled `hovered`), 72 px tall; a missing take is a gray box with "missing". Badges: `✓` approved by a person, `✓T` approved by trust, `pick`, `redo` (the note in the tooltip), `kit` for imported marks.
- Checks column: for the selected take of the row (else the newest take of each part), one chip per verdict: ✓ PASS, ✗ FAIL, ? UNSURE, – NOT CHECKED; a click opens a popover with the summary, the evidence (a picture from `path` through the media layer as a file handle, values) and "not covered". When `check.verdicts` is unknown: one muted line "checks: the verify plugin is off".
- The player: ONE `MediaView` (`src/media/MediaView.tsx`) for the selected take (a file or blob handle), with the take's prompt, model, settings, references used and cost under it. It yields its slot when the tab is hidden (follow the Library pane's pattern).
- Buttons dispatch the same commands as the keys, as UI (find how the Studio's UI dispatches its person-only commands with `source:"ui"` — `src/plugins/studio/commands.ts` `uiOnly` — and do the same).
- An empty project shows two big actions: "Import a finished kit" and "Start a new plan".
- New plan dialog: title, playbook (`plan.playbooks`), provider (text, default the playbook's), script source + text (a textarea; or "from a Documents script" when a `docs.*` read command exists — otherwise only the textarea). Import dialog: a folder path (Tauri's folder picker when available) → `plan.importKit` → shows the report.
- NFR-PERF-03 budget: no more than ~120 elements per mounted row, at most about 14 rows mounted → under 2,000 elements. Never subscribe the view to per-frame values.

- [ ] **Step 1: Write the failing tests** in `tests/storyboard.test.ts`:
  - `it("FR-PLN-05: rows come in script order, one per slot, grouped by the playbook's groups")`.
  - `it("FR-PLN-05: a row carries words, want and why, references, every take and the checks")` (from `rowsOf`).
  - `it("FR-PLN-06: the strip has a lane per hook and bars as wide as their seconds, coloured by state")`.
  - `it("NFR-PERF-03: 400 slots mount at most 14 rows")` (`visibleRange` on 400 rows of 196 px in a 900 px viewport), and `it("NFR-PERF-03: a mounted row stays under the element budget")` (a pure estimate of elements per row from `rowsOf` × the template: ≤ 120).
  - `it("filters and search count and select the right rows")`.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `production: the Storyboard tab, one card per slot with the ad to scale (FR-PLN-05, FR-PLN-06, NFR-PERF-03, the review keys of FR-REV-01: windowed rows, one player, check chips)`

---

## Task I: Propose, validate, patch: the plan checks before money is spent

**Requirements:**
- FR-PLN-03 (M, Next): "accept a plan that an agent proposes as data, check it, and store it only when it is valid".
- FR-PLN-02 (M, Next), the refusal: "let a slot accept only the roles its kind declares". Verified by "a wrong role is refused".
- FR-CHK-04 (M, Next): "check the plan before any money is spent: a missing end frame, a product shot without a product reference, the prompt rules, the script rebuilt word for word". Verified by one test per rule.

**Files:**
- Create: `src/plugins/production/validate.ts` (pure): `validatePlan(o: { script: Script; references: Reference[]; slots: Slot[]; playbook: Playbook; rules: KnowledgeRecord[] }): { ok: boolean; faults: Fault[] }`, `Fault = { code: FaultCode; slotId?: string; message: string; rule?: string; detail?: unknown }`.
- Create: `src/plugins/production/planOps.ts` (pure): `applyOps(plan, ops) → plan` for `PlanOp` = `{ op:"setSlot", slotId, fields }` · `{ op:"addSlot", slot, after?: string }` · `{ op:"removeSlot", slotId }` · `{ op:"moveSlot", slotId, toIndex }` · `{ op:"setReference", ref }` · `{ op:"removeReference", refId }`; `order` renumbered after every op.
- Create: `src/plugins/production/planHistory.ts` — per-plan past/future stacks (in memory, 50 deep) of `{ slots, references }` snapshots; `registerHistoryProvider({ id: "plan", views: [<storyboard tab id>], canUndo, canRedo, undo, redo })` from `src/kernel/registry/history.ts`, armed in `activate` and disposed in the deactivate (the Studio's `armTimelineHistory` is the model); undo and redo write the plan and emit `plan.changed`.
- Modify: `src/plugins/production/commands.ts` (+ the manifest): `plan.propose`, `plan.validate`, `plan.patch` (C3). All three read the active rules through `ctx.commands.dispatch("knowledge.rulesFor", { project, brand, category, provider })` — when that command is unknown, validate with the playbook alone and add a warning fault `KNOWLEDGE_OFF` (warnings do not make `ok` false). Refusals: a read-only plan (`REJECTED` "This plan is a read-only import."), the brief gate waiting (C7 sentence, `NOT_READY`).
- Create: `tests/validate.test.ts`.
- Docs: plugin page; `docs/architecture/19-the-harness.md` (plan checks; Decisions rows: a proposal is stored whole or not at all; warnings never block).

**Fault codes (one test each):**

| Code | When | Blocks |
| --- | --- | --- |
| `UNKNOWN_SLOT_KIND` | `slot.kind` is not a slot kind of the pinned playbook | yes |
| `DUPLICATE_SLOT_ID` | two slots share an id | yes |
| `UNKNOWN_REFERENCE` | a slot names a `refId` not in the plan's references | yes |
| `ROLE_NOT_ACCEPTED` | a slot ref's role is not accepted by its kind (FR-PLN-02) | yes |
| `ROLE_MISSING` | a role the kind `requires` is absent; or an active `slot.requiresRole` rule applies (with `when:"product"` only for `product:true` slots) | yes |
| `PRODUCT_WITHOUT_REFERENCE` | `product: true` and no ref with role `product` | yes |
| `CHANGE_WITHOUT_END_FRAME` | `motion: "change"` and no `prompts.end` (or the kind has no `end` part) | yes |
| `PROMPT_TOO_LONG` | a prompt over the playbook's `maxWords` or an active `prompt.maxWords` rule (for its parts) | yes |
| `PROMPT_FORBIDDEN_WORD` | a prompt contains a word of the playbook's `forbid` list or an active `prompt.forbids` rule (whole-word, case-insensitive) | yes |
| `SCRIPT_MISMATCH` | the words of the timed slots of each script section, joined in order and normalised, differ from that section's script text; `detail` = `{ section, at: wordIndex, expected: "…5 words…", got: "…5 words…" }` | yes |
| `SAME_IDEA_TWICE` | two neighbouring slots have the same normalised idea | no (warning) |
| `KNOWLEDGE_OFF` | the knowledge plugin is off | no (warning) |

Normalisation for SCRIPT_MISMATCH: lower case, punctuation and apostrophes removed, whitespace collapsed. Sections without any timed slot are skipped (a plan may cover only some sections).

- [ ] **Step 1: Write the failing tests** in `tests/validate.test.ts`: one `it("FR-CHK-04: …")` per blocking code above, plus `it("FR-PLN-02: a wrong role is refused")`, `it("FR-PLN-03: an invalid proposal is not stored and answers every fault")`, `it("FR-PLN-03: a valid proposal is stored whole")`, `it("FR-BRF-03: a proposal waits for the confirmed script")`, `it("undo restores the plan before a patch")`.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `production: plans are proposed as data and checked before money is spent (FR-PLN-03, FR-PLN-02, FR-CHK-04: roles, product references, end frames, prompt rules, the script rebuilt word for word; undoable patches)`

---

## Task J: Review, gates, trust, the script gate and the briefing

**Requirements:**
- FR-REV-01 (M, Next): "let a person approve a take, or send it back with a note, with one key each" (the commands; the keys are Task H's).
- FR-REV-02 (M, Next): "keep an agent's pick and a person's approval as different records, and refuse an approval that comes from an agent, unless a person switched "trust this phase" on (FR-REV-05); such an approval is recorded as approved by trust". Verified by "the approve command is refused for an agent".
- FR-REV-03 (M, Next): "stop the work at every gate the playbook names until a person says yes, with the evidence on screen". Verified by stage tests.
- FR-REV-05 (S, Next): "offer a "trust this phase" switch per project that only a person can turn on, and write it into the history".
- FR-BRF-03 (M, Next): "show which script file is used, with its first line, and stop until a person confirms it". Verified by a gate test.
- FR-KNW-07 (M, Next): "give an agent a briefing for one project and stage: the state, the rules in scope, the budget, what is waiting". Verified by a content and size test.

**Files:**
- Create: `src/plugins/production/stages.ts` (pure, C7): `partStateOf(plan, slot, part, takes, marks, liveSlotIds?)`, `stageView(plan, takes, marks) → { current, stages: { id, label, gate, state: "passed"|"current"|"waiting"|"todo", blockers: string[] }[] }`, `canMake(plan, slotId, part, takes, marks) → { ok: true } | { ok: false; reason: string }`, `stageOfPart(playbook, slotKind, part)`.
- Create: `src/plugins/production/review.ts` — the commands `plan.approve`, `plan.pick`, `plan.redo`, `plan.clearMark`, `plan.setTrust`, `plan.requestGate`, `plan.passGate`, `plan.confirmScript`, `plan.stage` (C3). Every mark carries `stage` = the stage that makes its part. Read-only plans refuse every mark (`REJECTED`). `plan.setTrust`, `plan.passGate`, `plan.confirmScript` are person-only. `plan.approve` from an agent: trust on for that stage → mark `by: "trust"`; else `FORBIDDEN` "Only a person approves. Ask the person, or they can switch "trust this phase" on for <stage>." `plan.pick` from an agent with trust on → a pick mark AND an approve mark `by:"trust"`.
- Create: `src/plugins/production/briefing.ts` — pure `buildBriefing(o: { plan, takes, marks, stage?: string, rules: KnowledgeRecord[] | null, spend: SpendTotals | null }): Briefing`, and its registration: `registerBriefingSource` (Task B's seam) in `activate`, disposed on deactivate; `plan.briefing` command (C3) returns the same object.
- Modify: `src/plugins/production/index.ts`, the manifest, `docs/handbook/command-catalog.md`.
- Create: `tests/review.test.ts`, `tests/briefing.test.ts`.
- Docs: plugin page; `docs/architecture/19-the-harness.md` (review and stages; Decisions rows: only the brief and plan gates block generation, later gates are checkpoints with blockers; trust is per stage; an agent's pick is never an approval without trust).

**Briefing shape:**

```ts
interface Briefing {
  plan: { id; title; playbook: { id; version; label }; provider?; readOnly };
  stage: { current: string; stages: { id; label; state; blockers: string[] }[] };
  slots: { total: number; byState: Record<string, number> };
  waiting: { toReview: { slotId; part; takeIds: string[] }[]; redo: { slotId; part; note? }[]; gatesRequested: string[]; scriptToConfirm?: { source; firstLine } };
  budget: { approved; used; held; remaining } | null;        // spend.list; null when the command is unknown
  rules: { total: number; byBinding: Record<string, number>; items: { id; title; text; binding; scope }[] } | null; // knowledge.rulesFor, active only
  youMayNot: string[];   // e.g. "approve takes (trust is off for frames)", "pass gates", "spend without an approved amount", "change this read-only plan"
  next: string[];        // e.g. "propose the plan with plan.propose", "make the start frames with plan.generate { part: \"frame\" }"
  size: { bytes: number; note: string };
}
```

Lists inside the briefing are capped at 50 entries each with the true totals beside them and `note` saying how to get the rest (`plan.get`, `knowledge.list`) — FR-AGT-06.

- [ ] **Step 1: Write the failing tests:**
  - `tests/review.test.ts`: `it("FR-REV-02: the approve command is refused for an agent")`, `it("FR-REV-02: a pick and an approval are different records")`, `it("FR-REV-05: with trust on, an agent's approval is recorded as approved by trust")`, `it("FR-REV-05: only a person switches trust, and the switch is in the history")` (the action log has `plan.setTrust` with `source:"ui"`), `it("FR-REV-01: a person approves and sends back with a note")`, `it("FR-REV-03: generation waits for the plan gate")` (via `canMake`), `it("FR-REV-03: no video from a frame a person has not approved")`, `it("FR-REV-03: passing a gate lists its blockers and needs force")`, `it("FR-BRF-03: the script gate shows the file and first line and waits for a person")`, `it("a read-only plan refuses marks")`.
  - `tests/briefing.test.ts`: `it("FR-KNW-07: the briefing names the stage, the rules in scope, the budget and what is waiting")`, `it("FR-KNW-07: a 400-slot briefing stays under 48 KB and says what it left out")`.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `production: approvals are a person's, gates stop the work, and an agent gets a briefing (FR-REV-01, 02, 03, 05, FR-BRF-03, FR-KNW-07: picks vs approvals, trust per stage, the script gate, the stage machine)`

---

## Task K: The canvas drawn from the plan, and the chain of a take

**Requirements:**
- FR-CMP-02 (M, Next): "draw every arrow of a production canvas from the typed slots of the plan, so that an agent never connects ports by hand". Verified by "the same plan always gives the same graph".
- FR-CMP-04 (M, Next): "open the canvas on any take and show its chain: references, prompt, model, the rules in force, the checks that ran and did not run, the notes".

**Files:**
- Create: `src/plugins/production/canvas/build.ts` (pure): `buildSectionGraph(o: { plan, takes, marks, section: string, keepPositions?: Map<string, XYPosition> }): { nodes: Node[]; edges: Edge[] }` using `createNode` (`src/canvas/createNode.ts`) and the edge helpers of `src/canvas/edgeRules.ts` (or the same shapes).
- Create: `src/plugins/production/canvas/write.ts` — `buildCanvases(planId, section?)`: per script section that has slots: load the existing derived canvas (`plan.canvases[section]`), keep the positions of nodes whose ids still exist, build, `upsertDerivedCanvas(doc)` (Task A1; the doc: `schemaVersion: SCHEMA_VERSION`, name `"<plan title> · <section label> (plan)"`, `projectId`, `derivedFrom: { planId, section, builtAt }`), record the canvas id in `plan.canvases`.
- Create: `src/plugins/production/chain.ts` (pure): `takeChain(o: { plan, take, takes, marks, verdicts, rules, checksKnown: string[] }): TakeChain` = `{ slot: { id, words, idea, why, kind }, part, take: { id, n, prompt, model, settings, cost, runId, source }, references: { id, name, role, used: boolean }[], startFrame?: { takeId, approved: boolean }, rulesInForce: { id, title, binding }[], checksRan: { checkId, answer, summary }[], checksNotRun: { checkId, why: string }[], notes: { kind, by, note?, at }[] }`.
- Create: `src/plugins/production/ui/ChainSection.tsx` — an Inspector section (`ctx.inspector.registerSection`, `appliesTo: { predicate: (node) => typeof node.data?.planId === "string" }`, declared in the manifest's `contributes.inspectorSections`) that dispatches `plan.takeChain` (or `plan.get` for a reference / generator card) and shows it, with a button "Open in Storyboard".
- Modify: commands `plan.buildCanvas`, `plan.showTake`, `plan.takeChain` (C3). `plan.showTake`: build (or refresh) the take's section canvas, `workspace.switchCanvas` to it, then reveal the take card (`view.revealNode`; follow the cross-canvas pattern of `genFeature.ts` `showPriorResult`: switch → view → pending focus by id).
- Create: `tests/planCanvas.test.ts`.
- Docs: plugin page; `docs/architecture/19-the-harness.md` (the derived canvas layout; Decisions rows: one canvas per script section; reference cards per row; positions kept on rebuild); `docs/architecture/08-how-a-node-gets-onto-the-canvas.md` (a new entry point: the builder).

**Layout (decided):** one row per slot of the section, in order; row top = Σ previous row heights + 80 px gaps; row height = max(380, 220 × number of references). Columns (x): references at 0; the image generator at 360; frame takes from 900 (every 200 px); the video generator at 900 + 200 × max(frame takes, 2) + 160; video takes after it every 200 px. A `line` slot: the master/cast references → the video generator's first-frame port; no image generator. A `sheet` slot: references → image generator → image takes. An `asset` slot: its takes only.
- Ids (deterministic): `pc-<slotId>-ref-<refId>`, `pc-<slotId>-gen-image`, `pc-<slotId>-gen-video`, `pc-<slotId>-take-<takeId>`; edges `pe-<source>-<target>-<handle>`. Slot ids may contain characters React Flow dislikes — replace anything outside `[A-Za-z0-9_-]` with `_`.
- Cards: references and takes are `asset` cards (`kind`, `path` or `blobKey` from the handle, `name`, `width`/`height`/`durationSec` when known, `needsProbe: true` for a file handle without size so the existing probe makes its poster); generators are `generatorTypeId("image")` / `generatorTypeId("video")` with `prompt`, `model`/`videoModel` (the slot's, else the catalog default via `defaultImageModelId()`/`defaultVideoModelId()`), `aspect`. Every card's data carries `planId`, `slotId`, and `refId` / `takeId` / `part` as it applies.
- Edges: each slot ref → the image generator's `ref` port (`kind: "ref"`); for a `broll` slot the APPROVED frame take (else the picked, else none) → the video generator's `frameFirst` port (`kind:"ref", slot:"first"`); for a `line` slot the `master` (else `cast`) reference → `frameFirst`. Every edge's data carries `planId`, `slotId`.

- [ ] **Step 1: Write the failing tests** in `tests/planCanvas.test.ts`:
  - `it("FR-CMP-02: the same plan always gives the same graph")` — build twice; ids, types, edges and data are equal.
  - `it("FR-CMP-02: every arrow comes from a slot's typed references and its approved frame")` — a product ref → `ref` port; an approved frame → `frameFirst`; nothing else.
  - `it("FR-CMP-02: a rebuild keeps moved positions and the takes")`.
  - `it("FR-CMP-04: a take's chain lists references, prompt, model, rules, checks ran and not run, and notes")`.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `production: the canvas is drawn from the plan, and G shows why a take looks the way it does (FR-CMP-02, FR-CMP-04: one derived canvas per section, arrows from typed slots, the chain in the Inspector)`

---

## Task L: Replay, generation from the plan, and the first cut

**Requirements:**
- FR-GEN-06 (M, Next): "offer a replay provider that returns the recorded takes of a past ad". Verified by provider contract tests.
- FR-GEN-07 (M, Next): "store with every take what made it: prompt, model, settings, references, cost and run".
- FR-PAY-03 (M, Next) for the plan: `plan.generate` is a spend command; without an approved amount an agent is refused.
- NFR-SAFE-02 (Next, approval part): "send no paid request without an approval record" — tested on the replay provider.
- The owner's demo: "A new b-roll ad from script to first cut with no internet and no credits."

**Files:**
- Create: `src/plugins/replay/recorded.ts` (pure): `indexKit(media: unknown, slots?: unknown, root: string): Recording[]` (`{ item, part, take, kind, path, prompt?, model?, aspect?, width?, height?, mediaId }`, missing files skipped; `existing` aliases from `plan_slots.json` map a slot to the item whose takes it reuses) and `chooseRecording(recs, req: { kind, prompt, item?, part? }, used: Map<string, number>): Recording | null` — by `(item, part)` (aliases followed), else by exact normalised prompt, else the same-kind recording with the largest word overlap; the n-th request for one key returns the n-th recording, cycling.
- Create: `src/plugins/replay/provider.ts` — the `GenerationProvider` (`id: "replay"`, label "Replay (recorded takes)", models `replay-image` (image, aspects of the kit, maxBatch 4) and `replay-video` (video, durations [4, 6, 8], frames first/last true, maxBatch 4), prices from the settings `creditsPerImage` / `creditsPerVideo` with `note: "simulated: nothing is spent"`; `submit` reads `req.extras.replay?.{item,part}` and the prompt, chooses `count` recordings and returns a job id; `poll` answers done at once; `downloadAll` reads each file (plugin-fs `readFile` inside Tauri; an injected reader in tests) into a `Blob` with `provider: { id: "replay", mediaId }`). Its transport (`GenTransport`) is built the way the existing provider builds its own (read `src/plugins/gen-kit/transport.ts` and the existing provider's transport function; if gen-kit has no generic helper, add `providerTransport(provider)` to gen-kit and use it for replay only — do not change the existing provider). `armReplayProvider()` registers it in `activate` and unregisters on deactivate. NEVER call `configureProviderRuntime` (one slot; it belongs to the existing provider).
- Create: `src/plugins/replay/commands.ts` — `replay.status`, `replay.newDemoPlan` (creates a plan through `plan.create` with playbook `broll-voiceover`, provider `replay`, title "Replay · <kit title>", script source = `<kit>/brief/script.txt` and its text), `replay.proposePlan` (builds slots from the kit's `plan_slots.json` b-roll slots — kind `broll`, section, words, idea, start, seconds, prompts frame/video, refs from the plan's references by name — and dispatches `plan.propose`).
- Modify: `src/plugins/gen-kit/engine.ts` (`transportFor`), `src/plugins/gen-kit/genFeature.ts` (extract `storeGeneratedVideo`, used by the existing settle and by `plan.generate`; behaviour of the existing path unchanged).
- Create: `src/plugins/production/generate.ts` — `plan.generate` (C3): `risk: "spend"`; `price` = Σ over the chosen slots of `quoteFor(provider, model, { count, seconds })` (Task A2; `simulated` when the provider says so); refusals: read-only plan, C7 rules through `canMake` (Task J), an unknown provider (`NOT_FOUND`). One run per call (`ctx.runs.start("plan.generate", "Make <n> <part>s · <plan>", { lane: "gen", verb: "Generating" })`); per slot, one request through `transportFor(plan.provider)` with kind (image for image/frame/end, video for video/line), the slot's prompt for the part, model, the playbook's aspect, `durationSec` (slot.seconds rounded up to the model's nearest duration), `refs` (the slot's reference handles), `frames.first` = the approved frame take's handle for a video part, `count` (default the playbook's takes), `requestKey` = `plan:<planId>:<slotId>:<part>:<n>`, `extras: { replay: { item: slotId, part } }`. Each result → a take: image bytes through `storePicture({ sourceKey: "take:<takeId>", bytes })` → `handle {src:"blob", key}`; video through `storeGeneratedVideo`; a disk copy for the workers at `<appData>/production/takes/<takeId>.<ext>` (plugin-fs `writeFile`, Tauri only; skipped elsewhere); the take records prompt, model, settings (aspect, seconds, count, provider), `refsUsed` (reference ids + the start frame take id), `cost` (the per-take share of the quote, `simulated`), `runId`, `requestKey`, `provider`, `source: "replay"` or `"provider"`. Then `plan.runChecks` for the new takes.
- Create: `src/plugins/production/checksBridge.ts` — `subjectsFor(plan, takes, marks): CheckSubject[]` (path = `diskPath`; expect = seconds, aspect, `startFramePath` = the approved frame take's `diskPath`, `words` = the line's text for a line part, `silent` = the slot kind's `silent`) and `plan.runChecks` (dispatches `check.run`; a missing verify plugin → `{ queued: 0 }` with a note).
- Create: `src/plugins/production/cut.ts` — pure `cutList(plan, takes, marks): { slotId, takeId, handle, kind, label, durationSec? }[]` (timed slots in script order — hooks then body; the approved take of the slot's LAST part; slots without one are skipped and counted) and `plan.cut` (C7: refuses until the `videos` gate passed) → dispatches `studio.createSequenceFromMedia { name: "<plan> · first cut", clips, open: true }`.
- Modify: `src/plugins/studio/` — add `studio.createSequenceFromMedia` (C3): `createDoc` + `addClip(doc, mainTrackId, { handle, kind, label, durationSec })` per clip + `insertSequenceDoc`; `open` makes it the active document and shows the Studio tab the way `studio.openSequence` does; result `{ sequenceId, clipIds }`; catalog row.
- Create: `tests/replay.test.ts`, `tests/planGenerate.test.ts`.
- Docs: `src/plugins/replay/docs/index.md`, the production page, `docs/architecture/10-generation.md` (the replay provider and `transportFor`; a Decisions row: the plan generates through the same transports as the canvas), `docs/architecture/11-the-studio.md` (the new command), `docs/architecture/19-the-harness.md` (generation, checks on arrival, the first cut).

- [ ] **Step 1: Write the failing tests:**
  - `tests/replay.test.ts`: `it("FR-GEN-06: replay returns the recorded takes of an item and part, in order, cycling")`, `it("FR-GEN-06: replay matches a recorded prompt, else the closest recording of the same kind")`, `it("FR-GEN-06: the provider contract: submit, poll done, downloadAll gives the bytes with a provider reference")`, `it("replay never changes the active provider")`.
  - `tests/planGenerate.test.ts` (fake transport, fake-indexeddb): `it("FR-GEN-07: a generated take keeps prompt, model, settings, references, cost and run")`, `it("FR-PAY-03: plan.generate by an agent without an approved amount is refused")`, `it("NFR-SAFE-02: with an approved budget the run spends it and records the cost")`, `it("FR-REV-03: plan.generate refuses a video before its frame is approved")`, `it("the first cut takes the approved takes in script order")` (`cutList`).
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** docs + sync-skills; `npm run check` → green.
- [ ] **Step 6: Commit** `replay, production: a past ad's recorded takes replay with no internet and no credits, the plan generates and checks its takes, and the approved takes become a first cut (FR-GEN-06, FR-GEN-07, FR-PAY-03 for the plan, NFR-SAFE-02)`

---

## Wave 5: The controller's own work

- [ ] Tabs: the Documents tab's title becomes **Brief** (`src/plugins/hostWiring.ts:108`, the surface label in `src/shortcuts/coreSurfaces.ts`, the Settings group in `src/state/settingsWiring.ts`, the `view.set` description); the Processes plugin's `name`, tab `title` and docs `title` become **Activity**; the `prompts` plugin is retired: off by default on every install the first time this version boots (`corePluginSwitch`: a one-time `kernel.retiredApplied` marker adds `prompts` to `disabledCorePlugins`), the person can switch it back on in Settings and that choice persists; its data is kept. Ids stay (`docs`, `processes`, `prompts`). Tests for the one-time retirement.
- [ ] `docs/architecture/00-start-here.md` (chapter 19 in the table and the reading paths), `01-the-big-picture.md` (folder map, plugin count, the layer cake), `18-glossary.md` (every new term), `docs/handbook/index.md` (links), `CLAUDE.md` (an "After the harness increment" paragraph with the new invariants: derived canvases refuse structure; spend needs a person's amount; only a person approves, passes gates, confirms the script, accepts knowledge; a check that did not run is NOT CHECKED; a plan pins its playbook; imported kits are read-only; the owner's D:\Studio data is read-only), `CHANGELOG.md`.
- [ ] Final gates: `npm run check`, `npm run build`; the real-data smoke: the EL WK 41 import test runs (not skipped) and passes; `selftest_kinds.py` passes; the four worker kinds on one real EL WK 41 clip.
- [ ] A reviewer pass over the merged branch (spec compliance against this plan, then obvious bugs).
- [ ] Report to the owner with a click-list.
