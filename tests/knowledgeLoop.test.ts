/**
 * The knowledge loop through the REAL host (fake-indexeddb): rules that
 * disagree are found and held back until a person settles them; a note
 * becomes a proposed lesson once and the rules' fired / broken counts move;
 * a pack goes out and comes back as proposals, and a skill file lists the
 * active rules. Files go through a fake reader / writer.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import type { BrandPack, KnowledgeRecord, Page } from "../src/kernel/protocol/harness";
import * as knowledge from "../src/plugins/knowledge";
import { setKnowledgeFileReader, setKnowledgeFileWriter } from "../src/plugins/knowledge/files";

async function boot() {
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new (await import("fake-indexeddb")).IDBFactory();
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
const as = (source: "ui" | "agent" | "plugin") => (b: Boot, name: string, params: unknown) => b.bus.dispatch(name, params, { source });
const asUi = as("ui");
const asAgent = as("agent");
const asPlugin = as("plugin");
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? "OK" : r.error!.code);
const get = async (b: Boot, id: string) => val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id }));
const rule = async (b: Boot, title: string, scope: unknown, binding: unknown) => val<{ id: string }>(await asAgent(b, "knowledge.propose", { kind: "rule", title, text: `${title}, as a rule.`, scope, binding })).id;

/** an in-memory disk for the pack and skill files */
const disk = new Map<string, string>();
function fakeFiles() {
  disk.clear();
  setKnowledgeFileReader(async (p) => {
    const t = disk.get(p);
    if (t === undefined) throw new Error(`no such file ${p}`);
    return t;
  });
  setKnowledgeFileWriter({ exists: async (p) => disk.has(p), write: async (p, t) => void disk.set(p, t) });
}
afterEach(() => {
  setKnowledgeFileReader(null);
  setKnowledgeFileWriter(null);
});

type Conflicts = { groups: { ruleKind: string; target: string; members: { id: string; status: string; value: unknown }[]; values: number }[]; total: number; heldBack: number };
type RulesFor = { rules: KnowledgeRecord[]; total: number; heldBack: number };

