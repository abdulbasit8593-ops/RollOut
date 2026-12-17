/**
 * Shared types for the whole app. If you are new to the codebase, read this
 * file first — every other module speaks in these words.
 */
import type { Edge, Node, Viewport } from "@xyflow/react";
import type { AdjustParams } from "./media/grade/schema";

/** Bumped whenever the saved canvas JSON shape changes. See storage/migrations.ts
 *  History: 1 = first shape · 2 = interrupted-card rule + result seq fill ·
 *  3 = the card status word "cancelled" (Phase 1; stamp-only, no data rewrite) ·
 *  4 = edge data.slot normalized: frameFirst→first, frameLast→last, ref→none (Phase 2) ·
 *  5 = provenance: result cards may carry `runId`, video cards record `aspect`/`mode`
 *      (Phase 12; stamp-only — old cards simply lack the fields) ·
 *  6 = generator type RENAME imageGen → flow.imageGen / videoGen → flow.videoGen
 *      (FP1-1; the first rewriting migration) ·
 *  7 = the Inspector fields DECLARED (FP1-2): every node may carry a `name`
 *      override, video-bearing nodes `trim` / `speed` / `mediaDurationSec`
 *      (stamp-only — a migration never invents them; absent = whole clip, 1×) ·
 *  8 = the colour grade DECLARED (FP1-3): media nodes may carry `adjust`
 *      (AdjustSchema; stamp-only; absent = identity). */
export const SCHEMA_VERSION = 15; // 15 (a canvas drawn from a plan, stamp-only): a CanvasDoc may carry `derivedFrom { planId, section?, builtAt }` — the plan builder writes it, a migration never invents it; 14 (text is a free label): the note arrows of older saves leave (migrations.ts dropNoteEdges — the texts stay); 13 (the status words leave node data, the rewriting migration): an old `status` word becomes a `lastRun` (interrupted / failed with its error text MOVED / cancelled / done with its note), `needsProbe` (processing) or nothing (ready / idle); progressPct / progressNote / lastRunAt / lastResultNodeId go with it; an unknown word stays (I20) — migrations.ts; 12 (the node status standard, stamp-only): any node may carry `lastRun` (its last run's outcome, written only by settleNodeRun), `needsProbe` / `unreadable` (media facts) — a migration never invents them (RunOutcomeFields); 11 (transient state is never saved): React Flow's selected / dragging / resizing / measured / internals / positionAbsolute / handles leave every stored node and `selected` every stored edge (contentRev.ts; migrateDoc strips them on every load); 10 (the edge repair): a target handle names a port the target declares (migrations.ts repairTargetHandle); 9 the optional `provider` ref — stamp-only

/** The two cursor tools in the dock. */
export type Tool = "select" | "hand" | "zoom" | "text"; // zoom = Figma's Z tool; text = a click places a text label

/** Generation node flavors. */
/** Canonical generator type ids since v6 (FP1-1): the provider plugin's
 *  namespace travels with them. The registry keeps `imageGen`/`videoGen`
 *  aliases for ONE version; the zod command enums accept both and normalize. */
export type GenKind = "flow.imageGen" | "flow.videoGen";
/** The pre-v6 ids — accepted at the command layer (old recipes replay), never written to new nodes. */
export type LegacyGenKind = "imageGen" | "videoGen";

/** Image model ids — since FP1-1 the ACTIVE provider's models.json is the
 *  authority (core never spells a model id — I15), so these are open strings;
 *  the catalog validates at load and unknown ids answer the default entry. */
export type ModelId = string;
/** Video model ids — same catalog rule. */
export type VideoModelId = string;
/** Video reference mode: first/last frame slots, or a pile of ingredients. */
export type VideoMode = "frames" | "ingredients";
export type Aspect = "16:9" | "4:3" | "1:1" | "3:4" | "9:16";
export type Batch = 1 | 2 | 3 | 4;

export type AssetKind = "video" | "image" | "audio";

/** FP1-2: a clip's playable window in seconds of the ORIGINAL media (absent = the
 *  whole clip). Validated by `TrimSchema` (src/media/editSchema.ts); stored bytes
 *  never change (I16) — the Inspector, fullscreen and (later) export read it. */
export interface ClipTrim {
  inSec: number;
  outSec: number;
}

/** Data stored inside a generation node (image or video generator). */
export interface GenNodeData {
  prompt: string;
  /** FP1-2: a user-set display name (the Inspector header); absent = derived from the prompt (displayName()) */
  name?: string;
  batch?: Batch;
  /** image-gen settings */
  model?: ModelId;
  aspect?: Aspect;
  /** video-gen settings */
  videoModel?: VideoModelId;
  mode?: VideoMode;
  durationSec?: number;
  /** true when this node's reference images are stacked into a pile */
  refsCollapsed?: boolean;
  /** React Flow requires node data to be an open record. */
  [key: string]: unknown;
}

