/**
 * Wires the kernel media plane to the app (Phase 5, G1): the kernel may not
 * import storage/ or platform/, so the blob-store read and the file→URL
 * resolver are injected here, at module evaluation. `posterUrls.ts` imports
 * this file, so every existing importer of the poster hook is wired for free.
 */
import { configureUrlCache } from "../kernel/media/urlCache";
import { configureMediaService } from "../kernel/media/mediaService";
import { probeCache } from "../kernel/media/probeCache";
import { getStorage } from "../storage/storage";
import { toMediaSrc } from "../platform/platform";
import { canvasStore } from "../state/canvasStore";
import { gradeStats } from "./grade/gradeStats";

// readMany: ONE blob-store read for a batch; a host adapter without getMany reads key by key
configureUrlCache({
  readBlob: (key) => getStorage().getPoster(key),
  readMany: (keys) => {
    const s = getStorage();
    return s.getMany ? s.getMany(keys) : Promise.all(keys.map((k) => s.getPoster(k)));
  },
});

/** Disk path → something a <video>/<img> can load (asset protocol on Tauri, passthrough in the browser). */
export const fileUrl = (path: string): string => toMediaSrc(path, false);

// poolNodes: the Studio feed reads the OPEN canvas (Phase 9, L1) — ctx.media.pool() for plugins;
// gradeStats: the FP1-3 colour pipeline's budgets (bake / frame / graded thumbs / GL contexts) for the Processes card
configureMediaService({ fileUrl, probe: probeCache, poolNodes: () => canvasStore.getState().nodes, gradeStats });
