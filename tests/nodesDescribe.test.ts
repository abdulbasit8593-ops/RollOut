/**
 * Phase 6, P6.5 (H9) — `nodes.describe`: the teaching card an agent reads
 * before canvas.connect. The full unfiltered answer is snapshotted (the
 * manifests ARE the docs, so a manifest change shows up here on purpose).
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { NodeTypesDescriptionSchema } from "../src/commands/schemas";
import { CONNECTION_RULES, describeNodeTypes } from "../src/kernel/registry/nodeTypes";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";
import "../src/canvas/nodeManifests";

const bus = createCommandBus();
registerCoreCommands(bus);

describe("nodes.describe — the teaching card", () => {
  it("unfiltered: six node types, six data types, the rules; validates against its own schema; plain JSON", () => {
    const d = describeNodeTypes();
    expect(d.query).toBeNull();
    expect(d.nodeTypes.map((n) => n.id)).toEqual(["asset", "flow.imageGen", "flow.videoGen", "genImage", "genVideo", "text"]); // v6: canonical ids only — aliases are never described
    expect(d.dataTypes.map((t) => t.id)).toEqual(["annotation", "asset", "audio", "image", "media", "video"]); // 2026-09-17: asset (image | video | audio) and audio
    expect(d.rules).toEqual([...CONNECTION_RULES]);
    expect(NodeTypesDescriptionSchema.safeParse(d).success).toBe(true);
    expect(() => assertPayloadSerializable(d)).not.toThrow();
    expect(d).toMatchSnapshot();
  });

  it("kernel-owned ports are not listed: a generator has no out port here, a result card no in port", () => {
    const d = describeNodeTypes();
    const by = (id: string) => d.nodeTypes.find((n) => n.id === id)!;
    expect(by("flow.imageGen").ports.map((p) => p.id)).toEqual(["ref"]);
    expect(by("flow.videoGen").ports.map((p) => p.id)).toEqual(["ref", "frameFirst", "frameLast"]);
    expect(by("genImage").ports.map((p) => p.id)).toEqual(["out"]);
    expect(by("asset").ports.find((p) => p.id === "out")).toMatchObject({ dataType: "asset", resolveType: { fromData: "kind" } });
    expect(by("flow.videoGen").ports.find((p) => p.id === "frameFirst")).toMatchObject({ capacity: 1, slot: "first" });
    expect(by("flow.imageGen").ports.find((p) => p.id === "ref")).not.toHaveProperty("predicate");
    expect(by("flow.videoGen").ports.find((p) => p.id === "ref")).toMatchObject({ predicate: "flow.videoRefsAllowed", capacity: "many" }); // NAMESPACED (review N7: two providers must not clobber each other's predicate)
    expect(by("flow.videoGen").defaultInPort).toBe("ref");
    expect(by("flow.imageGen").defaultInPort).toBeUndefined();
  });

  it("generators expose their MODELS with capabilities (FP1-1 — app ids only, never wire ids); non-generators expose none", () => {
    const d = describeNodeTypes();
    const by = (id: string) => d.nodeTypes.find((n) => n.id === id)!;
    const images = by("flow.imageGen").models!;
    const videos = by("flow.videoGen").models!;
    expect(images.length).toBeGreaterThan(0);
    expect(videos.length).toBeGreaterThan(0);
    for (const m of [...images, ...videos]) {
      expect(m).toMatchObject({ id: expect.any(String), label: expect.any(String), tier: expect.any(String) });
      expect(m.capabilities).toMatchObject({ refs: expect.any(Object), frames: expect.any(Object) });
      expect(JSON.stringify(m)).not.toMatch(/wireId|testModeWireId/); // wire vocabulary never reaches an agent
    }
    // the default model the manifest declares is one of the described models
    expect(images.map((m) => m.id)).toContain(by("flow.imageGen").defaults.model);
    expect(videos.map((m) => m.id)).toContain(by("flow.videoGen").defaults.videoModel);
    for (const plain of ["asset", "genImage", "genVideo", "text"]) expect(by(plain).models).toBeUndefined();
  });

  it("query filters on id / name / category / description (case-insensitive) and narrows the data types to the ones in use", () => {
    const video = describeNodeTypes("VIDEO");
    expect(video.query).toBe("video");
    expect(video.nodeTypes.map((n) => n.id)).toEqual(["asset", "flow.videoGen", "genVideo"]); // asset: its description says image or video
    expect(video.dataTypes.map((t) => t.id)).toEqual(["asset", "audio", "image", "media", "video"]); // the asset union pulls in its members (audio too); no note anchors
    const notes = describeNodeTypes("notes");
    expect(notes.nodeTypes.map((n) => n.id)).toEqual(["text"]);
    expect(notes.dataTypes.map((t) => t.id)).toEqual([]); // a text label has no port, so no data type is in use
    expect(describeNodeTypes("weather").nodeTypes).toEqual([]);
    expect(describeNodeTypes("   ").query).toBeNull();
  });

  it("through the bus: agent-visible, always available, undo none; the result is a fresh copy every time", async () => {
    expect(bus.getSpec("nodes.describe")).toMatchObject({ agentVisible: true, availableWhen: "always", undo: "none" });
    const r = await bus.dispatch("nodes.describe", { query: "image" });
    expect(r.ok).toBe(true);
    const v = (r as { value: ReturnType<typeof describeNodeTypes> }).value;
    expect(v.nodeTypes.map((n) => n.id)).toEqual(["asset", "flow.imageGen", "flow.videoGen", "genImage"]); // videoGen takes image references
    const again = await bus.dispatch("nodes.describe", {});
    expect((again as { value: ReturnType<typeof describeNodeTypes> }).value.nodeTypes[0].defaults).not.toBe(describeNodeTypes().nodeTypes[0].defaults);
  });
});

