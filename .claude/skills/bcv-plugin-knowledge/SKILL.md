---
name: bcv-plugin-knowledge
description: Explains the knowledge plugin of B-Roll Canvas — the one home for the facts, rules and lessons of ad production, each with a scope (global down to one project) and a binding (what enforces it), and the global Knowledge tab; use when working under src/plugins/knowledge/ or when asking which rules apply to a plan.
---
<!-- AUTO-SYNCED from src/plugins/knowledge/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Knowledge

## Purpose

Ad production runs on lessons: "nobody talks in a b-roll", "a prompt stays under sixty words", "the product label must read exactly as printed". Such sentences used to live in several files and chats, and nothing checked that they were followed. The **knowledge** plugin is their ONE home inside the app: every fact, rule and lesson is a record with a **scope** (where it applies) and a **binding** (what enforces it), so a rule is written once at the level it belongs to, and an agent is told exactly the rules that apply to its work. Nothing becomes a rule by itself: everything that arrives (an import, an agent's proposal, the starter pack) is a **proposal**, and only a person makes it active.

## Words first

- **Fact** — something true about the world ("the label reads …").
- **Rule** — something to do or not to do.
- **Lesson** — a mistake that happened and what it taught.
- **Scope** — where a record applies: `global`, `provider`, `model`, `category`, `brand`, `product` or `project` (`SCOPE_LEVELS`), with a `target` naming which one ("brand" + "Acme").
- **Binding** — what enforces a rule: a `default`, a `refusal`, a `check`, a `gate`, or only a sentence of `guidance` (`BINDINGS`). A rule with only guidance is enforced by nobody but the reader; the Knowledge tab counts them.
- **Rule kind** — a rule that code enforces, written as code with blanks (`RULE_KINDS`: `prompt.forbids`, `prompt.maxWords`, `slot.requiresRole`, `part.requiresApproved`, `setting.equals`, `number.max`). Binding a rule means choosing a kind and filling its blanks — a person does it, and the store refuses blanks that do not fit the kind.
- **Status** — `proposed` (waiting for a person), `active`, `conflict`, `replaced`, `dropped` (`RECORD_STATUSES`). Nothing is ever deleted: a dropped record stays in the list.
- **Proposal / inbox** — a record with status `proposed`; the Inbox view lists them, newest first.
- **Starter pack** — twenty plain-words rules (`starter.json`) written into the store once per install, all proposed.

## What it contributes

| Kind | What |
| --- | --- |
| Tab | `knowledge` "Knowledge" — global scope, order 25, icon `Knowledge` (a brain): the header counts, the Inbox and All records views, a detail pane, and a Checks section. |
| Commands | `knowledge.list`, `knowledge.get`, `knowledge.stats`, `knowledge.import`, `knowledge.propose`, `knowledge.accept`, `knowledge.drop`, `knowledge.update`, `knowledge.rulesFor`, `knowledge.ruleKinds` (the catalog is `docs/handbook/command-catalog.md`). `accept`, `drop` and `update` are a person's: hidden from agents and refused for every source but the app's UI and keyboard. |
| Database | `broll-knowledge`, stores `records` (keyPath `id`) and `meta` (keyPath `key`; `starterSeeded`). |
| Events | `knowledge.changed { ids }` after every write. |
| Key surface | `knowledge.view`: `/` focuses the search, `A` accepts and `D` drops the ticked proposals (or the one in the detail pane). |

## How it works

`activate` makes the repository (`repo.ts`) over `ctx.databases.open("broll-knowledge", …)` — opened on the FIRST command, never during activation, so a host without IndexedDB still activates. The repository reads every record once per session, answers deep copies, skips (and keeps) a record that does not parse, refuses to store one that does not, and writes through one lane. The first load seeds the starter pack when `meta.starterSeeded` is absent; a seeded rule a person already has is never written again.

**Importing.** `knowledge.import { path, format? }` reads a file (inside the desktop app only) and turns it into drafts with a pure importer (`importers.ts`):

- a `rules/1` JSON file (the folder standard's `rules.json`): every `rules[]` entry becomes a `rule` (title, text, the author's words, `since` as the date, the file's scope, the entry's `ref`, and `status_note` as `conflict` when the file says `conflict`); every `mistakes[]` entry becomes a `lesson` (what happened + " Correction: " + the correction). Binding `guidance`.
- a lessons markdown file: blocks that start `**CODE-NNN. Title.**` followed by `- Rule:`, `- Incident:`, `- Software:`, `- Scope:` … lines. The title, the Rule line and the code are kept; the **Incident text is never stored** (it quotes private chats) — only `source.file` and the code point back at it. The Software line SUGGESTS a binding (`deterministic`, `audio`, `vision` → check; `human` → gate; else guidance). The Scope line is read by generic level words only: a first word of brand, category, model, provider, project or product — followed by whitespace, a colon or the end of the line, so "brand-neutral" or "project-wide" names no level — names that level and the rest of the line (40 characters at most) is the target; anything else is global. A person re-scopes during review.

Whatever the file says, the status is `proposed`. A record whose `source.ref` (or, for a lesson, first code) is already stored is skipped; `knowledge.import` answers `{ created, skipped, total }`.

**Asking.** `knowledge.rulesFor` answers the ACTIVE rules that apply to a piece of work: every global rule, plus those scoped to the brand, category, provider, model, product or project the caller names (`scope.ts`, `inScope`). A scope level the question does not name never matches. The answer is complete and says how many of the rules have only guidance. `knowledge.stats` counts records by status, kind and binding, plus the active rules and how many of them have only guidance.

**The tab.** The header reads "N records · A active rules · G have only guidance". Buttons are a person's dispatches. The list windows in house past 200 rows. The detail pane edits the title, text, scope and binding; the blanks are JSON text and `knowledge.update` checks them against the rule kind. "Status history" shows when the record was proposed, accepted and last changed (the store keeps no log of each step). The Checks section asks the verify plugin (`check.list`) what each check does not cover and how accurate it is; with no such command it says "The verify plugin is off."

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab exists before the records do | The tab strip, its order and its icon are settled once; the next step fills the body | Adding the tab together with the store |
| The record shapes live in the shared protocol, not in this plugin | The production and verify plugins read the same records through commands and events, never by importing this plugin | A private schema |
| The tab is global, not per project | Most rules are wider than one ad (a brand, a model, a category) | A project tab |
| Every import, proposal and starter rule arrives as `proposed` | A rule that nobody read must not steer an agent; a person accepts | Trusting a file's own status; auto-accepting a starter pack |
| Only a person accepts, drops or edits | These decide what the agents are told; the gateway hides them and the handler refuses other sources | A trust switch for agents |
| A person binds a rule by choosing a rule kind and filling its blanks | Code can only enforce what it can read: a kind with checked blanks is readable, free text is not | Letting an importer guess a rule kind from a sentence |
| `knowledge.update` checks the blanks against the kind and refuses wrong ones (BAD_PARAMS) | A stored rule that no code can run is a lie | Storing any blanks |
| A dropped record is kept | Never delete user data; the list can still show what was decided | A delete command |
| The Incident text of a lesson is never stored | It quotes private chats; the file and the code point at it | Keeping the whole block |
| The lessons importer maps the Scope line by generic level words only | Names of brands, clients or providers must not appear in source; the person re-scopes in review | A list of brand names in the importer |
| A level word counts only when whitespace, a colon or the end of the line follows it | "brand-neutral" and "project-wide" are the opposite of a brand or project scope; reading them as one narrowed a rule meant for every ad | Matching the first letters of the word |
| Duplicates are decided by `source.ref`, or the first code of a lesson | Importing the same file twice must change nothing; starter rules carry codes too but are rules, so they never block a lesson | Comparing text |
| The starter pack is written once per install (`meta.starterSeeded`) | A rule a person dropped must not come back on the next start | Seeding on every start |
| `guidanceOnly` counts ACTIVE rules whose binding is `guidance` | The number answers "how many of the rules I trust are enforced by nobody" | Counting proposals too |
| `check.list` is asked by name, and the tab says "The verify plugin is off." when it is unknown | The plugins never import each other | Importing the verify plugin |
| The importer reads files only inside the desktop app (a seam, `files.ts`, is the test's door) | Outside it there is no file system; the same seam serves tests | Reading files in the webview with a file input |

## How to extend it

- A new rule kind is an entry in `RULE_KINDS` (protocol file) with its blanks schema; `knowledge.ruleKinds` lists it and the tab offers it with no other change.
- A new import format is a pure function in `importers.ts` returning drafts, plus a name for `knowledge.import`'s `format`.
- Each new command needs a row in `docs/handbook/command-catalog.md` with `*(plugin: knowledge)*`.
