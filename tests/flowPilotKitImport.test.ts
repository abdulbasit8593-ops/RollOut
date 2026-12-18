/**
 * FlowPilot kit import (`rollout-kit/1` & `rollout-index/1`) and the Brief
 * tab's `docs.importKitDoc` / `docs.updateKitInstructions` commands.
 */
import "fake-indexeddb/auto";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { registerCoreCommands } from "../src/commands/registerCore";
import { useDocs } from "../src/docs/docsStore";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createPluginHost } from "../src/kernel/plugins/host";
import { PlanSchema } from "../src/kernel/protocol/harness";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { resetUi } from "../src/kernel/registry/ui";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createSettingsService } from "../src/kernel/services/settings";
import * as production from "../src/plugins/production";
import { RollOutIndexSchema, RollOutKitSchema, type RollOutKit } from "../src/plugins/production/kit/rolloutKitTypes";
import { importRolloutKit, projectCategoryFor } from "../src/plugins/production/kit/importRolloutKit";
import { readAnyKit, readKitIndex, useKitFs, type KitFs } from "../src/plugins/production/kit/readKit";
import { useProjects } from "../src/projects/projectsStore";
import { getStorage, setStorage, type StorageAdapter, type WorkspaceIndex } from "../src/storage/storage";
import type { CanvasDoc } from "../src/types";

let seq = 0;
const nextId = () => `fp_${++seq}`;

function sampleKit(over: Partial<RollOutKit> = {}): RollOutKit {
  return RollOutKitSchema.parse({
    schema: "rollout-kit/1",
    exportedAt: "2026-12-18T00:00:00Z",
    slug: "demo-ad",
    title: "Demo Ad H1",
    brand: "Acme",
    category: "avatar-broll",
    categoryLabel: "Avatar + B-roll",
    aspect: "9:16",
    isPractice: false,
    kitDir: "C:/Kits/demo-ad",
    flowProjects: ["proj-flow-1"],
    direction: "She speaks calmly straight to camera.",
    analysis: {
      exists: true,
      title: "Demo Ad Overview",
      takeaway: "Hook tests a clear benefit in 3 seconds.",
      markdown: "# Overview\n\n- Strong hook\n- Product closeup\n",
      tiles: [{ label: "Shots", value: "2" }],
    },
    document: {
      hasDocument: true,
      scriptFile: "brief/script.txt",
      script: "HOOK 1\nStop guessing about sleep.\n\nBODY\nOur blend settles your mind fast.\n",
      sourceNote: "From brief/script.txt",
      instructions: "Keep lighting warm and natural.",
      spans: [
        {
          id: "S1",
          quote: "Stop guessing",
          kind: "broll",
          status: "approved",
          title: "Clock toss",
          thinking: "Match the frustration beat.",
          placed: true,
          section: "H1",
          refs: [],
          frames: [],
        },
      ],
      requests: [],
      problems: [],
    },
    sections: [
      {
        id: "lines",
        label: "Avatar lines",
        rowKind: "line",
        groups: [
          { id: "H1", label: "Hook 1", note: "" },
          { id: "B1", label: "Body", note: "" },
        ],
        items: [
          {
            id: "H1-L01",
            group: "H1",
            lead: "Look,",
            words: "Stop guessing about sleep.",
            seconds: 4,
            model: "veo-3.1",
            parts: [
              {
                kind: "video",
                media: "video",
                state: "approved",
                prompt: "Calm woman in bedroom.",
                refs: ["@Host"],
                takes: [{ mid: "m-1", n: 1, kind: "video", absPath: "C:/Flow/m-1.mp4", exists: true, approved: true }],
              },
            ],
          },
          {
            id: "B1-L01",
            group: "B1",
            words: "Our blend settles your mind fast.",
            seconds: 6,
            parts: [
              {
                kind: "video",
                media: "video",
                state: "redo",
                prompt: "Holding bottle softly.",
                note: "Brighter label",
                answer: "Relit on take 2",
                refs: ["@Bottle"],
                pnote: { comment: "Soften shadows", status: "open" },
                takes: [{ mid: "m-2", n: 1, kind: "video", absPath: null, exists: false }],
              },
            ],
          },
        ],
      },
    ],
    references: [
      { id: "Host", name: "@Host", role: "cast", absPath: "C:/Kits/demo-ad/refs/host.jpg", exists: true, source: "kit" },
      { id: "Bottle", name: "@Bottle", role: "product", absPath: "C:/Kits/demo-ad/refs/bottle.png", exists: true, source: "kit" },
    ],
    finalEdit: {
      timing: "plan",
      status: "not_completed_here",
      notCompletedHere: true,
      statusNote: "Final edit was not completed here (assembled externally).",
      externalCut: "D:/Deliver/demo_final.mp4",
      externalCutExists: true,
      duration: 10,
      speed: 1.04,
      cutExists: false,
      shots: [
        { id: "H1-L01", section: "H1", words: "Stop guessing", idea: "", t0: 0, t1: 4, seconds: 4, state: "video", track: "main", videoAbsPath: "C:/Flow/m-1.mp4" },
      ],
      notes: [{ id: "n1", clip: "H1-L01", text: "Trim 0.2s head", status: "open" }],
      counts: { shots: 1, video: 1 },
    },
    timeline: {
      title: "Revisions",
      sub: "",
      hasRevisions: true,
      notCompletedHere: false,
      statusNote: "",
      versions: [{ id: "v1", label: "V1", absPath: "C:/Kits/demo-ad/v1.mp4", exists: true }],
      revisions: [{ id: "r1", n: 1, label: "0:02", text: "Tighten cut", did: "Trimmed 4 frames", status: "done", by: "client", notes: [] }],
      counts: { total: 1, done: 1 },
    },
    scenes: {
      hasVideos: true,
      videos: [
        {
          id: "ref1",
          title: "Donor Ad",
          role: "reference",
          label: "Ref 1",
          status: "ready",
          packageDir: "C:/Kits/demo-ad/scenescope",
          packageExists: true,
          sourceVideo: "C:/Kits/demo-ad/ref.mp4",
          sourceExists: true,
          duration: 24,
          sceneCount: 1,
          scenes: [{ n: 1, start: 0, end: 3, text: "Hook", description: "Close-up", posterAbsPath: "C:/Kits/demo-ad/scenescope/s1.jpg" }],
        },
      ],
      brollRefs: [],
    },
    externalSources: [{ kind: "delivered", label: "Final cut", path: "D:/Deliver/demo_final.mp4", exists: true, note: "Delivered copy" }],
    stats: {
      totalMedia: 2,
      resolvedMedia: 1,
      missingMedia: 1,
      sectionCount: 1,
      itemCount: 2,
      spanCount: 1,
      revisionCount: 1,
      sceneVideoCount: 1,
      totalScenes: 1,
      missingExternal: 0,
    },
    ...over,
  });
}

