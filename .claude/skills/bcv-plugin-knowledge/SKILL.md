---
name: bcv-plugin-knowledge
description: Explains the knowledge plugin of B-Roll Canvas — the one home for the facts, rules and lessons of ad production, each with a scope (global down to one project) and a binding (what enforces it), and the global Knowledge tab; use when working under src/plugins/knowledge/ or when asking which rules apply to a plan.
---
<!-- AUTO-SYNCED from src/plugins/knowledge/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Knowledge

## Purpose

Ad production runs on lessons: "nobody talks in a b-roll", "a prompt stays under sixty words", "the product label must read exactly as printed". Today such sentences live in several files and chats, and nothing checks that they are followed. The **knowledge** plugin is meant to be their ONE home inside the app: every fact, rule and lesson is a record with a **scope** (where it applies) and a **binding** (what enforces it), so a rule is written once at the level it belongs to and an agent is told exactly the rules that apply to its work.

Today the plugin contributes the global Knowledge tab only, so the tab exists in its place; its record store and its `knowledge.*` commands arrive in the next step, through the same `activate`. The shapes it will store already live in the shared protocol file `src/kernel/protocol/harness.ts` (`KnowledgeRecord`, `ScopeSchema`, `BindingSchema`, `RULE_KINDS`).

## Words first

- **Fact** — something true about the world ("the label reads …").
- **Rule** — something to do or not to do.
- **Lesson** — a mistake that happened and what it taught.
- **Scope** — where a record applies: `global`, `provider`, `model`, `category`, `brand`, `product` or `project` (`SCOPE_LEVELS`), with a `target` naming which one.
- **Binding** — what enforces a rule: a `default`, a `refusal`, a `check`, a `gate`, or only a sentence of `guidance` (`BINDINGS`).
- **Rule kind** — a rule that code enforces, written as code with blanks (`RULE_KINDS`: `prompt.forbids`, `prompt.maxWords`, `slot.requiresRole`, `part.requiresApproved`, `setting.equals`, `number.max`); binding a rule means choosing a kind and filling its blanks — a person does it.
- **Status** — `proposed` (waiting for a person), `active`, `conflict`, `replaced`, `dropped` (`RECORD_STATUSES`); nothing is ever deleted.

## What it contributes

| Kind | What |
| --- | --- |
| Tab | `knowledge` "Knowledge" — global scope, order 25, icon `Knowledge` (a brain). Its body says what the tab is for until the record list replaces it. |
| Commands | none yet |
| Database | none yet (it will be `broll-knowledge`, stores `records` and `meta`) |
| Events | none yet (it will be `knowledge.changed { ids }`) |

## How it works

`activate` adds the tab with its placeholder body (`ui/KnowledgePlaceholder.tsx`) and nothing else: no store is opened, so a host without IndexedDB activates it.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab exists before the records do | The tab strip, its order and its icon are settled once; the next step fills the body | Adding the tab together with the store |
| The record shapes live in the shared protocol, not in this plugin | The production and verify plugins read the same records through commands and events, never by importing this plugin | A private schema |
| The tab is global, not per project | Most rules are wider than one ad (a brand, a model, a category) | A project tab |

## How to extend it

- Register the store with `ctx.databases.open("broll-knowledge", …)` lazily (never awaited in `activate`), the commands from a commands file, and replace the placeholder body — all in `activate`.
- Each new command needs a row in `docs/handbook/command-catalog.md` with `*(plugin: knowledge)*`.
