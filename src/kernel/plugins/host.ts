/**
 * The plugin host (Phase 7, P7.1, J1). Holds every registered plugin, builds
 * one PluginContext per plugin over INJECTED adapters (the kernel imports no
 * store, no React, no Tauri), and guarantees the citizenship contract (I13):
 *
 *   - every registration made through a ctx is tracked; `deactivate` runs the
 *     author's Deactivate first, then every disposer in reverse, each contained;
 *   - a throw in `activate` marks the plugin `failed`, emits `plugin.failed`,
 *     logs the error under the plugin's channel, cleans up what it had
 *     registered so far — and boot continues with the next plugin;
 *   - `executeNode` runs a plugin node type's executor inside a kernel run that
 *     the kernel finishes whatever the executor does (done / failed / cancelled).
 */
import { KernelError, toKernelError, type KernelErrorLike } from "../protocol/errors";
import { assertEventName, type EventName } from "../protocol/events";
import { COMMAND_NAME_RE, type CommandSpec } from "../protocol/commands";
import { PluginManifestSchema, type PluginManifest, type PluginRecord, type PluginTrust } from "../protocol/manifests";
import type { CommandHandler } from "../commands/bus";
import { registerDataType, unregisterDataType } from "../registry/dataTypes";
import { registerNodeType, unregisterNodeType } from "../registry/nodeTypes";
import { registerExecutor, executorFor } from "../registry/executors";
import { registerOverlay, registerPanel, registerTab } from "../registry/ui";
import { registerSettingsSection } from "../registry/settingsSections";
import { registerTheme } from "../registry/themes";
import type { Activate, BlobAccess, Deactivate, HostDeps, NodeLikeForExecutor, PluginContext, RunHandle } from "./context";

export type PluginStatusKind = "registered" | "active" | "failed" | "disabled";

export interface PluginStatus extends PluginRecord {
  status: PluginStatusKind;
  error?: KernelErrorLike;
}

export interface PluginHost {
  /** Validate + remember a plugin (settings specs are registered at once so Settings can show them even when disabled). */
  register(manifest: PluginManifest, activate: Activate, opts?: { trust?: PluginTrust; origin?: "bundled" | "appData"; enabled?: boolean }): void;
  /** Activate every enabled plugin in registration order; a failure never stops the next one. */
  activateAll(): Promise<void>;
  activate(id: string): Promise<void>;
  deactivate(id: string): Promise<void>;
  list(): PluginStatus[];
  contextOf(id: string): PluginContext | undefined;
  /** Run a plugin node type's executor inside a kernel run under the owning plugin's id. */
  executeNode(node: NodeLikeForExecutor): Promise<void>;
  /** Tests only. */
  reset(): void;
}

interface Entry {
  record: PluginRecord;
  activate: Activate;
  status: PluginStatusKind;
  error?: KernelErrorLike;
  ctx?: PluginContext;
  disposers: (() => void)[];
  deactivateFn?: Deactivate;
}

