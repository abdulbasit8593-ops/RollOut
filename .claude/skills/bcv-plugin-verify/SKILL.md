---
name: bcv-plugin-verify
description: Explains the verify plugin of B-Roll Canvas — the checks that judge every arriving take (PASS, FAIL, UNSURE or NOT CHECKED, each with its evidence and what it did not look at), namespace check; use when working under src/plugins/verify/ or when asking how a take is judged.
---
<!-- AUTO-SYNCED from src/plugins/verify/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Verify

## Purpose

A maker should not mark its own work. When a picture or a clip arrives for a plan, a **check** looks at it — is it the right shape, does it start on the approved frame, does anybody speak in a silent b-roll, does the line say its words — and answers with a **verdict** a person can trust because it shows its evidence and says what it did not look at. A check that could not run says so: it never answers PASS.

## Words first

- **Check** — a test of one take, with an id and a version (a check id such as `startFrame` is what a playbook part names in `checks`).
- **Verdict** — a check's answer about one take: `PASS`, `FAIL`, `UNSURE` or `NOT_CHECKED`, a summary, the evidence, and `notCovered` — what the check did not look at.
- **Subject** — what a check is given: the take, a disk path the worker can read, and what is expected of it (seconds, size, the approved start frame, the words, silence).
- **Evidence** — what a verdict shows: a measured value, or a picture on disk (a side-by-side of two frames).
- **Known example** — a take whose right answer is known: `approved` (expect PASS), `seeded` (a fault planted by the worker, expect FAIL) or `flagged` (a fault an imported kit marked, expect FAIL).
- **Calibration** — one check run over its known examples: how many good and bad it got right, how many it was unsure of or could not check, and the bad ones it let through. It is the check's measured accuracy.

## What it contributes

| Kind | What |
| --- | --- |
| Tab | none — verdicts show where the takes are |
| Commands | `check.list`, `check.run`, `check.verdicts`, `check.examples`, `check.seed`, `check.addExamples`, `check.calibrate` |
| Database | `broll-verify` (stores `verdicts`, `examples`, `calibrations`), opened on first use |
| Events | `check.verdict { planId, takeId, checkId, answer }` after every stored verdict of a real take |

## How it works

Four checks, each version 1:

| Check | Applies to | PASS | FAIL | UNSURE |
| --- | --- | --- | --- | --- |
| `startFrame` | a video or line take with an approved start frame | the first frame differs by 0.06 or less and the hash distance is 10 or less | difference 0.15 or more, or distance 20 or more | in between |
| `mediaShape` | every video take | none of the faults | the length is off by more than 0.5 s or 15 %, the aspect by more than 2 %, or there is a black or a frozen stretch | the length was not planned |
| `noSpeech` | a video that must be silent | no word is heard | two or more words with probability 0.5 or more | one word, or only low-probability words |
| `lineWords` | a line take with its words | after dropping a lead-in of up to 4 words, every script word and nothing extra | a script word is missing | only extra words |

Words are compared lower case, without apostrophes or punctuation (digits as written); the word error rate is the edit distance over the script's word count.

`check.run` starts ONE run (lane `worker:python-worker`, verb Checking) and answers at once. It judges every subject with every check that applies, in order, stores each verdict — with the file it looked at (`subjectPath`, the subject's `path`) and what it judged against (`subjectExpect`, the subject's `expect`) — and emits `check.verdict`. A throw, a timeout (60 s; 5 min for the sound checks), a cancel, a missing file or a missing worker becomes a `NOT_CHECKED` verdict whose summary says why ("the worker is not running", "timed out after 60 s", "the file is missing"); the run still finishes.

`check.seed` turns approved takes into known examples (`approved`, expect PASS) and makes bad copies: the worker plants a black stretch, a freeze or a cut (the clip is written to `<appData>/verify/examples/`; `mediaShape` must FAIL them), and a clip paired with another clip's start frame (`startFrame` must FAIL it). `check.calibrate` runs one check over its examples; `check.list` then shows the result as `accuracy`. A bad example the check answered UNSURE is not counted right and not counted as let through. A calibration that could not check anything (no examples, no worker, cancelled) is stored as incomplete with its reason: `check.list` keeps the last COMPLETE one as `accuracy` and shows the failed attempt as `lastAttempt`, so "never measured" never turns into 0 of 0.

The worker's jobs come from `src/worker/pythonJobs.ts` through a `CheckIO` the plugin loads lazily; in a browser there is no worker and every check answers NOT_CHECKED. Evidence pictures go to `<appData>/verify/evidence/`.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The namespace is `check` | The commands read as what they do (`check.run`) | `verify.*` |
| A check that could not run answers NOT_CHECKED | A crash, a timeout or a missing worker must never read as PASS | A boolean; skipping the check |
| The thresholds are named parameters, measured by calibration | A number is changed on evidence (the bad examples it let through) | Numbers buried in the rule |
| One `check.run` call is one run | Processes shows one row and one cancel | One run per take |
| Checks are pure decisions over an injected worker | Tests run without Tauri; each rule is read in one place | Calling the worker inside the rule |
| Calibration does not store verdicts for examples | `check.verdicts` lists real takes only | Mixing examples into the verdicts |
| Verdicts are plain records in the shared protocol | The production plugin reads them through commands and events, never by importing this plugin | A private schema |
| A verdict keeps the file it checked (`subjectPath`) | `check.run` takes any subject an agent hands it; the readers must be able to tell a check of the take's own file from a check of another file filed under its id | Trusting the take id alone; refusing subjects whose path the plan does not know (this plugin does not read plans) |
| A verdict keeps what it judged against (`subjectExpect`, a copy of the subject's `expect`) | Forged expectations on the take's own file (a wrong aspect, no length, no words) give a newer PASS; the production readers compare them with what the plan expects of the take today | Refusing subjects whose expectations the plan does not hold (this plugin does not read plans) |

## How to extend it

- A new check is a `CheckDef` in `checks/` added to `CHECKS` (an id, a version, `appliesTo`, `notCovered`, a `run` that asks the injected `CheckIO`); bump its version when its rule changes, and calibrate it.
- A new worker measurement is a kind in the Python worker plus a wrapper in `src/worker/pythonJobs.ts`, added to `CheckIO`.
- Each new command needs a row in `docs/handbook/command-catalog.md` with `*(plugin: verify)*`.
