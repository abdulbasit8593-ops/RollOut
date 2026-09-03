/**
 * Declarative settings (Phase 7, P7.2, J5). A plugin's manifest declares
 * `contributes.settings: SettingSpec[]`; that ONE list drives the form the
 * Settings tab renders, the storage (`broll-kernel` `settings`, key
 * `<pluginId>.<key>`; secrets in the SecretStore), the runtime accessors and
 * the canonical error: `require(pluginId, key)` throws
 *
 *   KernelError { code: "CONFIG_MISSING", message: "Weather needs "API key" to be set.",
 *                 detail: "Set it in Settings → Plugins → Weather → API key. (setting: weather.apiKey)" }
 *
 * A secret VALUE never leaves this module except through `require` (the
 * executor that needs it): `get` answers undefined for a secret, `describe`
 * says only whether it is set, `settings.changed` carries the key, never the
 * value. Persistence and the secret store are injected (the kernel never opens
 * a database itself here) — tests use the in-memory pair.
 */
import { KernelError } from "../protocol/errors";
import type { SettingSpec } from "../protocol/manifests";
import type { SettingsAccess } from "../plugins/context";
import { createMemorySecretStore, type SecretStore } from "./secrets";

export interface SettingsPersistence {
  /** every stored `<pluginId>.<key>` → value */
  load(): Promise<Record<string, unknown>>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export interface SettingsDeps {
  persistence: SettingsPersistence;
  secrets: SecretStore;
  emit?: (name: "settings.changed", payload: { pluginId: string; key: string }) => void;
}

export interface PluginSettingsDescription {
  pluginId: string;
  pluginName: string;
  specs: SettingSpec[];
  /** effective non-secret values (stored, else the default) */
  values: Record<string, unknown>;
  /** secret keys → whether a value is stored */
  secretsSet: Record<string, boolean>;
}

export interface SettingsService extends SettingsAccess {
  /** Read the store once (idempotent; later registrations hydrate on their own and are awaited by the next load()). */
  load(): Promise<void>;
  has(pluginId: string, key: string): boolean;
  /** MIGRATIONS ONLY: the raw persisted value under `<pluginId>.<key>` —
   *  no spec lookup, no default fill, never secrets; `undefined` = never
   *  written. Exists for namespace moves (FP1-1: kernel.flow* carry-over),
   *  where the old namespace has no registered specs any more. */
  rawStored(pluginId: string, key: string): unknown;
  describe(pluginId?: string): PluginSettingsDescription[];
  specOf(pluginId: string, key: string): SettingSpec | undefined;
  /** Forget one secret; the plugin sees CONFIG_MISSING until it is set again. */
  clearSecret(pluginId: string, key: string): Promise<void>;
  /** Forget the plugin's specs (Settings stops rendering its form). Call clearPlugin FIRST when values should go too — without specs the secret keys cannot be enumerated. */
  unregisterSettings(pluginId: string): void;
  /** Delete one plugin's stored values (uninstall); its secrets only when asked. */
  clearPlugin(pluginId: string, opts: { secrets: boolean }): Promise<void>;
  /** Forget every non-secret value; secrets too when asked (factory reset). */
  clearAll(opts: { secrets: boolean }): Promise<void>;
  /** Run `fn` (a factory reset that may delete the fallback store) and write the cached secrets back afterwards. */
  withSecretsPreserved<T>(fn: () => Promise<T>): Promise<T>;
  /** true when the secret store is the OS keychain */
  isSecure(): boolean;
  /** Tests / wiring: swap the adapters (before load). */
  configure(deps: Partial<SettingsDeps>): void;
  /** Tests only. */
  reset(): void;
}

/** In-memory persistence (tests, and the default before wiring). */
export function createMemorySettingsPersistence(): SettingsPersistence {
  const m = new Map<string, unknown>();
  return {
    load: async () => Object.fromEntries(m),
    put: async (k, v) => void m.set(k, v),
    delete: async (k) => void m.delete(k),
    clear: async () => m.clear(),
  };
}

const service = (pluginId: string) => `bcv/${pluginId}`;
const storageKey = (pluginId: string, key: string) => `${pluginId}.${key}`;

function checkValue(spec: SettingSpec, value: unknown): void {
  const bad = (what: string) =>
    new KernelError("BAD_PARAMS", `"${spec.label}" needs ${what}.`, `Setting ${spec.key} is of type ${spec.type}${spec.options ? ` (${spec.options.join(" | ")})` : ""}.`);
  switch (spec.type) {
    case "string":
      if (typeof value !== "string") throw bad("a string");
      return;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) throw bad("a number");
      return;
    case "boolean":
      if (typeof value !== "boolean") throw bad("true or false");
      return;
    case "enum":
      if (typeof value !== "string" || !spec.options?.includes(value)) throw bad(`one of ${(spec.options ?? []).join(", ")}`);
      return;
    case "secret":
      if (typeof value !== "string" || value.length === 0) throw bad("a non-empty string");
      return;
  }
}

