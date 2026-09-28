/**
 * The PluginContext — the ONE object a plugin receives at activation (Phase 7,
 * P7.1, §3.1 of the spec). Everything a plugin may do goes through it, and the
 * three citizenship obligations are wired HERE, not by author diligence:
 *
 *   Terminal   ctx.log is a channel pre-stamped with pluginId; a throw anywhere
 *              in the plugin is caught by the host and attributed.
 *   Processes  ctx.runs.start gives every unit of work a RunRecord whose
 *              lifecycle the kernel owns (the plugin only enriches it).
 *   Docs       come from the manifest (contributes.docs), never from runtime —
 *              `docs?: never` says so in the type.
 *
 * Registrations made through the ctx are tracked by the host and bulk-cleaned
 * on deactivate — an author cannot leak a command, a listener or a tab; a ctx
 * used AFTER its plugin deactivated is refused (NOT_AVAILABLE).
 *
 * Kernel folder rule: React components cross this boundary as OPAQUE values
 * (`unknown`); the host app casts them when it renders. Nothing here imports
 * React, React Flow, Tauri, zustand or a slice.
 */
import type { PanelSlot } from "../registry/ui";
import type { CommandBus, CommandHandler } from "../commands/bus";
import type { EventHub, Listener } from "../events/hub";
import type { KernelApi } from "../kernel";
import type { MediaService } from "../media/mediaService";
import type { CommandSpec } from "../protocol/commands";
import type { CommandResult } from "../protocol/commands";
import type { EventCtx, EventPattern } from "../protocol/events";
import type { DataTypeManifest, NodeTypeManifest, PluginManifest, PluginRecord, SettingSpec } from "../protocol/manifests";
import type { KernelErrorLike } from "../protocol/errors";
import type { RunRegistry } from "../runs/runRegistry";
import type { ThemeContribution } from "../registry/themes";
import type { InspectorAppliesTo, InspectorSectionInput } from "../registry/inspectorSections";
import type { NodeMenuContribution } from "../registry/ui";
import type { MediaHandle } from "../protocol/media";
import type { NeedPriority } from "../media/scheduler";
import type { PluginDatabase, PluginDbSchema } from "../services/pluginDb";
import type { Binding, ModalSpec, SurfaceSpec } from "../registry/surfaces";

export type ToastLevel = "info" | "warn" | "error";

