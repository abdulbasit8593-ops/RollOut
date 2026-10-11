/**
 * Canvas → Library bridge. Right-click a video on the canvas → "Send to
 * Library" lands it here: the clip gets fingerprinted (same content-id rules
 * as scans — identical bytes dedupe) and files under a virtual
 * "Canvas · <name>" directory in the Library sidebar.
 *
 * Phase 5 (G8): the Library item points at the SAME blob-store keys the
 * canvas node uses (`genvid:`, `poster:genvid:`, `poster:h:`) — no
 * `libmedia:`/`libposter:` copies for canvas-born or disk media. The one
 * remaining copy is the browser-demo session file (its bytes only exist as a
 * session blob URL), a named rule-7 exception. Both librarification doors
 * (this one and `openMediaEditor`) identify a clip by the fingerprint of its
 * stored bytes, so one clip is one `br_…` item whichever door opened it.
 */
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useLibrary } from "./libraryStore";
import { getStorage } from "../../storage/storage";
import { fingerprintBlob, fingerprintPath } from "./libraryFs";
import { facetsOfCard } from "./libraryCore";
import { isTauri, statFile, toMediaSrc } from "../../platform/platform";
import type { AssetNodeData, GenVideoData } from "../../types";
import { clipDuration } from "../../media/editSchema";
import { isMediaReady } from "../../kernel/media/pool";

type Entry = Parameters<ReturnType<typeof useLibrary.getState>["ingestExternal"]>[0];

/** Files the card and answers its Library item id (null when the card had nothing to file or the filing failed — the toast says). */
export async function sendToLibrary(nodeId: string): Promise<string | null> {
  const toast = useApp.getState().toast;
  const node = canvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const canvasId = canvasStore.getState().id ?? "canvas";
  const canvasName = canvasStore.getState().name || "Canvas";

  try {
    let entry: Entry;
    const nd = node.data as { blobKey?: string; path?: string; kind?: string };
    const facets = facetsOfCard(node.data as { tags?: unknown; categories?: unknown }); // the card's #tags / @categories file with it
    if (!isMediaReady(node)) return null; // usable media (R5): a handle, metadata read, not broken — never a status word
    // 2026-09-17: decided by the card's DATA, not its type — blob-backed (generated clips, the transcript card mirroring one)
    // or path-backed (uploads, audio assets, a transcript card mirroring an upload)
    if (nd.blobKey) {
      const d = node.data as GenVideoData & { blobKey: string };
      const blob = await getStorage().getPoster(d.blobKey); // one record read for the fingerprint — a user click, never a tab switch
      if (!blob) throw new Error("clip bytes missing");
      const hash = await fingerprintBlob(blob);
      entry = {
        hash,
        size: blob.size,
        ...facets,
        name: d.name || "generated video",
        relKey: d.blobKey, // the blob key IS the locator of a canvas-born clip (same as openMediaEditor)
        durationSec: clipDuration(d) ?? d.durationSec, // the REAL length when the preview learned it (FP1-2 mediaDurationSec), else the requested/probed one
        width: d.width,
        height: d.height,
        mediaBlobKey: d.blobKey,
        posterKey: d.posterKey,
      };
    } else if (nd.path) {
      const d = node.data as AssetNodeData;
      if (isTauri && !d.ephemeral) {
        const info = await statFile(d.path);
        if (!info) throw new Error("could not read the file");
        const hash = await fingerprintPath(d.path, info.size);
        entry = {
          hash,
          size: info.size,
          ...facets,
          name: d.name.replace(/\.[^.]+$/, ""),
          relKey: d.path.replaceAll("\\", "/"),
          absPath: d.path,
          durationSec: clipDuration(d) ?? d.durationSec, // the REAL length when the preview learned it (FP1-2 mediaDurationSec), else the requested/probed one
          width: d.width,
          height: d.height,
          posterKey: d.posterKey,
        };
      } else {
        // browser demo / session files: the bytes only exist as a session URL — capture them (rule-7 exception)
        const blob = await (await fetch(toMediaSrc(d.path, d.ephemeral))).blob();
        const hash = await fingerprintBlob(blob);
        entry = {
          hash,
          size: blob.size,
          ...facets,
          name: d.name.replace(/\.[^.]+$/, ""),
          relKey: `sent/${hash.slice(0, 16)}`,
          durationSec: clipDuration(d) ?? d.durationSec, // the REAL length when the preview learned it (FP1-2 mediaDurationSec), else the requested/probed one
          width: d.width,
          height: d.height,
          mediaBlob: blob,
          posterKey: d.posterKey,
        };
      }
    } else {
      return null;
    }
    const id = await useLibrary.getState().ingestExternal(entry, { canvasId, canvasName });
    canvasStore.getState().updateNodeData(nodeId, { libraryItemId: id }); // the node remembers its library twin (no snapshot: background data)
    toast(`Sent to Library · ${canvasName}`);
    return id;
  } catch (err) {
    console.warn("library.send", { nodeId, err: String(err) });
    toast("Couldn't send that clip to the Library");
    return null;
  }
}
