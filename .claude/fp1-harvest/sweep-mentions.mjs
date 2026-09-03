// FP1-1 task 7: the last provider mentions in core — one real bug
// (genFeature's hardcoded omni-flash) and a pile of comments/copy.
import { readFileSync, writeFileSync } from "node:fs";

const EDITS = {
  "src/plugins/gen-kit/genFeature.ts": [
    [
      '.updateNodeData(genId, { videoModel: "omni-flash", mode: "ingredients" as VideoMode });',
      '.updateNodeData(genId, { videoModel: videoRefCapableModelId(), mode: "ingredients" as VideoMode });',
    ],
  ],
  "src/plugins/settings/manifest.ts": [['    { id: "flowpilot", title: "FlowPilot", order: 45 },\n', ""]],
  "src/plugins/settings/index.ts": [["// FP1-1: the FlowPilot section moved to the google-flow-nodes plugin — a money path travels with its provider", "// FP1-1: the engine/provider section moved to the google-flow-nodes plugin — a money path travels with its provider"]],
  "src/plugins/settings/DangerZone.tsx": [["(theme, FlowPilot)", "(theme, provider settings)"]],
  "src/BrollCanvasApp.tsx": [["// values in memory and FlowPilot config applied before anything can run (J15, P7.2.4)", "// values in memory before anything can run (J15; the provider plugin applies its own config at activation)"]],
  "src/state/controller.ts": [["// Phase 7: settings first — FlowPilot config and every plugin's values must be in memory before the first job", "// Phase 7: settings first — every plugin's values must be in memory before the first job"]],
  "src/state/settingsWiring.ts": [
    ['// the app\'s own settings ("kernel" is the pseudo-plugin): the theme now, the FlowPilot section in Task 10', '// the app\'s own settings ("kernel" is the pseudo-plugin)'],
    ["// FP1-1: the four FlowPilot settings moved to the google-flow-nodes plugin", "// FP1-1: the four provider settings moved to the google-flow-nodes plugin"],
    ["/** Boot: read the store. (The FlowPilot values are applied by the", "/** Boot: read the store. (The provider values are applied by the"],
  ],
  "src/commands/defs/run.ts": [
    ["* terminal narrates at info. FlowPilot may still finish a job server-side; we", "* terminal narrates at info. The provider may still finish a job server-side; we"],
    ["The card turns cancelled (calm, not an error); FlowPilot may still finish server-side.", "The card turns cancelled (calm, not an error); the provider may still finish server-side."],
  ],
  "src/plugins/terminal/TerminalPanel.tsx": [["*     from: FlowPilot (live Google Flow jobs) vs Placeholder (fake local", "*     from: the active provider (live generation jobs) vs Placeholder (fake local"]],
  "src/plugins/gen-kit/runKey.ts": [
    ["* private to flowClient (the money-path file), and while testMode is ON every", "* private to the provider's wire client (the money-path file), and while testMode is ON every"],
    ['/** the APP model id (e.g. "nano-banana-2"), never the wire string */', "/** the APP model id from the catalog, never the wire string */"],
  ],
  "src/plugins/gen-kit/EngineChip.tsx": [
    ["* The ONE engine chip (Phase 4, F7): shows where pixels come from — FlowPilot\n * (live Google Flow jobs) vs Placeholder (fake local gradients). Mounted by", "* The ONE engine chip (Phase 4, F7): shows where pixels come from — the\n * active provider (live generation jobs) vs Placeholder (fake gradients). Mounted by"],
    ["* switch lives in Settings → FlowPilot behind the credit-spend confirm", "* switch lives in the provider's Settings section behind the credit-spend confirm"],
    ["`${engineBanner()} — change it in Settings → FlowPilot`", "`${engineBanner()} — change it in Settings`"],
    ['{flow ? "FlowPilot" : "Placeholder"}', '{flow ? providerChipLabel() : "Placeholder"}'],
  ],
  "src/plugins/gen-kit/engine.ts": [
    ['*                          "flow"        → Google Flow API  (flow/flowClient)', '*                          "flow"        → the registered provider\'s transport'],
    ["* While flowConfig.testMode is on, everything sent over the wire is forced", "* While the provider's test mode is on, everything sent over the wire is forced"],
    ["* to veo-3.1-lite at low priority (see flow/flowConfig.ts).", "* to its cheap tier at low priority (the provider's config decides)."],
    ['*   • in the app (a window exists): "flow" — the FlowPilot integration is', '*   • in the app (a window exists): "flow" — the provider integration is'],
    ['* exactly the "why did I get the fake video?" trap. If FlowPilot isn\'t', '* exactly the "why did I get the fake video?" trap. If the provider isn\'t'],
    ["/** local queue lane; the wire priority is decided by flowConfig */", "/** local queue lane; the wire priority is the provider's business */"],
    ['`${label} → ${mode === "flow" ? "FlowPilot" : "placeholder painter (no FlowPilot call)"}`', '`${label} → ${mode === "flow" ? "the provider" : "placeholder painter (no provider call)"}`'],
    ['`${label} → ${mode === "flow" ? "FlowPilot" : "placeholder painter (no FlowPilot call)"}`', '`${label} → ${mode === "flow" ? "the provider" : "placeholder painter (no provider call)"}`'],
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
