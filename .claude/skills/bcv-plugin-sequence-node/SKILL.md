---
name: bcv-plugin-sequence-node
description: Explains the sequence card of B-Roll Canvas — a multi-track timeline that lives on the canvas among the videos it is made of; right-click a card → Edit in sequence ▸ (a new one, or any sequence card by name), double-click the card to make it current, the strip under the canvas and the Studio edit the same document, and a compound made from it in the Studio stays linked until it is edited inside; use when working with sequences on the canvas or cutting several videos into one from an agent.
---
<!-- AUTO-SYNCED from src/plugins/sequence-node/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Sequence node

## Purpose

The canvas is the thinking and generating brain of the app: models and providers are nodes on it, and clips appear there while they are still generating. A **sequence card** lets the user make a fast, on-the-spot edit right where the clips are — put one clip over another as B-roll, order a few clips, trim them — without leaving for the Studio. The Studio remains the main editor and its timeline THE main timeline; a sequence card is the quick sketch beside the material.

We want a sequence card to be a real timeline (tracks, clips, the grade, keyframes — everything the Studio's timeline has), to be edited in two places without drifting (the strip under the canvas and the Studio tab), and to reach the Studio's main timeline as a *subproject*: a compound clip that follows the canvas sequence until the user opens it in the Studio and edits the clips inside — from that first edit on, the compound is its own composition.

We achieve this with ONE timeline engine: the card's document IS a Studio document (stored in `broll-studio`, tagged `origin { canvasId, nodeId }`), created through the Studio's store and edited through `studio.*` commands. The plugin adds the node type `seq.sequence`, the `sequence` data type, five `seq.*` commands, rows in a card's right-click menu (`ctx.nodeMenus.add`), the Inspector's preview for the card (`ctx.inspector.registerPreview` — the Studio's player), and one automatic gesture: a video wired into the card's left port joins its timeline.

## What it is

A **sequence card** is a timeline on the canvas. It has tracks, clips, the grade, keyframes — everything the Studio's timeline has — because its document *is* a Studio document. The card is portrait (280 × 360): its header shows its name and a **current** chip when the strip under the canvas shows it; under it, its clips' posters fanned like a deck (up to five, at the sequence's own shape — a 16:9 sequence fans landscape cards), a bar per track, and its length, clip and track counts. The deck is laid out from the card's size, so it is never cut. An empty sequence shows **Add videos**; a card whose document is gone shows **Rebuild the timeline**: a click gives it an empty document again (the same card, a new sequence id).

The card is drawn by the canvas's node shell (the node standard): the plugin declares the box, the header, the note badge and the ports in its manifest, and draws only the deck, the lanes and the facts line (`SequenceStill` while the card rests, `SequenceLive` while it is selected or hovered — the same picture, plus the buttons and the double-click). What the card shows comes from one **plugin fact**, `seq.summary`: a single subscription to the Studio's documents and one to the current card serve every sequence card on the canvas, so an edit in the Studio re-renders only the card it changed, and the Studio's playhead moving re-renders none.

## Making one

Right-click a ready video, image or audio card (or a batch) → **Edit in sequence ▸** → **New sequence** (`seq.create`): a card appears to the right of the first one with the videos as clips on the main track (audio cards go on the audio track), a video's trim and speed carried over; it is selected and current at once, and the strip under the canvas opens on it (Ctrl+R hides / shows the strip). The **+** on the strip makes an empty card in the middle of the view (`seq.new`) and asks which videos to add (`seq.pickVideos`: a popup with tiles and checkboxes — the order you tick is the order they land). Cards are named "Sequence 01", "Sequence 02" … unless you name them.

## Editing it

Double-click the card (`seq.setCurrent`): it becomes the **current sequence** — the strip shows its timeline, the Inspector's preview aside shows its **player** (the Studio's `Preview` with ⏮ ▶ ⏭; it drives playback only while the canvas shows and the card's document is the active one — one driver app-wide). Right-click other cards → **Edit in sequence ▸** and pick a sequence card by name (● marks the current one) to append them (`seq.addTo`); dropping a card ON a sequence card does the same (the canvas's drag handler, `onNodeDragStop` in `src/canvas/flowHandlers.ts`, dispatches `seq.addTo` by name — it never imports this plugin). Wire a video into the card's left port: it joins too (`canvas.edgeCreated`). Right-click the card itself: **Open this sequence**, **Add videos…**, **Open in the Studio**. On the strip everything the Studio does works: more tracks, drops of cards from the canvas, split, trim, the grade, compound clips.

## In the Studio

Media › **Subprojects** lists every sequence made on a canvas as a compound entry (the stacked-cards look, the SEQUENCE ribbon, the ▣ badge with its clip count). Drag one onto a Studio timeline: it lands as a **linked compound clip** — edit the sequence on the canvas (or in its own Studio tab: the tabs row lists canvas sequences too, with the stack icon) and every linked compound refreshes; the link is `Clip.linkedSequenceId`. Right-click a linked compound → **Open the linked sequence**. Double-click the compound to open it in isolation and edit the clips inside: the first edit inside cuts the link — the compound and the canvas sequence are different things from then on.

## Commands

`seq.*`; an agent reaches them through `commands.list`:

| Command | Params | What it does |
| --- | --- | --- |
| `seq.create` | `nodeIds`, `name?` | a sequence card beside the first video with the videos as clips; current at once (one undo step) |
| `seq.new` | `pos?`, `name?`, `pick?` | an empty card (the strip's +); `pick` (default true) opens the Add videos popup |
| `seq.addTo` | `nodeIds`, `sequenceNodeId?` | append videos / audio to a card's timeline (the current one by default; NOT_FOUND when there is none) — through `studio.addClips` / `studio.dropClips`, one step in the Studio's history |
| `seq.setCurrent` | `nodeId` | make a card current: the strip and the Inspector show it (`studio.openCanvasSequence` + `inspector.reveal`) |
| `seq.pickVideos` | `sequenceNodeId?` | UI-only: the Add videos popup |

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The sequence card is its own core plugin (`sequence-node`, namespace `seq`) that IMPORTS the Studio's stores on purpose; its document is a Studio document tagged with the card | One timeline engine — two would drift; the Studio's commands, history and player work on the card's document unchanged | A node type inside the Studio plugin; a copy of the timeline model |
| The Studio duck-types a sequence card on `data.sequenceId`, never on the type id; the canvas's drag handler (`flowHandlers.ts`) dispatches `seq.addTo` by name behind `hasCommand` | Neither core nor the Studio may name this plugin; disabling it removes the door | A type literal in the Studio or the canvas |
| Menu rows come through `ctx.nodeMenus.add`, the preview through `ctx.inspector.registerPreview` | A contribution, never a type literal in the canvas menus (`canvasMenus.ts`) / InspectorPanel | `hasCommand` checks in core for every row |
| ONE row, "Edit in sequence ▸", whose flyout lists a new sequence and every sequence card of this canvas (● = the current one) | Appending to a named card must not need making it current first | Two rows ("new" / "add to current") |
| A compound made from a canvas sequence is LINKED (`Clip.linkedSequenceId`); a store subscription refreshes its nested tracks without a history step; cycles and self-links are skipped; a clip that is open in isolation is skipped | Changes on either side show on the other; a refresh under the user's hands would throw an edit away | Live resolution through other documents; a copy that never updates |
| The FIRST edit inside an opened compound CUTS the link; opening and closing unchanged keeps it | Once the clips inside are edited in the Studio, the compound and the canvas sequence become two different things | Detaching on open; merging both sides |
| The Inspector plays the sequence (the Studio's `Preview`, active only on the canvas and only for the active document); the strip has no player | One driver app-wide; the Inspector IS the video player | Two players |
| A card whose document is gone shows "Rebuild the timeline" and gets an EMPTY document again (the same card, a new id) — never a dead card | Closing a Studio tab must not kill the card; a card must always be usable | Deleting the card with its document |
| The card is a fixed portrait 280 × 360 on the node shell, and the deck is laid out from the box (`deck.ts` `deckLayout`) at the sequence's own ratio | A deck reads as "a stack of clips" at a glance; a layout from the box is never cut, whatever size an older card was saved at | Fixed poster widths (they cut the deck on older 320 × 196 cards); a landscape card |
| What the card shows is the plugin fact `seq.summary` (`facts.ts`: one subscription to the Studio's documents, compared by identity, and one to the current card) | The Studio's store takes every transport commit, selection and view change as well as the documents; a selector per card re-ran on every write | A `useTimeline` selector per card |
| "Current" is a header chip (`seq.chips`) | One ring per card is the selection's; a word says it plainly | A second glow ring |
| The card's name and the sequence's name are one: renaming the sequence renames the card (a background patch, the rename's undo step is the Studio's) | Two names for one thing would drift | A separate card label; the card reading the document's name behind the header's back |
| The Add videos popup is the app's dialog (`ctx.ui.dialog`) with tiles, checkboxes and the tick order | Every prompt in the app's own style, closable by ×, Escape and a click outside; the order matters for a timeline | A browser prompt; an unordered multi-select |
| The popup's tiles show what the card shows (`cardMediaOf`) through `CardPicture` at the thumbnail tier, under an owner of their own (`seq.picker:<id>:<useId>`) | One picture pipeline; the card on the canvas keeps its own need | The 1280 poster per tile |
| `seq.setCurrent` selects the card, opens the strip on its document and reveals the Inspector's preview without the subpanel | One gesture puts the timeline and the player in front of the user | Opening the Studio tab |

## Honest limits

- Deleting the card leaves its timeline in `broll-studio` until the canvas is next opened (Media › Subprojects shows it as *CARD GONE* meanwhile); the sweep on canvas open (`cleanupStaleCardSequences`, once per canvas per session, in an idle slice) removes orphans — a card deleted after its canvas was swept leaves its timeline until the next session.
- A card cannot be dropped into its own timeline.
- The card's name and the sequence's name are one when you rename the SEQUENCE (the tab under the canvas, or `studio.renameSequence`): the card follows. Renaming the card itself (the Navigator, `node.rename`) does not rename its sequence, and the card takes its sequence's name back the next time that document changes or the canvas opens.

