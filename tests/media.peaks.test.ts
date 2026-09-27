/**
 * Waveform peaks persisted and off the mount path (the media standard S6,
 * rebuild step M6): the `peaks` job's order (session memory / persisted
 * record → the Python worker → bytes in hand → an allowed in-page decode →
 * DEFERRED) over a real scheduler with fake deps; a persisted record is read
 * with no worker call; a card's need never reaches the in-page decode; a
 * waveform made for one need refreshes the deferred answers of the others;
 * the record format; the worker answer; and the source contract (the in-page
 * decode is private to the job, nothing calls the old getPeaks).
 */
import { describe, expect, it } from "vitest";
import { createMediaScheduler, PRIORITY, type MediaScheduler } from "../src/kernel/media/scheduler";
import { peaksKeyOf } from "../src/kernel/media/pictureKeys";
import type { MediaHandle } from "../src/kernel/protocol/media";
import {
  PEAKS_RECORD_TYPE,
  decodePeaksRecord,
  encodePeaksRecord,
  peaksBytesHandler,
  peaksDecodeHandler,
  peaksFromWorker,
  peaksHandler,
  peaksJob,
  peaksJobKey,
  peaksWorkerHandler,
  refreshPeaksOf,
  retryDeferredPeaks,
  type PeaksJobDeps,
} from "../src/media/jobs/peaksJob";
import { FLAT, WAVE_BUCKETS, foldPeaks, isFlatPeaks } from "../src/media/waveform";

const ramp = (): Float32Array => Float32Array.from({ length: WAVE_BUCKETS }, (_, i) => i / (WAVE_BUCKETS - 1));
const FILE: MediaHandle = { src: "file", path: "c:/clips/a.mp4" };
const BLOB: MediaHandle = { src: "blob", key: "genvid:1" };
const SESSION: MediaHandle = { src: "ephemeral", url: "blob:http://x/1" };

interface Calls {
  worker: string[];
  inPage: number;
  bytes: number;
  reads: string[];
  writes: string[];
}

function world(o: { worker?: boolean | ((path: string) => Promise<unknown>); records?: Map<string, Blob>; busy?: boolean } = {}) {
  const records = o.records ?? new Map<string, Blob>();
  const calls: Calls = { worker: [], inPage: 0, bytes: 0, reads: [], writes: [] };
  const rafs: (() => void)[] = [];
  const idles: (() => void)[] = [];
  let busy = o.busy ?? false;
  const watchers = new Set<() => void>();
  // eslint-disable-next-line prefer-const
  let sched: MediaScheduler;
  const deps: PeaksJobDeps = {
    memory: new Map(),
    stat: async (path) => (path.includes("gone") ? null : { size: 1234, mtime: 99 }),
    readRecord: async (k) => {
      calls.reads.push(k);
      return records.get(k) ?? null;
    },
    writeRecord: async (k, b) => {
      calls.writes.push(k);
      records.set(k, b);
    },
    worker: () =>
      o.worker
        ? (path) => {
            calls.worker.push(path);
            return typeof o.worker === "function" ? o.worker(path) : Promise.resolve({ peaks: Array.from(ramp()), durationSec: 3, hasAudio: true });
          }
        : null,
    inPageSource: async (h) => (h.src === "blob" ? { blob: new Blob([new Uint8Array(8)]) } : { url: h.src === "file" ? `asset://${h.path}` : h.url }),
    decodeInPage: async () => {
      calls.inPage++;
      return ramp();
    },
    decodeBytes: async () => {
      calls.bytes++;
      return ramp();
    },
    onKnown: (h) => refreshPeaksOf(h, sched, (cb) => void rafs.push(cb)),
  };
  sched = createMediaScheduler({
    raf: (cb) => void rafs.push(cb),
    idle: (cb) => void idles.push(cb),
    isBusy: () => busy,
    watchBusy: (cb) => (watchers.add(cb), () => void watchers.delete(cb)),
  });
  for (const h of [peaksHandler(deps), peaksWorkerHandler(deps), peaksDecodeHandler(deps), peaksBytesHandler(deps)]) sched.register(h as never);
  /** let every promise chain run and every frame flush until nothing moves */
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 0));
      for (const cb of rafs.splice(0)) cb();
      for (const cb of idles.splice(0)) cb();
    }
  };
  const setBusy = (v: boolean) => {
    busy = v;
    if (!v) for (const cb of [...watchers]) cb();
  };
  return { sched, deps, calls, records, settle, setBusy };
}

