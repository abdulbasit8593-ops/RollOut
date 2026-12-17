# The canvas gate (`scripts/perf/`)

Two scripts measure the canvas the same way before and after every change of the canvas
rebuild, and they are its gate:

- **`canvas-bench.mjs`**, the benchmark. It starts its own copy of the app, fills canvases
  with 100 and 400 realistic cards of every node type, moves around them the way a person
  does with a touchpad, and writes the numbers to `out/<tag>.json`. With `--assert <profile>`
  it judges the run against `thresholds.json` and exits 1 on a miss.
- **`smoke.mjs`**, the click-level smoke (about 85 s). It seeds a small canvas, first checks that
  no sound card reads its file at mount and that the Inspector makes a waveform once (`waves`), then clicks,
  drags, box-selects, connects, deletes, hovers, pans with Space, plays a video in the
  Inspector, Shift-clicks, right-clicks, places a text label with a double-click and drops cards on the strip and on a
  sequence card, goes Canvas → Studio → Canvas and runs a generator (placeholder engine), checking what a person would notice. Every rebuild step runs it.
- **`shift-probe.mjs`**, the Shift-click probe (about 1 min). It opens a 100-card canvas and adds cards to a
  selection with Shift + click the way a hand does it: perfectly still, with 2 px of movement between the press and
  the release, and on a card inside the dashed group box. Every case must keep the selection. Port 5196.
- **`zoom-glitch.mjs`**, the GPU-memory probe for long zoom gestures (about 3 min). It opens the 400-card canvas with
  the panels open, zooms deep in, then runs continuous Ctrl+wheel sweeps (deep → far → deep, no pause, so the moving
  hint stays on), and reports how far the zoom drifted from the zoom the layer was made at, the share of black in
  the Inspector and the top bar in every screencast frame, and Chromium's tile-manager out-of-memory signals
  (`had_enough_memory_to_schedule_tiles_needed_now: false`). Those signals are what made the app's chrome flash
  black while zooming; they must stay at 0. `--dpr 2` is a 4K screen's pixel count; `--dpr 2.5` / `--dpr 3` check
  that denser windows keep the hint off (`--inject-css` turns it off by hand for a baseline). Port 5197.
- **`grade-fps.mjs`**, the grading frame-rate bench (about 40 s). It grades one video card through `adjust.set`, switches to the release build, plays the card in the Inspector for 10 s and writes `out/grade-fps-<date>[-n].json` (page median / 5th-percentile fps, the screen's refresh rate, the clip's fps, video frames expected vs presented, graded new frames per presented frame, a one-line claim). `--assert` needs the page rate at 0.95 x the refresh rate or better, at least 0.98 graded draws per presented video frame, and the expected frames presented; `--no-grade` is the ungraded baseline. Port 5199, like the canvas bench: never run both at once.

Nothing here touches your real data. The browser gets a **throwaway profile** in the OS temp
folder (deleted afterwards). The app is served by the scripts' **own Vite servers** (the bench on
port 5199, the smoke on 5198; your `npm run dev` / `tauri dev` on 5173 is never touched, and a
port that already serves something is refused), each with its own dependency cache
(`.vite-cache/`, `.vite-cache-smoke/`). Every process a script starts, it stops.

Needs only Node 22+ (the global `WebSocket` and `fetch`) and Edge or Chrome. No npm dependencies.

## Run it

```bash
# the smoke: exit 0 = every required check passed (EXPECTED-FAIL lines are known, listed failures)
node scripts/perf/smoke.mjs
node scripts/perf/smoke.mjs --only ring,drag        # some checks only; --headed to watch

# the release-build bench, judged against a gate profile (exit 1 on any miss)
node scripts/perf/canvas-bench.mjs --prod --tag after-c1 --assert C1

# judge a stored result again without running anything
node scripts/perf/canvas-bench.mjs --check scripts/perf/out/after-c1.json --assert C1

# the four modes of the release gate, appended into one file
node scripts/perf/canvas-bench.mjs --prod --tag release
node scripts/perf/canvas-bench.mjs --prod --dpr 2 --tag release --append
node scripts/perf/canvas-bench.mjs --prod --dpr 2 --no-gpu --tag release --append
node scripts/perf/canvas-bench.mjs --tag release --append
node scripts/perf/canvas-bench.mjs --check scripts/perf/out/release.json --assert A   # the release verdict

# a quick look: one size, a short idle, no profile pass
node scripts/perf/canvas-bench.mjs --sizes 100 --idle 3000 --no-profile --tag quick

# an A/B experiment without editing src/
node scripts/perf/canvas-bench.mjs --prod --sizes 400 --tag no-dots --inject-css ".react-flow__background{display:none}"
node scripts/perf/canvas-bench.mjs --prod --sizes 400 --tag lod-off --flags lod=false   # only when the app reads window.__bcvFlags.lod (none does today)
```

