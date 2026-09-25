# 11. The Studio: the main timeline, sequences on the canvas, compound clips and playback

## Purpose

The Studio tab is the app's video editor, and its timeline is **the** main timeline: a CapCut-style editor where the user places clips on tracks, cuts them, trims them, moves them, speeds them up, layers one over another, grades their colour, animates them with keyframes, and exports the result. The goal is a B-roll assembly editor that a person drives with CapCut's keys and mouse gestures, and that an *agent* (a program talking to the app through the command bus) drives with the very same operations, because every one of them is a `studio.*` command with a schema.

The canvas is the thinking and generating brain, not the editor. While clips are still generating there, the user makes quick on-the-spot edits without leaving it: a **sequence card** (a multi-track timeline that lives on the canvas among the videos it is made of) lets them lay one clip over another as B-roll right where the clips are; the **strip under the canvas** shows the selected clip's own timeline (its picture and its waveform) so In, Out and speed are set right there. Those canvas sequences reach the Studio's Media pane as **subprojects** (compound clips) that drop onto the main timeline as one clip. Moving, trimming or speeding that compound keeps it the same sequence as on the canvas. Opening the compound in isolation and editing the clips inside makes it its own composition: it stops following the canvas sequence, and the user returns to the main timeline afterwards.

How we achieve it: ONE document model (`TimelineDoc`) in ONE database (`broll-studio`) describes every timeline, whether it is a Studio timeline, a sequence card's document, a clip's transient preview or an opened compound. Every edit is a *pure function* over that document (`ops.ts`), applied by one store function (`applyEdit`) that keeps ONE undo step per command and persists the result. ONE compositor (`draw.ts`) paints a frame for the preview and for the export, so the preview *is* the export by construction. ONE transport (playhead, playing, rate) serves the whole app and exactly ONE mounted player drives it. Two plugins own all of this: `studio` (the reference plugin — the tab, the strip under the canvas, 79 commands, 57 keys) and `sequence-node` (the card on the canvas, 5 commands), which imports the Studio's stores on purpose so there is one timeline engine, never two.

## Words you need

| Term | Meaning |
| --- | --- |
| timeline | a strip of time; the thing the Studio edits. In the code a *timeline* and a *sequence* are the same document (`TimelineDoc`). |
| track | one row of the timeline. Top to bottom: overlay video / text tracks, the ONE main video track, audio tracks. |
| main track | the one video track marked `main`; while the *magnet* is on it is gapless — its clips are laid out one after another from 0. |
| clip | one piece of media placed on a track at `startSec`, playing its source from `inSec` to `outSec` at `speed`. Kinds: video, image, audio, text, compound. |
| source range | the seconds of the media file a clip plays (`inSec`…`outSec`); its length on the timeline is `(outSec − inSec) / speed`. |
| playhead | the moment the player shows; the vertical line on the ruler. |
| transport | the playback state: `playing`, `rate` (1 forward, −1 backwards, 2 / 4 fast, 0 stopped), `playheadSec`, `hoverSec`, `loop`. One for the whole app. |
| magnet | the setting that keeps the main track gapless (`settings.magnet`): delete a clip and the rest slide left. |
| snapping | a dragged edge pulls to other clips' edges, markers and the playhead (`settings.snapping`). |
| linkage | a video clip and the audio detached from it move together while it is on (`settings.linkage`). |
| preview axis | hovering the timeline shows that frame in the player instead of the playhead's (`settings.previewAxis`). |
| ripple | a delete that closes the gap it leaves on any track (the magnet does it on the main track by itself). |
| In / Out | a playback and export range on the ruler (`doc.inSec` / `doc.outSec`). |
| marker | a coloured, optionally labelled flag on the ruler. |
| keyframe | a stored value of opacity, position, scale, rotation or volume at one moment inside a clip; the player interpolates between keyframes. |
| transition | a clip's incoming fade (`transitionIn`: crossfade or from black) over a length in seconds. |
| grade | a clip's colour correction (`Clip.adjust`, the same schema the canvas's Adjust panel edits), baked into a LUT by the compositor. |
| compound clip | ONE clip of kind `compound` that holds a nested timeline (`compound.tracks`); it moves, trims, splits and duplicates as one. |
| sequence card | a node on the canvas (`seq.sequence`) whose `data.sequenceId` names a Studio document; the card *is* a timeline on the canvas. |
| canvas sequence | any document tagged `origin { canvasId, nodeId?, preview? }`: a sequence card's document, a free timeline made under the canvas, or a viewed clip's transient preview. |
| subproject | a canvas sequence as the Studio's Media pane lists it — an entry that drops onto a timeline as a compound clip. |
| linked compound | a compound made from a canvas sequence; `Clip.linkedSequenceId` names the sequence and the nested tracks refresh when that sequence changes. |
| opened compound (sub-composition) | a compound clip opened in isolation as its own transient document tagged `sub { docId, clipId }`; its edits write back into the clip. |
| transient document | a document that lives in memory only and is never written to the database: a viewed clip's preview (`origin.preview`) and an opened compound (`sub`). |
| op | a pure editing function `(doc, …) => newDoc` in `ops.ts`; it never mutates its input. |
| `applyEdit` | the one store function that applies an op, pushes the previous document on the past stack, stamps `updatedAt`, stores and persists. |
| history provider | a surface that keeps its own past / future and says which tab it owns; Ctrl+Z asks the provider of the focused tab. |
| pool | the ready media of the OPEN canvas as the kernel serves it (`ctx.media.pool()`): videos, images and audio cards, as entries carrying a handle, never bytes. |
| handle | a small record that says where media bytes live (a blob key or a file path); clips carry handles, never bytes. |
| decoder slot | the accounting every mounted `<video>` reports (`acquireVideoSlot`); the media-plane rule that keeps decoders countable. |
| driver | the ONE mounted player that ticks the transport and plays media elements; every other mounted player is a still. |
| look-ahead | the player makes the elements of the clips that start within the next two seconds and parks them on their first frame. |
| compositor | the code that paints one frame of the timeline into a 2D canvas (`drawActive` in `draw.ts`). |
| grade renderer lease | the app's ONE WebGL renderer is claimed (`claim` / `release`) by whoever draws graded pictures; the preview and the export lease it in turn. |
| dock, pane, split, preset | the Studio tab's layout: four panes (Media, Details, Player, Timeline) in a tree of splits; a preset is a named tree. |
| pointer drag | the app's own drag: pointer capture, a 5 px threshold, a ghost label, a hit-test on release — never HTML5 drag events. |
| drop sink | the object the timeline registers so a pointer drag can ask "is the pointer over the lanes, and where would the drop land?" |
| `ClipInput` | what a clip is built from (`buildClip`): a kind, a name, a handle, ranges, speed, or nested tracks for a compound. |
| read model | what `studio.getTimeline` answers (`TimelineView`): ids, times and names, never handles. |
| `seq:<id>` | how a canvas sequence rides a list of pool ids: `studio.addClips { nodeIds: ["seq:…"] }` lands it as a compound clip. |
| `activeId` | the document being edited: the one the Studio tab shows, or the one the strip under the canvas shows while it is open. Every `studio.*` command defaults to it. |

## How it works

### The shape of the whole

```text
              CANVAS (the generating brain)                         STUDIO (the main editor)
  ┌──────────────────────────────────────────┐        ┌───────────────────────────────────────────────┐
  │ video cards, generators, a SEQUENCE CARD │        │  Media │ Details │            Player          │
  │   (seq.sequence, data.sequenceId ──────────────┐  │  pool  │ clip    │   Preview.tsx (compositor) │
  │                                          │     │  │  sub-  │ props   │                            │
  │ ─ the strip under the canvas (Ctrl+R) ─  │     │  │  proj. │         │                            │
  │   CanvasTimelinePanel: the selected      │     │  ├────────┴─────────┤                            │
  │   card's own timeline OR the sequence    │     │  │ tabs: Timeline 01 │ Sequence 01 │ ▣ Compound  │
  │   card's document; the Inspector plays   │     │  │ TimelineEditor.tsx (ruler, lanes, clips)     │
  └──────────────────────────────────────────┘     │  └───────────────────────────────────────────────┘
                                                   │
             every document is ONE TimelineDoc ────┘  in useTimeline.docs, persisted in broll-studio
             (origin = made on a canvas; sub = an opened compound; neither preview nor sub is persisted)

   a gesture / a key / an agent ─▶ dispatch("studio.*") ─▶ applyEdit(docId, op) ─▶ ops.ts (pure)
        ─▶ history.past.push(before) ─▶ useTimeline.docs replaced ─▶ persist() ─▶ subscribers:
              armLinkedCompoundSync (compounds follow their canvas sequence)
              armSubCompositionSync (opened compounds write back into their clip)
              Preview (repaints at the playhead) · TimelineEditor (re-renders the lanes)
```

### The document

