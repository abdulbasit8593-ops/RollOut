---
name: bcv-handbook-node-types
description: The node-type and data-type registries of B-Roll Canvas (Phase 6) — what a node-type manifest declares, the four data types, the one connection rule (connectionVerdict), capacity, the legal-connections table, nodes.describe, and what a third-party node type can and cannot do today; use when adding a node type, wiring nodes as an agent, or reading edgeRules.
---

# Node types and data types (Phase 6)

**In one sentence:** every node type on the canvas is now a small JSON description (a *manifest*) the kernel keeps in a *registry*, and the **wiring** rules ("what may connect to what") are computed from those manifests instead of being written as `if (type === "…")` code. (Wiring only — the honesty note at the end lists what still is hand-coded.)

## Words first

- **Node type** — the string in `CanvasDoc.nodes[].type`: `asset`, `genImage`, `genVideo`, `flow.imageGen`, `flow.videoGen`, `text`. A plugin can add more; a provider plugin's types carry its namespace (the v6 rename — the old `imageGen`/`videoGen` ids resolve as ALIASES for one schema version, and the v6 migration rewrites saved documents).
- **Manifest** — a plain JSON object that describes one node type: its ports, its starting data, what an agent should know about it, and how the app draws it. Shape: `NodeTypeManifestSchema` in `src/kernel/protocol/manifests.ts` (strict — a typo is an error, not ignored).
- **Port** — one handle on a card. It has an `id` (`ref`, `frameFirst`, `out`, `note`, `note-out`), a `direction` (`in` = target, `out` = source), a `dataType`, and a `capacity` (`1` or `"many"`).
- **Data type** — what flows through a port: `image`, `video`, `media` (= image *or* video), `annotation` (a text note). Also manifests (`DataTypeManifestSchema`). `media` is a **union**: `accepts: ["image", "video"]`.
- **Registry** — the kernel module that holds the manifests and answers questions about them: `src/kernel/registry/` (`nodeTypes.ts`, `dataTypes.ts`). It imports nothing from React, React Flow, zustand or the app slices (the kernel folder rule).
- **Union** — one type name that stands for several concrete ones. `media` stands for `image` or `video`. A *source* must resolve past a union (an asset says which one through `data.kind`); a *port* may be a union (it accepts either).
- **Predicate** — a small yes/no function. A port names one by id when JSON alone cannot express its rule (see `videoRefsAllowed`).
- **System port (kernel-owned)** — a port only the kernel writes edges on: a generator's `out`, a result card's `in`. The two words mean the same thing; the manifest field is `system: true`.
- **Slot** — the label an edge into a frame port carries in its data (`slot: "first"` / `"last"`), which the app reads (the wire tag, `slotEdgeOf`). The manifest says which port carries which slot.
- **Verdict** — the answer to "may this connection be made?": `{ valid, reason, kind, targetHandle, slot }`. `reason` is what `canvas.connect` tells an agent when it refuses.
- **Capacity conflict** — what happens when a port already has as many edges as it may hold.
- **Snapshot** — an undo checkpoint (one user action = one snapshot). **Microtask** — a tiny job that runs right after the current step, before the screen redraws. **Cascade** — one deletion pulling others with it. **Characterization test** — a test that records what the code does *today*, so a rewrite can prove nothing changed.

## Where things live

