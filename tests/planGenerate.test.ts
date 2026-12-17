/**
 * Task L: the plan generates its own takes (plan.generate), spends only what a
 * person approved, keeps with every take what made it, refuses a part whose
 * `after` part no person approved, and turns the approved takes into a first
 * cut. Driven through the REAL host and bus (the spend gate included) with
 * the replay provider over a fake recorded kit (no internet, no credits) and
 * fake-indexeddb for the plan store and the blob store.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { PlanSchema, type Mark, type Page, type Plan, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import * as replay from "../src/plugins/replay";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { cutList } from "../src/plugins/production/cut";
import { useReplayFs, type ReplayFs } from "../src/plugins/replay/provider";
import { setEngineMode } from "../src/plugins/gen-kit/engine";
import { getStorage } from "../src/storage/storage";
import { clearLive, liveSlotsOf, markLive } from "../src/plugins/production/liveSlots";
import { buildRows, hasPicture } from "../src/plugins/production/ui/derive";

let seq = 0;
const PROJECT = "proj_gen";

/* ------------------------------------------------------------ a recorded kit */

/** media.json of a recorded kit: two start frames and one clip of B-001 */
const MEDIA = {
  schema: "media/1",
  media: [
    { media_id: "m-f1", item: "B-001", part: "frame", take: 1, kind: "image", file: "frames/B-001/B-001_frame_t1.jpg", status: "on_disk", prompt: "A dog on a sofa.", aspect: "9:16", width: 768, height: 1376 },
    { media_id: "m-f2", item: "B-001", part: "frame", take: 2, kind: "image", file: "frames/B-001/B-001_frame_t2.jpg", status: "on_disk", prompt: "A dog on a sofa.", aspect: "9:16", width: 768, height: 1376 },
    { media_id: "m-v1", item: "B-001", part: "video", take: 1, kind: "video", file: "videos/B-001/B-001_video_t1.mp4", status: "on_disk", prompt: "The dog turns its head.", aspect: "9:16", seconds: 4, width: 720, height: 1280 },
  ],
};

function kitFs(root: string): ReplayFs & { reads: string[] } {
  const reads: string[] = [];
  const files = new Set(MEDIA.media.map((m) => `${root}/${m.file}`));
  return {
    reads,
    readTextFile: async (p) => {
      if (p === `${root}/media.json`) return JSON.stringify(MEDIA);
      throw new Error(`no file ${p}`);
    },
    readFile: async (p) => {
      if (!files.has(p)) throw new Error(`no file ${p}`);
      reads.push(p);
      return new TextEncoder().encode(`bytes of ${p}`);
    },
    exists: async (p) => p === `${root}/media.json` || files.has(p),
  };
}

/* ------------------------------------------------------------ a plan */

function slot(id: string, section: string, order: number, over: Record<string, unknown> = {}) {
  return { id, section, kind: "broll", order, words: "", idea: "", why: "", product: false, refs: [], prompts: {}, models: {}, ...over };
}

