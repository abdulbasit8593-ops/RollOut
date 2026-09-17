---
name: bcv-handbook-inspector
description: The canvas Inspector of B-Roll Canvas (FP1-2) — the one right-hand panel that follows the selection, MediaView (the one preview box), trim + speed, the Edit | Details tabs, how a plugin contributes an Inspector section (appliesTo, order, the scroll rule), the gesture-level undo contract, fullscreen with its exits and keys, displayName; use when adding an Inspector section, editing media parameters, or wiring a preview.
---

# The Inspector (FP1-2)

**In one sentence:** the Inspector is the panel on the right of the canvas that shows *the one node you selected* — its preview, its editable settings (Edit) and what is known about it (Details) — and everything inside it is a **section** some code contributed for a kind of node, never a branch inside the panel.

## Words first

- **Inspector** — the core `canvas-right` panel (`src/inspector/InspectorPanel.tsx`). It replaced the old "double-click opens the Library editor on the canvas" flow. The rail button on the far right hides/shows it; its width is remembered.
- **MediaView** — the ONE preview box (`src/media/MediaView.tsx`): a fixed-aspect area on a neutral background, the media fitted inside (`object-fit: contain`), **no rounded corners, no bezel** (reference screenshot ref-01). The Inspector, the fullscreen viewer and (in FP1-6) the Library all show media through it.
- **Section** — one block of the Inspector body: a title and a React component that receives `{ nodeId }`. Sections live in a kernel registry (`src/kernel/registry/inspectorSections.ts`); each declares which tab it belongs to, its order, and **which nodes it applies to**.
- **`appliesTo`** — the section's rule: `nodeTypes` (type ids; the old `imageGen`/`videoGen` aliases resolve), `dataTypes` (`image`, `video`, or `media` = either — decided from the node's **manifest**: the resolved type of a non-system out port, so an asset answers by `data.kind`, a result card by its port, and a generator — whose out port is kernel-owned — is not media), or a code `predicate(node)`. The three are an OR; `predicate: () => true` means every node.
- **Adjust tabs** — the Edit tab's grading strip (`adjustTabs` registry). **Basic** and **HSL** are the two core tabs (FP1-3 — see `color-pipeline.md`); Curves / Color wheel / Mask will be contributions later. Only registered tabs render.
- **Trim** — the playable window of a clip, `data.trim = { inSec, outSec }` in seconds of the ORIGINAL clip; absent = the whole clip. **Speed** — `data.speed`, 0.1× … 8×; absent = 1×. Both are *how the clip is played*, never a change to the stored bytes (I16).
- **Live edit** — while you drag a slider the value lives in `useLiveEdit`, not in the canvas store; the preview follows it; the commit dispatches a command. That is how one drag becomes exactly one undo step (I19).
- **Display name** — `displayName(node)` (`src/canvas/displayName.ts`): `data.name` if set; else a generator shows the first 8 words of its prompt, a result card its parent generator's name + ` · n`, an asset its file name, a note its first line; an empty generator reads "Untitled image/video generator" in muted text. One function, used by the Inspector header, fullscreen and `graph.get`.

## The three asides (FP3-1; reordered 2026-09-16)

The Inspector is one contribution rendered as a ROW — since 2026-09-16 **[Adjust] [subpanel] [preview]**: the PREVIEW is the rightmost, fixed aside (the editor always knows where the picture is) and every other panel opens to its LEFT. The core **Edit** tab is retired: trimming moved to the canvas timeline (the Studio's strip under the canvas, Ctrl+R) and the **speed** slider to the Adjust panel; the Edit tab only appears when a plugin contributes `tab: "edit"` sections. The Details tab gained **Tags & categories** — one search box (`#word` adds a tag, `@word` a category, suggestions from the canvas and the Library) writing `node.setTags`, mirrored to the Library twin.

- **The preview** (`.inspector`, default width 560, stored under `inspectorW["inspector-v2"]`) is MediaView with the asset's REAL bytes — the full image, the real clip — never a poster unless it yields to the fullscreen viewer. Its head is the editable name; its toolbar has **Adjust** (`inspector.toggleAdjust`), **Details** / **Edit** (`inspector.setTab` — opens the subpanel on that tab; the pressed button closes it via `inspector.toggleSub`), a **screenshot** button for videos (`media.screenshot`) and **fullscreen**. Double-click the preview → fullscreen.
- **The subpanel** (left of the preview, `.insp-sub`) holds the registry's `details` sections (name & info, tags & categories, provenance, the Library's meta) and — only when a plugin adds some — `edit` sections. `appStore.inspectorSub` (session) says whether it is open. Its sections render as blocks (a card each) with readable labels (2026-09-16).
- **The Adjust panel** (left, `.insp-adjust`) shows the registry's `adjust` tab — the core grade section (Basic / HSL) and any plugin section registered with `tab: "adjust"`. `appStore.adjustOpen` (session).

