/**
 * The plugin host (Phase 7, P7.1, J1). Holds every registered plugin, builds
 * one PluginContext per plugin over INJECTED adapters (the kernel imports no
 * store, no React, no Tauri), and guarantees the citizenship contract (I13):
 *
 *   - every registration made through a ctx is tracked; `deactivate` runs the
 *     author's Deactivate first, then every disposer in reverse, each contained,
 *     then cancels the plugin's still-active runs; a ctx used after that is
 *     refused (NOT_AVAILABLE) — a retained reference cannot leak;
 *   - a throw in `activate` marks the plugin `failed`, emits `plugin.failed`,
 *     logs the error under the plugin's channel, cleans up what it had
 *     registered so far — and boot continues with the next plugin;
 *   - `activate` is a state (`activating`): a deactivate that arrives while it
 *     is pending waits for it and then tears down;
 *   - `executeNode` runs a plugin node type's executor inside a kernel run that
 *     the kernel finishes whatever the executor does (done / failed / cancelled),
 *     and SETTLES the card (settleNodeRun: its `lastRun`, on the canvas captured
 *     at the start) before the run leaves the registry — so the card never shows
 *     a gap between "running" and its outcome.
 */
import { KernelError, toKernelError } from "../protocol/errors";
import { assertEventName, type EventName } from "../protocol/events";
import { COMMAND_NAME_RE, type CommandSpec } from "../protocol/commands";
import { parsePluginManifest, type PluginManifest, type PluginRecord, type PluginTrust } from "../protocol/manifests";
import type { CommandHandler } from "../commands/bus";
import { registerDataType, unregisterDataType } from "../registry/dataTypes";
import { registerNodeType, unregisterNodeType } from "../registry/nodeTypes";
import { registerExecutor, executorFor } from "../registry/executors";
import { registerNodeMenu, registerOverlay, registerPanel, registerSidebarPanel, registerTab } from "../registry/ui";
import { registerKeyActions } from "../registry/keyActions";
import { addBindings as addSurfaceBindings, pushModal as pushSurfaceModal, registerSurface, tabSurfaceId, type Binding } from "../registry/surfaces";
import { registerSettingsSection } from "../registry/settingsSections";
import { registerInspectorPreview, registerInspectorSection } from "../registry/inspectorSections";
import { openPluginDatabase } from "../services/pluginDb";
import { activeTheme, registerTheme } from "../registry/themes";
import { settleNodeRun, type NodeOutcome } from "../runs/nodeOutcome";
import type { Activate, BlobAccess, Deactivate, ExecuteNodeOpts, HostDeps, NodeLikeForExecutor, NodeRunResult, PluginContext, PluginPictureAnswer, PluginStatus, PluginStatusKind, RunHandle, RunStartOpts } from "./context";

/** a host without the picture hook (a small test host): nothing to show, ever */
const NO_PICTURE: PluginPictureAnswer = Object.freeze({ url: null, state: "pending" as const });

export type { PluginStatus, PluginStatusKind } from "./context";

export interface PluginHost {
  /** Validate + remember a plugin (settings specs are registered at once so Settings can show them even when disabled). */
  register(manifest: PluginManifest, activate: Activate, opts?: { trust?: PluginTrust; origin?: "bundled" | "appData"; enabled?: boolean }): void;
  /** Activate every enabled plugin in registration order; a failure never stops the next one. */
  activateAll(): Promise<void>;
  activate(id: string): Promise<void>;
  /** Tear a plugin down; waits for a pending activation first. */
  deactivate(id: string): Promise<void>;
  /** Phase 8: flip a plugin on/off at run time. Off = deactivate + status `disabled` + `plugin.disabled`; on = activate. The CALLER persists the choice (the installed service / DISABLED_CORE_PLUGINS). */
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** Phase 8 (uninstall / hot reload): deactivate if needed, forget the entry AND its settings specs — the id may be registered again. */
  unregister(id: string): Promise<void>;
  list(): PluginStatus[];
  contextOf(id: string): PluginContext | undefined;
  /**
   * Run a plugin node type's executor inside a kernel run under the owning plugin's id, then settle
   * the card (its `lastRun` on the canvas captured at the start). Resolves to the executor's result
   * (undefined after a failure or a cancel, unless `rethrow`).
   */
  executeNode(node: NodeLikeForExecutor, opts?: ExecuteNodeOpts): Promise<NodeRunResult | undefined>;
  /** Tests only. */
  reset(): void;
}

