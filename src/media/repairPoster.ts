/**
 * Poster REPAIR (the media standard S7, rebuild step C7): a video card whose
 * picture cannot be shown gets the clip's first frame decoded into its
 * poster key — once per poster key per session, through the media
 * scheduler's `posterRepair` job (lane decode, held while a gesture or
 * playback is busy). Two doors, and neither reads a picture that is fine:
 *
 * - the SWEEP on a canvas open reads KEYS only. `listPosterKeys()` runs once
 *   per session into a Set; a card's poster key that the listing lacks is
 *   confirmed with `hasKeys` (a key written after the listing) and, still
 *   missing, declared as a BACKGROUND repair (visible cards first). A poster
 *   key is checked once per session (the verified Set): a canvas switch
 *   repeats nothing, and a healthy open costs zero poster reads.
 * - an EMPTY or UNDECODABLE poster is caught where it is drawn: CardPicture's
 *   error path declares the same job (priority near). That door verifies the
 *   stored poster first — one that decodes is never overwritten; the derived
 *   pictures (the thumbnail) are remade from it instead.
 *
 * Every write goes through the one picture writer (`storePicture`, replace:
 * the thumbnail is remade, every result derived from the old bytes is
 * forgotten), and the card's average colour / size is a no-snapshot patch on
 * the canvas the repair started on (C4 / C6: a switched canvas gets it in its
 * stored document). Browser only (the decode needs a <video>).
 */
import { canvasStore } from "../state/canvasStore";
import { queueNodePatch } from "../state/patchQueue";
import { getStorage } from "../storage/storage";
import { mediaService } from "../kernel/media/mediaService";
import { eventHub } from "../kernel/events/hub";
import { PRIORITY, type MediaScheduler } from "../kernel/media/scheduler";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { isMediaReady } from "../kernel/media/pool";
import { posterRepairJob, type PosterRepairParams } from "./jobs/repairJob";
import { probeAndPoster, type ProbeResult } from "./probe";
import { storePicture, type PictureWrite } from "./pictures";
import { term } from "../plugins/terminal/store";
import { perf } from "../debug/perf";
import { browserIdle, mediaScheduler } from "./mediaWiring";
import { cardVisibility } from "../canvas/cardVisibility";

/* ------------------------------------------------------------------ the repair (the posterRepair job's body) */

/** what one repair touches — the app's by default, fakes in tests */
export interface PosterRepairIo {
  /** a decode is possible here (a browser page) */
  available(): boolean;
  /** the clip's playable URL */
  clipUrl(blobKey: string): Promise<string | null>;
  /** the clip's first frame as a poster (+ its thumbnail, average colour, size) */
  firstFrame(url: string): Promise<ProbeResult>;
  /** the stored poster's bytes (read ONLY on the drawn-failure door — never by the sweep) */
  readPoster(posterKey: string): Promise<Blob | null>;
  /** the bytes are a picture a browser can draw */
  decodes(blob: Blob): Promise<boolean>;
  /** THE picture writer */
  store(w: PictureWrite): Promise<void>;
  /** the open canvas and its cards showing a poster key (the patch targets) */
  canvasId(): string | null;
  cardsShowing(posterKey: string): string[];
  patch(p: { canvasId: string | null; nodeId: string; data: Record<string, unknown> }): void;
}

async function browserDecodes(blob: Blob): Promise<boolean> {
  if (blob.size === 0) return false;
  if (typeof createImageBitmap !== "function") return true; // nothing to ask: the bytes are there
  try {
    const bmp = await createImageBitmap(blob);
    const ok = bmp.width > 0 && bmp.height > 0;
    bmp.close();
    return ok;
  } catch {
    return false;
  }
}

const appIo: PosterRepairIo = {
  available: () => typeof document !== "undefined",
  clipUrl: (blobKey) => mediaService.url({ src: "blob", key: blobKey }),
  firstFrame: (url) => probeAndPoster(url, "video"),
  readPoster: (key) => getStorage().getPoster(key),
  decodes: browserDecodes,
  store: (w) => storePicture(w),
  canvasId: () => canvasStore.getState().id,
  cardsShowing: (posterKey) => canvasStore.getState().nodes.filter((n) => (n.data as { posterKey?: unknown }).posterKey === posterKey).map((n) => n.id),
  patch: (p) => queueNodePatch(p),
};

let io: PosterRepairIo = appIo;

