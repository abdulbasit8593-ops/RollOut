# B-Roll Canvas — the architecture guide (start here)

This guide explains **how the program is designed and how it works**, part by part, in simple words, for a computer-science student who wants to understand every piece of it. It describes the program **as it is**. It holds no history: what changed when lives in the repo's `CHANGELOG.md` and in `git log`, nowhere else.

Every chapter has the same shape, so you always know where you are:

| Section | What it answers |
| --- | --- |
| **Purpose** | What is this part for? What are we trying to achieve with it? How did we achieve it? Read only this section and you still understand the part. |
| **Words you need** | Every technical term the chapter uses, one line each. |
| **How it works** | The mechanism, step by step, with ASCII diagrams and a "life of a …" trace. |
| **Decisions** | Every decision this part embodies, as a table: the decision, why we took it, what we rejected. This is where the *why* lives. |
| **Rules that must hold** | The invariants a change must never break (the numbered rules I1–I20 and corner cases C1–C30 are listed verbatim in `.claude/skills/bcv-kernel/references/`). |
| **Where it lives** | The files and folders, with links. |
| **Things that trip people up** | The mistakes a newcomer makes, and the fix. |
| **Terms for the glossary** | The chapter's terms; the glossary collects them all. |

Names in `backticks` are real names from the code (files, functions, store fields, CSS classes, command names). Search for them. Links to files are relative (`../../src/...`); open them next to the doc.

## The chapters

| # | Chapter | One line |
| --- | --- | --- |
| 00 | **Start here** (this file) | how to read the guide |
| 01 | [The big picture](01-the-big-picture.md) | what the program is and is for; the layer cake from the Rust shell to the plugins; the folder map; the invariant families |
| 02 | [Build, run and ship](02-build-run-and-ship.md) | Node, Vite, TypeScript, React, Tauri, cargo; every npm script; the gates; dev / release / browser mode; the worker binaries and the Python environment |
| 03 | [The desktop shell](03-the-desktop-shell.md) | Tauri and the two processes; capabilities; the supervisor and the OS workers; the gateway server |
| 04 | [The kernel](04-the-kernel.md) | commands, events, runs, media handles, registries, the plugin host and the plugin context; settings and secrets |
| 05 | [State, the controller and storage](05-state-controller-and-storage.md) | boot; `appStore` and `canvasStore`; the graph index; background patches and run settles; the canvas lane and the save scheduler; opening a canvas; IndexedDB; migrations; projects; undo |
| 06 | [The canvas](06-the-canvas.md) | how the canvas draws hundreds of cards smoothly: React Flow bound with stable props; the graph index; culling; the node shell (still and live cards); declared geometry; the card media layer; the level of detail; the moving layer and its GPU tile budget; gestures and zoom; ports and arrows; the performance rules and the bench |
| 07 | [Around the canvas](07-around-the-canvas.md) | the tabs strip, the docks, the Navigator, the Inspector, menus, dialogs, the strip under the canvas |
| 08 | [How a card gets onto the canvas](08-how-a-node-gets-onto-the-canvas.md) | every entry point (drops, Run, paste, Library, Documents, JSON, …) and the tail they share |
| 09 | [The media pipeline](09-the-media-pipeline.md) | handles, ingest and probing, posters, the URL cache, playback and decoders, waveforms, the colour grade |
| 10 | [Generation](10-generation.md) | the generation kit, provider plugins, Google Flow, batches, references, piles and curation |
| 11 | [The Studio](11-the-studio.md) | the main timeline: the model, the operations, the store, the player, sequences on the canvas, compound clips, export |
| 12 | [Local models](12-local-models.md) | the Python worker, transcription, the Audio and Transcript cards |
| 13 | [The Library](13-the-library.md) | the B-roll library plugin: scans, manifests, tags, the canvas bridge, the Inspector's form |
| 14 | [Documents and Prompts](14-documents-and-prompts.md) | scripts to canvases; the prompt library and picker |
| 15 | [Settings, the Terminal, Processes, the Docs Hub and the debug HUD](15-settings-terminal-processes-docs-hub-and-the-debug-hud.md) | the app's own instruments |
| 16 | [Shortcuts, tests and styling](16-shortcuts-tests-and-styling.md) | the keymap; what every test proves; the stylesheet and the theme tokens |
| 17 | [Agents and automation](17-agents-and-automation.md) | the MCP gateway, recipes, the action log; driving the app without a keyboard |
| 18 | [Glossary](18-glossary.md) | every term, one line |
| 19 | [The harness](19-the-harness.md) | the plan of record of each ad, the Storyboard, gates and trust, the four checks, knowledge, replay, generation and the first cut from a plan, the canvas drawn from a plan |

## Reading paths

| You have… | Read |
| --- | --- |
| 30 minutes, want the mental model | [01](01-the-big-picture.md) → [04](04-the-kernel.md) Purpose → [05](05-state-controller-and-storage.md) Purpose → [11](11-the-studio.md) Purpose |
| 2 hours, want the canvas | 01 → [06](06-the-canvas.md) (start with its Purpose and "The pipeline, from data to pixels") → [05](05-state-controller-and-storage.md) (the graph index, patches, saving) → 07 → 08 → [09](09-the-media-pipeline.md) (the pictures on the cards) |
| "How does the editor work?" | [11](11-the-studio.md) → [09](09-the-media-pipeline.md) |
| "How does generation execute?" | [10](10-generation.md) → [04](04-the-kernel.md) (runs) |
| "How do I build on the platform?" | [04](04-the-kernel.md) → [../handbook/index.md](../handbook/index.md) (the reference the app's Docs tab renders) |
| "How does an agent drive the app?" | [17](17-agents-and-automation.md) |
| "How does the harness work?" | [19](19-the-harness.md) (Purpose, then "The layers") → [04](04-the-kernel.md) (the spend gate) → [17](17-agents-and-automation.md) (the agent door) |
| Everything, in order | 00 → 19 |

## The other documents

- [../handbook/index.md](../handbook/index.md) — **the platform reference** for plugin authors and agents: commands and the full catalog, events, errors, runs, the media plane, node types, plugins, settings, theming, the gateway, workers, providers, the Inspector, the colour pipeline, the Navigator, the docks. The app renders it in its **Docs** tab.
- `src/plugins/<id>/docs/index.md` — each plugin's own page (also in the Docs tab, and mirrored into `.claude/skills/` for the coding agent).
- `docs/design/timeline-research.md` — what a CapCut-style timeline offers, the checklist the Studio is built against.
- `scripts/perf/README.md` — the canvas bench, the click-level smoke and the zoom-glitch probe: how the performance claims in the chapters are measured.
- `CHANGELOG.md` — the only place history lives.
- `CLAUDE.md` — the standing working agreements for the coding agent.

## Keeping the guide true

The code wins over the docs. When you change a folder, update the chapter that owns it (the folder map in [chapter 01](01-the-big-picture.md)). A new decision is a new row in that chapter's **Decisions** table — the decision, its why, and what you rejected — never a dated diary entry. A new term goes into the chapter's glossary list and into [18](18-glossary.md).
