/**
 * FR-PLN-04: a finished kit (folder standard project/1) becomes a read-only
 * plan of record. The pure importer is checked on a small synthetic kit
 * (tests/fixtures/kit-mini), on the real EL WK 41 folder when this PC has it
 * (read only), and through the plan.importKit command with a fake file reader.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { PlanSchema, type Mark, type Page, type Plan, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { importKit, type ImportReport, type KitFiles } from "../src/plugins/production/kit/importKit";
import { readKit, useKitFs, type KitFs } from "../src/plugins/production/kit/readKit";

const FIX = "tests/fixtures/kit-mini";
const readOpt = (p: string): string | undefined => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const existsSync = (p: string): boolean => readOpt(p) !== undefined;
const json = (p: string): unknown => JSON.parse(readFileSync(`${FIX}/${p}`, "utf8"));
const kitFiles = (): KitFiles => ({
  project: json("project.json"),
  plan: json("plan/plan.json"),
  slots: json("plan/broll/plan_slots.json"),
  media: json("media.json"),
  marks: json("review/marks.json"),
  checks: json("review/checks.json"),
  script: readFileSync(`${FIX}/brief/script.txt`, "utf8"),
});
let counter = 0;
const opts = (root = "C:/Kits/Mini") => ({ planId: "plan_x", projectId: "proj_1", root, now: 1_800_000_000_000, newId: () => `id_${++counter}` });

describe("FR-PLN-04: the kit importer", () => {
  it("FR-PLN-04: a kit becomes a read-only plan with every media record as a take", () => {
    const { plan, takes, report } = importKit(kitFiles(), opts());
    expect(() => PlanSchema.parse(plan)).not.toThrow();
    expect(plan.readOnly).toBe(true);
    expect(plan.source).toEqual({ kind: "kit", path: "C:/Kits/Mini", at: 1_800_000_000_000 });
    expect(plan.playbook).toMatchObject({ id: "avatar-broll", version: 1 });
    expect(plan.script.confirmedAt).toBe(1_800_000_000_000);
    expect(plan.script.source).toBe("C:/Kits/Mini/brief/script.txt");
    expect(plan.script.sections.map((s) => [s.id, s.kind])).toEqual([["H1", "hook"], ["H2", "hook"], ["B1", "body"]]);
    expect(plan.script.lines.map((l) => l.id)).toEqual(["H1-L01", "H2-L01", "B1-L01"]);
    for (const st of plan.playbook.frozen.stages) expect(plan.gates[st.id]?.state).toBe("passed");
    expect(report.mediaRecords).toBe(21);
    expect(takes).toHaveLength(21);
    expect(report.takes).toBe(21);
    expect(report.slots).toEqual({ sheet: 2, line: 3, broll: 4, asset: 2 });
    // order: sheets, then lines and b-rolls by section then id, then the assets
    expect(plan.slots.map((s) => s.id)).toEqual(["Avatar", "Avatar_Sheet", "H1-B1", "H1-B2", "H1-L01", "H2-B1", "H2-L01", "B1-B1", "B1-L01", "Extra_Pic", "Loose_Item"]);
    const b = plan.slots.find((s) => s.id === "H1-B1")!;
    expect(b).toMatchObject({ kind: "broll", words: "first sample hook", start: 0, seconds: 1.5, motion: "move", models: { video: "veo" } });
    expect(b.refs).toEqual([{ refId: "RefShot_R01", role: "style" }]);
    const l = plan.slots.find((s) => s.id === "H1-L01")!;
    expect(l).toMatchObject({ kind: "line", lineId: "H1-L01", seconds: 4, prompts: { line: "Okay. This is the first sample hook." } });
    const sheet = plan.slots.find((s) => s.id === "Avatar_Sheet")!;
    expect(sheet).toMatchObject({ kind: "sheet", section: "cast", words: "Avatar sheet", idea: "A character sheet." });
    // a take keeps the kit's own record and check; the extra parts keep their kit part
    const t4k = takes.find((t) => t.kit?.media && (t.kit.media as { part: string }).part === "4k")!;
    expect(t4k).toMatchObject({ part: "extra", source: "kit", status: "arrived", settings: { kitPart: "4k" } });
    expect(t4k.handle).toEqual({ src: "file", path: "c:/Kits/Mini/avatar/Avatar_Sheet/Avatar_Sheet_4k_t1.jpg" });
    const up = takes.find((t) => t.slotId === "Extra_Pic")!;
    expect(up).toMatchObject({ part: "extra", kind: "image" });
    const line = takes.find((t) => t.provider?.mediaId === "00000000-0000-4000-8000-000000000016")!;
    expect(line.kit?.check).toMatchObject({ line: "H1-L01", wer: 0 });
    expect(report.warnings.join(" ")).toMatch(/2 media items/);
  });

  it("FR-PLN-04: marks keep their history, notes and answers, and point at their takes", () => {
    const { marks, takes, report } = importKit(kitFiles(), opts());
    expect(report.marks).toBe(5); // keys of marks.json
    const by = (slot: string, part: string) => marks.filter((m) => m.slotId === slot && m.part === part);
    const approve = by("Avatar_Sheet", "image");
    expect(approve).toHaveLength(1);
    expect(approve[0]).toMatchObject({ kind: "approve", by: "person" });
    expect(takes.find((t) => t.id === approve[0].takeId)?.provider?.mediaId).toBe("00000000-0000-4000-8000-000000000001");
    expect(by("H1-B1", "frame")[0].by).toBe("person"); // "user"
    const redo = by("H1-B2", "frame")[0];
    expect(redo).toMatchObject({ kind: "redo", note: "Make the object bigger." });
    const hist = by("H1-B2", "video");
    expect(hist.map((m) => m.kind)).toEqual(["approve", "clear"]); // the was entry first, then the cleared current mark
    expect(hist[0].at).toBeLessThan(hist[1].at);
    const ans = by("H2-B1", "frame");
    expect(ans.map((m) => [m.kind, m.note, m.by])).toEqual([["answer", "Remade as asked.", "kit"]]);
    expect(marks).toHaveLength(6);
    for (const m of marks) expect(m.planId).toBe("plan_x");
  });

  it("FR-PLN-04: a missing file becomes a missing take, never an error", () => {
    const { takes, report } = importKit(kitFiles(), opts());
    const missing = takes.filter((t) => t.status === "missing");
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ slotId: "H2-B1", part: "video" });
    expect(missing[0].handle).toBeUndefined();
    expect(missing[0].diskPath).toBeUndefined();
    expect(report.missingFiles).toBe(1);
    // a kit with no marks, checks, slots or script still imports
    const bare = importKit({ project: json("project.json"), media: json("media.json") }, opts());
    expect(bare.takes).toHaveLength(21);
    expect(bare.marks).toEqual([]);
    expect(bare.plan.script.lines.length).toBe(0);
  });

  it("FR-PLN-04: roles are guessed from reference names", () => {
    const { plan, report } = importKit(kitFiles(), opts());
    const role = (id: string) => plan.references.find((r) => r.id === id)?.role;
    expect(role("Demo_Bottle")).toBe("product");
    expect(role("Cast_Sheet")).toBe("cast");
    expect(role("RefShot_R01")).toBe("style");
    expect(role("Kitchen_Room")).toBe("place");
    expect(role("Plain_Thing")).toBe("style");
    expect(plan.references.find((r) => r.id === "Demo_Bottle")).toMatchObject({ name: "@Demo_Bottle", handle: { src: "file", path: "c:/Kits/Mini/assets/refs/Demo_Bottle.jpg" } });
    expect(report.references).toBe(5);
  });

  it("FR-PLN-04: an unknown category falls back to the avatar playbook with a warning", () => {
    const f = kitFiles();
    const { plan, report } = importKit({ ...f, project: { ...(f.project as object), category: "animation" } }, opts());
    expect(plan.playbook.id).toBe("avatar-broll");
    expect(report.warnings.join(" ")).toMatch(/animation/);
    const only = importKit({ ...f, project: { ...(f.project as object), category: "broll-only" }, plan: undefined }, opts());
    expect(only.plan.playbook.id).toBe("broll-voiceover");
  });

  it.skipIf(!existsSync("D:/Studio/Projects/elwk41/media.json"))("FR-PLN-04: EL WK 41 arrives with 1,174 media records and 188 marks", () => {
    const root = "D:/Studio/Projects/elwk41";
    const read = (p: string): unknown => (existsSync(`${root}/${p}`) ? JSON.parse(readFileSync(`${root}/${p}`, "utf8")) : undefined);
    const files: KitFiles = {
      project: read("project.json"),
      plan: read("plan/plan.json"),
      slots: read("plan/broll/plan_slots.json"),
      media: read("media.json"),
      marks: read("review/marks.json"),
      checks: read("review/checks.json"),
      script: existsSync(`${root}/brief/script.txt`) ? readFileSync(`${root}/brief/script.txt`, "utf8") : undefined,
    };
    const { plan, takes, marks, report } = importKit(files, opts(root));
    const real: ImportReport = report;
    // what the real kit gave (kept in the report of the task)
    console.log("EL WK 41 report:", JSON.stringify({ ...real, warnings: real.warnings }), "marks emitted", marks.length, "refs", plan.references.map((r) => `${r.id}:${r.role}`).join(","));
    expect(report.mediaRecords).toBe(1174);
    expect(takes).toHaveLength(1174);
    expect(report.marks).toBe(188);
    expect(plan.readOnly).toBe(true);
    expect(new Set(plan.slots.map((s) => s.id)).size).toBe(plan.slots.length); // slot ids are unique
    expect(takes.every((t) => plan.slots.some((s) => s.id === t.slotId))).toBe(true);
  });
});

// ── the command, with a fake file reader ─────────────────────────────────
function makeHost() {
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
  const hub = createEventHub();
  const host = createPluginHost({
    bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} }, project: { current: () => "proj_1", subscribe: () => () => {} },
  });
  return { bus, host };
}
const memFs = (files: Record<string, string>): KitFs => ({
  readTextFile: async (p) => {
    const t = files[p.replace(/\\/g, "/")];
    if (t === undefined) throw new Error("ENOENT " + p);
    return t;
  },
  exists: async (p) => files[p.replace(/\\/g, "/")] !== undefined,
});

describe("plan.importKit", () => {
  it("plan.importKit refuses a folder without project.json", async () => {
    await expect(readKit("C:/Nothing/here", memFs({ "C:/Nothing/here/media.json": "{}" }))).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining("C:/Nothing/here") });
    await expect(readKit("C:/Nothing/here", memFs({ "C:/Nothing/here/project.json": "{}" }))).rejects.toMatchObject({ code: "NOT_FOUND", message: expect.stringContaining("media.json") });
    resetUi();
    resetSurfaces();
    const { bus, host } = makeHost();
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const off = useKitFs(memFs({}));
    const r = await bus.dispatch("plan.importKit", { path: "C:/Nothing/here" }, { source: "agent" });
    off();
    expect(r.ok).toBe(false);
    expect((r as { error: { code: string } }).error.code).toBe("NOT_FOUND");
  });

  it("FR-PLN-04: plan.importKit stores the plan, takes and marks and answers the report", async () => {
    resetUi();
    resetSurfaces();
    const { bus, host } = makeHost();
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const root = "C:/Kits/Mini";
    const files: Record<string, string> = {};
    for (const p of ["project.json", "plan/plan.json", "plan/broll/plan_slots.json", "media.json", "review/marks.json", "review/checks.json", "brief/script.txt"]) files[`${root}/${p}`] = readFileSync(`${FIX}/${p}`, "utf8");
    const off = useKitFs(memFs(files));
    const r = await bus.dispatch("plan.importKit", { path: root }, { source: "agent" });
    off();
    expect(r.ok).toBe(true);
    const { planId, report } = (r as { value: { planId: string; report: ImportReport } }).value;
    expect(report.takes).toBe(21);
    const got = await bus.dispatch("plan.get", { planId, include: ["takes", "marks"] }, { source: "agent" });
    const v = (got as { value: { plan: Plan; takes: Page<Take>; marks: Page<Mark> } }).value;
    expect(v.plan.readOnly).toBe(true);
    expect(v.takes.total).toBe(21);
    expect(v.marks.total).toBe(6);
  });
});
