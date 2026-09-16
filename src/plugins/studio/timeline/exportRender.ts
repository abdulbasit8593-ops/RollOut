/**
 * The export's DOM half (2026-09-16): renders a plan into a file's bytes.
 *
 *   audio only   → an OfflineAudioContext mixes every audible clip (volume,
 *                  speed, the timeline's placement) and the result is a WAV —
 *                  offline, exact, fast.
 *   video (+audio) → the timeline PLAYS in real time into an offscreen
 *                  canvas the size of the frame — the same `drawActive` the
 *                  preview uses — while a MediaRecorder records the canvas
 *                  stream (and, with audio, the clips' sound through a
 *                  WebAudio graph). MP4 when the WebView can write it, else
 *                  WebM. Real time is the honest cost: a two-minute timeline
 *                  takes two minutes; the run shows the progress and Cancel
 *                  stops it.
 *
 * No ffmpeg anywhere: everything here is the browser's own encoders.
 */
import type { PluginContext, RunHandle } from "../../../kernel/plugins/context";
import { KernelError } from "../../../kernel/protocol/errors";
import { handleId, type MediaHandle } from "../../../kernel/protocol/media";
import { acquireVideoSlot } from "../../../kernel/media/videoSlots";
import { crossOriginFor, getGradeRenderer } from "../../../media/grade/renderer";
import { drawActive, type DrawSource } from "./draw";
import { resolveAt, type ActiveClip, type Clip, type TimelineDoc } from "./model";
import { audioSegment, encodeWav, pickRecorderMime, type ExportPlan } from "./exportPure";

export interface ExportResult {
  bytes: Uint8Array;
  ext: string;
  mime: string;
  durationSec: number;
}

const DRIFT_SEC = 0.12;
const LOAD_TIMEOUT_MS = 30_000;

/** every clip with media inside the range, deep (compound clips contribute their nested clips at their timeline positions) */
function mediaClipsIn(doc: TimelineDoc, fromSec: number, toSec: number): { clip: Clip; audible: boolean }[] {
  const out: { clip: Clip; audible: boolean }[] = [];
  const walk = (tracks: TimelineDoc["tracks"], offset: number, muted: boolean) => {
    for (const t of tracks) {
      if (t.hidden) continue;
      for (const c of t.clips) {
        if (!c.enabled) continue;
        const shifted = { ...c, startSec: c.startSec + offset };
        if (c.kind === "compound" && c.compound) {
          walk(c.compound.tracks, shifted.startSec - c.inSec / c.speed, muted || t.muted || c.muted);
          continue;
        }
        if (!c.handle || c.kind === "text") continue;
        const end = shifted.startSec + (c.outSec - c.inSec) / c.speed;
        if (end <= fromSec || shifted.startSec >= toSec) continue;
        out.push({ clip: shifted, audible: !muted && !t.muted && !c.muted && (c.kind === "video" || c.kind === "audio") });
      }
    }
  };
  walk(doc.tracks, 0, false);
  return out;
}

async function urlOf(ctx: PluginContext, h: MediaHandle, cache: Map<string, Promise<string | null>>): Promise<string | null> {
  const id = handleId(h);
  if (!cache.has(id)) cache.set(id, ctx.media.url(h));
  return cache.get(id)!;
}

/* ------------------------------------------------------------------ audio only: the offline mix */

