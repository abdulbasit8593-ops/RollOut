/**
 * The Google Flow integration of 2026-09-08 (the user's correction: a ×4 Run
 * click is ONE generation on Flow, never four): one job per Run click with
 * `quantity: "x<N>"`, references on the wire, the provider ref stamped on
 * result cards, and the two media doors — upload to Flow, download at a
 * quality (the file lands as a NEW card right of the source). The batch
 * settles through the one terminal writer (the node status standard S6):
 * each card's slot becomes its `lastRun` (done / failed with the provider's
 * own reason) in ONE settle, the ref cards learn their Flow id through
 * `patchNodeAnywhere`.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "../src/state/canvasStore";
import { generateImages, generateVideos } from "../src/plugins/gen-kit/genFeature";
import { setEngineMode } from "../src/plugins/gen-kit/engine";
import { getFlowConfig, setFlowConfig } from "../src/plugins/google-flow-nodes/config";
import { registerFlowProjectCommands } from "../src/plugins/google-flow-nodes/projects";
import { qualityOf, registerFlowMediaCommands } from "../src/plugins/google-flow-nodes/media";
import { manifest } from "../src/plugins/google-flow-nodes/manifest";
import { getStorage } from "../src/storage/storage";
import { useTerminal, termLog } from "../src/plugins/terminal/store";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { SCHEMA_VERSION, type CanvasDoc, type FlowEdgeData, type GenImageData, type GenVideoData } from "../src/types";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";

function emptyDoc(): CanvasDoc {
  return { schemaVersion: SCHEMA_VERSION, id: "c-flow-batch", name: "flow-batch", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
}

const jsonRes = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

/** Routes fetch by URL path: every FlowPilot door the integration uses. */
function mockWire(h: { submit?: unknown; polls?: unknown[]; routes?: Record<string, (url: string, init?: RequestInit) => Response> }) {
  let pollIdx = 0;
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    for (const [path, handler] of Object.entries(h.routes ?? {})) if (url.includes(path)) return handler(url, init);
    if (url.includes("/api/generate-and-return")) return jsonRes(h.submit);
    if (url.includes("/api/generation-job")) {
      const polls = h.polls ?? [];
      return jsonRes(polls[Math.min(pollIdx++, polls.length - 1)]);
    }
    return new Response(new Blob([`bytes-of:${url}`], { type: url.includes("thumbnail") ? "image/jpeg" : "image/png" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const bodyOf = (fn: ReturnType<typeof vi.fn>, path: string) => {
  const call = fn.mock.calls.find((c) => String(c[0]).includes(path))!;
  return JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>;
};
const callsTo = (fn: ReturnType<typeof vi.fn>, path: string) => fn.mock.calls.filter((c) => String(c[0]).includes(path));

const clip = (n: number, video = false) => ({ mediaName: `m-00${n}`, tileId: `t${n}`, isVideo: video, clipUrl: `/api/clip?name=m-00${n}&projectId=p1`, thumbUrl: `/api/media-image?name=m-00${n}&thumbnail=true&projectId=p1` });
const completeJob = (jobId: string, result: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ success: true, job: { jobId, status: "complete", projectId: "p1", result, ...extra } });

const results = (type: string) => canvasStore.getState().nodes.filter((n) => n.type === type);

async function seedImageCard(id: string, extra: Record<string, unknown> = {}): Promise<void> {
  await getStorage().setPoster(`k-${id}`, new Blob(["ref-png-bytes"], { type: "image/png" }));
  canvasStore.getState().mutate(
    (d) => ({ edges: d.edges, nodes: [...d.nodes, { id, type: "asset", position: { x: 0, y: 0 }, width: 200, height: 300, data: { kind: "image", status: "ready", name: id, path: "", blobKey: `k-${id}`, ...extra } } as never] }),
    { snapshot: false },
  );
}
function wireRef(source: string, genId: string, slot?: "first" | "last"): void {
  canvasStore.getState().mutate(
    (d) => ({ nodes: d.nodes, edges: [...d.edges, { id: `e-${source}-${slot ?? "ref"}`, type: "flow", source, target: genId, targetHandle: slot ? (slot === "first" ? "frameFirst" : "frameLast") : "ref", data: { kind: "ref", ...(slot ? { slot } : {}), deletable: true, tone: "normal" } as FlowEdgeData } as never] }),
    { snapshot: false },
  );
}

beforeEach(() => {
  canvasStore.getState().loadDoc(emptyDoc());
  useTerminal.getState().clear();
  setEngineMode("flow");
  setFlowConfig({ pollIntervalMs: 5 });
  armNodeOutcomeSink(); // the batch settles through the one terminal writer (initApp arms its sink in the app)
});

afterEach(() => {
  configureNodeOutcomeSink(null);
  vi.unstubAllGlobals();
  setEngineMode("placeholder");
  setFlowConfig({ baseUrl: "http://127.0.0.1:8001", projectId: "", testMode: true, concurrency: 2, pollIntervalMs: 2500 });
});

describe("one Run click = ONE FlowPilot job", () => {
  it("a ×3 image run is ONE generate-and-return with quantity x3 (+ clientRequestId, waitForSlot); the three clips become three done cards carrying the provider ref", async () => {
    const fn = mockWire({
      submit: { success: true, accepted: true, jobId: "J-batch" },
      polls: [{ success: true, job: { jobId: "J-batch", status: "generating", phase: "waiting for tiles" } }, completeJob("J-batch", { expectedCount: 3, completedCount: 3, failedCount: 0, missingCount: 0, errors: [], clips: [clip(1), clip(2), clip(3)] })],
    });
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "three castor bottles", batch: 3 });
    await generateImages(genId, { instant: true });

    expect(callsTo(fn, "/api/generate-and-return")).toHaveLength(1); // the whole point
    const body = bodyOf(fn, "/api/generate-and-return");
    expect((body.settings as Record<string, string>).quantity).toBe("x3");
    expect(typeof body.clientRequestId).toBe("string");
    expect(body.waitForSlot).toBe(true);
    expect(callsTo(fn, "/api/generation-job")).toHaveLength(2); // one poll loop, not three

    const cards = results("genImage").map((n) => n.data as GenImageData);
    expect(cards).toHaveLength(3);
    expect(cards.every((c) => c.lastRun?.status === "done" && !!c.blobKey && c.status === undefined)).toBe(true);
    expect(new Set(cards.map((c) => c.lastRun?.runId)).size).toBe(1); // ONE run for the three cards
    expect(cards.map((c) => c.provider?.mediaId).sort()).toEqual(["m-001", "m-002", "m-003"]);
    expect(cards[0].provider).toMatchObject({ id: "google-flow", projectId: "p1" });
    expect(new Set(cards.map((c) => c.batchId)).size).toBe(1);
    // the three clips were fetched from their own clipUrls
    expect(callsTo(fn, "/api/clip?name=m-00")).toHaveLength(3);
  });

  it("a partial row: 2 clips + Google's refusal of the third → two done cards and ONE failed card carrying Google's message; the run stays one request", async () => {
    const fn = mockWire({
      submit: { success: true, accepted: true, jobId: "J-part" },
      polls: [completeJob("J-part", { expectedCount: 3, completedCount: 2, failedCount: 1, missingCount: 0, errors: [{ tileId: "t3", message: "Prohibited content in tile 3" }], clips: [clip(1), clip(2)] })],
    });
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "x", batch: 3 });
    await generateImages(genId, { instant: true });
    expect(callsTo(fn, "/api/generate-and-return")).toHaveLength(1);
    const cards = results("genImage").map((n) => n.data as GenImageData);
    expect(cards.filter((c) => c.lastRun?.status === "done")).toHaveLength(2);
    const failed = cards.filter((c) => c.lastRun?.status === "failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].lastRun).toMatchObject({ error: expect.stringContaining("Prohibited content in tile 3"), code: "JOB_FAILED" });
    expect(failed[0].blobKey).toBeUndefined();
  });

  it("a short row with no reason: the missing slot fails with the honest 'fewer items than requested' message", async () => {
    mockWire({
      submit: { success: true, accepted: true, jobId: "J-short" },
      polls: [completeJob("J-short", { expectedCount: 2, completedCount: 1, missingCount: 1, clips: [clip(1)] })],
    });
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "x", batch: 2 });
    await generateImages(genId, { instant: true });
    const cards = results("genImage").map((n) => n.data as GenImageData);
    expect(cards.map((c) => c.lastRun?.status).sort()).toEqual(["done", "failed"]);
    expect(cards.find((c) => c.lastRun?.status === "failed")!.lastRun?.error).toContain("fewer items than requested");
  });

  it("a ×2 video run is ONE job; each clip's thumbnail becomes its poster", async () => {
    const fn = mockWire({
      submit: { success: true, accepted: true, jobId: "J-vid" },
      polls: [completeJob("J-vid", { expectedCount: 2, completedCount: 2, clips: [clip(1, true), clip(2, true)] })],
    });
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "pour", durationSec: 8, mode: "ingredients", batch: 2 });
    await generateVideos(genId, { instant: true });
    expect(callsTo(fn, "/api/generate-and-return")).toHaveLength(1);
    expect((bodyOf(fn, "/api/generate-and-return").settings as Record<string, string>).quantity).toBe("x2");
    const cards = results("genVideo").map((n) => n.data as GenVideoData);
    expect(cards).toHaveLength(2);
    expect(cards.every((c) => c.lastRun?.status === "done" && !!c.posterKey && c.provider?.mediaId)).toBe(true);
    expect(callsTo(fn, "thumbnail=true")).toHaveLength(2);
  });
});

