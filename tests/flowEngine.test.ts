/**
 * The Flow-era engine: local job queue (priority + concurrency), lifecycle
 * phases on the cards, the flow-mode failure path end to end, the
 * veo-3.1-lite/low test override, the stale-word migration (v13), and the
 * debug-first terminal store.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { generateImages, generateVideos } from "../src/plugins/gen-kit/genFeature";
import { generateImage, resolveDefaultMode, setEngineMode } from "../src/plugins/gen-kit/engine";
import { queueStats, submitJob } from "../src/plugins/gen-kit/jobQueue";
import {
  effectiveModel,
  effectivePriority,
  setFlowConfig,
  TEST_IMAGE_MODEL,
  TEST_PRIORITY,
  TEST_VIDEO_MODEL,
} from "../src/plugins/google-flow-nodes/config";
import { migrateDoc } from "../src/storage/migrations";
import { googleFlowProvider } from "../src/plugins/google-flow-nodes/client"; // FP1-1: registers the provider + transport (module evaluation) — flow mode resolves from the kit registry now
import { formatEntry, log, unseenErrors, useTerminal, termLog } from "../src/plugins/terminal/store";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData, type GenVideoData } from "../src/types";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";

function emptyDoc(): CanvasDoc {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: "c-flow-test",
    name: "flow-test",
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: 0,
  };
}

const genImages = () => canvasStore.getState().nodes.filter((n) => n.type === "genImage");
const errorEntries = () => termLog.entries().filter((e) => e.level === "error");

beforeEach(() => {
  canvasStore.getState().loadDoc(emptyDoc());
  useTerminal.getState().clear();
  armNodeOutcomeSink(); // a generation settles through the one terminal writer (initApp arms its sink in the app)
});

afterEach(() => {
  // undo anything a test flipped — other suites assume the defaults
  configureNodeOutcomeSink(null);
  vi.unstubAllGlobals();
  setEngineMode("placeholder");
  setFlowConfig({
    baseUrl: "http://127.0.0.1:8001",
    projectId: "",
    testMode: true,
    concurrency: 2,
    pollIntervalMs: 2500,
  });
});

/* --------------------- FlowPilot wire mock helpers ---------------------- */

const jsonRes = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

