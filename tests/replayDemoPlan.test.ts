/**
 * The replay demo plan starts from the kit's STRUCTURED script (the controller's ruling on Task L): project.json's
 * sections with the words plan/plan.json keeps per section — so the script gate shows a spoken first line and the
 * kit's own sections exist for the word-for-word check — and falls back to brief/script.txt only when the kit has no
 * structured script. Driven through the real host with the synthetic kit fixture (tests/fixtures/kit-mini), read
 * through the replay plugin's file seam.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import type { Plan } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import * as replay from "../src/plugins/replay";
import { useReplayFs, type ReplayFs } from "../src/plugins/replay/provider";

const FIX = "tests/fixtures/kit-mini";
const read = (p: string): string | undefined => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

/** the fixture kit under a pretend root; `over` replaces a file's text (null = the file is not there) */
function kitFs(root: string, over: Record<string, string | null> = {}): ReplayFs {
  const text = (p: string): string | undefined => {
    if (!p.startsWith(`${root}/`)) return undefined;
    const rel = p.slice(root.length + 1);
    if (rel in over) return over[rel] ?? undefined;
    return read(`${FIX}/${rel}`);
  };
  return {
    readTextFile: async (p) => {
      const t = text(p);
      if (t === undefined) throw new Error(`no file ${p}`);
      return t;
    },
    readFile: async (p) => new TextEncoder().encode(text(p) ?? ""),
    exists: async (p) => text(p) !== undefined,
  };
}

let disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers.splice(0).reverse()) d();
});

let seq = 0;
async function world(over: Record<string, string | null> = {}) {
  resetUi();
  resetSurfaces();
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: "proj_demo" }) });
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
    project: { current: () => "proj_demo", subscribe: () => () => {} },
  });
  host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  host.register(replay.manifest, replay.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  disposers.push(() => void host.deactivate("replay"), () => void host.deactivate("production"));
  const root = `/kits/mini-${++seq}`;
  disposers.push(useReplayFs(kitFs(root, over)));
  await settings.set("replay", "sourcePath", root);
  const demo = async (): Promise<Plan> => {
    const made = await bus.dispatch("replay.newDemoPlan", {}, { source: "agent" });
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    const got = await bus.dispatch("plan.get", { planId: (made.value as { planId: string }).planId }, { source: "agent" });
    if (!got.ok) throw new Error(JSON.stringify(got.error));
    return (got.value as { plan: Plan }).plan;
  };
  return { bus, root, demo };
}

describe("the replay demo plan's script", () => {
  it("FR-BRF-03: replay.newDemoPlan builds the script from the kit's structured script, else brief/script.txt", async () => {
    const w = await world();
    const plan = await w.demo();
    expect(plan.script.source).toBe(`${w.root}/plan/plan.json`);
    // the kit's own sections, as project.json names them (the body is B1, not a parsed "B")
    expect(plan.script.sections).toEqual([
      { id: "H1", label: "Hook 1", kind: "hook" },
      { id: "H2", label: "Hook 2", kind: "hook" },
      { id: "B1", label: "Body", kind: "body" },
    ]);
    // each section's words from plan/plan.json, one line per sentence; the first line is spoken, not a heading
    expect(plan.script.lines.map((l) => [l.id, l.section, l.text])).toEqual([
      ["H1-L01", "H1", "This is the first sample hook."],
      ["H1-L02", "H1", "It has two sentences."],
      ["H2-L01", "H2", "A second sample hook."],
      ["B1-L01", "B1", "The sample body line."],
    ]);
    expect(plan.script.firstLine).toBe("This is the first sample hook.");
    expect(plan.script.confirmedAt).toBeUndefined(); // it still waits at the script gate for a person
    const stage = await w.bus.dispatch("plan.stage", { planId: plan.id }, { source: "agent" });
    expect(stage.ok && (stage.value as { script: { firstLine: string } }).script.firstLine).toBe("This is the first sample hook.");

    // a kit without a structured script falls back to its brief/script.txt
    const flat = await world({ "plan/plan.json": JSON.stringify({ schema: "plan/1", broll: { slots: "plan/broll/plan_slots.json" } }) });
    const fromText = await flat.demo();
    expect(fromText.script.source).toBe(`${flat.root}/brief/script.txt`);
    expect(fromText.script.firstLine).toBe("Hook 1");
    expect(fromText.script.sections.map((s) => s.id)).toEqual(["H1", "H2", "B"]);
  });

  it("plan.create takes a structured script and refuses an empty one", async () => {
    const w = await world();
    const ok = await w.bus.dispatch("plan.create", { title: "T", playbookId: "broll-voiceover", script: { source: "kit", sections: [{ id: "P1", label: "Part 1", kind: "body", text: "One. Two." }] } }, { source: "agent" });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const empty = await w.bus.dispatch("plan.create", { title: "T", playbookId: "broll-voiceover", script: { source: "kit", sections: [{ id: "P1", label: "Part 1", kind: "body", text: "  " }] } }, { source: "agent" });
    expect(empty).toMatchObject({ ok: false, error: { code: "BAD_PARAMS", message: "The script is empty." } });
  });
});
