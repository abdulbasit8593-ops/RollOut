/**
 * The Studio's state (Phase 9 → FP2-4): the ready-video POOL of the open
 * canvas (fed by `ctx.media.pool()`, re-read on `studio.poolChanged`), the
 * grid selection, and the fullscreen "play the main track" run. The documents
 * themselves — timelines since FP2-4 — live in timeline/store.ts; the
 * functions below are the Phase 9 command vocabulary (create / add / move /
 * remove / rename / delete a "sequence") expressed over the timeline's main
 * track, so saved recipes and agents keep working.
 *
 * Nothing here snapshots the canvas store — sequences are their own data
 * (the timeline keeps its own history, reached by Ctrl+Z on the Studio tab).
 */
import { create } from "zustand";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import type { PoolEntry } from "../../kernel/media/pool";
import type { MediaHandle } from "../../kernel/protocol/media";
import type { LibraryItem } from "../../kernel/protocol/libraryTypes";
import { libraryAccess } from "../../state/libraryAccess";
import { adjustOf, isIdentity } from "../../media/grade/schema";
import { DEFAULT_MEDIA_VIEW, type MediaViewState } from "./mediaPane/model";
import { buildCanvasSequence, compoundInputOf, isSeqId, isSequenceCardDoc, seqIdOf, sequenceOfCard, type CardLike } from "./canvasSequences";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useProjects } from "../../projects/projectsStore";
import { newId } from "../../utils/ids";
import { clipDuration, mainTrack, sortClips, type Clip, type TimelineDoc } from "./timeline/model";
import { addClip, createDoc, layoutMain, removeClips, setDocProps, type ClipInput } from "./timeline/ops";
import { applyEdit, deleteDoc, deleteTimelinesForProject, docOf, dropTransientDocs, initTimelines, insertDoc, insertDocForProject, loadTimelines, resetTimelineForTests, useTimeline } from "./timeline/store";

export type { TimelineDoc as Sequence };

/** a pool entry as a clip input: the handle travels, never bytes (rule 4) */
export function clipInputOf(e: PoolEntry): ClipInput {
  const c: ClipInput = { kind: e.meta.kind === "audio" ? "audio" : e.meta.kind === "image" ? "image" : "video", handle: e.handle, nodeId: e.nodeId, name: e.name, requested: e.nodeType === "genVideo" }; // 2026-09-17: audio entries land as audio clips; 2026-09-18: images as image clips
  if (e.meta.posterKey) c.posterKey = e.meta.posterKey;
  if (e.meta.durationSec !== undefined) c.sourceDurationSec = e.meta.durationSec;
  // 2026-10-11: the card's grade comes along (parsed by the schema; a malformed or identity grade is none) — graded B-rolls stay graded in the cut
  if (e.adjust !== undefined) {
    const a = adjustOf(e.adjust);
    if (!isIdentity(a)) c.adjust = a;
  }
  return c;
}

/* ------------------------------------------------------- Library items (2026-10-11) */

/** a Library item rides a pool id list as `library:<itemId>` — any canvas's clip, or a scanned folder's, joins a cut without a card */
export const LIBRARY_PREFIX = "library:";
export const isLibraryId = (id: string): boolean => id.startsWith(LIBRARY_PREFIX);
export const libraryIdOf = (id: string): string => id.slice(LIBRARY_PREFIX.length);

/** A Library item as a pool entry (the Media pane's Library view, the `library:` ids): the handle travels, never bytes; null when the item has no bytes anywhere. */
export function libraryPoolEntry(item: LibraryItem, handle: MediaHandle | null): PoolEntry | null {
  if (!handle) return null;
  const kind = item.mediaKind ?? "video";
  return {
    nodeId: LIBRARY_PREFIX + item.id,
    nodeType: "library",
    name: item.name,
    handle,
    meta: {
      kind,
      ...(item.durationSec !== undefined ? { durationSec: item.durationSec } : {}),
      ...(item.width !== undefined ? { width: item.width } : {}),
      ...(item.height !== undefined ? { height: item.height } : {}),
      ...(item.posterKey ? { posterKey: item.posterKey } : {}),
      ...(item.tags.length ? { tags: item.tags } : {}),
      ...(item.categories.length ? { categories: item.categories } : {}),
    },
  };
}

