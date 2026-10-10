---
name: bcv-handbook-color-pipeline
description: The colour pipeline of B-Roll Canvas — the Adjust schema (Basic + HSL), the exact per-pixel maths and its order, the 33³ LUT that makes preview = export, the one WebGL2 renderer and its lease, the spatial pass and why it is "near-identical", graded thumbnails, the adjust.* commands, the budgets on the Processes card, and what is reserved; use when touching grading, the renderer, or adding a colour control.
---

# The colour pipeline

## Purpose

A media node can carry a **grade** (`node.data.adjust`) — a set of numbers such as "warmer by 20" or "less saturated by 40" — and the app shows the media *through* that grade everywhere: the Inspector preview, the fullscreen viewer, the card thumbnail, the Studio's preview and its export. The stored pixels never change (I16); a grade is a description of how to look at them.

What we want is that the picture you see while grading is the picture you get when you export. We achieve it by baking the whole per-pixel chain into ONE look-up table (a **LUT**, a 33 × 33 × 33 grid of "this input colour becomes that output colour") and giving that same table to the preview renderer and to the export. Nobody re-implements the maths in a second place, so the two cannot drift.

We also want one graphics context in the whole app (I17). So there is ONE WebGL2 renderer with one canvas, and every surface that shows a graded picture *leases* it — claims it, paints, releases it. The `<video>` under the canvas keeps decoding; the renderer only re-colours its frames.

Everything the user can drag is a number in one zod schema. The sliders, the commands, the agent descriptions, the bake and the tests all derive their ranges from that schema, so a range typed into UI code is a bug the tests catch.

## Words first

- **Grade / adjust** — the numbers. They live in `node.data.adjust`, shaped by `AdjustSchema` (`src/media/grade/schema.ts`). Every value is `0` = "as shot"; a node without `adjust` is *identity* (nothing applied). Values are **bipolar** (−100…100, centred) or **unipolar** (0…100, starting at the left).
- **Basic** — the first tab: three groups. *Color:* temp, tint, saturation. *Lightness:* exposure, contrast, highlight, shadow, whites, blacks, brilliance. *Effects:* sharpen, clarity, particles, fade, vignette, feather (a soft border that fades the frame's edges to transparent — in the Studio the layer beneath shows through, as a masked clip's feather does in CapCut).
- **HSL** — the second tab: **selective colour**. Eight hue ranges (red, orange, yellow, green, teal, blue, purple, magenta — `RANGE_NAMES`, centred on the degrees in `RANGE_HUES`), each with its own hue / saturation / brightness. "Hue" here means *where on the colour wheel* a colour sits (0° red, 120° green, 240° blue); a range is a soft window around one of those angles.
- **Bypass** — the checkbox in a section header. Off keeps every value and applies none of them (`enabled` for the whole grade, `hsl.enabled` for the HSL section). CapCut calls it the same thing.
- **LUT** — a *look-up table*: a 33 × 33 × 33 grid of colours where each cell holds the answer "what does this input colour become?". The renderer looks colours up in it instead of running the maths per pixel; in between cells it blends (*trilinear filtering* — the eight nearest cells, weighted by distance). One LUT = one grade.
- **Spatial pass** — an effect that needs a pixel's *neighbours* or its *place in the frame* (sharpen, clarity, vignette, particles, feather). A LUT only ever sees one pixel, so these run as a second shader pass; the feather is the one that writes alpha.
- **Renderer** — `src/media/grade/renderer.ts`: the ONE `<canvas>` with the ONE WebGL2 context app-wide (I17). Surfaces **lease** it.
- **Live override** — while a slider moves, the whole grade lives in `useLiveEdit.adjust`; the preview re-bakes from it; the store is untouched until the commit (I19).

## The maths, in order (`src/media/grade/bake.ts`)

Everything runs in **sRGB space** on values 0…1 — an approximation, stated here so nobody "fixes" it by accident. *sRGB values* are the gamma-encoded numbers a file stores (0.5 is not half the light); *linear light* would first undo that curve so that doubling a value doubles the light, and a broadcast tool would do that. We skip the step: it looks right, it matches CapCut-class tools, and it saves a gamma pair per pixel. The order matters and is fixed:

