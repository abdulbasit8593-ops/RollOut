---
name: bcv-handbook-inspector
description: The canvas Inspector of B-Roll Canvas — the one right-hand column that follows the selection, MediaView (the one preview box), the Adjust aside for pictures, the Audio section for sound, the collapsible Details block, how a plugin contributes an Inspector section or takes the preview (appliesTo, order, the scroll rule), the gesture-level undo contract for sliders, the screenshot, fullscreen with its exits and keys, and displayName; use when adding an Inspector section, editing media parameters, or wiring a preview.
---

# The Inspector

## Purpose

The Inspector is the panel on the right of the canvas that shows *the one node you selected*: its picture or clip at full quality, and under it everything that is known about it and everything you can change. The product vision gives it a narrow job — quick viewing, quick adjustments (colour and speed), and tagging or categorising clips for the B-roll library. Cutting belongs on the timeline, not here.

We want a plugin to be able to add a row to the Inspector for its own kind of node without anyone editing the panel. So everything inside the Inspector is a **section**: a titled block that some code registered for a kind of node, together with a rule that says which nodes it applies to. The panel itself never asks "is this an asset or a result card?" — the registry answers, from the node's manifest.

We also want one preview box everywhere. **MediaView** is that box: the Inspector, the fullscreen viewer and the Library's preview pane all show media through it, and it holds the app's single video decoder for its surface. A plugin may take the whole preview for its nodes (the sequence card's player does).

Finally, a drag on a slider must be exactly one undo step. While the thumb moves, the value lives in a transient override that only the preview reads; when the gesture ends, ONE command writes the store and snapshots once. Undo then restores the value from before the drag.

## Words first

- **Inspector** — the core `canvas-right` panel (`src/inspector/InspectorPanel.tsx`), registered at module evaluation in `src/inspector/register.ts` before the plugins activate so it sits left of the Terminal. `inspector.toggle` is its door (the rail button and the panel's ✕ dispatch it); its width is remembered under the `inspector-v2` key (default 560 px, clamped between 300 px and 60 % of the window).
- **MediaView** — the ONE preview box (`src/media/MediaView.tsx`): a fixed-aspect area on a neutral background, the media fitted inside (`object-fit: contain`), no rounded corners, no bezel. It shows the asset's REAL bytes — the full image, the real clip — never a poster unless it is yielding its decoder to another surface.
- **Section** — one block of the Inspector: a title and a React component that receives `{ nodeId }`. Sections live in a kernel registry (`src/kernel/registry/inspectorSections.ts`); each declares its **tab** (`adjust`, `details` or `edit`), its `order`, and **which nodes it applies to**.
- **`appliesTo`** — the section's rule, an OR of three criteria: `nodeTypes` (type ids; an alias resolves before comparing), `dataTypes` (`image`, `video`, `audio`, or `media` = image or video — decided by `mediaTypeOf` from the node's **manifest**: the resolved type of a non-system out port, so an asset answers by `data.kind`, a result card by its port, and a generator — whose out port is kernel-owned — is not media), or a code `predicate(node)`. `predicate: () => true` means every node.
- **Preview contribution** — `registerInspectorPreview` / `ctx.inspector.registerPreview`: a plugin component that replaces MediaView in the preview for the nodes its `appliesTo` matches (`previewFor` picks the first by order).
- **Adjust tabs** — the grading strip inside the Adjust section (`registerAdjustTab`). **Basic** and **HSL** are the two core tabs (see [color-pipeline.md](color-pipeline.md)); only registered tabs render.
- **Trim / speed** — `data.trim = { inSec, outSec }` in seconds of the ORIGINAL clip (absent = the whole clip) and `data.speed` (0.1× … 8×, absent = 1×). Both are *how the clip is played*, never a change to the stored bytes (I16). Their ranges come from `src/media/editSchema.ts` — the sliders, the commands, the agent descriptions and the tests all derive from those schemas; a range typed into UI code is a bug.
- **Live edit** — while you drag a slider the value lives in `useLiveEdit` (`src/inspector/liveEdit.ts`), not in the canvas store; the preview follows it; the commit dispatches a command. That is how one drag becomes exactly one undo step (I19).
- **Display name** — `displayName(node)` (`src/canvas/displayName.ts`): `data.name` if set; else a generator shows the first 8 words of its prompt, a result card its parent generator's name followed by " · n" (its place in the batch), an asset its file name, a note its first line; an empty generator reads "Untitled image/video generator" in muted text. One function, used by the Inspector header, the fullscreen viewer, the Navigator and `graph.get`.

## The layout: one column, plus the Adjust aside

The Inspector is one contribution rendered as up to TWO asides in a row:

```text
[ Adjust aside (image / video only) ] [ the Inspector column ]
                                        name + toolbar
                                        the preview (MediaView, or a plugin's)
                                        for sound: the Audio section
                                        ▸ Details (collapsible)
                                            Name & info · Tags & categories ·
                                            Provenance · Library · a plugin's Edit sections
```

- **The column** (`.insp-preview`) scrolls. Its head is the editable name (Enter commits through `node.rename`, Esc cancels; a derived name is italic and muted) and the hide button (`inspector.toggle {open:false}`). Its toolbar holds **Adjust** (`inspector.toggleAdjust`), **Details** (`inspector.toggleSub` — expands or collapses the block under the preview), **Edit** (only when a plugin registered `tab: "edit"` sections; `inspector.setTab {tab:"edit"}` opens the block on them), a **screenshot** button for videos (`media.screenshot`), **Transcribe** for videos when `py.transcribeVideos` exists, **Copy SRT** / **Save .srt** for a card carrying `data.words` when `py.transcriptSrt` exists (`py.exportSrt` saves), and **fullscreen** for any media. Plugin buttons appear by `hasCommand` and are labelled by `commandTitle` — the panel spells no plugin name.
- **The Details block** — `appStore.inspectorSub` (session state, open by default) says whether it is expanded. It renders the registry's `details` sections in order, then a plugin's `edit` sections. Every section is a card with the same padding; the facts are a two-column grid.
- **The Adjust aside** (`.insp-adjust`, 320 px, left of the column) shows the registry's `adjust` tab for images and videos: the core **Adjust** section (Basic / HSL) and **Speed** (video), plus any plugin section registered with `tab: "adjust"`. `appStore.adjustOpen` (session) says whether it is open. For sound and anything that is not a picture, the `adjust` sections render inline under the preview instead — the grade is big, the Audio section is not.

Nothing selected: "Select a node to inspect it." Several selected: "N nodes selected — pick one."

**Clicks on a card** (`onNodeClick` / `onNodeDoubleClick` in `src/canvas/flowHandlers.ts`): a single click → `inspector.reveal {sub:false}` (opens the Inspector, leaves the Details block as it was); a double click → `inspector.reveal {sub:true}` (expands it). One command per click, so the action log stays one line per gesture. A card that carries no media (a generator, a note) leaves the Inspector alone.

## What the sections show

- **Adjust** (`adjust` tab, any image or video): the header row — the **On** checkbox (the bypass: values kept, nothing applied — `adjust.setEnabled`), the tab strip over the registered adjust tabs, copy / paste / reset-all — then **Basic** (Color · Lightness · Effects, each group with its own reset) or **HSL** (its own checkbox, the eyedropper, eight range circles, hue / saturation / brightness of the chosen range). The preview and the card thumbnail show the grade; the stored pixels never change.
- **Speed** (`adjust` tab, video): the **speed slider** (0.1×–8×, log-spaced so 0.5 / 1 / 2 / 4 sit evenly and the thumb snaps to them — click the readout to type an exact speed). Trimming (In / Out) lives on the canvas timeline — the Studio's strip under the canvas (Ctrl+R) — not here.
- **Audio** (`adjust` tab, sound cards; the python-models plugin's contribution): In / Out, Speed, Volume and Mute — `trim.set`, `speed.set`, `py.setAudioProps`.
- **Name & info** (`details`, every node): the name override, the type, dimensions, real versus requested length, size. "Created" reads "—": no node records a creation time.
- **From the plan** (`details`, order 2, every card drawn from a plan — its data carries `planId`; the production plugin's contribution, `plan-chain`): why the card looks the way it does. On a take it reads `plan.takeChain`: what the slot wants (words, idea, why), the take's prompt, model, source and cost, the references it was built from (and whether the take recorded using each), its start frame (approved or picked), the rules in force, the checks that ran and the ones that did not (with why), and the decisions and notes. On a reference or a generator it reads `plan.get`: the slot, and the reference's role or the part the generator makes. **Open in Storyboard** opens the Storyboard on that slot and take.
- **Tags & categories** (`details`, media and sound): one search box — `#word` adds a tag, `@word` a category, a bare word is a tag; suggestions come from the canvas and the Library; Enter or a pick commits; chips remove with ✕; Backspace on an empty box removes the last chip. Each change is one `node.setTags` writing `data.tags[]` / `data.categories[]` and mirroring the Library twin of a filed card.
- **Provenance** (`details`, result cards — decided from the manifest category, never a type literal): prompt, model (its catalog label), aspect, the card's place in its batch, **Show run** (`run.show`, when the card recorded a `runId`), **Re-run with same settings** (`gen.rerun`).
- **Library** (`details`, media and sound; the Library plugin's contribution): the full metadata form for EVERY media card — description, categories, tags, stars, colour label, the facts. A card already in the Library edits its item at once (`library.setItemMeta`); a card not filed yet shows the same form and its first commit files the card (`library.sendNodeToLibrary`) and then writes the metadata — there is no "Send to Library" hurdle before describing a clip.

## Sound in the Inspector

`mediaTypeOf` answers **`audio`** for a card whose out port resolves to audio (the python-models Audio card, an audio asset from the Library). MediaView delegates it to **AudioView** (`src/media/AudioView.tsx`): a dark stage with the waveform, the played part lit, a play button, a click to seek — the same single video slot and the same playhead as a video, so the strip under the canvas follows it. `dataTypes: ["media"]` still means image | video (the grade never applies to sound); `dataTypes: ["audio"]` names sound. For sound the Audio section sits right under the preview and there is no Adjust aside.

## Screenshot

`media.screenshot {nodeId}` (key **Shift+S**, the rebindable `editor.screenshot`; plain F stays "fit everything") takes the frame the MOUNTED preview shows: MediaView registers its `<video>` in `src/media/previewVideos.ts`, the newest surface wins (the fullscreen viewer beats the Inspector), the frame is captured at the clip's native size, stored as `shot:<id>` and placed as a new image card right of the clip (`placeAssetBeside`, one undo step). Without a mounted preview the command is `NOT_READY` — it never guesses a time. The Library preview keeps its own screenshot button and ingest.

## The scroll rule (write it into every scrollable panel)

The panel is a flex column; every link of the chain carries `min-height: 0`; the body is `flex: 1 1 auto; min-height: 0; overflow-y: auto`. Without `min-height: 0` a flex child refuses to shrink below its content and the panel grows off screen instead of scrolling (`.inspector` / `.insp-body` in `src/styles.css`).

## Contributing a section or a preview (plugin recipe)

```ts
// in activate(ctx) — ctx.inspectorSections.add takes the same object:
ctx.inspector.registerSection({
  id: "forecast",                 // kebab-case, unique
  tab: "details",                 // "adjust" | "details" | "edit"
  order: 30,                      // lower = higher up
  appliesTo: { nodeTypes: ["weather.forecast"] },   // or dataTypes: ["video"], or predicate: (n) => …
  title: "Forecast",
  component: ForecastSection,     // React component receiving { nodeId }
});

// a whole preview for your nodes (the sequence card's player does this):
ctx.inspector.registerPreview({ id: "forecast-map", appliesTo: { nodeTypes: ["weather.forecast"] }, component: ForecastMap, order: 10 });
```

Declare the section in the manifest too (`contributes.inspectorSections: [{ id, tab, title, order? }]`) so Settings → Plugins and the consent screen can list it. The section vanishes when the plugin deactivates. Inside the component read the card through the graph index's hooks (`useNodeData(nodeId)` for its data, `useNodeContent(nodeId)` for type + data, `useNodeFacts(nodeId)` for what the graph says about it — `src/state/useCanvasIndex.ts`; never a `useCanvas` selector over `s.nodes`, which re-runs on every drag frame and which `tests/canvasSelectors.gate.test.ts` refuses) and change it ONLY by dispatching commands — for a slider follow the contract below. Core code calls `registerInspectorSection(...)` directly (`src/inspector/register.ts` is the example). A section whose predicate throws hides itself, never the panel.

## The undo contract for sliders (I19)

`SliderRow` (`src/inspector/SliderRow.tsx`) is the one slider row: a label, the track (a per-parameter gradient when the schema gives one; tick marks at the snap points), the thumb, and an **editable readout** — click the value to type an exact one. Nothing else: no separate number box and no preset buttons (the magnetic snap points do the presets' job, and extra inputs stole the keyboard). Double-click on the label resets, arrow keys step, Shift+arrows step big, and after a pointer drag the slider blurs so Ctrl+Z reaches the canvas at once (a focused slider or checkbox is not "typing" — `isEditableTarget` ignores range / checkbox / button inputs). `scale: "log"` spaces ratio ranges evenly (speed). Its two callbacks are the contract:

1. `onInput(value)` fires while the value moves — write it to `useLiveEdit.setLive(nodeId, { … })`. MediaView reads that override on top of node data, so the preview follows the thumb. **No store write, no snapshot.**
2. `onCommit(value)` fires once when the gesture ends (pointer up, key released, readout entered or blurred) — dispatch the command (`speed.set`, `trim.set`, `adjust.set`). Its body snapshots ONCE and only when the value really changed, writes the store, and the override clears.

Undo therefore restores the value from *before* the gesture. (A live store patch plus a snapshot at commit would capture the post-drag state and undo would be a no-op — that is why the live value lives outside the store.) `tests/inspector.commands.test.ts` proves it on a `createCanvasStore()` of its own: fifty steps, zero undo entries; one commit, one entry; undo → the pre-gesture value. Two safety rules keep the override honest: the commit command clears it **whether or not the commit succeeded** (a refused value never lingers in the preview), and the Speed and Adjust sections clear it when they unmount (a gesture abandoned with the key held, or the node deselected mid-drag).

## Commands (all agent-visible, in [command-catalog.md](command-catalog.md))

| Command | What |
| --- | --- |
| `node.rename {nodeId, name}` | the display-name override; empty clears it on generators and notes; one undo step; the Library twin follows |
| `node.setTags {nodeId, tags?, categories?}` | replace a media card's tags and / or categories; one undo step; the Library twin follows |
| `trim.set {nodeId, inSec, outSec}` | the playable window; Out clamps to the clip; the whole clip clears it; video and audio cards; one undo step |
| `speed.set {nodeId, speed}` | 0.1–8; 1 clears it; video and audio cards; one undo step |
| `inspector.toggle {open?}` | open / close the Inspector |
| `inspector.reveal {sub}` | open it for the selection; `sub:true` also expands the Details block (a card's double click) |
| `inspector.setTab {tab}` | `details` / `edit` — and expands the block |
| `inspector.toggleSub {open?}` | expand / collapse the Details block |
| `inspector.toggleAdjust {open?}` | open / close the Adjust aside |
| `inspector.setAdjustTab {tab}` | a registered adjust tab, else NOT_FOUND |
| `media.screenshot {nodeId}` | the mounted preview's frame as a new card beside the clip; NOT_READY without a preview |
| `media.fullscreen {nodeId}` | ready media only (UNSUPPORTED_NODE otherwise) |
| `media.exitFullscreen {}` | closes it, says whether anything was open |
| `adjust.set {nodeId, patch}` | a deep-partial of the grade; validated whole; one undo step per real change; a grade equal to the default (all zeros with the default flags: On, HSL off) is stored as nothing |
| `adjust.reset {nodeId, group?}` | one group (color / lightness / effects / hsl) or everything |
| `adjust.setEnabled {nodeId, section, enabled}` | the Adjust or HSL bypass |
| `adjust.copy {nodeId, paths?}` / `adjust.paste {nodeIds}` | move a grade — or, with `paths`, single parameters — between nodes; one undo step per paste. Right-click a grade slider for the menu (copy this parameter, the whole grade, paste onto this card or onto every selected card); a card's right-click menu offers *Copy colour grade* and *Paste … → N cards* |

## Fullscreen

Fullscreen opens from the preview's double-click, the card's ⛶ button, **Shift+F** (rebindable in Settings → Shortcuts as "Media · fullscreen (toggle)" — plain F is "fit everything in view"), or `media.fullscreen`. The viewer is MediaView again — trim, speed and grading apply. **What counts as showable** (`isDisplayable`, `src/preview/displayable.ts`) is decided from the manifest: the node carries media (`mediaTypeOf`) and its media is ready (`isMediaReady` — it names its bytes, its metadata is read, it is not broken; never a status word) or a plugin registered its own preview for it (`previewFor`) — so a plugin's media node type gets fullscreen exactly like the built-in cards. **Exits:** Esc, a double-click on the media, a click on the backdrop, or the toggle key. **Plain Left/Right** step through the sibling result cards of the same batch (by `seq`), else through every displayable node in canvas order, wrapping (`src/media/fullscreenNav.ts`); a *modified* arrow (Ctrl+← / Ctrl+→ = seek 5 s, the `editor.seekBack5s` / `editor.seekFwd5s` keys) reaches the video transport instead, and while the caret is in one of the Inspector's inputs behind the overlay the arrows stay with the caret. A second form of the overlay takes a plain `src` with `loop` / `onEnded` for players whose media is not a canvas node.

## One decoder (I17)

MediaView holds the single video slot for its surface (`canvas.inspector`, `canvas.fullscreen`). The Inspector's MediaView **yields** — it shows the poster instead of a `<video>` — while the fullscreen viewer is open and while the canvas is not the shown tab (`yieldSlot={fullscreen || !onCanvas}`): the canvas stays mounted-hidden under every tab (I9), and without the rule the hidden Inspector kept decoding and driving the shared playhead behind the Library's preview pane. It does NOT yield to a card's hover preview — unmounting the preview restarted the clip every time the mouse crossed a card — so a hover preview may briefly be a second decoder (`activeVideoSlots` ≤ 2 while hovering, ≤ 1 otherwise, the allowance rule 6 of the media plane makes for hover cards). Generated clips are unprobed: MediaView reads the real length on `loadedmetadata` and stamps it as `data.mediaDurationSec` through the no-snapshot patch path (`durationSec` keeps meaning "requested").

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Sections, not branches: everything that varies by node type is a registered section with `appliesTo` | a plugin's node joins the Inspector with zero edits to the panel | `type === "asset"` checks inside the panel |
| `appliesTo.dataTypes` is decided from the MANIFEST (`mediaTypeOf` via a non-system out port) | zero type literals in the Inspector; a plugin's media node type joins for free | lists of type ids |
| The Inspector is a CORE `canvas-right` panel registered at module evaluation, before the plugins | it must sit left of the Terminal (insertion order), like the core tabs | a settings-plugin contribution; a new slot |
| The Inspector stays ONE contribution rendered as asides | the registry's panel order and the plugin contract are untouched; the asides are the Inspector's own state | separately registered panels (a plugin could land between them) |
| The Inspector is ONE scrolling column — the preview, then the sections under it behind a collapsible Details head | the picture's place is fixed so an editor never hunts for it; the details read in one flow | a separate Details subpanel beside the preview |
| The grade keeps a LEFT aside for images and videos; for sound the `adjust` sections render inline under the preview | the grade is big; the Audio section is small | one rule for both (a huge aside for four sliders) |
| The core Edit tab is retired: trimming lives on the canvas timeline, speed in the Adjust aside; the Edit tab renders only when a plugin registers `edit` sections | the vision keeps the Inspector to adjustments and speed; the timeline is where cuts belong | an empty Edit tab |
| Live slider values live in `useLiveEdit`, never in the canvas store; the commit command snapshots once | a live store patch plus a snapshot at commit captures the post-drag state and undo becomes a no-op; the override gives 50 steps → 0 entries, 1 commit → 1 | live store patches plus a gesture-start snapshot from the UI (two paths, and an agent's `trim.set` would get no undo step) |
| The data-changing commands are `undo: "internal"`; their bodies snapshot once and only on a real change | one user action = one undo step (I5, I19) | `undo: "boundary"` (the roster forbids it) |
| The commit command clears the live override whether or not it succeeded | a refused value must not linger in the preview | clearing only on success |
| `SliderRow` is label + editable readout + a snapping track — no number box, no preset buttons | the extra inputs stole the keyboard; the snap points do the presets' job | presets as buttons |
| Speed rides a LOG track | 0.5 / 1 / 2 / 4 sit evenly | a linear track (everything below 1× squeezed into a sliver) |
| `isEditableTarget` ignores range / checkbox / radio / button inputs and the slider blurs after a pointer drag | a focused slider swallowed Ctrl+Z, so undo "did not work" after every speed change | special-casing undo only |
| A single click reveals the Inspector alone, a double click also expands the Details block, both through `inspector.reveal` (ONE command per click) | the most common gesture must not double the action log | `inspector.toggle` + `inspector.toggleSub` from the canvas |
| A card's double click opens the Inspector; fullscreen stays on the preview's double-click, Shift+F and the card's button | the Inspector is the one-click viewer; three doors to fullscreen remain | keeping fullscreen on the card |
| `inspector.toggle` is the Inspector's door; the rail and the ✕ dispatch it | I18 — a control that wrote `setInspectorOpen` directly left an agent unable to open the Inspector | view state written from the rail |
| The width key is `inspector-v2` with a 560 px default | the preview shows real bytes and deserves the room; a stored narrower width under an older key must not win | migrating the stored value |
| The preview shows the asset's REAL bytes; the poster only stands in while yielding | nothing to downscale in the Inspector; cards keep their own posters | a capped preview |
| MediaView yields only to a surface that REPLACES it (the fullscreen viewer) and to a hidden canvas tab — never to a hover preview | unmounting the preview restarted the clip on every hover; the hidden canvas kept a decoder and drove the shared playhead behind another tab's pane | suppressing hover previews; a per-surface playhead |
| `media.screenshot` takes the frame of the MOUNTED preview (newest surface wins) and is NOT_READY otherwise; the shot lands beside the clip with no Library ingest | what you see is what you get — a hidden decode could land on another frame | an offscreen decode at the playhead; ingesting into the Library first |
| `editor.screenshot` defaults to Shift+S | plain F is "fit everything" (a fixed-table entry that cannot move) | a contextual F |
| The fullscreen toggle key defaults to Shift+F | plain F is fit-all and the screenshot's home | overloading F by context |
| In fullscreen plain Left/Right step siblings; the same-key frame-step defaults yield there | stepping through a batch is the viewer's job; users can rebind the frame steps | Alt+arrows for siblings |
| `isDisplayable` is manifest-driven (media + `isMediaReady`, or a registered preview) | a plugin's media node gets fullscreen like the built-in cards | a list of showable type ids |
| `displayName(node)` is the ONE derived name | the header, the viewer, the Navigator and `graph.get` must agree | a `data.name ?? …` chain per caller |
| Tags and categories live in node data (`tags[]`, `categories[]`) through `node.setTags`, mirrored to the Library twin | a card need not be filed to be tagged; the Library's facets stay the search index | Library-only tags |
| The Library section shows the full form for EVERY media card; the first commit on an unfiled card files it | the user never meets a "Send to Library" hurdle before describing a clip | a predicate on `libraryItemId`; a separate Send button |
| `mediaTypeOf` answers `audio`; `dataTypes: ["media"]` still means image \| video | the grade must never apply to sound; sound gets its own section and its own preview (AudioView) | a separate "sound" registry |
| Plugins take the preview through `ctx.inspector.registerPreview` | a contribution, never a type literal in the panel | `hasCommand` checks in core for every plugin |
| The toolbar's plugin buttons appear by `hasCommand` and are labelled by `commandTitle` | the panel spells no plugin name; a disabled plugin removes its buttons | literal buttons per plugin |
| The Adjust section renders its own bypass checkbox through `adjust.setEnabled`; the registry's `enableToggle` flag is documentation | the panel cannot know which command a plugin's toggle should dispatch | a generic toggle (a store write or a callback in a registry) |
| Unprobed clips stamp `mediaDurationSec` through the no-snapshot patch path | a generated clip's real length is a background fact, not a user action | a snapshot per stamp |
| The panel subscribes to the selected card's id, type and data — never to `s.nodes` | a drag replaces the nodes array every frame; the column must re-render only when the card's data changes | subscribing to the whole array |

## Honest limits

- The Library metadata form writes straight to the Library store — the Library keeps no undo history (`library.setItemMeta` / `library.setItemEdit` are `undo: "none"`).
- "Created" in Name & info reads "—": no node records a creation time.
- `ctx.adjustTabs` is not an SDK member; the adjust tabs are core (Basic, HSL). A plugin's grading contribution lands in the Adjust aside as a section registered with `tab: "adjust"`.
- Grading needs WebGL2; without it the preview shows the media ungraded with a notice and the grade values are kept. While a grade paints, the browser's native video control bar is off (it cannot draw above the graded canvas) — click the picture to play / pause and use the viewer's keys.
