/**
 * FP1-1 review round — the generator FACTORY gets direct tests through a
 * SYNTHETIC provider (deliberately not Google): the manifests must derive from
 * the catalog (capability-driven ports), a bad declared default must be
 * TERMINAL, predicates must be namespaced so two providers coexist, and the
 * disposer must take the types, the predicate and the generator-id records
 * with it. tests/setup.ts has already armed the real flow.* provider — the
 * coexistence tests lean on that on purpose.
 */
import { describe, expect, it } from "vitest";
import { createGeneratorNodeType, generatorTypeId, registerProviderNodeTypes, type ProviderNodeTypeOptions } from "../src/plugins/gen-kit/nodeTypes";
import type { GenerationProvider, ModelCapabilities, ModelEntry } from "../src/plugins/gen-kit/provider";
import { connectionVerdict, describeNodeTypes, getNodeType, registerNodeType, unregisterNodeType, type NodeLike } from "../src/kernel/registry/nodeTypes";
import "../src/canvas/nodeManifests"; // the six core manifests (genVideo is the verdict tests' source type)

const NONE: ModelCapabilities = { aspects: ["9:16"], frames: { first: false, last: false }, refs: { image: false, video: false, max: 0 }, maxBatch: 4 };

const model = (id: string, kind: "image" | "video", capabilities: ModelCapabilities = NONE): ModelEntry => ({
  id,
  wireId: `wire-${id}`,
  kind,
  label: id.toUpperCase(),
  tier: "cheap",
  capabilities,
});

const provider = (models: ModelEntry[]): GenerationProvider => ({
  id: "synthetic",
  label: "Synthetic",
  models,
  capabilities: (id) => models.find((m) => m.id === id)!.capabilities,
  submit: async () => ({ jobId: "j" }),
  poll: async () => ({ state: "queued" as const }),
  download: async () => new Blob(),
});

const opts = (over: Partial<ProviderNodeTypeOptions> = {}): ProviderNodeTypeOptions => ({
  namespace: "synth",
  image: { defaultModelId: "img" },
  video: { defaultModelId: "vid", defaultMode: "frames", defaultDuration: 4 },
  ...over,
});

describe("createGeneratorNodeType — ports DERIVE from the catalog", () => {
  it("a provider whose models take no refs and no frames gets bare generators (no ref port, no frame slots, no defaultInPort)", () => {
    const p = provider([model("img", "image"), model("vid", "video", { ...NONE, durations: [4] })]);
    const image = createGeneratorNodeType(p, "image", opts());
    const video = createGeneratorNodeType(p, "video", opts());
    expect(image.id).toBe("synth.imageGen");
    expect(image.ports.map((x) => x.id)).toEqual(["note", "out"]);
    expect(video.ports.map((x) => x.id)).toEqual(["note", "out"]);
    expect(video.defaultInPort).toBeUndefined(); // nothing for a handle-less connection to land on
    // the node standard (F3): the same card, with no port presentation for ports that do not exist
    for (const m of [image, video]) {
      expect(m.ui.size).toEqual({ mode: "fixed", w: 440, h: 212 });
      expect(m.ui.header?.chipsFn).toBe("gen.modelChip");
      expect(m.ui.ports).toBeUndefined();
    }
  });

  it("capable models grow the ports back: refs → ref port (+ video defaultInPort), frames → both frame slots, predicate NAMESPACED", () => {
    const caps: ModelCapabilities = { aspects: ["9:16"], durations: [4, 8], frames: { first: true, last: true }, refs: { image: true, video: true, max: 3 }, maxBatch: 4 };
    const p = provider([model("img", "image", { ...NONE, refs: { image: true, video: false, max: 3 } }), model("vid", "video", caps)]);
    const image = createGeneratorNodeType(p, "image", opts());
    const video = createGeneratorNodeType(p, "video", opts());
    expect(image.ports.map((x) => x.id)).toEqual(["note", "ref", "out"]);
    expect(video.ports.map((x) => x.id)).toEqual(["note", "ref", "frameFirst", "frameLast", "out"]);
    expect(video.defaultInPort).toBe("ref");
    expect(video.ports.find((x) => x.id === "ref")?.predicate).toBe("synth.videoRefsAllowed");
    // the manifests carry the agent-facing model cards (app ids, never wire ids)
    expect(video.models?.map((m) => m.id)).toEqual(["vid"]);
    expect(JSON.stringify(video.models)).not.toMatch(/wire-/);
    // the ports' presentation follows the ports: a caption + a click on each, the video kind's mode ghosts
    expect(Object.keys(image.ui.ports ?? {})).toEqual(["ref"]);
    expect(Object.keys(video.ui.ports ?? {})).toEqual(["ref", "frameFirst", "frameLast"]);
    expect(video.ui.ports?.ref.activeWhen).toEqual({ field: "mode", equals: "ingredients" });
    expect(video.ui.ports?.frameLast).toMatchObject({ caption: "2", activeWhen: { field: "mode", equals: "frames" }, showFilled: true });
  });
});