interface Entry {
  record: PluginRecord;
  activate: Activate;
  status: PluginStatusKind;
  error?: PluginStatus["error"];
  ctx?: PluginContext;
  /** flipped to false on deactivate — every ctx member checks it */
  live: { value: boolean };
  disposers: (() => void)[];
  deactivateFn?: Deactivate;
  activation?: Promise<void>;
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

  function cancelRuns(id: string): void {
    for (const r of deps.runs.getRuns().active) if (r.pluginId === id) deps.runs.cancelRun(r.runId);
  }

  function buildContext(e: Entry): PluginContext {
    const m = e.record.manifest;
    const id = m.id;
    const ns = m.namespace;
    const log = channel(id);
    const live = e.live;
    const gone = () => new KernelError("NOT_AVAILABLE", `Plugin "${id}" is not active.`, "This PluginContext belongs to a deactivated plugin — nothing registered through it is kept.");
    const assertLive = () => {
      if (!live.value) throw gone();
    };
    const track = (d: () => void) => {
      assertLive();
      e.disposers.push(d);
      return d;
    };
    /** check liveness BEFORE the registration runs (a dead ctx must not even register-then-throw) */
    const guarded = (make: () => () => void) => {
      assertLive();
      return track(make());
    };
    const namespaced = (name: string) => (name.includes(".") ? name : `${ns}.${name}`);
    const ownId = (what: string, value: string) => {
      if (!value.startsWith(`${ns}.`)) throw new KernelError("BAD_MANIFEST", `${what} "${value}" must start with "${ns}.".`, `Plugin "${id}" owns the ${ns}.* namespace.`);
    };
    const ownBindings = (bindings: Binding[]) => {
      for (const b of bindings) ownId("Key binding", b.id);
    };
    // the modals a plugin has open right now: popped on deactivate, forgotten when they close (a picker opened a hundred times keeps no disposer)
    const openModals = new Set<() => void>();
    let modalsTracked = false;

    const startRun = (kind: string, label: string, opts?: RunStartOpts): RunHandle => {
      assertLive();
      // the node standard: a card's run is captured on the canvas it was started on (never read at settle)
      const canvasId = opts?.canvasId ?? (opts?.nodeId ? (deps.openCanvasId?.() ?? undefined) : undefined);
      const r = deps.runs.createRun({ kind, label, pluginId: id, nodeId: opts?.nodeId, canvasId, verb: opts?.verb, lane: opts?.lane, settles: opts?.settles, ...(opts?.commandId ? { commandId: opts.commandId } : {}) });
      const ac = new AbortController();
      let finished = false;
      const move = (to: "running" | "done" | "failed" | "cancelled", err?: unknown) => {
        if (finished && to !== "running") return;
        if (to !== "running") finished = true;
        try {
          deps.runs.transition(r.runId, to, err);
        } catch {
          /* already finished by the kernel — it keeps the first terminal state */
        }
      };
      const start = () => {
        if (!finished) deps.runs.started(r.runId); // a no-op once running
      };
      // the user cancelled: the run is cancelled NOW, whatever the executor does later
      deps.runs.attachCancel(r.runId, () => {
        ac.abort();
        move("cancelled");
      });
      // the run stays QUEUED until the work really begins: started(), or the first progress()
      return {
        runId: r.runId,
        ...(canvasId ? { canvasId } : {}),
        signal: ac.signal,
        get finished() {
          return finished;
        },
        started: start,
        progress: (pct, note) => {
          if (finished) return;
          start();
          deps.runs.progress(r.runId, pct, note);
        },
        setUnresponsive: (flag) => {
          if (!finished) deps.runs.setUnresponsive(r.runId, flag);
        },
        done: () => {
          start(); // done from queued = running → done with a duration of 0
          move("done");
        },
        fail: (err) => {
          if (finished) return; // done or cancelled already — a late failure is not an error
          const ke = toKernelError(err);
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
          const name = namespaced(spec.name);
          if (!name.startsWith(`${ns}.`)) {
            throw new KernelError("BAD_COMMAND_NAME", `Plugin "${id}" may only register commands under "${ns}." — not "${spec.name}".`, `Name it ${ns}.${spec.name.split(".").pop()}.`);
          }
          if (!COMMAND_NAME_RE.test(name)) throw new KernelError("BAD_COMMAND_NAME", `"${name}" is not a valid command name.`, "Use namespace.verbObject, camelCase on both sides.");
          guarded(() => deps.bus.registerCommand({ ...(spec as CommandSpec<unknown, unknown>), name }, handler as CommandHandler<unknown, unknown>));
        },
        dispatch: (name, params) => {
          if (!live.value) return Promise.reject(gone());
          return deps.bus.dispatch(name, params, { source: "plugin", pluginId: id, ctx: { pluginId: id } });
        },
        has: (name) => deps.bus.getSpec(name) !== undefined,
      },
      events: {
        on: (pattern, cb) => guarded(() => deps.hub.on(pattern, cb)),
        emit(name, payload) {
          assertLive();
          const full = namespaced(name);
          if (!full.startsWith(`${ns}.`)) {
            throw new KernelError("BAD_EVENT_NAME", `Plugin "${id}" may only emit "${ns}.*" events — not "${name}".`, `Emit ${ns}.${name.split(".").pop()} instead; core events are the kernel's.`);
          }
          assertEventName(full);
          deps.hub.emit(full as EventName, payload, { pluginId: id });
        },
      },
      runs: { start: startRun },
      tabs: {
        add: (t) => {
          guarded(() => registerTab({ ...t, pluginId: id }));
          // the tab's key root: the chain of every surface on the tab walks it (bindings arrive through ctx.surfaces.addBindings)
          guarded(() => registerSurface({ id: tabSurfaceId(t.id), label: `${t.title} tab`, bindings: [], pluginId: id }));
        },
      },
      ui: {
        toast: (msg, level) => deps.toast(msg, level),
        overlay: (oid, component) => void guarded(() => registerOverlay({ id: oid, component, pluginId: id })),
        dialog: (spec) => (deps.dialogs ? deps.dialogs.open(spec) : (deps.toast(spec.title), Promise.resolve())),
        prompt: (p) => (deps.dialogs ? deps.dialogs.prompt(p) : Promise.resolve(null)),
        confirm: (p) => (deps.dialogs ? deps.dialogs.confirm(p) : Promise.resolve(false)),
      },
      nodeMenus: { add: (m) => void guarded(() => registerNodeMenu({ ...m, pluginId: id })) },
      panels: { add: (p) => void guarded(() => registerPanel({ ...p, pluginId: id })) },
      nodeTypes: {
        register(manifest, components, executor, runOpts) {
          assertLive();
          registerNodeType(manifest);
          track(() => {
            unregisterNodeType(manifest.id);
            deps.nodeComponents.invalidate?.();
          });
          for (const [name, comp] of Object.entries(components)) track(deps.nodeComponents.register(name, comp));
          if (executor) track(registerExecutor(manifest.id, executor, id, runOpts));
          deps.nodeComponents.invalidate?.();
        },
      },
      dataTypes: {
        register(dm) {
          assertLive();
          registerDataType(dm);
          track(() => unregisterDataType(dm.id));
        },
      },
      themes: {
        register(t) {
          guarded(() => {
            const dispose = registerTheme({ ...t, pluginId: id });
            return () => {
              const wasActive = activeTheme() === t.id;
              dispose(); // restores `default` (or the stylesheet) when this was the active theme
              if (wasActive) deps.hub.emit("theme.changed", { id: activeTheme() ?? "default" }, { pluginId: id });
            };
          });
        },
      },
      settings: {
        get: (key) => deps.settings.get(id, key),
        set: (key, value, opts) => deps.settings.set(id, key, value, opts),
        require: (key) => deps.settings.require(id, key),
        onChange: (cb) => guarded(() => deps.settings.onChange((pid, key) => pid === id && cb(key))),
      },
      settingsSections: { add: (s) => void guarded(() => registerSettingsSection({ ...s, pluginId: id })) },
      inspectorSections: { add: (s) => void guarded(() => registerInspectorSection({ ...s, pluginId: id })) },
      sidebarPanels: { add: (s) => void guarded(() => registerSidebarPanel({ ...s, pluginId: id })) },
      // FP1-6: the sugar names of spec 6.1 over the same two registries
      inspector: {
        registerSection: (s) => void guarded(() => registerInspectorSection({ ...s, pluginId: id })),
        registerPreview: (p) => void guarded(() => registerInspectorPreview({ ...p, pluginId: id })),
      },
      sidebar: { registerPanel: (s) => void guarded(() => registerSidebarPanel({ ...s, pluginId: id })) },
      // FP2-4: rebindable key actions, namespaced like commands; they leave with the plugin
      keys: {
        register: (actions) => {
          for (const a of actions) {
            if (!a.id.startsWith(`${ns}.`)) throw new KernelError("BAD_MANIFEST", `Key action "${a.id}" must start with "${ns}.".`, `Plugin "${id}" owns the ${ns}.* namespace.`);
          }
          void guarded(() => registerKeyActions(actions.map((a) => ({ ...a, pluginId: id }))));
        },
      },
      // the key router (L7a): surfaces, rows on other surfaces, modals — namespaced, and all of them leave with the plugin
      surfaces: {
        register: (spec) => {
          ownId("Key surface", spec.id);
          ownBindings(spec.bindings);
          return guarded(() => registerSurface({ ...spec, pluginId: id }));
        },
        addBindings: (surfaceId, bindings) => {
          ownBindings(bindings);
          return guarded(() => addSurfaceBindings(surfaceId, bindings, id));
        },
        pushModal: (spec) => {
          assertLive();
          const modalId = namespaced(spec.id);
          ownId("Modal", modalId);
          ownBindings(spec.bindings);
          const off = pushSurfaceModal({
            id: modalId,
            block: spec.block,
            get bindings() {
              return spec.bindings; // read live: a spec whose table follows its component's render keeps doing so
            },
          });
          const close = () => {
            openModals.delete(close);
            off();
          };
          openModals.add(close);
          if (!modalsTracked) {
            modalsTracked = true;
            track(() => {
              for (const c of [...openModals]) c();
            });
          }
          return close;
        },
        activate: (surfaceId) => {
          assertLive();
          ownId("Key surface", surfaceId);
          deps.surfaces?.activate(surfaceId);
        },
      },
      project: {
        current: () => deps.project?.current() ?? null,
        onChange: (cb) => guarded(() => (deps.project ? deps.project.subscribe(() => cb(deps.project!.current())) : () => {})),
      },
      databases: {
        open(name, schema) {
          assertLive();
          if (name !== `broll-${id}` && !name.startsWith(`broll-${id}-`)) {
            return Promise.reject(new KernelError("REJECTED", `Plugin "${id}" may not open the database "${name}".`, `Name it broll-${id} or broll-${id}-<something>: one plugin never opens another's data.`));
          }
          return openPluginDatabase(name, schema).then((db) => {
            if (!live.value) {
              // the plugin deactivated while the open was pending: close what nobody will own (review round)
              db.close();
              throw gone();
            }
            track(() => void db.close()); // deactivate closes it (the reset list keeps the name)
            return db;
          });
        },
      },
      media: {
        url: (h) => deps.media.url(h),
        posterUrl: (h) => deps.media.posterUrl(h),
        meta: (h) => deps.media.meta(h),
        pool: () => deps.media.pool(),
        stats: () => deps.media.stats(),
        // the app's own hook (hostWiring injects useMediaUrl) — a bare test host answers null
        useUrl: deps.media.useUrl ?? (() => null),
        // the card media standard's hooks (hostWiring injects them); the owner is namespaced so a plugin never replaces or
        // releases a need of the app's (a card's owner is its node id) or of another plugin
        usePicture: (key, o) => (deps.media.usePicture ? deps.media.usePicture(key, { ...o, owner: `${id}:${o.owner}` }) : NO_PICTURE),
        usePeaks: (h, o) => (deps.media.usePeaks ? deps.media.usePeaks(h, { ...o, owner: `${id}:${o.owner}` }) : null),
      },
      nodeFacts: {
        register: (p) => {
          ownId("Node facts", p.id);
          return guarded(() => (deps.nodeFacts ? deps.nodeFacts.register(p) : () => {}));
        },
      },
      storageBlobs(prefix): BlobAccess {
        const legacy = deps.legacyBlobPrefixes?.[id] ?? [];
        if (!prefix.startsWith(`${id}:`) && !legacy.includes(prefix)) {
          throw new KernelError("REJECTED", `Plugin "${id}" may not use blob prefix "${prefix}".`, `Use "${id}:<name>:" — the host allow-lists legacy prefixes for core plugins only.`);
        }
        const check = (key: string) => {
          assertLive();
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
      plugins: { list: () => host.list() },
    };
    return ctx;
  }

  async function activateEntry(e: Entry): Promise<void> {
    const id = e.record.manifest.id;
    if (e.status === "active") return;
    if (e.status === "activating") return e.activation;
    if (!e.record.enabled) {
      e.status = "disabled";
      return;
    }
    e.live = { value: true };
    const ctx = buildContext(e);
    e.ctx = ctx;
    e.error = undefined;
    e.status = "activating";
    e.activation = (async () => {
      try {
        const r = await e.activate(ctx);
        if (typeof r === "function") e.deactivateFn = r;
        e.status = "active";
        deps.hub.emit("plugin.activated", { pluginId: id, version: e.record.manifest.version }, { pluginId: id });
      } catch (err) {
        const ke = toKernelError(err);
        e.status = "failed";
        e.error = ke.toJSON();
        e.live.value = false;
        e.ctx = undefined;
        runDisposers(e);
        cancelRuns(id);
        deps.log("error", id, `plugin "${e.record.manifest.name}" failed to activate: ${ke.message}`, ke.detail, { pluginId: id });
        deps.hub.emit("plugin.failed", { pluginId: id, error: ke.toJSON() }, { pluginId: id });
      } finally {
        e.activation = undefined;
      }
    })();
    return e.activation;
  }

  const host: PluginHost = {
    register(manifest, activate, opts = {}) {
      // parsePluginManifest, not the raw schema: it also enforces that every declared command starts with the manifest's namespace
      const r = parsePluginManifest(manifest);
      if (!r.ok) {
        throw new KernelError("BAD_MANIFEST", `Plugin manifest "${String((manifest as { id?: unknown } | null)?.id)}" is invalid.`, r.error.detail ?? r.error.message);
      }
      const m = r.value;
      if (entries.has(m.id)) throw new KernelError("BAD_MANIFEST", `A plugin with id "${m.id}" is already registered.`, "Plugin ids are global.");
      const enabled = opts.enabled ?? true;
      entries.set(m.id, {
        record: { manifest: m, trust: opts.trust ?? "core", origin: opts.origin ?? "bundled", enabled },
        activate,
        status: enabled ? "registered" : "disabled",
        live: { value: false },
        disposers: [],
      });
      deps.settings.registerSettings(m.id, m.name, m.contributes.settings ?? []);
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
      if (e.activation) await e.activation; // a deactivate during activate waits, then tears down
      if (e.status !== "active") return;
      try {
        await e.deactivateFn?.();
      } catch (err) {
        deps.log("warn", id, "deactivate() threw", toKernelError(err).detail, { pluginId: id });
      }
      e.deactivateFn = undefined;
      e.live.value = false;
      runDisposers(e);
      cancelRuns(id);
      e.ctx = undefined;
      e.status = "registered";
      deps.hub.emit("plugin.deactivated", { pluginId: id }, { pluginId: id });
    },

    async setEnabled(id, enabled) {
      const e = entries.get(id);
      if (!e) throw new KernelError("NOT_FOUND", `No plugin "${id}".`, `Registered: ${[...entries.keys()].join(", ") || "none"}.`);
      e.record.enabled = enabled;
      if (enabled) {
        if (e.status === "disabled") e.status = "registered";
        await activateEntry(e);
      } else {
        await host.deactivate(id); // no-op unless active; waits out a pending activation
        e.status = "disabled";
        e.error = undefined;
        deps.hub.emit("plugin.disabled", { pluginId: id }, { pluginId: id });
      }
    },

    async unregister(id) {
      const e = entries.get(id);
      if (!e) throw new KernelError("NOT_FOUND", `No plugin "${id}".`, `Registered: ${[...entries.keys()].join(", ") || "none"}.`);
      await host.deactivate(id);
      entries.delete(id);
      deps.settings.unregisterSettings?.(id);
    },

    list: () => [...entries.values()].map((e) => ({ ...e.record, status: e.status, ...(e.error ? { error: e.error } : {}) })),

    contextOf: (id) => entries.get(id)?.ctx,

    async executeNode(node, opts = {}) {
      const ex = executorFor(node.type);
      if (!ex) throw new KernelError("NOT_FOUND", `No executor for node type "${node.type}".`, "Only node types registered by a plugin with an executor run through the host; core generators use the engine.");
      const e = entries.get(ex.pluginId);
      const ctx = e?.ctx;
      if (!e || !ctx || e.status !== "active") throw new KernelError("NOT_AVAILABLE", `Plugin "${ex.pluginId}" is not active.`, "Enable it in Settings → Plugins.");
      // the executor's declared lane / verb (a worker-riding executor waits in `worker:<id>` — "Queued · N ahead");
      // the canvas is captured NOW (the caller's, else the open one) — the settle writes there, whatever is open then
      const kind = `${ctx.namespace}.execute`;
      const run = ctx.runs.start(kind, `${e.record.manifest.name}: ${node.id}`, {
        nodeId: node.id,
        lane: ex.runOpts?.lane,
        verb: ex.runOpts?.verb,
        ...(opts.canvasId ? { canvasId: opts.canvasId } : {}),
        ...(opts.commandId ? { commandId: opts.commandId } : {}),
      });
      const settle = async (outcome: NodeOutcome, result?: NodeRunResult | void): Promise<void> => {
        if (!run.canvasId) return; // a host without an open-canvas answer and no caller canvas: nothing to settle on
        await settleNodeRun({
          canvasId: run.canvasId,
          nodeId: node.id,
          outcome: { ...outcome, runId: run.runId, kind, ...(result?.note ? { note: result.note } : {}), ...(result?.resultNodeId ? { resultNodeId: result.resultNodeId } : {}) },
          ...(result?.patch ? { patch: result.patch } : {}),
        });
      };
      let result: NodeRunResult | void;
      try {
        result = await ex.fn({ node, run, ctx });
      } catch (err) {
        const ke = toKernelError(err);
        const cancelled = run.signal.aborted || ke.code === "CANCELLED";
        // the card first (its outcome replaces the live state without a gap), then the run
        await settle(cancelled ? { status: "cancelled" } : { status: "failed", error: ke });
        run.fail(err); // a no-op after a cancel (the run is cancelled already)
        if (opts.rethrow) throw err;
        return undefined;
      }
      if (run.signal.aborted) {
        // cancelled while the executor finished anyway: the run already reads cancelled — so does the card
        await settle({ status: "cancelled" });
        if (opts.rethrow) throw new KernelError("CANCELLED", "The run was cancelled.", `run ${run.runId}`);
        return undefined;
      }
      await settle({ status: "done" }, result);
      run.done();
      return result ?? undefined;
    },

    reset() {
      entries.clear();
    },
  };
  return host;
}
