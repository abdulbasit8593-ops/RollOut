/**
 * Card thumbnails made once and kept (the media standard S3, rebuild step
 * M3): the ONE picture writer (`storePicture`) writes, primes, indexes and
 * invalidates on replace; the thumb index is one `listKeys` per session;
 * the `makeThumb` / `picture` jobs; the encoder's worker pool and its
 * main-thread fallback (THUMB_EDGE / THUMB_QUALITY / WebP → JPEG); the idle
 * back-fill (visible cards first, a second open declares nothing — a canvas
 * saved before thumbnails existed needs no migration).
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import { createMediaScheduler, PRIORITY, type JobResult, type MediaScheduler } from "../src/kernel/media/scheduler";
import { createUrlCache } from "../src/kernel/media/urlCache";
import { createEventHub } from "../src/kernel/events/hub";
import { thumbKeyOf } from "../src/kernel/media/pictureKeys";
import { THUMB_EDGE, THUMB_QUALITY, THUMB_TYPE } from "../src/media/tiers";
import { createThumbIndex, type ThumbIndex } from "../src/media/thumbs/thumbIndex";
import { createPictureWriter, pictureOwner, type PictureWriterDeps } from "../src/media/pictures";
import {
  createUrlBatcher,
  makeThumbHandler,
  makeThumbJob,
  makeThumbJobKey,
  pictureDependentKeys,
  pictureHandler,
  pictureJob,
  pictureJobKey,
  PICTURE_BATCH_MAX,
  type PictureJobDeps,
} from "../src/media/jobs/pictureJobs";
import {
  createThumbEncoder,
  drawHalving,
  encodeOnMainThread,
  MediaJobError,
  THUMB_ENCODE,
  THUMB_FALLBACK_TYPE,
  type CanvasLike,
  type MainThreadEnv,
  type ThumbCancel,
  type ThumbReply,
  type ThumbRequest,
  type WorkerLike,
} from "../src/media/thumbs/encodeThumb";
import { BACKFILL_OWNER, backfillSources, createThumbBackfill, type BackfillDeps } from "../src/media/jobs/backfill";
import { IdbStorage } from "../src/storage/storage";

const flushMicro = async (n = 8) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

/** a scheduler with manual frames and idle slices */
function testScheduler(busy = () => false) {
  const rafs: (() => void)[] = [];
  const idles: (() => void)[] = [];
  const s = createMediaScheduler({ raf: (cb) => void rafs.push(cb), idle: (cb) => void idles.push(cb), isBusy: busy });
  const frame = () => {
    for (const cb of rafs.splice(0)) cb();
  };
  const idle = () => {
    for (const cb of idles.splice(0)) cb();
  };
  return { s, rafs, idles, frame, idle };
}

/** an in-memory blob store */
function memStore(initial: Record<string, Blob> = {}) {
  const map = new Map<string, Blob>(Object.entries(initial));
  const reads: string[] = [];
  return {
    map,
    reads,
    write: vi.fn(async (k: string, b: Blob) => void map.set(k, b)),
    read: async (k: string) => {
      reads.push(k);
      return map.get(k) ?? null;
    },
    listKeys: vi.fn(async (prefix: string) => [...map.keys()].filter((k) => k.startsWith(prefix))),
  };
}

function loadedIndex(keys: string[] = []): ThumbIndex {
  const ix = createThumbIndex(() => async () => keys);
  return ix;
}

