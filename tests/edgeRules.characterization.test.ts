/**
 * Phase 6, P6.1 — the rulebook, characterized BEFORE it is rewritten over the
 * registry. Every cell of source × target × handle (× the videoGen model/mode
 * variants) is generated, and `isValidConnection` + `buildEdgeForConnection`
 * verdicts are snapshotted as one readable line per cell. The rewrite left
 * this snapshot byte-identical — with ONE logged exception (H5): text → text /
 * self / missing used to BUILD a dangling note edge without validation; since
 * P6.4 they build null (the 15 re-baselined cells are listed in that commit).
 * `refEdge` / `resultEdge` outputs are snapshotted too.
 */
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { buildEdgeForConnection, isValidConnection, refEdge, resultEdge } from "../src/canvas/edgeRules";

type SourceKind = "asset:image" | "asset:video" | "genImage" | "genVideo" | "imageGen" | "videoGen" | "text" | "missing" | "asset:nokind" | "asset:audio" | "asset:annotation";
type TargetKind = "asset" | "genImage" | "genVideo" | "imageGen" | "videoGen" | "text" | "missing" | "unknown";
// the review round appended three asset shapes (no kind / a foreign kind / kind "annotation") and an unregistered target type —
// the old rulebook refused the assets (not an image/video source) and accepted a note onto an unknown type; the registry refuses all
const SOURCES: SourceKind[] = ["asset:image", "asset:video", "genImage", "genVideo", "imageGen", "videoGen", "text", "missing", "asset:nokind", "asset:audio", "asset:annotation"];
const TARGETS: TargetKind[] = ["asset", "genImage", "genVideo", "imageGen", "videoGen", "text", "missing", "unknown"];
const HANDLES: (string | null)[] = ["ref", "frameFirst", "frameLast", "in", "out", "note", null];
const MODELS = [undefined, "veo-3-1", "omni-flash"] as const;
const MODES = [undefined, "frames", "ingredients"] as const;

function node(id: string, kind: SourceKind | TargetKind, extra: Record<string, unknown> = {}): Node | null {
  if (kind === "missing") return null;
  if (kind === "unknown") return { id, type: "weatherGenUnregistered", position: { x: 0, y: 0 }, data: { text: "?" } };
  const [type, assetKind] = kind.split(":");
  const base: Record<string, unknown> =
    type === "asset"
      ? assetKind === "nokind"
        ? { status: "ready", path: `C:/${id}.bin`, name: id }
        : { kind: assetKind ?? "video", status: "ready", path: `C:/${id}.mp4`, name: id }
      : type === "genImage"
        ? { status: "ready", genId: "g", batchId: "b", prompt: "", model: "nano-banana-2", aspect: "9:16", name: id, picked: false }
        : type === "genVideo"
          ? { status: "ready", genId: "g", batchId: "b", prompt: "", videoModel: "omni-flash", durationSec: 8, name: id, picked: false }
          : type === "imageGen"
            ? { prompt: "", model: "nano-banana-2", aspect: "9:16", batch: 1 }
            : type === "videoGen"
              ? { prompt: "", batch: 1, durationSec: 8 } // videoModel/mode come from the variant (undefined = the fallback path)
              : { text: "note" };
  return { id, type, position: { x: 0, y: 0 }, data: { ...base, ...extra } };
}

const sourceHandleFor = (kind: SourceKind) => (kind === "text" ? "note-out" : "out");

function describeEdge(e: ReturnType<typeof buildEdgeForConnection>): string {
  if (!e) return "edge=null";
  const d = (e.data ?? {}) as { kind?: string; slot?: string; deletable?: boolean; tone?: string };
  return `edge=${d.kind}/slot=${d.slot ?? "-"}/tgt=${e.targetHandle ?? "-"}/src=${e.sourceHandle ?? "-"}/del=${d.deletable ?? "-"}/tone=${d.tone ?? "-"}/type=${e.type}`;
}

