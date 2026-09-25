---
name: bcv-design-timeline-research
description: What CapCut's desktop timeline and preview offer, gathered as one checklist the Studio's timeline is built against; the terms a timeline editor uses; which of these operations the Studio provides as commands.
---

# The Studio timeline — what CapCut's desktop timeline does

> Design reference for the Studio's timeline. This page records what CapCut's
> desktop editor offers on its timeline and preview, gathered from public cheat sheets and guides,
> so the build has one checklist to work from. **Words first:** a *timeline* is the strip of time
> at the bottom of a video editor where clips sit on *tracks* (rows); the *playhead* is the vertical
> line marking the moment shown in the *preview* (the video window); *splitting* cuts a clip in two
> at the playhead; *trimming* shortens a clip from one end; a *ripple* edit moves everything after
> the change so no gap is left; *snapping* pulls a dragged clip to the nearest edge; a *keyframe*
> is a stored value of a property (position, scale, opacity, volume…) at one moment — the editor
> interpolates between keyframes.

## 1. Layout (what the user sees)

- **Media panel** (top left: the pool of clips), **preview window** (top centre: the composition at
  the playhead, with a scrubber), **properties panel** (top right: the selected clip's transform /
  speed / audio / animation), **timeline** (bottom: the tracks).
- The timeline has a **ruler** (time, ticks scale with zoom), the **playhead** (draggable; the ruler
  is clickable), a **main track** (video, no gaps allowed — the "main track magnet" closes them),
  **overlay tracks** above it (video / image / text / sticker / effect), **audio tracks** below.
- **Track headers** (left of each track): hide (eye), lock (padlock), mute (speaker) per track; the
  main track has a "cover" slot.
- **Toolbar** above the tracks: select / split modes, undo / redo, split, delete, delete left / right,
  freeze frame, reverse, mirror, rotate, crop, add marker, and the four toggles: **main track
  magnet**, **auto snapping**, **linkage** (move a video and its detached audio together),
  **preview axis** (hovering the timeline shows that frame in the preview).
- A **zoom slider** (bottom right) + fit-to-window.

## 2. Operations on clips

| Operation | Meaning |
| --- | --- |
| Add to timeline | from the media pool: append to the main track, or drag to any position / track |
| Move | drag along a track or to another track; snapping to clip edges, the playhead, markers |
| Trim | drag either end (the clip's own In / Out change; source range is preserved) |
| Split | cut at the playhead (selected clips, or every track with Split-all) |
| Delete / Delete left / Delete right | remove the selection / the part left or right of the playhead |
| Ripple (close gap) | remove and pull later clips back; the main track does this automatically when the magnet is on |
| Duplicate / Copy / Cut / Paste | at the playhead |
| Speed | constant (0.1× … 100×) or curve (keyframed speed ramp); optional pitch preservation |
| Reverse | play the clip backwards |
| Freeze frame | insert a still of the current frame as a new clip |
| Mirror / Rotate / Crop / Transform | flip H/V, rotate by degrees, crop rectangle, position + scale + opacity |
| Mute / Volume / Fade in-out | per clip audio |
| Detach audio / Extract audio / Restore | separate the audio into its own clip |
| Link / Unlink | keep a video clip and its audio moving together |
| Group / Ungroup, Compound clip | select many, act as one; a compound is a nested sequence |
| Keyframes | on position / scale / rotation / opacity / crop / volume: add, step to previous / next, delete |
| Markers | on the ruler: add, colour, step to previous / next |
| Text / stickers / effects / filters / transitions | overlay clips of other kinds; transitions sit between two adjacent clips |
| Enable / disable a clip | keep it but skip it in playback and export |
| Export | resolution / fps / codec |

## 3. Shortcuts (Windows; Mac swaps Ctrl → ⌘, Alt → ⌥)

The in-app Help → Shortcuts panel is rebindable; these are its defaults as reported by the cheat sheets.

| Group | Action | Keys |
| --- | --- | --- |
| Playback | Play / pause | Space |
| | Shuttle backwards / stop / forwards | J / K / L |
| | Previous / next frame | ← / → |
| | Step back / forward many frames | Shift+← / Shift+→ |
| | First / last frame | Home / End |
| | Previous / next cut point | ↑ / ↓ |
| | Play from In point | Shift+Enter |
| | In point / Out point | I / O |
| Edit | Undo / Redo | Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) |
| | Split / Split all tracks | Ctrl+B / Ctrl+Shift+B |
| | Delete | Delete, Backspace |
| | Delete left / right of the playhead | Q / W |
| | Copy / Cut / Paste / Duplicate | Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+D |
| | Select all / Deselect | Ctrl+A / Alt+X |
| | Select to the left / right of the playhead | [ / ] |
| | Select by clip | Shift+X |
| | Group / Ungroup | Ctrl+G / Ctrl+Shift+G |
| | Compound clip / undo compound | Alt+G / Alt+Shift+G |
| | Activate / deactivate clip | V |
| | Speed panel / Curve speed | Ctrl+R / Shift+B |
| | Extract or restore audio | Ctrl+Shift+S |
| | Volume +0.1 dB / −0.1 dB | Ctrl+. / Ctrl+, |
| Tools | Select mode / Split mode | A / B |
| Timeline | Zoom in / out / fit | Ctrl+= / Ctrl+− / Shift+Z |
| | Zoom with the mouse | Ctrl+scroll |
| | Scroll the timeline sideways | Alt+scroll (Shift+scroll on some builds) |
| | Main track magnet / Auto snapping / Linkage / Preview axis | P / N / ~ / S |
| Markers | Add marker / add with a new colour | M / Alt+M |
| | Next / previous marker | Shift+M / Alt+Shift+M |
| Keyframes | Keyframe panel / add keyframe | Alt+K / Shift++ |
| Transform | Rotate 90° / Flip horizontal / Crop / Reset | R / Ctrl+Shift+F / Ctrl+Shift+C / Ctrl+Shift+R |
| Text | Add text / Confirm text edit | Ctrl+T / Ctrl+Enter |
| Project | Export / Save | Ctrl+E (Ctrl+Shift+E) / Ctrl+S |

## 4. What this app builds

The Studio timeline is a **B-roll assembly editor** built toward a complete CapCut-style editor: every operation above that acts on *time and layout* exists (splits, trims, ripple edits, snapping, links and groups, keyframes, markers, text clips, transitions, compound clips that open in isolation, the export), and every one of them is a **command** an agent can dispatch. The preview window composites the tracks in the browser: video and image clips with transform, opacity, speed, trim and a colour grade; text clips; per-clip audio with volume and mute. Not built: the effect / filter / sticker / template catalogues and the curve-speed editor. The full design is chapter 11 of the architecture guide (`docs/architecture/11-the-studio.md`) and the plugin's own page (`src/plugins/studio/docs/index.md`).

Sources (public cheat sheets): tutorialtactic.com/blog/capcut-shortcuts,
skillademia.com/shortcuts/capcut-shortcuts, filmora.wondershare.com/advanced-video-editing/capcut-timeline,
techpp.com (icons and symbols of the desktop timeline), capcut.com/resource (keyframes, how-to guides).
