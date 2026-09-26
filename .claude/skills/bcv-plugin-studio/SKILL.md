---
name: bcv-plugin-studio
description: Explains the Studio tab of B-Roll Canvas — the main video editor, a CapCut-style TIMELINE with a preview window: the ready-media pool of the open canvas (ctx.media.pool()), timelines with tracks / clips / trim / speed / volume / transform / keyframes / markers / compound clips persisted in broll-studio, every operation a studio.* command an agent can dispatch, CapCut's keyboard rebindable through ctx.keys, its own undo history behind Ctrl+Z, the dock layout, the Media pane, the strip under the canvas, the real-time export, and the honest boundary of the reference plugin; use when working on the Studio, cutting a video with an agent, consuming the media pool from a plugin, or copying the plugin-owned-document pattern.
---
<!-- AUTO-SYNCED from src/plugins/studio/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Studio

## Purpose

The Studio tab is the app's main video editor and its timeline is THE main timeline. It grows toward a complete CapCut-style editor — transitions, an adjustment panel, an animation panel — and the layout already copies CapCut's, so an editor who knows CapCut finds everything where they expect it.

The canvas is the thinking and generating brain: models and providers are nodes there, clips appear while they generate, and a *sequence card* on the canvas is a quick on-the-spot edit. The Studio is where the real cut happens. Canvas sequences reach the Studio's Media pane as *subprojects* — compound clips (a clip that holds a nested timeline) that can be dragged onto the main timeline. Moving, trimming or speeding such a compound keeps it the same sequence; opening it and editing the clips INSIDE turns it into its own composition, edited in isolation, and the user returns to the main timeline afterwards.

We want every operation to be a command an agent can dispatch, one undo step per gesture, a preview that equals the export by construction, playback that never jerks, and a plugin that touches the kernel only through the public `PluginContext` — the reference for every plugin that owns a document.

We achieve this with a pure document model (`timeline/model.ts`, the schema and the "what plays at time t" resolver), pure editing operations (`timeline/ops.ts`), a store that keeps the documents and the `studio` undo history (`timeline/store.ts`), 79 `studio.*` commands, a compositor (`timeline/draw.ts`) shared by the preview and the export, a dock layout of four panes, and the pool of the open canvas read from `ctx.media.pool()`.

**In one sentence:** every READY video, image and sound card of the open canvas as cards (the *pool*), a **timeline** where you place, cut, trim, move, speed up, mute, keyframe and mark clips on tracks, a **player** that composites the tracks at the playhead — and every one of those actions is a `studio.*` command, so an agent can cut a video the way a person does.

## Words first

- **Timeline** — a strip of time. Its **tracks** are rows: overlay video / image tracks and text tracks on top, the ONE **main track** (video) in the middle, audio tracks below. A **clip** is one piece of media placed on a track at `startSec`, playing its source from `inSec` to `outSec` at `speed`; its length on the timeline is `(outSec − inSec) / speed`. Clip kinds: video, image, audio, text, compound.
- **Playhead** — the moment the preview shows. **Preview axis** (S) shows the frame under the mouse instead while you hover the timeline.
- **Magnet** (P) — the main track closes its gaps by itself: delete a clip and the rest slide left. **Snapping** (N) — a dragged edge pulls to other edges, markers and the playhead. **Linkage** (~) — a video clip and the audio detached from it move together.
- **Split** (Ctrl+B) cuts at the playhead (Ctrl+Shift+B on every track); **Q / W** delete what is left / right of the playhead; **ripple** delete (Shift+Delete) closes the gap on any track.
- **Keyframe** — a stored value of opacity, position, scale, rotation or volume at one moment inside a clip; the preview interpolates between keyframes (Alt+K stores the current values at the playhead).
- **Marker** (M) — a coloured flag on the ruler; **In / Out** (I / O) — a playback range on the ruler.
- **Compound clip** — one clip holding a nested timeline (`compound.tracks`); **sub-composition** — that compound opened on its own to edit the inside.
- **A sequence IS a timeline**: the sequence commands (`studio.createSequence`, `addToSequence`, `moveClip`, `removeClip`) act on the main track, so recipes that name them replay.

## What it contributes

