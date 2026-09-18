---
name: bcv-plugin-sequence-node
description: Explains the sequence card of B-Roll Canvas (2026-09-17) — a multi-track timeline that lives on the canvas among the videos it is made of; right-click a card → Edit in sequence ▸ (a new one, or any sequence card by name), double-click the card to make it current, the strip under the canvas and the Studio edit the same document, and a compound made from it in the Studio stays linked; use when working with sequences on the canvas or cutting several videos into one from an agent.
---
<!-- AUTO-SYNCED from src/plugins/sequence-node/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Sequence node

**What it is.** A **sequence card** is a timeline on the canvas. It has tracks, clips, the grade, keyframes — everything the Studio's timeline has — because its document *is* a Studio document (stored in `broll-studio`, tagged `origin { canvasId, nodeId }`). The card shows its clips' posters fanned like a deck, its length, clip and track counts, and a **current** ring when the strip under the canvas shows it.

**Making one.** Right-click a ready video, image or audio card (or a batch) → **Edit in sequence ▸** → **New sequence**: a card appears to the right of the first one with the videos as clips on the main track (audio cards go on the audio track), a video's trim and speed carried over. The strip under the canvas opens on it (Ctrl+R hides / shows the strip). The **+** on the strip makes an empty card in the middle of the view and asks which videos to add (a popup with tiles and checkboxes — the order you tick is the order they land).

**Editing it.** Double-click the card: it becomes the **current sequence** — the strip shows its timeline, the Inspector's preview aside shows its **player** (the Studio's compositor with ⏮ ▶ ⏭). Right-click other cards → **Edit in sequence ▸** and pick a sequence card by name (● marks the current one) to append them; dropping a card ON a sequence card does the same. Wire a video into the card's left port: it joins too. On the strip everything the Studio does works: more tracks, drops of cards from the canvas, split, trim, the grade, compound clips.

**In the Studio.** Media › **Subprojects** lists every sequence made on a canvas as a compound entry (the stacked-cards look, the ▣ badge with its clip count). Drag one onto a Studio timeline: it lands as a **linked compound clip** — edit the sequence on the canvas (or in its own Studio tab: the tabs row lists canvas sequences too, with the stack icon) and every linked compound refreshes; the link is `Clip.linkedSequenceId`. Right-click a linked compound → **Open the linked sequence**.

**Commands** (`seq.*`; an agent reaches them through `commands.list`):

| Command | Params | What it does |
| --- | --- | --- |
| `seq.create` | `nodeIds`, `name?` | a sequence card beside the first video with the videos as clips; current at once |
| `seq.new` | `pos?`, `name?`, `pick?` | an empty card (the strip's +); `pick` (default true) opens the Add videos popup |
| `seq.addTo` | `nodeIds`, `sequenceNodeId?` | append videos / audio to a card's timeline (the current one by default) |
| `seq.setCurrent` | `nodeId` | make a card current: the strip and the Inspector show it |
| `seq.pickVideos` | `sequenceNodeId?` | UI-only: the Add videos popup |

**Honest limits.** Deleting the card keeps its timeline (Media › Subprojects still lists it, marked *card gone*; the Studio's tabs open it). A card cannot be dropped into its own timeline. The card's name and the sequence's name are one (rename the sequence: the tab under the canvas, or `studio.renameSequence`).