| # | Step | Formula (per channel unless said) | Why here |
| --- | --- | --- | --- |
| 1 | Exposure | `c × 2^(exposure/100 × 2)` — ±100 = ±2 stops | Before everything, like a camera |
| 2 | White balance | temp → `r × (1 + 0.25t)`, `b × (1 − 0.25t)`; tint → `g × (1 − 0.2·tint)`, `r,b × (1 + 0.08·tint)` | Channel gains are how cameras do it |
| 3 | Contrast | `0.5 + (c − 0.5) × (1 + contrast/100)` | Pivot at middle gray |
| 4 | Tone | luma `L = 0.2126r + 0.7152g + 0.0722b`; add `highlight·S(0.45,1,L) + shadow·(1 − S(0,0.55,L)) + whites·S(0.75,1,L) + blacks·(1 − S(0,0.25,L))` (highlight / shadow scaled ×0.25, whites / blacks ×0.15); `S` = smoothstep | Overlapping soft regions: no seams between "shadow" and "highlight" |
| 5 | Brilliance | `+ b·0.15·(1 − L)` (shadow lift) `+ b·0.2·(L − 0.5)·(1 − 2\|L − 0.5\|)` (mild midtone S) | **An approximation.** CapCut's brilliance is a *local-contrast* operator (it looks at neighbourhoods); a LUT cannot, so this is the closest per-pixel shape |
| 6 | Saturation | `L + (c − L) × (1 + saturation/100)` | About luma, so brightness holds |
| 7 | HSL | to HSV; for each range with a value: mask `m` = 1 within ±30° of the range's hue, fading to 0 over the next 15°; hue `+= m × hue/100 × 30°`, sat `×= 1 + m·sat`, value `×= 1 + m·bri·0.5`; back to RGB. Pixels with saturation < 0.02 (grays) are skipped | Soft windows overlap by design (orange sits inside red's fade and yellow's) — no banding at the edges |
| 8 | Fade | `fade' = fade/100 × 0.25`; `c = fade' + c × (1 − fade')` | Lifts the black point toward gray — the washed, filmic look |

`S(a, b, x)` is *smoothstep*: 0 below `a`, 1 above `b`, an S-shaped ramp between — so a tonal region's weight fades in instead of switching on. `luma` is the perceived brightness of a colour (green counts most, blue least — the Rec. 709 weights).

The LUT (`bakeLut`) samples exactly this chain on the 33³ grid, **red varying fastest**: the table is one long list in which the red index changes every entry, the green index every 33 entries and the blue index every 33² — the order `.cube` files and the `lut3d` filter expect. The renderer uploads it as 8-bit RGBA (`lutToRgba8`; WebGL2 does not guarantee filtering of float textures, and 8-bit trilinear is what every preview app ships) — the float bake stays for tests and export.

**Preview = export by construction.** The preview is *the LUT*. The Studio's preview compositor and its real-time export (`src/plugins/studio/timeline/draw.ts`, `gradedSource`) draw graded clips through the SAME renderer, leased the same way. `src/media/grade/exportGraph.ts` is the contract for an offline filter-graph export: the baked LUT plus the spatial passes with a documented mapping onto the `unsharp`, `vignette` and `noise` filters. Nothing runs ffmpeg — the file describes the shape an export would read.

**Near-identical, not identical.** The spatial pass (`src/media/grade/shaders.ts`: sharpen = a one-pixel unsharp mask; clarity = luma local contrast against a 5×5 box at a 3-px stride; vignette = a smooth radial ramp, negative lightens; particles = hashed grain re-seeded per frame on screen, fixed in thumbnails; feather = straight alpha from two eased edge ramps, a band of up to a quarter of the short side) maps to the nearest filters in the export contract (the feather to `format=rgba,geq=a=…` with a linear ramp). Those kernels are not byte-identical to the shader's — the docs and the contract say so.

**Reference tests exist** (`tests/grade.bake.test.ts`): identity LUT < 1e-6, exposure monotonic, −100 saturation grays a red, an HSL red shift leaves pure blue alone, the layout, the bake budget. Changing the maths is an **ask-first** item because those tests pin it.

## The renderer and its lease (I17)

`getGradeRenderer()` creates the one canvas + WebGL2 context lazily (null where WebGL2 is missing — headless tests, a crippled GPU — and then the preview shows the media ungraded with a notice; nothing throws). Whoever shows a graded preview **claims** it (`claim(token)`), parks the canvas in MediaView's overlay slot (the canvas sits over the media element with the same `object-fit: contain`, so letterboxing matches) and paints:

- every *presented* video frame (`requestVideoFrameCallback` where the platform has it, a paused-aware `requestAnimationFrame` loop otherwise) — the `<video>` underneath keeps decoding: **no second decoder**;
- once per image load;
- again whenever the grade's hash changes (a slider moving).

