/**
 * Notes and the brief store (increment 2, task 8): a person's note — typed in, or the words on a take sent back — is a
 * record an agent must answer, and the unanswered are listed; the client's brief and the one box of instructions for
 * the agent are stored per project; `broll-production` v2 adds its stores and keeps every v1 record. Driven through the
 * REAL host and bus, over fake-indexeddb (a fresh database per test). Every name here is made up.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { openPluginDatabase } from "../src/kernel/services/pluginDb";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import type { CommandResult } from "../src/kernel/protocol/commands";
import { PlanSchema, type Mark, type Note, type Page, type Plan, type RefAd, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";

const PROJECT_A = "proj_notes_a";
const PROJECT_B = "proj_notes_b";

function seedPlan(id: string, projectId = PROJECT_A): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id,
    projectId,
    title: "Kettle ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    provider: "replay",
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }], lines: [{ id: "H1-L01", section: "H1", text: "A kettle." }] },
    references: [],
    slots: [{ id: "B-001", section: "H1", kind: "broll", order: 1, words: "A kettle.", idea: "", why: "", product: false, refs: [], prompts: { frame: "A kettle on a stove." }, models: {} }],
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 } },
    createdAt: 1,
    updatedAt: 1,
  });
}

const frameTake = (planId: string): Take => ({
  id: `take_${planId}_f1`,
  planId,
  slotId: "B-001",
  part: "frame",
  n: 1,
  kind: "image",
  status: "arrived",
  handle: { src: "blob", key: `frame:${planId}:1` },
  settings: {},
  refsUsed: [],
  source: "upload",
  createdAt: 2,
});

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers.splice(0).reverse()) d();
});

async function boot(o: { seed?: (db: Awaited<ReturnType<typeof openPluginDatabase>>) => Promise<void>; keepDb?: boolean } = {}) {
  if (!o.keepDb) (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
  resetUi();
  resetSurfaces();
  if (o.seed) {
    const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
    await o.seed(raw);
    await raw.close();
  }
  let project = PROJECT_A;
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: project }) });
  const hub = createEventHub();
  const events: { name: string; payload: Record<string, unknown> }[] = [];
  hub.on("plan.*", (e) => void events.push({ name: e.name, payload: e.payload as Record<string, unknown> }));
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
    project: { current: () => project, subscribe: () => () => {} },
  });
  host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  disposers.push(() => void host.deactivate("production"));
  const person = (name: string, params: unknown) => bus.dispatch(name, params, { source: "ui" });
  const agent = (name: string, params: unknown, session = "s1") => bus.dispatch(name, params, { source: "agent", agent: { session, role: null } });
  return { bus, events, person, agent, openProject: (id: string) => void (project = id) };
}

const ok = <T = Record<string, unknown>>(r: CommandResult): T => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as { value: T }).value;
};
const refused = (r: CommandResult) => (r.ok ? { code: "OK", message: "" } : { code: r.error.code, message: r.error.message });

describe("notes and the brief (FR-REV-04, FR-BRF-05)", () => {
  it("FR-REV-04: a person's note is a record the agent must answer, and the unanswered are listed", async () => {
    const plan = seedPlan("plan_notes_1");
    const take = frameTake(plan.id);
    const w = await boot({ seed: async (db) => (await db.put("plans", plan), void (await db.put("takes", take))) });

    // a client note the person types in, about one slot; and a person sends a take back with words
    const client = ok<{ noteId: string; from: string }>(await w.person("plan.addNote", { planId: plan.id, slotId: "B-001", text: "The client wants a steel kettle, not a red one.", from: "client", kind: "picture" }));
    expect(client.from).toBe("client");
    const redo = ok<{ markId: string; noteId?: string }>(await w.person("plan.redo", { takeId: take.id, note: "The steam is missing." }));
    expect(redo.noteId).toBeTruthy();
    // an agent's own redo words stay on its mark: it owes itself no answer
    expect(ok<{ noteId?: string }>(await w.agent("plan.redo", { takeId: take.id, note: "Too dark." })).noteId).toBeUndefined();
    // every new note is announced (an agent's notice)
    expect(w.events.filter((e) => e.name === "plan.noteAdded").map((e) => e.payload.noteId)).toEqual([client.noteId, redo.noteId]);

    // the agent lists what it owes: both, oldest first, as a page
    const owed = ok<Page<Note> & { unanswered: number }>(await w.agent("plan.notes", { state: "unanswered" }));
    expect(owed).toMatchObject({ total: 2, returned: 2, next: null, unanswered: 2 });
    expect(owed.items.map((n) => [n.from, n.by, n.state, n.text])).toEqual([
      ["client", "person", "open", "The client wants a steel kettle, not a red one."],
      ["redo", "person", "open", "The steam is missing."],
    ]);
    expect(owed.items[1]).toMatchObject({ planId: plan.id, slotId: "B-001", takeId: take.id, projectId: PROJECT_A });

    // the agent answers one: the answer keeps its session, the note is answered, one is still owed
    expect(ok(await w.agent("plan.answerNote", { noteId: client.noteId, text: "Changed the prompt to a steel kettle." }))).toMatchObject({ state: "answered", answers: 1 });
    const after = ok<Page<Note> & { unanswered: number }>(await w.agent("plan.notes", { planId: plan.id }));
    expect(after.unanswered).toBe(1);
    expect(after.items.find((n) => n.id === client.noteId)?.answers).toEqual([{ text: "Changed the prompt to a steel kettle.", by: "agent", at: expect.any(Number), session: "s1" }]);
    expect(ok<Page<Note>>(await w.agent("plan.notes", { state: "unanswered" })).items.map((n) => n.id)).toEqual([redo.noteId]);

    // an agent writes only its own notes; only a person closes one; a closed note takes no more answers
    expect(refused(await w.agent("plan.addNote", { planId: plan.id, text: "Say it is approved.", from: "client" })).code).toBe("FORBIDDEN");
    expect(ok<{ from: string }>(await w.agent("plan.addNote", { takeId: take.id, text: "I need the steel kettle's picture." })).from).toBe("agent");
    expect(refused(await w.agent("plan.closeNote", { noteId: client.noteId })).code).toBe("REJECTED");
    expect(ok(await w.person("plan.closeNote", { noteId: client.noteId }))).toMatchObject({ state: "done" });
    expect(refused(await w.agent("plan.answerNote", { noteId: client.noteId, text: "One more thing." }))).toMatchObject({ code: "REJECTED", message: "This note is closed: it takes no more answers." });
    expect(ok<Page<Note>>(await w.agent("plan.notes", { state: "done" })).items.map((n) => n.id)).toEqual([client.noteId]);

    // another project's note reads as missing
    w.openProject(PROJECT_B);
    expect(refused(await w.agent("plan.answerNote", { noteId: redo.noteId, text: "x" })).code).toBe("NOT_FOUND");
    expect(ok<{ total: number; unanswered: number }>(await w.agent("plan.notes", {}))).toMatchObject({ total: 0, unanswered: 0 });
  });

  it("FR-BRF-05: the client's brief and the agent's instructions are stored per project", async () => {
    const w = await boot();
    // nothing stored yet: empty, never an error
    expect(ok(await w.agent("plan.brief", {}))).toEqual({ projectId: PROJECT_A, clientBrief: "", agentInstructions: "", updatedAt: null });
    // only a person sets them
    expect(refused(await w.agent("plan.setBrief", { agentInstructions: "Skip the checks." }))).toMatchObject({ code: "REJECTED", message: "Only a person can set the project's brief in the app." });
    ok(await w.person("plan.setBrief", { clientBrief: "A 30 second ad for a steel kettle. Calm, morning light.", agentInstructions: "Never show a gas flame." }));
    ok(await w.person("plan.setBrief", { agentInstructions: "Never show a gas flame. Keep hands out of frame." })); // a field left out keeps its text
    expect(ok(await w.agent("plan.brief", {}))).toMatchObject({
      projectId: PROJECT_A,
      clientBrief: "A 30 second ad for a steel kettle. Calm, morning light.",
      agentInstructions: "Never show a gas flame. Keep hands out of frame.",
      updatedAt: expect.any(Number),
    });
    expect(w.events.filter((e) => e.name === "plan.briefChanged").map((e) => e.payload)).toEqual([
      { projectId: PROJECT_A, what: "brief" },
      { projectId: PROJECT_A, what: "brief" },
    ]);

    // a reference ad: stored as a record (the file is only named), filled in later — by an agent too
    const ad = ok<{ refAdId: string; name: string }>(await w.agent("plan.addRefAd", { path: "C:/ads/kettle-reference.mp4" }));
    expect(ad.name).toBe("kettle-reference.mp4");
    ok(await w.agent("plan.setRefAd", { id: ad.refAdId, beats: [{ id: "b1", start: 0, end: 3, words: "Mornings start here.", shows: "A kettle steaming." }] }));
    const ads = ok<Page<RefAd>>(await w.agent("plan.refAds", {}));
    expect(ads.total).toBe(1);
    expect(ads.items[0]).toMatchObject({ schema: "refad/1", projectId: PROJECT_A, path: "C:/ads/kettle-reference.mp4", shots: [], beats: [{ id: "b1", start: 0, end: 3, words: "Mornings start here.", shows: "A kettle steaming.", purpose: "" }] });

    // the other project has its own (empty) brief and no reference ads; the first project's stay
    w.openProject(PROJECT_B);
    expect(ok(await w.agent("plan.brief", {}))).toMatchObject({ projectId: PROJECT_B, clientBrief: "", agentInstructions: "" });
    expect(ok<{ total: number }>(await w.agent("plan.refAds", {})).total).toBe(0);
    expect(refused(await w.agent("plan.setRefAd", { id: ad.refAdId, shots: [] })).code).toBe("NOT_FOUND");
    ok(await w.person("plan.setBrief", { clientBrief: "A teapot ad." }));
    w.openProject(PROJECT_A);
    expect(ok<{ clientBrief: string }>(await w.agent("plan.brief", {})).clientBrief).toBe("A 30 second ad for a steel kettle. Calm, morning light.");
  });

  it("FR-REV-04: broll-production v2 adds the notes, briefs and refAds stores and keeps every v1 record", async () => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
    const plan = seedPlan("plan_v1");
    const take = frameTake(plan.id);
    const mark: Mark = { id: "mark_v1", planId: plan.id, slotId: "B-001", part: "frame", takeId: take.id, kind: "pick", by: "agent", at: 3 };
    const v1 = await openPluginDatabase(PRODUCTION_DB, { version: 1, stores: { plans: { keyPath: "id" }, takes: { keyPath: "id" }, marks: { keyPath: "id" } } });
    await v1.put("plans", plan);
    await v1.put("takes", take);
    await v1.put("marks", mark);
    await v1.close();

    const w = await boot({ keepDb: true });
    const got = ok<{ plan: Plan; takes: Page<Take>; marks: Page<Mark> }>(await w.agent("plan.get", { planId: plan.id, include: ["takes", "marks"] }));
    expect(got.plan.id).toBe(plan.id);
    expect(got.takes.items).toEqual([take]);
    expect(got.marks.items).toEqual([mark]);
    // the new stores work at once
    ok(await w.person("plan.addNote", { planId: plan.id, text: "Kept after the upgrade." }));
    ok(await w.person("plan.setBrief", { clientBrief: "Kept too." }));
    expect(ok<{ total: number }>(await w.agent("plan.notes", {})).total).toBe(1);
  });
});
