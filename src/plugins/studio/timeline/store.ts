/**
 * The timeline STORE (FP2-4): the open project's timeline documents, the
 * active one, the selection, the clipboard, the transport (playhead, playing,
 * rate) and the view (zoom, scroll) — plus a per-document undo history the
 * global Ctrl+Z reaches through the undo-provider registry ("studio" owns the
 * Studio tab). Every edit goes through `applyEdit(docId, op)`: the op is one
 * of the pure functions in ops.ts, the previous document is pushed on the
 * past stack (ONE step per command — a drag's live values never come here),
 * the new one is persisted to `broll-studio`. Documents are immutable
 * objects, so history keeps references, never clones.
 */
import { create } from "zustand";
import { KernelError } from "../../../kernel/protocol/errors";
import { registerHistoryProvider } from "../../../kernel/registry/history";
import { refreshLinkedCompounds } from "../canvasSequences";
import { buildSubComposition, openCompoundClipIds, orphanSubCompositions, refreshSubCompositions, subIdOf } from "../subCompositions";
import { useProjects } from "../../../projects/projectsStore";
import { getStudioDb } from "../db";
import { perf } from "../../../debug/perf";
import { clocks, type ClockDriver } from "../../../kernel/media/playClock";
import { TIMELINE_SCHEMA_VERSION, clipDuration, docDuration, findClip, round, type TimelineDoc } from "./model";
import { TimelineOpError, migrateV1, type ClipboardClip } from "./ops";

export const HISTORY_LIMIT = 50;
export const DEFAULT_PX_PER_SEC = 60;
export const MIN_PX_PER_SEC = 4;
export const MAX_PX_PER_SEC = 800;

export interface Transport {
  playing: boolean;
  /** shuttle rate: 1 forward, −1 backwards, 2 / 4 fast; 0 = stopped (K) */
  rate: number;
  playheadSec: number;
  /** the preview-axis time (hovering the timeline) — shown instead of the playhead when set */
  hoverSec: number | null;
  loop: boolean;
}

export interface TimelineViewState {
  pxPerSec: number;
  /** the timeline second at the left edge */
  scrollSec: number;
  /** the timeline area's width in px — zoomFit needs it (the view reports it) */
  viewportPx: number;
  /** the tool: select (A) or split (B — a click splits) */
  tool: "select" | "split";
}

interface TimelineState {
  docs: TimelineDoc[];
  activeId: string | null;
  selection: string[];
  clipboard: ClipboardClip[];
  transport: Transport;
  /** 2026-09-18: where each document's playhead was when another became active */
  playheads: Record<string, number>;
  view: TimelineViewState;
  /** the id of the last-committed history step, for UI badges */
  rev: number;
  setActive: (id: string | null) => void;
  setSelection: (ids: string[]) => void;
  setTransport: (patch: Partial<Transport>) => void;
  setView: (patch: Partial<TimelineViewState>) => void;
  setClipboard: (c: ClipboardClip[]) => void;
}

export const useTimeline = create<TimelineState>((set) => ({
  docs: [],
  activeId: null,
  selection: [],
  clipboard: [],
  transport: { playing: false, rate: 0, playheadSec: 0, hoverSec: null, loop: false },
  playheads: {},
  view: { pxPerSec: DEFAULT_PX_PER_SEC, scrollSec: 0, viewportPx: 0, tool: "select" },
  rev: 0,
  setActive: (activeId) =>
    set((s) => {
      if (s.activeId === activeId) return s;
      // the leaving document keeps where its playhead IS — the clock's time while it plays (S9), never a stale commit
      const playheads = s.activeId ? { ...s.playheads, [s.activeId]: livePlayheadOf(s) } : s.playheads;
      // one transport for the app: a switch STOPS playback (the old document's player is a still now) and restores the new one's playhead
      return { activeId, selection: [], playheads, transport: { playing: false, rate: 0, playheadSec: (activeId && playheads[activeId]) || 0, hoverSec: null, loop: s.transport.loop } };
    }),
  setSelection: (selection) => set({ selection }),
  setTransport: (patch) => set((s) => ({ transport: { ...s.transport, ...patch } })),
  setView: (patch) => set((s) => ({ view: { ...s.view, ...patch } })),
  setClipboard: (clipboard) => set({ clipboard }),
}));
useTimeline.subscribe(() => perf.count("storeUpdates")); // a timeline / transport write is a store write (the HUD's store/s)