The newest claim wins (the fullscreen viewer over the Inspector, which yields its video — and its lease — while the viewer is open); the previous owner goes dark and re-claims the moment the renderer is free (`src/media/grade/useGradeOverlay.ts`). The canvas stays **invisible until the first draw of the current source** — the WebGL front buffer survives being moved between boxes, so without that rule the previous node's graded frame would cover the next node's poster until it decoded. While the overlay paints, the browser's own video control bar is switched off (it is painted *inside* the `<video>`, underneath the opaque canvas — invisible but clickable): click the picture to play / pause, use the viewer's keys; the bar returns the moment the grade is off. Context loss is refused (`preventDefault`) and everything is rebuilt on restore with the last grade re-uploaded; while it is lost the box says "paused", not "needs WebGL2". Foreign-origin media (a disk file through the Tauri asset protocol) is requested with `crossOrigin="anonymous"` (`crossOriginFor`) — the protocol answers `Access-Control-Allow-Origin` for the window origin, so WebGL may read it; a foreign URL without CORS fails to load rather than loading tainted. The drawing buffer's longest edge is capped at `MAX_EDGE` = 1920 px — a 4K clip previews at 1080p-class cost in a box far smaller than that.

**Baked LUTs are cached** (`src/media/grade/lutCache.ts`, `LUT_CACHE_MAX` = 8 entries, least recently used out) so a value you return to, or the same grade on several thumbnails, never bakes twice. A bake of 33³ samples costs about 4 ms (about 10 ms while an HSL range is active — the HSV round trip; the very first HSL bake is slower while the JIT warms). The budget is 5 ms per bake. During a drag the overlay **coalesces bakes to one per animation frame** — the newest grade of each frame is baked and painted, the intermediate ones are skipped.

## Graded thumbnails (I16)

A card whose node carries an *effective* grade (enabled and non-identity) shows its poster **through** the grade. Every card on the node shell (the media card, the generated results) gets it from its media layer — `cardMediaOf` carries the grade and CardPicture asks the media scheduler for the `graded` job at the card's tier (see media-plane.md). The job renders the tier's picture once, **offscreen** (a framebuffer + `readPixels`, so the visible canvas never flashes), at the tier's own edge (`GRADE_EDGE`: 480 px for a thumbnail, 1280 px for a poster — a graded copy is never larger than the picture it grades), one render per frame on the gpu lane and never while a gesture or playback is busy, and keeps the JPEG's object URL in an **in-memory LRU of `THUMB_MAX` = 200** (`src/media/grade/thumbs.ts`) keyed by the job (the source, the tier and the grade's hash). Eviction revokes — but never a picture a mounted card is showing: each card **pins** the graded key it shows, the LRU evicts the oldest *unpinned* entry, and it may briefly exceed 200 while everything on screen is pinned; an eviction tells the scheduler, so a later need renders again. The URLs register as *foreign* so the media stats count them. **Nothing touches the blob store** — the stored bytes never change; a card shows the plain picture while the render is in flight, without WebGL2, or for a foreign origin that refuses CORS. Cards re-render on a **commit** only, never per slider input (a card's picture never reads the live override). The hover preview on a video card stays the raw clip.

## The controls (all commands — I18)

| Command | What |
| --- | --- |
| `adjust.set {nodeId, patch}` | a deep-partial of the schema (`{ color: { temp: 20 } }`, `{ hsl: { ranges: { blue: { saturation: -40 } } } }`, `{ enabled: false }`); validated whole; **one undo step per real change**; a grade that comes back to *the default* — every value 0 **and** the default flags (On, HSL off) — is stored as *nothing* (the key leaves). Two notions live side by side on purpose: `isIdentity(grade)` asks "are all the values zero?" (the flags ignored — what the reset button lights on), `isEffective(grade)` asks "does it change any pixel?" (the flags honoured — what the renderer asks); a bypassed grade with values stays stored so switching it back on restores them |
| `adjust.reset {nodeId, group?}` | `color` / `lightness` / `effects` / `hsl` (its enable flag kept) / everything |
| `adjust.setEnabled {nodeId, section, enabled}` | the two bypasses (`adjust`, `hsl`) |
| `adjust.copy {nodeId, paths?}` | remember the grade, or only the named parameters (session-only) |
| `adjust.paste {nodeIds}` | apply it to every media node named — ONE undo step for the whole paste; nodes already carrying it are skipped |

