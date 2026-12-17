/**
 * Brand accounts and the resume of a recovered request (increment 2, task 8): a job for a brand is refused before
 * anything is held when the provider is signed in to another brand's account (or to an account the brand does not
 * list); the check passes with a warning when it cannot be made; and a paid plan request recovered after a restart
 * becomes takes of the slot and part its number names, through the same take writer as plan.generate. Driven through
 * the REAL host and bus (the spend gate included): the replay provider over a fake recorded kit, the knowledge plugin
 * for the brands, a fake remote provider for the recovered request — fake-indexeddb, no internet, no credits. Every
 * name here is made up.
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
import type { CommandResult } from "../src/kernel/protocol/commands";
import { createMemoryLedgerPersistence, ledger } from "../src/kernel/spend/ledger";
import { PlanSchema, type Page, type Plan, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import * as replay from "../src/plugins/replay";
import * as knowledge from "../src/plugins/knowledge";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { KNOWLEDGE_OFF_WARNING, cannotTellWarning } from "../src/plugins/production/accounts";
import { replayProvider, useReplayFs, type ReplayFs } from "../src/plugins/replay/provider";
import { setEngineMode } from "../src/plugins/gen-kit/engine";
import { registerGenerationProvider, unregisterGenerationProvider } from "../src/plugins/gen-kit/registry";
import type { GenerationProvider, GenRequest } from "../src/plugins/gen-kit/provider";
import { getStorage } from "../src/storage/storage";

let seq = 0;
const PROJECT = "proj_accounts";

/** one recorded start frame of B-001, under every kit folder the test names */
const MEDIA = { schema: "media/1", media: [{ media_id: "m-f1", item: "B-001", part: "frame", take: 1, kind: "image", file: "frames/B-001/B-001_frame_t1.jpg", status: "on_disk", prompt: "A kettle on a stove.", aspect: "9:16", width: 768, height: 1376 }] };
const kitFs: ReplayFs = {
  readTextFile: async (p) => {
    if (p.endsWith("/media.json")) return JSON.stringify(MEDIA);
    throw new Error(`no file ${p}`);
  },
  readFile: async (p) => new TextEncoder().encode(`bytes of ${p}`),
  exists: async () => true,
};