A full bench run (both sizes, the profile pass, the back-fill) takes about 12 minutes; `--prod`
adds the build. Run perf gates on the **release build** (`--prod`) on an otherwise **idle**
machine: no parallel builds, tests or other benches.

| Flag | Meaning |
| --- | --- |
| `--sizes 100,400` | card counts, one seeded canvas each (plus a wide-grid copy of each) |
| `--prod` | measure a production build (vite build + vite preview) instead of the dev server |
| `--dpr 2` | device scale factor; 2 ≈ a 4K screen at 200 % |
| `--no-gpu` | software raster + compositing (`--disable-gpu`): a GPU-blocklisted WebView2 |
| `--headed` | a real window instead of headless (off-screen at x = −3000) |
| `--idle 12000` | how long "left alone" lasts before the after-idle pans (ms) |
| `--browser edge\|chrome` | which browser (Edge by default: Tauri on Windows is WebView2 = Edge) |
| `--tag name` / `--append` | output file `out/<name>.json` (default `last`, git-ignored: a run without a tag never overwrites the committed baselines); append instead of overwrite (one run per mode) |
| `--compare file` | print before → now for every scenario |
| `--assert profile` | judge the run against `thresholds.json` → `profiles.<profile>`; exit 1 on any miss |
| `--check file` | with `--assert`: judge every run stored in `file`, measure nothing |
| `--baseline file` | the file ratio rules compare with (default `out/baseline-v2.json`) |
| `--flags k=v,k2` | `window.__bcvFlags = { k: "v", k2: true }` in every page: a switchboard the app may read to A/B an idea |
| `--inject-css "css"` | add a stylesheet to every page load |
| `--seed 1` | the first bench's canvases (media cards, generators, result edges; no notes, references, piles, extras band or thumbnails): reproduces `out/baseline.json` (mode suffix `-seed1`) |
| `--skip-grid` / `--no-backfill` / `--no-profile` | skip the wide-grid scenarios / j_backfill / the CPU-profile + trace pass |
| `--save-trace` | keep the raw traces (`out/*.trace.json`, open in DevTools → Performance) |
| `--profile-scenarios a,b` / `--trace-scenarios a,b` | run those scenarios (`b_zoom`, `b3_zoom_sweep`, `g_pan_z03`, `g_pan_fit`, `g_pan_z035_full`) under a CPU profile / a kept trace (`out/<tag>-<mode>-n<N>-<scenario>.*`, the last one without `n<N>-`); their numbers are then slightly pessimistic |
| `--only a,b` | run only these scenarios (the cold open always runs; a block runs when it holds one of them): an iteration aid, about 2 minutes a mode; a gate judges a full run |
| `--remake-media` | re-record the clips / images in `out/media/` |

The mode name (`meta.mode`) says how a run was made: `prod-headless-dpr1`, `prod-headless-dpr2`,
`prod-headless-dpr2-nogpu`, `dev-headless-dpr1` (plus `-css` / `-flags[...]`). Compare like with like.

## What gets seeded (seed v2)

The app opens on the project gate. The scripts get past it the way the UI does: in Vite dev a
page-side `await import("/src/…")` returns the **same module instances** the running app uses, so
`seed-page.js` calls the app's own code (`project.create` / `project.enter`, `getStorage().setPoster`
/ `saveCanvas`, the Studio's document helpers). With `--prod` the bench seeds through the dev
server first, then builds the bundle and serves it with `vite preview` on the SAME origin
(IndexedDB belongs to the origin, so the production app finds the seeded project).

Each canvas `bench-<N>` holds, in bands so any view shows every kind:

- **N/2 generated results** in batches of 4 beside their generator (N/8 generators). 3 of 4 batches are videos (`genVideo`, 9:16, the clip bytes in the blob store), 1 of 4 images (`genImage`). Image batches from the 4th band row on are **piled** (`stacked`, the collapsed pile with its count badge).
- **N/2 imported assets** (`asset`, 16:9) on the drop grid, 3 of 4 videos, 1 of 4 images (files in `out/media/`).
- **a text note under every generator**, attached to it (a note edge), and **a reference picture wired into every generator** from its band's image assets: an image generator's `ref`, a video generator's `ref` / `frameFirst` / `frameLast` in turn.
- **an extras band** under everything: a **sequence card** with its timeline (3 clips), an **Audio card** (`py.audio`) from a video, a **Transcribe card** fed by it, a **Captions card** (`py.transcript`, 30 words) with a text label under it, an **audio asset** (a WAV), and a card whose plugin is gone (the I20 placeholder).
- **every card has its own poster**: a distinct 1280 px JPEG at quality 0.9 (about 270 KB), and its **thumbnail** under `thumb:<posterKey>` (480 px WebP q0.8, about 13 KB: the media standard's card tier), like a canvas whose thumbnails were already made. `j_backfill` deletes them.
- `bench-<N>g`: the same cards as a WIDE grid of bands (a zoomed-out view holds as many as possible), and `bench-empty`, where every fresh page load starts.

Everything is deterministic (seeded PRNG) except the node ids. Measurement never uses the app's
modules: `page-bench.js` reads the DOM React Flow renders and the app's read-only counters
(`window.__bcvPerf`), so the same scenarios run on the dev server and on a production build.

## The scenarios

Before every scenario the view is put back exactly where the document opens (x 60, y 60, zoom 0.6)
with real input. Input is real browser input over CDP (`Input.dispatchMouseEvent` / `dispatchKeyEvent`).

| Name | What happens | The question |
| --- | --- | --- |
| `e_open_cold` | fresh page load, click the `bench-N` tab; counters for 10 s | how long until every card in view shows its picture, first time |
| `a_pan_fresh` / `a2_pan_repeat` | a 3 s two-finger pan (60 wheel events/s, two circles of radius 450 px), then again | is panning smooth right after opening; warm |
| `c_idle_visible` → `c_pan_after_idle` | 12 s untouched, then the pan | does the idle page do work; the user's "left it, came back" case |
| `d_pan_after_hidden` | 12 s minimised (headless: another tab in front), restore, pan at once | the "I was in another app" case |
| `b_zoom` → `b2_pan_after_zoom` | 3 s pinch in / out across the LOD threshold, then the pan | is zooming smooth; does a zoom leave the canvas slower |
| `b3_zoom_sweep` → `b4_pan_after_sweep` | 0.6 → 0.2 (hold) → 0.6 (hold), twice, then the pan | two LOD round trips |
| `e_open_warm` | away to `bench-empty` and back; counters for 20 s | reopening a canvas this session already showed; saves / poster reads after an open |
| `f_hover_generated` / `f_hover_asset` | pointer onto a video card; its state every frame, plus a screencast of a second card | does the card blank before the video plays |
| `i_pan_inspector_playing` | click a video card (the Inspector plays it), then the pan | store writes per second while the Inspector plays; the pan's cost |
| `l_pan_live` | click a generator (its editor live), then the pan | a live card in view |
| `k_drag` | drag an image card for 2 s (60 moves/s), release, Ctrl+Z | a drag's frames and script time; undo restores |
| `g_tab_return` | the Studio tab for 3 s, back to the Canvas tab, pan at once | how many nodes the return re-measures; the first pan after it |
| `g_open_grid`, `g_pan_z03`, `g_pan_fit` | the wide grid: open, a pan at zoom 0.30, a pan at the zoom that fits all | zoomed out; everything in view (below the LOD threshold) |
| `g_pan_z035_full` | Ctrl+Space (every panel closed), zoom 0.35, the pan (~130 cards in view) | the most cards a full screen shows with pictures |
| `j_backfill` | LAST, largest N: the `thumb:` keys deleted, a fresh open, a pan at once; 20 s | the thumbnail back-fill: long tasks, a pan during it, thumbnails back |

The largest N also gets a **profile pass**: a second cold open (CPU profile), traces of a pan,
a pan after idle and a pan after a zoom, and a CPU profile of the pan after a zoom.

## Reading the numbers

Per scenario (in `summary`, printed as a table):

- **fps**: frames the page produced per second (rAF count); the ceiling is the display rate (`meta.refresh`, 165 Hz on this laptop).
- **p50 / p95 / max FrameMs**: time between frames. Smooth = p95 near the display interval (6 ms at 165 Hz).
- **framesOver50ms**, **longTasks / longestTaskMs**: visible hitches; main-thread tasks over 50 ms.
- **lag** (`lagAfterInputMs`): how long the canvas kept moving after the last input event (near 0 = it follows the fingers).
- **metrics**: `scriptMs` / `taskMs` (Chrome's counters for the window), and every **declared app counter** (`src/debug/perf.ts` → `COUNTERS`) as a delta and a per-second rate: `storeUpdates` (the canvas store and the Studio timeline; the Inspector playhead is a clock and adds none), `hubEvents`, `saves`, `indexBuilds`, `patchFlushes`, `contentRevs`, `posterReads`, `rfDimensionChanges`, `termNotifies`, `mediaQueued` (one per job the app media scheduler creates; a counter the app does not wire yet reads 0). Opens add `paintedMs`, `mountedMs`, `posterReadsAfterOpen`, `savesAfterOpen`, `rfDimensionChangesOnOpen`; hovers `blankFrames`, `firstVideoFrameMs`; `g_tab_return` `rfDimensionChangesOnReturn`; `j_backfill` `deletedThumbs`, `thumbsAfter20s`, and `idleLongTasks` / `idleLongestTaskMs` (the rest of the 20 s after the pan, when the jobs the pan held run; the row's own `longTasks` are the pan's).
- **stepCv**, **wheels**, **cdp**, **loaf**, **profiles**, **invalidations**: how evenly the canvas moved, coalesced wheel events, main-thread time by kind, long animation frames with script attribution, the top self-time functions, what repainted every frame.

## The gate (`thresholds.json`, `--assert`)

A profile is a list of rules: a metric of some scenarios, for some modes and sizes, against an
absolute `min` / `max`, or a factor of another file (`ratioOf: "baseline-v2"`, same mode), of
another scenario of the same run (`ratioOfScenario`), or of another metric of the same row
(`ratioOfMetric`). A profile may `include` others. A scenario or metric the run lacks FAILS, and a
profile that checks nothing fails too. Profiles: `A` (release acceptance: `R` plus the rows of `C7`, `M8` and `C8`, judged on
`out/release.json`, the four modes at N = 100 and 400), `R` (the renderer switch),
`C1`, `C2a`, `C2b`, `C3`, `C5`, `C7`, `C8`, `M3`, `M8`, `F2a`, `F2b`, `F3`, `L1`, and `no-regress`.
`out/baseline-v2.json` is HEAD before the rebuild (seed v2, the four modes, N = 100 and 400).

A profile may also carry **`exceptions`**: an accepted miss of ONE rule, named, reasoned (`why`)
and scoped to the exact modes, sizes and scenarios that miss, with its own accepted limit and
optional `requires` (other metrics of the same row that must still hold). A result that misses
the rule but meets the exception passes, printed `acc` with the exception's id; beyond the
exception it still fails. The rule itself is unchanged everywhere else, so profile `R` alone
still names the miss. Only profile `A` carries exceptions, and none loosens a frame-rate rule
of a GPU mode (tests/perfGate.test.ts pins both):

| Exception | Scope | Accepted | Why |
| --- | --- | --- | --- |
| `software-raster-full-pane-pan` | `prod-headless-dpr2-nogpu`, N = 100 and 400, `g_pan_z035_full` fps | ≥ 25 (rule: ≥ 55; measured 26.3 / 28.3) | Software raster only: a WebView2 that fell back to software drawing. The owner's machine composites on its GPU (148-158 fps there). The dot grid alone holds that pane near 27 fps; hiding it was rejected as a visible change for 43-46 fps that still misses, and a composited layer makes software compositing slower. Every other software-raster scenario holds 55-60 fps. |
| `first-ever-cold-open` | `prod-headless-dpr1`, N = 100, `e_open_cold` paintedMs | ≤ 450 and `mountedMs` ≤ 100 (rule: ≤ 350; measured 408, re-samples 260 / 304 / 408) | The browser profile's first-ever canvas open is the release run's first scenario: GPU first-draw frames of 120-133 ms with no script (shader compiles on a fresh profile). The mount is steady at 80-88 ms; the N = 400 cold open paints in 130 ms. |

`node scripts/perf/canvas-bench.mjs --check scripts/perf/out/release.json --assert A` passes
(188 checks, 3 of them by these exceptions).

## The smoke's checks

| Check | Pass when |
| --- | --- |
| `waves:<type>` / `waves:inspect-makes` | run FIRST: a sound card (`asset.audio`, `py.audio`) brought into view reads no file for 2.5 s (no resource entry since the page loaded names it; the smoke keeps every resource entry); then selecting one makes its waveform in the Inspector (`peaksStats().made` rises) |
| `select:<type>` | a click on a card of that type selects it (`.selected` and the store) - its own row, so an expected ring failure never hides a click that stopped selecting |
| `ring:<type>` | the click above selects the card AND a ring shows on all four sides of the card's content box (screenshot pixels before vs after, the best line from 3 px inside to 8 px outside) |
| `box:*` | a rubber band from an empty spot touching ONE card selects only it, its ring shows, and no dashed group rectangle is visible; `box:group-rect-several` (run with the binding group) boxes two or more cards and the dashed rectangle IS visible |
| `drag:*` | a drag moves the card in the store; Ctrl+Z puts it back exactly |
| `connect:*` | a drag from an image's `out` to an image generator's `ref` makes one edge (Ctrl+Z removes it); from a video's `out` it makes none |
| `delete:*` | Delete removes the selected card; Ctrl+Z restores it |
| `hover:<type>` | hovering a video card shows no blank frame (the bench's per-frame probe) |
| `space:*` | Space + drag on an empty spot pans the viewport, without and with the timeline strip open (the strip clicked first) |
| `tools:*` | with the strip under the canvas open: the zoom pill's four cursor tools are visible and on top (the strip hides only the dock), a click on Hand / Select switches the tool, H / Z / V after a click on the empty pane switch it, and `/` focuses the Navigator's node search without typing a slash |
| `keys:*` | the key router's plugin surfaces and modals: with a card selected and the strip clicked, Backspace / Delete / Escape (no clip selected) leave the cards alone and the card selected; Escape closes the palette; with a dialog over the fullscreen viewer the first Escape closes the dialog only and the second the viewer |
| `box-fit:<type>` / `ports:<type>` | no visible part of the card leaves its React Flow box (ports excluded, clipping respected); every output port's centre is on the box's right edge (±2 px) |
| `playback:*` | a selected video playing in the Inspector for 2 s makes at most 2 store writes; the sequence card's player drives `clocks.transport` (`transport-drives`), its loop asks for no frame while paused (`transport-paused-no-frames`, `transport-paused-after-play`: rAF calls from `previewLoop` / `drawLoop`, read from the stack on the dev server), 2 s of sequence playback moves the clock with at most 2 store writes and a frame per display frame (`transport-store-writes`), a pause commits `transport.playheadSec` once, equal to the clock (`transport-pause-commits`), and played across the first cut of its main track the clock never stops for more than 300 ms or steps back (`transport-cut`: the look-ahead holds) |
| `shift:*` | Shift-click (the key held, as a person does) adds a second card to the selection; a second Shift-click on the first takes it out |
| `menu:*` | a right-click opens its menu: a card (last row "Delete"), a card inside a two-card selection ("Delete 2 node(s)"; the dashed box lets clicks through), an arrow ("Delete connection"), the empty pane ("Add text") |
| `text:*` | a double-click on the empty pane places a text label, selected and open for typing in the handwriting font; the label has no port; leaving it empty deletes it |
| `status:*` | the node status standard, read per node: a failed `lastRun` on a result card (node data holds no status word since SCHEMA_VERSION 13) shows the Inspector header's inline pill (danger, "Failed") and the Navigator row's dot (danger), neither animated; a live run on the card reads "Queued" then "{verb} 42%" with its bar, the status bar's chip "1 queued" then "1 running", and the chip leaves when the run ends |
| `drop:strip` / `drop:sequence` | a card dragged onto the strip's lanes fires one `bcv:card-drop`, a card dragged onto a sequence card runs `seq.addTo`; either way the card stays where it was |
| `save:none-mid-gesture` / `save:after-gesture` | the save scheduler (C5): a content change made just before a 12 s continuous two-finger pan is not saved while the pan runs (the `saves` counter), and is in storage within 3 s after the pan ends |
| `moving:*` | the moving hint (R2): a two-finger pan puts `is-moving` on React Flow's root and it is gone after the pan settles (never on a software-composited page: `compositingPath()`) (`class-while-panning`); while it is on, the only layer inside `.react-flow__viewport` is the viewport itself — the plate keeps every card and arrow in it (`one-layer`, the DevTools layer tree); settled at zoom 0.15 React Flow draws no arrow and back at 0.6 the arrows return (`no-arrows-when-low`) |
| `gen:*` | a Run on the image generator with the placeholder engine (status S6): the result cards are born with no `status`, `lastRun` or `runId` (`born-status-free`); ONE run names every card (`nodeIds` = the made cards, the open canvas, lane `gen`, verb Generating — `one-run-names-every-card`); exactly ONE store write touches the cards between the Run and the settle, made while the run is still live, and it carries every card's bytes + `runId` + `lastRun` done, the plate gone (`one-settle-write`); `run.cancel` on card 3 of a x4 answers the batch's one run and all four cards settle cancelled (no error, the plate reads Cancelled on the mounted ones) in one write (`cancel-card-3`). The engine mode and the canvas are restored after |

`EXPECTED_FAIL` in `smoke.mjs` lists the checks HEAD fails, each with its reason and the plan step
that fixes it. They print `EXPECTED-FAIL` and do not fail the run. A listed check that PASSES fails
the run (`UNEXPECTED-PASS`): the step that fixed it deletes its row, so the check becomes required.
A row that matches no check on a run is STALE and fails the run too (a renamed or retired subject
must not drop out of the ratchet silently).
Results go to `out/smoke.json`; on a failure, the pictures to `out/shots/smoke-*.png`. With `--shots` the ring
check also keeps every selected card's picture (`out/shots/smoke-selected-<type>.png`: the ring, the ports, the header).

## Caveats (read before trusting a number)

- **Edge is not WebView2 inside Tauri, but close.** Same Chromium engine family, same GPU path on Windows. The app's clips come from `asset://` in Tauri; here over HTTP from Vite or from the blob store.
- **Headless is realistic here.** GPU compositing is on in headless Edge on this machine (`meta.gpu.featureStatus.gpu_compositing`); headed runs gave the same numbers. `--headed --dpr 2` is limited by the screen: use headless for DPR 2.
- **Synthetic wheel input.** Chrome merges some of the 60 events/s. Frame times are trustworthy; `lag` is a fair relative number.
- **The first open of a canvas in a browser profile is special** (slow); the bench profiles it, then a second cold open in the profile pass.
- **Dev mode is much slower** at far zoom (React's development build under StrictMode); gates are judged on `--prod`.
- The smoke uses the app's own modules (dev server only) to place the view and read the store; the bench never does.

## Files

- `canvas-bench.mjs`: the bench (scenarios, summary, JSON, `--assert` / `--check`)
- `smoke.mjs`: the click-level smoke
- `zoom-glitch.mjs`: the GPU-memory probe for long zoom gestures (out-of-memory signals must stay at 0)
- `shift-probe.mjs`: the Shift-click probe (every case keeps the selection)
- `harness.mjs`: shared by both (own Vite server, throwaway browser, page, input, media, seed)
- `assert.mjs`: the judge (pure: a run + a profile → verdicts)
- `thresholds.json`: the gate profiles
- `cdp.mjs`: a tiny DevTools-protocol client over Node's global `WebSocket`
- `page-bench.js`: injected into every page (sampler, long tasks, LoAF, open / paint / hover probes, card pickers, the raw blob-store key helpers)
- `seed-page.js`: the dev-only seeding through the app's own modules (seed v2)
- `vite.perf.config.mjs`: the app's `vite.config.ts` + the port (`BCV_PERF_PORT`), its own cache dir (`BCV_PERF_CACHE`), no HMR / watcher
- `out/<tag>.json`: results (kept: `baseline.json` is the first bench (seed 1, Edge 153); `baseline-v2.json` the rebuild's reference: HEAD before the rebuild, seed v2, the four modes, N = 100 and 400; `repro-seed1.json` the same harness on seed 1, proving it reproduces `baseline.json`; `release.json` the release acceptance run: the four modes, N = 100 and 400, seed v2, judged by profile `A`; every other `out/*.json` — a step's own run, a `-verify` re-run, an experiment — stays untracked by `scripts/perf/.gitignore`); `out/media/`, `out/shots/` (hover crops as PNG, page pictures as JPEG: a full-page PNG at DPR 2 is big enough to close the DevTools socket), `out/*.cpuprofile`, `out/*.trace.json`, `out/smoke.json`: generated (git-ignored)
