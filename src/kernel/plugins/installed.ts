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
import { unzipSync } from "fflate";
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

/** May this plugin's docs/ appear in the Docs Hub? Enabled AND the CURRENT version consented — an upgrade awaiting re-consent shows nothing (review round, B2). */
export const docsEligible = (p: InstalledPlugin): boolean => p.manifest?.contributes.docs !== undefined && !p.problem && p.record?.enabled === true && p.record.consentedVersion === p.manifest.version;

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

/** Install limits (K8) — a plugin package is code + a few assets, not a media library. */
export const INSTALL_CAPS = { fileBytes: 20 * 1024 * 1024, totalBytes: 50 * 1024 * 1024, entries: 2000 } as const;

/**
 * Unpack a plugin .zip with the zip-slip guards (K8): no `..` segments, no
 * absolute paths, no drive letters, size and entry caps. A single top-level
 * wrapper folder is stripped when plugin.json sits inside it.
 */
export function extractPluginZip(bytes: Uint8Array): { files: Record<string, Uint8Array>; stripped: string | null } {
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes);
  } catch (e) {
    throw new KernelError("BAD_MANIFEST", "The .zip could not be read.", toKernelError(e).message);
  }
  const entries = Object.entries(raw).filter(([name, data]) => !(name.endsWith("/") && data.length === 0));
  if (entries.length > INSTALL_CAPS.entries) throw new KernelError("REJECTED", `The .zip has too many files (${entries.length}).`, `The cap is ${INSTALL_CAPS.entries} files.`);
  let total = 0;
  let files: Record<string, Uint8Array> = {};
  for (const [name, data] of entries) {
    const norm = name.replaceAll("\\", "/");
    if (norm.split("/").some((s) => s === "..") || norm.startsWith("/") || /^[A-Za-z]:/.test(norm)) {
      throw new KernelError("REJECTED", `The .zip contains an unsafe path: "${name}" (.. and absolute paths are zip-slip).`, "Every entry must be a plain relative path inside the plugin folder.");
    }
    if (data.length > INSTALL_CAPS.fileBytes) throw new KernelError("REJECTED", `"${name}" is too large (${data.length} bytes).`, `The cap is ${INSTALL_CAPS.fileBytes} bytes per file.`);
    total += data.length;
    if (total > INSTALL_CAPS.totalBytes) throw new KernelError("REJECTED", "The .zip is too large.", `The cap is ${INSTALL_CAPS.totalBytes} bytes in total.`);
    files[norm] = data;
  }
  if (Object.keys(files).length === 0) throw new KernelError("BAD_MANIFEST", "The .zip is empty.");
  let stripped: string | null = null;
  if (!files["plugin.json"]) {
    const roots = new Set(Object.keys(files).map((p) => p.split("/")[0]));
    const root = roots.size === 1 ? [...roots][0] : null;
    if (root && files[`${root}/plugin.json`]) {
      stripped = root;
      const inner: Record<string, Uint8Array> = {};
      for (const [p, d] of Object.entries(files)) inner[p.slice(root.length + 1)] = d;
      files = inner;
    }
  }
  if (!files["plugin.json"]) throw new KernelError("BAD_MANIFEST", "The .zip has no plugin.json at its root.", "The manifest must sit at the top of the zip (or inside ONE wrapper folder).");
  return { files, stripped };
}

