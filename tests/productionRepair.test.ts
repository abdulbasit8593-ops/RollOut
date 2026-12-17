/**
 * Claims, the repair loop and faulty references (increment 2, task 8): a slot one agent claimed refuses another
 * agent's work on it until the claim ends (a person is never blocked); a failed take is repaired at most twice by an
 * agent — one request through plan.generate's door, a changed prompt for that request only — then the slot waits for a
 * person; a faulty reference lists every take made from it, through the frames made from it. Driven through the REAL
 * host and bus (the spend gate included) with the replay provider over a fake recorded kit and a fake verdict list
 * (no internet, no credits, fake-indexeddb). Every name here is made up.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
import type { CommandResult } from "../src/kernel/protocol/commands";
import { PlanSchema, pageOf, type Mark, type Note, type Page, type Plan, type Take, type Verdict } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import * as replay from "../src/plugins/replay";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { resetClaims } from "../src/plugins/production/claims";
import { useReplayFs, type ReplayFs } from "../src/plugins/replay/provider";
import { setEngineMode } from "../src/plugins/gen-kit/engine";
import { createMemoryLedgerPersistence, ledger } from "../src/kernel/spend/ledger";

let seq = 0;
const PROJECT = "proj_repair";

/** a recorded kit with two start frames of B-001 (the replay cycles through them) */
const MEDIA = {
  schema: "media/1",
  media: [
    { media_id: "m-f1", item: "B-001", part: "frame", take: 1, kind: "image", file: "frames/B-001/B-001_frame_t1.jpg", status: "on_disk", prompt: "A kettle on a stove.", aspect: "9:16", width: 768, height: 1376 },
    { media_id: "m-f2", item: "B-001", part: "frame", take: 2, kind: "image", file: "frames/B-001/B-001_frame_t2.jpg", status: "on_disk", prompt: "A kettle on a stove.", aspect: "9:16", width: 768, height: 1376 },
  ],
};
function kitFs(root: string): ReplayFs {
  const files = new Set(MEDIA.media.map((m) => `${root}/${m.file}`));
  return {
    readTextFile: async (p) => {
      if (p === `${root}/media.json`) return JSON.stringify(MEDIA);
      throw new Error(`no file ${p}`);
    },
    readFile: async (p) => {
      if (!files.has(p)) throw new Error(`no file ${p}`);
      return new TextEncoder().encode(`bytes of ${p}`);
    },
    exists: async (p) => p === `${root}/media.json` || files.has(p),
  };
}

const slot = (id: string, order: number, over: Record<string, unknown> = {}) => ({ id, section: "H1", kind: "broll", order, words: "", idea: "", why: "", product: false, refs: [], prompts: {}, models: {}, ...over });