/** A card's status is never stored as a word: its live state is its run's (the kernel run registry), its outcome
 *  `lastRun` (below). SCHEMA_VERSION 13 moved the old `status` words out of every saved card. */
import type { LastRun } from "./kernel/protocol/status";

/**
 * The fields the node status standard DECLARES on any node's data (SCHEMA_VERSION 12, stamp-only — absent on
 * every older card; a migration never invents them). Written ONLY by settleNodeRun (src/kernel/runs/nodeOutcome.ts).
 */
export interface RunOutcomeFields {
  /** how the card's last run ended (undo keeps the current one, I5) */
  lastRun?: LastRun;
  /** the media's metadata has not been read yet (stays true across a reload) */
  needsProbe?: true;
  /** the media could not be read */
  unreadable?: true;
}

/** Data of an image produced by a generation node (the "image preview box"). */
/**
 * The provider's own identity of a card's media (SCHEMA_VERSION 9, stamp-only):
 * which generation provider knows this media and under what id — what its
 * "download at another quality" and "use as a reference without re-uploading"
 * doors need. Provider-neutral by design (I15): the provider id names the
 * plugin; the ids are opaque strings the plugin understands.
 */
export interface ProviderMediaRef {
  /** the provider plugin's provider id, e.g. the id its GenerationProvider declares */
  id: string;
  /** the provider's media identity */
  mediaId: string;
  /** the provider's project / workspace the media lives in, when it has one */
  projectId?: string;
  /** the provider's per-item identity inside a batch, when it has one */
  tileId?: string;
}

export interface GenImageData extends RunOutcomeFields {
  /** id of the imageGen node that produced it + which Run click (batch) */
  genId: string;
  batchId: string;
  /** the provider's identity of this media (quality downloads, reference reuse) — absent on older cards */
  provider?: ProviderMediaRef;
  /** the kernel run that produced this card (Phase 12 provenance, written by the settle; older cards lack it) */
  runId?: string;
  /** blob key in storage (posters store) once ready */
  blobKey?: string;
  prompt: string;
  model: ModelId;
  aspect: Aspect;
  width?: number;
  height?: number;
  name: string;
  avgColor?: string;
  /** curation state within its batch */
  picked?: boolean;
  dimmed?: boolean;
  stacked?: boolean;
  liked?: boolean;
  /** management (metadata panel) */
  tags?: string[];
  category?: string;
  /** 2026-09-16: @categories (the Library's facets); `category` above is the older single string */
  categories?: string[];
  /** FP1-3 (v8): the colour grade (absent = identity; the stored bytes never change — I16) */
  adjust?: AdjustParams;
  [key: string]: unknown;
}

/** Data of a video produced by a video generation node. */
export interface GenVideoData extends RunOutcomeFields {
  genId: string;
  batchId: string;
  /** the provider's identity of this media (quality downloads, reference reuse) — absent on older cards */
  provider?: ProviderMediaRef;
  /** the kernel run that produced this card (Phase 12 provenance, written by the settle; older cards lack it) */
  runId?: string;
  /** webm blob key once ready + a jpeg poster key for the card */
  blobKey?: string;
  posterKey?: string;
  prompt: string;
  videoModel: VideoModelId;
  durationSec: number;
  /** recorded at creation since Phase 12 so "re-run with same settings" needs no guessing (older cards lack them) */
  aspect?: Aspect;
  mode?: VideoMode;
  width?: number;
  height?: number;
  name: string;
  avgColor?: string;
  picked?: boolean;
  dimmed?: boolean;
  stacked?: boolean;
  liked?: boolean;
  tags?: string[];
  category?: string;
  /** 2026-09-16: @categories (the Library's facets); `category` above is the older single string */
  categories?: string[];
  /** FP1-2 (v7): the Inspector's trim window / playback speed (absent = whole clip / 1×) */
  trim?: ClipTrim;
  speed?: number;
  /** FP1-2: the clip's REAL length read from loadedmetadata on first preview — `durationSec` above stays the REQUESTED length (gen.rerun reads it) */
  mediaDurationSec?: number;
  /** FP1-3 (v8): the colour grade (absent = identity) */
  adjust?: AdjustParams;
  [key: string]: unknown;
}

/** Data carried by every edge (see canvas/edges/FlowEdge.tsx). */
export interface FlowEdgeData {
  /** ref = feeds a generator · result = generator output · link = misc
   *  note = a text node attaching information to any node */
  kind: "ref" | "result" | "link" | "note";
  /** which frame slot a video-gen reference fills (frames mode) */
  slot?: "first" | "last";
  /** user-initiated edges get the mid-point ✕; auto (result) edges don't */
  deletable?: boolean;
  tone?: "normal" | "accent" | "dim";
  /** when a stack is collapsed, the one visible edge shows this count */
  countLabel?: number;
  [key: string]: unknown;
}

