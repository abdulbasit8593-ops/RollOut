# The harness, second increment (Open House) — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task is done by ONE agent in its OWN git worktree (see "How a task is run"). Read **Global constraints** and **Shared contracts** before your task section; they bind every task.

> **Status — paused 2026-12-18 (the owner's request).** Merged into `harness-increment-2`: Tasks 1–8 and 15 (each reviewed). Parked on their own branches, all from base `8510b28`: Task 11 (`h2/11`, built, not reviewed), Task 13 (`h2/13`, built, not reviewed), Task 10 (`h2/10`, work in progress — does not compile yet), Task 9 (`h2/9`, work in progress). Not started: Tasks 12 and 14, then the final review. Each paused task's report (DONE / LEFT) and the resume order are in the plan's workspace ledger, `.superpowers/sdd/2026-12-18-harness-increment-2/progress.md` (section "PAUSED 2026-12-18 — how to resume").

**Goal:** Build the Open House part of the owner's plan on top of the first increment: an agent door that knows who is calling (sessions, roles, notices, one error shape, a risk label on every command), a money path you can audit (request numbers written before sending, an append-only ledger, a second provider with an official API, provider accounts tied to brands), brand packs with product truth, the lesson loop, a Library that understands its clips, notes that must be answered, the repair loop, the two picture checks answered by a checker agent with evidence, playbooks for every ad category, the cut tied to words with revisions, hooks × body and the CapCut handover, a Home tab, and a project as a folder on disk.

**Architecture:** The four harness plugins of increment 1 (`production`, `knowledge`, `verify`, `replay`) grow; one provider plugin is added (`fal-provider`); the core changes in five named places: (1) the agent door (Rust gateway: a session id per MCP connection; the webview bridge: sessions, roles, notices, the error shape, the project named on every change), (2) the spend book becomes an append-only ledger with request intents and two price units, (3) the gen-kit provider contract gains optional `lookup` / `balance` / `account` / `dedupesRequestKey`, (4) new Python worker kinds, (5) a Brief-tab section registry. Plugins still never import each other: commands and hub events only.

**Tech stack:** TypeScript 5.9, React 19, zod 4, zustand 5, Vitest 4 (node env, `fake-indexeddb` per file), Tauri 2 (plugin-fs, plugin-dialog; Rust gateway in `src-tauri/src/gateway.rs`), Python 3.14 worker with PyAV 18.1, numpy 2.5, torch/torchaudio (cu130), onnx-asr 0.12 (Silero VAD), faster-whisper — and NO scipy, Pillow, OpenCV or ffmpeg binary.

**Spec:** the owner's plan `docs/fyp/PLAN.md` (Parts 7.3, 7.4, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 9.2–9.5, 11.3, 12) and the requirement list of the SRS v1.1 (`docs/fyp/papers/SRS.md`, the rows marked OH and FD). Both are UNTRACKED files of the main working tree and are not in your worktree: every requirement this plan implements is quoted below, word for word, in the task that implements it. Read more context from the main tree by absolute path (`C:\Users\Nimra\Desktop\B Roll Software\New folder\docs\fyp\...`) — read only; never copy them into the repo. Chapter 19 of `docs/architecture/` describes the harness as increment 1 built it — read it first.

---

## Global constraints

Copied from the repo's `CLAUDE.md` and the owner's instructions. Every task includes these.

- Gate: `npm run check` (tsc + vitest + theme tokens + skills drift) must pass before your commit. Run `node scripts/sync-skills.mjs` first whenever you touched a plugin's `docs/`. Never `--no-verify`. The owner asked for minimal testing in this crunch: write the tests this plan names (each title carries its requirement id, e.g. `it("FR-AGT-07: an error names what to do next", …)`), no more.
- A task that touches `src-tauri/src/**` or `Cargo.toml` also runs, from `src-tauri/`: `cargo check && cargo clippy -- -D warnings && cargo test` (only Task 1 does).
- Do NOT edit `CLAUDE.md`, `CHANGELOG.md`, `docs/architecture/00-start-here.md`, `01-the-big-picture.md` or `18-glossary.md` — the controller merges those once at the end. DO update the chapters and handbook pages your task owns (named in each task; chapter 19 has one section per concern — add yours under its own heading, and add your rows to its Decisions table) and your plugin's `docs/index.md`.
- ALL user-initiated mutations go through `dispatch()`; every new user action is a command with a zod schema, every field `.describe()`d, description over 20 characters, names `<namespace>.<verb>` (exactly one dot). EVERY new command declares `risk` — `"read"` (only looks, leaves no audit line; may not declare an undo or `structural`), `"change"` (changes something on this computer), `"spend"` (costs money; needs `price`) or `"outward"` (sends something outside this computer). After Task 1 merges, `tests/commandRisk.test.ts` refuses a command without one. New plugin commands get a row `` `name` *(plugin: <id>)* `` in `docs/handbook/command-catalog.md` under their namespace section; new CORE commands update the core count line.
- Person-only commands (`agentVisible: false` + the handler refuses every source but `ui` / `keyboard`): use the existing helpers (`requirePerson` in `src/commands/defs/spend.ts`, the production plugin's `guards.ts`). An agent never approves, passes a gate, confirms a script, settles a rule conflict, confirms a fact, or accepts / drops a lesson.
- Media moves as `MediaHandle`s only (`src/kernel/protocol/media.ts`); commands and events never carry Blobs; bytes are written once (a disk copy for a worker, and a file the person asked to export, are the documented exceptions).
- A tab, panel, setting or node type is a plugin CONTRIBUTION through `ctx`. A tab id is read from the manifest, never compared as a literal (C20).
- A new colour is a token in `:root` + `DEFAULT_TOKENS` (`src/theme/themes.ts`); the theme gate refuses a raw colour literal in `src/styles.css`. Plugin CSS uses only `var(--…)`.
- No `keydown`/`keyup` listener anywhere: keys are bindings on a surface (`ctx.surfaces`; the Storyboard's `src/plugins/production/surface.ts` is the model).
- No component selects over `s.nodes` (the selector gate); only `src/state/` subscribes to the canvas store.
- Card pictures go through the card media layer (`CardPicture` / `CardMedia` from `src/media/card/`, `cardMediaFrom(...)`), off-canvas with `zoomAware={false}`, an owner of your own built with `useId()`, a controlled `hovered`. Never `usePosterUrl(` in a tile. One video decoder per surface (I17): a side-by-side compare shows STILLS side by side and plays one take at a time in the one player.
- Plugin registrations happen in `activate()` only, never at module evaluation. `activate` must succeed in Node with no DOM, no Tauri and no `indexedDB` (`tests/pluginHost.test.ts` activates every core plugin on a bare host): open your database lazily and catch the failure.
- A database version bump (a new object store) is a saved-shape change: the upgrade creates the store and keeps every existing record, with a test in the same commit. An added OPTIONAL field that old records parse without (a `.default()` or `.optional()`) needs no migration.
- I15, extended: nothing provider-specific outside that provider's own plugin folder. `tests/providerIsolation.test.ts` refuses the Flow words everywhere else; Task 3 adds its own provider's words the same way. Write "the provider", never a provider's name, in shared code.
- Ask-first items stay untouched: WIRE_MODEL / `flowConfig.testMode` / the FlowPilot wire (calls, fields, endpoints the app sends); data deletion; security posture (gateway AUTH — the bearer token, ACL, capabilities, secrets, which programs the app may start, CSP); new npm, cargo or pip dependencies; changing an existing invariant beyond what this plan names; skipping a gate. If your task seems to need one, stop and report instead.
- Never delete user data. "Archive" hides; nothing in this plan deletes a plan, a take, a mark, a note, a record, a ledger line or a file the person made.
- The owner's real data under `D:\Studio\Projects\` (EL WK 41 is `D:\Studio\Projects\elwk41`) is READ-ONLY for every task: read it, never write into it, never write beside it. Test fixtures are synthetic (no client names, no quotes from chats). Never make a paid provider call; tests fake the network.
- Commit message style: `<area>: <what> (<why>)`, ending with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Words: docs in present tense, simple English, every term defined once (the owner is a CS student who wants very simple docs). A decision is a row in the owning chapter's Decisions table (decision · why · rejected), never a dated diary entry.

## How a task is run

1. The controller created your worktree: `C:\Users\Nimra\Desktop\B Roll Software\New folder\.claude\worktrees\h2-<task>` on branch `h2/<task>`, from the current head of `harness-increment-2`. Work ONLY there: `cd` into it in every shell command, and give the file tools absolute paths inside it. Never edit the main tree (`...\New folder\src`, etc.).
2. `node_modules` resolves from the main tree (the controller linked it); `npm run check` works inside the worktree. The Python venv is only in the main tree: `C:\Users\Nimra\Desktop\B Roll Software\New folder\src-tauri\python\.venv\Scripts\python.exe`.
3. The worktree's git hooks may not run; run `node scripts/sync-skills.mjs` and `npm run check` yourself before committing. Commit on your branch (one or a few commits). Do not merge, rebase or push. Never dispatch subagents.
4. Report to the report file named in your dispatch: the branch, the final commit sha, the files you changed, the commands, events and settings you added, the test titles you added, and anything you could not do (with the reason). Return only status, commits, a one-line test summary and concerns.

---

## Shared contracts

These are the names and shapes tasks in different waves rely on. The task that OWNS a contract builds it exactly as written (extra optional fields are fine); later tasks consume it as written.

### S1. Agent sessions and roles (Task 1 owns)

- The Rust gateway answers every MCP `initialize` with a header `Mcp-Session-Id: <32 lowercase hex chars>` (a fresh random id per initialize, from the randomness the bearer token already uses — no new crate) and forwards, on every `tools/list` / `tools/call`, the request's `Mcp-Session-Id` header as a new payload field: `agent://request` carries `{ reqId, method, params, session: string | null }`. The plain-JSON `rpc` route forwards the same header (null when absent). The bearer check, the origin check and the token are UNCHANGED.
- `src/kernel/protocol/agentRoles.ts` (pure):

```ts
export const AGENT_ROLES = ["planner", "maker", "checker"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];
export interface AgentCall { session: string | null; role: AgentRole | null }
/** What a role may dispatch. `null` = no extra limit (agentVisible + the person-only rules still apply). */
export const ROLE_LIMITS: Record<AgentRole, { risks: readonly CommandRisk[]; also: readonly string[]; never: readonly string[] }> = {
  planner: { risks: ["read", "change"], also: [], never: ["plan.generate", "plan.repair", "plan.redoSame"] },
  maker:   { risks: ["read", "change", "spend"], also: [], never: ["knowledge.propose", "knowledge.proposeFrom", "plan.patch", "plan.propose"] },
  checker: { risks: ["read"], also: ["check.answerLook"], never: [] },
};
export function roleAllows(role: AgentRole | null, name: string, risk: CommandRisk): boolean; // null role → true
```

- A session takes a role ONCE, through the `briefing` tool's new param `role`; asking for a different role later answers `FORBIDDEN` ("This connection is the <role>; open a new connection for another role."). A session with no role is unrestricted (today's behaviour). The bridge checks `roleAllows` BEFORE dispatching and answers `FORBIDDEN` with `next`.
- The command context carries the caller: `CommandInvocation.agent?: AgentCall` and, in a handler, `cctx.agent?: AgentCall` (absent for a person or the system). A child command dispatched by a handler inherits its parent's `agent`. `docs/handbook/agents.md` (or the agents chapter page that exists) documents it.
- The honest limit (written in chapter 17's Decisions): roles stop an honest agent's mistakes; both agents still enter with the same bearer token, so a program that wants to cheat can open a new connection. A token per role is the owner's decision (PLAN.md Part 15, question 20) and is NOT built.

### S2. The agent error shape and notices (Task 1 owns)

```ts
// src/kernel/agent/bridge.ts
export type AgentResponseBody =
  | { ok: true; value: unknown; notices?: number }
  | { ok: false; error: AgentErrorBody; notices?: number };
export interface AgentErrorBody {
  code: string; message: string; detail?: string;
  meaning: string;                       // what it means, one sentence
  next: string;                          // what to do next, one sentence naming a tool or command
  charged: "no" | "yes" | "unknown";     // whether anything was charged
}
```

- `KernelError` gains an optional 4th constructor argument `{ next?: string; meaning?: string; charged?: "no" | "yes" | "unknown" }`, kept in `toJSON()`; `KernelErrorLike` gains the three optional fields. A thrower that knows the next step says it; otherwise `src/kernel/agent/errorGuide.ts` (`guideFor(code)`) fills `meaning` / `next` from a table covering every code in `SOFT_CODES` plus `FORBIDDEN`, `NO_PROJECT`, `WRONG_PROJECT`, `UNKNOWN_COMMAND`, `INTERNAL`, `TIMEOUT`, `TOOL_ERROR`, and a fallback. `charged`: `"no"` unless the failed command is `risk: "spend"` AND its handler had started (the spend gate's ticket was taken) — then `"unknown"`, or the thrower's own value.
- A command result that failed (`{ ok: false, error }` from `dispatch`) is turned into the same `AgentErrorBody` by the `dispatch` tool (it stays a value, `{ ok: false, … }`, as today, with the three fields added).
- **Notices** (`src/kernel/agent/notices.ts`): the bridge keeps a ring (500) of numbered notices made from hub events: `plan.changed` with `what` in takes / marks / notes / gates, `plan.noteAdded`, `check.verdict`, `spend.changed`, `worker.statusChanged`, `node.statusChanged` with `recorded: true`, `run.paused` / `gen.paused` if they exist. Each session has a cursor. Every answer carries `notices: <how many are new for this session>`; the new tool `notices { wait?: number (0..20 s), max?: number }` returns `{ items: Notice[], total, returned, next }` (a page) and moves the cursor; with `wait`, it answers as soon as one arrives or when the wait ends. `Notice = { seq, at, type, summary, planId?, takeId?, slotId?, projectId? }`. The agent door has 16 tools.

### S3. The project named on every change (Task 1 owns)

The `dispatch` tool takes `project?: string` (a project id or exact name). For a command whose risk is not `read` and whose `availableWhen` is not `"always"`, a missing `project` answers `BAD_PARAMS` with `next: "Name the project: dispatch { name, params, project: <id from get_state> }."`; a `project` that is not the open one answers `WRONG_PROJECT` and runs nothing. Reads may name it (checked the same way) or not.

### S4. Price units, the ledger and request intents (Task 2 owns)

- `src/kernel/protocol/commands.ts`: `export const PRICE_UNITS = ["credits", "usd"] as const; export type PriceUnit = …;` `PriceQuote.unit: PriceUnit`. A spend approval names its unit (`spend.approve { amount, unit?: PriceUnit = "credits", planId?, note? }`); a hold draws only on approvals of the quote's unit. `models.json` `price.unit` accepts both.
- `src/kernel/spend/ledger.ts`: an APPEND-ONLY ledger persisted in `broll-kernel` (version bump: new store `ledger`, autoIncrement key `seq`; existing stores untouched). A line is never changed or removed.

```ts
export const LEDGER_KINDS = ["approve", "revoke", "hold", "settle", "release", "intent", "sent", "outcome"] as const;
export interface LedgerLine {
  seq?: number; at: number; kind: (typeof LEDGER_KINDS)[number];
  projectId: string | null; planId?: string;
  amount?: number; unit?: PriceUnit;
  approvalId?: string; holdId?: string;
  requestKey?: string; providerId?: string; jobId?: string;
  outcome?: "done" | "failed" | "cancelled" | "unknown";
  request?: unknown;   // an intent's full GenRequest (serialisable; handles, never Blobs)
  note?: string;
}
```

  The spend book writes `approve` / `revoke` / `hold` / `settle` / `release` lines (enqueue-serialised, error-swallowed — dispatch never waits on IndexedDB, like the history service); the approvals themselves still last the session.
- **Request intents** (FR-PAY-04, in gen-kit `provider.ts`'s kit loop, `runProviderJob` / `runProviderBatch`): when the request carries a `requestKey`, the kit AWAITS an `intent` line (request, provider, model, quote share, project, plan) BEFORE `provider.submit`, a `sent` line with the `jobId` after it, an `outcome` line at the end. `unfinishedRequests()` = intents with no outcome. On boot, nothing is re-sent by itself.
- **Provider contract additions** (`GenerationProvider`, all optional):

```ts
dedupesRequestKey?: boolean;   // the provider answers the same job for the same requestKey
lookup?(q: { requestKey: string; jobId: string | null }, signal: AbortSignal):
  Promise<{ found: true; jobId: string; status: GenPollStatus } | { found: false } | { found: "unknown" }>;
balance?(signal: AbortSignal): Promise<{ amount: number; unit: PriceUnit } | null>;
account?(): string | null;     // which account the provider uses now (a label the person recognises)
```

- Commands (core, `src/commands/defs/spend.ts`): `spend.ledger { planId?, offset?, limit? }` (read, a page), `spend.unfinished {}` (read: the unfinished intents, with what each provider can do about it), `spend.resolve { requestKey }` (person-only, risk `spend` with a price of 0: asks the provider — `lookup`, else a provider that `dedupesRequestKey` gets the SAME request again, else "cannot tell" and nothing is sent — and records the outcome; a recovered result is handed to the resume handler), `spend.reconcile { providerId }` (read: the provider's balance against the ledger's settled sum since the last reconcile; "cannot compare" unless the provider has `balance` AND the provider is listed in the setting `kernel.soleAccounts`).
- `registerRequestResume(prefix: string, fn: (intent: LedgerLine, batch: ProviderBatch) => Promise<void>): () => void` (gen-kit): who turns a recovered result into cards or takes, by request-key prefix (`plan:` is the production plugin's, registered by Task 8; with no handler the outcome is recorded and the bytes are not placed).
- The Flow provider declares `dedupesRequestKey: false` (FlowPilot remembers a `clientRequestId` only in memory, for its last 200 jobs, so a resend after a FlowPilot restart would make and charge a new job; nothing on its wire changes). The replay provider implements `lookup` (always `{ found: false }`) and `account` (the kit folder's name).

### S5. Worker kinds v2 (Task 4 owns)

Python kinds (protocol in `src/kernel/protocol/worker.ts`, script `broll_worker.py`, wrappers in `src/worker/pythonJobs.ts`):

| Kind | Lane | Payload | Result |
| --- | --- | --- | --- |
| `loudness` | light | `{ path, windowSec?: number = 3 }` | `{ integratedLufs: number \| null, peakDb: number, windows: { start, lufs }[], silences: { start, end }[] }` (torchaudio's BS.1770; a silence = a run ≥ 0.25 s below integrated − 20 LU) |
| `shots` | light | `{ path, threshold?: number = 0.35, minShotSec?: number = 0.4, keyframesDir?: string }` | `{ durationSec, shots: { start, end, keyframePath?: string }[] }` (luma-histogram difference between decoded frames at ≤ 10 fps) |
| `voiceActivity` | light | `{ path }` | `{ engine: "silero" \| "energy", speech: { start, end }[] }` (onnx-asr's Silero VAD when it loads, else an energy rule) |
| `cropFrame` | light | `{ path, timeSec, box?: { x, y, w, h } (0..1), out: string }` | `{ path, width, height }` (the frame at FULL size, cropped, written as JPEG the way `frameSheet` writes) |

Wrappers: `measureLoudness(path, opts?)`, `detectShots(path, opts?)`, `voiceActivity(path)`, `cropFrame(path, opts)` — same style as `frameSheet` / `scanVideo` (timeout, signal, `NOT_AVAILABLE` without the worker). Plus pure `src/worker/alignWords.ts`:

```ts
export interface HeardWord { text: string; start: number; end: number; prob?: number }
export interface AlignedWord { index: number; text: string; start: number; end: number; matched: boolean }
export function alignWords(script: string, heard: readonly HeardWord[]): { words: AlignedWord[]; matchedShare: number };
```

(the script's words, in order, each given the time of the heard word it matches by a word-level edit-distance alignment — case, punctuation and apostrophes do not count; an unmatched script word gets a time interpolated between its matched neighbours) and `alignFile(path, script, opts?)` in `pythonJobs.ts` = `transcribeFile` then `alignWords`.

### S6. Brand packs and product truth (Task 5 owns)

Protocol in `src/kernel/protocol/harness.ts` (append; do not change existing schemas):

```ts
export const FACT_KEYS = ["size.ratio", "label.line", "usage", "say.as", "prompt.must", "prompt.mustNot", "look"] as const;
export const SIZE_AGAINST = ["hand", "head", "thumb", "finger", "other"] as const;
export const FactEvidenceSchema = z.object({
  path: z.string().optional(), handle: MediaHandleSchema.optional(),
  from: z.string().describe("who gave it: the client, the owner, a measurement"),
  validFrom: z.string().optional().describe("YYYY-MM-DD"), note: z.string().optional(),
});
export const ProductFactSchema = z.object({
  id: z.string(), key: z.enum(FACT_KEYS),
  value: z.unknown().describe("size.ratio: { ratio: number, against: SIZE_AGAINST, tolerance?: number (default 0.15) }; label.line: the exact printed line; others: a string"),
  evidence: FactEvidenceSchema.nullable(),
  status: z.enum(["proposed", "confirmed"]),
  createdAt: z.number(), confirmedAt: z.number().optional(),
});
export const ProductSchema = z.object({ id: z.string(), name: z.string(), facts: z.array(ProductFactSchema).default([]) });
export const BrandAccountSchema = z.object({ providerId: z.string(), account: z.string() });
export const BrandPackSchema = z.object({
  schema: z.literal("brand/1"), id: z.string(), name: z.string(),
  products: z.array(ProductSchema).default([]),
  accounts: z.array(BrandAccountSchema).default([]),
  edit: z.object({ speed: z.number().default(1.04), noRepeat: z.boolean().default(true) }).default({ speed: 1.04, noRepeat: true }),
  createdAt: z.number(), updatedAt: z.number(),
});
/** A fact may drive a check only when it is confirmed AND has evidence. */
export function factUsable(f: ProductFact): boolean;
```

Commands (plugin `knowledge`): `knowledge.brands {offset?, limit?}` (read, a page), `knowledge.brand { name }` (read: the pack, `NOT_FOUND` naming the known ones), `knowledge.setBrand { name, accounts?, edit? }` (person-only, change: creates or updates; `name` is the id's source — the id is a slug of it), `knowledge.addProduct { brand, name }` (person-only), `knowledge.addFact { brand, product, key, value, evidence? }` (agents MAY call it: the fact is `proposed`), `knowledge.confirmFact { brand, product, factId, evidence? }` (person-only; refuses a fact without evidence: `NOT_READY` "A fact needs evidence before it can drive a check."), `knowledge.productTruth { brand, product? }` (read: `{ brand, products: [{ id, name, facts: (ProductFact & { usable: boolean })[] }] }`), `knowledge.accountsFor { brand }` (read: `BrandAccount[]`), `knowledge.brandOfAccount { providerId, account }` (read: `{ brand: string | null }`).

### S7. The lesson loop and conflicts (Task 5 owns)

`knowledge.proposeFrom { from: { kind: "mark" | "note" | "verdict", id: string, text: string, planId?: string }, scope?: Scope }` (agents and the person; makes a `proposed` lesson whose `source.ref` is `"<kind>:<id>"`; the same source twice answers the existing proposal), `knowledge.noteFired { ruleIds: string[], outcome: "fired" | "broken", ref: string }` (agentVisible false, sources plugin / system only: counts per rule, stored in `meta`), `knowledge.stats` gains `{ fired, broken }` per rule id; `knowledge.conflicts {}` (read: groups of ACTIVE or PROPOSED rules of the same rule kind, same scope and same blanks-target that set different values; each record in a group gets status `conflict` when it is active — the code never picks a winner), `knowledge.settle { keepId, replaceIds }` (person-only: keep one, the others become `replaced`). The production plugin dispatches `knowledge.noteFired` when `validatePlan` faults name a rule (`fired`) and when a take FAILs a check bound to a rule (`broken`) — Task 8 adds those two calls.

### S8. Library descriptions, search and uses (Task 6 owns)

Protocol in `src/kernel/protocol/libraryTypes.ts` (optional fields on `LibraryItem`):

```ts
export const CLIP_SOURCES = ["client", "ours", "stock", "ai"] as const;
export const ClipFieldsSchema = z.object({
  shows: z.string(), who: z.string().default(""), product: z.string().default("") ,
  action: z.string().default(""), place: z.string().default(""),
  quality: z.number().int().min(1).max(5), goodFor: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
});
export const ClipDescriptionSchema = ClipFieldsSchema.extend({
  source: z.enum(CLIP_SOURCES).optional(), brand: z.string().optional(), productVersion: z.string().optional(),
  doNotUse: z.string().optional(),
  parts: z.array(ClipFieldsSchema.extend({ inSec: z.number(), outSec: z.number() })).default([]),
  describedBy: z.enum(["agent", "person", "plan"]), describedAt: z.number(),
});
// LibraryItem gains: desc?: ClipDescription; uses?: { planId: string; slotId: string; brand?: string; at: number }[]
```

The description belongs to the FILE (its fingerprint `hash`): moving a file keeps it; the same file is never described twice. Commands (plugin `library`): `library.search { words?, kind?, brand?, product?, minQuality?, offset?, limit? }` (read, a page of `{ itemId, name, score, desc?, durationSec?, uses }`, best first; words match `name` / `description` / every desc field), `library.describeQueue { limit?: number = 20 }` (read: the items with no `desc`, oldest first, each with a frame sheet path made by the `frameSheet` kind under `<appData>/library/sheets/` and the clip's words when it has sound — answered as a page with `total`), `library.describe { itemId, desc }` (agents may call it; `describedBy` from the caller: an agent → "agent", a person → "person"), `library.countUse { itemId, planId, slotId, brand? }` (change; when `brand` is given and the brand's `edit.noRepeat` is on — read through `knowledge.brand`, skipped when the knowledge plugin is off — a second use of the same file for the same brand answers `REJECTED` "Already used for this brand in <plan> <slot>."), `library.uses { itemId }` (read).

### S9. Production store v2 and its commands (Task 8 owns)

`broll-production` version bump: new stores `notes` (keyPath `id`), `briefs` (keyPath `projectId`), `refAds` (keyPath `id`); every existing record kept. Protocol (append to `harness.ts`):

```ts
export const NOTE_FROM = ["client", "person", "redo", "agent", "check"] as const;
export const NOTE_KINDS = ["picture", "text", "timing", "sound", "other"] as const;
export const NoteRangeSchema = z.object({
  slotIds: z.array(z.string()).optional(),
  fromWord: z.number().int().nonnegative().optional(), toWord: z.number().int().nonnegative().optional(),
});
export const NoteSchema = z.object({
  schema: z.literal("note/1"), id: z.string(), projectId: z.string(), planId: z.string().optional(),
  slotId: z.string().optional(), takeId: z.string().optional(),
  from: z.enum(NOTE_FROM), kind: z.enum(NOTE_KINDS).default("other"), text: z.string(),
  range: NoteRangeSchema.optional(), meaning: z.string().optional(),
  answers: z.array(z.object({ text: z.string(), by: z.enum(MARK_BY), at: z.number(), session: z.string().optional() })).default([]),
  state: z.enum(["open", "answered", "done"]).default("open"),
  at: z.number(), by: z.enum(MARK_BY),
});
export const BriefSchema = z.object({
  schema: z.literal("brief/1"), projectId: z.string(),
  clientBrief: z.string().default(""), agentInstructions: z.string().default(""), updatedAt: z.number(),
});
export const RefAdSchema = z.object({
  schema: z.literal("refad/1"), id: z.string(), projectId: z.string(), path: z.string(), name: z.string(),
  durationSec: z.number().optional(),
  shots: z.array(z.object({ start: z.number(), end: z.number(), keyframePath: z.string().optional() })).default([]),
  words: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })).default([]),
  beats: z.array(z.object({ id: z.string(), start: z.number(), end: z.number(), words: z.string(), shows: z.string().default(""), purpose: z.string().default("") })).default([]),
  at: z.number(),
});
// Reference gains (optional): faulty?: { note: string; at: number; by: MarkBy }
// Take gains (optional): madeBy?: { source: CommandSource; session?: string }; repair?: { of: string; try: number }
// Mark gains (optional): ms?: number   — how long the take was on show before the mark (NFR-USE-02)
```

Commands (plugin `production`, namespace `plan`): `plan.addNote { planId?, slotId?, takeId?, text, from?, kind?, range? }` (agents may add notes `from: "agent"`; a person's are `person`/`client`; emits `plan.noteAdded { projectId, planId?, noteId }`), `plan.answerNote { noteId, text }` (agents and people; state → `answered`), `plan.closeNote { noteId }` (person-only; → `done`), `plan.notes { planId?, state?, offset?, limit? }` (read, a page; `unanswered` = state open), `plan.setBrief { clientBrief?, agentInstructions? }` (person-only, the open project), `plan.brief {}` (read), `plan.addRefAd { path, name? }` (change: stores the record only), `plan.refAds {}` (read), `plan.setRefAd { id, shots?, words?, beats? }` (change), `plan.claim { planId, slotIds, ttlSec?: number = 600 }` / `plan.release { planId, slotIds? }` / `plan.claims { planId }` (claims are per agent SESSION, in memory, expire by TTL; a slot claimed by another session refuses `plan.generate`, `plan.repair`, `plan.redoSame`, `plan.patch` touching it with `BUSY` "Claimed by another agent until <time>."; a person is never blocked by a claim), `plan.repair { takeId, prompt?, model?, refIds? }` (spend; FR-CHK-10), `plan.markReferenceFaulty { planId, refId, note }` (agents may call it — it only flags), `plan.clearReferenceFault { planId, refId }` (person-only), `plan.takesFromReference { planId, refId }` (read: every take that used it, directly or through a frame made from it).

### S10. Checker looks (Task 10 owns)

Two checks `productSize` v1 and `labelText` v1 whose EYES are a checker agent: when they run they cut crops (`cropFrame`), store a **look** (`broll-verify` version bump: store `looks`), and answer `NOT_CHECKED` "waiting for a checker" until a checker answers. `check.looks { status?: "open" | "answered", offset?, limit? }` (read, a page: each look gives ONLY the crop paths, the question, the product truth facts it judges against — never the take's prompt, the maker's notes or reasoning), `check.answerLook { lookId, boxes?: { product: Box, against: Box }, letters?: string, unreadable?: boolean, note?: string }` (risk `change` — it stores a verdict; S1's `ROLE_LIMITS.checker.also` lets a checker session call it; refused for the session that made the take — `take.madeBy.session`; a person may answer too) → the app computes the verdict (S10 rules in Task 10) and emits `check.verdict`. The checker briefing: verify registers `registerBriefingSource(fn, { role: "checker" })` (Task 1 adds the `role` option).

### S11. The Brief tab's sections (Task 11 owns)

`src/docs/briefSections.ts`: `registerBriefSection({ id, title, order, component: React.ComponentType<{ projectId: string }>, pluginId? }): () => void` and `listBriefSections()`; `DocsView` renders the registered sections in order below the script; the SDK gets `ctx.brief.registerSection(...)` (disposed on deactivate).

---

## Waves

| Wave | Tasks (parallel, one worktree each) |
| --- | --- |
| 1 | 1 agent door v2 · 2 ledger and request numbers · 4 worker kinds v2 · 5 brand packs, product truth, lesson loop, packs · 6 the Library that understands its clips · 7 playbooks for every category |
| 2 | 3 the second provider · 8 notes, briefs, claims, repairs, faulty references, brand accounts · 15 measurements: grade frame rate, the E1 experiment |
| 3 | 9 Storyboard review v2 and Home · 10 picture checks and the checker · 11 the Brief tab: reference ad, client brief, notes, agent box · 13 the Library in the plan |
| 4 | 12 the cut on words, revisions, hooks × body, handover, text layer · 14 a project as a folder |
| 5 | Controller: CLAUDE.md, CHANGELOG, chapters 00/01/18, final gates, final review, papers v1.2 |

The controller merges each wave into `harness-increment-2` and runs `npm run check` before the next wave starts.

---

## Task 1: The agent door v2 — sessions, roles, notices, one error shape, the project on every change, a risk on every command

**Requirements:**
- FR-AGT-07 (S, OH): "answer every error in one shape (what happened, what it means, what to do next, whether anything was charged), and label every command as read, change, spend or outward".
- FR-AGT-08 (S, OH), the door's half: "make every agent call name its project, and let an agent claim a slot so that two agents never work on the same one" (claims are Task 8's).
- FR-AGT-09 (S, OH): "tell a waiting agent what happened since its last call: the takes that finished, the notes that arrived, the pauses".
- FR-CHK-09 (S, OH), the door's half: "run an independent checker agent that sees only the take, product truth and the rules, cannot generate or approve, and must return evidence" (the looks are Task 10's).

**Files:**
- Modify: `src-tauri/src/gateway.rs` (S1: the session id on initialize, forwarded on every call; the Rust tests for both). Run the cargo gates.
- Modify: `src/platform/agentBridge.ts` (pass `session` through), `src/kernel/agent/bridge.ts` (S2 shape, notices count, sessions + roles map), `src/agent/tools.ts` (the `dispatch` tool's `project`, the role check, the `briefing` tool's `role`, the new `notices` tool), `src/kernel/agent/briefing.ts` (`registerBriefingSource(fn, { role? })`: one source per role, `null` = the default; the `briefing` tool picks the source of the session's role).
- Create: `src/kernel/protocol/agentRoles.ts` (S1), `src/kernel/agent/errorGuide.ts`, `src/kernel/agent/notices.ts` (S2).
- Modify: `src/kernel/protocol/errors.ts` (S2 fields), `src/kernel/protocol/commands.ts` (`CommandInvocation.agent?`), `src/kernel/commands/bus.ts` (carry `agent` into `cctx`, children inherit; `charged` for a failed spend command), the handler context type.
- Modify: EVERY command definition that lacks `risk` — core `src/commands/defs/*.ts` and every plugin's commands — so that each registered command declares one. Rules: a pure query (list / get / search / read / describe / status / stats / quote …) is `read` (and must declare no undo and not be `structural`; where a so-called read writes something, label it `change`); a command that sends something outside this computer without costing money is `outward` (at least: the provider uploads and the reads of the provider's own lists in `google-flow-nodes`, `docs.aiStructure`, `flow.listProjects`); money is `spend` (already labelled); everything else is `change`.
- Create: `tests/commandRisk.test.ts` — every command registered on a host with every core plugin active declares a `risk` in `COMMAND_RISKS`.
- Create: `tests/agentDoor2.test.ts`.
- Docs: `docs/architecture/17-agents-and-automation.md` (sessions, roles, notices, the error shape, the project rule; Decisions rows incl. the honest limit of S1), `docs/handbook/` agent pages and the command catalog's tool table (16 tools), the gateway section of chapter 03 if it describes the headers.

**Decision rules:**
- The role is checked BEFORE the person-only and project rules, so a checker hears "you are the checker" first.
- `notices` never returns another project's notices when the notice names a project (a notice without a project is shared).
- `get_state` answers the session's id and role (`agent: { session, role }`), so an agent can see what it is.

**Tests (titles):**
- `FR-AGT-07: a failed dispatch answers what happened, what it means, what to do next and charged`
- `FR-AGT-07: every registered command declares read, change, spend or outward` (in commandRisk.test.ts)
- `FR-AGT-08: a change without a project is refused with the next step; a wrong project runs nothing`
- `FR-AGT-09: notices count what happened since the last call, per session, and wait returns early`
- `FR-CHK-09: a checker session cannot generate, edit the plan or approve; its role cannot be changed`
- Rust: `initialize answers a session id` and `a call forwards its session id`.

---

## Task 2: The ledger, request numbers and two price units

**Requirements:**
- FR-PAY-04 (M, OH): "give every paid request a number of its own and write it down before the request leaves, so that after a restart the app asks the provider about that number instead of paying again; where a provider takes no such number, read the provider's own list of jobs before sending again".
- FR-PAY-05 (M, OH): "write every charge into a ledger whose lines are only added (hold, settle, release), and compare it with the provider's balance where the account is used by this app alone".

**Files:**
- Create: `src/kernel/spend/ledger.ts` (S4; the store opener lives with the history service's — find how `broll-kernel` v5 is opened and bump it to v6 there, adding only the `ledger` store), `tests/ledger.test.ts`.
- Modify: `src/kernel/spend/spendBook.ts` + `gate.ts` (units; ledger lines for approve / revoke / hold / settle / release), `src/kernel/protocol/commands.ts` (S4 units), `src/commands/defs/spend.ts` (`spend.approve` unit; `spend.ledger`, `spend.unfinished`, `spend.resolve`, `spend.reconcile`), the "Approve spending" popup (it shows the unit), the Settings → spend area if one exists for `kernel.soleAccounts` (one comma list of provider ids whose account only the owner uses; declared in the kernel's settings manifest; default empty).
- Modify: `src/plugins/gen-kit/provider.ts` (the contract additions; intents in the kit loop; `registerRequestResume`), `src/plugins/gen-kit/catalog.ts` (`quoteFor` returns the model's unit; the `price.unit` schema accepts both), `src/plugins/google-flow-nodes/client.ts` (ONE line: `dedupesRequestKey: false` on its provider object, with the reason — no wire change), `src/plugins/replay/provider.ts` (`lookup`, `account`).
- Modify: the Activity tab (`src/plugins/processes/`): a small "Unfinished paid requests" list from `spend.unfinished`, each with a **Ask the provider** button (`spend.resolve`), and the ledger's last lines.
- Docs: chapter 10 (generation: request intents, the resume rule, the provider hooks), chapter 04 (the spend book's ledger, units), the handbook's spend page; Decisions rows.

**Decision rules:**
- Writing the intent is awaited (the point is that it is on disk before the request leaves); a failed write REFUSES the send (`NOT_AVAILABLE` "The ledger could not be written; nothing was sent.").
- `spend.resolve`: `lookup` found → poll it to its end through the kit's own loop (no new submit) → outcome; `{ found: false }` → outcome `failed` "the provider never got it" and nothing is re-sent automatically (the person runs the work again if they want it); `dedupesRequestKey` → submit the SAME stored request with the SAME key (the provider answers the existing job) → poll → outcome; otherwise `unknown` and nothing is sent.
- A test with a fake provider proves: an intent line exists before `submit` is called; after a simulated restart, `spend.resolve` on a dedupe provider makes exactly one more `submit` with the same key and settles nothing twice; on a lookup provider it makes zero submits.

**Tests (titles):**
- `FR-PAY-04: the request number is written before the request leaves`
- `FR-PAY-04: after a restart the app asks the provider and never pays twice`
- `FR-PAY-05: the ledger only grows: hold, settle and release are lines, never edits`
- `FR-PAY-05: reconcile says cannot compare unless the account is this app's alone`
- `spend: a usd quote draws only on usd approvals`

---

## Task 3: The second provider, with an official API

**Requirement:** FR-GEN-08 (M, OH): "generate through a second provider that has an official API, added as a plugin with no change to the core". Also PLAN.md Part 11.3: "built as a timed test … measure the time it takes to add a provider" — record your start and end times in the report.

**Decision (the controller's ruling):** the second provider is **fal** (fal.ai), the owner's choice since 2 December for GPT-Image stills and Kling / Wan videos (the owner's skill `C:\Users\Nimra\.claude\skills\` → search for `provider-fal` — read it for real model ids, prices and gotchas; take no account names or client names from it into code).

**Files:**
- Create: `src/plugins/fal-provider/` — `manifest.ts` (id `fal-provider`, namespace `fal`, settings: `enabled` false, `accountLabel` "", the key through `secrets.set` only — a "Set the fal key" settings action), `models.json` (2–4 models: one or two image models, one or two video models; ids stable; `price` in `usd` with `asOf` and a note when the source is the owner's skill; a model whose price is not known has NO price, so only a person can run it), `http.ts` (the ONE file that talks HTTP: the queue API — submit `POST https://queue.fal.run/<model>` with `Authorization: Key <key>`, status, result, cancel; every call takes the signal), `provider.ts` (`GenerationProvider`: submit / poll / download(All) / cancel / capabilities; `lookup` by the stored job id; `account()` = the `accountLabel` setting or null; no `balance` unless the skill documents a balance call), `index.ts` (`activate` arms it ONLY when `enabled` is on: `registerGenerationProvider(p, { neverActive: true })` — a plan names it to use it; the canvas's active provider is unchanged), `docs/index.md`.
- Modify: `tests/providerIsolation.test.ts` — a second word list for this provider (`fal\.ai|queue\.fal\.run|fal-ai/`) refused outside `src/plugins/fal-provider/`.
- Create: `tests/falProvider.test.ts` (a fake `fetch`: submit → status IN_QUEUE → COMPLETED → result → bytes; a refusal; a cancel; no key → `NOT_CONFIGURED` naming the setting).
- Register the plugin in `CORE_PLUGINS` after `replay`.

**Decision rules:**
- The key is read through the secrets door at call time, never stored in a setting, event, log or answer.
- If the webview's `fetch` is refused by the provider's CORS rules in the desktop app, that is found only in the owner's live test: say in the plugin's docs that the fix is the Tauri HTTP plugin, which is a new dependency and needs the owner's yes.
- No live call is ever made by a task or a test.

**Tests (titles):** `FR-GEN-08: the second provider makes a take through the kit with no core change`, `FR-GEN-08: without a key the provider says which setting to fill`.

---

## Task 4: Worker kinds v2 — loudness, shots, voice activity, full-size crops, word alignment

**Requirements:**
- FR-LOC-04 (M, OH): "measure loudness, and align known words to the sound, as worker jobs".
- Serves FR-BRF-04 (shots), FR-CHK-07 / 08 (crops), FR-CUT-04 (alignment), the caption idea of PLAN.md 7.10 (voice activity).

**Files:** S5 exactly. Modify `src/kernel/protocol/worker.ts` (kinds + schemas; the four are LIGHT), `src-tauri/python/worker/broll_worker.py` (KINDS / LIGHT_KINDS + handlers), `src-tauri/python/worker/selftest_kinds.py` (one check per new kind on a synthetic clip it makes itself), `src/worker/pythonJobs.ts` (wrappers + `alignFile`), create `src/worker/alignWords.ts`, `tests/alignWords.test.ts`, extend `tests/pythonModels.test.ts`'s KINDS pin. Docs: chapter 12 (local models) — the new kinds, their lanes, the BS.1770 note, the alignment rule; Decisions rows ("alignment by text over the recogniser's words, not a forced-aligner model — no licence question, no new library").

**Decision rules:** no new pip package (torchaudio's `functional.loudness` gives BS.1770; onnx-asr loads Silero VAD); every kind accepts a `cancel`; a file that cannot be decoded answers an error, never a crash.

**Tests (titles):** `FR-LOC-04: known words get the times of the words heard, and a missed word is interpolated`, `FR-LOC-04: the worker protocol pins loudness, shots, voiceActivity and cropFrame as light kinds`. Python: the self-test passes (`python -I selftest_kinds.py` → ALL PASS).

---

## Task 5: Brand packs, product truth, conflicts, the lesson loop and packs

**Requirements:**
- FR-KNW-04 (S, OH): "find rules that disagree and show them; only a person settles a conflict".
- FR-KNW-05 (M, OH): "offer to turn a redo note, a client note or a failed check into a lesson, and count how often each rule fired and how often it was broken".
- FR-KNW-06 (M, OH): "keep product truth per brand: each fact with its evidence (which photo, from whom, valid from when); a fact without evidence cannot drive a check".
- FR-KNW-08 (S, FD): "write the rules out as a skill file or a pack for another computer, and read a pack in".

**Files:**
- Modify: `src/kernel/protocol/harness.ts` (append S6 only), `src/plugins/knowledge/repo.ts` (`broll-knowledge` v2: store `brands`; existing stores kept; a test), create `src/plugins/knowledge/brands.ts` (pure helpers + commands S6), `conflicts.ts` (pure: `findConflicts(records)`), `lessons.ts` (`knowledge.proposeFrom`, `knowledge.noteFired`, counts), `packs.ts` (`knowledge.exportPack { path, scope? }` → a `pack/1` JSON of the ACTIVE rules + brand packs in scope; `knowledge.importPack { path }` → every rule arrives `proposed`, brands are proposals too (a brand pack whose name exists is offered as a proposal record, never overwrites); `knowledge.exportSkill { path, scope, stage? }` → a `SKILL.md` in Agent-Skills format: frontmatter `name` / `description`, then the active rules in scope grouped by binding, each with its words and date — risk `change` (it writes a file on this computer)), register them in `commands.ts` / `index.ts`; the Knowledge tab (`src/plugins/knowledge/ui/`): a **Brands** view (brands → products → facts with evidence, "confirm" for a person, a "needs evidence" badge), a **Conflicts** view (S7, "keep this one"), the **Lessons inbox** filter (proposals whose source is a mark / note / verdict) and the fired / broken counts on a rule.
- Tests: `tests/knowledgeBrands.test.ts`, `tests/knowledgeLoop.test.ts`.
- Docs: the knowledge plugin's `docs/index.md`, chapter 19's Knowledge section (brand packs, the lesson loop, conflicts, packs), Decisions rows.

**Decision rules:**
- A conflict is found only between rules of the SAME rule kind and the SAME scope whose blanks name the same target (`setting.equals` with the same `setting`; `number.max` with the same `metric`; `prompt.maxWords` with the same `parts`) and differ in value. Free sentences are never compared by code.
- `knowledge.rulesFor` never hands out a rule in `conflict` (it reports how many were held back).
- An imported pack never activates anything.

**Tests (titles):** `FR-KNW-04: two rules that set the same thing differently are shown as a conflict and only a person settles it`, `FR-KNW-05: a redo note becomes a proposed lesson once; fired and broken are counted per rule`, `FR-KNW-06: a fact without evidence cannot be confirmed and is never usable`, `FR-KNW-08: a pack written out and read back arrives as proposals; a skill file lists the active rules`.

---

## Task 6: The Library that understands its clips

**Requirements:**
- FR-LIB-03 (M, OH): "describe every clip in fixed fields without a person typing (what it shows, who, the product, the action, the place, the quality, warnings), and long clips in parts".
- FR-LIB-04 (S, OH), the Library's half: "search the Library before a b-roll is generated, count every use, and list the slots that no clip fits" (the plan's half is Task 13).

**Files:**
- Modify: `src/kernel/protocol/libraryTypes.ts` (S8), the Library store / sidecar manifest so `desc` and `uses` persist (an item's `desc` follows its `hash`), `src/plugins/library/commands.ts` (S8 commands; `library.list` / `library.get` show `desc` and the use count), create `src/plugins/library/describe.ts` (the queue: sheets through the `frameSheet` kind, words through `transcribeFile` only when the clip has sound; the queue is ONE tracked run per call — "Preparing N clips" — on lane `worker:python-worker`; a long clip (over 12 s) gets `detectShots` parts offered in the answer as `suggestedParts`), `search.ts` (pure scoring: every query word found in a field adds to the score; `kind` / `brand` / `product` / `minQuality` filter).
- The Library pane (the Inspector's Library section or the Library tab's detail): show the fields read-only with "described by agent / person / plan" and the warnings in red (a token, not a literal).
- Tests: `tests/libraryDescribe.test.ts`.
- Docs: the library plugin's `docs/index.md`, chapter 13's Decisions rows.

**Decision rules:** the person can always edit a description (`library.describe` from the UI overwrites with `describedBy: "person"`); an agent's description never overwrites a person's (`REJECTED` "A person described this clip.").

**Tests (titles):** `FR-LIB-03: a clip is described once by its fingerprint, in fixed fields, with parts`, `FR-LIB-04: search finds clips by their described fields and counts every use; a second use for the same brand is refused`.

---

## Task 7: Playbooks for every ad category

**Requirement:** FR-PLN-07 (M, OH): "draw whatever sections and parts the project's playbook declares, for every ad category". PLAN.md 7.7: the five playbooks are b-rolls over a voice-over, AI avatar + b-rolls, animation and song, cinematic story and drama, revision of a finished ad.

**Files:**
- Create: `src/plugins/production/playbooks/animation.v1.json` (category `animation`: stages brief → plan → characters → start frames → videos → voice → cut → deliver; slot kinds `character` (parts: image ×2, gate on approve), `shot` (parts: frame, video; optional end), `asset`), `drama.v1.json` (category `drama`: brief → plan → cast → locations → start frames → end frames → videos → cut → deliver; slot kinds `cast`, `place`, `shot` (frame + end + video, motion change needs the end frame), `asset`), `revision.v1.json` (category `revision`: brief → notes → redo → cut → deliver; slot kinds `fix` (parts: frame?, video) and `asset`); each with checks per part from the four existing checks only, and `maxWords` / forbidden words copied from `broll-voiceover.v1.json`. Use only fields `PlaybookSchema` accepts; if a new field is needed, add it optional in `harness.ts` with a default.
- Modify: wherever the production plugin assumes a slot kind id or a part order instead of reading the playbook — find them (`grep -n '"broll"\|"line"\|"sheet"' src/plugins/production`) in `ui/derive.ts`, `canvas/build.ts`, `validate.ts`, `generate.ts`, `cut.ts`, `stages.ts`, `kit/importKit.ts` (the importer may keep its own kit-to-playbook map) — and make each read the frozen playbook: picture parts (`image`, `frame`, `end`) feed the image generator, `video` / `line` the video generator; a timed kind is drawn on the ad strip; groups come from the playbook's `groups`.
- Modify: the project categories: `src/projects/types.ts` keeps its list; add a seam `src/projects/categorySource.ts` (`setPlaybookCategories(names)` / `enabledCategories()`) and let the production plugin enable every category a shipped playbook names (`category` + a new optional playbook field `projectCategories: string[]`, e.g. animation → "Claymation", "2d Animation", "Skeleton", "Talking Objects", "Zack D Films", "Ai Singing"; drama → "VSL"; avatar-broll → "Ai UGC", "Ai Podcast"); the ProjectGate reads `enabledCategories()`.
- Tests: `tests/playbooksAll.test.ts` — every shipped playbook parses; for each, a plan with one slot of every kind builds rows (`rowsOf`), a canvas (`buildSectionGraph`) with a generator for every part it declares, and validates clean.
- Docs: chapter 19 "Playbooks and pinning" (the five playbooks table), the production docs page; Decisions rows.

**Tests (titles):** `FR-PLN-07: every shipped playbook draws its own sections and parts`, `FR-PLN-07: the project categories come from the playbooks`.

---

## Task 8: Notes, the brief store, claims, repairs, faulty references and brand accounts

**Requirements:**
- FR-REV-04 (M, OH): "hand every note of a person to the agent as a record that must be answered, and list the unanswered ones".
- FR-BRF-05 (S, OH), the store: "store the client's brief and every client note as records, with one box of instructions for the agent per project" (the Brief tab UI is Task 11).
- FR-AGT-08 (S, OH), the claims: "… let an agent claim a slot so that two agents never work on the same one".
- FR-CHK-10 (S, OH): "let a maker repair a failed take at most twice inside the approved budget, then hand the slot to the person".
- FR-CMP-06 (S, OH): "mark a reference as faulty and show every take that was made from it".
- FR-PAY-06 (M, OH): "tie provider accounts to a brand, and refuse a job on another brand's account".

**Consumes:** S1 (`cctx.agent`), S4 (`registerRequestResume`, provider `account()`), S6 (`knowledge.accountsFor`, `knowledge.brandOfAccount`), S7 (`knowledge.noteFired`).

**Files:**
- Modify: `src/kernel/protocol/harness.ts` (append S9 shapes; the optional fields on Reference / Take / Mark), `src/plugins/production/repo.ts` (v2 stores, their read / write methods in the same lane; a test that v1 data survives the upgrade).
- Create: `src/plugins/production/notes.ts` (notes + brief + refAd commands of S9; a redo mark with a note ALSO creates a `redo` note — one record the agent must answer — in `review.ts`'s redo path), `claims.ts` (in-memory per session, TTL, `checkClaims(planId, slotIds, agent)` used by generate / repair / redoSame / patch), `repair.ts` (FR-CHK-10, below), `faulty.ts` (FR-CMP-06), `accounts.ts` (FR-PAY-06: `accountGuard(plan, providerId)`), `resume.ts` (`registerRequestResume("plan:", …)`: a recovered batch becomes takes of the slot / part the key names, through the same take writer `generate.ts` uses).
- Modify: `generate.ts` — stamp `take.madeBy` from `cctx.source` / `cctx.agent`; call `checkClaims` and `accountGuard` in `prepare()` (so the price step refuses before any hold); export the take writer for `repair.ts` / `resume.ts`; `validate.ts` call sites dispatch `knowledge.noteFired` (fired) for faults that carry a rule id (add `ruleId?` to the fault where a rule caused it); a new file `ruleCounts.ts` (subscribed to `check.verdict` in `activate`; NOT in `checksBridge.ts`, which Task 10 owns) → `knowledge.noteFired` (broken) for a FAIL of a check bound by a rule (an active rule whose binding is `check` and whose `blanks.check` names the verdict's check id; skip when none).
- **FR-CHK-10 rules:** `plan.repair { takeId, prompt?, model?, refIds? }` — the take's newest verdict for any check must be FAIL (else `NOT_READY` "Only a failed take is repaired."); the part must have no approved take (else `REJECTED` "This part already passed."); tries are counted per slot + part since the last person decision on that part — at 2 (`playbook part.repairs ?? 2`) answers `NOT_READY` "Two repairs are used; the slot waits for a person." and the slot gets a `needsPerson` flag (stored on the slot, optional field; cleared by any person mark on that part); the repair is ONE request (count 1) through the same path as `plan.generate` (risk `spend`, same price rule, same pinning), with the changed prompt / model / references for this request only — the plan's slot is NOT edited; the take records `repair: { of: takeId, try: n }`. A person may repair without the limit.
- **FR-CMP-06 rules:** `takesFromReference` walks `refsUsed`: a take that names the reference; then every take whose `refsUsed` names one of those takes (a clip made from a frame made from it), to any depth; the answer lists them by slot with their state. `markReferenceFaulty` stores `faulty` on the reference and adds a `check` note per affected approved take ("made from a faulty reference: <note>").
- **FR-PAY-06 rules:** the plan's `brand` (else no check). `knowledge.accountsFor(brand)` lists accounts for the plan's provider → the provider's `account()` must be one of them (`REJECTED` "This job is for <brand>, but the provider is signed in as <account>, which belongs to <other brand | no brand>."); no accounts listed for this provider → `knowledge.brandOfAccount` — the account belongs to ANOTHER brand → refuse the same way; else pass. A provider without `account()` → pass with a warning in the answer ("cannot tell which account"). The knowledge plugin off → pass with that warning.
- Tests: `tests/productionNotes.test.ts`, `tests/productionRepair.test.ts`, `tests/productionAccounts.test.ts`.
- Docs: chapter 19 (Notes and the brief; Claims; The repair loop; Faulty references; Brand accounts), the production docs page, the command catalog; Decisions rows.

**Tests (titles):** `FR-REV-04: a person's note is a record the agent must answer, and the unanswered are listed`, `FR-BRF-05: the client's brief and the agent's instructions are stored per project`, `FR-AGT-08: a slot claimed by one agent refuses another agent's work on it until the claim ends`, `FR-CHK-10: a failed take is repaired at most twice, then the slot waits for a person`, `FR-CMP-06: a faulty reference lists every take made from it, through its frames`, `FR-PAY-06: a job on another brand's account is refused before anything is held`, `FR-PAY-04: a request recovered after a restart becomes a take of its slot`.

---

## Task 9: Storyboard review v2 and the Home tab

**Requirements:**
- FR-REV-06 (S, OH): "show on Home what waits for the person, and a portfolio table made from the projects".
- FR-REV-07 (M, OH): "redo a take unchanged, compare two takes side by side, and leave a note without a mark, with one key each".
- NFR-USE-02 (OH): "let a reviewer mark a take in a median of five seconds or less: one key, one player" — the measurement: each mark records `ms`; `plan.reviewSpeed { planId }` (read) answers the median, the count and the share under 5 s.

**Consumes:** S9 (notes, claims, `needsPerson`, faulty references), Task 2's `spend.unfinished`.

**Files:**
- Create: `src/plugins/production/redoSame.ts` — `plan.redoSame { takeId }` (risk `spend`: ONE request for the take's slot + part with the take's own prompt, model, settings and references — through the generate path; refused for kept media and a read-only plan).
- Modify: `src/plugins/production/surface.ts` (keys: `U` redo unchanged → `plan.redoSame`; `C` compare → view state; `N` note without a mark → the note dialog → `plan.addNote { takeId, from: "person" }`; each `repeat: "ignore"`), `ui/` (the compare view: the two takes' STILLS side by side — the picture, or for a clip its poster and a frame sheet if one exists — with an A / B switch that plays one of them in the ONE player; a row's notes badge (open notes count), a `needsPerson` badge, a faulty-reference badge; the mark's `ms` measured from when the take came on show in the player to the mark, sent as a param of `plan.approve` / `plan.redo` / `plan.pick` / `plan.reject` (`ms?: number`)), `review.ts` (accept and store `ms`; `plan.reviewSpeed`).
- Create: `src/plugins/production/ui/home/` — a **Home** tab contributed by the production plugin (id `home`, scope `global`, order 0, icon from the existing icon set): **Needs you** (across ALL projects: gates waiting for a person, notes open or answered-not-done, slots `needsPerson`, unfinished paid requests, provider or worker pauses; each row opens its project and tab), **Portfolio** (one row per plan across projects: brand, ad, category, exports (count of `studio.export` lines for the project in the action log, through an existing read command), seconds (the first cut's length), rounds (client-note rounds = distinct days with client notes), cost (the sum of the plan's take costs with their unit), takes, approved) read through `plan.portfolio {}` (read, a page; new, in `summaries.ts`) and `plan.needsYou {}` (read). If the gate hides global tabs while no project is open, make Home reachable from the ProjectGate with one "Home" button (a core change of one button, noted in chapter 07).
- Tests: `tests/storyboardReview2.test.ts`, `tests/home.test.ts`.
- Docs: the production docs page (keys table, Home), chapter 19's Storyboard section; Decisions rows.

**Rules:** the Storyboard budget still holds (`rowElementEstimate` counts the new badges; ≤ 14 rows, ≤ 120 elements a row); no new video element — the compare view uses stills.

**Tests (titles):** `FR-REV-07: U redoes a take unchanged, C compares two takes, N leaves a note without a mark`, `NFR-USE-02: each mark records how long the take was on show, and the median is reported`, `FR-REV-06: Home lists what waits for the person across projects and a portfolio row per ad`.

---

## Task 10: The picture checks and the checker agent

**Requirements:**
- FR-CHK-07 (M, OH): "measure the product's size in a frame against a hand or a head, and compare it with product truth".
- FR-CHK-08 (M, OH): "read the letters of a label on a full-size crop, and compare them with product truth".
- FR-CHK-09 (S, OH), the looks: "run an independent checker agent that sees only the take, product truth and the rules, cannot generate or approve, and must return evidence".

**Consumes:** S1 (sessions, roles, `registerBriefingSource(fn, { role: "checker" })`), S5 (`cropFrame`), S6 (`knowledge.productTruth`, `factUsable`), S9 (`take.madeBy`).

**Files:**
- Create: `src/plugins/verify/checks/productSize.ts`, `labelText.ts` (CheckDefs: `appliesTo` = a take whose subject names a brand + product with at least one USABLE fact of the key — `size.ratio` / `label.line` — passed in the subject by production; `run` cuts the crops — for a clip the frames at 25 %, 50 %, 75 % of its length, full size, no box; for a picture the whole picture — stores a look and answers `NOT_CHECKED` "waiting for a checker"), `looks.ts` (the store, `check.looks`, `check.answerLook`, the verdict maths), the checker briefing source (the open looks, the product truth facts they judge against, the rules in scope for the brand; NEVER prompts, marks or notes).
- Modify: `src/plugins/verify/repo.ts` (`broll-verify` version bump: store `looks`; a test), `runner.ts` / `index.ts` (register the two checks and the briefing source), `src/kernel/protocol/harness.ts` (append `LookSchema`, and an optional `brand?` / `product?` on `CheckSubjectSchema`'s expect), production's `checksBridge.ts` (`subjectsFor` passes the plan's `brand` and the slot's `product` — a new optional slot field `product?: string`; the b-roll and avatar playbooks name `productSize` and `labelText` on parts whose slot shows the product — only appended to `checks` for slots with `product` set, at the subject level).
- **The verdict maths:** size — the ratio = product box height ÷ the `against` box height, from the checker's boxes; PASS when |ratio − fact| ≤ tolerance × fact; FAIL when over 2 × tolerance × fact; else UNSURE; evidence = the crop path, both boxes, the measured ratio, the fact and its evidence's source. Label — normalise both (upper case, collapse spaces, drop punctuation); PASS when equal; FAIL when the checker read letters and they differ (evidence: the crop, the read letters, the line, the first differing position); UNSURE when the checker says `unreadable`. A look answered by the session that made the take → `FORBIDDEN` "A maker does not check its own take."; a look answered by a session in another role than checker → `FORBIDDEN` "Only a checker answers a look." (a person may answer). A known example of each (an approved take expects PASS; a take whose kit note says the label was wrong expects FAIL) is accepted by `check.calibrate` like the other checks.
- Tests: `tests/verifyLooks.test.ts`.
- Docs: the verify docs page, chapter 19's "The checks" (the two checks, looks, the checker), Decisions rows (incl. "the eyes are an agent's; the arithmetic is the app's; picture checks advise, never approve").

**Tests (titles):** `FR-CHK-07: the product's size is the ratio of the checker's boxes compared with product truth`, `FR-CHK-08: the label's letters are compared with product truth letter by letter`, `FR-CHK-09: a look shows only the crops, the facts and the rules, and a maker cannot answer its own take`, `NFR-HON-01: a picture check with no checker's answer stays NOT CHECKED`.

---

## Task 11: The Brief tab — the reference ad, the client's brief, notes and the agent box

**Requirements:**
- FR-BRF-04 (S, OH): "take a reference ad apart into shots, words with times and a table of beats".
- FR-BRF-05 (S, OH), the view: "store the client's brief and every client note as records, with one box of instructions for the agent per project".

**Consumes:** S5 (`detectShots`, `transcribeFile`), S9 (`plan.addRefAd`, `plan.setRefAd`, `plan.refAds`, `plan.setBrief`, `plan.brief`, `plan.addNote`, `plan.notes`).

**Files:**
- Create: `src/docs/briefSections.ts` (S11), wire it into `src/docs/DocsView.tsx` (below the script; each section folds), the SDK seam in `src/kernel/plugins/context.ts` + the host (`ctx.brief.registerSection`, disposed on deactivate).
- Create: `src/plugins/production/refAd.ts` — `plan.breakDownRefAd { id }` (change; ONE tracked run "Taking apart <name>", lane `worker:python-worker`: `detectShots` with keyframes under `<appData>/production/refads/<id>/`, `transcribeFile`, then beats = one beat per shot with the words spoken inside it; stored through `plan.setRefAd`; the person and the agent can edit a beat's `shows` / `purpose` with `plan.setRefAd`).
- Create: `src/plugins/production/ui/brief/` — three Brief sections registered by the production plugin: **Reference ad** (add a file → `plan.addRefAd` + `plan.breakDownRefAd`; the shots as keyframe stills in a row, the words with times, the beat table), **Client brief and notes** (the brief text committed through `useDraft` on pause / blur → `plan.setBrief`; the notes list with state and answers; "Add a client note" → `plan.addNote { from: "client" }`), **Instructions for the agent** (one box → `plan.setBrief { agentInstructions }`). The briefing (`plan.briefing`) includes `agentInstructions`, the open notes (capped at 50) and the reference ad's beats (capped at 50).
- Tests: `tests/briefSections.test.ts`, `tests/refAd.test.ts` (with fake worker wrappers).
- Docs: chapter 14 (documents) — the section registry; the production docs page; Decisions rows.

**Tests (titles):** `FR-BRF-04: a reference ad becomes shots, words with times and one beat per shot`, `FR-BRF-05: the Brief tab shows the client's brief, the notes and one box of instructions that the briefing hands the agent`.

---

## Task 12: The cut on words, revisions, hooks × body, the CapCut handover and the text layer

**Requirements:**
- FR-CUT-04 (M, OH): "place clips on word numbers, so that the cut moves with the voice when the voice changes".
- FR-CUT-05 (M, OH): "apply a client note only inside the range the note declares, show before and after, and prove on the cut's list of clips and times that nothing outside the range moved".
- FR-CUT-06 (S, OH): "build one body with N hooks, prove that the bodies are the same list of clips and times, and export every version".
- FR-CUT-07 (S, OH): "hand the cut to CapCut as clips in play order with an edit list".
- FR-CUT-08 (M, OH): "keep on-screen text as a layer of its own, so that a note about text never causes a clip to be generated again".

**Consumes:** S5 (`alignFile` / `alignWords`), S9 (notes with `range` and `kind`).

**Files:**
- Modify: `src/kernel/protocol/harness.ts` (append): `VoiceSchema { handle, path?, words: { text, start, end }[], at }`; `Plan` gains optional `voice?`, `texts?: { id, text, slotId?, fromWord?, toWord?, style?: { size?, color?, y? } }[]`, `cuts?: CutVersion[]` with `CutVersion { id, n, at, hook?: string, clips: CutEntry[], texts: CutText[], noteId?: string, sequenceId?: string }`, `CutEntry { slotId, takeId, startSec, durationSec, fromWord?, toWord? }`; slots gain optional `fromWord?` / `toWord?`.
- Create: `src/plugins/production/voice.ts` — `plan.setVoice { planId, path }` (change, a tracked run: `alignFile(path, the plan's script)` → `voice.words` = the aligned script words; then every timed slot gets `fromWord` / `toWord` by matching its words inside the script in order).
- Create: `src/plugins/production/cutWords.ts` (pure): `cutOnWords(plan, takes, marks, hook?)` → `CutEntry[]` (with a voice: a clip starts at its first word's start and lasts until the next slot's first word starts, never longer than its take, at speed 1; with no voice: as today, by seconds); `diffOutside(before, after, range)` → `{ unchangedOutside: boolean, changedInside: CutEntry[][], movedOutside: CutEntry[] }` (equal = same slot, take, start and duration within 1 ms); `bodiesEqual(versions)`.
- Modify: `cut.ts` — `plan.cut { planId, name?, hook? }` stores a `CutVersion` and places the clips with `wordAnchor`s (below) and the voice on an audio track and the plan's `texts` on a text track (`studio.addTextClip`); with no voice it behaves as today (seconds). New: `plan.cutVersions { planId, export?: { folder: string } }` — one version per hook section (hook + the shared body), the answer `{ versions: [{ hook, sequenceId, clips }], bodiesEqual: boolean }`, and with `export` each sequence goes through `studio.export { sequenceId, path: <folder>/<plan>-<hook>.mp4 }` in turn (risk `change`; it is a long run); `plan.revise { noteId }` — the note's `range` (slot ids or words) bounds the change: the new version takes, INSIDE the range, each slot's newest approved take (and the note's text change for a `text` note), OUTSIDE the range it copies the previous version's entries exactly; the answer is `{ before: CutVersion, after: CutVersion, unchangedOutside: true }` (refused with `INTERNAL` if the proof fails — it never stores a version that moved something outside); `plan.handover { planId, version?, folder }` — risk `change`: writes each clip in play order as `NNN_<slot>_<take>.<ext>` (from its disk copy, else its stored bytes) plus `edit-list.csv` (n, file, slot, words, start, duration, in, out, speed) and `edit-list.json` into the folder the person chose (never into `D:\Studio\Projects`; refuse a non-empty folder unless `overwrite: false` names a new subfolder — keep it simple: create `<folder>/<plan>-handover-<n>/`); `plan.setText { planId, id?, text, slotId?, fromWord?, toWord?, style? }` / `plan.removeText` (change).
- Modify: `review.ts` / `plan.redo` (and `plan.redoSame`, `plan.repair` once they exist — check by name): a redo whose note is `kind: "text"` is refused `REJECTED` "A note about text changes the text layer (plan.setText); it never makes a clip again." — and `notes.ts`'s `plan.addNote` with `kind: "text"` on a take suggests `plan.setText` in its answer.
- Modify (Studio, owned here): `src/plugins/studio/timeline/model.ts` — `Clip.wordAnchor?: { voiceId: string; from: number; to: number }` (optional; old docs parse unchanged); a new command `studio.retimeToWords { sequenceId, voiceId, words: { start, end }[] }` (change, one history step) that moves every anchored clip to its words' new times (start = words[from].start, length = words[to].end − start, trimmed to the clip's media); `studio.createSequenceFromMedia`'s `MediaClip` accepts optional `startSec` and `wordAnchor`, and a new optional `texts: { text, startSec, durationSec, style? }[]` and `audio: { handle, kind: "audio" }` for the voice.
- Tests: `tests/cutWords.test.ts`, `tests/cutRevise.test.ts`, `tests/cutHandover.test.ts`, `tests/studioRetime.test.ts`.
- Docs: chapter 19 "The first cut" → "The cut", chapter 11 (word anchors, retime), the production + studio docs pages; Decisions rows.

**Tests (titles):** `FR-CUT-04: clips sit on word numbers and move with the voice`, `FR-CUT-05: a revision changes only its range and proves the rest did not move`, `FR-CUT-06: every hook version shares one body, proven equal`, `FR-CUT-07: the handover writes the clips in play order with an edit list`, `FR-CUT-08: a note about text changes the text layer and never makes a clip again`.

---

## Task 13: The Library in the plan

**Requirement:** FR-LIB-04 (S, OH), the plan's half: "search the Library before a b-roll is generated, count every use, and list the slots that no clip fits". PLAN.md 7.9: "Clips the app generates enter the Library with their description for free, because the plan already knows what each one shows."

**Consumes:** S8 (`library.search`, `library.countUse`, `library.describe`).

**Files:**
- Create: `src/plugins/production/libraryPlan.ts` — `plan.searchLibrary { planId }` (read-ish → risk `change` because it stores the result: per b-roll slot (a timed kind whose last part is `video`), `library.search` with the slot's words + idea (+ the plan's brand), the top 5 stored on the slot as `library: { searchedAt, matches: { itemId, score }[] }` (optional slot field)); `plan.libraryGaps { planId }` (read: the slots whose matches are empty or all below a score of 2); `plan.useLibraryClip { planId, slotId, itemId }` (change: a take of the slot's video part with `source: "library"`, the item's handle / path, cost 0; `library.countUse` with the plan's brand — a refusal is passed on); `plan.sendTakesToLibrary { planId }` (change: every approved video take with a disk copy is added to the Library as a canvas-kind root or the existing "send to Library" path, with `library.describe { desc: { shows: slot.idea || slot.words, describedBy: "plan", quality: 3, source: "ai", brand } }`).
- Modify: `generate.ts` `prepare()` — for the `video` part of a slot kind the playbook marks `librarySearch: true` (a new optional playbook-part field; true for `broll` in both b-roll playbooks), a plan whose last `plan.searchLibrary` is older than its last edit answers `NOT_READY` "Search the Library first (plan.searchLibrary): a clip may already exist." — the knowledge or library plugin off → no refusal, a warning instead; `validate.ts` — a non-blocking fault `LIBRARY_NOT_SEARCHED`.
- Tests: `tests/libraryPlan.test.ts`.
- Docs: chapter 19 (a "The Library in the plan" section), the production docs page; Decisions rows.

**Tests (titles):** `FR-LIB-04: a b-roll video waits until the Library was searched, a fitting clip becomes a take, and the gaps are listed`, `FR-LIB-03: an approved generated clip enters the Library described by the plan`.

---

## Task 14: A project as a folder on disk

**Requirement:** FR-PRJ-06 (S, OH): "keep a project as a folder on disk (plan, media, history, rules) that can be copied, backed up and read by an agent". PLAN.md 9.3: "First as export and import of a project folder (your 29 October standard, grown up). Then as the main store." — this task builds the export and import; the main store stays the app's databases (that move needs a new library: the owner's decision).

**Files:**
- Create: `src/plugins/production/projectFolder.ts` — `plan.exportProject { folder }` (change: writes `<folder>/<project name>-<date>/` in the `project/2` standard: `project.json` (the project, the brand, the export time, the app version, the list below), `plans/<planId>.json` (each plan), `takes/<planId>/<takeId>.<ext>` (each take's bytes: its disk copy, else its stored bytes), `takes/<planId>/index.json` (the take records), `marks.json`, `notes.json`, `brief.json`, `refads.json`, `rules.json` (`knowledge.exportPack` for the plan's brand + the project scope), `canvases/<canvasId>.json` (`workspace.exportCanvasJson` for each canvas of the project — find its params), `timelines/<sequenceId>.json` (each Studio timeline of the project, read through `studio.listSequences` + a new read command `studio.getTimeline { sequenceId }` that returns the stored document), `history.json` (the project's action log through the existing read command), `README.md` (what each file is, for an agent)); `plan.importProject { folder }` (change: reads a `project/2` folder into the OPEN project: plans with NEW ids (never overwriting), takes, marks, notes, brief, ref ads, canvases through `workspace.importCanvasJson`, rules through `knowledge.importPack` (as proposals); answers the counts and the warnings). Both are tracked runs.
- Modify: `src/plugins/studio/commands.ts` (`studio.getTimeline`, risk `read`).
- Tests: `tests/projectFolder.test.ts` (with a fake fs: export → import into an empty project gives the same plans, takes, marks and notes; nothing is written outside the chosen folder).
- Docs: chapter 19 (A project as a folder), chapter 05 (the export door), the production docs page; Decisions rows.

**Tests (titles):** `FR-PRJ-06: a project is written as a folder an agent can read and read back without loss`.

---

## Task 15: Measurements — grading frame rate, review speed report, the E1 experiment

**Requirements:**
- NFR-PERF-06 (OH): "colour-grade a playing clip at the screen's frame rate" — verification: "Grading is built and tested; its frame rate is not measured yet".
- PLAN.md Part 12, experiment 1: "Do the checks find the faults? Each check runs over takes whose fault is known … Per kind of fault: caught, missed, false alarms, 'cannot tell'."

**Files:**
- Create: `scripts/perf/grade-fps.mjs` — in the style of `scripts/perf/canvas-bench.mjs` (Node + CDP, its own ports, a throwaway Edge profile, never 5173): open the app in the bench build, put a graded clip in the Inspector, play it for 10 s, read frame times from the page (`requestVideoFrameCallback` presented frames + the HUD's frame graph), write `scripts/perf/out/grade-fps-<date>.json` with the median fps, the 5th-percentile fps and the screen's refresh rate; a `--assert` mode passes when the median ≥ 0.95 × the refresh rate. Run it three times and keep the files.
- Create: `tests/experiments/e1-checks.test.ts` — env-gated (`BCV_E1=1`, skipped otherwise, like the real-kit tests): takes N clips from `D:\Studio\Projects\elwk41` (READ-ONLY: copies go to a temp folder), seeds faults with the worker's `seedFault` kind (spawning `src-tauri/python/worker/broll_worker.py` directly with the venv's python), runs the four checks' decision functions over the worker's measurements of the clean and the seeded copies, and writes `docs/fyp/evidence/e1-results.json` (per check × fault kind: caught, missed, false alarms, cannot tell; the clip count; the date). Write it into the MAIN tree's `docs/fyp/evidence/` by absolute path (that folder is untracked on purpose; do not add it to git).
- Docs: `docs/architecture/16-shortcuts-tests-and-styling.md` (the grade bench and the experiment test), chapter 02 if it lists the perf scripts; Decisions rows.

**Tests (titles):** `E1: the checks are measured on seeded faults of real clips` (env-gated). No unit test for the bench script.

**Run:** `BCV_E1=1 npx vitest run tests/experiments/e1-checks.test.ts` once; report the numbers. Run `node scripts/perf/grade-fps.mjs` three times (if the bench build cannot start on this machine, report why).

---

## Wave 5: The controller's own work

- [ ] `CLAUDE.md` (an "After the harness increment 2" paragraph with the new invariants: sessions and roles at the agent door, one error shape, the project named on every change, every command declares a risk, the ledger only grows and an intent is written before a paid request leaves, a fact needs evidence to drive a check, picture checks' eyes are an agent's and the arithmetic is the app's, a maker does not check its own take, a text note never re-generates, a revision proves nothing outside its range moved), `CHANGELOG.md`, `docs/architecture/00-start-here.md`, `01-the-big-picture.md`, `18-glossary.md`, `docs/handbook/index.md`.
- [ ] Final gates: `npm run check`, `npm run build`, `cargo check && cargo clippy -- -D warnings && cargo test`, `selftest_kinds.py`, the click smoke `node scripts/perf/smoke.mjs`.
- [ ] The final whole-branch review (most capable model), one fix wave, a scoped re-review.
- [ ] Papers v1.2 (SRS, SDS, slides — v1.0 and v1.1 kept untouched; `docs/fyp/evidence/regen.py` re-run).
- [ ] Report to the owner with a click-list and the decisions only the owner can make.