export interface InstalledPluginsService {
  /** Boot: ensure the dir, read every folder, validate, register with the host. Contained — never throws. */
  discover(): Promise<void>;
  list(): InstalledPlugin[];
  /** The consent screen's answer. Accept = persist + enable + activate; decline = persist, stays inert. */
  consent(id: string, accept: boolean): Promise<void>;
  /** Settings → Plugins toggle. Enabling an unconsented version is refused — consent first. */
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** Install from a folder or a .zip (the path comes from the UI picker). The destination is `<plugins>/<manifest.id>` — the manifest names the folder, not the source. */
  install(path: string, opts?: { replace?: boolean }): Promise<{ id: string; version: string; replaced: boolean }>;
  /** Deactivate, unregister, clear the stored settings (secrets only when asked), then delete the folder — or tombstone it when removal is not granted (K7). */
  uninstall(id: string, opts: { forgetSecrets: boolean }): Promise<{ removed: boolean; dir: string }>;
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
      // announce even when the plugin stays inert, so the Plugins card and the consent screen refresh (review round, A6)
      deps.hub.emit("plugin.installed", { pluginId: id, version: np?.manifest?.version ?? p.manifest?.version ?? "0.0.0", origin: "appData" }, { pluginId: id });
      log("info", id, `reloaded — ${np?.problem ? `broken: ${np.problem.message}` : `version ${np?.manifest?.version}, ${deps.host.list().find((x) => x.manifest.id === id)?.status ?? "not registered"}`}`, undefined, { pluginId: id });
    },

    async install(path, opts = {}) {
      const fs = deps.fs;
      if (!fs) throw new KernelError("NOT_AVAILABLE", "Installed plugins need the desktop app.", "Install works in the Tauri build only — the browser has no file system.");
      const pluginsDir = (await ensureDir())!;

      // 1) gather the source as relative path → bytes (nothing is written yet)
      let files: Record<string, Uint8Array>;
      if (path.toLowerCase().endsWith(".zip")) {
        files = extractPluginZip(await fs.readFile(path)).files;
      } else {
        files = {};
        let total = 0;
        let count = 0;
        const walk = async (dir: string, rel: string): Promise<void> => {
          for (const e of await fs.readDir(dir)) {
            if (e.isDirectory) await walk(fs.join(dir, e.name), `${rel}${e.name}/`);
            else {
              const data = await fs.readFile(fs.join(dir, e.name));
              count += 1;
              total += data.length;
              if (count > INSTALL_CAPS.entries) throw new KernelError("REJECTED", "The folder has too many files.", `The cap is ${INSTALL_CAPS.entries} files.`);
              if (data.length > INSTALL_CAPS.fileBytes) throw new KernelError("REJECTED", `"${rel}${e.name}" is too large (${data.length} bytes).`, `The cap is ${INSTALL_CAPS.fileBytes} bytes per file.`);
              if (total > INSTALL_CAPS.totalBytes) throw new KernelError("REJECTED", "The folder is too large.", `The cap is ${INSTALL_CAPS.totalBytes} bytes in total.`);
              files[`${rel}${e.name}`] = data;
            }
          }
        };
        await walk(path, "");
      }

      // 2) validate the SOURCE manifest before writing anything
      const manifestBytes = files["plugin.json"];
      if (!manifestBytes) throw new KernelError("BAD_MANIFEST", "No plugin.json found.", `${path} is not a plugin package.`);
      let rawJson: unknown;
      try {
        rawJson = JSON.parse(new TextDecoder().decode(manifestBytes));
      } catch (e) {
        throw new KernelError("BAD_MANIFEST", "plugin.json is not valid JSON.", toKernelError(e).message);
      }
      const parsed = parsePluginManifest(rawJson);
      if (!parsed.ok) throw parsed.error;
      const m = parsed.value;
      if (!files["ui/bundle.js"]) throw new KernelError("BAD_MANIFEST", `"${m.id}" has no ui/bundle.js.`, "The bundle must be ONE self-contained ES module — no relative or bare imports.");

      // 3) the destination is named by the MANIFEST id, never by the source folder
      const dest = fs.join(pluginsDir, m.id);
      const already = plugins.get(m.id);
      const replaced = already !== undefined;
      if (replaced && !opts.replace) {
        throw new KernelError("ALREADY_INSTALLED", `"${m.id}" is already installed (version ${already.manifest?.version ?? "unknown"}).`, `Pass replace to overwrite it with ${m.version} — consent is asked again when the version or the code changes.`);
      }
      // a SAME-version replace with different bundle bytes must re-ask consent — the old yes does not cover new code (review round, A3)
      let sameVersionBundleChanged = false;
      if (replaced && already.manifest?.version === m.version && already.record?.consentedVersion === m.version) {
        try {
          sameVersionBundleChanged = (await fs.readTextFile(fs.join(dest, "ui", "bundle.js"))) !== new TextDecoder().decode(files["ui/bundle.js"]);
        } catch {
          sameVersionBundleChanged = true;
        }
      }
      if (hostHas(m.id)) await deps.host.unregister(m.id);
      const oldRecord = (await deps.state.getAll()).find((r) => r.id === m.id);
      if (oldRecord?.tombstone) await deps.state.delete(m.id); // a fresh install revives a tombstoned id with a clean slate
      plugins.delete(m.id);
      if (replaced && fs.remove) {
        try {
          await fs.remove(dest); // no stale files from the previous version
        } catch (e) {
          log("warn", m.id, `could not clean ${dest} before the replace`, toKernelError(e).detail, { pluginId: m.id });
        }
      }

      // 4) write, then 5) load like any discovered folder
      for (const [rel, data] of Object.entries(files)) {
        const parts = rel.split("/");
        await fs.mkdir(parts.length > 1 ? fs.join(dest, ...parts.slice(0, -1)) : dest);
        await fs.writeFile(fs.join(dest, ...parts), data);
      }
      await loadOne(pluginsDir, m.id);
      const p = plugins.get(m.id);
      if (p?.problem) throw new KernelError(p.problem.code, p.problem.message, p.problem.detail);
      if (replaced) deps.hub.emit("plugin.installed", { pluginId: m.id, version: m.version, origin: "appData" }, { pluginId: m.id }); // a first install emits inside loadOne
      if (p?.record && sameVersionBundleChanged) {
        p.record = { ...p.record, enabled: false, consentedVersion: null };
        await deps.state.put(p.record);
        flags(p);
        await deps.host.setEnabled(m.id, false); // the host entry was registered enabled before the reset
      }
      if (p?.record?.enabled && consented(p)) await deps.host.activate(m.id); // an unchanged same-version replace resumes where it was
      const standing = p?.needsConsent ? "waiting for consent in Settings → Plugins" : p?.record?.enabled ? "active" : "disabled";
      log("info", m.id, `installed ${m.id} ${m.version}${replaced ? " (replaced)" : ""} — ${standing}`, undefined, { pluginId: m.id });
      deps.toast(p?.needsConsent ? `Plugin "${m.name}" installed — review it in Settings → Plugins` : `Plugin "${m.name}" ${m.version} installed`);
      return { id: m.id, version: m.version, replaced };
    },

    async uninstall(id, opts) {
      const fs = deps.fs;
      if (!fs) throw new KernelError("NOT_AVAILABLE", "Installed plugins need the desktop app.", "Uninstall works in the Tauri build only.");
      const p = plugins.get(id);
      if (!p) throw new KernelError("NOT_FOUND", `No installed plugin "${id}".`, installedIds());
      // settings first — clearPlugin needs the specs that host.unregister forgets (secrets are enumerated by spec)
      try {
        await deps.settings.clearPlugin(id, { secrets: opts.forgetSecrets });
      } catch (e) {
        log("warn", id, "could not clear the plugin's settings", toKernelError(e).detail, { pluginId: id });
      }
      if (hostHas(id)) await deps.host.unregister(id); // deactivates, its theme restores the default, its specs vanish
      plugins.delete(id);
      let removed = false;
      if (fs.remove) {
        try {
          await fs.remove(p.dir);
          removed = true;
          await deps.state.delete(id);
        } catch (e) {
          log("warn", id, `could not delete ${p.dir} — tombstoned instead`, toKernelError(e).detail, { pluginId: id });
        }
      }
      if (!removed) {
        const record = p.record ?? { id, version: p.manifest?.version ?? "0.0.0", enabled: false, consentedVersion: null, declinedVersion: null, installedAt: now(), tombstone: false };
        await deps.state.put({ ...record, enabled: false, tombstone: true });
        log("warn", "plugins", `"${id}" is uninstalled but its folder stays — delete it by hand: ${p.dir}`, "Folder removal (fs remove) is not granted in this build; the plugin is tombstoned and never loads again.");
      }
      log("info", id, `uninstalled ${id}${opts.forgetSecrets ? " — its secrets were forgotten" : " — its secrets were kept"}`, undefined, { pluginId: id });
      deps.hub.emit("plugin.disabled", { pluginId: id }, { pluginId: id });
      return { removed, dir: p.dir };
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
