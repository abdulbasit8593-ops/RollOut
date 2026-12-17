/**
 * Canvas documents carry a schemaVersion so shape changes can migrate old
 * saves instead of breaking them. Today: any doc whose version differs is
 * stamped to SCHEMA_VERSION, then the unconditional normalizations below run
 * (zIndex reset, result seq fill, edge defaults, transient keys). Version-gated steps slot in at the marked line. A card's SIZE is
 * never migrated here: a type that declares `ui.size` gets its box from its
 * manifest on every load (`normalizeNodes` in canvasStore.loadDoc — the old
 * generator widening, 320/380 → 380/440, is superseded: every generator loads
 * as its declared 440x212).
 * SCHEMA_VERSION history: 1 = first shape · 2 = interrupted-card rule + seq
 * fill · 3 = the card status word "cancelled" (Phase 1; stamp-only, no rewrite) ·
 * 4 = edge data.slot normalization (Phase 2 — spawnGens used to store the
 * HANDLE id, "frameFirst"/"frameLast"/"ref", where "first"/"last"/absent belongs) ·
 * 5 = provenance fields DECLARED (Phase 12: result cards may carry runId, video
 * cards record aspect/mode) — stamp-only like v3; old cards simply lack them
 * and nothing here invents a value ·
 * 6 = generator type RENAME (FP1-1: imageGen → flow.imageGen, videoGen →
 * flow.videoGen — the provider namespace travels with the types). The FIRST
 * rewriting migration, gated on the ORIGINAL version being < 6 (the stamp
 * below runs after and would otherwise hide the gate); result cards
 * (genImage/genVideo) are NOT renamed. The registry keeps the old ids as
 * aliases for one version so a half-migrated surface (a saved recipe, a
 * fixture) cannot crash ·
 * 7 = the Inspector fields DECLARED (FP1-2: `name` on any node, `trim` /
 * `speed` / `mediaDurationSec` on video-bearing nodes) — stamp-only like v3
 * and v5; nothing here invents a value (absent = whole clip, 1×, derived name) ·
 * 8 = the colour grade DECLARED (FP1-3: `adjust` on media nodes) — stamp-only;
 * absent = identity, and a grade is never written by a migration ·
 * 9 = the provider media ref DECLARED (batch generation + quality downloads:
 * `provider { id, mediaId, projectId?, tileId? }` on result and asset cards) —
 * stamp-only; absent = the provider does not know this media ·
 * 10 = an edge's target handle names a port its target DECLARES (the edge
 * repair): the old unconditional "every non-result `in` becomes `ref`" rule
 * (meant for the pre-v4 video generator alone) also rewrote the Audio card's,
 * the transcriber's and the sequence card's `in`, so every load left those
 * edges on a port that does not exist. The rule is now decided by the target's
 * MANIFEST (`repairTargetHandle`) and runs on every load, so a canvas the old
 * rule damaged heals on its next open — and one whose target type is not
 * registered yet (a plugin switched off) heals on the first open after ·
 * 11 = transient React Flow state is never document data (rebuild step C3):
 * `selected`, `dragging`, `resizing`, `measured`, `internals`,
 * `positionAbsolute` and `handles` leave every node and `selected` every edge
 * (`TRANSIENT_NODE_KEYS` / `TRANSIENT_EDGE_KEYS` in src/state/contentRev.ts —
 * the one list `serialize()` also strips). Unconditional and idempotent, like
 * the zIndex strip; nothing else of a node or edge changes. The selection no
 * longer survives a reload (it is session state), and `measured` / `handles`
 * are re-derived by React Flow (and, later, by the declared geometry) ·
 * 12 = the node status standard's fields DECLARED (rebuild step C6): any node may carry `lastRun`
 * (how its last run ended — `{ status, at, runId?, kind?, error?, code?, note?, resultNodeId?, wrote? }`,
 * written only by settleNodeRun), `needsProbe` and `unreadable` (media facts). Stamp-only like v5 / v7 /
 * v8 / v9: nothing here invents a value, and a stored `lastRun` passes through byte for byte ·
 * 13 = the status WORDS leave node data (rebuild step S8, the node status standard's rewriting
 * migration — `rewriteStatusWords` below). TYPE-BLIND: driven by the word, never by a type id, so a
 * switched-off plugin's cards migrate too; gated on the ORIGINAL version with the inverted gate v6 uses
 * (docs saved by the builds between v10 and v12 are stamped 12 yet still carry old words). A word
 * becomes a `lastRun` (queued / generating / running → interrupted; failed / error → failed with the
 * error text MOVED — the v2 "Interrupted —" sentinel → interrupted; cancelled → cancelled; done → done
 * with its note and result card), `needsProbe` (processing) or nothing (ready / idle — readiness is the
 * handle's); the error word also marks the media `unreadable`. The five retired keys (status,
 * progressPct, progressNote, lastRunAt, lastResultNodeId) leave with a recognised word, what they said
 * moved into the lastRun. An UNKNOWN word leaves the node byte for byte (I20). A stored `lastRun` is
 * never overwritten (its empty slots may take the moved text), so the rewrite is idempotent. The old
 * v2 rule (in-flight cards → failed + the sentinel) is gone with it: the v13 rewrite reads those words ·
 * 14 = text is a free label: the note arrows of older saves leave (the v14 step in `migrateDoc`, the same
 * inverted gate as v6 / v13); the texts stay ·
 * 15 = a canvas DRAWN FROM A PLAN declared (core change 1 of the harness): a `CanvasDoc` may carry
 * `derivedFrom { planId, section?, builtAt }` — the plan builder writes it (`upsertDerivedCanvas`), and
 * every structure command refuses such a canvas. Stamp-only like v5 / v7 / v8 / v9 / v12: there is
 * nothing to rewrite — the generic stamp below covers it, nothing here invents the flag, and a stored
 * one passes through byte for byte (every step spreads the document).
 */
