/**
 * P6.3b (2026-08-30), re-grounded by FP1-1 — ONE default video model. The
 * authority moved: the PROVIDER declares its defaults to the gen-kit factory
 * (google-flow-nodes/nodes.ts → veo-3-1), the generator manifest carries
 * them, and every "model-less node" question is answered from the catalog.
 * The old grep gate (model ids only where they are data) lives on, wider, in
 * tests/providerIsolation.test.ts (the I15 gate).
 */
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { clampDuration, defaultVideoModelId, durationsOf, videoModelById } from "../src/plugins/gen-kit/catalog";
import { planDuration } from "../src/plugins/gen-kit/batchOps";
import { defaultGenData } from "../src/state/canvasStore";
import { defaultsFor } from "../src/kernel/registry/nodeTypes";
import { docVideoModel } from "../src/docs/canvasBuilder";

describe("one default video model (P6.3b, catalog-driven since FP1-1)", () => {
  it("the decision is pinned: veo-3-1, declared by the provider, carried by the manifest", () => {
    expect(defaultVideoModelId()).toBe("veo-3-1");
    expect(defaultsFor("flow.videoGen").videoModel).toBe("veo-3-1");
  });

  it("born as, run as, shown as: manifest default, display fallback and batch planner all follow the declaration", () => {
    expect(defaultGenData("flow.videoGen").videoModel).toBe(defaultVideoModelId());
    expect(videoModelById(undefined).id).toBe(defaultVideoModelId()); // by id, never by list position
    expect(videoModelById("nope").id).toBe(defaultVideoModelId());
    const modelless: Node = { id: "v", type: "flow.videoGen", position: { x: 0, y: 0 }, data: { prompt: "" } };
    expect(planDuration([modelless], 10)).toEqual({ apply: [], skipped: 1 }); // veo-3-1 tops out at 8
    expect(planDuration([modelless], 8)).toEqual({ apply: ["v"], skipped: 0 });
    expect(durationsOf(undefined)).toEqual([4, 6, 8]);
    expect(clampDuration(undefined, 10)).toBe(8);
    expect(docVideoModel("veo" as never)).toBe(defaultVideoModelId());
    expect(docVideoModel("omni")).toBe("omni-flash");
  });
});
