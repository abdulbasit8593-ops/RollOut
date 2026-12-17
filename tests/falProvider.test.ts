/**
 * FR-GEN-08: a second generation provider (fal, official queue API) added as a plugin with no change to the core.
 * The fake fetch plays fal's queue: submit → IN_QUEUE → COMPLETED → result → bytes. Nothing reaches the network.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activate, manifest } from "../src/plugins/fal-provider";
import { useFalFetch } from "../src/plugins/fal-provider/http";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { getGenerationProvider, listGenerationProviders } from "../src/plugins/gen-kit/registry";
import { quoteFor } from "../src/plugins/gen-kit/catalog";
import { runProviderBatch, type GenRequest } from "../src/plugins/gen-kit/provider";
import { GenApiError } from "../src/plugins/gen-kit/transport";
import { ledger } from "../src/kernel/spend/ledger";

const KEY = "fal-test-key-123456";
const QUEUE = "https://queue.fal.run";
const MODEL = "openai/gpt-image-2.6/flare/edit";
const WAN = "alibaba/wan-3.0/image-to-video";
const REF = { handle: { src: "ephemeral", url: "https://ref.test/a.png" } } as const;
const ROOT = "openai/gpt-image-2.6"; // fal's status / result / cancel root: the first two segments

interface Call {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

/** a fake fal: statuses are consumed in order, the rest is fixed */
function fakeFal(o: { statuses?: string[]; submitStatus?: number } = {}) {
  const calls: Call[] = [];
  const statuses = [...(o.statuses ?? ["IN_QUEUE", "COMPLETED"])];
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const f = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method: init.method ?? "GET", url: input, auth: headers.Authorization ?? null, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    if (input === "https://ref.test/a.png") return new Response(new Uint8Array([9, 9]), { headers: { "content-type": "image/png" } });
    if (input === `${QUEUE}/${WAN}`) return json({ request_id: "req-1", status_url: `${QUEUE}/${ROOT}/requests/req-1/status`, response_url: `${QUEUE}/${ROOT}/requests/req-1`, cancel_url: `${QUEUE}/${ROOT}/requests/req-1/cancel` });
    if (input === `${QUEUE}/${MODEL}`) {
      if (o.submitStatus) return json({ detail: "Invalid key" }, o.submitStatus);
      return json({ request_id: "req-1", status_url: `${QUEUE}/${ROOT}/requests/req-1/status`, response_url: `${QUEUE}/${ROOT}/requests/req-1`, cancel_url: `${QUEUE}/${ROOT}/requests/req-1/cancel` });
    }
    if (input.endsWith("/requests/req-1/status")) return json({ status: statuses.length > 1 ? statuses.shift() : statuses[0], queue_position: 0 });
    if (input.endsWith("/requests/req-1/cancel")) return json({ status: "CANCELLATION_REQUESTED" });
    if (input.endsWith("/requests/req-1")) return json({ images: [{ url: "https://v3.fal.media/files/a.png", width: 1088, height: 1920 }] });
    if (input === "https://v3.fal.media/files/a.png") return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-type": "image/png" } });
    return json({ detail: "not found" }, 404);
  };
  return { f, calls };
}

const request = (extra: Partial<GenRequest> = {}): GenRequest => ({ kind: "image", modelId: "gpt-image-edit", prompt: "a red cup on a table", aspect: "9:16", refs: [REF], count: 1, extras: {}, ...extra });