const need = (w: ReturnType<typeof world>, owner: string, h: MediaHandle, allowInPageDecode: boolean, priority: 0 | 1 | 2 | 3 = PRIORITY.visible, bytes?: Blob) =>
  w.sched.declare(owner, [peaksJob(h, 3, allowInPageDecode, bytes)], priority);
const answer = (w: ReturnType<typeof world>, h: MediaHandle, allowInPageDecode: boolean) => w.sched.peek<Float32Array>(peaksJobKey(h, allowInPageDecode));

describe("the peaks job: the order", () => {
  it("a persisted record is read with no worker call and no decode", async () => {
    const key = peaksKeyOf(FILE, { size: 1234, mtime: 99 })!;
    const w = world({ worker: true, records: new Map([[key, encodePeaksRecord(ramp())]]) });
    need(w, "card", FILE, false);
    await w.settle();
    const r = answer(w, FILE, false);
    expect(r?.ok).toBe(true);
    expect(r?.ok && r.value.length).toBe(WAVE_BUCKETS);
    expect(w.calls.reads).toEqual([key]);
    expect(w.calls.worker).toEqual([]);
    expect(w.calls.inPage).toBe(0);
    expect(w.calls.writes).toEqual([]);
  });

  it("a disk file with the worker running: the worker makes it, the record is written, a second declare reads it with no worker call", async () => {
    const w = world({ worker: true });
    need(w, "card", FILE, false);
    await w.settle();
    expect(answer(w, FILE, false)?.ok).toBe(true);
    expect(w.calls.worker).toEqual([FILE.path]);
    const key = peaksKeyOf(FILE, { size: 1234, mtime: 99 })!;
    expect(w.calls.writes).toEqual([key]);
    expect(w.records.get(key)?.size).toBe(WAVE_BUCKETS * 4); // 2.5 KB
    expect(w.records.get(key)?.type).toBe(PEAKS_RECORD_TYPE);

    // a relaunch: a fresh scheduler over the same store reads 2.5 KB and never asks the worker
    const again = world({ worker: true, records: w.records });
    need(again, "card", FILE, false);
    await again.settle();
    expect(answer(again, FILE, false)?.ok).toBe(true);
    expect(again.calls.worker).toEqual([]);
    expect(again.calls.reads).toEqual([key]);
  });

  it("a card's need never reaches the in-page decode: no worker → DEFERRED (nothing written)", async () => {
    for (const h of [FILE, BLOB, SESSION]) {
      const w = world({ worker: false });
      need(w, "card", h, false);
      await w.settle();
      const r = answer(w, h, false);
      expect(r?.ok).toBe(false);
      expect(!r?.ok && r?.code).toBe("DEFERRED");
      expect(w.calls.inPage).toBe(0);
      expect(w.calls.bytes).toBe(0);
      expect(w.calls.writes).toEqual([]);
    }
  });

  it("a blob clip never goes to the worker; an inspector need decodes it in the page ONCE and persists it", async () => {
    const w = world({ worker: true });
    need(w, "inspector", BLOB, true, PRIORITY.interactive);
    await w.settle();
    expect(answer(w, BLOB, true)?.ok).toBe(true);
    expect(w.calls.worker).toEqual([]);
    expect(w.calls.inPage).toBe(1);
    expect(w.calls.writes).toEqual([peaksKeyOf(BLOB)]);
    w.sched.release("inspector");
    need(w, "inspector-2", BLOB, true);
    await w.settle();
    expect(w.calls.inPage).toBe(1); // the result is kept; a new inspect never decodes again
  });

  it("the worker failing falls through: an inspector decodes in the page, a card is DEFERRED", async () => {
    const w = world({ worker: () => Promise.reject(Object.assign(new Error("bad file"), { code: "PY_ERROR" })) });
    need(w, "card", FILE, false);
    need(w, "inspector", FILE, true);
    await w.settle();
    expect(w.calls.worker).toEqual([FILE.path]); // ONE worker task shared by both needs
    expect(w.calls.inPage).toBe(1);
    expect(answer(w, FILE, true)?.ok).toBe(true);
    // the inspector's waveform refreshed the card's deferred answer: it re-read the record
    const card = answer(w, FILE, false);
    expect(card?.ok).toBe(true);
  });

  it("an inspect makes the waveform the card deferred: the card re-reads the record (refreshPeaksOf)", async () => {
    const w = world({ worker: false });
    need(w, "card", BLOB, false);
    await w.settle();
    expect(answer(w, BLOB, false)?.ok).toBe(false);
    need(w, "inspector", BLOB, true);
    await w.settle();
    const card = answer(w, BLOB, false);
    expect(card?.ok).toBe(true);
    expect(w.calls.inPage).toBe(1);
  });

  it("bytes in hand are decoded from the bytes, never read again", async () => {
    const w = world({ worker: false });
    w.sched.declare("gen", [peaksJob(BLOB, 3, false, new Blob([new Uint8Array(16)]))], PRIORITY.near);
    await w.settle();
    expect(w.calls.bytes).toBe(1);
    expect(w.calls.inPage).toBe(0);
    expect(w.calls.writes).toEqual([peaksKeyOf(BLOB)]);
  });

  it("a session clip has no record: its waveform lives in memory for the session", async () => {
    const w = world({ worker: false });
    need(w, "inspector", SESSION, true);
    await w.settle();
    expect(w.calls.writes).toEqual([]);
    expect(w.deps.memory.size).toBe(1);
    need(w, "card", SESSION, false);
    await w.settle();
    expect(answer(w, SESSION, false)?.ok).toBe(true);
    expect(w.calls.inPage).toBe(1);
  });

  it("a 0-byte record = over the cap: no waveform, no decode — but the streaming worker may still make it", async () => {
    const key = peaksKeyOf(FILE, { size: 1234, mtime: 99 })!;
    const none = world({ worker: false, records: new Map([[key, encodePeaksRecord(new Float32Array(0))]]) });
    need(none, "inspector", FILE, true);
    await none.settle();
    const r = answer(none, FILE, true);
    expect(r?.ok && r.value.length).toBe(0);
    expect(none.calls.inPage).toBe(0);

    const withWorker = world({ worker: true, records: new Map([[key, encodePeaksRecord(new Float32Array(0))]]) });
    need(withWorker, "card", FILE, false);
    await withWorker.settle();
    const r2 = answer(withWorker, FILE, false);
    expect(r2?.ok && r2.value.length).toBe(WAVE_BUCKETS);
    expect(withWorker.calls.worker).toEqual([FILE.path]);
  });

  it("the makers are held while busy (a gesture, playback); the record read is not", async () => {
    const w = world({ worker: true, busy: true });
    need(w, "card", FILE, false);
    await w.settle();
    expect(w.calls.reads).toHaveLength(1); // io at visible priority is never held
    expect(w.calls.worker).toEqual([]);
    w.setBusy(false);
    await w.settle();
    expect(w.calls.worker).toEqual([FILE.path]);
    expect(answer(w, FILE, false)?.ok).toBe(true);
  });

  it("a worker that comes up after the cards mounted: the deferred disk files ask again and get the worker's waveform", async () => {
    let up = false;
    const w = world({ worker: true });
    const real = w.deps.worker;
    w.deps.worker = () => (up ? real() : null);
    const deferred = new Set<string>();
    w.deps.deferred = deferred;
    need(w, "card", FILE, false);
    need(w, "card-blob", BLOB, false);
    await w.settle();
    expect(!answer(w, FILE, false)?.ok && answer(w, FILE, false)).toMatchObject({ code: "DEFERRED" });
    expect([...deferred]).toEqual([peaksJobKey(FILE, false)]); // only a disk file can gain from a worker
    up = true;
    retryDeferredPeaks(deferred, w.sched);
    await w.settle();
    expect(answer(w, FILE, false)?.ok).toBe(true);
    expect(w.calls.worker).toEqual([FILE.path]);
    expect(deferred.size).toBe(0);
    expect(answer(w, BLOB, false)?.ok).toBe(false); // a blob clip still waits for an inspect
  });

  it("a card's key and an inspector's key are different jobs", () => {
    expect(peaksJobKey(FILE, false)).not.toBe(peaksJobKey(FILE, true));
    expect(peaksJob(BLOB, 1, false, new Blob([])).key).not.toBe(peaksJobKey(BLOB, false));
  });
});