/** Routes fetch by URL: submit → polls (in order, last repeats) → raw bytes. */
function mockFlowPilot(handlers: {
  submit?: unknown;
  polls?: unknown[];
  media?: (url: string) => Response;
}) {
  let pollIdx = 0;
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/generate-and-return")) return jsonRes(handlers.submit);
    if (url.includes("/api/generation-job")) {
      const polls = handlers.polls ?? [];
      return jsonRes(polls[Math.min(pollIdx++, polls.length - 1)]);
    }
    if (handlers.media) return handlers.media(url);
    return new Response(new Blob(["media-bytes"], { type: "application/octet-stream" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const submittedBody = (fn: ReturnType<typeof vi.fn>) => {
  const call = fn.mock.calls.find((c) => String(c[0]).includes("/api/generate-and-return"))!;
  return JSON.parse((call[1] as RequestInit).body as string) as {
    prompt: string;
    projectId?: string;
    settings: Record<string, string>;
  };
};

describe("jobQueue", () => {
  it("reports the full lifecycle on success: queued → generating → ready", async () => {
    const phases: string[] = [];
    const out = await submitJob({
      label: "test ok",
      onPhase: (p) => phases.push(p),
      run: async () => "pixels",
    });
    expect(out).toBe("pixels");
    expect(phases).toEqual(["queued", "generating", "ready"]);
  });

  it("reports failed, rejects, and error-logs with detail", async () => {
    const phases: string[] = [];
    const before = errorEntries().length;
    await expect(
      submitJob({
        label: "test boom",
        onPhase: (p) => phases.push(p),
        run: async () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");
    expect(phases).toEqual(["queued", "generating", "failed"]);
    const errs = errorEntries();
    expect(errs.length).toBe(before + 1);
    expect(errs[errs.length - 1].text).toContain("boom");
    expect(errs[errs.length - 1].detail).toBeTruthy(); // the stack, for the copy button
  });

  it("drains the normal lane before the low lane", async () => {
    setFlowConfig({ concurrency: 1 });
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));

    const a = submitJob({
      label: "blocker",
      run: async () => {
        order.push("blocker");
        await gate;
      },
    });
    const b = submitJob({ label: "low", priority: "low", run: async () => void order.push("low") });
    const c = submitJob({ label: "normal", run: async () => void order.push("normal") });

    release();
    await Promise.all([a, b, c]);
    expect(order).toEqual(["blocker", "normal", "low"]);
  });

  it("never runs more jobs than the configured concurrency", async () => {
    setFlowConfig({ concurrency: 2 });
    let maxSeen = 0;
    const jobs = Array.from({ length: 5 }, (_, i) =>
      submitJob({
        label: `cap ${i}`,
        run: async () => {
          maxSeen = Math.max(maxSeen, queueStats().running);
          await new Promise((r) => setTimeout(r, 10));
        },
      }),
    );
    await Promise.all(jobs);
    expect(maxSeen).toBeLessThanOrEqual(2);
    expect(queueStats()).toEqual({ running: 0, queued: 0 });
  });
});

describe("engine (placeholder mode)", () => {
  it("resolves through the queue with lifecycle phases", async () => {
    const phases: string[] = [];
    const res = await generateImage({
      prompt: "castor oil pack hero",
      model: "nano-banana-2",
      aspect: "9:16",
      seed: 7,
      onStatus: (p) => phases.push(p),
    });
    expect(res.blob).toBeTruthy();
    expect(res.width).toBeGreaterThan(0);
    expect(phases).toEqual(["queued", "generating", "ready"]);
  });
});

describe("flow mode: the real FlowPilot transport (mocked wire)", () => {
  it("happy path: submit → poll → download, card done, test override + wire shape pinned", async () => {
    setEngineMode("flow");
    setFlowConfig({ pollIntervalMs: 5 });
    const fn = mockFlowPilot({
      submit: { success: true, accepted: true, jobId: "J1", status: "queued" },
      polls: [
        { success: true, job: { jobId: "J1", status: "generating" } },
        {
          success: true,
          job: {
            jobId: "J1",
            status: "complete",
            result: {
              expectedCount: 1,
              completedCount: 1,
              clips: [
                {
                  mediaName: "m-001",
                  isVideo: false,
                  clipUrl: "/api/clip?name=m-001&projectId=p1",
                  thumbUrl: "/api/media-image?name=m-001&thumbnail=true&projectId=p1",
                },
              ],
            },
          },
        },
      ],
    });

    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "castor oil hero shot", model: "nano-banana-pro" });
    await generateImages(genId, { instant: true });

    const d = genImages()[0].data as GenImageData;
    expect(d.lastRun).toMatchObject({ status: "done", kind: "gen.image" });
    expect(d.lastRun).not.toHaveProperty("error");
    expect(d.blobKey).toBeTruthy();
    expect(d).not.toHaveProperty("status");

    // The wire request obeys docs.html + the test-mode discipline:
    const body = submittedBody(fn);
    expect(body.prompt).toBe("castor oil hero shot");
    expect(body.settings.mode).toBe("image");
    expect(body.settings.modelName).toBe(TEST_IMAGE_MODEL); // NOT the picker's Nano Banana Pro
    expect(body.settings.quantity).toBe("x1");
    expect(body.settings.aspectRatio).toBe("9:16");
    expect("seconds" in body.settings).toBe(false); // image mode must omit these
    expect("subMode" in body.settings).toBe(false);
    expect(body.projectId).toBeUndefined(); // no pin configured

    // clip bytes were fetched from the RELATIVE clipUrl prefixed with baseUrl
    const clipCall = fn.mock.calls.find((c) => String(c[0]).includes("/api/clip?"));
    expect(String(clipCall![0])).toBe("http://127.0.0.1:8001/api/clip?name=m-001&projectId=p1");
  });

  it("video path sends subMode + seconds and the free Veo tier while testMode is on", async () => {
    setEngineMode("flow");
    setFlowConfig({ pollIntervalMs: 5 });
    const fn = mockFlowPilot({
      submit: { success: true, accepted: true, jobId: "J2", status: "queued" },
      polls: [
        {
          success: true,
          job: {
            jobId: "J2",
            status: "complete",
            result: { clips: [{ mediaName: "v-001", isVideo: true, clipUrl: "/api/clip?name=v-001&projectId=p1", thumbUrl: "/api/media-image?name=v-001&thumbnail=true" }] },
          },
        },
      ],
    });

    const genId = canvasStore.getState().addGenNode("videoGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "pack on kitchen table", durationSec: 8, mode: "frames" });
    await generateVideos(genId, { instant: true });

    const d = canvasStore.getState().nodes.find((n) => n.type === "genVideo")!.data as GenVideoData;
    expect(d.lastRun).toMatchObject({ status: "done", kind: "gen.video" });
    expect(d.blobKey).toBeTruthy();
    expect(d.posterKey).toBeTruthy();

    const body = submittedBody(fn);
    expect(body.settings.mode).toBe("video");
    expect(body.settings.modelName).toBe(TEST_VIDEO_MODEL); // "Veo 3.1 - Lite [Lower Priority]"
    expect(body.settings.subMode).toBe("frames");
    expect(body.settings.seconds).toBe("8s");
    expect(body.settings.quantity).toBe("x1");
  });

  it("validator refusal (HTTP 200, accepted:false) → card failed with the field messages in the terminal", async () => {
    setEngineMode("flow");
    mockFlowPilot({
      submit: { success: true, accepted: false, valid: false, errors: { modelName: "Unknown model 'Bad'" } },
    });

    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "x" });
    await generateImages(genId, { instant: true });

    const d = genImages()[0].data as GenImageData;
    expect(d.lastRun).toMatchObject({ status: "failed", code: "JOB_FAILED" }); // the code is its own field — the message never repeats it
    expect(d.lastRun?.error).toContain("refused");
    const err = errorEntries().at(-1)!;
    expect(err.detail).toContain("modelName: Unknown model 'Bad'");
  });

  it("Google-side failure mid-flight → card carries Flow's own error text", async () => {
    setEngineMode("flow");
    setFlowConfig({ pollIntervalMs: 5 });
    mockFlowPilot({
      submit: { success: true, accepted: true, jobId: "J3", status: "queued" },
      polls: [
        { success: true, job: { jobId: "J3", status: "generating" } },
        { success: true, job: { jobId: "J3", status: "failed", error: "Policy: prohibited content detected" } },
      ],
    });

    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "x" });
    await generateImages(genId, { instant: true });

    const d = genImages()[0].data as GenImageData;
    expect(d.lastRun?.status).toBe("failed");
    expect(d.lastRun?.error).toContain("Policy: prohibited content detected");
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("service unreachable → NETWORK error with the FlowPilot checklist on the card and in the terminal", async () => {
    setEngineMode("flow");
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));

    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 2, prompt: "will fail" });
    await generateImages(genId, { instant: true });

    const images = genImages();
    expect(images).toHaveLength(2);
    for (const img of images) {
      const d = img.data as GenImageData;
      expect(d.lastRun).toMatchObject({ status: "failed", code: "NETWORK" });
      expect(d.lastRun?.error).toContain("Could not reach FlowPilot");
    }
    expect(errorEntries().length).toBeGreaterThanOrEqual(1); // ONE job per Run click since 2026-09-08 — one failure line, not one per card
    expect(errorEntries().at(-1)!.detail).toContain("run.py");
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("blank base URL → NOT_CONFIGURED without touching the network", async () => {
    setEngineMode("flow");
    setFlowConfig({ baseUrl: "" });
    const fn = vi.fn();
    vi.stubGlobal("fetch", fn);

    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "x" });
    await generateImages(genId, { instant: true });

    const d = genImages()[0].data as GenImageData;
    expect(d.lastRun).toMatchObject({ status: "failed", code: "NOT_CONFIGURED" });
    expect(fn).not.toHaveBeenCalled();
  });

  it("the provider never claims to answer the same job for a request sent again after a restart (FlowPilot forgets request ids)", () => {
    // FlowPilot keeps clientRequestId in memory for its last 200 jobs: after its restart a resend would charge a new job,
    // so an unfinished request is closed by a person, never re-sent (FR-PAY-04)
    expect(googleFlowProvider.dedupesRequestKey).toBe(false);
    expect(googleFlowProvider.lookup).toBeUndefined();
  });
});

