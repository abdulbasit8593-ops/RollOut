// FP1-1 task 8: handbook prose refresh — exact replacements only.
import { readFileSync, writeFileSync } from "node:fs";

const EDITS = {
  "docs/handbook/command-catalog.md": [
    [
      "The card turns cancelled (calm, not an error); FlowPilot may still finish server-side. |",
      "The card turns cancelled (calm, not an error); the provider may still finish server-side. |",
    ],
    [
      "| `engine.setMode` | `mode` `confirm?` | none | always | no | Choose where pixels come from: flow (FlowPilot — real Google Flow jobs) or placeholder (fake local gradients, free). Switching to flow while test mode is OFF needs the confirm word SPEND. |",
      "| `engine.setMode` | `mode` `confirm?` | none | always | no | Choose where pixels come from: flow (the active generation provider — real jobs) or placeholder (fake local gradients, free). Switching to flow while the provider's test mode is OFF needs its confirm word. |",
    ],
  ],
  "docs/handbook/errors.md": [
    [
      "(the FlowPilot `NETWORK` checklist is the house style)",
      "(the Google Flow provider's `NETWORK` checklist is the house style)",
    ],
  ],
  "docs/handbook/index.md": [
    [
      "dangerous settings and the FlowPilot section; the reset | Phase 7 |",
      "dangerous settings and the provider section (moved to google-flow-nodes in FP1-1); the reset | Phase 7 |",
    ],
  ],
  "docs/handbook/plugins.md": [
    [
      "| `settings` | tab (icon-only), sections FlowPilot / Plugins / Theme / Danger zone, 3 commands |",
      "| `settings` | tab (icon-only), sections Plugins / Agent / Theme / Danger zone, 3 commands (the provider section moved to google-flow-nodes in FP1-1) |",
    ],
  ],
  "docs/handbook/settings.md": [
    ["dangerous settings with a confirm word (test mode), the FlowPilot section, the reset", "dangerous settings with a confirm word (test mode), the provider section, the reset"],
    ["the app's own settings live under the id `kernel` (the theme, the FlowPilot section); the Documents slice's secret lives under `docs`.", "the app's own settings live under the id `kernel` (the theme, the worker flag); a provider's money-path settings live under ITS plugin id (FP1-1); the Documents slice's secret lives under `docs`."],
    ["`loadSettingsAndApply()` is the FIRST awaited step: values are in memory (and the FlowPilot config applied) before any job can run.", "`loadSettingsAndApply()` is the FIRST awaited step: values are in memory before any job can run (the provider plugin applies its own config at activation, still before the app step)."],
  ],
  "docs/handbook/runs-and-processes.md": [
    [
      '3. **The transport** (`FlowTransport.generateX(req, ctx: { signal, progress })`): `flowClient` passes the signal to every `fetch`, races the poll sleep against it, checks `isCancellation(e)` **before** wrapping a throw into `NETWORK`, and prints the honesty line: *"job J1 cancelled — FlowPilot may still finish it server-side; we stopped listening"* (there is no recall endpoint). The placeholder aborts its fake-latency sleep and its `MediaRecorder` capture loop.',
      '3. **The provider** (since FP1-1: the kit\'s `runProviderJob` loop drives `submit → poll → download`; the provider\'s client passes the signal to every `fetch`): an abort mid-poll fires the courtesy `cancel()` once and checks `isCancellation(e)` **before** wrapping a throw into `NETWORK`; the honesty line survives verbatim: *"job J1 cancelled — FlowPilot may still finish it server-side; we stopped listening"* (there is no recall endpoint). The placeholder aborts its fake-latency sleep and its `MediaRecorder` capture loop.',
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