**Clicks on a card** (FlowCanvas): a single click → `inspector.reveal {sub:false}` (the preview alone), a double click → `inspector.reveal {sub:true}` (with the subpanel on the last tab). A card that carries no media (a generator, a note) leaves the Inspector alone.

**Screenshot** (`media.screenshot {nodeId}`, key **Shift+S** — the rebindable `editor.screenshot`; plain F stays "fit everything"): the frame the MOUNTED preview shows (MediaView registers its `<video>` in `src/media/previewVideos.ts`; the newest surface wins, so the fullscreen viewer beats the Inspector), captured at the clip's native size, stored as `shot:<id>` and placed as a new image card right of the clip (`placeAssetBeside`, one undo step). Without a mounted preview the command is `NOT_READY` — it never guesses a time. The Library preview keeps its own screenshot button and ingest.

## What you see

- **Header:** the display name (click to rename — Enter commits through `node.rename`, Esc cancels; a derived name is italic/muted), the **Edit | Details** control (`inspector.setTab`), the hide button.
- **Body:** MediaView for media nodes, then the tab's sections in order. Nothing selected: "Select a node"; several: "N nodes selected — pick one".
- **Adjust panel:** *Speed* (video only, since 2026-09-16): the **speed slider** (0.1×–8×, spaced so 0.5 / 1 / 2 / 4 sit evenly and the thumb snaps to them — click the readout to type an exact speed). Trimming (In / Out) lives on the canvas timeline now. *Adjust* (any media): the header row — the **On** checkbox (the bypass: values kept, nothing applied), the tab strip, copy / paste / reset-all — then **Basic** (Color · Lightness · Effects, each group with its own reset) or **HSL** (its own checkbox, the eyedropper, eight range circles, hue / saturation / brightness of the chosen range). The preview and the card thumbnail show the grade; the stored pixels never change.
- **Details tab:** *Name & info* (every node): the name override, type, dimensions, real vs requested length, size. *Tags & categories* (media): the search box — `#tag`, `@category`, Enter or pick a suggestion; chips remove with ✕; Backspace on an empty box removes the last chip. *Provenance* (result cards): prompt, model, aspect, batch position, **Show run**, **Re-run with same settings**. *Library* (media): the metadata form for library-backed nodes — description, categories, tags, stars, colour, facts — or **Send to Library**.

## The scroll rule (write it into every scrollable panel)

The panel is a flex column; every link of the chain carries `min-height: 0`; the body is `flex: 1 1 auto; min-height: 0; overflow-y: auto`. Without `min-height: 0` a flex child refuses to shrink below its content and the panel grows off screen instead of scrolling. (`.inspector` / `.insp-body` in `src/styles.css`.)

## Contributing a section (plugin recipe)

```ts
// in activate(ctx):
ctx.inspectorSections.add({
  id: "forecast",                 // kebab-case, unique
  tab: "details",                 // "edit" | "details"
  order: 30,                      // lower = higher up
  appliesTo: { nodeTypes: ["weather.forecast"] },   // or dataTypes: ["video"], or predicate: (n) => …
  title: "Forecast",
  component: ForecastSection,     // React component receiving { nodeId }
});
```

Declare it in the manifest too (`contributes.inspectorSections: [{ id, tab, title, order? }]`) so Settings → Plugins and the consent screen can list it. The section vanishes when the plugin deactivates. Inside the component read node data through the canvas store's hook (`useCanvas`) and change it ONLY by dispatching commands — for a slider follow the contract below. Core code calls `registerInspectorSection(...)` directly (`src/inspector/register.ts` is the example).

## The undo contract for sliders (I19)

