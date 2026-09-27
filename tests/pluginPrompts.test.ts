/**
 * Phase 7, P7.5.2 — the Prompts plugin: its commands register through the
 * host, the picker request lives in its store behind prompts.openPicker, a
 * pick commits through the bus (one undo step), and disabling the plugin in
 * code removes the tab and the commands (the gate's "disable prompts").
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createSettingsService } from "../src/kernel/services/settings";
import { listOverlays, listTabs, resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { registerCoreCommands } from "../src/commands/registerCore";
import { registerCorePlugins } from "../src/plugins/registerCore";
import * as prompts from "../src/plugins/prompts";
import { usePrompts } from "../src/plugins/prompts/store";
import { canvasStore } from "../src/state/canvasStore";
import { SCHEMA_VERSION } from "../src/types";

function boot(disabled: Set<string>) {
  const bus = createCommandBus({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
  registerCoreCommands(bus); // installs the real hooks — the availability stub goes back on top (like runs.test)
  bus.setHooks({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
  const hub = createEventHub();
  const toasts: string[] = [];
  const host = createPluginHost({
    bus,
    hub,
    runs: createRunRegistry({ hub }),
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: (m) => toasts.push(m),
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    legacyBlobPrefixes: { prompts: ["promptimg:"] },
    nodeComponents: { register: () => () => {} },
  });
  registerCorePlugins(host, [prompts], disabled);
  return { bus, host, toasts };
}

beforeEach(() => {
  resetUi();
  resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
  usePrompts.setState({ picker: null });
  canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c1", name: "c", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
});

describe("the Prompts plugin", () => {
  it("activates: tab + one overlay + four namespaced commands; openPicker sets the store, closePicker clears it, a pick commits with one snapshot", async () => {
    const { bus, host } = boot(new Set());
    await host.activateAll();
    expect(host.list()[0]).toMatchObject({ manifest: { id: "prompts" }, status: "active" });
    expect(listTabs().map((t) => t.id)).toEqual(["prompts"]);
    expect(listOverlays().map((o) => o.id)).toEqual(["prompt-picker"]);
    for (const n of ["prompts.sendImageToCanvas", "prompts.pickForGenerator", "prompts.openPicker", "prompts.closePicker"]) expect(bus.getSpec(n), n).toBeDefined();
    expect(bus.getSpec("prompts.openPicker")!.agentVisible).toBe(false);

    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    expect((await bus.dispatch("prompts.openPicker", { genId, kind: "image" })).ok).toBe(true);
    expect(usePrompts.getState().picker).toEqual({ genId, kind: "image" });
    expect((await bus.dispatch("prompts.openPicker", { mp: { docId: "d", mpId: "m" }, kind: "video" })).ok).toBe(true);
    expect(usePrompts.getState().picker).toEqual({ mp: { docId: "d", mpId: "m" }, kind: "video" });
    expect(await bus.dispatch("prompts.openPicker", { nope: 1 })).toMatchObject({ ok: false, error: { code: "BAD_PARAMS" } });
    expect((await bus.dispatch("prompts.closePicker", {})).ok).toBe(true);
    expect(usePrompts.getState().picker).toBeNull();

    const before = canvasStore.getState().past.length;
    expect((await bus.dispatch("prompts.pickForGenerator", { genId, text: "a cat" })).ok).toBe(true);
    expect((canvasStore.getState().nodes.find((n) => n.id === genId)!.data as { prompt: string }).prompt).toBe("a cat");
    expect(canvasStore.getState().past.length).toBe(before + 1);
    expect(await bus.dispatch("prompts.pickForGenerator", { genId: "nope", text: "x" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await bus.dispatch("prompts.sendImageToCanvas", { promptId: "p_nope", imageId: "i_nope" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("disabled in code: the plugin registers as disabled, no tab, no overlay, no commands — boot completes", async () => {
    const { bus, host } = boot(new Set(["prompts"]));
    await host.activateAll();
    expect(host.list()[0]).toMatchObject({ manifest: { id: "prompts" }, status: "disabled" });
    expect(listTabs()).toEqual([]);
    expect(listOverlays()).toEqual([]);
    expect(bus.getSpec("prompts.openPicker")).toBeUndefined();
    expect(await bus.dispatch("prompts.openPicker", { genId: "g", kind: "image" })).toMatchObject({ ok: false, error: { code: "UNKNOWN_COMMAND" } });
  });

  it("deactivate removes the tab, the overlay and the commands; a second activation brings them back", async () => {
    const { bus, host } = boot(new Set());
    await host.activateAll();
    await host.deactivate("prompts");
    expect(listTabs()).toEqual([]);
    expect(bus.getSpec("prompts.openPicker")).toBeUndefined();
    await host.activate("prompts");
    expect(listTabs().map((t) => t.id)).toEqual(["prompts"]);
    expect(bus.getSpec("prompts.openPicker")).toBeDefined();
  });

  it("docs.setMasterPromptText is the Documents command the picker dispatches for a document (NOT_FOUND on a missing doc)", async () => {
    const { bus } = boot(new Set());
    expect(await bus.dispatch("docs.setMasterPromptText", { docId: "d_nope", mpId: "m", text: "x" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
});