| Thing | File | Why there |
| --- | --- | --- |
| the schemas | `src/kernel/protocol/manifests.ts` | every shape is a zod schema with `.describe()` on each field, so agents and the Docs Hub can read them |
| the registries | `src/kernel/registry/nodeTypes.ts`, `dataTypes.ts` (barrel `index.ts`) | kernel: DOM-free, store-free, testable in Node |
| the four core manifests | `src/canvas/nodeManifests.ts` | app side; the two GENERATOR manifests are BUILT by the gen-kit factory from the provider's models.json and registered by `google-flow-nodes/nodes.ts` (see [generation-providers.md](generation-providers.md)) |
| the four core data types | `src/canvas/dataTypes.ts` | same |
| the rulebook | `src/canvas/edgeRules.ts` | the exported functions kept their signatures; inside they call `connectionVerdict` |
| the teaching card | `nodes.describe` (`src/commands/defs/nodes.ts`) | an agent asks before it wires |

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
  "agent": { "description": "Turns a prompt (plus references) into N video results…", "paramsHint": "data.prompt, data.videoModel …" },
  "ui": { "component": "VideoGenNode", "minimapColor": "#2dd4bf" }
}
```

- `defaultInPort` — where a connection **without** a target handle lands (React Flow can hand us `targetHandle: null`). Only `flow.videoGen` has one (`ref`); the others need a handle.
- `predicate` — the **id** of a small function registered in code next to the manifest (`registerConnectionPredicate("flow.videoRefsAllowed", fn)`; `unregisterConnectionPredicate` when its plugin deactivates). JSON cannot hold a function, so the manifest names it and the registry calls it. Since the FP1-1 review round the id is **namespaced per provider** — two providers never clobber each other's rule. Today there is one, and it is CATALOG-driven: a *video* may enter `flow.videoGen.ref` only when the SELECTED model's `models.json` capabilities allow video references AND the node is in **Ingredients** mode (a node without a model/mode is judged by the provider's declared defaults).
- `resolveType: { fromData: "kind" }` — on the asset's `out` port: the real data type is read from the node's data at connection time (`data.kind` = `image` or `video`). The value counts only when it names one of the union's members: no `kind`, an empty one, `"audio"` or `"annotation"` all leave the port at `media` — and an unresolved union source is **never** accepted (rule 5 below), exactly as the old `isImageSource`/`isVideoSource` refused such assets.
- `slot: "first"` / `"last"` — on the two frame ports: the `FlowEdgeData.slot` every edge into that port carries. The registry hard-codes no handle names; it reads the slot from the manifest and, the other way round, finds the port from an edge's slot (`targetPortOf`).
- `system: true` — a **kernel-owned** port. Users and agents cannot connect to it; only the kernel writes edges on it (the *result* edge from a generator's `out` to a result card's `in`, not deletable). Both ends of a result edge are system ports: `flow.imageGen.out`, `flow.videoGen.out`, `genImage.in`, `genVideo.in`. `nodes.describe` leaves them out.
- `defaults` — exactly the data a fresh node starts with. `defaultGenData(kind)` in `canvasStore.ts` now returns `defaultsFor(kind)` (a fresh copy every time).
- `ui.component` — the **name** of the React component. The kernel never sees React; `FlowCanvas.tsx` maps names to components (`NODE_COMPONENTS`) and builds React Flow's `nodeTypes` table from `listNodeTypes()`.
- `ui.minimapColor` — a CSS colour, or `{ fromData: "avgColor", fallback: "#4a4a55" }`. An unknown type is neutral grey.
- `ui.dock` (FP1-5, optional) — a button in the **bottom dock**: `{ icon, label, group, order?, command, params?, draggable? }`. `icon` is a lucide name the host resolves (`src/sidebar/icons.ts`); `group` is a kebab id — buttons of one group sit together between dividers (`tools` · `generate` · `import` today); `command` is what a click dispatches with `params` (a namespaced command name, validated); `draggable: true` lets the user drag the button onto the canvas — the command then receives `pos` too, so it must accept one (`canvas.addGenerator` does). The dock holds NO entry of its own beyond the Select and Hand tools: the provider's generators declare theirs through the gen-kit factory, the kit's Note and Import in `src/canvas/nodeManifests.ts`. Users hide / reorder buttons in Settings → Dock items (`kernel.dockItems`).

## The Inspector reads manifests too (FP1-2)

The canvas Inspector shows a node's **sections** by `appliesTo` rules, and the `dataTypes` rule is answered from the manifest: `mediaTypeOf(node)` resolves the node's first non-system out port through `resolvePortType` (an asset by `data.kind`; a generator's out port is kernel-owned, so a generator is not media). Add a port to a manifest and the Inspector follows — see [inspector.md](inspector.md).

## Data types from plugins (PY-3)

A plugin registers its own data types with `ctx.dataTypes.register` (removed on deactivate). The python-models plugin adds `audio` (a clip's sound — the `py.audio` card's output), the union `sound` = `audio | video` (the Transcribe card's input, so a video connects directly and the plugin inserts the Audio card), and `transcript` (the words). Its `py.transcript` card's output is plain `video` — it mirrors its source video's media, so it connects, previews and pools like any clip. An asset with `kind: "audio"` still resolves to nothing (there is no audio ASSET kind); the plugin's Audio card is how audio appears on the canvas.

## When a type has NO manifest: the I20 placeholder

A node whose `type` is not registered (its plugin is disabled or uninstalled) renders `UnknownNode` (`src/canvas/nodes/UnknownNode.tsx`) — React Flow's unknown-type lane, served as the node-type table's permanent `default`. The card shows the type id, says the data and connections are preserved, and offers an **Open Settings → Plugins** button (a `view.set` command, per I18). The node's data, position, size and edges are kept byte for byte; it stays selectable, movable and deletable; hidden generic handles keep its stored edges *drawing*; and re-enabling the plugin restores the real card. A canvas never crashes or loses work because a plugin is missing (I20; `tests/unknownNodeType.test.ts`).

## The one rule: `connectionVerdict(source, target, targetHandle, sourceHandle?)`

Read top to bottom; the first "no" wins.

1. Both nodes must exist and differ (no self-loops).
2. Both node types must be registered.
3. Pick the source's **out** port: the named `sourceHandle` — which must exist, a phantom name like `"bogus"` is refused — else the first non-system out port. A system out port (a generator's `out`) is refused — a generator is never a hand-drawn source.
4. Resolve the source data type (`resolveType` if present).
5. The source type must be concrete: an unresolved union (`media` with no usable `data.kind`) is refused with "set data.kind".
6. If the source type is `annotation` (a text note): the target must have an `annotation` in-port; the edge always docks at **`note`** whatever handle was dropped on. Kind `note`. A note may not go onto another note (a `text` node has no `note` in-port) — nor onto a node whose type is not registered.
7. Otherwise the target handle is `targetHandle ?? defaultInPort`; no handle → "needs a target handle".
8. The port must exist, must not be `system`, must accept the source type (`compatible(portType, sourceType)`: equal, or the port's union lists it), and its `predicate` (if any) must say yes.
9. Kind `ref`; `slot` is the port's `slot` from the manifest.

`isValidConnection(conn, nodes)` returns `verdict.valid`; `verdictFor(conn, nodes)` returns the whole verdict (`canvas.connect` throws its `reason`); `buildEdgeForConnection(conn, nodes)` turns a valid verdict into the edge (`{ kind: "note" }` or `{ kind: "ref", slot, deletable: true, tone: "normal" }` — `tone` is the wire's colour state: normal, accent for a picked result, dim for an unpicked one). **Mode-gating** (which handles glow right now in Frames vs Ingredients mode) is a UI affordance in `VideoGenNode`, not a rule here.

## Legal connections (from the manifests)

| Source (out data type) | Target port | Legal? |
| --- | --- | --- |
| image asset / `genImage` (`image`) | `flow.imageGen.ref` | yes |
| image asset / `genImage` | `flow.videoGen.ref`, `flow.videoGen.frameFirst`, `flow.videoGen.frameLast` | yes |
| video asset / `genVideo` (`video`) | `flow.videoGen.ref` | only when the SELECTED model's catalog allows video refs AND the mode is **Ingredients** (`flow.videoRefsAllowed`, catalog-driven); no `videoModel`/`mode` = the provider's declared defaults |
| video asset / `genVideo` | `flow.imageGen.ref`, any frame slot | no (`image` only) |
| `text` (`annotation`) | any node with a `note` port (all five media/generator types) | yes, docks at `note` |
| `text` | another `text`, itself, a missing node, a node of an unregistered type | no — and no edge is built (before Phase 6 a dangling note edge was built for text → text / self / missing, and a note onto an unregistered type was legal; see H5 and the review-round rows in chapter 17) |
| an asset with no `kind`, or `kind` = `audio` / `annotation` / `media` | anything | no — the source type never resolves (same answer as before Phase 6) |
| anything with a `sourceHandle` that is not one of its out ports | anything | no (before Phase 6 the handle was ignored and a phantom-handle edge could be built) |
| anything | `genImage.in`, `genVideo.in` | no — kernel-owned |
| `flow.imageGen` / `flow.videoGen` as a **source** | anything | no — their `out` is kernel-owned |

The full grid (every source × target × handle × videoGen model/mode) is pinned line by line in `tests/__snapshots__/edgeRules.characterization.test.ts.snap`.

## Capacity: `capacityConflicts(edge, edges, targetType) → { duplicate, evict }`

- Both are keyed on the **resolved target port** (`targetPortOf(edge, type)`: the edge's `slot` names a port, else its `targetHandle`, else the type's `defaultInPort`), so a handle-less edge and an explicit one on the same port agree, and two different `many` ports on one node are not confused.
- `duplicate` — an edge with the same `source`, `target`, `data.kind` and target port already exists. `canvasStore.onConnect` refuses those; `canvas.connect` answers "Already wired".
- `evict` — **every** previous occupant of a **capacity-1** target port (the two frame slots). A legacy document holding two edges in one slot is emptied whole — before Phase 6 only the first one left. Callers decide *when* and own any cascade:
  - `genFeature.ts` `onEdgeCreated` listener: after a hand-drawn slot edge, still inside its microtask (so the store's one snapshot covers both the new edge and the eviction — one Ctrl+Z);
  - `setFrameUpload`: the upload's fresh edge evicts the old one;
  - `frameAssign.ts` `assignFrame` / `assignFrameFromSpec`: evict, and if the evicted edge's source was a dock-made duplicate (`frameClone`), delete that clone and every edge touching it — that cascade stays in `frameAssign.ts`, because only it knows it made the clone.

## `nodes.describe { query? }` — the teaching card

Agent-visible, available always, never snapshots. Returns `{ query, nodeTypes, dataTypes, rules }`: for each node type its purpose (`agent.description`), how to fill its data (`paramsHint`), `defaultInPort`, `defaults`, its ports **without** the kernel-owned ones (each with `dataType`, `capacity`, `predicate`, `resolveType`, `slot` — the manifest's own names), and — for a GENERATOR — its `models` block (FP1-1: id, label, tier and capabilities per selectable model, straight from the provider's catalog; app ids only, never wire ids); the data types those ports use; and the connection rules in plain words (`CONNECTION_RULES`). `query` is a case-insensitive substring on id / name / category / description — `video` returns `asset`, `genVideo`, `videoGen` (the asset's description says "image or video"). Snapshot: `tests/__snapshots__/nodesDescribe.test.ts.snap`.

## Honesty note: what the registry does **not** cover yet

About 65 `type === "…"` / `!==` checks across 17 files stay hard-coded — count them yourself with `grep -rEo "type (===|!==) \"(asset|genImage|genVideo|imageGen|videoGen|text)\"" src | wc -l` (the biggest site is `FlowCanvas.tsx`, 12, the context menus; then `genFeature`, `stackInfo`, `displayable`, `canvasBridge`, `batchOps`, `canvasBuilder`, `migrations`, the compact-graph whitelist, …; a wider census that also counts `?.type` and construction sites reaches 78 in 18 files). So today a **third-party node type registered through the registry renders, gets a minimap colour, and connects by its ports** — but it is invisible to piles/curation, `isDisplayable`, Send-to-Library, the Documents builder and `graph.get`'s data whitelist. Those become registry hooks in the plugin phases (7+); until then the manifest is the contract for *wiring*, not for every feature.

## Adding a node type (plugin recipe, short)

1. Write the manifest (JSON) — ports with data types and capacities; `system: true` on kernel-only ports; `agent.description` in one honest sentence.
2. If a port needs a rule that depends on node data, register a predicate by id beside the manifest; if a port's type depends on node data, use `resolveType`.
3. Write the React component. A plugin hands it to the host in `activate(ctx)`: `ctx.nodeTypes.register(manifest, { MyNode }, executor?)` — the components register under the names the manifest uses (`ui.component`), React Flow's table updates live (`src/canvas/nodeComponents.ts`), and everything is removed when the plugin deactivates. The optional **executor** is how the node RUNS: `gen.run` on a node of that type hands it to the plugin host, which runs the executor inside a kernel run under the plugin's id (`{ node, run, ctx }` — `run.progress/done/fail`, `run.signal` for cancel; a throw fails the run and is narrated). Core node types register their components at module evaluation instead.
4. Core code only: `registerNodeType(manifest)` — throws `BAD_MANIFEST` naming the field when the shape is wrong, when a port names an unregistered data type, when `defaultInPort` names no in-port, or when a port id is declared twice; registering the same manifest again is a no-op (HMR), a *different* manifest for a taken id is refused unless `{ replace: true }` (a plugin cannot silently hijack `asset`) — and an id that is currently some type's ALIAS is refused outright (registering over `imageGen` would silently steal the v6 legacy resolutions; FP1-1 review round). Declare the `note` port if and only if your component renders `NoteAnchor`.
5. Test: `connectionVerdict` cells for your ports, `capacityConflicts` for any capacity-1 port, and a `nodes.describe("yourType")` snapshot.