/** every Library item with bytes as a pool entry (pure over the items map — the pane memoises on its identity) */
export function libraryEntriesOf(items: Record<string, LibraryItem>, handleOf: (item: LibraryItem) => MediaHandle | null): PoolEntry[] {
  const out: PoolEntry[] = [];
  for (const item of Object.values(items)) {
    if (item.missing) continue;
    const e = libraryPoolEntry(item, handleOf(item));
    if (e) out.push(e);
  }
  return out;
}

/** one Library item as a pool entry, through the seam (null while the plugin is off, the id unknown or the file nowhere) */
export function libraryEntryOf(itemId: string): PoolEntry | null {
  const access = libraryAccess();
  if (!access.present) return null;
  const item = access.store.getState().items[itemId];
  return item ? libraryPoolEntry(item, access.itemHandle(item)) : null;
}

/** a command that may name Library items lets the Library load first (its store is lazy; activate starts it, a bare dispatch may come earlier) */
export async function ensureLibraryEntries(ids: readonly string[]): Promise<void> {
  if (!ids.some(isLibraryId)) return;
  const access = libraryAccess();
  if (!access.present) throw new KernelError("NOT_AVAILABLE", "The Library plugin is off.", "Enable it in Settings → Plugins, or add the clip to the canvas and use its card id.");
  await access.store.getState().init();
}

/** the main track's clips in order — the Phase 9 "sequence" view of a timeline */
export function mainClips(doc: TimelineDoc): Clip[] {
  const t = mainTrack(doc);
  return t ? sortClips(t.clips) : [];
}

export function sequenceDuration(doc: TimelineDoc): number {
  return mainClips(doc).reduce((sum, c) => sum + clipDuration(c), 0);
}

// --------------------------------------------------------------------- store

interface StudioState {
  /** the ready-video pool of the open canvas (ctx.media.pool()) */
  pool: PoolEntry[];
  /** 2026-09-16: the Media pane's tab, sidebar item, search, sort and grid / list (session; studio.setMediaView) */
  mediaView: MediaViewState;
  /** 2026-09-17: the Studio tab's last active sequence — taken back when the canvas panel leaves a canvas sequence active */
  lastStudioSeq: string | null;
  /** 2026-09-18: canvas sequences whose Studio tab was CLOSED (the document lives on — the card keeps its timeline); Media opens them again */
  closedSeqIds: string[];
  closeSeq: (id: string) => void;
  openSeq: (id: string) => void;
  setMediaView(patch: Partial<Omit<MediaViewState, "side">> & { side?: string }): void;
  /** grid selection: pool nodeIds, in click order */
  selected: string[];
  /** a sequence is playing through the fullscreen slot (Task 6) */
  playing: { runId: string; sequenceId: string; index: number } | null;
  refreshPool(): void;
  select(id: string, mode?: "one" | "toggle" | "range"): void;
  clearSelection(): void;
}

let ctx: PluginContext | null = null;

/** activate wires the PluginContext in; deactivate passes null. */
export function configureStudio(c: PluginContext | null): void {
  ctx = c;
  if (!c) useStudio.setState({ pool: [], selected: [] });
}

export function getStudioCtx(): PluginContext | null {
  return ctx;
}