/* ------------------------------------------------------------------ history */

const histories = new Map<string, { past: TimelineDoc[]; future: TimelineDoc[] }>();
function historyOf(id: string) {
  let h = histories.get(id);
  if (!h) {
    h = { past: [], future: [] };
    histories.set(id, h);
  }
  return h;
}

export function historyDepth(id: string): { past: number; future: number } {
  const h = histories.get(id);
  return { past: h?.past.length ?? 0, future: h?.future.length ?? 0 };
}

/* ------------------------------------------------------------------ documents */

export function docOf(id: string): TimelineDoc {
  const d = useTimeline.getState().docs.find((x) => x.id === id);
  if (!d) throw new KernelError("NOT_FOUND", `No sequence "${id}".`, `This project's sequences: ${useTimeline.getState().docs.map((x) => x.id).join(", ") || "none"}. (studio.listSequences)`);
  return d;
}

/** the active document, or the named one */
export function resolveDoc(id?: string): TimelineDoc {
  const key = id ?? useTimeline.getState().activeId;
  if (!key) throw new KernelError("NOT_FOUND", "No sequence is open in the Studio.", "Pass sequenceId, or open one in the Studio tab (studio.listSequences).");
  return docOf(key);
}

function replaceDoc(next: TimelineDoc): void {
  useTimeline.setState((s) => ({ docs: s.docs.map((d) => (d.id === next.id ? next : d)), rev: s.rev + 1 }));
}

async function persist(doc: TimelineDoc): Promise<void> {
  if (doc.origin?.preview || doc.sub) return; // 2026-09-18: a previewed clip's sequence lives in memory only — never a record, never a tab; 2026-09-20: an opened compound too (its data is the clip)
  await (await getStudioDb()).put("sequences", doc);
}

/** 2026-09-18: forget every transient preview sequence but `keepId` (a new card is being viewed) */
export function dropTransientDocs(keepId?: string): void {
  const s = useTimeline.getState();
  const doomed = s.docs.filter((d) => d.origin?.preview && d.id !== keepId).map((d) => d.id);
  if (doomed.length === 0) return;
  for (const id of doomed) histories.delete(id);
  useTimeline.setState((st) => ({ docs: st.docs.filter((d) => !doomed.includes(d.id)), activeId: st.activeId && doomed.includes(st.activeId) ? null : st.activeId }));
}

/** map a pure op's failure to a kernel error (the codes line up) */
export function opError(e: unknown): never {
  if (e instanceof TimelineOpError) throw new KernelError(e.code === "OVERLAP" ? "REJECTED" : e.code === "LOCKED" ? "REJECTED" : e.code, e.message, e.detail ?? (e.code === "OVERLAP" ? "Clips on a track never overlap — move it to a free stretch, or another track." : e.code === "LOCKED" ? "The track is locked (the padlock in its header)." : ""));
  throw e;
}

/**
 * Apply ONE edit as ONE undo step: the previous document goes on the past
 * stack, the future is cleared, the result is stamped, stored and persisted.
 * Returns the new document (the same object when the op changed nothing).
 */
export function applyEdit(docId: string, op: (doc: TimelineDoc) => TimelineDoc, opts: { snapshot?: boolean } = {}): TimelineDoc {
  const before = docOf(docId);
  let after: TimelineDoc;
  try {
    after = op(before);
  } catch (e) {
    return opError(e);
  }
  if (after === before) return before;
  const stamped: TimelineDoc = { ...after, updatedAt: Date.now() };
  if (opts.snapshot !== false) {
    const h = historyOf(docId);
    h.past.push(before);
    if (h.past.length > HISTORY_LIMIT) h.past.shift();
    h.future = [];
  }
  replaceDoc(stamped);
  void persist(stamped).catch(() => {});
  // a selection that names clips that left the document is pruned
  const s = useTimeline.getState();
  if (s.selection.length && s.selection.some((id) => !findClip(stamped, id))) s.setSelection(s.selection.filter((id) => !!findClip(stamped, id)));
  return stamped;
}

export function undoTimeline(docId: string): boolean {
  const h = histories.get(docId);
  const cur = useTimeline.getState().docs.find((d) => d.id === docId);
  if (!h || h.past.length === 0 || !cur) return false;
  const prev = h.past.pop()!;
  h.future.push(cur);
  replaceDoc(prev);
  void persist(prev).catch(() => {});
  return true;
}

