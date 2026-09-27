/**
 * Poster REPAIR (2026-09-13): FP3-0 proves a poster at generation time, but
 * cards generated before that fix (and any poster whose bytes went missing)
 * still had an empty or undecodable picture. This module fixes them in
 * place: decode the clip's first frame, store it under the card's posterKey
 * and REPLACE the primed URL (`media.urlReplaced` re-resolves every mounted
 * consumer — the canvas card, the Studio pool, the Library). Two doors:
 *   • a sweep on every canvas open — every ready video card whose stored
 *     poster is missing or empty;
 *   • `repairVideoPoster` from a card whose <img> failed to decode.
 * One attempt per card per session; browser only (the probe needs a <video>).
 */
import { canvasStore } from "../state/canvasStore";
import { queueNodePatch } from "../state/patchQueue";
import { getStorage } from "../storage/storage";
import { mediaService } from "../kernel/media/mediaService";
import { eventHub } from "../kernel/events/hub";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { probeAndPoster } from "./probe";
import { primePosterUrl } from "./posterUrls";
import { term } from "../plugins/terminal/store";

const attempted = new Set<string>();
const inFlight = new Map<string, Promise<boolean>>();

/** decode the clip's first frame into the card's poster; false when it could not */
export function repairVideoPoster(nodeId: string, blobKey: string, posterKey: string): Promise<boolean> {
  const running = inFlight.get(nodeId);
  if (running) return running;
  if (attempted.has(nodeId) || typeof document === "undefined") return Promise.resolve(false);
  attempted.add(nodeId);
  const canvasId = canvasStore.getState().id; // C4: the patch lands on THIS canvas or nowhere (a canvas switched mid-decode drops it)
  const job = (async () => {
    const url = await mediaService.url({ src: "blob", key: blobKey });
    if (!url) return false;
    try {
      const p = await probeAndPoster(url, "video");
      await getStorage().setPoster(posterKey, p.poster);
      primePosterUrl(posterKey, p.poster, true);
      queueNodePatch({ canvasId, nodeId, data: { avgColor: p.avgColor, ...(p.width ? { width: p.width, height: p.height } : {}) } }); // a background patch (C4: one commit per frame) — never a snapshot
      term.debug("media", `poster repaired for ${nodeId} — decoded the clip's first frame`, undefined, { nodeId });
      return true;
    } catch (e) {
      term.warn("media", `poster repair failed for ${nodeId}: ${e instanceof Error ? e.message : String(e)}`, undefined, { nodeId });
      return false;
    } finally {
      inFlight.delete(nodeId);
    }
  })();
  inFlight.set(nodeId, job);
  return job;
}

/** every ready video card of the open canvas whose stored poster is missing or empty */
export async function sweepVideoPosters(): Promise<number> {
  if (typeof document === "undefined") return 0;
  const nodes = canvasStore.getState().nodes;
  let fixed = 0;
  for (const n of nodes) {
    const d = n.data as { status?: string; blobKey?: string; posterKey?: string };
    if (!d.blobKey || !d.posterKey || (d.status !== undefined && d.status !== "ready")) continue;
    if (mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) !== "video") continue;
    if (attempted.has(n.id)) continue;
    let poster: Blob | null = null;
    try {
      poster = await getStorage().getPoster(d.posterKey);
    } catch {
      poster = null;
    }
    if (poster && poster.size > 0) continue;
    if (await repairVideoPoster(n.id, d.blobKey, d.posterKey)) fixed++;
  }
  if (fixed) term.info("media", `${fixed} video card(s) had no picture — decoded their first frames`);
  return fixed;
}

/** subscribe the sweep to canvas opens; returns the disposer */
export function armPosterRepair(): () => void {
  return eventHub.on("canvas.opened", () => void sweepVideoPosters());
}

/** tests */
export function resetPosterRepair(): void {
  attempted.clear();
  inFlight.clear();
}
