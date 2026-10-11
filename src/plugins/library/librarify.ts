/**
 * Librarify a canvas node (FP1-2: this used to be the double-click editor
 * door — "ONE editor everywhere"; the Inspector replaced that panel and the
 * double-click goes fullscreen, so what is left is the body worth keeping:
 * the way a ready media node becomes a Library item). Nodes that aren't
 * library items yet get librarified via the canvas ingest pipeline (bytes +
 * poster stored, deduped by identity), stamped with their new libraryItemId,
 * and remembered — the second call is instant. Generation provenance (the
 * prompt, the project) rides along as `origin`. The Inspector's Details tab
 * ("Send to Library") calls it for IMAGES; videos keep going through the
 * `library.sendNodeToLibrary` bridge — both doors compute the SAME identity
 * (Phase 5, G8; the mediaPlane test pins it).
 */
import type { Node } from "@xyflow/react";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useLibrary } from "./libraryStore";
import { facetsOfCard } from "./libraryCore";
import { useProjects } from "../../projects/projectsStore";
import { getStorage } from "../../storage/storage";
import { primePosterUrl } from "../../media/posterUrls";
import { storePicture } from "../../media/pictures";
import { fingerprintBlob, fingerprintPath } from "./libraryFs";
import { isTauri, statFile, toMediaSrc } from "../../platform/platform";
import { clipDuration } from "../../media/editSchema";

function hashIdentity(str: string): string {
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = ((a << 5) + a + c) >>> 0;
    b = ((b << 5) + b + c * 31) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Make (or find) the node's Library twin; answers its item id, or null when the bytes are gone. */
export async function librarifyNode(node: Node): Promise<string | null> {
  const d = node.data as {
    libraryItemId?: string;
    blobKey?: string;
    posterKey?: string;
    path?: string;
    name?: string;
    width?: number;
    height?: number;
    durationSec?: number;
    mediaDurationSec?: number;
    kind?: string;
    genId?: string;
    prompt?: string;
    ephemeral?: boolean;
  };
  const lib = useLibrary.getState();

  // already librarified (or dropped from the library) → that item
  if (d.libraryItemId && lib.items[d.libraryItemId]) return d.libraryItemId;

  const isImage = node.type === "genImage" || (node.type === "asset" && d.kind === "image");
  const isAudio = (d as { kind?: string }).kind === "audio"; // 2026-09-17: a sound card files as audio
  const identity = d.blobKey ?? (d.path ? d.path.replaceAll("\\", "/") : undefined) ?? node.id; // the same relKey spelling as sendToLibrary
  const name = d.name ?? (isImage ? "image" : "video");

  // ONE identity for both librarification doors (Phase 5, G8): the fingerprint of the stored bytes —
  // the same `br_…` id `sendToLibrary` computes. The identity hash is only the fallback when no bytes are reachable.
  let hash = `c${hashIdentity(identity)}`;
  let size = 0;
  if (d.blobKey) {
    // takes already store their bytes under blobKey/posterKey — the library item points at those SAME keys
    // (no duplication); the one record read doubles as the URL warm-up so the preview resolves immediately
    const media = await getStorage().getPoster(d.blobKey);
    if (!media) {
      useApp.getState().toast("This clip's bytes are missing — it cannot be sent to the Library");
      return null; // never mint a library item that points at nothing (review)
    }
    // an image's bytes are its picture (warm + thumbnail through the one picture writer); a clip's bytes only warm its URL
    if (isImage && !d.posterKey) await storePicture({ sourceKey: d.blobKey, bytes: media, alreadyStored: true });
    else primePosterUrl(d.blobKey, media);
    hash = await fingerprintBlob(media);
    size = media.size;
    if (d.posterKey) {
      const poster = await getStorage().getPoster(d.posterKey);
      if (poster) await storePicture({ sourceKey: d.posterKey, bytes: poster, alreadyStored: true });
    }
  } else if (d.path && isTauri && !d.ephemeral) {
    const st = await statFile(d.path);
    if (st) {
      hash = await fingerprintPath(d.path, st.size);
      size = st.size;
    }
  } else if (d.path) {
    try {
      const blob = await (await fetch(toMediaSrc(d.path, d.ephemeral))).blob();
      hash = await fingerprintBlob(blob);
      size = blob.size;
    } catch {
      /* session URL gone — keep the identity fallback */
    }
  }

  const entry: Parameters<typeof lib.ingestExternal>[0] = {
    hash,
    size,
    name,
    relKey: identity,
    absPath: !d.blobKey && d.path ? d.path : undefined,
    durationSec: clipDuration(d) ?? undefined, // the REAL length when the preview learned it, else the requested one (review S8)
    width: d.width,
    height: d.height,
    ...(d.blobKey ? { mediaBlobKey: d.blobKey } : {}),
    ...(d.posterKey ? { posterKey: d.posterKey } : {}),
    ...facetsOfCard(d as { tags?: unknown; categories?: unknown }), // the card's #tags / @categories file with it (2026-10-11)
  };

  const cs = canvasStore.getState();
  const id = await lib.ingestExternal(entry, { canvasId: cs.id ?? "canvas", canvasName: cs.name });

  // media kind + provenance
  const gen = d.genId ? cs.nodes.find((n) => n.id === d.genId) : undefined;
  const prompt = ((gen?.data as { prompt?: string } | undefined)?.prompt ?? d.prompt) as string | undefined;
  const proj = useProjects.getState();
  const project = proj.activeId ? proj.projects[proj.activeId] : undefined;
  lib.updateItem(id, {
    mediaKind: isAudio ? "audio" : isImage ? "image" : "video",
    ...(d.blobKey ? { mediaBlobKey: d.blobKey } : {}),
    ...(d.posterKey ? { posterKey: d.posterKey } : {}),
    ...(prompt || project
      ? { origin: { prompt, projectId: project?.id, projectName: project?.name, createdAt: Date.now() } }
      : {}),
  });

  // the node remembers its library twin
  cs.updateNodeData(node.id, { libraryItemId: id });
  return id;
}