/** tests: swap parts of the repair's IO (undefined → the app's) */
export function configurePosterRepair(patch: Partial<PosterRepairIo> | null): void {
  io = patch ? { ...appIo, ...patch } : appIo;
}

/** poster keys a repair was attempted for this session (success or not): never twice */
const attempted = new Set<string>();
const inFlight = new Map<string, Promise<boolean>>();

/**
 * Repair one poster key: false when it could not. `missing` (the sweep's door) skips the stored-poster check —
 * the key is known to be absent. Keyed by the POSTER key: every card showing it shares one repair.
 */
export function repairVideoPoster(p: PosterRepairParams): Promise<boolean> {
  const { posterKey, blobKey, nodeId } = p;
  const running = inFlight.get(posterKey);
  if (running) return running;
  if (attempted.has(posterKey) || !io.available()) return Promise.resolve(false);
  attempted.add(posterKey);
  // the patch lands on the canvas the need came from — the sweep names it, a drawn card is on the open one
  // (a switch mid-decode sends it to the stored document, C6)
  const canvasId = p.canvasId !== undefined ? p.canvasId : io.canvasId();
  const job = (async () => {
    try {
      if (!p.missing) {
        const stored = await io.readPoster(posterKey);
        if (stored && (await io.decodes(stored))) {
          // the poster is fine — what failed was derived from it (a thumbnail, a revoked URL): remake that, keep the poster
          await io.store({ sourceKey: posterKey, bytes: stored, alreadyStored: true, replace: true });
          term.debug("media", `the poster of ${nodeId} is fine — remade the pictures derived from it`, undefined, { nodeId });
          return true;
        }
      }
      const url = await io.clipUrl(blobKey);
      if (!url) return false;
      const r = await io.firstFrame(url);
      await io.store({ sourceKey: posterKey, bytes: r.poster, ...(r.thumb ? { thumb: r.thumb } : {}), replace: true });
      const data: Record<string, unknown> = { avgColor: r.avgColor, ...(r.width ? { width: r.width, height: r.height } : {}) };
      const ids = new Set(io.canvasId() === canvasId ? io.cardsShowing(posterKey) : []);
      ids.add(nodeId);
      for (const id of ids) io.patch({ canvasId, nodeId: id, data }); // background patches (C4: one commit per frame) — never a snapshot
      term.debug("media", `poster repaired for ${nodeId} — decoded the clip's first frame`, undefined, { nodeId });
      return true;
    } catch (e) {
      term.warn("media", `poster repair failed for ${nodeId}: ${e instanceof Error ? e.message : String(e)}`, undefined, { nodeId });
      return false;
    } finally {
      inFlight.delete(posterKey);
    }
  })();
  inFlight.set(posterKey, job);
  return job;
}

/* ------------------------------------------------------------------ the sweep (keys only) */

/** a ready video card of the open canvas, in work order (visible first) */
export interface PosterCard {
  nodeId: string;
  blobKey: string;
  posterKey: string;
}

export const POSTER_SWEEP_OWNER = "posterRepair.sweep";

export interface PosterSweepDeps {
  /** every blob-store key, no values read — null where the adapter cannot list */
  listKeys: (() => Promise<string[]>) | null;
  /** per key: is it stored? no values read — null where the adapter cannot answer */
  hasKeys: ((keys: readonly string[]) => Promise<boolean[]>) | null;
  /** the open canvas (the repairs' patches go to it, wherever the user is by then) */
  canvasId(): string | null;
  /** the open canvas's ready video cards, visible ones first */
  cards(): PosterCard[];
  scheduler: Pick<MediaScheduler, "declare" | "release">;
  /** the idle slice the sweep waits for */
  idle(cb: () => void): void;
  on(event: "canvas.opened", cb: () => void): () => void;
}

export interface PosterSweep {
  /** the sweep now (tests; the app waits for an idle slice) — resolves with how many repairs were declared */
  sweep(): Promise<number>;
  /** poster keys checked this session */
  verifiedCount(): number;
  dispose(): void;
}

