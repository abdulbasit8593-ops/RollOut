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
import { zipSync, strToU8 } from "fflate";
import { createInstalledPluginsService, docsEligible, extractPluginZip, INSTALL_CAPS, type PluginFs } from "../src/kernel/plugins/installed";
import { listTabs, resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { resetSettingsSections } from "../src/kernel/registry/settingsSections";
import { resetExecutors } from "../src/kernel/registry/executors";
import { activeTheme, applyTheme, getTheme, listThemes, resetThemes } from "../src/kernel/registry/themes";
import { registerBuiltInThemes } from "../src/theme/themes";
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
  contributes: { tabs: [{ id: "good-tab", title: "Good" }], docs: { entry: "docs/index.md", title: "Good" } },
};

const goodFiles = (version = "1.0.0"): Record<string, string> => ({
  "/appdata/plugins/good-plugin/plugin.json": JSON.stringify({ ...GOOD, version }),
  "/appdata/plugins/good-plugin/ui/bundle.js": "MOD:good",
  "/appdata/plugins/good-plugin/docs/index.md": "---\nname: bcv-plugin-good\ndescription: Good things.\n---\n\n# Good\n",
  "/appdata/plugins/good-plugin/docs/references/extra.md": "# Extra\n",
});

function memFs(initial: Record<string, string | Uint8Array>): PluginFs & { files: Map<string, string | Uint8Array>; dirs: Set<string> } {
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
    return typeof v === "string" ? v : new TextDecoder().decode(v);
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
    readFile: async (p) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`no such file: ${p}`);
      return typeof v === "string" ? new TextEncoder().encode(v) : v;
    },
    writeFile: async (p, bytes) => {
      addParents(p);
      files.set(p, bytes);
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

function loaderHarness(files: Record<string, string | Uint8Array>, opts: { records?: InstalledRecord[]; noFs?: boolean; withRemove?: boolean; importReal?: boolean } = {}) {
  const fs = opts.noFs ? null : memFs(files);
  if (fs && opts.withRemove) {
    fs.remove = async (p: string) => {
      for (const f of [...fs.files.keys()]) if (f === p || f.startsWith(`${p}/`)) fs.files.delete(f);
      for (const d of [...fs.dirs]) if (d === p || d.startsWith(`${p}/`)) fs.dirs.delete(d);
    };
  }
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
    if (opts.importReal && code.includes("export function activate")) {
      // Node's import() cannot take a blob URL, so the fixture bundle is evaluated the plain way:
      // strip the single `export` keyword and hand back { activate } — the shape a real import gives.
      return new Function(`${code.replace("export function activate", "function activate")}\nreturn { activate };`)() as Record<string, unknown>;
    }
    throw new Error(`SyntaxError in bundle (${code})`);
  };
  const cleared: [string, { secrets: boolean }][] = [];
  const toasts: string[] = [];
  const svc = createInstalledPluginsService({ fs, importBundle, host, state, hub, log, toast: (msg) => void toasts.push(msg), settings: { clearPlugin: async (id, o) => void cleared.push([id, o]) } });
  return { svc, fs, state, host, hub, events, logs, instances, cleared, toasts };
}

/** Read a stored file back as text whatever the map holds. */
const text = (fs: { files: Map<string, string | Uint8Array> }, p: string): string => {
  const v = fs.files.get(p);
  if (v === undefined) throw new Error(`no such file: ${p}`);
  return typeof v === "string" ? v : new TextDecoder().decode(v);
};