[timeline/model.ts](../../src/plugins/studio/timeline/model.ts) is the schema and the pure derived helpers; no React, no store, no DOM. A `TimelineDoc` has an `id`, a `projectId`, a `name`, `fps` (default 30), `width × height` (default 1080 × 1920 — the app's 9:16 B-roll format), `tracks` (top to bottom: overlays, the main track, audio), `markers`, `settings { magnet, snapping, linkage, previewAxis }` (defaults: on, on, on, off), optional `inSec` / `outSec`, and two optional tags: `origin { canvasId, nodeId?, preview? }` for a canvas sequence and `sub { docId, clipId }` for an opened compound. `schemaVersion` is `TIMELINE_SCHEMA_VERSION` (2).

A `Track` has a `kind` (video, audio, text), a `name`, the `main` flag on exactly one video track, `muted`, `hidden`, `locked`, an optional `height` in px (24–240, the user's resized lane) and its `clips`. A `Clip` carries: `kind`; `name`; `handle` (video / image / audio; a text clip has none, a compound has nested tracks instead); `nodeId` (the source card, for "reveal"); `posterKey`; `sourceDurationSec` and `requested` (a generated clip's length is the REQUESTED one until probed); `startSec`, `inSec`, `outSec`, `speed` (0.1–100); `volume` (0–2), `muted`, `opacity`, `transform { x, y, scale, rotation, flipH, flipV }` (x / y are fractions of the frame), optional `crop`, optional `text` (content, size, colour, align, x / y, bold, background), `enabled` (a disabled clip stays but neither plays nor exports), `groupId`, `linkId`, `keyframes[]` (`atSec` = seconds into the clip, `props` = the animatable values), optional `transitionIn`, optional `compound { tracks }`, optional `adjust` (the grade), and for a linked compound `linkedSequenceId` + `linkedAt`. The minimum clip is `MIN_CLIP_SEC` (0.05 s); an image or text clip has no source time: `inSec` stays 0 and `outSec` IS its length (3 s by default).

Two helpers matter everywhere. `resolveAt(doc, sec)` answers *what plays at second `sec`*: one active clip per visible, enabled track, bottom (audio) first, top overlay last, each with its source second, its interpolated properties (`propsAt`, linear between keyframes) and its transition progress; a **compound clip contributes its nested timeline's actives at the compound's source second**, with the compound's opacity and transition multiplied into theirs and a muted compound muting them. `allClipsDeep(doc)` lists every clip at every depth (the player keeps one media element per clip id, nested ones included). `cutPoints` (every edge, marker and In / Out), `snapTo`, `round` (times are milliseconds, so floating drift never enters the document) and `docDuration` complete the set. `timelineView(doc)` is the read model, and `TimelineViewSchema` is the zod promise `studio.getTimeline` makes: no handles, no keys — ids, times, names, `compoundClips` counts, `linkedSequenceId`, `origin`, `sub`.

### The pure operations

[timeline/ops.ts](../../src/plugins/studio/timeline/ops.ts) holds every way a document changes, as pure functions that return a NEW document (unchanged tracks and clips are shared by reference — cheap and safe because nothing mutates). The main track under the magnet is laid out again after every change (`layoutMain`: contiguous from 0, in order of start, accumulating on rounded starts so each end equals the next start exactly). Every other track is free placement where clips may never overlap: a placement that would collide is an `OVERLAP` error, except the "drop something new" ops (`addClip`, `pasteClips`, `duplicateClips`, `detachAudio`), which slide to the nearest free slot at or after the requested time (`freeSlotAfter`). A locked track refuses every edit with `LOCKED`. *Companions* — clips sharing a `groupId` (always) or a `linkId` (while linkage is on) — move together, each on its own track, and the whole move fails if any of them cannot go.

| Op | What it does |
| --- | --- |
| `createDoc` | a timeline with "Main" (the main video track) and "Audio 1"; validates fps 1–120, sizes 16–8192, the name |
| `migrateV1` | a v1 sequence record (a flat clip list) becomes a timeline with one main track laid out contiguously; odd ranges are sanitised, never dropped |
| `buildClip` / `addClip` | a clip with every default filled and its ranges validated; placed on a track at a time (main + magnet: by position — CapCut's drop rule, past a neighbour's midpoint swaps them — then relaid; elsewhere the free slot) |
| `addTrack` / `addTrackWithClips` / `ensureTrack` / `removeTrack` / `setTrackProps` / `moveTrack` | video / text tracks live above the main track, audio below, and reordering keeps it so; the main track cannot be removed or moved; a Media drop is `addTrackWithClips` (a NEW track at the index, the clips from `atSec` one after another; a video dropped as audio becomes an audio clip of the same media) |
| `moveClip` | to a time and optionally another track (`kindFits`: an audio clip may sit on a video track — black picture, sound plays; a video never on an audio track); an overlap on an overlay track bubbles UP to the nearest track above with room, else a NEW track right above (`trackWithRoom`); companions follow the ACTUAL delta after the main track's relayout |
| `trimClip` | an In change keeps the clip's end (the start slides) except on the magnet main track, an Out change keeps the start; clamps to the source and the minimum; keyframes outside the new range drop, the rest re-base |
| `splitAt` / `deleteSide` | cut every clip that contains the second strictly inside (the head keeps the id, name and transition; the tail is new; keyframes are divided); Q / W delete the left or right part |
| `removeClips` | main + magnet closes the gap by layout; `ripple` shifts later clips left by the removed length on any other track |
| `duplicateClips` / `copyClips` / `pasteClips` | copies right after the original; the clipboard keeps starts relative to the earliest copied clip; a paste goes to the original track when it still exists, else the given one, else a track it makes |
| `setClipProps` | name, speed (re-lays the main track or must still fit; keyframes scale so they stay on their source frame), volume, muted, opacity, enabled, transform, crop, text, transition, and `adjust` (a deep-partial grade; identity or `null` clears it; audio refuses) |
| `addMarker` / `setMarker` / `removeMarker` | colours cycle through `MARKER_COLORS`; markers stay sorted |
| `groupClips` / `ungroupClips` / `linkClips` / `unlinkClips` | tag two or more clips with a shared id |
| `detachAudio` | the video's sound becomes its own audio clip (same media, range, speed, volume, start, the volume keyframes) on the first audio track; the video is muted and the two are linked |
| `addKeyframe` / `setKeyframe` / `removeKeyframe` | a keyframe within half a frame of an existing one merges into it |
| `freezeFrame` | the video is cut at the second and an image clip of the captured frame goes between the halves (or before / after at the edges) |
| `makeCompound` / `explodeCompound` | the selected clips become one compound on the topmost involved video track, their tracks nested by id and name with relative starts; explode puts them back on their original tracks when those exist, else on new ones — the compound's own trim and speed are NOT pushed into them |
| `setSettings` / `setInOut` / `setDocProps` | the four toggles (magnet on → relayout), the ruler range, name / fps / frame |

Errors are `TimelineOpError { NOT_FOUND | BAD_PARAMS | OVERLAP | LOCKED }`; the store maps `OVERLAP` and `LOCKED` to the kernel's `REJECTED` with a hint. [tests/timeline.ops.test.ts](../../tests/timeline.ops.test.ts) pins every op headless with deep-frozen inputs, including a purity test: no op mutates its input, every op returns a new document, `updatedAt` is left to the store.

### The store, history and persistence

[timeline/store.ts](../../src/plugins/studio/timeline/store.ts) is the zustand store `useTimeline`: `docs` (the open project's documents), `activeId`, `selection`, `clipboard`, `transport`, `playheads` (where each document's playhead was when another became active), `view { pxPerSec, scrollSec, viewportPx, tool }` and `rev` (bumped on every committed step). `applyEdit(docId, op)` is the doorway for every edit: it runs the op on the current document, and when the result differs it stamps `updatedAt`, pushes the previous document on that document's past stack (`HISTORY_LIMIT` 50; the future is cleared), replaces it in `docs`, persists it, and prunes a selection that names clips that left. Documents are immutable objects, so history holds references, never clones. `undoTimeline` / `redoTimeline` pop the stacks and persist.

Ctrl+Z reaches this through the **undo-provider registry** ([kernel/registry/history.ts](../../src/kernel/registry/history.ts)): `armTimelineHistory()` registers a provider `{ id: "studio", views: ["studio"], canUndo, canRedo, undo, redo }` over the active document, and the core commands `history.undo` / `history.redo` ([commands/defs/history.ts](../../src/commands/defs/history.ts)) ask the provider of the focused tab. The canvas is a provider like any other, so the keymap, the toolbar's undo buttons and the agent's undo tool all dispatch `history.*` and never `canvas.undo` directly ([tests/undoProviders.test.ts](../../tests/undoProviders.test.ts)).

Persistence is the IndexedDB `broll-studio` ([db.ts](../../src/plugins/studio/db.ts)), one object store `sequences`, opened at version 2 and registered with the kernel's database list so a factory reset closes and deletes it. `persist()` **skips** a document tagged `origin.preview` or `sub`: a viewed clip's preview and an opened compound live in memory only. `loadTimelines()` reads every record, migrates a v1 record once (`migrateV1`, written back), keeps the active project's documents oldest first; `initTimelines()` memoizes that load and retries on failure. `insertDoc` persists and activates; `deleteDoc` removes the record (never for a transient), the history and the write-back bookkeeping; `deleteTimelinesForProject` is the `project.delete` cascade; `dropTransientDocs(keepId?)` forgets every preview document but one.

The transport helpers are pure over the store: `setActive(id)` remembers the outgoing document's playhead, **stops playback** (the old document's player is a still from here on), clears the selection and restores the new document's playhead; `seekTo(sec, docId?)` clamps into the document's length; `tickTransport(dt)` advances the playhead by wall-clock seconds at the rate and stops (or loops) at the In / Out range or the ends; `clipUnderPlayhead` finds the clip on the main track first. Two subscriptions arm background work: `armLinkedCompoundSync` (compounds follow their canvas sequence) and `armSubCompositionSync` (opened compounds write back into their clip) — both described below.

### The commands

Every button, key and drag of the Studio ends in ONE command, so an agent cuts a video the way a person does. The 79 `studio.*` commands are the 61 timeline commands ([timeline/commands.ts](../../src/plugins/studio/timeline/commands.ts), names in [commandNames.ts](../../src/plugins/studio/timeline/commandNames.ts)), the 14 sequence / canvas / pane / export commands ([commands.ts](../../src/plugins/studio/commands.ts)) and the 4 layout commands ([layout/commands.ts](../../src/plugins/studio/layout/commands.ts)); the manifest declares them all and a test compares the two lists. Editing commands are `undo: "internal"` (the store snapshots once per command); transport, selection and view commands are `undo: "none"`. `sequenceId` defaults to the active document; clip ids default to the selection; times default to the playhead. Every handler awaits `initTimelines()` first, so an agent's first call never sees an empty store. [docs/handbook/command-catalog.md](../../docs/handbook/command-catalog.md) lists each with its keys.

| Family | Commands | What they do |
| --- | --- | --- |
| Read | `getTimeline`, `getTransport`, `listSequences` | the whole document as the read model; the playhead, rate, selection, what is under the playhead, the tool and zoom; every timeline of the project with its main track |
| Open / manage a timeline | `openSequence`, `createSequence`, `renameSequence`, `duplicateSequence`, `deleteSequence` (UI-only), `setTimelineProps` | make one active (a closed canvas tab comes back); a named timeline from pool ids; a copy with fresh ids; name / fps / frame size |
| The main-track vocabulary | `addToSequence`, `moveClip`, `removeClip` | append pool cards to the main track; reorder by index; remove by index — the older sequence words, so saved recipes replay (a *sequence* is the main track) |
| Clips in | `addClips`, `dropClips`, `addTextClip`, `freezeFrame` | pool ids (or `seq:<id>`) onto a track at a time; a Media drop = a NEW track at an index with the clips from `atSec`; a title on a text track; a still of the frame captured from the decoder and filed through `ctx.storageBlobs("studio:")` |
| Cutting | `splitClips`, `deleteLeft`, `deleteRight`, `removeClips`, `cutClips` | at a time: the named clips, else the selection, else every clip under it (`all` = every track); `ripple` closes the gap; cut = copy + remove |
| Move, trim, properties | `moveClipTo`, `trimClip`, `setClip`, `setClips`, `setClipsEnabled`, `toggleMute`, `rotateClips`, `flipClips` | a time and optionally a track or a `newTrack { kind, index }`; the source In / Out; one clip's patch; one patch onto many clips in ONE undo step (a field a clip cannot take is skipped) |
| Copy / paste | `duplicateClips`, `copyClips`, `pasteClips`, `copyClipProps`, `pasteClipProps` | clips through the Studio clipboard; properties (speed, volume, opacity, transform, transition, grade) through the properties clipboard — a paste is `setClips` underneath |
| Tracks | `addTrack`, `removeTrack`, `setTrack`, `moveTrack` | a video / text track above the main track or an audio track below, at an index; the main track cannot go; name / muted / hidden / locked / height; reorder within the zone |
| Markers | `addMarker`, `setMarker`, `removeMarker` | at a time (the playhead when omitted), `nextColor` for the next colour; move / recolour / label |
| Groups, links, sound | `groupClips`, `ungroupClips`, `linkClips`, `unlinkClips`, `detachAudio` | clips that move together always; a video and its audio that move together while linkage is on; the sound onto its own linked audio clip |
| Keyframes | `addKeyframe`, `keyframeHere`, `setKeyframe`, `removeKeyframe` | values at a second into the clip; the clip's current values at the playhead |
| Compounds | `makeCompound`, `explodeCompound`, `openCompound`, `closeCompound` | fold the selection into one clip; put the clips back; open the clip as its own composition (a tab of its own); back to the timeline it sits on |
| Settings and range | `setSettings`, `setInOut`, `setInOutAtPlayhead` | magnet / snapping / linkage / preview axis; the ruler range (`null` clears); I / O at the playhead |
| Transport | `seek`, `playPreview`, `pausePreview`, `togglePlay`, `shuttle` | to a second, by frames, or to start / end / the previous or next cut point / marker / In / Out; play at a rate (`fromIn`, `loop`); J / K / L doubling the rate each press up to ±8 |
| Selection, tool, view | `select` (set / add / toggle), `selectAll`, `selectSide`, `deselect`, `setTool` (select / split), `zoom` (pxPerSec, a factor, or fit), `zoomFit` | what the toolbar and the keys do |
| The strip under the canvas | `toggleCanvasTimeline`, `openCanvasSequence`, `createCanvasSequence` | Ctrl+R; a video card's own sequence (`nodeId`, `rebuild`) or a canvas sequence by id; a free timeline named "Timeline NN" |
| The Media pane | `setMediaView` | the tab, the tab's sidebar item, the search, the sort and its direction, grid or list — one patch-shaped command for every control |
| Layout | `getLayout`, `setLayout`, `setSplit`, `swapPanes` | the tree and the presets; a preset; the fractions of one split; two panes trade places |
| Export and "watch it big" | `export` (UI-only), `play` (UI-only) | the timeline (inside In / Out) or the selection as MP4 / WebM / WAV through a save dialog; the main track through the fullscreen player as one cancellable run |

`deleteSequence`, `play` and `export` refuse any dispatch whose `source` is not `"ui"`: an agent may list and curate, but deleting user data, seizing the screen and writing a file where the user picks stay human. Results of the main-track commands carry clip FACTS (ids, names, lengths, the `requested` marker), never handles — an asset's handle may name a disk path.

### The keys

[timeline/keys.ts](../../src/plugins/studio/timeline/keys.ts) is CapCut's keymap as a table of 57 entries, each `{ id: "studio.key.…", label, def, run }` where `run` turns the current selection and settings into ONE command. The plugin registers them through `ctx.keys.register` ([kernel/registry/keyActions.ts](../../src/kernel/registry/keyActions.ts)), so every one is rebindable in Settings → Shortcuts and leaves with the plugin on deactivate. `TimelineEditor` installs one capture-phase `keydown` listener that runs only while its own tab shows (the Studio tab for the Studio editor, the Canvas tab for the strip), never inside an editable field, the palette or the fullscreen viewer; it walks the table with `matchesKey`, and handles Escape (deselect) and Backspace (delete) itself. Space plays; J / K / L shuttle; arrows step frames (Shift = 10), ↑ / ↓ jump cut points, Home / End the ends; I / O set In / Out; Ctrl+B splits (Ctrl+Shift+B every track); Q / W delete left / right; Delete deletes and **Shift+Delete** ripple-deletes; Ctrl+C / X / V / D; Ctrl+Alt+C / V copy and paste properties; Ctrl+A / Alt+X / [ / ] select; Ctrl+G / Ctrl+Shift+G group; Alt+G / Alt+Shift+G compound; V activates; Ctrl+Shift+S detaches audio; Ctrl+L links; Ctrl+M mutes; Alt+F freezes; R rotates; Ctrl+Shift+F flips; Alt+K keyframes; A / B the tools; Ctrl+= / Ctrl+− / Shift+Z zoom; P / N / ` / S the four toggles; M / Alt+M / Shift+M / Alt+Shift+M markers; Ctrl+R the strip under the canvas. Ctrl+Z / Ctrl+Shift+Z are not in this table: they reach the timeline through `history.undo` / `history.redo`.

### The dock layout

The Studio tab is a **dock** of four panes — Media, Details, Player, Timeline — arranged by a layout tree ([layout/model.ts](../../src/plugins/studio/layout/model.ts)): a split (row or column, with the fraction each child takes) whose leaves are the panes. Four presets exist: `capcut` (the default — Media and Details over the Timeline on the left, the Player the whole height on the right, so the timeline never cuts into the player), `timeline`, `player` and `classic`. Every operation is pure: `validateLayout` (every pane exactly once), `normalizeSizes` (fractions sum to 1, none below 0.1, so a pane can never be dragged away), `setSplitSizes`, `dragDivider`, `swapPanes`, `panesOf`.

