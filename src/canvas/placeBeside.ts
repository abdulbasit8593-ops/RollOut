/**
 * Put a new media card RIGHT OF an existing one, in the same band, past
 * anything already there (the Library's screenshot placement, made general):
 * a quality download from a provider lands "in front of" its source, a
 * freeze frame beside its clip. One undo step.
 */
import { canvasStore } from "../state/canvasStore";
import { createNode } from "./createNode";
import type { AssetKind, ProviderMediaRef } from "../types";

export interface BesideSpec {
  kind: AssetKind;
  name: string;
  /** the bytes' key in the blob store */
  blobKey: string;
  posterKey?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  avgColor?: string;
  provider?: ProviderMediaRef;
  origin?: "uploaded";
}

export interface BesideOpts {
  /** make the new card the selection (default true); false keeps the selection where it is — a screenshot must not pull the Inspector off the clip */
  select?: boolean;
}

/** the id of the new card, or null when the source card is not on the open canvas */
export function placeAssetBeside(sourceNodeId: string, spec: BesideSpec, opts: BesideOpts = {}): string | null {
  const select = opts.select !== false;
  const cs = canvasStore.getState();
  const src = cs.nodes.find((n) => n.id === sourceNodeId);
  if (!src) return null;
  // the new card's box is its manifest's (createNode — F2a); only the placement below reads sizes
  const card = createNode(
    "asset",
    { x: 0, y: 0 },
    {
      kind: spec.kind,
      name: spec.name,
      path: "",
      blobKey: spec.blobKey,
      ...(spec.posterKey ? { posterKey: spec.posterKey } : {}),
      ...(spec.width ? { width: spec.width } : {}),
      ...(spec.height ? { height: spec.height } : {}),
      ...(spec.durationSec !== undefined ? { durationSec: spec.durationSec } : {}),
      ...(spec.avgColor ? { avgColor: spec.avgColor } : {}),
      ...(spec.provider ? { provider: spec.provider } : {}),
      ...(spec.origin ? { origin: spec.origin } : {}),
    },
    { selected: select },
  );
  const size = (n: typeof src, key: "width" | "height", fb: number) => (n.measured?.[key] as number | undefined) ?? (typeof n[key] === "number" ? (n[key] as number) : fb);
  const sw = size(src, "width", 200);
  const nw = size(card, "width", 200);
  const nh = size(card, "height", 300);
  const bandTop = src.position.y - 40;
  const bandBottom = src.position.y + Math.max(nh, size(src, "height", 300)) + 40;
  let x = src.position.x + sw + 28;
  for (const n of cs.nodes) {
    if (n.id === src.id) continue;
    const h = size(n, "height", 0);
    const w = size(n, "width", 200);
    if (n.position.y + h < bandTop || n.position.y > bandBottom) continue;
    const right = n.position.x + w;
    if (right > x - 24 && n.position.x < x + nw + 4000) x = Math.max(x, right + 24);
  }
  cs.snapshot();
  cs.mutate(
    (d) => ({
      edges: d.edges,
      nodes: [...(select ? d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)) : d.nodes), { ...card, position: { x, y: src.position.y } }],
    }),
    { snapshot: false },
  );
  return card.id;
}
