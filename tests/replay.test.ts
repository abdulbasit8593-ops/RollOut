/**
 * FR-GEN-06: the replay provider answers a generation request with the takes a
 * past ad RECORDED (a kit folder in the project standard), so the whole harness
 * runs with no internet and no credits. The pure half (`indexKit`,
 * `chooseRecording`) is checked on a small synthetic kit; the provider through
 * the generation kit's own contract (submit → poll → downloadAll) with a fake
 * file reader; and replay must never become the ACTIVE provider. When this PC
 * holds the owner's real kit, it is indexed too (read only).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { chooseRecording, indexKit, type Recording } from "../src/plugins/replay/recorded";
import { REPLAY_IMAGE_MODEL, REPLAY_PROVIDER_ID, REPLAY_VIDEO_MODEL, armReplayProvider, useReplayFs, type ReplayFs } from "../src/plugins/replay/provider";
import { getGenerationProvider, getProviderTransport, listGenerationProviders, registerGenerationProvider, unregisterGenerationProvider } from "../src/plugins/gen-kit/registry";
import { quoteFor } from "../src/plugins/gen-kit/catalog";
import { runProviderBatch, type GenRequest } from "../src/plugins/gen-kit/provider";
import { setEngineMode, transportFor } from "../src/plugins/gen-kit/engine";
import { placeholderTransport } from "../src/plugins/gen-kit/placeholder";

const ROOT = "/kits/mini";
/** true when this PC has the file (the tests' node:fs types hold readFileSync only) */
const existsSync = (p: string): boolean => {
  try {
    readFileSync(p, "utf8");
    return true;
  } catch {
    return false;
  }
};

/** a small recorded kit: two frames and a clip of S1, a missing frame of S2, a picture S3 reuses, a 4K copy, a car */
const MEDIA = {
  schema: "media/1",
  media: [
    { media_id: "m-f2", item: "S1", part: "frame", take: 2, kind: "image", file: "frames/S1/S1_frame_t2.jpg", status: "on_disk", prompt: "A red apple on a wooden table.", model: "Some Image Model", aspect: "9:16", width: 768, height: 1376 },
    { media_id: "m-f1", item: "S1", part: "frame", take: 1, kind: "image", file: "frames/S1/S1_frame_t1.jpg", status: "on_disk", prompt: "A red apple on a wooden table.", model: "Some Image Model", aspect: "9:16", width: 768, height: 1376 },
    { media_id: "m-v1", item: "S1", part: "video", take: 1, kind: "video", file: "videos/S1/S1_video_t1.mp4", status: "on_disk", prompt: "The apple rolls slowly to the left.", aspect: "9:16", seconds: 4, width: 720, height: 1280 },
    { media_id: "m-gone", item: "S2", part: "frame", take: 1, kind: "image", file: null, status: "missing" },
    { media_id: "m-wide", item: "Wide", part: "image", take: 1, kind: "image", file: "frames/Wide/Wide_image_t1.jpg", status: "on_disk", aspect: "9:16" },
    { media_id: "m-4k", item: "S1", part: "4k", take: 1, kind: "image", file: "frames/4k/S1_4k_t1.jpg", status: "on_disk" },
    { media_id: "m-car", item: "S4", part: "frame", take: 1, kind: "image", file: "frames/S4/S4_frame_t1.jpg", status: "on_disk", prompt: "A blue car parked in the rain at night.", aspect: "9:16" },
  ],
};
/** plan_slots.json: S3 reuses the takes of the item Wide */
const SLOTS = [
  { id: "S1", section: "H1", words: "an apple", frame_prompt: "A red apple on a wooden table.", video_prompt: "The apple rolls slowly to the left." },
  { id: "S3", section: "H1", words: "a wide shot", existing: "Wide" },
];

const bytesOf = (path: string): Uint8Array => new TextEncoder().encode(`bytes of ${path}`);

/** a reader over the fixture kit: the JSON files and a few bytes per media file; it counts the media reads */
function fakeFs(root: string, o: { media?: unknown; slots?: unknown } = {}): ReplayFs & { reads: string[] } {
  const text = new Map<string, string>([
    [`${root}/media.json`, JSON.stringify(o.media ?? MEDIA)],
    [`${root}/plan/broll/plan_slots.json`, JSON.stringify(o.slots ?? SLOTS)],
    [`${root}/project.json`, JSON.stringify({ schema: "project/1", title: "Mini kit", category: "broll-only" })],
  ]);
  const reads: string[] = [];
  const files = new Set((MEDIA.media as { file: string | null }[]).filter((m) => m.file).map((m) => `${root}/${m.file}`));
  return {
    reads,
    readTextFile: async (p) => {
      const t = text.get(p);
      if (t === undefined) throw new Error(`no file ${p}`);
      return t;
    },
    readFile: async (p) => {
      if (!files.has(p)) throw new Error(`no file ${p}`);
      reads.push(p);
      return bytesOf(p);
    },
    exists: async (p) => text.has(p) || files.has(p),
  };
}

