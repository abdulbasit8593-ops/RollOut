/**
 * Brand packs and product truth (the knowledge plugin through the REAL host,
 * fake-indexeddb): a fact arrives proposed, only a person confirms it, a fact
 * without evidence is refused and never usable; and `broll-knowledge` v2 adds
 * the `brands` store while every v1 record stays.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { openPluginDatabase } from "../src/kernel/services/pluginDb";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { factUsable, type BrandPack, type KnowledgeRecord, type ProductFact } from "../src/kernel/protocol/harness";
import * as knowledge from "../src/plugins/knowledge";
import { KNOWLEDGE_DB } from "../src/plugins/knowledge/repo";

async function boot(opts: { keepDb?: boolean } = {}) {
  if (!opts.keepDb) (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
  resetUi();
  resetSurfaces();
  const bus = createCommandBus();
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
    project: { current: () => null, subscribe: () => () => {} },
  });
  host.register(knowledge.manifest, knowledge.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  return { bus };
}
type Boot = Awaited<ReturnType<typeof boot>>;
const val = <T,>(r: { ok: boolean; value?: unknown; error?: unknown }): T => {
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const asUi = (b: Boot, name: string, params: unknown) => b.bus.dispatch(name, params, { source: "ui" });
const asAgent = (b: Boot, name: string, params: unknown) => b.bus.dispatch(name, params, { source: "agent" });
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? "OK" : r.error!.code);

type Truth = { brand: string; brandId: string; products: { id: string; name: string; facts: (ProductFact & { usable: boolean })[] }[] };

describe("FR-KNW-06: brand packs and product truth", () => {
  it("FR-KNW-06: a fact without evidence cannot be confirmed and is never usable", async () => {
    const b = await boot();
    // only a person sets up a brand and its products; the id is a slug of the name
    expect(code(await asAgent(b, "knowledge.setBrand", { name: "Acme Water" }))).toBe("REJECTED");
    expect(b.bus.getSpec("knowledge.setBrand")?.agentVisible).toBe(false);
    expect(val<{ id: string; created: boolean }>(await asUi(b, "knowledge.setBrand", { name: "Acme Water", accounts: [{ providerId: "prov", account: "studio@acme" }] }))).toEqual({ id: "acme-water", created: true });
    expect(code(await asAgent(b, "knowledge.addProduct", { brand: "acme water", name: "Drops" }))).toBe("REJECTED");
    expect(val<{ productId: string }>(await asUi(b, "knowledge.addProduct", { brand: "acme water", name: "Drops" })).productId).toBe("drops");
    const missing = await asAgent(b, "knowledge.brand", { name: "Nobody" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.message).toMatch(/Known brands: Acme Water/);

    // an agent may add a fact: it arrives proposed, with no evidence, and is not usable
    const { factId } = val<{ factId: string }>(await asAgent(b, "knowledge.addFact", { brand: "Acme Water", product: "Drops", key: "label.line", value: "ACME DROPS 30 ml" }));
    expect(code(await asAgent(b, "knowledge.addFact", { brand: "Acme Water", product: "Drops", key: "size.ratio", value: { ratio: "big" } }))).toBe("BAD_PARAMS");
    let truth = val<Truth>(await asAgent(b, "knowledge.productTruth", { brand: "Acme Water" }));
    expect(truth.products[0].facts[0]).toMatchObject({ id: factId, status: "proposed", evidence: null, usable: false });

    // only a person confirms, and never a fact without evidence
    expect(code(await asAgent(b, "knowledge.confirmFact", { brand: "Acme Water", product: "Drops", factId }))).toBe("REJECTED");
    const noEvidence = await asUi(b, "knowledge.confirmFact", { brand: "Acme Water", product: "Drops", factId });
    expect(code(noEvidence)).toBe("NOT_READY");
    if (!noEvidence.ok) expect(noEvidence.error.message).toBe("A fact needs evidence before it can drive a check.");
    truth = val<Truth>(await asAgent(b, "knowledge.productTruth", { brand: "Acme Water", product: "drops" }));
    expect(truth.products[0].facts[0]).toMatchObject({ status: "proposed", usable: false });

    // with evidence (which photo, from whom, valid from when) it is confirmed and usable
    const evidence = { path: "D:\\photos\\label.jpg", from: "the client", validFrom: "2026-12-01" };
    expect(val<{ usable: boolean }>(await asUi(b, "knowledge.confirmFact", { brand: "Acme Water", product: "Drops", factId, evidence })).usable).toBe(true);
    truth = val<Truth>(await asAgent(b, "knowledge.productTruth", { brand: "Acme Water" }));
    expect(truth.products[0].facts[0]).toMatchObject({ status: "confirmed", evidence, usable: true });
    expect(truth.products[0].facts[0].confirmedAt).toBeTypeOf("number");

    // the rule itself: confirmed AND evidence, never one without the other
    const f = truth.products[0].facts[0];
    expect(factUsable({ ...f, evidence: null })).toBe(false);
    expect(factUsable({ ...f, status: "proposed" })).toBe(false);
    expect(factUsable({ ...f, evidence: { from: "  " } })).toBe(false);

    // accounts tie the brand's work to a provider account, and an account belongs to one brand
    expect(val<unknown[]>(await asAgent(b, "knowledge.accountsFor", { brand: "Acme Water" }))).toEqual([{ providerId: "prov", account: "studio@acme" }]);
    expect(val<{ brand: string | null }>(await asAgent(b, "knowledge.brandOfAccount", { providerId: "prov", account: "STUDIO@acme" })).brand).toBe("Acme Water");
    expect(val<{ brand: string | null }>(await asAgent(b, "knowledge.brandOfAccount", { providerId: "other", account: "studio@acme" })).brand).toBeNull();
    expect(code(await asUi(b, "knowledge.setBrand", { name: "Other Brand", accounts: [{ providerId: "prov", account: "studio@acme" }] }))).toBe("REJECTED");
    const page = val<{ items: BrandPack[]; total: number }>(await asAgent(b, "knowledge.brands", {}));
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ schema: "brand/1", id: "acme-water", edit: { speed: 1.04, noRepeat: true } });
  });

  it("FR-KNW-06: broll-knowledge v2 adds the brands store and keeps every v1 record", async () => {
    (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
    const v1 = await openPluginDatabase(KNOWLEDGE_DB, { version: 1, stores: { records: { keyPath: "id" }, meta: { keyPath: "key" } } });
    const old: KnowledgeRecord = {
      id: "kn_old",
      kind: "rule",
      title: "An old rule",
      text: "Written before brand packs existed.",
      words: [],
      status: "active",
      scope: { level: "global" },
      binding: { kind: "guidance", blanks: {} },
      source: { codes: [] },
      createdAt: 1,
      updatedAt: 1,
      acceptedAt: 1,
    };
    await v1.put("records", old);
    await v1.put("meta", { key: "starterSeeded", value: 1 });
    await v1.close();

    const b = await boot({ keepDb: true });
    expect(val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id: "kn_old" }))).toEqual(old);
    expect(val<{ total: number }>(await asAgent(b, "knowledge.stats", {})).total).toBe(1); // the starter pack was seeded once already
    expect(val<{ created: boolean }>(await asUi(b, "knowledge.setBrand", { name: "Acme" })).created).toBe(true);
    expect(val<{ total: number }>(await asAgent(b, "knowledge.brands", {})).total).toBe(1);
  });
});
