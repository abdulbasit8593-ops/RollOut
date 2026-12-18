---
name: bcv-plugin-production
description: Explains the production plugin of B-Roll Canvas — the plan of record of each ad (script, slots, parts, takes, marks) kept in the broll-production store, the versioned playbooks a plan pins, the Storyboard tab (one row per slot, the ad to scale, check chips, one player, the review keys of the plan.storyboard surface), the canvas drawn from a plan (one canvas per section, every card and arrow from the typed slots) and the chain of a take (the Inspector section From the plan), generation from the plan through the provider's transport with the spend gate, the checks on every arriving take, the first cut on a Studio timeline, notes an agent must answer and the project's brief, slot claims between agents, the repair loop for failed takes, faulty references, the brand account check, the resume of a paid request recovered after a restart, and the plan.* commands (plan.list, plan.get, plan.playbooks, plan.create, plan.archive, plan.importKit, plan.propose, plan.validate, plan.patch, plan.generate, plan.repair, plan.runChecks, plan.cut, plan.buildCanvas, plan.showTake, plan.takeChain, plan.addNote, plan.answerNote, plan.closeNote, plan.notes, plan.setBrief, plan.brief, plan.addRefAd, plan.refAds, plan.setRefAd, plan.claim, plan.release, plan.claims, plan.markReferenceFaulty, plan.clearReferenceFault, plan.takesFromReference); use when reading or starting a plan, making or repairing its takes, answering a person's notes, claiming slots, drawing a plan on the canvas, asking why a take looks the way it does, adding a playbook, or writing a new plan.* command.
---
<!-- AUTO-SYNCED from src/plugins/production/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Production

## Purpose

An ad is made of many small pieces: the script's lines, the pictures and clips that cover them, several attempts at each, and a person's yes or no on every attempt. The **production** plugin keeps all of that in ONE record per ad, the **plan of record**, so that a person, the Storyboard tab and an agent all read the same truth instead of three copies that drift apart.

What we want from it: every ad follows a written recipe (a **playbook**) that never changes under it, every attempt is stored with what made it, every list answer is complete or says what it left out, and nothing is ever deleted.

How we get it: the shapes live in the shared protocol file `src/kernel/protocol/harness.ts` (pure zod — see the architecture chapter `docs/architecture/19-the-harness.md`); this plugin stores them in its own database `broll-production` through ONE repository (`repo.ts`), and every change goes through a `plan.*` command. A plan keeps a frozen copy of its playbook, so a newer playbook version changes new plans only.

## Words first

- **Plan of record** — the one record of one ad: its script, references, slots, gates, trust switches and the frozen playbook (`Plan`, schema `plan/1`).
- **Playbook** — the recipe of one ad category, as a file with a version: its stages, its Storyboard groups, its kinds of slot and the parts each kind needs (`Playbook`, schema `playbook/1`).
- **Pinning** — a plan keeps the playbook version it started with: `plan.playbook = { id, version, frozen }`, where `frozen` is a full copy.
- **Slot** — one thing the ad needs at one place in the script: one b-roll, one avatar line, one sheet.
- **Part** — something made for a slot: a start frame, an end frame, a video, an avatar line take (`PART_KINDS`).
- **Take** — one attempt at a part, stored with what made it: prompt, model, settings, references used, cost and run (`Take`, store `takes`).
- **Mark** — a decision about a take: pick, approve, redo, reject, clear, note or answer, and who made it (`Mark`, store `marks`).
- **Reference** — a picture or clip used as an input, with a **role**: cast, product, place, style or master.
- **Gate** — a point where the work stops until a person says yes; the first one is the **script gate** (`gates.brief`), waiting until a person confirms the script.
- **Page** — a list answer that says how many exist, how many it returned and how to get the rest (`Page<T>`, `pageOf`).
- **Person-only** — a command only a person may run in the app: hidden from agents and refused for any source but the UI or the keyboard.
- **Storyboard** — the tab that shows one plan on one screen: a row per slot, the ad to scale, the checks and one player.
- **Part state** — where one part of one slot stands: nothing yet, in progress, to review, picked, approved or redo (the stage rules of chapter 19).
- **The ad to scale** — the strip at the top of the Storyboard: a lane per hook, one Body lane, a bar per timed slot as wide as its seconds.
- **Windowing** — mounting only the rows on screen (and a few around them), so a long plan costs the same as a short one.
- **Request** — what `plan.generate` sends the provider for ONE slot: its prompt, model, references or start frame, and how many takes (`count`) — one request, never one per take.
- **Disk copy** — a take's bytes written a second time as a file under `<appData>/production/takes/`, because the Python worker that checks a take reads files (the one documented second copy).
- **First cut** — the approved takes of the timed slots laid end to end, in script order, on a new Studio timeline.
- **Canvas drawn from a plan** (a *derived canvas*) — a canvas the plan builder writes whole from the plan: one per section, every card and arrow from the typed slots. It refuses cards and arrows added by hand (`DERIVED_CANVAS`); a person changes the plan and the app draws it again.
- **Kept media** — what an imported kit kept besides the plan's parts: its `asset` slots and every `extra` take (uploads, 4K copies, cleaned pictures). It is never drawn on a canvas; it stays in the Storyboard.
- **Chain of a take** — why a take looks the way it does: the slot it was made for, its prompt and model, the references and start frame it was built from, the rules in force, the checks that ran and did not run, and the decisions and notes about it.
- **Note** — a record that must be answered (`Note`, store `notes`): from the client (a person types it in), the person, a redo mark's words, an agent, or a check. It is `open` until someone answers it and `done` when a person closes it.
- **Brief** — one project's client brief as written and ONE box of instructions for the agent (`Brief`, store `briefs`, one per project).
- **Reference ad** — a finished ad to learn from, kept as a record: its path, name, shots, words and beats (`RefAd`, store `refAds`).
- **Claim** — an agent session's hold on slots: another agent's work on them is refused (`BUSY`) until the claim ends. In memory only, with a time to live.
- **Repair** — ONE new take of a failed take's part, with a changed prompt, model or references for that request only. An agent may repair a part twice; then the part waits for a person (the stored sign of it: `needsPerson`).
- **Request in doubt** — a paid request whose ending the app does not know (its intent is in `spend.unfinished`): an agent may not send that part of that slot again until a person resolves it in Activity.
- **Faulty reference** — a reference someone marked wrong (`faulty`); every take made from it, through the frames made from it, can be listed. A person's clear stamps the record; it is never removed.
- **Plan maker** — the one door for paid plan work in `generate.ts` (`basis`, `request`, `finish`, `registerPaid`): `plan.generate` and `plan.repair` both go through it.
- **Recovered request** — a paid plan request the app closed on before it ended; when a person asks the provider (`spend.resolve`) and the result comes back, it becomes takes of its slot.

## What it contributes