describe("the record and the worker answer", () => {
  it("a record is 640 raw floats (2.5 KB); 0 bytes = no waveform; another size is not understood", async () => {
    const p = ramp();
    const rec = encodePeaksRecord(p);
    expect(rec.size).toBe(2560);
    expect(Array.from((await decodePeaksRecord(rec))!)).toEqual(Array.from(p));
    expect((await decodePeaksRecord(encodePeaksRecord(new Float32Array(0))))?.length).toBe(0);
    expect(await decodePeaksRecord(new Blob([new Uint8Array(12)]))).toBeNull();
  });
  it("the worker's answer: validated, 640 buckets, clamped; a file without audio draws the flat line", () => {
    const p = peaksFromWorker({ peaks: Array.from({ length: 640 }, (_, i) => (i === 3 ? 7 : 0.5)), durationSec: 12, hasAudio: true });
    expect(p.length).toBe(WAVE_BUCKETS);
    expect(p[3]).toBe(1);
    expect(p[4]).toBeCloseTo(0.5);
    const none = peaksFromWorker({ peaks: [], durationSec: null, hasAudio: false });
    expect(isFlatPeaks(none)).toBe(true);
    expect(none[0]).toBeCloseTo(FLAT);
    expect(() => peaksFromWorker({ peaks: "x" })).toThrow();
    expect(peaksFromWorker({ peaks: [0.2, 1], durationSec: 1, hasAudio: true }).length).toBe(WAVE_BUCKETS); // resampled to 640
  });
  it("foldPeaks normalises the loudest bucket to 1", () => {
    const data = Float32Array.from({ length: 6400 }, (_, i) => (i % 2 ? -0.25 : 0.5));
    const p = foldPeaks(data);
    expect(p.length).toBe(WAVE_BUCKETS);
    expect(Math.max(...p)).toBe(1);
  });
});

