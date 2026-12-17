/**
 * The ledger, request numbers and two price units (increment 2, task 2 — FR-PAY-04, FR-PAY-05):
 *   • a paid request's number (its requestKey) is written in the ledger BEFORE the provider is called, and a ledger
 *     that cannot be written refuses the send;
 *   • after a restart, an unfinished request is resolved by ASKING the provider — a provider that answers the same job
 *     for the same number gets the same request once more, a provider with a lookup gets no submit at all — and
 *     nothing is settled or recorded twice;
 *   • the ledger only grows: approve, hold, settle, release and revoke are lines, never edits;
 *   • the balance is compared with the ledger only for an account this app alone spends from;
 *   • a quote names its unit, and a usd quote draws only on usd approvals.
 * Every provider here is a fake: nothing reaches a real service.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { deleteDB, openDB } from "idb";
import { z } from "zod";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerSpendCommands } from "../src/commands/defs/spend";
import type { CommandResult, CommandSpec, PriceQuote } from "../src/kernel/protocol/commands";
import { closeKernelDb, KERNEL_DB_NAME, KERNEL_STORES, openKernelDb } from "../src/kernel/services/kernelDb";
import { settingsService } from "../src/kernel/services/settings";
import { createIdbLedgerPersistence, createLedger, createMemoryLedgerPersistence, ledger, SOLE_ACCOUNTS_SETTING, type Ledger, type LedgerLine } from "../src/kernel/spend/ledger";
import { createSpendBook, spendQuestion } from "../src/kernel/spend/spendBook";
import { quoteFor } from "../src/plugins/gen-kit/catalog";
import { GenApiError } from "../src/plugins/gen-kit/transport";
import { parseModelCatalog, registerRequestResume, runProviderBatch, type GenerationProvider, type GenPollStatus, type GenRequest } from "../src/plugins/gen-kit/provider";
import { registerGenerationProvider, resetGenerationProviders } from "../src/plugins/gen-kit/registry";

const CAPS = { aspects: ["9:16"], frames: { first: false, last: false }, refs: { image: true, video: false, max: 3 }, maxBatch: 4 };
const MODEL = { id: "m1", wireId: "wire-m1", kind: "image" as const, label: "M1", tier: "standard" as const, capabilities: CAPS, price: { unit: "credits" as const, perItem: 10 } };

const request = (requestKey: string, count = 2): GenRequest => ({ kind: "image", modelId: "m1", prompt: "a red cup on a table", aspect: "9:16", refs: [{ handle: { src: "blob", key: "ref:1" } }], count, requestKey, extras: {} });

/**
 * A provider with a memory of its own (its "server": request number → job), which outlives the app's restart.
 * `hang` makes its polls never answer (the app waits, then gives up without knowing how the job ended).
 */
function remoteProvider(id: string, o: { dedupes?: boolean; lookup?: boolean; balance?: () => number } = {}) {
  const server = new Map<string, string>();
  const submits: GenRequest[] = [];
  let n = 0;
  let hang = false;
  const p: GenerationProvider = {
    id,
    label: id,
    models: [MODEL],
    capabilities: () => CAPS,
    pollIntervalMs: 1,
    pollTimeoutMs: 40,
    ...(o.dedupes ? { dedupesRequestKey: true } : {}),
    async submit(req) {
      submits.push(req);
      const known = req.requestKey ? server.get(req.requestKey) : undefined;
      if (known) return { jobId: known }; // the same number answers the same job: never a second charge
      const jobId = `${id}-job-${++n}`;
      if (req.requestKey) server.set(req.requestKey, jobId);
      return { jobId };
    },
    poll: (): Promise<GenPollStatus> => (hang ? new Promise<GenPollStatus>(() => undefined) : Promise.resolve({ state: "done" })),
    download: async () => new Blob(["x"]),
    downloadAll: async (jobId) => ({ expected: 1, items: [{ blob: new Blob([jobId]) }], errors: [] }),
    ...(o.lookup
      ? {
          lookup: async ({ requestKey }: { requestKey: string }) => {
            const jobId = server.get(requestKey);
            return jobId ? { found: true as const, jobId, status: { state: "running" as const } } : { found: false as const };
          },
        }
      : {}),
    ...(o.balance ? { balance: async () => ({ amount: o.balance!(), unit: "credits" as const }), account: () => "the studio's account" } : {}),
  };
  return { p, submits, server, hang: (v: boolean) => void (hang = v) };
}