function seedPlan(over: Partial<Plan> = {}): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_gen_${++seq}`,
    projectId: PROJECT,
    title: "Dog ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    provider: "replay",
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }], lines: [{ id: "H1-L01", section: "H1", text: "A dog." }] },
    references: [{ id: "R1", name: "Dog sheet", role: "cast", handle: { src: "blob", key: "ref:dog" } }],
    slots: [slot("B-001", "H1", 1, { words: "A dog.", seconds: 2.5, refs: [{ refId: "R1", role: "cast" }], prompts: { frame: "A dog on a sofa.", video: "The dog turns its head." } })],
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 } },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
}

const frameTake = (plan: Plan, n = 1): Take => ({
  id: `take_frame_${plan.id}_${n}`,
  planId: plan.id,
  slotId: "B-001",
  part: "frame",
  n,
  kind: "image",
  status: "arrived",
  handle: { src: "blob", key: `frame:${plan.id}:${n}` },
  settings: {},
  refsUsed: [],
  source: "upload",
  createdAt: n,
});
const approveMark = (plan: Plan, take: Take): Mark => ({ id: `mark_${take.id}`, planId: plan.id, slotId: take.slotId, part: take.part, takeId: take.id, kind: "approve", by: "person", at: 10, stage: "frames" });

/* ------------------------------------------------------------ the host */

let disposers: (() => void)[] = [];
beforeEach(() => setEngineMode("flow"));
afterEach(() => {
  for (const d of disposers.splice(0).reverse()) d();
  setEngineMode("placeholder");
});

async function world(plan: Plan, o: { takes?: Take[]; marks?: Mark[]; creditsPerImage?: number } = {}) {
  resetUi();
  resetSurfaces();
  const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
  await raw.put("plans", plan);
  for (const t of o.takes ?? []) await raw.put("takes", t);
  for (const m of o.marks ?? []) await raw.put("marks", m);

  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: PROJECT }) });
  registerSpendCommands(bus);
  const hub = createEventHub();
  const runs = createRunRegistry({ hub });
  const settings = createSettingsService();
  const host = createPluginHost({
    bus,
    hub,
    runs,
    media: createMediaService(),
    settings,
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
    project: { current: () => PROJECT, subscribe: () => () => {} },
  });
  host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  host.register(replay.manifest, replay.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  disposers.push(() => void host.deactivate("replay"), () => void host.deactivate("production"));

  const root = `/kits/gen-${seq}`;
  const fs = kitFs(root);
  disposers.push(useReplayFs(fs));
  await settings.set("replay", "sourcePath", root);
  if (o.creditsPerImage !== undefined) await settings.set("replay", "creditsPerImage", o.creditsPerImage);

  const call = (name: string, params: unknown, source: "ui" | "agent" | "keyboard" = "agent") => bus.dispatch(name, params, { source });
  const takes = async () => ((await call("plan.get", { planId: plan.id, include: ["takes"] })) as { value: { takes: Page<Take> } }).value.takes.items;
  return { bus, runs, fs, call, takes, settings, root };
}

const ok = (r: { ok: boolean; value?: unknown }) => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r.value as Record<string, unknown>;
};

/* ------------------------------------------------------------ the tests */

describe("plan.generate: the plan makes its own takes", () => {
  it("FR-GEN-07: a generated take keeps prompt, model, settings, references, cost and run", async () => {
    const plan = seedPlan();
    const w = await world(plan, { creditsPerImage: 2 });
    ok(await w.call("spend.approve", { amount: 10, planId: plan.id }, "ui"));
    const out = ok(await w.call("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"], count: 2 }, "agent"));
    expect(out).toMatchObject({ slots: 1, quote: { amount: 4, unit: "credits", simulated: true, planId: plan.id } });

    await vi.waitFor(async () => expect((await w.takes()).filter((t) => t.part === "frame")).toHaveLength(2), { timeout: 5000 });
    const made = (await w.takes()).filter((t) => t.part === "frame").sort((a, b) => a.n - b.n);
    for (const [i, t] of made.entries()) {
      expect(t).toMatchObject({
        planId: plan.id,
        slotId: "B-001",
        part: "frame",
        n: i + 1,
        kind: "image",
        status: "arrived",
        prompt: "A dog on a sofa.",
        model: "replay-image",
        settings: { aspect: "9:16", count: 2, provider: "replay" },
        refsUsed: ["R1"],
        cost: { amount: 2, unit: "credits", simulated: true },
        runId: out.runId,
        requestKey: `plan:${plan.id}:B-001:frame:${String(out.runId)}:1`, // the run is in the key: a retry is a new request
        source: "replay",
      });
      expect(t.handle).toEqual({ src: "blob", key: `take:${t.id}` });
      const bytes = await getStorage().getPoster(`take:${t.id}`);
      expect(bytes && new TextDecoder().decode(await bytes.arrayBuffer())).toBe(`bytes of /kits/gen-${seq}/frames/B-001/B-001_frame_t${i + 1}.jpg`);
    }
    expect(made.map((t) => t.provider)).toEqual([{ id: "replay", mediaId: "m-f1" }, { id: "replay", mediaId: "m-f2" }]);
    // ONE run for the call, in the gen lane, finished
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === out.runId)?.status).toBe("done"));
    expect(w.runs.getRuns().recent.find((r) => r.runId === out.runId)).toMatchObject({ kind: "plan.generate", lane: "gen" });
  });

  it("FR-PAY-03: plan.generate by an agent without an approved amount is refused", async () => {
    const plan = seedPlan();
    const f = frameTake(plan);
    const w = await world(plan, { takes: [f], marks: [approveMark(plan, f)] });
    const r = await w.call("plan.generate", { planId: plan.id, part: "video" }, "agent");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("NEEDS_APPROVAL");
    expect(r.error.message).toBe("This costs 10 credits (1 Recorded video, 4 s). A person must approve an amount first.");
    expect(JSON.parse(r.error.detail ?? "{}")).toMatchObject({ amount: 10, unit: "credits", simulated: true, planId: plan.id });
    // nothing was asked of the provider and nothing was made
    await new Promise((res) => setTimeout(res, 30));
    expect(w.fs.reads).toEqual([]);
    expect((await w.takes()).filter((t) => t.part === "video")).toEqual([]);
  });

  it("NFR-SAFE-02: with an approved budget the run spends it and records the cost", async () => {
    const plan = seedPlan();
    const f = frameTake(plan);
    const w = await world(plan, { takes: [f], marks: [approveMark(plan, f)] });
    ok(await w.call("spend.approve", { amount: 15, planId: plan.id, note: "the videos of the demo" }, "ui"));
    const out = ok(await w.call("plan.generate", { planId: plan.id, part: "video" }, "agent"));
    expect(out).toMatchObject({ slots: 1, quote: { amount: 10, simulated: true } });
    // the handler finished: what it held is used
    expect(ok(await w.call("spend.list", { planId: plan.id }, "agent"))).toMatchObject({ approved: 15, used: 10, held: 0, remaining: 5 });

    await vi.waitFor(async () => expect((await w.takes()).filter((t) => t.part === "video")).toHaveLength(1), { timeout: 5000 });
    const v = (await w.takes()).find((t) => t.part === "video")!;
    expect(v).toMatchObject({
      kind: "video",
      status: "arrived",
      model: "replay-video",
      prompt: "The dog turns its head.",
      settings: { aspect: "9:16", seconds: 4, count: 1, provider: "replay", posterKey: `poster:take:${v.id}` },
      refsUsed: [f.id], // the approved start frame it was made from
      cost: { amount: 10, unit: "credits", simulated: true },
      runId: out.runId,
      provider: { id: "replay", mediaId: "m-v1" },
      durationSec: 4,
      source: "replay",
    });
    expect(v.handle).toEqual({ src: "blob", key: `take:${v.id}` });
    expect(w.fs.reads).toEqual([`/kits/gen-${seq}/videos/B-001/B-001_video_t1.mp4`]); // one request, one clip
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === out.runId)?.status).toBe("done"));
    // 5 credits are left: the next video (10) is refused again
    expect(await w.call("plan.generate", { planId: plan.id, part: "video", slotIds: ["B-001"] }, "agent")).toMatchObject({ ok: false, error: { code: "NEEDS_APPROVAL" } });
  });

  it("FR-REV-03: plan.generate refuses a video before its frame is approved", async () => {
    const plan = seedPlan();
    const f = frameTake(plan);
    const w = await world(plan, { takes: [f] });
    for (const source of ["agent", "ui"] as const) {
      const r = await w.call("plan.generate", { planId: plan.id, part: "video", slotIds: ["B-001"] }, source);
      expect(r).toMatchObject({ ok: false, error: { code: "NOT_READY", message: "No video from a frame a person has not approved (slot B-001)." } });
    }
    // without slot ids: nothing can be made, for the same reason (never a money question first)
    expect(await w.call("plan.generate", { planId: plan.id, part: "video" }, "agent")).toMatchObject({ ok: false, error: { code: "NOT_READY" } });
    // a person approves the frame: now the only question left is the money
    ok(await w.call("plan.approve", { takeId: f.id }, "ui"));
    expect(await w.call("plan.generate", { planId: plan.id, part: "video", slotIds: ["B-001"] }, "agent")).toMatchObject({ ok: false, error: { code: "NEEDS_APPROVAL" } });
    expect(w.fs.reads).toEqual([]);
  });

  it("FR-PAY-03: the batch sent equals the batch quoted", async () => {
    const base = seedPlan();
    const plan = PlanSchema.parse({ ...base, slots: [...base.slots, slot("B-002", "H1", 2, { prompts: { frame: "A cat on a chair." } })] });
    const w = await world(plan, { creditsPerImage: 2 });
    ok(await w.call("spend.approve", { amount: 10, planId: plan.id }, "ui"));
    // B-002 is being made by another run when the price is asked, so the quote is B-001's alone; that run ends between
    // the price and the handler (the gate's last step announces the dispatch) — B-002 now needs work, but was never priced
    markLive(plan.id, ["B-002"]);
    w.bus.setHooks({
      emit: (name, payload) => {
        if (name === "command.dispatched" && (payload as { name?: string }).name === "plan.generate") clearLive(plan.id, ["B-002"]);
      },
    });
    const out = ok(await w.call("plan.generate", { planId: plan.id, part: "frame", count: 1 }, "agent"));
    expect(out).toMatchObject({ slots: 1, slotIds: ["B-001"], quote: { amount: 2 } });
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === out.runId)?.status).toBe("done"), { timeout: 5000 });
    const made = (await w.takes()).filter((t) => t.part === "frame");
    expect(made.map((t) => t.slotId)).toEqual(["B-001"]); // exactly the quoted batch: nothing for B-002
    expect(w.fs.reads).toHaveLength(1);
    expect(ok(await w.call("spend.list", { planId: plan.id }, "agent"))).toMatchObject({ used: 2, held: 0 });

    // priced in placeholder mode (0, nothing is sent), the engine switched before the handler: still nothing is sent
    setEngineMode("placeholder");
    w.bus.setHooks({
      emit: (name, payload) => {
        if (name === "command.dispatched" && (payload as { name?: string }).name === "plan.generate") setEngineMode("flow");
      },
    });
    const free = ok(await w.call("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-002"], count: 1 }, "agent"));
    expect(free).toMatchObject({ slotIds: ["B-002"], quote: { amount: 0, simulated: true } });
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === free.runId)?.status).toBe("done"), { timeout: 5000 });
    const b2 = (await w.takes()).find((t) => t.slotId === "B-002" && t.part === "frame")!;
    expect(b2).toMatchObject({ status: "arrived", settings: { engine: "placeholder" }, cost: { amount: 0 } }); // the painter it was priced for
    expect(w.fs.reads).toHaveLength(1); // the replay provider was not asked again
    expect(ok(await w.call("spend.list", { planId: plan.id }, "agent"))).toMatchObject({ used: 2 });
  });

  it("NFR-SAFE-02: a second plan.generate for the same slots answers BUSY", async () => {
    const plan = seedPlan();
    const w = await world(plan, { creditsPerImage: 0 });
    const [a, b] = await Promise.all([
      w.call("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"], count: 1 }, "agent"),
      w.call("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"], count: 1 }, "agent"),
    ]);
    const answers = [a, b];
    expect(answers.filter((r) => r.ok)).toHaveLength(1);
    const busy = answers.find((r) => !r.ok);
    expect(busy).toMatchObject({ ok: false, error: { code: "BUSY", message: "Slot B-001 is being made right now." } });
    const made = answers.find((r) => r.ok)!.value as { runId: string };
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === made.runId)?.status).toBe("done"), { timeout: 5000 });
    expect((await w.takes()).filter((t) => t.part === "frame")).toHaveLength(1); // one request, one take
    expect(w.runs.getRuns().recent.filter((r) => r.kind === "plan.generate")).toHaveLength(1);
    expect(liveSlotsOf(plan.id).size).toBe(0); // and the slot is free again
  });

  it("FR-GEN-07: a failed request leaves a failed take and a retry gets a new request key", async () => {
    const plan = seedPlan();
    const w = await world(plan, { creditsPerImage: 0 });
    await w.settings.set("replay", "sourcePath", "/kits/nowhere"); // the provider cannot answer: the WHOLE request fails
    const first = ok(await w.call("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"], count: 1 }, "agent"));
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === first.runId)?.status).toBe("failed"), { timeout: 5000 });
    const failed = (await w.takes()).filter((t) => t.part === "frame");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ status: "failed", n: 1, slotId: "B-001", runId: first.runId, requestKey: `plan:${plan.id}:B-001:frame:${String(first.runId)}:1` });
    expect(String(failed[0]!.settings.error)).toContain("media.json");
    // the Storyboard shows it: a failed take of the part (a box that says "failed"), and the slot still needs work
    const row = buildRows(PlanSchema.parse(plan), failed, [], null).flatMap((g) => g.rows).find((r) => r.id === "B-001")!;
    const cell = row.parts.find((p) => p.part === "frame")!.takes[0]!;
    expect(cell.take.status).toBe("failed");
    expect(hasPicture(cell)).toBe(false);
    expect(row.parts.find((p) => p.part === "frame")!.state).toBe("nothing");

    // the provider is back: the retry is a NEW request (its key names its own run), and the numbering moved on
    await w.settings.set("replay", "sourcePath", w.root);
    const second = ok(await w.call("plan.generate", { planId: plan.id, part: "frame", count: 1 }, "agent"));
    expect(second.slotIds).toEqual(["B-001"]); // the default choice picks a slot whose only takes failed
    await vi.waitFor(() => expect(w.runs.getRuns().recent.find((r) => r.runId === second.runId)?.status).toBe("done"), { timeout: 5000 });
    const retried = (await w.takes()).filter((t) => t.part === "frame" && t.status === "arrived");
    expect(retried).toHaveLength(1);
    expect(retried[0]).toMatchObject({ n: 2, requestKey: `plan:${plan.id}:B-001:frame:${String(second.runId)}:2` });
    expect(retried[0]!.requestKey).not.toBe(failed[0]!.requestKey);
  });
});

describe("the first cut", () => {
  it("the first cut takes the approved takes in script order", () => {
    const base = seedPlan();
    const plan = PlanSchema.parse({
      ...base,
      script: {
        ...base.script,
        sections: [
          { id: "B", label: "Body", kind: "body" },
          { id: "H1", label: "Hook 1", kind: "hook" },
        ],
      },
      slots: [
        slot("B-1", "B", 1, { words: "the body starts", seconds: 2 }),
        slot("H-1", "H1", 2, { words: "the hook", seconds: 1.5 }),
        slot("B-2", "B", 3, { words: "only picked" }),
        slot("B-3", "B", 4, { words: "sent back after a yes" }),
        { ...slot("S-1", "cast", 0, { words: "a cast sheet" }), kind: "sheet" },
        slot("B-4", "B", 5, { words: "the body ends", seconds: 9 }),
      ],
    });
    const take = (id: string, slotId: string, part: Take["part"], n: number, over: Partial<Take> = {}): Take => ({
      id,
      planId: plan.id,
      slotId,
      part,
      n,
      kind: part === "video" ? "video" : "image",
      status: "arrived",
      handle: { src: "blob", key: `take:${id}` },
      settings: {},
      refsUsed: [],
      source: "replay",
      createdAt: n,
      ...over,
    });
    const takes: Take[] = [
      take("tb1f", "B-1", "frame", 1),
      take("tb1v1", "B-1", "video", 1, { durationSec: 4 }),
      take("tb1v2", "B-1", "video", 2, { durationSec: 4, settings: { posterKey: "poster:take:tb1v2" } }),
      take("th1v", "H-1", "video", 1, { durationSec: 6 }),
      take("tb2v", "B-2", "video", 1),
      take("tb3v", "B-3", "video", 1),
      take("ts1", "S-1", "image", 1),
      take("tb4v", "B-4", "video", 1, { durationSec: 4 }),
    ];
    const mark = (takeId: string, slotId: string, part: Take["part"], kind: Mark["kind"], at: number): Mark => ({ id: `m_${takeId}_${kind}_${at}`, planId: plan.id, slotId, part, takeId, kind, by: "person", at });
    const marks: Mark[] = [
      mark("tb1f", "B-1", "frame", "approve", 1), // a frame: never a clip of the cut
      mark("tb1v2", "B-1", "video", "approve", 2), // take 2 is the approved one
      mark("th1v", "H-1", "video", "approve", 3),
      mark("tb2v", "B-2", "video", "pick", 4), // a pick is not an approval
      mark("tb3v", "B-3", "video", "approve", 5),
      mark("tb3v", "B-3", "video", "redo", 6), // the latest mark wins
      mark("ts1", "S-1", "image", "approve", 7), // a sheet is not timed
      mark("tb4v", "B-4", "video", "approve", 8),
    ];
    const cut = cutList(plan, takes, marks);
    // hooks first, then the body; each slot in its order; the approved take of the slot's LAST part
    expect(cut.map((c) => [c.slotId, c.takeId])).toEqual([["H-1", "th1v"], ["B-1", "tb1v2"], ["B-4", "tb4v"]]);
    expect(cut[0]).toMatchObject({ kind: "video", handle: { src: "blob", key: "take:th1v" }, durationSec: 1.5 }); // as long as its words
    expect(cut[1]).toMatchObject({ durationSec: 2, posterKey: "poster:take:tb1v2" });
    expect(cut[2].durationSec).toBe(4); // never longer than the clip itself
    expect(cut[1].label).toContain("B-1");
  });
});
