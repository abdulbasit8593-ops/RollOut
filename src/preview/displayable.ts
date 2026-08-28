/**
 * The right panel shows three species of node: dropped assets (played from a
 * path), generated images and generated videos (played from stored blobs).
 * This hook flattens all of them into one shape so the panel stays simple.
 */
import type { Node } from "@xyflow/react";
import type { AssetNodeData, GenImageData, GenVideoData } from "../types";
import { toMediaSrc } from "../platform/platform";
import { peekPosterUrl } from "../media/posterUrls";
import { usePosterUrl } from "../media/posterUrls";

export interface Displayable {
  kind: "video" | "image";
  src: string | null;
  name: string;
  durationSec?: number;
  width?: number;
  height?: number;
  /** real on-disk path (assets only, desktop only) — enables Copy path */
  path?: string;
}

export function useDisplayable(node: Node | undefined): Displayable | null {
  const genImg = node?.type === "genImage" ? (node.data as GenImageData) : null;
  const genVid = node?.type === "genVideo" ? (node.data as GenVideoData) : null;
  const genImgUrl = usePosterUrl(genImg?.status === "ready" ? genImg.blobKey : undefined);
  const genVidUrl = usePosterUrl(genVid?.status === "ready" ? genVid.blobKey : undefined);

  if (!node) return null;
  if (genImg) {
    if (genImg.status !== "ready") return null;
    return { kind: "image", src: genImgUrl, name: genImg.name, width: genImg.width, height: genImg.height };
  }
  if (genVid) {
    if (genVid.status !== "ready") return null;
    return {
      kind: "video",
      src: genVidUrl,
      name: genVid.name,
      durationSec: genVid.durationSec,
      width: genVid.width,
      height: genVid.height,
    };
  }
  if (node.type === "asset") {
    const d = node.data as AssetNodeData;
    if (d.status !== "ready") return null;
    return {
      kind: d.kind,
      src: d.blobKey ? peekPosterUrl(d.blobKey) : toMediaSrc(d.path, d.ephemeral),
      name: d.name,
      durationSec: d.durationSec,
      width: d.width,
      height: d.height,
      path: d.ephemeral ? undefined : d.path,
    };
  }
  return null;
}

/** Is this node something the panel can show? */
export function isDisplayable(node: Node): boolean {
  if (node.type === "asset") return (node.data as AssetNodeData).status === "ready";
  if (node.type === "genImage") return (node.data as GenImageData).status === "ready";
  if (node.type === "genVideo") return (node.data as GenVideoData).status === "ready";
  return false;
}

/** Ready cards sorted roughly by rows (top-to-bottom), then x — powers ←/→. */
export function spatialOrder(nodes: Node[]): Node[] {
  return nodes.filter(isDisplayable).sort((a, b) => {
    const rowA = Math.round(a.position.y / 80);
    const rowB = Math.round(b.position.y / 80);
    return rowA === rowB ? a.position.x - b.position.x : rowA - rowB;
  });
}