export const useStudio = create<StudioState>((set) => ({
  pool: [],
  mediaView: DEFAULT_MEDIA_VIEW,
  lastStudioSeq: null,
  closedSeqIds: readClosed(),
  closeSeq: (id) =>
    set((s) => {
      const next = s.closedSeqIds.includes(id) ? s.closedSeqIds : [...s.closedSeqIds, id];
      writeClosed(next);
      return { closedSeqIds: next };
    }),
  openSeq: (id) =>
    set((s) => {
      if (!s.closedSeqIds.includes(id)) return s;
      const next = s.closedSeqIds.filter((x) => x !== id);
      writeClosed(next);
      return { closedSeqIds: next };
    }),
  setMediaView: (patch) =>
    set((st) => {
      const { side, ...rest } = patch;
      const tab = rest.tab ?? st.mediaView.tab;
      // only DEFINED fields land — the command passes every field, undefined ones must not erase the query / sort / layout (2026-09-16 crash)
      const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Partial<MediaViewState>;
      const next: MediaViewState = { ...st.mediaView, ...defined, tab };
      if (side !== undefined) next.side = { ...st.mediaView.side, [tab]: side };
      return { mediaView: next };
    }),
  selected: [],
  playing: null,
  refreshPool: () =>
    set((st) => {
      const pool = ctx?.media.pool() ?? [];
      // prune ids that left the pool (a canvas switch, a deleted card) — a stale "3 selected" fed
      // raw node-id error toasts into createSequence (review round, A1); click order is preserved
      return { pool, selected: st.selected.filter((id) => isLibraryId(id) || pool.some((e) => e.nodeId === id)) }; // a Library tile's selection is not the pool's to prune
    }),
  select: (id, mode = "one") =>
    set((st) => {
      if (mode === "toggle") return { selected: st.selected.includes(id) ? st.selected.filter((x) => x !== id) : [...st.selected, id] };
      if (mode === "range" && st.selected.length > 0) {
        const ids = st.pool.map((e) => e.nodeId);
        const a = ids.indexOf(st.selected[st.selected.length - 1]);
        const b = ids.indexOf(id);
        if (a >= 0 && b >= 0) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          const range = ids.slice(lo, hi + 1);
          return { selected: [...st.selected.filter((x) => !range.includes(x)), ...range] };
        }
      }
      return { selected: [id] };
    }),
  clearSelection: () => set({ selected: [] }),
}));

/** the active sequence, kept on the timeline store since FP2-4 */
export function setActiveSequence(id: string | null): void {
  useTimeline.getState().setActive(id);
}

// ------------------------------------------------------- sequence operations

const CLOSED_KEY = "bcv:studio-closed-sequences";
function readClosed(): string[] {
  try {
    const raw = localStorage.getItem(CLOSED_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function writeClosed(ids: string[]): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify(ids));
  } catch {
    /* private mode */
  }
}

/** the sequence-node plugin builds documents through these (the Studio owns the database) */
export const studioProjectId = (): string => projectIdNow();
export const insertSequenceDoc = (doc: TimelineDoc): Promise<void> => insertDoc(doc);
export const insertSequenceDocForProject = (doc: TimelineDoc): Promise<void> => insertDocForProject(doc);

const projectIdNow = (): string => {
  const id = useProjects.getState().activeId;
  if (!id) throw new KernelError("NOT_AVAILABLE", "No project is open.", "Sequences are project-scoped — open a project first.");
  return id;
};

export function clipsFromPool(nodeIds: string[]): ClipInput[] {
  const pool = useStudio.getState().pool;
  const docs = useTimeline.getState().docs;
  const missing = nodeIds.filter((id) => (isSeqId(id) ? !docs.some((d) => d.id === seqIdOf(id)) : isLibraryId(id) ? libraryEntryOf(libraryIdOf(id)) === null : !pool.some((e) => e.nodeId === id)));
  if (missing.length > 0) {
    throw new KernelError(
      "NOT_FOUND",
      `Not in the pool: ${missing.join(", ")}.`,
      "READY media cards of the OPEN canvas join by card id (the pool is the Studio grid); a canvas sequence rides as seq:<id>; a Library item — from any canvas or folder — as library:<itemId> (library.list finds them; an item whose file is missing cannot join).",
    );
  }
  // 2026-09-17: a "seq:<id>" names a canvas sequence — it lands as a COMPOUND clip (its tracks deep-copied); 2026-10-11: "library:<id>" a Library item
  return nodeIds.map((id) => (isSeqId(id) ? compoundInputOf(docs.find((d) => d.id === seqIdOf(id))!) : isLibraryId(id) ? clipInputOf(libraryEntryOf(libraryIdOf(id))!) : clipInputOf(pool.find((e) => e.nodeId === id)!)));
}

