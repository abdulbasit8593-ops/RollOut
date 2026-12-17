/**
 * The playbooks (FR-EXT-05): the two bundled playbook files parse and are
 * whole (every stage a part names exists), and a plan PINS the playbook
 * version it started with — a newer version of the same playbook changes
 * new plans, never an old one, also after the store is read back.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { PlaybookSchema, partSpecOf, slotKindOf, type Plan, type Playbook } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { bundledPlaybooks, findPlaybook, latestPlaybook, playbookFaults, registerPlaybook } from "../src/plugins/production/playbooks";

function makeHost() {
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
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
    project: { current: () => "proj_pin", subscribe: () => () => {} },
  });
  return { bus, host };
}

const valueOf = <T>(r: { ok: boolean; value?: unknown; error?: unknown }): T => {
  if (!r.ok) throw new Error(`command failed: ${JSON.stringify(r.error)}`);
  return r.value as T;
};

describe("the bundled playbooks", () => {
  it("every bundled playbook parses and declares every stage their parts name", () => {
    const all = bundledPlaybooks();
    expect(all.map((p) => `${p.id}@${p.version}`)).toEqual(["broll-voiceover@1", "avatar-broll@1", "avatar-broll@2", "animation@1", "drama@1", "revision@1"]);
    expect(bundledPlaybooks()).toBe(all); // parsed once
    for (const pb of all) {
      expect(PlaybookSchema.parse(pb)).toEqual(pb);
      const stages = new Set(pb.stages.map((s) => s.id));
      const groups = new Set(pb.groups.map((g) => g.id));
      for (const kind of pb.slotKinds) {
        expect(groups.has(kind.group), `${pb.id}: ${kind.id} → group ${kind.group}`).toBe(true);
        for (const part of kind.parts) {
          expect(stages.has(part.stage), `${pb.id}: ${kind.id}.${part.kind} → stage ${part.stage}`).toBe(true);
          for (const before of part.after) expect(kind.parts.some((p) => p.kind === before), `${pb.id}: ${kind.id}.${part.kind} after ${before}`).toBe(true);
        }
      }
      expect(playbookFaults(pb)).toEqual([]);
      expect(pb.stages[0].id).toBe("brief"); // the script gate
      expect(pb.stages.at(-1)).toMatchObject({ id: "deliver", gate: false });
      expect(pb.prompt).toEqual({ maxWords: 60, forbid: [] });
      expect(pb.format.aspect).toBe("9:16");
    }

    const vo = findPlaybook("broll-voiceover", 1)!;
    expect(vo).toMatchObject({ label: "B-rolls over a voice-over", category: "broll-only" });
    expect(vo.stages.map((s) => s.id)).toEqual(["brief", "plan", "sheets", "frames", "videos", "cut", "deliver"]);
    expect(vo.slotKinds.map((k) => k.id)).toEqual(["sheet", "broll", "asset"]);
    expect(partSpecOf(vo, "broll", "video")).toMatchObject({ stage: "videos", takes: 1, checks: ["startFrame", "mediaShape", "noSpeech"], after: ["frame"] });
    expect(slotKindOf(vo, "sheet")).toMatchObject({ timed: false, parts: [{ kind: "image", stage: "sheets", takes: 2 }] });

    const av = findPlaybook("avatar-broll", 1)!;
    expect(av).toMatchObject({ label: "AI avatar + b-rolls", category: "avatar-broll" });
    expect(av.stages.map((s) => s.id)).toEqual(["brief", "plan", "cast", "lines", "frames", "videos", "cut", "deliver"]);
    expect(slotKindOf(av, "line")).toMatchObject({ group: "lines", silent: false, timed: true, roles: { accepts: ["master", "cast"] }, parts: [{ kind: "line", stage: "lines", takes: 1, checks: ["mediaShape", "lineWords"] }] });
    expect(partSpecOf(av, "sheet", "image")?.stage).toBe("cast");

    // a playbook whose part names a stage it does not declare is not whole — and is refused at registration
    const broken: Playbook = { ...vo, id: "broken-ad", slotKinds: [{ ...vo.slotKinds[1], parts: [{ kind: "video", stage: "nowhere", takes: 1, checks: [], after: ["frame"] }] }] };
    expect(playbookFaults(broken).join("\n")).toMatch(/nowhere/);
    expect(() => registerPlaybook(broken)).toThrowError(expect.objectContaining({ code: "BAD_PARAMS" }));
    expect(() => registerPlaybook(vo)).toThrowError(expect.objectContaining({ code: "REJECTED" })); // a bundled version is never replaced
  });

  it("FR-EXT-05: an old plan is unchanged by a new playbook version", async () => {
    resetUi();
    resetSurfaces();
    const { bus, host } = makeHost();
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const script = { source: "script.txt", text: "Hook 1: Your hair is thinning.\nBody: Meet the serum." };
    const { planId: oldId } = valueOf<{ planId: string }>(await bus.dispatch("plan.create", { title: "Old ad", playbookId: "broll-voiceover", script }));
    const v1 = latestPlaybook("broll-voiceover")!;
    expect(v1.version).toBe(1);

    const v2 = PlaybookSchema.parse({ ...v1, version: 2, stages: [...v1.stages.slice(0, -1), { id: "captions", label: "Captions" }, v1.stages.at(-1)] });
    const off = registerPlaybook(v2);
    try {
      expect(latestPlaybook("broll-voiceover")!.version).toBe(2);
      expect(findPlaybook("broll-voiceover", 1)).toEqual(v1);

      const old = valueOf<{ plan: Plan }>(await bus.dispatch("plan.get", { planId: oldId })).plan;
      expect(old.playbook.version).toBe(1);
      expect(old.playbook.frozen).toEqual(v1);
      expect(old.playbook.frozen.stages.map((s) => s.id)).not.toContain("captions");

      // a NEW plan pins the newest version; an explicit version still pins the old one
      const { planId: newId } = valueOf<{ planId: string }>(await bus.dispatch("plan.create", { title: "New ad", playbookId: "broll-voiceover", script }));
      const fresh = valueOf<{ plan: Plan }>(await bus.dispatch("plan.get", { planId: newId })).plan;
      expect(fresh.playbook.version).toBe(2);
      expect(fresh.playbook.frozen.stages.map((s) => s.id)).toContain("captions");
      const { planId: pinnedId } = valueOf<{ planId: string }>(await bus.dispatch("plan.create", { title: "Pinned ad", playbookId: "broll-voiceover", version: 1, script }));
      expect(valueOf<{ plan: Plan }>(await bus.dispatch("plan.get", { planId: pinnedId })).plan.playbook.version).toBe(1);

      // read back from the store (a fresh activation, a cold cache): the old plan is still v1
      await host.setEnabled("production", false);
      await host.setEnabled("production", true);
      const reread = valueOf<{ plan: Plan }>(await bus.dispatch("plan.get", { planId: oldId })).plan;
      expect(reread.playbook).toEqual(old.playbook);
    } finally {
      off();
    }
    expect(latestPlaybook("broll-voiceover")!.version).toBe(1);
    const unknown = await bus.dispatch("plan.create", { title: "x", playbookId: "nope", script });
    expect(unknown).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
});
