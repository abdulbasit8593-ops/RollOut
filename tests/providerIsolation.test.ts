/**
 * I15 (FP1-1) — NOTHING provider-specific in core. No file outside
 * src/plugins/google-flow-nodes/ may reference FlowPilot, flowClient,
 * flowConfig, WIRE_MODEL, or Google model ids. The whitelist below is the
 * F1-mandated set of HONEST exceptions, each with its reason — an entry
 * without a reason is a review finding, not a pass.
 */
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/**
 * Provider vocabulary that must not leak. CASE-INSENSITIVE (review: "FlowPilot"
 * in a comment leaked as "flowpilot" would pass a sensitive grep), and the
 * `[- ]` alternations catch both the MODEL IDS (veo-3, omni-flash) and the
 * marketing LABELS (Veo 3.1, Omni Flash, Nano Banana) that reviews found in
 * core comments and agent-visible descriptions.
 */
const TOKENS = /FlowPilot|WIRE_MODEL|flowClient|flowConfig|nano[- ]banana|veo[- ]3|omni[- ]flash|Google Flow/i;

/** The second provider's words (FR-GEN-08): its own folder alone may say them. */
const FAL_TOKENS = /fal\.ai|queue\.fal\.run|fal-ai\//i;

/** Files ALLOWED to carry provider vocabulary, each for a named reason. */
const ALLOWED: Record<string, string> = {
  // ---- the provider plugin itself: the whole point of I15 ----
  "/src/plugins/google-flow-nodes/client.ts": "the provider",
  "/src/plugins/google-flow-nodes/config.ts": "the provider",
  "/src/plugins/google-flow-nodes/settings.ts": "the provider",
  "/src/plugins/google-flow-nodes/manifest.ts": "the provider",
  // (index.ts dropped 2026-09-05: its Settings section title became "Generation engine" and nothing provider-named is left in it)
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

  it("FR-GEN-08: zero fal references outside src/plugins/fal-provider/", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([file]) => !file.startsWith("/src/plugins/fal-provider/"))
      .filter(([file, src]) => FAL_TOKENS.test(src) && file !== "/tests/providerIsolation.test.ts")
      .map(([file]) => file);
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

/**
 * F1 (the pack's corner-case ledger) — after the v6 rename, a bare
 * "imageGen"/"videoGen" string literal in code is a bug: type checks and
 * creation sites go through `generatorTypeId()` / the registry, never a spelled
 * id. The whitelist is every file that LEGITIMATELY still says the old word —
 * the alias/migration machinery itself — each with its reason.
 */
const LEGACY_LITERAL = /["'`](imageGen|videoGen)["'`]/;

const F1_ALLOWED: Record<string, string> = {
  "/src/types.ts": "LegacyGenKind — THE bridge type the old ids live in",
  "/src/storage/migrations.ts": "the v6 migration reads the OLD ids to rewrite them",
  "/src/plugins/google-flow-nodes/nodes.ts": "declares the one-version aliases to the factory",
  "/src/commands/defs/canvas.ts": "zod enum accepts the pre-v6 ids so old recipes replay (handlers normalize)",
  "/src/commands/defs/gen.ts": "zod enum accepts the pre-v6 ids so old recipes replay (handlers normalize)",
  "/src/state/canvasStore.ts": "comment documenting addGenNode's legacy-id normalization",
  "/src/plugins/gen-kit/nodeTypes.ts": "the factory's doc comment names the aliases it registers",
  "/src/kernel/registry/nodeTypes.ts": "the alias machinery's own doc comments",
};

describe("F1 — no bare generator type literals after the v6 rename", () => {
  it("zero \"imageGen\"/\"videoGen\" literals outside the alias/migration machinery", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, src]) => LEGACY_LITERAL.test(src))
      .map(([file]) => file)
      .filter((file) => !(file in F1_ALLOWED));
    expect(offenders).toEqual([]);
  });

  it("every F1 whitelist entry still exists and still needs its exception", () => {
    for (const [file, reason] of Object.entries(F1_ALLOWED)) {
      expect(SOURCES[file], `${file} vanished — drop its F1 row (${reason})`).toBeDefined();
      expect(LEGACY_LITERAL.test(SOURCES[file]), `${file} is clean now — drop its F1 row (${reason})`).toBe(true);
    }
  });
});
