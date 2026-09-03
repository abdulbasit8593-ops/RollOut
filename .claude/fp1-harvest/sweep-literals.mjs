// FP1-1 task 5: the type-literal sweep — exact, per-file replacements only
// (F1: code compares/creates CANONICAL ids; enums/aliases/migration keep the
// old spellings on purpose and are not touched).
import { readFileSync, writeFileSync } from "node:fs";

const EDITS = {
  "src/canvas/FlowCanvas.tsx": [
    ['n.type === "imageGen" || n.type === "videoGen"', 'n.type === "flow.imageGen" || n.type === "flow.videoGen"'],
    ['n.type === "videoGen"', 'n.type === "flow.videoGen"'],
    ['n.type === "imageGen"', 'n.type === "flow.imageGen"'],
    ['planModel(fresh(), "videoGen")', 'planModel(fresh(), "flow.videoGen")'],
    ['planModel(fresh(), "imageGen")', 'planModel(fresh(), "flow.imageGen")'],
    ['kind: "videoGen"', 'kind: "flow.videoGen"'],
    ['kind: "imageGen"', 'kind: "flow.imageGen"'],
  ],
  "src/canvas/frameAssign.ts": [['n.type === "videoGen"', 'n.type === "flow.videoGen"']],
  "src/docs/canvasBuilder.ts": [
    ['n.type === "videoGen"', 'n.type === "flow.videoGen"'],
    ['n.type !== "videoGen"', 'n.type !== "flow.videoGen"'],
    ['n.type === "imageGen"', 'n.type === "flow.imageGen"'],
    ['type: "videoGen",', 'type: "flow.videoGen",'],
    ['type: "imageGen",', 'type: "flow.imageGen",'],
  ],
  "src/docs/completeness.ts": [['new Set(["videoGen", "imageGen"])', 'new Set(["flow.videoGen", "flow.imageGen"])']],
  "src/plugins/gen-kit/genFeature.ts": [
    ['gen.type === "imageGen"', 'gen.type === "flow.imageGen"'],
    ['kind: "imageGen" | "videoGen"', 'kind: "flow.imageGen" | "flow.videoGen"'],
    ['placeGenAfter(imageNodeId, "imageGen")', 'placeGenAfter(imageNodeId, "flow.imageGen")'],
    ['placeGenAfter(mediaNodeId, "videoGen")', 'placeGenAfter(mediaNodeId, "flow.videoGen")'],
    ['n.type === "imageGen" || n.type === "videoGen"', 'n.type === "flow.imageGen" || n.type === "flow.videoGen"'],
  ],
  "src/plugins/gen-kit/batchOps.ts": [
    ['n.type === "imageGen" || n.type === "videoGen"', 'n.type === "flow.imageGen" || n.type === "flow.videoGen"'],
    ['n.type === "videoGen"', 'n.type === "flow.videoGen"'],
    ['kind: "imageGen" | "videoGen"', 'kind: "flow.imageGen" | "flow.videoGen"'],
  ],
  "src/kernel/services/recipesStore.ts": [['params: { kind: "imageGen" }', 'params: { kind: "flow.imageGen" }']],
  "src/plugins/prompts/commands.ts": [
    [
      'if (n.type !== "imageGen" && n.type !== "videoGen") throw new KernelError("NOT_A_GENERATOR", `Node "${genId}" is a ${n.type ?? "node"}, not a generator.`, "Pass an imageGen or videoGen id.");',
      'if (n.type !== "flow.imageGen" && n.type !== "flow.videoGen") throw new KernelError("NOT_A_GENERATOR", `Node "${genId}" is a ${n.type ?? "node"}, not a generator.`, "Pass a flow.imageGen or flow.videoGen id.");',
    ],
  ],
};

let total = 0;
for (const [file, pairs] of Object.entries(EDITS)) {
  let src = readFileSync(file, "utf8");
  for (const [from, to] of pairs) {
    let n = 0;
    while (src.includes(from)) {
      src = src.replace(from, to);
      n++;
      total++;
    }
    if (n === 0) console.warn(`MISS: ${file}: ${from.slice(0, 60)}`);
  }
  writeFileSync(file, src, "utf8");
}
console.log(`replaced ${total} occurrences`);