function makeMemStorage(): { adapter: StorageAdapter; docs: Map<string, CanvasDoc>; getIdx: () => WorkspaceIndex } {
  const docs = new Map<string, CanvasDoc>();
  const posters = new Map<string, Blob>();
  let index: WorkspaceIndex = { order: [], activeId: null };
  const adapter: StorageAdapter = {
    listCanvases: async () => [...docs.values()].map((d) => ({ id: d.id, name: d.name, projectId: d.projectId, updatedAt: d.updatedAt, derivedFrom: d.derivedFrom })),
    loadCanvas: async (id) => (docs.has(id) ? structuredClone(docs.get(id)!) : null),
    saveCanvas: async (doc) => {
      docs.set(doc.id, structuredClone(doc));
    },
    deleteCanvas: async (id) => {
      docs.delete(id);
    },
    getIndex: async () => structuredClone(index),
    setIndex: async (ix) => {
      index = structuredClone(ix);
    },
    getPoster: async (k) => posters.get(k) ?? null,
    setPoster: async (k, b) => {
      posters.set(k, b);
    },
    deletePoster: async (k) => {
      posters.delete(k);
    },
  };
  return { adapter, docs, getIdx: () => index };
}

function memFs(files: Record<string, string>, dirs: Record<string, { name: string; isDirectory: boolean; isFile: boolean }[]> = {}): KitFs {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const map = new Map(Object.entries(files).map(([k, v]) => [norm(k), v]));
  const dmap = new Map(Object.entries(dirs).map(([k, v]) => [norm(k), v]));
  return {
    readTextFile: async (p) => {
      const hit = map.get(norm(p));
      if (hit === undefined) throw new Error(`ENOENT ${p}`);
      return hit;
    },
    exists: async (p) => map.has(norm(p)),
    readDir: async (p) => {
      const hit = dmap.get(norm(p));
      if (!hit) throw new Error(`ENOENT dir ${p}`);
      return hit;
    },
  };
}

let restoreStorage: StorageAdapter | null = null;
let restoreFs: (() => void) | null = null;

afterEach(() => {
  if (restoreFs) {
    restoreFs();
    restoreFs = null;
  }
  if (restoreStorage) {
    setStorage(restoreStorage);
    restoreStorage = null;
  }
});

