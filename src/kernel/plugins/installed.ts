/**
 * Installed plugins (Phase 8, P8.1/P8.2). Discovers `<appData>/plugins/<id>/`
 * folders — each holding `plugin.json` (a PluginManifest as JSON), a SINGLE
 * self-contained ES module `ui/bundle.js` (no relative or bare imports),
 * `docs/` and `assets/` — validates the manifest with parsePluginManifest,
 * imports the bundle through an INJECTED importer (the app layer uses a
 * blob-URL `import()`, tests use a fake) LAZILY at first activation — a
 * module's top-level code runs at import, so nothing of a plugin executes
 * before the user consents — and drives the plugin host.
 *
 * Consent is per VERSION (K4): a plugin whose manifest version was never
 * accepted registers DISABLED and is flagged `needsConsent`; accepting
 * persists `{ enabled: true, consentedVersion }` in `broll-kernel.plugins`
 * and activates it; declining keeps it listed but inert and is not re-asked
 * until the version changes. Trust v1: everything installed is `trusted`
 * (full ctx) BEHIND that consent — the consent screen says it is arbitrary
 * code (C23).
 *
 * Every per-folder failure is CONTAINED (C29): a bad manifest, a missing or
 * import-failing bundle, a folder/id mismatch each become a `problem` on the
 * listed entry plus one Terminal error line — discovery itself never throws
 * and the next folder still loads.
 *
 * Kernel folder rule: the file system, the importer and the persistence are
 * injected — nothing here imports Tauri, React or a slice.
 */
import { KernelError, toKernelError, type KernelErrorLike } from "../protocol/errors";
import { parsePluginManifest, type PluginManifest } from "../protocol/manifests";
import type { EventHub } from "../events/hub";
import type { Activate, Deactivate, HostDeps, ToastLevel } from "./context";
import type { PluginHost } from "./host";
import type { InstalledRecord, PluginStatePersistence } from "../services/pluginStateIdb";
import type { SettingsService } from "../services/settings";