```text
capcut:  row [0.66 | 0.34]
          ├─ column [0.5 | 0.5]
          │    ├─ row [0.58 | 0.42]  ── media │ details
          │    └─ timeline
          └─ player
```

[layout/store.ts](../../src/plugins/studio/layout/store.ts) keeps the tree and the preset it came from (null once customised) in `localStorage` under `bcv:studio-layout` — a layout is a per-user preference like the dock width, never part of a project; a stored *preset id* re-reads the preset's CURRENT tree on load (presets improve; only a custom tree is the user's). [layout/DockLayout.tsx](../../src/plugins/studio/layout/DockLayout.tsx) renders splits as flex rows / columns with a divider between neighbours: a divider drag writes the live fractions straight to the cells' style (no React render per pointer move) and commits ONE `studio.setSplit` on release; a pane has no title, only a thin grip strip at the top — drag it onto another pane (a pointer drag with a ghost) and the two trade places through ONE `studio.swapPanes`. The dock takes the pane BODIES from its caller: [StudioView.tsx](../../src/plugins/studio/StudioView.tsx) maps `media` → `MediaPane`, `details` → `Properties`, `player` → `Preview` (active only while the Studio tab shows), `timeline` → the `SequenceTabs` row over the `TimelineEditor`. The Layout icon at the tail of the timeline's toolbar ([topActions.tsx](../../src/plugins/studio/topActions.tsx)) lists the presets and "Reset"; the Export icon sits next to it.

### The Media pane

[mediaPane/model.ts](../../src/plugins/studio/mediaPane/model.ts) copies CapCut's top strip by name — Media · Audio · Text · Stickers · Effects · Transitions · Captions · Filters · Adjustment · Templates · AI avatar — each tab with its OWN left sidebar. Three items are live: **Media › Import › Media** (the pool), **Media › Import › Subprojects** (the canvas sequences) and **Audio › Extracted** (the pool's audio entries alone); every other item renders an honest placeholder card so the layout is final while the content lands later. The pane's state (`MediaViewState`: tab, the chosen sidebar item per tab, query, sort, direction, grid / list) lives in `useStudio.mediaView` and every control dispatches ONE `studio.setMediaView`. `filterPool` makes every query word match the haystack (the name, the node type, `#tag`s, `@categor`ies, the length such as `12s`) and sorts by order added, name or length in either direction.

[mediaPane/MediaPane.tsx](../../src/plugins/studio/mediaPane/MediaPane.tsx) draws the pool as `PoolCard`s: a poster (an image without a poster shows itself; an audio entry shows its waveform on a dark stage), the length (`~` for a requested, unprobed length), a "Reveal on canvas" button (`view.revealNode`), tags and categories in the list layout. Click selects (Ctrl toggles, Shift ranges in pool order), double-click adds to the end of the main track (`studio.addClips`), and a pointer drag carries the whole selection when the dragged card is part of it, showing the card's picture in the ghost. `SequenceCard` is a subproject entry: the deck frame, the SEQUENCE ribbon (TIMELINE for a free one, CARD GONE when its card left the canvas), the ▣ badge with its clip count; drag it onto the timeline (a linked compound), double-click adds it to the main track, right-click opens it here or reveals its card. Sequence cards of the open canvas sit FIRST in the Media grid as well as under Subprojects. The pool itself is `useStudio.pool`: `refreshPool()` re-reads `ctx.media.pool()` on activation, on every `studio.poolChanged` (the kernel's event, throttled 100 ms per canvas by the canvas store) and on `canvas.opened`, pruning a selection that names ids that left; the Studio never emits that event.

### The timeline editor

[timeline/TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx) is CapCut's bottom half for ONE document, in two variants: `studio` (the Studio tab, with the Export and Layout icons) and `canvas` (the strip under the canvas, with the card's captions lane). The **toolbar** holds the + (a new timeline named "Timeline NN"), undo / redo (`history.*`), the select and split tools, split, delete, delete left / right, freeze frame, flip, rotate, marker, text clip, the four toggles, and the zoom slider (logarithmic, 4–800 px per second). When the document is an opened compound the toolbar starts with a Back arrow (`studio.closeCompound`) and a crumb "parent ▸ ▣ name". The **ruler** draws ticks from `tickStep` (a frame … five minutes by zoom), the In / Out band and the markers (click seeks, right-click renames or removes); a right-click on the ruler adds a marker or sets In / Out there. The **track headers** (148 px) rename in place on double-click, offer a hover + ("a track above / below this one" → `studio.addTrack` with an index), carry hide / mute / lock buttons (`studio.setTrack`), reorder by dragging the name onto another header (ONE `studio.moveTrack`) and resize by dragging the bottom edge (the header and its lane follow live; ONE `studio.setTrack { height }` on release). A wheel over the headers scrolls the tracks vertically.

The **lanes** box is measured with a ResizeObserver (the state lands on the next frame — a same-frame layout change from an observer raises Chromium's loop error) and is at least the pane's width; the track stack sits vertically in the middle, with room above for video / text tracks and below for audio, the same pad on the header column. Lane heights are 56 px for video and audio (the waveform is the point) and 34 px for text, or the user's. Each **clip box** (`ClipBox`) shows its picture (the poster, or the image itself for an image clip without one), its label (a text clip's content; a compound's "▣ name · n clips"), the speed, a 🔇 when muted, ⛓ when linked, ▣ when grouped, ⟲ when linked to a canvas sequence, its keyframes as marks, and two trim handles; a video or audio clip draws its waveform (`ClipWave`: the source window scaled to the clip, peaks decoded once per media through [media/waveform.ts](../../src/media/waveform.ts), mirrored bars never thinner than 2 px, a flat result as a dotted centre line). A pointer-down on a clip with the split tool cuts it there; with the select tool it selects (Shift adds, Ctrl toggles) and starts a **move**: the live offset stays in local state, snapping pulls the start or the end to `cutPoints` + the playhead within 8 px (Alt disables it, a snapline shows the hit), the lane under the pointer decides the track (`kindFits`), and while the clip hovers another lane a lower-opacity `MovePreview` shows it there. Dragged ABOVE every lane it lands on a **new video track on top** (a dashed ghost lane appears while dragging); an audio clip dragged BELOW every lane gets a new audio track at the bottom. Release dispatches ONE `studio.moveClipTo` (with `newTrack` when a ghost lane was hit). A **trim** drag keeps `dSec` locally and dispatches ONE `studio.trimClip` on release. A wheel scrolls time, Shift + wheel scrolls the tracks, Ctrl + wheel zooms about the cursor.

**Scrubbing** is one window-level gesture: the ruler or the playhead's grip starts it, the window follows the pointer wherever it goes (over the headers, past the lanes' edges, off the app), the lanes auto-scroll near their edges and keep scrolling while the pointer parks there, and nothing re-renders per move because the **playhead line is written from a store subscription**: `useTimeline.subscribe` sets the line's `left`, lights the spoken caption word (a binary search over the words), and follow-scrolls the lanes while playing. The editor never subscribes React to `transport.playheadSec`; handlers read the playhead at gesture time. The playhead's proximity glow is a CSS variable written on pointer move. The **captions lane** (the `canvas` variant) draws the card's words as buttons above the tracks; a click seeks to the word.

A **Media drag** asks the editor's drop sink ([timeline/poolDrag.ts](../../src/plugins/studio/timeline/poolDrag.ts), registered only by the VISIBLE editor — two editors may be mounted, the strip stays mounted under other tabs) where the pointer is: over a lane, the new track goes there (a video track above the hovered video lane, an audio track at the hovered audio lane); above every lane, a video track on top; below every lane, an audio track at the bottom. The snapline shows the landing time, a dashed line the insertion, and a dashed preview of the clip its length. The drop is ONE `studio.dropClips { nodeIds, kind, index, atSec }`; an all-audio drop always makes an audio track. The **clip context menu** offers split here, delete left / right of here, duplicate, copy, cut, freeze frame and detach audio (video), mute, activate, rotate, flip, a keyframe here, group / link (with a multi-selection), ungroup, open the compound / open the linked sequence / ungroup the compound (a compound), create a compound clip, delete, and delete-and-close-the-gap. A double-click on a compound clip opens it in isolation (from the strip: in the Studio). [pointerDrag.ts](../../src/plugins/studio/pointerDrag.ts) is the one drag primitive: pointer capture, a 5 px threshold, a ghost with an optional picture, `onMove` / `onDrop` / `onEnd` / `onClick`, and the browser's trailing click swallowed once after a real drag.

### The properties pane, copy / paste and the grade

[timeline/Properties.tsx](../../src/plugins/studio/timeline/Properties.tsx) is CapCut's top-right panel for the ONE selected clip (a multi-selection shows a hint to group or compound). Its rows are `Live` sliders: the live value stays local while the slider moves and ONE `studio.setClip` commits on release; the name and a text clip's content commit through `useDraft` on blur. Speed (log scale, snap points at 0.5 / 1 / 2 / 4, the slider reaches 8× though the schema allows 100×), volume and mute (not for images and text), opacity, transform (X / Y in pixels of the frame — the document stores fractions — scale in %, rotation, flip and rotate buttons, reset), the incoming transition (none / crossfade / from black and its length), the clip's grade ([timeline/ClipAdjust.tsx](../../src/plugins/studio/timeline/ClipAdjust.tsx): Color · Lightness · Effects from the schema's `PARAMS` and the HSL ranges from `HSL_PARAMS` — a range typed in this file would be a bug; every commit a `studio.setClip { adjust }` patch), the keyframe chips (click seeks, right-click removes), and the timeline's facts: the frame size and rate with a ✎ that opens the sequence-settings popup ([timeline/SequenceSettingsDialog.tsx](../../src/plugins/studio/timeline/SequenceSettingsDialog.tsx): seven presets from vertical 9:16 to 4K, or custom, and the rate; Save = ONE `studio.setTimelineProps`).

Right-click any slider (or press the ⋯ button): *Copy speed* / *Copy transform › X* / *Copy grade › temp* … (copies add up; the badge on ⋯ counts them), *Copy every property of this clip*, *Paste → this clip*, *Paste → the N selected clips*, *Forget*. [timeline/propClipboard.ts](../../src/plugins/studio/timeline/propClipboard.ts) keeps the copies as PATCHES in session memory (a zustand mirror for the menus); `mergePatches` deep-merges them in copy order into one patch (a later copy of the same field wins; grades merge over `defaultAdjust()`; a cleared grade stays cleared), `allPropsOf(clip)` lists what a kind has, and `applicablePatch` drops what a kind cannot take (a speed never lands on an image or text, a picture property never on audio). A paste is ONE `studio.setClips` — one undo step however many clips.

### The player

[timeline/Preview.tsx](../../src/plugins/studio/timeline/Preview.tsx) is the compositor's window: one `<canvas>` fitted to the largest box of the document's ratio inside its frame (measured, so the pane's shape never crops it; the whole frame always shows, black bars where the ratios differ), a bar with ⏮ ▶ ⏭, the time readout, the rate while shuttling, the "preview axis" badge and a line naming what is under the playhead. The **backing store is the on-screen size** (device pixels, at most 2×, never more than the document) — compositing 1080 × 1920 to show 300 × 530 cost every frame for nothing; the export keeps the document's full size. React re-renders this component at most four times a second (a quarter-second playhead selector for the "what is under it" line); the time readout is written by hand from a store subscription every frame.

```text
   THE PLAYBACK MODEL
   1. ONE DRIVER      transport = one object for the app; the Preview whose `active` prop is true
                      and that claimed the module token `driver` first ticks it and plays elements.
                      The Studio's player is active on the Studio tab, a sequence card's player
                      (in the Inspector) on the canvas — never both. Every other mounted Preview is
                      a STILL: it pauses and mutes its elements, never ticks, repaints on a seek.
   2. THE VIDEO IS    while a video plays, the playhead is read back from its currentTime
      THE CLOCK       (tl = clip.start + (currentTime − sourceSec) / speed); the wall clock
                      (tickTransport) runs only across gaps, images and text, and waits up to 1.5 s
                      for a clip that is still buffering before stepping on.
   3. LOOK-AHEAD      the clips that start within LOOKAHEAD_SEC (2 s) get their element made and
                      seeked to their first frame while the current clip plays — a cut is a frame,
                      not a stall. Elements far from the playhead are released; at most MAX_SLOTS (8).
```

Each frame of the `requestAnimationFrame` loop: if this Preview drives and the transport plays, advance the playhead (from the master video, else the wall clock); read the transport; `resolveAt(doc, at)` (the hovered second when the preview axis is on); make sure each active clip with a handle has a **slot** (`ensureSlot`: the URL comes from `ctx.media.url(handle)` once per handle; a `<video>` with `preload="auto"`, muted until it plays, or an `Image`; every element reports a decoder slot through `acquireVideoSlot("studio.preview")`); keep each video in step (`playbackRate` = clip speed × rate clamped to 1/16…16, a seek only when adrift by more than `PLAY_DRIFT_SEC` 0.35 s — a mid-play seek stalls the decoder; paused: seek within a frame), set `muted` / `volume` from the interpolated props and the track's mute; pick the **master** (the first playing video under the playhead — the main track first); make the look-ahead slots; pause what left the playhead and release what is far when over the cap; then, unless nothing changed (a draw key of time, `updatedAt`, the active ids, readiness and size) paint: black, then every active except audio (an audio clip on a video track is sound only) through `drawActive` with the grade renderer when this Preview holds its lease. The elements' own audio IS the mix. Clips that leave the document drop their elements; unmounting releases every slot and the lease.

[timeline/draw.ts](../../src/plugins/studio/timeline/draw.ts) is the ONE compositor, split out so the export paints exactly what the preview shows: `drawActive(ctx, active, slot, W, H, grader)` sets the alpha to opacity × the transition's progress (the incoming clip ramps in over `durationSec`; over an overlay beneath it that is a crossfade, over nothing a fade from black), translates / rotates / scales / flips about the frame's centre, takes the crop as the source rect, fits the picture INSIDE the frame (`containRect` — never a crop), draws a text clip as text in the app's heading font, and — when the clip carries a grade and the renderer is leased to the caller — draws the picture through `gradedSource` (the renderer bakes the grade's LUT and hands back its canvas; a tainted source or a lost context falls back to the raw picture). The app's ONE WebGL renderer ([media/grade/renderer.ts](../../src/media/grade/renderer.ts)) is leased with `claim("studio.preview")` while the Preview is mounted and `claim("studio.export")` while an export records; the newest claim wins, and a Preview that lost the lease draws ungraded until it is free again. [timeline/capture.ts](../../src/plugins/studio/timeline/capture.ts) is the freeze frame's offscreen decoder (a slot-reporting `<video>`, released in a `finally`); headless callers get `NOT_AVAILABLE`.