/* ------------------------------------------------------- canvas sequences (2026-09-17) */

/**
 * The sequence of the clip being VIEWED (2026-09-18): transient — built from the card (its trim / speed carried), kept in
 * memory while it shows, replaced by the next viewed clip, never persisted, never listed. Its edits that belong to the
 * card (In / Out) go to the card through trim.set; a cut worth keeping starts with "Edit in a new sequence".
 */
export async function ensureCanvasSequenceFor(nodeId: string, rebuild = false): Promise<TimelineDoc> {
  const cs = canvasStore.getState();
  const card = cs.nodes.find((n) => n.id === nodeId);
  if (!card) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "");
  const like: CardLike = { id: card.id, type: card.type, data: card.data as Record<string, unknown> };
  const have = sequenceOfCard(useTimeline.getState().docs, cs.id, nodeId);
  if (have && have.origin?.preview && !rebuild) {
    dropTransientDocs(have.id);
    return have;
  }
  if (have) await deleteDoc(have.id); // a stale persisted card-own sequence from before 2026-09-18, or a rebuild
  dropTransientDocs();
  const name = (card.data as { name?: string }).name?.trim() || `Card ${nodeId.slice(-4)}`;
  const doc = buildCanvasSequence({ projectId: projectIdNow(), canvasId: cs.id ?? "", name, card: like, preview: true });
  await insertDoc(doc);
  return doc;
}

/**
 * 2026-09-18: the one-time sweep of the sequences a clip PREVIEW used to persist (every click on a card made one and the
 * Studio listed them all) — a canvas sequence whose card exists but is not a sequence card is junk; it goes. A sequence
 * card's document and the free timelines stay; an orphan (its card deleted) goes too.
 */
export async function cleanupStaleCardSequences(): Promise<number> {
  const cs = canvasStore.getState();
  if (!cs.id) return 0;
  // a card-own sequence (its card exists but is a plain media card) and an ORPHAN (its card is gone) both go — the user wants no junk (2026-09-18)
  const doomed = useTimeline.getState().docs.filter((d) => d.origin && d.origin.canvasId === cs.id && d.origin.nodeId && !d.origin.preview && !isSequenceCardDoc(d, cs.nodes as never));
  for (const d of doomed) await deleteDoc(d.id);
  return doomed.length;
}

export async function createCanvasSequence(name: string): Promise<TimelineDoc> {
  const cs = canvasStore.getState();
  const doc = buildCanvasSequence({ projectId: projectIdNow(), canvasId: cs.id ?? "", name });
  await insertDoc(doc);
  return doc;
}

/** Load the ACTIVE project's sequences (oldest first). Safe with no project (empty). */
export async function loadSequences(): Promise<void> {
  await loadTimelines();
}

/** Memoized first load (activate calls it; a failure retries on the next call). */
export function initStudio(): Promise<void> {
  return initTimelines();
}

export function listSequences(): TimelineDoc[] {
  return useTimeline.getState().docs;
}

export async function createSequence(name: string, nodeIds: string[]): Promise<TimelineDoc> {
  const now = Date.now();
  let doc = createDoc({ id: newId("seq"), projectId: projectIdNow(), name, now });
  const inputs = clipsFromPool(nodeIds);
  const main = mainTrack(doc)!;
  for (const input of inputs) doc = addClip(doc, main.id, input).doc;
  await insertDoc(doc);
  return doc;
}