describe("FlowPilot rollout-kit/1 mapper & readers", () => {
  it("maps categories to the closest RollOut playbook & project category", () => {
    expect(projectCategoryFor(sampleKit({ category: "avatar-broll" }))).toBe("Ai UGC");
    expect(projectCategoryFor(sampleKit({ category: "drama" }))).toBe("VSL");
    expect(projectCategoryFor(sampleKit({ category: "animation" }))).toBe("2d Animation");
    expect(projectCategoryFor(sampleKit({ category: "song" }))).toBe("Ai Singing");
  });

  it("maps takes, marks, notes, brief, refAds, doc marks, and overview nodes cleanly", () => {
    const kit = sampleKit();
    const res = importRolloutKit(kit, { planId: "plan_demo", projectId: "proj_demo", sourcePath: "C:/Kits/demo-ad", now: 1_800_000_000_000, newId: nextId });
    expect(() => PlanSchema.parse(res.plan)).not.toThrow();
    expect(res.plan.readOnly).toBe(false);
    expect(res.projectName).toBe("Demo Ad H1");
    expect(res.projectCategory).toBe("Ai UGC");
    expect(res.takes).toHaveLength(2);
    expect(res.takes.filter((t) => t.status === "arrived")).toHaveLength(1);
    expect(res.takes.filter((t) => t.status === "missing")).toHaveLength(1);
    expect(res.report.missingFiles).toBe(1);
    expect(res.marks.map((m) => m.kind).sort()).toEqual(["answer", "approve", "redo"]);
    // 1 pnote + 1 revision + 1 finalEdit note
    expect(res.notes).toHaveLength(3);
    expect(res.brief.agentInstructions).toContain("warm and natural");
    expect(res.refAds).toHaveLength(1);
    expect(res.refAds[0]!.shots).toHaveLength(1);

    // Document payload: 2 groups (H1 hook + B1 paragraph), span mark placed, master prompt from direction
    expect(res.docInput.groups.map((g) => [g.kind, g.label])).toEqual([
      ["hook", "Hook 1"],
      ["paragraph", "Body"],
    ]);
    expect(res.docInput.groups[0]!.lines[0]!.brolls[0]).toMatchObject({ spanId: "S1", text: "Stop guessing", status: "approved" });
    expect(res.docInput.masterPrompts).toHaveLength(1);
    expect(res.docInput.masterPrompts[0]!.voice).toBe("she");
    expect(res.docInput.kit.finalEdit.notCompletedHere).toBe(true);
    expect(res.report.warnings.some((w) => /not completed here/i.test(w))).toBe(true);

    // Overview canvas holds summary, external cut, revision video, ref video, and 2 kit reference images
    const assets = res.overviewNodes.filter((n) => n.type === "asset");
    expect(assets).toHaveLength(5);
    expect(res.overviewNodes.some((n) => n.id === "kit-ov-summary")).toBe(true);
  });

  it("readAnyKit detects rollout_kit.json (folder or file) and falls back to project/1", async () => {
    const kit = sampleKit();
    const fs = memFs({
      "C:/Kits/demo-ad/rollout_kit.json": JSON.stringify(kit),
      "C:/Kits/legacy/project.json": JSON.stringify({ slug: "legacy" }),
      "C:/Kits/legacy/media.json": JSON.stringify([]),
      "C:/Kits/bad/rollout_kit.json": "{not-json",
      "C:/Kits/unexported/kit.py": "# kit",
      "C:/Kits/rollout_index.json": "{}",
    });
    const byDir = await readAnyKit("C:/Kits/demo-ad", fs);
    expect(byDir.format).toBe("rollout-kit/1");
    expect(byDir.path).toBe("C:/Kits/demo-ad");

    const quoted = await readAnyKit('  "C:\\Kits\\demo-ad\\"  ', fs);
    expect(quoted.format).toBe("rollout-kit/1");
    expect(quoted.path).toBe("C:/Kits/demo-ad");

    const byFile = await readAnyKit("C:/Kits/demo-ad/rollout_kit.json", fs);
    expect(byFile.format).toBe("rollout-kit/1");
    expect(byFile.path).toBe("C:/Kits/demo-ad");

    const legacy = await readAnyKit("C:/Kits/legacy", fs);
    expect(legacy.format).toBe("project/1");

    await expect(readAnyKit("C:/Kits/bad", fs)).rejects.toMatchObject({ code: "BAD_PARAMS" });
    await expect(readAnyKit("C:/Kits/unexported", fs)).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringMatching(/not been exported/i) });
    await expect(readAnyKit("C:/Kits", fs)).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringMatching(/rollout_index\.json/i) });
    await expect(readAnyKit("C:/Kits/nope", fs)).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringMatching(/rollout_kit\.json/i) });
  });

  it("readKitIndex reads rollout_index.json and falls back to scanning subdirectories", async () => {
    const k1 = sampleKit({ slug: "k1", title: "Kit One" });
    const k2 = sampleKit({ slug: "prac01", title: "Practice 1", isPractice: true });
    const fsIdx = memFs({
      "C:/Kits/rollout_index.json": JSON.stringify({
        schema: "rollout-index/1",
        kitsDir: "C:/Kits",
        count: 2,
        kits: [
          { slug: "k1", title: "Kit One", manifestPath: "C:/Kits/k1/rollout_kit.json", isPractice: false },
          { slug: "prac01", title: "Practice 1", manifestPath: "C:/Kits/prac01/rollout_kit.json", isPractice: true },
        ],
      }),
    });
    const idx = await readKitIndex("C:/Kits", fsIdx);
    expect(idx.count).toBe(2);
    expect(idx.kits.map((k) => k.slug)).toEqual(["k1", "prac01"]);

    const fsScan = memFs(
      {
        "C:/Scan/k1/rollout_kit.json": JSON.stringify(k1),
        "C:/Scan/prac01/rollout_kit.json": JSON.stringify(k2),
        "C:/Scan/broken/rollout_kit.json": "{}",
      },
      {
        "C:/Scan": [
          { name: "k1", isDirectory: true, isFile: false },
          { name: "prac01", isDirectory: true, isFile: false },
          { name: "broken", isDirectory: true, isFile: false },
        ],
      },
    );
    const scanned = await readKitIndex("C:/Scan", fsScan);
    expect(scanned.count).toBe(2);
    expect(scanned.errors).toHaveLength(1);
  });
});

