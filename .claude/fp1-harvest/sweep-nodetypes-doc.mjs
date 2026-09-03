// FP1-1 task 8: node-types.md refresh — the v6 rename + factory-built generators.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = "docs/handbook/node-types.md";
const EDITS = [
  [
    "- **Node type** — the string in `CanvasDoc.nodes[].type`: `asset`, `genImage`, `genVideo`, `imageGen`, `videoGen`, `text`. A plugin can add more.",
    "- **Node type** — the string in `CanvasDoc.nodes[].type`: `asset`, `genImage`, `genVideo`, `flow.imageGen`, `flow.videoGen`, `text`. A plugin can add more; a provider plugin's types carry its namespace (the v6 rename — the old `imageGen`/`videoGen` ids resolve as ALIASES for one schema version, and the v6 migration rewrites saved documents).",
  ],
  [
    "| the six core manifests | `src/canvas/nodeManifests.ts` | app side: they read `models.ts` defaults; they register when the module is first imported |",
    "| the four core manifests | `src/canvas/nodeManifests.ts` | app side; the two GENERATOR manifests are BUILT by the gen-kit factory from the provider's models.json and registered by `google-flow-nodes/nodes.ts` (see [generation-providers.md](generation-providers.md)) |",
  ],
  ['  "id": "videoGen",', '  "id": "flow.videoGen",'],
  [
    '  "defaults": { "prompt": "", "videoModel": "veo-3-1", "mode": "frames", "durationSec": 8, "batch": 1 },',
    '  "defaults": { "prompt": "", "videoModel": "<the provider\'s declared default>", "mode": "frames", "durationSec": 8, "batch": 1 },',
  ],
  [
    "- `defaultInPort` — where a connection **without** a target handle lands (React Flow can hand us `targetHandle: null`). Only `videoGen` has one (`ref`); the others need a handle.",
    "- `defaultInPort` — where a connection **without** a target handle lands (React Flow can hand us `targetHandle: null`). Only `flow.videoGen` has one (`ref`); the others need a handle.",
  ],
  [
    "Today there is one: a *video* may enter `videoGen.ref` only when that generator runs **Omni Flash** in **Ingredients** mode.",
    "Today there is one, and since FP1-1 it is CATALOG-driven: a *video* may enter `flow.videoGen.ref` only when the SELECTED model's `models.json` capabilities allow video references AND the node is in **Ingredients** mode (a node without a model/mode is judged by the provider's declared defaults).",
  ],
  [
    "Both ends of a result edge are system ports: `imageGen.out`, `videoGen.out`, `genImage.in`, `genVideo.in`. `nodes.describe` leaves them out.",
    "Both ends of a result edge are system ports: `flow.imageGen.out`, `flow.videoGen.out`, `genImage.in`, `genVideo.in`. `nodes.describe` leaves them out.",
  ],
  ["| image asset / `genImage` (`image`) | `imageGen.ref` | yes |", "| image asset / `genImage` (`image`) | `flow.imageGen.ref` | yes |"],
  [
    "| image asset / `genImage` | `videoGen.ref`, `videoGen.frameFirst`, `videoGen.frameLast` | yes |",
    "| image asset / `genImage` | `flow.videoGen.ref`, `flow.videoGen.frameFirst`, `flow.videoGen.frameLast` | yes |",
  ],
  [
    "| video asset / `genVideo` (`video`) | `videoGen.ref` | only when the target is **Omni Flash + Ingredients** (`videoRefsAllowed`); a generator whose data has no `videoModel`/`mode` is judged by the constants in `models.ts` |",
    "| video asset / `genVideo` (`video`) | `flow.videoGen.ref` | only when the SELECTED model's catalog allows video refs AND the mode is **Ingredients** (`videoRefsAllowed`, catalog-driven); no `videoModel`/`mode` = the provider's declared defaults |",
  ],
  [
    "| video asset / `genVideo` | `imageGen.ref`, any frame slot | no (`image` only) |",
    "| video asset / `genVideo` | `flow.imageGen.ref`, any frame slot | no (`image` only) |",
  ],
  [
    "| `imageGen` / `videoGen` as a **source** | anything | no — their `out` is kernel-owned |",
    "| `flow.imageGen` / `flow.videoGen` as a **source** | anything | no — their `out` is kernel-owned |",
  ],
];

let src = readFileSync(FILE, "utf8");
let total = 0;
for (const [from, to] of EDITS) {
  if (!src.includes(from)) {
    console.warn(`MISS: ${JSON.stringify(from.slice(0, 70))}`);
    continue;
  }
  src = src.replace(from, to);
  total++;
}
writeFileSync(FILE, src, "utf8");
console.log(`replaced ${total}`);