/** One line per cell: "<source> → <target>[variant] @<handle> : valid=<bool> <edge>" */
function grid(): string[] {
  const lines: string[] = [];
  for (const s of SOURCES) {
    for (const t of TARGETS) {
      const variants: Record<string, unknown>[] =
        t === "videoGen" ? MODELS.flatMap((videoModel) => MODES.map((mode) => ({ videoModel, mode }))) : [{}];
      for (const v of variants) {
        const src = node("S", s);
        const tgt = node("T", t, v);
        const nodes = [src, tgt].filter((n): n is Node => n !== null);
        const label = t === "videoGen" ? `videoGen[model=${String(v.videoModel)},mode=${String(v.mode)}]` : t;
        for (const h of HANDLES) {
          const conn = { source: "S", target: "T", sourceHandle: sourceHandleFor(s), targetHandle: h };
          const valid = isValidConnection(conn, nodes);
          const edge = buildEdgeForConnection(conn, nodes);
          lines.push(`${s} → ${label} @${h ?? "null"} : valid=${valid} ${describeEdge(edge)}`);
        }
      }
    }
  }
  // self-loops: every real type onto itself
  for (const s of SOURCES.filter((x) => x !== "missing")) {
    const n = node("S", s)!;
    const conn = { source: "S", target: "S", sourceHandle: sourceHandleFor(s), targetHandle: s === "text" ? "note" : "ref" };
    lines.push(`self ${s} : valid=${isValidConnection(conn, [n])} ${describeEdge(buildEdgeForConnection(conn, [n]))}`);
  }
  return lines;
}

describe("edgeRules characterization (P6.1) — the rulebook as it is today", () => {
  it("every source × target × handle (× videoGen model/mode) cell — verdict and built edge", () => {
    const lines = grid();
    expect(lines.length).toBeGreaterThan(1200);
    expect(lines).toMatchSnapshot();
  });

  it("system-made edges: refEdge for every slot and resultEdge (ids stripped)", () => {
    const strip = (e: ReturnType<typeof refEdge>) => ({ ...e, id: "<id>" });
    expect({
      refNoSlot: strip(refEdge("src", "gen")),
      refFirst: strip(refEdge("src", "gen", "first")),
      refLast: strip(refEdge("src", "gen", "last")),
      result: strip(resultEdge("gen", "res")),
    }).toMatchSnapshot();
  });

  it("the asymmetries the rewrite must decide on (recorded, not endorsed)", () => {
    const text = node("S", "text")!;
    const other = node("T", "text")!;
    // text → text was INVALID for React Flow yet buildEdgeForConnection built it (the old text branch skipped validation —
    // a dangling edge, since a text node renders no note anchor). FIXED in P6.4 (H5): validation runs for notes too.
    const conn = { source: "S", target: "T", sourceHandle: "note-out", targetHandle: "note" };
    expect(isValidConnection(conn, [text, other])).toBe(false);
    expect(buildEdgeForConnection(conn, [text, other])).toBeNull();
    // text → self and text → a missing target no longer build either
    expect(buildEdgeForConnection({ source: "S", target: "S", sourceHandle: "note-out", targetHandle: "note" }, [text])).toBeNull();
    expect(buildEdgeForConnection({ source: "S", target: "nope", sourceHandle: "note-out", targetHandle: "note" }, [text])).toBeNull();
    // mode-gating is a UI affordance: a ref in FRAMES mode and a frame slot in INGREDIENTS mode are both legal here
    const img = node("S", "asset:image")!;
    const frames = node("T", "videoGen", { videoModel: "omni-flash", mode: "frames" })!;
    const ingredients = node("T", "videoGen", { videoModel: "omni-flash", mode: "ingredients" })!;
    expect(isValidConnection({ source: "S", target: "T", sourceHandle: "out", targetHandle: "ref" }, [img, frames])).toBe(true);
    expect(isValidConnection({ source: "S", target: "T", sourceHandle: "out", targetHandle: "frameFirst" }, [img, ingredients])).toBe(true);
    // a video ingredient is legal ONLY on Omni Flash + Ingredients; the model-less fallback follows DEFAULT_VIDEO_MODEL (veo-3-1 today → illegal)
    const vid = node("S", "asset:video")!;
    expect(isValidConnection({ source: "S", target: "T", sourceHandle: "out", targetHandle: "ref" }, [vid, ingredients])).toBe(true);
    expect(isValidConnection({ source: "S", target: "T", sourceHandle: "out", targetHandle: "ref" }, [vid, node("T", "videoGen", { mode: "ingredients" })!])).toBe(false);
    // review round: a named sourceHandle must exist (the old rulebook ignored sourceHandle and would have drawn from a phantom handle)
    expect(isValidConnection({ source: "S", target: "T", sourceHandle: "bogus", targetHandle: "ref" }, [img, frames])).toBe(false);
    expect(buildEdgeForConnection({ source: "S", target: "T", sourceHandle: "bogus", targetHandle: "ref" }, [img, frames])).toBeNull();
  });
});