`studio.play` is the other player: [store.ts](../../src/plugins/studio/store.ts) `playSequence` plays the main track "big" through the app's fullscreen slot — ONE `<video>` whose `src` is swapped clip by clip, as ONE cancellable kernel run (the Processes ✕ works; closing the player cancels the run through `run.cancel`, so the two always agree); clips whose bytes are gone are skipped with a warning; a fully unresolvable sequence fails before any UI flashes; a double-click on Play starts exactly one run (the reservation is taken synchronously before the first await).

### The export

[timeline/exportPure.ts](../../src/plugins/studio/timeline/exportPure.ts) is the DOM-free half: `planExport` decides the range — the whole timeline inside its In / Out points when set, or the selected clips alone from their first start to their last end (the plan's document then holds only those clips); `pickRecorderMime` asks the WebView what it can write, best first — MP4 (H.264 + AAC) when it can, else WebM (VP9 or VP8 + Opus); `encodeWav` writes 16-bit PCM; `audioSegment` places a clip's sound in an offline mix (clipped to the range, offset into the source, speed applied); `exportFileName` names the file. [timeline/exportRender.ts](../../src/plugins/studio/timeline/exportRender.ts) is the DOM half. **Video (+ audio)**: every clip with media inside the range (deep — a compound contributes its nested clips at their timeline positions) is preloaded on its own decoder slot (30 s per element; a clip whose bytes are gone is skipped with a warning); an offscreen canvas the size of the document captures a stream at the asked fps (default the document's), a `MediaRecorder` records it (with the audible clips' sound routed through a WebAudio graph into the stream; bitrate ≈ width × height × 0.12 × fps) in 250 ms chunks while a `requestAnimationFrame` loop plays the timeline **in real time** through the very same `paint` (`resolveAt` + `drawActive` with the renderer leased as `studio.export`), keeping each video within 0.12 s of its source second; the run shows "n s of N s" and Cancel stops it. Real time is the honest cost: a two-minute timeline takes two minutes. **Audio only**: an `OfflineAudioContext` at 48 kHz mixes every audible clip (volume, speed, placement; a clip without an audio track decodes to silence, not a failure) and the result is a WAV — offline, exact, fast; keyframed volume is flattened to the clip's base volume here (the video path keeps the preview's keyframes). No ffmpeg anywhere: the browser's own encoders are what exists. `studio.export` is UI-only and desktop-only: it needs the save dialog and the fs plugin, runs as one kernel run, toasts the path and logs the size.

### Canvas sequences and the strip under the canvas

[canvasSequences.ts](../../src/plugins/studio/canvasSequences.ts) defines the documents that live under the canvas. `clipInputOfCard(card)` turns a card into a `ClipInput`: its bytes by handle (`handleOf`), its trim as the source window and its speed (`effectiveTrim` / `effectiveSpeed` from [media/editSchema.ts](../../src/media/editSchema.ts) — so the card's edits carry over), its poster and name, an audio card's volume and mute, `requested` for a generated video. `buildCanvasSequence({ projectId, canvasId, name, card?, preview? })` makes a document tagged `origin`: a card's own (its clip on the main track — an audio card's on the audio track) or a free one. The listing helpers keep junk out: `listedCanvasSequences` (what the Studio's tabs, Media and the strip's row list — never a transient preview; for the OPEN canvas only a sequence CARD's document or a free timeline, where `isSequenceCardDoc` means the card names the document back through `data.sequenceId`, duck-typed, never the node type), `stripSequences` (the strip's row: the sequence cards of this canvas in creation order, then free timelines, then the transient preview last), `sequenceOfCard`, `canvasSequencesOf`, `studioSequencesOf` (the ones with no origin). `wordsFor` / `wordAt` find a card's captions duck-typed (`data.words` on the card, else the newest node whose `sourceNodeId` points at it — never a plugin literal).

[CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) is the plugin's `canvas-bottom` panel, rendered on the Canvas tab only. Ctrl+R (`studio.toggleCanvasTimeline`; the open state persists in `localStorage` under `bcv:canvas-timeline`) shows the strip; while it shows, the body carries the class `has-canvas-timeline` and the dock toolbar hides — a BODY class, never the strip's own class name (that once sized the whole app to the strip's height). The panel subscribes to STABLE values only (the node ids as a joined string, a selection key string, the sequence-card pairs as a string): a card drag replaces the nodes array sixty times a second and must not re-render the timeline. Its row of tabs (`Tab`) shows each sequence with its icon (a stack for a sequence card, a waveform for an audio card's own, a film strip for a video card's own, a slate for a free one), a right-click menu (Rename through the app's popup, Reveal the sequence card, Rebuild from the card, Open in the Studio, Delete) and the × → ✓ delete pattern (not on a sequence card's tab or a preview: delete the card to lose it). The + makes a new sequence card (`seq.new` by name when that plugin is present, else `studio.createCanvasSequence`).

What the strip shows follows the ONE selected card: a sequence card → its document; a video or audio card → **its own transient sequence** (`studio.openCanvasSequence { nodeId }` → `ensureCanvasSequenceFor`: built from the card with trim and speed carried, tagged `origin.preview`, inserted without persisting; `dropTransientDocs` forgets the previous one; a stale persisted card-own document, or a `rebuild`, is deleted first); nothing selected → the transient preview leaves the strip; nothing chosen yet → the first sequence of this canvas. While the strip shows, it sets `useTimeline.activeId` to its document, so every `studio.*` command edits it; the Studio tab takes its `lastStudioSeq` back when the user returns. **The Inspector is the player** for a card's own sequence: the strip's playhead follows the Inspector's `usePlayhead` ([inspector/liveEdit.ts](../../src/inspector/liveEdit.ts)) — source seconds mapped to timeline seconds through the card's clip — and a click on the strip's ruler asks the Inspector to seek (`requestSeek`); a guard stops the echo. **In / Out live on the timeline**: when the card's own clip's `inSec` / `outSec` move, the strip dispatches `trim.set` ([commands/defs/inspector.ts](../../src/commands/defs/inspector.ts)) so the card's trim follows. A card dropped on the strip's lanes arrives as the DOM `CustomEvent` `bcv:card-drop` that [FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) fires when a node drag ends inside the lanes' BOX (the dragged card sits under the pointer, so `elementFromPoint` never sees the lanes); the card snaps back to where it was on the canvas, and the panel hands the ids to the editor's drop sink — core never imports the plugin's drop sink. `cleanupStaleCardSequences` runs on every `canvas.opened`: a persisted document of this canvas whose card is gone, or whose card is a plain media card, is junk and goes.

### Sequence cards

[src/plugins/sequence-node/](../../src/plugins/sequence-node/index.ts) is a core plugin (id `sequence-node`, namespace `seq`) that registers the data type `sequence`, the node type `seq.sequence` (ports: a note input, a `video` input "Videos" of capacity many, a `sequence` output), its card, five commands, an Inspector preview and rows in every card's right-click menu — everything through `ctx`, so the host removes it all on deactivate. It **imports the Studio's stores on purpose**: the card's document is a Studio document (`broll-studio`, tagged `origin { canvasId, nodeId }`), edited by `studio.*`, listed in Media › Subprojects, one engine. The Studio, in turn, never names this plugin: it duck-types a sequence card on `data.sequenceId`.

[SequenceNode.tsx](../../src/plugins/sequence-node/SequenceNode.tsx) is a portrait card (264 × 420 — the deck reads at 9:16): up to five of its clips' posters fanned like a deck, the name, the length, the clip and track counts, a lane strip mirroring its tracks, a SEQUENCE ribbon, and a "current" ring when the strip under the canvas shows it. A card whose document is gone shows "Rebuild the timeline"; an empty one "Add videos". Double-click → `seq.setCurrent`. [commands.tsx](../../src/plugins/sequence-node/commands.tsx): `seq.create { nodeIds, name? }` makes a card beside the first of the ready media cards (a cascade placement, one canvas snapshot) with the videos on the main track and audio cards on the audio track (`clipInputOfCard`, trim and speed carried), makes it current and opens the strip on it; `seq.new { pos?, name?, pick }` makes an empty card in the middle of the view (the strip's +) and, with `pick`, opens the "Add videos" popup; `seq.addTo { nodeIds, sequenceNodeId? }` appends to the current card (or a named one) through `studio.addClips` / `studio.dropClips` — one undo step in the Studio's history; `seq.setCurrent { nodeId }` makes a card current, selects it, dispatches `studio.openCanvasSequence` and `inspector.reveal { sub: false }`; `seq.pickVideos` (UI-only) opens the app's dialog with [VideoPicker.tsx](../../src/plugins/sequence-node/VideoPicker.tsx) (tiles with checkboxes; the order of ticking is the order they land). `ensureCardDoc` gives a card whose document was deleted an EMPTY document again (same card, a new sequence id written into `data.sequenceId` as a background patch) — never a dead card. Names are "Sequence NN" (`nextSequenceNodeName`). The menu contribution (`ctx.nodeMenus.add`) adds ONE row to a media card's menu, "Edit in sequence ▸", whose flyout lists *New sequence* and every sequence card of the canvas (● marks the current one); a sequence card's own rows are Open this sequence · Add videos… · Open in the Studio. A video wired into the card's left port joins it (`canvas.edgeCreated` with `kind: "ref"` → `seq.addTo`), and FlowCanvas lets a card dropped ON a sequence card join it by dispatching `seq.addTo` by name (`hasCommand`). [SequencePreview.tsx](../../src/plugins/sequence-node/SequencePreview.tsx) is the Inspector's preview aside for the card (`ctx.inspector.registerPreview`): the Studio's own `Preview` over the card's document, `active` only on the canvas and only for the active document — so the Inspector IS the video player for sequences, as it is for videos. [tests/sequenceNode.test.ts](../../tests/sequenceNode.test.ts) pins the commands, the registry rows and the wiring gesture.

### Linked compounds

A canvas sequence enters a Studio timeline as a **compound clip**: `compoundInputOf(doc)` deep-copies the sequence's tracks with fresh ids (no `main` flag, unlocked), takes the span as the source (`outSec` = `sourceDurationSec` = the sequence's length), the first video's poster, and stamps `linkedSequenceId` = the sequence's id and `linkedAt` = its `updatedAt`. `clipsFromPool` accepts `seq:<id>` beside pool ids, so a Media drag, a double-click on a subproject, `studio.addClips` and `studio.dropClips` all take the same shape. The clip shows ⟲ on the timeline and its menu offers *Open the linked sequence*.

`refreshLinkedCompounds(docs, now, skipClipIds)` is the live link: every compound whose source moved on (`linkedAt < source.updatedAt`) takes the source's tracks again; its span follows the source when the compound was whole (In at 0, Out at the full source), a trim it had stays (clamped to the new span); a source that links back (`linksTo`, the cycle guard, walked at every depth), a document refreshing from itself, and a clip that is open as a composition are skipped. `armLinkedCompoundSync` runs it after every change of `docs` (one microtask per burst) and stores the changed documents **without a history step** — a background patch. Ungrouping a linked compound (`explodeCompound`) breaks the link; the menu says so.

### Compound clips opened in isolation