describe("references on the wire", () => {
  it("an ingredient image travels as { filename, fileData (data URL), role add }; after the job the card remembers the media id FlowPilot gave it", async () => {
    const fn = mockWire({
      submit: { success: true, accepted: true, jobId: "J-ref" },
      polls: [completeJob("J-ref", { expectedCount: 1, completedCount: 1, clips: [clip(1)] }, { references: [{ mediaName: "up-77", uploaded: true, filename: "ref-1.png" }] })],
    });
    await seedImageCard("img1");
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 400, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "with the bottle" });
    wireRef("img1", genId);
    await generateImages(genId, { instant: true });

    const body = bodyOf(fn, "/api/generate-and-return");
    const refs = body.references as { filename?: string; fileData?: string; mediaName?: string; role: string }[];
    expect(refs).toHaveLength(1);
    expect(refs[0].role).toBe("add");
    expect(refs[0].filename).toBe("ref-1.png");
    expect(refs[0].fileData).toBe(`data:image/png;base64,${btoa("ref-png-bytes")}`);
    expect((results("genImage")[0].data as GenImageData).lastRun?.status).toBe("done");
    // the ref card now carries FlowPilot's media id (patchNodeAnywhere — a background fact, no outcome) — the next run sends { mediaName } only
    expect((canvasStore.getState().nodes.find((n) => n.id === "img1")!.data as { provider?: { mediaId?: string } }).provider).toMatchObject({ id: "google-flow", mediaId: "up-77", projectId: "p1" });
    // and no reference bytes reached the Terminal
    expect(termLog.entries().some((e) => (e.detail ?? "").includes("base64,"))).toBe(false);
  });

  it("frames mode sends start / end by role; a card that already has a Flow id goes as { mediaName } — no bytes", async () => {
    const fn = mockWire({
      submit: { success: true, accepted: true, jobId: "J-frames" },
      polls: [completeJob("J-frames", { expectedCount: 1, completedCount: 1, clips: [clip(1, true)] })],
    });
    await seedImageCard("first", { provider: { id: "google-flow", mediaId: "known-1", projectId: "p1" } });
    await seedImageCard("last");
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 400, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "morph", durationSec: 8, mode: "frames" });
    wireRef("first", genId, "first");
    wireRef("last", genId, "last");
    await generateVideos(genId, { instant: true });
    const refs = bodyOf(fn, "/api/generate-and-return").references as Record<string, string>[];
    expect(refs).toHaveLength(2);
    expect(refs[0]).toEqual({ mediaName: "known-1", role: "start" });
    expect(refs[1]).toMatchObject({ role: "end", filename: "ref-2.png" });
    expect(refs[1].fileData).toMatch(/^data:image\/png;base64,/);
    expect((results("genVideo")[0].data as GenVideoData).lastRun?.status).toBe("done");
  });
});

