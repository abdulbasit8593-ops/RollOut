/**
 * ONE editor everywhere. Double-clicking any ready media on the canvas —
 * generated takes, uploads, library drops — opens THE library video/image
 * editor. Nodes that aren't library items yet get librarified on the spot
 * via the canvas ingest pipeline (bytes + poster stored, deduped by
 * identity), stamped with their new libraryItemId, and remembered — the
 * second double-click is instant. Generation provenance (the prompt, the
 * project) rides along as `origin`.
 */
import type { Node } from "@xyflow/react";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { useLibrary } from "../library/libraryStore";
import { useProjects } from "../projects/projectsStore";
import { getStorage } from "../storage/storage";
import { primePosterUrl } from "../media/posterUrls";
import { fingerprintBlob, fingerprintPath } from "../library/libraryFs";
import { isTauri, statFile, toMediaSrc } from "../platform/platform";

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

export async function openMediaEditor(node: Node): Promise<void> {
  const d = node.data as {
    libraryItemId?: string;
    blobKey?: string;
    posterKey?: string;
    path?: string;
    name?: string;
    width?: number;
    height?: number;
    durationSec?: number;
    kind?: string;
    genId?: string;
    prompt?: string;
    ephemeral?: boolean;
  };
  const lib = useLibrary.getState();

  // already librarified (or dropped from the library) → straight in
  if (d.libraryItemId && lib.items[d.libraryItemId]) {
    lib.openEditor(d.libraryItemId);
    return;
  }

  const isImage = node.type === "genImage" || (node.type === "asset" && d.kind === "image");
  const identity = d.blobKey ?? (d.path ? d.path.replaceAll("\\", "/") : undefined) ?? node.id; // the same relKey spelling as sendToLibrary
  const name = d.name ?? (isImage ? "image" : "video");

  // ONE identity for both librarification doors (Phase 5, G8): the fingerprint of the stored bytes —
  // the same `br_…` id `sendToLibrary` computes. The identity hash is only the fallback when no bytes are reachable.
  let hash = `c${hashIdentity(identity)}`;
  let size = 0;
  if (d.blobKey) {
    // takes already store their bytes under blobKey/posterKey — the library item points at those SAME keys
    // (no duplication); the one record read doubles as the URL warm-up so the editor resolves immediately
    const media = await getStorage().getPoster(d.blobKey);
    if (!media) {
      useApp.getState().toast("This clip's bytes are missing — it cannot be opened");
      return; // never mint a library item that points at nothing (review)
    }
    primePosterUrl(d.blobKey, media);
    hash = await fingerprintBlob(media);
    size = media.size;
    if (d.posterKey) {
      const poster = await getStorage().getPoster(d.posterKey);
      if (poster) primePosterUrl(d.posterKey, poster);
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
    durationSec: d.durationSec,
    width: d.width,
    height: d.height,
    ...(d.blobKey ? { mediaBlobKey: d.blobKey } : {}),
    ...(d.posterKey ? { posterKey: d.posterKey } : {}),
  };

  const cs = canvasStore.getState();
  const id = await lib.ingestExternal(entry, { canvasId: cs.id ?? "canvas", canvasName: cs.name });

  // media kind + provenance
  const gen = d.genId ? cs.nodes.find((n) => n.id === d.genId) : undefined;
  const prompt = ((gen?.data as { prompt?: string } | undefined)?.prompt ?? d.prompt) as string | undefined;
  const proj = useProjects.getState();
  const project = proj.activeId ? proj.projects[proj.activeId] : undefined;
  lib.updateItem(id, {
    mediaKind: isImage ? "image" : "video",
    ...(d.blobKey ? { mediaBlobKey: d.blobKey } : {}),
    ...(d.posterKey ? { posterKey: d.posterKey } : {}),
    ...(prompt || project
      ? { origin: { prompt, projectId: project?.id, projectName: project?.name, createdAt: Date.now() } }
      : {}),
  });

  // the node remembers its library twin
  cs.updateNodeData(node.id, { libraryItemId: id });
  lib.openEditor(id);
}