export async function renderAudio(plan: ExportPlan, run: RunHandle, ctx: PluginContext): Promise<ExportResult> {
  if (typeof OfflineAudioContext === "undefined") throw new KernelError("NOT_AVAILABLE", "The audio export needs the app's audio engine.", "Run it from the app UI.");
  const { doc, fromSec, toSec } = plan;
  const rate = 48000;
  const length = Math.max(1, Math.ceil((toSec - fromSec) * rate));
  const off = new OfflineAudioContext(2, length, rate);
  const decoder = new AudioContext();
  const urls = new Map<string, Promise<string | null>>();
  const buffers = new Map<string, Promise<AudioBuffer | null>>();
  const clips = mediaClipsIn(doc, fromSec, toSec).filter((x) => x.audible);
  let done = 0;
  try {
    for (const { clip } of clips) {
      if (run.signal.aborted) throw new KernelError("CANCELLED", "Export cancelled.", "");
      const seg = audioSegment(clip, fromSec, toSec);
      if (!seg || !clip.handle) continue;
      const id = handleId(clip.handle);
      if (!buffers.has(id)) {
        buffers.set(
          id,
          (async () => {
            const url = await urlOf(ctx, clip.handle!, urls);
            if (!url) return null;
            const bytes = await (await fetch(url)).arrayBuffer();
            try {
              return await decoder.decodeAudioData(bytes);
            } catch {
              return null; // a clip without an audio track decodes to nothing — silence, not a failure
            }
          })(),
        );
      }
      const buf = await buffers.get(id)!;
      done++;
      run.progress(Math.round((done / Math.max(1, clips.length)) * 80), `decoding ${clip.name}`);
      if (!buf) continue;
      const src = off.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = clip.speed;
      const gain = off.createGain();
      gain.gain.value = Math.max(0, Math.min(2, clip.volume));
      src.connect(gain).connect(off.destination);
      src.start(seg.at, Math.min(seg.offset, buf.duration), seg.duration);
    }
    run.progress(85, "mixing");
    const mixed = await off.startRendering();
    const chans: Float32Array[] = [];
    for (let c = 0; c < mixed.numberOfChannels; c++) chans.push(mixed.getChannelData(c));
    run.progress(95, "writing the WAV");
    return { bytes: encodeWav(chans, rate), ext: "wav", mime: "audio/wav", durationSec: toSec - fromSec };
  } finally {
    void decoder.close().catch(() => {});
  }
}

/* ------------------------------------------------------------------ video (+ audio): the real-time capture */

interface Slot extends DrawSource {
  kind: "video" | "image" | "audio";
  release: () => void;
  node?: MediaElementAudioSourceNode;
}