export async function addToSequence(id: string, nodeIds: string[]): Promise<TimelineDoc> {
  await ensureLibraryEntries(nodeIds);
  const inputs = clipsFromPool(nodeIds);
  return applyEdit(id, (doc) => {
    const main = mainTrack(doc)!;
    let next = doc;
    for (const input of inputs) next = addClip(next, main.id, input).doc;
    return next;
  });
}

/** the Phase 9 index-based reorder of the main track */
export async function moveClip(id: string, from: number, to: number): Promise<TimelineDoc> {
  const doc = docOf(id);
  const clips = mainClips(doc);
  const n = clips.length;
  if (from < 0 || from >= n || to < 0 || to >= n) throw new KernelError("REJECTED", `Cannot move clip ${from} to ${to}.`, `The sequence has ${n} clip(s); indexes are 0-based.`);
  return applyEdit(id, (d) => {
    const main = mainTrack(d)!;
    const order = mainClips(d);
    const [c] = order.splice(from, 1);
    order.splice(to, 0, c);
    // re-seat by order, then let the magnet lay them out
    const reseated = order.map((clip, i) => ({ ...clip, startSec: i }));
    return layoutMain({ ...d, tracks: d.tracks.map((t) => (t.id === main.id ? { ...t, clips: reseated } : t)) });
  });
}

export async function removeClip(id: string, index: number): Promise<TimelineDoc> {
  const doc = docOf(id);
  const clips = mainClips(doc);
  if (index < 0 || index >= clips.length) throw new KernelError("REJECTED", `No clip ${index}.`, `The sequence has ${clips.length} clip(s); indexes are 0-based.`);
  return applyEdit(id, (d) => removeClips(d, [clips[index].id]));
}

export async function renameSequence(id: string, name: string): Promise<TimelineDoc> {
  return applyEdit(id, (d) => setDocProps(d, { name }));
}

export async function deleteSequence(id: string): Promise<void> {
  await deleteDoc(id);
}

/** 2026-09-17: a copy of a sequence (fresh ids everywhere; "<name> copy") */
export async function duplicateSequence(id: string, name?: string): Promise<TimelineDoc> {
  const src = docOf(id);
  const now = Date.now();
  const copy: TimelineDoc = {
    ...structuredClone(src),
    id: newId("seq"),
    name: name?.trim() || `${src.name} copy`,
    tracks: src.tracks.map((t) => ({ ...structuredClone(t), id: newId("trk"), clips: t.clips.map((c) => ({ ...structuredClone(c), id: newId("clip"), keyframes: c.keyframes.map((k) => ({ ...k, id: newId("kf") })) })) })),
    markers: src.markers.map((m) => ({ ...m, id: newId("mk") })),
    createdAt: now,
    updatedAt: now,
  };
  await insertDoc(copy);
  return copy;
}

/** The project.delete cascade (L5): remove that project's sequences; answers how many went. */
export async function deleteSequencesForProject(projectId: string): Promise<number> {
  return deleteTimelinesForProject(projectId);
}

// ------------------------------------------------------------------ playback

/**
 * Play the main track through the fullscreen slot (P9.2, L10): ONE <video>,
 * the src swapped clip by clip (rule 6), as ONE cancellable kernel run — the
 * Processes ✕ works, and closing the player (Esc/✕/backdrop) cancels the run
 * too. Unresolvable clips (bytes gone) are skipped with a warning; a fully
 * unresolvable sequence fails before any UI flashes. The timeline's own
 * preview (the compositor) is the editing view; this is "watch it big".
 */