export function createPosterSweep(deps: PosterSweepDeps): PosterSweep {
  /** the session's listing (null until the first sweep needs it, or when the adapter cannot list) */
  let known: Set<string> | null = null;
  let listing: Promise<void> | null = null;
  /** poster keys checked this session — present, or declared for repair */
  const verified = new Set<string>();
  /** every repair the sweep declared (declare REPLACES an owner's needs: the list only grows) */
  const declared: PosterRepairParams[] = [];
  let scheduled = false;
  let alive = true;

  const loadListing = (): Promise<void> => {
    listing ??= (async () => {
      if (!deps.listKeys) return;
      try {
        known = new Set(await deps.listKeys());
      } catch {
        known = null; // a failed listing: the per-key check answers instead
      }
    })();
    return listing;
  };

  async function sweep(): Promise<number> {
    const canvasId = deps.canvasId();
    const byKey = new Map<string, PosterCard>();
    for (const c of deps.cards()) if (!verified.has(c.posterKey) && !byKey.has(c.posterKey)) byKey.set(c.posterKey, c);
    if (byKey.size === 0) return 0; // every poster of this canvas was checked this session: no read at all
    await loadListing();
    if (!alive) return 0;
    let unsure = [...byKey.keys()].filter((k) => !known?.has(k));
    if (unsure.length > 0) {
      // a key the listing lacks may have been written after it: ask the store (keys only)
      let present: boolean[] | null = null;
      if (deps.hasKeys) {
        try {
          present = await deps.hasKeys(unsure);
        } catch {
          present = null;
        }
      }
      if (present) {
        const got = present;
        unsure = unsure.filter((k, i) => {
          if (got[i] !== true) return true;
          known?.add(k);
          return false;
        });
      } else if (!known) {
        unsure = []; // neither a listing nor a per-key answer: the drawn-failure door (CardPicture) is the only one
      }
    }
    for (const k of byKey.keys()) verified.add(k);
    if (!alive || unsure.length === 0) return 0;
    for (const k of unsure) {
      const c = byKey.get(k)!;
      declared.push({ nodeId: c.nodeId, blobKey: c.blobKey, posterKey: c.posterKey, missing: true, canvasId });
    }
    deps.scheduler.declare(POSTER_SWEEP_OWNER, declared.map(posterRepairJob), PRIORITY.background);
    return unsure.length;
  }

  const schedule = () => {
    if (scheduled || !alive) return;
    scheduled = true;
    deps.idle(() => {
      scheduled = false;
      if (alive)
        void sweep().then((n) => {
          if (n) term.info("media", `${n} video card poster(s) are missing — their first frames are decoded in idle time`);
        });
    });
  };

  const off = deps.on("canvas.opened", schedule);
  return {
    sweep,
    verifiedCount: () => verified.size,
    dispose() {
      alive = false;
      off();
      deps.scheduler.release(POSTER_SWEEP_OWNER);
    },
  };
}

/* ------------------------------------------------------------------ the app's sweep */

const VIS_RANK = { visible: 0, near: 1, background: 2 } as const;

/** the open canvas's ready video cards with a clip and a poster key, visible ones first (a one-shot read) */
function appCards(): PosterCard[] {
  const vis = cardVisibility();
  const out: (PosterCard & { rank: number })[] = [];
  for (const n of canvasStore.getState().nodes) {
    const d = n.data as { blobKey?: string; posterKey?: string };
    if (!d.blobKey || !d.posterKey || !isMediaReady(n)) continue; // usable media (R5), never a status word
    if (mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) !== "video") continue;
    out.push({ nodeId: n.id, blobKey: d.blobKey, posterKey: d.posterKey, rank: VIS_RANK[vis.get(n.id) ?? "background"] });
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ nodeId, blobKey, posterKey }) => ({ nodeId, blobKey, posterKey }));
}

let app: PosterSweep | null = null;

/** arm the keys-only sweep on canvas opens (the app shell, once); returns the disposer */
export function armPosterRepair(): () => void {
  const sweep = (app ??= createPosterSweep({
    // read when first needed: the host may hand in its own storage adapter after this module loads
    listKeys: () => (getStorage().listPosterKeys?.() ?? Promise.reject(new Error("no key listing"))),
    hasKeys: (keys) => (getStorage().hasKeys?.(keys) ?? Promise.reject(new Error("no key check"))),
    cards: () => {
      const t0 = performance.now();
      const c = appCards();
      perf.span("posterRepair.sweep", performance.now() - t0);
      return c;
    },
    canvasId: () => canvasStore.getState().id,
    scheduler: mediaScheduler,
    idle: browserIdle,
    on: (event, cb) => eventHub.on(event, () => cb()),
  }));
  return () => {
    sweep.dispose();
    if (app === sweep) app = null;
  };
}

/** tests */
export function resetPosterRepair(): void {
  attempted.clear();
  inFlight.clear();
  configurePosterRepair(null);
}