export async function renderVideo(plan: ExportPlan, run: RunHandle, ctx: PluginContext, fps: number): Promise<ExportResult> {
  if (typeof document === "undefined" || typeof MediaRecorder === "undefined") throw new KernelError("NOT_AVAILABLE", "The video export needs the app's encoder.", "Run it from the app UI.");
  const { doc, fromSec, toSec, include } = plan;
  const withAudio = include === "video+audio";
  const picked = pickRecorderMime((m) => MediaRecorder.isTypeSupported(m), include);
  if (!picked) throw new KernelError("NOT_AVAILABLE", "This WebView can write neither MP4 nor WebM.", "");
  const canvas = document.createElement("canvas");
  canvas.width = doc.width;
  canvas.height = doc.height;
  const g = canvas.getContext("2d");
  if (!g) throw new KernelError("NOT_AVAILABLE", "No 2D canvas.", "");
  const urls = new Map<string, Promise<string | null>>();
  const slots = new Map<string, Slot>();
  const audioCtx = withAudio ? new AudioContext() : null;
  const dest = audioCtx ? audioCtx.createMediaStreamDestination() : null;
  const media = mediaClipsIn(doc, fromSec, toSec);

  // preload every element the range needs (the run reports it), each on a decoder slot (rule 6 — the export is a surface of its own)
  let loaded = 0;
  for (const { clip, audible } of media) {
    if (run.signal.aborted) break;
    if (!clip.handle) continue;
    const url = await urlOf(ctx, clip.handle, urls);
    if (!url) {
      ctx.log.warn(`export: the bytes of "${clip.name}" are gone — skipped`);
      continue;
    }
    const release = acquireVideoSlot("studio.export");
    const co = crossOriginFor(url);
    let slot: Slot;
    if (clip.kind === "image") {
      const img = new Image();
      if (co) img.crossOrigin = co;
      slot = { el: img, kind: "image", ready: false, release };
      await new Promise<void>((res) => {
        img.onload = () => {
          slot.ready = true;
          res();
        };
        img.onerror = () => res();
        img.src = url;
      });
    } else {
      const v = document.createElement("video");
      v.preload = "auto";
      v.playsInline = true;
      v.muted = !withAudio || !audible;
      if (co) v.crossOrigin = co;
      slot = { el: v, kind: clip.kind === "audio" ? "audio" : "video", ready: false, release };
      await new Promise<void>((res) => {
        const t = setTimeout(res, LOAD_TIMEOUT_MS);
        v.onloadeddata = () => {
          clearTimeout(t);
          slot.ready = true;
          res();
        };
        v.onerror = () => {
          clearTimeout(t);
          res();
        };
        v.src = url;
      });
      if (audioCtx && dest && audible && slot.ready) {
        try {
          const node = audioCtx.createMediaElementSource(v);
          const gain = audioCtx.createGain();
          gain.gain.value = Math.max(0, Math.min(2, clip.volume));
          node.connect(gain).connect(dest);
          slot.node = node;
        } catch (e) {
          ctx.log.warn(`export: no audio from "${clip.name}" (${e instanceof Error ? e.message : String(e)})`);
        }
      }
    }
    slots.set(clip.id, slot);
    loaded++;
    run.progress(Math.round((loaded / Math.max(1, media.length)) * 10), `loading ${clip.name}`);
  }
  if (run.signal.aborted) {
    for (const s of slots.values()) s.release();
    void audioCtx?.close();
    throw new KernelError("CANCELLED", "Export cancelled.", "");
  }

  const stream = canvas.captureStream(fps);
  if (dest) for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
  const chunks: BlobPart[] = [];
  const rec = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: Math.round(doc.width * doc.height * 0.12 * fps) });
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((res) => (rec.onstop = () => res()));

  const grader = getGradeRenderer();
  const lease = "studio.export";
  grader?.claim(lease); // the clips' grades render through the app's one WebGL renderer, exactly as the preview draws them
  const paint = (t: number): ActiveClip[] => {
    const actives = resolveAt(doc, t);
    g.fillStyle = "#000";
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const a of actives) {
      if (a.track.kind === "audio" || a.clip.kind === "audio") continue;
      drawActive(g, a, slots.get(a.clip.id) ?? null, canvas.width, canvas.height, grader && grader.owner === lease ? grader : null);
    }
    return actives;
  };
  paint(fromSec);
  rec.start(250);
  const t0 = performance.now();
  const total = toSec - fromSec;
  let cancelled = false;
  run.onCancel(() => {
    cancelled = true;
  });
  await new Promise<void>((res) => {
    let raf = 0;
    const loop = (now: number) => {
      const t = fromSec + (now - t0) / 1000;
      if (cancelled || t >= toSec) {
        cancelAnimationFrame(raf);
        res();
        return;
      }
      const actives = paint(t);
      const live = new Set<string>();
      for (const a of actives) {
        const slot = slots.get(a.clip.id);
        if (!slot || !(slot.el instanceof HTMLVideoElement)) continue;
        live.add(a.clip.id);
        const v = slot.el;
        v.playbackRate = Math.min(16, Math.max(0.0625, a.clip.speed));
        if (Math.abs(v.currentTime - a.sourceSec) > DRIFT_SEC) v.currentTime = a.sourceSec;
        if (v.paused) void v.play().catch(() => {});
      }
      for (const [id, slot] of slots) if (!live.has(id) && slot.el instanceof HTMLVideoElement && !slot.el.paused) slot.el.pause();
      run.progress(10 + Math.round(((t - fromSec) / total) * 88), `${Math.round(t - fromSec)} s of ${Math.round(total)} s`);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  });
  rec.stop();
  await stopped;
  grader?.release(lease);
  for (const s of slots.values()) {
    if (s.el instanceof HTMLVideoElement) {
      s.el.pause();
      s.el.removeAttribute("src");
      s.el.load();
    }
    s.release();
  }
  void audioCtx?.close().catch(() => {});
  if (cancelled) throw new KernelError("CANCELLED", "Export cancelled.", "");
  const blob = new Blob(chunks, { type: picked.mime });
  run.progress(99, "writing the file");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: picked.ext, mime: picked.mime, durationSec: total };
}
