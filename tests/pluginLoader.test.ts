/**
 * Phase 8 gate — the installed-plugins story.
 * Part 1 (Task 1): the persisted state store (`broll-kernel` → `plugins`).
 * Later tasks append: discovery/consent/enable-disable/reload (Task 3),
 * install (folder/zip with zip-slip guards) and uninstall (Task 4), the
 * storm-theme example fixture end-to-end (Task 7).
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { KernelError } from "../src/kernel/protocol/errors";
import type { EventEnvelope } from "../src/kernel/protocol/events";
import type { PluginManifest } from "../src/kernel/protocol/manifests";
import { createPluginHost } from "../src/kernel/plugins/host";
import type { PluginContext, SettingsAccess } from "../src/kernel/plugins/context";
import { createInstalledPluginsService, type PluginFs } from "../src/kernel/plugins/installed";
import { listTabs, resetUi } from "../src/kernel/registry/ui";
import { resetSettingsSections } from "../src/kernel/registry/settingsSections";
import { resetExecutors } from "../src/kernel/registry/executors";
import { resetThemes } from "../src/kernel/registry/themes";
import { closeKernelDb } from "../src/kernel/services/kernelDb";
import { createIdbPluginStatePersistence, type InstalledRecord, type PluginStatePersistence } from "../src/kernel/services/pluginStateIdb";

const rec = (over: Partial<InstalledRecord> = {}): InstalledRecord => ({
  id: "storm-theme",
  version: "1.0.0",
  enabled: false,
  consentedVersion: null,
  declinedVersion: null,
  installedAt: 1725000000000,
  tombstone: false,
  ...over,
});

describe("installed-plugin state persistence (broll-kernel v3, plugins store)", () => {
  afterEach(async () => {
    await closeKernelDb();
    indexedDB.deleteDatabase("broll-kernel");
  });

  it("round-trips put/getAll/delete keyed by the plugin id", async () => {
    const state = createIdbPluginStatePersistence();
    expect(await state.getAll()).toEqual([]);
    await state.put(rec());
    await state.put(rec({ id: "weather-gen", enabled: true, consentedVersion: "1.0.0" }));
    const all = await state.getAll();
    expect(all.map((r) => r.id).sort()).toEqual(["storm-theme", "weather-gen"]);
    // put with the same id overwrites, never duplicates
    await state.put(rec({ enabled: true, consentedVersion: "1.0.0" }));
    const again = await state.getAll();
    expect(again).toHaveLength(2);
    expect(again.find((r) => r.id === "storm-theme")).toMatchObject({ enabled: true, consentedVersion: "1.0.0" });
    await state.delete("weather-gen");
    expect((await state.getAll()).map((r) => r.id)).toEqual(["storm-theme"]);
  });

  it("survives a restart (a fresh persistence over the same database sees the records)", async () => {
    await createIdbPluginStatePersistence().put(rec({ declinedVersion: "1.0.0" }));
    await closeKernelDb();
    const later = createIdbPluginStatePersistence();
    expect(await later.getAll()).toEqual([rec({ declinedVersion: "1.0.0" })]);
  });
});

// ---------------------------------------------------------------------------
// Task 3 — the installed-plugins service over an in-memory fs + fake importer
// ---------------------------------------------------------------------------

const GOOD: PluginManifest = {
  id: "good-plugin",
  namespace: "goodPlugin",
  name: "Good",
  author: "Tester",
  version: "1.0.0",
  apiVersion: 1,
  contributes: { tabs: [{ id: "good-tab", title: "Good" }] },
};

const goodFiles = (version = "1.0.0"): Record<string, string> => ({
  "/appdata/plugins/good-plugin/plugin.json": JSON.stringify({ ...GOOD, version }),
  "/appdata/plugins/good-plugin/ui/bundle.js": "MOD:good",
  "/appdata/plugins/good-plugin/docs/index.md": "---\nname: bcv-plugin-good\ndescription: Good things.\n---\n\n# Good\n",
  "/appdata/plugins/good-plugin/docs/references/extra.md": "# Extra\n",
});

function memFs(initial: Record<string, string>): PluginFs & { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map(Object.entries(initial));
  const dirs = new Set<string>(["/appdata"]);
  const addParents = (p: string) => {
    const parts = p.split("/");
    for (let i = 2; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  };
  for (const p of files.keys()) addParents(p);
  const readTextFile = async (p: string) => {
    const v = files.get(p);
    if (v === undefined) throw new Error(`no such file: ${p}`);
    return v;
  };
  return {
    files,
    dirs,
    pluginsDir: async () => "/appdata/plugins",
    join: (...parts) => parts.join("/"),
    exists: async (p) => files.has(p) || dirs.has(p),
    mkdir: async (p) => {
      addParents(`${p}/x`);
      dirs.add(p);
    },
    readDir: async (p) => {
      if (!dirs.has(p)) throw new Error(`no such dir: ${p}`);
      const prefix = `${p}/`;
      const names = new Map<string, boolean>();
      for (const f of files.keys()) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        names.set(rest.split("/")[0], rest.includes("/") || names.get(rest.split("/")[0]) === true);
      }
      for (const d of dirs) {
        if (!d.startsWith(prefix)) continue;
        const rest = d.slice(prefix.length);
        if (rest && !rest.includes("/")) names.set(rest, true);
      }
      return [...names.entries()].map(([name, isDirectory]) => ({ name, isDirectory }));
    },
    readTextFile,
    readFile: async (p) => new TextEncoder().encode(await readTextFile(p)),
    writeFile: async (p, bytes) => {
      addParents(p);
      files.set(p, new TextDecoder().decode(bytes));
    },
    copyFile: async (from, to) => {
      addParents(to);
      files.set(to, await readTextFile(from));
    },
  };
}

function memState(initial: InstalledRecord[] = []): PluginStatePersistence & { map: Map<string, InstalledRecord> } {
  const map = new Map(initial.map((r) => [r.id, { ...r }]));
  return {
    map,
    getAll: async () => [...map.values()].map((r) => ({ ...r })),
    put: async (r) => void map.set(r.id, { ...r }),
    delete: async (id) => void map.delete(id),
  };
}

const fakeSettings = (): SettingsAccess => ({
  registerSettings: () => {},
  unregisterSettings: () => {},
  get: () => undefined,
  set: async () => {},
  require: () => {
    throw new KernelError("CONFIG_MISSING", "not set");
  },
  onChange: () => () => {},
});

interface ModInstance {
  activated: number;
  deactivated: number;
}

function loaderHarness(files: Record<string, string>, opts: { records?: InstalledRecord[]; noFs?: boolean } = {}) {
  const fs = opts.noFs ? null : memFs(files);
  const state = memState(opts.records);
  const bus = createCommandBus();
  const hub = createEventHub({ guardPayloads: true });
  const runs = createRunRegistry({ hub });
  const events: EventEnvelope[] = [];
  hub.on("*", (e) => events.push(e));
  const logs: { level: string; tag: string; text: string; detail?: string }[] = [];
  const log = (level: "debug" | "info" | "warn" | "error", tag: string, text: string, detail?: string) => void logs.push({ level, tag, text, detail });
  const host = createPluginHost({
    bus,
    hub,
    runs,
    media: createMediaService(),
    settings: fakeSettings(),
    kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
    log,
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  const instances: ModInstance[] = [];
  const importBundle = async (code: string) => {
    if (code === "MOD:good") {
      const inst: ModInstance = { activated: 0, deactivated: 0 };
      instances.push(inst);
      return {
        activate(ctx: PluginContext) {
          inst.activated++;
          ctx.tabs.add({ id: "good-tab", title: "Good", component: {} });
        },
        deactivate() {
          inst.deactivated++;
        },
      };
    }
    if (code === "MOD:noactivate") return { answer: 42 };
    throw new Error(`SyntaxError in bundle (${code})`);
  };
  const svc = createInstalledPluginsService({ fs, importBundle, host, state, hub, log, toast: () => {}, settings: { clearPlugin: async () => {} } });
  return { svc, fs, state, host, hub, events, logs, instances };
}

describe("installed-plugins service — discovery, consent, enable/disable, reload (P8.1/P8.2, K1-K4)", () => {
  beforeEach(() => {
    resetUi();
    resetSettingsSections();
    resetExecutors();
    resetThemes();
  });

  it("creates the plugins dir on first boot and narrates it once; an empty dir loads nothing", async () => {
    const h = loaderHarness({});
    expect(h.svc.available()).toBe(true);
    await h.svc.discover();
    expect(h.logs.filter((l) => l.text.includes("no plugins dir yet"))).toMatchObject([{ level: "info" }]);
    expect(h.svc.list()).toEqual([]);
    expect(h.host.list()).toEqual([]);
    await h.svc.discover();
    expect(h.logs.filter((l) => l.text.includes("no plugins dir yet"))).toHaveLength(1);
  });

  it("every broken folder is contained and narrated; the good plugin still loads (disabled, needs consent); plugin.installed fires once", async () => {
    const h = loaderHarness({
      ...goodFiles(),
      "/appdata/plugins/bad-id/plugin.json": JSON.stringify({ ...GOOD, id: "Bad Id" }),
      "/appdata/plugins/not-json/plugin.json": "{oops",
      "/appdata/plugins/no-bundle/plugin.json": JSON.stringify({ ...GOOD, id: "no-bundle" }),
      "/appdata/plugins/wrong-name/plugin.json": JSON.stringify({ ...GOOD, id: "elsewhere" }),
      "/appdata/plugins/wrong-name/ui/bundle.js": "MOD:good",
    });
    await h.svc.discover();
    const byId = Object.fromEntries(h.svc.list().map((p) => [p.id, p]));
    expect(byId["good-plugin"]).toMatchObject({ needsConsent: true, declined: false, manifest: { version: "1.0.0" } });
    expect(byId["good-plugin"].problem).toBeUndefined();
    expect(byId["bad-id"].problem?.code).toBe("BAD_MANIFEST");
    expect(byId["not-json"].problem?.code).toBe("BAD_MANIFEST");
    expect(byId["no-bundle"].problem).toMatchObject({ code: "NOT_FOUND", detail: expect.stringContaining("ui/bundle.js") });
    expect(byId["wrong-name"].problem).toMatchObject({ code: "BAD_MANIFEST", message: expect.stringContaining("elsewhere") });
    expect(byId["bad-id"].needsConsent).toBe(false); // a broken plugin is never offered for consent
    // the host knows only the loadable one — registered DISABLED behind consent, trusted, appData
    expect(h.host.list().map((p) => [p.manifest.id, p.status, p.trust, p.origin])).toEqual([["good-plugin", "disabled", "trusted", "appData"]]);
    expect(listTabs()).toEqual([]);
    expect(h.instances).toHaveLength(0); // NOTHING was imported — no code before consent
    expect(
      h.logs
        .filter((l) => l.level === "error")
        .map((l) => l.tag)
        .sort(),
    ).toEqual(["bad-id", "no-bundle", "not-json", "wrong-name"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.events.filter((e) => e.name === "plugin.installed").map((e) => e.payload)).toEqual([{ pluginId: "good-plugin", version: "1.0.0", origin: "appData" }]);
    expect([...h.state.map.keys()]).toEqual(["good-plugin"]); // records only for loadable folders
  });

  it("consent accept → enabled + active + persisted; the tab appears; the module was imported exactly then", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    expect(h.instances).toHaveLength(0);
    await h.svc.consent("good-plugin", true);
    expect(h.host.list()[0].status).toBe("active");
    expect(listTabs().map((t) => t.id)).toEqual(["good-tab"]);
    expect(h.state.map.get("good-plugin")).toMatchObject({ enabled: true, consentedVersion: "1.0.0", declinedVersion: null });
    expect(h.svc.list()[0]).toMatchObject({ needsConsent: false, declined: false });
    expect(h.instances).toHaveLength(1);
    expect(h.instances[0].activated).toBe(1);
  });

  it("a bundle that fails to import or lacks an activate export fails at ENABLE time, contained — never at discovery", async () => {
    const h = loaderHarness({
      "/appdata/plugins/broken-bundle/plugin.json": JSON.stringify({ ...GOOD, id: "broken-bundle" }),
      "/appdata/plugins/broken-bundle/ui/bundle.js": "MOD:kaput",
      "/appdata/plugins/no-activate/plugin.json": JSON.stringify({ ...GOOD, id: "no-activate" }),
      "/appdata/plugins/no-activate/ui/bundle.js": "MOD:noactivate",
    });
    await h.svc.discover();
    expect(h.svc.list().every((p) => p.problem === undefined && p.needsConsent)).toBe(true);
    expect(h.instances).toHaveLength(0);
    await h.svc.consent("broken-bundle", true);
    expect(h.host.list().find((p) => p.manifest.id === "broken-bundle")).toMatchObject({ status: "failed", error: { code: "BAD_MANIFEST", detail: expect.stringContaining("SyntaxError") } });
    await h.svc.consent("no-activate", true);
    expect(h.host.list().find((p) => p.manifest.id === "no-activate")).toMatchObject({ status: "failed", error: { code: "BAD_MANIFEST", message: expect.stringContaining("activate") } });
  });

  it("decline → persisted and inert; a fresh boot over the same state does not ask again for the same version", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    await h.svc.consent("good-plugin", false);
    expect(h.state.map.get("good-plugin")).toMatchObject({ enabled: false, declinedVersion: "1.0.0" });
    expect(listTabs()).toEqual([]);
    resetUi();
    const h2 = loaderHarness(goodFiles(), { records: [...h.state.map.values()] });
    await h2.svc.discover();
    expect(h2.svc.list()[0]).toMatchObject({ needsConsent: false, declined: true });
    expect(h2.host.list()[0].status).toBe("disabled");
    expect(h2.instances).toHaveLength(0);
  });

  it("a NEW version on disk re-asks consent and stays off until accepted", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    resetUi();
    const h2 = loaderHarness(goodFiles("1.1.0"), { records: [...h.state.map.values()] });
    await h2.svc.discover();
    expect(h2.svc.list()[0]).toMatchObject({ needsConsent: true, record: { version: "1.1.0", consentedVersion: "1.0.0" } });
    expect(h2.host.list()[0].status).toBe("disabled");
    expect(listTabs()).toEqual([]);
    await h2.svc.consent("good-plugin", true);
    expect(h2.host.list()[0].status).toBe("active");
    expect(h2.state.map.get("good-plugin")).toMatchObject({ consentedVersion: "1.1.0" });
  });

  it("enable/disable round-trip persists and survives a reboot; enabling an unconsented plugin is refused", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    await expect(h.svc.setEnabled("good-plugin", true)).rejects.toMatchObject({ code: "REJECTED", message: expect.stringContaining("consent") });
    await h.svc.consent("good-plugin", true);
    await h.svc.setEnabled("good-plugin", false);
    expect(h.host.list()[0].status).toBe("disabled");
    expect(h.state.map.get("good-plugin")?.enabled).toBe(false);
    expect(listTabs()).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.events.some((e) => e.name === "plugin.disabled")).toBe(true);
    resetUi();
    const h2 = loaderHarness(goodFiles(), { records: [...h.state.map.values()] });
    await h2.svc.discover();
    expect(h2.host.list()[0].status).toBe("disabled");
    expect(h2.svc.list()[0].needsConsent).toBe(false); // consent stands — it is just switched off
    await h2.svc.setEnabled("good-plugin", true);
    expect(h2.host.list()[0].status).toBe("active");
    expect(listTabs().map((t) => t.id)).toEqual(["good-tab"]);
    await expect(h.svc.setEnabled("nope", true)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("reload imports a FRESH module: the old deactivate ran, the new activate ran, one host entry, the tab is back", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    expect(h.instances).toHaveLength(1);
    await h.svc.reload("good-plugin");
    expect(h.instances).toHaveLength(2);
    expect(h.instances[0]).toEqual({ activated: 1, deactivated: 1 });
    expect(h.instances[1]).toEqual({ activated: 1, deactivated: 0 });
    expect(h.host.list().filter((p) => p.manifest.id === "good-plugin")).toMatchObject([{ status: "active" }]);
    expect(listTabs().map((t) => t.id)).toEqual(["good-tab"]);
  });

  it("tombstoned records are hidden and never loaded", async () => {
    const h = loaderHarness(goodFiles(), { records: [rec({ id: "good-plugin", tombstone: true })] });
    await h.svc.discover();
    expect(h.svc.list()).toEqual([]);
    expect(h.host.list()).toEqual([]);
    expect(h.instances).toHaveLength(0);
  });

  it("no fs (the browser): available() is false, discover is a no-op", async () => {
    const h = loaderHarness({}, { noFs: true });
    expect(h.svc.available()).toBe(false);
    await h.svc.discover();
    expect(h.svc.list()).toEqual([]);
  });

  it("readDocs returns every markdown under docs/, references included", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    const docs = await h.svc.readDocs("good-plugin");
    expect(docs.map((d) => d.path)).toEqual(["docs/index.md", "docs/references/extra.md"]);
    expect(docs[0].markdown).toContain("# Good");
    expect(await h.svc.readDocs("nope")).toEqual([]);
  });
});
