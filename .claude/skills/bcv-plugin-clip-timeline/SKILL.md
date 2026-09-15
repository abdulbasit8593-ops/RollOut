---
name: bcv-plugin-clip-timeline
description: Explains the clip timeline of B-Roll Canvas — the panel under the canvas that shows the one selected video card as CapCut-style tracks (captions with the spoken word lit, the picture as a filmstrip with trim handles, the audio waveform) under a ruler with the shared playhead; the ctl.toggle / ctl.seek / ctl.zoom commands; use when trimming a clip on the canvas, following a transcription word by word, or adding a track to the panel.
---
<!-- AUTO-SYNCED from src/plugins/clip-timeline/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Clip timeline (`clip-timeline`)

**In one sentence:** click a video card and its timeline appears under the canvas — captions, picture and sound as three tracks, the playhead the Inspector's preview drives, and the trim handles (the cut used to live in the Inspector's Edit tab).

## Words first
- **Panel** — the plugin's `canvas-bottom` contribution (a new slot, 2026-09-16: a strip under the canvas, above the shell bar, only on the Canvas tab). It renders nothing until exactly ONE video card is selected; the ▾ button collapses it to a thin bar (remembered per user), ▴ brings it back.
- **Captions track** — every word of the card's transcription as a block on the time axis (the Word-timeline card's own words, or those of the card that transcribed this video — matched by `sourceNodeId`, the newest wins). The word being spoken is lit and named in the header; click a word to jump there.
- **Video track** — the clip as a filmstrip (its poster repeated) with the **trim handles**: drag the In or Out edge; the preview follows live and ONE `trim.set` lands on release (one undo step). The parts outside the trim are shaded.
- **Audio track** — the waveform (decoded once per clip, cached; a clip over four minutes or 120 MB shows "too long to decode").
- **Playhead** — the shared one (`usePlayhead`): the Inspector's preview reports its time, so open the Inspector to see it run; a click or drag on the ruler or a lane seeks the preview. The strip scrolls to keep it in view.
- **Zoom** — Ctrl + wheel about the cursor, the +/− buttons, or Fit; a plain wheel scrolls sideways (the strip is horizontal).

## Commands (`docs/handbook/command-catalog.md` has the rows)
`ctl.toggle {open?}` · `ctl.seek {sec}` (the shared playhead — the preview jumps) · `ctl.zoom {pxPerSec? | factor? | fit?}`.

## Honest limits
- One clip at a time — the panel follows the selection; several selected cards hide it.
- The playhead only runs while a preview is mounted (the Inspector, or fullscreen). Without one, the timeline is a picture you can seek on: the next preview starts where you left it.
- The filmstrip repeats the poster; real per-second frames would cost a decode per tile (later).
- No editing beyond the trim: speed sits in the Inspector's Adjust panel; cuts, layers and effects are the Studio tab's.
