/**
 * The harness skeleton through the REAL host: the four harness plugins
 * (knowledge, verify, production, replay) activate, the Storyboard and
 * Knowledge tabs exist, the plan of record round-trips through plan.create →
 * plan.list → plan.get (takes and marks come back as complete pages, an
 * unreadable record is skipped and kept), plan.archive is a person's
 * decision, and the script parser reads the script's headings.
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
import { listTabs, resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { PlanSchema, type Mark, type Page, type Plan, type Take } from "../src/kernel/protocol/harness";
import { CORE_PLUGINS, registerCorePlugins } from "../src/plugins/registerCore";
import { resolveIcon } from "../src/sidebar/icons";
import * as knowledge from "../src/plugins/knowledge";
import * as verify from "../src/plugins/verify";
import * as production from "../src/plugins/production";
import * as replay from "../src/plugins/replay";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA, createPlanRepo } from "../src/plugins/production/repo";
import { parseScriptText } from "../src/plugins/production/script";

function makeHost(projectId: string | null = "proj_1") {
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: projectId !== null }) });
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
    project: { current: () => projectId, subscribe: () => () => {} },
  });
  return { bus, hub, host };
}

async function withProduction(projectId = "proj_1") {
  resetUi();
  resetSurfaces(); // every plugin tab registers its key root (tab:<id>) — one per id, app-wide
  const h = makeHost(projectId);
  h.host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  await h.host.activateAll();
  return h;
}

const valueOf = <T>(r: { ok: boolean; value?: unknown; error?: unknown }): T => {
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(r.error)}`);
  return r.value as T;
};
const settle = () => new Promise((r) => setTimeout(r, 0));

const SCRIPT = { source: "brief.txt", text: "Hook 1:\nYour hair is thinning. It is not your fault.\nBody:\nMeet the serum." };

describe("the harness plugins on a fresh host", () => {
  it("FR-PLN-01: the four harness plugins activate on a fresh host; the Storyboard and Knowledge tabs exist", async () => {
    expect(CORE_PLUGINS.map((p) => p.manifest.id).slice(-5)).toEqual(["knowledge", "verify", "production", "replay", "fal-provider"]); // C2: after the provider, so it stays the active one
    resetUi();
    resetSurfaces();
    const { bus, host } = makeHost();
    registerCorePlugins(host, [knowledge, verify, production, replay], new Set());
    await host.activateAll();
    expect(host.list().map((p) => [p.manifest.id, p.manifest.namespace, p.status])).toEqual([
      ["knowledge", "knowledge", "active"],
      ["verify", "check", "active"],
      ["production", "plan", "active"],
      ["replay", "replay", "active"],
    ]);
    expect(listTabs().find((t) => t.id === "storyboard")).toMatchObject({ pluginId: "production", title: "Storyboard", order: 12, scope: "project", icon: "Storyboard" });
    expect(listTabs().find((t) => t.id === "knowledge")).toMatchObject({ pluginId: "knowledge", title: "Knowledge", order: 25, scope: "global", icon: "Knowledge" });
    expect(resolveIcon("Storyboard")).not.toBe(resolveIcon("no-such-icon"));
    expect(resolveIcon("Knowledge")).not.toBe(resolveIcon("no-such-icon"));
    for (const c of production.manifest.contributes.commands!) expect(bus.getSpec(c), c).toBeDefined();
    expect(bus.getSpec("plan.playbooks")).toMatchObject({ availableWhen: "always", agentVisible: true, undo: "none" });
  }, 30_000); // importing CORE_PLUGINS pulls every core plugin (the docs hub bundles the handbook)
});

describe("the plan of record (production)", () => {
  it("FR-PLN-01: plan.create → plan.list → plan.get round trip", async () => {
    const { bus, hub, host } = await withProduction();
    const changed: unknown[] = [];
    hub.on("plan.changed", (e) => void changed.push(e.payload));

    const { planId } = valueOf<{ planId: string }>(await bus.dispatch("plan.create", { title: "Ad 1", playbookId: "broll-voiceover", script: SCRIPT }, { source: "agent" }));
    await settle();
    expect(changed).toEqual([{ planId, what: "plan" }]);

    const list = valueOf<{ plans: unknown[]; total: number }>(await bus.dispatch("plan.list", {}, { source: "agent" }));
    expect(list).toMatchObject({
      total: 1,
      plans: [{ id: planId, title: "Ad 1", category: "broll-only", playbook: { id: "broll-voiceover", version: 1, label: "B-rolls over a voice-over" }, readOnly: false, archived: false, source: "new", script: { source: "brief.txt", firstLine: "Hook 1:", confirmed: false }, slots: 0 }],
    });

    const got = valueOf<{ plan: Plan; takes?: Page<Take>; marks?: Page<Mark> }>(await bus.dispatch("plan.get", { planId, include: ["takes", "marks"] }, { source: "agent" }));
    expect(PlanSchema.safeParse(got.plan).success).toBe(true);
    expect(got.plan).toMatchObject({ schema: "plan/1", id: planId, projectId: "proj_1", title: "Ad 1", category: "broll-only", rev: 1, gates: { brief: { state: "waiting" } }, source: { kind: "new" }, playbook: { id: "broll-voiceover", version: 1 } });
    expect(got.plan.provider).toBeUndefined(); // neither the params nor the playbook name one
    expect(got.plan.playbook.frozen).toEqual(latestPlaybook("broll-voiceover"));
    expect(got.plan.script.lines.map((l) => l.id)).toEqual(["H1-L01", "H1-L02", "B-L01"]);
    expect(got.takes).toEqual({ items: [], total: 0, returned: 0, offset: 0, next: null });
    expect(got.marks).toEqual({ items: [], total: 0, returned: 0, offset: 0, next: null });
    expect(valueOf<object>(await bus.dispatch("plan.get", { planId }))).not.toHaveProperty("takes"); // only what was asked for

    // takes stored earlier (a kit import, a generation) come back as a complete page in a later session; an unreadable record is skipped and KEPT
    const seen: unknown[] = [];
    const repo = createPlanRepo({ open: () => openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA), emit: (_n, p) => void seen.push(p), warn: () => {} });
    const take = (n: number): Take => ({ id: `take_${n}`, planId, slotId: "B-001", part: "frame", n, kind: "image", status: "arrived", settings: {}, refsUsed: [], source: "upload", createdAt: n });
    await repo.putTakes([take(1), take(2), take(3)]);
    expect(seen).toEqual([{ planId, what: "takes" }]);
    const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
    await raw.put("takes", { id: "take_bad", planId, part: "nonsense" });
    await host.setEnabled("production", false); // the repo owns the store for a session (its cache) — a new session reads it cold
    await host.setEnabled("production", true);
    const page = valueOf<{ takes: Page<Take> }>(await bus.dispatch("plan.get", { planId, include: ["takes"], limit: 2 })).takes;
    expect(page).toMatchObject({ total: 3, returned: 2, offset: 0, next: { offset: 2, limit: 2 } });
    expect(page.items.map((t) => t.id)).toEqual(["take_1", "take_2"]);
    expect(await raw.count("takes")).toBe(4); // never deleted
    await expect(repo.putTakes([{ ...take(4), part: "nonsense" } as unknown as Take])).rejects.toMatchObject({ code: "BAD_PARAMS" }); // nothing unreadable is written

    // a plan needs a known playbook and an open project
    expect(await bus.dispatch("plan.create", { title: "x", playbookId: "no-such-playbook", script: SCRIPT })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: false }) }); // the project gate
    expect(await bus.dispatch("plan.create", { title: "x", playbookId: "broll-voiceover", script: SCRIPT })).toMatchObject({ ok: false, error: { code: "NOT_AVAILABLE" } });
    expect((await bus.dispatch("plan.playbooks", {})).ok).toBe(true); // always available: an agent picks a playbook before a project exists
  });

  it("FR-AGT-02: plan.archive is a person's — an agent's dispatch is refused", async () => {
    const { bus } = await withProduction("proj_archive");
    const { planId } = valueOf<{ planId: string }>(await bus.dispatch("plan.create", { title: "Ad 2", playbookId: "avatar-broll", script: SCRIPT }));
    expect(bus.listCommands({ agentVisible: true }).map((d) => d.name)).not.toContain("plan.archive");
    for (const source of ["agent", "plugin"] as const) {
      expect(await bus.dispatch("plan.archive", { planId, archived: true }, { source })).toMatchObject({ ok: false, error: { code: "REJECTED", message: "Only a person can archive a plan in the app." } });
    }
    expect(valueOf<{ total: number }>(await bus.dispatch("plan.list", {})).total).toBe(1);

    expect(valueOf(await bus.dispatch("plan.archive", { planId, archived: true }, { source: "ui" }))).toEqual({ ok: true });
    expect(valueOf(await bus.dispatch("plan.list", {}))).toEqual({ plans: [], total: 0, hiddenArchived: 1 }); // archive hides…
    expect(valueOf<{ plans: { archived: boolean }[] }>(await bus.dispatch("plan.list", { includeArchived: true })).plans).toMatchObject([{ archived: true }]);
    expect(valueOf<{ plan: Plan }>(await bus.dispatch("plan.get", { planId })).plan.archived).toBe(true); // …and deletes nothing
    expect(valueOf(await bus.dispatch("plan.archive", { planId, archived: false }, { source: "keyboard" }))).toEqual({ ok: true });
    expect(valueOf<{ total: number }>(await bus.dispatch("plan.list", {})).total).toBe(1);
  });

  it("FR-PLN-01: parseScriptText reads hook / body / CTA headings, a text without headings, and the first line", () => {
    const s = parseScriptText("Hook 1: Your hair is thinning. It is not your fault!\n\nH2\nWhat if it grew back?\n\nBody\nMeet the serum. It works at the root.\nCTA:\nTap the link.", "brief.docx");
    expect(s.source).toBe("brief.docx");
    expect(s.firstLine).toBe("Hook 1: Your hair is thinning. It is not your fault!");
    expect(s.confirmedAt).toBeUndefined(); // the script gate starts waiting
    expect(s.sections).toEqual([
      { id: "H1", label: "Hook 1", kind: "hook" },
      { id: "H2", label: "Hook 2", kind: "hook" },
      { id: "B", label: "Body", kind: "body" },
      { id: "CTA", label: "CTA", kind: "cta" },
    ]);
    expect(s.lines.map((l) => [l.id, l.section, l.text])).toEqual([
      ["H1-L01", "H1", "Your hair is thinning."],
      ["H1-L02", "H1", "It is not your fault!"],
      ["H2-L01", "H2", "What if it grew back?"],
      ["B-L01", "B", "Meet the serum."],
      ["B-L02", "B", "It works at the root."],
      ["CTA-L01", "CTA", "Tap the link."],
    ]);
    // "Hook:" without a number takes the next one; "B" is the body
    const short = parseScriptText("Hook:\nOne.\nHook:\nTwo.\nB:\nThree.", "x.txt");
    expect(short.sections.map((x) => x.id)).toEqual(["H1", "H2", "B"]);
    expect(short.lines.map((l) => l.id)).toEqual(["H1-L01", "H2-L01", "B-L01"]);
    // no headings: the whole text is one body section, a line per sentence (and per line of text)
    const plain = parseScriptText("\n\n  First line here. Second one?  \nThird", "notes.txt");
    expect(plain.firstLine).toBe("First line here. Second one?");
    expect(plain.sections).toEqual([{ id: "B", label: "Body", kind: "body" }]);
    expect(plain.lines.map((l) => [l.id, l.text])).toEqual([
      ["B-L01", "First line here."],
      ["B-L02", "Second one?"],
      ["B-L03", "Third"],
    ]);
  });
});