describe("installed-plugins service — discovery, consent, enable/disable, reload (P8.1/P8.2, K1-K4)", () => {
  beforeEach(() => {
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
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
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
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
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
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
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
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

// ---------------------------------------------------------------------------
// Task 4 — install (folder / zip with the zip-slip guards) and uninstall
// ---------------------------------------------------------------------------

describe("install and uninstall (P8.2, K7/K8)", () => {
  beforeEach(() => {
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    resetSettingsSections();
    resetExecutors();
    resetThemes();
  });

  it("extractPluginZip guards zip-slip, caps and the manifest; ONE wrapper folder is stripped", () => {
    const mk = (name: string) => zipSync({ [name]: strToU8("x"), "plugin.json": strToU8("{}") });
    expect(() => extractPluginZip(mk("../evil.js"))).toThrowError(expect.objectContaining({ code: "REJECTED", message: expect.stringContaining("..") }));
    expect(() => extractPluginZip(mk("/abs.js"))).toThrowError(expect.objectContaining({ code: "REJECTED" }));
    expect(() => extractPluginZip(mk("C:/evil.js"))).toThrowError(expect.objectContaining({ code: "REJECTED" }));
    expect(() => extractPluginZip(mk("a\\..\\b.js"))).toThrowError(expect.objectContaining({ code: "REJECTED" }));
    const big = zipSync({ "plugin.json": strToU8("{}"), "ui/bundle.js": new Uint8Array(INSTALL_CAPS.fileBytes + 1) });
    expect(() => extractPluginZip(big)).toThrowError(expect.objectContaining({ code: "REJECTED", message: expect.stringContaining("too large") }));
    expect(() => extractPluginZip(zipSync({ "readme.md": strToU8("no manifest") }))).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    const ok = extractPluginZip(zipSync({ "storm/plugin.json": strToU8("{}"), "storm/ui/bundle.js": strToU8("m") }));
    expect(ok.stripped).toBe("storm");
    expect(Object.keys(ok.files).sort()).toEqual(["plugin.json", "ui/bundle.js"]);
  });

  it("installs from a folder: files land under the MANIFEST id, consent is asked, plugin.installed fires", async () => {
    const h = loaderHarness({
      "/src/my-copy/plugin.json": JSON.stringify(GOOD),
      "/src/my-copy/ui/bundle.js": "MOD:good",
      "/src/my-copy/docs/index.md": "# Good docs\n",
      "/src/my-copy/assets/a.txt": "asset",
    });
    await h.svc.discover();
    const r = await h.svc.install("/src/my-copy");
    expect(r).toEqual({ id: "good-plugin", version: "1.0.0", replaced: false });
    expect(text(h.fs!, "/appdata/plugins/good-plugin/plugin.json")).toBe(JSON.stringify(GOOD));
    expect(text(h.fs!, "/appdata/plugins/good-plugin/ui/bundle.js")).toBe("MOD:good");
    expect(h.fs!.files.has("/appdata/plugins/good-plugin/docs/index.md")).toBe(true);
    expect(h.fs!.files.has("/appdata/plugins/good-plugin/assets/a.txt")).toBe(true);
    expect(h.svc.list()).toMatchObject([{ id: "good-plugin", needsConsent: true }]);
    expect(h.host.list()).toMatchObject([{ status: "disabled", trust: "trusted", origin: "appData" }]);
    expect(h.instances).toHaveLength(0); // still nothing imported before consent
    expect(h.toasts.some((t) => t.includes("review it in Settings"))).toBe(true);
    await new Promise((res) => setTimeout(res, 0));
    expect(h.events.filter((e) => e.name === "plugin.installed")).toHaveLength(1);
  });

  it("installs from a .zip with a wrapper folder; a slip zip is refused with NOTHING written", async () => {
    const h = loaderHarness({ "/downloads/good.zip": zipSync({ "storm/plugin.json": strToU8(JSON.stringify(GOOD)), "storm/ui/bundle.js": strToU8("MOD:good") }) });
    await h.svc.discover();
    const r = await h.svc.install("/downloads/good.zip");
    expect(r.id).toBe("good-plugin");
    expect(text(h.fs!, "/appdata/plugins/good-plugin/ui/bundle.js")).toBe("MOD:good");
    const h2 = loaderHarness({ "/d/evil.zip": zipSync({ "../evil.js": strToU8("x"), "plugin.json": strToU8(JSON.stringify(GOOD)) }) });
    await h2.svc.discover();
    await expect(h2.svc.install("/d/evil.zip")).rejects.toMatchObject({ code: "REJECTED" });
    expect([...h2.fs!.files.keys()].filter((f) => f.startsWith("/appdata"))).toEqual([]);
    expect(h2.host.list()).toEqual([]);
  });

  it("a second install of the same id is refused without replace; with replace the new version lands and re-asks consent", async () => {
    const h = loaderHarness({
      ...goodFiles(),
      "/src/v2/plugin.json": JSON.stringify({ ...GOOD, version: "2.0.0" }),
      "/src/v2/ui/bundle.js": "MOD:good",
    });
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    await expect(h.svc.install("/src/v2")).rejects.toMatchObject({ code: "ALREADY_INSTALLED", message: expect.stringContaining("already installed") });
    const r = await h.svc.install("/src/v2", { replace: true });
    expect(r).toEqual({ id: "good-plugin", version: "2.0.0", replaced: true });
    expect(text(h.fs!, "/appdata/plugins/good-plugin/plugin.json")).toContain("2.0.0");
    expect(h.instances[0].deactivated).toBe(1); // the running v1 module was torn down
    expect(h.svc.list()).toMatchObject([{ needsConsent: true, record: { consentedVersion: "1.0.0", version: "2.0.0" } }]);
    expect(h.host.list()).toMatchObject([{ status: "disabled" }]); // off until the new version is consented
    expect(listTabs()).toEqual([]);
  });

  it("uninstall with fs.remove: folder + record + host entry + settings gone, secrets kept unless asked, the module deactivated", async () => {
    const h = loaderHarness(goodFiles(), { withRemove: true });
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    const r = await h.svc.uninstall("good-plugin", { forgetSecrets: false });
    expect(r.removed).toBe(true);
    expect([...h.fs!.files.keys()].some((f) => f.includes("good-plugin"))).toBe(false);
    expect(h.state.map.has("good-plugin")).toBe(false);
    expect(h.svc.list()).toEqual([]);
    expect(h.host.list()).toEqual([]);
    expect(listTabs()).toEqual([]);
    expect(h.cleared).toEqual([["good-plugin", { secrets: false }]]);
    expect(h.instances[0].deactivated).toBe(1);
  });

  it("uninstall WITHOUT fs.remove tombstones: hidden now and after a reboot, the folder named for hand deletion; a fresh install revives the id", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    const r = await h.svc.uninstall("good-plugin", { forgetSecrets: true });
    expect(r.removed).toBe(false);
    expect(h.fs!.files.has("/appdata/plugins/good-plugin/plugin.json")).toBe(true);
    expect(h.state.map.get("good-plugin")).toMatchObject({ tombstone: true, enabled: false });
    expect(h.svc.list()).toEqual([]);
    expect(h.host.list()).toEqual([]);
    expect(h.logs.some((l) => l.level === "warn" && l.text.includes("delete it by hand"))).toBe(true);
    expect(h.cleared).toEqual([["good-plugin", { secrets: true }]]);
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    const h2 = loaderHarness({ ...goodFiles(), "/src/fresh/plugin.json": JSON.stringify(GOOD), "/src/fresh/ui/bundle.js": "MOD:good" }, { records: [...h.state.map.values()] });
    await h2.svc.discover();
    expect(h2.svc.list()).toEqual([]); // still tombstoned
    const r2 = await h2.svc.install("/src/fresh");
    expect(r2.replaced).toBe(false);
    expect(h2.svc.list()).toMatchObject([{ id: "good-plugin", needsConsent: true }]); // a clean slate — consent again
    expect(h2.state.map.get("good-plugin")).toMatchObject({ tombstone: false, consentedVersion: null });
  });

  it("no fs (the browser): install and uninstall are NOT_AVAILABLE", async () => {
    const h = loaderHarness({}, { noFs: true });
    await expect(h.svc.install("/x")).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    await expect(h.svc.uninstall("x", { forgetSecrets: false })).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
  });

  it("review round: a broken folder FIXED on disk loads on the next discover; a third discover keeps ONE host entry and ONE plugin.installed", async () => {
    const h = loaderHarness({ "/appdata/plugins/good-plugin/plugin.json": JSON.stringify(GOOD) }); // no bundle yet
    await h.svc.discover();
    expect(h.svc.list()[0].problem?.code).toBe("NOT_FOUND");
    expect(h.host.list()).toEqual([]);
    h.fs!.files.set("/appdata/plugins/good-plugin/ui/bundle.js", "MOD:good");
    await h.svc.discover();
    expect(h.svc.list()[0].problem).toBeUndefined();
    expect(h.host.list()).toHaveLength(1);
    await h.svc.discover();
    expect(h.host.list()).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.events.filter((e) => e.name === "plugin.installed")).toHaveLength(1);
  });

  it("review round: a version DOWNGRADE on disk re-asks consent too (ANY version change does)", async () => {
    const h = loaderHarness(goodFiles("1.1.0"));
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    const h2 = loaderHarness(goodFiles("1.0.0"), { records: [...h.state.map.values()] });
    await h2.svc.discover();
    expect(h2.svc.list()[0]).toMatchObject({ needsConsent: true, record: { version: "1.0.0", consentedVersion: "1.1.0" } });
    expect(h2.host.list()[0].status).toBe("disabled");
  });

  it("review round: installing the plugin ONTO ITSELF (source = destination) survives — files buffer before any delete", async () => {
    const h = loaderHarness(goodFiles(), { withRemove: true });
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    const r = await h.svc.install("/appdata/plugins/good-plugin", { replace: true });
    expect(r).toEqual({ id: "good-plugin", version: "1.0.0", replaced: true });
    expect(text(h.fs!, "/appdata/plugins/good-plugin/ui/bundle.js")).toBe("MOD:good");
    expect(h.fs!.files.has("/appdata/plugins/good-plugin/docs/index.md")).toBe(true);
    expect(h.host.list()).toMatchObject([{ status: "active" }]); // same bytes, same version — the consent stands and it resumes
  });

  it("review round: a SAME-version replace whose bundle bytes CHANGED clears the consent and stays off — new code needs a new yes", async () => {
    const h = loaderHarness({ ...goodFiles(), "/src/tweak/plugin.json": JSON.stringify(GOOD), "/src/tweak/ui/bundle.js": "MOD:good-tweaked" }, { withRemove: true });
    await h.svc.discover();
    await h.svc.consent("good-plugin", true);
    const r = await h.svc.install("/src/tweak", { replace: true });
    expect(r.replaced).toBe(true);
    expect(text(h.fs!, "/appdata/plugins/good-plugin/ui/bundle.js")).toBe("MOD:good-tweaked");
    expect(h.svc.list()[0]).toMatchObject({ needsConsent: true, record: { consentedVersion: null, enabled: false } });
    expect(h.host.list()[0].status).toBe("disabled");
    expect(listTabs()).toEqual([]); // the new code did NOT run
  });

  it("review round: docsEligible — enabled alone is not enough, the CURRENT version must be consented (the Docs Hub filter)", async () => {
    const h = loaderHarness(goodFiles());
    await h.svc.discover();
    expect(docsEligible(h.svc.list()[0])).toBe(false);
    await h.svc.consent("good-plugin", true);
    expect(docsEligible(h.svc.list()[0])).toBe(true);
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    const h2 = loaderHarness(goodFiles("1.1.0"), { records: [...h.state.map.values()] });
    await h2.svc.discover();
    expect(h2.svc.list()[0].record?.enabled).toBe(true); // still flagged on from 1.0.0…
    expect(docsEligible(h2.svc.list()[0])).toBe(false); // …but 1.1.0 was never consented — its docs stay out of the Hub
  });
});

// ---------------------------------------------------------------------------
// Task 7 — the storm-theme example plugin, end to end (THE acceptance fixture)
// ---------------------------------------------------------------------------

const STORM = import.meta.glob("/examples/plugins/storm-theme/**", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the storm-theme example installs end-to-end (P8.2 gate)", () => {
  beforeEach(() => {
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    resetSettingsSections();
    resetExecutors();
    resetThemes();
  });

  it("discover → consent → the theme registers and applies; reload survives; uninstall restores the default", async () => {
    const files: Record<string, string> = {};
    for (const [abs, code] of Object.entries(STORM)) files[abs.replace("/examples/plugins/storm-theme", "/appdata/plugins/storm-theme")] = code;
    expect(Object.keys(files).sort()).toEqual(["/appdata/plugins/storm-theme/docs/index.md", "/appdata/plugins/storm-theme/plugin.json", "/appdata/plugins/storm-theme/ui/bundle.js"]);
    registerBuiltInThemes();
    const h = loaderHarness(files, { withRemove: true, importReal: true });
    await h.svc.discover();
    expect(h.svc.list()).toMatchObject([{ id: "storm-theme", needsConsent: true, manifest: { author: "B-Roll Canvas examples", contributes: { themes: [{ id: "storm" }] } } }]);
    expect(listThemes().map((t) => t.id)).toEqual(["default", "forest"]); // nothing ran yet

    await h.svc.consent("storm-theme", true);
    expect(h.host.list()).toMatchObject([{ status: "active", trust: "trusted", origin: "appData" }]);
    expect(getTheme("storm")).toMatchObject({ pluginId: "storm-theme", tokens: { "--accent": "#5b8cff" } });
    applyTheme("storm");
    expect(activeTheme()).toBe("storm");
    expect(h.logs.some((l) => l.tag === "storm-theme" && l.text.includes("Storm ready"))).toBe(true);

    await h.svc.reload("storm-theme"); // the author's loop: fresh import, theme back, one entry
    expect(activeTheme()).toBe("default"); // the deactivate restored the default paint
    expect(getTheme("storm")).toBeDefined();
    expect(await h.svc.readDocs("storm-theme")).toMatchObject([{ path: "docs/index.md" }]);

    const r = await h.svc.uninstall("storm-theme", { forgetSecrets: false });
    expect(r.removed).toBe(true);
    expect(getTheme("storm")).toBeUndefined();
    expect(activeTheme()).toBe("default");
    expect(h.svc.list()).toEqual([]);
    expect([...h.fs!.files.keys()]).toEqual([]);
  });
});
