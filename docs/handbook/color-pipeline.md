---
name: bcv-handbook-color-pipeline
description: The colour pipeline of B-Roll Canvas (FP1-3) — the Adjust schema (Basic + HSL), the exact per-pixel maths and its order, the 33³ LUT that makes preview = export, the one WebGL2 renderer and its lease, the spatial pass and why it is "near-identical", graded thumbnails, the adjust.* commands, the budgets on the Processes card, and what is reserved; use when touching grading, the renderer, or adding a colour control.
---

# The colour pipeline (FP1-3)

**In one sentence:** a media node can carry a **grade** (`node.data.adjust`) — a set of numbers such as "warmer by 20" or "less saturated by 40" — and the app shows the media *through* that grade everywhere (the Inspector preview, fullscreen, the card thumbnail) without ever touching the stored pixels; the same numbers will drive the export later, so what you see is what you will get.

## Words first

- **Grade / adjust** — the numbers. They live in `node.data.adjust`, shaped by `AdjustSchema` (`src/media/grade/schema.ts`). Every value is `0` = "as shot"; a node without `adjust` is *identity* (nothing applied). Values are **bipolar** (−100…100, centred) or **unipolar** (0…100, starting at the left).
- **Basic** — the first tab: three groups. *Color:* temp, tint, saturation. *Lightness:* exposure, contrast, highlight, shadow, whites, blacks, brilliance. *Effects:* sharpen, clarity, particles, fade, vignette.
- **HSL** — the second tab: **selective colour**. Eight hue ranges (red, orange, yellow, green, teal, blue, purple, magenta), each with its own hue / saturation / brightness. "Hue" here means *where on the colour wheel* a colour sits (0° red, 120° green, 240° blue); a range is a soft window around one of those angles.
- **Bypass** — the checkbox in a section header. Off keeps every value and applies none of them (`enabled` for the whole grade, `hsl.enabled` for the HSL section). CapCut calls it the same thing.
- **LUT** — a *look-up table*: a 33 × 33 × 33 grid of colours where each cell holds the answer "what does this input colour become?". The renderer looks colours up in it instead of running the maths per pixel; in between cells it blends (*trilinear filtering* — the eight nearest cells, weighted by distance). One LUT = one grade.
- **Spatial pass** — an effect that needs a pixel's *neighbours* (sharpen, clarity, vignette, particles). A LUT only ever sees one pixel, so these run as a second shader pass.
- **Renderer** — `src/media/grade/renderer.ts`: the ONE `<canvas>` with the ONE WebGL2 context app-wide (I17). Surfaces **lease** it.
- **Live override** — while a slider moves, the whole grade lives in `useLiveEdit.adjust`; the preview re-bakes from it; the store is untouched until the commit (I19).

## The maths, in order (`src/media/grade/bake.ts`)

Everything runs in **sRGB space** on values 0…1 — an approximation, stated here so nobody "fixes" it by accident. *sRGB values* are the gamma-encoded numbers a file stores (0.5 is not half the light); *linear light* would first undo that curve so that doubling a value doubles the light, and a broadcast tool would do that. We skip the step: it looks right, it matches CapCut-class tools, and it saves a gamma pair per pixel. The order matters and is fixed:

| # | Step | Formula (per channel unless said) | Why here |
| --- | --- | --- | --- |
| 1 | Exposure | `c × 2^(exposure/100 × 2)` — ±100 = ±2 stops | Before everything, like a camera |
| 2 | White balance | temp → `r × (1 + 0.25t)`, `b × (1 − 0.25t)`; tint → `g × (1 − 0.2·tint)`, `r,b × (1 + 0.08·tint)` | Channel gains are how cameras do it |
| 3 | Contrast | `0.5 + (c − 0.5) × (1 + contrast/100)` | Pivot at middle gray |
| 4 | Tone | luma `L = 0.2126r + 0.7152g + 0.0722b`; add `highlight·S(0.45,1,L) + shadow·(1 − S(0,0.55,L)) + whites·S(0.75,1,L) + blacks·(1 − S(0,0.25,L))` (each knob scaled ×0.25 / ×0.15); `S` = smoothstep | Overlapping soft regions: no seams between "shadow" and "highlight" |
| 5 | Brilliance | `+ b·0.15·(1 − L)` (shadow lift) `+ b·0.2·(L − 0.5)·(1 − 2\|L − 0.5\|)` (mild midtone S) | **An approximation.** CapCut's brilliance is a *local-contrast* operator (it looks at neighbourhoods); a LUT cannot, so this is the closest per-pixel shape |
| 6 | Saturation | `L + (c − L) × (1 + saturation/100)` | About luma, so brightness holds |
| 7 | HSL | to HSV; for each range with a value: mask `m` = 1 within ±30° of the range's hue, fading to 0 over the next 15°; hue `+= m × hue/100 × 30°`, sat `×= 1 + m·sat`, value `×= 1 + m·bri·0.5`; back to RGB. Pixels with saturation < 0.02 (grays) are skipped | Soft windows overlap by design (orange sits inside red's fade and yellow's) — no banding at the edges |
| 8 | Fade | `fade' = fade/100 × 0.25`; `c = fade' + c × (1 − fade')` | Lifts the black point toward gray — the washed, filmic look |

