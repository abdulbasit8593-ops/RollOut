---
name: bcv-plugin-studio
description: Explains the Studio tab of B-Roll Canvas — since FP2-4 a CapCut-style TIMELINE editor with a preview window: the ready-video pool of the open canvas (ctx.media.pool()), timelines with tracks / clips / trim / speed / volume / transform / keyframes / markers persisted in broll-studio (v2), every operation a studio.* command an agent can dispatch, CapCut's keyboard rebindable through ctx.keys, its own undo history behind Ctrl+Z, and the honest boundary of the reference plugin; use when working on the Studio, cutting a video with an agent, consuming the media pool from a plugin, or copying the plugin-owned-document pattern.
---
<!-- AUTO-SYNCED from src/plugins/studio/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Studio

**In one sentence:** every READY video of the open canvas as poster cards (the *pool*), a **timeline** across the bottom where you place, cut, trim, move, speed up, mute, keyframe and mark clips on tracks, a **preview window** top right that composites the tracks at the playhead — and every one of those actions is a `studio.*` command, so an agent can cut a video the way a person does.

## Words first

- **Timeline** — a strip of time. Its **tracks** are rows: overlay video / image tracks and text tracks on top, the ONE **main track** (video) in the middle, audio tracks below. A **clip** is one piece of media placed on a track at `startSec`, playing its source from `inSec` to `outSec` at `speed`; its length on the timeline is `(outSec − inSec) / speed`.
- **Playhead** — the moment the preview shows. **Preview axis** (S) shows the frame under the mouse instead while you hover the timeline.
- **Magnet** (P) — the main track closes its gaps by itself: delete a clip and the rest slide left. **Snapping** (N) — a dragged edge pulls to other edges, markers and the playhead. **Linkage** (~) — a video clip and the audio detached from it move together.
- **Split** (Ctrl+B) cuts at the playhead; **Q / W** delete what is left / right of the playhead; **ripple** delete closes the gap on any track.
- **Keyframe** — a stored value of opacity, position, scale, rotation or volume at one moment inside a clip; the preview interpolates between keyframes (Alt+K stores the current values at the playhead).
- **Marker** (M) — a coloured flag on the ruler; **In / Out** (I / O) — a playback range on the ruler.
- **A sequence IS a timeline**: the Phase 9 words (`studio.createSequence`, `addToSequence`, `moveClip`, `removeClip`) still work — they act on the main track — so saved recipes replay.

## What it contributes

