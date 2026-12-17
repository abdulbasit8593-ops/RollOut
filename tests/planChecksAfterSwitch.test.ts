/**
 * The takes a plan.generate run makes are sent to the checks when the run ends (FR-CHK-05) — and a project switch
 * while the run goes does not lose them: the run checks its OWN plan's takes, whatever project is open when it ends.
 * Driven through the REAL host and bus with the replay provider over a fake kit whose reads wait for the test, a
 * desktop-app disk (the Tauri path / fs modules faked, so every take gets the disk copy the workers read) and a fake
 * `check.run` that records what it was asked to check.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const disk = vi.hoisted(() => ({ written: [] as string[] }));
vi.mock("../src/platform/platform", async (orig) => ({ ...(await orig<object>()), isTauri: true }));
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: async () => "C:/appdata", join: async (...parts: string[]) => parts.join("/") }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async () => false,
  mkdir: async () => {},
  writeFile: async (path: string) => void disk.written.push(path),
  readDir: async () => [],
  readTextFile: async (path: string) => {
    throw new Error(`no file ${path}`);
  },
  readFile: async (path: string) => {
    throw new Error(`no file ${path}`);
  },
}));

import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { openPluginDatabase } from "../src/kernel/services/pluginDb";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { registerSpendCommands } from "../src/commands/defs/spend";
import { PlanSchema, type CheckSubject, type Plan, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import * as replay from "../src/plugins/replay";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { useReplayFs, type ReplayFs } from "../src/plugins/replay/provider";
import { setEngineMode } from "../src/plugins/gen-kit/engine";

const PROJECT = "proj_switch";
const ROOT = "/kits/switch";
const MEDIA = {
  schema: "media/1",
  media: [{ media_id: "m-v1", item: "B-001", part: "video", take: 1, kind: "video", file: "videos/B-001/B-001_video_t1.mp4", status: "on_disk", prompt: "The dog turns its head.", aspect: "9:16", seconds: 4, width: 720, height: 1280 }],
};

/** the recorded kit; its media reads wait until the test opens `gate` (the run is still going until then) */
function kitFs(gate: Promise<void>): ReplayFs {
  const files = new Set(MEDIA.media.map((m) => `${ROOT}/${m.file}`));
  return {
    readTextFile: async (p) => {
      if (p === `${ROOT}/media.json`) return JSON.stringify(MEDIA);
      throw new Error(`no file ${p}`);
    },
    readFile: async (p) => {
      await gate;
      if (!files.has(p)) throw new Error(`no file ${p}`);
      return new TextEncoder().encode(`bytes of ${p}`);
    },
    exists: async (p) => p === `${ROOT}/media.json` || files.has(p),
  };
}

function seedPlan(): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id: "plan_switch",
    projectId: PROJECT,
    title: "Dog ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    provider: "replay",
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }], lines: [{ id: "H1-L01", section: "H1", text: "A dog." }] },
    slots: [{ id: "B-001", section: "H1", kind: "broll", order: 1, words: "A dog.", idea: "", why: "", product: false, refs: [], prompts: { frame: "A dog on a sofa.", video: "The dog turns its head." }, models: {} }],
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 } },
    createdAt: 1,
    updatedAt: 1,
  });
}

let disposers: (() => void)[] = [];
beforeEach(() => setEngineMode("flow"));
afterEach(() => {
  for (const d of disposers.splice(0).reverse()) d();
  setEngineMode("placeholder");
});

describe("checks on arrival", () => {
  it("FR-CHK-05: takes that arrive after a project switch are still checked", async () => {
    resetUi();
    resetSurfaces();
    const plan = seedPlan();
    const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
    await raw.put("plans", plan);
    // the slot's start frame, approved by a person (a video is made from it; the video part names its checks)
    const frame: Take = { id: "take_switch_frame", planId: plan.id, slotId: "B-001", part: "frame", n: 1, kind: "image", status: "arrived", handle: { src: "blob", key: "frame:switch" }, diskPath: "C:/appdata/production/takes/take_switch_frame.png", settings: {}, refsUsed: [], source: "upload", createdAt: 1 };
    await raw.put("takes", frame);
    await raw.put("marks", { id: "mark_switch_frame", planId: plan.id, slotId: "B-001", part: "frame", takeId: frame.id, kind: "approve", by: "person", at: 10, stage: "frames" });

    const open = { project: PROJECT };
    const bus = createCommandBus();
    bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: open.project }) });
    registerSpendCommands(bus);
    // the verify plugin's door, faked: it records every subject it is asked to check
    const checked: CheckSubject[][] = [];
    bus.registerCommand(
      {
        name: "check.run",
        title: "Run checks",
        description: "test double",
        params: z.object({ subjects: z.array(z.any()), checks: z.array(z.string()).optional() }),
        undo: "none",
        availableWhen: "always",
        agentVisible: true,
      },
      (p) => {
        checked.push(p.subjects as CheckSubject[]);
        return { runId: "run_checks", queued: p.subjects.length };
      },
    );
    const hub = createEventHub();
    const settings = createSettingsService();
    const host = createPluginHost({
      bus,
      hub,
      runs: createRunRegistry({ hub }),
      media: createMediaService(),
      settings,
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
      project: { current: () => open.project, subscribe: () => () => {} },
    });
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    host.register(replay.manifest, replay.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    disposers.push(() => void host.deactivate("replay"), () => void host.deactivate("production"));
    let release!: () => void;
    disposers.push(useReplayFs(kitFs(new Promise<void>((r) => (release = r)))));
    await settings.set("replay", "sourcePath", ROOT);

    const call = (name: string, params: unknown, source: "ui" | "agent") => bus.dispatch(name, params, { source });
    expect(await call("spend.approve", { amount: 10, planId: plan.id }, "ui")).toMatchObject({ ok: true });
    expect(await call("plan.generate", { planId: plan.id, part: "video", slotIds: ["B-001"], count: 1 }, "agent")).toMatchObject({ ok: true });

    // the person switches to another project while the run goes; then the take arrives and the run ends
    open.project = "proj_elsewhere";
    release();
    await vi.waitFor(
      async () => {
        const takes = ((await raw.getAll("takes")) as Take[]).filter((t) => t.planId === plan.id && t.part === "video");
        expect(takes).toHaveLength(1);
        expect(checked).toHaveLength(1);
      },
      { timeout: 8000 },
    );
    const [take] = ((await raw.getAll("takes")) as Take[]).filter((t) => t.planId === plan.id && t.part === "video");
    expect(take!.status).toBe("arrived");
    expect(take!.diskPath).toMatch(new RegExp(`^C:/appdata/production/takes/${take!.id}\\.`));
    expect(disk.written).toContain(take!.diskPath);
    // the new take went to the checks: its own plan, its own file
    expect(checked[0]).toEqual([expect.objectContaining({ planId: plan.id, takeId: take!.id, slotId: "B-001", part: "video", kind: "video", path: take!.diskPath, expect: expect.objectContaining({ startFramePath: frame.diskPath }) })]);
  }, 15_000);
});
