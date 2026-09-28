/**
 * Phase 9 gate — Studio v0.
 * Task 1: the SDK feed — PoolEntry carries nodeType + name, and
 * MediaService.pool() serves the ready-video pool of the injected nodes
 * (the app wires `() => canvasStore.getState().nodes`; plugins call
 * ctx.media.pool()). Later tasks append: the sequences store (Task 4), the
 * plugin + commands (Task 5), the player (Task 6), the I11 proof (Task 8).
 */
import "fake-indexeddb/auto";
import { useTimeline } from "../src/plugins/studio/timeline/store";
import { round } from "../src/plugins/studio/timeline/model";
import { afterEach, describe, expect, it } from "vitest";
import { createMediaService, emptySchedulerStats } from "../src/kernel/media/mediaService";
import { readyVideoPool, type PoolNode } from "../src/kernel/media/pool";
import type { PluginMedia } from "../src/kernel/plugins/context";
import type { MediaHandle } from "../src/kernel/protocol/media";

const NODES: PoolNode[] = [
  { id: "v1", type: "genVideo", data: { name: "Sunset take 3", blobKey: "genvid:v1", posterKey: "poster:genvid:v1", durationSec: 8 } },
  { id: "a1", type: "asset", data: { kind: "video", name: "beach.mp4", path: "C:/clips/beach.mp4", durationSec: 12.4 } },
  { id: "x1", type: "genVideo", data: {} }, // still generating: no bytes yet
];