[subCompositions.ts](../../src/plugins/studio/subCompositions.ts) is pure. `buildSubComposition(parent, clipId, now)` copies a compound clip's nested tracks into a document of the parent's frame, fps and settings, marks the first video track as main, and tags it `sub { docId: parent.id, clipId }` with the id `sub:<parentId>:<clipId>` — one per (document, clip), so a second double-click finds the open tab. `writeBackSubComposition(parent, sub, now)` is the write-back: when the nested tracks or the name differ, the clip takes the tracks and the name, its span follows when it was whole (a trim it had stays), its poster follows, and **`linkedSequenceId` / `linkedAt` are deleted** — edited inside = not the canvas sequence any more; null when nothing differs, so opening and closing untouched keeps the link. `refreshSubCompositions` writes each changed composition once (a `synced` map remembers the `updatedAt` last written) and stamps a parent that is itself a composition so the next pass carries the change one level up. `orphanSubCompositions` names the compositions whose clip is gone (the document deleted, the clip removed or ungrouped). `openCompoundClipIds` tells the linked refresh which clips are open. `orderWithSubs` seats each composition's tab right after its document's (nested ones right after theirs; a parentless one last).

The store does the rest: `openSubComposition(parentId, clipId)` inserts the transient document (never persisted, never listed as a subproject), records it as in step with the clip, and makes it active; `closeSubComposition(id)` forgets it and activates the parent; `armSubCompositionSync` runs after every change of `docs`: orphans close themselves first (the next pass writes back), then every moved composition is written into its clip as a background patch on the parent (no history step there) and persisted. The tab is dashed with a ▣; its × and its menu's *Back to the timeline* dispatch `studio.closeCompound`; the toolbar's Back arrow does the same. A compound inside a composition opens the same way (nested; the write-back climbs one level per change). From the strip under the canvas, a double-click opens the composition in the Studio. [tests/studio.subCompositions.test.ts](../../tests/studio.subCompositions.test.ts) pins every rule above; [tests/studio.compound.test.ts](../../tests/studio.compound.test.ts) pins make / explode / play / duplicate.

### The Studio's citizenship (the reference plugin)

