/**
 * The controller is the traffic cop between the two stores and storage.
 * Components never talk to storage directly — they call these functions.
 *
 * Life of a file drop (also traced in docs/CODE_TOUR.md):
 *   platform.listenForOsFileDrops  ->  controller.ingestFiles
 *   -> canvasStore.addAssetPlaceholders (cards appear instantly)
 *      (each card born with its kind + `needsProbe`, an `ingest.probe` run of the card)
 *   -> IngestQueue runs probeAndPoster per file (2 at a time)
 *   -> poster + thumbnail through the picture writer (storePicture)
 *   -> settleNodeRun (the one terminal writer; a frame's settles in one write) deletes
 *      `needsProbe` and writes the facts + the box, or sets `unreadable` + a failed lastRun
 */
import type { Viewport, XYPosition } from "@xyflow/react";
import { libraryAccess } from "./libraryAccess";
import { useApp } from "./appStore";
import { eventHub } from "../kernel/events/hub";
import type { CanvasSavedPayload } from "../kernel/protocol/events";
import { workPending } from "../kernel/events/work";
import { createRun, runRegistry, safeTransition } from "../kernel/runs/runRegistry";
import { settleNodeRuns } from "../kernel/runs/nodeOutcome";
import { KernelError } from "../kernel/protocol/errors";
import { canvasStore, sameViewport, withDerivedWrite, type CanvasState } from "./canvasStore";
import { commitContent, contentDiff, persistedEdge, type Committed } from "./contentRev";
import { flushNodePatches } from "./patchQueue";
import { createSettleBatch, type SettleItem } from "./settleBatch";
import { onCanvasLane } from "./canvasLane";
import { armNodeOutcomeSink } from "./nodeOutcomeSink";
import { createSaveScheduler, type SaveScheduler } from "./saveScheduler";
import { isGestureActive } from "../canvas/useGestures";
import { getStorage, type WorkspaceIndex } from "../storage/storage";
import { IngestQueue } from "../media/ingestQueue";
import { probeAndPoster } from "../media/probe";
import { getPosterUrl } from "../media/posterUrls";
import { storePicture } from "../media/pictures";
import { normalizeNodes, stripDerived, withGeometry } from "../canvas/createNode";
import type { ProbeResult } from "../media/probe";
import { filterMedia, onAppCloseRequested, pickMediaFiles, statFile, toMediaSrc } from "../platform/platform";
import { contentPosterKey, probeCache, probeCacheKey } from "../kernel/media/probeCache";
import { kindFromName } from "../utils/format";
import { newId } from "../utils/ids";
import { SCHEMA_VERSION, type CanvasDoc, type CanvasMeta, type DroppedFile } from "../types";
import { migrateDoc } from "../storage/migrations";
import { getRf } from "../canvas/rfInstance";
import { useProjects, oldestProjectId } from "../projects/projectsStore";
import { displayCanvasName } from "../projects/canvasLabel";
import { useDocs } from "../docs/docsStore";
import { term } from "../plugins/terminal/store";
import { perf } from "../debug/perf";
import { armUiScale } from "../shell/uiScale";
import { settingsService } from "./settingsWiring";

/* ------------------------------ autosave ------------------------------ */

/**
 * WHEN the open canvas is written is the save scheduler's job (rebuild step C5, src/state/saveScheduler.ts):
 * content QUIET_MS after the last change and never later than MAX_WAIT_MS, a view-only move VIEWPORT_MS
 * after, never mid-gesture, inside an idle slice, one save at a time; `saveNow()` is its flush (a canvas
 * switch, leaving, the page hiding, the window closing). WHAT is written is `writeCanvas()` below.
 */

/** what the last save (or the open) put in storage — a save that matches it writes nothing */
let lastSaved: { id: string; rev: number; viewport: Viewport } | null = null;
/** the content as last saved, per node — `contentDiff` against it names the nodes a save carries (`dirtyNodes`) */
let savedContent: Committed | null = null;
/** when this session last wrote each canvas (workspace.list reads it; the tab strip is not re-rendered for it) */
const savedAt = new Map<string, number>();
/** canvases deleted this session: never written again, whatever is still in the store while the next one opens (C6) */
const deletedCanvases = new Set<string>();

/** The last time this session saved the canvas (epoch ms), if it did. */
export function lastSavedAt(canvasId: string): number | undefined {
  return savedAt.get(canvasId);
}

/** a baseline for the open canvas: what was just loaded counts as saved */
function markLoaded(s: CanvasState): void {
  lastSaved = s.id ? { id: s.id, rev: s.rev, viewport: s.viewport } : null;
  savedContent = s.id ? commitContent(s) : null;
}

/** the open canvas's content that the last save did not write, serialized — the state it was taken from rides along */
interface Unsaved {
  doc: CanvasDoc;
  state: CanvasState;
}

/**
 * SYNCHRONOUS (C6): this frame's background patches land, then the open canvas's unsaved content is taken
 * as a document — null when the last save (or the open) already holds it. Called inside the canvas lane,
 * with no await between it and the write it feeds (a settle cannot slip in between).
 */
function takeUnsaved(): Unsaved | null {
  ingestSettles.flush(); // S5: a probe that settled this frame is part of the content (its open-canvas write is synchronous)
  flushNodePatches(); // C4: the rev compared below already counts this frame's background patches
  const s = canvasStore.getState();
  if (!s.id || deletedCanvases.has(s.id)) return null;
  if (lastSaved && lastSaved.id === s.id && lastSaved.rev === s.rev && sameViewport(s.viewport, lastSaved.viewport)) return null; // C3: rev counts content only; a view is compared by value
  const tSer = performance.now();
  const doc = s.serialize();
  perf.span("canvas.serialize", performance.now() - tSer);
  if (!doc.projectId) doc.projectId = useProjects.getState().activeId ?? oldestProjectId(useProjects.getState().projects) ?? undefined;
  return { doc, state: s };
}