function makeBus(book?: Ledger) {
  const bus = createCommandBus({ availability: () => ({ canvasOpen: true, projectOpen: true }), context: () => ({ projectId: "p1" }) }, book ? { spend: createSpendBook({ ledger: book }) } : {});
  registerSpendCommands(bus);
  const ok = async <T = Record<string, unknown>>(p: Promise<CommandResult>): Promise<T> => {
    const r = await p;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return (r as { value: T }).value;
  };
  return { bus, ok };
}

/** a paid test command priced `q`; `fail` makes its handler throw */
function paid(name: string, q: PriceQuote, fail = false): [CommandSpec<unknown, unknown>, () => unknown] {
  const spec: CommandSpec<unknown, unknown> = { name, title: name, description: "A paid test command: it costs what its price says.", params: z.object({}), undo: "none", agentVisible: true, risk: "spend", price: () => q };
  return [
    spec,
    () => {
      if (fail) throw new Error("the provider refused");
      return { ok: true };
    },
  ];
}

const kinds = (lines: readonly LedgerLine[]) => lines.map((l) => l.kind);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(async () => {
  resetGenerationProviders();
  ledger.persistTo(createMemoryLedgerPersistence());
  await ledger.flush();
  await closeKernelDb();
});

describe("request numbers (FR-PAY-04)", () => {
  it("FR-PAY-04: the request number is written before the request leaves", async () => {
    ledger.persistTo(createMemoryLedgerPersistence());
    const remote = remoteProvider("fake-provider");
    registerGenerationProvider(remote.p, { neverActive: true });
    const atSubmit: LedgerLine[][] = [];
    const watched: GenerationProvider = { ...remote.p, submit: async (req, s) => (atSubmit.push(await ledger.lines()), remote.p.submit(req, s)) };

    const batch = await runProviderBatch(watched, request("plan:pl1:s1:frame:run1:1"), { ctx: { projectId: "p1" }, planId: "pl1" });
    expect(batch.items).toHaveLength(1);
    // when submit was called, the intent was already stored: the number, the provider, the quote's share, the project,
    // the plan and the whole request (references as handles)
    expect(atSubmit).toHaveLength(1);
    expect(kinds(atSubmit[0])).toEqual(["intent"]);
    expect(atSubmit[0][0]).toMatchObject({
      kind: "intent",
      requestKey: "plan:pl1:s1:frame:run1:1",
      providerId: "fake-provider",
      projectId: "p1",
      planId: "pl1",
      amount: 20, // 2 pictures × 10 credits
      unit: "credits",
      request: { modelId: "m1", prompt: "a red cup on a table", count: 2, refs: [{ handle: { src: "blob", key: "ref:1" } }] },
    });
    const lines = await ledger.lines();
    expect(kinds(lines)).toEqual(["intent", "sent", "outcome"]);
    expect(lines[1]).toMatchObject({ jobId: "fake-provider-job-1" });
    expect(lines[2]).toMatchObject({ outcome: "done", jobId: "fake-provider-job-1" });
    expect(await ledger.unfinishedRequests()).toEqual([]);

    // a ledger that cannot be written refuses the send: nothing leaves
    ledger.persistTo({ add: async () => Promise.reject(new Error("the disk is full")), all: async () => [] });
    await expect(runProviderBatch(watched, request("plan:pl1:s2:frame:run1:1"), { ctx: { projectId: "p1" } })).rejects.toMatchObject({
      code: "NOT_AVAILABLE",
      message: "The ledger could not be written; nothing was sent.",
    });
    expect(remote.submits).toHaveLength(1);
  });

  it("FR-PAY-04: after a restart the app asks the provider and never pays twice", async () => {
    await closeKernelDb();
    await deleteDB(KERNEL_DB_NAME);
    // session 1: two paid requests leave, then the app stops waiting without knowing how they ended
    ledger.persistTo(createIdbLedgerPersistence());
    const dedupe = remoteProvider("fake-dedupe", { dedupes: true });
    const look = remoteProvider("fake-lookup", { lookup: true });
    registerGenerationProvider(dedupe.p, { neverActive: true });
    registerGenerationProvider(look.p, { neverActive: true });
    dedupe.hang(true);
    look.hang(true);
    const keyA = "plan:pl1:s1:frame:run1:1";
    const keyB = "plan:pl1:s2:frame:run1:1";
    const runA = runProviderBatch(dedupe.p, request(keyA), { ctx: { projectId: "p1" }, planId: "pl1" });
    const runB = runProviderBatch(look.p, request(keyB), { ctx: { projectId: "p1" }, planId: "pl1" });
    // while this session still runs them they are not "unfinished": their runs record their own endings
    while (dedupe.submits.length + look.submits.length < 2) await sleep(1);
    const during = makeBus();
    expect((await during.ok<{ total: number }>(during.bus.dispatch("spend.unfinished", {}, { source: "agent" }))).total).toBe(0);
    await expect(runA).rejects.toMatchObject({ code: "TIMEOUT" });
    await expect(runB).rejects.toMatchObject({ code: "TIMEOUT" });
    expect([dedupe.submits.length, look.submits.length]).toEqual([1, 1]);
    await ledger.flush();
    await closeKernelDb(); // the app closes

    // session 2: the ledger read back from disk, a fresh bus (the session's approvals are gone), the providers still have the jobs
    ledger.persistTo(createIdbLedgerPersistence());
    dedupe.hang(false);
    look.hang(false);
    const placed: string[] = [];
    const off = registerRequestResume("plan:", async (intent, batch) => void placed.push(`${intent.requestKey} → ${batch.items.length}`));
    const { bus, ok } = makeBus();
    const unfinished = await ok<{ items: { requestKey: string; can: string; amount?: number }[]; total: number }>(bus.dispatch("spend.unfinished", {}, { source: "agent" }));
    expect(unfinished.items.map((i) => [i.requestKey, i.can, i.amount])).toEqual([
      [keyA, "resend", 20],
      [keyB, "lookup", 20],
    ]);
    const settlesBefore = (await ledger.lines()).filter((l) => l.kind === "settle" || l.kind === "hold").length;

    // only a person asks
    const agent = await bus.dispatch("spend.resolve", { requestKey: keyA }, { source: "agent" });
    expect(!agent.ok && agent.error.code).toBe("REJECTED");
    expect(dedupe.submits).toHaveLength(1);

    // the provider that answers the same job for the same number: exactly ONE more submit, with the SAME key
    const a = await ok(bus.dispatch("spend.resolve", { requestKey: keyA }, { source: "ui" }));
    expect(a).toMatchObject({ asked: "resend", outcome: "done", recorded: true, submits: 1, placed: true });
    expect(dedupe.submits).toHaveLength(2);
    expect(dedupe.submits[1].requestKey).toBe(keyA);
    expect(dedupe.server.size).toBe(1); // the provider made one job, not two

    // the provider that can be asked: ZERO submits, the job it has is followed to its end
    const b = await ok(bus.dispatch("spend.resolve", { requestKey: keyB }, { source: "ui" }));
    expect(b).toMatchObject({ asked: "lookup", outcome: "done", recorded: true, submits: 0, placed: true });
    expect(look.submits).toHaveLength(1);
    expect(placed).toEqual([`${keyA} → 1`, `${keyB} → 1`]);

    // asking again sends nothing and records nothing
    const again = await bus.dispatch("spend.resolve", { requestKey: keyA }, { source: "ui" });
    expect(!again.ok && again.error).toMatchObject({ code: "NOT_FOUND", message: "That request already ended (done)." });
    expect(dedupe.submits).toHaveLength(2);
    const lines = await ledger.lines();
    expect(lines.filter((l) => l.kind === "outcome" && l.requestKey === keyA)).toHaveLength(1);
    expect(lines.filter((l) => l.kind === "outcome" && l.requestKey === keyB)).toHaveLength(1);
    expect(lines.filter((l) => l.kind === "settle" || l.kind === "hold")).toHaveLength(settlesBefore); // nothing settled twice
    expect((await ok<{ total: number }>(bus.dispatch("spend.unfinished", {}, { source: "agent" }))).total).toBe(0);
    off();
  });

  it("FR-PAY-04: an answer the app cannot read leaves the request unfinished, a refusal closes it, and a person closes what cannot be asked", async () => {
    ledger.persistTo(createMemoryLedgerPersistence());
    const blind = remoteProvider("fake-blind");
    registerGenerationProvider(blind.p, { neverActive: true });
    const { bus, ok } = makeBus();
    // the POST left and the answer was not readable: the provider may have made a job — no outcome
    const garbled: GenerationProvider = { ...blind.p, submit: async (req, s) => (await blind.p.submit(req, s), Promise.reject(new GenApiError("non-JSON", { code: "BAD_RESPONSE" }))) };
    await expect(runProviderBatch(garbled, request("k-garbled"), { ctx: { projectId: "p1" } })).rejects.toMatchObject({ code: "BAD_RESPONSE" });
    // an error that is not the provider's own, thrown by its submit: no outcome either
    const broken: GenerationProvider = { ...blind.p, submit: async () => Promise.reject(new Error("the socket closed")) };
    await expect(runProviderBatch(broken, request("k-broken"), { ctx: { projectId: "p1" } })).rejects.toThrow("the socket closed");
    // sure endings before a job id: a 4xx refusal, the provider's own refusal, a provider that is not configured
    const refused: GenerationProvider = { ...blind.p, submit: async () => Promise.reject(new GenApiError("bad request", { code: "HTTP", status: 400 })) };
    await expect(runProviderBatch(refused, request("k-400"), { ctx: { projectId: "p1" } })).rejects.toMatchObject({ code: "HTTP" });
    const notSet: GenerationProvider = { ...blind.p, submit: async () => Promise.reject(new GenApiError("no base URL", { code: "NOT_CONFIGURED" })) };
    await expect(runProviderBatch(notSet, request("k-unset"), { ctx: { projectId: "p1" } })).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    // a 5xx may have made a job: unsure
    const crashed: GenerationProvider = { ...blind.p, submit: async () => Promise.reject(new GenApiError("server error", { code: "HTTP", status: 502 })) };
    await expect(runProviderBatch(crashed, request("k-502"), { ctx: { projectId: "p1" } })).rejects.toMatchObject({ code: "HTTP" });

    const lines = await ledger.lines();
    const outcomes = Object.fromEntries(lines.filter((l) => l.kind === "outcome").map((l) => [l.requestKey, l.outcome]));
    expect(outcomes).toEqual({ "k-400": "failed", "k-unset": "failed" });
    type Row = { requestKey: string; can: string; canSay: string };
    const rows = await ok<{ items: Row[] }>(bus.dispatch("spend.unfinished", {}, { source: "agent" }));
    expect(rows.items.map((r) => [r.requestKey, r.can])).toEqual([
      ["k-garbled", "cannotTell"],
      ["k-broken", "cannotTell"],
      ["k-502", "cannotTell"],
    ]);
    expect(rows.items[0].canSay).toContain("cannot ask this provider");

    // the provider cannot be asked and must not be sent the request again: the person closes it — unknown, nothing sent
    const submitsBefore = blind.submits.length;
    const closed = await ok(bus.dispatch("spend.resolve", { requestKey: "k-garbled" }, { source: "ui" }));
    expect(closed).toMatchObject({ asked: "nothing", outcome: "unknown", recorded: true, submits: 0, placed: false });
    expect(blind.submits).toHaveLength(submitsBefore);
    expect((await ok<{ items: Row[] }>(bus.dispatch("spend.unfinished", {}, { source: "agent" }))).items.map((r) => r.requestKey)).toEqual(["k-broken", "k-502"]);
  });
});