describe("the thumb index: one listKeys per session", () => {
  it("loads once with ONE listKeys('thumb:'), answers has() from memory, and keeps session writes", async () => {
    const list = vi.fn(async (prefix: string) => (prefix === "thumb:" ? ["thumb:a", "thumb:b"] : []));
    const ix = createThumbIndex(() => list);
    expect(ix.loaded).toBe(false);
    await Promise.all([ix.ready(), ix.ready(), ix.ready()]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith("thumb:");
    expect(ix.loaded && ix.authoritative).toBe(true);
    expect(ix.has("thumb:a")).toBe(true);
    expect(ix.has("thumb:c")).toBe(false);
    ix.add("thumb:c");
    ix.delete("thumb:a");
    expect([ix.has("thumb:a"), ix.has("thumb:c"), ix.size()]).toEqual([false, true, 2]);
    await ix.ready();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("a key deleted while the listing is in flight stays deleted; one added stays added", async () => {
    let release!: (keys: string[]) => void;
    const ix = createThumbIndex(() => () => new Promise<string[]>((r) => (release = r)));
    const p = ix.ready();
    ix.delete("thumb:old");
    ix.add("thumb:new");
    release(["thumb:old", "thumb:kept"]);
    await p;
    expect([ix.has("thumb:old"), ix.has("thumb:new"), ix.has("thumb:kept")]).toEqual([false, true, true]);
  });

  it("an adapter without listKeys (or a failed listing) makes the index NOT authoritative", async () => {
    const none = createThumbIndex(() => null);
    await none.ready();
    expect([none.loaded, none.authoritative]).toEqual([true, false]);
    const failing = createThumbIndex(() => async () => {
      throw new Error("blocked");
    });
    await failing.ready();
    expect([failing.loaded, failing.authoritative]).toEqual([true, false]);
  });

  it("the IndexedDB adapter lists thumb: keys only, and reads no value", async () => {
    const st = new IdbStorage();
    await st.setPoster("poster:x", new Blob(["p"]));
    await st.setPoster("thumb:poster:x", new Blob(["t"]));
    const ix = createThumbIndex(() => (p) => st.listKeys(p));
    await ix.ready();
    expect(ix.has("thumb:poster:x")).toBe(true);
    expect(ix.has("poster:x")).toBe(false);
    expect(ix.size()).toBe(1);
    await st.close();
  });
});

describe("job keys", () => {
  it("wrap the source key, closed by ')' so one source never prefixes another's result", () => {
    expect(pictureJobKey("poster:a", "thumb")).toBe("picture.thumb(poster:a)");
    expect(makeThumbJobKey("poster:a")).toBe("makeThumb(poster:a)");
    expect(makeThumbJobKey("poster:ab").startsWith(makeThumbJobKey("poster:a"))).toBe(false);
    expect(pictureDependentKeys("k")).toEqual(["picture.thumb(k)", "picture.poster(k)", "makeThumb(k)", "graded(k)"]); // M4: the graded results of the old bytes go too
    expect(makeThumbJob("k")).toEqual({ kind: "makeThumb", key: "makeThumb(k)", params: { sourceKey: "k" } });
    expect(pictureJob("k", "poster")).toEqual({ kind: "picture", key: "picture.poster(k)", params: { sourceKey: "k", tier: "poster" } });
  });
});

function writerRig(opts: { thumbs?: string[]; stored?: Record<string, Blob> } = {}) {
  const store = memStore(opts.stored);
  const primes: [string, Blob, boolean][] = [];
  const index = loadedIndex(opts.thumbs ?? []);
  const t = testScheduler();
  const declare = vi.spyOn(t.s, "declare");
  const invalidate = vi.spyOn(t.s, "invalidate");
  const release = vi.spyOn(t.s, "release");
  const deps: PictureWriterDeps = { write: store.write, prime: (k, b, r) => void primes.push([k, b, r]), index, scheduler: t.s };
  const writer = createPictureWriter(() => deps);
  return { store, primes, index, t, declare, invalidate, release, writer };
}

describe("storePicture: the one picture writer", () => {
  it("writes the bytes, primes the source, writes the thumb under thumb:<sourceKey>, primes and indexes it", async () => {
    const r = writerRig();
    const bytes = new Blob(["poster"], { type: "image/jpeg" });
    const thumb = new Blob(["thumb"], { type: THUMB_TYPE });
    await r.writer.storePicture({ sourceKey: "poster:a", bytes, thumb });
    expect(r.store.map.get("poster:a")).toBe(bytes);
    expect(r.store.map.get("thumb:poster:a")).toBe(thumb);
    expect(r.primes).toEqual([
      ["poster:a", bytes, false],
      ["thumb:poster:a", thumb, true],
    ]);
    expect(r.index.has("thumb:poster:a")).toBe(true);
    expect(r.declare).not.toHaveBeenCalled(); // the caller's thumb: no job
  });

  it("alreadyStored writes nothing but still primes; without a thumb it declares makeThumb at NEAR, and lets go once the thumb lands", async () => {
    const r = writerRig();
    const bytes = new Blob(["img"]);
    await r.writer.storePicture({ sourceKey: "gen:img", bytes, alreadyStored: true });
    expect(r.store.write).not.toHaveBeenCalled();
    expect(r.primes).toEqual([["gen:img", bytes, false]]);
    expect(r.declare).toHaveBeenCalledWith(pictureOwner("gen:img"), [makeThumbJob("gen:img")], PRIORITY.near);
    expect(r.t.s.stats().parked).toBe(1); // no handler in this rig: the job waits
    // a handler lands, the job runs, the frame flushes: the writer's owner lets go
    r.t.s.register({ kind: "makeThumb", lane: "encode", holdWhileBusy: true, run: async () => "thumb:gen:img" });
    await flushMicro();
    r.t.frame();
    expect(r.release).toHaveBeenCalledWith(pictureOwner("gen:img"));
    expect(r.t.s.peek(makeThumbJobKey("gen:img"))).toEqual({ ok: true, value: "thumb:gen:img" });
  });

  it("a picture whose thumbnail the index already has declares nothing", async () => {
    const r = writerRig({ thumbs: ["thumb:poster:known"] });
    await r.writer.storePicture({ sourceKey: "poster:known", bytes: new Blob(["p"]), alreadyStored: true });
    expect(r.declare).not.toHaveBeenCalled();
  });

  it("replace: re-primes with replace, drops the old thumb from the index, invalidates every dependent result and makes the thumb again", async () => {
    const r = writerRig({ thumbs: ["thumb:libposter:1"] });
    let made = 0;
    let reads = 0;
    r.t.s.register({ kind: "makeThumb", lane: "encode", holdWhileBusy: true, run: async () => `made-${++made}` });
    r.t.s.register({ kind: "picture", lane: "io", holdWhileBusy: false, run: async () => `url-${++reads}` });
    // a card showed the old thumb
    r.t.s.declare("card", [pictureJob("libposter:1", "thumb")], PRIORITY.visible);
    await flushMicro();
    r.t.frame();
    expect(r.t.s.peek(pictureJobKey("libposter:1", "thumb"))).toEqual({ ok: true, value: "url-1" });
    const fresh = new Blob(["new poster"]);
    await r.writer.storePicture({ sourceKey: "libposter:1", bytes: fresh, replace: true });
    expect(r.primes).toEqual([["libposter:1", fresh, true]]);
    expect(r.index.has("thumb:libposter:1")).toBe(false);
    for (const k of pictureDependentKeys("libposter:1")) expect(r.invalidate).toHaveBeenCalledWith(k);
    expect(r.declare).toHaveBeenCalledWith(pictureOwner("libposter:1"), [makeThumbJob("libposter:1")], PRIORITY.near);
    await flushMicro();
    r.t.frame();
    expect(made).toBe(1); // the thumb was made again from the new bytes
    expect(r.t.s.peek(pictureJobKey("libposter:1", "thumb"))).toEqual({ ok: true, value: "url-2" }); // the card's result was recomputed, not the stale one kept
  });

  it("replace WITH a thumb stores it and invalidates the results read before it landed", async () => {
    const r = writerRig({ thumbs: ["thumb:p"] });
    const thumb = new Blob(["t2"]);
    await r.writer.storePicture({ sourceKey: "p", bytes: new Blob(["p2"]), thumb, replace: true });
    expect(r.index.has("thumb:p")).toBe(true);
    expect(r.store.map.get("thumb:p")).toBe(thumb);
    expect(r.invalidate).toHaveBeenCalledWith(pictureJobKey("p", "thumb"));
    expect(r.declare).not.toHaveBeenCalled();
  });
});

function jobRig(opts: { thumbs?: string[]; stored?: Record<string, Blob>; authoritative?: boolean; encode?: PictureJobDeps["encode"] } = {}) {
  const store = memStore(opts.stored);
  const index = opts.authoritative === false ? createThumbIndex(() => null) : loadedIndex(opts.thumbs ?? []);
  const hub = createEventHub();
  const urls = createUrlCache({ readBlob: store.read, readMany: async (keys) => Promise.all(keys.map(store.read)) }, { hub });
  const getMany = vi.spyOn(urls, "getMany");
  const encode = vi.fn(opts.encode ?? (async (b: Blob) => new Blob([`thumb of ${await b.text()}`], { type: THUMB_TYPE })));
  const writer = createPictureWriter(() => ({ write: store.write, prime: (k, b, r) => void urls.prime(k, b, r), index, scheduler: t.s }));
  const deps: PictureJobDeps = { index, urls, read: store.read, encode, storeThumb: writer.storeThumb };
  const t = testScheduler();
  t.s.register(pictureHandler(deps));
  t.s.register(makeThumbHandler(deps));
  return { store, index, urls, getMany, encode, deps, t };
}

async function settleJobs(t: ReturnType<typeof testScheduler>, rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await flushMicro(12);
    t.idle();
    t.frame();
  }
}

describe("makeThumb: made once and kept", () => {
  it("reads the source, encodes it, stores + primes + indexes the thumb", async () => {
    const r = jobRig({ stored: { "poster:v": new Blob(["V"]) } });
    r.t.s.declare("backfill", [makeThumbJob("poster:v")], PRIORITY.background);
    await settleJobs(r.t);
    expect(r.t.s.peek(makeThumbJobKey("poster:v"))).toEqual({ ok: true, value: "thumb:poster:v" });
    expect(await r.store.map.get("thumb:poster:v")!.text()).toBe("thumb of V");
    expect(r.index.has("thumb:poster:v")).toBe(true);
    expect(r.urls.has("thumb:poster:v")).toBe(true);
    expect(r.encode).toHaveBeenCalledTimes(1);
  });

  it("never encodes a thumb the index already has; a missing source fails MISSING, an undecodable one UNDECODABLE — kept, not retried", async () => {
    const r = jobRig({ thumbs: ["thumb:have"], stored: { bad: new Blob(["x"]) }, encode: async () => Promise.reject(new MediaJobError("UNDECODABLE", "garbage")) });
    r.t.s.declare("o", [makeThumbJob("have"), makeThumbJob("gone"), makeThumbJob("bad")], PRIORITY.near);
    await settleJobs(r.t);
    expect(r.t.s.peek(makeThumbJobKey("have"))).toEqual({ ok: true, value: "thumb:have" });
    expect((r.t.s.peek(makeThumbJobKey("gone")) as JobResult<string>).ok).toBe(false);
    expect(r.t.s.peek<string>(makeThumbJobKey("gone"))).toMatchObject({ code: "MISSING" });
    expect(r.t.s.peek<string>(makeThumbJobKey("bad"))).toMatchObject({ code: "UNDECODABLE" });
    r.t.s.declare("o2", [makeThumbJob("bad")], PRIORITY.near);
    await settleJobs(r.t);
    expect(r.encode).toHaveBeenCalledTimes(1);
  });

  it("with an index that is not authoritative it asks the store before encoding", async () => {
    const r = jobRig({ authoritative: false, stored: { src: new Blob(["S"]), "thumb:src": new Blob(["already"]) } });
    r.t.s.declare("o", [makeThumbJob("src")], PRIORITY.near);
    await settleJobs(r.t);
    expect(r.encode).not.toHaveBeenCalled();
    expect(r.index.has("thumb:src")).toBe(true);
  });

  it("is held while busy (encode lane) — a gesture never starts one", async () => {
    let busy = true;
    const store = memStore({ s: new Blob(["S"]) });
    const index = loadedIndex();
    const t = testScheduler(() => busy);
    const encode = vi.fn(async () => new Blob(["t"]));
    t.s.register(makeThumbHandler({ index, urls: createUrlCache({ readBlob: store.read }, { hub: createEventHub() }), read: store.read, encode, storeThumb: async (k) => thumbKeyOf(k) }));
    t.s.declare("o", [makeThumbJob("s")], PRIORITY.near);
    await settleJobs(t);
    expect(encode).not.toHaveBeenCalled();
    busy = false;
    t.s.wake();
    await settleJobs(t);
    expect(encode).toHaveBeenCalledTimes(1);
  });
});

describe("picture: the tier's URL", () => {
  it("thumb tier: the thumbs of one pump are read as ONE getMany; the poster tier is the 1280 picture itself", async () => {
    const stored: Record<string, Blob> = {};
    const thumbs: string[] = [];
    for (let i = 0; i < 5; i++) {
      stored[`thumb:p${i}`] = new Blob([`t${i}`]);
      thumbs.push(`thumb:p${i}`);
    }
    stored["p9"] = new Blob(["poster"]);
    const r = jobRig({ stored, thumbs });
    await r.index.ready();
    r.t.s.declare(
      "cards",
      [0, 1, 2, 3, 4].map((i) => pictureJob(`p${i}`, "thumb")),
      PRIORITY.visible,
    );
    await settleJobs(r.t);
    expect(r.getMany).toHaveBeenCalledTimes(1);
    expect(r.getMany.mock.calls[0][0]).toEqual(["thumb:p0", "thumb:p1", "thumb:p2", "thumb:p3", "thumb:p4"]);
    for (let i = 0; i < 5; i++) expect(r.t.s.peek<string>(pictureJobKey(`p${i}`, "thumb"))).toMatchObject({ ok: true });
    r.t.s.declare("inspector", [pictureJob("p9", "poster")], PRIORITY.interactive);
    await settleJobs(r.t);
    expect(r.t.s.peek<string>(pictureJobKey("p9", "poster"))).toEqual({ ok: true, value: r.urls.peek("p9") });
    expect(r.encode).not.toHaveBeenCalled();
  });

  it("a missing thumb is made first (ctx.need), then its URL is answered", async () => {
    const r = jobRig({ stored: { src: new Blob(["S"]) } });
    r.t.s.declare("card", [pictureJob("src", "thumb")], PRIORITY.visible);
    await settleJobs(r.t);
    expect(r.encode).toHaveBeenCalledTimes(1);
    const res = r.t.s.peek<string>(pictureJobKey("src", "thumb"));
    expect(res).toEqual({ ok: true, value: r.urls.peek("thumb:src") });
    expect(res && res.ok && res.value).toBeTruthy();
  });

  it("a thumb that cannot be made fails the picture with the maker's code (the card shows its colour)", async () => {
    const r = jobRig();
    r.t.s.declare("card", [pictureJob("nothing", "thumb")], PRIORITY.visible);
    await settleJobs(r.t);
    expect(r.t.s.peek(pictureJobKey("nothing", "thumb"))).toMatchObject({ ok: false, code: "MISSING" });
  });

  it("the batcher splits a burst into reads of at most PICTURE_BATCH_MAX keys", async () => {
    const getMany = vi.fn(async (keys: readonly string[]) => keys.map((k) => `url:${k}`));
    const b = createUrlBatcher(getMany);
    const all = await Promise.all(Array.from({ length: 70 }, (_, i) => b.get(`k${i}`)));
    expect(getMany.mock.calls.map((c) => c[0].length)).toEqual([PICTURE_BATCH_MAX, PICTURE_BATCH_MAX, 70 - 2 * PICTURE_BATCH_MAX]);
    expect(all[69]).toBe("url:k69");
  });
});

/** a fake 2d canvas that records its draws and encodes as `encodes` says */
function fakeCanvasEnv(encodes: (type: string) => string | null, size: [number, number]) {
  const canvases: { w: number; h: number; draws: number[][] }[] = [];
  const toBlobCalls: [string | undefined, number | undefined][] = [];
  const env: MainThreadEnv = {
    decode: async () => ({ source: "bitmap", width: size[0], height: size[1] }),
    canvas(w, h) {
      const rec = { w, h, draws: [] as number[][] };
      canvases.push(rec);
      const c: CanvasLike = {
        width: w,
        height: h,
        getContext: () => ({ imageSmoothingEnabled: false, imageSmoothingQuality: "low", drawImage: (_s, _x, _y, dw, dh) => void rec.draws.push([dw, dh]) }),
        toBlob(cb, type, quality) {
          toBlobCalls.push([type, quality]);
          const t = type ? encodes(type) : null;
          cb(t === null ? null : new Blob(["x"], { type: t }));
        },
      };
      return c;
    },
  };
  return { env, canvases, toBlobCalls };
}

describe("encodeThumb: the main-thread fallback", () => {
  it("draws the halving chain down to THUMB_EDGE and encodes WebP at THUMB_QUALITY", async () => {
    const f = fakeCanvasEnv((t) => t, [1280, 720]);
    const out = await encodeOnMainThread(new Blob(["p"]), undefined, f.env);
    expect(out.type).toBe(THUMB_TYPE);
    expect(f.canvases.map((c) => [c.w, c.h])).toEqual([
      [640, 360], // one halving step (640 / 2 < 480)
      [480, 270], // the thumbnail: long edge THUMB_EDGE
    ]);
    expect(f.toBlobCalls).toEqual([[THUMB_TYPE, THUMB_QUALITY]]);
    expect(THUMB_EDGE).toBe(480);
  });

  it("re-encodes as JPEG when the encoder answers with anything but WebP; never upscales a small picture", async () => {
    const f = fakeCanvasEnv((t) => (t === "image/webp" ? "image/png" : t), [300, 200]);
    const out = await encodeOnMainThread(new Blob(["p"]), undefined, f.env);
    expect(out.type).toBe(THUMB_FALLBACK_TYPE);
    expect(f.toBlobCalls).toEqual([
      [THUMB_TYPE, THUMB_QUALITY],
      [THUMB_FALLBACK_TYPE, THUMB_QUALITY],
    ]);
    expect(f.canvases.map((c) => [c.w, c.h])).toEqual([[300, 200]]);
  });

  it("honours the AbortSignal before the encode; an undecodable picture is UNDECODABLE", async () => {
    const f = fakeCanvasEnv((t) => t, [1280, 720]);
    const ac = new AbortController();
    ac.abort();
    await expect(encodeOnMainThread(new Blob(["p"]), ac.signal, f.env)).rejects.toMatchObject({ code: "CANCELLED" });
    expect(f.toBlobCalls).toEqual([]);
    const bad: MainThreadEnv = { ...f.env, decode: async () => Promise.reject(new Error("not an image")) };
    await expect(encodeOnMainThread(new Blob(["p"]), undefined, bad)).rejects.toMatchObject({ code: "UNDECODABLE" });
  });

  it("drawHalving keeps halving while half the size still covers the target", () => {
    const f = fakeCanvasEnv((t) => t, [4000, 3000]);
    drawHalving(f.env, "src", 4000, 3000, 480, 360);
    expect(f.canvases.map((c) => [c.w, c.h])).toEqual([
      [2000, 1500],
      [1000, 750],
      [500, 375],
      [480, 360],
    ]);
  });
});

/** a fake worker: replies when told to */
function fakeWorker() {
  const posted: (ThumbRequest | ThumbCancel)[] = [];
  const onMessage: ((e: { data: ThumbReply }) => void)[] = [];
  const onError: ((e: unknown) => void)[] = [];
  let terminated = false;
  const w: WorkerLike = {
    postMessage: (m) => void posted.push(m),
    addEventListener: ((type: string, cb: never) => {
      if (type === "message") onMessage.push(cb);
      else onError.push(cb);
    }) as WorkerLike["addEventListener"],
    terminate: () => void (terminated = true),
  };
  return {
    w,
    posted,
    reply: (r: ThumbReply) => onMessage.forEach((cb) => cb({ data: r })),
    crash: () => onError.forEach((cb) => cb(new Error("load failed"))),
    get terminated() {
      return terminated;
    },
  };
}

function encoderRig(spawnOk = true) {
  const workers: ReturnType<typeof fakeWorker>[] = [];
  const main = vi.fn(async () => new Blob(["main"], { type: THUMB_TYPE }));
  const timers: (() => void)[] = [];
  const enc = createThumbEncoder({
    spawn: () => {
      if (!spawnOk) return null;
      const f = fakeWorker();
      workers.push(f);
      return f.w;
    },
    mainThread: main,
    poolSize: 2,
    idleMs: 1000,
    setTimeout: (cb) => (timers.push(cb), timers.length),
    clearTimeout: () => undefined,
  });
  return { enc, workers, main, timers };
}

describe("encodeThumb: the worker pool", () => {
  it("sends the picture with THUMB_EDGE / QUALITY / TYPE to a worker, one job per worker, at most two workers", async () => {
    const r = encoderRig();
    const blob = new Blob(["p"]);
    const a = r.enc.encode(blob);
    const b = r.enc.encode(blob);
    const c = r.enc.encode(blob);
    expect(r.workers.length).toBe(2);
    const req = r.workers[0].posted[0] as ThumbRequest;
    expect(req).toMatchObject({ edge: THUMB_ENCODE.edge, quality: THUMB_ENCODE.quality, type: THUMB_ENCODE.type });
    expect(req.blob).toBe(blob);
    const ids = r.workers.flatMap((w) => w.posted.map((m) => (m as ThumbRequest).id));
    expect(ids.length).toBe(3);
    for (const w of r.workers) for (const m of w.posted) w.reply({ id: (m as ThumbRequest).id, ok: true, blob: new Blob([`t${(m as ThumbRequest).id}`]) });
    const out = await Promise.all([a, b, c]);
    expect(out.every((o) => o instanceof Blob)).toBe(true);
    expect(r.main).not.toHaveBeenCalled();
    expect(r.enc.stats()).toMatchObject({ workers: 2, broken: false, viaWorker: 3, viaMainThread: 0 });
  });

  it("an abort posts a cancel and rejects CANCELLED; a worker error code rejects with that code", async () => {
    const r = encoderRig();
    const ac = new AbortController();
    const p = r.enc.encode(new Blob(["p"]), ac.signal);
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: "CANCELLED" });
    expect(r.workers[0].posted.some((m) => "cancel" in m)).toBe(true);
    const q = r.enc.encode(new Blob(["q"]));
    const id = (r.workers[0].posted.at(-1) as ThumbRequest).id;
    r.workers[0].reply({ id, ok: false, code: "UNDECODABLE", message: "bad bytes" });
    await expect(q).rejects.toMatchObject({ code: "UNDECODABLE" });
  });

  it("a worker without OffscreenCanvas (UNSUPPORTED) or a worker that fails to load hands the job — and every later one — to the main thread", async () => {
    const r = encoderRig();
    const p = r.enc.encode(new Blob(["p"]));
    const id = (r.workers[0].posted[0] as ThumbRequest).id;
    r.workers[0].reply({ id, ok: false, code: "UNSUPPORTED", message: "no OffscreenCanvas" });
    expect(await (await p).text()).toBe("main");
    await r.enc.encode(new Blob(["later"]));
    expect(r.main).toHaveBeenCalledTimes(2);
    expect(r.enc.stats()).toMatchObject({ broken: true, workers: 0 });

    const r2 = encoderRig();
    const p2 = r2.enc.encode(new Blob(["p"]));
    r2.workers[0].crash();
    expect(await (await p2).text()).toBe("main");
    expect(r2.workers[0].terminated).toBe(true);
  });

  it("no Worker here (Node, an old WebView): the main thread encodes", async () => {
    const r = encoderRig(false);
    await r.enc.encode(new Blob(["p"]));
    expect(r.main).toHaveBeenCalledTimes(1);
    expect(r.enc.stats()).toMatchObject({ broken: true, viaMainThread: 1 });
  });

  it("a quiet pool lets its workers go", async () => {
    const r = encoderRig();
    const p = r.enc.encode(new Blob(["p"]));
    r.workers[0].reply({ id: (r.workers[0].posted[0] as ThumbRequest).id, ok: true, blob: new Blob(["t"]) });
    await p;
    expect(r.timers.length).toBe(1);
    r.timers[0]();
    expect(r.workers[0].terminated).toBe(true);
    expect(r.enc.stats().workers).toBe(0);
  });
});

