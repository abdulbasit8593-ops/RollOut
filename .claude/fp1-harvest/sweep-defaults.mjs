// FP1-1 task 7: DEFAULT_MODEL / DEFAULT_VIDEO_MODEL constants become the
// catalog-driven functions (core never spells a model id again — I15).
import { readFileSync, writeFileSync } from "node:fs";

const EDITS = {
  "src/docs/canvasBuilder.ts": [
    ['import { DEFAULT_VIDEO_MODEL } from "../plugins/gen-kit/catalog";', 'import { defaultVideoModelId } from "../plugins/gen-kit/catalog";'],
    ['return m === "omni" ? "omni-flash" : DEFAULT_VIDEO_MODEL;', 'return m === "omni" ? "omni-flash" : defaultVideoModelId();'],
  ],
  "src/commands/defs/gen.ts": [
    ['import { DEFAULT_ASPECT, DEFAULT_DURATION, DEFAULT_MODEL, DEFAULT_VIDEO_MODE, DEFAULT_VIDEO_MODEL } from "../../plugins/gen-kit/catalog";', 'import { DEFAULT_ASPECT, DEFAULT_DURATION, DEFAULT_VIDEO_MODE, defaultImageModelId, defaultVideoModelId } from "../../plugins/gen-kit/catalog";'],
    ['(d.model as string) ?? DEFAULT_MODEL', '(d.model as string) ?? defaultImageModelId()'],
    ['(d.videoModel as string) ?? DEFAULT_VIDEO_MODEL', '(d.videoModel as string) ?? defaultVideoModelId()'],
    ['((gd.model as string) ?? DEFAULT_MODEL)', '((gd.model as string) ?? defaultImageModelId())'],
    ['((gd.videoModel as string) ?? DEFAULT_VIDEO_MODEL)', '((gd.videoModel as string) ?? defaultVideoModelId())'],
  ],
  "src/plugins/gen-kit/batchOps.ts": [
    ['import { clampDuration, DEFAULT_VIDEO_MODEL } from "../../plugins/gen-kit/catalog";', 'import { clampDuration } from "./catalog";'],
    ['const model = ((n.data as GenNodeData).videoModel ?? DEFAULT_VIDEO_MODEL) as VideoModelId;', 'const model = (n.data as GenNodeData).videoModel; // undefined answers the catalog default'],
  ],
  "src/plugins/gen-kit/genFeature.ts": [
    ["  DEFAULT_MODEL,\n", ""],
    ["  DEFAULT_VIDEO_MODEL,\n", "  defaultImageModelId,\n  defaultVideoModelId,\n"],
    ['const model: ModelId = gd.model ?? DEFAULT_MODEL;', 'const model: ModelId = gd.model ?? defaultImageModelId();'],
    ['const model: VideoModelId = gd.videoModel ?? DEFAULT_VIDEO_MODEL;', 'const model: VideoModelId = gd.videoModel ?? defaultVideoModelId();'],
    ['videoRefsAllowed(d.videoModel ?? DEFAULT_VIDEO_MODEL, d.mode ?? DEFAULT_VIDEO_MODE)', 'videoRefsAllowed(d.videoModel, d.mode ?? DEFAULT_VIDEO_MODE)'],
  ],
  "tests/registry.test.ts": [
    ['import { DEFAULT_VIDEO_MODEL } from "../src/plugins/gen-kit/catalog";', 'import { defaultVideoModelId } from "../src/plugins/gen-kit/catalog";'],
    ['videoModel: DEFAULT_VIDEO_MODEL,', 'videoModel: defaultVideoModelId(),'],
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
    if (n === 0) console.warn(`MISS: ${file}: ${JSON.stringify(from.slice(0, 60))}`);
  }
  writeFileSync(file, src, "utf8");
}
console.log(`replaced ${total}`);