describe("test-mode override (the cheap-tier discipline)", () => {
  it("forces the free video tier and cheapest image model while testMode is on (the default)", () => {
    expect(effectiveModel("Veo 3.1 - Quality", "video")).toBe(TEST_VIDEO_MODEL);
    expect(TEST_VIDEO_MODEL).toBe("Veo 3.1 - Lite [Lower Priority]");
    expect(effectiveModel("Nano Banana Pro", "image")).toBe(TEST_IMAGE_MODEL);
    expect(TEST_IMAGE_MODEL).toBe("Nano Banana 2");
    expect(effectivePriority("high")).toBe(TEST_PRIORITY);
    expect(TEST_PRIORITY).toBe("low");
  });

  it("passes requests through untouched once testMode is deliberately off", () => {
    setFlowConfig({ testMode: false });
    expect(effectiveModel("Nano Banana Pro", "image")).toBe("Nano Banana Pro");
    expect(effectiveModel("Veo 3.1 - Quality", "video")).toBe("Veo 3.1 - Quality");
    expect(effectivePriority("high")).toBe("high");
  });
});

describe("migration: stale in-flight cards", () => {
  it("loads queued/generating result cards with an interrupted lastRun (the v13 rewrite), a ready one with no word at all", () => {
    const doc = {
      ...emptyDoc(),
      schemaVersion: 1,
      nodes: [
        { id: "a", type: "genImage", position: { x: 0, y: 0 }, data: { status: "generating", genId: "g", batchId: "b" } },
        { id: "b", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "queued", genId: "g", batchId: "b" } },
        { id: "c", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b" } },
      ],
    } as unknown as CanvasDoc;

    const out = migrateDoc(doc);
    const byId = (id: string) => out.nodes.find((n) => n.id === id)!.data as GenImageData;
    expect(byId("a").lastRun).toMatchObject({ status: "interrupted", error: "The app closed before this finished." });
    expect(byId("b").lastRun).toMatchObject({ status: "interrupted" });
    for (const id of ["a", "b", "c"]) expect(byId(id), id).not.toHaveProperty("status");
    expect(byId("c")).not.toHaveProperty("lastRun");
    expect(byId("c")).not.toHaveProperty("error");
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
  });
});