[index.ts](../../src/plugins/studio/index.ts) registers everything from `activate(ctx)` and returns a disposer: the project-scoped tab (order 15), the `canvas-bottom` panel, the three command groups, the keys, the history provider, the two background syncs, the pool feed (`ctx.media.pool()` on activation, on `studio.poolChanged` and on `canvas.opened`, where it also loads the project's sequences and sweeps stale card sequences), and the memoized first load. Every KERNEL interaction goes through the public `PluginContext`: the pool, media URLs (`ctx.media.url`), commands, events, runs, logging, keys, the UI's toasts and dialogs, and blobs (`ctx.storageBlobs("studio:")` for freeze frames). Three app stores are read directly and documented as such — `useProjects` (the active project id), `useApp` (the current tab, the fullscreen slot for `studio.play`, the context menu) and `canvasStore` (the cards behind canvas sequences) — and the database is opened with `idb` directly, registered with the kernel's database list. `view.revealNode` is how anything points at a card. Sequences carry MediaHandles, never blobs; results carry facts, never handles; every log line is stamped with the plugin id by the SDK. [tests/studio.test.ts](../../tests/studio.test.ts) activates the plugin on a bare public context and proves it.

### Life of a cut (Ctrl+B on the Studio tab)

1. `TimelineEditor`'s capture-phase listener sees the key on the Studio tab, outside any editable; `matchesKey` hits `studio.key.split`; `run("studio.splitClips")`.
2. The bus validates the empty params and calls the handler: `initTimelines()`, then `applyEdit(activeId, d => ops.splitAt(d, playhead, selection or every unlocked track))`.
3. `splitAt` cuts every clip that contains the playhead strictly inside: the head keeps its id, the tail is new, keyframes are divided. It returns a NEW document; nothing was mutated.
4. `applyEdit` stamps `updatedAt`, pushes the previous document on the past stack, replaces it in `docs`, persists it to `broll-studio`, and prunes the selection.
5. The `docs` change wakes the two syncs (nothing to do here), re-renders the lanes (two clip boxes where one was) and the Preview's next frame repaints because `updatedAt` moved. Ctrl+Z asks the `studio` provider, which pops the stack: the two boxes are one again.

### Life of a Media drag

1. A pointer-down on a `PoolCard` starts `startPointerDrag` with the selection's ids (the card alone when it is not selected) and the card's picture as the ghost.
2. Every move asks the visible editor's drop sink: over the lanes, `dropTargetAt(y)` decides the kind and index of the NEW track and `secAt(x)` the landing time; the snapline, the dashed insertion line and the clip's dashed preview follow the pointer.
3. On release over the lanes, the sink dispatches ONE `studio.dropClips { nodeIds, kind, index, atSec }`; `clipsFromPool` turns the ids (or `seq:<id>`) into `ClipInput`s and `addTrackWithClips` makes the track and places the clips one after another. One undo step.

### Life of a play press

1. Space → `studio.togglePlay` → the transport becomes `{ playing: true, rate: 1 }` (from 0 when the playhead sat at the end).
2. The driving Preview's loop makes slots for the active clips and for the clips starting within two seconds (parked on their first frame), sets `playbackRate` and unmutes the audible ones; the first playing video becomes the master.
3. Each frame the playhead is read back from the master's `currentTime`; across a gap or an image the wall clock advances it; at the clip's end the transport steps on and the next clip's parked element plays at once. The playhead line, the lit caption and the readout are written from the store subscription — no React render per frame. Every other mounted Preview stays a still.

### Life of "Edit in sequence ▸ New sequence" on the canvas

1. The menu row (a registry contribution) dispatches `seq.create { nodeIds }`; `makeSequenceNode` builds a Studio document tagged `origin { canvasId, nodeId }`, adds the videos to the main track and the audio cards to the audio track with their trim and speed, inserts it, snapshots the canvas once and adds the card beside the first video, selected, current; the strip opens on it.
2. The user drops another card on the strip's lanes (`bcv:card-drop` → `studio.dropClips`) or wires a video into the card's port (`seq.addTo`). The Inspector plays the sequence through `SequencePreview`.
3. In the Studio, Media › Subprojects lists the sequence; a drag onto the main timeline lands a linked compound. Edits on the canvas refresh it (`refreshLinkedCompounds`), a trim or a move on the main timeline keeps the link.
4. A double-click on the compound opens it in isolation; the first edit inside writes back into the clip and cuts `linkedSequenceId`. The canvas sequence keeps its own timeline; the compound is its own composition; the Back arrow returns to the main timeline.

## Decisions

### The document and the operations

| Decision | Why | What we rejected |
| --- | --- | --- |
| A sequence IS a timeline: one document type (`TimelineDoc`) in one store (`broll-studio` › `sequences`, records `schemaVersion: 2`); a v1 record migrates on load into a timeline with one main track; the older sequence commands act on the main track | one document, not two; saved recipes and the sequence tests keep their words | a separate timelines store; renaming the commands |
| Editing ops are PURE functions over an immutable document; the store applies one per command and keeps references in history | testable headless with deep-frozen inputs; undo is free; one snapshot per action by construction — a drag never calls an op until release | ops inside the zustand store |
| The main track is gapless while the magnet is on (relayout after every change); other tracks refuse overlaps with `OVERLAP` except the adding ops, which take the nearest free slot | CapCut's model; a refusal is predictable for an agent, a silent push is not | pushing later clips right on every drop |
| Companions (a group always; linked clips while linkage is on) follow the ACTUAL delta of the moved clip after the main track's relayout | a snap-back to 0 must not drag the detached audio to the requested time | the requested delta |
| An overlapping move on an overlay track bubbles UP (`trackWithRoom`): the nearest track above of the same kind with room, else a new track right above; the main track keeps its magnet / refusal; companions still refuse | the user's rule for overlaps; the main track's layout is its own contract | refusing; bubbling down |
| `kindFits` lets an audio clip sit on a video track (the compositor skips its picture); a video clip never sits on an audio track (a drop converts it to an audio clip of the same media) | sound alone may come to a video timeline with a black picture; a video on an audio lane means its sound | symmetric rules |
| A Media drop creates a NEW track at the pointer (`studio.dropClips` = `addTrackWithClips`, one command) instead of adding to the lane under it; an all-audio drop always makes an audio track | a drop on a timeline makes a new line there and the pointer's time is the clip's start; sound always lands on an audio track | adding to the hovered lane |
| A clip dragged above every lane lands on a new video track on top; an audio clip dragged below every lane on a new audio track at the bottom (`moveClipTo { newTrack }`) | a cut piece dragged over its own clip must go somewhere; the Media drop already had the rule | refusing the move |
| Times are milliseconds (`round`) and a clip's end for collision purposes is the ROUNDED end | ms-precise starts and float-length durations must never disagree by a hair | float tolerances per comparison |
| A track's height is an optional `height` on the track (24–240 px, `studio.setTrack`), persisted in the document and carried by the read model | a resized lane must survive a reload; an optional field is backwards compatible with every stored record | a UI-only height map |
| An image or text clip has no source time: `inSec` stays 0, `outSec` IS its length, speed is 1; its In-edit is a left-edge drag | there is nothing to trim in a still; the same fields keep every op uniform | a separate duration field |
| A compound clip is a clip of kind `compound` holding `compound.tracks`; `resolveAt` recurses at the compound's source second; its ops reuse the flat ones | one clip that behaves like every other clip — CapCut's semantics — without a second document type | a separate nested-sequence document; expanding on the fly |
| Exploding a compound restores the clips on their original tracks by id when those still exist, else on new tracks; the compound's own trim and speed are not pushed into them | the nested tracks keep their ids and names for exactly this; the clips return whole | applying the compound's trim to every clip |
| A keyframe within half a frame of an existing one merges into it; a speed change scales keyframe times so they stay on their source frame | two keyframes on one frame are a mistake; a keyframe belongs to a source moment | duplicate keyframes; timeline-fixed keyframes |
| A clip's grade is `Clip.adjust` in the canvas's `AdjustSchema`; identity or `null` clears it; an audio clip refuses one | the schema stays the single place a range lives; a default grade is no grade | a Studio-only grade shape |

### History and persistence

| Decision | Why | What we rejected |
| --- | --- | --- |
| `history.undo` / `history.redo` + an undo-provider registry keyed by the focused tab; the canvas is a provider like any other; the Studio registers `"studio"` for its tab | Ctrl+Z, the keymap and the agent tool were one hard wire to the canvas; a plugin document needs the same door | the timeline listening for Ctrl+Z itself (the agent tool would still undo the canvas); wiring a key straight to `canvas.undo` |
| One undo step per command (`applyEdit`), 50 deep per document; a drag keeps its live offset locally and commits once | one user action = one snapshot; a slider or a drag must not fill the stack | a snapshot per pointer move |
| Background patches never snapshot: the linked-compound refresh and the sub-composition write-back replace documents without a history step | they are consequences of the user's step, not steps; an undo must not have to walk through them | recording them as steps |
| `persist()` skips `origin.preview` and `sub` documents; `deleteDoc` never touches the database for them | a viewed clip's sequence and an opened compound have no life of their own — the card and the clip are the truth; a reload or a crash loses nothing but an open tab | persisting and hiding them |
| A viewed clip's sequence is TRANSIENT (`origin.preview`): built from the card on first view, dropped when the next clip is viewed, never listed; `cleanupStaleCardSequences` sweeps persisted junk on canvas open | viewing twenty cards must not leave twenty sequences | one persisted sequence per viewed card |
| A card's sequence is a COPY taken when it first opens (trim / speed carried; "Rebuild from the card" takes it again); the card's own trim stays the card's — and the strip writes the card's trim back only for its own clip's edges (`trim.set`) | two sources of truth are honest only when the copy moment is visible | live mirroring card ↔ clip |
| `useTimeline.activeId` is the document being edited: the strip sets it while it shows, the Studio tab takes its `lastStudioSeq` back; `setActive` stops playback and keeps `playheads[docId]` | one transport, one selection, one default for every `studio.*` command; a switch must not leave the old player running | a parallel canvas transport |
| Closing a canvas sequence's tab in the Studio CLOSES the tab (`closedSeqIds`, per user in `localStorage`); the sequence card keeps its timeline and Media › Subprojects (or `studio.openSequence`) opens it again; a Studio timeline's × deletes | closing a tab must not delete a card's timeline | one meaning for the × |
| The × on a tab turns into a ✓ in place; a second click deletes; leaving the tab disarms it | a delete needs a second gesture but not a popup | a confirm dialog per delete |
| A sequence card whose document is gone gets an EMPTY document again (`ensureCardDoc`), the new id written into the card as a background patch | never a dead card on the canvas | a card that only says "gone" |
| `broll-studio` joins the app's database list and `project.delete` cascades sequences | a core plugin's database belongs in the const list; orphan rows after a deletion are a leak | skipping the cascade |

### Commands and keys

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every button, key and drag ends in ONE `studio.*` command with a zod schema; ids default to the selection, times to the playhead, `sequenceId` to the active document | an agent must cut a video exactly as a person does; a control that writes a store directly is invisible to it | UI-only gestures; store-direct mutation from the view |
| Editing commands are `undo: "internal"`; transport, selection and view commands `undo: "none"` | the store snapshots; a seek or a selection is not a step | `undo: "boundary"` (a canvas snapshot for a timeline edit) |
| `deleteSequence`, `play` and `export` accept `source: "ui"` only; results carry clip facts, never handles | deleting user data, seizing the screen and writing a file where the user picks stay human; a handle may name a disk path | agent-visible delete / play / export; handles in results |
| The transport's play / pause are `studio.playPreview` / `studio.pausePreview`; `studio.play` keeps its meaning (the fullscreen run) | registering `play` twice fails activation | renaming the fullscreen command |
| The older sequence commands (`createSequence`, `addToSequence`, `moveClip`, `removeClip`, …) stay word for word and act on the main track | saved recipes replay | removing them |
| `studio.setClips` applies one patch to many clips in ONE undo step and skips a field a clip cannot take | a paste onto ten clips is one step; a refusal for one clip would abort the batch | a paste per clip; refusing |
| `ctx.keys.register` is the SDK's contribution point for rebindable keys; ids are namespaced (`studio.key.…`) and leave with the plugin | 57 keys cannot be a const in the core keymap | editing the core `KEY_ACTIONS` by hand |
| The ripple delete is Shift+Delete; no app chord may sit on a browser accelerator | with `zoomHotkeysEnabled` on (the touchpad-pinch fix) WebView2 keeps the browser's own chords — Ctrl+Shift+D never reaches the page; Shift+Delete is Premiere's ripple delete | Ctrl+Shift+D; turning `zoomHotkeysEnabled` off |
| The editor's key listener runs only while its own tab shows, and the tab id comes from the manifest, never a literal | two editors may be mounted (the strip stays mounted under other tabs); a literal tab id drifts | a global listener; a hard-coded `"studio"` |
| Every handler awaits `initTimelines()` first | an agent's first call must never see an empty store | assuming the tab opened first |

### Layout and the Media pane

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Studio layout is a TREE of splits over four fixed panes with presets; no free-floating windows | CapCut's layouts are exactly such trees; a tree renders with flex and resizes with one divider drag | a window manager; a fixed grid |
| The default preset is CapCut's: Media and Details over the Timeline on the left, the Player the whole height on the right; a stored preset id re-reads the preset's CURRENT tree on load | the timeline must never cut into the player; a preset can be improved — only a custom tree is the user's | migrating stored trees |
| The layout is a per-user preference in `localStorage`, never in a project or `broll-studio` | a workspace habit, like the dock width; a project must look the same on any layout | a project setting; a kernel setting |
| A divider drag writes the live fractions straight to the cells' style and commits ONE `studio.setSplit` on release; a grip drag onto another pane dispatches ONE `studio.swapPanes` | one command per gesture; a React render per pointer move re-rendered the filmstrips and the preview sixty times a second | dispatching per pointer move |
| The dock renderer takes the pane bodies from its caller | a future pane (an effects browser) is one more body; the dock knows nothing about the pool or the preview | panes importing their own contents |
| Panes have no titles; the thin strip at the top is the grip | the panes' contents are self-describing; a title bar wastes a row | a title bar per pane |
| The Studio has no top bar: the sequence tabs sit at the top of the Timeline pane, + in the toolbar, Export / Layout as toolbar icons, the transport in the player's bar | CapCut's arrangement; fewer buttons on the toolbar | keeping a top bar |
| The Media pane copies CapCut's strip and sidebars by NAME, with honest placeholders for what is not built | the layout must be final while the content comes later; an editor from CapCut finds everything where they expect it | hiding tabs until built |
| ONE command, `studio.setMediaView`, for every control of the pane; only DEFINED fields land | one patch-shaped command keeps the roster small; a full-field dispatch must not erase the query, sort or layout | six commands |
| The pool carries the cards' tags and categories (`MediaMeta.tags` / `categories`) so the search matches `#tag` / `@category` | the Studio's search must find cards by tag without reaching into the canvas store | a Studio → canvas import |
| Sequence cards of the open canvas sit FIRST in the Media grid and under Subprojects; a subproject entry drops as a linked compound and double-clicks onto the main track | the user expects the sequences where the media is | Subprojects only |
| The pool is the OPEN canvas (the kernel feed's scope), read only through `ctx.media.pool()` and re-read on `studio.poolChanged`, which the Studio never emits | the feed is the kernel's; a plugin emitting the kernel's event would lie to every other listener | a whole-project pool; a Studio-owned event |

### The editor's gestures

| Decision | Why | What we rejected |
| --- | --- | --- |
| Media → timeline, pane → pane, track reorders and card drops are POINTER drags with a ghost (`pointerDrag.ts`), never HTML5 drag events | the desktop shell's file-drop handler swallows every HTML5 drag event inside the Windows WebView (needed for real file paths on OS drops); one command per gesture | HTML5 drag-and-drop (works in a browser tab only); turning the file-drop handler off |
| The timeline registers a drop sink while it is VISIBLE; the drag asks the sink where it is | two editors may be mounted; only the shown one may take a drop; the drag never knows about lanes | the drag hit-testing the DOM itself |
| A card dropped on the strip is a DOM `CustomEvent` (`bcv:card-drop`) from FlowCanvas, hit-tested against the lanes' BOX; the card snaps back to where it was | core must not import the plugin's drop sink; the dragged card sits under the pointer so `elementFromPoint` never sees the lanes; the card stays a canvas card | core importing `poolDrag`; moving the card |
| Scrubbing is one window-level gesture with edge auto-scroll; the playhead line, the lit caption, the follow-scroll and the readout are written from `useTimeline.subscribe` — nothing subscribes React to `transport.playheadSec` per frame; a coarse quarter-second selector is the most a component takes | sixty React renders a second of the whole timeline was a few frames a second; a per-element pointer capture left the pointer "stuck" | a rAF-driven React state (the same renders, later); per-element capture |
| The playhead's proximity glow is a CSS variable written on pointer move, not React state | sixty writes a second must not render the timeline | a hover state in the store |
| The lanes are at least the pane's width and the track stack is centred by a measured pad (a ResizeObserver whose state lands on the next frame), the same pad on the headers | tracks are added above (video / text) and below (audio) — the middle is where the main track belongs; a same-frame layout change from an observer raises "ResizeObserver loop completed" once per frame | CSS-only centring (the sticky ruler and the header column drift apart) |
| Snapping pulls to every edge, marker, In / Out and the playhead within 8 px; Alt disables it for one drag; the snapline shows the hit | CapCut's rule; a way to place freely without toggling | snapping to edges only |
| A clip hovering another lane is previewed there at lower opacity; a Media drag shows the card's picture and a dashed clip where it would land | the user sees the result before releasing | a plain outline |
| Audio clips draw their waveform on the timeline (the source window scaled to the clip), peaks decoded once per media and cached by media URL with the size checked before any download; a flat result draws as a dotted line | the waveform is the point of an audio lane; a 190 MB clip must not be read three times over | decoding per clip box |
| A wheel scrolls time, Shift + wheel scrolls the tracks, Ctrl + wheel zooms about the cursor; a wheel over the headers scrolls the tracks | CapCut's wheel; the second under the cursor stays under the cursor | a zoom without an anchor |
| Renames, deletes and marker labels use the app's ONE popup system (`promptDialog` / `ctx.ui.dialog`) | every prompt in the app's own style, closable by ×, Escape and a click outside | browser prompts |
| Every slider in Properties keeps its live value locally and commits one `studio.setClip` on release; X / Y show pixels and Scale a percentage, parsing what they show | one drag = one undo step; "150" typed into Scale means 150 % | committing per input event |

### Playback

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE playback driver: the `Preview` whose `active` prop is true and that claimed the module token ticks the transport and plays elements; every other mounted `Preview` is a still (paused, muted, repaints on a seek) | playing a Studio timeline also sounded the hidden sequence player; one transport cannot serve two players fighting over the audio | a transport per document |
| The playing video is the clock: the playhead is read back from its `currentTime`; the wall clock runs only across gaps, images and text, and waits up to 1.5 s for a buffering clip | seeking the video to the wall clock every frame was the jerks; a clip that never gets ready must not freeze the sequence | wall-clock playback with drift correction every frame |
| Look-ahead: the clips that start within two seconds get their element made and parked on their first frame; at most eight elements live; elements far from the playhead are released | a clip cut into many pieces stalled at each boundary while an element was created and seeked; a hundred pieces must not keep a decoder each | an element per clip for the document's life |
| The preview is a 2D canvas compositor over pooled media elements; the audio mix is the elements' own audio | no second WebGL context (the grade renderer stays the one); good enough for a few layers at 30 fps | WebGL layering; an AudioContext graph in the preview |
| The compositor fits every picture INSIDE the frame (black bars), never cover; the canvas keeps the document ratio inside its pane by measurement | the whole picture must be visible whatever the pane's shape; CSS fits still let the box crop | cover with a pan control; CSS aspect-ratio tricks |
| The preview's backing store is the on-screen size (device pixels, at most 2×, never more than the document); the export renders the document's size | compositing the full frame to show a small box cost every frame for nothing | always the document's size |
| A seek mid-play happens only when adrift by more than 0.35 s; paused, within a frame | a mid-play seek stalls the decoder | seeking on every drift |
| The preview may hold TWO decoders during a transition; `Preview.tsx` and `capture.ts` are in the media plane's rule-6 source list | a crossfade needs both frames; the accounting stays honest | drawing transitions from posters |
| The Preview re-renders at most four times a second (a quarter-second playhead selector); the readout is written by hand every frame | a React render per frame is what dropped the frame rate | a per-frame selector |
| `studio.play` (watch it big) is ONE `<video>` swapped clip by clip as ONE cancellable run; closing the player cancels through `run.cancel` | Processes and the player must always agree; a zombie "running" row after Esc would be a lie | a playlist in the overlay; letting the run stall out |

### Export and the grade

| Decision | Why | What we rejected |
| --- | --- | --- |
| The video export records the preview's compositor (`draw.ts`) in REAL TIME with `MediaRecorder` (MP4 when the WebView can write it, else WebM); the audio export is an offline WebAudio mix to WAV | no ffmpeg on the machine and none bundled; the browser's encoders are what exists; sharing `drawActive` keeps preview = export by construction | WebCodecs + a hand-written muxer; PyAV in the Python worker (raw frames over the worker wire are too heavy) |
| The export is a kernel run: progress in Processes, Cancel stops it; a clip whose bytes are gone is skipped with a warning; a clip without sound decodes to silence | real time is the honest cost and must be visible; one missing clip must not lose the export | failing the whole export |
| `studio.export` is UI-only and desktop-only | writing a file needs a path the user picks (the fs scope) and the save dialog | an agent-visible export to a fixed folder |
| Graded clips render through the app's ONE WebGL renderer, leased by the preview (`studio.preview`) and by the export (`studio.export`) in turn; a lost lease means an ungraded draw, never a second context | one renderer app-wide; the LUT the renderer bakes is what the export paints | a second WebGL context in the Studio; a CPU LUT per frame |
| The Studio's grade UI iterates the schema's `PARAMS` / `HSL_PARAMS`; no range is typed in the plugin | the schema is the only place a range lives | a Studio copy of the ranges |
| Copied properties are PATCHES in a session clipboard; copies merge; a paste is ONE `studio.setClips` | one undo step per paste however many clips; copying one parameter must not drag the rest along | a paste per clip; a whole-clip clipboard only |

### Canvas sequences and sequence cards

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Studio's timelines ARE the main timeline; the canvas is the thinking / generating brain; a sequence card is a fast on-the-spot edit; canvas sequences reach the main timeline as linked compounds | the product vision: the Studio is the editor, the canvas generates | a Studio that is only tabs of opened cards |
| The strip under the canvas is the Studio's own `canvas-bottom` panel showing an ordinary `TimelineDoc` tagged `origin { canvasId, nodeId? }` | each video's timeline takes more tracks and drops and becomes a compound in the Studio — that IS the Studio's document; two engines would drift | a second, card-only timeline engine |
| The strip has no player: the Inspector plays (a card's own sequence follows `usePlayhead`, a ruler click asks it to seek) | the Inspector IS the video player; a corner player also caused a size oscillation | two players |
| The strip renders only on the Canvas tab, hides the dock toolbar through a BODY class (`has-canvas-timeline`), and subscribes only to stable strings (ids, a selection key) | a body class named like the strip sized the whole app to the strip; a card drag replaces the nodes array every frame | the strip's own class on the body; subscribing to `s.nodes` |
| The strip's row lists sequence cards first, free timelines next, the viewed clip's transient preview last; a stale card-own sequence never shows | the user finds the sequences they made where they expect them | one flat list by age |
| The sequence card is its own core plugin (`sequence-node`, namespace `seq`) that IMPORTS the Studio's stores; its document is a Studio document tagged with the card | one timeline engine — two would drift; the plugin boundary says what a card is | a node type inside the Studio plugin; a copy of the timeline model |
| The Studio duck-types a sequence card on `data.sequenceId` and captions on `data.words` + `sourceNodeId`; it never names the sequence-node or python-models plugins | a plugin literal in another plugin couples them; the words may come from any transcriber | importing the plugins |
| Plugins add rows to a card's right-click menu through `ctx.nodeMenus.add` and take the Inspector's preview aside through `ctx.inspector.registerPreview` | a contribution, never a type literal in FlowCanvas or the Inspector | `hasCommand` checks in core for every plugin |
| ONE menu row, "Edit in sequence ▸", whose flyout lists a new sequence and every sequence card by name (● = the current one) | one row scales to many cards; the current one must be visible | a row per card |
| A video wired into a sequence card's port joins it; a card dropped ON a sequence card joins it (FlowCanvas dispatches `seq.addTo` by name) | the canvas's own gestures should feed a sequence | a menu only |
| The sequence card is portrait (264 × 420) with a fanned deck of posters | the deck reads at 9:16 like the clips it holds | a landscape card |
| Canvas sequences ride pool id lists as `seq:<id>` and land as COMPOUND clips (`compoundInputOf`) | the Media drag, `studio.addClips` and `studio.dropClips` keep one shape | a separate add-sequence command |
| The Studio's tabs list canvas sequences too (with the stack icon), so a sequence is completely editable from the Studio — the same document, the card shows the change at once | one document, edited from either side | a read-only view in the Studio |

### Compounds, links and isolation

| Decision | Why | What we rejected |
| --- | --- | --- |
| A compound made from a canvas sequence is LINKED (`Clip.linkedSequenceId` + `linkedAt`); a store subscription refreshes its nested tracks from the source without a history step; cycles (`linksTo`) and self-links are skipped; a trim the compound had stays | changes on the canvas show in the Studio and back; a refresh is a consequence, not a step; a ping-pong between two documents must be impossible | live resolution through other documents inside the pure resolver; a copy that never updates |
| A compound clip opens IN ISOLATION as a TRANSIENT document tagged `sub { docId, clipId }` — the clip's nested tracks copied, the parent's frame; never persisted; every change written back into the clip by a background patch; the tab sits right after its timeline's; orphans close themselves | a compound must open by double-click as a separate composition, be edited alone and return; the data must live in ONE place (the clip), so a reload or a crash loses nothing but the open tab | a persisted sub-sequence the clip references (two sources of truth; the export would resolve references); editing the nested tracks in place on the parent (no isolation) |
| The FIRST edit inside an opened compound CUTS its link to the canvas sequence; opening and closing unchanged keeps it; a linked refresh skips a clip that is open | once the clips inside are edited, the compound and the canvas sequence are two different things; a refresh under the user's hands would throw their edit away | detaching on open (a look would break the link); merging both sides (no sane semantics) |
| One composition per (document, clip) — the id `sub:<parentId>:<clipId>` — so a second double-click finds the open tab | two tabs for one clip would write back against each other | a fresh id per open |
| A compound inside a composition opens the same way; the write-back climbs one level per pass | nesting falls out of the same rule; one level per pass keeps each pass pure | a recursive write-back in one pass |
| Ungrouping a linked compound breaks the link; the menu says so | the clips are on the timeline; there is nothing left to refresh | keeping a dangling link |

### Performance

| Decision | Why | What we rejected |
| --- | --- | --- |
| Nothing subscribes React to the playhead per frame; the line, the caption, the follow-scroll and the readout are written from a store subscription | performance is the core requirement: nothing may lag | rAF-driven React state |
| Heavy components subscribe to stable strings (joined ids, a selection key), never to the nodes array | a drag replaces the array every frame | subscribing to `s.nodes` |
| A pool card resolves its clip's blob URL only while hovered and reports a hover slot | every card opening its clip at mount stalled a populated grid | resolving at mount |
| Divider drags and lane resizes write to the DOM live and commit once; ResizeObserver callbacks land on the next frame | no render per pointer move; no observer loop errors | throttled renders |
| The preview paints only when its draw key changed while paused | a still must not burn a frame | painting every frame |
| Waveform peaks are cached per media URL, size-checked before any download, decoded once for the card, the clip box and the Media tile | one file read once | a decode per surface |
| `studio.refreshPool` is a named perf span | a slow refresh must have a name in the HUD, never a guess | a console.time |

### Citizenship and boundaries

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Studio is the reference plugin: every KERNEL interaction goes through the public `PluginContext` — the pool, media URLs, commands, events, runs, logging, keys, dialogs, blobs; registrations live in `activate` and leave on deactivate | a third-party bundle can reach only the context; the Studio proves the context is enough | a direct kernel import in the plugin |
| Three app stores are read directly and documented as such (`useProjects`, `useApp`, `canvasStore`), and the database is opened with `idb` directly and registered with the kernel's list | the honest boundary: "every kernel interaction through the context", not "no app imports"; `ctx.project` and `ctx.databases.open` are the doors a next plugin takes | pretending the boundary is literal; rushing the stores behind the context as an afterthought |
| Clips carry MediaHandles, never blobs; the read model carries no handles; freeze frames are written once through `ctx.storageBlobs("studio:")` | bytes are written once and referenced by handle everywhere; a disk path is private | snapshots of bytes; handles in results |
| `view.revealNode` is how anything points at a card | one core command that sets the view first and the focus second | a Studio copy of showNode |
| The strip and the Studio editor share `TimelineEditor` with a `variant`; the words are a prop | one editor, two homes | a second editor for the strip |

## Rules that must hold

- One user action = one snapshot (I5, C5): every edit goes through `applyEdit`; a drag, a slider or a divider commits ONCE on release (I19); the linked-compound refresh and the sub-composition write-back are background patches and never snapshot.
- Every user-initiated mutation is a `studio.*` / `seq.*` / `history.*` command through `dispatch()` (I12, I18); the views hold UI state only.
- Media moves as handles (I11, C24): clips, pool entries and results never carry bytes; freeze frames are written once; nothing fetches whole media for display (the export's audio decode is a legitimate read of bytes that must travel).
- One decoder per surface and countable decoders (I9, rule 6 of the media plane): every `<video>` in `Preview.tsx`, `capture.ts`, `exportRender.ts` and the pool's hover reports a slot; the preview may hold two decoders during a transition (the I17 amendment) and at most `MAX_SLOTS` elements.
- ONE WebGL renderer app-wide (I17): the preview and the export lease it (`claim` / `release`); never a second canvas or context.
- Stored bytes never change (I16): trim, speed and the grade are clip parameters.
- ONE playback driver: only the active `Preview` that holds the module token ticks the transport; every other mounted `Preview` is a still. `setActive` stops playback.
- Nothing subscribes React to `transport.playheadSec` per frame; a quarter-second selector is the most a component may take.
- `persist()` skips `origin.preview` and `sub` documents; `listedCanvasSequences` / `stripSequences` exclude a preview; a transient document never becomes a subproject.
- The first edit inside an opened compound cuts `linkedSequenceId`; a linked refresh skips an open clip; a source that links back never refreshes (no cycles).
- The Studio never emits `studio.poolChanged` (the kernel's event) and reads the pool only through `ctx.media.pool()`.
- The Studio never names the sequence-node or python-models plugins: a sequence card is `data.sequenceId`, captions are `data.words` + `sourceNodeId`.
- HTML5 drag-and-drop is dead in-app on Windows (C11): every Studio drag is a pointer drag with a ghost and a hit-test on release.
- A tab id is read from the manifest, never compared as a literal (C20).
- Kernel-side tests run in Node (C22, I4): `model.ts`, `ops.ts`, `exportPure.ts`, `propClipboard.ts`, `canvasSequences.ts`, `subCompositions.ts`, `layout/model.ts` and `mediaPane/model.ts` touch no DOM.
- `deleteSequence`, `play` and `export` refuse a non-UI source; results carry facts, never handles (the agent-gateway privacy stance).
- Object URLs are never revoked by design (C25); the Preview caches one URL per handle for its life.
- `npm run check` before every commit; a saved-shape change of `TimelineDoc` bumps `TIMELINE_SCHEMA_VERSION` with a migration and a test in the same commit; user data is never deleted by a migration.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/studio/manifest.ts](../../src/plugins/studio/manifest.ts) | the plugin's declaration: the `studio` tab, the 79 commands, the docs entry |
| [src/plugins/studio/index.ts](../../src/plugins/studio/index.ts) | `activate(ctx)`: the tab, the `canvas-bottom` panel, the commands, the keys, the history provider, the two background syncs, the pool feed, the disposer |
| [src/plugins/studio/store.ts](../../src/plugins/studio/store.ts) | `useStudio` (the pool, the grid selection, the Media pane view, `lastStudioSeq`, `closedSeqIds`), `clipInputOf`, `clipsFromPool` (`seq:<id>` included), the main-track sequence functions, `ensureCanvasSequenceFor`, `cleanupStaleCardSequences`, `duplicateSequence`, `playSequence` |
| [src/plugins/studio/commands.ts](../../src/plugins/studio/commands.ts) | the 14 sequence / canvas-timeline / Media-pane / export / play commands and the UI-only guard |
| [src/plugins/studio/db.ts](../../src/plugins/studio/db.ts) | the `broll-studio` database (store `sequences`, version 2) and its closer |
| [src/plugins/studio/StudioView.tsx](../../src/plugins/studio/StudioView.tsx) | the Studio tab: the dock with the pane bodies, the tab list (`orderWithSubs` over Studio + listed canvas sequences minus closed tabs), the + |
| [src/plugins/studio/SequenceTabs.tsx](../../src/plugins/studio/SequenceTabs.tsx) | the tabs row, `nextSequenceName`, `DeleteTick` (× → ✓), rename in place, the tab menu |
| [src/plugins/studio/topActions.tsx](../../src/plugins/studio/topActions.tsx) | the Export and Layout icon menus |
| [src/plugins/studio/canvasSequences.ts](../../src/plugins/studio/canvasSequences.ts) | `useCanvasTimeline` (open, activeId), `clipInputOfCard`, `buildCanvasSequence`, the listing helpers, `compoundInputOf`, `linksTo`, `refreshLinkedCompounds`, `seq:` ids, `wordsFor` / `wordAt` |
| [src/plugins/studio/CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) | the strip under the canvas: the row of tabs, what it shows, the Inspector-as-player sync, the trim write-back, the `bcv:card-drop` listener, the body class |
| [src/plugins/studio/subCompositions.ts](../../src/plugins/studio/subCompositions.ts) | opened compounds: `buildSubComposition`, `writeBackSubComposition`, `refreshSubCompositions`, `orphanSubCompositions`, `openCompoundClipIds`, `orderWithSubs` |
| [src/plugins/studio/pointerDrag.ts](../../src/plugins/studio/pointerDrag.ts) | the one pointer-drag primitive with a ghost |
| [src/plugins/studio/rowDrag.ts](../../src/plugins/studio/rowDrag.ts) | the pointer-ghost row reorder for the main-track `studio.moveClip` |
| [src/plugins/studio/timeline/model.ts](../../src/plugins/studio/timeline/model.ts) | `TimelineDoc`, `Track`, `Clip`, `Marker`, `Keyframe`, `Transition`, the zod schemas, `resolveAt`, `allClipsDeep`, `cutPoints`, `snapTo`, `round`, the read model `timelineView` + `TimelineViewSchema` |
| [src/plugins/studio/timeline/ops.ts](../../src/plugins/studio/timeline/ops.ts) | every pure editing operation, `TimelineOpError`, `layoutMain`, `freeSlotAfter`, `overlapsTrack`, `kindFits`, `ClipInput`, `buildClip`, `ClipboardClip`, `MARKER_COLORS` |
| [src/plugins/studio/timeline/store.ts](../../src/plugins/studio/timeline/store.ts) | `useTimeline`, `applyEdit`, undo / redo, `armTimelineHistory`, loading and migration, `insertDoc` / `deleteDoc` / `dropTransientDocs`, the transport helpers, `armLinkedCompoundSync`, `openSubComposition` / `closeSubComposition` / `armSubCompositionSync` |
| [src/plugins/studio/timeline/commands.ts](../../src/plugins/studio/timeline/commands.ts) | the 61 timeline commands |
| [src/plugins/studio/timeline/commandNames.ts](../../src/plugins/studio/timeline/commandNames.ts) | their names (the manifest declares them; a test compares) |
| [src/plugins/studio/timeline/keys.ts](../../src/plugins/studio/timeline/keys.ts) | CapCut's keymap: 57 rebindable key actions → commands |
| [src/plugins/studio/timeline/TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx) | the toolbar, the ruler, the track headers, the lanes, the clip boxes, the waveforms, the drags, the scrub, the drop sink, the key listener, the clip menu, the captions lane, the Back crumb |
| [src/plugins/studio/timeline/Preview.tsx](../../src/plugins/studio/timeline/Preview.tsx) | the player: the one-driver token, the video clock, the look-ahead, the slots, the fitted canvas, the bar |
| [src/plugins/studio/timeline/draw.ts](../../src/plugins/studio/timeline/draw.ts) | the ONE compositor: `drawActive`, `containRect`, the graded source through the leased renderer |
| [src/plugins/studio/timeline/capture.ts](../../src/plugins/studio/timeline/capture.ts) | the freeze frame's offscreen decode |
| [src/plugins/studio/timeline/exportPure.ts](../../src/plugins/studio/timeline/exportPure.ts) | `planExport`, `pickRecorderMime`, `encodeWav`, `audioSegment`, `exportFileName` |
| [src/plugins/studio/timeline/exportRender.ts](../../src/plugins/studio/timeline/exportRender.ts) | `renderVideo` (real-time MediaRecorder capture) and `renderAudio` (the offline WAV mix) |
| [src/plugins/studio/timeline/Properties.tsx](../../src/plugins/studio/timeline/Properties.tsx) | the selected clip's properties, the per-property copy / paste menus, the timeline facts |
| [src/plugins/studio/timeline/ClipAdjust.tsx](../../src/plugins/studio/timeline/ClipAdjust.tsx) | the clip's grade rows from the schema's `PARAMS` / `HSL_PARAMS` |
| [src/plugins/studio/timeline/SequenceSettingsDialog.tsx](../../src/plugins/studio/timeline/SequenceSettingsDialog.tsx) | the frame-size and rate popup (`FRAME_PRESETS`, `FPS_OPTIONS`) |
| [src/plugins/studio/timeline/propClipboard.ts](../../src/plugins/studio/timeline/propClipboard.ts) | the properties clipboard: `mergePatches`, `allPropsOf`, `applicablePatch` |
| [src/plugins/studio/timeline/poolDrag.ts](../../src/plugins/studio/timeline/poolDrag.ts) | the drop sink a Media drag asks |
| [src/plugins/studio/layout/model.ts](../../src/plugins/studio/layout/model.ts) | the layout tree, the four presets, `validateLayout`, `normalizeSizes`, `dragDivider`, `swapPanes` |
| [src/plugins/studio/layout/store.ts](../../src/plugins/studio/layout/store.ts) | the per-user layout in `localStorage` |
| [src/plugins/studio/layout/commands.ts](../../src/plugins/studio/layout/commands.ts) | `studio.getLayout` / `setLayout` / `setSplit` / `swapPanes` |
| [src/plugins/studio/layout/DockLayout.tsx](../../src/plugins/studio/layout/DockLayout.tsx) | the dock renderer: splits, dividers, grips |
| [src/plugins/studio/mediaPane/model.ts](../../src/plugins/studio/mediaPane/model.ts) | CapCut's tabs and sidebars, `MediaViewState`, `filterPool`, `haystackOf` |
| [src/plugins/studio/mediaPane/MediaPane.tsx](../../src/plugins/studio/mediaPane/MediaPane.tsx) | the pane: `PoolCard`, `SequenceCard`, `PoolBody`, `SubprojectsBody`, the placeholders |
| [src/plugins/studio/docs/index.md](../../src/plugins/studio/docs/index.md) | the plugin's Docs Hub page (Agent-Skills format) |
| [src/plugins/sequence-node/manifest.ts](../../src/plugins/sequence-node/manifest.ts) | the plugin, `NODE_SEQUENCE` = `seq.sequence`, the five command names |
| [src/plugins/sequence-node/index.ts](../../src/plugins/sequence-node/index.ts) | `activate`: the data type, the node type, the commands, the Inspector preview, the menu rows, the wiring gesture |
| [src/plugins/sequence-node/commands.tsx](../../src/plugins/sequence-node/commands.tsx) | `seq.create` / `new` / `addTo` / `setCurrent` / `pickVideos`, `ensureCardDoc`, `SEQ_SIZE` |
| [src/plugins/sequence-node/store.ts](../../src/plugins/sequence-node/store.ts) | the current card, `sequenceIdOfNode`, `docOfNode`, `nextSequenceNodeName`, `currentSequenceNode` |
| [src/plugins/sequence-node/SequenceNode.tsx](../../src/plugins/sequence-node/SequenceNode.tsx) | the portrait deck card |
| [src/plugins/sequence-node/SequencePreview.tsx](../../src/plugins/sequence-node/SequencePreview.tsx) | the Inspector's player for a sequence card |
| [src/plugins/sequence-node/VideoPicker.tsx](../../src/plugins/sequence-node/VideoPicker.tsx) | the "Add videos" popup body |
| [src/plugins/sequence-node/docs/index.md](../../src/plugins/sequence-node/docs/index.md) | the plugin's Docs Hub page |
| [src/kernel/registry/history.ts](../../src/kernel/registry/history.ts) | the undo-provider registry Ctrl+Z goes through |
| [src/commands/defs/history.ts](../../src/commands/defs/history.ts) | `history.undo` / `history.redo` |
| [src/kernel/registry/keyActions.ts](../../src/kernel/registry/keyActions.ts) | the rebindable key registry behind `ctx.keys.register` |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts) | `PoolEntry`, `isReadyVideo` / `isReadyAudio` / `isReadyImage`, `handleOf`, `readyVideoPool` |
| [src/state/canvasStore.ts](../../src/state/canvasStore.ts) | emits `studio.poolChanged` (throttled 100 ms per canvas) |
| [src/kernel/media/videoSlots.ts](../../src/kernel/media/videoSlots.ts) | `acquireVideoSlot` — the decoder accounting |
| [src/media/grade/renderer.ts](../../src/media/grade/renderer.ts) | the ONE WebGL grade renderer and its lease |
| [src/media/editSchema.ts](../../src/media/editSchema.ts) | `effectiveTrim` / `effectiveSpeed` — a card's edits as a clip's ranges |
| [src/inspector/liveEdit.ts](../../src/inspector/liveEdit.ts) | `usePlayhead` — the Inspector's playhead the strip follows |
| [src/commands/defs/inspector.ts](../../src/commands/defs/inspector.ts) | `trim.set` — the card's trim the strip writes |
| [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | fires `bcv:card-drop` and the drop-on-a-sequence-card gesture |
| [src/media/waveform.ts](../../src/media/waveform.ts) | `getPeaks` / `isFlatPeaks` — the cached waveform decode |
| [src/ui/dialogs.tsx](../../src/ui/dialogs.tsx) | the one popup system the Studio's renames, deletes and pickers use |
| [src/kernel/plugins/context.ts](../../src/kernel/plugins/context.ts) | the `PluginContext` the two plugins are built on |
| [docs/design/timeline-research.md](../../docs/design/timeline-research.md) | what CapCut's timeline offers — the checklist the Studio is built from |
| [docs/handbook/command-catalog.md](../../docs/handbook/command-catalog.md) | every `studio.*` command with its keys |
| [tests/timeline.ops.test.ts](../../tests/timeline.ops.test.ts) | every op, headless, with deep-frozen inputs |
| [tests/studio.test.ts](../../tests/studio.test.ts) | the plugin on the public context, the pool feed, the sequences, the fullscreen run |
| [tests/studio.compound.test.ts](../../tests/studio.compound.test.ts), [tests/studio.subCompositions.test.ts](../../tests/studio.subCompositions.test.ts) | compounds; opened compounds and the write-back |
| [tests/studio.canvasSequences.test.ts](../../tests/studio.canvasSequences.test.ts), [tests/sequenceNode.test.ts](../../tests/sequenceNode.test.ts) | canvas sequences and captions; the sequence card's commands and gestures |
| [tests/studio.export.test.ts](../../tests/studio.export.test.ts), [tests/studio.props.test.ts](../../tests/studio.props.test.ts), [tests/studio.layout.test.ts](../../tests/studio.layout.test.ts), [tests/studio.mediaPane.test.ts](../../tests/studio.mediaPane.test.ts) | the export's pure half; the properties clipboard and the grade; the layout; the Media pane |
| [tests/undoProviders.test.ts](../../tests/undoProviders.test.ts), [tests/mediaPlane.test.ts](../../tests/mediaPlane.test.ts) | Ctrl+Z through the providers; the rule-6 source list naming `Preview.tsx` and `capture.ts` |

## Things that trip people up

- **Subscribing a component to the playhead.** `useTimeline((s) => s.transport.playheadSec)` in the editor or the player re-renders the lanes sixty times a second and the Studio drops to a few frames. Write the DOM from `useTimeline.subscribe`, or take a quarter-second selector at most.
- **Two players playing.** A second `Preview` mounted somewhere (the Inspector's sequence preview, a hidden tab) must be a still: pass `active` from the tab that owns it. Only the driver ticks the transport; if you hear two clips, a Preview has `active` true off its tab.
- **Emitting `studio.poolChanged` from a plugin.** The event is the kernel's; the Studio only listens. Change the canvas and the canvas store announces it.
- **Naming the sequence-node plugin in the Studio.** A sequence card is `data.sequenceId`; the Studio's duck-typing (`isSequenceCardDoc`) is what keeps the two plugins separable. The same for captions: `data.words` + `sourceNodeId`, never a python-models literal.
- **Persisting a transient document.** `persist()` skips `origin.preview` and `sub` on purpose; a helper that writes `docs` to the database by hand would file junk sequences and turn an opened compound into a second source of truth.
- **Expecting `studio.deleteSequence`, `studio.play` or `studio.export` from an agent.** They refuse a non-UI source by design; an agent curates, a human deletes, seizes the screen and picks a file.
- **Forgetting `await initTimelines()` in a new command.** The first agent call may arrive before the tab ever opened; without it the store is empty and every id is `NOT_FOUND`.
- **HTML5 drag events.** They never arrive inside the Windows WebView. Use `startPointerDrag` and a hit-test on release, and register a drop sink if the drop target is the timeline.
- **Binding a key to a browser accelerator.** Chords such as Ctrl+Shift+D never reach the page while `zoomHotkeysEnabled` is on; pick a key the browser does not own (Shift+Delete, F8).
- **The two `activeId`s.** `useCanvasTimeline.activeId` is the strip's choice; `useTimeline.activeId` is the document being edited. The strip copies the first into the second while it shows; the Studio takes `lastStudioSeq` back on return. A command that reads the wrong one edits the wrong document.
- **A body class named like a component.** `has-canvas-timeline` is the body's; `.canvas-tl-open` sizes the strip. Sharing the name sized the whole app to 300 px.
- **Adding a lane height or a panel state in React.** Live values during a drag (a divider, a lane resize, a slider, a clip move) stay in a ref or in local state and commit ONE command on release; the store sees the result only.
- **Counting the commands from the plugin docs.** The manifest is the authority: 14 + 61 + 4 = 79 `studio.*` commands and 57 keys; the docs page and the catalog follow it.
- **A refresh that overwrites the user's edit.** `refreshLinkedCompounds` must skip `openCompoundClipIds`; a new refresh path that forgets the skip throws away an open composition's work.
- **Expecting a compound to keep its link after an inside edit.** By the product's rule the first edit inside cuts it; the ⟲ goes and the canvas sequence keeps its own timeline. Open and close without a change to keep the link.
- **Reading the Studio's honest boundary as a literal.** The plugin reads `useProjects`, `useApp` and `canvasStore` and opens its database with `idb`; a third-party bundle cannot. New plugins take `ctx.project`, `ctx.databases.open` and the registries instead.

## Terms for the glossary

- **timeline (sequence)** — the Studio's document (`TimelineDoc`): tracks of clips with markers, settings and a frame; a sequence is the same thing.
- **main track** — the one video track that is gapless while the magnet is on.
- **clip** — one piece of media on a track: a start on the timeline, a source range (`inSec`…`outSec`), a speed; kinds video, image, audio, text, compound.
- **playhead** — the moment the player shows.
- **transport** — the app's one playback state: playing, rate, playhead, hover time, loop.
- **magnet / snapping / linkage / preview axis** — the timeline's four toggles: a gapless main track; edges that pull to other edges; a video and its detached audio moving together; hovering previews that frame.
- **ripple delete** — a delete that closes the gap it leaves (Shift+Delete).
- **keyframe** — a stored value of an animatable property at a moment inside a clip; interpolated between keyframes.
- **transition** — a clip's incoming fade (crossfade or from black).
- **compound clip** — one clip holding a nested timeline; it moves, trims and splits as one.
- **linked compound** — a compound made from a canvas sequence that refreshes when the sequence changes (`linkedSequenceId`).
- **opened compound (sub-composition)** — a compound opened in isolation as a transient document tagged `sub`; its edits write back into the clip and cut the link.
- **canvas sequence** — a timeline tagged `origin { canvasId, nodeId? }`: a sequence card's document, a free timeline made under the canvas, or a viewed clip's transient preview.
- **sequence card** — a canvas node (`seq.sequence`) whose `data.sequenceId` names a Studio document.
- **subproject** — a canvas sequence as the Studio's Media pane lists it; it drops as a linked compound.
- **transient document** — a document that lives in memory only: a viewed clip's preview or an opened compound.
- **op** — a pure editing function over an immutable timeline document.
- **`applyEdit`** — the one store function that applies an op as one undo step and persists.
- **history provider** — a surface with its own undo stacks that owns a tab; Ctrl+Z asks the focused tab's provider.
- **pool** — the ready media of the open canvas as the kernel serves it through `ctx.media.pool()`.
- **decoder slot** — the count every mounted `<video>` reports; the media plane's rule 6.
- **driver** — the one active player that ticks the transport; every other mounted player is a still.
- **look-ahead** — the player's habit of making the next two seconds' clips early and parking them on their first frame.
- **compositor** — `drawActive`: the code that paints one frame of the timeline, shared by the preview and the export.
- **grade renderer lease** — the claim on the app's one WebGL renderer that the preview and the export take in turn.
- **dock / pane / split / preset** — the Studio tab's layout tree of four panes and its named arrangements.
- **pointer drag** — the app's own drag: pointer capture, a threshold, a ghost, a hit-test on release.
- **drop sink** — what the visible timeline registers so a drag can ask where a drop would land.
- **`seq:<id>`** — a canvas sequence's id in a list of pool ids; it lands as a compound clip.
- **read model** — what `studio.getTimeline` answers: ids, times and names, never handles.
