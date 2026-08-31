# B-Roll Canvas

An infinite-canvas b-roll **generation + management** app, modeled on ElevenLabs Flows / ComfyUI — built as a **kernel + plugin platform** (the 13-phase conversion finished 2026-08-31). See `docs/architecture/00-START-HERE.md` for how the program is built, `docs/handbook/` for the platform reference, or open the **Docs** tab inside the app itself.

Drop hundreds (or thousands) of clips onto a dark dotted canvas, see them as poster cards, hover to preview, double-click to play, connect Image-Gen → Video-Gen node shells, and organize everything across as many canvases as you want.

---

## Run it (Windows, desktop app)

You need the Tauri toolchain (Rust via rustup, Node, the WebView2 runtime, MSVC build tools). Then:

```bash
npm install
npm run tauri dev        # dev mode with hot reload
npm run tauri build      # produces the .msi installer
```

First launch shows an empty "Canvas 1". Drag video files from Explorer straight onto the window.

## Run it (browser demo mode)

```bash
npm install
npm run dev              # then open http://localhost:5173 in Chrome
```

Everything works, with one honest limitation: files dropped in a browser have no real path, so they get a **session** badge and disappear on reload. The desktop app is the real thing; browser mode is for quick looks and development.

---

## What's inside

| Feature | Where |
|---|---|
| Infinite canvas, dotted grid, wheel zoom, box select | `src/canvas/FlowCanvas.tsx` (React Flow) |
| Bottom dock: Select / Hand / **+ Image Gen** / **+ Video Gen** / Import — click adds at center, **drag drops it where you release** | `src/canvas/DockBar.tsx`, `dockDrag.ts` |
| **Image Generation node**: prompt box with `@` references, blue reference input (click = upload, or drag any image's output onto it), Run, and a floating settings pill — batch **1x→4x** cycle, **model picker** (search / filter chips / credits), aspect (16:9·4:3·1:1·3:4·9:16), copy prompt, delete | `src/canvas/nodes/ImageGenNode.tsx`, `src/canvas/ModelPicker.tsx` |
| **Run ⇒ N "Generating…" cards** appear in a column in front, then fill — with the local placeholder painter (zero credits) or, by default in the app, real FlowPilot jobs; the engine seam is one file | `src/gen/genFeature.ts`, `src/gen/engine.ts` |
| **Generated-image cards**: `generated`/`uploaded` badges, **Select** check (generator outputs only), ♥ like; right-click an image → *→ Video gen · START/END frame / ingredient* or *→ Image gen · ingredient* spawns a wired generator in front | `src/canvas/nodes/GenImageNode.tsx`, `src/canvas/spawnGens.ts` |
| **Self-managing layout + piles**: 2+ references auto-stack into a cascade after a run; picking 1–2 results keeps them full-size with **blue edges** while the rest grey out and pile up; the pile's one visible edge shows **× N**; click a pile to expand, right-click to delete the unselected | `src/gen/genFeature.ts`, `src/canvas/autoLayout.ts` |
| **Typed edges**: wider strokes, blue/grey tones, mid-point ✕ on user-made connections (auto result edges have none); image → generator-ref and image → video are the legal links; `snapToGrid` keeps drags tidy | `src/canvas/edges/FlowEdge.tsx`, `src/canvas/edgeRules.ts` |
| **Video Generation node**: prompt + `@` refs, model picker (**Veo 3.1** "Low priority" / **Omni Flash**), **duration** (4/6/8s on Veo, +10s on Omni — clamped when switching), **Frames ⇄ Ingredients** toggle. Frames = two blue slots (first/last frame, one image each, new connection replaces old); Ingredients = one blue input, many refs — **videos allowed only on Omni Flash + Ingredients** | `src/canvas/nodes/VideoGenNode.tsx` |
| **Run (video) ⇒ N "Generating…" cards** → real local **webm placeholder clips** (canvas + MediaRecorder, zero credits) with poster frames; previews pick/pile/curate exactly like images | `src/gen/genFeature.ts`, `src/gen/engine.ts`, `GenVideoNode.tsx` |
| **Double-click any ready card** → the clip editor docks over the canvas (trim, speed, rename; the card becomes a Library item) | `src/canvas/openMediaEditor.ts`, `LibraryEditor` in `src/library/LibraryView.tsx` |
| **Rearrange**: right-click any node → *Rearrange* (or the floating top-center button) — references and UNUSED results pile up, while picked / ♥ **liked** / still-generating cards keep full slots in a column the pile can never overlap; whole sections push apart if they'd collide, and everything **tweens** into place (GSAP). Hover any card for the ♥ like button. Media cards expose a blue **output dot** (right edge) for dragging connections, with the + button above it; frame-slot connections are tagged **First frame / Last frame** on the wire | `src/gen/genFeature.ts # rearrange`, `CanvasActions.tsx` |
| **Hover rules**: images never preview on hover; **videos play inline, muted, in their own card** (only the hovered card ever mounts a `<video>`). Clicking any node **highlights all its connections** | `AssetNode.tsx`, `GenVideoNode.tsx`, `edges/FlowEdge.tsx` |
| Drop thousands of videos/images → instant placeholder cards in a tidy grid, hydrated by a background queue (2 at a time) | `src/state/controller.ts`, `src/media/*` |
| Poster thumbnails + duration + resolution probed **in the webview** (no ffmpeg needed) | `src/media/probe.ts` |
| Fullscreen viewer for any image/video card (one `<video>` element, zoom/pan) | `src/media/Fullscreen.tsx` |
| Minimap (bottom-right) + zoom controls + **fit view** rescue button | `FlowCanvas.tsx` |
| Multiple canvases: tabs, create / rename (double-click) / duplicate / delete, `Ctrl+1…9` jumping | `src/canvas/TabsBar.tsx`, `src/state/controller.ts` |
| Undo/redo (adds, deletes, moves, connects, duplicates, prompt edits) | `src/state/canvasStore.ts` |
| Autosave (500 ms debounce) + restore of viewport per canvas | `controller.ts` |
| Every shortcut in one file, rendered as the `?` cheatsheet | `src/shortcuts/keymap.ts` |
| Zoomed-out LOD: cards become flat color rects; off-screen nodes unmount (`onlyRenderVisibleElements`) | `LodContext.tsx`, `AssetNode.tsx` |

## The platform (kernel + plugins)

Since the 2026-08 conversion the app is a small **kernel** with everything user-facing living as **plugins**:

- **Command bus** — every user-initiated mutation is a named command with a zod schema (95 core commands; `Ctrl+K` opens the palette; `docs/handbook/command-catalog.md` lists them all, drift-tested).
- **Event hub** — one typed event bus (`docs/handbook/events.md`); the Terminal drawer narrates everything.
- **Runs** — every unit of work (generation, ingest, probes, playback, library scans) is a RunRecord with a guaranteed lifecycle, visible and cancellable in the **Processes** tab; finished runs and the action log **persist per project** (last 2000 each), and result cards carry their run's id ("Show run" / "Re-run with same settings" on the card menu).
- **Media plane** — bytes are written once and move as MediaHandles; one object-URL cache, content-keyed poster cache, a video-slot budget.
- **Plugin host** — tabs, panels, overlays, themes, settings and node types are plugin contributions. Installed plugins live under `<appData>/plugins/<id>/` behind a **per-version consent screen**; `examples/plugins/storm-theme/` is the demo. Secrets go through the OS keychain.
- **Docs Hub** — the **Docs** tab renders `docs/handbook/` and every plugin's own docs inside the app.
- **Studio** — the reference plugin: build clip sequences from the canvas pool and play them fullscreen.
- **Agent gateway** — an MCP server on `127.0.0.1` (per-launch bearer token, shown only in Settings → Agent) so external AI agents can read state and dispatch commands (⚡-badged); recipes record and replay command sequences.
- **OS workers** — a Rust-supervised `media-worker` process fingerprints library files off the UI thread (heartbeats, crash restarts, live CPU/RSS in Processes → Workers; byte-identical in-page fallback so the browser build loses nothing).

## The Library tab

Switch with the **Canvas | Library** toggle in the top bar. The Library is a
catalog (files never move): add any number of b-roll directories, they get
scanned recursively and every video is fingerprinted with a content-based id
(`br_…`) — identical files across directories collapse into ONE entry
automatically, and the id survives renames, moves, cloud round-trips and
other devices. Cards keep 5:4 / 3:4 / 9:16 clips uncropped (letterboxed at
max size); hovering plays the clip inline & muted. Click a card to edit
name, description, categories, tags, ★ stars and a color label in the right
panel; the toolbar filters by all of those plus search and sort, and the
sidebar filters by directory (or all at once). Each directory carries a
portable `.broll-library.json` sidecar any program can ingest — see
`docs/architecture/11-the-library-tab.md` for the schema and the design
rationale (content-addressing, Lightroom-style cataloging, fclones-style dedupe).

**The clip editor**: double-click any card → a player sized to the clip's
aspect (4:5 / 3:4 / 9:16 all display big) with a full-clip **waveform
timeline** — drag the bright edges to set In/Out, click to seek. Keys:
Space play · **W/S** speed ±0.01× · **A/D** pull In/Out inward ·
**Shift+A/D** push them outward · just typing renames the clip · Esc closes.
Trim + speed save as metadata (non-destructive, rides the manifest).
**Search grammar**: type anywhere to search; `@word` = category, `#word` =
tag; the search bar, names, descriptions, tags and categories all
autocomplete from the library, and every category/tag ever used shows as a
one-click chip. **Export B-Rolls** renders every edited clip (trim + speed,
named by its library name) into a folder you pick and byte-copies the
untouched ones losslessly.

## Projects

The app now opens Photoshop-style: a **project gate** lists your projects
(most recent first, hover-delete with a two-step confirm that also removes
that project's canvases and documents) and creates new ones — name plus
category, where the nine lanes are visible but only **Ai UGC** is enabled
today. Canvases and documents are project-scoped (the tab strip and the
Documents nav show only the active project's); the Prompts library and the
b-roll Library stay global. On first launch after this update, any existing
canvases and documents are migrated into an auto-created **"My project"** so
nothing is lost. The top bar shows the open project as a chip — click it to
autosave and return to the gate.

## The Documents tab (restructured)

The tab now works one group at a time: the sidebar's **Structure** tab lists
every hook and paragraph (with + buttons to add either) and clicking one
focuses it in the middle; the **B-Rolls** tab lists every marked b-roll in
document order — click to jump straight to its line (scroll + flash) and make
it the Library target, with a teal dot showing which already have clips.
Frames moved out of this tab entirely (the data survives in the model and
JSON; the canvas pipeline uses it). The structure editor shows the source as
one row per paragraph with a live badge per row — H1, P2-L3 (+2), unused —
recomputed as you type; Enter splits a row, Backspace at the start merges up.
Library tiles hover-play, and double-clicking docks a big player inside the
panel with one-click Assign.

## The Documents tab (previous notes)

The script hub for the Veo pipeline: upload a **.docx** (or .txt) and the
tab **auto-structures it** — `HOOK 1/2/3` and `BODY` headers are recognized
in every shape the real scripts use (Heading styles, bold headers glued to
their content like `HOOK 1This will…`, colon/parenthetical forms like
`BODY (VO):`, bare `HOOKS` lists, quoted lines), long paragraphs split into
sentence lines past ~24 words, and the blocks appear ready-made. Scripts
without recognizable headers fall back to manual placement — or one click on
**Structure with AI**, which sends the source lines to OpenRouter
(`openai/gpt-4o-mini`) using the `OPENROUTER_API_KEY` from your environment
(read via a tiny Rust command; unset = a polite toast). Every paragraph also
remains a source line: Create **Hook** and **Paragraph** blocks
(click a block header to make it the *target*, then click source lines to
place them — or type lines manually). Inside a line, **select words → Mark
as B-Roll**: the highlight becomes a child block in a tree under the line,
ordered by occurrence; click a highlight to remove it. Lines carry
**left/right extra words** (green dashed chips; the + menus draw from lists
managed in **Settings**, and the JSON keeps extras separate from the line),
**start/end frames** picked from the canvas (the gallery opens with search
focused, ♥ liked filter on by default, and **Tab cycles the images**),
a **duration cycle** (8→6→4s; Omni adds 10) and a **model toggle**
(Veo 3.1 ⇄ Omni). Indexes read `H1-L2` / `P3-L1`; every line has a copy
string (`P2-L3 - "…"`), a copy-JSON button, a word count colored by the
per-document **two-way slider** (orange past the lower bound, red past the
upper), and the whole document exports as one JSON tree
(`schema: broll-document`).

### Documents editor (v2)

The tab is now a real editor: an **icon rail** on the far left (upload,
one icon per document — right-click to delete — and the source-editor icon
at the bottom), **Hooks and Paragraphs as separate sections** with their own
+ buttons, and every line as its own separated row that **highlights while
you work in it**. Line text is fully editable in place: **Backspace at the
start merges into the previous line, Delete at the end pulls the next line
up, Enter splits at the caret**, and b-roll marks re-find their words after
every edit (marks whose words are deleted disappear; a mark cut in half by
a split is dropped). Frames are **big 9:16 cards with the name below**;
double-click opens the **zoomable previewer** (wheel/buttons, drag to pan).
Word counts read **green in range, yellow below, red above**. The
**source editor** (bottom rail icon) shows exactly what the app read with a
live structure readout — press Enter before a glued "HOOK 2", Apply, and
the blocks rebuild. A **mini Library** docks on the right: click a b-roll
block to target it, click a clip to assign (double-click previews the
video); assigned clips appear on the b-roll row and in its JSON. And the
**Terminal** drawer at the very bottom of the whole app narrates everything
(imports, marks with their line indexes, merges, clip assignments) and can
print the selected document's full JSON.

## The Prompts tab

A visual recipe book for prompts: each prompt stores its TEXT plus the
EXAMPLE OUTPUTS it produced, because you'll hunt for an art style with your
eyes, not by re-reading words — the sidebar is a cover-first index for
exactly that. Prompts are image- or video-kind (filterable + searchable),
and each has named VERSIONS ("Human" and "Objects" by default; double-click
a chip to rename, + to add). The gallery shows outputs at full 9:16;
double-click any image to copy it onto the canvas as a card, or use the
hover clipboard button to copy it as PNG for outside tools; "Copy prompt"
copies the active version's text. On the canvas, both generators grow a 📖
button that opens the same library as a picker — search, filter, see covers
at true proportion, and click a version to drop its text straight into the
generator.

## Shortcuts

Press `?` in the app for the always-current list. Highlights: `V`/`H` tools · hold `Space` to pan · `F` fit all · `Z` zoom to selection · `Ctrl+=`/`Ctrl+-`/`Ctrl+0` zoom · `Delete` · `Ctrl+A`/`Ctrl+D` · `Ctrl+Z`/`Ctrl+Shift+Z` · `Ctrl+T` new canvas · `Ctrl+Tab` next canvas · `Ctrl+1…9` jump. `Ctrl+W` is deliberately unbound (OS/browsers own it) — delete canvases from the tab strip.

## Things worth knowing (Windows realities)

1. **Why dock-dragging isn't HTML5 drag-and-drop:** Tauri's OS file-drop handler (`dragDropEnabled: true` in `tauri.conf.json`) is what hands us real file *paths* — but on Windows/WebView2 it also swallows HTML5 drag events inside the app. So internal drags use pointer events (`src/canvas/dockDrag.ts`). Keep it that way for any future drag features.
2. **Codecs:** previews decode with WebView2's own codecs. MP4/H.264, WebM and images are fine; some `.mkv`/HEVC files may show an error card ("unsupported codec") even though the file is valid — that's the decoder, not the file. The Veo/Flow MP4s this app is for play fine.
3. **Storage:** canvases and thumbnails persist in the app's WebView storage (IndexedDB) via a swappable `StorageAdapter` — an alternate backend implements the same nine methods, nothing else changes.
4. **Performance rules baked in:** asset cards never contain `<video>` elements; only the hovered card mounts one, plus one fullscreen player; imports run through a small queue; far zoom renders flat rects. If you add features, don't break those four.

## Scripts

```bash
npm run dev      # vite dev server (browser mode)
npm run build    # typecheck + production bundle (also used by tauri build)
npm run test     # vitest unit tests (62 files / 520 tests)
npm run check    # typecheck + tests + theme-token gate + skills-mirror check — the pre-commit gate
npm run tauri    # tauri CLI passthrough (dev / build)
bash scripts/verify.sh        # the full session gate: check + build + worker binary + cargo check/clippy/test
node scripts/build-worker.mjs # build the media-worker binary once (dev + tauri build both find it)
```

## Docs

- **`docs/architecture/00-START-HERE.md` — the full architecture guide (chapters 00–17, beginner-friendly, every term defined, every claim linked to a source line).** Start there.
- **`docs/handbook/` — the platform reference** (commands, events, runs, media, plugins, installing, settings, theming, node types, agent gateway, workers) — also rendered inside the app: the **Docs** tab.
- `docs/architecture/17-kernel-and-plugins.md` — the platform chapter: migration log + decision log of the whole 13-phase conversion, plus `CHANGELOG.md` for the per-phase summaries.
- The conversion's working documents (the phase plans and the spec) were removed after completion — `git log` has them if you're curious.

## Troubleshooting

- `npm run tauri dev` complains about Rust/toolchain → `rustup update` usually fixes it.
- Port 5173 busy → close the other dev server (the port is strict on purpose so Tauri finds it).
- A card shows the red error state → hover it; the tooltip has the reason (usually codec or an unreadable path).