- The project tab `studio` (order 15) — pool top left, preview + the selected clip's properties top right, the timeline below.
- 71 `studio.*` commands: the Phase 9 ones, the timeline's, the layout's, the Media pane's, the export (`docs/handbook/command-catalog.md` lists every one with its keys). Editing commands are ONE undo step each; `studio.deleteSequence` and `studio.play` (the fullscreen run) stay UI-only.
- 54 rebindable keys (CapCut's defaults — Settings → Shortcuts lists them under "Timeline ·"), registered through `ctx.keys.register`.
- The `studio` **undo provider**: Ctrl+Z / Ctrl+Shift+Z on the Studio tab (and the agent's `undo` tool, and `history.undo`) reach the timeline's own past / future, never the canvas's.
- Its database `broll-studio` (v2 — a v1 sequence becomes a timeline with one main track on first load).

## How to cut a video with an agent

1. `studio.listSequences` → pick or `studio.createSequence { name, nodeIds }` (pool ids come from `studio.getTimeline`'s absence… no: from the canvas — `graph.get` or the Studio grid).
2. `studio.openSequence { sequenceId }` so the rest may omit `sequenceId`.
3. `studio.getTimeline` → every clip id with its start / end / source range.
4. Cut: `studio.seek { sec }` then `studio.splitClips`; trim: `studio.trimClip { clipId, inSec, outSec }`; drop a part: `studio.deleteLeft` / `deleteRight` / `removeClips`; move: `studio.moveClipTo { clipId, startSec, trackId? }`; speed / volume / opacity / transform: `studio.setClip { clipId, patch }`; a title: `studio.addTextClip`; a still: `studio.freezeFrame`; sound apart: `studio.detachAudio`; animation: `studio.addKeyframe`.
5. `studio.getTransport` tells where the playhead is and what is selected; `history.undo` takes the last step back.

## The layout (2026-09-13)

The Studio is a **dock**: four panes — **Media** (the pool: the ready videos of the open canvas), **Details** (the selected clip's properties), **Player** (the preview), **Timeline** — arranged by a layout tree of splits. The default is CapCut's: Media and Details over the Timeline on the left, the Player taking the whole height on the right (the timeline never cuts into the player). The player shows the WHOLE frame — the document's ratio inside the pane, black bars where they differ, never a crop. The timeline's lanes reach the pane's far edge and the track stack sits in the middle, with room above for video / text tracks and below for audio tracks. The **Layout** icon at the tail of the timeline's toolbar (2026-09-17 — the top bar is gone) lists the presets (`capcut`, `timeline`, `player`, `classic`) and "Reset"; the **Export** icon sits next to it. Drag a divider to resize (one `studio.setSplit` on release), drag a pane's title onto another pane to swap them (`studio.swapPanes`). The layout is a per-user preference (localStorage), never part of a project; `studio.getLayout` reads it. **Sequences (2026-09-17, CapCut's row):** the **+** at the start of the timeline's toolbar makes a new timeline named for you ("Timeline 01", "Timeline 02" …) and opens it; the **tabs row** at the top of the Timeline pane (between Media and the timeline in the default layout) appears once a timeline exists — click a tab to open, double-click to rename in place, right-click for Rename / Duplicate / Delete, + at its end for another. The toolbar no longer carries the transport buttons or the time readout: the player's bar has ⏮ ▶ ⏭ and the time; Space plays. **Drag a Media card onto the timeline**: the drop makes a NEW track where the pointer is — over a lane, a track of that lane's family inserted there (video above the main track, audio below); above every lane, a video track on top; below every lane, an audio track at the bottom — and the clips start at the pointer's time (the whole selection travels when the dragged card is selected; dropped as audio, a video's sound goes on). The snapline shows the time, a dashed line the insertion. One `studio.dropClips`, one undo step. (The drag is a pointer drag with a ghost — HTML5 drag events never arrive inside Tauri on Windows, see `pointerDrag.ts`.) Hover a track header for its "+" — a track right above or below it (`studio.addTrack` with an index). **Track headers**: double-click to rename in place, drag the name onto another header to reorder (`studio.moveTrack`), drag the bottom edge to change the height (`studio.setTrack {height}`, 24–240 px, remembered in the sequence). **A move that would overlap** on an overlay track goes UP: the nearest track above with room at that time, else a new track inserted right above (the main track keeps its magnet). While a clip is dragged onto another lane its box is previewed there at lower opacity; a Media drag shows the card's picture in the ghost and a dashed preview of the clip where it would land. A wheel over the track headers scrolls the tracks vertically. **Clips move between tracks** by dragging (a video clip among video tracks; an AUDIO clip among audio tracks and onto video tracks too — the picture is black there, the sound plays). **Audio clips draw their waveform** (the source window, peaks decoded once per media). **Wheel**: a plain wheel scrolls time, Shift + wheel scrolls the tracks vertically, Ctrl + wheel zooms. **The playhead** has an 18 px grab zone with a glow that grows as the pointer nears it; drag it to scrub (grab / grabbing cursors). Two track kinds today: video and audio (text tracks come later). The panes have no titles: the thin strip at the top of a pane is its drag grip.

## The Media pane (2026-09-16)

CapCut's layout: a **top strip** of tabs — Media · Audio · Text · Stickers · Effects · Transitions · Captions · Filters · Adjustment · Templates · AI avatar — each with its OWN left sidebar (Media: Import › Media / Subprojects, Yours, Generate, Spaces, Library, Dreamina; Audio: Music / Sound effects / Extracted / Yours; …). Today ONE item is live — **Media › Import › Media**, the pool of the open canvas — every other item is an honest placeholder card ("on the way"); the strip and the sidebars are here so the layout is final. The pool has a **search box** (every word must match the name, `#tag`, `@category`, the node type, or the length such as `12s`), the **funnel** menu (sort by order added / name / length, ascending or descending — "filter by name or date"), a **grid / list** toggle (the list shows size, tags and categories), and Import (which goes to the canvas — files are dropped or generated there). Every control is ONE `studio.setMediaView`; the pool entries carry the cards' tags and categories (`MediaMeta.tags` / `categories`).

## Compound clips (2026-09-16)

CapCut's: select clips (any tracks) and press **Alt+G** (or right-click → *Create a compound clip*, or `studio.makeCompound`). They become ONE clip — hatched, "▣ Compound N · n clips" — on the topmost involved video track, from the earliest start to the last end, holding the clips as a nested timeline (their tracks by name, their starts relative). It moves, trims, splits, duplicates and keyframes as one; the preview plays the nested content at the compound's source second (its opacity and transition fade the whole). **Alt+Shift+G** (right-click → *Ungroup the compound clip*, `studio.explodeCompound`) puts the clips back at the compound's place — on their original tracks when those still exist, else on new ones. The compound's own trim / speed are not pushed into the clips when it explodes. A duplicate gets fresh nested ids.

## Export (2026-09-16)

The **Export** button at the top right (next to Layout) — the whole timeline (inside its In / Out points when set) or the selected clips — as **video + audio**, **video only** or **audio only**; `studio.export` behind it (UI only: it needs the save dialog). Video exports are recorded in REAL TIME from the very compositor the preview uses (`draw.ts` — preview = export by construction) into MP4 (H.264 + AAC) when the WebView can write it, else WebM (VP9 + Opus); a two-minute timeline takes two minutes, the run in Processes shows the seconds and Cancel stops it; on a slow machine frames may drop. Audio-only is an exact OFFLINE mix (every audible clip with its volume, speed and placement) written as a 48 kHz WAV, fast. No ffmpeg anywhere. Keyframed volume is flattened to the clip's base volume in the audio mix; the video path keeps the preview's keyframes.

## The preview

One `<canvas>` the size of the timeline's frame (1080×1920 by default — `studio.setTimelineProps`). Per visible track, bottom to top, the active clip's media element is drawn with its transform, opacity, crop and incoming transition (crossfade / fade from black); text clips are drawn as text. A `requestAnimationFrame` loop advances the transport and keeps each `<video>` in step with its source time (seek on drift; `playbackRate` = clip speed × rate; backwards shuttling seeks frame by frame). The elements' own audio is the mix (volume keyframed; muted while scrubbing). Every element reports a decoder slot — the timeline may hold **two decoders during a transition** (the FP2-4 amendment to I17, logged in chapter 17).

## The honest boundary of "the reference plugin"

Every KERNEL interaction goes through the public `PluginContext` — the pool via `ctx.media.pool()`, URLs via `ctx.media.url`, commands / events / runs / logging / keys via ctx, blobs (freeze frames) via `ctx.storageBlobs("studio:")`. Two app stores are read directly and documented as such: `useProjects` (the active project id — `ctx.project` exists since FP1-6 and is the next cleanup) and `useApp` (the fullscreen slot for `studio.play`, the view for the keyboard listener). The database is opened with `idb` directly (`ctx.databases.open` is the door for the next plugin).

## Honest limits

- The export is real time for video (the browser's MediaRecorder; MP4 only where the WebView writes it, else WebM) and offline for audio — no ffmpeg; no curve speed; the Media pane's catalogues (effects, filters, stickers, transitions, templates, AI avatar) are placeholders.
- Playback accuracy follows the browser's decoders: drift is corrected within 0.12 s; very high rates (8×) skip frames.
- `studio.freezeFrame` captures from the decoder, so it needs the app UI (headless callers get NOT_AVAILABLE).
- The pool is the OPEN canvas (the kernel feed's scope), not the whole project; generated clip lengths are the REQUESTED ones until probed.
