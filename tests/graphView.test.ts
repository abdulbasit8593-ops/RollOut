import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests"; // the derived status reads each type's manifest (ui.status), as the app always has them
import { agentDataKeys, compactGraph, type GraphRuns } from "../src/commands/graphView";
import { registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import type { RunView } from "../src/kernel/runs/runRegistry";
import { CompactGraphSchema } from "../src/commands/schemas";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";

describe("graph.get compact view", () => {
  it("whitelists data per node type, drops RF internals, keeps edges as ids + kind/slot", () => {
    const nodes = [
      {
        id: "a",
        type: "asset",
        position: { x: 1, y: 2 },
        width: 170,
        measured: { width: 170, height: 236 },
        dragging: false,
        selected: true,
        data: { kind: "image", status: "ready", name: "a.png", path: "C:/a.png", posterKey: "poster:a", secret: "no" },
      },
      // v6 canonical id — the whitelist keys on flow.* (a pre-v6 doc is rewritten at load, so old ids never reach graph.get)
      { id: "g", type: "flow.imageGen", position: { x: 0, y: 0 }, data: { prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true } },
      {
        id: "r",
        type: "genImage",
        position: { x: 0, y: 0 },
        // no name: the display name derives from the PARENT generator (FP1-2 rule 3)
        data: { status: "ready", genId: "g", batchId: "b", runId: "run_1", prompt: "p", model: "nano-banana-2", aspect: "9:16", picked: true, seq: 3, blobKey: "genimg:r" },
      },
      {
        id: "v",
        type: "genVideo",
        position: { x: 0, y: 0 },
        // Phase 12: runId/aspect/mode ride the whitelist; FP1-2: trim/speed/mediaDurationSec too; a secret-named stray must not
        data: { status: "ready", genId: "g", batchId: "b", runId: "run_2", prompt: "p", videoModel: "veo-3-1", durationSec: 8, mediaDurationSec: 8.04, trim: { inSec: 1, outSec: 4 }, speed: 2, aspect: "9:16", mode: "frames", name: "v", secret: "never" },
      },
      { id: "t", type: "text", position: { x: 0, y: 0 }, data: { text: "note", name: "Sticky" } },
      { id: "u", type: "asset", position: { x: 0, y: 0 }, data: { kind: "video", status: "ready", name: "u.mp4", path: "C:/u.mp4", trim: { inSec: 0, outSec: 2 }, speed: 0.5, mediaDurationSec: 12 } },
    ];
    const edges = [{ id: "e", source: "a", target: "g", sourceHandle: "out", targetHandle: "ref", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } }];
    const g = compactGraph(nodes as never, edges as never, { canvasId: "c", name: "one", rev: 3 });
    expect(() => assertPayloadSerializable(g)).not.toThrow();
    expect(CompactGraphSchema.safeParse(g).success).toBe(true);
    // the raw status word never rides the view: status is DERIVED (idle — no run, no outcome) and readiness is mediaReady
    expect(g.nodes[0]).toEqual({ id: "a", type: "asset", position: { x: 1, y: 2 }, width: 170, height: 236, selected: true, displayName: "a.png", status: "idle", mediaReady: true, data: { kind: "image", name: "a.png" }, omittedKeys: ["status", "path", "posterKey", "secret"] }); // FR-AGT-06: the keys the view leaves out are named, never their values
    expect(g.nodes[1].data).toEqual({ prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true });
    expect(g.nodes[2].data).toEqual({ genId: "g", batchId: "b", runId: "run_1", prompt: "p", model: "nano-banana-2", aspect: "9:16", picked: true, seq: 3, blobKey: "genimg:r" });
    expect(g.nodes[3].data).toEqual({ genId: "g", batchId: "b", runId: "run_2", prompt: "p", videoModel: "veo-3-1", durationSec: 8, mediaDurationSec: 8.04, trim: { inSec: 1, outSec: 4 }, speed: 2, aspect: "9:16", mode: "frames", name: "v" });
    expect(g.nodes[4].data).toEqual({ name: "Sticky", text: "note" });
    expect(g.nodes[5].data).toEqual({ kind: "video", name: "u.mp4", mediaDurationSec: 12, trim: { inSec: 0, outSec: 2 }, speed: 0.5 });
    // FP1-2: the ONE derived name rides every compact node (file name · prompt · parent generator · seq · own name · the override)
    expect(g.nodes.map((x) => x.displayName)).toEqual(["a.png", "p", "p · 3", "v", "Sticky", "u.mp4"]);
    expect(g.edges).toEqual([{ id: "e", source: "a", target: "g", kind: "ref", slot: "first" }]);
    expect(g).toMatchObject({ canvasId: "c", name: "one", rev: 3, viewport: { x: 0, y: 0, zoom: 1 } });
  });

  it("a plugin type's manifest names its agent-visible data keys (agent.dataKeys); a type without any shows an empty data object", () => {
    registerNodeType({
      id: "test.captions",
      name: "Captions",
      category: "results",
      ports: [],
      defaults: {},
      agent: { description: "a test captions card", dataKeys: ["language", "srtPath"] },
      ui: { component: "TestBody", size: { mode: "fixed", w: 100, h: 100 }, header: { variant: "none" }, status: { pill: "none" }, minimapColor: "#888888" },
    });
    registerNodeType({ id: "test.mute", name: "Mute", category: "results", ports: [], defaults: {}, agent: { description: "says nothing" }, ui: { component: "TestBody", size: { mode: "fixed", w: 10, h: 10 }, header: { variant: "none" }, status: { pill: "none" }, minimapColor: "#888888" } });
    try {
      expect(agentDataKeys("test.captions")).toEqual(["language", "srtPath"]);
      expect(agentDataKeys("test.mute")).toEqual([]);
      expect(agentDataKeys("asset")).toContain("kind"); // the core whitelist still wins for the core types
      const g = compactGraph(
        [
          { id: "c", type: "test.captions", position: { x: 0, y: 0 }, data: { language: "en", srtPath: "C:/clip.srt", words: [{ text: "hi", start: 0, end: 1 }], secret: "no" } },
          { id: "m", type: "test.mute", position: { x: 0, y: 0 }, data: { anything: 1 } },
        ] as never,
        [],
        { canvasId: "c", name: "keys", rev: 1 },
      );
      expect(g.nodes[0].data).toEqual({ language: "en", srtPath: "C:/clip.srt" }); // the big arrays stay out — a read command serves them
      expect(g.nodes[1].data).toEqual({});
    } finally {
      unregisterNodeType("test.captions");
      unregisterNodeType("test.mute");
    }
  });

  it("status is DERIVED per node (the run, else lastRun, else the orphan rule, else idle), mediaReady is the media's facts, and no raw data.status / error ever rides the view", () => {
    const at = { x: 0, y: 0 };
    const nodes = [
      // a live run on the card: running with its progress, whatever the stale word says
      { id: "live", type: "genVideo", position: at, data: { status: "generating", genId: "g", batchId: "b", runId: "run_live" } },
      // an old failed card as the v13 migration left it: failed, its text in lastRun.error
      { id: "old-failed", type: "genImage", position: at, data: { lastRun: { status: "failed", at: 1, error: "quota exceeded" }, genId: "g", batchId: "b" } },
      // a result with no bytes, no run and no outcome (a closed app): the orphan rule reads interrupted, and no outcome is invented
      { id: "stale", type: "genImage", position: at, data: { genId: "g", batchId: "b" } },
      // a stray word in data is nobody's status: the stored outcome is read, never the word
      { id: "word", type: "genImage", position: at, data: { status: "generating", blobKey: "genimg:w", lastRun: { status: "cancelled", at: 2 }, genId: "g", batchId: "b" } },
      // a recorded outcome wins over any word
      { id: "settled", type: "genImage", position: at, data: { blobKey: "genimg:s", lastRun: { status: "done", at: 5, runId: "run_s", kind: "gen.image" }, genId: "g", batchId: "b" } },
      // a malformed outcome reads unknown (I20), never a throw
      { id: "bad", type: "genImage", position: at, data: { blobKey: "genimg:x", lastRun: { status: "exploded" } } },
      // media facts: a probe pending, an unreadable file, a card naming no bytes
      { id: "probe", type: "asset", position: at, data: { kind: "video", path: "C:/p.mp4", needsProbe: true } },
      { id: "broken", type: "asset", position: at, data: { kind: "video", path: "C:/b.mp4", unreadable: true, lastRun: { status: "failed", at: 9, error: "This file could not be read." } } },
      { id: "nobytes", type: "genVideo", position: at, data: {} },
      // a generator and a note show no status and carry no media flag
      { id: "gen", type: "flow.imageGen", position: at, data: { prompt: "p" } },
      { id: "note", type: "text", position: at, data: { text: "x", status: "ready" } },
    ];
    const liveRun = { runId: "run_live", kind: "gen.video", status: "running", progress: { pct: 40 } } as unknown as RunView;
    const runs: GraphRuns = { activeForNode: (id) => (id === "live" ? liveRun : undefined) };
    const g = compactGraph(nodes as never, [], { canvasId: "c", name: "s", rev: 1 }, runs);
    expect(CompactGraphSchema.safeParse(g).success).toBe(true);
    expect(() => assertPayloadSerializable(g)).not.toThrow();
    const by = (id: string) => g.nodes.find((n) => n.id === id)!;
    expect(by("live")).toMatchObject({ status: "running", mediaReady: false });
    expect(by("live").lastRun).toBeUndefined();
    expect(by("old-failed")).toMatchObject({ status: "failed", lastRun: { status: "failed", error: "quota exceeded" }, mediaReady: false });
    expect(by("stale")).toMatchObject({ status: "interrupted", mediaReady: false });
    expect(by("stale").lastRun).toBeUndefined();
    expect(by("word")).toMatchObject({ status: "cancelled", lastRun: { status: "cancelled", at: 2 }, mediaReady: true });
    expect(by("settled")).toMatchObject({ status: "done", lastRun: { status: "done", at: 5, runId: "run_s", kind: "gen.image" }, mediaReady: true });
    expect(by("bad").status).toBe("unknown");
    expect(by("bad").lastRun).toBeUndefined();
    expect(by("probe")).toMatchObject({ mediaReady: false });
    expect(by("broken")).toMatchObject({ status: "failed", mediaReady: false, lastRun: { error: "This file could not be read." } });
    expect(by("nobytes").mediaReady).toBe(false);
    for (const id of ["gen", "note"]) {
      expect(by(id).status).toBeUndefined();
      expect(by(id).mediaReady).toBeUndefined();
    }
    // the gate: no raw word, no raw error text, anywhere in the node's data
    for (const n of g.nodes) {
      expect(n.data).not.toHaveProperty("status");
      expect(n.data).not.toHaveProperty("error");
      expect(n.data).not.toHaveProperty("lastRun");
    }
  });
});
