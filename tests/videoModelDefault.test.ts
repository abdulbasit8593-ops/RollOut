/**
 * P6.3b (2026-08-30) — ONE default video model. The user chose `veo-3-1`: a
 * fresh generator is born with it, a model-less node runs and is shown as it,
 * and the two model-id literals live only where they are a LIST, a WIRE map,
 * a TYPE, a picker label, a document-mention mapping or a rule — never a default.
 */
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { DEFAULT_VIDEO_MODEL, VIDEO_MODELS, videoModelById } from "../src/gen/models";
import { planDuration } from "../src/plugins/gen-kit/batchOps";
import { defaultGenData } from "../src/state/canvasStore";
import { defaultsFor } from "../src/kernel/registry/nodeTypes";
import { docVideoModel } from "../src/docs/canvasBuilder";
import "../src/canvas/nodeManifests";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The files that may spell a model id — each for a reason that is not "a default". */
const ALLOWED: Record<string, string> = {
  "/src/gen/models.ts": "the model list + the one DEFAULT_VIDEO_MODEL constant",
  "/src/types.ts": "the VideoModelId union",
  "/src/commands/schemas.ts": "the zod enum agents see",
  "/src/plugins/google-flow-nodes/client.ts": "WIRE_MODEL — the wire names (money path, ask-first; moved with the provider in FP1-1)",
  "/src/canvas/FlowCanvas.tsx": "the context-menu picker labels",
  "/src/docs/canvasBuilder.ts": "a document that says omni asks for Omni Flash by name",
  "/src/plugins/gen-kit/genFeature.ts": "newVideoFromMedia: a video ingredient is legal only on Omni Flash (a rule; moved in FP1-1)",
  "/src/plugins/google-flow-nodes/nodes.ts": "the provider DECLARES its default model ids to the factory (FP1-1) — a declaration, not a scattered default",
};

describe("one default video model (P6.3b)", () => {
  it("the decision is pinned: veo-3-1", () => {
    expect(DEFAULT_VIDEO_MODEL).toBe("veo-3-1");
    expect(VIDEO_MODELS.some((m) => m.id === DEFAULT_VIDEO_MODEL)).toBe(true);
  });

  it("born as, run as, shown as: the manifest default, the display fallback and the batch planner all follow the constant", () => {
    expect(defaultsFor("videoGen").videoModel).toBe(DEFAULT_VIDEO_MODEL);
    expect(defaultGenData("videoGen").videoModel).toBe(DEFAULT_VIDEO_MODEL);
    expect(videoModelById(undefined).id).toBe(DEFAULT_VIDEO_MODEL); // by id, not VIDEO_MODELS[1]
    expect(videoModelById("nope" as never).id).toBe(DEFAULT_VIDEO_MODEL);
    const modelless: Node = { id: "v", type: "flow.videoGen", position: { x: 0, y: 0 }, data: { prompt: "" } };
    expect(planDuration([modelless], 10)).toEqual({ apply: [], skipped: 1 }); // veo-3-1 tops out at 8
    expect(planDuration([modelless], 8)).toEqual({ apply: ["v"], skipped: 0 });
    expect(docVideoModel("veo" as never)).toBe(DEFAULT_VIDEO_MODEL);
    expect(docVideoModel("omni")).toBe("omni-flash");
  });

  it("grep gate: the model-id literals appear only where they are a list, a wire map, a type, a label, a mention mapping or a rule", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, src]) => /"(omni-flash|veo-3-1)"/.test(src))
      .map(([file]) => file)
      .filter((file) => !(file in ALLOWED));
    expect(offenders).toEqual([]);
    // guard the guard: a moved/renamed key would make these silently assert on undefined
    for (const key of ["/src/canvas/nodeManifests.ts", "/src/plugins/gen-kit/batchOps.ts", "/src/state/canvasStore.ts"]) {
      expect(SOURCES[key], `${key} must exist (did a file move?)`).toBeDefined();
      expect(SOURCES[key]).not.toMatch(/"(omni-flash|veo-3-1)"/);
    }
  });
});
