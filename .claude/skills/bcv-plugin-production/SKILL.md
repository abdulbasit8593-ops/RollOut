---
name: bcv-plugin-production
description: Explains the production plugin of B-Roll Canvas — the plan of record of each ad (script, slots, parts, takes, marks) kept in the broll-production store, the versioned playbooks a plan pins, the Storyboard tab, and the plan.* commands (plan.list, plan.get, plan.playbooks, plan.create, plan.archive, plan.importKit, plan.propose, plan.validate, plan.patch); use when reading or starting a plan, adding a playbook, or writing a new plan.* command.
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

## What it contributes

| Kind | What |
| --- | --- |
| Tab | `storyboard` "Storyboard" — project scope, order 12, icon `Storyboard` (a film strip). Its body lists the project's plans for now; the full Storyboard replaces it. |
| Commands | `plan.list`, `plan.get`, `plan.playbooks`, `plan.create`, `plan.archive`, `plan.importKit`, `plan.approve`, `plan.pick`, `plan.redo`, `plan.clearMark`, `plan.setTrust`, `plan.requestGate`, `plan.passGate`, `plan.confirmScript`, `plan.stage`, `plan.briefing`, `plan.propose`, `plan.validate`, `plan.patch` (table below) |
| Database | `broll-production` — stores `plans`, `takes`, `marks` (keyPath `id`); a factory reset wipes it |
| Event | `plan.changed { planId, what }` — `what` is `plan`, `takes`, `marks` or `gates`; after every write |
| Playbooks | `broll-voiceover` v1 "B-rolls over a voice-over" and `avatar-broll` v1 "AI avatar + b-rolls" (`playbooks/*.v1.json`), plus the user's own files in `<appData>/playbooks/` (desktop only) |

| Command | Params | Who | What it does |
| --- | --- | --- | --- |
| `plan.list` | `includeArchived?` | agents too | the open project's plans, most recently changed first, as summaries; `hiddenArchived` says how many archived plans it left out |
| `plan.get` | `planId`, `include?`, `offset?`, `limit?` | agents too | one plan, whole; `include: ["takes", "marks"]` adds each as a page (default 100, at most 500) |
| `plan.playbooks` | — | agents too, also on the project gate | every playbook version, `latest` marking what `plan.create` pins by default |
| `plan.create` | `title`, `playbookId`, `version?`, `provider?`, `script: { source, text }` | agents too | a new plan pinned to the playbook, its script read into sections and lines, the script gate waiting; returns `{ planId }` |
| `plan.archive` | `planId`, `archived` | a person only | hides (or shows again) a plan; nothing is deleted |
| `plan.importKit` | `path` | agents too | imports a finished kit folder as a read-only plan; returns `{ planId, report }` |
| `plan.approve` | `takeId`, `note?` | a person; an agent only under trust (then `by: "trust"`) | approves a take; an agent without trust gets `FORBIDDEN` |
| `plan.pick` | `takeId` | agents too | a pick mark, never an approval; under trust it also writes the approve mark |
| `plan.redo` | `takeId`, `note?` | agents too | sends a take back with a note |
| `plan.clearMark` | `planId`, `slotId`, `part` | agents too | a clear mark: the part goes back to its take-based state |
| `plan.setTrust` | `planId`, `stage`, `on` | a person only | the "trust this phase" switch of one stage |
| `plan.requestGate` | `planId`, `stage`, `note?` | agents too | the gate goes to waiting; a person passes it |
| `plan.passGate` | `planId`, `stage`, `force?` | a person only | passes a gate; lists blockers and needs `force` when any remain |
| `plan.confirmScript` | `planId` | a person only | confirms the script and passes the brief gate |
| `plan.stage` | `planId` | agents too | the current stage, every gate, blockers, trust and the part-state counts |
| `plan.briefing` | `planId?`, `stage?` | agents too | the agent's briefing (also the agent tool `briefing`) |
| `plan.propose` | `planId`, `slots`, `references?` | agents too | replaces the plan's slots (and references) with a whole proposal; checked first, stored only when valid; returns `{ ok, faults, stored }` |
| `plan.validate` | `planId` | agents too | checks the stored slots and answers every fault; changes nothing |
| `plan.patch` | `planId`, `ops` | agents too | small edits (`setSlot`, `addSlot`, `removeSlot`, `moveSlot`, `setReference`, `removeReference`), checked like a proposal; one undo step |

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

`playbooks.ts` parses the bundled files once with `PlaybookSchema` and hands every playbook out deep-frozen. `latestPlaybook(id)` is the newest version, `findPlaybook(id, version)` one version, `registerPlaybook(p)` adds one at run time (refused: a file that is not whole — `playbookFaults` lists why — and an id + version that ships with the app). `userPlaybooks()` reads `<appData>/playbooks/*.json` inside the desktop app; a bad file is reported and skipped.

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

Before any check, a read-only import is refused (`REJECTED`, "This plan is a read-only import.") and so is a plan whose script no person has confirmed (`NOT_READY`, "Waiting for a person to confirm the script: …"). The check and the write run inside the repository's write lane. Every stored edit is one step of the in-memory undo history `plan` (`planHistory.ts`, 50 deep, owned by the Storyboard tab); `setActivePlan(planId)` says which plan Ctrl+Z means, else the last one edited.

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

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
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
| The Storyboard body reads through `plan.list` and reads again when the feed moves (`plan.changed`, a project switch) | The tab uses the same door as an agent; activation reads nothing | Reading the repo from the component |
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

## How to extend it

- **A new `plan.*` concern** (approvals, the canvas, generation …): a new file `<concern>Commands.ts` exporting `register<Concern>Commands(ctx, repo)`, called from `activate`; append the names to the manifest's `commands`; add a row per command to `docs/handbook/command-catalog.md` under `plan.*` with `*(plugin: production)*`; change a plan only through `repo.updatePlan` (or `putPlan` on a copy you just read); put a person's decision behind `personOnly` and `agentVisible: false`.
- **A new playbook**: a JSON file `playbooks/<id>.v<N>.json` added to `BUNDLED_FILES` in `playbooks.ts`, or a file in the user's `<appData>/playbooks/` folder. A changed playbook is the next version number, never an edit of an old one. `playbookFaults` must answer `[]`.
- **A new record field**: change the schema in `src/kernel/protocol/harness.ts` with a default, so stored records still parse.