/** Stamp a project's cover image once from a loaded/saved canvas if it has none yet (zero extra storage reads). */
function maybeStampProjectCover(doc: CanvasDoc): void {
  const pid = doc.projectId;
  if (!pid) return;
  const proj = useProjects.getState().projects[pid];
  if (!proj || proj.coverPath || proj.coverPosterKey) return;
  const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
  for (const n of doc.nodes) {
    const d = n.data as { posterKey?: unknown; path?: unknown; kind?: unknown } | undefined;
    if (!d) continue;
    if (typeof d.posterKey === "string" && d.posterKey) {
      useProjects.getState().setProjectCover(pid, { coverPosterKey: d.posterKey });
      return;
    }
    if (d.kind === "image" && typeof d.path === "string" && IMAGE_EXT.test(d.path)) {
      useProjects.getState().setProjectCover(pid, { coverPath: d.path });
      return;
    }
  }
}

/** the IndexedDB put of a taken document (inside the lane); returns its duration */
async function putDoc(doc: CanvasDoc): Promise<number> {
  const t0 = performance.now();
  await getStorage().saveCanvas(doc);
  maybeStampProjectCover(doc);
  const ms = performance.now() - t0;
  perf.span("canvas.save (idb)", ms);
  perf.count("saves");
  savedAt.set(doc.id, doc.updatedAt);
  return ms;
}

/** canvas.saved — announced only AFTER the IndexedDB put (a listener may rely on the bytes being there) */
function announceSaved(u: Unsaved, ms: number, diff: { dirtyNodeIds: string[]; removedNodeIds: string[] }): void {
  const doc = u.doc;
  eventHub.emit<CanvasSavedPayload>(
    "canvas.saved",
    {
      canvasId: doc.id,
      rev: u.state.rev,
      nodes: doc.nodes.length,
      edges: doc.edges.length,
      ms: Math.round(ms),
      dirtyNodes: diff.dirtyNodeIds,
      removedNodes: diff.removedNodeIds,
    },
    { canvasId: doc.id, ...(doc.projectId ? { projectId: doc.projectId } : {}) },
  );
  // the tab strip shows only the name — it re-renders on a rename, never on a plain save
  const app = useApp.getState();
  if (app.canvases.some((c) => c.id === doc.id && c.name !== doc.name)) {
    app.setCanvases(
      app.canvases.map((c) => (c.id === doc.id ? { ...c, name: doc.name, updatedAt: doc.updatedAt } : c)),
      app.activeId,
    );
  }
}

/** the nodes a taken document carries: added or changed since the last save (or the open) — advances the baseline */
function diffSinceSaved(u: Unsaved): { dirtyNodeIds: string[]; removedNodeIds: string[] } {
  savedContent ??= commitContent({ nodes: [], edges: [], name: "" });
  return contentDiff(savedContent, u.state);
}

/** The scheduler's save: the open canvas's unsaved content, serialized and written INSIDE the canvas lane (C6). */
async function writeCanvas(): Promise<void> {
  await onCanvasLane(async () => {
    const u = takeUnsaved();
    if (!u) return;
    const ms = await putDoc(u.doc);
    if (canvasStore.getState().id !== u.doc.id) return; // another canvas was loaded while the put ran: its baseline is already set
    const diff = diffSinceSaved(u);
    lastSaved = { id: u.doc.id, rev: u.state.rev, viewport: u.state.viewport };
    announceSaved(u, ms, diff);
  });
}

/**
 * Inside the lane, right before the store swaps documents (an open, leaving the project): the leaving
 * canvas's content that no save wrote yet — a run that settled onto it after the last save — is taken
 * SYNCHRONOUSLY with the swap and written after it. The caller has no await between `takeLeaving()` and
 * its swap. Returns the write to await (it never rejects: a failure is logged).
 */
