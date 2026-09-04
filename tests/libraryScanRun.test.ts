/**
 * Phase 11: library scans as kernel runs, hashing through the worker behind
 * the kernel.workerHash flag with the webview fallback (I1). scanRoot and the
 * worker wiring are mocked; the REAL runScan orchestration in libraryStore is
 * what's under test: the run lifecycle, the hashPath plumbing, the flag, and
 * the cancel path (partial results discarded).
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/platform/platform", async (orig) => ({ ...(await orig<object>()), isTauri: true }));
vi.mock("../src/worker/wiring", () => ({ getWorkerClient: vi.fn(() => null), startWorkerBridge: vi.fn() }));
vi.mock("../src/plugins/library/libraryFs", async (orig) => ({
  ...(await orig<object>()),
  scanRoot: vi.fn(async () => []),
  readRootManifest: vi.fn(async () => null),
  writeRootManifest: vi.fn(async () => {}),
}));

import { eventHub } from "../src/kernel/events/hub";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { scanRoot } from "../src/plugins/library/libraryFs";
import { useLibrary } from "../src/plugins/library/libraryStore";
import { settingsService } from "../src/state/settingsWiring";
import { getWorkerClient } from "../src/worker/wiring";

const ROOT = { id: "r1", path: "C:/lib", name: "lib", addedAt: 0 } as never;

const fakeClient = {
  state: () => "available" as const,
  available: () => true,
  hashFile: vi.fn(async () => "c".repeat(64)),
  request: vi.fn(),
  onStatus: () => () => {},
  stop: () => {},
};

const scanRuns = () => runRegistry.getRuns().recent.filter((r) => r.kind === "library.scan");

describe("library scans are kernel runs (worker-hashed behind the flag)", () => {
  beforeEach(() => {
    runRegistry.reset();
    fakeClient.hashFile.mockClear();
    vi.mocked(getWorkerClient).mockReturnValue(null);
    useLibrary.setState({ items: {}, roots: [ROOT], ready: true, scanning: {} } as never);
  });

  it("worker available + flag on: scanRoot gets a hashPath that rides client.hashFile; the run ends done", async () => {
    vi.mocked(getWorkerClient).mockReturnValue(fakeClient as never);
    vi.mocked(scanRoot).mockImplementation(async (_root, onProgress, opts) => {
      expect(opts?.hashPath).toBeDefined();
      const hash = await opts!.hashPath!("C:/lib/x.mp4", 42);
      onProgress?.({ found: 1, hashed: 1 });
      return [{ relPath: "x.mp4", size: 42, hash }];
    });
    await useLibrary.getState().rescanRoot("r1");
    expect(fakeClient.hashFile).toHaveBeenCalledWith("C:/lib/x.mp4", 42);
    const [run] = scanRuns();
    expect(run).toMatchObject({ status: "done", label: "scan lib" });
    expect(run.progress?.note).toContain("(worker)");
    expect(Object.keys(useLibrary.getState().items)).toHaveLength(1); // merged
  });

  it("the flag OFF (or no client) keeps hashPath undefined — the webview lane, same digests", async () => {
    vi.mocked(getWorkerClient).mockReturnValue(fakeClient as never);
    await settingsService.set("kernel", "workerHash", false);
    vi.mocked(scanRoot).mockImplementation(async (_root, _p, opts) => {
      expect(opts?.hashPath).toBeUndefined();
      return [];
    });
    await useLibrary.getState().rescanRoot("r1");
    expect(scanRuns()[0]).toMatchObject({ status: "done" });
    await settingsService.set("kernel", "workerHash", true);

    vi.mocked(getWorkerClient).mockReturnValue(null); // no worker at all
    await useLibrary.getState().rescanRoot("r1");
    expect(fakeClient.hashFile).not.toHaveBeenCalled();
  });

  it("a worker-riding run wears the supervisor's heartbeat verdict as the unresponsive FLAG (review: the reserved word goes live)", async () => {
    vi.mocked(getWorkerClient).mockReturnValue(fakeClient as never);
    vi.mocked(scanRoot).mockImplementation(async () => {
      const active = runRegistry.getRuns().active.find((r) => r.kind === "library.scan")!;
      // the wiring's hub summary lands mid-scan — delivery is a microtask
      eventHub.emit("worker.statusChanged", { workerId: "media-worker", state: "unresponsive" });
      await new Promise((r) => setTimeout(r, 0));
      expect(runRegistry.getRuns().active.find((r) => r.runId === active.runId)?.unresponsive).toBe(true);
      eventHub.emit("worker.statusChanged", { workerId: "media-worker", state: "running" });
      await new Promise((r) => setTimeout(r, 0));
      expect(runRegistry.getRuns().active.find((r) => r.runId === active.runId)?.unresponsive).toBeUndefined();
      return [];
    });
    await useLibrary.getState().rescanRoot("r1");
    expect(scanRuns()[0]).toMatchObject({ status: "done" });
    // after the run ends its listener is gone — a late verdict flips nothing
    eventHub.emit("worker.statusChanged", { workerId: "media-worker", state: "unresponsive" });
    await new Promise((r) => setTimeout(r, 0));
    expect(scanRuns()[0].unresponsive).toBeUndefined();
  });

  it("a failed scan reports through the run, not an unhandled rejection (review: callers are fire-and-forget)", async () => {
    vi.mocked(scanRoot).mockImplementation(async () => {
      throw new Error("disk on fire");
    });
    await useLibrary.getState().rescanRoot("r1"); // must NOT throw
    expect(scanRuns()[0]).toMatchObject({ status: "failed" });
    expect(useLibrary.getState().scanning).toEqual({});
  });

  it("cancelling the run stops the scan between files and DISCARDS partial results", async () => {
    vi.mocked(scanRoot).mockImplementation(async (_root, _p, opts) => {
      const active = runRegistry.getRuns().active.find((r) => r.kind === "library.scan")!;
      expect(runRegistry.cancelRun(active.runId)).toBe(true); // the Processes ✕
      expect(opts?.cancelled?.()).toBe(true);
      throw Object.assign(new Error("the scan was cancelled"), { code: "SCAN_CANCELLED" });
    });
    await useLibrary.getState().rescanRoot("r1");
    expect(scanRuns()[0]).toMatchObject({ status: "cancelled" });
    expect(Object.keys(useLibrary.getState().items)).toHaveLength(0);
    expect(useLibrary.getState().scanning).toEqual({}); // the badge cleared
  });
});
