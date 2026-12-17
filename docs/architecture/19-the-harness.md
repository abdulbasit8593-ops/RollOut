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
| Slot kind | A playbook's type of slot (`broll`, `line`, `sheet`, `asset`): its parts, the reference roles it accepts, whether it is silent and timed. |
| Part | Something made for a slot: `image`, `frame` (start frame), `end` (end frame), `video`, `line` (an avatar line take), `extra` (`PART_KINDS`). |
| Take | One attempt at a part, stored with what made it (`Take`). |
| Mark | A decision about a take — pick, approve, redo, reject, clear, note or answer — and who made it: a person, an agent, trust or an imported kit (`Mark`). |
| Reference | A picture or clip used as an input, with a **role**: `cast`, `product`, `place`, `style` or `master` (`REF_ROLES`). |
| Pick and approval | A pick is a suggestion ("take 2 looks best"); an approval is a person's decision. They are different marks. |
| Check and verdict | A check is a test of a take; its verdict answers `PASS`, `FAIL`, `UNSURE` or `NOT_CHECKED` with its evidence and what it did not look at. |
| Knowledge record | A fact, a rule or a lesson, with a scope (where it applies) and a binding (what enforces it). |
| Rule kind | A rule that code enforces, written as code with blanks (`RULE_KINDS`); binding a rule means choosing a kind and filling its blanks. |
| Page | A list answer that says how many exist, how many it returned and how to get the rest (`Page<T>`). |
| Plan repository | `repo.ts` in the production plugin: the only code that reads and writes the plan store. |
| Write lane | The queue in which the repository runs its writes, one at a time, in call order. |
| Person-only command | A command hidden from agents (`agentVisible: false`) whose handler also refuses every source but the app's UI and keyboard. |
| Canvas drawn from a plan | A canvas the plan builder writes whole — one per section of a plan — whose every card and arrow comes from the plan; it carries `derivedFrom` and refuses cards and arrows added by hand. |
| Kept media | What an imported kit kept besides the plan's parts: its `asset` slots and every `extra` take (uploads, 4K copies, cleaned pictures). Never drawn on a canvas. |
| Chain of a take | Why a take looks the way it does: the slot it was made for, its prompt and model, its references and start frame, the rules in force, the checks that ran and did not, the notes (`plan.takeChain`). |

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
        │ broll-production     │  │ broll-know…  │  │ broll-verify  │  │ (settings)   │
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
| `knowledge` | `knowledge` | `knowledge` "Knowledge", global, order 25, icon `Knowledge` | `broll-knowledge` (`records`, `meta`) | `knowledge.changed { ids }` |
| `verify` | `check` | none | `broll-verify` (`verdicts`, `examples`, `calibrations`) | `check.verdict { planId, takeId, checkId, answer }` |
| `replay` | `replay` | none (its settings) | none | none |