/** Data stored inside a dropped media (asset) node. */
export interface AssetNodeData extends RunOutcomeFields {
  /** Absolute file path in Tauri mode; a blob: URL in browser demo mode. */
  path: string;
  /** blob-store key when the bytes live in storage (e.g. prompt images) */
  blobKey?: string;
  name: string;
  kind: AssetKind;
  /**
   * true when the file came from browser drag-and-drop (blob URL). Those
   * assets only live for the session — the badge in the UI says "session".
   */
  ephemeral?: boolean;
  /** true when the same path already existed on this canvas at drop time. */
  dup?: boolean;
  /** shown as a badge on cards ("uploaded" vs generated) */
  origin?: "uploaded";
  /** the provider's identity of this media once it was uploaded there or downloaded from there (SCHEMA_VERSION 9) */
  provider?: ProviderMediaRef;
  /** stacked = collapsed into a reference pile next to a generator */
  stacked?: boolean;
  /** ♥ — liked cards are never collapsed into a pile */
  liked?: boolean;
  /** management (metadata panel) */
  tags?: string[];
  category?: string;
  /** 2026-09-16: @categories (the Library's facets); `category` above is the older single string */
  categories?: string[];
  durationSec?: number;
  width?: number;
  height?: number;
  /** Key of the poster thumbnail in storage (see media/posterUrls.ts). */
  posterKey?: string;
  /** Average poster color, used by the zoomed-out LOD rectangles + minimap. */
  avgColor?: string;
  /** Content hash for dedupe/provenance (Media Plane, Phase 5/12). Unused today. */
  contentHash?: string;
  error?: string;
  /** FP1-2 (v7): the Inspector's trim window / playback speed for VIDEO assets (absent = whole clip / 1×) */
  trim?: ClipTrim;
  speed?: number;
  /** FP1-2: the real length read from loadedmetadata when the probe left `durationSec` unset */
  mediaDurationSec?: number;
  /** FP1-3 (v8): the colour grade (absent = identity) */
  adjust?: AdjustParams;
  [key: string]: unknown;
}

/**
 * Where a canvas DRAWN FROM A PLAN comes from (SCHEMA_VERSION 15, stamp-only). The plan builder writes the
 * whole canvas (`upsertDerivedCanvas` in state/controller.ts); every structure command — one that adds or
 * removes cards or arrows — refuses it with DERIVED_CANVAS, because the person changes the plan and the app
 * redraws the canvas. Absent = a free canvas (every canvas before v15, every import, every duplicate).
 */
export interface DerivedFrom {
  /** the plan this canvas is drawn from */
  planId: string;
  /** the plan's script section (a hook or the body) this canvas shows; absent = the whole plan */
  section?: string;
  /** when the builder last drew it (epoch ms) */
  builtAt: number;
}

/** One saved canvas document — exactly what goes to storage as JSON. */
export interface CanvasDoc {
  schemaVersion: number;
  id: string;
  name: string;
  viewport: Viewport;
  nodes: Node[];
  edges: Edge[];
  updatedAt: number;
  projectId?: string;
  /** set when the canvas is drawn from a plan (v15) — `serialize()` writes it only when set */
  derivedFrom?: DerivedFrom;
}

/** Lightweight listing info for the tab strip. */
export interface CanvasMeta {
  id: string;
  name: string;
  updatedAt: number;
  /** which project this canvas belongs to (unstamped = legacy, adopted on boot) */
  projectId?: string;
  /** how many cards the document holds (IndexedDB's `canvasMeta` row carries it; another backend may omit it) */
  nodeCount?: number;
  /** set when the canvas is drawn from a plan (its document's `derivedFrom` without the build time) */
  derivedFrom?: { planId: string; section?: string };
}

/** A file arriving from an OS drop, the picker, or browser drag-and-drop. */
export interface DroppedFile {
  path: string;
  name: string;
  ephemeral: boolean;
  /** bytes — the browser File knows it; on Tauri the probe job stats the path (Phase 5 probe cache) */
  size?: number;
  /** epoch ms — same story; with `size` it keys the probe cache */
  lastModified?: number;
}

/** Data of a sticky text-note node. Its outgoing "note" edges attach the
 *  text as information to any node they reach. */
export interface TextNodeData {
  text: string;
  /** FP1-2: a user-set display name (absent = the first line of the text, displayName()) */
  name?: string;
  [key: string]: unknown;
}