describe("FlowPilot import commands & docs.importKitDoc", () => {
  async function makeBus() {
    resetUi();
    resetSurfaces();
    await useProjects.getState().init();
    await useDocs.getState().init();
    const bus = createCommandBus();
    bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: useProjects.getState().activeId !== null }) });
    registerCoreCommands(bus);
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
      project: { current: () => useProjects.getState().activeId, subscribe: () => () => {} },
    });
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    return bus;
  }

  it("imports a kit as its own project with overview + section canvases and updates Kit instructions", async () => {
    restoreStorage = getStorage();
    const mem = makeMemStorage();
    setStorage(mem.adapter);

    const kit = sampleKit({ slug: "uniq-proj-1", title: "Unique Project One" });
    restoreFs = useKitFs(memFs({ "C:/Kits/uniq-proj-1/rollout_kit.json": JSON.stringify(kit) }));
    const bus = await makeBus();
    useProjects.getState().closeProject();

    const r = await bus.dispatch("plan.importKitProject", { path: "C:/Kits/uniq-proj-1", open: false }, { source: "agent" });
    expect(r.ok, r.ok ? "" : JSON.stringify(r.error)).toBe(true);
    const val = (r as { value: { projectId: string; projectName: string; planId: string; format: string; skipped: boolean; canvases: { name: string; section: string }[] } }).value;
    expect(val.format).toBe("rollout-kit/1");
    expect(val.skipped).toBe(false);
    expect(val.projectName).toBe("Unique Project One");
    expect(val.canvases[0]!.section).toBe("overview");
    expect(val.canvases.map((c) => c.section)).toEqual(["overview", "H1", "B1"]);

    // Overview canvas is placed first in workspace order
    expect(mem.getIdx().order[0]).toBe(mem.docs.values().next().value?.id);
    expect(mem.docs.size).toBe(3);

    // Document was created for the closed project
    const doc = Object.values(useDocs.getState().docs).find((d) => d.projectId === val.projectId);
    expect(doc).toBeDefined();
    expect(doc!.kit?.slug).toBe("uniq-proj-1");
    expect(doc!.kit?.instructions).toBe("Keep lighting warm and natural.");

    // Upsert preserves doc id & createdAt
    const prevCreated = doc!.createdAt;
    const mapped = importRolloutKit(kit, { planId: "p2", projectId: val.projectId, sourcePath: "C:/Kits/uniq-proj-1", now: Date.now(), newId: nextId });
    const dr = await bus.dispatch("docs.importKitDoc", mapped.docInput, { source: "agent" });
    expect(dr.ok).toBe(true);
    expect((dr as { value: { docId: string } }).value.docId).toBe(doc!.id);
    expect(useDocs.getState().docs[doc!.id]!.createdAt).toBe(prevCreated);

    // Open project and edit standing instructions
    useProjects.getState().openProject(val.projectId);
    const ur = await bus.dispatch("docs.updateKitInstructions", { docId: doc!.id, text: "Updated rule." }, { source: "ui" });
    expect(ur.ok).toBe(true);
    expect(useDocs.getState().docs[doc!.id]!.kit?.instructions).toBe("Updated rule.");

    // ifExists: "skip" skips duplicate
    const dup = await bus.dispatch("plan.importKitProject", { path: "C:/Kits/uniq-proj-1", open: false, ifExists: "skip" }, { source: "agent" });
    expect(dup.ok).toBe(true);
    expect((dup as { value: { skipped: boolean; projectId: string } }).value).toEqual(expect.objectContaining({ skipped: true, projectId: val.projectId }));
  });

  it("plan.importKitsBatch skips practice by default, skips duplicates, and isolates failures", async () => {
    restoreStorage = getStorage();
    const mem = makeMemStorage();
    setStorage(mem.adapter);

    const k1 = sampleKit({ slug: "batch-a", title: "Batch Alpha", category: "drama" });
    const k2 = sampleKit({ slug: "prac99", title: "Batch Practice", isPractice: true, category: "animation" });
    restoreFs = useKitFs(
      memFs({
        "C:/Batch/rollout_index.json": JSON.stringify({
          schema: "rollout-index/1",
          kitsDir: "C:/Batch",
          count: 3,
          kits: [
            { slug: "batch-a", title: "Batch Alpha", manifestPath: "C:/Batch/batch-a/rollout_kit.json", isPractice: false },
            { slug: "prac99", title: "Batch Practice", manifestPath: "C:/Batch/prac99/rollout_kit.json", isPractice: true },
            { slug: "missing-kit", title: "Missing Kit", manifestPath: "C:/Batch/missing-kit/rollout_kit.json", isPractice: false },
          ],
        }),
        "C:/Batch/batch-a/rollout_kit.json": JSON.stringify(k1),
        "C:/Batch/prac99/rollout_kit.json": JSON.stringify(k2),
      }),
    );
    const bus = await makeBus();
    useProjects.getState().closeProject();

    const r1 = await bus.dispatch("plan.importKitsBatch", { path: "C:/Batch" }, { source: "agent" });
    expect(r1.ok).toBe(true);
    const v1 = (r1 as { value: { total: number; imported: { slug: string }[]; skipped: unknown[]; failed: { slug: string }[] } }).value;
    expect(v1.total).toBe(2); // practice excluded
    expect(v1.imported.map((x) => x.slug)).toEqual(["batch-a"]);
    expect(v1.failed.map((x) => x.slug)).toEqual(["missing-kit"]);

    // Second run with includePractice imports prac99 and skips batch-a
    const r2 = await bus.dispatch("plan.importKitsBatch", { path: "C:/Batch", includePractice: true }, { source: "agent" });
    expect(r2.ok).toBe(true);
    const v2 = (r2 as { value: { total: number; imported: { slug: string }[]; skipped: { slug: string }[]; failed: { slug: string }[] } }).value;
    expect(v2.total).toBe(3);
    expect(v2.imported.map((x) => x.slug)).toEqual(["prac99"]);
    expect(v2.skipped.map((x) => x.slug)).toEqual(["batch-a"]);
    expect(v2.failed.map((x) => x.slug)).toEqual(["missing-kit"]);
  });
});

const REAL_KITS_DIR = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.ROLLOUT_FLOWPILOT_KITS;
describe.skipIf(!REAL_KITS_DIR || !existsSync(`${REAL_KITS_DIR}/rollout_index.json`))("real exported FlowPilot kits (opt-in)", () => {
  it("parses and maps every kit listed in rollout_index.json without errors", () => {
    const idx = RollOutIndexSchema.parse(JSON.parse(readFileSync(`${REAL_KITS_DIR}/rollout_index.json`, "utf8")));
    expect(idx.count).toBeGreaterThan(0);
    for (const entry of idx.kits) {
      const raw = JSON.parse(readFileSync(entry.manifestPath, "utf8"));
      const kit = RollOutKitSchema.parse(raw);
      const mapped = importRolloutKit(kit, { planId: `plan_${kit.slug}`, projectId: `proj_${kit.slug}`, sourcePath: kit.kitDir, now: 1_800_000_000_000, newId: nextId });
      expect(() => PlanSchema.parse(mapped.plan)).not.toThrow();
      expect(mapped.docInput.kit.slug).toBe(kit.slug);
    }
  });
});
