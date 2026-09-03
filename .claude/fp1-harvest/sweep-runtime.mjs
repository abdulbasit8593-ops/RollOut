// FP1-1 task 7: the last flowConfig readers move onto the kit runtime seam.
import { readFileSync, writeFileSync } from "node:fs";

const EDITS = {
  "src/commands/kernelWiring.ts": [
    ['import { getFlowConfig } from "../gen/flow/flowConfig";', 'import { providerRuntime } from "../plugins/gen-kit/runtime";'],
    ["testMode: () => getFlowConfig().testMode,", "testMode: () => providerRuntime().testMode(),"],
  ],
  "src/commands/defs/queries.ts": [
    ['import { getFlowConfig } from "../../gen/flow/flowConfig";', 'import { providerRuntime } from "../../plugins/gen-kit/runtime";'],
    ["testMode: getFlowConfig().testMode,", "testMode: providerRuntime().testMode(),"],
  ],
  "src/plugins/gen-kit/genFeature.ts": [
    ['import { getFlowConfig } from "../../gen/flow/flowConfig";', 'import { providerRuntime } from "./runtime";'],
    ["testMode: getFlowConfig().testMode,", "testMode: providerRuntime().testMode(),"],
    ["testMode: getFlowConfig().testMode,", "testMode: providerRuntime().testMode(),"],
  ],
  "src/plugins/gen-kit/jobQueue.ts": [
    ['import { getFlowConfig } from "../../gen/flow/flowConfig";', 'import { providerRuntime } from "./runtime";'],
    ["const max = Math.max(1, getFlowConfig().concurrency);", "const max = Math.max(1, providerRuntime().concurrency());"],
  ],
  "src/commands/defs/engine.ts": [
    ['import { getFlowConfig } from "../../gen/flow/flowConfig";', 'import { providerRuntime } from "../../plugins/gen-kit/runtime";'],
    ['import { SPEND_WORD } from "../../gen/flow/flowSettings";', ""],
    ['if (mode === "flow" && !getFlowConfig().testMode) {', 'if (mode === "flow" && !providerRuntime().testMode()) {'],
    [
      'if (cctx.source !== "ui") throw new KernelError("REJECTED", "Switching to FlowPilot with test mode OFF is a human decision.", "Only the Settings tab may do it; agents and plugins cannot.");',
      'if (cctx.source !== "ui") throw new KernelError("REJECTED", "Switching to the provider with test mode OFF is a human decision.", "Only the Settings tab may do it; agents and plugins cannot.");',
    ],
    [
      'if (confirm !== SPEND_WORD) throw new KernelError("REJECTED", "Switching to FlowPilot with test mode OFF spends real credits.", `Type ${SPEND_WORD} to confirm, or turn test mode back on first (Settings → FlowPilot).`);',
      'if (confirm !== providerRuntime().spendWord) throw new KernelError("REJECTED", "Switching to the provider with test mode OFF spends real credits.", `Type ${providerRuntime().spendWord} to confirm, or turn test mode back on first (the provider\\u2019s Settings section).`);',
    ],
    [
      'description: "Choose where pixels come from: flow (FlowPilot — real Google Flow jobs) or placeholder (fake local gradients, free). Switching to flow while test mode is OFF needs the confirm word SPEND.",',
      'description: "Choose where pixels come from: flow (the active generation provider — real jobs) or placeholder (fake local gradients, free). Switching to flow while the provider\\u2019s test mode is OFF needs its confirm word.",',
    ],
  ],
};

let total = 0;
for (const [file, pairs] of Object.entries(EDITS)) {
  let src = readFileSync(file, "utf8");
  for (const [from, to] of pairs) {
    if (!src.includes(from)) {
      console.warn(`MISS: ${file}: ${JSON.stringify(from.slice(0, 70))}`);
      continue;
    }
    src = src.replace(from, to);
    total++;
  }
  writeFileSync(file, src, "utf8");
}
console.log(`replaced ${total}`);