describe("engine default resolution", () => {
  it("headless (no window) resolves to placeholder — the app resolves to flow", () => {
    // this suite runs in Node: no window, so the safe zero-credit default
    expect(resolveDefaultMode()).toBe("placeholder");
  });
});

describe("terminal store (debug-first)", () => {
  it("opens by default; unseen errors count while closed and acknowledge on open", () => {
    expect(useTerminal.getState().open).toBe(true); // debugging surface, on by default
    useTerminal.getState().setOpen(false);
    useTerminal.getState().push("error", "flow", "it broke", "stack…");
    expect(unseenErrors()).toBe(1); // termLog.counts().errorSeq - ackErrorSeq
    useTerminal.getState().setOpen(true); // opening acknowledges the badge
    expect(unseenErrors()).toBe(0);
  });

  it("formatEntry carries the detail payload for the copy button", () => {
    useTerminal.getState().push("error", "flow", "HTTP 500", "response body here");
    const e = termLog.entries().at(-1)!;
    const copied = formatEntry(e);
    expect(copied).toContain("[ERROR]");
    expect(copied).toContain("HTTP 500");
    expect(copied).toContain("response body here");
  });

  it("legacy log() still lands as info", () => {
    log("docs", "narration line");
    const e = termLog.entries().at(-1)!;
    expect(e.level).toBe("info");
    expect(e.text).toBe("narration line");
  });
});
