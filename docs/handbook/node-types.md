---
name: bcv-handbook-node-types
description: The node-type and data-type registries of B-Roll Canvas — what a node-type manifest declares, the core data types and unions, the one connection rule (connectionVerdict), capacity, the legal-connections table, nodes.describe, executors, the unknown-type placeholder, and what a third-party node type can and cannot do; use when adding a node type, wiring nodes as an agent, or reading edgeRules.
---

# Node types and data types

## Purpose

A **node type** is one kind of card on the canvas — a media card, a generator, a result, a text note, a transcriber. Every node type is described by a small JSON object, a **manifest**, that the kernel keeps in a **registry** (a module that holds the manifests and answers questions about them). The manifest says which *ports* (handles) the card has, what *data type* flows through each, how many wires a port may hold, what a fresh node's data looks like, what an agent should know, and how the app draws it.

What we want from this: the rules of wiring — "what may connect to what" — are computed from the manifests instead of being written as `if (type === "…")` code. A plugin then adds a card by shipping a manifest and a component; an agent learns the cards and the rules from one query (`nodes.describe`) before it wires anything; and a card whose plugin is missing still renders, keeps its data and its edges, and never crashes the canvas.

How we get it: the shapes are zod schemas in `src/kernel/protocol/manifests.ts`; the registries are `src/kernel/registry/nodeTypes.ts` and `dataTypes.ts` (DOM-free, store-free); the app's rulebook `src/canvas/edgeRules.ts` keeps its old function names but calls the registry's `connectionVerdict` inside; React Flow's node-type table is built from `listNodeTypes()` and serves the node shell as its `default` (the I20 placeholder path).

## Words first

- **Node type** — the string in `CanvasDoc.nodes[].type`: `asset`, `genImage`, `genVideo`, `text` (core), `flow.imageGen`, `flow.videoGen` (the Google Flow provider), `py.audio`, `py.transcribe`, `py.transcript` (python-models), `seq.sequence` (sequence cards). A plugin's types carry its namespace; core types stay bare. A retired id may resolve as an **alias** of a live type for one schema version (`imageGen` → `flow.imageGen`), invisible to listings.
- **Manifest** — a plain JSON object that describes one node type. Shape: `NodeTypeManifestSchema` (strict — a typo is an error, not ignored).
- **Port** — one handle on a card. It has an `id` (`ref`, `frameFirst`, `out`, `note`, `note-out`), a `direction` (`in` = target, `out` = source), a `dataType`, and a `capacity` (`1` or `"many"`).
- **Data type** — what flows through a port. Core: `image`, `video`, `media` (= image *or* video — a generator's ref input), `audio`, `asset` (= image *or* video *or* audio — a media card's output), `annotation` (a text note). Shape: `DataTypeManifestSchema`; registered in `src/canvas/dataTypes.ts`.
- **Union** — one type name that stands for several concrete ones (`accepts: [...]`). A *port* may be a union (it accepts any member); a *source* must resolve past a union to one concrete type.
- **Predicate** — a small yes/no function a port names by id when JSON alone cannot express its rule (`flow.videoRefsAllowed`).
- **System port (kernel-owned)** — a port only the kernel writes edges on: a generator's `out`, a result card's `in`. The manifest field is `system: true`.
- **Slot** — the label an edge into a frame port carries in its data (`slot: "first"` / `"last"`), which the app reads (`slotEdgeOf`). The manifest says which port carries which slot.
- **Verdict** — the answer to "may this connection be made?": `{ valid, reason, kind, targetHandle, slot }`. `reason` is what `canvas.connect` tells an agent when it refuses.
- **Capacity conflict** — what happens when a port already holds as many edges as it may.
- **Executor** — the code that RUNS a plugin's node when the user clicks Run; registered beside the manifest.
- **Snapshot** — an undo checkpoint (one user action = one snapshot). **Microtask** — a tiny job that runs right after the current step, before the screen redraws. **Cascade** — one deletion pulling others with it. **Characterization test** — a test that records what the code does, so a rewrite can prove nothing changed.

## Where things live

