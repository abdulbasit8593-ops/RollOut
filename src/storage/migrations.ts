/**
 * Canvas documents carry a schemaVersion so shape changes can migrate old
 * saves instead of breaking them. Today: any doc whose version differs is
 * stamped to SCHEMA_VERSION, then the unconditional normalizations below run
 * (zIndex reset, interrupted generations → failed, result seq fill, edge
 * defaults). Version-gated steps slot in at the marked line. A card's SIZE is
 * never migrated here: a type that declares `ui.size` gets its box from its
 * manifest on every load (`normalizeNodes` in canvasStore.loadDoc — the old
 * generator widening, 320/380 → 380/440, is superseded: every generator loads
 * as its declared 440x212).
 * SCHEMA_VERSION history: 1 = first shape · 2 = interrupted-card rule + seq
 * fill · 3 = GenStatus gained "cancelled" (Phase 1; stamp-only, no rewrite) ·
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
 * v8 / v9: nothing here invents a value, and a stored `lastRun` passes through byte for byte. The old
 * status words stay until the rewriting migration moves them into `lastRun`.
 */
import { SCHEMA_VERSION, type CanvasDoc } from "../types";
import { INTERRUPTED_ERROR } from "../kernel/protocol/status";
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
  // if (out.schemaVersion === 1) { out = migrateV1toV2(out); }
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
      // v2: "queued"/"generating" can only be true while the app is running.
      // Finding one at load time means the app closed mid-generation — the
      // job is gone, so the card loads as failed instead of spinning forever.
      const st = (next.data as { status?: string } | undefined)?.status;
      if (isResult && (st === "queued" || st === "generating")) {
        next = {
          ...next,
          data: { ...next.data, status: "failed", error: INTERRUPTED_ERROR },
        };
      }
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
