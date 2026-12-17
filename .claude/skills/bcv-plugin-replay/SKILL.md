---
name: bcv-plugin-replay
description: Explains the replay plugin of B-Roll Canvas — a generation provider that hands back the pictures and clips a past ad recorded in a kit folder (project standard project/1), with simulated costs, so the harness runs from script to first cut with no internet and no credits; its settings (sourcePath, creditsPerVideo, creditsPerImage), how a request finds its recording (item and part, the kit's aliases, the prompt, the closest words), its two models, and the replay.* commands (replay.status, replay.newDemoPlan, replay.proposePlan); use when working under src/plugins/replay/, setting up a demo, or testing generation without spending.
---
<!-- AUTO-SYNCED from src/plugins/replay/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Replay

## Purpose

Showing or testing the whole production flow — plan, generate, check, approve, cut — should not cost money or depend on a service being up. The **replay** plugin is a generation provider that makes nothing: it answers each request with a picture or clip a past ad recorded in its kit folder, and counts a simulated cost, so every later step of the flow runs exactly as it would with a real provider.

What we want from it: a demo from script to first cut with no internet and no credits; takes that look like the real ones because they ARE the real ones of an earlier ad; and the spend flow shown honestly (a person still approves an amount, and reads that nothing is spent).

How we get it: replay registers a provider with the generation kit like any other, built on the kit's own job loop, so the plan's `plan.generate` reaches it through the same transport door as the existing provider. It is registered so that it can never become the active provider: only a plan that names it (`provider: "replay"`) uses it.

## Words first

- **Generation provider** — a plugin that turns a request (prompt, model, references) into pictures or clips, through the generation kit.
- **Recorded kit folder** — the folder of an ad made earlier, in the project standard `project/1`: its `media.json` lists every picture and clip with its item, part, take number, prompt and file. Replay reads it and never writes into it.
- **Recording** — one file a request could have made: a record of part `image`, `frame`, `end`, `video` or `line` whose file is there. A missing file, a 4K copy, a cleaned picture and an upload are not recordings.
- **Item and part** — the kit's names for "which slot" and "which part of it" (`H2-B1`, `frame`). A plan's slot id is the item replay looks for.
- **Alias** — a slot of the kit's `plan/broll/plan_slots.json` whose `existing` names another item reuses that item's takes (a hook that starts from a picture made earlier).
- **Simulated cost** — what a replayed take counts in the spend records: priced from the settings, marked simulated; nothing is charged.
- **Active provider** — the provider the canvas generators use (the first registered). Replay never is.

## What it contributes

| Kind | What |
| --- | --- |
| Settings | `sourcePath` (string, "Recorded kit folder", default empty — replay has nothing to answer with), `creditsPerVideo` (number, "Simulated credits per video", default 10), `creditsPerImage` (number, "Simulated credits per image", default 0) — shown in Settings → Plugins |
| Provider | `replay`, "Replay (recorded takes)", `simulated` — registered `neverActive`: reached only by a plan that names it |
| Models | `replay-image` (pictures, the kit's aspects, up to 4 per request) and `replay-video` (clips of 4, 6 or 8 s, first and last frame, up to 4 per request), both labelled "Recorded", priced `creditsPerImage` / `creditsPerVideo` per item with the note "simulated: nothing is spent" |
| Commands | `replay.status`, `replay.newDemoPlan`, `replay.proposePlan` (below) |
| Tab | none |

| Command | Params | Who | What it does |
| --- | --- | --- | --- |
| `replay.status` | — | agents too, also on the project gate | the kit folder and how many items, pictures and clips it recorded; read from disk on every call; no folder = zeros and a note |
| `replay.newDemoPlan` | — | agents too | a new plan through `plan.create`: titled `Replay · <kit title>`, playbook `broll-voiceover`, provider `replay`, the kit's own script — its STRUCTURED script when it has one (`project.json`'s sections with the words `plan/plan.json` keeps per section in `script`), else `brief/script.txt`; returns `{ planId }` |
| `replay.proposePlan` | `planId` | agents too | the kit's b-roll slots (`plan_slots.json`) proposed through `plan.propose`; returns its `{ ok, faults, stored }`, plus the `slots` as built when they were not stored (fix what the faults name, then `plan.propose`) |

## How it works

### The recordings (`recorded.ts`, pure)

`indexKit(media, slots, root)` turns `media.json` into recordings: `{ item, part, take, kind, path, mediaId, prompt?, model?, aspect?, width?, height?, seconds?, aliases? }`. A record of another part, with no file, or marked `missing` is left out; the kind comes from the record (`image` / `video`) or the file's extension; the path is the kit folder joined with the record's file (forward slashes, the drive letter in lower case). Recordings are grouped by (item, part) in the order the kit first lists them, each group in take order. Each item that a slot's `existing` names carries that slot in its `aliases`.

`chooseRecording(recordings, { kind, prompt, item?, part? }, used)` answers one request, never with a recording of another kind:

```text
1. item + part      the slot's own takes of that part
                    else the takes of the item its alias names (that part, else any of that kind:
                    a reused picture stands in for a start frame)
2. the same prompt  recordings whose prompt is the same once normalised (case, marks, apostrophes)
3. the closest      the recording of that kind sharing the most words with the prompt (words of three
                    letters or more, a few common ones left out; the first listed wins a tie),
                    with its item's other takes of that part
                    null only when nothing of that kind is recorded
```

The n-th request for one key answers the n-th recording of its list, cycling: two takes of a frame, then a third request, give take 1, take 2, take 1. The counts (`used`) live per kit folder for the session, so a second `plan.generate` of the same slot goes on to the next take.

### The provider (`provider.ts`)

```text
plan.generate ─▶ transportFor("replay") ─▶ the kit's job loop (runProviderBatch)
                                              │ submit: extras.replay = { item, part } + prompt
                                              │         → chooseRecording × count → a job id
                                              │ poll:   done at once
                                              ▼ downloadAll: each file read (plugin-fs) → Blob
                                  items { blob, provider: { id: "replay", mediaId }, width, height, durationSec }
```

- The kit is read on the first request (`media.json` required, `project.json` and `plan_slots.json` optional — `plan/plan.json`'s `broll.slots` may name another slots file) and kept per folder; a changed `sourcePath` reads the new folder. A failed read is forgotten, so the next request tries again.
- The models' aspects are the kit's (every aspect before the kit is read).
- A recording whose file cannot be read is an error for that slot of the batch; the rest of the batch still arrives.
- The provider object is ONE module value: arming it again (a second host in a test) is a no-op, and a disposer from an older arm does not unregister a newer one.
- Replay never configures the generation kit's runtime seam (test mode, queue width, the spend word): that one slot belongs to the existing provider.

### A demo, end to end

```text
 Settings → Replay → Recorded kit folder = a finished ad's folder
 replay.newDemoPlan                → a plan waiting at the script gate
 a person: This is the script       (plan.confirmScript)
 replay.proposePlan { planId }     → the kit's b-roll slots, checked (a fault comes back, nothing half-stored)
 a person: passes the plan gate     (plan.passGate { stage: "plan" })
 plan.generate { part: "frame" }   → the recorded start frames, 0 credits each by default
 a person: approves the frames      (Storyboard, A)
 plan.generate { part: "video" }   → 10 simulated credits a clip: a person approves the sum first
 the checks run on every take       (plan.runChecks, the verify plugin)
 a person: approves, passes the videos gate
 plan.cut                          → a Studio timeline of the approved clips, in script order
```

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Replay is a provider plugin like any other, driven through the kit's own job loop and transport | Every later step (checks, approvals, the cut) runs unchanged on a replayed take | A test-only code path |
| It is registered `neverActive`: only a plan that names it uses it, whatever order plugins are switched on in | The existing provider must stay the active one (the canvas generators use it); switching that one off and on must not hand the canvas to replay | Relying on registration order alone (a re-enabled provider registers after replay) |
| Costs are simulated and say so: the provider is `simulated`, so every quote carries `simulated: true`, and the price note reads "simulated: nothing is spent" | A demo shows the spend flow (a person approves a sum) without charging anything | No cost at all (the spend flow would go untested) |
| A request finds its recording by item and part first, then the kit's alias, then the same prompt, then the closest words | A plan built from the kit asks by slot, so its takes come back exactly; a plan of new words still gets the nearest real take | Prompt matching only; a random recording |
| The n-th request for one key answers the n-th recording, cycling | Two takes of a part are two different files, and asking again shows the next one | Always the first take |
| A recording is a file a request could have made (image, frame, end, video, line); the kit's 4K copies, cleaned pictures and uploads are not | No request makes them, and answering a frame request with a 4K copy would double a take | Indexing every record |
| The kit is read, never written; the counts and the read kit live in memory for the session | The owner's kit folders are read-only; a demo must leave no trace in them | Writing an index file into the kit |
| The demo plan's script is the kit's structured script (`project.json` sections + `plan/plan.json` `script`) when there is one, else `brief/script.txt` | A client brief's `script.txt` is notes and links with headings the reader does not know ("Hook 1-"): its first line was a URL and the kit's sections (H1 … P12) did not exist, so the word-for-word check compared nothing; the structured script names the sections the kit's slots use and starts with a spoken line | Parsing `script.txt` harder; asking a person to paste the script |
| `replay.newDemoPlan` and `replay.proposePlan` go through `plan.create` and `plan.propose`; a refused proposal answers the slots it built | Plugins never import each other; the plan's own checks judge the kit's slots like any proposal — a kit made before a rule may break it (a prompt over the word limit), and the caller fixes that in one round | Writing a plan straight into the plan store; shortening the kit's prompts silently |
| Its descriptions never name another provider | Nothing provider-specific lives outside that provider's own plugin | Naming the provider it stands in for |

## How to extend it

- A new kind of request (a sound, a sheet) is a part in `RECORDED_PARTS` and a model in the provider's catalog; `chooseRecording` needs no change.
- A test injects its own file reader with `useReplayFs(fs)` (`readTextFile`, `readFile`, `exists`) and arms the provider with `armReplayProvider({ settings })`.
- Each new command needs a row in `docs/handbook/command-catalog.md` with `*(plugin: replay)*`.