export function redoTimeline(docId: string): boolean {
  const h = histories.get(docId);
  const cur = useTimeline.getState().docs.find((d) => d.id === docId);
  if (!h || h.future.length === 0 || !cur) return false;
  const next = h.future.pop()!;
  h.past.push(cur);
  replaceDoc(next);
  void persist(next).catch(() => {});
  return true;
}

/** the undo provider the Studio tab registers at activation ("studio" owns the "studio" view) */
export function armTimelineHistory(): () => void {
  const active = () => useTimeline.getState().activeId;
  return registerHistoryProvider({
    id: "studio",
    views: ["studio"],
    canUndo: () => (active() ? historyDepth(active()!).past > 0 : false),
    canRedo: () => (active() ? historyDepth(active()!).future > 0 : false),
    undo: () => (active() ? undoTimeline(active()!) : false),
    redo: () => (active() ? redoTimeline(active()!) : false),
  });
}

/* ------------------------------------------------------------------ loading */

function isV2(r: unknown): r is TimelineDoc {
  return !!r && typeof r === "object" && (r as { schemaVersion?: number }).schemaVersion === TIMELINE_SCHEMA_VERSION;
}

/** the active project's timelines, oldest first; v1 sequences are migrated and written back once */
export async function loadTimelines(): Promise<void> {
  const pid = useProjects.getState().activeId;
  const d = await getStudioDb();
  const raw = (await d.getAll("sequences")) as unknown[];
  const docs: TimelineDoc[] = [];
  for (const r of raw) {
    if (isV2(r)) docs.push(r);
    else {
      const migrated = migrateV1(r as Parameters<typeof migrateV1>[0]);
      await d.put("sequences", migrated);
      docs.push(migrated);
    }
  }
  const mine = pid ? docs.filter((x) => x.projectId === pid) : [];
  mine.sort((a, b) => a.createdAt - b.createdAt);
  useTimeline.setState((s) => ({ docs: mine, activeId: s.activeId && mine.some((x) => x.id === s.activeId) ? s.activeId : null }));
}

let inited: Promise<void> | null = null;
export function initTimelines(): Promise<void> {
  inited ??= loadTimelines().catch((e) => {
    inited = null;
    throw e;
  });
  return inited;
}

export async function insertDoc(doc: TimelineDoc): Promise<void> {
  await persist(doc);
  useTimeline.setState((s) => ({ docs: [...s.docs, doc], activeId: doc.id, selection: [] }));
}

/** Persist a timeline for any project; updates the live store only when that project is currently open. */
export async function insertDocForProject(doc: TimelineDoc): Promise<void> {
  await persist(doc);
  if (useProjects.getState().activeId === doc.projectId) {
    useTimeline.setState((s) => ({
      docs: s.docs.some((d) => d.id === doc.id) ? s.docs : [...s.docs, doc],
      activeId: s.activeId ?? doc.id,
    }));
  }
}

export async function deleteDoc(id: string): Promise<void> {
  const doc = docOf(id);
  if (!doc.origin?.preview && !doc.sub) await (await getStudioDb()).delete("sequences", id);
  histories.delete(id);
  subSynced.delete(id);
  useTimeline.setState((s) => ({ docs: s.docs.filter((d) => d.id !== id), activeId: s.activeId === id ? null : s.activeId }));
}

/** the project.delete cascade (L5): remove that project's timelines; answers how many went */
export async function deleteTimelinesForProject(projectId: string): Promise<number> {
  const d = await getStudioDb();
  const doomed = ((await d.getAll("sequences")) as { id: string; projectId: string }[]).filter((s) => s.projectId === projectId);
  for (const s of doomed) {
    await d.delete("sequences", s.id);
    histories.delete(s.id);
  }
  useTimeline.setState((s) => ({ docs: s.docs.filter((x) => x.projectId !== projectId) }));
  return doomed.length;
}

/* ------------------------------------------------------------------ transport helpers (pure over the store) */

/**
 * A live playhead another clock provides for one document (the media standard S8): the canvas strip registers the
 * Inspector clock in timeline seconds while the Inspector plays the card whose own sequence the strip shows. The
 * committed `transport.playheadSec` changes only on pause / seek / ended then — `livePlayhead()` is what a command
 * or a gesture reads for "where the playhead is NOW". `read` answers null when it has nothing live to say.
 */