describe("FR-KNW: the knowledge loop", () => {
  it("FR-KNW-04: two rules that set the same thing differently are shown as a conflict and only a person settles it", async () => {
    const b = await boot();
    const acme = { level: "brand", target: "Acme" };
    const slow = await rule(b, "Voice at 1.0", acme, { kind: "default", ruleKind: "setting.equals", blanks: { setting: "voice.speed", value: 1 } });
    const fast = await rule(b, "Voice at 1.04", { level: "brand", target: "acme" }, { kind: "default", ruleKind: "setting.equals", blanks: { setting: "voice.speed", value: 1.04 } });
    // not a conflict: another setting, another scope, other parts, free sentences
    const other = await rule(b, "Clip speed", acme, { kind: "default", ruleKind: "setting.equals", blanks: { setting: "clip.speed", value: 1.04 } });
    const elsewhere = await rule(b, "Voice elsewhere", { level: "brand", target: "Other" }, { kind: "default", ruleKind: "setting.equals", blanks: { setting: "voice.speed", value: 1.2 } });
    const words60 = await rule(b, "Short video prompts", acme, { kind: "refusal", ruleKind: "prompt.maxWords", blanks: { n: 60, parts: ["video"] } });
    const words40 = await rule(b, "Short frame prompts", acme, { kind: "refusal", ruleKind: "prompt.maxWords", blanks: { n: 40, parts: ["frame"] } });
    const s1 = await rule(b, "Keep it calm", acme, { kind: "guidance" });
    const s2 = await rule(b, "Keep it lively", acme, { kind: "guidance" });

    // shown while both are proposals; a proposal does nothing while it waits
    let c = val<Conflicts>(await asAgent(b, "knowledge.conflicts", {}));
    expect(c.total).toBe(1);
    expect(c.groups[0]).toMatchObject({ ruleKind: "setting.equals", target: "setting voice.speed", values: 2 });
    expect(c.groups[0].members.map((m) => m.id)).toEqual([slow, fast]);
    await asUi(b, "knowledge.accept", { ids: [slow, other, elsewhere, words60, words40, s1, s2] });
    expect((await get(b, slow)).status).toBe("active"); // the disagreeing proposal does not hold an active rule back

    // two ACTIVE rules that disagree: both held back, the code picks no winner
    await asUi(b, "knowledge.accept", { ids: [fast] });
    expect((await get(b, slow)).status).toBe("conflict");
    expect((await get(b, fast)).status).toBe("conflict");
    for (const id of [other, elsewhere, words60, words40, s1, s2]) expect((await get(b, id)).status).toBe("active");
    const r = val<RulesFor>(await asAgent(b, "knowledge.rulesFor", { brand: "Acme" }));
    expect(r.rules.map((x) => x.id)).not.toContain(slow);
    expect(r.rules.map((x) => x.id)).not.toContain(fast);
    expect(r.heldBack).toBe(2);
    c = val<Conflicts>(await asAgent(b, "knowledge.conflicts", {}));
    expect(c.heldBack).toBe(2);

    // only a person settles
    expect(b.bus.getSpec("knowledge.settle")?.agentVisible).toBe(false);
    expect(code(await asAgent(b, "knowledge.settle", { keepId: fast, replaceIds: [slow] }))).toBe("REJECTED");
    expect(code(await asPlugin(b, "knowledge.settle", { keepId: fast, replaceIds: [slow] }))).toBe("REJECTED");
    expect((await get(b, fast)).status).toBe("conflict");
    expect(val<{ replaced: number; stillInConflict: boolean }>(await asUi(b, "knowledge.settle", { keepId: fast, replaceIds: [slow] }))).toMatchObject({ replaced: 1, stillInConflict: false });
    expect((await get(b, fast)).status).toBe("active");
    const replaced = await get(b, slow);
    expect(replaced.status).toBe("replaced");
    expect(replaced.conflict).toMatch(/Replaced by "Voice at 1.04"/);
    expect(val<Conflicts>(await asAgent(b, "knowledge.conflicts", {})).total).toBe(0);
    const after = val<RulesFor>(await asAgent(b, "knowledge.rulesFor", { brand: "acme" }));
    expect(after.rules.map((x) => x.id)).toContain(fast);
    expect(after.heldBack).toBe(0);
  });

  it("FR-KNW-05: a redo note becomes a proposed lesson once; fired and broken are counted per rule", async () => {
    const b = await boot();
    const from = { kind: "note", id: "note_1", text: "The device is pressed, never slid. Redo the clip.", planId: "plan_1" };
    const one = val<{ id: string; created: boolean; status: string }>(await asAgent(b, "knowledge.proposeFrom", { from }));
    expect(one).toMatchObject({ created: true, status: "proposed" });
    const lesson = await get(b, one.id);
    expect(lesson).toMatchObject({ kind: "lesson", status: "proposed", title: "The device is pressed, never slid.", source: { ref: "note:note_1" }, scope: { level: "global" } });
    expect(lesson.words[0].quote).toBe(from.text);
    // the same source again answers the proposal already made, even after a person dropped it
    expect(val<{ id: string; created: boolean }>(await asUi(b, "knowledge.proposeFrom", { from }))).toMatchObject({ id: one.id, created: false });
    await asUi(b, "knowledge.drop", { ids: [one.id] });
    expect(val<{ id: string; created: boolean; status: string }>(await asAgent(b, "knowledge.proposeFrom", { from }))).toMatchObject({ id: one.id, created: false, status: "dropped" });
    const verdict = val<{ id: string }>(await asAgent(b, "knowledge.proposeFrom", { from: { kind: "verdict", id: "vd_9", text: "Someone speaks in a silent b-roll." }, scope: { level: "category", target: "broll" } }));
    expect(await get(b, verdict.id)).toMatchObject({ kind: "lesson", status: "proposed", words: [], scope: { level: "category", target: "broll" }, source: { ref: "verdict:vd_9" } });

    // fired and broken counts: only the app reports them, one per incident
    const r1 = await rule(b, "Short prompts", { level: "global" }, { kind: "refusal", ruleKind: "prompt.maxWords", blanks: { n: 60 } });
    const r2 = await rule(b, "Nobody talks", { level: "global" }, { kind: "check" });
    expect(b.bus.getSpec("knowledge.noteFired")?.agentVisible).toBe(false);
    expect(code(await asAgent(b, "knowledge.noteFired", { ruleIds: [r1], outcome: "fired", ref: "plan_1:s1" }))).toBe("REJECTED");
    expect(code(await asUi(b, "knowledge.noteFired", { ruleIds: [r1], outcome: "fired", ref: "plan_1:s1" }))).toBe("REJECTED");
    expect(val<{ counted: string[]; unknown: string[] }>(await asPlugin(b, "knowledge.noteFired", { ruleIds: [r1, r2, "kn_none"], outcome: "fired", ref: "plan_1:s1" }))).toMatchObject({ counted: [r1, r2], unknown: ["kn_none"] });
    expect(val<{ counted: string[]; repeated: string[] }>(await asPlugin(b, "knowledge.noteFired", { ruleIds: [r1], outcome: "fired", ref: "plan_1:s1" }))).toMatchObject({ counted: [], repeated: [r1] });
    await asPlugin(b, "knowledge.noteFired", { ruleIds: [r1], outcome: "fired", ref: "plan_1:s2" });
    await asPlugin(b, "knowledge.noteFired", { ruleIds: [r2], outcome: "broken", ref: "verdict:vd_9" });
    const stats = val<{ ruleCounts: Record<string, { fired: number; broken: number }> }>(await asAgent(b, "knowledge.stats", {}));
    expect(stats.ruleCounts[r1]).toEqual({ fired: 2, broken: 0 });
    expect(stats.ruleCounts[r2]).toEqual({ fired: 1, broken: 1 });
  });

  it("FR-KNW-08: a pack written out and read back arrives as proposals; a skill file lists the active rules", async () => {
    fakeFiles();
    const a = await boot();
    const kept = await rule(a, "Clips at 1.04", { level: "brand", target: "Acme" }, { kind: "default", ruleKind: "setting.equals", blanks: { setting: "clip.speed", value: 1.04 } });
    const words = await rule(a, "Short prompts", { level: "global" }, { kind: "refusal", ruleKind: "prompt.maxWords", blanks: { n: 60 } });
    const think = await rule(a, "Think the camera", { level: "global" }, { kind: "guidance", stage: "plan" });
    await rule(a, "Still a proposal", { level: "global" }, { kind: "guidance" });
    await rule(a, "Another brand's", { level: "brand", target: "Other" }, { kind: "guidance" });
    await asUi(a, "knowledge.accept", { ids: [kept, words, think] });
    // the author's words travel with the rule
    await asUi(a, "knowledge.update", { id: kept, patch: { text: "Every clip plays at 1.04 in the cut." } });
    await asUi(a, "knowledge.setBrand", { name: "Acme", accounts: [{ providerId: "prov", account: "acme-studio" }], edit: { speed: 1.1 } });
    await asUi(a, "knowledge.addProduct", { brand: "Acme", name: "Drops" });
    const { factId } = val<{ factId: string }>(await asAgent(a, "knowledge.addFact", { brand: "Acme", product: "Drops", key: "size.ratio", value: { ratio: 0.4, against: "hand" }, evidence: { from: "a measurement", path: "D:\\photos\\hand.jpg" } }));
    await asUi(a, "knowledge.confirmFact", { brand: "Acme", product: "Drops", factId });

    // the pack: active rules in scope (global + Acme) and Acme's brand pack
    expect(val<{ rules: number; brands: number }>(await asAgent(a, "knowledge.exportPack", { path: "D:\\out\\acme.json", scope: { level: "brand", target: "Acme" } }))).toEqual({ path: "D:\\out\\acme.json", rules: 3, brands: 1 });
    const pack = JSON.parse(disk.get("D:\\out\\acme.json")!) as { schema: string; rules: KnowledgeRecord[]; brands: BrandPack[] };
    expect(pack.schema).toBe("pack/1");
    expect(pack.rules.map((r) => r.title).sort()).toEqual(["Clips at 1.04", "Short prompts", "Think the camera"]);
    expect(pack.rules.every((r) => r.status === "active")).toBe(true);
    expect(code(await asAgent(a, "knowledge.exportPack", { path: "D:\\out\\acme.json" }))).toBe("REJECTED"); // never written over by accident
    expect(code(await asAgent(a, "knowledge.exportPack", { path: "D:\\out\\acme.txt" }))).toBe("BAD_PARAMS");

    // the skill file: front matter, then the active rules grouped by binding, each with its date
    expect(val<{ name: string; rules: number }>(await asAgent(a, "knowledge.exportSkill", { path: "D:\\skills\\acme\\SKILL.md", scope: { level: "brand", target: "Acme" } }))).toMatchObject({ name: "rules-brand-acme", rules: 3 });
    const md = disk.get("D:\\skills\\acme\\SKILL.md")!;
    expect(md).toMatch(/^---\nname: rules-brand-acme\ndescription: ".+"\n---\n/);
    expect(md).toMatch(/## Defaults[^\n]*\n\n### Clips at 1\.04\n\nEvery clip plays at 1\.04 in the cut\./);
    expect(md).toMatch(/## Refusals[^\n]*\n\n### Short prompts/);
    expect(md).toMatch(/## Guidance[^\n]*\n\n### Think the camera/);
    expect(md).toMatch(/- Date: \d{4}-\d{2}-\d{2} · Scope: brand Acme · Enforced by: setting\.equals/);
    expect(md).not.toMatch(/Still a proposal|Another brand's/);

    // read back on another computer: nothing is active, the brand's facts are proposals, no account is tied
    const b = await boot();
    const before = val<{ total: number; byStatus: Record<string, number> }>(await asAgent(b, "knowledge.stats", {}));
    const got = val<{ created: number; skipped: number; brandsCreated: string[] }>(await asAgent(b, "knowledge.importPack", { path: "D:\\out\\acme.json" }));
    expect(got).toMatchObject({ created: 3, skipped: 0, brandsCreated: ["Acme"] });
    const all = val<Page<KnowledgeRecord>>(await asAgent(b, "knowledge.list", { limit: 500 }));
    expect(all.items.filter((r) => r.status === "active")).toEqual([]);
    expect(val<{ byStatus: Record<string, number> }>(await asAgent(b, "knowledge.stats", {})).byStatus.proposed).toBe((before.byStatus.proposed ?? 0) + 4); // 3 rules + the brand's proposal record
    expect(all.items.find((r) => r.title === "Clips at 1.04")).toMatchObject({ status: "proposed", binding: { ruleKind: "setting.equals" }, source: { file: "D:\\out\\acme.json" } });
    const brand = val<BrandPack>(await asAgent(b, "knowledge.brand", { name: "Acme" }));
    expect(brand.accounts).toEqual([]);
    expect(brand.edit).toEqual({ speed: 1.04, noRepeat: true });
    expect(brand.products[0].facts[0]).toMatchObject({ key: "size.ratio", status: "proposed", evidence: { from: "a measurement" } });
    expect(val<{ products: { facts: { usable: boolean }[] }[] }>(await asAgent(b, "knowledge.productTruth", { brand: "Acme" })).products[0].facts[0].usable).toBe(false);
    // a second read changes nothing; on the first computer the brand exists, so it is only offered
    expect(val<{ created: number; skipped: number }>(await asAgent(b, "knowledge.importPack", { path: "D:\\out\\acme.json" }))).toMatchObject({ created: 0, skipped: 3 });
    const home = val<{ created: number; skipped: number; brandsOffered: string[] }>(await asAgent(a, "knowledge.importPack", { path: "D:\\out\\acme.json" }));
    expect(home).toMatchObject({ created: 0, skipped: 3, brandsOffered: ["Acme"] });
    const mine = val<BrandPack>(await asAgent(a, "knowledge.brand", { name: "Acme" }));
    expect(mine.accounts).toEqual([{ providerId: "prov", account: "acme-studio" }]); // never overwritten
    expect(mine.products[0].facts[0].status).toBe("confirmed");
    const offer = val<Page<KnowledgeRecord>>(await asAgent(a, "knowledge.list", { status: "proposed", query: "already exists here" }));
    expect(offer.items).toHaveLength(1);
    expect(offer.items[0]).toMatchObject({ kind: "fact", scope: { level: "brand", target: "Acme" } });
  });

  it("FR-KNW-08: an agent cannot replace an existing file with a pack or a skill", async () => {
    fakeFiles();
    const b = await boot();
    const notes = "D:\\notes\\package.json";
    const skill = "D:\\notes\\SKILL.md";
    disk.set(notes, "the person's own file");
    disk.set(skill, "the person's own skill");
    const err = (r: { ok: boolean; error?: { code: string; message: string } }) => (r.ok ? { code: "OK", message: "" } : r.error!);
    const scope = { level: "global" };

    // an agent (or a plugin) asking to replace is FORBIDDEN — even on a path where nothing is yet
    expect(err(await asAgent(b, "knowledge.exportPack", { path: notes, replace: true })).code).toBe("FORBIDDEN");
    expect(err(await asAgent(b, "knowledge.exportSkill", { path: skill, scope, replace: true })).code).toBe("FORBIDDEN");
    expect(err(await asPlugin(b, "knowledge.exportPack", { path: notes, replace: true })).code).toBe("FORBIDDEN");
    expect(err(await asAgent(b, "knowledge.exportPack", { path: "D:\\out\\new.json", replace: true })).code).toBe("FORBIDDEN");
    // without replace, a file already there is REJECTED with words that send the agent to a new name or a person
    for (const r of [await asAgent(b, "knowledge.exportPack", { path: notes }), await asAgent(b, "knowledge.exportSkill", { path: skill, scope })]) {
      expect(err(r)).toMatchObject({ code: "REJECTED", message: "A file is already there. Pick a new name, or a person can replace it." });
    }
    expect(disk.get(notes)).toBe("the person's own file");
    expect(disk.get(skill)).toBe("the person's own skill");
    expect(disk.has("D:\\out\\new.json")).toBe(false);

    // a new path is fine for an agent
    expect(err(await asAgent(b, "knowledge.exportPack", { path: "D:\\out\\new.json" })).code).toBe("OK");
    // a person's replace still works (the save dialog asked them)
    expect(err(await asUi(b, "knowledge.exportPack", { path: notes, replace: true })).code).toBe("OK");
    expect(JSON.parse(disk.get(notes)!)).toMatchObject({ schema: "pack/1" });
    expect(err(await asUi(b, "knowledge.exportSkill", { path: skill, scope, replace: true })).code).toBe("OK");
    expect(disk.get(skill)).toMatch(/^---\nname: rules-global\n/);
    // and a person without replace is still refused, never written over by accident
    expect(err(await asUi(b, "knowledge.exportPack", { path: notes })).code).toBe("REJECTED");
  });
});
