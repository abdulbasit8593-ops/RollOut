/**
 * The Studio store (Phase 9, P9.1/P9.2): the pool mirror (from
 * `ctx.media.pool()` — the Media Plane feed, wired by activate), the grid
 * selection, and SEQUENCES — named ordered clip lists persisted in
 * `broll-studio` (ONE object store; records carry `projectId` and are
 * filtered at read time — the canvases pattern). A clip SNAPSHOTS what
 * playback needs (the durable MediaHandle, name, poster key, duration), so a
 * sequence outlives its canvas cards: the bytes stay in the blob store and
 * the handle still resolves. `requested: true` marks a generated clip whose
 * duration is the REQUESTED seconds, not a probed fact (L9).
 *
 * Every user mutation arrives through the `studio.*` commands (commands.ts);
 * this module holds the bodies. Nothing here snapshots the canvas store —
 * sequences are their own data, like prompts and library items.
 */
import { create } from "zustand";
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "../../kernel/services/databases";
import { KernelError } from "../../kernel/protocol/errors";
import type { MediaHandle } from "../../kernel/protocol/media";
import type { PoolEntry } from "../../kernel/media/pool";
import type { PluginContext } from "../../kernel/plugins/context";
import { newId } from "../../utils/ids";
import { useProjects } from "../../projects/projectsStore";
import { useApp } from "../../state/appStore";

// ---------------------------------------------------------------------- data

export interface SequenceClip {
  /** where the bytes live — durable across sessions (rule 4: handles, never blobs) */
  handle: MediaHandle;
  /** the source card, for "Reveal on canvas" (the card may be gone — the clip still plays) */
  nodeId?: string;
  name: string;
  posterKey?: string;
  durationSec?: number;
  /** true = a generated clip: durationSec is the REQUESTED length, not probed (L9) */
  requested: boolean;
  /** declared for the future timeline; UNUSED in v0 (no trimming — a stated non-goal) */
  in?: number;
  out?: number;
}

export interface Sequence {
  id: string;
  projectId: string;
  name: string;
  clips: SequenceClip[];
  createdAt: number;
  updatedAt: number;
}

/** Snapshot a pool entry into a clip (no undefined-valued keys — IDB records stay clean). */
export function clipOf(e: PoolEntry): SequenceClip {
  const c: SequenceClip = { handle: e.handle, nodeId: e.nodeId, name: e.name, requested: e.nodeType === "genVideo" };
  if (e.meta.posterKey) c.posterKey = e.meta.posterKey;
  if (e.meta.durationSec !== undefined) c.durationSec = e.meta.durationSec;
  return c;
}

export function sequenceDuration(s: Sequence): number {
  return s.clips.reduce((sum, c) => sum + (c.durationSec ?? 0), 0);
}

// ------------------------------------------------------------------ database

let db: Promise<IDBPDatabase> | null = null;
function getDb(): Promise<IDBPDatabase> {
  if (!db) {
    // the STRING LITERAL matters: the mediaPlane drift guards pin every "broll-…" literal
    // to APP_DATABASES and count const-opened databases — broll-studio is in the const list
    db = openDB("broll-studio", 1, {
      upgrade(d) {
        d.createObjectStore("sequences", { keyPath: "id" });
      },
    });
  }
  return db;
}
registerDbCloser("broll-studio", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});

// --------------------------------------------------------------------- store

interface StudioState {
  /** the ready-video pool of the open canvas (ctx.media.pool()) */
  pool: PoolEntry[];
  /** grid selection: pool nodeIds, in click order */
  selected: string[];
  /** the ACTIVE project's sequences */
  sequences: Sequence[];
  activeSequenceId: string | null;
  /** a sequence is playing through the fullscreen slot (Task 6) */
  playing: { runId: string; sequenceId: string; index: number } | null;
  refreshPool(): void;
  select(id: string, mode?: "one" | "toggle" | "range"): void;
  clearSelection(): void;
  setActiveSequence(id: string | null): void;
}

let ctx: PluginContext | null = null;