`S(a, b, x)` is *smoothstep*: 0 below `a`, 1 above `b`, an S-shaped ramp between — so a tonal region's weight fades in instead of switching on. `luma` is the perceived brightness of a colour (green counts most, blue least — the Rec. 709 weights).

The LUT (`bakeLut`) samples exactly this chain on the 33³ grid, **red varying fastest**: the table is one long list in which the red index changes every entry, the green index every 33 entries and the blue index every 33² — the order `.cube` files and ffmpeg's `lut3d` expect. The renderer uploads it as 8-bit RGBA (WebGL2 does not guarantee filtering of float textures; 8-bit trilinear is what every preview app ships) — the float bake stays for tests and export.

**Preview = export by construction.** The preview is *the LUT*. The export (`src/media/grade/exportGraph.ts`, a contract stub today) is *the same LUT* through ffmpeg's `lut3d`. Nobody re-implements the maths in a second place, so they cannot drift.

**Near-identical, not identical.** The spatial pass (sharpen = a one-pixel unsharp mask; clarity = luma local contrast against a 5×5 box at a 3-px stride; vignette = a smooth radial ramp, negative lightens; particles = hashed grain re-seeded per frame on screen, fixed in thumbnails) maps to the nearest ffmpeg filters (`unsharp`, `vignette`, `noise`). Those kernels are not byte-identical to the shader's — the docs and the export stub say so.

**Reference tests exist** (`tests/grade.bake.test.ts`): identity LUT < 1e-6, exposure monotonic, −100 saturation grays a red, an HSL red shift leaves pure blue alone, the layout, the bake budget. Changing the maths after those tests exist is an **ask-first** item.

## The renderer and its lease (I17)

`getGradeRenderer()` creates the one canvas + WebGL2 context lazily (null where WebGL2 is missing — headless tests, a crippled GPU — and then the preview shows the media ungraded with a notice; nothing throws). Whoever shows a graded preview **claims** it (`claim(token)`), parks the canvas in MediaView's overlay slot (the canvas sits over the media element with the same `object-fit: contain`, so letterboxing matches) and paints:

- every *presented* video frame (`requestVideoFrameCallback` where the platform has it, a paused-aware `requestAnimationFrame` loop otherwise) — the `<video>` underneath keeps decoding: **no second decoder**;
- once per image load;
- again whenever the grade's hash changes (a slider moving).

The newest claim wins (the fullscreen viewer over the Inspector, which yields its video — and its lease — while the viewer is open); the previous owner goes dark and re-claims the moment the renderer is free. The canvas stays **invisible until the first draw of the current source** — the WebGL front buffer survives being moved between boxes, so without that rule the previous node's graded frame would cover the next node's poster until it decoded. While the overlay paints, the browser's own video control bar is switched off (it is painted *inside* the `<video>`, underneath the opaque canvas — invisible but clickable): click the picture to play / pause, use the viewer's keys; the bar returns the moment the grade is off. Context loss is refused (`preventDefault`) and everything is rebuilt on restore with the last grade re-uploaded. Foreign-origin media (a disk file through the Tauri asset protocol) is requested with `crossOrigin="anonymous"` — the protocol answers `Access-Control-Allow-Origin` for the window origin, so WebGL may read it; a foreign URL without CORS fails to load rather than loading tainted.

**Baked LUTs are cached** (`lutCache.ts`, eight entries, least recently used out) so a value you return to, or the same grade on several thumbnails, never bakes twice. A bake of 33³ samples costs about 4 ms (about 10 ms while an HSL range is active — the HSV round trip; the very first HSL bake is slower while the JIT warms). The spec's budget is 5 ms per bake. During a drag the overlay **coalesces bakes to one per animation frame** — the newest grade of each frame is baked and painted, the intermediate ones are skipped — which is the spec's "debounced 16 ms during drags".