describe("the ledger (FR-PAY-05)", () => {
  it("FR-PAY-05: broll-kernel v6 adds the ledger store and keeps every existing record", async () => {
    await closeKernelDb();
    await deleteDB(KERNEL_DB_NAME);
    const v5 = await openDB(KERNEL_DB_NAME, 5, {
      upgrade(db) {
        for (const s of ["probeCache", "settings", "secrets", "plugins", "recipes", "runHistory", "actionHistory", "runKeys"]) db.createObjectStore(s);
      },
    });
    await v5.put("runHistory", { runId: "r1", label: "kept" }, "0000000000000001:r1");
    await v5.put("settings", "forest", "kernel.theme");
    v5.close();
    const db = await openKernelDb();
    expect(db.version).toBe(6);
    expect(await db.get("runHistory", "0000000000000001:r1")).toEqual({ runId: "r1", label: "kept" });
    expect(await db.get("settings", "kernel.theme")).toBe("forest");
    const tx = db.transaction(KERNEL_STORES.ledger);
    expect(tx.store.keyPath).toBe("seq");
    expect(tx.store.autoIncrement).toBe(true);
    await tx.done;
    const p = createIdbLedgerPersistence();
    expect(await p.add({ at: 1, kind: "approve", projectId: "p1", amount: 5, unit: "credits" })).toBe(1);
    expect(await p.add({ at: 2, kind: "revoke", projectId: "p1" })).toBe(2);
    expect((await p.all()).map((l) => [l.seq, l.kind])).toEqual([
      [1, "approve"],
      [2, "revoke"],
    ]);
  });

  it("FR-PAY-05: the ledger only grows: hold, settle and release are lines, never edits", async () => {
    const book = createLedger();
    const { bus, ok } = makeBus(book);
    bus.registerCommand(...paid("test.buy", { amount: 30, unit: "credits", items: "1 test clip" }));
    bus.registerCommand(...paid("test.fail", { amount: 30, unit: "credits", items: "1 test clip that fails" }, true));
    await ok(bus.dispatch("spend.approve", { amount: 100, note: "today's b-rolls" }, { source: "ui" }));
    await ok(bus.dispatch("test.buy", {}, { source: "agent" }));
    const r = await bus.dispatch("test.fail", {}, { source: "agent" });
    expect(r.ok).toBe(false);
    await book.flush();
    const first = await book.lines();
    expect(kinds(first)).toEqual(["approve", "hold", "settle", "hold", "release"]);
    expect(first[0]).toMatchObject({ projectId: "p1", amount: 100, unit: "credits", note: "today's b-rolls" });
    expect(first[1]).toMatchObject({ amount: 30, unit: "credits", approvalId: first[0].approvalId, note: expect.stringContaining("1 test clip") });
    expect(first[2]).toMatchObject({ kind: "settle", holdId: first[1].holdId, amount: 30 });
    expect(first[4]).toMatchObject({ kind: "release", holdId: first[3].holdId, amount: 30 });
    expect(first.map((l) => l.seq)).toEqual([1, 2, 3, 4, 5]);

    // more moves ADD lines; the earlier ones read back exactly as they were written
    const list = await ok<{ approvals: { id: string }[] }>(bus.dispatch("spend.list", {}, { source: "agent" }));
    await ok(bus.dispatch("spend.revoke", { approvalId: list.approvals[0].id }, { source: "ui" }));
    await book.flush();
    const after = await book.lines();
    expect(kinds(after)).toEqual(["approve", "hold", "settle", "hold", "release", "revoke"]);
    expect(after.slice(0, first.length)).toEqual(first);
    expect(after[5]).toMatchObject({ approvalId: list.approvals[0].id, note: "used 30, held 0 when revoked" });

    // spend.ledger reads it newest first, as a page
    const page = await ok<{ items: LedgerLine[]; total: number; returned: number; next: unknown }>(bus.dispatch("spend.ledger", { limit: 2 }, { source: "agent" }));
    expect(page).toMatchObject({ total: 6, returned: 2, next: { offset: 2, limit: 2 } });
    expect(kinds(page.items)).toEqual(["revoke", "release"]);
  });

  it("FR-PAY-05: an agent reads only the open project's ledger lines; every project's is a person's read", async () => {
    const book = createLedger();
    let open: string | null = "p1";
    const bus = createCommandBus({ availability: () => ({ canvasOpen: true, projectOpen: open !== null }), context: () => (open ? { projectId: open } : {}) }, { spend: createSpendBook({ ledger: book }) });
    registerSpendCommands(bus);
    await book.append({ at: 1, kind: "intent", projectId: "p1", requestKey: "a1", providerId: "x", request: { prompt: "project one's prompt" } });
    await book.append({ at: 2, kind: "intent", projectId: "p2", planId: "pl2", requestKey: "b1", providerId: "x", request: { prompt: "project two's secret plan" } });
    type Page = { items: LedgerLine[]; total: number };
    const read = async (params: Record<string, unknown>, source: "agent" | "ui") => {
      const r = await bus.dispatch("spend.ledger", params, { source });
      return r.ok ? (r.value as Page) : r.error;
    };
    expect(((await read({}, "agent")) as Page).items.map((l) => l.requestKey)).toEqual(["a1"]);
    expect(((await read({ planId: "pl2" }, "agent")) as Page).total).toBe(0);
    expect(await read({ allProjects: true }, "agent")).toMatchObject({ code: "REJECTED" });
    open = null; // no project open: an agent gets an empty page, never every project
    expect(((await read({}, "agent")) as Page).total).toBe(0);
    // a person sees every project's lines when none is open, or with allProjects
    expect(((await read({}, "ui")) as Page).items.map((l) => l.requestKey)).toEqual(["b1", "a1"]);
    open = "p1";
    expect(((await read({}, "ui")) as Page).items.map((l) => l.requestKey)).toEqual(["a1"]);
    expect(((await read({ allProjects: true }, "ui")) as Page).total).toBe(2);
  });

  it("FR-PAY-05: reconcile says cannot compare unless the account is this app's alone", async () => {
    settingsService.registerSettings("kernel", "B-Roll Canvas", [SOLE_ACCOUNTS_SETTING]);
    let left = 100;
    const counted = remoteProvider("fake-balance", { balance: () => left });
    const blind = remoteProvider("fake-blind");
    registerGenerationProvider(counted.p, { neverActive: true });
    registerGenerationProvider(blind.p, { neverActive: true });
    const book = createLedger();
    const { bus, ok } = makeBus(book);
    type Rec = { status: string; why?: string; account: string | null; paid?: number; difference?: number; balance?: { amount: number } };
    const reconcile = (providerId: string) => ok<Rec>(bus.dispatch("spend.reconcile", { providerId }, { source: "agent" }));

    // not marked as this app's alone: whatever the balance says, it is not compared
    expect(await reconcile("fake-balance")).toMatchObject({ status: "cannotCompare", account: "the studio's account", why: expect.stringContaining("alone") });
    await settingsService.set("kernel", "soleAccounts", "fake-balance, fake-blind");
    // marked, but the provider cannot tell its balance
    expect(await reconcile("fake-blind")).toMatchObject({ status: "cannotCompare", why: "this provider cannot tell its balance." });

    // marked and able to tell: the first reading is the starting point, the next ones are compared with the ledger
    expect(await reconcile("fake-balance")).toMatchObject({ status: "first", balance: { amount: 100 } });
    await sleep(3); // the lines fall strictly between two readings
    const at = Date.now();
    await book.append({ at, kind: "intent", projectId: "p1", requestKey: "k1", providerId: "fake-balance", amount: 30, unit: "credits" });
    await book.append({ at, kind: "outcome", projectId: "p1", requestKey: "k1", providerId: "fake-balance", outcome: "done" });
    left = 70;
    await sleep(3);
    expect(await reconcile("fake-balance")).toMatchObject({ status: "matches", paid: 30, difference: 0 });
    left = 60; // 10 spent that the ledger does not know of
    expect(await reconcile("fake-balance")).toMatchObject({ status: "differs", paid: 0, difference: -10 });
  });
});