export interface LivePlayheadSource {
  docId: string;
  read(): number | null;
}
let liveSource: LivePlayheadSource | null = null;

/** register the live source (the newest wins); returns the disposer */
export function setLivePlayheadSource(src: LivePlayheadSource): () => void {
  liveSource = src;
  return () => {
    if (liveSource === src) liveSource = null;
  };
}

/** the playhead now, over one state (pure over the module's live sources): the live source's time for the active
 *  document while it has one, else the transport clock's time while it PLAYS the active document, else the commit */
function livePlayheadOf(s: Pick<TimelineState, "activeId" | "transport">): number {
  if (liveSource && liveSource.docId === s.activeId) {
    const t = liveSource.read();
    if (t !== null && Number.isFinite(t)) return round(t);
  }
  const f = clocks.transport.get();
  if (s.activeId !== null && f.playing && f.sourceId === s.activeId && Number.isFinite(f.t)) return round(f.t);
  return s.transport.playheadSec;
}

/** the playhead now: what a command, a gesture or studio.getState reads — never `transport.playheadSec`, which is the COMMIT */
export function livePlayhead(): number {
  return livePlayheadOf(useTimeline.getState());
}

/** move the committed playhead (clamped to the document); answers the committed value */
export function seekTo(sec: number, docId?: string): number {
  const s = useTimeline.getState();
  const id = docId ?? s.activeId;
  const doc = id ? s.docs.find((d) => d.id === id) : undefined;
  const max = doc ? docDuration(doc) : Number.MAX_SAFE_INTEGER; // 2026-09-18: an unknown document never pins the playhead at 0
  const at = round(Math.max(0, Math.min(max, sec)));
  s.setTransport({ playheadSec: at });
  // a seek to the value of the LAST commit changes nothing in the store (play from 0, then Home while it plays), so the
  // lease sees no change: the playing clock is moved here
  const l = activeLease();
  if (l && l.docId === useTimeline.getState().activeId && Math.abs(clocks.transport.get().t - at) > 0.0005) l.driver.seeked(at, "transport");
  return at;
}

/* ------------------------------------------------------------------ the transport clock (the media standard S9) */

/**
 * THE TRANSPORT IS A CLOCK. `transport.playheadSec` is the COMMITTED playhead: it is written on a pause, a stop, a
 * seek, the end of the timeline and `setActive` — never per frame. While the transport plays, the playhead is
 * `clocks.transport` (timeline seconds of the active document), published by the ONE Preview that drives it.
 *
 * A Preview drives through a lease: `driveTransport(driverId, docId)` takes `clocks.transport` (the NEWEST lease
 * wins — the previous Preview's driver reads `active === false`) and keeps the clock in step with the store's
 * discrete changes: a committed playhead that differs from the clock is a seek, `playing` / `rate` flips become the
 * clock's play / pause / rate. `release()` gives the clock up; a lease released while its document still plays
 * commits the clock's time first, so the next Preview to drive picks it up where it was.
 */
export interface TransportLease {
  readonly docId: string;
  readonly driver: ClockDriver;
  /** the clock is this lease's (no newer Preview took it) */
  readonly active: boolean;
  release(): void;
}

let lease: TransportLease | null = null;

/** the lease whose driver holds `clocks.transport`, if any */
function activeLease(): TransportLease | null {
  return lease && lease.driver.active ? lease : null;
}

