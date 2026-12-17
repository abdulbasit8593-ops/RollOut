# 19. The harness: the plan of record, playbooks and the shared protocol

## Purpose

The **harness** is the part of the app that makes an ad under control instead of by hand. An ad needs dozens of small pieces — the script's lines, the pictures and clips that cover them, several attempts at each — and a person's yes or no on every attempt. Without a single record, those pieces live on a canvas, in folders and in chats, an agent and a person each hold their own copy, and nothing says which copy is right. The harness gives every ad ONE record, the **plan of record**, and builds everything else around it: a Storyboard tab that shows it, checks that judge each arriving take, a knowledge store of rules and lessons, a replay provider for demos and tests, approvals and spending that go through a person, and a canvas drawn from the plan.

This chapter describes the base every later part stands on: the **shared protocol** (`src/kernel/protocol/harness.ts`), the four **harness plugins** (`knowledge`, `verify`, `production`, `replay`), the **plan store** and the **playbooks** with their pinning. Each later part adds its own section to this chapter.

What we want from the base:

- one truth per ad: the plan of record, stored once, read by the person, the Storyboard and an agent alike;
- a fixed recipe per ad: a **playbook** is a file with a version, and a plan keeps the version it started with;
- every attempt stored with what made it (prompt, model, settings, references, cost, run);
- list answers that are complete or say exactly what they left out;
- nothing ever deleted: "archive" hides, an unreadable record is skipped and kept;
- plugins that never import each other.

How we achieve it: the shapes are pure zod schemas in ONE protocol file that every harness plugin reads; each plugin owns its own data in its own database; the plugins talk to each other only through commands and hub events; the `production` plugin stores plans through one repository; a plan keeps a frozen copy of its playbook.

## Words you need

| Term | Meaning |
| --- | --- |
| Harness | The production layer of the app: the plan of record and everything built around it. |
| Plan of record | The one record of one ad: its script, references, slots, gates, trust switches and the frozen playbook (`Plan`, schema `plan/1`). |
| Playbook | The recipe of one ad category, as a file with a version: its stages, Storyboard groups, kinds of slot and the parts each kind needs (`Playbook`, schema `playbook/1`). |
| Pinning | A plan keeps the playbook version it started with, as a full frozen copy in `plan.playbook.frozen`. |
| Stage | A step of a playbook (brief, plan, start frames, videos, cut, deliver …). A stage with `gate: true` stops the work until a person passes it. |
| Gate | A point where the work stops until a person says yes. The first is the **script gate** (`gates.brief`): a person confirms the script before anything is planned. |
| Slot | One thing the ad needs at one place in the script: one b-roll, one avatar line, one cast sheet. |
| Slot kind | A playbook's type of slot (`broll`, `line`, `sheet`, `shot`, `asset` …): its parts, the reference roles it accepts, whether it is silent and timed. |
| Part | Something made for a slot: `image`, `frame` (start frame), `end` (end frame), `video`, `line` (an avatar line take), `extra` (`PART_KINDS`). |
| Take | One attempt at a part, stored with what made it (`Take`). |
| Mark | A decision about a take — pick, approve, redo, reject, clear, note or answer — and who made it: a person, an agent, trust or an imported kit (`Mark`). |
| Reference | A picture or clip used as an input, with a **role**: `cast`, `product`, `place`, `style` or `master` (`REF_ROLES`). |
| Pick and approval | A pick is a suggestion ("take 2 looks best"); an approval is a person's decision. They are different marks. |
| Check and verdict | A check is a test of a take; its verdict answers `PASS`, `FAIL`, `UNSURE` or `NOT_CHECKED` with its evidence and what it did not look at. |
| Knowledge record | A fact, a rule or a lesson, with a scope (where it applies) and a binding (what enforces it). |
| Rule kind | A rule that code enforces, written as code with blanks (`RULE_KINDS`); binding a rule means choosing a kind and filling its blanks. |
| Brand pack and product truth | What the app knows about one brand (`brand/1`): its products, each product's facts with their **evidence** (which photo, from whom, valid from when), its provider accounts and its cut. A fact drives a check only when a person confirmed it and it has evidence. |
| Rule conflict | Two rules of the same kind and scope that set the same thing to different values (voice speed 1.0 in one, 1.04 in the other); both are held back until a person keeps one. |
| Lesson loop | A redo note, a client note or a failed check becomes a proposed lesson; a person makes it a rule; the app counts how often each rule fired and was broken. |
| Pack | A `pack/1` JSON file of active rules and brand packs, for another computer; reading one activates nothing. |
| Page | A list answer that says how many exist, how many it returned and how to get the rest (`Page<T>`). |
| Plan repository | `repo.ts` in the production plugin: the only code that reads and writes the plan store. |
| Write lane | The queue in which the repository runs its writes, one at a time, in call order. |
| Person-only command | A command hidden from agents (`agentVisible: false`) whose handler also refuses every source but the app's UI and keyboard. |
| Request | What `plan.generate` sends the provider for ONE slot: the prompt, the model, the references or the start frame, and how many takes (`count`). |
| Disk copy | A take's bytes written a second time as a file under `<appData>/production/takes/`, because the worker that checks a take reads files. |
| First cut | The approved takes of the plan's timed slots, in script order, laid end to end on a new Studio timeline (`plan.cut`). |
| Replay provider | The `replay` plugin's generation provider: it answers with the pictures and clips a past ad recorded, at a simulated cost, and is used only by a plan that names it. |
| Recording | One file of a past ad that a request could have made: a picture or a clip of an item (a slot) and a part. |
| Canvas drawn from a plan | A canvas the plan builder writes whole — one per section of a plan — whose every card and arrow comes from the plan; it carries `derivedFrom` and refuses cards and arrows added by hand. |
| Kept media | What an imported kit kept besides the plan's parts: its `asset` slots and every `extra` take (uploads, 4K copies, cleaned pictures). Never drawn on a canvas. |
| Chain of a take | Why a take looks the way it does: the slot it was made for, its prompt and model, its references and start frame, the rules in force, the checks that ran and did not, the notes (`plan.takeChain`). |
| Note | A record that must be answered (`Note`, schema `note/1`): from the client (a person types it in), the person, a redo mark's words, an agent or a check. It is `open` until someone answers it, `done` when a person closes it. |
| Brief | One project's client brief as written, and ONE box of instructions for the agent (`Brief`, schema `brief/1`); only a person sets them. |
| Reference ad | A finished ad to learn from, kept as a record: its path, its name, and later its shots, words and beats (`RefAd`, schema `refad/1`). |
| Claim | An agent session saying "I am working on these slots": another agent's work on them is refused (`BUSY`) until the claim ends. Kept in memory, with a time to live. |
| Repair | ONE new take of a failed take's part, with a changed prompt, model or references for that request only (`plan.repair`). An agent may repair a part twice; then the slot waits for a person. |
| Faulty reference | A reference someone marked wrong (`Reference.faulty`): every take made from it, through the frames made from it, is listed, and every approved one gets a check note. A person's clear stamps the record; it is never removed. |
| Brand account check | Before a paid plan request, the provider's account must be one the plan's brand may use (`accountGuard`). |
| Recovered request | A paid plan request the app closed on before it ended; when a person asks the provider (`spend.resolve`) and the result comes back, it becomes takes of its slot. |

## How it works

### The layers

```text
                 the person (Storyboard, Knowledge tabs)          an agent (MCP gateway)
                                   │                                    │
                                   ▼                                    ▼
                    ┌────────────── commands (plan.*, knowledge.*, check.*, replay.*) ──────────────┐
                    │                                                                              │
        ┌───────────┴──────────┐  ┌──────────────┐  ┌───────────────┐  ┌──────────────┐
        │ production  (plan)   │  │ knowledge    │  │ verify (check)│  │ replay       │
        │ broll-production     │  │ broll-know…  │  │ broll-verify  │  │ a provider   │
        └───────────┬──────────┘  └──────┬───────┘  └───────┬───────┘  └──────┬───────┘
                    │      hub events: plan.changed · knowledge.changed · check.verdict
                    └───────────────┬───────────────────────────────────────────┘
                                    ▼
                  src/kernel/protocol/harness.ts — the shapes every one of them reads (pure zod)
```

The four plugins are core plugins, registered last in `CORE_PLUGINS` (`src/plugins/registerCore.ts`): `knowledge` → `verify` → `production` → `replay`. They never import each other; one asks another for something with `ctx.commands.dispatch`, and learns what happened from a hub event.

| Plugin (folder = id) | Namespace | Tab | Database | Events it emits |
| --- | --- | --- | --- | --- |
| `production` | `plan` | `storyboard` "Storyboard", project, order 12, icon `Storyboard` | `broll-production` (`plans`, `takes`, `marks`) | `plan.changed { planId, what }` |
| `knowledge` | `knowledge` | `knowledge` "Knowledge", global, order 25, icon `Knowledge` | `broll-knowledge` v2 (`records`, `meta`, `brands`) | `knowledge.changed { ids, brands?, meta? }` |
| `verify` | `check` | none | `broll-verify` (`verdicts`, `examples`, `calibrations`) | `check.verdict { planId, takeId, checkId, answer }` |
| `replay` | `replay` | none (its settings) | none | none |

`production` holds the plan store, the playbooks, the `plan.*` commands (generation and the first cut among them) and the Storyboard tab; `knowledge` the record store, its commands and its tab; `verify` four checks, the `check.*` commands and the `broll-verify` store; `replay` a generation provider that answers from a recorded kit, its three settings and three commands — it keeps no database and emits no event.

### The shared protocol

`src/kernel/protocol/harness.ts` is pure zod: no DOM, no Tauri, no plugin import (the kernel folder rule, `tests/kernelImports.test.ts`). It holds:

- **the words** — `REF_ROLES`, `PART_KINDS`, `MOTIONS`, `SECTION_KINDS`, `CHECK_ANSWERS`, `MARK_KINDS`, `MARK_BY`, `GATE_STATES`;
- **playbooks** — `PlaybookPartSchema` (kind, stage, takes per request, the checks every arriving take gets, the parts of the same slot a person must approve first), `SlotKindSchema`, `StageSchema`, `PlaybookSchema`;
- **the plan of record** — `ScriptSchema` (source, first line, the confirmation time, sections, lines), `ReferenceSchema`, `SlotSchema`, `GateSchema`, `TrustSchema`, `PlanSchema`; `TakeSchema` and `MarkSchema` (each names its `planId`, `slotId` and `part`);
- **checks** — `VerdictSchema`, `EvidenceSchema`, `CheckExpectSchema`, `CheckSubjectSchema`;
- **knowledge** — `KnowledgeRecordSchema` with its scope and binding, and `RULE_KINDS`;
- **pages** — `Page<T>`, `pageSchema(item)` and `pageOf(all, offset, limit, max)`;
- **helpers** — `acceptsRole(kind, role)` (a required role is an accepted role), `slotKindOf(playbook, id)`, `partSpecOf(playbook, kind, part)`.

Fields that may be missing in an older record carry a `.default()`, so a stored record always parses into the full shape.

### Life of `plan.create`

```text
plan.create { title, playbookId, version?, provider?, script: { source, text, sections? } }
  1. the bus checks the project is open (availableWhen: projectOpen) and the params (zod)
  2. the playbook: findPlaybook(id, version) or latestPlaybook(id)   — NOT_FOUND names the known ones
  3. parseScriptText(text, source) → sections (H1, H2 …, B, CTA) + lines (H1-L01 …) + firstLine
     (or, for structured sections, scriptFromSections: the sections as given, one line per sentence)
  4. the plan: playbook { id, version, frozen: a deep copy }, provider (the param, else the playbook's),
     source { kind: "new" }, gates.brief = { state: "waiting" }, PlanSchema.parse(...)
  5. repo.putPlan(plan): the write lane → parse → IndexedDB put → the cache → plan.changed { planId, what: "plan" }
  6. answer { planId }
```

### The plan store

The repository (`src/plugins/production/repo.ts`, `createPlanRepo`) is the only code that touches `broll-production`. Version 2 holds six stores: `plans`, `takes`, `marks`, `notes` and `refAds` (key `id`) and `briefs` (key `projectId`); the upgrade from version 1 only creates the last three and keeps every record. The repository is:

- **lazy** — the database opens on the first command, never in `activate`; a failed open answers `NOT_AVAILABLE` "The plan store could not be opened." and the next call tries again;
- **cached** — each store is read once per session with `getAll` (a plugin database has no index queries) and kept in memory per plan; reads answer deep copies;
- **checked** — every record is parsed with its schema when read; one that does not parse is reported in the Terminal and skipped, and stays in the store; a write that does not parse is refused with `BAD_PARAMS`;
- **one lane** — writes run one at a time in call order; `updatePlan(planId, change)` reads, changes and writes a plan inside the lane (and `updateNote`, `updateBrief`, `updateRefAd` the same for their records);
- **announced** — every write emits `plan.changed { planId, what }` once it is stored (`what`: `plan`, `takes`, `marks`, `gates` or `notes`); the Storyboard reads its list again on it. A new note also emits `plan.noteAdded { projectId, planId?, noteId }` (an agent's notice), an answered or closed one `plan.noteChanged`, and a brief or a reference ad `plan.briefChanged { projectId, what }`.

### Playbooks and pinning

Five playbooks ship with the app, one per ad category, as JSON files in `src/plugins/production/playbooks/`. Each stage list starts `brief` → `plan` (the `plan` gate, which every playbook has, is the one a person passes before anything is made; `revision` calls it "Notes").

| Playbook (category) | Stages after `plan` | Slot kinds (parts) | Opens project categories |
| --- | --- | --- | --- |
| `broll-voiceover` ("B-rolls over a voice-over", `broll-only`) | sheets → frames → videos → cut → deliver | `sheet` (image), `broll` (frame, video), `asset` | none |
| `avatar-broll` v1 and v2 ("AI avatar + b-rolls", `avatar-broll`; v2 adds only `projectCategories`, new plans pin v2) | cast → lines → frames → videos → cut → deliver | `sheet`, `line` (line), `broll`, `asset` | v2: Ai UGC, Ai Podcast (v1: none) |
| `animation` ("Animation and song", `animation`) | characters → frames → videos → voice → cut → deliver | `character` (image), `shot` (frame, end, video), `asset` | Claymation, 2d Animation, Skeleton, Talking Objects, Zack D Films, Ai Singing |
| `drama` ("Cinematic story and drama", `drama`) | cast → locations → frames → ends → videos → cut → deliver | `cast` and `place` (image), `shot` (frame, end, video), `asset` | VSL |
| `revision` ("Revision of a finished ad", `revision`) | redo → cut → deliver | `fix` (frame, video), `asset` | none |

A video waits for the parts the playbook names in its `after` (a b-roll or animation shot: the start frame; a drama shot: the start frame AND the end frame). The checks come from the four existing ones only (`startFrame`, `mediaShape`, `noSpeech`, `lineWords`). A drama shot is not `silent` (its characters speak), so it gets no `noSpeech`. Nothing in the plugin names a slot kind: the rows, the strip (a `timed` kind), the canvas (a picture part — `image`, `frame`, `end` — feeds the image generator, `video` and `line` the video generator), `validatePlan`, the cut and the checks all read the plan's frozen playbook.

A playbook may name `projectCategories`: the project categories (the gate's list) it can make ads for. The production plugin hands the union of the shipped playbooks' names to the category seam (`src/projects/categorySource.ts`: `setPlaybookCategories` in `activate()`, cleared on deactivate), and the project gate, `project.create` and the projects store read `enabledCategories()` — the base list (`ENABLED_CATEGORIES`, Ai UGC) plus what the playbooks open. With the plugin off, only the base list is open.

```text
 broll-voiceover v1 ──▶ plan A (frozen copy of v1)
 broll-voiceover v2 registered (a new stage)
                      ├─▶ plan A still reads v1's stages — its own copy
                      └─▶ plan B (created now) pins v2 — the newest
```

`registerPlaybook` adds a version at run time; the desktop app reads the user's own files from `<appData>/playbooks/*.json` at activation, in the background. A version that ships with the app can never be registered again: a changed playbook is the next version number.

### Importing a finished kit

A **kit** is the folder of a finished ad in the project standard `project/1`. `plan.importKit { path }` turns it into a read-only plan: `kit/readKit.ts` reads the files with plugin-fs (only `project.json` and `media.json` are required; a missing one answers `NOT_FOUND` naming the folder), `kit/importKit.ts` (pure, no disk, no store) maps them, and the command stores the plan, its takes and its marks through the one repository.

| Kit file | Becomes |
| --- | --- |
| `project.json` | the title, brand, script sections (`hook` / `body` / `other`) and the playbook: `avatar-broll` → `avatar-broll` v1, `broll-only` → `broll-voiceover` v1, anything else → `avatar-broll` v1 with a warning |
| `plan/plan.json` | the script lines (`lines`, else its `script` text split into sentences), a reference per `@Name` in `refs`, a `sheet` slot per `avatar` entry, a `line` slot per line |
| `plan/broll/plan_slots.json` | a `broll` slot per entry (words, idea, time, seconds, frame and video prompts, video model, the `RefShot_<ref>` reference as `style`) |
| `media.json` | a take for EVERY record; an item no slot names becomes an `asset` slot in section `assets` |
| `review/marks.json` | marks: each key's `was` history oldest first, then the current decision (an emptied one after a history is `clear`), then an `answer` mark for an `answered` text; `page` and `user` are `person`, anything else `kit`; a mark points at the take whose kit media id it names |
| `review/checks.json` | stored in the take's `kit.check` as it was |
| `brief/script.txt` | the plan's script source and first line |

A reference's role is guessed from its name (product, then cast, style, place, master, else style). `clean`, `4k` and `upload` records become part `extra` with the kit's own word in `settings.kitPart`. A record with no file, or marked missing, is a take with status `missing` and no handle. The plan is `readOnly`, its script is confirmed at the import time and every gate is `passed`. The report answers the counts (`mediaRecords`, `takes`, `missingFiles`, `marks`, `slots` by kind, `references`) and the warnings.

### The Storyboard

The **Storyboard** tab (the production plugin's `ui/`) shows the open project's current plan on one screen: the head (the plan, its stages, trust, spend, the gates, the script gate), **the ad to scale**, the filter bar, one row per slot and **one player**. The plugin's page (`src/plugins/production/docs/index.md`) shows it drawn out; here is how it is built.

```text
 plan.list / plan.get (pages) / check.verdicts (pages) / spend.list      ← the same doors an agent uses
                │   reads again on plan.changed · check.verdict · spend.changed (one read per burst)
                ▼
 storyboardStore.ts   the plan, takes, marks, verdicts, spend; filter, search, selection, folded groups
                │
                ▼
 derive.ts (pure)     rowsOf → groups of rows in script order     stripOf → lanes and bars
                      countsOf → the filter bar                    chipsOf → a row's checks
                      partStateOf / stageView (the stage rules)   rowElementEstimate → the budget
                │
                ▼
 windowing.ts         visibleRange: the rows on screen ± 4, from prefix sums of the row heights
                │
                ▼
 StoryboardView       PlanHeader · AdStrip · FilterBar · SlotRow × (≤ 14 mounted) · Player
 surface.ts           plan.storyboard: ↓↑ slots, →← takes, A approve, R redo + note, P pick, G canvas, / search
```

- **Rows** (FR-PLN-05): one per slot, in script order (the script's section order, then the slot's `order`), grouped by the playbook's groups. A row carries the words, what is wanted and why, the references with their roles, every take of every part (a badge per take: ✓ a person's approval, ✓T trust's, pick, redo with its note, ✗, "kit …" for an imported kit's decision) and the checks. Its height is fixed by its slot kind: 196 px for a timed kind, 150 px otherwise.
- **The ad to scale** (FR-PLN-06): a lane per hook section, then ONE Body lane (body, CTA and other sections); inside a lane a track per timed slot kind; a bar per timed slot, from its `start` (else where the previous slot of its track ended) for its `seconds` (else 2 s), coloured by its state. A track is one element: its background is a CSS gradient with a stop per bar.
- **States**: a part follows the stage rules (C7: the latest mark wins, a clear goes back to the takes); a slot's one state is any redo, else any live run, else its first part not approved, else approved. The filter bar counts one state per slot (a pick counts as "to review") and, beside them, the slots whose take that matters has a FAIL or UNSURE verdict.
- **Checks**: a chip per verdict of the selected take (else of each part's newest take that arrived); a check the playbook names with no verdict on an arrived take is "–" NOT CHECKED, never a pass. A chip opens its verdict: summary, evidence, what it did not look at.
- **One player**: one MediaView for the selected take; under it the prompt, model, settings, references used and cost. It yields its video slot to the fullscreen viewer and when the tab is not on show; it drives no clock.
- **Keys and buttons** (FR-REV-01): the `plan.storyboard` surface binds A, R (a note dialog first), P and G to `plan.approve`, `plan.redo`, `plan.pick` and `plan.showTake` on the selected take, dispatched as the keyboard; the player's buttons send the same commands as the UI. A key whose command is not registered answers null; such a button is disabled. Keys walk only the rows shown.
- **The budget** (NFR-PERF-03): a 400-slot plan mounts at most 14 rows, and a row draws at most 120 elements — `rowElementEstimate` counts it from the same caps `SlotRow` renders with (four references, four parts, a window of four takes per part, six chips); take numbers and badges are CSS, not elements. The view re-renders when the rows on screen change, never per scroll frame.

### Review, gates and trust

A **mark** is one decision about a part of a slot (`pick`, `approve`, `redo`, `reject`, `clear`, `note`, `answer`) and carries the stage that makes the part. The part's state is read from its takes and its latest decision-mark (`src/plugins/production/stages.ts`, pure): nothing, in-progress, to-review, picked, approved, redo. A person approves (`plan.approve`, a click or a key); an agent may only pick — unless a person switched "trust this phase" on for that stage (`plan.setTrust`), when its approval is recorded `by: "trust"`. The current stage is the first whose gate is not passed. The brief gate passes only through `plan.confirmScript`; the plan gate must be passed before `plan.generate`; later gates are checkpoints (`plan.passGate` lists blockers and needs `force`). A person's yes holds against an agent: an agent may not displace a person's approval (`plan.pick` / `redo` / `clearMark`), may not remove or rewrite (kind, prompts, models, words) a slot a person approved work on (`FORBIDDEN`), and an agent's stored plan edit after a person passed the plan gate puts that gate back to waiting (`requestedBy: "agent"`) — the person looks at the plan again before anything more is made. `plan.briefing` (and the agent tool `briefing`) gives an agent the state, waiting items, budget and rules in scope, each list capped at 50.

A plan is reached only from its own project: every `plan.*` command that names a plan or a take finds it through `planOf.ts` (`planOf`, `locateTake`), and a plan of another project answers `NOT_FOUND` "No plan … in this project." — as if it did not exist, so project A's budget never pays for project B's work and an agent in A never gates or marks B's plans.

### The checks

A **check** judges one take and answers with a **verdict**: `PASS`, `FAIL`, `UNSURE` or `NOT_CHECKED`, a summary, the evidence, and `notCovered` (what it did not look at). There are four, each version 1:

| Check | Applies to | PASS | FAIL | UNSURE |
| --- | --- | --- | --- | --- |
| `startFrame` | a video or line take with an approved start frame | first frame differs by ≤ 0.06 and hash distance ≤ 10 | difference ≥ 0.15 or distance ≥ 20 | in between |
| `mediaShape` | every video take | none of the faults | length off by more than max(0.5 s, 15 %), aspect off by more than 2 %, a black or a frozen stretch | the length was not planned (the rest is judged) |
| `noSpeech` | a video that must be silent | no word | two or more words of probability 0.5 or more | one word, or only low-probability words |
| `lineWords` | a line take with its words | after a lead-in of up to 4 words, no script word missing and none extra | a script word missing | only extra words |

A check is a pure decision over what the Python worker measured (`compareImages`, `scanVideo`, `transcribeFile`, injected as `CheckIO`). `judge` runs one check and never throws: a throw, a timeout (60 s, 5 min for the sound checks), a cancel, a missing file or a missing worker becomes a `NOT_CHECKED` verdict that names the reason. `check.run` starts ONE run for the whole call (lane `worker:python-worker`), judges every (subject × applicable check) in order, stores each verdict in `broll-verify` with the file it looked at (`subjectPath`, the subject's `path`) and what it judged against (`subjectExpect`, the subject's `expect`) and emits `check.verdict`. A verdict on another file than the take's own disk copy, or one judged against other expectations than the plan has for that take today (`subjectsFor`, the subject `plan.runChecks` sends), never stands for the take: the Storyboard's rows, chips and check popover and the take's chain read only the take's own honest verdicts (`production/verdicts.ts`, `expectsOf` + `verdictOfTake`; an ignored verdict stays stored; a verdict is judged by the fields it carries — one stored before `subjectPath` existed is read as before, one with a path but no `subjectExpect` by its path).

**Known examples** test the checks: an `approved` take expects PASS, a `seeded` clip (the worker plants a black stretch, a freeze or a cut) or a `flagged` one (an imported kit marked it) expects FAIL, and a clip paired with another clip's start frame expects `startFrame` to FAIL. `check.calibrate` runs one check over its examples and stores how many good and bad it got right, how many it was unsure of or could not check, and the bad ones it let through. `check.list` shows that as the check's accuracy; no calibration means "never measured". Evidence pictures go to `<appData>/verify/evidence/`, seeded clips to `<appData>/verify/examples/`.

### Checking a proposed plan

An agent proposes a plan as data: `plan.propose` hands over the whole set of slots (and references), `plan.patch` changes it with small ops (`planOps.ts`: `setSlot`, `addSlot`, `removeSlot`, `moveSlot`, `setReference`, `removeReference`; `order` is renumbered from 1 after every op). `validate.ts` (`validatePlan`, pure) judges the result against the plan's script, its FROZEN playbook and the ACTIVE knowledge rules (`knowledge.rulesFor`, asked with the plan's project, brand, category and provider) and answers EVERY fault at once, so a proposal can be fixed in one round.

| Fault | When | Blocks |
| --- | --- | --- |
| `UNKNOWN_SLOT_KIND` | the slot's kind is not a slot kind of the pinned playbook | yes |
| `DUPLICATE_SLOT_ID` | two slots share an id | yes |
| `UNKNOWN_REFERENCE` | a slot names a reference the plan does not have | yes |
| `ROLE_NOT_ACCEPTED` | a slot's reference has a role its kind does not accept | yes |
| `ROLE_MISSING` | a role the kind requires, or an active `slot.requiresRole` rule asks for, is absent | yes |
| `PRODUCT_WITHOUT_REFERENCE` | the product is on screen and no reference has the role product | yes |
| `CHANGE_WITHOUT_END_FRAME` | motion is `change` and there is no end frame prompt, or the kind makes no end frame | yes |
| `PROMPT_TOO_LONG` | a prompt is over the playbook's `maxWords` or an active `prompt.maxWords` rule | yes |
| `PROMPT_FORBIDDEN_WORD` | a prompt holds a word (whole word, any case) the playbook or an active `prompt.forbids` rule forbids | yes |
| `SCRIPT_MISMATCH` | the words of a section's timed slots, joined in order, are not the section's script word for word (case, punctuation and apostrophes do not count); `detail` names the section, the word index and five words each side | yes |
| `SAME_IDEA_TWICE` | two neighbouring slots have the same idea | no |
| `KNOWLEDGE_OFF` | the knowledge plugin is off, so only the playbook was checked | no |

A section without any timed slot is skipped. The answer is `{ ok, faults, stored, reopenedGate? }`: `ok` is false only when a blocking fault is left, and the plan is stored only when `ok` is true. Before any check, a plan of another project is `NOT_FOUND`, a read-only import is refused (`REJECTED`) and so is a plan whose script no person has confirmed (`NOT_READY`, "Waiting for a person to confirm the script: …"). From an agent (any source but `ui` / `keyboard`), a change that removes a slot a person approved work on (some part's latest decision is a person's approval), or changes its kind, prompts, models or words, is refused whole (`FORBIDDEN`, "A person approved work on this slot; only a person can change or remove it."); and an agent's stored change after a person passed the plan gate puts that gate back to `waiting` (`requestedBy: "agent"`, `reopenedGate: "plan"` in the answer). The check and the write happen inside the repository's write lane, against the plan as it is at that moment. Each stored edit is one step of the in-memory undo history "plan" (50 deep, `planHistory.ts`), owned by the Storyboard tab. Only a person undoes or redoes it: the undo writes the plan straight back (no refusal of rewrites, no gate re-opened), so `history.undo` / `history.redo` from any source but `ui` / `keyboard` answer `FORBIDDEN` ("Only a person can undo or redo a plan edit; an agent changes a plan with plan.patch.") and nothing moves.

### Knowledge

The `knowledge` plugin keeps facts, rules and lessons as records in `broll-knowledge` v2 (stores `records`, `meta`, `brands`). A record has a **scope** (a level from global to project, and a target), a **binding** (what enforces it: a default, a refusal, a check, a gate or only guidance) and a **status**. Imports (`knowledge.import` reads a `rules/1` JSON file or a lessons markdown file), agent proposals and a twenty-rule starter pack all arrive as `proposed`; only a person accepts, drops or edits (`knowledge.accept`, `knowledge.drop`, `knowledge.update` are person-only; an edit may change a record's kind, so an accepted lesson becomes a rule). `knowledge.rulesFor` hands an agent the ACTIVE rules in scope and says how many are held back by a conflict (`heldBack`); `knowledge.stats` says how many active rules have only guidance, and how often each rule fired and was broken. Details, the importers' rules and the tab are in the plugin's page (`src/plugins/knowledge/docs/index.md`).

#### Brand packs and product truth

A **brand pack** (`brand/1`, `BrandPackSchema` in the protocol file) is what the app knows about one brand: its **products**, each product's **facts**, the provider **accounts** the brand's work is made on, and how its ads are cut (`edit`: speed 1.04 and no repeated library file, by default). Its id is a slug of its name (`brandSlug`: "Acme Water" → `acme-water`), so a name finds it whatever its case. A **fact** has a key (`FACT_KEYS`: `size.ratio` — the product against a hand, head, thumb or finger with a tolerance; `label.line` — the exact printed line; `usage`, `say.as`, `prompt.must`, `prompt.mustNot`, `look`), a value checked against its key, its **evidence** (which photo, from whom, valid from when) and a status, `proposed` or `confirmed`.

```text
  knowledge.addFact (anyone)  ──▶  proposed  ── knowledge.confirmFact (a person, with evidence) ──▶  confirmed
                                     │                                                                │
                                     └──── usable: false ─────────────── factUsable ────── usable: true (a check may use it)
```

A person sets up the brand (`knowledge.setBrand` — an account belongs to ONE brand, so `knowledge.brandOfAccount` always has one answer) and its products (`knowledge.addProduct`). Anyone may add a fact; it arrives proposed. Only a person confirms one, and `knowledge.confirmFact` refuses a fact with no evidence (`NOT_READY`, "A fact needs evidence before it can drive a check."). `knowledge.productTruth` answers every fact with `usable` — `factUsable(f)`: confirmed AND with evidence. The checks that judge a product's size and label read only usable facts.

#### The lesson loop

```text
  a redo note · a client note · a failed check
                    │  knowledge.proposeFrom { from: { kind, id, text } }   (once per source: ref "<kind>:<id>")
                    ▼
  Lessons view (Knowledge tab) ── a person accepts, edits (scope, binding, kind → rule) or drops
                    ▼
  an active rule ── knowledge.rulesFor ──▶ the briefing, the plan check, the take checks
                    ▼
  knowledge.noteFired { ruleIds, outcome, ref }  ──▶  fired / broken per rule (meta.ruleCounts)
```

`knowledge.proposeFrom` makes a proposed lesson whose `source.ref` is `"<kind>:<id>"`; the same source twice answers the proposal already made, even after a person dropped it. The production plugin reports `knowledge.noteFired` (plugins and the system only): `fired` when a plan check names a rule, `broken` when a take fails a check bound to one. `ref` names the incident, so the same incident counts once (each rule remembers its last 200 refs).

#### Conflicts

Code compares only rules it can read: the SAME rule kind, the SAME scope, blanks that name the SAME target — `setting.equals` with the same `setting`, `number.max` with the same `metric`, `prompt.maxWords` with the same `parts` — and a different value (`findConflicts`, `conflicts.ts`). Free sentences are never compared. `knowledge.conflicts` lists every group of active, held-back and proposed rules that disagree. After every write of records the repository runs `reconcileConflicts`: when two rules IN FORCE disagree, both become `conflict` (held back — `rulesFor` hands out neither); the code picks no winner. A proposal does nothing while it waits: a proposal that disagrees with an active rule is listed, and the active rule stays in force. A person settles a group (`knowledge.settle { keepId, replaceIds }`): the one kept becomes active, the others `replaced` (each noting what replaced it). The code remembers which records IT held back (`meta.conflictMarks`) and lets them go back to `active` once the disagreement is gone (a person dropped or edited the other rule); a record a person marked `conflict` by hand is never touched.

#### Packs and skill files

`knowledge.exportPack { path, scope?, replace? }` writes a `pack/1` JSON file — the ACTIVE rules and the brand packs in a scope (global rules always come along; without a scope, everything) — for another computer. `knowledge.importPack { path }` reads one and activates nothing: every rule arrives `proposed` (one already here, by id or ref, is skipped); a brand new here arrives with its products and every fact proposed, with no accounts and the default cut; a brand whose name exists is never overwritten. Each brand of the pack also leaves one proposal record (kind `fact`, scope brand) saying what the pack held and what a person still has to set. `knowledge.exportSkill { path, scope, stage?, replace? }` writes a `SKILL.md` in Agent-Skills format: front matter (`name` like `rules-brand-acme`, a `description`), then the active rules grouped by binding, each with its text, the author's words and its date. Files are written only in the desktop app, and a file already at the path is refused unless the caller says `replace: true` — and only a PERSON may say it (`checkReplace` in `files.ts`, the one rule every writer that takes `replace` goes through): from an agent, a plugin or the system, `replace: true` is `FORBIDDEN`, and a path where a file exists is `REJECTED` with "A file is already there. Pick a new name, or a person can replace it." Agents still export, to a new path.

### Generation from the plan

`plan.generate { planId, part, slotIds?, count? }` (`src/plugins/production/generate.ts`) makes the takes of ONE part for the plan's slots, through the generation kit's own doors ([chapter 10](10-generation.md)): `transportFor(plan.provider)` (the placeholder painter in placeholder mode, else the plan's provider, by default the active one), `batchVia`, and the kit's job queue, which the canvas shares — so the provider's queue width holds for both.

```text
plan.generate { planId: "plan_7", part: "video" }                 (an agent; a 15-credit budget approved)
  1. the bus: projectOpen, params, then risk "spend" → price(params):
       prepare(): another project's plan? NOT_FOUND · read-only? REJECTED · provider? NOT_FOUND
                  · canMake (stages.ts) per slot → NOT_READY · an agent on a part that waits for a
                  person → NOT_READY · another agent's claim → BUSY · a slot already being made? BUSY
                  · transportFor("replay") and the engine mode, read with the price
                  · the brand's account (accountGuard) → REJECTED, or a warning when it cannot tell
       per slot quoteFor("replay", "replay-video", { count: 1, seconds: 4, kind: "video" }) = 10,
       simulated → the sum names the plan → held from the plan's own approval (else NEEDS_APPROVAL /
       the person's popup); the price PINS this batch for the handler
  2. the handler (one synchronous block): the pinned batch · claims and live slots read again → BUSY, else
     markLive(plan_7, [B-004]) · ONE run "Make 1 video · Dog ad" (lane gen) · answer { runId, slots: 1,
     slotIds, quote } → the hold is settled (used)
  3. the run: per slot submitJob → batchVia(transport, { kind: "video", count, req: { prompt, model,
     aspect, durationSec, frames: { first: the approved start frame }, requestKey, extras.replay },
     planId: the ledger's intent line names the plan })
  4. per item a take: the bytes stored once (take:<takeId>), its poster proven (settings.posterKey),
     a disk copy under <appData>/production/takes/ (desktop app), prompt · model · settings · refsUsed
     · cost (its share, simulated) · runId · requestKey · provider { id, mediaId } · source · madeBy
     → repo.putTakes → plan.changed { what: "takes" } → clearLive(plan_7, [B-004])
  5. the run ends: sendTakesToChecks(its OWN plan, the new ones) → check.run → check.verdict events
```

- **The slots.** Without `slotIds`: the slots whose kind makes the part, whose part has no take yet (a failed take is no take) or was sent back, and that may be made now (`canMake`). With `slotIds`: exactly those, and every one must pass the rules, or nothing is made. Either way the price is the whole list, so what is held is what is asked — and the price PINS it: the bus hands the same params object to the price and to the handler, the price keeps its prepared batch under it (a `WeakMap`; a re-price after a person's yes keeps the newer one), and the handler sends exactly that batch, never a second preparation whose slots may have grown. Two dispatches for the same slots can both pass the price; the handler reads the live slots again and marks its own live in ONE synchronous block before anything awaits, so the second answers `BUSY` (the bus releases its hold).
- **The request.** One per slot, for `count` takes (default the playbook part's `takes`, at most the model's batch): the slot's prompt for the part; its model (the slot's, else the playbook's, else the provider's default — the active provider's generator default, else its cheapest model); the playbook's aspect; a clip's length = the slot's seconds rounded UP to the model's lengths; the request key `plan:<planId>:<slotId>:<part>:<runId>:<n>` (`n` = the first take number; the run is in it, so asking again after a failed request is a NEW request — the provider hands the same job back for the same key); `extras.replay = { item: slotId, part }`. A clip starts from the slot's APPROVED start frame (and end frame) and then sends no ingredients — the canvas generator's frames-or-ingredients rule; a picture takes the slot's references.
- **The take** (FR-GEN-07) keeps what made it: `prompt`, `model`, `settings` (`aspect`, `seconds`, `count`, `provider`, `posterKey`, `engine: "placeholder"` on the placeholder engine, `error` when refused), `refsUsed` (reference ids, or the frame takes a clip started from), `cost` (its share of the request's quote, `simulated`), `runId`, `requestKey`, `provider { id, mediaId }`, `source` (`replay` for a simulated provider, else `provider`), `width`, `height`, a clip's `durationSec`. An item the provider refused is a `failed` take carrying its words; a request that failed as a whole leaves a `failed` take for every take it asked for (its error in `settings.error`), so the Storyboard shows a "failed" box and the numbering moves on; a cancel leaves nothing; a run where nothing at all was made fails.
- **Live work.** The slots are marked live (`liveSlots.ts`) for the Storyboard's "In progress" while their request runs; each is cleared when its request ends, made, failed or cancelled.
- **Who asked.** Every take keeps `madeBy { source, session? }`: the command's source and, for an agent, its session. The quote's unit is the model's own (`credits` or `usd`); slots priced in two units in one call are refused (`BAD_PARAMS`) — make each unit's slots in their own call.
- **One door for paid plan work.** `registerGenerateCommands` returns the *plan maker* (`basis` → `request` → `finish` → `registerPaid`); `plan.repair` registers through it, so both commands share the price rule, the pinning, the claims, the account check and the synchronous live-slot block. The take writer `takeOf` is exported for the resume of a recovered request.

### Checks on arrival

When a generation run ends, its new takes go to the checks (`checksBridge.ts`): the run calls `sendTakesToChecks`, the body of `plan.runChecks`, with its OWN plan (read again from the store), so a person who switched projects while the run went still gets the takes checked (`plan.runChecks` itself reaches only the open project's plans). `subjectsFor(plan, takes, marks)` (pure) makes a check subject of every take that arrived with a disk copy — the worker reads files — with what the plan expects of it: the seconds asked for, the playbook's aspect (and size), the APPROVED start frame's disk copy for a video or line take, the line's words for a line take, the slot kind's `silent`. Each part's takes go to `check.run` with the checks the playbook names for that part (a b-roll video: `startFrame`, `mediaShape`, `noSpeech`; a part naming none is not sent) — one call per list of checks. `check.run` answers at once; the verdicts arrive as `check.verdict` events, and the Storyboard's chips read them (a named check with no verdict yet reads "–" NOT CHECKED). Without the verify plugin, or outside the desktop app (no disk copy), nothing is checked and the answer says so.

### Notes and the brief

A **note** (`notes.ts`) is a record that must be answered — FR-REV-04. A person writes one with `plan.addNote` (from the person, or from the client when they type a client's words in); a person who sends a take back with words (`plan.redo { note }`) also leaves a `redo` note — the mark keeps the words, the note is what an agent answers; an agent writes notes `from: "agent"` (what it tried, what it needs); a faulty reference leaves `check` notes. A note belongs to the open project and may name a plan, a slot, a take or a stretch of the script (`range`). It stays `open` until someone answers it (`plan.answerNote`: the answer keeps who wrote it and an agent's session; the note becomes `answered`), and a person closes it (`plan.closeNote`: `done`, no more answers). `plan.notes` lists them as a page with `unanswered` (the open ones in scope); `state: "unanswered"` lists exactly what an agent still owes. Nothing deletes a note.

The **brief** is one record per project (`plan.setBrief`, a person's; `plan.brief`, anyone's read): the client's brief as written and ONE box of instructions for the agent — FR-BRF-05. A client's notes are notes `from: "client"`. A **reference ad** (`plan.addRefAd`) is a finished ad to learn from, kept as a record — its path and name, the file never read or copied here; its shots, words and beats are filled in later (`plan.setRefAd`) and `plan.refAds` lists them.

### Claims

Two agents must never work on the same slot (FR-AGT-08). An agent session claims slots with `plan.claim { planId, slotIds, ttlSec = 600 }` (`claims.ts`): all or nothing, for at most an hour, extended by claiming again, ended by `plan.release` or by the time running out. Claims live in memory only — a session fact, like live slots. While a slot is claimed, ANOTHER session's `plan.generate`, `plan.repair` and `plan.propose` / `plan.patch` that change it answer `BUSY` "Claimed by another agent until <time>." (`checkClaims(planId, slotIds, caller)`); `plan.generate` without `slotIds` leaves a claimed slot out. A paid command asks in its price step — nothing is held — and again in the handler's synchronous block. A person, and the app itself (a plugin or the system), are never blocked by a claim. An agent call with no session id is no person: it cannot claim (`BAD_PARAMS`), and every claim is another agent's to it. `plan.claims` lists the live claims, each marked `mine` or not; session ids are never shown.

### The repair loop

`plan.repair { takeId, prompt?, model?, refIds? }` (`repair.ts`) makes ONE new take of a failed take's slot and part — FR-CHK-10:

```text
plan.repair { takeId: "take_9", prompt: "a steel kettle" }        (an agent, session s1)
  price: the take's plan (open project) · basis (read-only, provider, transport, price rule) · canMake
         · the newest standing verdict of some check is FAIL? else NOT_READY "Only a failed take is repaired."
         · the part has an approved take? REJECTED "This part already passed."
         · another agent's claim → BUSY
         · the part waits for a person (an agent's repairs since a person last marked it ≥ the playbook's repairs (2),
           or the stored flag)? → NOT_READY "Two repairs are used; the slot waits for a person." (the price writes nothing)
         · a paid request of this part with no known ending (spend.unfinished)? → NOT_READY "… a person must resolve it in Activity first."
         · one request, count 1, the prompt / model / references changed for THIS request only
         · the brand's account → the quote (one take)
  handler: the same synchronous block as plan.generate → ONE run "Repair B-004 frame (try 1)"
  the take: repair { of: "take_9", try: 1 }, madeBy { source: "agent", session: "s1" }
```

- **Failed** means the newest verdict of some check that stands for the take (`standingVerdicts`, read through `check.verdicts`) answers FAIL. With the checks off nothing is repaired.
- **The count** is per slot and part since the last PERSON mark on that part (any mark: approve, pick, redo, clear …); only repairs an agent asked for count (`agentRepairsSince`, stages.ts). Once it reaches the limit (the playbook part's `repairs`, default 2) the part WAITS FOR A PERSON (`waitsForPerson`) — at once, whatever the last repair's verdict: the agent's next repair and its `plan.generate` of that part answer `NOT_READY` until a person marks it. A person repairs without a limit.
- **The flag** is what the person sees: when the agent's repair that reached the limit ends failed — its request made no file, or a check answers FAIL on it (`check.verdict`) — the slot gets `needsPerson: [{ part, at }]` in the background (`flagIfRepairsUsed`; never in a price). The reading ignores the flag once a person marks the part, and the store clears it when the mark lands.
- **A request in doubt** blocks a re-send: while a paid request of the slot's part has no known ending (its intent is in `spend.unfinished` — the app closed or the connection broke after it may have left; `requestKeys.ts` reads it), an agent's repair and its `plan.generate` of that part answer `NOT_READY` "Slot <id> has a paid request whose ending is not known; a person must resolve it in Activity first." A person is not blocked: they see it in the Activity tab.
- **Nothing in the plan changes**: the slot keeps its prompt, model and references; only the new take records what was sent.

### Faulty references

`plan.markReferenceFaulty { planId, refId, note }` (`faulty.ts`) — FR-CMP-06 — stores the fault record `faulty { note, at, by }` on the reference and adds a `check` note "made from a faulty reference: <note>" for every APPROVED take made from it, so the person looks again. An agent may mark: it only flags. `plan.takesFromReference` lists every take made from it — the takes whose `refsUsed` name it, then every take whose `refsUsed` names one of those (a clip made from a start frame made from it), to any depth (`takesMadeFrom`) — in slot order, each with `via`, `depth`, its part's state and whether it is the approved take. Only a person clears the flag (`plan.clearReferenceFault`): the record is stamped `clearedAt` / `clearedBy` and kept, never removed — the reference is faulty while its newest record is not cleared (`isFaultyRef`), and marking it again keeps the cleared records in `faulty.earlier`; the notes stay too. The flag, like `needsPerson`, belongs to the app, not to a plan edit: `plan.propose`, `plan.patch` and an undo keep it (`carryAppFlags`).

### Brand accounts

A plan with a `brand` is made only on an account that brand may use — FR-PAY-06. `accountGuard(ctx, plan, provider)` (`accounts.ts`) runs in the price step of every paid plan command, so a refusal comes before anything is held:

- the brand lists accounts for the plan's provider (`knowledge.accountsFor`): the provider's `account()` must be one of them;
- it lists none for this provider: the account must not belong to ANOTHER brand (`knowledge.brandOfAccount`);
- otherwise `REJECTED` "This job is for <brand>, but the provider is signed in as <account>, which belongs to <other brand | no brand>.";
- a provider that cannot say its account, or the knowledge plugin off, passes with a warning in the answer (`warnings`); a plan with no brand, or the placeholder engine (nothing is sent), is not checked.

### A request recovered after a restart

A plan request's key (`plan:<plan>:<slot>:<part>:<run>:<first take>`) is its number in the ledger ([chapter 10](10-generation.md)). When the app closed before a request ended, a person asks the provider about it (`spend.resolve`); a result that comes back goes to the handler production registers for the prefix `plan:` (`resume.ts`, `registerRequestResume`). It becomes takes of the slot and part the key names, through the same take writer (`takeOf`): numbered after the part's takes so far, the model, prompt, size and cost from the stored request and its intent line, the references found again from the request's handles; the batch becomes items exactly as the kit's generic transport makes them (`itemsFromBatch`, gen-kit); a refused item is a failed take. A request whose arrived takes are already stored is not placed twice, and the new takes go to the checks. The ledger keeps neither who asked nor a repair's try, so a recovered take carries neither.

### Counting rules that fire and break

The lesson loop's counts come from production (`ruleCounts.ts`, through `knowledge.noteFired`, which counts each `ref` once): after `plan.propose` / `plan.patch` checked a plan, every fault that names a rule counts as FIRED (ref `<plan>:<fault code>:<slot>`); a `check.verdict` that answers FAIL counts as BROKEN every active rule in the plan's scope bound to that check (binding `check`, `blanks.check` = the check id), when that FAIL is what stands for the take (ref `<take>:<check>`). `plan.validate` is a read and counts nothing.

### The first cut

`plan.cut { planId, name? }` (`cut.ts`) refuses (`NOT_READY`) until a person passed the `videos` gate (C7). `cutList(plan, takes, marks)` (pure) lists the clips: the timed slots in script order — the hook sections first (in the script's order), then the body, the CTA and the rest; inside a section by `order` — and for each the approved take of the slot kind's LAST part (a b-roll's video), as long as the slot's `seconds` but never longer than the take itself, with its poster. A slot with no approved take is skipped, and the answer names it. The clips go to the Studio through `studio.createSequenceFromMedia { name: "<plan> · first cut", clips, open: true }`: a new timeline opens on the Studio tab ([chapter 11](11-the-studio.md)).

### Replay: a past ad as the provider

The `replay` plugin registers a generation provider that makes nothing: each request gets the pictures and clips a past ad recorded in its kit folder (the setting `sourcePath`), by the request's item and part (`extras.replay`), else the kit's alias (`existing` in `plan_slots.json`), else the same prompt, else the closest words — the n-th request for one key the n-th recording, cycling. Its two models are priced from the settings (`creditsPerVideo` 10, `creditsPerImage` 0) with the note "simulated: nothing is spent", and the provider is `simulated`, so the spend flow runs with honest words. It is registered `neverActive`: only a plan that names it uses it, and the existing provider stays the active one. `replay.newDemoPlan` starts a plan from the kit's script (through `plan.create`) — its STRUCTURED script when it has one (`project.json`'s sections with the words `plan/plan.json` keeps per section; the sections keep the kit's ids, so the slots' sections exist for the word-for-word check, and the script gate shows a spoken first line), else `brief/script.txt` — `replay.proposePlan` proposes the kit's b-roll slots (through `plan.propose`), `replay.status` says what the kit holds. Together they make the owner's demo — a new b-roll ad from script to first cut with no internet and no credits:

```text
 replay.newDemoPlan → a person confirms the script → replay.proposePlan → a person passes the plan gate
 → plan.generate frame (0 credits) → a person approves frames → plan.generate video (10 simulated credits
 a clip, a person approves the sum) → checks on arrival → a person approves, passes the videos gate → plan.cut
```

### The canvas drawn from the plan

The plan is also drawn on the canvas, so the inputs, the generators and the takes of every slot are wired together without anyone connecting a port by hand (FR-CMP-02). The production plugin draws ONE canvas per section of the plan that has slots to draw — a hook, the body, or another section of slots such as an imported kit's `cast` — and writes it through the controller's builder door `upsertDerivedCanvas` ([chapter 05](05-state-controller-and-storage.md)); the canvas carries `derivedFrom { planId, section, builtAt }`, so it refuses cards and arrows added by hand and an agent sees the flag in `graph.get` and `workspace.list`. The plan records where each section is drawn in `plan.canvases`.

```text
 plan.buildCanvas { planId, section? }            plan.showTake { takeId }  (the Storyboard's G)
        │                                                │ kept media / no file → REJECTED
        ▼                                                ▼
 canvas/write.ts   one build at a time                 build the take's section, then
   find the section's canvas (plan.canvases, else derivedFrom)   workspace.switchCanvas → view.revealNode
   a live run on one of its cards? → BUSY, nothing written
   read it now: the OPEN canvas's live content, else the stored document (canvas lane)
   canvas/build.ts (pure) buildSectionGraph: the plan + takes + marks → cards + arrows
   carryOver: moved cards keep their place, renames stay, what the canvas learned about each file stays
   the same drawing? → nothing written; else upsertDerivedCanvas(doc) ──▶ storage, the tab strip, the open store
   plan.canvases[section] = canvasId
```

The layout (decided): one row per slot of the section, in slot order; a row is max(380, 220 × its references) high and the next row starts 80 below it. In a row:

| x | What |
| --- | --- |
| 0 | the slot's references, 220 apart (a card per reference per slot) |
| 360 | the image generator — for a slot kind that makes a picture (a sheet's image, a b-roll's start frame) |
| 900, then every 200 | the picture takes (sheet images, start frames, end frames) |
| 900 + 200 × max(picture takes, 2) + 160 | the video generator — for a b-roll's video or an avatar line (an avatar line has no image generator) |
| 540 past the video generator, then every 200 | its takes |

The arrows come from the typed slots only: every reference of a slot → its image generator's `ref` port; the slot's APPROVED start frame (else the pick still standing) → the video generator's `frameFirst`; an avatar line's `master` reference (else its `cast` one) → `frameFirst`. An arrow ends only on a port the target's manifest declares. Ids are deterministic (`pc-<slot>-ref-<ref>`, `pc-<slot>-gen-image`, `pc-<slot>-gen-video`, `pc-<slot>-take-<take>`, `pe-<source>-<target>-<handle>`; a character outside `[A-Za-z0-9_-]` becomes `_`), so the same plan always gives the same graph. Kept media — a slot kind whose every part is `extra` (an imported kit's `asset` slots) and every `extra` take — is never drawn, and neither is a take with no file. A file with no stored picture is born `needsProbe`, like a dropped file, so the app's probe makes its poster when the canvas opens.

A redraw replaces the whole drawing, so the builder keeps what matters itself: each card records where the layout put it (`planAt`) — a card somewhere else was moved by a person and keeps its place; each card records the name the builder gave it (`planName`) — a different name is a person's rename and stays; what the canvas learned about the same file (the probe's poster, size, colour, an unreadable outcome) and every key the builder does not own survive. A drawing identical to the canvas's is not written; a written redraw of the open canvas clears its undo history. A canvas with a live run on one of its cards is never redrawn (`BUSY`). A person's rename of a plan canvas's tab is replaced on the next redraw: the tab's name belongs to the plan (its section), not to the person.

**The chain of a take** (FR-CMP-04): `plan.takeChain { takeId }` (pure `chain.ts`) answers why a take looks the way it does — the slot, the prompt and model, the references (and whether the take used each), the start frame it was made from, the active rules in force for its part (`knowledge.rulesFor`), the checks that ran and the ones that did not (with why), every decision and note — and `unavailable` names a plugin that is off. The Inspector's **From the plan** section shows it on every card drawn from a plan, with **Open in Storyboard**.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| "In progress" comes from one in-memory store, `production/liveSlots.ts` (`markLive` / `clearLive` / `useLiveSlots`), and the Storyboard shows the plan Ctrl+Z undoes (`setActivePlan`) | The rows, the strip and the filter count read one set of slots with work running, so no view guesses it from takes; live work is a session fact and never stored. `plan.generate` is the only caller that marks a slot | Deriving it from takes with a "pending" status (a take that has not arrived is not always a run); a store per view |
| One canvas per script section (and per other section of slots), drawn whole from the plan | A section is the unit a person reviews; a whole ad on one canvas is hundreds of cards; a canvas drawn from one place never disagrees with the plan | One canvas per plan; agents wiring cards by hand |
| Reference cards per row: a slot gets its own card for each reference it uses | A row reads left to right (inputs → generator → takes) and no arrow crosses another row | One shared reference card with arrows fanning over the canvas |
| Positions kept on rebuild — the cards a person MOVED (`planAt` records where the layout put each card); the others follow the layout | A person's arrangement survives every redraw, while new columns (a third start frame) never collide with stale positions | Keeping every old position; dropping every position |
| A redraw carries over a person's rename (`planName`) and what the canvas learned about the same file | Each redraw replaces the whole drawing; a probe's poster and a rename must not be lost to it | Re-reading every file on every redraw; the plan's name always winning |
| A canvas with a live run on one of its cards is never redrawn (`BUSY`) | A run's settle must land on the card it started on | Redrawing under a run |
| Kept media (an imported kit's `asset` slots, `extra` takes) is never drawn; `plan.showTake` refuses it | It belongs to no slot's chain; an imported kit holds hundreds of uploads and copies | Drawing every take |
| An identical drawing is not written again | A repeated G must not churn saves or clear the open canvas's undo history | Writing on every call |
| A canvas drawn from a plan says so in `graph.get` and `workspace.list` (`derivedFrom`) | An agent must know a structure command will be refused before it tries one | Only the `DERIVED_CANVAS` refusal |
| "In progress" comes from one in-memory store, `production/liveSlots.ts` (`markLive` / `clearLive` / `useLiveSlots`), and the Storyboard shows the plan Ctrl+Z undoes (`setActivePlan`) | The rows, the strip and the filter count read one set of slots with work running, so no view guesses it from takes; live work is a session fact and never stored. Task L's `plan.generate` is the only caller that marks a slot | Deriving it from takes with a "pending" status (a take that has not arrived is not always a run); a store per view |
| The harness shapes are ONE protocol file of pure zod, `src/kernel/protocol/harness.ts` | Every harness plugin and every later task reads the same shapes; the kernel folder rule keeps them free of DOM, Tauri and plugin code | A schema file per plugin; plugins importing each other's types |
| `harness.ts` is imported by its own path and is not re-exported from the protocol barrel (`src/kernel/protocol/index.ts`) | Its names (`ScopeSchema`, `BindingSchema`, `Page` …) must not collide with the barrel's or with other parallel additions to it | Adding it to the barrel |
| The harness is four core plugins that talk only through commands and hub events | Each owns its data and can be switched off without breaking the others; the same doors serve a person and an agent | One big harness plugin; direct imports between them |
| The four are registered after the existing plugins, `replay` last | The provider `replay` registers comes after the existing provider, which stays the active one (the generation kit uses the first registered) | Registering `replay` earlier |
| A plan pins its playbook as a full frozen copy | An old plan reads the same when a new version arrives or the file is gone; a version is a promise | Storing only the id and version |
| Every ad category has a shipped playbook; the plugin never names a slot kind | A new category is a file, not code: rows, strip, canvas, validation, cut and checks read the frozen playbook (a picture part feeds the image generator, `video` / `line` the video generator) | A branch per category in the builder; a kind id in the Storyboard |
| The `plan` stage id is in every playbook (the revision's is labelled "Notes") | The plan gate decides when making may start (`canMake`); one id keeps that rule in one place | A playbook that names its own gate id |
| A metadata-only change to a shipped playbook is still a new version (`avatar-broll` v2 adds `projectCategories`; v1 is untouched) | A version is a promise: the "never registered again" rule holds for every byte, so no exception is needed | Editing v1 in place because "only metadata changed" |
| The revision `fix` kind has a `frame` part and its `video` does not wait for it (`after: []`) | The schema has no optional part; a revision redoes the clip from the note, and makes a frame only when the note asks for one | A required frame for every fix; a separate kind per fix type |
| A playbook names the project categories it opens (`projectCategories`) and the plugin hands them to a core seam | Core may not import the plugin (like the Library seam); a category opens exactly when a playbook can make its ads | Listing the categories in core; a setting per category |
| A playbook is a file with a version, and a version never changes once it exists | A changed recipe must not change a half-made ad | Editing a playbook in place |
| Fields that older records may lack carry a `.default()` | A stored record parses into the full shape; no migration is needed to add one | Optional fields everywhere; a migration per field |
| The plan store is read once per session and written through one lane | No index queries exist; agents dispatch in parallel and no change may be lost | A `getAll` per call; unserialized writes |
| An unreadable record is skipped and kept; an unreadable write is refused | Never delete user data; never store what cannot be read back | Deleting bad records; storing anything |
| A database opens on first use, never in `activate` | Activation must work on a host with no IndexedDB (the core-plugin test host has none) | Opening during activation |
| List answers are `Page`s, or say what they left out (`plan.list` answers `hiddenArchived`) | An agent must never mistake a partial answer for the whole | Silent truncation |
| Archive hides; nothing in the harness deletes a plan, a take, a mark or a record | The owner's rule: never delete user data | A delete command |
| A person's decision is a person-only command: `agentVisible: false` plus a handler guard that passes only `ui` and `keyboard` | The gateway hides it, and the guard also stops a plugin or a recipe | Hiding it from the gateway alone |
| The script gate (`gates.brief`) waits from the first moment | A person confirms which script this is before anything is planned or made | Trusting the pasted text |
| `plan.create` takes a script as text with headings OR as structured sections (`{ id, label, kind, text }`, kept as given); the replay demo plan sends a kit's structured script | A kit's sections (H1 … P12) are what its slots name; a heading parser knows only Hook / Body / CTA, so a kit's own `script.txt` gave one body section and a URL for a first line | A cleverer heading parser; writing the plan straight into the store from the replay plugin |
| The Storyboard and Knowledge tabs are fixed in their manifests (id, title, order, icon) apart from their bodies | The tab strip, orders and icons are settled once; a body can grow without touching them | Adding a tab together with its full body |
| The Storyboard windows its rows in house: fixed row heights, prefix sums, two binary searches, four rows of overscan (`windowing.ts`) | Every row's height is known from its slot kind, so a 400-slot plan mounts at most 14 rows with no list library | A list dependency for one list; mounting every row |
| The Storyboard has ONE player (one MediaView for the selected take); its thumbnails are stills | One decoder (I17); a hover clip per 72 px thumbnail would cost decoders and elements in every row | A hover video per thumbnail |
| The strip has a lane per hook and one Body lane, a track per timed slot kind inside a lane, and each track is one gradient element | Hooks are alternative openings over one shared body; b-rolls over avatar lines must not hide them; one element per bar would break the page's element budget | One lane for the whole ad; one element per bar |
| A check answers one of four words, and a check that could not run answers NOT CHECKED | A crash, a timeout or a missing worker must never read as PASS (FR-CHK-02) | A boolean pass; a missing check counting as a pass |
| A verdict keeps the file it checked (`subjectPath`); production's readers ignore a verdict whose file is not the take's own copy | `check.run` takes any subject: a hand-built subject naming a take but another (good) file would otherwise turn the take's honest FAIL into a PASS on the person's review screen | Trusting the take id alone; the verify plugin reading plans to check paths |
| A verdict also keeps what it judged against (`subjectExpect`); production's readers trust it only while that equals what `subjectsFor` builds for the take today (every defined field, the start frame's path in one spelling). An ignored verdict stays stored; a verdict without the field (stored before it existed) is judged by its path | An agent can give `check.run` the take's OWN path (`plan.get` returns it) with a forged aspect, length or no words, and a newer PASS, UNSURE or NOT_CHECKED would replace the honest FAIL; comparing with what the plan expects now also retires a verdict judged against a start frame that is no longer the approved one | The verify plugin reading plans; refusing subjects at `check.run` (it serves known examples and calibration too); deleting forged verdicts |
| The thresholds of a check are named parameters measured by calibration, not truths | Calibration shows how many bad examples a check let through, so a number can be changed on evidence | Hard-coding numbers inside the decision |
| A calibration that checked nothing is kept as `lastAttempt`, never as the accuracy | "0 of N right" from a missing worker would hide a real measurement (or "never measured") | Letting the latest calibration win |
| A `check.run` call is ONE run, however many takes and checks | Processes shows one row and one cancel; a take's checks queue behind the worker | One run per take |
| A check is a pure function of the worker's measurement, with the worker injected | Tests run without Tauri; each rule is read in one place | Calling the worker inside the rule |
| A black stretch is never also a frozen stretch | One fault, one verdict line (the scan reports each second once) | Reporting both |
| `Storyboard` and `Knowledge` are icon names in the host's curated map (Phosphor `FilmStrip` and `Brain`, imported per icon path) | A manifest names an icon as a string; the host resolves it | A raw component in a manifest |
| Every media record of an imported kit becomes a take | The kit is the record of what was made; dropping the 4K copies, cleaned pictures and uploads would lose work, and a take that is `extra` costs nothing | Importing only the approved files; a take per slot |
| A media item that no slot names becomes an `asset` slot | Every take needs a slot to hang on, and the importer must not invent b-roll or line slots it cannot prove | Dropping those records; a hidden "unplaced" bucket |
| An imported plan is read-only, its script confirmed at import time and every gate passed | A finished kit has already been through every gate; changing it would make the plan disagree with the folder it came from | An editable copy; gates left open |
| A mark's history is kept as marks (`was` entries first, then the current one) | "The latest mark wins" then reads the same as the kit's own page, and nothing a person decided is lost | Only the current mark |
| A reference's role is guessed from its name | The kit stores only a name and a path; the guess is a plain rule in one function (`guessRole`) and a person can see it in the plan | Asking, one reference at a time; no role |
| Knowledge imports arrive as `proposed`, whatever the file says | A rule nobody read must not steer an agent; a person accepts | Trusting the file's own status |
| A person binds a rule by choosing a rule kind and filling its blanks; the store refuses blanks that do not fit | Code can only enforce what it can read; a wrong blank is a rule that never runs | Letting an importer guess a rule kind; storing any blanks |
| A dropped knowledge record is kept, with status `dropped` | The owner's rule: never delete user data | A delete command |
| A conflict is found only between rules of the same rule kind and scope whose blanks name the same target (`setting.equals` setting, `number.max` metric, `prompt.maxWords` parts) and set different values | Code can compare only what it can read; two free sentences cannot be compared honestly | Comparing sentences by their words; comparing every rule kind (`prompt.forbids` lists add up, they do not disagree) |
| Two rules IN FORCE that disagree are both held back (`conflict`) and a person keeps one (`knowledge.settle`) | The code never picks a winner; an agent must not be told two contradicting rules | Keeping the older (or newer) rule active; letting an agent settle |
| A proposal that disagrees with an active rule is listed in the group but holds nothing back | A proposal does nothing while it waits (PLAN 7.3): otherwise an agent's proposal, or an imported pack, would switch a person's rule off | Holding the active rule back as soon as any proposal disagrees |
| The reconcile runs inside the repository's write lane after every write of records, and remembers which records IT held back (`meta.conflictMarks`) | Every write path (accept, update, drop, import, settle) is covered by one place; only the code's own holds are lifted when the disagreement is gone | Computing `conflict` at read time (a read must change nothing); lifting every `conflict`, also one a person set by hand |
| `knowledge.rulesFor` says how many rules it held back (`heldBack`) | An agent must know a rule exists that it was not given, and why | Hiding them silently |
| A product fact drives a check only when it is confirmed AND has evidence (`factUsable`); `knowledge.confirmFact` refuses a fact without evidence | A fact without a source is a guess; the owner's rule BR-06 | Trusting any confirmed fact; letting an agent confirm |
| Anyone may add a product fact, as a proposal; only a person sets up a brand, a product, an account or the cut | Agents read briefs and photos and can find facts; what a brand IS, and which account bills it, is a person's decision | Agents editing brand packs; facts only by hand |
| A brand's id is a slug of its name, and an account belongs to one brand | A name finds its brand whatever its case; `brandOfAccount` must have one answer for the money path | Free ids; an account shared by brands |
| A brand pack lives in its own store (`brands`, `broll-knowledge` v2), not as knowledge records | A pack is one document with products and facts, read and written whole | One record per fact |
| A lesson made from a note, a mark or a verdict carries `source.ref` "<kind>:<id>", and the same source answers the same proposal | The person is offered each note once; a dropped lesson does not come back | A new proposal per click |
| An accepted lesson becomes a rule by changing its kind (`knowledge.update` patch `kind`) | `rulesFor` hands out rules only; the person decides which lessons are rules | Handing out lessons as rules; a separate "promote" command |
| `knowledge.noteFired` is for plugins and the system only, and `ref` makes a count idempotent (the last 200 refs per rule) | A count is evidence about a rule: a person or an agent must not move it, and a re-run plan check must not count twice | Counting every call; agent-visible counting |
| An imported pack activates nothing: rules arrive proposed, a new brand's facts proposed, its accounts and cut left for a person, an existing brand never overwritten (a proposal record says what the pack held) | Rules are shown before they are written (TRV-132); an account ties money to a brand | Importing a pack's statuses; merging into an existing brand |
| A pack carries a fact's evidence path but not its stored picture (handle) | A handle names this computer's blob store; on another computer it would point at nothing | Copying the bytes into the pack |
| A pack or skill file already at the path is refused unless `replace: true` | Never destroy a file by accident; the save dialog has already asked the person | Writing over silently |
| Only a person may replace a file: `replace: true` from any other source is `FORBIDDEN`, and an agent that finds a file at its path is told to pick a new name or ask a person (`checkReplace`, one helper for both exports) | The app may write anywhere on the disk, so an agent with `replace` could write over a project's `package.json` or a person's notes — the never-delete-user-data rule; a person's save dialog has already asked them | Hiding both exports from agents (the plan makes them agent-visible, and writing a NEW file harms nothing); a folder the exports must stay inside |
| Only the brief and plan gates block generation; later gates are checkpoints with blockers | The script and the plan are what everything is made from; later gates record a person's yes | Every gate blocking the next stage |
| Trust is per stage and an agent's pick is never an approval without it | A person's yes stays a person's; one trusted phase must not trust the money phases | A plan-wide switch; agents approving and being flagged later |
| A proposal is stored whole or not at all, and the answer lists every fault | An agent fixes a plan in one round; a half-stored plan would make the Storyboard and the next check disagree | Storing the valid slots and refusing the rest; answering the first fault only |
| Warnings (`SAME_IDEA_TWICE`, `KNOWLEDGE_OFF`) never block | Advice must not stop work; a missing knowledge plugin is a fact to say, not a reason to refuse | Treating every fault as blocking |
| The script check compares words, not text: lower case, apostrophes dropped, other marks as spaces | Slots may cut a sentence anywhere; only the words must come back in order | Comparing raw strings; comparing sentence by sentence |
| Undo of plan edits is an in-memory history (50 deep) behind the provider id `plan`, owned by the Storyboard tab | The plan is stored; undo is a session's convenience, like the Studio's | Persisting history; a snapshot per field |
| Only a person undoes or redoes a plan edit: the `plan` provider refuses (`FORBIDDEN`, nothing moves) every `history.undo` / `history.redo` whose source is not `ui` / `keyboard` | The undo writes the plan straight back, past `refuseRewrites`, the gate re-open and the checks: an agent could patch (the gate re-opens), undo (the plan reads as the person passed it), wait for the person's pass and redo its edit into force behind it | Running an undo through `plan.patch`'s checks (an undo of a person's own edit must not be judged as an agent's); a separate undo stack per source; hiding `history.undo` from agents (it serves the canvas too) |
| The plan generates through the same transports as the canvas (`transportFor(plan.provider)`, `batchVia`, the kit's job queue, `storePicture` / `storeGeneratedVideo`) | One door for every maker: the same providers, queue width, cancel and stored shapes; a replayed take and a real one are stored alike | A second generation path in the production plugin |
| ONE run per `plan.generate`, ONE request per slot asking for all its takes | Processes shows one row with one cancel; a ×2 is one provider request, as on the canvas | A run per slot; a request per take |
| `plan.generate` is `risk: "spend"`, priced per slot with `quoteFor` and summed with the plan's id; its price asks the same refusals as the handler | No paid request without an amount a person approved (FR-PAY-03, NFR-SAFE-02); the plan's own budget pays first; a frame no person approved must not read as a money question | Pricing afterwards; refusing only in the handler |
| The price PINS the batch: `plan.generate`'s price keeps what it prepared (the slots, the counts, the transport and the engine mode, read at one moment) under the dispatch's params object, and the handler sends exactly that | Between a second preparation and the first, the slots that need work could grow (a run ending, a person's edit) and the handler would send requests the gate never priced or held; a job priced in placeholder mode must not reach the provider | Preparing again in the handler; refusing when the handler's total exceeds the quote |
| The handler reads the live slots again and marks its own live in ONE synchronous block, before anything awaits | Two dispatches for the same slots can both pass the price; only the first gets past the block, the second answers `BUSY` and its hold is released (NFR-SAFE-02) | A lock around the whole command; trusting the price's check |
| A request's key names its run: `plan:<plan>:<slot>:<part>:<run>:<first take>`; a request that failed as a whole leaves a `failed` take for each take it asked for | The provider answers the same key with the same job, so a key without the run made every retry after a whole failure get the failed job back; failed takes show the failure in the Storyboard and move the numbering | The take number alone in the key; storing nothing for a failed request |
| A plan is reached only from its own project (`planOf.ts`): every `plan.*` command that names a plan or a take answers `NOT_FOUND` for another project's | With project A open, an agent could generate, propose, patch, gate or clear marks on B's plans, and A's budget would pay for B's work; "not found" says nothing about the other project | Checking only in `plan.list`; a separate `WRONG_PROJECT` refusal |
| An agent's stored plan edit after a person passed the plan gate puts the gate back to waiting (`requestedBy: "agent"`) | A person's yes is about the plan they saw; new slots, prompts or models from an agent need the person's look before anything is made | Freezing the plan after the gate; letting the yes cover any later edit |
| An agent may not remove a slot a person approved work on, nor change its kind, prompts, models or words (`FORBIDDEN`); a trust approval protects nothing | Those fields made the approved take: rewriting them would make the approval about something else, and removing the slot would drop the person's work | Refusing every agent edit of an approved slot (its idea or references may still be refined); a warning only |
| A take records its share of the request's quote as its `cost` | The take is what a person reviews; the shares add up to what the spend book recorded | A cost on the run only |
| A take's bytes are stored once, plus ONE disk copy under `<appData>/production/takes/` (desktop app) | The Python worker that checks a take reads files — the one documented second copy | Checking from the blob store; no checks for generated takes |
| The new takes are checked when the run ends, each part with the checks its playbook part names | Every arriving take is judged with exactly its checks; plugins talk only through commands (`check.run`) | Every check on every take; importing the verify plugin |
| The run sends its takes to the checks with its OWN plan (`sendTakesToChecks`, the body of `plan.runChecks`), never by dispatching `plan.runChecks` | `plan.runChecks` reaches only the open project's plans: a person who switched projects while a run went got `NOT_FOUND` and the new takes were never checked. The run was started on the open project's plan, so its own plan is the right one | A hidden `projectId` parameter on `plan.runChecks` (an agent could reach another project with it); re-checking on the next project switch |
| The first cut is the approved take of each timed slot's last part, in script order with the hooks first, as long as the slot's words, on a NEW Studio timeline | The cut follows the script; hooks are alternative openings; the Studio owns timelines, reached by command (`studio.createSequenceFromMedia`) | Every take; the takes' full length; writing a timeline from the plan |
| The replay provider is `neverActive` and `simulated`, and replays by slot first, then alias, then prompt, then the closest words | The demo must not take the canvas over, must show the spend flow honestly, and must give each slot its own recorded takes | A test-only code path; making replay the default provider; random recordings |
| A note is its own record (`notes` store) with a state, answered by a command; a person's redo words become a `redo` note, an agent's stay on its mark | An agent must be able to list what it still owes and say what it did; a mark is a decision, not a conversation; an agent does not owe itself an answer | Notes as marks of kind `note`; every redo mark's words as a note |
| The brief and the reference ads are per-project records in the plan store; only a person sets the brief | One box of instructions per project, which an agent reads with `plan.brief`; the client's brief is a person's material | A field on each plan; agent-written instructions |
| Claims live in memory per agent session, with a time to live (600 s, at most an hour); a person and the app are never blocked; an agent call with no session id cannot claim and is refused by every claim | A claim is a session fact (like live slots): a crashed agent's claim ends by itself; the person owns the plan; an agent without a session is still an agent | Stored claims; claims that block a person; claims without an end; treating a sessionless agent as a person |
| A paid command asks the claims in its price step (the price context carries the calling agent) and again in the handler's synchronous block | A refusal must come before anything is held; the second ask closes the gap between the price and the handler | Asking only in the handler (the hold would be taken first) |
| `plan.repair` registers through the plan maker of `generate.ts` (`registerPaid`) | ONE door for paid plan work: the same price rule, pinning, claims, account check and live-slot block, never a second copy to drift | A second paid command with its own price and handler |
| An agent's repairs are counted per slot and part since the last person mark; once they reach the playbook part's `repairs` (default 2) the part waits for a person — the agent's repairs and its `plan.generate` of the part are refused, read from the count itself | An agent must not keep paying for a part after its repairs, by any door; any person's mark is a decision that hands the part back | Counting forever; a waiting rule read from the stored flag alone (an agent's `plan.generate` went on until a third repair was refused); counting a person's repairs |
| The slot's `needsPerson` flag is written in the background when the agent's repair that reached the limit ends failed (no file, or a FAIL verdict), never in a price | A price is a quote: it answers and changes nothing; the person sees the waiting slot as soon as the last repair failed | Writing the flag in the price step when a try is refused; no stored flag (the person would not see why the agent stopped) |
| A paid request in doubt (an intent with no outcome in the ledger, `spend.unfinished`) blocks an agent's re-send of that slot's part until a person resolves it | The provider may have made, and charged for, what was asked; sending again could pay twice | Re-sending with a new key; blocking a person (they see it in Activity) |
| Clearing a reference's fault stamps the record (`clearedAt`, `clearedBy`) and keeps it; marking it again keeps the cleared records | Nothing deletes a person's record; the history of a reference's faults stays readable | Removing the `faulty` field on a clear; overwriting a cleared record |
| `needsPerson` and `faulty` are app flags on the plan, carried across `plan.propose`, `plan.patch` and undo (`carryAppFlags`) and never part of a plan edit | A proposal or an undo must not clear a refusal or a fault a plan edit knows nothing about | Separate stores for two flags; letting an edit drop them |
| The account check runs in the price step; it passes with a warning when the provider cannot say its account or the knowledge plugin is off | A refusal must come before anything is held; the provider contract's `account()` is optional, and a missing plugin must not stop all work | Refusing whenever the account is unknown; checking in the handler |
| A recovered plan request is written by the same take writer (`takeOf`) as `plan.generate`, numbered after the part's takes so far, never placed twice | A recovered take must look like any other; failed takes of the same key stay (nothing is deleted) | A separate writer; reusing the key's take number |
| Production reports the fired and broken counts (`ruleCounts.ts`, `knowledge.noteFired`); `checksBridge.ts` is not involved | The plugins talk through commands and events; the bridge stays the checks' door | Counting in the verify plugin; counting on every re-read of a verdict |

## Rules that must hold

- The harness plugins never import each other; they use `ctx.commands.dispatch` and hub events.
- `src/kernel/protocol/harness.ts` imports only `zod`, `./media` and `./commands` (for `COMMAND_SOURCES` and `PRICE_UNITS`) (`tests/kernelImports.test.ts`).
- Every write to `broll-production` goes through the plan repository and announces `plan.changed`; read-modify-write goes through `updatePlan`.
- Nothing is deleted: archive hides; an unreadable record is skipped and stays in the store.
- A playbook version never changes once it exists; a plan reads only its frozen copy.
- `activate` never opens a database and never awaits one (`tests/pluginHost.test.ts` activates every core plugin on a host without IndexedDB).
- A person-only command is `agentVisible: false` AND guarded by `personOnly` in its handler.
- Nothing provider-specific in the harness plugins (I15, `tests/providerIsolation.test.ts`): they say "the provider", never a provider's name.
- Every `plan.*` command has a row in `docs/handbook/command-catalog.md` with `*(plugin: production)*` (`tests/commandCatalog.test.ts`).
- No paid request goes out without an approval record: `plan.generate` is `risk: "spend"` and priced before it runs (`tests/planGenerate.test.ts`).
- The plan generates only through `transportFor` (never a provider's own module), and the replay provider never becomes the active provider (`tests/replay.test.ts`).
- `markLive` is written only by `plan.generate`, in the handler's first synchronous block; every slot it marks is cleared when its request ends.
- Every `plan.*` command that names a plan or a take resolves it through `planOf.ts`; a plan of another project is `NOT_FOUND` (`tests/planScope.test.ts`). A `plan.generate` run checks its own plan's takes when it ends, whatever project is open (`tests/planChecksAfterSwitch.test.ts`).
- Only a person (`ui` / `keyboard`) undoes or redoes a plan edit; an agent's `history.undo` / `history.redo` on the `plan` history is `FORBIDDEN` and changes nothing (`tests/planScope.test.ts`).
- A verdict stands for a take only when it checked the take's own copy against what the plan expects of the take today (`verdictOfTake`, `tests/verdictSubject.test.ts`).
- `plan.generate` sends exactly the batch its price prepared (`tests/planGenerate.test.ts`).
- Every paid plan command registers through the plan maker (`registerPaid`): `plan.generate` and `plan.repair` share one price rule, one pinning and one synchronous block (`tests/productionRepair.test.ts`).
- A claim never blocks a person; a slot another agent claimed refuses an agent's work on it before anything is held (`tests/productionRepair.test.ts`).
- An agent repairs a part at most `repairs` times (default 2) since a person last marked it; from then on its `plan.generate` of that part is refused too, and a paid request of the part in doubt refuses both (`tests/productionRepair.test.ts`).
- A price writes nothing: a refusal found there is thrown, and the `needsPerson` flag is written in the background.
- A job on another brand's account is refused in the price step, before any hold (`tests/productionAccounts.test.ts`).
- Only a person closes a note, sets the brief or clears a reference's fault; nothing deletes a note, and a cleared fault keeps its record (`tests/productionNotes.test.ts`, `tests/productionRepair.test.ts`).
- A canvas drawn from a plan is written only by the plan builder, through `upsertDerivedCanvas`; its every card and arrow comes from the plan (`canvas/build.ts`), never by hand. The same plan always gives the same graph.
- The builder never redraws a canvas while one of its cards has a live run.
- Every write of knowledge records ends with the conflict reconcile in the same write lane; `knowledge.rulesFor` never hands out a rule whose status is `conflict` (`tests/knowledgeLoop.test.ts`).
- Only a person settles a conflict, sets up a brand, a product or an account, or confirms a fact; a fact without evidence is never usable (`tests/knowledgeBrands.test.ts`).
- An imported pack activates nothing (`tests/knowledgeLoop.test.ts`).
- Only a person replaces a file with a pack or a skill file: `replace: true` from any other source is `FORBIDDEN`, and nothing is written over (`tests/knowledgeLoop.test.ts`).

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/kernel/protocol/harness.ts](../../src/kernel/protocol/harness.ts) | The shared shapes: words, playbooks, the plan of record, takes, marks, checks, knowledge, rule kinds, pages, helpers. |
| [src/plugins/production/manifest.ts](../../src/plugins/production/manifest.ts) | The Storyboard tab, the `plan.*` command names, the docs. |
| [src/plugins/production/index.ts](../../src/plugins/production/index.ts) | `activate`: the repository, the tab, the commands, the feed, the user's playbooks. |
| [src/plugins/production/repo.ts](../../src/plugins/production/repo.ts) | `createPlanRepo`, `PRODUCTION_DB`, `PRODUCTION_DB_SCHEMA`, `PLAN_CHANGED`, `PlanRepo`. |
| [src/plugins/production/planOf.ts](../../src/plugins/production/planOf.ts) | `planOf`, `locateTake`, `openProjectOf`: a plan or a take of the OPEN project only. |
| [src/plugins/production/verdicts.ts](../../src/plugins/production/verdicts.ts) | `expectsOf` + `verdictOfTake`: a verdict speaks for a take only when it checked the take's own file against what the plan expects of it today. |
| [tests/verdictSubject.test.ts](../../tests/verdictSubject.test.ts) | The runner keeps the checked file and expectations; a verdict on another file, or with forged expectations on the take's own file, never replaces the take's own. |
| [src/plugins/production/playbooks.ts](../../src/plugins/production/playbooks.ts) | `bundledPlaybooks`, `allPlaybooks`, `latestPlaybook`, `findPlaybook`, `registerPlaybook`, `playbookFaults`, `userPlaybooks`. |
| [src/plugins/production/playbooks/](../../src/plugins/production/playbooks/) | The five bundled playbook files. |
| [src/projects/categorySource.ts](../../src/projects/categorySource.ts) | The category seam: `setPlaybookCategories`, `enabledCategories`. |
| [src/plugins/production/script.ts](../../src/plugins/production/script.ts) | `parseScriptText`, `scriptFromSections`, `sentencesOf`. |
| [src/plugins/production/commands.ts](../../src/plugins/production/commands.ts) | `registerPlanCommands`: `plan.list`, `plan.get`, `plan.playbooks`, `plan.create`, `plan.archive`. |
| [src/plugins/production/kit/](../../src/plugins/production/kit/) | The kit importer: `readKit.ts` (plugin-fs reader), `importKit.ts` (pure mapping), `commands.ts` (`plan.importKit`). |
| [src/plugins/production/validate.ts](../../src/plugins/production/validate.ts), [planOps.ts](../../src/plugins/production/planOps.ts), [planHistory.ts](../../src/plugins/production/planHistory.ts), [planCommands.ts](../../src/plugins/production/planCommands.ts) | The plan check (pure), the plan edit ops (pure), the undo history `plan`, and `plan.propose` / `plan.validate` / `plan.patch`. |
| [tests/validate.test.ts](../../tests/validate.test.ts) | One test per blocking fault, the commands, the gates and undo. |
| [src/plugins/production/summaries.ts](../../src/plugins/production/summaries.ts) | `PlanSummarySchema` / `planSummary`, `PlaybookSummarySchema` / `playbookSummary`. |
| [src/plugins/production/guards.ts](../../src/plugins/production/guards.ts) | `personOnly`. |
| [src/plugins/production/ui/](../../src/plugins/production/ui/) | The Storyboard tab: `StoryboardView.tsx` (the tab), `PlanHeader.tsx`, `AdStrip.tsx`, `FilterBar.tsx`, `SlotRow.tsx`, `TakeThumb.tsx`, `CheckChips.tsx`, `Player.tsx`, the two dialogs, `storyboard.css`; `storyboardStore.ts` (its state and reads), `derive.ts` (pure: rows, strip, counts, chips, selection, the element budget), `windowing.ts` (pure: `visibleRange`), `actions.ts` (the person's questions before a command), `feed.ts` (the plan feed). |
| [src/plugins/production/canvas/build.ts](../../src/plugins/production/canvas/build.ts), [canvas/write.ts](../../src/plugins/production/canvas/write.ts), [canvasCommands.ts](../../src/plugins/production/canvasCommands.ts) | The canvas drawn from the plan: `buildSectionGraph`, `drawnSections`, `chosenTake`, `movedPositions`, `carryOver`, `sameDrawing` (pure); the writer `createCanvasWriter` (`buildCanvases`, `existingDrawing`); `plan.buildCanvas`, `plan.showTake`, `plan.takeChain`. |
| [src/plugins/production/chain.ts](../../src/plugins/production/chain.ts), [ui/ChainSection.tsx](../../src/plugins/production/ui/ChainSection.tsx) | The chain of a take (`takeChain`, `TakeChainSchema`, pure) and the Inspector's "From the plan" section. |
| [tests/planCanvas.test.ts](../../tests/planCanvas.test.ts) | The builder, a rebuild on an open and a closed canvas, BUSY, `plan.showTake`, the `derivedFrom` an agent reads, the chain, the real EL WK 41 kit when present. |
| [src/plugins/production/surface.ts](../../src/plugins/production/surface.ts) | The `plan.storyboard` key surface and `armStoryboard` (the surface and the Storyboard's reloads). |
| [tests/storyboard.test.ts](../../tests/storyboard.test.ts) | The rows, the strip, the windowing, the element budget, the filters and the selection moves. |
| [src/plugins/verify/](../../src/plugins/verify/) | The verify plugin: `checks/` (the four checks and their registry), `runner.ts` (`judge`, `runBatch`), `calibrate.ts`, `repo.ts` (`broll-verify`), `model.ts`, `io.ts` (the real worker jobs), `commands.ts` (`registerCheckCommands`). |
| [tests/verify.test.ts](../../tests/verify.test.ts) | The four checks, NOT CHECKED, calibration and the commands, with a fake worker. |
| [src/plugins/knowledge/](../../src/plugins/knowledge/) | The knowledge store (`repo.ts`), the `knowledge.*` commands, the importers, `scope.ts`, `binding.ts`, the starter pack, the Knowledge tab (`ui/`) and its `knowledge.view` key surface. |
| [tests/knowledge.test.ts](../../tests/knowledge.test.ts) | The knowledge store, importers, accept guard, rulesFor and rule-kind checks (fixtures in `tests/fixtures/knowledge/`). |
| [src/plugins/knowledge/brands.ts](../../src/plugins/knowledge/brands.ts), [conflicts.ts](../../src/plugins/knowledge/conflicts.ts), [lessons.ts](../../src/plugins/knowledge/lessons.ts), [packs.ts](../../src/plugins/knowledge/packs.ts) | Brand packs and product truth; `findConflicts` / `reconcileConflicts` and `knowledge.conflicts` / `settle`; the lesson loop and the fired / broken counts; packs and skill files. |
| [tests/knowledgeBrands.test.ts](../../tests/knowledgeBrands.test.ts), [tests/knowledgeLoop.test.ts](../../tests/knowledgeLoop.test.ts) | Product truth and the v2 upgrade; conflicts, the lesson loop and packs. |
| [src/plugins/production/generate.ts](../../src/plugins/production/generate.ts) | `registerGenerateCommands`: the plan maker (`basis`, `request`, `finish`, `registerPaid`), `plan.generate`, the take writer `takeOf`, and the registration of the two below. |
| [src/plugins/production/notes.ts](../../src/plugins/production/notes.ts) | `noteRecord` (the one note maker) and the notes, brief and reference-ad commands. |
| [src/plugins/production/claims.ts](../../src/plugins/production/claims.ts) | The in-memory claims, `checkClaims`, `claimedByOthers`, `plan.claim` / `release` / `claims`. |
| [src/plugins/production/repair.ts](../../src/plugins/production/repair.ts) | `plan.repair` (through the plan maker), `flagIfRepairsUsed` and `armNeedsPerson` (the background flag: set on a failed last repair, cleared on a person's mark). |
| [src/plugins/production/requestKeys.ts](../../src/plugins/production/requestKeys.ts) | The plan request key (`planKey`, `parsePlanKey`), `slotsInDoubt` (read through `spend.unfinished`) and `inDoubtError`. |
| [src/plugins/production/faulty.ts](../../src/plugins/production/faulty.ts) | `takesMadeFrom` (pure), `plan.markReferenceFaulty`, `plan.clearReferenceFault`, `plan.takesFromReference`. |
| [src/plugins/production/accounts.ts](../../src/plugins/production/accounts.ts) | `accountGuard`: the brand account check of a paid plan command. |
| [src/plugins/production/resume.ts](../../src/plugins/production/resume.ts) | `armPlanResume`: a recovered plan request becomes takes (`registerRequestResume("plan:")`). |
| [src/plugins/production/ruleCounts.ts](../../src/plugins/production/ruleCounts.ts) | `noteRulesFired` and `armRuleCounts`: the fired and broken counts of the lesson loop. |
| [tests/productionNotes.test.ts](../../tests/productionNotes.test.ts), [tests/productionRepair.test.ts](../../tests/productionRepair.test.ts), [tests/productionAccounts.test.ts](../../tests/productionAccounts.test.ts) | Notes, the brief and the v2 upgrade; claims, the repair loop and faulty references; brand accounts and a recovered request. |
| [src/plugins/production/checksBridge.ts](../../src/plugins/production/checksBridge.ts) | `subjectsFor` (pure), `sendTakesToChecks` (the body a generation run calls with its own plan) and `plan.runChecks`. |
| [tests/planChecksAfterSwitch.test.ts](../../tests/planChecksAfterSwitch.test.ts) | A run's new takes are checked even after the person switched projects while it went. |
| [src/plugins/production/cut.ts](../../src/plugins/production/cut.ts) | `cutList` / `cutPlan` (pure) and `plan.cut`. |
| [tests/planGenerate.test.ts](../../tests/planGenerate.test.ts) | A take keeps what made it, the spend gate on the plan, the batch sent equals the batch quoted, a second dispatch is BUSY, a failed request's take and new key, the frame rule, the first cut's order. |
| [tests/planScope.test.ts](../../tests/planScope.test.ts) | A plan of another project is not found; an agent's edit re-opens the plan gate; only a person undoes or redoes a plan edit; a slot a person approved work on is the person's. |
| [src/plugins/replay/](../../src/plugins/replay/) | The replay plugin: `recorded.ts` (pure: `indexKit`, `chooseRecording`, `slotsFromKit`), `provider.ts` (the kit reader, the `neverActive` `simulated` provider, `armReplayProvider`), `commands.ts` (`replay.status`, `replay.newDemoPlan`, `replay.proposePlan`). |
| [tests/replay.test.ts](../../tests/replay.test.ts) | The recordings, the provider contract, the active provider unchanged, the owner's real kit when present. |
| [tests/kitImport.test.ts](../../tests/kitImport.test.ts), [tests/fixtures/kit-mini/](../../tests/fixtures/kit-mini/) | The importer on a small synthetic kit, the real EL WK 41 folder when present, and the command. |
| [tests/harness.protocol.test.ts](../../tests/harness.protocol.test.ts), [tests/playbooks.test.ts](../../tests/playbooks.test.ts), [tests/production.plugin.test.ts](../../tests/production.plugin.test.ts) | The protocol, the playbooks and pinning, the plugins through the real host. |

## Things that trip people up

- **A take written by a second repository does not show.** The repository reads each store once per session; write through the plugin's own repository (every `plan.*` command gets it), or read in a new session.
- **Changing a playbook throws.** Every playbook handed out is deep-frozen; copy it first (`structuredClone`).
- **`putPlan` twice on the same object.** Each put answers the stored plan with its new `rev`; write the next change on that answer, or use `updatePlan`.
- **The plugin, the namespace and the database have three names.** The plugin is `production`, its commands are `plan.*`, its database is `broll-production` (the host only lets a plugin open `broll-<pluginId>…`).
- **A title line lands in a section called `PRE`.** Text before the first heading of a script that has headings is kept there (kind `other`), never taken for spoken words.
- **An agent's `plan.archive` is refused.** It is a person's decision by design (`REJECTED`, "Only a person can archive a plan in the app.").
- **An imported plan has far more takes than a made one.** Every media record is a take, so 4K copies, cleaned pictures and uploads are takes of part `extra`; filter on `part` before counting picks.
- **`plan.create` on the project gate.** Plans belong to a project: it answers `NOT_AVAILABLE` until one is open; `plan.playbooks` works everywhere.
- **A Storyboard thumbnail is only a coloured box.** The card media layer never reads a file from disk as a picture: a take that is only a file (an imported kit's) shows its colour until a picture of it is stored; the player plays the file itself.
- **A Storyboard key does nothing.** It needs a selected take (↓ selects a slot and its take), its command must be registered, and the plan must not be read-only — an imported kit refuses every mark (a refusal is a toast).
- **A card added to a plan's canvas is refused.** The canvas is drawn from the plan (`DERIVED_CANVAS`): change the plan (`plan.patch`) and build again (`plan.buildCanvas`). Moving, renaming and data edits stay free and survive the redraw.
- **`plan.buildCanvas` answers BUSY.** A card on that canvas has a live run — often the probe reading a file the first time the canvas opened. Build again when Processes shows the run finished; `plan.showTake` still opens a take whose card is already there.
- **A plan's canvas has no kit uploads on it.** Kept media (an imported kit's `asset` slots and `extra` takes) is never drawn; it stays in the Storyboard.
- **A Storyboard row has fewer takes than the plan.** A part line shows a window of four takes; ‹ › and → ← walk the rest. Every take is in the row's model.
- **The plan gate went back to waiting.** An agent changed the plan (`plan.propose` / `plan.patch`) after a person passed it; the person passes it again (the answer said `reopenedGate: "plan"`).
- **An agent's `plan.patch` is FORBIDDEN on one slot.** A person approved work on it: its kind, prompts, models and words are the person's (its idea, references, timing are not). The person clears the approval, or makes the change.
- **A plan id answers NOT_FOUND although the plan exists.** It belongs to another project: open that project first.
- **A thumbnail says "failed".** The provider made nothing for that take (its words are in the tooltip and `settings.error`); the next `plan.generate` makes the slot again with a new request.
- **`plan.generate` answers "Nothing to make".** Without `slotIds` it only makes the slots whose part has no take yet or was sent back; pass `slotIds` to make more takes of a slot.
- **An agent's `plan.generate` of frames runs, its videos ask for money.** The replay provider's pictures cost 0 credits by default (`creditsPerImage`), a clip 10 (`creditsPerVideo`): the video request needs an approved amount (`spend.approve` is a person's).
- **A generated take was never checked.** Only a take with a disk copy is checked, and only the desktop app writes one; the `plan.runChecks` answer's note says how many were left out.
- **A verdict is in `check.verdicts` but not on the Storyboard.** It checked another file, or was judged against other expectations than the plan's for the take today (a hand-made `check.run`, or a start frame approved since): it stays stored and is not shown. `plan.runChecks` checks the take again against what the plan expects now.
- **An agent's `history.undo` answers `FORBIDDEN`.** The active surface is the Storyboard: only a person undoes a plan edit. An agent changes the plan with `plan.patch`.
- **A rule a person accepted is missing from `knowledge.rulesFor`.** Another active rule of the same kind and scope sets the same thing differently: both are held back (`heldBack` counts them). Keep one in Knowledge → Conflicts.
- **`knowledge.confirmFact` answers NOT_READY.** The fact has no evidence: give `evidence { from, path?, validFrom? }` with the call.
- **An imported brand has no accounts.** A pack never ties an account to a brand; a person sets them (Knowledge → Brands). The brand's proposal record lists what the pack named.
- **An agent's `plan.generate` answers BUSY "Claimed by another agent until …".** Another session claimed the slot (`plan.claims`); work on another slot or wait for the time it names. A person is never blocked.
- **An agent's `plan.repair` answers "Two repairs are used; the slot waits for a person."** The part waits for a person's mark (approve, send back, clear); after it the agent's count starts again. The agent's `plan.generate` of that part is refused too — from the moment its second repair was made, before any flag shows.
- **An agent's `plan.repair` or `plan.generate` answers "… has a paid request whose ending is not known; a person must resolve it in Activity first."** The app closed (or the connection broke) after a request of that part may have left; a person resolves it in the Activity tab (`spend.resolve`), then the agent may go on.
- **`plan.repair` answers "Only a failed take is repaired." for a bad take.** Only a FAIL verdict that stands for the take counts; without the checks (the verify plugin off, or no disk copy outside the desktop app) nothing is repaired — send it back (`plan.redo`) instead.
- **`plan.generate` answers REJECTED about an account.** The plan's brand may not use the account the provider is signed in to; a person switches the provider's account or adds it to the brand (Knowledge → Brands). An answer with `warnings` ran without the check.
- **A recovered take has no `madeBy`.** The ledger keeps the request, not who asked; the take keeps its request key and run.
- **The replay provider is not in the canvas's model picker.** It is never the active provider; only a plan whose provider is `replay` uses it.
- **`replay.proposePlan` stores nothing.** A kit made before a rule may break it (one prompt over the playbook's 60 words is enough): the proposal is refused whole, the answer names the fault and carries the `slots` as built — fix that slot and hand them to `plan.propose`. The demo plan's script comes from the kit's structured script, so its sections are the kit's own and the word-for-word check judges the kit's slots; a kit with only a `script.txt` with no recognised headings (`Hook 1:`, `Body`) is read as one body section, and then no section's words are checked against the slots.

## Terms for the glossary

- **Harness** — the production layer of the app: the plan of record and everything built around it.
- **Plan of record** — the one record of one ad: script, references, slots, gates, trust switches and its frozen playbook.
- **Playbook** — the recipe of one ad category, a file with a version.
- **Pinning** — a plan keeps the playbook version it started with, as a frozen copy.
- **Stage** — a step of a playbook; a gated stage stops the work until a person passes it.
- **Gate** — a point where the work stops until a person says yes.
- **Script gate** — the first gate: a person confirms the script before anything is planned.
- **Slot** — one thing the ad needs at one place in the script.
- **Slot kind** — a playbook's type of slot, with its parts and the reference roles it accepts.
- **Kit** — the folder of a finished ad in the project standard `project/1`; `plan.importKit` reads one.
- **Part** — something made for a slot: image, start frame, end frame, video, avatar line, extra.
- **Take** — one attempt at a part, stored with what made it.
- **Mark** — a decision about a take, and who made it.
- **Reference role** — what a reference is for: cast, product, place, style or master.
- **Pick** — an agent's or a person's suggestion of a take; not an approval.
- **Verdict** — a check's answer about one take, with its evidence.
- **Knowledge record** — a fact, a rule or a lesson, with a scope and a binding.
- **Rule kind** — a rule written as code with blanks.
- **Page** — a list answer that says how many exist, how many it returned and how to get the rest.
- **Plan repository** — the production plugin's only door to its database.
- **Write lane** — the queue that runs the plan store's writes one at a time.
- **Person-only command** — a command hidden from agents and refused for every source but the app's UI and keyboard.
- **Storyboard** — the tab that shows one plan on one screen: a row per slot, the ad to scale, the checks and one player.
- **The ad to scale** — the Storyboard's strip: a lane per hook and one Body lane, a bar per timed slot as wide as its seconds, coloured by its state.
- **Part state** — where one part of one slot stands: nothing yet, in progress, to review, picked, approved or redo.
- **Windowing** — mounting only the rows on screen and a few around them, so a long list costs the same as a short one.
- **Request** — what `plan.generate` sends the provider for one slot: prompt, model, references or start frame, and how many takes.
- **Disk copy** — a take's bytes written a second time as a file, for the worker that checks it.
- **First cut** — the approved takes of the timed slots, in script order, on a new Studio timeline.
- **Replay provider** — a generation provider that answers with the takes a past ad recorded, at a simulated cost.
- **Recording** — one file of a past ad that a request could have made: a picture or a clip of an item and part.
- **Canvas drawn from a plan** — a canvas the plan builder writes whole, one per section of the plan; it refuses cards and arrows added by hand.
- **Kept media** — an imported kit's uploads, copies and cleaned pictures (its `asset` slots and `extra` takes); never drawn on a canvas.
- **Chain of a take** — why a take looks the way it does: its slot, prompt and model, references and start frame, the rules in force, the checks that ran and did not run, the notes.
- **Subject path** — the file a check looked at (`Verdict.subjectPath`); a verdict on another file than the take's own copy never stands for the take.
- **Subject expectations** — what a check judged against (`Verdict.subjectExpect`, the subject's `expect`); a verdict judged against other expectations than the plan's for the take today never stands for the take.
- **Brand pack** — what the app knows about one brand: products, their facts, the provider accounts, how its ads are cut (`brand/1`).
- **Product truth** — the facts about a brand's products, each with its evidence; only a confirmed fact with evidence may drive a check.
- **Evidence** — what shows a fact is true: which photo, from whom, valid from when.
- **Rule conflict** — two rules of the same kind and scope that set the same thing to different values; held back until a person keeps one.
- **Lesson loop** — a note or a failed check becomes a proposed lesson, a person makes it a rule, and the app counts how often it fired and was broken.
- **Pack** — a `pack/1` JSON file of active rules and brand packs for another computer; reading one activates nothing.
- **Request key** — a plan request's idempotency key, `plan:<plan>:<slot>:<part>:<run>:<first take>`: a retry in a new run is a new request.
- **Note** — a record that must be answered: from the client, the person, a redo mark's words, an agent or a check; open, answered, done.
- **Brief** — one project's client brief and one box of instructions for the agent.
- **Reference ad** — a finished ad to learn from, kept as a record with its shots, words and beats.
- **Claim** — an agent session's hold on slots, so another agent's work on them is refused until it ends.
- **Repair** — one new take of a failed take's part with a changed prompt, model or references for that request only; an agent may repair a part twice.
- **Faulty reference** — a reference marked wrong; every take made from it is listed.
- **Recovered request** — a paid request the app closed on, whose result comes back when a person asks the provider.