import { SCHEMA_VERSION, type CanvasDoc } from "../types";
import { LastRunSchema, type LastRun, type TerminalRunStatus } from "../kernel/protocol/status";
import { ORPHAN_ERROR } from "../kernel/runs/nodeView";
import { getNodeType } from "../kernel/registry/nodeTypes";
import { persistedEdge, persistedNode } from "../state/contentRev";

/**
 * The target handle an edge should carry, decided by the target type's
 * manifest (never by a type id). A handle the manifest declares as an in-port
 * is kept; an absent handle (the default in-port) is kept; an unregistered
 * target type is left alone (a placeholder keeps its data, I20). An
 * UNDECLARED handle is repaired:
 *   - `in` on a type that declares `ref` but no `in` → `ref` (the legacy
 *     generator: its old single input became the reference port);
 *   - anything else on a type that declares `in` → `in` (undoes the old
 *     rule's damage: `ref` on the Audio card / transcriber / sequence card);
 *   - otherwise the handle is left as it is.
 * Pure and idempotent: a repaired handle is a declared one.
 */
export function repairTargetHandle(targetHandle: string | null | undefined, targetType: string | undefined): string | null | undefined {
  if (typeof targetHandle !== "string") return targetHandle;
  const m = getNodeType(targetType);
  if (!m) return targetHandle;
  const inPorts = new Set(m.ports.filter((p) => p.direction === "in").map((p) => p.id));
  if (inPorts.has(targetHandle)) return targetHandle;
  if (targetHandle === "in" && inPorts.has("ref")) return "ref";
  if (inPorts.has("in")) return "in";
  return targetHandle;
}

/**
 * v13: the old node status words and what each one becomes (the node status standard's migration
 * table). PRIVATE: no other file may speak the old words — a card's live state is its run's, its
 * outcome `lastRun`, its media's usability `needsProbe` / `unreadable`.
 */