`describe_command adjust.set` shows every range from the schema. A patch is checked at **every level**: `{ color: { temperature: 5 } }` is `BAD_PARAMS`, never a silent no-op, and the reserved `lut` slot cannot be patched. Whether a grade *changed* (and so takes an undo step) is decided by comparing its values in schema order (`adjustKey`) — never by the key order an object happens to carry, never by the 32-bit cache hash (`adjustHash`). A malformed stored grade (a hand-edited document) reads as identity everywhere (`adjustOf`); the bytes stay until you next write the node. The sliders (`SliderRow`) follow the I19 contract: `onInput` → `useLiveEdit.setLive(nodeId, { adjust })` (the whole grade, the preview re-bakes, the store untouched), `onCommit` → `adjust.set` with the one-field patch. The tabs iterate the schema's `PARAMS` / `HSL_PARAMS` (label, range, default, the gradient the track paints) — a range typed into UI code is a bug and `tests/grade.tabs.test.ts` looks for one.

**The eyedropper** (HSL tab, `src/inspector/grade/eyedropper.ts`) arms a one-shot click on the Inspector preview, reads the *source* pixel under the click (the media element beneath the overlay — the ungraded colour, which is what the HSL masks classify) through a 2D canvas (no second GL context), and picks the nearest range by hue distance (wrapping at 360°); a gray pixel picks nothing and says so. The selected range and the armed eyedropper are view state of the tab, not commands — the grade values are the commands.

**Copy and paste** — the grade clipboard is module state (session only): a whole grade, or a partial patch when `adjust.copy` names `paths`. A grade slider's right-click menu copies that parameter or the whole grade and pastes onto this card or onto every selected card; a card's right-click menu offers *Copy colour grade* and *Paste … → N cards*. In the Studio a clip carries its own `Clip.adjust` of the same shape, drawn through the same renderer.

## Budgets (Processes → Media card)