/** the popup as the kernel sees it (the body and the actions' run are opaque; src/ui/dialogs.tsx is the real shape) */
export interface DialogSpecLike {
  title: string;
  subtitle?: string;
  body?: unknown;
  actions?: { label: string; primary?: boolean; danger?: boolean; disabled?: boolean; run?: () => void | boolean | Promise<void | boolean> }[];
  width?: number;
  onClose?: () => void;
  closeOnBackdrop?: boolean;
}
export interface DialogsAccess {
  open(spec: DialogSpecLike): Promise<void>;
  prompt(p: { title: string; label?: string; value?: string; placeholder?: string; okLabel?: string; subtitle?: string }): Promise<string | null>;
  confirm(p: { title: string; message?: unknown; okLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean>;
}

export type PluginStatusKind = "registered" | "activating" | "active" | "failed" | "disabled";

/** A registered plugin as the host reports it (Settings → Plugins, settings.listPlugins). */
export interface PluginStatus extends PluginRecord {
  status: PluginStatusKind;
  error?: KernelErrorLike;
}

/** A log channel whose every line carries the plugin's id (tag = the plugin id). */
export interface TermChannel {
  debug(text: string, detail?: string): void;
  info(text: string, detail?: string): void;
  warn(text: string, detail?: string): void;
  error(text: string, detail?: string): void;
}

/**
 * One unit of work, owned by the kernel: the plugin reports, the kernel transitions.
 * A run begins QUEUED: `started()` says the work really began (a worker's
 * "started" line, a queue slot opened); the first `progress()` starts it
 * implicitly, and `done()` on a still-queued run goes running → done (0 ms).
 */
export interface RunHandle {
  runId: string;
  /** the canvas the run's card lives on — captured at start (the open canvas when the caller named none) */
  readonly canvasId?: string;
  /** aborted when the user cancels the run (Processes ✕, run.cancel) — the run is already `cancelled` then */
  signal: AbortSignal;
  /** queued → running; a no-op once running or finished */
  started(): void;
  progress(pct?: number, note?: string): void;
  /** mirror the worker's missed-heartbeat verdict (worker.statusChanged) onto the run — a flag, never a status */
  setUnresponsive(flag: boolean): void;
  done(): void;
  /** finishes the run as failed and logs the error under the channel; after a cancel or a done it is ignored */
  fail(err: unknown): void;
  onCancel(cb: () => void): void;
  /** true once the run reached a terminal state (done, failed, cancelled) */
  readonly finished: boolean;
}

export interface RunStartOpts {
  nodeId?: string;
  canvasId?: string;
  verb?: string;
  lane?: string;
  settles?: boolean;
  /** the command that started the work (the host fills it for executeNode) */
  commandId?: string;
}

export interface TabContributionInput {
  id: string;
  title: string;
  order?: number;
  scope?: "global" | "project";
  /** a lucide icon NAME the host resolves (e.g. "Activity") */
  icon?: string;
  /** render the icon alone in the top bar */
  iconOnly?: boolean;
  /** the React component — opaque to the kernel */
  component: unknown;
}

export interface NodeLikeForExecutor {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

/**
 * What an executor hands back (the node status standard): the host writes it into the card's outcome
 * (`lastRun.note` / `lastRun.resultNodeId`, `patch` atomically with it through settleNodeRun) and returns
 * `value` to the caller that asked for the run (`py.transcribe` returns it as its command result).
 * An executor never writes status, progress or lastRun into node data itself.
 */
export interface NodeRunResult {
  /** one-line summary shown with "Done", e.g. "812 words · en" */
  note?: string;
  /** the card this run produced */
  resultNodeId?: string;
  /** node-data facts written WITH the outcome (a value `undefined` deletes the key) */
  patch?: Record<string, unknown>;
  /** anything the caller wants back (not stored) */
  value?: unknown;
}

/** Runs a node of a plugin-contributed type inside a kernel run; throw to fail it (the host settles the card either way). */
export type NodeExecutor = (args: { node: NodeLikeForExecutor; run: RunHandle; ctx: PluginContext }) => Promise<NodeRunResult | void> | NodeRunResult | void;

/** How `executeNode` runs a card: on the canvas captured NOW (default: the open one), for a command, rethrowing the executor's error when asked. */
export interface ExecuteNodeOpts {
  canvasId?: string;
  commandId?: string;
  /** rethrow the executor's error after the card is settled (a command reports it); default: swallowed (the run and the card show it) */
  rethrow?: boolean;
}

/** How the host opens an executor's run: the queue it waits in (`worker:<workerId>` for a worker-riding executor — "Queued · N ahead") and the running word its card shows. */
export interface ExecutorRunOpts {
  lane?: string;
  verb?: string;
}

/** Namespaced access to the shared blob store (`<pluginId>:` keys, or a legacy prefix the host allow-lists). */
export interface BlobAccess {
  get(key: string): Promise<Blob | null>;
  set(key: string, blob: Blob): Promise<void>;
  delete(key: string): Promise<void>;
}

/** What the host needs from the settings service (implemented in kernel/services/settings.ts). */
export interface SettingsAccess {
  registerSettings(pluginId: string, pluginName: string, specs: SettingSpec[]): void;
  /** forget the plugin's specs so Settings stops showing its form (Phase 8 unregister; values are cleared separately by clearPlugin) */
  unregisterSettings?(pluginId: string): void;
  get<T = unknown>(pluginId: string, key: string): T | undefined;
  /** `confirm` = the typed word a `dangerous` setting demands for its dangerous value */
  set(pluginId: string, key: string, value: unknown, opts?: { confirm?: string }): Promise<void>;
  require<T = string>(pluginId: string, key: string): T;
  onChange(cb: (pluginId: string, key: string) => void): () => void;
}

/** What `ctx.media.usePicture` answers: the URL to show (null = draw your colour) and the stored tier's state. */
export interface PluginPictureAnswer {
  url: string | null;
  /** pending · ready · missing (no bytes under the key) · failed (undecodable, or an error) */
  state: "pending" | "ready" | "missing" | "failed";
}

export interface PluginPictureOptions {
  /** your need's name — unique per mounted component (the host prefixes it with your plugin id) */
  owner: string;
  /** the stored tier: the 480 px card thumbnail (default) or the 1280 picture */
  tier?: "thumb" | "poster";
  /** the scheduler's order: 0 interactive · 1 visible (default) · 2 near · 3 background */
  priority?: NeedPriority;
}

export interface PluginPeaksOptions {
  /** your need's name — unique per mounted component (the host prefixes it with your plugin id) */
  owner: string;
  durationSec?: number;
  /** decode the whole file in the page when no stored waveform exists — ONLY for a surface the user opened to inspect it (default false: null until the waveform exists) */
  allowInPageDecode?: boolean;
  priority?: NeedPriority;
}

/** The media plane as a plugin sees it: handles in, URLs/facts out, the ready-video pool of the open canvas (Phase 9) — never `configure`. FP1-6: plus the media URL HOOK for plugin React code. */
export type PluginMedia = Pick<MediaService, "url" | "posterUrl" | "meta" | "stats" | "pool"> & {
  /** React: a handle's displayable URL, re-resolving when the cache replaces it — the app's own `useMediaUrl` */
  useUrl(handle: MediaHandle | null): string | null;
  /**
   * React (the card media standard): a stored picture (a poster key, or an image's own stored bytes) at a TIER —
   * a need on the media scheduler, released on unmount, answered in its one flush per frame. The thumbnail is made
   * once and kept. Never a 1280 picture on a small tile.
   */
  usePicture(sourceKey: string | null, o: PluginPictureOptions): PluginPictureAnswer;
  /** React: a clip's PERSISTED waveform (640 buckets); null while pending or deferred — draw a dotted line */
  usePeaks(handle: MediaHandle | null, o: PluginPeaksOptions): Float32Array | null;
};

/** A plugin's per-node facts on the canvas graph index (`facts.ext[id]`): `get` runs for every node of `types` on a structure change, and again for the ids `subscribe`'s callback names (all of them when it names none). */
export interface PluginNodeFactsProvider {
  /** `<namespace>.<name>` — the key in `facts.ext` */
  id: string;
  types: readonly string[];
  subscribe(cb: (ids?: readonly string[]) => void): () => void;
  get(node: { id: string; type?: string; data: Record<string, unknown> }): unknown;
}

export interface PluginContext {
  id: string;
  namespace: string;
  manifest: PluginManifest;
  log: TermChannel;
  commands: {
    /** a bare verb is namespaced for you (`openPicker` → `prompts.openPicker`); a foreign namespace is refused */
    register<P, R>(spec: CommandSpec<P, R>, handler: CommandHandler<P, R>): void;
    /** dispatches with source "plugin" and your pluginId stamped */
    dispatch(name: string, params?: unknown): Promise<CommandResult>;
    has(name: string): boolean;
  };
  events: {
    /** listen to anything (the disposer is also run on deactivate) */
    on(pattern: EventPattern, cb: Listener): () => void;
    /** emit only `<namespace>.*` (a bare noun is namespaced for you); ctx.pluginId is stamped */
    emit(name: string, payload: unknown): void;
  };
  runs: {
    /**
     * A queued run under your plugin id. `nodeId` makes it the card's live
     * status (a second run on that card is refused with BUSY); `canvasId`
     * defaults to the open canvas at this moment. `verb` is the running word,
     * `lane` the queue whose members wait on each other (Processes shows "N
     * ahead"), `settles:false` = the outcome stays a toast (no lastRun).
     */
    start(kind: string, label: string, opts?: RunStartOpts): RunHandle;
  };
  tabs: { add(t: TabContributionInput): void };
  ui: {
    toast(msg: string, level?: ToastLevel): void;
    /** a component mounted ONCE at the app shell (modals, pickers) */
    overlay(id: string, component: unknown): void;
    /** 2026-09-17: the app's popup — a title, a body (React, opaque here), the ACTIONS you supply; resolves when it closes */
    dialog(spec: DialogSpecLike): Promise<void>;
    /** a one-line text prompt (null = cancelled) */
    prompt(p: { title: string; label?: string; value?: string; placeholder?: string; okLabel?: string; subtitle?: string }): Promise<string | null>;
    /** a yes / no question */
    confirm(p: { title: string; message?: unknown; okLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean>;
  };
  /** 2026-09-17: rows in a card's right-click menu, decided from the clicked card and the selection; removed on deactivate */
  nodeMenus: { add(m: { id: string; items: NodeMenuContribution["items"]; order?: number }): void };
  /** canvas-right (a flex sibling of the canvas), shell-bottom (a drawer above the shell bar, every tab — FP3-2) or canvas-bottom (a strip under the canvas, Canvas tab only — 2026-09-16) */
  panels: { add(p: { id: string; slot: PanelSlot; component: unknown }): void };
  nodeTypes: {
    /** manifest + the components it names (by ui.component) + an optional executor for gen.run (+ the lane / verb its runs open with) */
    register(manifest: NodeTypeManifest, components: Record<string, unknown>, executor?: NodeExecutor, runOpts?: ExecutorRunOpts): void;
  };
  dataTypes: { register(m: DataTypeManifest): void };
  themes: { register(t: Omit<ThemeContribution, "pluginId">): void };
  settings: {
    get<T = unknown>(key: string): T | undefined;
    set(key: string, value: unknown, opts?: { confirm?: string }): Promise<void>;
    /** throws CONFIG_MISSING naming the Settings path when unset */
    require<T = string>(key: string): T;
    onChange(cb: (key: string) => void): () => void;
  };
  settingsSections: { add(s: { id: string; title: string; order?: number; component: unknown }): void };
  /** FP1-2: a section of the canvas Inspector (see inspector.md) — `appliesTo` decides which nodes show it; removed on deactivate */
  inspectorSections: { add(s: Omit<InspectorSectionInput, "pluginId">): void };
  /** FP1-4: a panel of the left dock (see sidebar-and-dock.md) — one open at a time; removed on deactivate */
  sidebarPanels: { add(s: { id: string; title: string; icon?: string; order?: number; component: unknown }): void };
  /** FP2-4: rebindable key actions (Settings → Shortcuts lists them; `matchesKey(e, id)` resolves them); ids must be `<namespace>.*`; removed on deactivate */
  keys: { register(actions: { id: string; label: string; def: string }[]): void };
  /**
   * The key router's surfaces (src/kernel/registry/surfaces.ts): a region with
   * its own key table, a row added to a surface the plugin does not own, a
   * modal key table, and "this surface takes the keys now". Surface, modal
   * and binding ids must start with `<namespace>.` (a bare modal id is
   * namespaced for you); every registration leaves with the plugin, and a
   * hold its surface started is released then.
   */
  surfaces: {
    /** a surface whose DOM root carries `data-surface="<id>"`; returns its disposer */
    register(spec: Omit<SurfaceSpec, "pluginId">): () => void;
    /** rows on another surface (a core one such as tab:canvas, or a tab root tab:<id>); returns their disposer */
    addBindings(surfaceId: string, bindings: Binding[]): () => void;
    /** a modal key table on top of every surface while it is open; returns the close (pop) */
    pushModal(spec: ModalSpec): () => void;
    /** a surface opened BY a gesture claims the keys (the Library preview on mount) */
    activate(id: string): void;
  };
  /** FP1-6 sugar over the two contribution points above */
  inspector: {
    registerSection(s: Omit<InspectorSectionInput, "pluginId">): void;
    /** 2026-09-17: draw the Inspector's preview aside for the nodes `appliesTo` names (a `{ nodeId }` component) — the sequence node's player */
    registerPreview(p: { id: string; appliesTo: InspectorAppliesTo; component: unknown; order?: number }): void;
  };
  sidebar: { registerPanel(s: { id: string; title: string; icon?: string; order?: number; component: unknown }): void };
  /** FP1-6: the open project's id and its changes (the host injects the projects store; the kernel never reads it) */
  project: { current(): string | null; onChange(cb: (projectId: string | null) => void): () => void };
  /** FP1-6: a plugin-owned IndexedDB database — the name must start with `broll-<pluginId>`; it joins the factory reset; closed on deactivate */
  databases: { open(name: string, schema: PluginDbSchema): Promise<PluginDatabase> };
  media: PluginMedia;
  /** per-node facts for your node types (read by cards through the graph index, never the whole graph); the id must be `<namespace>.*`; removed on deactivate */
  nodeFacts: { register(p: PluginNodeFactsProvider): () => void };
  storageBlobs(prefix: string): BlobAccess;
  kernel: Pick<KernelApi, "getRuns" | "getSnapshot">;
  /** what the host knows about every plugin (read-only) */
  plugins: { list(): PluginStatus[] };
  /** docs come from the manifest (contributes.docs), never from runtime */
  docs?: never;
}

export type Deactivate = () => void | Promise<void>;
export type Activate = (ctx: PluginContext) => void | Deactivate | Promise<void | Deactivate>;

/** Everything the host needs, injected by app code (src/plugins/hostWiring.ts). */
export interface HostDeps {
  bus: CommandBus;
  hub: EventHub;
  runs: RunRegistry;
  /** the React hooks are optional for small test hosts — a host without them answers null / pending */
  media: Omit<PluginMedia, "useUrl" | "usePicture" | "usePeaks"> & { useUrl?: PluginMedia["useUrl"]; usePicture?: PluginMedia["usePicture"]; usePeaks?: PluginMedia["usePeaks"] };
  /** the canvas graph index's facts registry (src/state/canvasIndex.ts registerNodeFacts); a host without it keeps nothing */
  nodeFacts?: { register(p: PluginNodeFactsProvider): () => void };
  /** FP1-6: the open project (the app injects the projects store); absent = no project ever */
  project?: { current(): string | null; subscribe(cb: () => void): () => void };
  settings: SettingsAccess;
  kernel: Pick<KernelApi, "getRuns" | "getSnapshot">;
  log(level: "debug" | "info" | "warn" | "error", tag: string, text: string, detail?: string, ctx?: EventCtx): void;
  toast(msg: string, level?: ToastLevel): void;
  /** 2026-09-17: the app's popups (src/ui/dialogs.tsx); a host without them answers a toast + null / false */
  dialogs?: DialogsAccess;
  blobs: BlobAccess;
  /** prefixes a core plugin may keep for existing user data (prompts → "promptimg:") */
  legacyBlobPrefixes?: Record<string, string[]>;
  /** the canvas open right now — `ctx.runs.start({ nodeId })` captures it when the caller names none (a host without it requires canvasId) */
  openCanvasId?(): string | null;
  /** the host-side node component registry (src/canvas/nodeComponents.ts); `invalidate` re-derives React Flow's table after a manifest-only change */
  nodeComponents: { register(name: string, component: unknown): () => void; invalidate?(): void };
  /** the key router's "this surface takes the keys now" (src/shortcuts/router.ts activateSurface); a host without it ignores ctx.surfaces.activate */
  surfaces?: { activate(id: string): void };
}