/* ------------------------- the media doors (commands) --------------------- */

function makeHost() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  const hub = createEventHub();
  const host = createPluginHost({
    bus,
    hub,
    runs: createRunRegistry({ hub }),
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
    openCanvasId: () => canvasStore.getState().id, // a run on a card captures the open canvas (the node status standard)
  });
  return { bus, host };
}

describe("the Flow media doors: upload, download options, download at a quality", () => {
  it("qualityOf maps Flow's menu text onto the download endpoint's vocabulary", () => {
    expect(qualityOf("1K Original size")).toBe("original");
    expect(qualityOf("2K Upscaled")).toBe("2k");
    expect(qualityOf("4K Upscaled – 50 credits")).toBe("4k");
    expect(qualityOf("720p Original size")).toBe("original");
    expect(qualityOf("1080p Upscaled")).toBe("1080p");
    expect(qualityOf("Something else")).toBeNull();
  });

  it("flow.uploadMedia posts the card's bytes, waits for complete, and stamps the Flow media id on the card; the plugin lists all six commands", async () => {
    const { bus, host } = makeHost();
    host.register(manifest, async (ctx) => { registerFlowMediaCommands(ctx); registerFlowProjectCommands(ctx); return () => {}; }, { trust: "core", origin: "bundled" }); // the provider itself is armed by tests/setup.ts
    await host.activateAll();
    for (const c of manifest.contributes.commands!) expect(bus.getSpec(c), c).toBeDefined();
    expect(bus.getSpec("flow.uploadMedia")?.title).toBe("Upload to Google Flow");
    expect(bus.getSpec("flow.pickDownload")).toMatchObject({ agentVisible: false });

    let statusPolls = 0;
    const fn = mockWire({
      routes: {
        "/api/upload-media": () => jsonRes({ success: true, uploadId: "U1" }),
        "/api/upload-status": () => jsonRes({ success: true, upload: { uploadId: "U1", status: ++statusPolls < 2 ? "uploading" : "complete", progress: statusPolls < 2 ? 40 : 100, mediaName: "up-001" } }),
      },
    });
    setFlowConfig({ projectId: "p9" });
    await seedImageCard("img1");
    const r = await bus.dispatch("flow.uploadMedia", { nodeId: "img1" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.ok && r.value).toEqual({ mediaId: "up-001", projectId: "p9" });
    const body = bodyOf(fn, "/api/upload-media");
    expect(body.filename).toBe("img1.png");
    expect(body.fileData).toBe(`data:image/png;base64,${btoa("ref-png-bytes")}`);
    expect((canvasStore.getState().nodes.find((n) => n.id === "img1")!.data as { provider?: unknown }).provider).toEqual({ id: "google-flow", mediaId: "up-001", projectId: "p9" });

    // a video card is refused (Flow's upload door takes images)
    canvasStore.getState().mutate((d) => ({ edges: d.edges, nodes: [...d.nodes, { id: "vid", type: "asset", position: { x: 0, y: 0 }, data: { kind: "video", status: "ready", name: "v", path: "", blobKey: "k-v" } } as never] }), { snapshot: false });
    const bad = await bus.dispatch("flow.uploadMedia", { nodeId: "vid" });
    expect(!bad.ok && bad.error.code).toBe("UNSUPPORTED_NODE");
  });

  it("flow.listProjects reads FlowPilot's project list and the pin; flow.useProject pins a known id, refuses an unknown one, pins unverified when FlowPilot is down, and an empty id unpins (2026-10-11)", async () => {
    const { bus, host } = makeHost();
    host.register(manifest, async (ctx) => { registerFlowProjectCommands(ctx); return () => {}; }, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const spec = bus.getSpec("flow.useProject")!;
    expect(spec.availableWhen).toBe("always");
    setFlowConfig({ ...getFlowConfig(), projectId: "" });
    mockWire({ routes: { "/api/project-list": () => jsonRes({ success: true, projects: [{ projectId: "p-a", name: "Ads", archived: false, generationCount: 12 }, { projectId: "p-b", name: "Old", archived: true }, { name: "no id" }] }) } });
    const list = await bus.dispatch("flow.listProjects", {});
    expect(list.ok && list.value).toEqual({ projects: [{ projectId: "p-a", name: "Ads", archived: false, generationCount: 12 }, { projectId: "p-b", name: "Old", archived: true }], pinned: null });
    const bad = await bus.dispatch("flow.useProject", { projectId: "p-zzz" });
    expect(!bad.ok && bad.error.code).toBe("NOT_FOUND");
    expect(!bad.ok && bad.error.detail).toContain("Ads (p-a)");
    const good = await bus.dispatch("flow.useProject", { projectId: "p-a" });
    expect(good.ok && good.value).toEqual({ projectId: "p-a", name: "Ads", verified: true });
    expect(getFlowConfig().projectId).toBe("p-a"); // applied at once (the settings watcher says the same)
    const again = await bus.dispatch("flow.listProjects", {});
    expect(again.ok && again.value).toMatchObject({ pinned: "p-a" });
    // FlowPilot down: the pin lands unverified
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("connect ECONNREFUSED"); }));
    const blind = await bus.dispatch("flow.useProject", { projectId: "p-c" });
    expect(blind.ok && blind.value).toEqual({ projectId: "p-c", name: null, verified: false });
    const none = await bus.dispatch("flow.useProject", { projectId: "  " });
    expect(none.ok && none.value).toEqual({ projectId: null, name: null, verified: true });
    expect(getFlowConfig().projectId).toBe("");
  });

  it("flow.downloadOptions reads Flow's menu; flow.downloadMedia fetches the chosen quality and places it as a NEW card right of the source; a priced quality is refused while test mode is on", async () => {
    const { bus, host } = makeHost();
    host.register(manifest, async (ctx) => { registerFlowMediaCommands(ctx); return () => {}; }, { trust: "core", origin: "bundled" }); // the provider itself is armed by tests/setup.ts
    await host.activateAll();
    const fn = mockWire({
      routes: {
        "/api/download-options": () => jsonRes({ success: true, options: [{ text: "1K Original size", priced: false }, { text: "2K Upscaled", priced: false }, { text: "4K Upscaled", priced: false }] }),
        "/api/download-media": () => jsonRes({ success: true, path: "C:/dl/hero-4k.png", filename: "hero-4k.png", bytes: 12, chosen: "4K Upscaled" }),
        "/api/download-file": () => new Response(new Blob(["4k-png-bytes"], { type: "image/png" }), { status: 200 }),
      },
    });
    canvasStore.getState().mutate(
      (d) => ({ edges: d.edges, nodes: [...d.nodes, { id: "made", type: "genImage", position: { x: 100, y: 50 }, width: 200, height: 300, data: { status: "ready", genId: "g", batchId: "b", seq: 0, name: "hero", blobKey: "k-made", provider: { id: "google-flow", mediaId: "m-001", projectId: "p1" } } } as never] }),
      { snapshot: false },
    );

    const opts = await bus.dispatch("flow.downloadOptions", { nodeId: "made" });
    expect(opts.ok && opts.value).toEqual({ options: [{ text: "1K Original size", priced: false, quality: "original" }, { text: "2K Upscaled", priced: false, quality: "2k" }, { text: "4K Upscaled", priced: false, quality: "4k" }] });
    expect(String(callsTo(fn, "/api/download-options")[0][0])).toContain("projectId=p1&mediaName=m-001");

    const dl = await bus.dispatch("flow.downloadMedia", { nodeId: "made", quality: "4k" });
    expect(dl.ok, JSON.stringify(dl)).toBe(true);
    expect(bodyOf(fn, "/api/download-media")).toEqual({ projectId: "p1", mediaName: "m-001", quality: "4k", allowPaid: false });
    expect(String(callsTo(fn, "/api/download-file")[0][0])).toContain("name=hero-4k.png");
    const v = (dl as { value: { newNodeId: string; filename: string; chosen?: string } }).value;
    expect(v.filename).toBe("hero-4k.png");
    const created = canvasStore.getState().nodes.find((n) => n.id === v.newNodeId)!;
    expect(created.type).toBe("asset");
    const source = canvasStore.getState().nodes.find((n) => n.id === "made")!;
    expect(source.width).toBe(176); // F2b: a result's box is its manifest's (no aspect = 9:16), never the 200 it was stored with
    expect(created.position.x).toBeGreaterThanOrEqual(100 + 176 + 28); // right of the source, same band
    expect(created.position.y).toBe(50);
    expect(created.data).not.toHaveProperty("status"); // S7: placeAssetBeside writes no constant status word — a handle is ready
    expect(created.data).toMatchObject({ kind: "image", name: "hero · 4K Upscaled", provider: { id: "google-flow", mediaId: "m-001" } });
    expect(String(created.data.blobKey)).toMatch(/^flowdl:made:4k:/);
    expect(await getStorage().getPoster(String(created.data.blobKey))).not.toBeNull();

    const paid = await bus.dispatch("flow.downloadMedia", { nodeId: "made", quality: "4k", allowPaid: true });
    expect(!paid.ok && paid.error.code).toBe("REJECTED"); // test mode ON — nothing can spend
    expect(callsTo(fn, "/api/download-media")).toHaveLength(1);

    // a card that did not come from Flow has no download door
    await seedImageCard("plain");
    const none = await bus.dispatch("flow.downloadOptions", { nodeId: "plain" });
    expect(!none.ok && none.error.code).toBe("UNSUPPORTED_NODE");
  });
});
