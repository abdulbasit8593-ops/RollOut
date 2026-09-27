import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { canvasStore } from "../src/state/canvasStore";
import { generateImages } from "../src/plugins/gen-kit/genFeature";
import { useTerminal, termLog } from "../src/plugins/terminal/store";
import { eventHub } from "../src/kernel/events/hub";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { SCHEMA_VERSION } from "../src/types";

beforeEach(() => {
  canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-corr", name: "c", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
  useTerminal.getState().clear();
});

describe("correlation ids travel from the command to the queue narration", () => {
  it("generateImages(genId, { ctx }) stamps every queue line with the command id and the result node id", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 2 });
    await generateImages(genId, { instant: true, ctx: { commandId: "cmd_test" } });
    const lines = termLog.entries().filter((e) => e.tag === "queue");
    expect(lines.length).toBeGreaterThanOrEqual(3); // queued + start + done for the ONE job a Run click is (2026-09-08: a x2 is one job)
    for (const l of lines) {
      expect(l.ctx?.commandId).toBe("cmd_test");
      expect(l.ctx?.nodeId).toMatch(/^genimg_/);
    }
  });

  it("gen.run passes its own command id; node.statusChanged fires queued → running (the run) → done (recorded by the settle) per card", async () => {
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { configureNodeOutcomeSink } = await import("../src/kernel/runs/nodeOutcome");
    armNodeOutcomeSink();
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    const statuses: { nodeId: string; status: string; runId?: string; recorded?: boolean }[] = [];
    const off = eventHub.on("node.statusChanged", (e) => statuses.push(e.payload as { nodeId: string; status: string; runId?: string; recorded?: boolean }));
    try {
      const r = await bus.dispatch("gen.run", { genId });
      expect(r.ok).toBe(true);
      const { vi } = await import("vitest");
      await vi.waitFor(() => expect(statuses.at(-1)?.status).toBe("done"), { timeout: 5000 }); // the placeholder job settles
      await Promise.resolve();
      const card = canvasStore.getState().nodes.find((n) => n.type === "genImage")!.id;
      const mine = statuses.filter((s) => s.nodeId === card);
      expect(mine.map((s) => [s.status, s.recorded])).toEqual([["queued", false], ["running", false], ["done", true]]);
      expect(new Set(mine.map((s) => s.runId)).size).toBe(1); // one run, named on every move
      const queueLine = termLog.entries().find((e) => e.tag === "queue");
      expect(queueLine?.ctx?.commandId).toBe(r.id);
    } finally {
      off();
      configureNodeOutcomeSink(null);
    }
  });

  it("an asset probe failure settles through the one writer: node.statusChanged failed (recorded), the card unreadable with its lastRun", async () => {
    const { ingestFiles } = await import("../src/state/controller");
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { configureNodeOutcomeSink } = await import("../src/kernel/runs/nodeOutcome");
    const { useApp } = await import("../src/state/appStore");
    const { vi } = await import("vitest");
    armNodeOutcomeSink();
    const statuses: { status: string; recorded?: boolean }[] = [];
    const off = eventHub.on("node.statusChanged", (e) => statuses.push(e.payload as { status: string; recorded?: boolean }));
    try {
      ingestFiles([{ path: "/x.png", name: "x.png", ephemeral: false }], { x: 0, y: 0 });
      await vi.waitFor(() => expect(useApp.getState().queuePending).toBe(0), { timeout: 5000 });
      await Promise.resolve();
      expect(statuses).toContainEqual(expect.objectContaining({ status: "failed", recorded: true })); // the Node probe fails
      const d = canvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(d).toMatchObject({ unreadable: true, lastRun: { status: "failed", kind: "ingest.probe" } });
      expect(d).not.toHaveProperty("needsProbe");
      expect(d).not.toHaveProperty("status");
    } finally {
      off();
      configureNodeOutcomeSink(null);
    }
  });
});