export async function playSequence(id: string): Promise<{ runId: string; clips: number; skipped: number }> {
  const c = ctx;
  if (!c) throw new KernelError("NOT_AVAILABLE", "Studio is not active.", "Enable the Studio plugin in Settings → Plugins.");
  const seq = docOf(id);
  const clips = mainClips(seq).filter((x) => x.enabled && x.kind === "video" && x.handle);
  if (useStudio.getState().playing) throw new KernelError("REJECTED", "A sequence is already playing.", "Stop it first — the ✕ in Processes, or close the player.");
  if (clips.length === 0) throw new KernelError("REJECTED", `"${seq.name}" has no clips to play on its main track.`, "Add clips from the pool first.");
  // reserve SYNCHRONOUSLY, before the first await — a double-click on Play must not start two runs (review round, B2)
  useStudio.setState({ playing: { runId: "pending", sequenceId: seq.id, index: -1 } });

  let playable: { src: string; i: number }[];
  let skipped: number;
  const srcs: (string | null)[] = [];
  try {
    for (const clip of clips) srcs.push(await c.media.url(clip.handle!));
    playable = srcs.map((src, i) => ({ src, i })).filter((x): x is { src: string; i: number } => x.src !== null);
    skipped = clips.length - playable.length;
    if (playable.length === 0) {
      throw new KernelError("NOT_FOUND", `No clip of "${seq.name}" can be resolved.`, "The bytes are gone (a factory reset, or deleted disk files). Rebuild the sequence from the pool.");
    }
  } catch (e) {
    useStudio.setState({ playing: null }); // the reservation dies with the throw
    throw e;
  }

  const run = c.runs.start("studio.playSequence", `Play "${seq.name}" (${playable.length} clip${playable.length === 1 ? "" : "s"})`);
  run.started(); // playback begins now (runs start queued)
  for (let i = 0; i < clips.length; i += 1) {
    if (srcs[i] === null) c.log.warn(`clip ${i + 1} "${clips[i].name}" skipped — its bytes are gone`);
  }

  let pos = 0;
  let unwatch: (() => void) | null = null; // declared BEFORE cleanup closes over it — no TDZ tripwire (review round, B3)
  let stopping = false;
  const cleanup = () => {
    unwatch?.();
    useStudio.setState({ playing: null });
  };
  const advance = (): void => {
    if (run.finished) return;
    pos += 1;
    if (pos >= playable.length) {
      run.progress(100);
      run.done();
      cleanup();
      useApp.getState().setFullscreen(null);
      c.log.info(`"${seq.name}" finished (${playable.length} clip${playable.length === 1 ? "" : "s"})`);
      return;
    }
    showCurrent();
  };
  const showCurrent = (): void => {
    const { src, i } = playable[pos];
    const clip = clips[i];
    const myPos = pos; // a stale onEnded/onError (double "ended", a re-end during the src swap) must advance ONCE (review round, B4)
    useStudio.setState({ playing: { runId: run.runId, sequenceId: seq.id, index: i } });
    run.progress(Math.round((pos / playable.length) * 100), clip.name);
    useApp.getState().setFullscreen({
      kind: "video",
      src,
      name: `${seq.name} · ${pos + 1}/${playable.length} — ${clip.name}`,
      loop: false,
      onEnded: () => {
        if (pos === myPos) advance();
      },
      onError: () => {
        // minted but undecodable (a deleted disk file, a codec WebView2 cannot play) — skip it like an unresolvable clip (review round, A2)
        if (pos !== myPos) return;
        c.log.warn(`clip ${pos + 1} "${clip.name}" failed to load — skipped`);
        advance();
      },
    });
  };
  run.onCancel(() => {
    cleanup();
    useApp.getState().setFullscreen(null); // idempotent when the close CAUSED the cancel
    c.log.info(`playback of "${seq.name}" stopped`);
  });
  showCurrent();
  // the player closing under us (Esc, ✕, backdrop) means STOP — cancel through the kernel so Processes agrees
  unwatch = useApp.subscribe((s2, prev) => {
    if (s2.fullscreen === null && prev.fullscreen !== null && !run.finished && !stopping) {
      stopping = true;
      void c.commands.dispatch("run.cancel", { runId: run.runId });
    }
  });
  return { runId: run.runId, clips: playable.length, skipped };
}

/** Tests only. */
export function resetStudioForTests(): void {
  useStudio.setState({ pool: [], selected: [], playing: null, mediaView: DEFAULT_MEDIA_VIEW });
  resetTimelineForTests();
}
