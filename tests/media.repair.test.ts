/**
 * The poster repair, keys only (the media standard S7, rebuild step C7).
 *
 * - The sweep on a canvas open reads KEYS: one `listPosterKeys()` per
 *   session, a `hasKeys` confirmation for a key the listing lacks, and no
 *   `getPoster` at all — a healthy open reads zero posters.
 * - A missing key is declared as ONE background `posterRepair` job per
 *   poster key per session (cards sharing a poster share it), carrying the
 *   swept canvas.
 * - A poster key is checked once per session (the verified Set): a canvas
 *   switch repeats no check.
 * - The repair is keyed by the POSTER key; the drawn-failure door keeps a
 *   stored poster that decodes (only its derived pictures are remade), the
 *   sweep's door (`missing`) goes straight to the clip's first frame, and the
 *   colour patch lands on the canvas the need came from, for every card
 *   showing the poster.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPosterSweep, configurePosterRepair, repairVideoPoster, resetPosterRepair, POSTER_SWEEP_OWNER, type PosterCard, type PosterSweepDeps } from "../src/media/repairPoster";
import { posterRepairJobKey, type PosterRepairParams } from "../src/media/jobs/repairJob";
import { IdbStorage } from "../src/storage/storage";
import type { JobSpec } from "../src/kernel/media/scheduler";
import type { ProbeResult } from "../src/media/probe";

const card = (nodeId: string, posterKey: string): PosterCard => ({ nodeId, blobKey: `genvid:${nodeId}`, posterKey });

function fakeScheduler() {
  const declared: { owner: string; jobs: JobSpec[]; priority: number }[] = [];
  return {
    declared,
    declare: vi.fn((owner: string, jobs: readonly JobSpec[], priority: number) => void declared.push({ owner, jobs: [...jobs], priority })),
    release: vi.fn(),
  };
}

function sweepOver(storage: IdbStorage, cards: () => PosterCard[], canvasId = "cv1") {
  const scheduler = fakeScheduler();
  const listKeys = vi.fn(() => storage.listPosterKeys());
  const hasKeys = vi.fn((keys: readonly string[]) => storage.hasKeys(keys));
  const idles: (() => void)[] = [];
  const opened: (() => void)[] = [];
  const deps: PosterSweepDeps = {
    listKeys,
    hasKeys,
    canvasId: () => canvasId,
    cards,
    scheduler,
    idle: (cb) => void idles.push(cb),
    on: (_e, cb) => {
      opened.push(cb);
      return () => {};
    },
  };
  return { sweep: createPosterSweep(deps), scheduler, listKeys, hasKeys, idles, opened };
}

const png = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });

describe("the keys-only sweep", () => {
  it("a healthy canvas: one key listing, no hasKeys, no getPoster, nothing declared", async () => {
    const storage = new IdbStorage();
    await storage.setPoster("poster:genvid:a", png());
    await storage.setPoster("poster:genvid:b", png());
    const getPoster = vi.spyOn(storage, "getPoster");
    const { sweep, scheduler, listKeys, hasKeys } = sweepOver(storage, () => [card("a", "poster:genvid:a"), card("b", "poster:genvid:b")]);
    expect(await sweep.sweep()).toBe(0);
    expect(listKeys).toHaveBeenCalledTimes(1);
    expect(hasKeys).not.toHaveBeenCalled();
    expect(getPoster).not.toHaveBeenCalled();
    expect(scheduler.declare).not.toHaveBeenCalled();
    await storage.close();
  });

  it("a missing key declares ONE background posterRepair per poster key, marked missing and carrying the swept canvas", async () => {
    const storage = new IdbStorage();
    await storage.setPoster("poster:genvid:ok", png());
    const { sweep, scheduler, hasKeys } = sweepOver(storage, () => [card("x1", "poster:gone"), card("x2", "poster:gone"), card("ok", "poster:genvid:ok")], "cvA");
    expect(await sweep.sweep()).toBe(1);
    expect(hasKeys).toHaveBeenCalledWith(["poster:gone"]); // the listing lacked it: confirmed by key, no bytes
    expect(scheduler.declared).toHaveLength(1);
    const d = scheduler.declared[0];
    expect(d.owner).toBe(POSTER_SWEEP_OWNER);
    expect(d.priority).toBe(3); // background: idle slices only, never during a gesture
    expect(d.jobs.map((j) => j.key)).toEqual([posterRepairJobKey("poster:gone")]);
    expect(d.jobs[0].params).toEqual({ nodeId: "x1", blobKey: "genvid:x1", posterKey: "poster:gone", missing: true, canvasId: "cvA" });
    await storage.close();
  });

  it("a canvas switch repeats no check; a new missing key keeps the earlier repairs declared", async () => {
    const storage = new IdbStorage();
    await storage.setPoster("poster:1", png());
    let cards = [card("a", "poster:1"), card("b", "poster:gone1")];
    const { sweep, scheduler, listKeys, hasKeys } = sweepOver(storage, () => cards);
    await sweep.sweep();
    expect(await sweep.sweep()).toBe(0); // the same canvas again: every key was verified this session
    expect(listKeys).toHaveBeenCalledTimes(1);
    expect(hasKeys).toHaveBeenCalledTimes(1);
    expect(scheduler.declare).toHaveBeenCalledTimes(1);
    cards = [card("a", "poster:1"), card("c", "poster:gone2")]; // another canvas: only its new key is checked
    expect(await sweep.sweep()).toBe(1);
    expect(listKeys).toHaveBeenCalledTimes(1); // the listing is once per session
    expect(hasKeys).toHaveBeenLastCalledWith(["poster:gone2"]);
    expect(scheduler.declared[1].jobs.map((j) => j.key)).toEqual([posterRepairJobKey("poster:gone1"), posterRepairJobKey("poster:gone2")]); // declare replaces: the list grows
    expect(sweep.verifiedCount()).toBe(3);
    await storage.close();
  });

  it("a key written after the listing is confirmed present by hasKeys and never repaired", async () => {
    const storage = new IdbStorage();
    await storage.setPoster("poster:early", png());
    let cards = [card("a", "poster:early")];
    const { sweep, scheduler } = sweepOver(storage, () => cards);
    await sweep.sweep(); // the listing is taken here
    await storage.setPoster("poster:late", png()); // a probe stored it afterwards
    cards = [card("b", "poster:late")];
    expect(await sweep.sweep()).toBe(0);
    expect(scheduler.declare).not.toHaveBeenCalled();
    await storage.close();
  });

  it("an adapter that can neither list nor check keys declares nothing (the drawn-failure door is the only one)", async () => {
    const scheduler = fakeScheduler();
    const sweep = createPosterSweep({ listKeys: null, hasKeys: null, canvasId: () => "c", cards: () => [card("a", "poster:a")], scheduler, idle: (cb) => cb(), on: () => () => {} });
    expect(await sweep.sweep()).toBe(0);
    expect(scheduler.declare).not.toHaveBeenCalled();
  });

  it("the sweep runs in an idle slice after canvas.opened, and a dispose releases its needs", async () => {
    const storage = new IdbStorage();
    const { sweep, scheduler, idles, opened, listKeys } = sweepOver(storage, () => [card("a", "poster:none")]);
    expect(opened).toHaveLength(1);
    opened[0]();
    opened[0](); // two opens before the idle slice: one sweep
    expect(listKeys).not.toHaveBeenCalled();
    expect(idles).toHaveLength(1);
    idles[0]();
    await vi.waitFor(() => expect(scheduler.declare).toHaveBeenCalledTimes(1));
    sweep.dispose();
    expect(scheduler.release).toHaveBeenCalledWith(POSTER_SWEEP_OWNER);
    await storage.close();
  });
});

describe("the repair (the posterRepair job's body)", () => {
  afterEach(() => resetPosterRepair());

  const frame = (): ProbeResult => ({ poster: new Blob(["P"]), thumb: new Blob(["T"]), avgColor: "rgb(1, 2, 3)", width: 720, height: 1280 });

  function io(over: Partial<Parameters<typeof configurePosterRepair>[0] & object> = {}) {
    const calls = {
      firstFrame: vi.fn(async () => frame()),
      readPoster: vi.fn(async (): Promise<Blob | null> => null),
      decodes: vi.fn(async () => false),
      store: vi.fn(async () => {}),
      patch: vi.fn(),
    };
    configurePosterRepair({
      available: () => true,
      clipUrl: async (k) => `blob:${k}`,
      canvasId: () => "cvOpen",
      cardsShowing: (k) => (k === "poster:shared" ? ["n1", "n2"] : []),
      ...calls,
      ...over,
    });
    return calls;
  }

  const need = (nodeId: string, posterKey: string, extra: Partial<PosterRepairParams> = {}): PosterRepairParams => ({ nodeId, blobKey: `genvid:${nodeId}`, posterKey, ...extra });

  it("is keyed by the poster key: two cards of one poster share one decode, and a second ask this session starts nothing", async () => {
    const c = io();
    const [a, b] = await Promise.all([repairVideoPoster(need("n1", "poster:shared")), repairVideoPoster(need("n2", "poster:shared"))]);
    expect([a, b]).toEqual([true, true]);
    expect(c.firstFrame).toHaveBeenCalledTimes(1);
    expect(await repairVideoPoster(need("n3", "poster:shared"))).toBe(false); // attempted this session
    expect(c.firstFrame).toHaveBeenCalledTimes(1);
  });

  it("the drawn-failure door keeps a stored poster that decodes — only its derived pictures are remade", async () => {
    const stored = new Blob(["good"]);
    const c = io({ readPoster: vi.fn(async () => stored), decodes: vi.fn(async () => true) });
    expect(await repairVideoPoster(need("n1", "poster:fine"))).toBe(true);
    expect(c.firstFrame).not.toHaveBeenCalled();
    expect(c.store).toHaveBeenCalledWith({ sourceKey: "poster:fine", bytes: stored, alreadyStored: true, replace: true });
    expect(c.patch).not.toHaveBeenCalled();
  });

  it("an empty / undecodable poster (or a missing one) becomes the clip's first frame, through the one writer, with its thumbnail", async () => {
    const c = io({ readPoster: vi.fn(async () => new Blob([])) });
    expect(await repairVideoPoster(need("n1", "poster:shared"))).toBe(true);
    expect(c.store).toHaveBeenCalledWith(expect.objectContaining({ sourceKey: "poster:shared", replace: true }));
    const w = (c.store.mock.calls[0] as unknown as [{ bytes: Blob; thumb: Blob; alreadyStored?: boolean }])[0];
    expect(await w.bytes.text()).toBe("P");
    expect(await w.thumb.text()).toBe("T");
    expect(w.alreadyStored).toBeUndefined();
    // the colour / size patch reaches every card of the open canvas that shows the poster
    expect(c.patch.mock.calls.map((x) => (x as unknown as [{ nodeId: string; canvasId: string }])[0]).map((p) => [p.canvasId, p.nodeId]).sort()).toEqual([
      ["cvOpen", "n1"],
      ["cvOpen", "n2"],
    ]);
  });

  it("the sweep's door skips the stored-poster read and patches the SWEPT canvas even after a switch", async () => {
    const c = io({ canvasId: () => "cvOther" });
    expect(await repairVideoPoster(need("n9", "poster:shared", { missing: true, canvasId: "cvSwept" }))).toBe(true);
    expect(c.readPoster).not.toHaveBeenCalled();
    expect(c.patch).toHaveBeenCalledTimes(1); // the swept canvas is not open: only the card that asked (its stored document gets it, C6)
    expect(c.patch).toHaveBeenCalledWith({ canvasId: "cvSwept", nodeId: "n9", data: { avgColor: "rgb(1, 2, 3)", width: 720, height: 1280 } });
  });

  it("a clip with no URL, or a decode that throws, answers false (the job turns it into UNREPAIRABLE)", async () => {
    io({ clipUrl: async () => null });
    expect(await repairVideoPoster(need("n1", "poster:a", { missing: true }))).toBe(false);
    io({ firstFrame: vi.fn(async () => Promise.reject(new Error("no frame"))) });
    expect(await repairVideoPoster(need("n1", "poster:b", { missing: true }))).toBe(false);
  });
});