export function driveTransport(driverId: string, docId: string): TransportLease {
  const clock = clocks.transport;
  const was = clock.get();
  const carried = was.sourceId === docId ? was.t : null; // a newer Preview takes over a running clock where it is
  const driver = clock.drive(driverId, docId);
  const s0 = useTimeline.getState();
  driver.publish(carried ?? (s0.activeId === docId ? s0.transport.playheadSec : (s0.playheads[docId] ?? 0)));
  if (s0.activeId === docId && s0.transport.playing) {
    driver.setRate(s0.transport.rate || 1);
    driver.play();
  }
  const unsub = useTimeline.subscribe((s, prev) => {
    if (!driver.active) return;
    if (s.activeId !== docId) {
      if (clock.get().playing) driver.pause(); // another document is being edited: this one stops (setActive saved its playhead)
      return;
    }
    const t = s.transport;
    const p = prev.transport;
    if ((t.playheadSec !== p.playheadSec || s.activeId !== prev.activeId) && Math.abs(t.playheadSec - clock.get().t) > 0.0005) driver.seeked(t.playheadSec, "transport");
    if (t.rate !== p.rate && t.rate !== 0) driver.setRate(t.rate);
    if (t.playing && !clock.get().playing) driver.play();
    else if (!t.playing && clock.get().playing) driver.pause();
  });
  const me: TransportLease = {
    docId,
    driver,
    get active() {
      return driver.active;
    },
    release() {
      unsub();
      if (lease === me) lease = null;
      if (!driver.active) return;
      const s = useTimeline.getState();
      const f = clock.get();
      if (s.activeId === docId && f.playing && Math.abs(f.t - s.transport.playheadSec) > 0.0005) s.setTransport({ playheadSec: round(f.t) });
      driver.release();
    },
  };
  lease = me;
  return me;
}

/** stop playback where it is: the live playhead becomes the commit (K, Space, the pause button, an agent) */
export function pauseTransport(): void {
  const s = useTimeline.getState();
  const at = livePlayhead();
  if (!s.transport.playing && s.transport.rate === 0 && at === s.transport.playheadSec) return;
  s.setTransport({ playing: false, rate: 0, playheadSec: at });
}

/** the end of the timeline (or of the reverse shuttle): the clock ends there and the store commits once */
function endTransport(l: TransportLease, at: number): void {
  l.driver.publish(at);
  l.driver.ended();
  useTimeline.getState().setTransport({ playheadSec: at, playing: false, rate: 0 });
}

/**
 * Advance the playhead by wall-clock seconds at the current rate through the driving lease — a clock publish, never
 * a store write — and stop at the ends (the one commit) or loop. Nothing happens without a driving lease on the
 * active document. The clock keeps full precision (a per-frame millisecond rounding ran the wall clock 2 % fast at
 * 60 fps); a COMMIT rounds.
 */
export function tickTransport(dtSec: number): void {
  const s = useTimeline.getState();
  const l = activeLease();
  if (!s.transport.playing || !l || l.docId !== s.activeId) return;
  const doc = s.docs.find((d) => d.id === s.activeId);
  const end = doc ? docDuration(doc) : 0;
  const lo = doc?.inSec ?? 0;
  const hi = doc?.outSec ?? end;
  let t = clocks.transport.get().t + dtSec * s.transport.rate;
  if (s.transport.rate > 0 && t >= hi) {
    if (s.transport.loop) t = lo;
    else return endTransport(l, round(hi));
  }
  if (s.transport.rate < 0 && t <= lo) return endTransport(l, round(lo));
  l.driver.publish(t);
}

/** the playing video read back as the playhead (the Preview's "the video is the clock"): a clock publish — bounded by
 *  the play range like the wall clock (an Out point inside a clip ends or loops there) */
export function publishTransport(sec: number): void {
  const l = activeLease();
  const s = useTimeline.getState();
  if (!l || l.docId !== s.activeId || !s.transport.playing) return;
  const doc = s.docs.find((d) => d.id === s.activeId);
  const hi = doc ? (doc.outSec ?? docDuration(doc)) : Number.POSITIVE_INFINITY;
  if (s.transport.rate > 0 && sec >= hi) {
    if (s.transport.loop) return l.driver.publish(doc?.inSec ?? 0);
    return endTransport(l, round(hi));
  }
  l.driver.publish(sec);
}

/** the clip under the playhead on the main track, else the first clip under it on any track */
export function clipUnderPlayhead(doc: TimelineDoc, sec: number): string | null {
  const main = doc.tracks.find((t) => t.main);
  const hit = (track: typeof doc.tracks[number]) => track.clips.find((c) => sec >= c.startSec && sec < c.startSec + clipDuration(c));
  if (main) {
    const c = hit(main);
    if (c) return c.id;
  }
  for (const t of doc.tracks) {
    const c = hit(t);
    if (c) return c.id;
  }
  return null;
}

/**
 * 2026-09-17: the live link between a canvas sequence and the compounds made
 * from it — after every change of the documents, compounds whose source moved
 * on take its tracks again (a background patch: no history step, persisted).
 */