function seedPlan(brand?: string): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_acc_${++seq}`,
    projectId: PROJECT,
    title: "Kettle ad",
    category: pb.category,
    ...(brand ? { brand } : {}),
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    provider: "replay",
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }], lines: [{ id: "H1-L01", section: "H1", text: "A kettle." }] },
    references: [{ id: "R1", name: "Kettle sheet", role: "product", handle: { src: "blob", key: "ref:kettle" } }],
    slots: [{ id: "B-001", section: "H1", kind: "broll", order: 1, words: "A kettle.", idea: "", why: "", product: false, seconds: 2.5, refs: [{ refId: "R1", role: "product" }], prompts: { frame: "A kettle on a stove." }, models: {} }],
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 } },
    createdAt: 1,
    updatedAt: 1,
  });
}

const disposers: (() => void)[] = [];
beforeEach(() => {
  setEngineMode("flow");
  ledger.persistTo(createMemoryLedgerPersistence());
});
afterEach(async () => {
  for (const d of disposers.splice(0).reverse()) d();
  setEngineMode("placeholder");
  await ledger.flush();
});

async function world(plans: Plan[], o: { takes?: Take[] } = {}) {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
  resetUi();
  resetSurfaces();
  const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
  for (const p of plans) await raw.put("plans", p);
  for (const t of o.takes ?? []) await raw.put("takes", t);
  await raw.close();

  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: PROJECT }) });
  registerSpendCommands(bus);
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
  host.register(knowledge.manifest, knowledge.activate, { trust: "core", origin: "bundled" });
  host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  host.register(replay.manifest, replay.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  disposers.push(() => void host.deactivate("replay"), () => void host.deactivate("production"), () => void host.deactivate("knowledge"));
  disposers.push(useReplayFs(kitFs));
  await settings.set("replay", "creditsPerImage", 1);

  const person = (name: string, params: unknown) => bus.dispatch(name, params, { source: "ui" });
  const agent = (name: string, params: unknown) => bus.dispatch(name, params, { source: "agent", agent: { session: "s1", role: null } });
  const takesOf = async (planId: string) => ok<{ takes: Page<Take> }>(await agent("plan.get", { planId, include: ["takes"] })).takes.items;
  /** the provider is signed in as the kit folder's name */
  const signInAs = (account: string) => settings.set("replay", "sourcePath", `/kits/${account}`);
  return { bus, host, person, agent, takesOf, signInAs };
}

const ok = <T = Record<string, unknown>>(r: CommandResult): T => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as { value: T }).value;
};
const refused = (r: CommandResult) => (r.ok ? { code: "OK", message: "" } : { code: r.error.code, message: r.error.message });
const frame = (planId: string) => ({ planId, part: "frame", slotIds: ["B-001"], count: 1 });

describe("brand accounts and the recovered request", () => {
  it("FR-PAY-06: a job on another brand's account is refused before anything is held", async () => {
    const beta = seedPlan("Brand Beta");
    const gamma = seedPlan("Brand Gamma"); // a brand that lists no account
    const alpha = seedPlan("Brand Alpha");
    const spareBeta = seedPlan("Brand Beta");
    const spareGamma = seedPlan("Brand Gamma");
    const unsure = seedPlan("Brand Beta");
    const off = seedPlan("Brand Beta");
    const w = await world([beta, gamma, alpha, spareBeta, spareGamma, unsure, off]);
    ok(await w.person("knowledge.setBrand", { name: "Brand Alpha", accounts: [{ providerId: "replay", account: "alpha-studio" }] }));
    ok(await w.person("knowledge.setBrand", { name: "Brand Beta", accounts: [{ providerId: "replay", account: "beta-studio" }] }));
    ok(await w.person("knowledge.setBrand", { name: "Brand Gamma" }));
    ok(await w.person("spend.approve", { amount: 50 }));

    // signed in to Brand Alpha's account: a Brand Beta job is refused — for an agent and for a person's click alike —
    // and so is a job for a brand that lists no account, since this account is Alpha's
    await w.signInAs("alpha-studio");
    const toAlpha = { code: "REJECTED", message: "This job is for Brand Beta, but the provider is signed in as alpha-studio, which belongs to Brand Alpha." };
    expect(refused(await w.agent("plan.generate", frame(beta.id)))).toEqual(toAlpha);
    expect(refused(await w.person("plan.generate", frame(beta.id)))).toEqual(toAlpha);
    expect(refused(await w.agent("plan.generate", frame(gamma.id)))).toEqual({ code: "REJECTED", message: "This job is for Brand Gamma, but the provider is signed in as alpha-studio, which belongs to Brand Alpha." });
    // an account no brand names, for a brand that lists its own accounts: refused too
    await w.signInAs("spare-studio");
    expect(refused(await w.agent("plan.generate", frame(spareBeta.id)))).toEqual({ code: "REJECTED", message: "This job is for Brand Beta, but the provider is signed in as spare-studio, which belongs to no brand." });
    // nothing was held, used or sent
    expect(ok(await w.person("spend.list", {}))).toMatchObject({ held: 0, used: 0 });
    expect((await ledger.lines()).filter((l) => l.kind === "hold" || l.kind === "intent")).toEqual([]);

    // the brand's own account passes, with no warning; so does an account no brand names, for a brand that lists none
    await w.signInAs("alpha-studio");
    expect(ok(await w.agent("plan.generate", frame(alpha.id))).warnings).toBeUndefined();
    await w.signInAs("spare-studio");
    expect(ok(await w.agent("plan.generate", frame(spareGamma.id))).warnings).toBeUndefined();
    // when the check cannot be made, the job passes with a warning in the answer
    const account = vi.spyOn(replayProvider, "account").mockReturnValue(null);
    disposers.push(() => account.mockRestore());
    expect(ok(await w.agent("plan.generate", frame(unsure.id))).warnings).toEqual([cannotTellWarning("Brand Beta")]);
    account.mockRestore();
    await w.host.deactivate("knowledge");
    expect(ok(await w.agent("plan.generate", frame(off.id))).warnings).toEqual([KNOWLEDGE_OFF_WARNING]);
    for (const p of [alpha, spareGamma, unsure, off]) await vi.waitFor(async () => expect(await w.takesOf(p.id)).toHaveLength(1), { timeout: 5000 });
  });

  it("FR-PAY-04: a request recovered after a restart becomes a take of its slot", async () => {
    const plan = seedPlan();
    const earlier: Take = { id: "take_earlier", planId: plan.id, slotId: "B-001", part: "frame", n: 1, kind: "image", status: "arrived", handle: { src: "blob", key: "bytes:earlier" }, settings: {}, refsUsed: ["R1"], source: "upload", createdAt: 2 };
    const w = await world([plan], { takes: [earlier] });

    // a remote provider that remembers its jobs across the app's restart, and can be asked about a request number
    const key = `plan:${plan.id}:B-001:frame:run_before_restart:2`;
    const caps = { aspects: ["9:16"], frames: { first: false, last: false }, refs: { image: true, video: false, max: 3 }, maxBatch: 4 };
    const remote: GenerationProvider = {
      id: "remote-test",
      label: "Remote test",
      models: [{ id: "m1", wireId: "wire-m1", kind: "image", label: "M1", tier: "standard", capabilities: caps, price: { unit: "credits", perItem: 10 } }],
      capabilities: () => caps,
      pollIntervalMs: 1,
      submit: async () => {
        throw new Error("nothing may be sent again");
      },
      poll: async () => ({ state: "done" }),
      download: async () => new Blob(["x"]),
      downloadAll: async () => ({ expected: 3, items: [{ blob: new Blob(["picture one"], { type: "image/png" }) }, { blob: new Blob(["picture two"], { type: "image/png" }) }], errors: ["The provider refused one picture."] }),
      lookup: async ({ requestKey }) => (requestKey === key ? { found: true as const, jobId: "job-77", status: { state: "running" as const } } : { found: false as const }),
    };
    registerGenerationProvider(remote, { neverActive: true });
    disposers.push(() => unregisterGenerationProvider("remote-test"));

    // what the ledger kept from before the restart: the request's intent, and no ending
    const request: GenRequest = { kind: "image", modelId: "m1", prompt: "A kettle on a stove.", aspect: "9:16", refs: [{ handle: { src: "blob", key: "ref:kettle" } }], count: 3, requestKey: key, extras: { replay: { item: "B-001", part: "frame" } } };
    await ledger.write({ kind: "intent", requestKey: key, providerId: "remote-test", projectId: PROJECT, planId: plan.id, amount: 30, unit: "credits", request, note: "3 pictures" });
    expect(ok<Page<{ requestKey: string; can: string }>>(await w.agent("spend.unfinished", {})).items.map((u) => [u.requestKey, u.can])).toEqual([[key, "lookup"]]);

    // a person asks the provider: the job it has is followed to its end, and the result is placed as takes
    expect(ok(await w.person("spend.resolve", { requestKey: key }))).toMatchObject({ asked: "lookup", outcome: "done", recorded: true, submits: 0, placed: true });
    const made = (await w.takesOf(plan.id)).filter((t) => t.requestKey === key).sort((a, b) => a.n - b.n);
    expect(made.map((t) => [t.slotId, t.part, t.n, t.status])).toEqual([
      ["B-001", "frame", 2, "arrived"],
      ["B-001", "frame", 3, "arrived"],
      ["B-001", "frame", 4, "failed"],
    ]);
    for (const t of made.slice(0, 2)) {
      expect(t).toMatchObject({ planId: plan.id, kind: "image", prompt: "A kettle on a stove.", model: "m1", refsUsed: ["R1"], runId: "run_before_restart", cost: { amount: 10, unit: "credits", simulated: false }, source: "provider", provider: { id: "remote-test" } });
      expect(t.handle).toEqual({ src: "blob", key: `take:${t.id}` });
      expect(await getStorage().getPoster(`take:${t.id}`)).toBeTruthy();
    }
    expect(made[2].settings.error).toBe("JOB_FAILED: The provider refused one picture.");

    // asked again: it already ended, nothing is placed twice
    expect(refused(await w.person("spend.resolve", { requestKey: key })).code).toBe("NOT_FOUND");
    expect((await w.takesOf(plan.id)).filter((t) => t.requestKey === key)).toHaveLength(3);
  });
});