describe("two price units", () => {
  it("spend: a usd quote draws only on usd approvals", async () => {
    const book = createLedger();
    const { bus, ok } = makeBus(book);
    bus.registerCommand(...paid("test.buyUsd", { amount: 0.3, unit: "usd", items: "1 test clip" }));
    bus.registerCommand(...paid("test.buy", { amount: 30, unit: "credits", items: "1 test clip" }));
    type Totals = { unit: string; approved: number; used: number; remaining: number; approvals: { unit: string }[] };
    const totals = (unit?: "credits" | "usd") => ok<Totals>(bus.dispatch("spend.list", unit ? { unit } : {}, { source: "agent" }));

    // credits never pay for dollars
    await ok(bus.dispatch("spend.approve", { amount: 100 }, { source: "ui" }));
    const refused = await bus.dispatch("test.buyUsd", {}, { source: "agent" });
    expect(!refused.ok && refused.error).toMatchObject({ code: "NEEDS_APPROVAL", message: "This costs 0.30 USD (1 test clip). A person must approve an amount first." });

    // a usd approval pays for it, and only for it
    await ok(bus.dispatch("spend.approve", { amount: 1, unit: "usd" }, { source: "ui" }));
    await ok(bus.dispatch("test.buyUsd", {}, { source: "agent" }));
    await ok(bus.dispatch("test.buy", {}, { source: "agent" }));
    expect(await totals("usd")).toMatchObject({ unit: "usd", approved: 1, used: 0.3, remaining: 0.7 });
    expect(await totals()).toMatchObject({ unit: "credits", approved: 100, used: 30, remaining: 70 });
    expect((await totals()).approvals.map((a) => a.unit)).toEqual(["credits", "usd"]);
    await book.flush();
    expect((await book.lines()).filter((l) => l.kind === "settle").map((l) => [l.amount, l.unit])).toEqual([
      [0.3, "usd"],
      [30, "credits"],
    ]);

    // the popup names the unit; a catalog prices in its model's unit
    expect(spendQuestion({ amount: 0.3, unit: "usd", items: "1 test clip" })).toBe("1 test clip. 0.30 USD?");
    const models = parseModelCatalog("fake-usd", [{ ...MODEL, price: { unit: "usd", perSecond: 0.05 }, kind: "video", capabilities: { ...CAPS, durations: [4, 8] } }]);
    registerGenerationProvider({ ...remoteProvider("fake-usd").p, models }, { neverActive: true });
    expect(quoteFor("fake-usd", "m1", { count: 2, seconds: 4, kind: "video" })).toMatchObject({ amount: 0.4, unit: "usd" });
  });
});
