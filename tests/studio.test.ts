/**
 * Phase 9 gate — Studio v0.
 * Task 1: the SDK feed — PoolEntry carries nodeType + name, and
 * MediaService.pool() serves the ready-video pool of the injected nodes
 * (the app wires `() => canvasStore.getState().nodes`; plugins call
 * ctx.media.pool()). Later tasks append: the sequences store (Task 4), the
 * plugin + commands (Task 5), the player (Task 6), the I11 proof (Task 8).
 */
import { describe, expect, it } from "vitest";
import { createMediaService } from "../src/kernel/media/mediaService";
import { readyVideoPool, type PoolNode } from "../src/kernel/media/pool";

const NODES: PoolNode[] = [
  { id: "v1", type: "genVideo", data: { status: "ready", name: "Sunset take 3", blobKey: "genvid:v1", posterKey: "poster:genvid:v1", durationSec: 8 } },
  { id: "a1", type: "asset", data: { status: "ready", kind: "video", name: "beach.mp4", path: "C:/clips/beach.mp4", durationSec: 12.4 } },
  { id: "x1", type: "genVideo", data: { status: "generating", blobKey: "genvid:x1" } },
];

describe("the Studio feed (P9.1, L1/L9)", () => {
  it("PoolEntry carries nodeType and the display name (falling back to the node id)", () => {
    const pool = readyVideoPool(NODES);
    expect(pool.map((e) => [e.nodeId, e.nodeType, e.name])).toEqual([
      ["v1", "genVideo", "Sunset take 3"],
      ["a1", "asset", "beach.mp4"],
    ]);
    expect(readyVideoPool([{ id: "n9", type: "genVideo", data: { status: "ready", blobKey: "genvid:n9" } }])[0].name).toBe("n9");
  });

  it("MediaService.pool(): [] when unwired; the live entries through the injected provider; configure() can wire it later", () => {
    const bare = createMediaService();
    expect(bare.pool()).toEqual([]);
    let nodes: PoolNode[] = [];
    const svc = createMediaService({ poolNodes: () => nodes });
    expect(svc.pool()).toEqual([]);
    nodes = NODES;
    expect(svc.pool().map((e) => e.nodeId)).toEqual(["v1", "a1"]); // a fresh read every call — no cache to invalidate
    expect(svc.pool()[0].handle).toEqual({ src: "blob", key: "genvid:v1" });
    const late = createMediaService();
    late.configure({ poolNodes: () => NODES });
    expect(late.pool()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Task 3 — view.revealNode: the one "point at a card" command (P9.1, L4)
// ---------------------------------------------------------------------------

describe("view.revealNode (L4)", () => {
  it("switches to the canvas view THEN stamps pendingFocus by id; an unknown node is NOT_FOUND", async () => {
    const { createCommandBus } = await import("../src/kernel/commands/bus");
    const { registerCoreCommands } = await import("../src/commands/registerCore");
    const { canvasStore } = await import("../src/state/canvasStore");
    const { useApp } = await import("../src/state/appStore");
    const { SCHEMA_VERSION } = await import("../src/types");
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
    canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-reveal", name: "r", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
    canvasStore.getState().mutate((d) => ({ nodes: [...d.nodes, { id: "rv1", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "ready", blobKey: "genvid:rv1", name: "clip" } }] as typeof d.nodes, edges: d.edges }), { snapshot: false });
    expect(bus.getSpec("view.revealNode")).toMatchObject({ agentVisible: true, undo: "none", availableWhen: "canvasOpen" });
    const miss = await bus.dispatch("view.revealNode", { nodeId: "nope" });
    expect(miss).toMatchObject({ ok: false, error: { code: "NOT_FOUND", message: expect.stringContaining("nope") } });
    expect(useApp.getState().pendingFocus).toBeNull();
    const hit = await bus.dispatch("view.revealNode", { nodeId: "rv1" });
    expect(hit.ok).toBe(true);
    expect(useApp.getState().view).toBe("canvas");
    expect(useApp.getState().pendingFocus).toEqual({ key: "id", value: "rv1" });
    useApp.getState().setPendingFocus(null);
    canvasStore.getState().reset();
  });
});

// ---------------------------------------------------------------------------
// Task 2 — the fullscreen slot extension + the GenVideoNode fix (source-pinned)
// ---------------------------------------------------------------------------

const RAW = import.meta.glob("/src/{canvas/nodes/GenVideoNode.tsx,media/Fullscreen.tsx,media/useMediaUrl.ts}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the fullscreen slot (P9.2, L6/L7)", () => {
  it("appStore.fullscreen accepts loop + onEnded and old callers are untouched", async () => {
    const { useApp } = await import("../src/state/appStore");
    let ended = 0;
    useApp.getState().setFullscreen({ kind: "video", src: "blob:x", name: "clip", loop: false, onEnded: () => void (ended += 1) });
    const fs = useApp.getState().fullscreen!;
    expect(fs.loop).toBe(false);
    fs.onEnded?.();
    expect(ended).toBe(1);
    useApp.getState().setFullscreen({ kind: "video", src: "blob:y" }); // an old-style caller — no loop/onEnded
    expect(useApp.getState().fullscreen).toMatchObject({ src: "blob:y" });
    useApp.getState().setFullscreen(null);
    expect(useApp.getState().fullscreen).toBeNull();
  });

  it("the overlay defaults to looping and forwards onEnded; the GenVideoNode bug is gone (clipUrl for video, poster as IMAGE)", () => {
    const overlay = RAW["/src/media/Fullscreen.tsx"];
    expect(overlay).toContain("loop={fs.loop ?? true}");
    expect(overlay).toContain("onEnded={fs.onEnded}");
    const node = RAW["/src/canvas/nodes/GenVideoNode.tsx"];
    expect(node).not.toContain("d as { src?: string }"); // the never-written field is not consulted any more
    expect(node).toContain('setFullscreen({ kind: "video", src: clipUrl');
    expect(node).toContain('setFullscreen({ kind: "image", src: posterUrl');
  });

  it("useMediaUrl exists, rides the one URL cache and re-resolves on media.urlReplaced (L3)", () => {
    const hook = RAW["/src/media/useMediaUrl.ts"];
    expect(hook).toContain("mediaService.url(handle)");
    expect(hook).toContain('on("media.urlReplaced"');
    expect(hook).toContain("urlCache.peek");
  });
});
