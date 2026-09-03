// FP1-1 task 5: test-side expectation updates. Old-id CALLS stay (they now
// exercise the alias lane on purpose); only assertions about RESULTING node
// types and pure fixtures flip to the canonical flow.* ids.
import { readFileSync, writeFileSync } from "node:fs";

const EDITS = {
  "tests/batchOps.test.ts": [
    ['planQuantity([n("a", "imageGen"), n("b", "videoGen"), n("c", "asset"), n("t", "text")])', 'planQuantity([n("a", "flow.imageGen"), n("b", "flow.videoGen"), n("c", "asset"), n("t", "text")])'],
    ['n("veo", "videoGen", { videoModel: "veo-3-1" })', 'n("veo", "flow.videoGen", { videoModel: "veo-3-1" })'],
    ['n("omni", "videoGen", { videoModel: "omni-flash" })', 'n("omni", "flow.videoGen", { videoModel: "omni-flash" })'],
    ['n("img", "imageGen", {})', 'n("img", "flow.imageGen", {})'],
  ],
  "tests/genFeature.characterization.test.ts": [
    ['const vgen = nodes().find((n) => n.type === "videoGen")!;', 'const vgen = nodes().find((n) => n.type === "flow.videoGen")!; // v6 canonical id (the ONE spec-mandated behavior change)'],
  ],
  "tests/coreCommands.test.ts": [
    ['n.type === "videoGen"', 'n.type === "flow.videoGen"'],
    ['expect(fresh.type).toBe("imageGen");', 'expect(fresh.type).toBe("flow.imageGen");'],
    ['expect(fresh.type).toBe("videoGen");', 'expect(fresh.type).toBe("flow.videoGen");'],
  ],
  "tests/videoModelDefault.test.ts": [
    ['const modelless: Node = { id: "v", type: "videoGen"', 'const modelless: Node = { id: "v", type: "flow.videoGen"'],
  ],
  "tests/spawnGens.test.ts": [
    ['n.type === "videoGen"', 'n.type === "flow.videoGen"'],
    ['n.type === "imageGen"', 'n.type === "flow.imageGen"'],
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
