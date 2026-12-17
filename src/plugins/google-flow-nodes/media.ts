/**
 * Google Flow media doors (2026-09-08): the two things the right-click menu
 * of a card asks the provider for, as commands an agent can call too.
 *
 *   flow.uploadMedia {nodeId}         put an image card into the open Flow
 *                                     project (POST /api/upload-media, then
 *                                     GET /api/upload-status until complete) and
 *                                     remember its Flow id on the card — later
 *                                     runs reference it by id, no re-upload
 *   flow.downloadOptions {nodeId}     what Flow's Download menu offers for a
 *                                     card that came from Flow (GET
 *                                     /api/download-options)
 *   flow.downloadMedia {nodeId, quality, allowPaid?}
 *                                     one media at a quality (POST
 *                                     /api/download-media → GET
 *                                     /api/download-file) — the file lands as a
 *                                     NEW card right of the source
 *   flow.pickDownload {nodeId, x, y}  UI: fetch the options and open the menu
 *
 * Money rule: a priced option ("4K Upscaled – 50 credits" for videos) is
 * refused while test mode is on; otherwise flow.downloadMedia is a `spend`
 * command whose price is not known, so the bus's spend gate asks the person
 * ("Approve spending") and refuses an agent; image upscales are free per the guide.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { PriceQuote } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { run as runAsPerson } from "../../commands/ui";
import { handleOf, isMediaSettled } from "../../kernel/media/pool";
import { canvasStore } from "../../state/canvasStore";
import { useApp, type CtxMenuItem } from "../../state/appStore";
import { getStorage } from "../../storage/storage";
import { primePosterUrl } from "../../media/posterUrls";
import { storePicture } from "../../media/pictures";
import { probeAndPoster } from "../../media/probe";
import { placeAssetBeside } from "../../canvas/placeBeside";
import { getFlowConfig } from "./config";
import { PROVIDER_ID, blobToDataUrl, fetchBytes, fetchJson, filenameFor, readHandleBytes, requireConfig } from "./client";
import { GenApiError } from "../gen-kit/transport";
import { term } from "../terminal/store";
import type { ProviderMediaRef } from "../../types";

interface UploadResponse {
  success: boolean;
  uploadId?: string;
  error?: string;
}
interface UploadStatusResponse {
  success: boolean;
  upload?: { uploadId: string; status: string; progress?: number; mediaName?: string | null; error?: string | null };
  error?: string;
}
interface OptionsResponse {
  success: boolean;
  options?: { text: string; priced: boolean }[];
  error?: string;
}
interface DownloadResponse {
  success: boolean;
  path?: string;
  filename?: string;
  bytes?: number;
  chosen?: string;
  options?: string[];
  error?: string;
}

export const QUALITIES = ["original", "2k", "4k", "1080p"] as const;
export type Quality = (typeof QUALITIES)[number];

/** what Flow's menu text means in the download endpoint's vocabulary (pure — tested) */
export function qualityOf(optionText: string): Quality | null {
  const t = optionText.toLowerCase();
  if (t.includes("4k")) return "4k";
  if (t.includes("2k")) return "2k";
  if (t.includes("1080")) return "1080p";
  if (t.includes("1k") || t.includes("720") || t.includes("original")) return "original";
  return null;
}

function requireNode(nodeId: string) {
  const n = canvasStore.getState().nodes.find((x) => x.id === nodeId);
  if (!n) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "");
  return n;
}

