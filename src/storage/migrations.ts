/**
 * Canvas documents carry a schemaVersion so shape changes can migrate old
 * saves instead of breaking them. Today: any doc whose version differs is
 * stamped to SCHEMA_VERSION, then the unconditional normalizations below run
 * (generator widths, zIndex reset, interrupted generations → failed, result
 * seq fill, edge defaults). Version-gated steps slot in at the marked line.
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
 * stamp-only; absent = the provider does not know this media.
 */
import { SCHEMA_VERSION, type CanvasDoc } from "../types";
import { INTERRUPTED_ERROR } from "../kernel/protocol/status";

function widenGens(nodes: { type?: string; width?: number | string }[]): void {
  for (const n of nodes) {
    if (n.type === "flow.imageGen" && n.width === 320) n.width = 380;
    if (n.type === "flow.videoGen" && (n.width === 320 || n.width === 380)) n.width = 440;
  }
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
  widenGens(out.nodes as { type?: string; width?: number | string }[]);
  out = {
    ...out,
    nodes: out.nodes.map((n) => {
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
    edges: out.edges.map((e) => {
      const raw = (e.data ?? {}) as Record<string, unknown>;
      // v4: spawnGens (pre-Phase-2) stored the HANDLE id in data.slot; the
      // typed value is "first" | "last" | absent.
      const { slot: slotRaw, ...rest } = raw;
      const slot = slotRaw === "frameFirst" ? "first" : slotRaw === "frameLast" ? "last" : slotRaw === "ref" ? undefined : slotRaw;
      return {
        ...e,
        type: e.type ?? "flow",
        // videoGen's old single "in" handle became the "ref" (ingredients)
        // input — but generator→result edges keep their "in".
        targetHandle: e.targetHandle === "in" && raw.kind !== "result" ? "ref" : e.targetHandle,
        data: { kind: "link", deletable: true, tone: "normal", ...rest, ...(slot === undefined ? {} : { slot }) },
      };
    }),
  };
  return out;
}