Today `production` is filled in (the plan store, the playbooks, five commands, the Storyboard tab); `knowledge` contributes its tab, `verify` is filled in too (four checks, the `check.*` commands, the `broll-verify` store), `replay` activates with its three settings only. The databases and events of the other three arrive with their parts.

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
plan.create { title, playbookId, version?, provider?, script: { source, text } }
  1. the bus checks the project is open (availableWhen: projectOpen) and the params (zod)
  2. the playbook: findPlaybook(id, version) or latestPlaybook(id)   — NOT_FOUND names the known ones
  3. parseScriptText(text, source) → sections (H1, H2 …, B, CTA) + lines (H1-L01 …) + firstLine
  4. the plan: playbook { id, version, frozen: a deep copy }, provider (the param, else the playbook's),
     source { kind: "new" }, gates.brief = { state: "waiting" }, PlanSchema.parse(...)
  5. repo.putPlan(plan): the write lane → parse → IndexedDB put → the cache → plan.changed { planId, what: "plan" }
  6. answer { planId }
```

### The plan store

The repository (`src/plugins/production/repo.ts`, `createPlanRepo`) is the only code that touches `broll-production`:

- **lazy** — the database opens on the first command, never in `activate`; a failed open answers `NOT_AVAILABLE` "The plan store could not be opened." and the next call tries again;
- **cached** — each store is read once per session with `getAll` (a plugin database has no index queries) and kept in memory per plan; reads answer deep copies;
- **checked** — every record is parsed with its schema when read; one that does not parse is reported in the Terminal and skipped, and stays in the store; a write that does not parse is refused with `BAD_PARAMS`;
- **one lane** — writes run one at a time in call order; `updatePlan(planId, change)` reads, changes and writes a plan inside the lane;
- **announced** — every write emits `plan.changed { planId, what }` once it is stored; the Storyboard reads its list again on it.

### Playbooks and pinning

Two playbooks ship with the app, as JSON files in `src/plugins/production/playbooks/`: `broll-voiceover.v1.json` ("B-rolls over a voice-over", category `broll-only`: stages brief → plan → cast & product → start frames → videos → cut → deliver; slot kinds `sheet`, `broll`, `asset`) and `avatar-broll.v1.json` ("AI avatar + b-rolls", category `avatar-broll`: the same plus an avatar-lines stage and the `line` slot kind). A b-roll's video waits for its start frame (`after: ["frame"]`) and gets the checks `startFrame`, `mediaShape` and `noSpeech`.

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

A **mark** is one decision about a part of a slot (`pick`, `approve`, `redo`, `reject`, `clear`, `note`, `answer`) and carries the stage that makes the part. The part's state is read from its takes and its latest decision-mark (`src/plugins/production/stages.ts`, pure): nothing, in-progress, to-review, picked, approved, redo. A person approves (`plan.approve`, a click or a key); an agent may only pick — unless a person switched "trust this phase" on for that stage (`plan.setTrust`), when its approval is recorded `by: "trust"`. The current stage is the first whose gate is not passed. The brief gate passes only through `plan.confirmScript`; the plan gate must be passed before `plan.generate`; later gates are checkpoints (`plan.passGate` lists blockers and needs `force`). `plan.briefing` (and the agent tool `briefing`) gives an agent the state, waiting items, budget and rules in scope, each list capped at 50.

### The checks

A **check** judges one take and answers with a **verdict**: `PASS`, `FAIL`, `UNSURE` or `NOT_CHECKED`, a summary, the evidence, and `notCovered` (what it did not look at). There are four, each version 1:

| Check | Applies to | PASS | FAIL | UNSURE |
| --- | --- | --- | --- | --- |
| `startFrame` | a video or line take with an approved start frame | first frame differs by ≤ 0.06 and hash distance ≤ 10 | difference ≥ 0.15 or distance ≥ 20 | in between |
| `mediaShape` | every video take | none of the faults | length off by more than max(0.5 s, 15 %), aspect off by more than 2 %, a black or a frozen stretch | the length was not planned (the rest is judged) |
| `noSpeech` | a video that must be silent | no word | two or more words of probability 0.5 or more | one word, or only low-probability words |
| `lineWords` | a line take with its words | after a lead-in of up to 4 words, no script word missing and none extra | a script word missing | only extra words |

A check is a pure decision over what the Python worker measured (`compareImages`, `scanVideo`, `transcribeFile`, injected as `CheckIO`). `judge` runs one check and never throws: a throw, a timeout (60 s, 5 min for the sound checks), a cancel, a missing file or a missing worker becomes a `NOT_CHECKED` verdict that names the reason. `check.run` starts ONE run for the whole call (lane `worker:python-worker`), judges every (subject × applicable check) in order, stores each verdict in `broll-verify` and emits `check.verdict`.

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

A section without any timed slot is skipped. The answer is `{ ok, faults, stored }`: `ok` is false only when a blocking fault is left, and the plan is stored only when `ok` is true. Before any check, a read-only import is refused (`REJECTED`) and so is a plan whose script no person has confirmed (`NOT_READY`, "Waiting for a person to confirm the script: …"). The check and the write happen inside the repository's write lane, against the plan as it is at that moment. Each stored edit is one step of the in-memory undo history "plan" (50 deep, `planHistory.ts`), owned by the Storyboard tab.

### Knowledge

The `knowledge` plugin keeps facts, rules and lessons as records in `broll-knowledge` (stores `records`, `meta`). A record has a **scope** (a level from global to project, and a target), a **binding** (what enforces it: a default, a refusal, a check, a gate or only guidance) and a **status**. Imports (`knowledge.import` reads a `rules/1` JSON file or a lessons markdown file), agent proposals and a twenty-rule starter pack all arrive as `proposed`; only a person accepts, drops or edits (`knowledge.accept`, `knowledge.drop`, `knowledge.update` are person-only). `knowledge.rulesFor` hands an agent the ACTIVE rules in scope; `knowledge.stats` says how many active rules have only guidance. Details, the importers' rules and the tab are in the plugin's page (`src/plugins/knowledge/docs/index.md`).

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

A redraw replaces the whole drawing, so the builder keeps what matters itself: each card records where the layout put it (`planAt`) — a card somewhere else was moved by a person and keeps its place; each card records the name the builder gave it (`planName`) — a different name is a person's rename and stays; what the canvas learned about the same file (the probe's poster, size, colour, an unreadable outcome) and every key the builder does not own survive. A drawing identical to the canvas's is not written; a written redraw of the open canvas clears its undo history. A canvas with a live run on one of its cards is never redrawn (`BUSY`).

**The chain of a take** (FR-CMP-04): `plan.takeChain { takeId }` (pure `chain.ts`) answers why a take looks the way it does — the slot, the prompt and model, the references (and whether the take used each), the start frame it was made from, the active rules in force for its part (`knowledge.rulesFor`), the checks that ran and the ones that did not (with why), every decision and note — and `unavailable` names a plugin that is off. The Inspector's **From the plan** section shows it on every card drawn from a plan, with **Open in Storyboard**.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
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
| A playbook is a file with a version, and a version never changes once it exists | A changed recipe must not change a half-made ad | Editing a playbook in place |
| Fields that older records may lack carry a `.default()` | A stored record parses into the full shape; no migration is needed to add one | Optional fields everywhere; a migration per field |
| The plan store is read once per session and written through one lane | No index queries exist; agents dispatch in parallel and no change may be lost | A `getAll` per call; unserialized writes |
| An unreadable record is skipped and kept; an unreadable write is refused | Never delete user data; never store what cannot be read back | Deleting bad records; storing anything |
| A database opens on first use, never in `activate` | Activation must work on a host with no IndexedDB (the core-plugin test host has none) | Opening during activation |
| List answers are `Page`s, or say what they left out (`plan.list` answers `hiddenArchived`) | An agent must never mistake a partial answer for the whole | Silent truncation |
| Archive hides; nothing in the harness deletes a plan, a take, a mark or a record | The owner's rule: never delete user data | A delete command |
| A person's decision is a person-only command: `agentVisible: false` plus a handler guard that passes only `ui` and `keyboard` | The gateway hides it, and the guard also stops a plugin or a recipe | Hiding it from the gateway alone |
| The script gate (`gates.brief`) waits from the first moment | A person confirms which script this is before anything is planned or made | Trusting the pasted text |
| The Storyboard and Knowledge tabs are fixed in their manifests (id, title, order, icon) apart from their bodies | The tab strip, orders and icons are settled once; a body can grow without touching them | Adding a tab together with its full body |
| The Storyboard windows its rows in house: fixed row heights, prefix sums, two binary searches, four rows of overscan (`windowing.ts`) | Every row's height is known from its slot kind, so a 400-slot plan mounts at most 14 rows with no list library | A list dependency for one list; mounting every row |
| The Storyboard has ONE player (one MediaView for the selected take); its thumbnails are stills | One decoder (I17); a hover clip per 72 px thumbnail would cost decoders and elements in every row | A hover video per thumbnail |
| The strip has a lane per hook and one Body lane, a track per timed slot kind inside a lane, and each track is one gradient element | Hooks are alternative openings over one shared body; b-rolls over avatar lines must not hide them; one element per bar would break the page's element budget | One lane for the whole ad; one element per bar |
| A check answers one of four words, and a check that could not run answers NOT CHECKED | A crash, a timeout or a missing worker must never read as PASS (FR-CHK-02) | A boolean pass; a missing check counting as a pass |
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
| Only the brief and plan gates block generation; later gates are checkpoints with blockers | The script and the plan are what everything is made from; later gates record a person's yes | Every gate blocking the next stage |
| Trust is per stage and an agent's pick is never an approval without it | A person's yes stays a person's; one trusted phase must not trust the money phases | A plan-wide switch; agents approving and being flagged later |
| A proposal is stored whole or not at all, and the answer lists every fault | An agent fixes a plan in one round; a half-stored plan would make the Storyboard and the next check disagree | Storing the valid slots and refusing the rest; answering the first fault only |
| Warnings (`SAME_IDEA_TWICE`, `KNOWLEDGE_OFF`) never block | Advice must not stop work; a missing knowledge plugin is a fact to say, not a reason to refuse | Treating every fault as blocking |
| The script check compares words, not text: lower case, apostrophes dropped, other marks as spaces | Slots may cut a sentence anywhere; only the words must come back in order | Comparing raw strings; comparing sentence by sentence |
| Undo of plan edits is an in-memory history (50 deep) behind the provider id `plan`, owned by the Storyboard tab | The plan is stored; undo is a session's convenience, like the Studio's | Persisting history; a snapshot per field |

## Rules that must hold

- The harness plugins never import each other; they use `ctx.commands.dispatch` and hub events.
- `src/kernel/protocol/harness.ts` imports only `zod` and `./media` (`tests/kernelImports.test.ts`).
- Every write to `broll-production` goes through the plan repository and announces `plan.changed`; read-modify-write goes through `updatePlan`.
- Nothing is deleted: archive hides; an unreadable record is skipped and stays in the store.
- A playbook version never changes once it exists; a plan reads only its frozen copy.
- `activate` never opens a database and never awaits one (`tests/pluginHost.test.ts` activates every core plugin on a host without IndexedDB).
- A person-only command is `agentVisible: false` AND guarded by `personOnly` in its handler.
- Nothing provider-specific in the harness plugins (I15, `tests/providerIsolation.test.ts`): they say "the provider", never a provider's name.
- Every `plan.*` command has a row in `docs/handbook/command-catalog.md` with `*(plugin: production)*` (`tests/commandCatalog.test.ts`).
- A canvas drawn from a plan is written only by the plan builder, through `upsertDerivedCanvas`; its every card and arrow comes from the plan (`canvas/build.ts`), never by hand. The same plan always gives the same graph.
- The builder never redraws a canvas while one of its cards has a live run.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/kernel/protocol/harness.ts](../../src/kernel/protocol/harness.ts) | The shared shapes: words, playbooks, the plan of record, takes, marks, checks, knowledge, rule kinds, pages, helpers. |
| [src/plugins/production/manifest.ts](../../src/plugins/production/manifest.ts) | The Storyboard tab, the `plan.*` command names, the docs. |
| [src/plugins/production/index.ts](../../src/plugins/production/index.ts) | `activate`: the repository, the tab, the commands, the feed, the user's playbooks. |
| [src/plugins/production/repo.ts](../../src/plugins/production/repo.ts) | `createPlanRepo`, `PRODUCTION_DB`, `PRODUCTION_DB_SCHEMA`, `PLAN_CHANGED`, `PlanRepo`. |
| [src/plugins/production/playbooks.ts](../../src/plugins/production/playbooks.ts) | `bundledPlaybooks`, `allPlaybooks`, `latestPlaybook`, `findPlaybook`, `registerPlaybook`, `playbookFaults`, `userPlaybooks`. |
| [src/plugins/production/playbooks/](../../src/plugins/production/playbooks/) | The bundled playbook files. |
| [src/plugins/production/script.ts](../../src/plugins/production/script.ts) | `parseScriptText`, `sentencesOf`. |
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
| [src/plugins/replay/](../../src/plugins/replay/) | The replay plugin's skeleton and its three settings. |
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
- **Canvas drawn from a plan** — a canvas the plan builder writes whole, one per section of the plan; it refuses cards and arrows added by hand.
- **Kept media** — an imported kit's uploads, copies and cleaned pictures (its `asset` slots and `extra` takes); never drawn on a canvas.
- **Chain of a take** — why a take looks the way it does: its slot, prompt and model, references and start frame, the rules in force, the checks that ran and did not run, the notes.
