/**
 * The quote prices what is SENT (FR-PAY-03, the final review's C1 and I1): through the real core commands, the
 * existing provider's catalog and its runtime seam —
 *   • a generator's model field takes a model of its own kind (canvas.setNodeParams refuses the other kind), and a
 *     request whose model does not fit its kind is priced as not known: an agent gets NEEDS_APPROVAL, nothing is sent;
 *   • in test mode the provider sends its cheap tier, so the quote prices that tier (the provider's `pricedModel`);
 *   • a job keeps the transport it was created with: made in placeholder mode, it stays placeholder when the engine is
 *     switched while it waits in the queue;
 *   • gen.rerun's own gen.run rides the re-run's approval: one ask, one hold.
 * Nothing reaches a real service: fetch is a stub that records every call.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { genRunQuote } from "../src/commands/defs/gen";
import type { PriceQuote } from "../src/kernel/protocol/commands";
import { canvasStore } from "../src/state/canvasStore";
import { quoteFor } from "../src/plugins/gen-kit/catalog";
import { setEngineMode } from "../src/plugins/gen-kit/engine";
import { submitJob } from "../src/plugins/gen-kit/jobQueue";
import { setFlowConfig } from "../src/plugins/google-flow-nodes/config";
import { PROVIDER_ID } from "../src/plugins/google-flow-nodes/client";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const doc = (): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-spend-quote", name: "spend-quote", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

function makeBus() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), context: () => ({ projectId: "p-quote", canvasId: "c-spend-quote" }) });
  const agent = (name: string, params: unknown) => bus.dispatch(name, params, { source: "agent" });
  const ok = async <T = Record<string, unknown>>(p: Promise<{ ok: boolean; value?: unknown; error?: unknown }>): Promise<T> => {
    const r = await p;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.value as T;
  };
  const spent = async () => ok<{ approved: number; used: number; held: number; remaining: number }>(bus.dispatch("spend.list", {}, { source: "agent" }));
  return { bus, agent, ok, spent };
}

const jsonRes = (obj: unknown) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
const cards = (type: string) => canvasStore.getState().nodes.filter((n) => n.type === type);

beforeEach(() => {
  canvasStore.getState().loadDoc(doc());
  setEngineMode("flow");
  setFlowConfig({ pollIntervalMs: 5 });
  armNodeOutcomeSink();
});

afterEach(() => {
  configureNodeOutcomeSink(null);
  vi.unstubAllGlobals();
  setEngineMode("placeholder");
  setFlowConfig({ baseUrl: "http://127.0.0.1:8001", projectId: "", testMode: true, concurrency: 2, pollIntervalMs: 2500 });
});

describe("the quote prices what is sent", () => {
  it("FR-PAY-03: a video generator given an image model id is refused or priced unknown — an agent gets NEEDS_APPROVAL", async () => {
    setFlowConfig({ testMode: false }); // real prices: the free picture model would have quoted 0
    const sent = vi.fn(async () => {
      throw new Error("nothing may be sent");
    });
    vi.stubGlobal("fetch", sent);
    const { bus, agent, ok, spent } = makeBus();
    await ok(bus.dispatch("spend.approve", { amount: 1000 }, { source: "ui" })); // a budget is not enough: the price must be known
    const { nodeId: genId } = await ok<{ nodeId: string }>(agent("canvas.addGenerator", { kind: "flow.videoGen", pos: { x: 0, y: 0 } }));

    // the writer: an image model's id is refused on a video generator (and the other way round)
    const set = await agent("canvas.setNodeParams", { nodeIds: [genId], patch: { videoModel: "nano-banana-2", batch: 4 } });
    expect(set).toMatchObject({ ok: false, error: { code: "BAD_PARAMS", message: '"nano-banana-2" is an image model; videoModel takes a video model.' } });
    expect((canvasStore.getState().nodes.find((n) => n.id === genId)!.data as { videoModel?: string }).videoModel).not.toBe("nano-banana-2");
    expect(await agent("canvas.setNodeParams", { nodeIds: [genId], patch: { model: "omni-flash" } })).toMatchObject({ ok: false, error: { code: "BAD_PARAMS" } });
    await ok(agent("canvas.setNodeParams", { nodeIds: [genId], patch: { videoModel: "omni-flash", batch: 2 } })); // the right kind is fine

    // a card that carries one anyway (an imported canvas, an old card): the quote says it does not fit — not known
    canvasStore.getState().updateNodeData(genId, { videoModel: "nano-banana-2", batch: 4 });
    expect(genRunQuote(genId)).toMatchObject({ amount: null, items: expect.stringContaining("does not fit the request") });
    expect(quoteFor(PROVIDER_ID, "nano-banana-2", { count: 4, seconds: 8, kind: "video" }).amount).toBeNull();
    expect(quoteFor(PROVIDER_ID, "no-such-model", { count: 1, kind: "video" }).amount).toBeNull();
    expect(quoteFor(PROVIDER_ID, "nano-banana-2", { count: 4, kind: "image" }).amount).toBe(0); // on its own kind it is free

    const run = await agent("gen.run", { genId });
    expect(run).toMatchObject({ ok: false, error: { code: "NEEDS_APPROVAL" } });
    if (!run.ok) expect(JSON.parse(run.error.detail ?? "{}")).toMatchObject({ amount: null });
    expect(cards("genVideo")).toHaveLength(0); // no card was made
    expect(sent).not.toHaveBeenCalled(); // nothing was asked of the provider
    expect(await spent()).toMatchObject({ approved: 1000, used: 0, held: 0 });
  });

  it("FR-PAY-03: the quote prices the model the provider really sends (test mode)", async () => {
    const fn = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/generate-and-return")) return jsonRes({ success: true, accepted: true, jobId: "J-quote" });
      if (url.includes("/api/generation-job")) return jsonRes({ success: true, job: { jobId: "J-quote", status: "complete", projectId: "p1", result: { expectedCount: 1, completedCount: 1, failedCount: 0, missingCount: 0, errors: [], clips: [{ mediaName: "m-1", tileId: "t1", isVideo: false, clipUrl: "/api/clip?name=m-1" }] } } });
      return new Response(new Blob(["png-bytes"], { type: "image/png" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fn);
    const { bus, agent, ok, spent } = makeBus();
    await ok(bus.dispatch("spend.approve", { amount: 100 }, { source: "ui" }));

    // test mode ON (the default): every clip goes as the provider's cheap tier, whose price is not written down
    setFlowConfig({ testMode: true });
    expect(quoteFor(PROVIDER_ID, "omni-flash", { count: 2, seconds: 8, kind: "video" })).toMatchObject({ amount: null, items: "2 Omni Flash videos, 8 s each (sent as Veo 3.1)" });
    const { nodeId: vid } = await ok<{ nodeId: string }>(agent("canvas.addGenerator", { kind: "flow.videoGen", pos: { x: 0, y: 0 } }));
    await ok(agent("canvas.setNodeParams", { nodeIds: [vid], patch: { videoModel: "omni-flash", batch: 2, durationSec: 8 } }));
    expect(await agent("gen.run", { genId: vid })).toMatchObject({ ok: false, error: { code: "NEEDS_APPROVAL" } }); // never drawn from the budget
    expect(fn).not.toHaveBeenCalled();
    expect(cards("genVideo")).toHaveLength(0);

    // test mode OFF: the card's own model goes on the wire, priced from its own entry
    setFlowConfig({ testMode: false });
    expect(quoteFor(PROVIDER_ID, "omni-flash", { count: 2, seconds: 8, kind: "video" })).toEqual({ amount: 48, unit: "credits", items: "2 Omni Flash videos, 8 s each" });
    expect(genRunQuote(vid)).toMatchObject({ amount: 48 });

    // pictures in test mode go as the free tier of their kind: priced 0, so an agent runs without an approval —
    // and what goes on the wire is exactly the model the quote named
    setFlowConfig({ testMode: true });
    const { nodeId: img } = await ok<{ nodeId: string }>(agent("canvas.addGenerator", { kind: "flow.imageGen", pos: { x: 0, y: 400 } }));
    await ok(agent("canvas.setNodeParams", { nodeIds: [img], patch: { model: "nano-banana-pro", batch: 1 } }));
    expect(genRunQuote(img)).toEqual({ amount: 0, unit: "credits", items: "1 Nano Banana Pro image (sent as Nano Banana 2)" });
    await ok(agent("gen.run", { genId: img }));
    await vi.waitFor(() => expect((cards("genImage")[0]?.data as { lastRun?: { status?: string } } | undefined)?.lastRun?.status).toBe("done"), { timeout: 5000 });
    const submit = fn.mock.calls.find((c) => String(c[0]).includes("/api/generate-and-return"))!;
    const body = JSON.parse((submit[1] as RequestInit).body as string) as { settings: { modelName: string } };
    expect(body.settings.modelName).toBe("Nano Banana 2"); // the model the quote priced
    expect(await spent()).toMatchObject({ approved: 100, used: 0 });
  });

  it("FR-PAY-03: jobs queued in placeholder mode stay placeholder when the engine is switched", async () => {
    setEngineMode("placeholder");
    setFlowConfig({ concurrency: 1 });
    const sent = vi.fn(async () => {
      throw new Error("nothing may be sent");
    });
    vi.stubGlobal("fetch", sent);
    const { agent, ok } = makeBus();
    // a job holds the queue's only slot
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const blocker = submitJob({ label: "blocker", run: () => held });
    // an agent's Run in placeholder mode: free (nothing is sent), so it runs without an approval and its job waits
    const { nodeId: genId } = await ok<{ nodeId: string }>(agent("canvas.addGenerator", { kind: "flow.imageGen", pos: { x: 0, y: 0 } }));
    expect(genRunQuote(genId)).toMatchObject({ amount: 0, simulated: true });
    await ok(agent("gen.run", { genId }));
    expect(cards("genImage")).toHaveLength(1);
    // the person switches the engine to the provider while the job waits in the queue
    setEngineMode("flow");
    release();
    await blocker;
    await vi.waitFor(() => expect((cards("genImage")[0]!.data as { lastRun?: { status?: string } }).lastRun?.status).toBe("done"), { timeout: 5000 });
    expect(sent).not.toHaveBeenCalled(); // made by the placeholder painter it was priced for
  });

  it("FR-PAY-03: gen.rerun's own gen.run rides the re-run's approval — one ask, one hold", async () => {
    setFlowConfig({ testMode: false }); // a priced clip
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline in the test"); // the jobs fail; only the money is under test
      }),
    );
    const { bus, agent, ok, spent } = makeBus();
    // a clip card whose generator is gone: the re-run seeds a fresh generator (batch 1) and dispatches gen.run on it
    const card = (id: string) =>
      canvasStore.getState().mutate((d) => ({ edges: d.edges, nodes: [...d.nodes, { id, type: "genVideo", position: { x: 0, y: 0 }, data: { genId: "gone", batchId: "b", prompt: "a dog runs", videoModel: "omni-flash", durationSec: 8, aspect: "9:16", mode: "frames", name: id, picked: false } } as never] }), { snapshot: false });
    card("clip-1");
    const asked: PriceQuote[] = [];
    bus.setHooks({
      confirmSpend: async (q) => {
        asked.push(q);
        return true;
      },
    });
    await ok(bus.dispatch("gen.rerun", { nodeId: "clip-1" }, { source: "ui" }));
    expect(asked).toHaveLength(1); // the person was asked ONCE, for the re-run; its gen.run rode on that yes
    expect(asked[0]).toMatchObject({ amount: 24 });
    expect(await spent()).toMatchObject({ approved: 24, used: 24, held: 0, remaining: 0 }); // one approval, held once

    // an agent with a budget: the re-run holds ONCE, the child draws on the parent's cover
    await ok(bus.dispatch("spend.approve", { amount: 30 }, { source: "ui" }));
    card("clip-2");
    await ok(agent("gen.rerun", { nodeId: "clip-2" }));
    expect(await spent()).toMatchObject({ approved: 54, used: 48, held: 0, remaining: 6 });
    expect(asked).toHaveLength(1);
    await vi.waitFor(() => expect(cards("genVideo").filter((n) => (n.data as { lastRun?: unknown }).lastRun).length).toBeGreaterThanOrEqual(2), { timeout: 5000 });
  });
});