/** activate wires the PluginContext in; deactivate passes null. */
export function configureStudio(c: PluginContext | null): void {
  ctx = c;
  if (!c) useStudio.setState({ pool: [], selected: [] });
}

export const useStudio = create<StudioState>((set) => ({
  pool: [],
  selected: [],
  sequences: [],
  activeSequenceId: null,
  playing: null,
  refreshPool: () =>
    set((st) => {
      const pool = ctx?.media.pool() ?? [];
      // prune ids that left the pool (a canvas switch, a deleted card) — a stale "3 selected" fed
      // raw node-id error toasts into createSequence (review round, A1); click order is preserved
      return { pool, selected: st.selected.filter((id) => pool.some((e) => e.nodeId === id)) };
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
  setActiveSequence: (activeSequenceId) => set({ activeSequenceId }),
}));

// ------------------------------------------------------- sequence operations

const projectIdNow = (): string => {
  const id = useProjects.getState().activeId;
  if (!id) throw new KernelError("NOT_AVAILABLE", "No project is open.", "Sequences are project-scoped — open a project first.");
  return id;
};

function seqOf(id: string): Sequence {
  const s = useStudio.getState().sequences.find((x) => x.id === id);
  if (!s) throw new KernelError("NOT_FOUND", `No sequence "${id}".`, `This project's sequences: ${useStudio.getState().sequences.map((x) => x.id).join(", ") || "none"}. (studio.listSequences)`);
  return s;
}

async function putSequence(seq: Sequence): Promise<Sequence> {
  const next = { ...seq, updatedAt: Date.now() };
  await (await getDb()).put("sequences", next);
  useStudio.setState((st) => ({ sequences: st.sequences.map((x) => (x.id === next.id ? next : x)) }));
  return next;
}

function clipsFromPool(nodeIds: string[]): SequenceClip[] {
  const pool = useStudio.getState().pool;
  const missing = nodeIds.filter((id) => !pool.some((e) => e.nodeId === id));
  if (missing.length > 0) {
    throw new KernelError("NOT_FOUND", `Not in the pool: ${missing.join(", ")}.`, "Only READY videos of the OPEN canvas can join a sequence (the pool is the Studio grid).");
  }
  return nodeIds.map((id) => clipOf(pool.find((e) => e.nodeId === id)!));
}

/** Load the ACTIVE project's sequences (oldest first). Safe with no project (empty). */
export async function loadSequences(): Promise<void> {
  const pid = useProjects.getState().activeId;
  const all = pid ? ((await (await getDb()).getAll("sequences")) as Sequence[]).filter((s) => s.projectId === pid) : [];
  all.sort((a, b) => a.createdAt - b.createdAt);
  useStudio.setState({ sequences: all });
}

let inited: Promise<void> | null = null;
/** Memoized first load (activate calls it; a failure retries on the next call). */
export function initStudio(): Promise<void> {
  inited ??= loadSequences().catch((e) => {
    inited = null;
    throw e;
  });
  return inited;
}

export async function createSequence(name: string, nodeIds: string[]): Promise<Sequence> {
  const now = Date.now();
  const seq: Sequence = { id: newId("seq"), projectId: projectIdNow(), name, clips: clipsFromPool(nodeIds), createdAt: now, updatedAt: now };
  await (await getDb()).put("sequences", seq);
  useStudio.setState((st) => ({ sequences: [...st.sequences, seq], activeSequenceId: seq.id }));
  return seq;
}

export async function addToSequence(id: string, nodeIds: string[]): Promise<Sequence> {
  const s = seqOf(id);
  return putSequence({ ...s, clips: [...s.clips, ...clipsFromPool(nodeIds)] });
}

export async function moveClip(id: string, from: number, to: number): Promise<Sequence> {
  const s = seqOf(id);
  const n = s.clips.length;
  if (from < 0 || from >= n || to < 0 || to >= n) throw new KernelError("REJECTED", `Cannot move clip ${from} to ${to}.`, `The sequence has ${n} clip(s); indexes are 0-based.`);
  const clips = [...s.clips];
  const [c] = clips.splice(from, 1);
  clips.splice(to, 0, c);
  return putSequence({ ...s, clips });
}

export async function removeClip(id: string, index: number): Promise<Sequence> {
  const s = seqOf(id);
  if (index < 0 || index >= s.clips.length) throw new KernelError("REJECTED", `No clip ${index}.`, `The sequence has ${s.clips.length} clip(s); indexes are 0-based.`);
  return putSequence({ ...s, clips: s.clips.filter((_, i) => i !== index) });
}

export async function renameSequence(id: string, name: string): Promise<Sequence> {
  return putSequence({ ...seqOf(id), name });
}

export async function deleteSequence(id: string): Promise<void> {
  seqOf(id);
  await (await getDb()).delete("sequences", id);
  useStudio.setState((st) => ({ sequences: st.sequences.filter((x) => x.id !== id), activeSequenceId: st.activeSequenceId === id ? null : st.activeSequenceId }));
}

/** The project.delete cascade (L5): remove that project's sequences; answers how many went. */
export async function deleteSequencesForProject(projectId: string): Promise<number> {
  const d = await getDb();
  const doomed = ((await d.getAll("sequences")) as Sequence[]).filter((s) => s.projectId === projectId);
  for (const s of doomed) await d.delete("sequences", s.id);
  useStudio.setState((st) => ({ sequences: st.sequences.filter((s) => s.projectId !== projectId) }));
  return doomed.length;
}

// ------------------------------------------------------------------ playback

/**
 * Play a sequence through the fullscreen slot (P9.2, L10): ONE <video>, the
 * src swapped clip by clip (rule 6), as ONE cancellable kernel run — the
 * Processes ✕ works, and closing the player (Esc/✕/backdrop) cancels the run
 * too. Unresolvable clips (bytes gone) are skipped with a warning; a fully
 * unresolvable sequence fails before any UI flashes.
 */
export async function playSequence(id: string): Promise<{ runId: string; clips: number; skipped: number }> {
  const c = ctx;
  if (!c) throw new KernelError("NOT_AVAILABLE", "Studio is not active.", "Enable the Studio plugin in Settings → Plugins.");
  const seq = seqOf(id);
  if (useStudio.getState().playing) throw new KernelError("REJECTED", "A sequence is already playing.", "Stop it first — the ✕ in Processes, or close the player.");
  if (seq.clips.length === 0) throw new KernelError("REJECTED", `"${seq.name}" has no clips.`, "Add clips from the pool first.");
  // reserve SYNCHRONOUSLY, before the first await — a double-click on Play must not start two runs (review round, B2)
  useStudio.setState({ playing: { runId: "pending", sequenceId: seq.id, index: -1 } });

  let playable: { src: string; i: number }[];
  let skipped: number;
  const srcs: (string | null)[] = [];
  try {
    for (const clip of seq.clips) srcs.push(await c.media.url(clip.handle));
    playable = srcs.map((src, i) => ({ src, i })).filter((x): x is { src: string; i: number } => x.src !== null);
    skipped = seq.clips.length - playable.length;
    if (playable.length === 0) {
      throw new KernelError("NOT_FOUND", `No clip of "${seq.name}" can be resolved.`, "The bytes are gone (a factory reset, or deleted disk files). Rebuild the sequence from the pool.");
    }
  } catch (e) {
    useStudio.setState({ playing: null }); // the reservation dies with the throw
    throw e;
  }

  const run = c.runs.start("studio.playSequence", `Play "${seq.name}" (${playable.length} clip${playable.length === 1 ? "" : "s"})`);
  for (let i = 0; i < seq.clips.length; i += 1) {
    if (srcs[i] === null) c.log.warn(`clip ${i + 1} "${seq.clips[i].name}" skipped — its bytes are gone`);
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
    const clip = seq.clips[i];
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
  useStudio.setState({ pool: [], selected: [], sequences: [], activeSequenceId: null, playing: null });
  inited = null;
}
