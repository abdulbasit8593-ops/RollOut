---
name: bcv-plugin-verify
description: Explains the verify plugin of B-Roll Canvas — the checks that judge every arriving take (PASS, FAIL, UNSURE or NOT CHECKED, each with its evidence and what it did not look at), namespace check; use when working under src/plugins/verify/ or when asking how a take is judged.
---
<!-- AUTO-SYNCED from src/plugins/verify/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Verify

## Purpose

A maker should not mark its own work. When a picture or a clip arrives for a plan, a **check** looks at it — is it the right shape, does it start on the approved frame, does anybody speak in a silent b-roll — and answers with a **verdict** a person can trust because it shows its evidence and says what it did not look at.

Today the plugin is a skeleton: it activates and contributes nothing yet. The checks, their store and the `check.*` commands arrive in a later step, through the same `activate`. The shapes it will use already live in the shared protocol file `src/kernel/protocol/harness.ts` (`Verdict`, `CheckSubject`, `CHECK_ANSWERS`).

## Words first

- **Check** — a test of one take, with an id and a version (a check id such as `startFrame` is what a playbook part names in `checks`).
- **Verdict** — a check's answer about one take: `PASS`, `FAIL`, `UNSURE` or `NOT_CHECKED`, a summary, the evidence, and `notCovered` — what the check did not look at.
- **Subject** — what a check is given: the take, a disk path the worker can read, and what is expected of it (seconds, size, the approved start frame, the words, silence).
- **Evidence** — what a verdict shows: a measured value, or a picture on disk (a crop, a side-by-side, a frame sheet).

## What it contributes

| Kind | What |
| --- | --- |
| Tab | none — verdicts show where the takes are |
| Commands | none yet |
| Database | none yet (it will be `broll-verify`) |
| Events | none yet (it will be `check.verdict { planId, takeId, checkId, answer }`) |

## How it works

`activate` logs one debug line and returns a no-op disposer.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The namespace is `check` | The commands read as what they do (`check.run`) | `verify.*` |
| The plugin exists before its checks | The plugin order is settled once; the next step fills it | Registering it with its checks |
| Verdicts are plain records in the shared protocol | The production plugin reads them through commands and events, never by importing this plugin | A private schema |

## How to extend it

- Add the checks, the store (`ctx.databases.open("broll-verify", …)`, lazily) and the commands in `activate`; each command needs a row in `docs/handbook/command-catalog.md` with `*(plugin: verify)*`.