type WordRule = { lastRun?: TerminalRunStatus; needsProbe?: true; unreadable?: true };
const LEGACY_NODE_WORDS: ReadonlyMap<string, WordRule> = new Map<string, WordRule>([
  ["queued", { lastRun: "interrupted" }],
  ["generating", { lastRun: "interrupted" }],
  ["running", { lastRun: "interrupted" }],
  ["processing", { needsProbe: true }],
  ["failed", { lastRun: "failed" }],
  ["error", { lastRun: "failed", unreadable: true }],
  ["cancelled", { lastRun: "cancelled" }],
  ["done", { lastRun: "done" }],
  ["ready", {}],
  ["idle", {}],
]);
/** the v2 migration's sentinel (a failed card's error text that means the app closed mid-generation) — a private copy */
const V2_INTERRUPTED_PREFIX = "Interrupted —";
/** the node-data keys a recognised word takes with it (RETIRED_NODE_KEYS in the kernel's status.ts) */
const RETIRED = ["status", "progressPct", "progressNote", "lastRunAt", "lastResultNodeId"] as const;

const text = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

/**
 * One node's data with its old status word rewritten (v13). The SAME object when there is nothing to
 * rewrite (no word, or a word this table does not know — I20). Pure and idempotent: its output carries
 * no word, and a stored lastRun is never overwritten (only its empty slots take moved text, when it
 * ended the way the word says).
 */
export function rewriteStatusWords(data: Record<string, unknown>, docAt: number): Record<string, unknown> {
  const word = data.status;
  if (typeof word !== "string") return data;
  const rule = LEGACY_NODE_WORDS.get(word);
  if (!rule) return data;
  const out: Record<string, unknown> = { ...data };
  for (const k of RETIRED) delete out[k];
  if (rule.needsProbe) out.needsProbe = true;
  if (rule.unreadable) out.unreadable = true;
  if (!rule.lastRun) return out;

  const at = typeof data.lastRunAt === "number" && Number.isFinite(data.lastRunAt) ? data.lastRunAt : Number.isFinite(docAt) ? docAt : 0;
  const error = text(data.error);
  let status: TerminalRunStatus = rule.lastRun;
  // what the word's row moves out of the retired keys (and `error`) into the outcome
  const moved: Partial<LastRun> = {};
  let movesError = false;
  if (status === "interrupted") moved.error = ORPHAN_ERROR;
  if (status === "failed") {
    if (error?.startsWith(V2_INTERRUPTED_PREFIX)) status = "interrupted";
    moved.error = error ?? "failed";
    movesError = error !== undefined;
  }
  if (status === "done") {
    const note = text(data.progressNote);
    const resultNodeId = text(data.lastResultNodeId);
    if (note) moved.note = note;
    if (resultNodeId) moved.resultNodeId = resultNodeId;
  }

  if (data.lastRun === undefined) {
    out.lastRun = { status, at, ...moved };
    if (movesError) delete out.error; // MOVED, never lost
    return out;
  }
  // a stored outcome wins: never overwritten — its EMPTY slots take the moved text when it ended the same way
  const stored = LastRunSchema.safeParse(data.lastRun);
  if (stored.success && stored.data.status === status) {
    const filled: LastRun = { ...stored.data };
    for (const k of ["note", "resultNodeId", "error"] as const) if (filled[k] === undefined && moved[k] !== undefined) filled[k] = moved[k];
    if (JSON.stringify(filled) !== JSON.stringify(stored.data)) out.lastRun = filled;
    if (movesError && filled.error === error) delete out.error;
  }
  return out;
}