function node(id: string, x: number, y: number, data: Record<string, unknown>, type = "asset"): Node {
  return { id, type, position: { x, y }, width: 100, height: 100, data };
}

const pictureFromKind = (n: Node) => {
  const k = (n.data as { kind?: string }).kind;
  return k === "image" ? "self" : k === "video" ? "poster" : null;
};

describe("the back-fill", () => {
  const view = { x: 0, y: 0, zoom: 1 };
  const screen = { w: 500, h: 500 };

  it("orders missing thumbnails: cards in the view first (top to bottom), then the rest nearest-first; one entry per shared source", () => {
    const nodes = [
      node("far", 3000, 0, { kind: "video", posterKey: "p:far" }),
      node("near", 700, 0, { kind: "video", posterKey: "p:near" }),
      node("in2", 10, 300, { kind: "image", blobKey: "b:in2" }),
      node("in1", 200, 10, { kind: "video", posterKey: "p:in1" }),
      node("twin", 3500, 0, { kind: "video", posterKey: "p:in1" }), // shares in1's poster
      node("done", 20, 20, { kind: "video", posterKey: "p:done" }),
      node("sound", 30, 30, { kind: "audio", blobKey: "a:1" }),
      node("noPoster", 40, 40, { kind: "video" }),
    ];
    const has = (k: string) => k === "thumb:p:done";
    expect(backfillSources(nodes, has, pictureFromKind, view, screen)).toEqual(["p:in1", "b:in2", "p:near", "p:far"]);
  });

  function backfillRig(thumbs: string[] = []) {
    const index = loadedIndex(thumbs);
    const idles: (() => void)[] = [];
    const listeners = new Map<string, (() => void)[]>();
    const t = testScheduler();
    const declare = vi.spyOn(t.s, "declare");
    let nodes: Node[] = [node("a", 0, 0, { kind: "video", posterKey: "p:a" }), node("b", 900, 0, { kind: "image", blobKey: "b:b" }), node("c", 50, 50, { kind: "video", posterKey: "p:c" })];
    const deps: BackfillDeps = {
      idle: (cb) => void idles.push(cb),
      on: (ev, cb) => {
        listeners.set(ev, [...(listeners.get(ev) ?? []), cb]);
        return () => listeners.set(ev, (listeners.get(ev) ?? []).filter((x) => x !== cb));
      },
      nodes: () => nodes,
      view: () => view,
      screen: () => screen,
      pictureFrom: pictureFromKind,
      index,
      scheduler: t.s as MediaScheduler,
    };
    const bf = createThumbBackfill(deps);
    const emit = (ev: string) => (listeners.get(ev) ?? []).forEach((cb) => cb());
    const runIdle = async () => {
      for (const cb of idles.splice(0)) cb();
      await flushMicro(12);
    };
    return { bf, index, idles, emit, runIdle, t, declare, setNodes: (n: Node[]) => (nodes = n), listeners };
  }

  it("on canvas.opened, after the first idle callback, declares makeThumb at BACKGROUND under 'backfill' for exactly the missing thumbnails", async () => {
    const r = backfillRig(["thumb:p:c"]);
    r.emit("canvas.opened");
    r.emit("canvas.opened"); // coalesced: one idle scan
    expect(r.declare).not.toHaveBeenCalled();
    expect(r.idles.length).toBe(1);
    await r.runIdle();
    expect(r.declare).toHaveBeenCalledTimes(1);
    expect(r.declare).toHaveBeenCalledWith(BACKFILL_OWNER, [makeThumbJob("p:a"), makeThumbJob("b:b")], PRIORITY.background);
  });

  it("a canvas saved before thumbnails existed needs no migration: the back-fill makes them, and a second open declares none", async () => {
    const r = backfillRig();
    r.t.s.register({ kind: "makeThumb", lane: "encode", holdWhileBusy: true, run: async (p) => (r.index.add(thumbKeyOf((p as { sourceKey: string }).sourceKey)), "ok") });
    r.emit("canvas.opened");
    await r.runIdle();
    expect(r.declare.mock.calls[0][1]).toHaveLength(3);
    for (let i = 0; i < 4; i++) {
      r.t.idle();
      await flushMicro(12);
      r.t.frame();
    }
    expect(r.t.s.stats()).toMatchObject({ done: 3, queued: { encode: 0 } });
    r.emit("canvas.opened");
    await r.runIdle();
    expect(r.declare.mock.calls[1][1]).toEqual([]);
  });

  it("re-scans when the ready media changes (an ingest or a generation settled); dispose lets go of every listener and the owner", async () => {
    const r = backfillRig(["thumb:p:a", "thumb:b:b", "thumb:p:c"]);
    r.setNodes([node("n", 0, 0, { kind: "video", posterKey: "p:new" })]);
    r.emit("studio.poolChanged");
    await r.runIdle();
    expect(r.declare).toHaveBeenLastCalledWith(BACKFILL_OWNER, [makeThumbJob("p:new")], PRIORITY.background);
    const release = vi.spyOn(r.t.s, "release");
    r.bf.dispose();
    expect(release).toHaveBeenCalledWith(BACKFILL_OWNER);
    expect([...r.listeners.values()].every((l) => l.length === 0)).toBe(true);
    r.emit("canvas.opened");
    expect(r.idles.length).toBe(0);
  });
});

