import { afterEach, describe, expect, it, vi } from "vitest";
import { KernelError } from "../src/kernel/protocol/errors";

const mocks = vi.hoisted(() => ({ client: null as null | { request: ReturnType<typeof vi.fn> } }));
vi.mock("../src/worker/wiring", () => ({ getWorkerClient: () => mocks.client }));

import { compareImages, frameSheet, scanVideo, seedFault, transcribeFile } from "../src/worker/pythonJobs";

function fake(result: unknown) {
  const request = vi.fn(async () => result);
  mocks.client = { request };
  return request;
}
afterEach(() => {
  mocks.client = null;
});

describe("FR-LOC-03: the python worker's job wrappers", () => {
  it("FR-LOC-03: frameSheet sends the kind with defaults filled and parses the result", async () => {
    const request = fake({ out: "c:/o.jpg", times: [0.5], durationSec: 1, width: 240, height: 135 });
    const r = await frameSheet({ path: "c:/a.mp4", out: "c:/o.jpg" } as never);
    expect(r.times).toEqual([0.5]);
    expect(request).toHaveBeenCalledWith("frameSheet", { path: "c:/a.mp4", out: "c:/o.jpg", count: 12, cols: 4, width: 240 }, expect.objectContaining({ timeoutMs: 60_000 }));
  });
  it("FR-LOC-03: compareImages sends the kind and parses diff + hamming", async () => {
    const request = fake({ diff: 0.1, hamming: 3, aSize: [10, 10], bSize: [10, 10] });
    const r = await compareImages({ a: "c:/a.png", b: "c:/b.png" } as never);
    expect(r.hamming).toBe(3);
    expect(request).toHaveBeenCalledWith("compareImages", { a: "c:/a.png", b: "c:/b.png", aAtSec: 0, bAtSec: 0 }, expect.any(Object));
  });
  it("FR-CHK-11: scanVideo sends the kind with the scan defaults", async () => {
    const request = fake({ durationSec: 3, width: 2, height: 2, fps: 25, sampled: 30, black: [{ start: 1, end: 2 }], frozen: [], meanLuma: 50, hasAudio: false });
    const r = await scanVideo({ path: "c:/a.mp4" } as never);
    expect(r.black).toHaveLength(1);
    expect(request).toHaveBeenCalledWith("scanVideo", { path: "c:/a.mp4", sampleFps: 10, blackLuma: 16, minBlackSec: 0.25, freezeDiff: 0.0015, minFreezeSec: 0.5 }, expect.any(Object));
  });
  it("FR-CHK-03: seedFault uses the 300 s timeout and passes the signal", async () => {
    const request = fake({ out: "c:/o.mp4", durationSec: 2, fault: "black" });
    const ac = new AbortController();
    await seedFault({ path: "c:/a.mp4", out: "c:/o.mp4", fault: "black" }, { signal: ac.signal });
    expect(request).toHaveBeenCalledWith("seedFault", { path: "c:/a.mp4", out: "c:/o.mp4", fault: "black" }, { timeoutMs: 300_000, signal: ac.signal });
  });
  it("FR-LOC-03: transcribeFile wraps the transcribe kind with a 4 h timeout", async () => {
    const request = fake({ language: "en", durationSec: 2, model: "m", words: [{ text: "hi", start: 0, end: 1 }], segments: [] });
    const r = await transcribeFile({ path: "c:/a.mp4", language: "en" });
    expect(r).toEqual({ words: [{ text: "hi", start: 0, end: 1 }], durationSec: 2, language: "en" });
    expect(request).toHaveBeenCalledWith("transcribe", { path: "c:/a.mp4", language: "en" }, expect.objectContaining({ timeoutMs: 4 * 3600_000 }));
  });
  it("FR-LOC-03: with no worker every wrapper throws WORKER_UNAVAILABLE", async () => {
    mocks.client = null;
    for (const call of [
      () => frameSheet({ path: "a", out: "b" } as never),
      () => compareImages({ a: "a", b: "b" } as never),
      () => scanVideo({ path: "a" } as never),
      () => seedFault({ path: "a", out: "b", fault: "cut" }),
      () => transcribeFile({ path: "a" }),
    ]) {
      const err = await call().catch((e) => e);
      expect(err).toBeInstanceOf(KernelError);
      expect((err as KernelError).code).toBe("WORKER_UNAVAILABLE");
    }
  });
  it("FR-LOC-03: a malformed worker result is rejected", async () => {
    fake({ diff: "lots" });
    await expect(compareImages({ a: "a", b: "b" } as never)).rejects.toThrow();
  });
});