- The project tab `studio` (order 15) — the dock of four panes (below).
- The `canvas-bottom` panel `canvas-timeline` — the strip under the canvas (below).
- 79 `studio.*` commands: the sequence ones, the timeline's, the layout's, the Media pane's, the export (`docs/handbook/command-catalog.md` lists every one with its keys; the full list is below). Editing commands are ONE undo step each; `studio.deleteSequence`, `studio.play` (the fullscreen run) and `studio.export` are UI-only.
- 57 rebindable keys (CapCut's defaults — Settings → Shortcuts lists them under "Timeline ·"), registered through `ctx.keys.register`.
- The `studio` **undo provider**: Ctrl+Z / Ctrl+Shift+Z on the Studio tab (and the agent's `undo` tool, and `history.undo`) reach the timeline's own past / future, never the canvas's.
- Its database `broll-studio` (version 2 — a record with `schemaVersion` 1 becomes a timeline with one main track on first load).
- The pool feed: `ctx.media.pool()` re-read on `studio.poolChanged` (a kernel event the Studio never emits) and on `canvas.opened`.

## The 79 commands

- **Sequences**: `studio.listSequences`, `studio.createSequence`, `studio.addToSequence`, `studio.moveClip`, `studio.removeClip`, `studio.renameSequence`, `studio.duplicateSequence`, `studio.deleteSequence` (UI-only), `studio.play` (UI-only), `studio.openSequence`.
- **Reading**: `studio.getTimeline`, `studio.getTransport`, `studio.getLayout`.
- **Clips**: `studio.addClips`, `studio.addTextClip`, `studio.dropClips`, `studio.splitClips`, `studio.deleteLeft`, `studio.deleteRight`, `studio.removeClips`, `studio.cutClips`, `studio.copyClips`, `studio.pasteClips`, `studio.duplicateClips`, `studio.moveClipTo`, `studio.trimClip`, `studio.setClip`, `studio.setClips`, `studio.copyClipProps`, `studio.pasteClipProps`, `studio.setClipsEnabled`, `studio.toggleMute`, `studio.rotateClips`, `studio.flipClips`, `studio.freezeFrame`, `studio.detachAudio`, `studio.linkClips`, `studio.unlinkClips`, `studio.groupClips`, `studio.ungroupClips`.
- **Compound clips**: `studio.makeCompound`, `studio.explodeCompound`, `studio.openCompound`, `studio.closeCompound`.
- **Tracks**: `studio.addTrack`, `studio.removeTrack`, `studio.setTrack`, `studio.moveTrack`.
- **Markers, In / Out, keyframes**: `studio.addMarker`, `studio.setMarker`, `studio.removeMarker`, `studio.setInOut`, `studio.setInOutAtPlayhead`, `studio.addKeyframe`, `studio.keyframeHere`, `studio.setKeyframe`, `studio.removeKeyframe`.
- **The document's settings**: `studio.setSettings` (magnet / snapping / linkage / preview axis), `studio.setTimelineProps` (frame size and rate).
- **Transport and view**: `studio.seek`, `studio.playPreview`, `studio.pausePreview`, `studio.togglePlay`, `studio.shuttle`, `studio.select`, `studio.selectAll`, `studio.selectSide`, `studio.deselect`, `studio.setTool`, `studio.zoom`, `studio.zoomFit`.
- **The strip under the canvas**: `studio.toggleCanvasTimeline`, `studio.openCanvasSequence`, `studio.createCanvasSequence`.
- **The Media pane and the layout**: `studio.setMediaView`, `studio.setLayout`, `studio.setSplit`, `studio.swapPanes`.
- **Export**: `studio.export` (UI-only).

## How to cut a video with an agent

1. `studio.listSequences` → pick one, or `studio.createSequence { name, nodeIds }` (pool ids come from the canvas — `graph.get` or the Studio grid).
2. `studio.openSequence { sequenceId }` so the rest may omit `sequenceId`.
3. `studio.getTimeline` → every track and clip id with its start / end / source range.
4. Cut: `studio.seek { sec }` then `studio.splitClips`; trim: `studio.trimClip { clipId, inSec, outSec }`; drop a part: `studio.deleteLeft` / `deleteRight` / `removeClips`; move: `studio.moveClipTo { clipId, startSec, trackId? }`; speed / volume / opacity / transform / grade: `studio.setClip { clipId, patch }`; the same patch onto many: `studio.setClips`; a title: `studio.addTextClip`; a still: `studio.freezeFrame`; sound apart: `studio.detachAudio`; animation: `studio.addKeyframe` / `keyframeHere`; group: `studio.makeCompound`, `studio.openCompound` to edit inside, `studio.closeCompound` to come back.
5. `studio.getTransport` tells where the playhead is and what is selected; `history.undo` takes the last step back.

## The layout

The Studio is a **dock**: four panes — **Media** (the pool: the ready cards of the open canvas), **Details** (the selected clip's properties), **Player** (the preview), **Timeline** — arranged by a layout tree of splits (`layout/model.ts`). The default is CapCut's: Media and Details over the Timeline on the left, the Player taking the whole height on the right (the timeline never cuts into the player). The player shows the WHOLE frame — the document's ratio inside the pane, black bars where they differ, never a crop. The timeline's lanes reach the pane's far edge and the track stack sits in the middle, with room above for video / text tracks and below for audio tracks. The **Layout** icon at the tail of the timeline's toolbar lists the presets (`capcut`, `timeline`, `player`, `classic`) and "Reset"; the **Export** icon sits next to it. Drag a divider to resize (one `studio.setSplit` on release), drag a pane's grip onto another pane to swap them (`studio.swapPanes`). The layout is a per-user preference (localStorage), never part of a project; `studio.getLayout` reads it, `studio.setLayout` picks a preset. The panes have no titles: the thin strip at the top of a pane is its drag grip.

**Sequences (CapCut's row):** the **+** at the start of the timeline's toolbar makes a new timeline named for you ("Timeline 01", "Timeline 02" …) and opens it; the **tabs row** at the top of the Timeline pane (between Media and the timeline in the default layout) appears once a timeline exists — click a tab to open, double-click to rename in place, right-click for Rename / Duplicate / Delete (a canvas sequence's tab offers "Close this tab" instead of Delete; an opened compound's tab offers "Back to the timeline"), + at its end for another. The player's bar has ⏮ ▶ ⏭ and the time; Space plays.

**Drag a Media card onto the timeline**: the drop makes a NEW track where the pointer is — over a lane, a track of that lane's family inserted there (video above the main track, audio below); above every lane, a video track on top; below every lane, an audio track at the bottom — and the clips start at the pointer's time (the whole selection travels when the dragged card is selected; dropped as audio, a video's sound goes on). The snapline shows the time, a dashed line the insertion. One `studio.dropClips`, one undo step. The drag is a pointer drag with a ghost — HTML5 drag events never arrive inside Tauri on Windows (`pointerDrag.ts`). Hover a track header for its "+" — a track right above or below it (`studio.addTrack` with an index).

**Track headers**: double-click to rename in place, drag the name onto another header to reorder (`studio.moveTrack`), drag the bottom edge to change the height (`studio.setTrack {height}`, 24–240 px, remembered in the sequence). **A move that would overlap** on an overlay track goes UP: the nearest track above with room at that time, else a new track inserted right above (the main track keeps its magnet). While a clip is dragged onto another lane its box is previewed there at lower opacity; a Media drag shows the card's picture in the ghost and a dashed preview of the clip where it would land. **Clips move between tracks** by dragging (a video clip among video tracks; an AUDIO clip among audio tracks and onto video tracks too — the picture is black there, the sound plays). **Audio clips draw their waveform** (the source window, peaks decoded once per media). **Wheel**: a plain wheel scrolls time, Shift + wheel scrolls the tracks vertically, Ctrl + wheel zooms; a wheel over the track headers scrolls the tracks. **The playhead** has an 18 px grab zone with a glow that grows as the pointer nears it; drag it to scrub. Three track kinds: video, audio and text (a text track is made above the video when the first title is added).

## The timeline under the canvas

**Ctrl+R** on the Canvas tab shows a timeline strip under the canvas (the dock toolbar makes room); `studio.toggleCanvasTimeline`. Click a video card: its OWN sequence appears — the card as the main clip (its trim and speed carried over; its sound INSIDE the clip, the waveform along the clip's bottom, like CapCut — *Detach audio* splits it out), the card's **captions** as a lane above the tracks (the spoken word lights; click a word to go there; the words are read duck-typed from `data.words` + `sourceNodeId`). A viewed clip's sequence is TRANSIENT (`origin.preview`): it lives in memory while it shows, never persists, and is replaced by the next viewed clip; its In / Out edits write the card's trim. An audio card's own sequence puts it on the audio track. **The Inspector is the player**: double-click a card and the Inspector plays it while the strip shows its timeline — the strip's playhead follows the Inspector, a click on the ruler seeks the Inspector; the strip has no player of its own. A **sequence card** (the sequence-node plugin) shows its multi-track document here, and its player in the Inspector. It is an ordinary sequence: every `studio.*` command edits it (it becomes the active document while the strip shows — `useTimeline.activeId` is "the document being edited now"; the Studio tab takes its `lastStudioSeq` back), tracks can be added, and **cards dropped onto the lanes** land as clips (the canvas's drag handler in `src/canvas/flowHandlers.ts` fires a `bcv:card-drop` DOM event — it never imports this plugin; the card stays where it was on the canvas). The **+** makes a new sequence card on the canvas (`seq.new`, which asks which videos to add; without that plugin, a free timeline via `studio.createCanvasSequence`); the tabs row lists this canvas's sequences (a stack icon = a sequence card, a film icon = a card's own, a waveform = an audio card's; right-click: Rename / Reveal the sequence card / Rebuild from the card (its trim and speed again) / Open in the Studio / Delete — every one a popup, never a browser prompt).

**In the Studio's Media pane, Subprojects lists every timeline made on a canvas as a SEQUENCE entry** (the deck frame, the SEQUENCE ribbon, the ▣ badge with its clip count; *CARD GONE* when its card left the canvas): drag one onto a Studio timeline — it lands as a **linked compound clip**: its nested tracks refresh whenever the sequence changes on the canvas (`Clip.linkedSequenceId`; a trim you gave the compound stays; a cycle never refreshes; a compound that is open in isolation is skipped). The Studio's tabs row lists canvas sequences too (with the stack icon), so a sequence is **completely editable from the Studio** — the same document, the card on the canvas shows the change at once. Right-click a linked compound → *Open the linked sequence*; ungrouping it breaks the link. `studio.addClips` / `studio.dropClips` take `seq:<id>`. Canvas sequences are tagged `origin { canvasId, nodeId? }` in `broll-studio`; a card's own sequence is a COPY taken when its timeline first opens ("Rebuild from the card" takes it again).

## Sound in the Studio

Audio cards (the python-models Audio card, an audio asset from the Library) ride the pool with `kind: "audio"`: the Media tab lists them with a waveform tile, the **Audio › Extracted** item lists them alone, and a drop lands them as audio clips on an audio track (an all-audio drop always makes an audio track). Audio clips draw a bright, full-height waveform on the timeline. A sequence made from an audio card carries its volume and mute. The pool takes images too (`meta.kind: "image"` → image clips, 3 s by default).

## Popups

Frame size and rate (the Details pane's Frame row ✎) open the **Sequence settings** popup — presets (vertical, horizontal, square, portrait, 4K) or a custom size, and the frame rate — Save commits one `studio.setTimelineProps`. Renames, deletes and marker labels use the same popup system (`src/ui/dialogs.tsx`: a close ×, Escape and a click outside close it; the buttons come from whoever opens it).

## Properties: copy one, paste onto many; the clip's grade

**Right-click any slider** in the Details pane (or press its ⋯ button): *Copy speed* / *Copy transform › X* / *Copy grade › temp* … (copies add up — the badge on ⋯ counts them), *Copy every property of this clip*, then *Paste → this clip* or *Paste → the N selected clips* (ONE undo step for the batch; a field a clip cannot take is skipped for it). Ctrl+Alt+C copies the selected clip's properties, Ctrl+Alt+V pastes onto the selection. Commands: `studio.copyClipProps`, `studio.pasteClipProps`, `studio.setClips` (one patch onto many clips); the clipboard is `timeline/propClipboard.ts`. **The grade**: every video and image clip has the canvas's colour grade (`Clip.adjust`, shaped by `src/media/grade/schema.ts`) — Adjust (Color · Lightness · Effects, from the schema's PARAMS) and HSL (the eight ranges) — under its transform; the compositor bakes it through the app's ONE WebGL renderer (`getGradeRenderer()`, leased by the preview while the Studio tab shows, by the export while it records), so the preview IS the export. `studio.setClip { adjust }` is the door; the ranges never live in the UI. Speed / X / Y readouts in %, px and × parse what they show (typing "150" into Scale means 150 %).

## The Media pane

CapCut's layout: a **top strip** of tabs — Media · Audio · Text · Stickers · Effects · Transitions · Captions · Filters · Adjustment · Templates · AI avatar — each with its OWN left sidebar (Media: Import › Media / Subprojects, Yours, Generate, Spaces, Library, Dreamina; Audio: Extracted / Music / Sound effects / Yours; …). Three items are live — **Media › Import › Media** (the pool of the open canvas), **Media › Import › Subprojects** (the canvas sequences) and **Audio › Extracted** (the sound cards alone); every other item is an honest placeholder card ("on the way"); the strip and the sidebars are here so the layout is final. The pool has a **search box** (every word must match the name, `#tag`, `@category`, the node type, or the length such as `12s`), the **funnel** menu (sort by order added / name / length, ascending or descending), a **grid / list** toggle (the list shows size, tags and categories), and Import (which goes to the canvas — files are dropped or generated there). Every control is ONE `studio.setMediaView`; the pool entries carry the cards' tags and categories (`MediaMeta.tags` / `categories`).

## Compound clips

CapCut's: select clips (any tracks) and press **Alt+G** (or right-click → *Create a compound clip*, or `studio.makeCompound`). They become ONE clip — hatched, "▣ Compound N · n clips" — on the topmost involved video track, from the earliest start to the last end, holding the clips as a nested timeline (their tracks by name, their starts relative). It moves, trims, splits, duplicates and keyframes as one; the preview plays the nested content at the compound's source second (`resolveAt` recurses; its opacity and transition fade the whole). **Alt+Shift+G** (right-click → *Ungroup the compound clip*, `studio.explodeCompound`) puts the clips back at the compound's place — on their original tracks when those still exist, else on new ones. The compound's own trim / speed are not pushed into the clips when it explodes. A duplicate gets fresh nested ids.

## A compound clip opened on its own

**Double-click a compound clip** (or right-click → *Open the compound*, or `studio.openCompound { clipId }`): it opens as **its own composition** — a tab of its own right after its timeline's (dashed, "▣ name"), the player and the timeline showing only the clips inside, at the timeline's frame size. Edit them there as on any timeline (cut, move, trim, grade, add clips from Media, tracks). **Every edit is written back into the compound clip at once** (`armSubCompositionSync`, a background patch on the parent — no history step there) — the timeline it sits on shows the change when you go back; the compound's span follows the inside when it was whole, a trim you gave the compound stays. The **←** at the toolbar's start (the tab's ×, right-click → *Back to the timeline*, `studio.closeCompound`) closes the composition and returns to the timeline. Two rules: the composition is **transient** (a `TimelineDoc` tagged `sub { docId, clipId }` — it is not a sequence of its own, its data IS the clip; nothing is saved but the clip), and a compound that came from a **canvas sequence stops following that sequence at the first edit inside** — from then on the compound and the sequence are different things (the ⟲ badge goes; the canvas sequence keeps its own timeline). Opening and closing without a change keeps the link. A compound inside a composition opens the same way (nested; the write-back climbs one level per change). Deleting the clip, ungrouping it or deleting its timeline closes its composition. From the strip under the canvas a double-click opens the composition in the Studio.

## Export

The **Export** icon in the timeline's toolbar (next to Layout) — the whole timeline (inside its In / Out points when set) or the selected clips — as **video + audio**, **video only** or **audio only**; `studio.export` behind it (UI only: it needs the save dialog). Video exports are recorded in REAL TIME from the very compositor the preview uses (`draw.ts` — preview = export by construction) into MP4 (H.264 + AAC) when the WebView can write it, else WebM (VP9 + Opus); a two-minute timeline takes two minutes, the run in Processes shows the seconds and Cancel stops it; on a slow machine frames may drop. Audio-only is an exact OFFLINE mix (every audible clip with its volume, speed and placement) written as a 48 kHz WAV, fast (`exportRender.ts`; the pure half is `exportPure.ts`). No ffmpeg anywhere. Keyframed volume is flattened to the clip's base volume in the audio mix; the video path keeps the preview's keyframes. The export renders the document's size; the preview's backing store is the on-screen size.

## The preview

One `<canvas>` the size of the timeline's frame (1080×1920 by default — `studio.setTimelineProps`). Per visible track, bottom to top, the active clip's media element is drawn with its transform, opacity, crop, grade and incoming transition (crossfade / fade from black); text clips are drawn as text. ONE DRIVER: `Preview` takes `active`, and only the active Preview that claimed the module token ticks the transport and plays elements (the Studio's on the Studio tab, a sequence card's in the Inspector on the canvas) — every other mounted Preview is a still. While a video plays, THAT VIDEO IS THE CLOCK: the playhead is read back from its `currentTime`, so it never drifts; a seek happens only when really adrift; `playbackRate` = clip speed × rate; backwards shuttling seeks frame by frame. The next two seconds' clips are pre-made and parked on their first frame (`LOOKAHEAD_SEC`), at most `MAX_SLOTS` (8) elements live. The elements' own audio is the mix (volume keyframed; muted while scrubbing). Nothing subscribes React to the playhead per frame: the playhead line, the lit caption, the follow-scroll and the readout are written from `useTimeline.subscribe`. Every element reports a decoder slot — the timeline may hold **two decoders during a transition** (the I17 amendment; `Preview.tsx` and `capture.ts` are on the rule's list).

## The honest boundary of "the reference plugin"

Every KERNEL interaction goes through the public `PluginContext` — the pool via `ctx.media.pool()`, URLs via `ctx.media.url`, commands / events / runs / logging / keys via ctx, blobs (freeze frames) via `ctx.storageBlobs("studio:")`. Two app stores are read directly and documented as such: `useProjects` (the active project id — `ctx.project` is the SDK door and the next cleanup) and `useApp` (the fullscreen slot for `studio.play`, the view for the keyboard listener and the active-driver rule). The database is opened with `idb` directly (`ctx.databases.open` is the door for the next plugin). The sequence-node plugin imports this plugin's stores on purpose — one engine.

## Decisions

### The document and its commands

| Decision | Why | What we rejected |
| --- | --- | --- |
| A sequence IS a timeline: `broll-studio` v2 keeps the `sequences` store, records carry `schemaVersion: 2`, v1 records migrate on load (one main track, clips contiguous); the sequence commands act on the main track | Saved recipes and tests keep their words; one document, not two | A separate `timelines` store; renaming the commands |
| The pool lives ON the SDK (`ctx.media.pool()`); the Studio never emits `studio.poolChanged` | The Studio must be buildable on the public ctx alone; the event is the kernel's announcement | A `media.pool` command; a direct kernel import |
| Pile members are INCLUDED in the pool | A pile is a layout fact, not a media fact | Excluding piled cards |
| `studio.*` curation is agent-visible; `deleteSequence`, `play` and `export` are UI-only; command results carry clip FACTS, never handles | Agents may curate but deleting user data, seizing the screen and writing files stay human; a handle may name a disk path | Agent-visible delete / play; handles in results |
| The main track is gapless while the magnet is on; other tracks refuse overlaps except the adding ops, which take the nearest free slot | CapCut's model; a refusal is predictable for agents, a silent push is not | Pushing later clips right on every drop |
| An overlapping move on an overlay track bubbles UP (`trackWithRoom`: the nearest track above of the same kind with room, else a new track right above) | The main track's layout is its own contract; an overlay move must land somewhere sensible | Refusing; bubbling down |
| `history.undo` / `history.redo` + an undo-provider registry keyed by the focused view; the canvas is a provider like any other | Ctrl+Z, the keymap and the agent tool must reach the timeline's own past / future | Wiring Ctrl+Z straight to `canvas.undo`; the timeline listening for Ctrl+Z itself |
| `ctx.keys.register` is an SDK contribution point; ids are namespaced like commands | 57 rebindable keys cannot be a const in the core keymap; a plugin's keys must leave with it | Editing `KEY_ACTIONS` by hand |
| The transport's play / pause are `studio.playPreview` / `studio.pausePreview`; `studio.play` keeps its meaning (the fullscreen run, UI-only, ONE cancellable run) | Registering `play` twice fails activation; Processes and the player must always agree on whether a sequence is playing | Renaming the sequence command; a self-cancel on the run |
| Ripple delete is Shift+Delete | Ctrl+Shift+D is a browser accelerator the WebView keeps; Shift+Delete is Premiere's ripple delete | Another Ctrl chord (most are accelerators) |
| Every gesture ends in ONE command: a drag or a trim keeps its live offset locally and dispatches on release (I19); a slider keeps its live value locally and commits one `studio.setClip` | One undo step per gesture, no per-pixel dispatches | Dispatching per pointer move |
| Copied properties are PATCHES in a session clipboard; a paste is ONE `studio.setClips` | One undo step per paste however many clips; a patch a clip cannot take is skipped, never refused | A paste per clip |
| A clip's grade is `Clip.adjust` (the canvas's schema) drawn through the app's ONE WebGL renderer, leased by the preview / the export | I17 (one renderer) and preview = export by construction; the schema stays the single place a range lives | A second WebGL context in the Studio; a CPU LUT per frame |
| `kindFits` lets an AUDIO clip sit on a video track; a video clip never sits on an audio track (a drop converts it to its sound) | Audio alone may come to a video timeline with a black picture; a video on an audio lane means its sound | Symmetric rules |
| A track's height is an optional `height` on the Track (24–240), persisted in the sequence | A resized header must survive a reload; an optional field is backwards compatible | A UI-only height map |
| Frame size and rate, renames, deletes and marker labels use the app's ONE popup system | Every prompt in the app's own style, closable by ×, Escape and a click outside | Browser prompts; per-feature modals |

### Layout and panes

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Studio layout is a TREE of splits over four fixed panes, with presets; no free-floating windows | CapCut's layouts are such trees; a tree renders with flex and resizes with one divider drag | A window manager; a fixed grid |
| The default preset is [media / details over the timeline] \| [player, full height]; a stored preset id re-reads the preset's CURRENT tree on load | The timeline must never cut into the player; a preset can be improved after users stored it — only a custom tree is theirs | Migrating stored trees |
| A divider drag writes the live fractions straight to the cells' style and commits ONE `studio.setSplit` on release; a grip drag onto another pane dispatches ONE `studio.swapPanes` | A React render per pointer move re-rendered the filmstrips and the preview sixty times a second | Dispatching per pointer move |
| The layout is a per-user preference in localStorage, never in a project or `broll-studio` | It is a workspace habit; a project must look the same on any layout | A project setting |
| The dock renderer takes the pane BODIES from its caller (StudioView) | The dock knows nothing about the pool / preview / timeline — a future pane is one more body | Panes importing their own contents |
| The preview composites with CONTAIN (black bars), never cover; the canvas is fitted by measurement | The whole picture must be visible whatever the pane's shape; CSS tricks still let the box crop | Cover with a pan control; CSS aspect-ratio |
| The timeline's lanes are at least the pane's width and the track stack is centred by a measured pad | Tracks are added above and below — the middle is where the main track belongs; the headers must align with the lanes | CSS-only centring |
| Sequence tabs sit at the top of the Timeline pane, + in the toolbar, Export / Layout as toolbar icons, the transport in the player's bar; there is no top bar | CapCut's arrangement — the tabs row between Media and the timeline, auto-named timelines, fewer buttons on the toolbar | A top bar |
| Media → timeline and pane → pane drags are POINTER drags with a ghost (`pointerDrag.ts`), never HTML5 drag events | Tauri's `dragDropEnabled` swallows every HTML5 drag event inside WebView2 on Windows; one command per gesture | HTML5 drag-and-drop; turning `dragDropEnabled` off (loses real file paths) |
| A Media drop creates a NEW track at the pointer (`studio.dropClips`) instead of adding to the lane under it | A drop on a timeline makes a new line there; the pointer's time is the clip's start; as audio the video's sound goes on | Adding to the hovered lane |
| The playhead's proximity glow is a CSS variable written by the lanes' pointermove, not React state | Sixty writes a second must not render the timeline | A hover state in the store |
| The Media pane copies CapCut's strip and sidebars by NAME, with placeholders for what is not built | The layout is final; the content comes later; an editor from CapCut finds everything where they expect it | Hiding tabs until built |
| `MediaMeta` carries `tags` / `categories` from the card; ONE command `studio.setMediaView` for every control of the pane | The Studio's search must find cards by tag without reaching into the canvas store; I18 with a small roster | A Studio → canvas import; six commands |

### Playback and performance

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE playback driver: the `Preview` whose `active` prop is true and that claimed the module token ticks the transport; every other mounted `Preview` is a still; the playing video is the clock; the next two seconds' clips are pre-made and parked on their first frame | Two players fought over the one audio graph; a clip cut into many pieces stalled at each boundary; seeking to the wall clock every frame jerked | A transport per document; wall-clock seeks |
| Nothing subscribes React to `transport.playheadSec` per frame; the playhead line, the lit caption, the follow-scroll and the readout are written from `useTimeline.subscribe` | Sixty React renders a second of the whole timeline is 2 fps | A rAF-driven React state |
| The preview may hold TWO decoders during a transition (the I17 amendment) | A crossfade needs both frames; the accounting stays honest | Drawing transitions from posters |
| `setActive` stops playback and keeps `playheads[docId]` | One transport; each document remembers its playhead | A playhead per component |
| The preview's backing store is the on-screen size; the export renders the document's size | A 1080×1920 backing store for a 300 px preview wastes the GPU | One size for both |
| Waveform peaks are decoded once per media and cached | A waveform must not re-decode on every render | Decoding per clip |

### Compound clips, canvas sequences and the export

| Decision | Why | What we rejected |
| --- | --- | --- |
| A compound clip is a clip of kind `compound` holding `compound.tracks`; `resolveAt` recurses at the compound's source second; its ops reuse the flat ones | One clip that behaves like every other clip — CapCut's semantics — without a second document type | A separate nested-sequence document; expanding on the fly |
| The Studio's own timelines ARE the main timeline; the canvas generates; a sequence card is a fast on-the-spot edit; canvas sequences reach the main timeline as linked compounds (Media › Subprojects) | The product vision: the Studio is the editor, the canvas the brain | A Studio that is only tabs of opened cards |
| A compound clip opens IN ISOLATION as a TRANSIENT `TimelineDoc` tagged `sub { docId, clipId }` — the clip's nested tracks copied, the parent's frame; never persisted; every change written back into the clip by a background patch; the tab sits right after its timeline's; orphans close themselves | The data must live in ONE place (the clip), so a reload or a crash loses nothing but the open tab | A persisted sub-sequence the clip references (two sources of truth); editing the nested tracks in place (no isolation) |
| The FIRST edit inside an opened compound CUTS its link to the canvas sequence; opening and closing unchanged keeps it; a linked refresh skips a clip that is open | Once the clips inside are edited, the compound and the canvas sequence become two different things; a refresh under the user's hands would throw their edit away | Detaching on open; a merge of both sides |
| The strip under the canvas is the Studio's (`CanvasTimelinePanel`, slot `canvas-bottom`) and shows an ordinary TimelineDoc tagged `origin { canvasId, nodeId? }` | Each video's timeline takes more tracks and drops and becomes a compound in the Studio — that IS the Studio's document; two engines would drift | A second, card-only timeline plugin |
| A viewed clip's sequence is TRANSIENT (`origin.preview`): never persisted, dropped when the next clip is viewed; `cleanupStaleCardSequences` sweeps persisted junk on canvas open | Viewing twenty cards must not leave twenty junk sequences | Persisting and hiding them |
| A card's sequence is a COPY taken when it first opens (trim / speed carried; "Rebuild from the card" takes it again); a card's own sequence writes the card's trim when its clip's edges move | Two sources of truth are honest only when the copy moment is visible; In / Out live on the timeline | Live mirroring card ↔ clip |
| `useTimeline.activeId` is "the document being edited now": the strip sets it while it shows, the Studio tab takes its `lastStudioSeq` back | One transport, one selection, every `studio.*` default — no second store | A parallel canvas transport |
| Canvas sequences ride pool id lists as `seq:<id>` and land as COMPOUND clips (`compoundInputOf`, fresh nested ids) | The Media pane's drag and `studio.addClips` keep one shape | A separate add-sequence command |
| A card dropped on the strip is a DOM CustomEvent (`bcv:card-drop`) from the canvas's drag handler (`flowHandlers.ts`); the card stays where it was | Core must not import the plugin's drop sink | Core importing `poolDrag` |
| The words for the captions lane are duck-typed (`data.words` + `sourceNodeId`) | The strip never names the python-models plugin | Importing python-models |
| The strip has no player — the Inspector plays | The Inspector IS the video player; a corner player caused a size oscillation | Two players |
| A compound made from a canvas sequence is LINKED (`Clip.linkedSequenceId` + `linkedAt`); a store subscription refreshes its nested tracks without a history step; cycles and self-links are skipped | Changes on the Studio side show on the canvas and back | Live resolution through other documents; a copy that never updates |
| Closing a Studio tab of a canvas sequence keeps the document ("Close this tab", not Delete) | Closing must not delete the sequence card's timeline | Deleting on close |
| The video export records the preview's compositor in REAL TIME with MediaRecorder; the audio export is an offline WebAudio mix to WAV | No ffmpeg on the machine and none bundled; sharing `drawActive` keeps preview = export | WebCodecs + a hand-written muxer; PyAV in the Python worker |
| `studio.export` is UI-only | Writing files needs a path the user picks | An agent-visible export to a fixed folder |
| `broll-studio` is on the app's database list; `project.delete` cascades its sequences | A core plugin's database belongs in the one list; orphan rows after a confirmed deletion are a leak | Skipping the cascade |

## Honest limits

- The export is real time for video (the browser's MediaRecorder; MP4 only where the WebView writes it, else WebM) and offline for audio — no ffmpeg; no curve speed; the Media pane's catalogues (effects, filters, stickers, transitions, templates, AI avatar) are placeholders.
- Playback accuracy follows the browser's decoders: a seek corrects real drift only; very high rates (8×) skip frames.
- `studio.freezeFrame` captures from the decoder, so it needs the app UI (headless callers get NOT_AVAILABLE).
- The pool is the OPEN canvas (the kernel feed's scope), not the whole project; generated clip lengths are the REQUESTED ones until probed.