export function createPluginHost(deps: HostDeps): PluginHost {
  const entries = new Map<string, Entry>();

  const channel = (id: string) => ({
    debug: (text: string, detail?: string) => deps.log("debug", id, text, detail, { pluginId: id }),
    info: (text: string, detail?: string) => deps.log("info", id, text, detail, { pluginId: id }),
    warn: (text: string, detail?: string) => deps.log("warn", id, text, detail, { pluginId: id }),
    error: (text: string, detail?: string) => deps.log("error", id, text, detail, { pluginId: id }),
  });

  function runDisposers(e: Entry): void {
    for (const d of e.disposers.splice(0).reverse()) {
      try {
        d();
      } catch (err) {
        deps.log("warn", e.record.manifest.id, "a disposer threw during deactivate", toKernelError(err).detail, { pluginId: e.record.manifest.id });
      }
    }
  }

  function buildContext(e: Entry): PluginContext {
    const m = e.record.manifest;
    const id = m.id;
    const ns = m.namespace;
    const log = channel(id);
    const track = (d: () => void) => {
      e.disposers.push(d);
      return d;
    };

    const startRun = (kind: string, label: string, opts?: { nodeId?: string; canvasId?: string }): RunHandle => {
      const r = deps.runs.createRun({ kind, label, pluginId: id, nodeId: opts?.nodeId, canvasId: opts?.canvasId });
      const ac = new AbortController();
      deps.runs.attachCancel(r.runId, () => ac.abort());
      const move = (to: "running" | "done" | "failed" | "cancelled", err?: unknown) => {
        try {
          deps.runs.transition(r.runId, to, err);
        } catch {
          /* already finished — the kernel keeps the first terminal state */
        }
      };
      move("running");
      return {
        runId: r.runId,
        signal: ac.signal,
        progress: (pct, note) => deps.runs.progress(r.runId, pct, note),
        done: () => move(ac.signal.aborted ? "cancelled" : "done"),
        fail: (err) => {
          const ke = toKernelError(err);
          if (ac.signal.aborted) {
            move("cancelled");
            return;
          }
          log.error(ke.message, ke.detail);
          move("failed", ke);
        },
        onCancel: (cb) => ac.signal.addEventListener("abort", cb, { once: true }),
      };
    };

    const ctx: PluginContext = {
      id,
      namespace: ns,
      manifest: m,
      log,
      commands: {
        register(spec, handler) {
          const name = spec.name.includes(".") ? spec.name : `${ns}.${spec.name}`;
          if (!name.startsWith(`${ns}.`)) {
            throw new KernelError("BAD_COMMAND_NAME", `Plugin "${id}" may only register commands under "${ns}." — not "${spec.name}".`, `Name it ${ns}.${spec.name.split(".").pop()}.`);
          }
          if (!COMMAND_NAME_RE.test(name)) throw new KernelError("BAD_COMMAND_NAME", `"${name}" is not a valid command name.`, "Use namespace.verbObject, camelCase on both sides.");
          track(deps.bus.registerCommand({ ...(spec as CommandSpec<unknown, unknown>), name }, handler as CommandHandler<unknown, unknown>));
        },
        dispatch: (name, params) => deps.bus.dispatch(name, params, { source: "plugin", pluginId: id, ctx: { pluginId: id } }),
        has: (name) => deps.bus.getSpec(name) !== undefined,
      },
      events: {
        on: (pattern, cb) => track(deps.hub.on(pattern, cb)),
        emit(name, payload) {
          assertEventName(name);
          if (!name.startsWith(`${ns}.`)) {
            throw new KernelError("BAD_EVENT_NAME", `Plugin "${id}" may only emit "${ns}.*" events — not "${name}".`, `Emit ${ns}.${name.split(".").pop()} instead; core events are the kernel's.`);
          }
          deps.hub.emit(name as EventName, payload, { pluginId: id });
        },
      },
      runs: { start: startRun },
      tabs: { add: (t) => void track(registerTab({ ...t, pluginId: id })) },
      ui: {
        toast: (msg, level) => deps.toast(msg, level),
        overlay: (oid, component) => void track(registerOverlay({ id: oid, component, pluginId: id })),
      },
      panels: { add: (p) => void track(registerPanel({ ...p, pluginId: id })) },
      nodeTypes: {
        register(manifest, components, executor) {
          registerNodeType(manifest);
          track(() => unregisterNodeType(manifest.id));
          for (const [name, comp] of Object.entries(components)) track(deps.nodeComponents.register(name, comp));
          if (executor) track(registerExecutor(manifest.id, executor, id));
        },
      },
      dataTypes: {
        register(dm) {
          registerDataType(dm);
          track(() => unregisterDataType(dm.id));
        },
      },
      themes: { register: (t) => void track(registerTheme({ ...t, pluginId: id })) },
      settings: {
        get: (key) => deps.settings.get(id, key),
        set: (key, value) => deps.settings.set(id, key, value),
        require: (key) => deps.settings.require(id, key),
        onChange: (cb) => track(deps.settings.onChange((pid, key) => pid === id && cb(key))),
      },
      settingsSections: { add: (s) => void track(registerSettingsSection({ ...s, pluginId: id })) },
      media: deps.media,
      storageBlobs(prefix): BlobAccess {
        const legacy = deps.legacyBlobPrefixes?.[id] ?? [];
        if (!prefix.startsWith(`${id}:`) && !legacy.includes(prefix)) {
          throw new KernelError("REJECTED", `Plugin "${id}" may not use blob prefix "${prefix}".`, `Use "${id}:<name>:" — the host allow-lists legacy prefixes for core plugins only.`);
        }
        const check = (key: string) => {
          if (!key.startsWith(prefix)) throw new KernelError("REJECTED", `Key "${key}" is outside the prefix "${prefix}".`, "storageBlobs(prefix) is namespaced: every key must start with the prefix.");
        };
        return {
          async get(key) {
            check(key);
            return deps.blobs.get(key);
          },
          async set(key, blob) {
            check(key);
            await deps.blobs.set(key, blob);
          },
          async delete(key) {
            check(key);
            await deps.blobs.delete(key);
          },
        };
      },
      kernel: { getRuns: deps.kernel.getRuns, getSnapshot: deps.kernel.getSnapshot },
    };
    return ctx;
  }

  async function activateEntry(e: Entry): Promise<void> {
    const id = e.record.manifest.id;
    if (e.status === "active") return;
    if (!e.record.enabled) {
      e.status = "disabled";
      return;
    }
    const ctx = buildContext(e);
    e.ctx = ctx;
    e.error = undefined;
    try {
      const r = await e.activate(ctx);
      if (typeof r === "function") e.deactivateFn = r;
      e.status = "active";
      deps.hub.emit("plugin.activated", { pluginId: id, version: e.record.manifest.version }, { pluginId: id });
    } catch (err) {
      const ke = toKernelError(err);
      e.status = "failed";
      e.error = ke.toJSON();
      e.ctx = undefined;
      runDisposers(e);
      deps.log("error", id, `plugin "${e.record.manifest.name}" failed to activate: ${ke.message}`, ke.detail, { pluginId: id });
      deps.hub.emit("plugin.failed", { pluginId: id, error: ke.toJSON() }, { pluginId: id });
    }
  }

  const host: PluginHost = {
    register(manifest, activate, opts = {}) {
      const r = PluginManifestSchema.safeParse(manifest);
      if (!r.success) {
        throw new KernelError("BAD_MANIFEST", `Plugin manifest "${String((manifest as { id?: unknown }).id)}" is invalid.`, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
      }
      if (entries.has(r.data.id)) throw new KernelError("BAD_MANIFEST", `A plugin with id "${r.data.id}" is already registered.`, "Plugin ids are global.");
      const enabled = opts.enabled ?? true;
      entries.set(r.data.id, {
        record: { manifest: r.data, trust: opts.trust ?? "core", origin: opts.origin ?? "bundled", enabled },
        activate,
        status: enabled ? "registered" : "disabled",
        disposers: [],
      });
      deps.settings.registerSettings(r.data.id, r.data.name, r.data.contributes.settings ?? []);
    },

    async activateAll() {
      for (const e of entries.values()) await activateEntry(e);
    },

    async activate(id) {
      const e = entries.get(id);
      if (!e) throw new KernelError("NOT_FOUND", `No plugin "${id}".`, `Registered: ${[...entries.keys()].join(", ") || "none"}.`);
      await activateEntry(e);
    },

    async deactivate(id) {
      const e = entries.get(id);
      if (!e) throw new KernelError("NOT_FOUND", `No plugin "${id}".`);
      if (e.status !== "active") return;
      try {
        await e.deactivateFn?.();
      } catch (err) {
        deps.log("warn", id, "deactivate() threw", toKernelError(err).detail, { pluginId: id });
      }
      e.deactivateFn = undefined;
      runDisposers(e);
      e.ctx = undefined;
      e.status = "registered";
      deps.hub.emit("plugin.deactivated", { pluginId: id }, { pluginId: id });
    },

    list: () => [...entries.values()].map((e) => ({ ...e.record, status: e.status, ...(e.error ? { error: e.error } : {}) })),

    contextOf: (id) => entries.get(id)?.ctx,

    async executeNode(node) {
      const ex = executorFor(node.type);
      if (!ex) throw new KernelError("NOT_FOUND", `No executor for node type "${node.type}".`, "Only node types registered by a plugin with an executor run through the host; core generators use the engine.");
      const e = entries.get(ex.pluginId);
      const ctx = e?.ctx;
      if (!e || !ctx || e.status !== "active") throw new KernelError("NOT_AVAILABLE", `Plugin "${ex.pluginId}" is not active.`, "Enable it in Settings → Plugins.");
      const run = ctx.runs.start(`${ctx.namespace}.execute`, `${e.record.manifest.name}: ${node.id}`, { nodeId: node.id });
      try {
        await ex.fn({ node, run, ctx });
        run.done();
      } catch (err) {
        run.fail(err);
      }
    },

    reset() {
      entries.clear();
    },
  };
  return host;
}