/** The file system the loader needs — Tauri fs in the app, an in-memory map in tests, null in the browser. */
export interface PluginFs {
  /** "<appData>/plugins" — resolved, NOT created (discover() creates it) */
  pluginsDir(): Promise<string>;
  join(...parts: string[]): string;
  exists(path: string): Promise<boolean>;
  /** recursive */
  mkdir(path: string): Promise<void>;
  readDir(path: string): Promise<{ name: string; isDirectory: boolean }[]>;
  readTextFile(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  /** recursive; ABSENT when fs:allow-remove is not granted — uninstall then tombstones instead (K7) */
  remove?(path: string): Promise<void>;
}

/** Turns bundle source code into its module namespace (app: blob-URL import; tests: a fake). */
export type BundleImporter = (code: string, id: string) => Promise<Record<string, unknown>>;

/** One discovered folder as the UI sees it (broken ones included, tombstones excluded). */
export interface InstalledPlugin {
  id: string;
  dir: string;
  manifest?: PluginManifest;
  record?: InstalledRecord;
  /** the current version was neither accepted nor declined — show the consent screen */
  needsConsent: boolean;
  /** the current version was declined ("Not now") — listed but inert */
  declined: boolean;
  problem?: KernelErrorLike;
}

export interface InstalledPluginsDeps {
  fs: PluginFs | null;
  importBundle: BundleImporter;
  host: PluginHost;
  state: PluginStatePersistence;
  hub: EventHub;
  log: HostDeps["log"];
  toast(msg: string, level?: ToastLevel): void;
  settings: Pick<SettingsService, "clearPlugin">;
  now?(): number;
}

export interface InstalledPluginsService {
  /** Boot: ensure the dir, read every folder, validate, register with the host. Contained — never throws. */
  discover(): Promise<void>;
  list(): InstalledPlugin[];
  /** The consent screen's answer. Accept = persist + enable + activate; decline = persist, stays inert. */
  consent(id: string, accept: boolean): Promise<void>;
  /** Settings → Plugins toggle. Enabling an unconsented version is refused — consent first. */
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** Dev hot reload: unregister, re-read the folder, import a FRESH module, re-activate if enabled. */
  reload(id: string): Promise<void>;
  /** Every markdown under the plugin's docs/ (the Docs Hub source for installed plugins). */
  readDocs(id: string): Promise<{ path: string; markdown: string }[]>;
  /** false in the browser — installed plugins need the desktop app (K16). */
  available(): boolean;
  /** Tests only. */
  reset(): void;
}

export function createInstalledPluginsService(deps: InstalledPluginsDeps): InstalledPluginsService {
  const plugins = new Map<string, InstalledPlugin>();
  const now = deps.now ?? Date.now;
  const log = deps.log;

  const hostHas = (id: string) => deps.host.list().some((p) => p.manifest.id === id);
  const installedIds = () => `Installed: ${[...plugins.keys()].join(", ") || "none"}.`;

  const consented = (p: InstalledPlugin) => p.manifest !== undefined && p.record?.consentedVersion === p.manifest.version;

  function flags(p: InstalledPlugin): void {
    const v = p.manifest?.version;
    p.declined = v !== undefined && p.record?.declinedVersion === v;
    p.needsConsent = p.manifest !== undefined && !consented(p) && !p.declined && !p.problem;
  }

  async function ensureDir(): Promise<string | null> {
    if (!deps.fs) return null;
    const dir = await deps.fs.pluginsDir();
    if (!(await deps.fs.exists(dir))) {
      await deps.fs.mkdir(dir);
      log("info", "plugins", `no plugins dir yet — created ${dir}`);
    }
    return dir;
  }

  /** Read ONE folder, validate, import, register. Broken = listed with `problem` + one error line. */
  async function loadOne(pluginsDir: string, name: string): Promise<void> {
    const fs = deps.fs!;
    const dir = fs.join(pluginsDir, name);
    const entry: InstalledPlugin = { id: name, dir, needsConsent: false, declined: false };
    try {
      const manifestPath = fs.join(dir, "plugin.json");
      if (!(await fs.exists(manifestPath))) {
        throw new KernelError("BAD_MANIFEST", `Plugin folder "${name}" has no plugin.json.`, `Expected ${manifestPath} — the manifest is the folder's identity card.`);
      }
      let raw: unknown;
      try {
        raw = JSON.parse(await fs.readTextFile(manifestPath));
      } catch (e) {
        throw new KernelError("BAD_MANIFEST", `plugin.json of "${name}" is not valid JSON.`, toKernelError(e).message);
      }
      const parsed = parsePluginManifest(raw);
      if (!parsed.ok) throw parsed.error;
      const m = parsed.value;
      if (m.id !== name) {
        throw new KernelError("BAD_MANIFEST", `Plugin folder "${name}" must be named after its id "${m.id}".`, `Rename ${dir} so the folder name and the manifest id match — storage keys and the Terminal channel use the id.`);
      }
      entry.manifest = m;

      const existing = (await deps.state.getAll()).find((r) => r.id === m.id);
      if (existing?.tombstone) return; // uninstalled without folder removal — hidden, never loaded

      const bundlePath = fs.join(dir, "ui", "bundle.js");
      if (!(await fs.exists(bundlePath))) {
        throw new KernelError("NOT_FOUND", `Plugin "${m.id}" has no ui/bundle.js.`, `Expected ${bundlePath}. The bundle must be ONE self-contained ES module — no relative or bare imports (they cannot resolve from the loader).`);
      }

      // the persisted record: created on FIRST sight of a loadable folder (that is the plugin.installed moment)
      let record = existing;
      if (!record) {
        record = { id: m.id, version: m.version, enabled: false, consentedVersion: null, declinedVersion: null, installedAt: now(), tombstone: false };
        await deps.state.put(record);
        deps.hub.emit("plugin.installed", { pluginId: m.id, version: m.version, origin: "appData" }, { pluginId: m.id });
      } else if (record.version !== m.version) {
        record = { ...record, version: m.version };
        await deps.state.put(record);
      }
      entry.record = record;

      flags(entry);
      const enabled = record.enabled && consented(entry);
      // the bundle is imported LAZILY inside activate — no plugin code runs before consent (C23);
      // an import failure or a missing activate export fails the ACTIVATION, contained by the host (C29)
      const lazyActivate: Activate = async (ctx) => {
        let mod: Record<string, unknown>;
        try {
          mod = await deps.importBundle(await fs.readTextFile(bundlePath), m.id);
        } catch (e) {
          throw new KernelError("BAD_MANIFEST", `The bundle of "${m.id}" failed to import.`, toKernelError(e).message);
        }
        if (typeof mod.activate !== "function") {
          throw new KernelError("BAD_MANIFEST", `The bundle of "${m.id}" does not export an activate function.`, "export function activate(ctx) { ... } — see the author quickstart in the Docs Hub.");
        }
        const r = await (mod.activate as Activate)(ctx);
        if (typeof r === "function") return r;
        if (typeof mod.deactivate === "function") return mod.deactivate as Deactivate;
      };
      deps.host.register(m, lazyActivate, { trust: "trusted", origin: "appData", enabled });
    } catch (err) {
      const ke = toKernelError(err);
      entry.problem = ke.toJSON();
      flags(entry);
      log("error", name, `installed plugin "${name}" skipped: ${ke.message}`, ke.detail, { pluginId: name });
    }
    plugins.set(entry.id, entry);
  }

  const svc: InstalledPluginsService = {
    async discover() {
      if (!deps.fs) return;
      try {
        const dir = await ensureDir();
        if (!dir) return;
        const found = (await deps.fs.readDir(dir)).filter((e) => e.isDirectory);
        for (const e of found) {
          if (plugins.has(e.name) && hostHas(e.name)) continue; // already loaded (idempotent discover)
          await loadOne(dir, e.name);
        }
        const listed = svc.list();
        const broken = listed.filter((p) => p.problem).length;
        if (listed.length) log("info", "plugins", `${listed.length} installed plugin${listed.length === 1 ? "" : "s"} found — ${listed.length - broken} ok${broken ? `, ${broken} broken (see the lines above)` : ""}`);
      } catch (err) {
        const ke = toKernelError(err);
        log("error", "plugins", `could not read the plugins folder: ${ke.message}`, ke.detail);
      }
    },

    list: () => [...plugins.values()].sort((a, b) => a.id.localeCompare(b.id)),

    async consent(id, accept) {
      const p = plugins.get(id);
      if (!p) throw new KernelError("NOT_FOUND", `No installed plugin "${id}".`, installedIds());
      if (!p.manifest || !p.record || p.problem) throw new KernelError("REJECTED", `"${id}" cannot be enabled — it is broken.`, p.problem?.detail ?? "Fix the folder and reload it.");
      const v = p.manifest.version;
      p.record = accept ? { ...p.record, enabled: true, consentedVersion: v, declinedVersion: null } : { ...p.record, enabled: false, declinedVersion: v };
      await deps.state.put(p.record);
      flags(p);
      await deps.host.setEnabled(id, accept);
    },

    async setEnabled(id, enabled) {
      const p = plugins.get(id);
      if (!p) throw new KernelError("NOT_FOUND", `No installed plugin "${id}".`, installedIds());
      if (!p.manifest || !p.record || p.problem) throw new KernelError("REJECTED", `"${id}" cannot be toggled — it is broken.`, p.problem?.detail ?? "Fix the folder and reload it.");
      if (enabled && !consented(p)) {
        throw new KernelError("REJECTED", `Plugin "${id}" needs consent first.`, "Open Settings → Plugins and review what it adds — enabling runs its code.");
      }
      p.record = { ...p.record, enabled };
      await deps.state.put(p.record);
      await deps.host.setEnabled(id, enabled);
    },

    async reload(id) {
      const p = plugins.get(id);
      if (!p) throw new KernelError("NOT_FOUND", `No installed plugin "${id}".`, installedIds());
      if (!deps.fs) throw new KernelError("NOT_AVAILABLE", "Installed plugins need the desktop app.");
      if (hostHas(id)) await deps.host.unregister(id);
      plugins.delete(id);
      await loadOne(await deps.fs.pluginsDir(), id);
      const np = plugins.get(id);
      if (np && !np.problem && np.record?.enabled && consented(np)) await deps.host.activate(id);
      log("info", id, `reloaded — ${np?.problem ? `broken: ${np.problem.message}` : `version ${np?.manifest?.version}, ${deps.host.list().find((x) => x.manifest.id === id)?.status ?? "not registered"}`}`, undefined, { pluginId: id });
    },

    async readDocs(id) {
      const p = plugins.get(id);
      const fs = deps.fs;
      if (!p || !fs) return [];
      const out: { path: string; markdown: string }[] = [];
      const walk = async (dir: string, rel: string): Promise<void> => {
        if (!(await fs.exists(dir))) return;
        for (const e of await fs.readDir(dir)) {
          if (e.isDirectory) await walk(fs.join(dir, e.name), `${rel}${e.name}/`);
          else if (e.name.endsWith(".md")) out.push({ path: `${rel}${e.name}`, markdown: await fs.readTextFile(fs.join(dir, e.name)) });
        }
      };
      await walk(fs.join(p.dir, "docs"), "docs/");
      out.sort((a, b) => a.path.localeCompare(b.path));
      return out;
    },

    available: () => deps.fs !== null,

    reset() {
      plugins.clear();
    },
  };
  return svc;
}
