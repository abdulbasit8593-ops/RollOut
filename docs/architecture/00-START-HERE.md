# B-Roll Canvas — The Architecture Guide (start here)

> This guide explains **how the whole program is designed and how it works**, from the system-design point of view, in simple words, for a computer-science student who wants to understand every part of it.
> It was written by reading the actual source code, and every chapter was then independently re-checked against the code, claim by claim and line by line. The 13-phase **platform conversion is COMPLETE** (31 August 2026): the app is now a small kernel (commands, events, runs, media, registries, plugin host) with everything user-facing as plugins, plus an MCP agent gateway and Rust-supervised OS workers. Chapter 17 is the full migration + decision log of that conversion; `docs/handbook/` (also rendered in the app's **Docs** tab) is the day-to-day platform reference.

---

## How to read this guide

- **Every chapter follows the same 9-section shape**, so you always know where you are:
  1. What this part is for (plain words) · 2. Words you need to know first · 3. The big picture (diagram + analogy) · 4. Step by step traces ("life of a …") · 5. File by file · 6. How it talks to the rest of the app · 7. System design view · 8. Things that trip people up · 9. Check yourself (questions + answers).
- **Every technical term is defined the first time it appears in a chapter**, and all of them are collected in [chapter 16, the glossary](16-glossary.md).
- **File and line references are clickable links** like [controller.ts:39](../../src/state/controller.ts#L39). In VS Code, Ctrl+click opens the file at that line. Read the docs with the code open next to them.
- **Diagrams are plain ASCII** inside code blocks so they render everywhere (VS Code preview, GitHub, any editor).
- Names in `backticks` are the **real names from the code** (files, functions, store fields, CSS classes). Search for them.

## Suggested reading paths

| You have… | Read |
| --- | --- |
| 30 minutes, want the mental model | [01](01-the-big-picture.md) → [04](04-the-core-state-controller-and-storage.md) §1–3 → [14](14-how-the-tabs-talk-to-each-other.md) §1–3 |
| 2 hours, want the canvas | 01 → 04 → [05](05-the-canvas-react-flow-nodes-and-edges.md) → [07](07-every-way-a-node-gets-onto-the-canvas.md) → [06](06-canvas-chrome-panels-and-previews.md) |
| "How does it compile and how does Tauri fit?" | [02](02-how-the-program-is-built-and-run.md) → [03](03-tauri-the-desktop-shell.md) |
| "How does generation really execute?" | [09](09-the-generation-engine-jobs-transports-flowpilot-and-the-terminal.md) → [10](10-generation-features-batches-references-piles-curation-and-rearrange.md) → [08](08-media-pipeline-ingest-probe-posters-and-playback.md) |
| "What did the platform conversion do to the code?" | [17](17-kernel-and-plugins.md) (the migration + decision logs) — the phase-by-phase summaries are also in the repo's `CHANGELOG.md` |
| "How do I use the platform (commands, events, runs, plugins, workers)?" | [../handbook/index.md](../handbook/index.md) — or the **Docs** tab inside the app |
| Everything, in order | 00 → 01 → 02 → 03 → 04 → 05 → 06 → 07 → 08 → 09 → 10 → 11 → 12 → 13 → 14 → 15 → 16 → 17 |

## The chapters

| # | Chapter | One line |
| --- | --- | --- |
| 00 | **Start here** (this file) | how to read the guide |
| 01 | [The big picture](01-the-big-picture.md) | what the program is; the layer cake (Rust shell → web page → components → stores → features → storage); the honest answer to "is there a kernel?"; the five sentences that explain 80% of the code |
| 02 | [How the program is built, compiled and run](02-how-the-program-is-built-and-run.md) | Node, Vite, TypeScript, React, Tauri CLI, cargo; every npm script; dev mode vs release build vs browser mode; what every dependency is for |
| 03 | [Tauri — the desktop shell](03-tauri-the-desktop-shell.md) | the two processes and IPC; `main.rs` line by line; `tauri.conf.json`; capabilities/permissions; the asset protocol; every place the frontend calls Tauri |
| 04 | [The core: state, controller and storage](04-the-core-state-controller-and-storage.md) | boot sequence; `appStore` and `canvasStore` field by field; undo/redo; autosave; `StorageAdapter` + IndexedDB; migrations; projects; the master table of everything the app saves and where |
| 05 | [The canvas: React Flow, nodes and edges](05-the-canvas-react-flow-nodes-and-edges.md) | what React Flow is; `FlowCanvas.tsx` prop by prop; all six node types and their handles; the edge rules; coordinates, zoom and LOD; the layout math |
| 06 | [Around the canvas: chrome, panels, previews](06-canvas-chrome-panels-and-previews.md) | dock + pointer-ghost drag; tabs strip; rails; context menu; clipboard; fullscreen; the one media editor (double-click → `openMediaEditor` → `LibraryEditor`); which unmounted panel/preview leftovers Phase 0 removed |
| 07 | [Every way a node gets onto the canvas](07-every-way-a-node-gets-onto-the-canvas.md) | one master table of all entry points (drop, import, dock, +, Run, paste, library, prompts, documents, load, undo) and the common tail they share |
| 08 | [The media pipeline](08-media-pipeline-ingest-probe-posters-and-playback.md) | ingest queue; probing files in the webview; poster JPEGs; object-URL cache; the four performance rules and how the code enforces them |
| 09 | [The generation engine](09-the-generation-engine-jobs-transports-flowpilot-and-the-terminal.md) | the engine seam; the priority job queue; placeholder vs FlowPilot transports; the Google Flow protocol; test mode; the Terminal |
| 10 | [Generation features](10-generation-features-batches-references-piles-curation-and-rearrange.md) | batches, references and frame slots, piles, pick/curate, ♥ like, the + button, Rearrange (GSAP tweens), the layout formulas |
| 11 | [The Library tab](11-the-library-tab.md) | content-addressed ids; scanning; sidecar manifests; filters and search grammar; the clip editor and waveform; export; the canvas bridge |
| 12 | [The Documents tab](12-the-documents-tab.md) | script → hooks/paragraphs/lines → b-roll marks → frames; `.docx` parsing; the editor; AI structuring via OpenRouter; building canvases from a document |
| 13 | [Prompts, Gallery and Settings](13-prompts-gallery-and-settings-tabs.md) | the prompt recipe book and picker; copying outputs to the canvas; the gallery's history (its last file was removed in the post-completion cleanup); settings |
| 14 | [How the tabs talk to each other](14-how-the-tabs-talk-to-each-other.md) | "tabs" are just `appStore.view`; stores as shared memory (who reads/writes what); the explicit bridges; dependency map; project-scoped vs global data |
| 15 | [Shortcuts, tests and styling](15-shortcuts-tests-and-styling.md) | the keymap as data; every shortcut; what each test file proves; how `styles.css` is organized; GSAP and icons |
| 16 | [Glossary](16-glossary.md) | every term used in the guide, defined in one line |
| 17 | [Kernel and plugins: migration log + decision log](17-kernel-and-plugins.md) | appended every phase of the platform conversion — what changed in the tree and in saved data, and every autonomous decision with its why |

## Other documents in `docs/`

- [../handbook/index.md](../handbook/index.md) — **the platform reference** (16 pages): commands + the full catalog, events, errors, runs & Processes, the media plane, node types, plugins + authoring + installing, settings, theming, the agent gateway, OS workers. The app renders these in its **Docs** tab.
- The conversion's working documents — the work order (`BCV_PLATFORM_PROMPT.md`), its pre-flight verification, and the 13 per-phase implementation plans — were **removed after the conversion completed** (31 August 2026). They are historical, not reference: everything durable from them lives on in chapter 17 (decisions), `CHANGELOG.md` (what shipped per phase), `CLAUDE.md` (the standing invariants), and `.claude/skills/bcv-kernel/references/` (the invariant ledger I1–I14 and corner cases C1–C30, verbatim). `git log` can resurrect any of them.

## Keeping this guide true

The guide describes the code as of **22 August 2026**, updated through **every phase of the platform conversion, which completed 31 August 2026** (chapter 17 lists exactly what each phase changed). When you change the code, the chapter to update is the one that owns the folder you touched (see the folder map in chapter 01 §5); significant decisions still get a row in chapter 17's decision log. Line links are the most fragile part — if one stops pointing at the right place, fix the number; the text around it usually still holds.