`gradeContexts` (must read **1** — I17's instrument), `gradeBakeMs` (the last bake; the budget is 5 ms, about 10 ms with HSL active), `gradeFrameMs` (a moving average of upload + passes), `gradedPosters` (the LRU's size). They ride `system.snapshot.media` too (`src/media/grade/gradeStats.ts`, wired into the media service in `src/media/mediaWiring.ts` so the kernel never imports this folder).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The feather is a spatial knob that writes ALPHA: the renderer's canvas carries an alpha channel, the shader writes straight (un-premultiplied) colour and alpha, graded card pictures are WebP, and the Inspector's overlay hides the media element under it while it shows a frame | a feathered B-roll must let the layer beneath show through in the Studio (CapCut's meaning), and the overlay sits over the raw `<video>` — a transparent edge would have shown the ungraded frame | a feather that fades to black (wrong over another layer); a second renderer for alpha; a mask on the Studio clip only (the canvas card would not show it) |
| The colour maths runs in sRGB space and is baked into ONE 33³ LUT that the preview and the export share | preview = export by construction — nobody re-implements the chain in a second place; sRGB is the approximation every consumer-grade tool ships, and it is stated here | linear-light maths (a gamma pair per pixel for no visible gain); a per-pixel shader mirrored by hand in an export filter |
| Brilliance is an approximation (a luma-weighted shadow lift + a mild midtone S) | CapCut's brilliance is a local-contrast operator no per-pixel LUT can express; documented here and beside the field | a spatial brilliance pass (would break preview = export for a headline control) |
| The LUT uploads as RGBA8; the float bake stays for tests and export | WebGL2 core does not guarantee linear filtering of float textures without an extension; 8-bit trilinear is what every preview app ships | a float texture behind an optional extension (a second code path) |
| ONE `GradeRenderer` with a claim / release LEASE; the canvas is re-parented into whichever MediaView holds it | I17 says one GL context app-wide; one canvas cannot be in two places, and the fullscreen viewer replaces the Inspector's preview anyway | a canvas per MediaView sharing one context (impossible — a context belongs to its canvas); an offscreen canvas in a worker (a second design) |
| The spatial pass is a second fragment pass, skipped when all four values are 0, and documented "near-identical" to its export mapping | a LUT sees one pixel; a spatial effect may differ from its export twin if the difference is written down | folding an approximation of sharpen into the LUT (impossible); dropping the four controls |
| Graded thumbnails are an in-memory LRU of 200 JPEG object URLs registered as FOREIGN URLs and revoked on eviction — never the blob store | I16: stored bytes never change; the media stats must count them; a poster is small and re-renderable | writing graded posters under a new blob key (an I16 breach); a canvas per card (200 contexts) |
| A mounted card PINS its thumbnail key; eviction skips pinned keys | the two-hundred-and-first commit of a session evicted a key a card was showing and nothing re-rendered it | a bigger LRU (the same bug, later) |
| Graded thumbnails are rendered at the poster's size (1280 px longest edge) | the graded copy must not be the smaller of the two pictures a card can show | a 512 px thumbnail (visibly softer than the plain poster) |
| Live grading rides `useLiveEdit.adjust` as the WHOLE grade; the commit is the one-field patch `adjust.set` | the renderer re-bakes from one object; the command merges the patch over the STORED base, which differs from the live one only on the dragged field | a live store patch (an I19 breach); a patch-shaped override (every consumer would merge) |
| Identity is stored as NOTHING: a grade back at all zeros with the default flags removes `data.adjust` | absent = identity is the schema's own rule; documents stay small; `isEffective` needs no special case | keeping a stored default (a document full of zeros) |
| `isIdentity` (values only) and `isEffective` (flags honoured) are two notions | the reset button lights on values; the renderer asks whether any pixel changes; a bypassed grade with values must stay stored | one predicate (either the reset lies or the bypass loses values) |
| `adjust.paste` takes ONE snapshot for any number of nodes | one user action = one undo step (I5 / I19), whatever the selection size | one snapshot per node |
| The Adjust section renders its own bypass checkbox through `adjust.setEnabled`; the registry's `enableToggle` flag is documentation | the panel cannot know which command a plugin's toggle should dispatch | a generic toggle (a store write or a callback in a registry) |
| The grade clipboard is module state (session only) and may hold a partial patch (`adjust.copy { paths }`) | a copied grade is a gesture, not a document fact; copying one parameter must not drag the rest along | persisting it in settings; the OS clipboard (a MIME dance); a second clipboard for parameters |
| The eyedropper samples through a 1×1 2D canvas and picks the nearest range by hue distance (gray = nothing) | no second GL context (I17); hue distance is what "which range is this colour" means | reading back from the WebGL canvas (ties the tab to the lease) |
| The HSL tab's chosen range and armed eyedropper are view state, not commands | they change no document; the grade values are the commands | two more commands with no agent meaning |
| Foreign-origin media loads with `crossOrigin="anonymous"` (`crossOriginFor`) | the Tauri asset protocol sends `Access-Control-Allow-Origin` for the window origin; without the attribute the frame is TAINTED and the texture upload throws | proxying files through blob URLs (a full read per clip) |
| Drawing-buffer caps: `MAX_EDGE` 1920 for previews; an eight-entry LUT LRU | a 4K clip previews at 1080p-class cost; a bake is a few ms — never twice for the same hash | uncapped buffers; a bake per input |
| LUT bakes are coalesced to one per animation frame during a drag; the grid stays 33³ | measured ≈ 4 ms plain / ≈ 10 ms with HSL — within a frame; a coarser drag-time grid would change what the user sees mid-gesture | a 17³ drag LUT (visible banding while dragging); a Web Worker bake (a copy per frame) |
| Grade EQUALITY is the canonical value string in schema order (`adjustKey`); the FNV hash is only a cache key; nested patch objects are `.strict()`; the reserved `lut` slot is not patchable | a 32-bit hash must never decide whether to write; a stripped typo is a lie to an agent; a stored LUT id nothing applies would confuse "pristine" | deep-equal on objects (key-order dependent); `.passthrough()` |
| A malformed stored grade reads as identity (`adjustOf`, validated + memoized) — the bytes stay until the next write | the tabs and the renderer must never see half a shape; I20's spirit (data-preserving); a migration must not invent a repair | throwing (a dead Inspector for one bad document); rewriting the document on load |
| While the overlay paints, the native `<video>` control bar is OFF (click toggles play; the viewer's keys transport); it returns when the grade is off or WebGL is missing | the bar is painted inside the `<video>`, under the opaque canvas — invisible but clickable | insetting the canvas above the bar (an ungraded band); a custom transport |
| The hover `<video>` on a card stays the RAW clip; only the poster is graded | a hover is a second decoder at most briefly; leasing the renderer to hover cards would steal it from the Inspector on every mouse-over | leasing the renderer to hover cards |
| The Studio draws a clip's `Clip.adjust` through the same renderer, leased by the preview and the export | I17 (one renderer) and preview = export; the schema stays the single place a range lives | a second WebGL context in the Studio; a CPU LUT per frame |
| The GL smoke test runs only where WebGL2 exists (headless = skipped with the reason) | the Node test environment has no GPU; a DOM / GPU runner is a new dependency (ask-first) | a fake WebGL in tests (would test the fake) |
| A renderer whose FIRST context creation fails stays unavailable for the session | retrying on every frame would hammer a GPU that already said no | retrying context creation on each render |

## Reserved

Keyframes (every parameter is a plain number so one can become a track later), LUT import / selection (the `lut` slot is in the schema, no UI, not patchable), the Curves / Color wheel / Mask tabs, Auto adjust / Color match / Color correction / Protect skin tone, and an offline filter-graph export (`exportGraph.ts` is its contract; the Studio's real-time export already draws through the renderer).
