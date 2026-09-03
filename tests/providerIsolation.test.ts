/**
 * I15 (FP1-1) — NOTHING provider-specific in core. No file outside
 * src/plugins/google-flow-nodes/ may reference FlowPilot, flowClient,
 * flowConfig, WIRE_MODEL, or Google model ids. The whitelist below is the
 * F1-mandated set of HONEST exceptions, each with its reason — an entry
 * without a reason is a review finding, not a pass.
 */
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Provider vocabulary that must not leak (word-ish boundaries where needed). */
const TOKENS = /FlowPilot|WIRE_MODEL|flowClient|flowConfig|nano-banana|veo-3|omni-flash|Google Flow/;

/** Files ALLOWED to carry provider vocabulary, each for a named reason. */
const ALLOWED: Record<string, string> = {
  // ---- the provider plugin itself: the whole point of I15 ----
  "/src/plugins/google-flow-nodes/client.ts": "the provider",
  "/src/plugins/google-flow-nodes/config.ts": "the provider",
  "/src/plugins/google-flow-nodes/settings.ts": "the provider",
  "/src/plugins/google-flow-nodes/manifest.ts": "the provider",
  "/src/plugins/google-flow-nodes/index.ts": "the provider",
  "/src/plugins/google-flow-nodes/nodes.ts": "the provider (declares its default model ids to the factory)",
  "/src/plugins/google-flow-nodes/GoogleFlowSection.tsx": "the provider's Settings section",
  // ---- documented exceptions outside the plugin ----
  "/src/docs/types.ts": "the Documents SCRIPT vocabulary (veo-3.1/omni are values in user documents, a persisted format)",
  "/src/docs/docsStore.ts": "reads/toggles the script vocabulary above",
  "/src/docs/DocsView.tsx": "renders the script vocabulary above",
  "/src/docs/canvasBuilder.ts": "the ONE doc-vocab → app-model-id mapping (docVideoModel; goes when Documents becomes a plugin — ch17 backlog)",
};

describe("I15 — provider isolation (the FP1-1 grep gate)", () => {
  it("zero provider references outside src/plugins/google-flow-nodes/ (whitelist = named, reasoned exceptions)", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([file]) => !file.startsWith("/src/plugins/google-flow-nodes/"))
      .filter(([, src]) => TOKENS.test(src))
      .map(([file]) => file)
      .filter((file) => !(file in ALLOWED));
    expect(offenders).toEqual([]);
  });

  it("every whitelist entry still exists and still needs its exception (a stale row is debt)", () => {
    for (const [file, reason] of Object.entries(ALLOWED)) {
      expect(SOURCES[file], `${file} vanished — drop its whitelist row (${reason})`).toBeDefined();
      expect(TOKENS.test(SOURCES[file]), `${file} is clean now — drop its whitelist row (${reason})`).toBe(true);
    }
  });

  it("the old compat shims are DEAD: src/gen/flow/ no longer exists in the source tree", () => {
    const ghosts = Object.keys(SOURCES).filter((f) => f.startsWith("/src/gen/flow/") || f === "/src/gen/models.ts");
    expect(ghosts).toEqual([]);
  });
});