describe("the Studio feed (P9.1, L1/L9)", () => {
  it("PoolEntry carries nodeType and the display name (falling back to the node id)", () => {
    const pool = readyVideoPool(NODES);
    expect(pool.map((e) => [e.nodeId, e.nodeType, e.name])).toEqual([
      ["v1", "genVideo", "Sunset take 3"],
      ["a1", "asset", "beach.mp4"],
    ]);
    expect(readyVideoPool([{ id: "n9", type: "genVideo", data: { blobKey: "genvid:n9" } }])[0].name).toBe("n9");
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
// Task 5 — the plugin: activation surface + human-only gates (P9.1/P9.3, L11)
// ---------------------------------------------------------------------------

describe("the Studio plugin", () => {
  it("activates ONLY on the public ctx (project tab, 8 commands, the pool via ctx.media.pool()); delete/play refuse non-UI; agent results carry no handles; deactivation cleans", async () => {
    const { createCommandBus } = await import("../src/kernel/commands/bus");
    const { registerCoreCommands } = await import("../src/commands/registerCore");
    const { createEventHub } = await import("../src/kernel/events/hub");
    const { createRunRegistry } = await import("../src/kernel/runs/runRegistry");
    const { createPluginHost } = await import("../src/kernel/plugins/host");
    const { KernelError } = await import("../src/kernel/protocol/errors");
    const { listTabs, resetUi } = await import("../src/kernel/registry/ui");
    const { resetSettingsSections } = await import("../src/kernel/registry/settingsSections");
    const { registerCorePlugins } = await import("../src/plugins/registerCore");
    const studio = await import("../src/plugins/studio");
    const st = await import("../src/plugins/studio/store");
    const { useProjects } = await import("../src/projects/projectsStore");
    const { resetSurfaces } = await import("../src/kernel/registry/surfaces");
    resetUi();
    resetSettingsSections();
    resetSurfaces(); // the harness activates the plugin again without deactivating: its key surfaces would be taken ids
    st.resetStudioForTests();
    useProjects.setState({ activeId: "p9" });
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
    const hub = createEventHub({ guardPayloads: true });
    const runs = createRunRegistry({ hub });
    let poolNodes: PoolNode[] = NODES; // swappable — the pool-change wiring is exercised below (review round)
    const host = createPluginHost({
      bus,
      hub,
      runs,
      media: createMediaService({ poolNodes: () => poolNodes }),
      settings: {
        registerSettings: () => {},
        get: () => undefined,
        set: async () => {},
        require: () => {
          throw new KernelError("CONFIG_MISSING", "not set");
        },
        onChange: () => () => {},
      },
      kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    registerCorePlugins(host, [studio], new Set());
    await host.activateAll();
    expect(listTabs().map((t) => [t.id, t.scope, t.order])).toEqual([["studio", "project", 15]]);
    for (const n of ["studio.listSequences", "studio.createSequence", "studio.addToSequence", "studio.moveClip", "studio.removeClip", "studio.renameSequence", "studio.deleteSequence", "studio.play"]) expect(bus.getSpec(n), n).toBeDefined();
    expect(bus.getSpec("studio.deleteSequence")!.agentVisible).toBe(false);
    expect(bus.getSpec("studio.play")!.agentVisible).toBe(false);
    expect(bus.getSpec("studio.listSequences")!.agentVisible).toBe(true);
    expect(st.useStudio.getState().pool.map((e) => e.nodeId)).toEqual(["v1", "a1"]); // the feed came through ctx.media.pool()
    const created = await bus.dispatch("studio.createSequence", { name: "Bus cut", nodeIds: ["v1"] });
    expect(created.ok).toBe(true);
    const listed = await bus.dispatch("studio.listSequences", {});
    expect(listed.ok && (listed.value as { name: string; clips: { requested: boolean }[] }[]).find((x) => x.name === "Bus cut")?.clips[0].requested).toBe(true);
    expect(JSON.stringify((listed as { value: unknown }).value)).not.toContain("handle"); // facts only — no file paths for agents
    const sid = (created as { value: { id: string } }).value.id;
    expect(await bus.dispatch("studio.deleteSequence", { sequenceId: sid }, { source: "plugin" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    expect(await bus.dispatch("studio.play", { sequenceId: sid }, { source: "plugin" })).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    // review round A1/B9: the kernel's studio.poolChanged drives a refresh, and the refresh PRUNES stale selection
    st.useStudio.getState().select("v1");
    st.useStudio.getState().select("a1", "toggle");
    expect(st.useStudio.getState().selected).toEqual(["v1", "a1"]);
    poolNodes = [NODES[0]]; // a1 left the canvas
    hub.emit("studio.poolChanged", { canvasId: "c", nodeIds: ["v1"] }, { canvasId: "c" });
    await new Promise((r2) => setTimeout(r2, 0));
    expect(st.useStudio.getState().pool.map((e) => e.nodeId)).toEqual(["v1"]);
    expect(st.useStudio.getState().selected).toEqual(["v1"]);
    // review round B9: canvas.opened re-filters sequences to the ACTIVE project (a project switch lands there);
    // C7: only when the opened canvas's project differs from the one loaded last (the event's ctx.projectId)
    useProjects.setState({ activeId: "p9-other" });
    hub.emit("canvas.opened", { canvasId: "c2" }, { canvasId: "c2", projectId: "p9-other" });
    await new Promise((r2) => setTimeout(r2, 0));
    expect(useTimeline.getState().docs).toEqual([]);
    useProjects.setState({ activeId: "p9" });
    hub.emit("canvas.opened", { canvasId: "c3" }, { canvasId: "c3", projectId: "p9" });
    await new Promise((r2) => setTimeout(r2, 0));
    expect(useTimeline.getState().docs.map((x) => x.name)).toEqual(["Bus cut"]);
    useTimeline.setState({ docs: [] }); // a switch inside the same project reads nothing: what is in memory stays
    hub.emit("canvas.opened", { canvasId: "c4" }, { canvasId: "c4", projectId: "p9" });
    await new Promise((r2) => setTimeout(r2, 0));
    expect(useTimeline.getState().docs).toEqual([]);
    await host.deactivate("studio");
    expect(listTabs()).toEqual([]);
    expect(bus.getSpec("studio.play")).toBeUndefined();
    await st.deleteSequencesForProject("p9");
    useProjects.setState({ activeId: null });
  }, 20000);

  it("review round: range selection spans in pool order from the last click; a missing anchor falls back to single-select", async () => {
    const st = await import("../src/plugins/studio/store");
    st.resetStudioForTests();
    const four: PoolNode[] = ["r1", "r2", "r3", "r4"].map((id) => ({ id, type: "genVideo", data: { blobKey: `genvid:${id}` } }));
    st.useStudio.setState({ pool: readyVideoPool(four) });
    const sel = () => st.useStudio.getState().selected;
    st.useStudio.getState().select("r2");
    st.useStudio.getState().select("r4", "range");
    expect(sel()).toEqual(["r2", "r3", "r4"]);
    st.useStudio.getState().select("r1", "range"); // the anchor is r4 — the whole span re-appends in pool order
    expect(sel()).toEqual(["r1", "r2", "r3", "r4"]);
    st.useStudio.getState().select("r9", "range"); // an anchor/target outside the pool falls back to a single click
    expect(sel()).toEqual(["r9"]);
    st.resetStudioForTests();
  });
});

// ---------------------------------------------------------------------------
// Task 8 — THE I11 GATE (rules 1/2/5): open Studio, then loop tabs — flat
// ---------------------------------------------------------------------------

describe("the I11 gate — generate → Studio → canvas → Library → Studio: nothing grows after the first mint", () => {
  it("first open mints once per key; five loops add hits only; the probe cache is never consulted; bytes read once, written never", async () => {
    const { createUrlCache } = await import("../src/kernel/media/urlCache");
    const { createEventHub } = await import("../src/kernel/events/hub");
    const N = 12;
    const nodes: PoolNode[] = Array.from({ length: N }, (_, k) => ({ id: `g${k}`, type: "genVideo", data: { name: `clip ${k}`, blobKey: `genvid:g${k}`, posterKey: `poster:genvid:g${k}`, durationSec: 8 } }));
    const reads: string[] = [];
    const cache = createUrlCache(
      {
        readBlob: async (key: string) => {
          reads.push(key);
          return new Blob([key]);
        },
      },
      { hub: createEventHub() },
    );
    const probeStats = { hits: 0, misses: 0 };
    const svc = createMediaService({
      urlCache: cache,
      poolNodes: () => nodes,
      probe: {
        meta: async () => {
          probeStats.misses += 1; // the Studio path must NEVER land here
          return null;
        },
        stats: () => ({ ...probeStats }),
      },
    });
    // "open Studio" = read the pool, resolve every clip URL and poster URL (what the grid does)
    const openStudio = async (): Promise<number> => {
      const pool = svc.pool();
      for (const e of pool) {
        await svc.url(e.handle);
        await svc.posterUrl(e.handle);
      }
      return pool.length;
    };
    expect(await openStudio()).toBe(N); // generate a video → switch to Studio → it is already there
    const after1 = svc.stats();
    expect(after1.urls).toBe(2 * N); // one clip URL + one poster URL per card — minted ONCE (rule 2)
    expect(after1.urlCacheMisses).toBe(2 * N);
    for (let loop = 0; loop < 5; loop++) expect(await openStudio()).toBe(N); // Studio → canvas → Library → Studio …
    const after6 = svc.stats();
    expect(after6.urls).toBe(2 * N); // did not grow after the first mint
    expect(after6.urlCacheMisses).toBe(2 * N); // tab switches cost zero media work (rule 5)
    expect(after6.urlCacheHits).toBe(after1.urlCacheHits + 5 * 2 * N);
    expect(after6.probeCacheMisses).toBe(0); // zero probe misses — no decoder ever touched
    expect(after6.probeCacheHits).toBe(0);
    expect(reads.length).toBe(2 * N); // every key's bytes were read exactly once (rule 1: bytes once)
    expect(new Set(reads).size).toBe(2 * N);
    // no duplicate bytes written: the Studio path has NO write door — sequences store handles, never blobs (rule 4)
  });
});

// ---------------------------------------------------------------------------
// Task 6 — sequence playback: one run, one <video>, src swapped (P9.2, L10)
// ---------------------------------------------------------------------------

describe("sequence playback", () => {
  const PLAY_NODES: PoolNode[] = [
    ...NODES,
    { id: "g1", type: "genVideo", data: { name: "gone clip", blobKey: "gone" } }, // bytes deleted — url resolves null
  ];

  afterEach(async () => {
    // the safety net a mid-test failure needs: close the player FIRST (arms the watcher → cancel), then reset everything (review round, B8)
    const { useApp } = await import("../src/state/appStore");
    const { runRegistry } = await import("../src/kernel/runs/runRegistry");
    const { useProjects } = await import("../src/projects/projectsStore");
    const st = await import("../src/plugins/studio/store");
    useApp.getState().setFullscreen(null);
    await new Promise((r) => setTimeout(r, 0));
    runRegistry.reset();
    await st.deleteSequencesForProject("p-play");
    st.resetStudioForTests();
    useProjects.setState({ activeId: null });
  });

  async function playerHarness(opts: { urlGate?: Promise<void> } = {}) {
    const { createCommandBus } = await import("../src/kernel/commands/bus");
    const { registerCoreCommands } = await import("../src/commands/registerCore");
    const { createEventHub } = await import("../src/kernel/events/hub");
    const { runRegistry } = await import("../src/kernel/runs/runRegistry");
    const { createPluginHost } = await import("../src/kernel/plugins/host");
    const { KernelError } = await import("../src/kernel/protocol/errors");
    const { resetUi } = await import("../src/kernel/registry/ui");
    const { resetSettingsSections } = await import("../src/kernel/registry/settingsSections");
    const { registerCorePlugins } = await import("../src/plugins/registerCore");
    const studio = await import("../src/plugins/studio");
    const st = await import("../src/plugins/studio/store");
    const { useProjects } = await import("../src/projects/projectsStore");
    const { useApp } = await import("../src/state/appStore");
    const { resetSurfaces } = await import("../src/kernel/registry/surfaces");
    resetUi();
    resetSettingsSections();
    resetSurfaces(); // the harness activates the plugin again without deactivating: its key surfaces would be taken ids
    st.resetStudioForTests();
    useApp.getState().setFullscreen(null);
    useProjects.setState({ activeId: "p-play" });
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
    const hub = createEventHub({ guardPayloads: true });
    // the SINGLETON registry — run.cancel (a core command) consults it, exactly like the app wiring
    const runs = runRegistry;
    // a hand-rolled media service TYPED as PluginMedia — future contract drift fails the compile, not just runtime (review round, B1)
    const media: PluginMedia = {
      url: async (h: MediaHandle) => {
        if (opts.urlGate) await opts.urlGate;
        return h.src === "file" ? h.path : h.src === "ephemeral" ? h.url : h.key === "gone" ? null : `mock:${h.key}`;
      },
      posterUrl: async () => null,
      meta: async () => null,
      pool: () => readyVideoPool(PLAY_NODES),
      stats: () => ({ urls: 0, blobBytesEstimate: 0, foreignUrls: 0, probeCacheHits: 0, probeCacheMisses: 0, urlCacheHits: 0, urlCacheMisses: 0, activeVideoSlots: 0, peakVideoSlots: 0, gradeBakeMs: 0, gradeFrameMs: 0, gradedPosters: 0, gradeContexts: 0, scheduler: emptySchedulerStats() }),
      useUrl: () => null, // FP1-6: the SDK's media URL hook (a test host answers null)
      usePicture: () => ({ url: null, state: "pending" }), // media S10: the picture / waveform hooks (a test host has no scheduler)
      usePeaks: () => null,
    };
    const host = createPluginHost({
      bus,
      hub,
      runs,
      media,
      settings: { registerSettings: () => {}, get: () => undefined, set: async () => {}, require: () => { throw new KernelError("CONFIG_MISSING", "x"); }, onChange: () => () => {} },
      kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    registerCorePlugins(host, [studio], new Set());
    await host.activateAll();
    const flush = () => new Promise((r) => setTimeout(r, 0));
    return { bus, runs, st, useApp, flush };
  }

  it("review round: a double-click Play (second dispatch while URLs still resolve) starts exactly ONE run", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = await playerHarness({ urlGate: gate });
    const seq = await h.st.createSequence("Race", ["v1"]);
    const p1 = h.bus.dispatch("studio.play", { sequenceId: seq.id });
    const p2 = h.bus.dispatch("studio.play", { sequenceId: seq.id });
    release();
    const results = await Promise.all([p1, p2]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("already playing") } });
    expect(h.runs.getRuns().active).toHaveLength(1);
    (h.useApp.getState().fullscreen as { onEnded?: () => void }).onEnded!(); // finish it (the src form of the FP1-2 FullscreenTarget union)
    expect(h.runs.getRuns().active).toHaveLength(0);
  }, 20000);

  it("review round: a doubly-fired onEnded advances ONCE; onError skips the undecodable clip like an unresolvable one", async () => {
    const h = await playerHarness();
    const seq = await h.st.createSequence("Trio", ["v1", "a1", "v1"]);
    const r = await h.bus.dispatch("studio.play", { sequenceId: seq.id });
    expect(r.ok).toBe(true);
    const end1 = (h.useApp.getState().fullscreen as { name?: string; onEnded?: () => void; onError?: () => void }).onEnded!;
    end1();
    end1(); // a stale duplicate "ended" from the pre-swap element — must NOT double-advance
    expect((h.useApp.getState().fullscreen as { name?: string; onEnded?: () => void; onError?: () => void }).name).toContain("2/3");
    expect(h.st.useStudio.getState().playing?.index).toBe(1);
    (h.useApp.getState().fullscreen as { name?: string; onEnded?: () => void; onError?: () => void }).onError!(); // clip 2 minted but will not decode — skipped with a warning
    expect((h.useApp.getState().fullscreen as { name?: string; onEnded?: () => void; onError?: () => void }).name).toContain("3/3");
    (h.useApp.getState().fullscreen as { name?: string; onEnded?: () => void; onError?: () => void }).onEnded!();
    const runId = (r as { value: { runId: string } }).value.runId;
    expect(h.runs.getRun(runId)?.status).toBe("done");
    expect(h.useApp.getState().fullscreen).toBeNull();
  }, 20000);

  it("plays clip by clip through ONE fullscreen video (loop off), advances on onEnded, finishes the run, and closes the player", async () => {
    const h = await playerHarness();
    const seq = await h.st.createSequence("Cut", ["v1", "a1"]);
    const r = await h.bus.dispatch("studio.play", { sequenceId: seq.id });
    expect(r.ok && r.value).toEqual({ runId: expect.any(String), clips: 2, skipped: 0 });
    const runId = (r as { value: { runId: string } }).value.runId;
    expect(h.runs.getRun(runId)).toMatchObject({ status: "running", pluginId: "studio", kind: "studio.playSequence" });
    let fs = h.useApp.getState().fullscreen as { kind?: string; src?: string; name?: string; loop?: boolean; onEnded?: () => void };
    expect(fs).toMatchObject({ kind: "video", src: "mock:genvid:v1", loop: false });
    expect(fs.name).toContain("1/2");
    expect(h.st.useStudio.getState().playing).toMatchObject({ runId, index: 0 });
    fs.onEnded!(); // the <video> finished clip 1
    fs = h.useApp.getState().fullscreen as { kind?: string; src?: string; name?: string; loop?: boolean; onEnded?: () => void };
    expect(fs.src).toBe("C:/clips/beach.mp4");
    expect(fs.name).toContain("2/2");
    expect(h.runs.getRun(runId)?.progress?.pct).toBe(50);
    fs.onEnded!(); // clip 2 finished — the sequence is done
    expect(h.runs.getRun(runId)?.status).toBe("done");
    expect(h.useApp.getState().fullscreen).toBeNull();
    expect(h.st.useStudio.getState().playing).toBeNull();
  }, 20000);

  it("skips unresolvable clips (narrated), refuses a second play, and a user CLOSE cancels the run through the kernel", async () => {
    const h = await playerHarness();
    const seq = await h.st.createSequence("Holey", ["g1", "v1"]);
    const r = await h.bus.dispatch("studio.play", { sequenceId: seq.id });
    expect(r.ok && r.value).toMatchObject({ clips: 1, skipped: 1 });
    expect(h.useApp.getState().fullscreen).toMatchObject({ src: "mock:genvid:v1" });
    expect(await h.bus.dispatch("studio.play", { sequenceId: seq.id })).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("already playing") } });
    h.useApp.getState().setFullscreen(null); // Esc / ✕ — the watcher must cancel the run
    await h.flush();
    const runId = (r as { value: { runId: string } }).value.runId;
    expect(h.runs.getRun(runId)?.status).toBe("cancelled");
    expect(h.st.useStudio.getState().playing).toBeNull();
  }, 20000);

  it("run.cancel (the Processes ✕) closes the player; an all-unresolvable or empty sequence never starts a run", async () => {
    const h = await playerHarness();
    const seq = await h.st.createSequence("Cut", ["v1", "a1"]);
    const r = await h.bus.dispatch("studio.play", { sequenceId: seq.id });
    const runId = (r as { value: { runId: string } }).value.runId;
    expect((await h.bus.dispatch("run.cancel", { runId })).ok).toBe(true);
    expect(h.runs.getRun(runId)?.status).toBe("cancelled");
    expect(h.useApp.getState().fullscreen).toBeNull();
    expect(h.st.useStudio.getState().playing).toBeNull();
    const empty = await h.st.createSequence("Empty", []);
    expect(await h.bus.dispatch("studio.play", { sequenceId: empty.id })).toMatchObject({ ok: false, error: { code: "REJECTED", message: expect.stringContaining("no clips") } });
    const holey = await h.st.createSequence("AllGone", ["g1"]);
    const before = h.runs.getRuns().active.length;
    expect(await h.bus.dispatch("studio.play", { sequenceId: holey.id })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(h.runs.getRuns().active.length).toBe(before); // no zombie run
  }, 20000);
});

// ---------------------------------------------------------------------------
// Task 4 — sequences: broll-studio persistence, project scoping, the cascade
// ---------------------------------------------------------------------------

describe("sequences (P9.2, L5/L9)", () => {
  it("create snapshots clips from the pool (handle/name/poster/duration + the requested marker); unknown pool ids are NOT_FOUND", async () => {
    const s = await import("../src/plugins/studio/store");
    const { useProjects } = await import("../src/projects/projectsStore");
    s.resetStudioForTests();
    useProjects.setState({ activeId: "p1" });
    s.useStudio.setState({ pool: readyVideoPool(NODES) });
    const seq = await s.createSequence("Cut A", ["a1", "v1"]); // click order, not pool order
    expect(seq.projectId).toBe("p1");
    // FP2-4: a sequence IS a timeline — the clips sit on its main track, contiguous, the source range = the whole file
    expect(s.mainClips(seq).map(({ handle, nodeId, name, requested, posterKey, sourceDurationSec, startSec, inSec, outSec, speed }) => ({ handle, nodeId, name, requested: !!requested, posterKey, sourceDurationSec, startSec, inSec, outSec, speed }))).toEqual([
      { handle: { src: "file", path: "C:/clips/beach.mp4" }, nodeId: "a1", name: "beach.mp4", requested: false, posterKey: undefined, sourceDurationSec: 12.4, startSec: 0, inSec: 0, outSec: 12.4, speed: 1 },
      { handle: { src: "blob", key: "genvid:v1" }, nodeId: "v1", name: "Sunset take 3", requested: true, posterKey: "poster:genvid:v1", sourceDurationSec: 8, startSec: 12.4, inSec: 0, outSec: 8, speed: 1 },
    ]);
    expect(s.sequenceDuration(seq)).toBeCloseTo(20.4);
    await expect(s.createSequence("X", ["nope"])).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining("nope") });
  });

  it("rename / addTo / moveClip / removeClip round-trip with 0-based bounds; delete forgets", async () => {
    const s = await import("../src/plugins/studio/store");
    const seq0 = useTimeline.getState().docs[0];
    await s.renameSequence(seq0.id, "Cut A2");
    await s.addToSequence(seq0.id, ["v1"]);
    let seq = await s.moveClip(seq0.id, 2, 0); // a sequence may repeat a clip
    expect(s.mainClips(seq).map((c) => c.nodeId)).toEqual(["v1", "a1", "v1"]);
    seq = await s.removeClip(seq0.id, 1);
    expect(s.mainClips(seq).map((c) => c.nodeId)).toEqual(["v1", "v1"]);
    expect(seq.name).toBe("Cut A2");
    await expect(s.moveClip(seq0.id, 0, 5)).rejects.toMatchObject({ code: "REJECTED" });
    await expect(s.removeClip(seq0.id, -1)).rejects.toMatchObject({ code: "REJECTED" });
    await expect(s.renameSequence("nope", "x")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("persists across a fresh load, filters by the ACTIVE project, and the project.delete cascade removes only that project's rows", async () => {
    const s = await import("../src/plugins/studio/store");
    const { useProjects } = await import("../src/projects/projectsStore");
    const { allDatabases } = await import("../src/kernel/services/databases");
    expect(allDatabases()).toContain("broll-studio");
    useProjects.setState({ activeId: "p2" });
    s.useStudio.setState({ pool: readyVideoPool(NODES) });
    await s.createSequence("P2 cut", ["v1"]);
    s.resetStudioForTests();
    useProjects.setState({ activeId: "p1" });
    await s.initStudio();
    expect(useTimeline.getState().docs.map((x) => x.name)).toEqual(["Cut A2"]);
    s.resetStudioForTests();
    useProjects.setState({ activeId: "p2" });
    await s.loadSequences();
    expect(useTimeline.getState().docs.map((x) => x.name)).toEqual(["P2 cut"]);
    expect(await s.deleteSequencesForProject("p1")).toBe(1);
    await s.loadSequences();
    expect(useTimeline.getState().docs.map((x) => x.name)).toEqual(["P2 cut"]);
    await s.deleteSequence(useTimeline.getState().docs[0].id);
    expect(useTimeline.getState().docs).toEqual([]);
    useProjects.setState({ activeId: null });
    await expect(s.createSequence("x", [])).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    await s.loadSequences();
    expect(useTimeline.getState().docs).toEqual([]);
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
    canvasStore.getState().mutate((d) => ({ nodes: [...d.nodes, { id: "rv1", type: "genVideo", position: { x: 0, y: 0 }, data: { blobKey: "genvid:rv1", name: "clip" } }] as typeof d.nodes, edges: d.edges }), { snapshot: false });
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

const RAW = import.meta.glob("/src/{canvas/shell/Badges.tsx,media/Fullscreen.tsx,media/useMediaUrl.ts,media/MediaView.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the fullscreen slot (P9.2, L6/L7)", () => {
  it("appStore.fullscreen accepts loop + onEnded and old callers are untouched", async () => {
    const { useApp } = await import("../src/state/appStore");
    let ended = 0;
    useApp.getState().setFullscreen({ kind: "video", src: "blob:x", name: "clip", loop: false, onEnded: () => void (ended += 1) });
    const fs = useApp.getState().fullscreen as { loop?: boolean; onEnded?: () => void };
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
    const node = RAW["/src/canvas/shell/Badges.tsx"]; // F2b: a result card's fullscreen button is the node shell's badge
    expect(node).not.toContain("d as { src?: string }"); // the never-written field is not consulted any more
    // FP1-2: the card dispatches the node form; MediaView owns the L7 guarantee — the <video> plays the media-plane URL, the poster is only its poster
    expect(node).toContain('press("media.fullscreen", nodeId)');
    const view = RAW["/src/media/MediaView.tsx"];
    expect(view).toMatch(/<video\b[^>]*src=\{url\}/s); // the <video> plays the media-plane URL…
    expect(view).toMatch(/<video\b[^>]*poster=\{posterUrl \?\? undefined\}/s); // …and the poster JPEG is only its poster
    expect(view).not.toMatch(/<video\b[^>]*src=\{posterUrl\}/s); // (the yield-to-poster <img> is a separate element)
  });

  it("useMediaUrl exists, rides the one URL cache and re-resolves on media.urlReplaced (L3)", () => {
    const hook = RAW["/src/media/useMediaUrl.ts"];
    expect(hook).toContain("mediaService.url(handle)");
    expect(hook).toContain('on("media.urlReplaced"');
    expect(hook).toContain("urlCache.peek");
  });
});

describe("the transport clock (the media standard S9, rebuild step M9)", () => {
  const PID = "p-s9";
  async function mkDoc(id: string, seconds: number) {
    const { createDoc, addClip } = await import("../src/plugins/studio/timeline/ops");
    const base = createDoc({ id, projectId: PID, name: id, now: 1 });
    const main = base.tracks.find((t) => t.main)!;
    return addClip(base, main.id, { kind: "video", name: `${id}.mp4`, handle: { src: "blob", key: `genvid:${id}` }, sourceDurationSec: seconds, outSec: seconds }, 0).doc;
  }
  async function harness() {
    const { createCommandBus } = await import("../src/kernel/commands/bus");
    const { registerCoreCommands } = await import("../src/commands/registerCore");
    const { createEventHub } = await import("../src/kernel/events/hub");
    const { createRunRegistry } = await import("../src/kernel/runs/runRegistry");
    const { createPluginHost } = await import("../src/kernel/plugins/host");
    const { KernelError } = await import("../src/kernel/protocol/errors");
    const { resetUi } = await import("../src/kernel/registry/ui");
    const { resetSettingsSections } = await import("../src/kernel/registry/settingsSections");
    const { resetSurfaces } = await import("../src/kernel/registry/surfaces");
    const { registerCorePlugins } = await import("../src/plugins/registerCore");
    const studio = await import("../src/plugins/studio");
    const st = await import("../src/plugins/studio/store");
    const tl = await import("../src/plugins/studio/timeline/store");
    const { useProjects } = await import("../src/projects/projectsStore");
    resetUi();
    resetSettingsSections();
    resetSurfaces();
    st.resetStudioForTests();
    tl.resetTimelineForTests();
    useProjects.setState({ activeId: PID });
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
    const hub = createEventHub({ guardPayloads: true });
    const runs = createRunRegistry({ hub });
    const host = createPluginHost({
      bus,
      hub,
      runs,
      media: createMediaService({ poolNodes: () => [] }),
      settings: {
        registerSettings: () => {},
        get: () => undefined,
        set: async () => {},
        require: () => {
          throw new KernelError("CONFIG_MISSING", "not set");
        },
        onChange: () => () => {},
      },
      kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    registerCorePlugins(host, [studio], new Set());
    await host.activateAll();
    const doc = await mkDoc("s9-a", 8);
    await tl.insertDoc(doc); // persisted for the project, and the active document
    await tl.initTimelines();
    const done = async () => {
      await host.deactivate("studio");
      await st.deleteSequencesForProject(PID);
      useProjects.setState({ activeId: null });
      tl.resetTimelineForTests();
    };
    return { bus, tl, doc, done };
  }

  it("frames publish the clock and never the store; a pause commits playheadSec ONCE, equal to the clock; getTransport reads the live playhead; the end commits once", async () => {
    const { clocks } = await import("../src/kernel/media/playClock");
    const { bus, tl, doc, done } = await harness();
    expect(useTimeline.getState().activeId).toBe(doc.id);
    const lease = tl.driveTransport("preview:test", doc.id);
    let commits = 0;
    const off = useTimeline.subscribe((s, p) => void (s.transport.playheadSec !== p.transport.playheadSec && commits++));
    expect((await bus.dispatch("studio.togglePlay", {})).ok).toBe(true);
    expect(clocks.transport.get()).toMatchObject({ playing: true, sourceId: doc.id, t: 0 });
    for (let i = 0; i < 90; i++) tl.tickTransport(1 / 60); // a second and a half of frames
    expect(commits).toBe(0); // the store never moved
    expect(useTimeline.getState().transport.playheadSec).toBe(0);
    expect(clocks.transport.get().t).toBeCloseTo(1.5, 2);
    const live = await bus.dispatch("studio.getTransport", {});
    const now = round(clocks.transport.get().t); // the clock keeps full precision; a read or a commit rounds to the millisecond
    expect(live.ok && (live.value as { playheadSec: number; playing: boolean })).toMatchObject({ playheadSec: now, playing: true });
    expect(tl.livePlayhead()).toBe(now);
    expect((await bus.dispatch("studio.togglePlay", {})).ok).toBe(true); // pause
    expect(commits).toBe(1);
    expect(useTimeline.getState().transport).toMatchObject({ playing: false, rate: 0, playheadSec: now });
    expect(Math.abs(clocks.transport.get().t - now)).toBeLessThan(0.0005);
    expect(clocks.transport.get().playing).toBe(false);
    tl.tickTransport(1); // paused: nothing moves
    expect(commits).toBe(1);
    // a seek commits once and the clock follows it at once; playing on to the end commits once more (and stops)
    expect(await bus.dispatch("studio.seek", { sec: 7.9 })).toMatchObject({ ok: true, value: { playheadSec: 7.9 } });
    expect(commits).toBe(2);
    expect(clocks.transport.get().t).toBe(7.9);
    await bus.dispatch("studio.togglePlay", {});
    tl.tickTransport(0.05);
    expect(commits).toBe(2);
    tl.tickTransport(0.25);
    expect(commits).toBe(3);
    expect(useTimeline.getState().transport).toMatchObject({ playing: false, playheadSec: 8 });
    expect(clocks.transport.get()).toMatchObject({ playing: false, t: 8 });
    // the video read back as the clock is bounded by the range too: publishing past the end ends there, once
    await bus.dispatch("studio.seek", { sec: 7.5 });
    await bus.dispatch("studio.togglePlay", {});
    const before = commits;
    tl.publishTransport(7.7);
    expect(commits).toBe(before);
    expect(tl.livePlayhead()).toBe(7.7);
    tl.publishTransport(8.2);
    expect(commits).toBe(before + 1);
    expect(useTimeline.getState().transport).toMatchObject({ playing: false, playheadSec: 8 });
    off();
    lease.release();
    await done();
  }, 20000);

  it("setActive saves the leaving document's playhead from livePlayhead() (the clock while it plays), and stops the transport", async () => {
    const { clocks } = await import("../src/kernel/media/playClock");
    const { tl, doc, done } = await harness();
    const other = await mkDoc("s9-b", 4);
    await tl.insertDoc(other);
    useTimeline.getState().setActive(doc.id);
    const lease = tl.driveTransport("preview:test", doc.id);
    useTimeline.getState().setTransport({ playing: true, rate: 1 });
    for (let i = 0; i < 30; i++) tl.tickTransport(0.1);
    expect(useTimeline.getState().transport.playheadSec).toBe(0); // the commit is still where play started
    useTimeline.getState().setActive(other.id);
    expect(useTimeline.getState().playheads[doc.id]).toBe(3);
    expect(useTimeline.getState().transport).toMatchObject({ playing: false, playheadSec: 0 });
    expect(clocks.transport.get().playing).toBe(false); // the lease's document is not the active one: its clock stopped
    lease.release();
    await done();
  }, 20000);

  it("the newest lease wins; a lease released while its document plays commits the clock's time, and the next lease carries on from it", async () => {
    const { clocks } = await import("../src/kernel/media/playClock");
    const { tl, doc, done } = await harness();
    const studioPlayer = tl.driveTransport("preview:studio", doc.id);
    useTimeline.getState().setTransport({ playing: true, rate: 1 });
    for (let i = 0; i < 20; i++) tl.tickTransport(0.1);
    const cardPlayer = tl.driveTransport("preview:card", doc.id); // newest wins: the old driver goes quiet
    expect(studioPlayer.active).toBe(false);
    expect(cardPlayer.active).toBe(true);
    expect(clocks.transport.get()).toMatchObject({ playing: true, sourceId: doc.id });
    expect(clocks.transport.get().t).toBeCloseTo(2, 9); // the newer Preview takes the clock where it is
    studioPlayer.release(); // a lease that lost the clock commits nothing and takes nothing down
    expect(useTimeline.getState().transport.playheadSec).toBe(0);
    expect(clocks.transport.get().playing).toBe(true);
    tl.tickTransport(0.5);
    cardPlayer.release(); // its tab hid while the document plays: the clock's time is committed, the transport still plays
    expect(useTimeline.getState().transport).toMatchObject({ playing: true, playheadSec: 2.5 });
    expect(clocks.transport.get()).toMatchObject({ playing: false, sourceId: null });
    const next = tl.driveTransport("preview:studio-2", doc.id);
    expect(clocks.transport.get()).toMatchObject({ t: 2.5, playing: true, sourceId: doc.id }); // from the commit
    tl.tickTransport(0.5);
    expect(tl.livePlayhead()).toBe(3);
    next.release();
    await done();
  }, 20000);

  it("a seek to the value of the last commit while the transport plays still moves the clock (play from 0, then Home)", async () => {
    const { clocks } = await import("../src/kernel/media/playClock");
    const { bus, tl, doc, done } = await harness();
    const lease = tl.driveTransport("preview:test", doc.id);
    await bus.dispatch("studio.togglePlay", {}); // plays from the commit 0
    for (let i = 0; i < 30; i++) tl.tickTransport(0.1);
    expect(clocks.transport.get().t).toBeCloseTo(3, 6);
    expect(await bus.dispatch("studio.seek", { to: "start" })).toMatchObject({ ok: true, value: { playheadSec: 0 } });
    expect(clocks.transport.get()).toMatchObject({ t: 0, playing: true });
    expect(tl.livePlayhead()).toBe(0);
    for (let i = 0; i < 20; i++) tl.tickTransport(0.1);
    // Shift+Enter mid-play: the In point (0) equals the last commit too
    expect((await bus.dispatch("studio.playPreview", { fromIn: true })).ok).toBe(true);
    expect(clocks.transport.get()).toMatchObject({ t: 0, playing: true });
    lease.release();
    await done();
  }, 20000);

  it("a paused Preview requests no frames: one frame per invalidation, frames run on only while it drives a playing transport", async () => {
    const { armPreviewLoop } = await import("../src/plugins/studio/timeline/previewLoop");
    const { tl, doc, done } = await harness();
    const pending = new Map<number, (now: number) => void>();
    let requested = 0;
    let next = 1;
    let now = 1000;
    const raf = (cb: (n: number) => void) => {
      requested++;
      pending.set(next, cb);
      return next++;
    };
    const caf = (h: number) => void pending.delete(h);
    const runFrames = (n: number) => {
      for (let i = 0; i < n; i++) {
        now += 16;
        const cbs = [...pending.values()];
        pending.clear();
        for (const cb of cbs) cb(now);
      }
    };
    const lease = tl.driveTransport("preview:loop", doc.id);
    const dts: number[] = [];
    const loop = armPreviewLoop({ raf, caf, driving: () => lease.active, draw: (_n, dt) => void dts.push(dt) });
    runFrames(1); // the first picture
    expect(dts).toEqual([0]);
    runFrames(600); // ten seconds paused
    expect(requested).toBe(1);
    expect(loop.running()).toBe(false);
    useTimeline.getState().setTransport({ hoverSec: 2 }); // an invalidation: exactly one more frame
    runFrames(60);
    expect(requested).toBe(2);
    useTimeline.getState().setTransport({ playing: true, rate: 1 }); // playing: every frame, the first step 0 (no jump after sleeping)
    runFrames(30);
    expect(dts.length).toBe(2 + 30);
    expect(dts[2]).toBe(0);
    expect(dts[3]).toBeCloseTo(0.016, 5);
    tl.pauseTransport();
    runFrames(1); // the frame that sees the pause draws once more, then the loop sleeps
    const after = requested;
    runFrames(600);
    expect(requested).toBe(after);
    expect(loop.running()).toBe(false);
    loop.dispose();
    lease.release();
    await done();
  }, 20000);
});