describe("the source contract", () => {
  const ALL = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  it("the in-page decode is imported only by the peaks job; nothing calls the old getPeaks", () => {
    for (const [f, t] of Object.entries(ALL)) {
      const c = code(t);
      expect(c, f).not.toMatch(/\bgetPeaks\(/);
      if (f === "/src/media/jobs/peaksJob.ts" || f === "/src/media/waveform.ts") continue;
      expect(c, f).not.toMatch(/\bdecodePeaksInPage\b|\bdecodePeaksFromBytes\b/);
    }
  });
  it("no card component fetches, and every canvas card's waveform need says allowInPageDecode: false", () => {
    for (const [f, t] of Object.entries(ALL)) {
      if (!f.startsWith("/src/media/card/")) continue;
      expect(code(t), f).not.toMatch(/\bfetch\(|allowInPageDecode: true/);
    }
    // every node component (core and plugin): a waveform need, if any, says allowInPageDecode: false LITERALLY (never true, never computed)
    for (const [f, t] of Object.entries(ALL)) {
      if (!/^\/src\/(canvas\/nodes|plugins\/[^/]+\/nodes)\//.test(f) && f !== "/src/plugins/sequence-node/SequenceNode.tsx") continue;
      const c = code(t);
      expect(c, f).not.toMatch(/allowInPageDecode:(?!\s*false\b)/);
      expect(c, f).not.toMatch(/\bpeaksJob\(/); // a card declares through usePeaks / CardWave, never a hand-built spec
    }
    const cards = ["/src/media/card/CardWave.tsx", "/src/plugins/python-models/nodes/PyAudioNode.tsx"]; // F2a: the media card's waveform IS CardWave (AudioTile is gone)
    for (const f of cards) {
      const c = code(ALL[f]);
      expect(c, f).toContain("allowInPageDecode: false");
      expect(c, f).not.toMatch(/useMediaUrl\(|allowInPageDecode: true/);
    }
  });
});