export function migrateDoc(doc: CanvasDoc): CanvasDoc {
  let out = doc;
  // v6 (FP1-1): the generator rename — MUST run before the version stamp
  // below, gated on the ORIGINAL version. The gate is INVERTED on purpose
  // (review S1): a doc that does not POSITIVELY declare v6+ gets the rewrite —
  // a missing/absent/string schemaVersion would otherwise skip the rename and
  // then be stamped 6, freezing the old ids in permanently (a one-way
  // trapdoor). Every other node field is untouched byte for byte.
  if (!(typeof out.schemaVersion === "number" && out.schemaVersion >= 6)) {
    out = {
      ...out,
      nodes: out.nodes.map((n) => (n.type === "imageGen" || n.type === "videoGen" ? { ...n, type: `flow.${n.type}` } : n)),
    };
  }
  // v13 (rebuild step S8): the status words leave node data — BEFORE the stamp, gated on the ORIGINAL
  // version with the same inverted gate (a doc that does not positively declare v13+ is rewritten).
  if (!(typeof out.schemaVersion === "number" && out.schemaVersion >= 13)) {
    const docAt = typeof out.updatedAt === "number" ? out.updatedAt : 0;
    out = {
      ...out,
      nodes: out.nodes.map((n) => {
        if (!n.data || typeof n.data !== "object") return n;
        const data = rewriteStatusWords(n.data as Record<string, unknown>, docAt);
        return data === n.data ? n : { ...n, data };
      }),
    };
  }
  // v14: text is a free label — nothing attaches to it, so the note arrows of older saves go (the texts stay).
  // The same inverted gate; dropping an edge is idempotent.
  if (!(typeof out.schemaVersion === "number" && out.schemaVersion >= 14)) {
    const noteEdge = (e: CanvasDoc["edges"][number]) => (e.data as { kind?: unknown } | undefined)?.kind === "note" || e.sourceHandle === "note-out" || e.targetHandle === "note";
    if (out.edges.some(noteEdge)) out = { ...out, edges: out.edges.filter((e) => !noteEdge(e)) };
  }
  if (out.schemaVersion !== SCHEMA_VERSION) {
    // Unknown future version — load best-effort rather than crashing.
    out = { ...out, schemaVersion: SCHEMA_VERSION };
  }
  // Normalization (still v1): edges saved before the typed-edge system get
  // the flow renderer and default data so old canvases draw correctly.
  // Node zIndex is also stripped — piles now order by array position, and a
  // React Flow v12 quirk makes edges inherit a node's zIndex and vanish.
  let seqFill = 1;
  const typeOf = new Map(out.nodes.map((n) => [n.id, n.type]));
  out = {
    ...out,
    nodes: out.nodes.map((raw) => {
      // v11: React Flow's transient keys are session state (unconditional, idempotent)
      const n = persistedNode(raw);
      let next = n.zIndex ? { ...n, zIndex: 0 } : n;
      // results saved before stable ordering get seq by original array order
      const isResult = next.type === "genImage" || next.type === "genVideo";
      const d = next.data as { seq?: number } | undefined;
      if (isResult && typeof d?.seq !== "number") {
        next = { ...next, data: { ...next.data, seq: seqFill } };
      }
      if (isResult) seqFill = Math.max(seqFill + 1, (next.data as { seq?: number }).seq! + 1);
      return next;
    }),
    edges: out.edges.map((stored) => {
      const e = persistedEdge(stored); // v11: an edge's selection is session state
      const raw = (e.data ?? {}) as Record<string, unknown>;
      // v4: spawnGens (pre-Phase-2) stored the HANDLE id in data.slot; the
      // typed value is "first" | "last" | absent.
      const { slot: slotRaw, ...rest } = raw;
      const slot = slotRaw === "frameFirst" ? "first" : slotRaw === "frameLast" ? "last" : slotRaw === "ref" ? undefined : slotRaw;
      return {
        ...e,
        type: e.type ?? "flow",
        // v10: the handle must name a port the target declares — the legacy
        // generator's old "in" becomes "ref", a damaged "ref" on a card whose
        // input is "in" goes back (repairTargetHandle; unconditional, idempotent)
        targetHandle: repairTargetHandle(e.targetHandle, typeOf.get(e.target)),
        data: { kind: "link", deletable: true, tone: "normal", ...rest, ...(slot === undefined ? {} : { slot }) },
      };
    }),
  };
  return out;
}