`SliderRow` (`src/inspector/SliderRow.tsx`) is the one slider row: a label, the track (a per-parameter gradient when the schema gives one; tick marks at the snap points), the thumb, and an **editable readout** — click the value to type an exact one. Nothing else: no separate number box and no preset buttons (the first smoke found the extra inputs stole the keyboard; the magnetic snap points do the presets' job). Double-click on the label resets, arrow keys step, Shift+arrows step big, and after a pointer drag the slider gives the keyboard back to the canvas so Ctrl+Z works at once (a focused slider no longer counts as "typing" — `isEditableTarget` ignores range/checkbox/button inputs). A `scale: "log"` spaces ratio ranges evenly (speed). Its two callbacks are the contract:

1. `onInput(value)` fires while the value moves — write it to `useLiveEdit.setLive(nodeId, { … })`. MediaView reads that override on top of node data, so the preview follows the thumb. **No store write, no snapshot.**
2. `onCommit(value)` fires once when the gesture ends (pointer up, key released, box entered/blurred, preset clicked) — dispatch the command (`trim.set`, `speed.set`). Its body snapshots ONCE and only when the value really changed, writes the store, and the override clears.

Undo therefore restores the value from *before* the gesture. (A live store patch plus a snapshot at commit would capture the post-drag state and undo would be a no-op — that is why the live value lives outside the store.) `tests/inspector.commands.test.ts` proves it on a `createCanvasStore()` of its own: fifty steps, zero undo entries; one commit, one entry, undo → the pre-gesture window. Two safety rules keep the override honest: the commit command clears it **whether or not the commit succeeded** (a refused value never lingers in the preview), and the Trim & speed section clears it when it unmounts (a gesture abandoned with the key held, or the node deselected mid-drag).

## Commands (all agent-visible, in `docs/handbook/command-catalog.md`)

| Command | What |
| --- | --- |
| `node.rename {nodeId, name}` | the display-name override; empty clears it on generators/notes; one undo step; the Library twin follows |
| `trim.set {nodeId, inSec, outSec}` | the playable window; Out clamps to the clip; the whole clip clears it; video only; one undo step |
| `speed.set {nodeId, speed}` | 0.1–8; 1 clears it; video only; one undo step |
| `inspector.setTab {tab}` | edit / details |
| `inspector.setAdjustTab {tab}` | a registered adjust tab, else NOT_FOUND |
| `media.fullscreen {nodeId}` | ready media only (UNSUPPORTED_NODE otherwise) |
| `media.exitFullscreen {}` | closes it, says whether anything was open |
| `adjust.set {nodeId, patch}` | FP1-3: a deep-partial of the grade; validated whole; one undo step per real change; a grade equal to the default (all zeros with the default flags: On, HSL off) is stored as nothing |
| `adjust.reset {nodeId, group?}` | one group (color / lightness / effects / hsl) or everything |
| `adjust.setEnabled {nodeId, section, enabled}` | the Adjust or HSL bypass |
| `adjust.copy {nodeId, paths?}` / `adjust.paste {nodeIds}` | move a grade — or, with `paths`, single parameters — between nodes; one undo step per paste. Right-click a grade slider for the menu (copy this parameter, the whole grade, paste onto this card or onto every selected card); a card's right-click menu offers *Copy colour grade* and *Paste … → N cards* (2026-09-17) |

The ranges come from `src/media/editSchema.ts` (`TrimSchema`, `SpeedSchema`) and `src/media/grade/schema.ts` (`AdjustSchema`) — the UI, the commands, the agent descriptions and the tests all derive from those schemas; a range typed into UI code is a bug.

## Fullscreen

Since FP3-1 a double-click on a CARD opens the Inspector with its subpanel (`inspector.reveal {sub:true}`); fullscreen is the Inspector preview's double-click, the card's ⛶ button, Shift+F, or `media.fullscreen`. The viewer is MediaView again — trim, speed (and FP1-3 grading) apply. **What counts as showable** (`isDisplayable`, `src/preview/displayable.ts`) is decided from the manifest too: the node carries media (`mediaTypeOf`) and, when its data has a `status`, that status is `ready` — so a plugin's media node type gets fullscreen exactly like the built-in cards. **Exits:** Esc, a double-click on the media, a click on the backdrop, or the toggle key. **The toggle key is Shift+F** (rebindable in Settings → Shortcuts as "Media · fullscreen") — plain F was already "fit everything in view" and the editor's screenshot key, so it stayed theirs. **Plain Left/Right** step through the sibling result cards of the same batch (by seq), else through every displayable node in canvas order, wrapping; the 3-frame seek keys (also Left/Right by default) yield inside the node viewer — rebind them if you want both. A *modified* arrow (Ctrl+← / Ctrl+→ = seek 5 s) still reaches the video transport, and while the caret is in one of the Inspector's inputs behind the overlay the arrows stay with the caret. The Library editor and Studio's sequence player still open the viewer with a plain `src` (their `loop`/`onEnded` contract is unchanged).

## One decoder (I17)

MediaView holds the single video slot for its surface (`canvas.inspector`, `canvas.fullscreen`). While the fullscreen viewer is open, or while the canvas is not the shown tab (the canvas stays mounted-hidden under every tab, I9 — without this the hidden Inspector kept decoding and driving the shared playhead behind the Library's preview pane), the Inspector's MediaView **yields** (FP1-6 removed the Library-editor clause — the clip editor is gone; the Library tab's own preview pane is MediaView too, and it yields to the fullscreen viewer the same way) — it shows the poster instead of a `<video>` — because those surfaces replace it. It does NOT yield to a card's hover preview: the first smoke showed that unmounting the preview restarted the clip every time the mouse crossed a card, so a hover preview may briefly be a second decoder (`activeVideoSlots` ≤ 2 while hovering, ≤ 1 otherwise — the same allowance rule 6 of the media plane always made for hover cards). Generated clips are unprobed; MediaView reads the real length on `loadedmetadata` and stamps it as `data.mediaDurationSec` through the no-snapshot patch path (`durationSec` keeps meaning "requested").

## Honest limits (today)

- The Library tab's clip editor is GONE (FP1-6): its preview pane is MediaView plus the same trim range and speed slider (the Library plugin's `ItemPreview`), committing through `library.setItemEdit`. The Details / Library section is the plugin's contribution now (`ctx.inspector.registerSection`), shown for media nodes.
- The Library metadata form writes straight to the library store, as the old editor did — the Library keeps no undo history.
- "Created" in Name & info reads "—": no node records a creation time yet.
- `enableToggle` in a section spec is documentation: the Adjust section renders its own bypass checkbox (through `adjust.setEnabled`) in its header row rather than the panel drawing one generically — the panel has no way to know which command a plugin's toggle should dispatch (FP1-3).
- `ctx.adjustTabs` is not an SDK member yet — FP1-3's tabs are core; a plugin tab is a later pack.
- Grading needs WebGL2; without it the preview shows the media ungraded with a notice and the grade values are kept. While a grade paints, the browser's native video control bar is off (it cannot draw above the graded canvas) — click the picture to play / pause and use the viewer's keys; a custom scrubber is backlog.

## Sound in the Inspector (2026-09-17)

`mediaTypeOf` answers **`audio`** for a card whose out port resolves to audio (the python-models Audio card, an audio asset from the Library). MediaView shows the **AudioView** for it: a dark stage with the waveform, the played part lit, a play button, a click to seek — the same single video slot and the same playhead as a video, so the strip under the canvas follows it. `dataTypes: ["media"]` still means image | video (the grade never applies to sound); `dataTypes: ["audio"]` names sound. For sound the *Audio* section (In / Out, Speed, Volume, Mute — `trim.set`, `speed.set`, `py.setAudioProps`) sits right UNDER the preview.

## One column (2026-09-17)

The Inspector's preview aside is a scrolling column: the name, the toolbar, the media, and under it the sections — for sound the Audio settings first, then a collapsible **Details** block (name & info, tags, provenance, the Library form; a plugin's Edit sections after them; `inspector.toggleSub` expands / collapses it, open by default; `inspector.reveal { sub: true }` — a double click — expands it, a single click leaves it). The grade keeps its own **Adjust** aside to the left for images and videos. Every section is a card with the same padding; labels sit 14 px under the previous field; the facts are a two-column grid. A plugin can take the whole preview aside for its nodes with `ctx.inspector.registerPreview` (the sequence card's player).

## Sound in the Inspector (2026-09-17)

`mediaTypeOf` answers **`audio`** for a card whose out port resolves to audio (the python-models Audio card, an audio asset from the Library). MediaView shows the **AudioView** for it: a dark stage with the waveform, the played part lit, a play button, a click to seek — the same single video slot and the same playhead as a video, so the strip under the canvas follows it. `dataTypes: ["media"]` still means image | video (the grade never applies to sound); `dataTypes: ["audio"]` names sound. The Audio card's **Adjust** panel holds the *Audio* section (In / Out, Speed, Volume, Mute — `trim.set`, `speed.set`, `py.setAudioProps`). A plugin can take the whole preview aside for its nodes with `ctx.inspector.registerPreview` (the sequence card's player).