describe("end to end over IndexedDB: a write without a thumb, the scheduler makes it", () => {
  afterEach(() => vi.restoreAllMocks());

  it("storePicture → makeThumb (near) → thumb:<key> in the blob store, primed and indexed", async () => {
    const st = new IdbStorage();
    const index = createThumbIndex(() => (p) => st.listKeys(p));
    const hub = createEventHub();
    const urls = createUrlCache({ readBlob: (k) => st.getPoster(k), readMany: (k) => st.getMany(k) }, { hub });
    const t = testScheduler();
    const writer = createPictureWriter(() => ({ write: (k, b) => st.setPoster(k, b), prime: (k, b, r) => void urls.prime(k, b, r), index, scheduler: t.s }));
    const deps: PictureJobDeps = { index, urls, read: (k) => st.getPoster(k), encode: async () => new Blob(["small"], { type: THUMB_TYPE }), storeThumb: writer.storeThumb };
    t.s.register(makeThumbHandler(deps));
    await writer.storePicture({ sourceKey: "shot:e2e", bytes: new Blob(["big picture"], { type: "image/png" }) });
    for (let i = 0; i < 20 && !index.has("thumb:shot:e2e"); i++) {
      await new Promise((r) => setTimeout(r, 5));
      t.frame();
    }
    expect(index.has("thumb:shot:e2e")).toBe(true);
    expect(await (await st.getPoster("thumb:shot:e2e"))!.text()).toBe("small");
    expect(await (await st.getPoster("shot:e2e"))!.text()).toBe("big picture");
    expect(urls.has("shot:e2e") && urls.has("thumb:shot:e2e")).toBe(true);
    await st.close();
  });
});