function seedPlan(): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_repair_${++seq}`,
    projectId: PROJECT,
    title: "Kettle ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    provider: "replay",
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }], lines: [{ id: "H1-L01", section: "H1", text: "A kettle." }] },
    references: [
      { id: "R1", name: "Kettle sheet", role: "product", handle: { src: "blob", key: "ref:kettle" } },
      { id: "R2", name: "Steel kettle sheet", role: "product", handle: { src: "blob", key: "ref:steel" } },
    ],
    slots: [
      slot("B-001", 1, { words: "A kettle.", seconds: 2.5, refs: [{ refId: "R1", role: "product" }], prompts: { frame: "A kettle on a stove.", video: "Steam rises." } }),
      slot("B-002", 2, { words: "A cup.", seconds: 2.5, refs: [{ refId: "R1", role: "product" }], prompts: { frame: "A cup on a table.", video: "A hand lifts it." } }),
    ],
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 } },
    createdAt: 1,
    updatedAt: 1,
  });
}

const take = (plan: Plan, id: string, over: Partial<Take> = {}): Take => ({
  id,
  planId: plan.id,
  slotId: "B-001",
  part: "frame",
  n: 1,
  kind: "image",
  status: "arrived",
  handle: { src: "blob", key: `bytes:${id}` },
  settings: {},
  refsUsed: ["R1"],
  source: "upload",
  createdAt: 2,
  ...over,
});
const approve = (plan: Plan, t: Take, stage: string): Mark => ({ id: `mark_${t.id}`, planId: plan.id, slotId: t.slotId, part: t.part, takeId: t.id, kind: "approve", by: "person", at: 10, stage });

/* ------------------------------------------------------------ the host */

const disposers: (() => void)[] = [];
beforeEach(() => setEngineMode("flow"));
afterEach(() => {
  for (const d of disposers.splice(0).reverse()) d();
  setEngineMode("placeholder");
  resetClaims();
});

async function world(plan: Plan, o: { takes?: Take[]; marks?: Mark[] } = {}) {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
  resetUi();
  resetSurfaces();
  const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
  await raw.put("plans", plan);
  for (const t of o.takes ?? []) await raw.put("takes", t);
  for (const m of o.marks ?? []) await raw.put("marks", m);
  await raw.close();
  ledger.persistTo(createMemoryLedgerPersistence());

  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: PROJECT }) });
  registerSpendCommands(bus);
  // the verify plugin's verdict list, faked: a FAIL of the check "talking" for every take in `failing`
  const failing = new Set<string>();
  bus.registerCommand(
    {
      name: "check.verdicts",
      title: "Verdicts (fake)",
      description: "A fake of the verify plugin's verdict list for these tests.",
      params: z.object({ planId: z.string().optional(), takeIds: z.array(z.string()).optional(), offset: z.number().default(0), limit: z.number().default(100) }),
      undo: "none",
      agentVisible: true,
      risk: "read",
    },
    ({ planId, takeIds, offset, limit }) => {
      const all: Verdict[] = [...failing]
        .filter((id) => !takeIds || takeIds.includes(id))
        .map((takeId, i) => ({ id: `v_${takeId}`, planId: planId ?? plan.id, takeId, checkId: "talking", checkVersion: 1, answer: "FAIL", summary: "Someone talks.", evidence: [], notCovered: [], measured: {}, at: 100 + i }));
      return pageOf(all, offset, limit);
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
    project: { current: () => PROJECT, subscribe: () => () => {} },
  });
  host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  host.register(replay.manifest, replay.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  disposers.push(() => void host.deactivate("replay"), () => void host.deactivate("production"));
  const root = `/kits/kettle-${seq}`;
  disposers.push(useReplayFs(kitFs(root)));
  await settings.set("replay", "sourcePath", root);
  await settings.set("replay", "creditsPerImage", 1);

  const person = (name: string, params: unknown) => bus.dispatch(name, params, { source: "ui" });
  const agent = (name: string, params: unknown, session = "s1") => bus.dispatch(name, params, { source: "agent", agent: { session, role: null } });
  const takes = async () => ok<{ takes: Page<Take> }>(await agent("plan.get", { planId: plan.id, include: ["takes"] })).takes.items;
  const stored = async () => ok<{ plan: Plan }>(await agent("plan.get", { planId: plan.id })).plan;
  /** an agent call with no session id (no person, no claim of its own) */
  const bare = (name: string, params: unknown) => bus.dispatch(name, params, { source: "agent" });
  return { bus, hub, person, agent, bare, takes, stored, fail: (id: string) => void failing.add(id) };
}

const ok = <T = Record<string, unknown>>(r: CommandResult): T => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as { value: T }).value;
};
const refused = (r: CommandResult) => (r.ok ? { code: "OK", message: "" } : { code: r.error.code, message: r.error.message });

/* ------------------------------------------------------------ the tests */

describe("claims, repairs and faulty references", () => {
  it("FR-AGT-08: a slot claimed by one agent refuses another agent's work on it until the claim ends", async () => {
    let now = Date.parse("2026-12-18T10:00:00.000Z");
    resetClaims(() => now);
    const plan = seedPlan();
    const bad = take(plan, "take_bad");
    const w = await world(plan, { takes: [bad] });
    w.fail(bad.id);
    ok(await w.person("spend.approve", { amount: 20, planId: plan.id }));

    expect(ok(await w.agent("plan.claim", { planId: plan.id, slotIds: ["B-001"] }, "s1"))).toEqual({ slotIds: ["B-001"], until: now + 600_000 });
    const claimed = { code: "BUSY", message: "Claimed by another agent until 2026-12-18T10:10:00.000Z." };
    // another agent: refused on that slot — before anything is held
    expect(refused(await w.agent("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"] }, "s2"))).toEqual(claimed);
    expect(refused(await w.agent("plan.repair", { takeId: bad.id }, "s2"))).toEqual(claimed);
    expect(refused(await w.agent("plan.patch", { planId: plan.id, ops: [{ op: "setSlot", slotId: "B-001", fields: { idea: "A red kettle." } }] }, "s2"))).toEqual(claimed);
    expect(refused(await w.agent("plan.claim", { planId: plan.id, slotIds: ["B-002", "B-001"] }, "s2"))).toEqual(claimed); // all or nothing
    expect(ok<{ held: number; used: number }>(await w.person("spend.list", { planId: plan.id }))).toMatchObject({ held: 0, used: 0 });
    expect(ok<Page<{ slotId: string; mine: boolean }>>(await w.agent("plan.claims", { planId: plan.id }, "s2")).items).toEqual([{ slotId: "B-001", until: now + 600_000, mine: false }]);
    expect(ok(await w.agent("plan.release", { planId: plan.id }, "s2"))).toEqual({ released: [] }); // only its own
    // an agent call with no session is no person: it cannot claim, and another session's claim refuses it
    expect(refused(await w.bare("plan.claim", { planId: plan.id, slotIds: ["B-002"] })).code).toBe("BAD_PARAMS");
    expect(refused(await w.bare("plan.patch", { planId: plan.id, ops: [{ op: "setSlot", slotId: "B-001", fields: { idea: "A blue kettle." } }] }))).toEqual(claimed);

    // the claimant works on it; a person is never blocked by a claim
    ok(await w.agent("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"], count: 1 }, "s1"));
    await vi.waitFor(async () => expect((await w.takes()).filter((t) => t.madeBy?.session === "s1")).toHaveLength(1), { timeout: 5000 });
    ok(await w.person("plan.patch", { planId: plan.id, ops: [{ op: "setSlot", slotId: "B-001", fields: { idea: "A steel kettle." } }] }));
    // another slot is free to another agent
    ok(await w.agent("plan.patch", { planId: plan.id, ops: [{ op: "setSlot", slotId: "B-002", fields: { idea: "A white cup." } }] }, "s2"));

    // the claim ends by itself after its time to live
    now += 601_000;
    expect(ok<Page<unknown>>(await w.agent("plan.claims", { planId: plan.id }, "s2")).total).toBe(0);
    expect(ok(await w.agent("plan.claim", { planId: plan.id, slotIds: ["B-001"], ttlSec: 60 }, "s2"))).toEqual({ slotIds: ["B-001"], until: now + 60_000 });
    expect(refused(await w.agent("plan.claim", { planId: plan.id, slotIds: ["B-001"] }, "s1")).code).toBe("BUSY");
  });

  it("FR-CHK-10: a failed take is repaired at most twice, then the slot waits for a person", async () => {
    const plan = seedPlan();
    const bad = take(plan, "take_bad");
    const fine = take(plan, "take_fine", { n: 2 });
    const w = await world(plan, { takes: [bad, fine] });
    w.fail(bad.id);
    ok(await w.person("spend.approve", { amount: 20, planId: plan.id }));
    const repairs = async () => (await w.takes()).filter((t) => t.repair).sort((a, b) => a.createdAt - b.createdAt || a.n - b.n);
    const waitRepairs = (n: number) => vi.waitFor(async () => expect(await repairs()).toHaveLength(n), { timeout: 5000 });

    // only a failed take is repaired
    expect(refused(await w.agent("plan.repair", { takeId: fine.id }))).toMatchObject({ code: "NOT_READY", message: "Only a failed take is repaired." });

    // repair 1: ONE request, a changed prompt and references for this request only; a second call at once is BUSY
    const [a, b] = await Promise.all([
      w.agent("plan.repair", { takeId: bad.id, prompt: "A steel kettle on a stove.", refIds: ["R2"] }),
      w.agent("plan.repair", { takeId: bad.id, prompt: "A steel kettle on a stove.", refIds: ["R2"] }),
    ]);
    expect([a, b].map((r) => (r.ok ? "OK" : r.error.code)).sort()).toEqual(["BUSY", "OK"]);
    expect(ok(a.ok ? a : b)).toMatchObject({ slotId: "B-001", part: "frame", try: 1, quote: { amount: 1, unit: "credits", simulated: true, planId: plan.id } });
    await waitRepairs(1);
    const [t1] = await repairs();
    expect(t1).toMatchObject({ slotId: "B-001", part: "frame", status: "arrived", prompt: "A steel kettle on a stove.", refsUsed: ["R2"], repair: { of: bad.id, try: 1 }, madeBy: { source: "agent", session: "s1" }, settings: { count: 1 } });
    expect((await w.stored()).slots[0]).toMatchObject({ prompts: { frame: "A kettle on a stove." }, refs: [{ refId: "R1", role: "product" }] }); // the slot is not edited

    // repair 2 (of the repair, which failed too)
    w.fail(t1.id);
    expect(ok(await w.agent("plan.repair", { takeId: t1.id }))).toMatchObject({ try: 2 });
    await waitRepairs(2);
    const t2 = (await repairs())[1];
    expect(t2).toMatchObject({ prompt: "A kettle on a stove.", refsUsed: ["R1"], repair: { of: t1.id, try: 2 } });
    // two repairs made: the part waits for a person at once — an agent's plan.generate of it is refused already
    expect(refused(await w.agent("plan.generate", { planId: plan.id, part: "frame", slotIds: ["B-001"] })).code).toBe("NOT_READY");

    // the second repair fails its check: the slot is flagged in the background, for the person to see; the third is refused
    w.fail(t2.id);
    w.hub.emit("check.verdict", { planId: plan.id, takeId: t2.id, checkId: "talking", answer: "FAIL" });
    await vi.waitFor(async () => expect((await w.stored()).slots[0].needsPerson).toEqual([{ part: "frame", at: expect.any(Number) }]), { timeout: 5000 });
    expect(refused(await w.agent("plan.repair", { takeId: t2.id }, "s2"))).toEqual({ code: "NOT_READY", message: "Two repairs are used; the slot waits for a person." });

    // a person repairs without the limit
    expect(ok(await w.person("plan.repair", { takeId: t2.id }))).toMatchObject({ try: 3 });
    await waitRepairs(3);
    const t3 = (await repairs())[2];
    expect(t3.madeBy).toEqual({ source: "ui" });

    // a person's mark on the part hands it back: the flag clears and the agent's count starts again
    ok(await w.person("plan.redo", { takeId: t3.id }));
    await vi.waitFor(async () => expect((await w.stored()).slots[0].needsPerson).toBeUndefined(), { timeout: 5000 });
    w.fail(t3.id);
    // a paid request of the part with no known ending blocks the agent's re-send until a person resolves it
    const lost = `plan:${plan.id}:B-001:frame:run_lost:9`;
    await ledger.write({ kind: "intent", requestKey: lost, providerId: "replay", projectId: PROJECT, planId: plan.id, amount: 1, unit: "credits", note: "1 picture" });
    expect(refused(await w.agent("plan.repair", { takeId: t3.id }))).toEqual({ code: "NOT_READY", message: "Slot B-001 has a paid request whose ending is not known; a person must resolve it in Activity first." });
    await ledger.write({ kind: "outcome", requestKey: lost, providerId: "replay", projectId: PROJECT, outcome: "failed", note: "a person checked" });
    expect(ok(await w.agent("plan.repair", { takeId: t3.id }))).toMatchObject({ try: 1 });
    await waitRepairs(4);

    // once a take of the part is approved, nothing is repaired
    const t4 = (await repairs())[3];
    w.fail(t4.id);
    ok(await w.person("plan.approve", { takeId: t4.id }));
    expect(refused(await w.agent("plan.repair", { takeId: t4.id }))).toEqual({ code: "REJECTED", message: "This part already passed." });
    expect(ok<{ used: number; held: number }>(await w.person("spend.list", { planId: plan.id }))).toMatchObject({ used: 4, held: 0 }); // four repairs, one credit each
  });

  it("FR-CMP-06: a faulty reference lists every take made from it, through its frames", async () => {
    const plan = seedPlan();
    const f1 = take(plan, "take_f1"); // made from R1, approved
    const f2 = take(plan, "take_f2", { n: 2, refsUsed: ["R2"] }); // made from R2 only
    const v1 = take(plan, "take_v1", { part: "video", kind: "video", refsUsed: [f1.id] }); // a clip from f1, approved
    const v2 = take(plan, "take_v2", { part: "video", kind: "video", n: 2, refsUsed: [f1.id] }); // another clip from f1
    const g1 = take(plan, "take_g1", { slotId: "B-002" }); // the other slot's frame, made from R1
    const w = await world(plan, { takes: [g1, v2, v1, f2, f1], marks: [approve(plan, f1, "frames"), approve(plan, v1, "videos")] });

    // an agent may flag it: every approved take made from it gets a check note for the person
    const marked = ok<{ takes: number; noteIds: string[]; already: boolean }>(await w.agent("plan.markReferenceFaulty", { planId: plan.id, refId: "R1", note: "the label is the old one" }));
    expect(marked).toMatchObject({ already: false, takes: 4 });
    expect(marked.noteIds).toHaveLength(2);
    const notes = ok<Page<Note>>(await w.agent("plan.notes", { planId: plan.id, state: "unanswered" })).items;
    expect(notes.map((n) => [n.from, n.takeId, n.text]).sort()).toEqual([
      ["check", f1.id, "made from a faulty reference: the label is the old one"],
      ["check", v1.id, "made from a faulty reference: the label is the old one"],
    ]);
    expect((await w.stored()).references[0].faulty).toEqual({ note: "the label is the old one", at: expect.any(Number), by: "agent" });

    // the list: by slot, with how each was made from it and its state
    const list = ok<Page<{ takeId: string; slotId: string; part: string; via: string | null; depth: number; approved: boolean; state: string }> & { faulty: unknown }>(
      await w.agent("plan.takesFromReference", { planId: plan.id, refId: "R1" }),
    );
    expect(list.total).toBe(4);
    expect(list.items.map((r) => [r.takeId, r.slotId, r.part, r.via, r.depth, r.approved, r.state])).toEqual([
      [f1.id, "B-001", "frame", null, 1, true, "approved"],
      [v1.id, "B-001", "video", f1.id, 2, true, "approved"],
      [v2.id, "B-001", "video", f1.id, 2, false, "approved"],
      [g1.id, "B-002", "frame", null, 1, false, "to-review"],
    ]);
    expect(list.faulty).toMatchObject({ note: "the label is the old one" });

    // flagging it again adds nothing; a plan edit keeps the flag; only a person clears it (the notes stay)
    expect(ok(await w.agent("plan.markReferenceFaulty", { planId: plan.id, refId: "R1", note: "again" }))).toMatchObject({ already: true, noteIds: [] });
    ok(await w.agent("plan.patch", { planId: plan.id, ops: [{ op: "setSlot", slotId: "B-002", fields: { idea: "A white cup." } }] }));
    expect((await w.stored()).references[0].faulty).toMatchObject({ note: "the label is the old one" });
    expect(refused(await w.agent("plan.clearReferenceFault", { planId: plan.id, refId: "R1" })).code).toBe("REJECTED");
    expect(ok(await w.person("plan.clearReferenceFault", { planId: plan.id, refId: "R1" }))).toEqual({ refId: "R1", cleared: true });
    // the clear stamps the record and keeps it; marked again, the cleared record is kept as an earlier one
    expect((await w.stored()).references[0].faulty).toEqual({ note: "the label is the old one", at: expect.any(Number), by: "agent", clearedAt: expect.any(Number), clearedBy: "person" });
    expect(ok<{ isFaulty: boolean }>(await w.agent("plan.takesFromReference", { planId: plan.id, refId: "R1" })).isFaulty).toBe(false);
    ok(await w.agent("plan.markReferenceFaulty", { planId: plan.id, refId: "R1", note: "the cap is wrong" }));
    expect((await w.stored()).references[0].faulty).toMatchObject({ note: "the cap is wrong", earlier: [{ note: "the label is the old one", clearedBy: "person" }] });
    expect(ok<{ total: number }>(await w.agent("plan.notes", { planId: plan.id })).total).toBe(4);
  });
});