async function armed(opts: { key?: string | null } = {}) {
  const hub = createEventHub();
  const settings = createSettingsService();
  const host = createPluginHost({
    bus: createCommandBus(), hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings,
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  host.register(manifest, activate);
  await host.activateAll();
  await settings.set("fal-provider", "enabled", true);
  if (opts.key !== null) await settings.set("fal-provider", "apiKey", opts.key ?? KEY);
  return { host, settings };
}

let disposeFetch = (): void => {};
beforeEach(() => {
  disposeFetch = () => {};
});
afterEach(() => disposeFetch());

describe("fal provider", () => {
  it("is off until switched on, then reached only by name; the key is a secret setting", async () => {
    const { host, settings } = await armed({ key: null });
    expect(manifest.contributes.settings?.find((s) => s.key === "apiKey")?.type).toBe("secret");
    expect(manifest.contributes.settings?.find((s) => s.key === "enabled")?.default).toBe(false);
    expect(getGenerationProvider("fal")).toBeDefined(); // armed by the enabled=true write
    expect(listGenerationProviders().map((p) => p.id)).not.toContain("fal"); // never the active one
    await settings.set("fal-provider", "enabled", false);
    expect(getGenerationProvider("fal")).toBeUndefined();
    await host.deactivate("fal-provider");
  });

  it("FR-GEN-08: the second provider makes a take through the kit with no core change", async () => {
    await armed();
    const fal = fakeFal();
    disposeFetch = useFalFetch(fal.f);
    const provider = getGenerationProvider("fal")!;
    (provider as { pollIntervalMs?: number }).pollIntervalMs = 5;
    const progress: (string | undefined)[] = [];
    const batch = await runProviderBatch(provider, request({ requestKey: "fal-test:1" }), { progress: (_p, note) => progress.push(note) });
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0].blob.size).toBe(4);
    expect(batch.items[0].provider).toEqual({ id: "fal", mediaId: "req-1" });
    expect(batch.items[0].width).toBe(1088);
    expect(progress.some((n) => n?.includes("queue"))).toBe(true);
    // the wire: the key only in the header of the queue host; the media host is asked with no key
    const submit = fal.calls.find((c) => c.method === "POST")!;
    expect(submit).toMatchObject({ method: "POST", url: `${QUEUE}/${MODEL}`, auth: `Key ${KEY}` });
    expect(submit.body).toMatchObject({ prompt: "a red cup on a table", num_images: 1, image_size: { width: 1088, height: 1920 } });
    expect(fal.calls.find((c) => c.url.startsWith("https://v3.fal.media"))?.auth).toBeNull();
    expect(JSON.stringify(fal.calls.map((c) => c.url))).not.toContain(KEY);
    // the kit wrote the number before the send, and the end after it
    const lines = (await ledger.lines()).filter((l) => (l as { requestKey?: string }).requestKey === "fal-test:1").map((l) => l.kind);
    expect(lines).toEqual(["intent", "sent", "outcome"]);
  });

  it("prices a clip in usd by the second; a model with no known price has none; dedupe is not claimed", async () => {
    await armed();
    const provider = getGenerationProvider("fal")!;
    const q = quoteFor("fal", "wan-3-video", { count: 1, seconds: 6, kind: "video" });
    expect(q.unit).toBe("usd");
    expect(q.amount).toBeCloseTo(0.3, 5);
    expect(quoteFor("fal", "gpt-image-edit", { count: 1, kind: "image" }).amount).toBeNull();
    expect(provider.dedupesRequestKey).toBeUndefined();
    expect(provider.balance).toBeUndefined();
  });

  it("FR-GEN-08: without a key the provider says which setting to fill", async () => {
    await armed({ key: null });
    const fal = fakeFal();
    disposeFetch = useFalFetch(fal.f);
    const provider = getGenerationProvider("fal")!;
    const e = await provider.submit(request(), new AbortController().signal).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GenApiError);
    expect((e as GenApiError).code).toBe("NOT_CONFIGURED");
    expect((e as GenApiError).message).toContain("Settings → Plugins → fal → fal key");
    expect(fal.calls).toHaveLength(0); // nothing left the app
  });

  it("a refusal names fal's words and never the key", async () => {
    await armed();
    const fal = fakeFal({ submitStatus: 401 });
    disposeFetch = useFalFetch(fal.f);
    const e = (await getGenerationProvider("fal")!.submit(request(), new AbortController().signal).catch((x: unknown) => x)) as GenApiError;
    expect(e.code).toBe("HTTP");
    expect(e.status).toBe(401);
    expect(e.message).toContain("Invalid key");
    expect(`${e.message} ${e.detail}`).not.toContain(KEY);
  });

  it("a cancel reaches fal's cancel endpoint; a lookup asks by the stored job id and answers unknown without one", async () => {
    await armed();
    const fal = fakeFal({ statuses: ["IN_PROGRESS"] });
    disposeFetch = useFalFetch(fal.f);
    const provider = getGenerationProvider("fal")!;
    const signal = new AbortController().signal;
    const { jobId } = await provider.submit(request(), signal);
    await provider.cancel!(jobId);
    expect(fal.calls.some((c) => c.method === "PUT" && c.url === `${QUEUE}/${ROOT}/requests/req-1/cancel`)).toBe(true);
    expect(await provider.lookup!({ requestKey: "k", jobId }, signal)).toEqual({ found: true, jobId, status: { state: "running" } });
    expect(await provider.lookup!({ requestKey: "k", jobId: null }, signal)).toEqual({ found: "unknown" });
    // a job fal does not know (after a restart the status url is derived from the id): not found
    expect(await provider.lookup!({ requestKey: "k", jobId: `${MODEL}|gone` }, signal)).toEqual({ found: false });
  });

  it("a Wan request asks for a silent 720p clip (the price quoted is for that), and a still with no reference sends nothing", async () => {
    await armed();
    const fal = fakeFal();
    disposeFetch = useFalFetch(fal.f);
    const provider = getGenerationProvider("fal")!;
    const signal = new AbortController().signal;
    await provider.submit({ kind: "video", modelId: "wan-3-video", prompt: "the cup turns", aspect: "9:16", durationSec: 4, refs: [], frames: { first: REF }, count: 1, extras: {} }, signal);
    const wan = fal.calls.find((c) => c.url === `${QUEUE}/${WAN}`);
    expect(wan?.body).toMatchObject({ audio: false, resolution: "720p", aspect_ratio: "9:16", duration: 4 });
    const before = fal.calls.length;
    const e = (await provider.submit(request({ refs: [] }), signal).catch((x: unknown) => x)) as GenApiError;
    expect(e).toBeInstanceOf(GenApiError);
    expect(fal.calls.length).toBe(before); // refused before any call
    expect(provider.models.map((m) => m.wireId)).not.toContain("openai/gpt-image-2.6/flare/text-to-image");
  });

  it("account is the label setting, or null", async () => {
    const { settings } = await armed();
    const provider = getGenerationProvider("fal")!;
    expect(provider.account!()).toBeNull();
    await settings.set("fal-provider", "accountLabel", "Main account");
    expect(provider.account!()).toBe("Main account");
  });
});