describe("the app wiring: armMediaJobs", () => {
  it("registers the picture and makeThumb handlers once (a declared job stops parking) and its disposer lets go", async () => {
    await import("../src/canvas/nodeManifests");
    const { armMediaJobs, mediaScheduler, appBackfillDeps } = await import("../src/media/mediaWiring");
    mediaScheduler.declare("t-arm", [pictureJob("m3:none", "poster")], PRIORITY.interactive);
    expect(mediaScheduler.stats().parked).toBeGreaterThanOrEqual(1);
    const off = armMediaJobs();
    expect(armMediaJobs()).toBe(off);
    expect(mediaScheduler.stats().parked).toBe(0);
    for (let i = 0; i < 20 && !mediaScheduler.peek(pictureJobKey("m3:none", "poster")); i++) await new Promise((r) => setTimeout(r, 10));
    expect(mediaScheduler.peek(pictureJobKey("m3:none", "poster"))).toEqual({ ok: true, value: null }); // nothing stored under that key
    mediaScheduler.release("t-arm");
    off();
    mediaScheduler.declare("t-arm2", [makeThumbJob("m3:after")], PRIORITY.near);
    expect(mediaScheduler.stats().parked).toBe(1);
    mediaScheduler.release("t-arm2");
    // the back-fill's picture source: an image card is its own bytes, a video its poster, sound none
    const n = (type: string, data: Record<string, unknown>) => ({ id: "x", type, position: { x: 0, y: 0 }, data }) as Node;
    expect(appBackfillDeps.pictureFrom(n("asset", { kind: "image" }))).toBe("self");
    expect(appBackfillDeps.pictureFrom(n("asset", { kind: "video" }))).toBe("poster");
    expect(appBackfillDeps.pictureFrom(n("asset", { kind: "audio" }))).toBe(null);
    expect(appBackfillDeps.pictureFrom(n("text", { text: "hi" }))).toBe(null);
  });
});