function providerRefOf(nodeId: string): ProviderMediaRef {
  const n = requireNode(nodeId);
  const p = (n.data as { provider?: ProviderMediaRef }).provider;
  if (!p || p.id !== PROVIDER_ID || !p.mediaId) throw new KernelError("UNSUPPORTED_NODE", "This card did not come from Google Flow (or was made before the app remembered Flow ids).", "Generate it again, or upload it to Flow first.");
  return p;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What flow.downloadMedia costs (the spend gate's quote). A download spends only through an upscale Google Flow prices,
 * and FlowPilot refuses every priced entry unless `allowPaid` is true (INTEGRATION_GUIDE: download-media) — so the
 * original quality, any download without allowPaid, and any download while test mode is on (the handler refuses a paid
 * one) cost nothing. An upscale with allowPaid is a price the app does not know: only a person can approve it.
 */
export function downloadQuote(nodeId: string, quality: Quality, allowPaid: boolean | undefined): PriceQuote {
  providerRefOf(nodeId); // a card that did not come from Flow fails as the handler would (UNSUPPORTED_NODE), before any talk of money
  const n = requireNode(nodeId);
  const what = `download "${(n.data as { name?: string }).name ?? nodeId}" from Google Flow at ${quality}`;
  if (quality === "original" || !allowPaid) return { amount: 0, unit: "credits", items: `${what} (no paid upscale)` };
  if (getFlowConfig().testMode) return { amount: 0, unit: "credits", items: `${what} (test mode is on: a priced download is refused, nothing is spent)` };
  return { amount: null, unit: "credits", items: `${what} (an upscale Google Flow prices)` };
}

export function registerFlowMediaCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "uploadMedia",
      risk: "outward",
      title: "Upload to Google Flow",
      description: "Upload an image card into the open Google Flow project (FlowPilot's upload-media) and remember its Flow media id on the card, so later generations attach it by id instead of uploading again.",
      params: z.object({ nodeId: z.string().describe("an image card: a ready asset image or a generated image") }),
      result: z.object({ mediaId: z.string(), projectId: z.string().optional() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId }) => {
      const n = requireNode(nodeId);
      const d = n.data as { kind?: string; name?: string; blobKey?: string; path?: string; ephemeral?: boolean };
      const isImage = (n.type === "asset" && d.kind === "image") || n.type === "genImage";
      // readiness is the media's facts (R5) — settled here, the handle just below (together: isMediaReady)
      if (!isImage || !isMediaSettled(n.data as Record<string, unknown>)) throw new KernelError("UNSUPPORTED_NODE", "Only a ready image card can be uploaded to Google Flow.", "");
      const handle = handleOf(d);
      if (!handle) throw new KernelError("NOT_READY", "This card has no bytes to upload.", "");
      const { baseUrl, projectId } = requireConfig();
      // live on the source card (a second job on it is BUSY); the outcome stays a toast — no lastRun
      const run = ctx.runs.start("flow.upload", `Upload "${d.name ?? nodeId}" to Google Flow`, { nodeId, verb: "Uploading", settles: false });
      run.started();
      try {
        run.progress(5, "reading the image");
        const blob = await readHandleBytes(handle);
        const filename = filenameFor(blob, (d.name ?? "image").replace(/[^\w.-]+/g, "_").slice(0, 60) || "image", "image");
        run.progress(15, "uploading");
        const up = await fetchJson<UploadResponse>(`${baseUrl}/api/upload-media`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename, fileData: await blobToDataUrl(blob, "image/png") }) });
        if (!up.uploadId) throw new GenApiError(up.error ?? "FlowPilot returned no upload id.", { code: "BAD_RESPONSE", detail: JSON.stringify(up) });
        term.info("flow", `upload ${up.uploadId} dispatched for "${filename}"`);
        const deadline = Date.now() + 6 * 60_000;
        let mediaId: string | undefined;
        while (Date.now() < deadline) {
          await sleep(getFlowConfig().pollIntervalMs);
          const st = await fetchJson<UploadStatusResponse>(`${baseUrl}/api/upload-status?uploadId=${encodeURIComponent(up.uploadId)}`);
          const u = st.upload;
          if (!u) throw new GenApiError("FlowPilot's upload status had no upload.", { code: "BAD_RESPONSE", detail: JSON.stringify(st) });
          run.progress(15 + Math.round(((u.progress ?? 0) / 100) * 80), u.status);
          if (u.status === "complete" && u.mediaName) {
            mediaId = u.mediaName;
            break;
          }
          if (u.status === "failed" || u.status === "lost" || u.status === "timeout") throw new GenApiError(u.error || `The upload ended as ${u.status}.`, { code: "JOB_FAILED", detail: JSON.stringify(u) });
        }
        if (!mediaId) throw new GenApiError("The upload did not complete in time.", { code: "TIMEOUT" });
        const provider: ProviderMediaRef = { id: PROVIDER_ID, mediaId, ...(projectId ? { projectId } : {}) };
        canvasStore.getState().updateNodeData(nodeId, { provider }); // a background patch — never a snapshot
        run.done();
        ctx.ui.toast(`Uploaded to Google Flow — ${d.name ?? "image"}`);
        return { mediaId, ...(projectId ? { projectId } : {}) };
      } catch (e) {
        run.fail(e instanceof Error ? e : new Error(String(e)));
        throw e;
      }
    },
  );

  ctx.commands.register(
    {
      name: "downloadOptions",
      risk: "outward",
      title: "Google Flow download options",
      description: "What Google Flow's Download menu offers for a card that came from Flow: the qualities (1K / 2K / 4K for images, 720p / 1080p / 4K for videos) and which cost credits.",
      params: z.object({ nodeId: z.string() }),
      result: z.object({ options: z.array(z.object({ text: z.string(), priced: z.boolean(), quality: z.enum(QUALITIES).nullable() })) }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId }) => {
      const p = providerRefOf(nodeId);
      const { baseUrl, projectId } = requireConfig();
      const pid = p.projectId ?? projectId;
      const res = await fetchJson<OptionsResponse>(`${baseUrl}/api/download-options?projectId=${encodeURIComponent(pid)}&mediaName=${encodeURIComponent(p.mediaId)}`);
      return { options: (res.options ?? []).map((o) => ({ text: o.text, priced: !!o.priced, quality: qualityOf(o.text) })) };
    },
  );

  ctx.commands.register(
    {
      name: "downloadMedia",
      title: "Download from Google Flow at a quality",
      description: "Download a Flow-made card at a quality (original, 2k, 4k for images; original = 720p, 1080p, 4k for videos) and place the file as a NEW card right of the source. A priced quality (video 4K, 50 credits) needs allowPaid and test mode OFF — and, as its price is not known to the app, a person's approval at the click (an agent gets NEEDS_APPROVAL). Without allowPaid FlowPilot refuses every priced entry, so nothing can be spent.",
      params: z.object({ nodeId: z.string(), quality: z.enum(QUALITIES), allowPaid: z.boolean().optional().describe("spend credits on a priced quality (video 4K)") }),
      result: z.object({ newNodeId: z.string(), filename: z.string(), bytes: z.number(), chosen: z.string().optional() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
      risk: "spend",
      price: ({ nodeId, quality, allowPaid }) => downloadQuote(nodeId, quality, allowPaid),
    },
    async ({ nodeId, quality, allowPaid }) => {
      const p = providerRefOf(nodeId);
      const src = requireNode(nodeId);
      const sd = src.data as { kind?: string; name?: string };
      const kind: "image" | "video" = src.type === "genVideo" || sd.kind === "video" ? "video" : "image";
      const { baseUrl, projectId, testMode } = { ...requireConfig(), testMode: getFlowConfig().testMode };
      if (allowPaid && testMode) throw new KernelError("REJECTED", "A priced download needs test mode OFF (Settings → Generation engine, type SPEND).", "Image upscales are free — pick 2k or 4k for an image.");
      const pid = p.projectId ?? projectId;
      const run = ctx.runs.start("flow.download", `Download ${quality} — ${sd.name ?? nodeId}`, { nodeId, verb: "Downloading", settles: false });
      run.started();
      try {
        run.progress(5, "asking Google Flow (an upscale can take a minute)");
        const dl = await fetchJson<DownloadResponse>(`${baseUrl}/api/download-media`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: pid, mediaName: p.mediaId, quality, allowPaid: !!allowPaid }) });
        if (!dl.filename) throw new GenApiError(dl.error ?? "FlowPilot returned no file.", { code: "BAD_RESPONSE", detail: JSON.stringify(dl) });
        run.progress(70, "fetching the file");
        const blob = await fetchBytes(`${baseUrl}/api/download-file?name=${encodeURIComponent(dl.filename)}`);
        const blobKey = `flowdl:${nodeId}:${quality}:${Date.now().toString(36)}`;
        // an image download IS its card's picture (thumbnail included); a clip's bytes are not a picture
        if (kind === "image") await storePicture({ sourceKey: blobKey, bytes: blob });
        else {
          await getStorage().setPoster(blobKey, blob);
          primePosterUrl(blobKey, blob);
        }
        let posterKey: string | undefined;
        let width: number | undefined;
        let height: number | undefined;
        let durationSec: number | undefined;
        let avgColor: string | undefined;
        try {
          const url = URL.createObjectURL(blob);
          try {
            const probe = await probeAndPoster(url, kind);
            width = probe.width;
            height = probe.height;
            durationSec = probe.durationSec;
            avgColor = probe.avgColor;
            if (kind === "video") {
              posterKey = `poster:${blobKey}`;
              await storePicture({ sourceKey: posterKey, bytes: probe.poster, thumb: probe.thumb });
            }
          } finally {
            URL.revokeObjectURL(url);
          }
        } catch {
          /* headless or undecodable: the card still lands, the probe fills in later */
        }
        const name = `${sd.name ?? "media"} · ${dl.chosen ?? quality}`;
        const newNodeId = placeAssetBeside(nodeId, { kind, name, blobKey, posterKey, width, height, durationSec, avgColor, provider: { ...p } });
        if (!newNodeId) throw new KernelError("NOT_FOUND", "The source card left the canvas while the download ran.", "");
        run.done();
        ctx.ui.toast(`${dl.chosen ?? quality} — ${Math.round((dl.bytes ?? blob.size) / 1024)} KB placed beside the card`);
        return { newNodeId, filename: dl.filename, bytes: dl.bytes ?? blob.size, ...(dl.chosen ? { chosen: dl.chosen } : {}) };
      } catch (e) {
        run.fail(e instanceof Error ? e : new Error(String(e)));
        throw e;
      }
    },
  );

  ctx.commands.register(
    {
      name: "pickDownload",
      risk: "outward",
      title: "Download from Google Flow…",
      description: "Open the quality menu for a card that came from Google Flow (UI only — asks flow.downloadOptions, then flow.downloadMedia).",
      params: z.object({ nodeId: z.string(), x: z.number(), y: z.number() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async ({ nodeId, x, y }) => {
      providerRefOf(nodeId);
      const app = useApp.getState();
      app.toast("Asking Google Flow which qualities it offers…");
      const r = await ctx.commands.dispatch("flow.downloadOptions", { nodeId });
      if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail ?? "");
      const options = (r.value as { options: { text: string; priced: boolean; quality: Quality | null }[] }).options;
      const items: CtxMenuItem[] = options.map((o) => {
        const paidBlocked = o.priced && getFlowConfig().testMode;
        return {
          label: `${o.text}${paidBlocked ? " — needs test mode OFF" : ""}`,
          run: () => {
            if (!o.quality || paidBlocked) return;
            // a person's click on the row: the bus's spend gate shows "Approve spending" for a priced option (one popup, the sum first)
            void runAsPerson("flow.downloadMedia", { nodeId, quality: o.quality, allowPaid: o.priced });
          },
        };
      });
      if (items.length === 0) items.push({ label: "Google Flow offers no download for this card", run: () => {} });
      useApp.getState().openCtxMenu({ x, y, items });
    },
  );
}

export const FLOW_MEDIA_COMMANDS = ["flow.uploadMedia", "flow.downloadOptions", "flow.downloadMedia", "flow.pickDownload"] as const;
