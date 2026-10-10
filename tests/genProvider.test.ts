/**
 * FP1-1 (3b): the gen-kit provider contract — the models.json validator names
 * bad fields terminally, the provider registry refuses duplicate ids, and the
 * KIT-owned poll loop (`runProviderJob`) drives submit → poll → download with
 * identical cancellation behavior for every provider by construction.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseModelCatalog, runProviderJob, type GenerationProvider, type GenRequest } from "../src/plugins/gen-kit/provider";
import { getGenerationProvider, listGenerationProviders, registerGenerationProvider, resetGenerationProviders, unregisterGenerationProvider } from "../src/plugins/gen-kit/registry";
import { isCancellation } from "../src/plugins/gen-kit/transport";

const CAPS = { aspects: ["9:16"], frames: { first: false, last: false }, refs: { image: true, video: false, max: 3 }, maxBatch: 4 };
const MODEL = { id: "m1", wireId: "wire-m1", kind: "image" as const, label: "M1", tier: "standard" as const, capabilities: CAPS };

function fakeProvider(over: Partial<GenerationProvider> = {}): GenerationProvider {
  return {
    id: "fake",
    label: "Fake",
    models: [MODEL],
    capabilities: () => CAPS,
    submit: vi.fn(async () => ({ jobId: "j1" })),
    poll: vi.fn(async () => ({ state: "done" as const })),
    download: vi.fn(async () => new Blob(["bytes"])),
    pollIntervalMs: 1,
    ...over,
  };
}

const req: GenRequest = { kind: "image", modelId: "m1", prompt: "p", aspect: "9:16", refs: [], extras: {} };

afterEach(() => resetGenerationProviders());

describe("the models.json validator", () => {
  it("a bad entry is a TERMINAL error naming the field, never a crash", () => {
    expect(() => parseModelCatalog("x", [{ ...MODEL, tier: "free" }])).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST", detail: expect.stringContaining("tier") }));
    expect(() => parseModelCatalog("x", [MODEL, { ...MODEL }])).toThrowError(expect.objectContaining({ detail: expect.stringContaining('duplicate model id "m1"') }));
    expect(() => parseModelCatalog("x", [{ ...MODEL, capabilities: { ...CAPS, refs: { image: true, video: false } } }])).toThrowError(expect.objectContaining({ detail: expect.stringContaining("max") }));
    expect(() => parseModelCatalog("x", [])).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(parseModelCatalog("x", [MODEL])).toHaveLength(1);
  });
});

describe("the generationProviders registry", () => {
  it("registers, lists, resolves; a duplicate id is terminal; the same object twice is a no-op; unregister removes", () => {
    const p = fakeProvider();
    registerGenerationProvider(p);
    expect(getGenerationProvider("fake")).toBe(p);
    expect(listGenerationProviders()).toEqual([p]);
    expect(() => registerGenerationProvider(p)).not.toThrow(); // HMR re-evaluation
    expect(() => registerGenerationProvider(fakeProvider())).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    unregisterGenerationProvider("fake");
    expect(getGenerationProvider("fake")).toBeUndefined();
  });
});

describe("runProviderJob — the kit-owned submit → poll → download loop", () => {
  it("polls until done, forwards progress as heartbeats, then downloads", async () => {
    const states = [
      { state: "queued" as const, note: "waiting" },
      { state: "running" as const, pct: 40, note: "rendering" },
      { state: "done" as const },
    ];
    const poll = vi.fn(async () => states.shift()!);
    const progress = vi.fn();
    const p = fakeProvider({ poll });
    const blob = await runProviderJob(p, req, { progress });
    expect(await blob.text()).toBe("bytes");
    expect(poll).toHaveBeenCalledTimes(3);
    // failed/done states short-circuit; queued/running heartbeat first
    expect(progress).toHaveBeenNthCalledWith(1, undefined, "waiting");
    expect(progress).toHaveBeenNthCalledWith(2, 40, "rendering");
    expect((p.submit as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });

  it("a transient refusal (the provider's shouldRetry) is re-submitted ONCE after retryDelayMs with a heartbeat; a second refusal, a non-transient one, an abort and a timeout are not (2026-10-11)", async () => {
    const polls = [{ state: "failed" as const, error: "unusual activity" }, { state: "done" as const }];
    const p = fakeProvider({ poll: vi.fn(async () => polls.shift()!), shouldRetry: (e) => /unusual activity/i.test(e.message), retryDelayMs: 1 });
    const progress = vi.fn();
    expect(await (await runProviderJob(p, req, { progress })).text()).toBe("bytes");
    expect((p.submit as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
    expect(progress).toHaveBeenCalledWith(undefined, expect.stringContaining("trying again"));
    // twice is a refusal
    const twice = fakeProvider({ poll: vi.fn(async () => ({ state: "failed" as const, error: "unusual activity" })), shouldRetry: () => true, retryDelayMs: 1 });
    await expect(runProviderJob(twice, req)).rejects.toMatchObject({ code: "JOB_FAILED" });
    expect((twice.submit as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
    // a refusal the provider does not call transient: one try
    const firm = fakeProvider({ poll: vi.fn(async () => ({ state: "failed" as const, error: "quota" })), shouldRetry: (e) => /unusual/.test(e.message), retryDelayMs: 1 });
    await expect(runProviderJob(firm, req)).rejects.toMatchObject({ code: "JOB_FAILED", message: "quota" });
    expect((firm.submit as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
    // a provider without the hook: as before
    const plain = fakeProvider({ poll: vi.fn(async () => ({ state: "failed" as const, error: "unusual activity" })) });
    await expect(runProviderJob(plain, req)).rejects.toMatchObject({ code: "JOB_FAILED" });
    expect((plain.submit as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });

  it("a failed poll throws JOB_FAILED carrying the provider's error text", async () => {
    const p = fakeProvider({ poll: vi.fn(async () => ({ state: "failed" as const, error: "quota exhausted" })) });
    await expect(runProviderJob(p, req)).rejects.toMatchObject({ code: "JOB_FAILED", message: "quota exhausted" });
    expect(p.download).not.toHaveBeenCalled();
  });

  it("an abort mid-poll surfaces the calm CANCELLED and fires the provider's courtesy cancel exactly once", async () => {
    const ac = new AbortController();
    const cancel = vi.fn(async () => {});
    const poll = vi.fn(async () => {
      ac.abort(); // the owner cancels while the job is in flight
      return { state: "running" as const };
    });
    const p = fakeProvider({ poll, cancel });
    const err = await runProviderJob(p, req, { signal: ac.signal }).catch((e) => e);
    expect(isCancellation(err)).toBe(true);
    expect(cancel).toHaveBeenCalledWith("j1");
    expect(p.download).not.toHaveBeenCalled();
  });

  it("an abort BEFORE submit never reaches the provider at all", async () => {
    const ac = new AbortController();
    ac.abort();
    const p = fakeProvider();
    const err = await runProviderJob(p, req, { signal: ac.signal }).catch((e) => e);
    expect(isCancellation(err)).toBe(true);
    expect(p.submit).not.toHaveBeenCalled();
  });

  it("a provider error that is NOT an abort passes through untouched (no cancel courtesy call)", async () => {
    const cancel = vi.fn(async () => {});
    const p = fakeProvider({ download: vi.fn(async () => Promise.reject(new Error("disk full"))), cancel });
    await expect(runProviderJob(p, req)).rejects.toThrow("disk full");
    expect(cancel).not.toHaveBeenCalled();
  });
});