| Kind | What |
| --- | --- |
| Tab | `storyboard` "Storyboard" — project scope, order 12, icon `Storyboard` (a film strip). Its body is the Storyboard (below). |
| Inspector section | `plan-chain` "From the plan" — Details tab, order 2, on every card drawn from a plan (its data carries `planId`): the chain of a take, or the slot of a reference or a generator, and **Open in Storyboard** (`ui/ChainSection.tsx`) |
| Key surface | `plan.storyboard` — the Storyboard tab's default surface, undo history `plan`: ↓ ↑ slots, → ← takes, A approve, R redo with a note, P pick, G open on the canvas, `/` search, Esc closes a check. |
| Commands | `plan.list`, `plan.get`, `plan.playbooks`, `plan.create`, `plan.archive`, `plan.importKit`, `plan.importKitProject`, `plan.importKitsBatch`, `plan.approve`, `plan.pick`, `plan.redo`, `plan.clearMark`, `plan.setTrust`, `plan.requestGate`, `plan.passGate`, `plan.confirmScript`, `plan.stage`, `plan.briefing`, `plan.propose`, `plan.validate`, `plan.patch`, `plan.generate`, `plan.runChecks`, `plan.cut`, `plan.buildCanvas`, `plan.showTake`, `plan.takeChain`, `plan.addNote`, `plan.answerNote`, `plan.closeNote`, `plan.notes`, `plan.setBrief`, `plan.brief`, `plan.addRefAd`, `plan.refAds`, `plan.setRefAd`, `plan.claim`, `plan.release`, `plan.claims`, `plan.repair`, `plan.markReferenceFaulty`, `plan.clearReferenceFault`, `plan.takesFromReference` (table below) |
| Database | `broll-production` version 2 — stores `plans`, `takes`, `marks`, `notes`, `refAds` (keyPath `id`) and `briefs` (keyPath `projectId`); the upgrade from version 1 adds the last three and keeps every record; a factory reset wipes it |
| Events | `plan.changed { planId, what }` — `what` is `plan`, `takes`, `marks`, `gates` or `notes`; after every write. `plan.noteAdded { projectId, planId?, noteId }` (a new note: an agent's notice), `plan.noteChanged { projectId, planId?, noteId, state }`, `plan.briefChanged { projectId, what }` (`brief` or `refAds`) |
| Request resume | the handler of the request-key prefix `plan:` (`resume.ts`): a recovered request becomes takes |
| Playbooks | five, one per ad category (`playbooks/*.v1.json`): `broll-voiceover` "B-rolls over a voice-over", `avatar-broll` "AI avatar + b-rolls" (v1, and v2 which adds `projectCategories`; new plans pin v2), `animation` "Animation and song", `drama` "Cinematic story and drama", `revision` "Revision of a finished ad"; each may name `projectCategories` (the project categories it opens at the gate), plus the user's own files in `<appData>/playbooks/` (desktop only) |

| Command | Params | Who | What it does |
| --- | --- | --- | --- |
| `plan.list` | `includeArchived?` | agents too | the open project's plans, most recently changed first, as summaries; `hiddenArchived` says how many archived plans it left out |
| `plan.get` | `planId`, `include?`, `offset?`, `limit?` | agents too | one plan, whole; `include: ["takes", "marks"]` adds each as a page (default 100, at most 500) |
| `plan.playbooks` | — | agents too, also on the project gate | every playbook version, `latest` marking what `plan.create` pins by default |
| `plan.create` | `title`, `playbookId`, `version?`, `provider?`, `script: { source, text, sections? }` | agents too | a new plan pinned to the playbook, its script read into sections and lines — from the text's headings, or from structured `sections` (`{ id, label, kind, text }`, kept as given, one line per sentence) — the script gate waiting; returns `{ planId }` |
| `plan.archive` | `planId`, `archived` | a person only | hides (or shows again) a plan; nothing is deleted |
| `plan.importKit` | `path`, `readOnly?`, `buildCanvases?`, `populateDoc?`, `createSequence?` | agents too | imports a FlowPilot kit (`rollout-kit/1`) or legacy `project/1` folder into the open project (plan, takes linked in place, marks, notes, brief, reference ads, Brief document, and canvases); returns `{ planId, format, canvases, report }` |
| `plan.importKitProject` | `path`, `projectName?`, `readOnly?`, `buildCanvases?`, `populateDoc?`, `createSequence?`, `open?`, `ifExists?` | agents too, also on the project gate | creates a dedicated RollOut project for a single kit, imports all records and Brief document, builds `References & Cuts` plus per-section canvases, and optionally opens it |
| `plan.importKitsBatch` | `path`, `slugs?`, `includePractice?`, `buildCanvases?`, `populateDoc?`, `ifExists?` | agents too, also on the project gate | reads a FlowPilot `kits/` folder (`rollout_index.json` or subdirectory scan) and imports each selected kit as its own project; returns `{ total, imported, skipped, failed }` |
| `plan.approve` | `takeId`, `note?` | a person; an agent only under trust (then `by: "trust"`) | approves a take; an agent without trust gets `FORBIDDEN` |
| `plan.pick` | `takeId` | agents too | a pick mark, never an approval; under trust it also writes the approve mark |
| `plan.redo` | `takeId`, `note?` | agents too | sends a take back with a note; a person's note is ALSO stored as a `redo` note an agent must answer (`noteId` in the answer) |
| `plan.clearMark` | `planId`, `slotId`, `part` | agents too | a clear mark: the part goes back to its take-based state |
| `plan.setTrust` | `planId`, `stage`, `on` | a person only | the "trust this phase" switch of one stage |
| `plan.requestGate` | `planId`, `stage`, `note?` | agents too | the gate goes to waiting; a person passes it |
| `plan.passGate` | `planId`, `stage`, `force?` | a person only | passes a gate; lists blockers and needs `force` when any remain |
| `plan.confirmScript` | `planId` | a person only | confirms the script and passes the brief gate |
| `plan.stage` | `planId` | agents too | the current stage, every gate, blockers, trust and the part-state counts |
| `plan.briefing` | `planId?`, `stage?` | agents too | the agent's briefing (also the agent tool `briefing`) |
| `plan.propose` | `planId`, `slots`, `references?` | agents too | replaces the plan's slots (and references) with a whole proposal; checked first, stored only when valid; returns `{ ok, faults, stored, reopenedGate? }` — an agent's stored change after the plan gate puts that gate back to waiting, and an agent may not remove or rewrite a slot a person approved work on (`FORBIDDEN`) |
| `plan.validate` | `planId` | agents too | checks the stored slots and answers every fault; changes nothing |
| `plan.patch` | `planId`, `ops` | agents too | small edits (`setSlot`, `addSlot`, `removeSlot`, `moveSlot`, `setReference`, `removeReference`), checked like a proposal (the same person's-yes rules); one undo step |
| `plan.generate` | `planId`, `part`, `slotIds?`, `count?` | agents too, inside an approved amount (`risk: "spend"`) | makes takes of one part through the plan's provider: one request per slot, every take stored with what made it (and who asked), then checked; answers at once `{ runId, slots, slotIds, quote, warnings? }`; `BUSY` for a slot another agent claimed, `NOT_READY` for an agent on a part that waits for a person or whose last paid request is in doubt, `REJECTED` on another brand's account |
| `plan.repair` | `takeId`, `prompt?`, `model?`, `refIds?` | agents too (at most twice per part since a person's mark), a person without a limit; `risk: "spend"` | ONE new take of a failed take's part, the prompt / model / references changed for this request only; answers `{ runId, slotId, part, try, quote, warnings? }`; an agent's is refused while a paid request of the part is in doubt |
| `plan.runChecks` | `planId`, `takeIds?` | agents too | sends the takes that have a disk copy to the checks the playbook names (`check.run`); answers `{ queued, runIds, subjects, note? }` |
| `plan.cut` | `planId`, `name?` | agents too | the first cut on a new Studio timeline, after the videos gate; answers `{ sequenceId, clips, skipped }` |
| `plan.buildCanvas` | `planId`, `section?` | agents too | draws the plan on canvases, one per section with slots to draw (or only `section`); returns `{ canvases: [{ section, name, canvasId, nodes, edges, created, redrawn }], skipped }`; `BUSY` while a card on the canvas has a live run |
| `plan.showTake` | `takeId` | agents too (the Storyboard's G key) | draws the take's section again, opens that canvas and reveals the take's card; kept media and a take with no file are refused (`REJECTED`); returns `{ canvasId, nodeId }` |
| `plan.takeChain` | `takeId` | agents too | the chain of a take (below); `unavailable` says what could not be read |
| `plan.addNote` | `planId?`, `slotId?`, `takeId?`, `text`, `from?`, `kind?`, `range?` | agents too (`from: "agent"`); a person writes `person` or `client` | stores a note of the open project that must be answered; returns `{ noteId, from }` |
| `plan.answerNote` | `noteId`, `text` | agents too | adds an answer (who, when, an agent's session); the note becomes `answered`; a closed note is `REJECTED` |
| `plan.closeNote` | `noteId` | a person only | the note is `done` |
| `plan.notes` | `planId?`, `state?` (`open`, `answered`, `done`, `unanswered`), `offset?`, `limit?` | agents too | the open project's notes as a page, oldest first, with `unanswered` (the open ones in scope) |
| `plan.setBrief` | `clientBrief?`, `agentInstructions?` | a person only | the open project's brief; a field left out keeps its text |
| `plan.brief` | — | agents too | the open project's brief (empty when none was stored) |
| `plan.addRefAd` | `path`, `name?` | agents too | stores a reference ad as a record (the file is not read); returns `{ refAdId, name }` |
| `plan.refAds` | `offset?`, `limit?` | agents too | the open project's reference ads as a page |
| `plan.setRefAd` | `id`, `shots?`, `words?`, `beats?` | agents too | fills in a reference ad; a list given replaces the old one |
| `plan.claim` | `planId`, `slotIds`, `ttlSec?` (600) | agents only (with a session id) | claims slots for this session, all or nothing; returns `{ slotIds, until }` |
| `plan.release` | `planId`, `slotIds?` | agents (their own); a person (any) | ends claims; returns `{ released }` |
| `plan.claims` | `planId` | agents too | the live claims as a page, each `mine` or not |
| `plan.markReferenceFaulty` | `planId`, `refId`, `note` | agents too (it only flags) | marks a reference faulty and adds a `check` note per approved take made from it; returns `{ refId, already, takes, noteIds }` |
| `plan.clearReferenceFault` | `planId`, `refId` | a person only | takes the flag off: the record is stamped cleared and kept (the notes stay) |
| `plan.takesFromReference` | `planId`, `refId`, `offset?`, `limit?` | agents too | every take made from the reference, through the frames made from it, as a page in slot order with `via`, `depth`, state and `approved`; and `isFaulty` plus the reference's newest fault record (`faulty`, a cleared one included) |

Every command that names a plan or a take reaches only the OPEN project's (`planOf.ts`: `planOf`, `locateTake`); another project's answers `NOT_FOUND` "No plan … in this project.", as if it did not exist.

## How it works

### The plan store

`repo.ts` is the only code that touches `broll-production`. `createPlanRepo({ open, emit, warn })` gives `listPlans(projectId)`, `getPlan(id)`, `putPlan(plan)`, `updatePlan(planId, change)`, `takesOf(planId)`, `putTakes(takes)`, `marksOf(planId)` and `putMarks(marks)`.

```text
 command ──▶ repo ──▶ write lane (one write at a time, in call order)
                │          │ parse with the schema (refuse what does not parse)
                │          │ put into IndexedDB
                │          │ update the session cache
                │          └ emit plan.changed { planId, what }
                └──▶ reads: the session cache (one getAll per store, per session), deep copies
```

- The database opens on the first command, never in `activate` — a host without IndexedDB still activates, and a command then answers `NOT_AVAILABLE` "The plan store could not be opened." (the next call tries again).
- Each store is read once per session with `getAll` (the plugin database has no index queries) and kept in memory per plan.
- Every record is parsed with its schema when read: one that does not parse is reported in the Terminal and skipped — it stays in the store, never deleted. A write that does not parse is refused with `BAD_PARAMS`, so nothing unreadable is ever stored.
- `putPlan` sets `updatedAt` and bumps `rev` (never below the stored one). `updatePlan(planId, change)` reads, changes and writes inside the write lane, so two commands that change one plan at once never lose each other's change.

### Playbooks and pinning

`playbooks.ts` parses the bundled files once with `PlaybookSchema` and hands every playbook out deep-frozen. `latestPlaybook(id)` is the newest version, `findPlaybook(id, version)` one version, `registerPlaybook(p)` adds one at run time (refused: a file that is not whole — `playbookFaults` lists why — and an id + version that ships with the app). `playbookProjectCategories()` is the union of the shipped playbooks' `projectCategories`; `activate()` hands it to the project category seam (`src/projects/categorySource.ts`), so the project gate opens exactly the categories a playbook can make. `userPlaybooks()` reads `<appData>/playbooks/*.json` inside the desktop app; a bad file is reported and skipped.

`plan.create` copies the chosen playbook into `plan.playbook.frozen`. A later version of the same playbook is what NEW plans pin; an old plan keeps reading its own copy.

### Proposing and checking a plan

An agent proposes a plan as data. `plan.propose` and `plan.patch` build the next slots and references, `validate.ts` (`validatePlan`, pure) judges them against the script, the frozen playbook and the ACTIVE knowledge rules, and the plan is stored only when no BLOCKING fault is left. The answer is `{ ok, faults, stored }` and lists EVERY fault, so one round fixes a proposal.

| Fault | When | Blocks |
| --- | --- | --- |
| `UNKNOWN_SLOT_KIND` | the kind is not a slot kind of the pinned playbook | yes |
| `DUPLICATE_SLOT_ID` | two slots share an id | yes |
| `UNKNOWN_REFERENCE` | a slot names a reference the plan does not have | yes |
| `ROLE_NOT_ACCEPTED` | a slot's reference has a role its kind does not accept | yes |
| `ROLE_MISSING` | a required role is absent (the kind's, or an active `slot.requiresRole` rule's) | yes |
| `PRODUCT_WITHOUT_REFERENCE` | the product is on screen and no reference has the role product | yes |
| `CHANGE_WITHOUT_END_FRAME` | motion is `change` and there is no end frame prompt (or the kind makes no end frame) | yes |
| `PROMPT_TOO_LONG` | a prompt is over the playbook's or a rule's word limit | yes |
| `PROMPT_FORBIDDEN_WORD` | a prompt holds a word the playbook or a rule forbids (whole word, any case) | yes |
| `SCRIPT_MISMATCH` | the timed slots of a section do not rebuild its script word for word | yes |
| `SAME_IDEA_TWICE` | two neighbours have the same idea | no (warning) |
| `KNOWLEDGE_OFF` | the knowledge plugin is off: only the playbook was checked | no (warning) |

Before any check, a read-only import is refused (`REJECTED`, "This plan is a read-only import.") and so is a plan whose script no person has confirmed (`NOT_READY`, "Waiting for a person to confirm the script: …"). The check and the write run inside the repository's write lane. Every stored edit is one step of the in-memory undo history `plan` (`planHistory.ts`, 50 deep, owned by the Storyboard tab); `setActivePlan(planId)` says which plan Ctrl+Z means, else the last one edited. Only a person undoes or redoes a plan edit: `history.undo` / `history.redo` pass the dispatch's source to the provider, and from any source but `ui` / `keyboard` it answers `FORBIDDEN` ("Only a person can undo or redo a plan edit; an agent changes a plan with plan.patch.") and nothing moves — an undo writes the plan straight back, past the rules above.

### Reading a script

`script.ts` `parseScriptText(text, source)` turns the script text into sections and lines:

| In the text | Becomes |
| --- | --- |
| `Hook 1`, `Hook #2`, `H3`, `Hook:` (the next number) | a hook section `H1`, `H2`, … |
| `Body` or `B` | the body section `B` |
| `CTA` | the section `CTA` |
| no heading at all | one body section `B` |
| text before the first heading | the section `PRE` (kind `other`) — kept, never taken for spoken words |
| each sentence (a cut after `.`, `!` or `?` followed by a space) and each line of text | a line `<section>-L01`, `-L02`, … |

A heading may end with `:` or `.` and may carry the section's first words after the `:`. `firstLine` is the first non-empty line of the text. The person confirms the result at the script gate.

A STRUCTURED script (`plan.create`'s `script.sections`, which the replay demo plan sends from a kit's `project.json` sections and `plan/plan.json` words) skips the headings: `scriptFromSections(sections, source)` keeps each section as given (an imported kit's `P1` … `P12` stay `P1` … `P12`, so the slots' sections exist for the word-for-word check), cuts its words into one line per sentence, and the first spoken sentence is `firstLine`.

### Importing a finished kit

A **kit** is the folder of a finished ad in the project standard `project/1` (a `project.json`, a `media.json`, and optionally `plan/plan.json`, `plan/broll/plan_slots.json`, `review/marks.json`, `review/checks.json` and `brief/script.txt`). `plan.importKit { path }` reads it (`kit/readKit.ts`, plugin-fs, read only), maps it (`kit/importKit.ts`, pure) and stores the plan, its takes and its marks.

```text
 project.json + plan/ ─▶ script, references, slots ─┐
 media.json (EVERY record) ─▶ one take each ────────┼─▶ read-only plan
 review/marks.json (+ its "was" history) ─▶ marks ──┘   (every gate passed,
 review/checks.json ─▶ kept inside the take's `kit`      script confirmed)
```

- The playbook follows `category`: `avatar-broll` and `broll-only` have their own; anything else is read with `avatar-broll` and the report says so.
- A reference is every `@Name` of `plan.refs`; its role is guessed from the name (bottle / product / label / pack = product; sheet / owner / avatar / cast / dog / person / woman / man = cast; refshot / shot / scene / style = style; room / kitchen / place / location / set = place; master / start = master; else style).
- Slots: each avatar picture is a `sheet`, each avatar line a `line`, each b-roll slot a `broll`; a media `item` that no slot names becomes an `asset` slot (the report counts them in one warning).
- Every media record is a take. `clean`, `4k` and `upload` become part `extra` (the kit's own word stays in `settings.kitPart`); a record with no file, or marked missing, is a take with status `missing` and no handle; the kit's own record and its word check are kept as they were in `take.kit`.
- A mark key `<section>:<item>:<part>` becomes marks: first its `was` history (oldest first), then the current decision; an emptied decision after a history is a `clear`; an `answered` text is an `answer` mark. `page` and `user` are a person's, any other `by` is the kit's. A mark points at the take whose kit media id it names.
- The plan is `readOnly`, its script is `confirmedAt` the import time and every gate is `passed`: a finished kit's script is the delivered one.

### Importing FlowPilot kits (`rollout-kit/1`)

FlowPilot's exporter writes a lightweight `rollout_kit.json` (`rollout-kit/1`) inside each kit folder and a `rollout_index.json` (`rollout-index/1`) in the parent `kits/` folder. Media files are linked by verified disk path — nothing is copied.

- `plan.importKit` imports into the open project (defaults to `readOnly: false`, `buildCanvases: true`, `populateDoc: true` for `rollout-kit/1`, while keeping `readOnly: true`, `buildCanvases: false` for legacy `project/1`).
- `plan.importKitProject` (also reachable from the Project Gate's **Import FlowPilot kit…** button) creates a dedicated RollOut project for the kit (picking the matching category such as `Ai UGC`, `VSL`, `2d Animation`, or `Ai Singing`), stores the plan, takes, marks, notes (client revisions and prompt/final-edit notes), brief, reference ads (from SceneScope packages), calls `docs.importKitDoc` to populate the Brief tab's **Kit brief** sub-tab (plus native Text editor / Structure groups and marks), writes an editable `<title> · References & Cuts` overview canvas plus one derived canvas per script section, and opens the project when `open !== false`.
- `plan.importKitsBatch` scans a `kits/` folder (via `rollout_index.json` or subdirectories), skips practice/test kits unless requested (`includePractice: true` or explicit `slugs`), skips existing matching projects by default (`ifExists: "skip"`), and imports each selected kit into its own project without aborting the batch on a single failure.

### Generation from the plan

`plan.generate { planId, part, slotIds?, count? }` (`generate.ts`) makes the takes of ONE part for the plan's slots. It goes through the same door as the canvas generators: `transportFor(plan.provider)` of the generation kit — the placeholder painter while the engine is in placeholder mode, else the plan's provider (the replay provider for a demo), by default the active one.

```text
plan.generate { planId, part: "video" }
  1. the price, before anything (the spend gate): per slot quoteFor(provider, model, { count, seconds, kind }),
     summed, naming the plan; a simulated provider's quote says simulated; the placeholder engine quotes 0
     → no approval that covers it: NEEDS_APPROVAL for an agent, the "Approve spending" popup for a person.
     The price PINS what it prepared — the slots, the counts, the transport and the engine mode, read at one
     moment — and the handler sends exactly that batch
  2. the refusals, which the price asks first too (so a refusal never reads as a money question):
     another project's plan → NOT_FOUND · read-only → REJECTED · unknown provider → NOT_FOUND · canMake
     (stages.ts) → NOT_READY ("Waiting for a person to confirm the script …", the plan gate, "No video from
     a frame a person has not approved (slot B-004).") · a slot already being made → BUSY
  3. the handler, in ONE synchronous block: the live slots read again (a second dispatch for the same slots
     → BUSY, its hold released) and these marked live; ONE run "Make <n> <part>s · <plan>" (lane gen,
     "Generating"); answer { runId, … }
  4. per slot ONE request, a job in the kit's queue (shared with the canvas): the slot's prompt for the part,
     its model (the slot's, else the playbook's, else the provider's default), the playbook's aspect, a clip's
     length (the slot's seconds rounded UP to the model's lengths), count takes, the request key
     plan:<planId>:<slotId>:<part>:<runId>:<n> (a retry is a new request), extras { replay: { item: slotId,
     part } }; a video starts from the slot's APPROVED start frame (and end frame) and sends no ingredients —
     the canvas generator's rule — a picture takes the slot's references
  5. each item → a take: the bytes stored ONCE (a picture through storePicture under take:<takeId>, a clip
     through storeGeneratedVideo with its proven poster in settings.posterKey), a disk copy for the workers
     (desktop app only), and what made it; a refused item is a failed take with the provider's words, and a
     request that failed as a whole leaves a failed take for every take it asked for (its error in
     settings.error) — the Storyboard shows a "failed" box
  6. the run ends: the new takes go to the checks with the run's OWN plan (sendTakesToChecks, the body of
     plan.runChecks — whatever project is open by then); nothing made at all = the run fails
```

Without `slotIds` it makes the slots that need the part — none made yet (a failed take is none), or sent back — and that may be made now (an agent's call leaves out a slot another agent claimed and a part that waits for a person); with `slotIds` every named slot must pass the rules, or nothing is made. The price also asks the claims (`claims.ts`: another session's claim → `BUSY`) and the brand's account (`accounts.ts`), so those refusals come before anything is held; the quote's unit is the model's own (`credits` or `usd`), and the requests name the plan (`planId`), so the ledger's intent line carries it. A take records `madeBy { source, session? }` (who asked), `prompt`, `model`, `settings` (`aspect`, `seconds` for a clip, `count`, `provider`, `posterKey`, `engine: "placeholder"` on the placeholder engine, `error` on a failed take), `refsUsed` (the reference ids sent, or the start / end frame takes a clip was made from), `cost` (its share of the request's quote, `simulated`), `runId`, `requestKey`, `provider` (`{ id, mediaId }`), `source` (`replay` for a simulated provider, else `provider`), `width`, `height` and a clip's `durationSec`. Takes are numbered per slot and part, oldest first.

### Notes and the brief

`notes.ts`. A note is a record that must be answered. A person writes one (`plan.addNote`, from the person or from the client); a person who sends a take back with words (`plan.redo { note }`) also leaves a `redo` note; an agent writes its own (`from: "agent"`); a faulty reference leaves `check` notes. `noteRecord` is the one note maker. A note stays `open` until someone answers it (`plan.answerNote` → `answered`, the answer keeps who wrote it and an agent's session) and is `done` when a person closes it. `plan.notes { state: "unanswered" }` is the list an agent still owes; every answer carries `unanswered`. The brief (`plan.setBrief`, a person's) is one record per project — the client's brief and one box of instructions for the agent; `plan.brief` reads it. A reference ad (`plan.addRefAd`, `plan.setRefAd`, `plan.refAds`) is a finished ad to learn from, kept as a record; nothing reads or copies its file here.

### Claims

`claims.ts`. `plan.claim { planId, slotIds, ttlSec = 600 }` holds slots for the calling agent SESSION, in memory, all or nothing, at most an hour (claiming again extends it; `plan.release` ends it sooner). `checkClaims(planId, slotIds, caller)` is the one refusal — `BUSY` "Claimed by another agent until <time>." — asked by `plan.generate` and `plan.repair` in their price step and again in the handler's synchronous block, and by `plan.propose` / `plan.patch` for the slots they change. A person and the app itself are never blocked. An agent call with no session id is no person: it cannot claim (`BAD_PARAMS`), and every claim refuses it. `plan.claims` lists the live claims with `mine`.

### The repair loop

`repair.ts`. `plan.repair { takeId, prompt?, model?, refIds? }` registers through the plan maker, so it is priced, pinned, claim-checked, account-checked and live-checked exactly like `plan.generate`, and makes ONE request (count 1). Refusals, in order: the take's plan and the stage rules; no check's newest standing verdict of the take is FAIL (`NOT_READY` "Only a failed take is repaired."; `standingVerdicts` reads `check.verdicts`); the part has an approved take (`REJECTED` "This part already passed."); another agent's claim (`BUSY`); for an agent, the part waits for a person (`waitsForPerson` in `stages.ts`: its repairs since the last person mark reached the playbook part's `repairs`, default 2, or the stored flag stands) — `NOT_READY` "Two repairs are used; the slot waits for a person." — or a paid request of the part is in doubt (`slotsInDoubt` in `requestKeys.ts`, read through `spend.unfinished`) — `NOT_READY` "Slot <id> has a paid request whose ending is not known; a person must resolve it in Activity first.". The same two rules make an agent's `plan.generate` leave (or refuse) that part. The price only reads. A person repairs without a limit. The prompt, model and references change for this request only — the slot is never edited — and the take records `repair: { of, try }`.

The stored flag `needsPerson: [{ part, at }]` is for the person to see. `armNeedsPerson` keeps it in step in the background: when the agent's repair that reached the limit ends failed — its request made no file (the run's `stored` hook) or a check answers FAIL on it (`check.verdict`) — `flagIfRepairsUsed` writes it; when a person's mark on the part lands, it is cleared.

### Faulty references

`faulty.ts`. `plan.markReferenceFaulty` stores `faulty { note, at, by }` on the reference and adds a `check` note "made from a faulty reference: <note>" for every approved take made from it; marking again adds nothing (`already: true`). `takesMadeFrom(takes, refId)` (pure) walks `refsUsed` to any depth: the takes that name the reference, then the takes that name one of those. `plan.takesFromReference` answers them in slot order. Only a person clears the flag: the record is stamped `clearedAt` / `clearedBy` and kept, never removed; the reference is faulty while its newest record is not cleared (`isFaultyRef`), and marking it again keeps the cleared records in `faulty.earlier`. `needsPerson` and `faulty` are app flags: a proposal, a patch and an undo keep them (`carryAppFlags` in `planOps.ts`).

### Brand accounts

`accounts.ts`. `accountGuard(ctx, plan, provider)` runs in the price step of every paid plan command when the plan names a `brand`: the brand's accounts for the plan's provider (`knowledge.accountsFor`) must include the provider's `account()`; when it lists none for this provider, the account must not belong to another brand (`knowledge.brandOfAccount`). A refusal is `REJECTED` "This job is for <brand>, but the provider is signed in as <account>, which belongs to <other brand | no brand>." — before anything is held. A provider that cannot say its account, or the knowledge plugin off, passes with a warning in the answer's `warnings`. The placeholder engine is not checked (nothing is sent).

### A recovered request

`resume.ts`. `armPlanResume` registers the handler of the request-key prefix `plan:` (`registerRequestResume`). When a person asks the provider about an unfinished plan request (`spend.resolve`) and its result comes back, the handler writes takes of the slot and part the key names through the take writer `takeOf`: numbered after the part's takes so far, with the model, prompt, size and cost of the stored request and its intent line, and the references found again from the request's handles; a refused item is a failed take. A request whose arrived takes are already stored is not placed twice; the new takes go to the checks. A recovered take carries no `madeBy` or `repair` (the ledger keeps neither).

### Rule counts

`ruleCounts.ts` reports the lesson loop's counts through `knowledge.noteFired` (which counts each `ref` once): after `plan.propose` / `plan.patch` checked a plan, every fault that names a rule FIRED (ref `<plan>:<fault code>:<slot>`); a FAIL `check.verdict` BROKE every active rule in the plan's scope bound to that check (binding `check`, `blanks.check` = the check id) when that FAIL is what stands for the take (ref `<take>:<check>`). `plan.validate` counts nothing.

### Checks on arrival

`checksBridge.ts`: `subjectsFor(plan, takes, marks)` (pure) makes a check subject of every take that arrived with a disk copy: the path, and what the plan expects — the seconds asked for, the playbook's aspect (and size), the approved start frame's disk copy for a video or line take, the line's words for a line take, the slot kind's `silent`. `plan.runChecks { planId, takeIds? }` sends each part's takes with the checks the playbook names for that part (a b-roll video: `startFrame`, `mediaShape`, `noSpeech`; a part that names none is not sent), one `check.run` per list of checks; the verdicts arrive as `check.verdict` events and the Storyboard's chips read them. Its body is `sendTakesToChecks(ctx, repo, plan, takeIds, dispatch)`: the command reaches the plan in the open project first, and a `plan.generate` run calls it with its own plan when it ends, so the takes it made are checked even after the person switched projects. A take with no disk copy (outside the desktop app) is not checked, and the answer's note says so. With the verify plugin off, the answer is `queued: 0` and a note.

### The first cut

`cut.ts`: `cutList(plan, takes, marks)` (pure) lists the clips — the timed slots in script order (the hook sections first, then the body, the CTA and the rest; inside a section by `order`), for each the approved take of the slot kind's LAST part (a b-roll's video; the latest decision-mark must be an approval), as long as the slot's `seconds` but never longer than the take itself, with the take's poster. A slot without one is skipped, and `plan.cut` names it. `plan.cut { planId, name? }` refuses (`NOT_READY`) until a person passed the `videos` gate, then hands the clips to the Studio (`studio.createSequenceFromMedia`, `open: true`): a new timeline `<plan title> · first cut` opens on the Studio tab.

### The Storyboard

The Storyboard tab (`ui/StoryboardView.tsx`) shows the open project's **current plan** on one screen. The plan is chosen in the head; the app remembers the choice per project (`localStorage` key `bcv:storyboard:<projectId>`). A project with no plan shows two big actions: **Import a finished kit** and **Start a new plan**.

```text
 [plan ▾] Test ad · AI avatar + b-rolls v1                         [New plan…] [Import kit…]
 Brief ✓ ─ Plan ✓ ─ Cast & product ✓ ─ Start frames ● 14 to review ─ Videos ○      trust: off
 Spend 212 of 400 approved [Approve spend…]                        [Request gate] [Pass gate]
 Script: brief.txt — "…"  [This is the script]                     (only while the script gate waits)
 THE AD, TO SCALE   0s      5s      10s
 Hook 1  ▓▓▓▓░░▓▓▓
 Body    ▓▓▓▓▓▓░░░▓▓▓▓▓▓▓▓░░▓▓▓▓
 All 212 · To review 14 · Redo 3 · Approved 188 · In progress 7 · Check flags 5     [ / search ]
 B-041  0:12.4 – 0:14.9  "…the lamp warms the whole room…"       ●  │ PLAYER: the selected take,
 WHAT WE WANT │ BUILT FROM   │ TAKES                │ CHECKS          │ its prompt, model, settings,
 …            │ 1. Desk lamp │ Frame [t1][t2 ✓]     │ – startFrame    │ references used and cost
              │ 2. Host      │ Video [t1 redo][t2]  │ ✓ mediaShape    │
```

| Part of the tab | What it shows | File |
| --- | --- | --- |
| The head | the plan picker and its playbook; the stages (passed ✓, current ●, asked for ◐, to come ○ — the current one counts its parts waiting for a person); "trust" for the current stage; the spend (`spend.list`: used of approved) and **Approve spend…**; **Request gate** and **Pass gate**; the script line while the script gate waits | `PlanHeader.tsx` |
| The ad to scale | a lane per hook section and one Body lane (body, CTA and other sections); inside a lane a track per timed slot kind (avatar lines, b-rolls), so a b-roll never hides the line under it; a bar per timed slot, as wide as its seconds, coloured by its state; a click on a bar selects its slot | `AdStrip.tsx`, `stripOf` |
| The filter bar | All · To review · Redo · Approved · In progress · Check flags, each with its count over the rows the search matches; the search (every typed word must appear in the slot's id, words, idea, why, section, prompts or references) | `FilterBar.tsx`, `countsOf` |
| The rows | one per slot, in script order (the script's sections, then the slot's `order`), grouped by the playbook's groups | `SlotRow.tsx`, `rowsOf` |
| The player | ONE MediaView for the selected take, and what made it | `Player.tsx` |

**A row** has a fixed height that its slot kind decides: 196 px for a timed kind (a b-roll, an avatar line), 150 px for an untimed one (a sheet, a kept file). Its four columns: *what we want* (the idea, the why, the motion, the seconds, "product on screen"), *built from* (the references with their roles — four, then "+N more"), *takes* (one line per part, each take a 72 px thumbnail; four per line, ‹ › page the rest, and the line's window follows the selected take) and *checks*. Parts the slot kind does not name — an imported kit's 4K copies, cleaned pictures and uploads, part `extra` — get a line too, but never decide the slot's state.

**A take's picture.** An image take shows its stored bytes, a video take its stored poster. A take that is a file on disk (every take of an imported kit) has no stored picture yet: while it is on screen its thumbnail asks the media scheduler, at background priority, for ONE picture of that file (the first frame of a video). It is made once per file, shared by every plan that names the file, kept in the app's own store (never in the kit folder), and never made while you drag or play. Until it arrives, or if the file cannot be read, the thumbnail shows its colour.

**A take's badge**: ✓ approved by a person, ✓T approved by trust, pick, redo (the note is in the tooltip), ✗ rejected; "kit …" marks a decision an imported kit made. A take whose file is missing is a gray box that says "missing". A thumbnail draws through the card media layer (CardPicture, its own owner `storyboard:<takeId>:<useId>`): an image take's stored bytes, a video take's stored poster (`settings.posterKey`, when its maker kept one); a take that is only a file on disk (every take of an imported kit) gets its picture from the `filePicture` job — made once per file, in the background, only while it is on screen, and stored in the app's blob store (never next to the file or in the kit folder) — and shows its colour box until then or when the file is missing; the player plays the file itself.

**The states** (the stage rules of chapter 19). A part is *nothing yet* (no take arrived), *in progress* (a live run names the slot), *to review* (takes, no decision), *picked* (a pick, no approval), *approved* or *redo* (the latest decision is redo or reject); the latest decision wins and a clear goes back to the takes. A slot has one state: any part redo → redo; else any part in progress → in progress; else the first part (in playbook order) not approved; else approved. "To review" counts the picked slots too: a pick still waits for a person. "In progress" is a slot with live work in `liveSlots.ts` (`markLive` / `clearLive`): `plan.generate` marks its slots when it starts and clears each one when its request ends (made, failed or cancelled).

**The checks** of a row are the selected take's (else the newest take that arrived, of each part): ✓ PASS, ✗ FAIL, ? UNSURE, – NOT CHECKED. A check the playbook names for the part with no verdict on an arrived take reads "–" — never passed. Only the take's OWN verdicts count: a verdict names the file it checked (`subjectPath`) and what it judged against (`subjectExpect`), and one on another file than the take's disk copy, or judged against other expectations than `subjectsFor` builds for the take today, is never shown for it — nor in the check popover or the take's chain (`verdicts.ts`, `expectsOf` + `verdictOfTake`; it stays stored; a verdict stored before `subjectPath` existed is read as before, one with a path but no `subjectExpect` by its path). A click opens the verdict: its summary, its evidence (values, and a picture on disk read through the media layer) and what it did not look at. A slot is flagged when the take that matters (the approved take of a part, else its newest) has a FAIL or UNSURE. With the verify plugin off, the column says "checks: the verify plugin is off".

**Groups**: a group header folds or opens its rows. A group of kept media only (every part of its slot kinds is `extra` — "Other media") starts folded when it holds more than 50 slots.

**The keys** are the `plan.storyboard` surface (`surface.ts`) — the Storyboard tab's default surface, with the `plan` undo history:

| Key | Does | Command |
| --- | --- | --- |
| ↓ / ↑ (repeat) | the next / previous slot of the rows shown; it opens on its take that waits for a person | — (view) |
| → / ← (repeat) | the next / previous take of the selected slot, part by part | — (view) |
| A | approve the selected take | `plan.approve` |
| R | send it back with a note (a dialog asks for the note first) | `plan.redo` |
| P | pick it | `plan.pick` |
| G | open it on the canvas | `plan.showTake` |
| / | focus the search | — |
| Esc | close the open check | — |

A key with no selected take, or whose command is not registered yet, answers nothing (the key walks on, as the router's rule says). A key's command goes out as the keyboard (source `keyboard`); the player's buttons send the same commands as the UI (`run`, source `ui`), and a refusal of either is a toast. A button whose command is not registered is disabled and says why; approving, redoing and picking are disabled on a read-only plan.

**Reading and reloading.** The Storyboard reads only through commands an agent also uses: `plan.list`, `plan.get` with its takes and marks (pages of 500 until `next` is null), `check.verdicts` (pages) and `spend.list`. The plan list reads again when the plan feed moves (`plan.changed`, a project switch); the open plan reads again on its own `plan.changed`, its verdicts on `check.verdict`, the spend on `spend.changed` — a burst becomes one read 250 ms later, and nothing is read while the tab is hidden (it reads once when it shows again).

**Windowing** (`windowing.ts`). Every row has a known height, so the top of each row is the sum of the heights before it (a *prefix sum*); two binary searches find the rows the viewport touches, and only those mount, with four more on each side. A 400-slot plan mounts at most 14 rows, and a row draws at most 120 elements: `rowElementEstimate` counts what `SlotRow` draws from the same caps (`ROW_TEMPLATE`), and take numbers and badges are CSS (`attr()`), not elements. The view re-renders when the rows on screen change, never per scroll frame.

**G — open on the canvas.** The G key (and an agent's `plan.showTake`) opens the selected take on the canvas drawn from its section (below).

**The dialogs.** *Start a new plan*: the title, the playbook (`plan.playbooks`, newest versions), the provider (empty = the playbook's), where the script came from and its text — or **Use the Documents script** when the Documents commands exist — then `plan.create`. *Import a finished kit*: a folder (typed, or chosen with the desktop app's folder picker), then `plan.importKit` and its report. Either way the new plan becomes the current one.

### The canvas drawn from the plan

`plan.buildCanvas { planId, section? }` draws the plan on canvases — one canvas per section that has slots to draw, named `<plan title> · <section label> (plan)` — so a person and an agent see every slot's inputs and takes wired together, and nobody connects a port by hand (FR-CMP-02). Two files do it: `canvas/build.ts` is pure (the plan, its takes and marks in; one section's cards and arrows out), `canvas/write.ts` saves the result through the controller's builder door `upsertDerivedCanvas`.

```text
 one row per slot (in slot order); a row is max(380, 220 × references) high; rows 80 apart

 x = 0          360                 900     1100    1300              900 + 200 × max(frames, 2) + 160      + 540     + 200
 ┌─────────┐    ┌───────────────┐   ┌────┐  ┌────┐                    ┌───────────────┐                     ┌────┐    ┌────┐
 │ @Bottle │──▶ │ image gen     │   │ f1 │  │ f2 │──────────────────▶ │ video gen     │                     │ v1 │    │ v2 │
 │ product │ref │ (start frame) │   └────┘  └────┘ approved frame →   │ (frameFirst)  │                     └────┘    └────┘
 └─────────┘    └───────────────┘     frame takes      frameFirst     └───────────────┘                     video takes
 ┌─────────┐
 │ @Room   │──▶ (the same image gen's ref port)
 └─────────┘ 220 below
```

- **The cards.** References and takes are media cards (`asset`); the generators are the active provider's image and video generator types with the slot's prompt, its model (else the playbook's, else the catalog's default) and the playbook's aspect. A sheet slot has references → image generator → image takes; a b-roll has references → image generator → start frames, then the video generator and its videos; an avatar line has no image generator — its references, the video generator and its takes. Every card's data carries `planId`, `slotId` and, as it applies, `refId` + `role`, `takeId` + `part`, or `part` (a generator).
- **The arrows** come from the typed slots only: every reference → the image generator's `ref` port; the slot's APPROVED start frame (else the pick still standing — not cleared, not sent back) → the video generator's `frameFirst`; an avatar line's `master` reference (else its `cast` one) → `frameFirst`. An arrow only ends on a port the generator's manifest declares, and it is not deletable (the canvas refuses a structure change anyway).
- **Ids are deterministic**: `pc-<slot>-ref-<ref>`, `pc-<slot>-gen-image`, `pc-<slot>-gen-video`, `pc-<slot>-take-<take>`, arrows `pe-<source>-<target>-<handle>`; a character outside `[A-Za-z0-9_-]` becomes `_`. The same plan always gives the same graph.
- **What is never drawn**: kept media (a slot kind whose every part is `extra` — an imported kit's `asset` slots — and every `extra` take) and a take with no file. `plan.buildCanvas` lists such a section in `skipped`; asked for it alone it answers `REJECTED`.
- **A file not read yet** (a take or a reference that is a file on disk with no stored picture) is born `needsProbe`, like a dropped file: when the canvas opens, the app's probe reads it, stores its poster and writes its size. The card's name ends with the file's own name, because the probe reads the media kind from the name's extension.
- **A redraw** (every build after the first) keeps what the canvas learned: a card the person MOVED keeps its place (each card records where the layout put it, `planAt`; a card elsewhere was moved), the others follow the layout; a person's rename stays (the builder records its own name in `planName`); what the canvas learned about the SAME file (the probe's poster, size and colour, an unreadable file's outcome) and every key the builder does not own (a grade, a trim, tags) survive. The plan's own keys always win. A drawing identical to the canvas's is not written again, so the open canvas keeps its undo history; a written redraw of the open canvas clears it.
- **Where the canvas is.** `plan.canvases[section]` records each canvas's id; when that record is missing or stale, the canvas whose `derivedFrom` names the plan and section is found instead. A section drawn before whose slots are gone is drawn again, empty — a canvas never shows a stale plan.
- **Never while a card works.** A canvas with a live run on one of its cards (the run registry) is not redrawn: `BUSY`, nothing written. `plan.showTake` then still opens the canvas when the take's card is already on it.
- **One build at a time**, so two quick calls never make two canvases for one section.

`plan.showTake { takeId }` draws the take's section again, switches to that canvas (`workspace.switchCanvas`) and reveals the card (`view.revealNode`); it refuses kept media with "This take is kept media, not part of the plan's drawing; it stays in the Storyboard." and a take with no file.

### The chain of a take

`plan.takeChain { takeId }` answers why one take looks the way it does (FR-CMP-04), computed by `chain.ts` (pure) from the plan, its takes and marks, the take's verdicts (`check.verdicts`), the checks the verify plugin knows (`check.list`) and the active rules in scope (`knowledge.rulesFor`, asked with the plan's project, brand, category and provider, the take's model and the stage that makes its part):

| Part of the answer | What it holds |
| --- | --- |
| `slot`, `part` | the slot's id, words, idea, why and kind; the part the take is |
| `take` | its number, prompt, model, settings, cost, run and source |
| `references` | the slot's references with the role they play there, `used` when the take's record names them; a reference the take used that the slot no longer lists comes after them |
| `startFrame` | the frame take the take's record names (`refsUsed`), else — for a part made after a start frame — the slot's approved frame, else its standing pick; `approved` says whether a person (or trust) approved it |
| `rulesInForce` | the active rules that bear on this part: one whose blanks name other parts, another slot kind, or guidance for another stage is left out |
| `checksRan` | the latest verdict of each check that really ran on the take's own file (PASS, FAIL, UNSURE); a verdict on another file filed under the take is ignored |
| `checksNotRun` | each check the playbook names for the part with no verdict, and each NOT_CHECKED one, with why: the take has no file, the verify plugin is off, no such check is installed, it has not run yet, or the NOT_CHECKED summary |
| `notes` | every decision about the take (and the part's clears), oldest first |
| `unavailable` | what could not be read (the knowledge or verify plugin is off); empty = complete |

The Inspector's **From the plan** section (`ui/ChainSection.tsx`) shows it for a take's card, the slot for a reference's or a generator's card (`plan.get`), and **Open in Storyboard** — the Storyboard opens on that slot and take (`revealInStoryboard`, after the Storyboard has read the open project's plans). It reads through the same commands an agent uses and reads again when the plan changes.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| One canvas per section of the plan, every card and arrow from the typed slots; ids are deterministic | An agent never connects ports by hand (FR-CMP-02), and the same plan always gives the same graph | One huge canvas per plan; an agent wiring cards itself |
| A card for each reference in each slot that uses it (a row per slot) | A row reads left to right — inputs, generator, takes — and its arrows never cross other rows | One shared card per reference with arrows fanning across the canvas |
| A redraw keeps the cards a person MOVED (`planAt`), a person's rename (`planName`), and what the canvas learned about the same file | Each redraw replaces the whole drawing; a person's arrangement and a probe's poster must not be lost to it, while cards nobody touched stay tidy | Keeping every old position (new columns would collide with stale ones); re-reading every file on every redraw |
| A drawing identical to the canvas's is not written | A repeated G or build must not churn saves or clear the open canvas's undo history | Writing on every call |
| A canvas with a live run on one of its cards is never redrawn (`BUSY`); `plan.showTake` still opens it when the take's card is there | A run's settle must land on the card it started on; a busy canvas must not block looking at a take | Redrawing under a run; refusing to show any take of a busy canvas |
| Kept media (an imported kit's `asset` slots, `extra` takes) is never drawn | It is not part of any slot's chain; an imported kit holds hundreds of uploads and copies | Drawing every take |
| The chain's rules, verdicts and checks come through `knowledge.rulesFor`, `check.verdicts` and `check.list`; a missing plugin is named in `unavailable` | The harness plugins never import each other; a partial answer says what it left out | Importing the other plugins; an empty list that looks complete |
| The plugin id is `production` and its namespace is `plan` | The commands read as what they act on (`plan.get`); the database must be `broll-production` because the host only lets a plugin open `broll-<pluginId>…` | A `production.*` namespace |
| A plan pins its playbook by keeping a whole frozen copy | An old plan reads the same after a new version arrives, or after the file is gone | Storing only the id and version and looking the file up |
| A playbook version never changes once it exists: a bundled id + version cannot be registered again; a user file may replace a user file of the same version | The pinning promise needs fixed versions; reading the user's folder again must work | Overwriting any version |
| Every playbook handed out is deep-frozen | A caller that changed one would change every plan created after it | Plain shared objects |
| The repo reads each store once per session and answers from memory as deep copies | No index queries exist; a caller may change what it got without touching the cache | A `getAll` per call |
| The repo owns the store for the session: every write goes through it | Its cache is the truth until the next session | Two writers over one store |
| Writes run in one lane, and read-modify-write is `updatePlan` | Agents dispatch commands in parallel; no change may be lost | Optimistic conflict errors; unserialized writes |
| `putPlan` bumps `rev` from the stored one when that is higher | `rev` never goes backwards, even for a stale copy | Trusting the caller's `rev` |
| An unreadable record is reported and skipped, never deleted; an unreadable write is refused | Never delete user data; never store what cannot be read back | Dropping bad records; storing anything |
| The database opens on the first command; a failed open answers `NOT_AVAILABLE` and is tried again next time | Activation must work without IndexedDB (the core-plugin test host has none) | Opening in `activate` |
| `plan.list` answers every plan and says how many archived ones it hid (`hiddenArchived`) | A list answer is complete or says what it left out | A silent filter |
| `plan.get` pages takes and marks with `offset` / `limit` (100 by default, 500 at most) | A big ad has hundreds of takes; the page says how to get the rest | Always answering everything |
| `plan.archive` is person-only: `agentVisible: false` plus `personOnly(cctx.source, …)`, which passes only `ui` and `keyboard` | Hiding an ad is a person's decision; the guard also stops a plugin or a recipe | Hiding it from agents alone |
| The script gate is `gates.brief`, waiting from `plan.create` on | A person confirms the script before anything is planned or made | Trusting an agent's paste |
| The script reader is a small fixed rule, and text before the first heading goes into a `PRE` section of kind `other` | A person confirms the result; no words are lost or mistaken for spoken lines | A clever parser that guesses |
| The Storyboard reads only through commands (`plan.list`, `plan.get` paged, `check.verdicts` paged, `spend.list`) as the UI, and reads again on `plan.changed`, `check.verdict` and `spend.changed` — a burst coalesced into one read, nothing while the tab is hidden | The tab uses the same door as an agent; a check run's hundreds of verdicts make one read, not hundreds; activation reads nothing | Reading the repo from the component; a read per event |
| The Storyboard's rows are windowed in house over the prefix sums of fixed row heights (`windowing.ts`, overscan 4) | The slot kind fixes each row's height, so the rows on screen are two binary searches away; 400 slots mount at most 14 rows | A list library (a new dependency for one list); mounting every row |
| ONE player: the selected take plays in one MediaView; take thumbnails are stills | One decoder (I17); a hover clip on every 72 px thumbnail would cost a decoder and elements in every row | A hover video per thumbnail |
| The strip has a lane per hook and one Body lane; inside a lane a track per timed slot kind; each track is ONE element whose background is a gradient with a stop per bar | Hooks are alternative openings over one shared body; a b-roll over an avatar line must not hide it; 400 bars as 400 elements would break the page's element budget | One element per bar; one lane for the whole ad |
| A timed slot with no `start` follows the previous slot of its lane and track; with no `seconds` it lasts 2 s | A plan may not be timed yet; a visible guess beats an empty strip | Leaving untimed slots out |
| A row's element count is `rowElementEstimate`, computed from the same caps `SlotRow` renders with (`ROW_TEMPLATE`: four references, four parts, four takes per part, six chips); take numbers and badges are CSS (`attr()`) | NFR-PERF-03 is a test, not a hope: a mounted row stays under 120 elements | Measuring in a browser only; an element per badge |
| A check the playbook names with no verdict on an arrived take shows "–" NOT CHECKED | A check that never ran must never read as passed | Hiding it; counting it as passed |
| The chips, the flags and the take's chain read only the take's own verdicts: one whose `subjectPath` is not the take's disk copy is ignored | `check.run` takes any subject; a check of another file filed under the take's id must never replace the take's own verdict | Trusting the take id alone |
| The chips, the flags and the take's chain read only verdicts judged against what the plan expects of the take today: one whose `subjectExpect` differs from `subjectsFor`'s (any defined field) is ignored, and stays stored | An agent can hand `check.run` the take's OWN path with a forged aspect, length or words; a newer PASS, UNSURE or NOT_CHECKED would replace the honest FAIL | The verify plugin reading plans; deleting such verdicts |
| A slot's one state is its parts' (any redo, else any in progress, else the first part not approved, else approved); parts the slot kind does not name (an imported kit's extras) are shown but never judged; a pick counts as "to review" | One state per slot makes the filter counts add up; a pick still waits for a person | A state per part in the filter bar; judging kept copies |
| A group of kept media only (every part `extra`) starts folded past 50 slots | An imported kit's hundreds of uploads would bury the slots a person reviews | Always open; hiding those slots |
| The current plan, the selection, the filter, the search and the folded groups are view state (the current plan kept per project in `localStorage`), never commands | They change what a person sees, never the plan | A command per click; storing the choice in the plan |
| A key answers null when nothing is selected or its command is not registered; a refused key is toasted (the plugin listens to `command.failed` for its keys' commands from the keyboard) | The review commands may arrive later; a key never pretends, and a person learns why nothing happened (the router dispatches a key's command without a toast) | Keys that fail silently |
| The part and stage rules used by the Storyboard have a local copy in `ui/derive.ts` (`partStateOf`, `stageView`) | The shared ones are built in parallel; the Storyboard works now and switches to them when they land | Waiting for them |
| The user's playbooks are read only inside the desktop app, in the background, and leave with the plugin | The browser build has no folder; a slow disk never delays activation | Reading them before activation ends |
| The plugin's Terminal lines carry the tag `production`, which reads under the `app` topic | No new Terminal topic is needed yet | A new topic for one plugin |
| Only the brief and plan gates block generation; every later gate is a checkpoint | The script and the plan are what everything is made from; the later gates record a person's yes and list what is still unapproved | Every gate blocking the next stage (a person could not work ahead on sheets while frames wait) |
| A part's state comes from its takes and its LATEST mark: nothing, in-progress, to-review, picked, approved, redo; a clear mark goes back to the takes | One reading for the Storyboard, the gates and the briefing; history is kept | Storing a state on the slot (it would drift from the marks) |
| A pick is never an approval; an agent's `plan.approve` is `FORBIDDEN` unless trust is on for the stage that makes the part | A person's yes must be a person's | Letting an agent approve and flagging it afterwards |
| Trust is per stage (`plan.trust[stage]`), switched only by a person, and the switch is an ordinary command so the action log keeps it with its source | One trusted phase must not trust the money phases; the history already exists | A plan-wide switch; a separate trust history |
| A person is a dispatch from `ui` or `keyboard`; any other source counts as an agent | The same rule as `personOnly` | Trusting a plugin or a recipe as a person |
| `plan.passGate` refuses (`NOT_READY`) while blockers remain unless `force: true`, and a forced gate records `forced: true` | The person decides, with the evidence in the refusal | Silently passing; no force at all |
| The brief gate passes only through `plan.confirmScript`, which also sets `script.confirmedAt` | The confirmation is one act with one sentence of evidence (file and first line) | A plain `plan.passGate` for the brief |
| The briefing is capped at 50 per list with the true totals and a `size.note` | An agent's context is small; an answer says what it left out | Sending every slot and rule |
| A proposal is stored whole or not at all, and the answer lists every fault | An agent fixes a plan in one round; a half-stored plan would make the Storyboard and the next check disagree | Storing the valid slots; answering the first fault only |
| Warnings (`SAME_IDEA_TWICE`, `KNOWLEDGE_OFF`) never block | Advice must not stop work; a missing knowledge plugin is said, not a reason to refuse | Treating every fault as blocking |
| The script check compares words (lower case, apostrophes dropped, other marks as spaces) | Slots may cut a sentence anywhere; only the words must come back in order | Comparing raw strings |
| Plan edits have an in-memory undo (50 deep) behind the history provider `plan` | The plan is stored; undo is a session's convenience | Persisting history |
| Only a person undoes or redoes a plan edit (the provider refuses every source but `ui` / `keyboard`, `FORBIDDEN`) | The undo writes the plan straight back, past the rewrite refusal and the gate re-open: an agent could undo its edit, wait for the person's pass, then redo it into force behind it | Running undo through `plan.patch`'s checks; hiding `history.undo` from agents (it serves the canvas too) |
| The plan generates through the generation kit's transports (`transportFor(plan.provider)`) and its job queue, one request per slot asking for all its takes | One door for the canvas and the plan: the same providers, the same queue width, the same cancel; a ×2 is one provider request | A second generation path in the plugin; one request per take |
| `plan.generate` is `risk: "spend"`, priced per slot with `quoteFor` and summed with the plan's id; its price asks the same refusals as the handler | No paid request goes out without an amount a person approved (FR-PAY-03, NFR-SAFE-02), and the plan's own budget pays first; a frame no person approved must not read as a money question | Pricing after the fact; refusing only inside the handler |
| A video starts from its slot's approved start frame and then sends no ingredients; a picture takes the slot's references | The same rule as the canvas generator (frames mode or ingredients, never both), so a provider gets the shapes it already takes | Sending the references beside the frame |
| Without `slotIds` it makes the slots that need the part (none made, or sent back) and may be made now; with `slotIds` all of them must pass, or nothing is made | An agent's "make the frames" does the obvious work; an explicit list is a promise, priced whole | Refusing the whole call for one slot not ready; making a different list than the one priced |
| A take keeps its own share of the request's quote as its `cost` | The take is the unit a person reviews; the shares add up to what the spend book recorded | A cost on the run only |
| A take's bytes are stored once in the blob store, plus one disk copy under `<appData>/production/takes/` in the desktop app | The Storyboard shows stored pictures; the Python worker that checks a take reads files — the one documented second copy | Checking from the blob store; no checks for generated takes |
| An item the provider refused is a `failed` take with its words; a request that failed as a whole leaves a `failed` take for each take it asked for, and the request key names the run | A refused tile is an attempt a person may want to see; a whole failure must show in the Storyboard and move the numbering, and a key without the run made every retry get the same failed job back from the provider | Dropping refusals; storing nothing for a whole failure; the take number alone in the key |
| The price pins the batch, and the handler re-checks the live slots and marks its own in one synchronous block | What is sent equals what was quoted (FR-PAY-03), and two dispatches for the same slots never both run (NFR-SAFE-02) | Preparing again in the handler; a lock around the whole command |
| Every command that names a plan or a take reaches only the open project's (`planOf.ts`) | One project's agent must never touch, or spend for, another project's plans | Checking only the plan list; a separate refusal code that confirms the plan exists |
| An agent's stored plan edit after the plan gate puts the gate back to waiting; an agent may not remove or rewrite (kind, prompts, models, words) a slot a person approved work on | A person's yes is about what they saw: new work needs their look, and approved work stays theirs | Freezing every approved slot; letting the yes cover later edits |
| The checks run when the run ends, through `sendTakesToChecks` (the body of `plan.runChecks`) → `check.run`, grouped by the checks the playbook names per part, with the run's OWN plan | Every arriving take is judged with exactly the checks its part lists; plugins talk only through commands; `plan.runChecks` reaches only the open project, so a project switch while the run went lost the checks | Running every check on everything; importing the verify plugin; a hidden project parameter on `plan.runChecks` |
| The first cut takes the approved take of each timed slot's last part, in script order with the hooks first, each as long as its words | The cut follows the script's timing; hooks are alternative openings and come before the body | Every take; the take's whole length |
| `plan.cut` waits for the `videos` gate and goes to the Studio through `studio.createSequenceFromMedia` | A person says the videos are right before a cut is made (C7); the Studio owns timelines | Cutting before the gate; writing a timeline from this plugin |
| Notes are their own records with a state; a person's redo words become a `redo` note, an agent's stay on its mark | An agent must list what it owes and say what it did; an agent does not owe itself an answer | Notes as marks; every redo mark's words as a note |
| The brief and the reference ads are per-project records in the plan store; only a person sets the brief | The agent reads one box of instructions per project (`plan.brief`); the client's brief is a person's material | A field on each plan; agent-written instructions |
| Claims live in memory per agent session with a time to live; a person and the app are never blocked; an agent call with no session cannot claim and every claim refuses it | A crashed agent's claim ends by itself; the person owns the plan; an agent without a session is still an agent | Stored claims; claims that block a person; a sessionless agent treated as a person |
| Paid plan work has ONE door, the plan maker (`registerPaid`): `plan.repair` goes through it | The same price rule, pinning, claims, account check and live-slot block, never a second copy to drift | A second paid command with its own price and handler |
| An agent's repairs are counted per slot and part since the last person mark; once they reach the part's `repairs` (default 2) the part waits for a person, read from the count (repair and `plan.generate` alike) | An agent must not keep paying for the part by another door; any person's mark hands it back | Counting forever; a waiting rule read from the stored flag alone; counting a person's repairs |
| `needsPerson` is written in the background when the last allowed repair ends failed, never in a price | A price only quotes; the person sees the waiting slot at once | A write in the price step |
| A paid request in doubt blocks an agent's re-send of that slot's part until a person resolves it in Activity | The provider may have made and charged for it; sending again could pay twice | A re-send with a new key; blocking a person |
| A cleared fault keeps its record, stamped `clearedAt` / `clearedBy` | Nothing deletes a person's record | Removing `faulty` on a clear |
| `needsPerson` and `faulty` are carried across proposals, patches and undo (`carryAppFlags`) | A plan edit must not clear a refusal or a fault it knows nothing about | Separate stores; letting an edit drop them |
| The account check runs in the price step and passes with a warning when it cannot tell | A refusal before any hold; `account()` is optional and the knowledge plugin may be off | Refusing whenever the account is unknown |
| A recovered request is written by the same take writer, numbered after the part's takes so far, never twice | A recovered take looks like any other; earlier failed takes of the key stay | A second writer; reusing the key's take number |

## How to extend it

- **A new paid plan command**: register it through the plan maker `registerGenerateCommands` returns (`maker.registerPaid(spec, prepare, run)`, with `basis` → `request` → `finish` in `prepare`), never with a price of its own — it gets the pinning, the claims, the account check and the live-slot block.
- **A new `plan.*` concern** (approvals, the canvas, generation …): a new file `<concern>Commands.ts` exporting `register<Concern>Commands(ctx, repo)`, called from `activate`; append the names to the manifest's `commands`; add a row per command to `docs/handbook/command-catalog.md` under `plan.*` with `*(plugin: production)*`; change a plan only through `repo.updatePlan` (or `putPlan` on a copy you just read); put a person's decision behind `personOnly` and `agentVisible: false`.
- **A new playbook**: a JSON file `playbooks/<id>.v<N>.json` added to `BUNDLED_FILES` in `playbooks.ts`, or a file in the user's `<appData>/playbooks/` folder. A changed playbook is the next version number, never an edit of an old one. `playbookFaults` must answer `[]`.
- **A new record field**: change the schema in `src/kernel/protocol/harness.ts` with a default, so stored records still parse.
- **The canvas drawn from the plan**: the layout and the arrow rules are `canvas/build.ts` (pure, tested in `tests/planCanvas.test.ts`); a new slot kind is drawn by its parts (a picture part → the image generator's column, `video` / `line` → the video generator's); a key the builder writes is the plan's and wins on every redraw — any other key a card carries survives it.
- **The Storyboard**: what a row shows is decided in `ui/derive.ts` (pure, tested in `tests/storyboard.test.ts`); a new piece of a row goes into `ROW_TEMPLATE` and `rowElementEstimate` with `SlotRow`, so the budget test keeps holding. A new key is a row in `surface.ts` (an id starting `plan.`, a `repeat` policy, `null` when there is nothing to act on). A new button dispatches with `run` and is disabled while its command is not registered (`hasCommand`).
