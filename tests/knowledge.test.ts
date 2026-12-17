/**
 * The knowledge plugin through the REAL host (fake-indexeddb): one record
 * keeps scope, words, date and status; stats count the rules that have only
 * guidance; an import makes every record a proposal and none active; only a
 * person accepts; rulesFor answers active rules in scope; a binding's blanks
 * are checked against its rule kind.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { describe, expect, it, afterEach } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { KnowledgeRecordSchema, type KnowledgeRecord, type Page } from "../src/kernel/protocol/harness";
import * as knowledge from "../src/plugins/knowledge";
import { setKnowledgeFileReader } from "../src/plugins/knowledge/files";
import { parseLessonsMarkdown, parseRulesJson, scopeFromLine } from "../src/plugins/knowledge/importers";
import { inScope } from "../src/plugins/knowledge/scope";
import { knowledgeBindings } from "../src/plugins/knowledge/surfaces";
import { useKnowledgeUi } from "../src/plugins/knowledge/ui/store";
import { keyMatches } from "../src/shortcuts/keymap";
import type { KeyInfo } from "../src/kernel/registry/surfaces";
import { checkRows } from "../src/plugins/knowledge/ui/checks";
import type { CheckInfo } from "../src/plugins/verify/model";
import { STARTER_RULES } from "../src/plugins/knowledge/starter";

const FIX = (n: string) => readFileSync(new URL(`./fixtures/knowledge/${n}`, import.meta.url), "utf8");

async function boot() {
  // every boot reads a fresh database name through a fresh indexedDB, so one test never sees another's records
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
  const events: string[][] = [];
  hub.on("knowledge.changed", (e) => events.push((e.payload as { ids: string[] }).ids));
  return { bus, hub, host, events };
}
type Boot = Awaited<ReturnType<typeof boot>>;
const val = <T,>(r: { ok: boolean; value?: unknown; error?: unknown }): T => {
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const asUi = (b: Boot, name: string, params: unknown) => b.bus.dispatch(name, params, { source: "ui" });
const asAgent = (b: Boot, name: string, params: unknown) => b.bus.dispatch(name, params, { source: "agent" });

function files(map: Record<string, string>) {
  setKnowledgeFileReader(async (p) => {
    if (!(p in map)) throw new Error(`no such file ${p}`);
    return map[p];
  });
}
afterEach(() => setKnowledgeFileReader(null));

describe("FR-KNW: the knowledge store", () => {
  it("FR-KNW-01: a record keeps scope, words, date and status through the store", async () => {
    const b = await boot();
    const made = val<{ id: string }>(
      await asAgent(b, "knowledge.propose", {
        kind: "rule",
        title: "Tall pictures",
        text: "Use tall pictures for this brand.",
        scope: { level: "brand", target: "acme" },
        binding: { kind: "check", ruleKind: "prompt.maxWords", blanks: { n: 40 } },
        codes: ["PIC-001"],
      }),
    );
    // the person edits the author's words and date through the store's own write path, then everything is read back
    const got = val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id: made.id }));
    expect(KnowledgeRecordSchema.safeParse(got).success).toBe(true);
    expect(got).toMatchObject({ kind: "rule", status: "proposed", scope: { level: "brand", target: "acme" }, source: { codes: ["PIC-001"] }, binding: { kind: "check", ruleKind: "prompt.maxWords", blanks: { n: 40 } } });
    files({ "r.json": FIX("rules-mini.json") });
    const imported = val<{ created: number }>(await asAgent(b, "knowledge.import", { path: "r.json" }));
    expect(imported.created).toBe(5);
    const list = val<Page<KnowledgeRecord>>(await asAgent(b, "knowledge.list", { query: "short prompts" }));
    const r01 = list.items.find((r) => r.source.ref === "brand/acme/R01")!;
    expect(r01).toMatchObject({ kind: "rule", date: "2026-01-01", status: "proposed", scope: { level: "brand", target: "acme" }, words: [{ quote: "Keep it short, please.", date: "2026-01-01" }] });
    expect(r01.source.file).toBe("r.json");
  });

  it("FR-KNW-02: stats count the rules that have only guidance", async () => {
    const b = await boot();
    const ids: string[] = [];
    for (const [title, binding] of [
      ["a", { kind: "guidance" }],
      ["b", { kind: "guidance" }],
      ["c", { kind: "refusal", ruleKind: "part.requiresApproved", blanks: { part: "video", before: "frame" } }],
    ] as const) {
      ids.push(val<{ id: string }>(await asAgent(b, "knowledge.propose", { kind: "rule", title, text: `${title} text`, scope: { level: "global" }, binding })).id);
    }
    expect(val<{ activeRules: number }>(await asAgent(b, "knowledge.stats", {})).activeRules).toBe(0);
    await asUi(b, "knowledge.accept", { ids });
    const s = val<{ total: number; byStatus: Record<string, number>; byBinding: Record<string, number>; activeRules: number; guidanceOnly: number }>(await asAgent(b, "knowledge.stats", {}));
    expect(s.activeRules).toBe(3);
    expect(s.guidanceOnly).toBe(2);
    expect(s.byBinding.refusal).toBeGreaterThanOrEqual(1);
    expect(s.byStatus.active).toBe(3);
    expect(s.total).toBeGreaterThanOrEqual(3 + STARTER_RULES.length);
  });

  it("FR-KNW-03: an import makes every record a proposal and none active", async () => {
    const b = await boot();
    files({ "rules.json": FIX("rules-mini.json"), "lessons.md": FIX("lessons-mini.md") });
    const before = val<{ total: number }>(await asAgent(b, "knowledge.stats", {})).total;
    const one = val<{ created: number; skipped: number; total: number }>(await asAgent(b, "knowledge.import", { path: "rules.json" }));
    expect(one).toEqual({ created: 5, skipped: 0, total: 5 });
    const two = val<{ created: number; skipped: number; total: number }>(await asAgent(b, "knowledge.import", { path: "lessons.md", format: "lessons-md" }));
    expect(two).toEqual({ created: 4, skipped: 0, total: 4 });
    const all = val<Page<KnowledgeRecord>>(await asAgent(b, "knowledge.list", { limit: 500 }));
    expect(all.total).toBe(before + 9);
    expect(all.items.filter((r) => r.status === "active")).toEqual([]);
    const conflict = all.items.find((r) => r.source.ref === "brand/acme/R03")!;
    expect(conflict.status).toBe("proposed"); // the file said conflict; the store says proposed
    expect(conflict.conflict).toMatch(/later note/);
    const lesson = all.items.find((r) => r.source.codes[0] === "WORK-001")!;
    expect(lesson).toMatchObject({ kind: "lesson", binding: { kind: "gate" }, scope: { level: "global" } });
    expect(JSON.stringify(lesson)).not.toMatch(/private chat/); // the Incident text is never stored
    expect(lesson.source.file).toBe("lessons.md");
    // a second import of either file skips all nine
    expect(val<{ created: number; skipped: number }>(await asAgent(b, "knowledge.import", { path: "rules.json" }))).toMatchObject({ created: 0, skipped: 5 });
    expect(val<{ created: number; skipped: number }>(await asAgent(b, "knowledge.import", { path: "lessons.md" }))).toMatchObject({ created: 0, skipped: 4 });
  });

  it("FR-KNW-03: the lessons importer maps only generic scope words", () => {
    const drafts = parseLessonsMarkdown(FIX("lessons-mini.md"), "lessons.md");
    expect(drafts.map((d) => [d.source.codes[0], d.scope, d.binding.kind])).toEqual([
      ["WORK-001", { level: "global" }, "gate"],
      ["PIC-002", { level: "category", target: "b-roll ads." }, "check"],
      ["VID-003", { level: "brand", target: "Acme Water, all ads" }, "check"],
      ["NOTE-004", { level: "global" }, "guidance"],
    ]);
    expect(parseRulesJson(FIX("rules-mini.json"), "r.json")).toHaveLength(5);
  });

  it("FR-KNW-03: a level word joined to another word (brand-neutral, project-wide) names no level", () => {
    expect(scopeFromLine("brand-neutral, any ad")).toEqual({ level: "global" });
    expect(scopeFromLine("project-wide.")).toEqual({ level: "global" });
    expect(scopeFromLine("Products and props")).toEqual({ level: "global" }); // a longer word is not the level word
    // the level word followed by whitespace, a colon or the end of the line still names it
    expect(scopeFromLine("brand Acme Water, all ads")).toEqual({ level: "brand", target: "Acme Water, all ads" });
    expect(scopeFromLine("Category: b-roll ads")).toEqual({ level: "category", target: "b-roll ads" });
    expect(scopeFromLine("product")).toEqual({ level: "product" });
    expect(scopeFromLine("  model\tsome model")).toEqual({ level: "model", target: "some model" });
  });

  it("FR-KNW-03: only a person accepts", async () => {
    const b = await boot();
    const { id } = val<{ id: string }>(await asAgent(b, "knowledge.propose", { kind: "lesson", title: "t", text: "some lesson text", scope: { level: "global" } }));
    const refused = await asAgent(b, "knowledge.accept", { ids: [id] });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(["REJECTED", "FORBIDDEN"]).toContain(refused.error.code);
    expect(val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id })).status).toBe("proposed");
    expect(b.bus.getSpec("knowledge.accept")?.agentVisible).toBe(false);
    expect(val<{ accepted: number }>(await asUi(b, "knowledge.accept", { ids: [id] })).accepted).toBe(1);
    const got = val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id }));
    expect(got.status).toBe("active");
    expect(got.acceptedAt).toBeTypeOf("number");
    // drop keeps the record
    await asUi(b, "knowledge.drop", { ids: [id], reason: "not needed" });
    expect(val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id })).status).toBe("dropped");
    expect((await asAgent(b, "knowledge.drop", { ids: [id] })).ok).toBe(false);
  });

  it("rulesFor returns only active rules in scope", async () => {
    const b = await boot();
    const mk = async (title: string, scope: unknown, kind = "rule") => val<{ id: string }>(await asAgent(b, "knowledge.propose", { kind, title, text: `${title} text`, scope })).id;
    const g = await mk("global one", { level: "global" });
    const acme = await mk("acme one", { level: "brand", target: "Acme" });
    const other = await mk("other one", { level: "brand", target: "Other" });
    const lesson = await mk("a lesson", { level: "global" }, "lesson");
    const proposedOnly = await mk("still proposed", { level: "global" });
    await asUi(b, "knowledge.accept", { ids: [g, acme, other, lesson] });
    const r = val<{ rules: KnowledgeRecord[]; total: number; guidanceOnly: number }>(await asAgent(b, "knowledge.rulesFor", { brand: "acme" }));
    const titles = r.rules.map((x) => x.title).sort();
    expect(titles).toEqual(["acme one", "global one"]);
    expect(r.total).toBe(2);
    expect(r.guidanceOnly).toBe(2);
    expect(titles).not.toContain("other one");
    expect(r.rules.map((x) => x.id)).not.toContain(proposedOnly);
    expect(inScope({ scope: { level: "model", target: "m1" } }, { model: "m1" })).toBe(true);
    expect(inScope({ scope: { level: "model", target: "m1" } }, {})).toBe(false);
  });

  it("a binding's blanks are checked against its rule kind", async () => {
    const b = await boot();
    const { id } = val<{ id: string }>(await asAgent(b, "knowledge.propose", { kind: "rule", title: "t", text: "some rule text", scope: { level: "global" } }));
    const bad = await asUi(b, "knowledge.update", { id, patch: { binding: { kind: "check", ruleKind: "prompt.maxWords", blanks: { n: "many" } } } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("BAD_PARAMS");
    const unknown = await asUi(b, "knowledge.update", { id, patch: { binding: { kind: "check", ruleKind: "no.such.kind" } } });
    expect(unknown.ok).toBe(false);
    const good = await asUi(b, "knowledge.update", { id, patch: { binding: { kind: "check", ruleKind: "prompt.maxWords", blanks: { n: 50 } }, title: "renamed" } });
    expect(good.ok).toBe(true);
    expect(val<KnowledgeRecord>(await asAgent(b, "knowledge.get", { id }))).toMatchObject({ title: "renamed", binding: { ruleKind: "prompt.maxWords", blanks: { n: 50 } } });
    const refused = await asAgent(b, "knowledge.update", { id, patch: { title: "x" } });
    expect(refused.ok).toBe(false);
    const kinds = val<{ kinds: { id: string; label: string; blanks: unknown }[] }>(await asAgent(b, "knowledge.ruleKinds", {}));
    expect(kinds.kinds.map((k) => k.id)).toContain("prompt.forbids");
  });

  it("the starter pack is seeded once, all proposed, every blank valid", async () => {
    const b = await boot();
    const all = val<Page<KnowledgeRecord>>(await asAgent(b, "knowledge.list", { limit: 500 }));
    expect(all.total).toBe(STARTER_RULES.length);
    expect(all.items.every((r) => r.status === "proposed")).toBe(true);
    expect(STARTER_RULES.length).toBeGreaterThanOrEqual(20);
  });

  it("FR-KNW-03: A accepts and D drops the selected proposal from the keyboard", () => {
    // the router matches a plain key through keyMatches (the same path the Studio's "J" / "K" rows take): a plain a / d, no modifier
    const press = (key: string, extra: Partial<KeyInfo> = {}): KeyInfo => ({ key, code: `Key${key.toUpperCase()}`, ctrl: false, shift: false, alt: false, repeat: false, composing: false, target: {} as never, ...extra });
    const rows = knowledgeBindings();
    const find = (key: string, extra?: Partial<KeyInfo>) => rows.find((b) => keyMatches(press(key, extra), b.match));
    const ctx = { owner: "knowledge.view", surface: "knowledge.view" };
    useKnowledgeUi.getState().setKeyTargets(["kn_1"]);
    expect(find("a")?.run?.(press("a"), ctx)).toEqual({ command: "knowledge.accept", params: { ids: ["kn_1"] } });
    expect(find("d")?.run?.(press("d"), ctx)).toEqual({ command: "knowledge.drop", params: { ids: ["kn_1"] } });
    expect(find("A", { shift: true })).toBeUndefined(); // Shift+A is not the plain key
    expect(find("a", { ctrl: true })).toBeUndefined();
    useKnowledgeUi.getState().setKeyTargets([]);
    expect(find("a")?.run?.(press("a"), ctx)).toBeNull(); // nothing selected: the key is not consumed
    expect(rows.every((b) => b.repeat === "ignore")).toBe(true);
  });

  it("NFR-HON-01: the Knowledge tab shows each check's measured accuracy and an incomplete last try apart", () => {
    const cal = { id: "c1", checkId: "noSpeech", version: 1, at: 1, good: { right: 5, total: 5 }, bad: { right: 3, total: 4 }, unsure: 1, notChecked: 0, letThrough: ["ex_12"], complete: true };
    const measured: CheckInfo = { id: "noSpeech", version: 1, title: "No speech", appliesTo: "video", notCovered: ["music"], accuracy: cal, lastAttempt: { ...cal, id: "c2", complete: false, notChecked: 9, reason: "no worker" } };
    const never: CheckInfo = { id: "mediaShape", version: 1, title: "Media shape", appliesTo: "video", notCovered: [] };
    const rows = checkRows({ checks: [measured, never] });
    expect(rows[0].accuracy).toBe("bad caught 3/4 · good passed 5/5 · unsure 1 · not checked 0 · let through: ex_12");
    expect(rows[0].lastTry).toBe("last try: no worker (9 not checked)");
    expect(rows[0].notCovered).toEqual(["music"]);
    expect(rows[1]).toMatchObject({ accuracy: "not measured yet", lastTry: "" });
    expect(checkRows({ checks: [{}] })[0].accuracy).toBe("not measured yet"); // a missing field never throws
  });
});