export function createSettingsService(init: Partial<SettingsDeps> = {}): SettingsService {
  const deps: SettingsDeps = { persistence: init.persistence ?? createMemorySettingsPersistence(), secrets: init.secrets ?? createMemorySecretStore(), emit: init.emit };
  const specs = new Map<string, { name: string; specs: SettingSpec[] }>();
  const values = new Map<string, unknown>(); // non-secrets, by storage key
  const secretCache = new Map<string, string>(); // secrets read for require(), by storage key
  const listeners = new Set<(pluginId: string, key: string) => void>();
  let loaded = false;
  const pending: Promise<void>[] = [];

  async function hydrateSecrets(pluginId: string): Promise<void> {
    const entry = specs.get(pluginId);
    if (!entry) return;
    for (const spec of entry.specs) {
      if (spec.type !== "secret") continue;
      const k = storageKey(pluginId, spec.key);
      try {
        const v = await deps.secrets.get(service(pluginId), spec.key);
        if (v === null) secretCache.delete(k);
        else secretCache.set(k, v);
      } catch (e) {
        // a keychain hiccup (a Rust Err, a blocked database) must never stop boot: the secret reads as unset
        secretCache.delete(k);
        console.warn(`[settings] could not read secret ${k} — treated as unset`, e);
      }
    }
  }

  function spec(pluginId: string, key: string): { spec: SettingSpec; name: string } {
    const entry = specs.get(pluginId);
    const s = entry?.specs.find((x) => x.key === key);
    if (!entry || !s) {
      throw new KernelError("NOT_FOUND", `No setting "${key}" for plugin "${pluginId}".`, entry ? `Its settings are: ${entry.specs.map((x) => x.key).join(", ") || "none"}.` : "The plugin is not registered (or declares no settings).");
    }
    return { spec: s, name: entry.name };
  }

  function notify(pluginId: string, key: string): void {
    for (const l of [...listeners]) {
      try {
        l(pluginId, key);
      } catch (e) {
        console.warn("[settings] a listener threw", e);
      }
    }
    deps.emit?.("settings.changed", { pluginId, key });
  }

  const svc: SettingsService = {
    registerSettings(pluginId, pluginName, list) {
      specs.set(pluginId, { name: pluginName, specs: [...list] });
      if (loaded) pending.push(hydrateSecrets(pluginId)); // never rejects (see hydrateSecrets)
    },

    async load() {
      if (!loaded) {
        try {
          const stored = await deps.persistence.load();
          for (const [k, v] of Object.entries(stored)) values.set(k, v);
        } catch (e) {
          console.warn("[settings] could not read the settings store — defaults apply until the next successful load", e);
        }
        loaded = true;
        for (const pluginId of specs.keys()) pending.push(hydrateSecrets(pluginId));
      }
      while (pending.length) await pending.shift();
    },

    get(pluginId, key) {
      const { spec: s } = spec(pluginId, key);
      if (s.type === "secret") return undefined;
      const k = storageKey(pluginId, key);
      return (values.has(k) ? values.get(k) : s.default) as never;
    },

    has(pluginId, key) {
      const { spec: s } = spec(pluginId, key);
      const k = storageKey(pluginId, key);
      if (s.type === "secret") return secretCache.has(k);
      const v = values.has(k) ? values.get(k) : s.default;
      return v !== undefined && v !== null && v !== "";
    },

    rawStored(pluginId, key) {
      const k = storageKey(pluginId, key);
      return values.has(k) ? values.get(k) : undefined;
    },

    async set(pluginId, key, value, opts = {}) {
      const { spec: s } = spec(pluginId, key);
      checkValue(s, value);
      if (s.dangerous && value === s.dangerous.when && opts.confirm !== s.dangerous.confirmWord) {
        throw new KernelError("REJECTED", `"${s.label}" needs the confirm word to be set to ${JSON.stringify(value)}.`, `${s.dangerous.warning} (confirm: "${s.dangerous.confirmWord}")`);
      }
      const k = storageKey(pluginId, key);
      if (s.type === "secret") {
        await deps.secrets.set(service(pluginId), key, value as string);
        secretCache.set(k, value as string);
      } else {
        values.set(k, value);
        await deps.persistence.put(k, value);
      }
      notify(pluginId, key);
    },

    require(pluginId, key) {
      const { spec: s, name } = spec(pluginId, key);
      const k = storageKey(pluginId, key);
      const v = s.type === "secret" ? secretCache.get(k) : values.has(k) ? values.get(k) : s.default;
      if (v === undefined || v === null || v === "") {
        throw new KernelError("CONFIG_MISSING", `${name} needs "${s.label}" to be set.`, `Set it in Settings → Plugins → ${name} → ${s.label}. The node cannot run without it. (setting: ${pluginId}.${key})`);
      }
      return v as never;
    },

    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    describe(pluginId) {
      const ids = pluginId ? [pluginId] : [...specs.keys()];
      return ids
        .filter((id) => specs.has(id))
        .map((id) => {
          const entry = specs.get(id)!;
          const vals: Record<string, unknown> = {};
          const secretsSet: Record<string, boolean> = {};
          for (const s of entry.specs) {
            if (s.type === "secret") secretsSet[s.key] = secretCache.has(storageKey(id, s.key));
            else vals[s.key] = svc.get(id, s.key);
          }
          return { pluginId: id, pluginName: entry.name, specs: entry.specs.map((s) => ({ ...s })), values: vals, secretsSet };
        });
    },

    specOf: (pluginId, key) => specs.get(pluginId)?.specs.find((x) => x.key === key),

    unregisterSettings(pluginId) {
      specs.delete(pluginId);
    },

    async clearPlugin(pluginId, opts) {
      const entry = specs.get(pluginId);
      const prefix = `${pluginId}.`;
      for (const k of [...values.keys()]) {
        if (k.startsWith(prefix)) {
          values.delete(k);
          await deps.persistence.delete(k);
        }
      }
      if (opts.secrets) {
        for (const s of entry?.specs ?? []) {
          if (s.type !== "secret") continue;
          try {
            await deps.secrets.delete(service(pluginId), s.key);
          } catch (e) {
            console.warn(`[settings] could not delete secret ${pluginId}.${s.key}`, e);
          }
        }
        for (const k of [...secretCache.keys()]) if (k.startsWith(prefix)) secretCache.delete(k);
      }
      for (const s of entry?.specs ?? []) if (opts.secrets || s.type !== "secret") notify(pluginId, s.key);
    },

    async clearSecret(pluginId, key) {
      const { spec: s } = spec(pluginId, key);
      if (s.type !== "secret") throw new KernelError("REJECTED", `"${s.label}" is not a secret.`, "Only secrets are cleared one by one; clearAll handles the rest.");
      await deps.secrets.delete(service(pluginId), key);
      secretCache.delete(storageKey(pluginId, key));
      notify(pluginId, key);
    },

    async clearAll(opts) {
      values.clear();
      await deps.persistence.clear();
      if (opts.secrets) {
        for (const [id, entry] of specs) {
          for (const s of entry.specs) if (s.type === "secret") await deps.secrets.delete(service(id), s.key);
        }
        secretCache.clear();
      }
      for (const [id, entry] of specs) for (const s of entry.specs) if (opts.secrets || s.type !== "secret") notify(id, s.key);
    },

    async withSecretsPreserved(fn) {
      const kept = [...secretCache.entries()];
      const result = await fn();
      // the keychain is untouched by a database delete; the fallback store lived in the deleted database — write it back
      for (const [k, v] of kept) {
        const dot = k.indexOf(".");
        const pluginId = k.slice(0, dot);
        const key = k.slice(dot + 1);
        try {
          await deps.secrets.set(service(pluginId), key, v);
        } catch (e) {
          console.warn(`[settings] could not restore secret ${k} after the reset`, e);
        }
      }
      return result;
    },

    isSecure: () => deps.secrets.secure,

    configure(next) {
      Object.assign(deps, next);
    },

    reset() {
      specs.clear();
      values.clear();
      secretCache.clear();
      listeners.clear();
      loaded = false;
      pending.length = 0;
    },
  };
  return svc;
}

/** The app's one settings service; src/state/settingsWiring.ts injects the real adapters before boot. */
export const settingsService: SettingsService = createSettingsService();