function takeLeaving(): (() => Promise<void>) | null {
  const u = takeUnsaved();
  if (!u) return null;
  const diff = diffSinceSaved(u);
  return async () => {
    try {
      const ms = await putDoc(u.doc);
      announceSaved(u, ms, diff);
    } catch (err) {
      term.error("storage", `the leaving canvas "${u.doc.name}" could not be saved: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined);
    }
  };
}

/** a drag / pan / zoom, or a canvas opening, is in flight — a save waits for it */
function saveBusy(): boolean {
  const a = useApp.getState();
  return a.interacting || isGestureActive() || a.canvasOpening !== null;
}

function browserRequestIdle(fn: () => void, timeoutMs: number): unknown {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  return typeof ric === "function" ? { ric: ric(() => fn(), { timeout: timeoutMs }) } : { timer: setTimeout(fn, 0) };
}

function browserCancelIdle(h: unknown): void {
  const x = h as { ric?: number; timer?: ReturnType<typeof setTimeout> };
  const cic = (globalThis as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
  if (x.ric !== undefined && typeof cic === "function") cic(x.ric);
  if (x.timer !== undefined) clearTimeout(x.timer);
}

const saves: SaveScheduler = createSaveScheduler({
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  requestIdle: browserRequestIdle,
  cancelIdle: browserCancelIdle,
  isBusy: saveBusy,
  onBusyEnd: (fn) =>
    useApp.subscribe((s, prev) => {
      if ((prev.interacting && !s.interacting) || (prev.canvasOpening !== null && s.canvasOpening === null)) fn();
    }),
  save: writeCanvas,
  onError: (err) => term.error("storage", `autosave failed — retrying: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined),
});

/** What the save scheduler owes right now (tests, the bench probe). */
export function savePending(): ReturnType<SaveScheduler["pending"]> {
  return saves.pending();
}

/** Save the open canvas NOW (busy or not), after any save in flight; nothing is written when nothing changed. */
export function saveNow(): Promise<void> {
  return saves.flush();
}

// One subscription feeds the scheduler for the whole app: a new document (an open, a reset) owes nothing,
// content (rev counts content only, C3) is saved soon, a view move much later — and never mid-gesture.
canvasStore.subscribe((s, prev) => {
  if (s.id !== prev.id || s.rev < prev.rev) {
    saves.reset();
    markLoaded(s);
    return;
  }
  if (!s.id) return;
  if (s.rev > prev.rev) saves.contentChanged();
  else if (!sameViewport(s.viewport, prev.viewport)) saves.viewportChanged();
});

let flushArmed = false;
/**
 * The flushes that are not a canvas switch (C5): the page hiding (`visibilitychange` → hidden), the page
 * going away (`pagehide`), and the Tauri window closing (the close handshake, `onAppCloseRequested`).
 * Armed once by initApp.
 */
export function armSaveFlushes(): void {
  if (flushArmed) return;
  flushArmed = true;
  const flush = (why: string): Promise<void> =>
    saveNow().catch((err) => term.error("storage", `save on ${why} failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined));
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void flush("hide");
    });
  }
  if (typeof window !== "undefined") window.addEventListener("pagehide", () => void flush("pagehide"));
  onAppCloseRequested(() => flush("close"));
}

/* --------------------------- canvas lifecycle -------------------------- */

function emptyDoc(name: string, projectId?: string): CanvasDoc {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId("canvas"),
    name,
    projectId,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [],
    edges: [],
    updatedAt: Date.now(),
  };
}

/** Canvases visible right now = the active project's canvases. */
function inActiveProject(meta: { projectId?: string }): boolean {
  const active = useProjects.getState().activeId;
  return !!active && meta.projectId === active;
}

/** the tab strip's rows from the metas (never a whole document) in the workspace index's order — pure */
function tabListOf(metas: CanvasMeta[], index: WorkspaceIndex): CanvasMeta[] {
  const byId = new Map(metas.map((m) => [m.id, m]));
  const ordered = index.order.map((id) => byId.get(id)).filter((m) => m !== undefined);
  const listed = new Set(index.order);
  for (const m of metas) if (!listed.has(m.id)) ordered.push(m);
  // the tab strip only shows the active project's canvases
  return ordered.filter(inActiveProject);
}

async function refreshTabList(activeId: string | null): Promise<void> {
  const storage = getStorage();
  const [metas, index] = await Promise.all([storage.listCanvases(), storage.getIndex()]);
  useApp.getState().setCanvases(tabListOf(metas, index), activeId);
}

/** One traced boot step: the Terminal shows what took how long. */
async function bootStep(name: string, fn: () => Promise<void>): Promise<void> {
  const t0 = performance.now();
  await fn();
  term.info("boot", `${name} ready in ${Math.round(performance.now() - t0)} ms`);
}

/**
 * Boot (Phase 5, G9): every slice store is initialised ONCE here, before the
 * gate — no more "the Library is empty until its tab was opened" for agents,
 * bridges or project entry. The inits memoize their in-flight promise, so a
 * view mounting later just joins. Boot reads zero media bytes: nothing warms
 * clip URLs any more (they resolve lazily through the kernel URL cache).
 */
export async function initApp(): Promise<void> {
  const t0 = performance.now();
  // Phase 7: settings first — every plugin's values must be in memory before the first job
  await bootStep("settings", () => settingsService.load());
  armUiScale(); // 2026-09-20: the interface scale (kernel.uiScale) — before anything is drawn large or small
  armSaveFlushes(); // C5: the open canvas is saved when the page hides or goes and when the window closes
  armNodeOutcomeSink(); // C6: settleNodeRun writes through the app (open canvas: the store; closed: its stored document, in the lane)
  if (!settingsService.isSecure() && settingsService.describe().some((d) => Object.values(d.secretsSet).some(Boolean))) {
    term.warn("boot", "secrets are stored UNENCRYPTED (no OS keychain in this build) — dev mode", "Every secret field in Settings shows the same warning. The Tauri build stores secrets in Windows Credential Manager.");
  }
  await bootStep("projects", () => useProjects.getState().init());
  // a slice that fails to load must not brick the app: it is logged, the rest boots, and its init is retryable (review M3)
  const results = await Promise.allSettled([
    // FP1-6: the Library is a plugin (activated before initApp); its store is reached through the seam — an empty no-op store while the plugin is off
    bootStep("library", () => libraryAccess().store.getState().init()),
    bootStep("docs", () => useDocs.getState().init()),
    bootStep("prompts", async () => (await import("../plugins/prompts/store")).usePrompts.getState().init()),
  ]);
  for (const r of results) {
    if (r.status !== "rejected") continue;
    const err = r.reason;
    term.error("boot", `a store failed to load — the app continues without it: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined);
  }
  // Open the most recently used project automatically at startup so the projects page doesn't block launch.
  if (useProjects.getState().activeId === null) {
    const latest = Object.values(useProjects.getState().projects).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || b.createdAt - a.createdAt)[0];
    if (latest) {
      try {
        useProjects.getState().openProject(latest.id);
        await enterProject(latest.id);
      } catch (err) {
        useProjects.getState().closeProject();
        term.warn("boot", `could not auto-open "${latest.name}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  term.info("boot", `app ready in ${Math.round(performance.now() - t0)} ms (no media read at boot)`);
  useApp.getState().setReady(true);
}

/** Open a project: pick (or create) one of ITS canvases and load it. */
export async function enterProject(projectId: string): Promise<void> {
  const storage = getStorage();
  const metas = (await storage.listCanvases()).filter((m) => m.projectId === projectId);
  const index = await storage.getIndex();

  let target =
    index.activeId && metas.some((m) => m.id === index.activeId)
      ? index.activeId
      : index.order.find((id) => metas.some((m) => m.id === id)) ?? metas[0]?.id ?? null;

  if (!target) {
    const doc = emptyDoc("Canvas 1", projectId);
    await onCanvasLane(() => storage.saveCanvas(doc));
    await storage.setIndex({ order: [...index.order, doc.id], activeId: doc.id });
    target = doc.id;
  }
  // a document selected in another project must not leak across
  const ds = useDocs.getState();
  if (ds.selectedId && ds.docs[ds.selectedId]?.projectId !== projectId) ds.select(null);
  useApp.getState().setView("canvas");
  await openCanvas(target);
  // the Library's virtual canvas roots follow the project — awaited, on an initialised store (Phase 5, G9)
  const useLibrary = libraryAccess().store; // FP1-6: the Library plugin, through the seam (an empty store while it is off)
  await useLibrary.getState().init();
  useLibrary.getState().pruneCanvasRoots((await getStorage().getIndex()).order, projectId);
}

/** Re-read canvas metas into the tab strip (e.g. after the doc pipeline
 *  creates canvases behind the UI's back). */
export async function refreshTabs(): Promise<void> {
  await refreshTabList(useApp.getState().activeId);
}

/** Back to the gate (autosaving first). */
export async function leaveProject(): Promise<void> {
  await saveNow();
  await onCanvasLane(async () => {
    const leaving = takeLeaving(); // C6: a run that settled onto it since the save above is kept
    canvasStore.getState().reset(); // the gate must not sit over a live, autosaving canvas (C3)
    await leaving?.();
  });
  useProjects.getState().closeProject();
}

/** after `n` frames (or at once outside a browser) */
function afterFrames(n: number, fn: () => void): void {
  if (typeof requestAnimationFrame === "undefined") return fn();
  if (n <= 0) return fn();
  requestAnimationFrame(() => afterFrames(n - 1, fn));
}

async function openCanvas(id: string): Promise<void> {
  const t0 = performance.now();
  // 2026-09-20: a loading screen over the canvas until two frames after the new cards are mounted (opening a populated canvas is one long task)
  const openingRaw = useApp.getState().canvases.find((c) => c.id === id)?.name ?? "canvas";
  const activeProj = useProjects.getState().activeId;
  useApp.getState().setCanvasOpening(displayCanvasName(openingRaw, activeProj ? useProjects.getState().projects[activeProj]?.name : null));
  try {
    await openCanvasInner(id);
  } finally {
    afterFrames(2, () => {
      useApp.getState().setCanvasOpening(null);
      perf.span("canvas.open (wall)", performance.now() - t0);
    });
  }
}

/**
 * The open path (the data plane R5, rebuild step C7) — in this order:
 * 1. this frame's background patches land (on the canvas that leaves);
 * 2. inside the canvas lane, the document, the workspace index and the tab metas are read IN PARALLEL;
 * 3. the document is migrated (the declared geometry is derived inside loadDoc, in memory);
 * 4. `loadDoc` — THE one canvasStore write of an open, at rev 0 (the leaving canvas's unsaved content is
 *    taken in the same synchronous step and written right after it, C6);
 * 5. the save scheduler owes nothing for the new document;
 * 6. React Flow shows the saved view;
 * 7. the index remembers the active canvas — fire-and-forget (a failure is logged, the open does not wait);
 * 8. the tab strip is built from the metas already read;
 * 9. `canvas.opened`;
 * 10. a card saved before its file was read is read again (`sweepUnprobed`, S5).
 */
async function openCanvasInner(id: string): Promise<void> {
  const storage = getStorage();
  ingestSettles.flush(); // 1: this frame's probe settles land on the canvas that leaves (S5)
  flushNodePatches(); // 1
  const { doc, index, metas } = await onCanvasLane(async () => {
    const [raw, index, metas] = await Promise.all([storage.loadCanvas(id), storage.getIndex(), storage.listCanvases()]); // 2
    const reopen = canvasStore.getState().id === id;
    const leaving = reopen ? null : takeLeaving();
    // re-opening the open canvas: its newest content wins over the stored copy (and is saved)
    const again = reopen ? takeUnsaved() : null;
    const d = again ? again.doc : raw ? migrateDoc(raw) : emptyDoc("Canvas 1", useProjects.getState().activeId ?? undefined); // 3
    // defensive adoption for anything that slipped through unstamped
    if (!d.projectId) d.projectId = useProjects.getState().activeId ?? oldestProjectId(useProjects.getState().projects) ?? undefined;
    const tLoad = performance.now();
    canvasStore.getState().loadDoc(d); // 4
    perf.span("canvas.loadDoc", performance.now() - tLoad);
    // 5: the store subscription resets on a new id or a lower rev; a re-open at rev 0 is neither, so say it here
    saves.reset();
    markLoaded(canvasStore.getState());
    await leaving?.();
    if (again) await putDoc(again.doc);
    return { doc: d, index, metas };
  });
  getRf()?.setViewport(doc.viewport); // 6: restore where the user left off
  maybeStampProjectCover(doc);
  const nextIndex: WorkspaceIndex = { ...index, activeId: doc.id };
  void storage.setIndex(nextIndex).catch((err) => term.warn("storage", `could not remember the active canvas: ${err instanceof Error ? err.message : String(err)}`)); // 7
  // 8: metas only — a canvas created / imported / duplicated just before this open was saved first, so it is listed
  useApp.getState().setCanvases(tabListOf(metas, nextIndex), doc.id);
  eventHub.emit(
    "canvas.opened",
    { canvasId: doc.id, name: doc.name, nodes: doc.nodes.length },
    { canvasId: doc.id, ...(doc.projectId ? { projectId: doc.projectId } : {}) },
  ); // 9
  if (canvasStore.getState().id === doc.id) sweepUnprobed(doc.id); // 10
}

export async function switchToCanvas(id: string): Promise<void> {
  if (useApp.getState().activeId === id) return;
  const t0 = performance.now();
  await saveNow(); // never lose an edit to a fast tab switch
  await openCanvas(id);
  console.info("canvas.switch", { id, ms: Math.round(performance.now() - t0) });
}

export async function createCanvas(): Promise<void> {
  await saveNow();
  const storage = getStorage();
  const n = useApp.getState().canvases.length + 1;
  const doc = emptyDoc(`Canvas ${n}`, useProjects.getState().activeId ?? undefined);
  await onCanvasLane(() => storage.saveCanvas(doc));
  const index = await storage.getIndex();
  await storage.setIndex({ order: [...index.order, doc.id], activeId: doc.id });
  await openCanvas(doc.id);
}

export async function duplicateActiveCanvas(): Promise<void> {
  await saveNow();
  const s = canvasStore.getState();
  if (!s.id) return;
  const storage = getStorage();
  // serialized inside the lane: the copy carries every outcome that settled up to the put
  const copy = await onCanvasLane(async () => {
    const cur = canvasStore.getState();
    // a copy is a FREE canvas: the plan draws only its own canvas, so the flag stays behind (v15)
    const { derivedFrom: _plan, ...doc } = cur.serialize();
    const c: CanvasDoc = { ...doc, id: newId("canvas"), name: `${cur.name} copy`, updatedAt: Date.now() };
    await storage.saveCanvas(c);
    return c;
  });
  const index = await storage.getIndex();
  const at = index.order.indexOf(s.id);
  const order = [...index.order];
  order.splice(at === -1 ? order.length : at + 1, 0, copy.id);
  await storage.setIndex({ order, activeId: copy.id });
  await openCanvas(copy.id);
}

/**
 * 2026-09-18: a canvas from a JSON file — a NEW id (never overwrite the one it was exported from), placed after the open one, opened at once.
 * An imported canvas is always FREE: a `derivedFrom` the document carries stays behind (its plan does not come with it).
 */
export async function importCanvasDoc(doc: CanvasDoc): Promise<string> {
  await saveNow();
  const storage = getStorage();
  const projectId = useProjects.getState().activeId ?? oldestProjectId(useProjects.getState().projects) ?? undefined;
  const { derivedFrom: _plan, ...free } = doc;
  const fresh: CanvasDoc = migrateDoc({ ...free, id: newId("canvas"), projectId, updatedAt: Date.now() });
  await onCanvasLane(() => storage.saveCanvas(fresh));
  const index = await storage.getIndex();
  const current = canvasStore.getState().id;
  const at = current ? index.order.indexOf(current) : -1;
  const order = [...index.order];
  order.splice(at === -1 ? order.length : at + 1, 0, fresh.id);
  await storage.setIndex({ order, activeId: fresh.id });
  await openCanvas(fresh.id);
  return fresh.id;
}

/**
 * The OPEN canvas takes a new drawing of its plan: ONE store write through the builder's door (`withDerivedWrite`)
 * — the cards, the arrows, the name and the flag. The view stays where the person left it, a card or an arrow
 * that stays keeps its selection, and no undo snapshot is taken: the history of the old drawing goes with it
 * (an undo must never bring back cards the plan no longer has). Synchronous, inside the canvas lane.
 */
function applyDerivedLive(doc: CanvasDoc): void {
  ingestSettles.flush(); // this frame's settles and background patches land BEFORE the new drawing (the order of writes is kept)
  flushNodePatches();
  const cur = canvasStore.getState();
  const picked = new Set(cur.nodes.filter((n) => n.selected).map((n) => n.id));
  const pickedEdges = new Set(cur.edges.filter((e) => e.selected).map((e) => e.id));
  withDerivedWrite(() =>
    canvasStore.setState({
      name: doc.name,
      projectId: doc.projectId,
      derivedFrom: doc.derivedFrom,
      nodes: normalizeNodes(doc.nodes).map((n) => (picked.has(n.id) ? { ...n, selected: true } : n)),
      edges: doc.edges.map((e) => (pickedEdges.has(e.id) ? { ...e, selected: true } : e)),
      past: [],
      future: [],
    }),
  );
}

/**
 * The plan builder's door (core change 1 of the harness; the production plugin's canvas/write.ts draws with it): write a canvas DRAWN FROM A PLAN.
 * - `doc.derivedFrom` is required (BAD_PARAMS without it).
 * - `doc.id` empty, unknown or deleted → a NEW canvas with a new id, appended to the workspace index (`created: true`);
 *   otherwise the stored canvas is replaced in place (`created: false`). A FREE canvas is never overwritten (REJECTED).
 * - Saved inside the canvas lane, stamped with SCHEMA_VERSION and the project (the document's, else the open one).
 * - When it is the OPEN canvas, the store takes it live in one write (`applyDerivedLive`, no undo snapshot) and the
 *   save scheduler's flush writes exactly what the store holds.
 * - The tab strip is rebuilt from the stored metas.
 */
export async function upsertDerivedCanvas(doc: CanvasDoc): Promise<{ canvasId: string; created: boolean }> {
  if (!doc.derivedFrom) {
    throw new KernelError("BAD_PARAMS", "Only a canvas drawn from a plan is written here.", "Give the document derivedFrom { planId, section?, builtAt }.");
  }
  const storage = getStorage();
  const projectId = doc.projectId ?? useProjects.getState().activeId ?? undefined;
  const out = await onCanvasLane(async () => {
    const known = doc.id && !deletedCanvases.has(doc.id) ? await storage.loadCanvas(doc.id) : null;
    if (known && !known.derivedFrom) {
      throw new KernelError("REJECTED", `"${known.name}" is not drawn from a plan; it is never overwritten.`, "Give the document an empty id: the plan gets a canvas of its own.");
    }
    const id = known ? doc.id : newId("canvas");
    const next: CanvasDoc = { ...doc, schemaVersion: SCHEMA_VERSION, id, projectId, nodes: doc.nodes.map(stripDerived), edges: doc.edges.map(persistedEdge), updatedAt: Date.now() };
    const live = canvasStore.getState().id === id;
    if (live) applyDerivedLive(next);
    else await putDoc(next);
    if (!known) {
      const index = await storage.getIndex();
      if (!index.order.includes(id)) await storage.setIndex({ ...index, order: [...index.order, id] });
    }
    return { id, created: !known, live };
  });
  if (out.live) await saveNow(); // OUTSIDE the lane: the flush runs its own lane call
  await refreshTabList(useApp.getState().activeId);
  return { canvasId: out.id, created: out.created };
}

/**
 * The sibling nearest the canvas being deleted that is NOT drawn from a plan — the left neighbour first, then
 * the right one, then one step further out each side (with no plan canvas this is the old rule exactly: the
 * left neighbour, else the first sibling). Undefined when every sibling is a plan's.
 */
function nearestFree(siblings: readonly string[], pos: number, drawn: ReadonlySet<string>): string | undefined {
  for (let d = 0; d <= siblings.length; d++) {
    for (const at of [pos - 1 - d, pos + d]) {
      const id = siblings[at];
      if (id !== undefined && !drawn.has(id)) return id;
    }
  }
  return undefined;
}

/** Returns which canvas opened afterwards and, for a safe delete that actually moved nodes, the canvas they went to. */
export async function deleteActiveCanvas(mode: "safe" | "purge" = "purge"): Promise<{ openedId: string | null; mergedInto?: string }> {
  const app = useApp.getState();
  const id = app.activeId;
  if (!id) return { openedId: null };
  let mergedInto: string | undefined;
  const storage = getStorage();
  const index0 = await storage.getIndex();
  // Phase 2 (D1): the index is GLOBAL across projects — neighbours are chosen
  // among the canvases of THIS project only, so nodes never merge into, and
  // the app never opens, another project's canvas.
  // Same order the tab strip shows (refreshTabList): index order first, then metas the index does not know yet.
  const mine = new Set(app.canvases.map((c) => c.id));
  const ordered = [...index0.order.filter((x) => mine.has(x)), ...app.canvases.map((c) => c.id).filter((x) => !index0.order.includes(x))];
  const pos = ordered.indexOf(id);
  const siblings = ordered.filter((x) => x !== id);
  // v15: a canvas drawn from a plan never takes another canvas's cards (the plan draws it) — they go to the nearest FREE canvas
  const drawn = new Set(app.canvases.filter((c) => c.derivedFrom).map((c) => c.id));
  const targetId = mode === "safe" ? nearestFree(siblings, pos, drawn) : undefined;
  if (mode === "safe" && siblings.length > 0 && !targetId) {
    throw new KernelError("REJECTED", "No free canvas to move the cards to.", "Every other canvas of this project is drawn from a plan. Create a canvas first (workspace.createCanvas), then delete again — or delete with mode purge.");
  }
  const useLibrary = libraryAccess().store; // FP1-6: the Library plugin, through the seam (an empty store while it is off)
  // C6: the merge, the delete and the fallback canvas run in the canvas lane - a settle for either canvas
  // is written before or after, never across; the deleted canvas is never written again (a settle that
  // lands on the store before the next canvas opens goes with it)
  const { order, remaining } = await onCanvasLane(async () => {
    flushNodePatches();
    if (targetId) {
      // move every node/edge onto the surviving canvas, offset clear of it
      const target = await storage.loadCanvas(targetId);
      const cur = canvasStore.getState();
      if (target) {
        if (cur.nodes.length > 0) {
          const tRight = target.nodes.length ? Math.max(...target.nodes.map((n: { position: { x: number }; width?: unknown }) => n.position.x + (typeof n.width === "number" ? n.width : 300))) : 0;
          const mLeft = Math.min(...cur.nodes.map((n) => n.position.x));
          const dx = tRight + 140 - mLeft;
          target.nodes = [...target.nodes, ...cur.nodes.map((n) => ({ ...n, selected: false, position: { x: n.position.x + dx, y: n.position.y } }))];
          target.edges = [...target.edges, ...cur.edges];
          await storage.saveCanvas(target);
          mergedInto = targetId;
        }
        // the Library clips filed under this canvas move to the survivor even when the canvas itself was empty (no dangling root)
        useLibrary.getState().retargetCanvasRoot(id, targetId, target.name);
      } else {
        useLibrary.getState().purgeCanvasRoot(id);
      }
    } else {
      useLibrary.getState().purgeCanvasRoot(id);
    }
    deletedCanvases.add(id);
    await storage.deleteCanvas(id);
    const index = await storage.getIndex();
    const order = index.order.filter((x) => x !== id);
    const remaining = order.filter((x) => mine.has(x));
    if (remaining.length === 0) {
      const doc = emptyDoc("Canvas 1", useProjects.getState().activeId ?? undefined);
      await storage.saveCanvas(doc);
      order.push(doc.id);
      remaining.push(doc.id);
    }
    return { order, remaining };
  });
  // the canvas that took the cards opens (else the left neighbour)
  const nextId = mergedInto ?? remaining[Math.max(0, pos - 1)] ?? remaining[0];
  await storage.setIndex({ order, activeId: nextId });
  await openCanvas(nextId);
  return mergedInto ? { openedId: nextId, mergedInto } : { openedId: nextId };
}

export function renameActiveCanvas(name: string): void {
  canvasStore.getState().rename(name);
  // a failed flush rejects (C5) and what it owed stays owed: log it here, never an unhandled rejection
  saveNow().catch((err) => term.error("storage", `save after a rename failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined));
}

export async function jumpToCanvas(indexOneBased: number): Promise<void> {
  const target = useApp.getState().canvases[indexOneBased - 1];
  if (target) await switchToCanvas(target.id);
}

export async function cycleCanvas(dir: 1 | -1): Promise<void> {
  const { canvases, activeId } = useApp.getState();
  if (canvases.length < 2) return;
  const at = canvases.findIndex((c) => c.id === activeId);
  const next = canvases[(at + dir + canvases.length) % canvases.length];
  await switchToCanvas(next.id);
}

/* ------------------------------ ingestion ------------------------------ */

const queue = new IngestQueue(2);
queue.onPending = () => {
  /* the counter is bumped explicitly below so it also covers "waiting" */
};

/** Ingest depth for the Processes tab / system.snapshot (Phase 4, F8): probes running + waiting. */
export function ingestStats(): { pending: number } {
  return { pending: queue.pending };
}

/** The probe job's two slow dependencies — swappable in tests (Node has no decoder). */
export const probeDeps = { probe: probeAndPoster, stat: statFile };
export function configureProbe(patch: Partial<typeof probeDeps>): void {
  Object.assign(probeDeps, patch);
}

/** The cache key of a file — also the tail of its shared poster key. */
const probeCacheKeyOf = (path: string, ident: { size: number; mtime: number }) => probeCacheKey(path, ident.size, ident.mtime);

/** size + mtime for the cache key: the browser File already knows them; a disk path is stat-ed once; session blobs never cache. */
async function identify(file: DroppedFile): Promise<{ size: number; mtime: number } | null> {
  if (file.ephemeral) return null; // FIRST: a session blob URL is new every session and every re-drop — a cache row could never hit (review M1)
  if (file.size !== undefined && file.lastModified !== undefined) return { size: file.size, mtime: file.lastModified };
  const st = await probeDeps.stat(file.path);
  return st ? { size: st.size, mtime: st.lastModified } : null;
}

/** Probes in flight by cache key — two nodes of one file dropped together share ONE decode and one poster. */
const probing = new Map<string, Promise<{ result: ProbeResult; posterKey: string }>>();

/** every probe settle of a frame in ONE settleNodeRuns per canvas (fifty cache hits = one store commit, S5) */
const ingestSettles = createSettleBatch({ settle: settleNodeRuns });

/** the declared box of a media card of `kind` whose pixel size is known (the asset manifest's size rule — createNode's, never a literal) */
function probedBox(nodeId: string, kind: string, width: number, height: number): { width: number; height: number } | undefined {
  const g = withGeometry({ id: nodeId, type: "asset", position: { x: 0, y: 0 }, data: { kind, width, height } });
  return typeof g.width === "number" && typeof g.height === "number" ? { width: g.width, height: g.height } : undefined;
}

/** the facts a probe read — only the ones it knows (an image has no duration) — plus `needsProbe` deleted */
function probedFacts(m: { durationSec?: number; width?: number; height?: number; avgColor?: string }, posterKey: string): Record<string, unknown> {
  const facts: Record<string, unknown> = { posterKey, needsProbe: undefined };
  if (m.width !== undefined) facts.width = m.width;
  if (m.height !== undefined) facts.height = m.height;
  if (m.avgColor !== undefined) facts.avgColor = m.avgColor;
  if (m.durationSec !== undefined) facts.durationSec = m.durationSec;
  return facts;
}

/**
 * Queue probe+poster jobs for freshly created media cards (born with `needsProbe`). Exported so the
 * generators' reference uploads reuse the exact same pipeline; the open sweep re-probes a card a reload
 * found unread. Callers announce work.pendingChanged(+n) beforehand; each job announces -1 as it finishes.
 *
 * Each card is an `ingest.probe` RUN of the card (`nodeIds`, the canvas CAPTURED now, lane `ingest`, verb
 * Reading — its pill says Queued / Reading; not cancellable), and the run ends in the ONE terminal writer
 * (the node status standard S5): success settles `done` with the media facts (pixel size, duration,
 * poster, colour; `needsProbe` deleted) and the declared box; a failure settles `failed` with
 * `unreadable`. The settle lands on the captured canvas even when another one is open by then, and the
 * settles of one frame are ONE write (`ingestSettles`). The run leaves the registry after its settle.
 *
 * Phase 5: the probe cache is consulted FIRST — a hit fills the card from `{meta, posterKey}` without
 * creating a <video> (after checking the shared poster still exists); posters of dropped files are
 * content-keyed (`poster:h:<hash>`) and shared by every node of that file; two nodes of one file probed
 * together share one in-flight decode. The poster and its thumbnail go through THE picture writer
 * (`storePicture`); a hit asks it for the thumbnail only when the index lacks it.
 */
export function enqueueProbe(created: { nodeId: string; file: DroppedFile }[], opts: { canvasId?: string } = {}): void {
  const canvasId = opts.canvasId ?? canvasStore.getState().id;
  if (!canvasId) {
    // no canvas to settle on (a pristine store): nothing can show these cards
    term.warn("ingest", `${created.length} probe(s) not started: no canvas is open`);
    if (created.length) workPending(-created.length, "ingest");
    return;
  }
  const projectId = useProjects.getState().activeId ?? undefined; // Phase 12: history scopes per project
  for (const { nodeId, file } of created) {
    const kind = kindFromName(file.name) ?? "video";
    let runId: string;
    try {
      runId = createRun({ kind: "ingest.probe", label: `probe ${file.name}`, nodeIds: [nodeId], canvasId, lane: "ingest", verb: "Reading", projectId }).runId;
    } catch (err) {
      // BUSY: this card is being read already — that run settles it
      term.debug("ingest", `${file.name}: not probed again — ${err instanceof Error ? err.message : String(err)}`, undefined, { nodeId });
      workPending(-1, "ingest", { nodeId });
      continue;
    }
    const settle = (item: Omit<SettleItem, "nodeId">) => ingestSettles.add(canvasId, { nodeId, ...item });
    const done = { status: "done" as const, runId, kind: "ingest.probe" };
    queue.enqueue({
      run: async () => {
        const t0 = performance.now();
        runRegistry.started(runId); // a queue slot opened: Queued → Reading (R4)
        const ctx = { nodeId, runId };
        try {
          const ident = await identify(file);
          const cacheKey = ident ? probeCacheKeyOf(file.path, ident) : null;
          const hit = ident ? await probeCache.lookup(file.path, ident.size, ident.mtime, { nodeId }) : null;
          // a hit counts only while its shared poster still exists (a partial reset can wipe posters but not the cache)
          if (hit && (await getPosterUrl(hit.posterKey))) {
            const m = hit.meta;
            // the thumbnail: made by the scheduler only when the index lacks it (no bytes written, nothing primed again)
            storePicture({ sourceKey: hit.posterKey }).catch((err) => term.debug("ingest", `thumbnail check for ${file.name} failed: ${err instanceof Error ? err.message : String(err)}`, undefined, ctx));
            await settle({ outcome: done, patch: probedFacts(m, hit.posterKey), box: m.width && m.height ? probedBox(nodeId, kind, m.width, m.height) : undefined });
            term.debug("ingest", `cache hit ${file.name} — no decoder touched`, undefined, ctx);
            eventHub.emit("ingest.probed", { nodeId, ok: true, ms: Math.round(performance.now() - t0), cached: true }, ctx);
            safeTransition(runId, "done");
            return;
          }
          if (hit) await probeCache.forget(hit.cacheKey); // a stale record (its poster is gone): probe again and re-remember
          let job = cacheKey ? probing.get(cacheKey) : undefined;
          const joined = Boolean(job);
          if (!job) {
            job = (async () => {
              const src = toMediaSrc(file.path, file.ephemeral);
              const result = await probeDeps.probe(src, kind);
              const posterKey = cacheKey ? contentPosterKey(cacheKey) : `poster:${nodeId}`;
              // THE picture writer: the poster once, its 480 px thumbnail from the probe's own halving chain, both primed + indexed
              await storePicture({ sourceKey: posterKey, bytes: result.poster, ...(result.thumb ? { thumb: result.thumb } : {}) });
              if (ident && cacheKey) {
                await probeCache.remember(file.path, ident.size, ident.mtime, {
                  meta: { kind, durationSec: result.durationSec, width: result.width, height: result.height, avgColor: result.avgColor, posterKey },
                  posterKey,
                });
              }
              return { result, posterKey };
            })();
            if (cacheKey) {
              const k = cacheKey;
              probing.set(k, job);
              job.then(
                () => probing.delete(k),
                () => probing.delete(k),
              );
            }
          }
          const { result, posterKey } = await job;
          await settle({ outcome: done, patch: probedFacts(result, posterKey), box: probedBox(nodeId, kind, result.width, result.height) });
          if (joined) term.debug("ingest", `${file.name} shared an in-flight probe`, undefined, ctx);
          eventHub.emit("ingest.probed", { nodeId, ok: true, ms: Math.round(performance.now() - t0), cached: false }, ctx);
          safeTransition(runId, "done");
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await settle({ outcome: { status: "failed", runId, kind: "ingest.probe", error: err }, patch: { needsProbe: undefined, unreadable: true } });
          eventHub.emit("ingest.probed", { nodeId, ok: false, ms: Math.round(performance.now() - t0), error: message }, ctx);
          safeTransition(runId, "failed", err);
        } finally {
          workPending(-1, "ingest", { nodeId });
        }
      },
    });
  }
}

/** what the open sweep settles on a session file's card that a reload found unread */
export const SESSION_FILE_GONE = "This session's file is gone — drop it again.";

/**
 * After an open (S5): a card saved with `needsProbe` and no run reading it is read again — a disk file is
 * re-probed (the probe cache answers without a decoder when the file is unchanged); a session file (the
 * blob URL of an earlier session) settles failed + `unreadable` with SESSION_FILE_GONE. A card whose probe
 * is still running (a switch back mid-ingest) is left to that run.
 */
function sweepUnprobed(canvasId: string): void {
  const reprobe: { nodeId: string; file: DroppedFile }[] = [];
  const gone: SettleItem[] = [];
  for (const n of canvasStore.getState().nodes) {
    const d = n.data as { needsProbe?: unknown; path?: unknown; name?: unknown; ephemeral?: unknown };
    if (d.needsProbe !== true || runRegistry.activeForNode(n.id)) continue;
    const path = typeof d.path === "string" ? d.path : "";
    if (d.ephemeral === true || !path) {
      gone.push({ nodeId: n.id, outcome: { status: "failed", kind: "ingest.probe", error: new KernelError("NOT_FOUND", SESSION_FILE_GONE) }, patch: { needsProbe: undefined, unreadable: true } });
      continue;
    }
    const name = typeof d.name === "string" && d.name ? d.name : (path.split(/[\\/]/).pop() ?? path);
    reprobe.push({ nodeId: n.id, file: { path, name, ephemeral: false } });
  }
  if (gone.length) void settleNodeRuns(canvasId, gone);
  if (reprobe.length) {
    term.info("ingest", `${reprobe.length} card(s) saved before their file was read — reading again`, reprobe.map((r) => r.file.path).join("\n"));
    workPending(reprobe.length, "ingest");
    enqueueProbe(reprobe, { canvasId });
  }
}

export function ingestFiles(files: DroppedFile[], origin: XYPosition): void {
  const app = useApp.getState();
  const { kept, ignored } = filterMedia(files);
  if (ignored > 0) app.toast(`${ignored} non-media file${ignored === 1 ? "" : "s"} ignored`);
  if (kept.length === 0) return;

  eventHub.emit("ingest.dropped", { count: kept.length });
  const created = canvasStore.getState().addAssetPlaceholders(kept, origin);
  workPending(created.length, "ingest");
  enqueueProbe(created);
}

export async function importViaPicker(originClient: { x: number; y: number }, screenToFlow: (p: { x: number; y: number }) => XYPosition): Promise<void> {
  const files = await pickMediaFiles();
  if (files.length > 0) ingestFiles(files, screenToFlow(originClient));
}