describe("registerProviderNodeTypes — validation, coexistence, disposal", () => {
  it("a declared default model the catalog does not have is TERMINAL (a silent fallback could pick a premium tier)", () => {
    const p = provider([model("img", "image"), model("vid", "video")]);
    expect(() => registerProviderNodeTypes(p, opts({ image: { defaultModelId: "ghost" } }))).toThrow(/default image model "ghost"/);
    expect(() => registerProviderNodeTypes(p, opts({ video: { defaultModelId: "ghost", defaultMode: "frames", defaultDuration: 4 } }))).toThrow(/default video model "ghost"/);
    expect(getNodeType("synth.imageGen")).toBeUndefined(); // nothing half-registered
  });

  it("two providers COEXIST: namespaced types and predicates never clobber the armed flow.* provider's", () => {
    const caps: ModelCapabilities = { aspects: ["9:16"], durations: [4], frames: { first: false, last: false }, refs: { image: true, video: true, max: 3 }, maxBatch: 4 };
    const p = provider([model("img", "image"), model("vid", "video", caps)]);
    const dispose = registerProviderNodeTypes(p, opts());
    try {
      const d = describeNodeTypes();
      const ref = (id: string) => d.nodeTypes.find((n) => n.id === id)?.ports.find((x) => x.id === "ref");
      expect(ref("synth.videoGen")?.predicate).toBe("synth.videoRefsAllowed");
      expect(ref("flow.videoGen")?.predicate).toBe("flow.videoRefsAllowed"); // untouched
      // the synthetic predicate answers from the SYNTHETIC catalog
      const clip: NodeLike = { id: "clip", type: "genVideo", data: {} };
      const gen = (data: Record<string, unknown>): NodeLike => ({ id: "gen", type: "synth.videoGen", data });
      expect(connectionVerdict(clip, gen({ videoModel: "vid", mode: "ingredients" }), "ref").valid).toBe(true);
      expect(connectionVerdict(clip, gen({ videoModel: "vid", mode: "frames" }), "ref").valid).toBe(false);
    } finally {
      dispose();
    }
  });

  it("the disposer takes EVERYTHING: both types, the predicate, and the generator-id records", () => {
    const p = provider([model("img", "image"), model("vid", "video", { ...NONE, refs: { image: true, video: true, max: 3 } })]);
    const dispose = registerProviderNodeTypes(p, opts());
    expect(generatorTypeId("image")).toBe("synth.imageGen"); // last registration wins (single-provider semantics today — ch17 backlog)
    dispose();
    expect(getNodeType("synth.imageGen")).toBeUndefined();
    expect(getNodeType("synth.videoGen")).toBeUndefined();
    expect(generatorTypeId("image")).toBeUndefined();
    expect(generatorTypeId("video")).toBeUndefined();
    // the predicate went too: a probe type referencing it now gets "not registered", not a silent pass
    registerNodeType({
      id: "probe.sink",
      name: "Probe",
      category: "test",
      ports: [{ id: "ref", dataType: "media", direction: "in", capacity: "many", label: "Ref", predicate: "synth.videoRefsAllowed" }],
      defaults: {},
      agent: { description: "test probe" },
      ui: { component: "ProbeNode" },
    });
    try {
      const verdict = connectionVerdict({ id: "clip", type: "genVideo", data: {} }, { id: "sink", type: "probe.sink", data: {} }, "ref");
      expect(verdict.valid).toBe(false);
      expect(verdict.reason).toMatch(/not registered/);
    } finally {
      unregisterNodeType("probe.sink");
    }
  });
});