## Graded thumbnails (I16)

A card whose node carries an *effective* grade (enabled and non-identity) shows its poster **through** the grade: `useGradedPoster(posterUrl, adjust)` asks `src/media/grade/thumbs.ts` (`renderGradedPoster(posterUrl, adjust)` takes the poster's URL and answers an object URL — the spec sketched a Blob-in / Blob-out helper; the URL form is what a card can put in `src` directly), which renders the poster once, **offscreen** (a framebuffer + `readPixels`, so the visible canvas never flashes), at ≤ 512 px, and keeps the JPEG's object URL in an **in-memory LRU of 200** keyed `hash(adjust) + poster URL`. Eviction revokes — but never a thumbnail a mounted card is showing: each card **pins** its key while it shows it, the LRU evicts the oldest *unpinned* entry, and it may briefly exceed 200 while everything on screen is pinned. The URLs register as *foreign* so the media stats count them. **Nothing touches the blob store** — the stored bytes never change; a card shows the plain poster while the render is in flight, without WebGL2, or for a foreign origin that refuses CORS. Cards re-render on a **commit** only, never per slider input (the hook never reads the live override). The hover preview on a video card stays the raw clip.

## The controls (all commands — I18)

| Command | What |
| --- | --- |
| `adjust.set {nodeId, patch}` | a deep-partial of the schema (`{ color: { temp: 20 } }`, `{ hsl: { ranges: { blue: { saturation: -40 } } } }`, `{ enabled: false }`); validated whole; **one undo step per real change**; a grade that comes back to *the default* — every value 0 **and** the default flags (On, HSL off) — is stored as *nothing* (the key leaves). Two notions live side by side on purpose: `isIdentity(grade)` asks "are all the values zero?" (the flags ignored — what the reset button lights on), `isEffective(grade)` asks "does it change any pixel?" (the flags honoured — what the renderer asks); a bypassed grade with values stays stored so switching it back on restores them |
| `adjust.reset {nodeId, group?}` | `color` / `lightness` / `effects` / `hsl` (its enable flag kept) / everything |
| `adjust.setEnabled {nodeId, section, enabled}` | the two bypasses (`adjust`, `hsl`) |
| `adjust.copy {nodeId, paths?}` | remember the grade, or only the named parameters (session-only) |
| `adjust.paste {nodeIds}` | apply it to every media node named — ONE undo step for the whole paste; nodes already carrying it are skipped |

`describe_command adjust.set` shows every range from the schema. A patch is checked at **every level**: `{ color: { temperature: 5 } }` is `BAD_PARAMS`, never a silent no-op, and the reserved `lut` slot cannot be patched yet. Whether a grade *changed* (and so takes an undo step) is decided by comparing its values in schema order — never by the key order an object happens to carry, never by the 32-bit cache hash. A malformed stored grade (a hand-edited document) reads as identity everywhere; the bytes stay until you next write the node. The sliders (`SliderRow`) follow the I19 contract: `onInput` → `useLiveEdit.setLive(nodeId, { adjust })` (the whole grade, the preview re-bakes, the store untouched), `onCommit` → `adjust.set` with the one-field patch. The tabs iterate the schema's `PARAMS` / `HSL_PARAMS` (label, range, default, the gradient the track paints) — a range typed into UI code is a bug and `tests/grade.tabs.test.ts` looks for one.

**The eyedropper** (HSL tab) arms a one-shot click on the Inspector preview, reads the *source* pixel under the click (the media element beneath the overlay — the ungraded colour, which is what the HSL masks classify) through a 2D canvas (no second GL context), and picks the nearest range by hue distance (wrapping at 360°); a gray pixel picks nothing and says so. The selected range and the armed eyedropper are view state of the tab, not commands — the grade values are the commands.

## Budgets (Processes → Media card)

`gradeContexts` (must read **1** — I17's instrument), `gradeBakeMs` (the last bake; the budget is 5 ms, about 10 ms with HSL active), `gradeFrameMs` (a moving average of upload + passes), `gradedPosters` (the LRU's size). They ride `system.snapshot.media` too.

## Reserved, by the spec

Keyframes (every parameter is a plain number so one can become a track later), LUT import / selection (the `lut` slot is in the schema, no UI), the Curves / Color wheel / Mask tabs, Auto adjust / Color match / Color correction / Protect skin tone, and the export itself (the filter-graph stub is the contract).
