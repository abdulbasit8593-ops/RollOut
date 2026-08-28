/**
 * Canvas → Library bridge. Right-click a video on the canvas → "Send to
 * Library" lands it here: the clip gets fingerprinted (same content-id rules
 * as scans — identical bytes dedupe), its bytes/poster are stored so it
 * outlives the canvas node, and it files under a virtual "Canvas · <name>"
 * directory in the Library sidebar.
 */
import { stat } from "@tauri-apps/plugin-fs";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { useLibrary } from "./libraryStore";
import { getStorage } from "../storage/storage";
import { fingerprintBlob, fingerprintPath } from "./libraryFs";
import { isTauri, toMediaSrc } from "../platform/platform";
import type { AssetNodeData, GenVideoData } from "../types";

export async function sendToLibrary(nodeId: string): Promise<void> {
  const toast = useApp.getState().toast;
  const node = canvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) return;
  const canvasId = canvasStore.getState().id ?? "canvas";
  const canvasName = canvasStore.getState().name || "Canvas";

  try {
    if (node.type === "genVideo") {
      const d = node.data as GenVideoData;
      if (d.status !== "ready" || !d.blobKey) return;
      const blob = await getStorage().getPoster(d.blobKey);
      if (!blob) throw new Error("clip bytes missing");
      const poster = d.posterKey ? await getStorage().getPoster(d.posterKey) : null;
      const hash = await fingerprintBlob(blob);
      await useLibrary.getState().ingestExternal(
        {
          hash,
          size: blob.size,
          name: d.name || "generated video",
          relKey: `gen/${hash.slice(0, 16)}.webm`,
          durationSec: d.durationSec,
          width: d.width,
          height: d.height,
          mediaBlob: blob,
          posterBlob: poster ?? undefined,
        },
        { canvasId, canvasName },
      );
    } else if (node.type === "asset") {
      const d = node.data as AssetNodeData;
      if (d.kind !== "video" || d.status !== "ready") return;
      const poster = d.posterKey ? await getStorage().getPoster(d.posterKey) : null;
      if (isTauri && !d.ephemeral) {
        const info = await stat(d.path);
        const size = Number(info.size);
        const hash = await fingerprintPath(d.path, size);
        await useLibrary.getState().ingestExternal(
          {
            hash,
            size,
            name: d.name.replace(/\.[^.]+$/, ""),
            relKey: d.path.replaceAll("\\", "/"),
            absPath: d.path,
            durationSec: d.durationSec,
            width: d.width,
            height: d.height,
            posterBlob: poster ?? undefined,
          },
          { canvasId, canvasName },
        );
      } else {
        // browser demo / session files: capture the bytes themselves
        const blob = await (await fetch(toMediaSrc(d.path, d.ephemeral))).blob();
        const hash = await fingerprintBlob(blob);
        await useLibrary.getState().ingestExternal(
          {
            hash,
            size: blob.size,
            name: d.name.replace(/\.[^.]+$/, ""),
            relKey: `sent/${hash.slice(0, 16)}`,
            durationSec: d.durationSec,
            width: d.width,
            height: d.height,
            mediaBlob: blob,
            posterBlob: poster ?? undefined,
          },
          { canvasId, canvasName },
        );
      }
    } else {
      return;
    }
    toast(`Sent to Library · ${canvasName}`);
  } catch (err) {
    console.warn("library.send", { nodeId, err: String(err) });
    toast("Couldn't send that clip to the Library");
  }
}