export function armLinkedCompoundSync(): () => void {
  let scheduled = false;
  const sync = () => {
    scheduled = false;
    const docs = useTimeline.getState().docs;
    const changed = refreshLinkedCompounds(docs, Date.now(), openCompoundClipIds(docs));
    if (changed.length === 0) return;
    useTimeline.setState((s) => ({ docs: s.docs.map((d) => changed.find((c) => c.id === d.id) ?? d), rev: s.rev + 1 }));
    for (const d of changed) void persist(d).catch(() => {});
  };
  const unsub = useTimeline.subscribe((s, prev) => {
    if (s.docs === prev.docs || scheduled) return;
    scheduled = true;
    queueMicrotask(sync);
  });
  return unsub;
}

/* ------------------------------------------------------------------ opened compound clips (2026-09-20) */

/** each opened composition's updatedAt as last written into its clip */
const subSynced = new Map<string, number>();

/**
 * Open a compound clip as its own composition: a transient document (the
 * clip's nested tracks, the parent's frame) that becomes the active one. A
 * second open of the same clip finds the open composition.
 */
export function openSubComposition(parentId: string, clipId: string): TimelineDoc {
  const parent = docOf(parentId);
  const id = subIdOf(parentId, clipId);
  const have = useTimeline.getState().docs.find((d) => d.id === id);
  if (have) {
    useTimeline.getState().setActive(id);
    return have;
  }
  const doc = buildSubComposition(parent, clipId, Date.now());
  subSynced.set(doc.id, doc.updatedAt); // opened = in step with the clip; nothing is written back until an edit
  useTimeline.setState((s) => ({ docs: [...s.docs, doc] }));
  useTimeline.getState().setActive(id);
  return doc;
}

/** close an opened composition (its edits are in the clip already) and make its document the active one; answers that document's id */
export function closeSubComposition(id: string): string {
  const doc = docOf(id);
  if (!doc.sub) throw new KernelError("BAD_PARAMS", `"${doc.name}" is not an opened compound clip.`, "studio.openCompound opens one (double-click a compound clip).");
  const parentId = doc.sub.docId;
  histories.delete(id);
  subSynced.delete(id);
  useTimeline.setState((s) => ({ docs: s.docs.filter((d) => d.id !== id) }));
  const st = useTimeline.getState();
  if (st.activeId === id) st.setActive(st.docs.some((d) => d.id === parentId) ? parentId : null);
  return parentId;
}

/**
 * The write-back: after every change of the documents, each opened
 * composition that moved is written into its clip (a background patch on the
 * parent — no history step; a parent that is itself open carries it further
 * up on the next pass), and a composition whose clip is gone closes itself.
 */
export function armSubCompositionSync(): () => void {
  let scheduled = false;
  const sync = () => {
    scheduled = false;
    const docs = useTimeline.getState().docs;
    const orphans = orphanSubCompositions(docs);
    if (orphans.length > 0) {
      for (const id of orphans) {
        histories.delete(id);
        subSynced.delete(id);
      }
      useTimeline.setState((s) => ({ docs: s.docs.filter((d) => !orphans.includes(d.id)), activeId: s.activeId && orphans.includes(s.activeId) ? null : s.activeId }));
      return; // the next pass (this set fired the subscription) writes back
    }
    const changed = refreshSubCompositions(docs, Date.now(), subSynced);
    if (changed.length === 0) return;
    useTimeline.setState((s) => ({ docs: s.docs.map((d) => changed.find((c) => c.id === d.id) ?? d), rev: s.rev + 1 }));
    for (const d of changed) void persist(d).catch(() => {});
  };
  const unsub = useTimeline.subscribe((s, prev) => {
    if (s.docs === prev.docs || scheduled) return;
    scheduled = true;
    queueMicrotask(sync);
  });
  return unsub;
}

/** Tests only. */
export function resetTimelineForTests(): void {
  lease?.release();
  lease = null;
  subSynced.clear();
  histories.clear();
  inited = null;
  useTimeline.setState({ docs: [], activeId: null, selection: [], clipboard: [], transport: { playing: false, rate: 0, playheadSec: 0, hoverSec: null, loop: false }, playheads: {}, view: { pxPerSec: DEFAULT_PX_PER_SEC, scrollSec: 0, viewportPx: 0, tool: "select" }, rev: 0 });
}