| Thing | File | Why there |
| --- | --- | --- |
| the schemas | `src/kernel/protocol/manifests.ts` | every shape is a zod schema with `.describe()` on each field, so agents and the Docs Hub can read them |
| the registries | `src/kernel/registry/nodeTypes.ts`, `dataTypes.ts` (barrel `index.ts`), `executors.ts` | kernel: DOM-free, store-free, testable in Node |
| the card contract (`ui`) and its geometry | `src/kernel/protocol/nodeUi.ts` (the schema, `NOTE_IN`, `matchesCond`), `src/kernel/registry/nodeGeometry.ts` (`sizeFor`, `bodyRect`, `portLayout`, `sizeDeps`) | pure JSON + pure maths: the canvas turns the numbers into React Flow's box and handles; no DOM, no React Flow |
| the node factory (the ONE writer of a declared node's `width` / `height` / `measured` / `handles`) | `src/canvas/createNode.ts` (`createNode`, `withGeometry`, `normalizeNodes`, `stripDerived`, `handlesFor`, `rendersOnShell`) | app side: it turns the pure numbers into React Flow's shape (`handles` are React Flow's `NodeHandle`, and the kernel never imports @xyflow) |
| the four core node manifests (`asset`, `genImage`, `genVideo`, `text`) | `src/canvas/nodeManifests.ts` | app side; the two GENERATOR manifests are BUILT by the gen-kit factory (`src/plugins/gen-kit/nodeTypes.ts`) from the provider's `models.json` and registered by the provider plugin (see [generation-providers.md](generation-providers.md)) |
| the six core data types | `src/canvas/dataTypes.ts` | same |
| the rulebook | `src/canvas/edgeRules.ts` | the exported functions keep their signatures; inside they call `connectionVerdict` |
| the component table | `src/canvas/nodeComponents.ts` | maps `ui.component` names to React components; rebuilds on `onNodeTypesChanged`; routes a type to the node shell exactly when `rendersOnShell` (`ui.size` + `ui.header`) |
| the node shell | `src/canvas/shell/` — `NodeShell.tsx`, `Ports.tsx`, `Header.tsx`, `Badges.tsx`, `NodePopover.tsx`, `nodeLive.ts`, `lod.ts`, `stillBodies.tsx`, `icons.ts`, `LegacyFrame.tsx`, `types.ts`, `autoHeight.ts` | the ONE component that draws a declared card: box, ring, header, ports, badges, status pill, media layer, tiers; bodies register by name like any component |
| the teaching card | `nodes.describe` (`src/commands/defs/nodes.ts` → `describeNodeTypes`) | an agent asks before it wires |

## A manifest, field by field

```json
{
  "id": "flow.videoGen",
  "name": "Video generator",
  "category": "generators",
  "defaultInPort": "ref",
  "ports": [
    { "id": "note",       "dataType": "annotation", "direction": "in",  "capacity": "many", "label": "Note" },
    { "id": "ref",        "dataType": "media",      "direction": "in",  "capacity": "many", "label": "Ingredients", "predicate": "flow.videoRefsAllowed" },
    { "id": "frameFirst", "dataType": "image",      "direction": "in",  "capacity": 1,      "label": "First frame", "slot": "first" },
    { "id": "frameLast",  "dataType": "image",      "direction": "in",  "capacity": 1,      "label": "Last frame",  "slot": "last" },
    { "id": "out",        "dataType": "video",      "direction": "out", "capacity": "many", "label": "Results", "system": true }
  ],
  "defaults": { "prompt": "", "videoModel": "<the provider's declared default>", "mode": "frames", "durationSec": 8, "batch": 1 },
  "models": [ { "id": "…", "label": "…", "tier": "standard", "capabilities": { … } } ],
  "agent": { "description": "Turns a prompt (plus references) into N video results…", "paramsHint": "data.prompt, data.videoModel …" },
  "ui": {
    "component": "GeneratorLive", "still": "GeneratorStill",
    "size": { "mode": "fixed", "w": 440, "h": 212 },
    "header": { "variant": "bar", "icon": "FilmSlate", "title": "displayName", "chipsFn": "gen.modelChip" },
    "status": { "pill": "none" },
    "badges": ["note"],
    "ports": {
      "ref":        { "caption": "Refs", "click": { "command": "gen.addReferenceUploads", "nodeParam": "genId" }, "activeWhen": { "field": "mode", "equals": "ingredients" } },
      "frameFirst": { "caption": "1", "click": { "command": "gen.setFrameUpload", "nodeParam": "genId", "params": { "slot": "first" } }, "activeWhen": { "field": "mode", "equals": "frames" }, "showFilled": true },
      "frameLast":  { "caption": "2", "click": { "command": "gen.setFrameUpload", "nodeParam": "genId", "params": { "slot": "last" } }, "activeWhen": { "field": "mode", "equals": "frames" }, "showFilled": true }
    },
    "minimapColor": "#2dd4bf",
    "dock": { "icon": "Clapperboard", "label": "Video Gen", "group": "generate", "order": 20, "command": "canvas.addGenerator", "params": { "kind": "flow.videoGen" }, "draggable": true }
  }
}
```

- `defaultInPort` — where a connection **without** a target handle lands (React Flow can hand us `targetHandle: null`). The video generator has one (`ref`, when its catalog allows references at all); the others need a handle.
- `predicate` — the **id** of a small function registered in code next to the manifest (`registerConnectionPredicate(id, fn)`; `unregisterConnectionPredicate(id)` when its plugin deactivates). JSON cannot hold a function, so the manifest names it and the registry calls it with `{ source, target, sourceType, targetPort }`. The id is **namespaced per provider** (`<ns>.videoRefsAllowed`) — two providers never clobber each other's rule. The one that exists is CATALOG-driven: a *video* may enter `flow.videoGen.ref` only when the SELECTED model's `models.json` capabilities allow video references AND the node is in **Ingredients** mode (a node without a model / mode is judged by the provider's declared defaults).
- `resolveType: { fromData: "kind" }` — on the media card's `out` port (type `asset`): the real data type is read from the node's data at connection time (`data.kind` = `image`, `video` or `audio`). The value counts only when it names one of the union's members: no `kind`, an empty one, or `"annotation"` leave the port at `asset` — and an unresolved union source is **never** accepted (rule 5 below).
- `slot: "first"` / `"last"` — on the two frame ports: the `FlowEdgeData.slot` every edge into that port carries. The registry hard-codes no handle names; it reads the slot from the manifest and, the other way round, finds the port from an edge's slot (`targetPortOf`).
- `system: true` — a **kernel-owned** port. Users and agents cannot connect to it; only the kernel writes edges on it (the *result* edge from a generator's `out` to a result card's `in`, not deletable). Both ends of a result edge are system ports: `flow.imageGen.out`, `flow.videoGen.out`, `genImage.in`, `genVideo.in`. `nodes.describe` leaves them out.
- `defaults` — exactly the data a fresh node starts with; `defaultsFor(type)` returns a fresh copy every time. Never status or ids.
- `models` — a GENERATOR's selectable models (id, label, tier, capabilities), straight from the provider's catalog; app ids only, never wire ids. `nodes.describe` passes it through so an agent learns what `data.model` / `data.videoModel` may legally be.
- `ui.component` — the **name** of the React component. The kernel never sees React; `src/canvas/nodeComponents.ts` maps names to components and builds React Flow's `nodeTypes` table from `listNodeTypes()`, with `default` → the node shell (its placeholder path).
- `ui.minimapColor` — a CSS colour, or `{ fromData: "avgColor", fallback: "#4a4a4a" }`. An unknown type is neutral grey (`minimapColorFor`).
- `ui.dock` (optional) — a button in the **bottom dock**: `{ icon, label, group, order?, command, params?, draggable? }`. `icon` is a lucide name the host resolves (`src/sidebar/icons.ts`); `group` is a kebab id — buttons of one group sit together between dividers (`tools` · `generate` · `import`); `command` is what a click dispatches with `params` (a namespaced command name, validated); `draggable: true` lets the user drag the button onto the canvas — the command then receives `pos` too, so it must accept one (`canvas.addGenerator` does). The dock renders ONLY these declarations plus its own Select and Hand tools (`src/canvas/dockItems.ts`, `DockBar.tsx`): the provider's generators declare theirs through the gen-kit factory, Note and Import in `src/canvas/nodeManifests.ts`. Users hide / reorder buttons in Settings → Dock items (`kernel.dockItems`, written via `settings.set`).

## The card contract: `ui.size`, `header`, `status`, `media`, `ports`, `badges`

The `ui` section is ONE schema, `NodeUiSchema` in `src/kernel/protocol/nodeUi.ts`. Beyond `component`, `minimapColor` and `dock` it declares how the card is drawn, so the canvas shell, the geometry, the status pill and the media layer all read the same JSON. Every field below is **optional**: an installed apiVersion-1 plugin whose manifest names only `component` keeps loading. (The canvas starts reading these fields as each card family moves onto the node shell; until then they are declarations only.)

- `ui.still` — the name of a pure STILL body component (no store, no effects); `ui.component` is then the LIVE body. Absent = the shell's generic still.
- `ui.size` — how big the React Flow box is (the box IS the visual card). `fixed {w, h}` and `auto {w, minH, maxH}` size the WHOLE box; `media` and `buckets` size the PICTURE, and `chrome {top?, bottom?}` rows plus a `bar` header (28 px) are ADDED. `switch {field, cases, default}` picks one of those by a data field (an asset's `kind`).
  - `media {area, maxLong, minShort, ratio}` — the equal-area rule: w*h is about `area` at the media's ratio, the long edge at most `maxLong`, the short edge at least `minShort`. With area 56000, 330, 120: 9:16 → 177×316, 16:9 → 316×178, 1:1 → 237×237.
  - `buckets {ratio, buckets: [{minRatio, w, h}]}` — the bucket with the largest `minRatio` ≤ the ratio wins. Today's media cards are two buckets: 172×330 below ratio 1, 272×189 from 1.
  - A `ratio` comes from `fromData` (two positive numbers, e.g. `["width","height"]`), else `aspectField` (`"9:16"`), else `pending` (a box while a card is processing) or the `fallback` ratio; it is clamped into `clamp` (default [0.4, 2.5]).
- `ui.header` — `{variant: bar | overlay | none, icon?, title?, chips?, chipsFn?, tone?}`. `icon` is a Phosphor icon NAME the host resolves; `chips` are declarative (a static `label`, or `fromData` with a `format`, shown `when` a condition holds); `chipsFn` is the id of a pure chips function registered in code (`registerChipsFn(id, fn)`, like a predicate) for chips JSON cannot express; it receives the node and the card's plugin facts (`facts.ext`), so a chip can follow a registry (a generator's "2 running").
- `ui.status` — `{pill: problems | always | none, orphan?, verb?, plate?}`: which status pill the shell draws. The status itself comes from the run registry; old `data.status` words are read once by the status reader, never mapped by a manifest.
- `ui.media` — `{picture: poster | self | deck | none, hover: video | none, wave?, fit?, grade?}`: where the card's picture comes from and whether it plays on hover.
- `ui.ports` — presentation of DECLARED ports, keyed by port id: `caption`, `click {command, nodeParam, params?}` (a port click dispatches a command), `activeWhen` (a condition; false = a GHOST that keeps its slot, so a mode toggle never moves an anchor), `showFilled`. It never adds a port.
- `ui.badges` (note, stack, like, pick, fullscreen), `ui.tags` (chips on a picture's corner), `ui.liveOn` (select, hover, edit).
- A condition (`DataCond`) is `{field, equals | oneOf | truthy}` — exactly one test; `matchesCond` evaluates it. It is the only logic a manifest holds.

How a declared box reaches the canvas: `src/canvas/createNode.ts` is the ONE writer of a node's `width`, `height`, `measured` and `handles` for every type whose manifest declares `ui.size`. `createNode(type, pos, data?)` makes a new card (the manifest's defaults under `data`); `withGeometry(node, content?)` re-derives after a change and hands the same object back when nothing moved; `normalizeNodes` runs it over a whole canvas. The canvas store calls them on every path: `loadDoc` stores `normalizeNodes(doc.nodes)` (still one write, rev 0), `updateNodeData` re-derives when the patch touches a field `sizeDeps` names, `mutate` re-derives every added or changed node, `duplicateSelected` normalizes its clones, undo / redo normalize the snapshot they restore, and a node type registered or removed while a canvas is open re-normalizes it as a background patch (no undo snapshot; a node whose type stops declaring its size drops its in-memory `handles` + `measured`, because React Flow re-reads `node.handles` on every change of the node and would keep its edges on the old ports). In memory a declared node also carries `measured` = the same box (React Flow 12.11 then skips its mount-time re-measure) and, when the type renders on the node shell (`ui.size` + `ui.header`), `handles` from the same `portLayout` the shell draws its ports from, so edges draw on frame 1. `serialize()` saves neither (`stripDerived`). A type with no `ui.size` and an unregistered type (I20) are never touched. `tests/nodeGeometry.load.test.ts` and `tests/nodeStandard.sizes.test.ts` (with the neutral test types in `tests/fixtures/geometryTypes.ts`) hold these rules.

Port geometry (`portLayout`, pure): an annotation in-port sits at the TOP centre, other in-ports on the LEFT edge, out-ports on the RIGHT; each side stacks in declaration order around the body's middle, 28 px apart, 12 px ports, integer coordinates. The note anchor is ONE export, `NOTE_IN` — every manifest imports it.

## The node shell: one component draws every declared card

A type whose manifest declares `ui.size` AND `ui.header` renders through ONE component, `NodeShell` (`src/canvas/shell/`); the table routes it there by `rendersOnShell`, the same test that gives its nodes declared `handles`. Its `ui.component` is then its **LIVE** body and `ui.still` its **STILL** body (`BodyProps` / `LiveBodyProps` in `shell/types.ts`: the node's id, type, data, manifest, `box`, `body` rect, graph `facts`, status view and selection; a live body also gets `popover`, `setEditing` and `enteredBy`). The shell draws everything else, so a body never draws a header, a name, a handle, a badge or a status word:

- **The box and the ring.** `.ns` is 100 % of React Flow's box (the declared size); `.ns-card` clips with `contain: strict` over the average colour, and its hairline is its own 1 px border (painted before its layers, so none covers it; the layers keep the box's coordinates, pulled out by the border's width, and the clip hides their outer pixel); the selection ring is `.react-flow__node.selected > .ns::after` (a gap of `--ring-gap`, then 2 px).
- **The header** (`Header.tsx`): `bar` (a 28 px row) or `overlay` (over the bottom of the picture). The icon is a Phosphor NAME resolved by `icons.ts` (per-icon imports); the title is `displayName(node)` (or the type name for `title: "typeName"`); chips are the declarative `chips` of the manifest (`chipText`: a label, or a data field as text / duration / count / speed / upper, shown `when` a condition holds) then those of the chips function; the status pill (`StatusPill`, card variant, `ui.status.pill`) sits at its end.
- **The ports** (`Ports.tsx`, the ONLY `<Handle>` renderer): inline `left` / `top` from `portLayout` — the same numbers as `node.handles` — with two classes, `port-in` / `port-out`, coloured by the resolved data type (`--port-<type>` tokens, else the colour of the data type). A ghost (`activeWhen` false) is declared but never mounted; a system port mounts only while an edge uses it and is never connectable; `ui.ports.click` dispatches its command; a caption shows on live cards. Ports show when connected, on a live card, or while an arrow is dragged (`.react-flow.connecting`).
- **Badges** (`Badges.tsx`): note and stack from the graph facts; like / pick / fullscreen are buttons on live cards only (a still card that is liked or picked shows a mark drawn by CSS).
- **Media**: `CardMedia` from `cardMediaOf(node)` when `ui.media` shows something — a shell layer, so a still ↔ live swap never remounts the picture.
- **Tiers** (`nodeLive.ts`): a card is LIVE while dragged, with a popover open, edited, selected (only while at most `LIVE_SELECT_MAX` = 8 cards are) or hovered through the ONE hover intent (150 ms of stillness after a real move, never mid-gesture); it lingers 300 ms. Otherwise it renders its STILL body — pure (no store import, no hook but `useMemo`, no `<textarea>` / `<select>` / `<video>`), in a still-only file (`*Still.tsx`), and a whole still card is at most 16 elements. No `ui.still` = no body (the picture alone, or the header alone).
- **Popovers** (`NodePopover.tsx`): floating chrome (a model picker, a menu) opens through `popover.open(anchor, render)` — a portal into `.canvas-stage-main`, closed by a gesture or an outside press; it keeps the card live.
- **The level of detail** (`lod.ts`): `lod-low` on the React Flow root, written imperatively from the SETTLED zoom with the hysteresis of the picture tiers (`isLowZoom`: below 0.25, back above 0.32); CSS hides header, badges, tags, body and ports and keeps the box, the ring and the colour. No React render per flip.
- **The one measured size**: the live body of an `auto` card reports its content height (the body's ROOT sizes to its content, never 100 %); `commitAutoHeight` clamps it through `withGeometry` as a background patch, never mid-gesture. A still card is never measured: it shows its last committed height.
- **A placeholder** (no manifest, I20) keeps its stored box (else 240 × 132), a bar header with the type id, ports from the handles its stored edges name (never connectable), and the `UnknownStill` / `UnknownLive` bodies (`src/canvas/nodes/UnknownStill.tsx` / `UnknownNode.tsx`).
- **LegacyFrame** (`legacyFramed(component)`): how an installed apiVersion-1 node type renders once only the shell remains — its stored box, the ring, the ports of its manifest, its component inside.

Which bundled types are on the shell: the **text note** (`text`: `auto` {w 220, minH 72, maxH 480} — the one measured type; a note-toned bar header "Text note"; no status pill; its `note-out` port on the right edge; the still `NoteStill` draws the text clamped to the lines its box holds, the live `TextNode` is the textarea, committing `canvas.setNodeParams { patch: { text } }` once per typing pause or on blur through `useDraft` (`src/ui/useDraft.ts`) — one pause, one undo step), the **media card** (`asset`: size `switch` on `kind` — video / image take today's buckets, landscape 272 × 189 from ratio 1, portrait 172 × 330 below it, 170 × 236 while the probe has not measured the file, and a sound file 300 × 150; an overlay header with the file name and a duration chip for video / audio; a `problems` status pill — a probe in flight, a file that could not be read — through the legacy read adapter; `media { picture: "poster", hover: "video", grade: true }`, so CardMedia draws the thumbnail / poster tier, the hover clip after the intent revealed on its first frame, the grade, a sound file's persisted waveform and the repair of a failed picture; badges note / like / stack; tags uploaded / session / dup; no still body — a still card is its picture — and the live `AssetLive` is only its tooltip; every creator goes through `createNode("asset", …)` and the probe passes no size), the **generated results** (`genImage` / `genVideo`: `buckets` by the REQUESTED `aspect` — today's table, 16:9 276 × 155, 4:3 248 × 186, 1:1 220 × 220, 3:4 186 × 248, 9:16 176 × 313, no aspect = 9:16 — so the card never moves when its bytes arrive; an overlay header with the result's name, a video's duration chip and the `gen.modelChip` chips function — the model's label from the ACTIVE provider's catalog, shown only while the card has no bytes; `status { pill: "problems", orphan: "interrupted", plate: true }` — the PLATE covers the picture while the take is queued, generating, failed (with the provider's reason), cancelled or interrupted, a static glyph and words, with Cancel (`run.cancel`) on a live card, and the header's pill steps aside while it shows; `media` — an image its own bytes (`self`), a video its poster with the clip on hover; the grade; badges note / like / pick / fullscreen / stack, the buttons only on a live card with media; the `generated` tag once it has bytes; `is-dimmed` for an unpicked take; ONE live body `ResultLive`, only the prompt as its tooltip; the Run creates every card through `createNode`), the **generators** (`flow.imageGen` / `flow.videoGen`, built by the gen-kit factory: a fixed 440 × 212 box with the settings pill INSIDE it; a bar header — the Image / FilmSlate icon, the name derived from the prompt, and the `gen.modelChip` chips function, which shows the model's label from the ACTIVE provider's catalog and, while the generator has runs in flight, "2 running" / "1 queued" from the plugin fact `gen.runs` (`src/plugins/gen-kit/genRuns.ts`: the Run records which generator a run works for at `onRun`, the run registry's batch listener re-counts); NO status pill — a generator is never a run's node, so Run stays clickable while a batch works; the note badge; the reference ports' presentation — `Refs` with a click that opens the reference picker, and on the video kind the two frame slots `1` / `2` (filled when an edge holds them) — where the other mode's ports are GHOSTS, so a Frames ⇄ Ingredients toggle moves no anchor and needs no re-measure; ONE still body `GeneratorStill` — the prompt clamped to the lines its box holds, in the live textarea's metrics, and the settings as one static line — and ONE live body `GeneratorLive` — the prompt textarea committing `canvas.commitPrompt` on blur, "@" offering the references, the actions row (references chip, prompt library, Copy, Delete, Run = `gen.run`) and the settings pill (batch, model, the video's duration, aspect, the video's mode — each a `canvas.setNodeParams`), every menu opened through the shell's `NodePopover`; the kind follows the manifest's out port; every creator — the store's `addGenNode`, `canvas.addGenerator`, the "+" menu, the spawners, the Documents builder — goes through `createNode`, and an old save's 320 / 380 width loads as the declared box) and the I20 placeholder. The other families follow in their own steps (tests/nodeStandard.manifest.test.ts `LEGACY_UNTIL_FAMILY`).

The gates: `tests/nodeStandard.manifest.test.ts` (every name a manifest gives resolves; a sized type declares header and status; the `LEGACY_UNTIL_FAMILY` ratchet), `tests/nodeStandard.grep.test.ts` (the rules of the card folders — no `<Handle>` outside Ports.tsx, no `rf-selected`, no note / stack / LOD helpers, no whole-graph reads, no media outside CardMedia, no `useUpdateNodeInternals`, no pointerdown listener — ratcheted by manifest: a file is exempt only while every type naming it lacks `ui.size`), `tests/nodeStandard.still.test.ts`, `tests/nodeStandard.budget.test.ts` and `tests/nodeLive.test.ts`.

## The Inspector reads manifests too

The canvas Inspector shows a node's **sections** by `appliesTo` rules, and the `dataTypes` rule is answered from the manifest: `mediaTypeOf(node)` (`src/kernel/registry/inspectorSections.ts`) resolves the node's first non-system out port through `resolvePortType` and answers `image`, `video`, `audio` or `null` (a generator's out port is kernel-owned, so a generator is not media; `dataTypes: ["media"]` still excludes sound). Add a port to a manifest and the Inspector follows — see [inspector.md](inspector.md).

## Data types and node types from plugins

A plugin registers data types with `ctx.dataTypes.register(manifest)` and node types with `ctx.nodeTypes.register(manifest, components, executor?, runOpts?)`; both are removed on deactivate. The python-models plugin adds the union `sound` = `audio | video` (the Transcribe card's input, so a video connects directly and `canvas.edgeCreated` triggers `py.insertAudioNode`) and `transcript` (the words); `audio` itself is a core type — the sound of a clip, produced by the `py.audio` card or an audio asset from the Library. Its `py.transcript` card's output is plain `video` — it mirrors its source video's media, so it connects, previews and pools like any clip. The sequence-node plugin adds `seq.sequence` (a multi-track timeline living on the canvas).

## When a type has NO manifest: the I20 placeholder

A node whose `type` is not registered (its plugin is disabled or uninstalled) renders through the node shell's placeholder path — React Flow's unknown-type lane, the node-type table's permanent `default`. The card keeps its stored box, shows the STORED type id in its header (React Flow hands the lane `type: "default"`; the shell reads the real id from the graph index), says the data and connections are preserved (`UnknownStill`), and, while hovered or selected, offers an **Open Settings → Plugins** button (`UnknownLive`, a `view.set` command, per I18). The node's data, position, size and edges are kept byte for byte; it stays selectable, movable and deletable; its ports are exactly the handles its stored edges name (`facts.handlesUsed`), so its arrows keep *drawing*, and none is connectable; and re-enabling the plugin restores the real card (the component table rebuilds on `onNodeTypesChanged`). A canvas never crashes or loses work because a plugin is missing (I20; `tests/unknownNodeType.test.ts`).

## The one rule: `connectionVerdict(source, target, targetHandle, sourceHandle?)`

Read top to bottom; the first "no" wins.

1. Both nodes must exist and differ (no self-loops).
2. Both node types must be registered (aliases resolve).
3. Pick the source's **out** port: the named `sourceHandle` — which must exist, a phantom name like `"bogus"` is refused — else the first non-system out port. A system out port (a generator's `out`) is refused — a generator is never a hand-drawn source.
4. Resolve the source data type (`resolveType` if present).
5. The source type must be concrete: an unresolved union (`asset` with no usable `data.kind`) is refused with "set data.kind".
6. If the source type is `annotation` (a text note): the target must have an `annotation` in-port; the edge always docks at **`note`** whatever handle was dropped on. Kind `note`. A note may not go onto another note (a `text` node has no `note` in-port) — nor onto a node whose type is not registered.
7. Otherwise the target handle is `targetHandle ?? defaultInPort`; no handle → "needs a target handle".
8. The port must exist, must not be `system`, must accept the source type (`compatible(portType, sourceType)`: equal, or the port's union lists it), and its `predicate` (if any) must be registered and say yes.
9. Kind `ref`; `slot` is the port's `slot` from the manifest.

`isValidConnection(conn, nodes)` returns `verdict.valid`; `verdictFor(conn, nodes)` returns the whole verdict (`canvas.connect` throws its `reason` as `REJECTED`); `buildEdgeForConnection(conn, nodes)` turns a valid verdict into the edge (`{ kind: "note" }` or `{ kind: "ref", slot, deletable: true, tone: "normal" }` — `tone` is the wire's colour state: normal, accent for a picked result, dim for an unpicked one). `resultEdge` / `refEdge` build the two edge shapes for code paths. **Mode-gating** (which ports are connectable right now in Frames vs Ingredients mode) is a UI affordance of the video generator's manifest (`ui.ports.*.activeWhen` ghosts), not a rule here — programmatic wiring stays mode-agnostic.

## Legal connections (from the manifests)

| Source (out data type) | Target port | Legal? |
| --- | --- | --- |
| image asset / `genImage` (`image`) | `flow.imageGen.ref` | yes |
| image asset / `genImage` | `flow.videoGen.ref`, `flow.videoGen.frameFirst`, `flow.videoGen.frameLast` | yes |
| video asset / `genVideo` (`video`) | `flow.videoGen.ref` | only when the SELECTED model's catalog allows video refs AND the mode is **Ingredients** (`flow.videoRefsAllowed`, catalog-driven); no `videoModel` / `mode` = the provider's declared defaults |
| video asset / `genVideo` | `flow.imageGen.ref`, any frame slot | no (`image` only) |
| video asset / `genVideo` / `py.transcript` | `py.transcribe`'s `sound` port | yes (the plugin inserts an Audio card) |
| audio asset (`kind: "audio"`) / `py.audio` (`audio`) | `py.transcribe`'s `sound` port | yes |
| audio asset / `py.audio` | any generator port | no (`media` = image or video, never sound) |
| `text` (`annotation`) | any node type with a `note` in-port (every media, result and generator card) | yes, docks at `note` |
| `text` | another `text`, itself, a missing node, a node of an unregistered type | no — and no edge is built |
| an asset with no `kind`, or a kind outside image / video / audio | anything | no — the source type never resolves |
| anything with a `sourceHandle` that is not one of its out ports | anything | no |
| anything | `genImage.in`, `genVideo.in` | no — kernel-owned |
| `flow.imageGen` / `flow.videoGen` as a **source** | anything | no — their `out` is kernel-owned |

The full grid (every source × target × handle × video-generator model / mode) is pinned line by line in `tests/__snapshots__/edgeRules.characterization.test.ts.snap`.

## Capacity: `capacityConflicts(edge, edges, targetType) → { duplicate, evict }`

- Both are keyed on the **resolved target port** (`targetPortOf(edge, type)`: the edge's `slot` names a port, else its `targetHandle`, else the type's `defaultInPort`), so a handle-less edge and an explicit one on the same port agree, and two different `many` ports on one node are not confused.
- `duplicate` — an edge with the same `source`, `target`, `data.kind` and target port already exists. `canvasStore.onConnect` refuses those; `canvas.connect` answers "Already wired".
- `evict` — **every** previous occupant of a **capacity-1** target port (the two frame slots). A document holding two edges in one slot is emptied whole. Callers decide *when* and own any cascade:
  - `genFeature.ts`'s `onEdgeCreated` listener: after a hand-drawn slot edge, still inside its microtask (so the store's one snapshot covers both the new edge and the eviction — one Ctrl+Z);
  - `gen.setFrameUpload`: the upload's fresh edge evicts the old one;
  - `frameAssign.ts` `assignFrame` / `assignFrameFromSpec`: evict, and if the evicted edge's source was a dock-made duplicate (`frameClone`), delete that clone and every edge touching it — that cascade stays in `frameAssign.ts`, because only it knows it made the clone.

## `nodes.describe { query? }` — the teaching card

Agent-visible, available always, never snapshots. Returns `{ query, nodeTypes, dataTypes, rules }`: for each node type its purpose (`agent.description`), how to fill its data (`paramsHint`), `defaultInPort`, `defaults`, its ports **without** the kernel-owned ones (each with `dataType`, `capacity`, `predicate`, `resolveType`, `slot` — the manifest's own names), and — for a GENERATOR — its `models` block (id, label, tier and capabilities per selectable model, straight from the provider's catalog; app ids only, never wire ids); the data types those ports use (plus a union's members); and the connection rules in plain words (`CONNECTION_RULES`). `query` is a case-insensitive substring on id / name / category / description — `video` returns `asset`, `genVideo`, `flow.videoGen` and every other type whose text mentions it. Aliases never appear. Snapshot: `tests/__snapshots__/nodesDescribe.test.ts.snap`.

## Honesty note: what the registry does **not** cover

Wiring, rendering, defaults, the minimap colour, the dock button, the Inspector's media rule and the placeholder come from the registry. A few dozen `type === "…"` / `!==` checks stay hard-coded — count them yourself with `grep -rEo "type (===|!==) \"(asset|genImage|genVideo|imageGen|videoGen|text)\"" src | wc -l` (the biggest site is `canvasMenus.ts`, the context menus; then `migrations`, the pool, the Studio's canvas sequences, the provider's media commands, `gen.ts`, …). So a **third-party node type registered through the registry renders, gets a minimap colour and a dock button, connects by its ports, runs through its executor, and joins the Inspector by its media type** — but it is invisible to piles / curation, `isDisplayable`, the Documents builder and `graph.get`'s data whitelist. The manifest is the contract for *wiring and rendering*, not yet for every feature; each of those sites becomes a registry hook when it is next touched.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| One shell component draws every declared card; the components of a type become its LIVE / STILL bodies | the box, ring, header, ports, badges, status and media are drawn one way for every type, and a body draws only what is its own | a frame wrapper around the own component of each type |
| A still body lives in a still-only file and is checked by grep (no store import, no hook but useMemo, no input or player) | 400 cards render their still at once; a subscription or an effect there costs every frame | checking the function body inside a mixed live / still file |
| A whole still card is at most 16 elements (renderToStaticMarkup in a test) | a culled full-screen pane at zoom 0.35 mounts about 2.5x the cards of the spike | an unbounded card; a per-type budget |
| Ghost ports are declared (`node.handles`) but never mounted; a system port mounts only while an edge uses it | an edge keeps its anchor through a mode toggle, nothing can connect to a ghost or a system port, and the still card stays small | mounting invisible handles |
| A liked / picked mark on a still card is a pseudo-element of the badge row | the state stays visible when the card leaves live, at zero elements | a button on every still card |
| The LOD class and the `connecting` flag are written on the React Flow root imperatively, from the settled zoom and the connect handlers | a flip costs a class write, never a React render; it never flips mid-gesture | a React context (LodProvider) re-rendering every card |
| The grep ratchet derives its exemptions from the manifests (a file is exempt only while every type naming it lacks `ui.size`) | a family step tightens it by declaring its size; nobody edits a list | a hand-kept allowlist of legacy files |
| A card popover is a portal into `.canvas-stage-main`, one open at a time, closed by a gesture or an outside press | floating chrome never grows the box or gets clipped by `contain`, and one listener exists only while it is open | a window pointerdown listener per card |
| Node types are JSON manifests in a kernel registry; wiring is computed from them | a plugin adds a card by data + a component; an agent reads the same data; no `if (type === "…")` rulebook | a hand-written rulebook per type |
| Manifests are strict zod objects with `.describe()` on every field | a typo is an error, not ignored; agents and the Docs Hub read the descriptions | loose objects |
| A port's rule that JSON cannot express is a predicate registered by id beside the manifest | manifests stay exchangeable data; the rule stays executable code | functions in manifests |
| Predicate ids are namespaced per provider and unregistered on deactivate | two providers never clobber each other's rule; a rule dies with its plugin | one global `videoRefsAllowed` |
| The video-ref predicate is catalog-driven (the selected model's capabilities + Ingredients mode) | the provider's `models.json` is the one truth about what a model accepts | a hard-coded model list |
| A media card's out port is the union `asset` resolved from `data.kind` | one card type for images, videos and sound; the concrete type is a fact of the file | a node type per media kind |
| An unresolved union source is never accepted | a placeholder card (not probed yet) must not wire as "image or video" | guessing |
| System ports are kernel-owned: users and agents cannot connect to them | result edges are written by a finished run, never by hand | deletable result edges |
| A note always docks at `note`, never onto another note, itself or a missing node | a note changes nothing about what a node does; a dangling note edge was a bug | building the edge anyway |
| A phantom `sourceHandle` is refused | an agent's typo must be answered, not silently ignored | ignoring the handle |
| A connection without a target handle lands on `defaultInPort`; types without one need a handle | React Flow hands us `targetHandle: null`; only the video generator has an obvious default | guessing a port |
| Capacity is keyed on the resolved target port; a capacity-1 port evicts EVERY previous occupant | a handle-less edge and an explicit one on the same port must agree; a document with two edges in one slot is emptied whole | keying on the raw handle; evicting one |
| Callers decide WHEN to apply evictions and own the cascade | the `onEdgeCreated` listener applies them inside the same snapshot (one Ctrl+Z); only `frameAssign` knows it made a clone | evictions inside the registry |
| Mode-gating is a UI affordance, not a verdict rule | programmatic wiring (agents, recipes) stays mode-agnostic | refusing by mode |
| `registerNodeType` refuses a DIFFERENT manifest for a taken id unless `{ replace: true }`, and refuses an id that is some type's alias | a plugin cannot silently hijack `asset`; registering over `imageGen` would steal every legacy resolution | last writer wins |
| Registering the same manifest twice is a no-op | module re-evaluation under HMR | throwing on re-registration |
| Aliases resolve everywhere the registry answers but never appear in listings | a half-migrated document, an old recipe or a stale fixture keeps working for one version; agents learn canonical ids only | rewriting every caller at once |
| The generators are ONE fixed 440 × 212 card with the settings pill inside the box, drawn by the shared core `GeneratorStill` / `GeneratorLive` for both kinds (the kind is the manifest's out port) | owner answer 2: the pill hung below the React Flow box, so the ring, a box select and a fit missed it; one body pair means a provider ships zero React | a box per kind; the floating pill; a component per provider |
| A generator shows no status pill; its header's "2 running" chip is a plugin fact (`gen.runs`) the chips function reads | a generator is never a run's node (Run stays clickable while a batch works), so its own status is always idle; a fact notifies only the one card whose count moved | a pill that always says Idle; a run-registry subscription per card; putting the generator in the run's `nodeIds` (BUSY on the second Run) |
| A generator's menus (model, duration, aspect, @ references) open in the shell's NodePopover | the box never grows or clips a menu; one outside-press / gesture rule closes every menu | a menu inside the card; a window pointerdown listener per card |
| The React Flow table rebuilds on `onNodeTypesChanged` | a provider armed from `activate()` after the canvas built its table must render, not show placeholders | invalidating only through the ctx path |
| `default` → the node shell's placeholder path in the node-type table; data, position, size and edges are preserved; its ports are the handles its stored edges name | a canvas never crashes or loses work because a plugin is missing (I20); a port nobody's edge uses would only invite a connection the rules refuse | a crash; dropping the node; five guessed generic handles |
| The text note's text commits through `canvas.setNodeParams` once per typing pause or on blur (`useDraft`); a changed text takes ONE undo snapshot | one pause = one undo step and one action-log row; the command is what an agent calls too (I18) | a store write per keystroke (no undo, no log); a separate note command |
| A card's hairline is the `.ns-card` border, not an overlay | a z-indexed `::after` over every card is one more out-of-order paint layer per card: it cost the 400-card pan / zoom frames about 10 % (bench) | the `::after` border; an outline (positioned layers paint over it) |
| The media card keeps ONE manifest for video, image and sound: `size` switches on `kind`, and CardMedia draws a sound card's waveform whatever `media.picture` says | the kind is a fact of the file, learned by the probe after the card exists; the card keeps its id, edges and notes when it learns it | a node type per media kind; a second media manifest for sound |
| Every media card creator (the drop, the probe, a card placed beside its source, a frame slot's clone, the Documents builder, the Library, the Prompts image) derives its box from the manifest: today's drop-grid sizes | one rule for every media card; the Library's 533 × 300 and the builder's 176 × 313 were drifts of the same card | a size per creator; keeping each creator's own size |
| The media card's like button is the shell's `like` badge (a button while live, a static heart while still); its live body is only the tooltip | the liked state stays visible on a still card at zero elements, and the button is the same one the result cards use | a like button inside the card's own body |
| A result card's size is today's table keyed by the REQUESTED aspect, not the bytes' pixel size | owner answer 2 keeps today's sizes, and a card that grew or shrank when its generation finished would shove the batch column and its edges | the equal-area rule; sizing from `width` / `height` after the settle |
| The model chip is a chips FUNCTION (`gen.modelChip`, src/plugins/gen-kit/modelChip.ts) registered by the core result manifests before they register; a result shows it only while it has no bytes | the label lives in the ACTIVE provider's catalog (I15), which JSON cannot say; a finished take is its picture and its name, as before | a model id in a declarative chip; the model name inside the plate; showing the model on every finished take |
| A result's status is the shell's PLATE (a static glyph, the label, a failure's reason clamped to four lines, Cancel on a live card) and the header's pill steps aside while it shows | one place speaks per card; the plate covers the empty picture the way the old tile did, without a spinner or a shine | the pill and the plate saying the same word twice; the old per-card status tile |
| Like / pick / fullscreen show only on a live card whose media is there | they act on the take's bytes; a queued or failed card has none | buttons on every card; buttons over the plate |
| On the shell a sound card's overlay header names it, so the waveform's AUDIO mark is hidden there | the tags take the top-left corner the mark sat in; the waveform and the title already say what it is | two labels overlapping in one corner |
| The note's auto height is measured only while the card is live and committed as a background patch | a still card must not subscribe or measure (400 stills render at once); a height is layout, not a user decision | measuring every note on load; an undo step per height change |
| The placeholder's one button is a `view.set` command | every control dispatches a command (I18) | a direct store write |
| `ui.component` is a NAME the host resolves | the kernel never sees React | components in manifests |
| The card's look is declared in ONE `ui` schema (size, header, status, media, ports, badges, tags) with pure geometry beside it | the shell, the status pill, the media layer and a future scene renderer read the same numbers; the box is known before anything mounts | per-component sizes and CSS offsets |
| The new `ui` fields are optional in zod | installed apiVersion-1 plugins keep loading | a breaking manifest version |
| `media` and `buckets` size the picture; chrome rows and a bar header are added; `fixed` / `auto` size the whole box | a picture card keeps its picture's shape whatever chrome it carries; a tool card is laid out inside a known box | one meaning for every mode |
| A `buckets` size mode beside the equal-area `media` mode | the owner keeps today's media card sizes (272×189 / 172×330); the area rule stays one manifest value away | forcing the area rule |
| Equal-area rounding: the width rounds to nearest, the height is the larger of the exact height and the ratio height at the rounded width | rounding never takes picture height away; pins 9:16 → 177×316 and 16:9 → 316×178 | rounding both edges independently |
| Ghost ports keep their slot | a mode toggle changes which ports are live, never where an edge ends | re-stacking the visible ports |
| `ui.ports` may only present a DECLARED port, and a `chipsFn` must be registered before its manifest (both refused with a fix-it) | a typo fails at registration, not as a missing chip or dot on screen | silent fallbacks |
| `src/canvas/createNode.ts` is the one writer of a declared node's box and handles; the store calls it on load, on a size-field patch, after `mutate` and on duplicate | one rule decides a card's size, so no creator can drift from the manifest; a caller's width is ignored for a declared type | a size literal per creator (`cardSizeFor`, `SEQ_SIZE`, `GEN_W`, ...) |
| In memory a declared node's `measured` mirrors its declared box; `serialize()` drops it | React Flow 12.11's `updateNodeInternals` skips a node whose DOM box equals `measured` and whose handles are declared, so opening a canvas measures nothing | stripping `measured` on load (React Flow re-measures every card); saving it |
| Declared `handles` only for types that render on the shell (`ui.size` + `ui.header`) | a legacy component places its own `<Handle>`s by CSS; declared handles would put edge ends off its dots | handles for every declared type |
| A type with no `ui.size` keeps its stored size and React Flow's measurement; an unknown type is untouched byte for byte | nothing on screen changes until a family declares its size; I20 | a default box for every type |
| A (re)registration re-normalizes the open canvas as a background patch; a size change it makes counts as content | no undo step for something the user did not do; the saved canvas then matches what is drawn | a silent baseline reset that would hide the change from the save |
| Legacy status words are not mapped by manifests | the status standard reads them once; a manifest map would outlive the migration | a `status.legacy` map |
| The dock renders only manifests' `ui.dock` declarations plus Select and Hand | zero branching in the dock; a plugin's button runs the plugin's command; Select and Hand are cursor tools, not node types | a dock loop over categories; tool manifests |
| The dock declaration carries its own `command` + `params` (+ `draggable` = the command accepts `pos`) | Note and Import are not "add a node of this type" actions | `canvas.addNode {type}` for everything |
| The user's dock layout is one kernel setting (`kernel.dockItems`) written via `settings.set` | the Settings tab and an agent share the door | a `dock.configure` command |
| Generator manifests carry a `models` block that `nodes.describe` passes through | agents learn what a model can do; app ids only — wire ids never reach an agent | prose hints only |
| Generator manifests are built by the gen-kit factory from the provider's catalog | I15: nothing provider-specific in core; the next provider copies the folder | hand-written generator manifests in core |
| The Inspector's `dataTypes` rule is answered by `mediaTypeOf` from the manifest | sections, not branches; a plugin's media node joins for free | `type === "asset"` lists |
| Executors run inside a kernel run under the plugin's id | one lifecycle, one Processes row, one cancel path for every node | plugin-owned run loops |
| `nodes.describe` omits system ports and aliases | agents wire references, never results; retired ids must not be learned | listing everything |
| The characterization snapshot pins every cell of the legal grid | a registry rewrite must prove nothing changed | trusting the rules |

## Adding a node type (plugin recipe, short)

1. Write the manifest (JSON) — ports with data types and capacities; `system: true` on kernel-only ports; `agent.description` in one honest sentence.
2. If a port needs a rule that depends on node data, register a predicate by id beside the manifest; if a port's type depends on node data, use `resolveType`.
3. Write the React component. A plugin hands it to the host in `activate(ctx)`: `ctx.nodeTypes.register(manifest, { MyNode }, executor?)` — the components register under the names the manifest uses (`ui.component`), React Flow's table updates live, and everything is removed when the plugin deactivates. The optional **executor** is how the node RUNS: `gen.run` on a node of that type hands it to the plugin host, which runs the executor inside a kernel run under the plugin's id (`{ node, run, ctx }` — `run.started / progress / done / fail`, `run.signal` for cancel; a throw fails the run and is narrated). The optional **runOpts** `{ lane?, verb? }` is how that run opens: a worker-riding executor names its lane (`worker:<workerId>` — the Transcribe card uses `worker:python-worker`, so a second transcription reads "Queued · 1 ahead") and the running word its card shows. Core node types register their components at module evaluation instead; plugin registrations live in `activate()` via arm functions returning disposers, never at module evaluation.
4. Core code only: `registerNodeType(manifest, { replace?, aliases? })` — throws `BAD_MANIFEST` naming the field when the shape is wrong, when a port names an unregistered data type, when `defaultInPort` names no in-port, when a port id is declared twice in one direction, when a `ui.ports` key names no declared port, when `ui.header.chipsFn` names a chips function that is not registered yet, when a different manifest claims a taken id without `replace`, or when the id is some type's alias. Declare the `note` port if and only if your component renders `NoteAnchor`.
5. Test: `connectionVerdict` cells for your ports, `capacityConflicts` for any capacity-1 port, and a `nodes.describe("yourType")` snapshot.