const settingsOf = (root: string, extra: Partial<{ creditsPerImage: number; creditsPerVideo: number }> = {}) => () => ({ sourcePath: root, creditsPerImage: 0, creditsPerVideo: 10, ...extra });

let disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers.splice(0).reverse()) d();
  setEngineMode("placeholder");
});

describe("FR-GEN-06: the recorded takes of a past ad", () => {
  it("FR-GEN-06: replay returns the recorded takes of an item and part, in order, cycling", () => {
    const recs = indexKit(MEDIA, SLOTS, ROOT);
    // a missing file and a 4K copy (not something a request makes) are left out
    expect(recs.map((r) => `${r.item}:${r.part}:t${r.take}`)).toEqual(["S1:frame:t1", "S1:frame:t2", "S1:video:t1", "Wide:image:t1", "S4:frame:t1"]);
    const f1 = recs.find((r) => r.mediaId === "m-f1")!;
    expect(f1).toMatchObject({ kind: "image", path: `${ROOT}/frames/S1/S1_frame_t1.jpg`, prompt: "A red apple on a wooden table.", model: "Some Image Model", aspect: "9:16", width: 768, height: 1376 });
    expect(recs.find((r) => r.mediaId === "m-v1")).toMatchObject({ kind: "video", seconds: 4 });

    const used = new Map<string, number>();
    const ask = (item: string, part: string, kind: "image" | "video" = "image") => chooseRecording(recs, { kind, prompt: "", item, part }, used)?.mediaId;
    expect([ask("S1", "frame"), ask("S1", "frame"), ask("S1", "frame")]).toEqual(["m-f1", "m-f2", "m-f1"]); // in take order, then round again
    expect(ask("S1", "video", "video")).toBe("m-v1");
    // plan_slots.json says S3 reuses the item Wide: its picture stands in for S3's start frame
    expect(ask("S3", "frame")).toBe("m-wide");
    // the n-th request for one key is the n-th recording: a fresh map starts again at take 1
    expect(chooseRecording(recs, { kind: "image", prompt: "", item: "S1", part: "frame" }, new Map())?.mediaId).toBe("m-f1");
    // never an image for a video request
    expect(chooseRecording(recs, { kind: "video", prompt: "", item: "S1", part: "frame" }, new Map())?.kind).toBe("video");
  });

  it("FR-GEN-06: replay matches a recorded prompt, else the closest recording of the same kind", () => {
    const recs = indexKit(MEDIA, SLOTS, ROOT);
    const used = new Map<string, number>();
    // the same words, other case and marks: the recorded takes of that prompt, in order
    const exact = (p: string) => chooseRecording(recs, { kind: "image", prompt: p }, used)?.mediaId;
    expect([exact("a red apple, on a WOODEN table!"), exact("a red apple, on a WOODEN table!")]).toEqual(["m-f1", "m-f2"]);
    // no item of that name and no such prompt: the recording that shares the most words
    expect(chooseRecording(recs, { kind: "image", prompt: "a blue truck in heavy rain", item: "Nope", part: "frame" }, new Map())?.mediaId).toBe("m-car");
    // the kind wins over the words: a video request gets a video
    expect(chooseRecording(recs, { kind: "video", prompt: "a blue car parked in the rain" }, new Map())?.mediaId).toBe("m-v1");
    // nothing of that kind at all: null
    const images: Recording[] = recs.filter((r) => r.kind === "image");
    expect(chooseRecording(images, { kind: "video", prompt: "anything" }, new Map())).toBeNull();
  });

  it("FR-GEN-06: the provider contract: submit, poll done, downloadAll gives the bytes with a provider reference", async () => {
    const root = "/kits/contract";
    const fs = fakeFs(root);
    disposers.push(useReplayFs(fs), armReplayProvider({ settings: settingsOf(root, { creditsPerImage: 1 }) }));
    const p = getGenerationProvider(REPLAY_PROVIDER_ID)!;
    expect(p.label).toBe("Replay (recorded takes)");
    expect(p.simulated).toBe(true);
    // the catalog: one image and one video model, priced from the settings, simulated
    const img = p.models.find((m) => m.id === REPLAY_IMAGE_MODEL)!;
    const vid = p.models.find((m) => m.id === REPLAY_VIDEO_MODEL)!;
    expect(img).toMatchObject({ kind: "image", capabilities: { maxBatch: 4 }, price: { unit: "credits", perItem: 1, note: "simulated: nothing is spent" } });
    expect(vid).toMatchObject({ kind: "video", capabilities: { durations: [4, 6, 8], frames: { first: true, last: true }, maxBatch: 4 }, price: { perItem: 10, note: "simulated: nothing is spent" } });
    expect(quoteFor(REPLAY_PROVIDER_ID, REPLAY_VIDEO_MODEL, { count: 2, seconds: 4 })).toMatchObject({ amount: 20, unit: "credits", simulated: true });

    const req: GenRequest = { kind: "image", modelId: REPLAY_IMAGE_MODEL, prompt: "", aspect: "9:16", refs: [], count: 2, extras: { replay: { item: "S1", part: "frame" } } };
    const signal = new AbortController().signal;
    const { jobId } = await p.submit(req, signal);
    expect(typeof jobId).toBe("string");
    expect(await p.poll(jobId, signal)).toEqual({ state: "done" });
    const batch = await p.downloadAll!(jobId, signal);
    expect(batch.expected).toBe(2);
    expect(batch.errors).toEqual([]);
    expect(batch.items.map((i) => i.provider)).toEqual([{ id: "replay", mediaId: "m-f1" }, { id: "replay", mediaId: "m-f2" }]);
    expect(batch.items[0].blob.type).toBe("image/jpeg");
    expect(new TextDecoder().decode(await batch.items[0].blob.arrayBuffer())).toBe(`bytes of ${root}/frames/S1/S1_frame_t1.jpg`);
    expect(fs.reads).toEqual([`${root}/frames/S1/S1_frame_t1.jpg`, `${root}/frames/S1/S1_frame_t2.jpg`]);

    // the kit's own loop drives it the same way: one submit, a done poll, the batch (the next request cycles on)
    const again = await runProviderBatch(p, { ...req, count: 1 });
    expect(again.items.map((i) => i.provider?.mediaId)).toEqual(["m-f1"]);
    // a video: the recorded clip, its length kept
    const clip = await runProviderBatch(p, { kind: "video", modelId: REPLAY_VIDEO_MODEL, prompt: "", aspect: "9:16", durationSec: 4, refs: [], count: 1, extras: { replay: { item: "S1", part: "video" } } });
    expect(clip.items[0]).toMatchObject({ provider: { id: "replay", mediaId: "m-v1" }, durationSec: 4 });
    expect(clip.items[0].blob.type).toBe("video/mp4");
  });

  it("replay never changes the active provider", async () => {
    const active = listGenerationProviders()[0];
    expect(active, "the test setup arms the existing provider").toBeDefined();
    const activeTransport = getProviderTransport(active.id)!;
    const root = "/kits/active";
    disposers.push(useReplayFs(fakeFs(root)));
    const disarm = armReplayProvider({ settings: settingsOf(root) });
    try {
      expect(getGenerationProvider(REPLAY_PROVIDER_ID)).toBeDefined();
      expect(listGenerationProviders()[0]).toBe(active);
      expect(listGenerationProviders().map((p) => p.id)).not.toContain(REPLAY_PROVIDER_ID);
      // the existing provider switched off and on again registers AFTER replay — it is still the active one
      unregisterGenerationProvider(active.id);
      expect(listGenerationProviders()[0]).toBeUndefined(); // replay never steps in
      registerGenerationProvider(active, { transport: activeTransport });
      expect(listGenerationProviders()[0]).toBe(active);
      // the engine: the active provider by default, replay only by name; the placeholder engine wins over both
      setEngineMode("flow");
      expect(transportFor()).toBe(activeTransport);
      expect(transportFor(REPLAY_PROVIDER_ID)).toBe(getProviderTransport(REPLAY_PROVIDER_ID));
      expect(transportFor(REPLAY_PROVIDER_ID)).not.toBe(activeTransport);
      setEngineMode("placeholder");
      expect(transportFor(REPLAY_PROVIDER_ID)).toBe(placeholderTransport);
    } finally {
      disarm();
    }
    expect(getGenerationProvider(REPLAY_PROVIDER_ID)).toBeUndefined();
    expect(listGenerationProviders()[0]).toBe(active);
  });

  const REAL = "D:/Studio/Projects/elwk41";
  it.skipIf(!existsSync(`${REAL}/media.json`))("indexes the owner's real kit when this PC has it (read only)", () => {
    const media = JSON.parse(readFileSync(`${REAL}/media.json`, "utf8")) as { media: unknown[] };
    const slotsFile = `${REAL}/plan/broll/plan_slots.json`;
    const slots = existsSync(slotsFile) ? (JSON.parse(readFileSync(slotsFile, "utf8")) as { id: string; existing?: string }[]) : [];
    const recs = indexKit(media, slots, REAL);
    const images = recs.filter((r) => r.kind === "image").length;
    const videos = recs.filter((r) => r.kind === "video").length;
    const items = new Set(recs.map((r) => r.item)).size;
    const byPart: Record<string, number> = {};
    for (const r of recs) byPart[r.part] = (byPart[r.part] ?? 0) + 1;
    console.info(`real kit: ${media.media.length} media records → ${recs.length} recordings (${images} images, ${videos} videos) over ${items} items; by part ${JSON.stringify(byPart)}`);
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((r) => r.path.startsWith("d:/Studio/Projects/elwk41/"))).toBe(true);
    // every slot that reuses another item's takes finds a recording through its alias
    const used = new Map<string, number>();
    for (const s of slots.filter((x) => x.existing)) expect(chooseRecording(recs, { kind: "image", prompt: "", item: s.id, part: "frame" }, used), s.id).not.toBeNull();
  });
});
