/**
 * The card media components (the card media standard S4, rebuild step M4) —
 * no card uses them yet; this pins their contract:
 *
 * - the picture swap never shows an empty frame (a tier change, a pending
 *   key, a failure keep what is on screen; only "no picture" clears it);
 * - the settled view publishes only when no gesture runs;
 * - visibility classes and card priorities;
 * - the scheduler results a replaced URL makes stale; the poster repair job;
 * - the hover intent singleton writes the one hover slot and a gesture ends it;
 * - the interface scale records how it is applied; the wheel time is exported;
 * - the markup: ONE persistent <img>, never lazy, decoded before a swap; the
 *   hover video over the picture with poster= and a slot; sound cards draw
 *   a waveform and never decode in the page.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../src/canvas/nodeManifests";
import { createSwap } from "../src/media/card/swap";
import { CardPicture, readTier, swapTarget } from "../src/media/card/CardPicture";
import { CardMedia } from "../src/media/card/CardMedia";
import { cardMediaOf } from "../src/media/card/cardMediaOf";
import { pictureAnswer, peaksJobKey, storedTierOf, type PictureAnswer } from "../src/media/card/usePicture";
import { cardPriorityOf } from "../src/media/card/cardPriority";
import { cardHover } from "../src/media/card/cardHover";
import { classifyCards, createCardVisibility, type CardRect } from "../src/canvas/cardVisibility";
import { createSettledView, type SettledViewport } from "../src/canvas/settledZoom";
import { staleOnUrlReplaced } from "../src/media/mediaWiring";
import { posterRepairHandler, posterRepairJob, posterRepairJobKey } from "../src/media/jobs/repairJob";
import { lastWheelAt } from "../src/canvas/useGestures";
import { uiScaleInfo } from "../src/shell/uiScale";
import { pixelScale } from "../src/media/tiers";
import { PRIORITY } from "../src/kernel/media/scheduler";
import { useApp } from "../src/state/appStore";

const SOURCES = import.meta.glob("/src/media/card/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe("the picture swap never shows an empty frame", () => {
  it("a thumb, then a pending poster tier, then the poster: the <img> goes A → A → B (decoded first), never blank; the colour tier keeps it", async () => {
    const decodes = new Map<string, () => void>();
    const swap = createSwap((url) => new Promise<void>((r) => decodes.set(url, r)));
    const shown: (string | null)[] = [];
    swap.subscribe(() => shown.push(swap.get().shown));
    const apply = (pic: PictureAnswer, key: string | null) => {
      const t = swapTarget(pic, key);
      if (t !== undefined) swap.set(t);
    };
    apply({ url: null, state: "pending" }, "poster:a"); // first mount, nothing yet
    expect(swap.get().shown).toBeNull();
    apply({ url: "blob:thumb-a", state: "ready" }, "poster:a");
    expect(swap.get().shown).toBeNull(); // not before its decode
    decodes.get("blob:thumb-a")!();
    await flush();
    expect(swap.get().shown).toBe("blob:thumb-a");
    apply({ url: null, state: "pending" }, "poster:a"); // zoomed in: the poster tier is pending
    expect(swap.get().shown).toBe("blob:thumb-a");
    apply({ url: "blob:poster-a", state: "ready" }, "poster:a");
    expect(swap.get().shown).toBe("blob:thumb-a"); // the old picture stays while the new one decodes
    decodes.get("blob:poster-a")!();
    await flush();
    expect(swap.get().shown).toBe("blob:poster-a");
    expect(readTier("color", "poster")).toBe("poster"); // zoomed out: the colour tier keeps reading what it showed
    expect(readTier("color", null)).toBeNull(); // first mount at far zoom: nothing is read
    expect(readTier("thumb", "poster")).toBe("thumb");
    expect(shown.filter((s, i) => i > 0 && s === null && shown[i - 1] !== null)).toEqual([]); // never back to blank
  });

  it("a failed decode keeps the previous picture; only a card with no picture (or a gone one) goes to its colour", async () => {
    const swap = createSwap((url) => (url.includes("bad") ? Promise.reject(new Error("undecodable")) : Promise.resolve()));
    swap.set(swapTarget({ url: "blob:good", state: "ready" }, "k")!);
    await flush();
    swap.set(swapTarget({ url: "blob:bad", state: "ready" }, "k")!);
    await flush();
    expect(swap.get()).toMatchObject({ shown: "blob:good", failed: "blob:bad" });
    expect(swapTarget({ url: null, state: "missing" }, "k")).toBeNull();
    expect(swapTarget({ url: null, state: "failed" }, "k")).toBeNull();
    expect(swapTarget({ url: null, state: "pending" }, null)).toBeNull();
    expect(swapTarget({ url: null, state: "pending" }, "k")).toBeUndefined();
  });

  it("pictureAnswer: the graded URL wins once it is there; a peeked URL covers the first frame; MISSING vs a failure", () => {
    expect(pictureAnswer(undefined, undefined, null)).toEqual({ url: null, state: "pending" });
    expect(pictureAnswer(undefined, undefined, "blob:peeked")).toEqual({ url: "blob:peeked", state: "pending" });
    expect(pictureAnswer({ ok: true, value: "blob:p" }, undefined, null)).toEqual({ url: "blob:p", state: "ready" });
    expect(pictureAnswer({ ok: true, value: "blob:p" }, { ok: true, value: "blob:g" }, null)).toEqual({ url: "blob:g", state: "ready" });
    expect(pictureAnswer({ ok: true, value: "blob:p" }, { ok: true, value: null }, null)).toEqual({ url: "blob:p", state: "ready" }); // no WebGL2: plain
    expect(pictureAnswer({ ok: true, value: null }, undefined, null)).toEqual({ url: null, state: "missing" });
    expect(pictureAnswer({ ok: true, value: null }, undefined, "blob:primed-since")).toEqual({ url: "blob:primed-since", state: "ready" }); // bytes written after the answer
    expect(pictureAnswer({ ok: false, code: "MISSING", message: "" }, undefined, null).state).toBe("missing");
    expect(pictureAnswer({ ok: false, code: "UNDECODABLE", message: "" }, undefined, null).state).toBe("failed");
    expect(storedTierOf("color")).toBeNull();
    expect(storedTierOf("thumb")).toBe("thumb");
  });
});

describe("the settled view", () => {
  it("publishes only when no gesture runs; a write during a gesture lands when it ends; an equal view is no change", () => {
    let view: SettledViewport = { x: 0, y: 0, zoom: 1 };
    let busy = false;
    const viewCbs = new Set<() => void>();
    const idleCbs = new Set<() => void>();
    const s = createSettledView({
      view: () => view,
      busy: () => busy,
      watchView: (cb) => (viewCbs.add(cb), () => void viewCbs.delete(cb)),
      watchIdle: (cb) => (idleCbs.add(cb), () => void idleCbs.delete(cb)),
    });
    let heard = 0;
    s.subscribe(() => heard++);
    busy = true;
    view = { x: 10, y: 0, zoom: 0.5 };
    viewCbs.forEach((cb) => cb());
    expect(heard).toBe(0);
    expect(s.get().zoom).toBe(1);
    busy = false;
    idleCbs.forEach((cb) => cb());
    expect(heard).toBe(1);
    expect(s.get()).toEqual({ x: 10, y: 0, zoom: 0.5 });
    const same = s.get();
    view = { x: 10, y: 0, zoom: 0.5 };
    viewCbs.forEach((cb) => cb());
    expect(heard).toBe(1);
    expect(s.get()).toBe(same);
    s.dispose();
    expect(viewCbs.size + idleCbs.size).toBe(0);
  });
});

describe("visibility and priority", () => {
  const rects: CardRect[] = [
    { id: "in", x: 100, y: 100, w: 50, h: 50 },
    { id: "edge", x: -40, y: 0, w: 50, h: 50 },
    { id: "near", x: 1500, y: 100, w: 50, h: 50 },
    { id: "far", x: 5000, y: 5000, w: 50, h: 50 },
  ];
  it("classifies against the view (flow coordinates from the transform) and one view-size of margin", () => {
    const c = classifyCards(rects, { x: 0, y: 0, zoom: 1 }, { w: 1000, h: 800 });
    expect(Object.fromEntries(c)).toEqual({ in: "visible", edge: "visible", near: "near", far: "background" });
    const zoomedOut = classifyCards(rects, { x: 0, y: 0, zoom: 0.1 }, { w: 1000, h: 800 });
    expect(zoomedOut.get("far")).toBe("visible");
    const panned = classifyCards(rects, { x: -1000, y: 0, zoom: 1 }, { w: 1000, h: 800 }); // the view starts at flow x = 1000
    expect(panned.get("near")).toBe("visible");
    expect(panned.get("in")).toBe("near");
  });
  it("the store computes on first read and notifies only the ids whose class changed", () => {
    let view: SettledViewport = { x: 0, y: 0, zoom: 1 };
    let fire = () => {};
    const store = createCardVisibility({ rects: () => rects, view: () => view, screen: () => ({ w: 1000, h: 800 }), watch: (cb) => ((fire = cb), () => {}) });
    expect(store.get("in")).toBe("visible");
    const heard: string[] = [];
    for (const r of rects) store.subscribe(r.id, () => heard.push(r.id));
    view = { x: -1400, y: 0, zoom: 1 };
    fire();
    expect(heard.sort()).toEqual(["edge", "in", "near"]);
    expect(store.get("unknown")).toBeUndefined();
  });
  it("selected / hovered → interactive; then visible, near, background; an unknown owner counts as visible", () => {
    expect(cardPriorityOf({ selected: true, hovered: false, visibility: "background" })).toBe(PRIORITY.interactive);
    expect(cardPriorityOf({ selected: false, hovered: true, visibility: "near" })).toBe(PRIORITY.interactive);
    expect(cardPriorityOf({ selected: false, hovered: false, visibility: "visible" })).toBe(PRIORITY.visible);
    expect(cardPriorityOf({ selected: false, hovered: false, visibility: "near" })).toBe(PRIORITY.near);
    expect(cardPriorityOf({ selected: false, hovered: false, visibility: "background" })).toBe(PRIORITY.background);
    expect(cardPriorityOf({ selected: false, hovered: false, visibility: undefined })).toBe(PRIORITY.visible);
  });
});

describe("results stay honest; the poster repair", () => {
  it("a replaced source forgets its poster-tier picture and its graded results; a replaced thumbnail its thumb-tier picture", () => {
    expect(staleOnUrlReplaced("poster:genvid:1")).toEqual(["picture.poster(poster:genvid:1)", "graded(poster:genvid:1)"]);
    expect(staleOnUrlReplaced("thumb:poster:genvid:1")).toEqual(["picture.thumb(poster:genvid:1)", "graded(poster:genvid:1)"]);
  });
  it("posterRepair: decode lane, held while busy, keyed by the poster; success remakes the derived pictures, a failure is UNREPAIRABLE", async () => {
    const repair = vi.fn(async (_n: string, b: string) => b === "genvid:ok");
    const refresh = vi.fn(async () => {});
    const h = posterRepairHandler({ repair, refresh });
    expect(h.lane).toBe("decode");
    expect(h.holdWhileBusy).toBe(true);
    const spec = posterRepairJob({ nodeId: "n", blobKey: "genvid:ok", posterKey: "poster:genvid:ok" });
    expect(spec.key).toBe(posterRepairJobKey("poster:genvid:ok"));
    const ctx = { signal: new AbortController().signal, priority: PRIORITY.near, need: vi.fn() };
    expect(await h.run(spec.params, ctx)).toBe(true);
    expect(refresh).toHaveBeenCalledWith("poster:genvid:ok");
    await expect(h.run({ nodeId: "n", blobKey: "genvid:bad", posterKey: "poster:x" }, ctx)).rejects.toMatchObject({ code: "UNREPAIRABLE" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("a card's waveform need and an inspector's are different jobs (a deferred card answer never blocks the inspect decode)", () => {
    const h = { src: "blob" as const, key: "genvid:1" };
    expect(peaksJobKey(h, false)).not.toBe(peaksJobKey(h, true));
  });
});

describe("the hover intent singleton, the wheel time, the interface scale", () => {
  afterEach(() => {
    vi.useRealTimers();
    useApp.setState({ hover: null, interacting: false });
  });
  it("150 ms over a card after a real move writes the one hover slot; a gesture ends it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = cardHover();
    expect(cardHover()).toBe(h);
    h.enter("card-a", 10, 10);
    h.move("card-a", 12, 11);
    vi.advanceTimersByTime(149);
    expect(useApp.getState().hover).toBeNull();
    vi.advanceTimersByTime(2);
    expect(useApp.getState().hover).toEqual({ nodeId: "card-a" });
    useApp.getState().setInteracting(true);
    expect(useApp.getState().hover).toBeNull();
    expect(h.state().hovered).toBeNull();
  });
  it("the canvas wheel time starts at never; the scale is 100 % with no mode until applied, and a CSS zoom counts in the pixels", () => {
    expect(lastWheelAt()).toBe(0);
    expect(uiScaleInfo()).toEqual({ pct: 100, mode: "none" });
    expect(pixelScale(2, { pct: 150, mode: "css" })).toBe(3);
    expect(pixelScale(2, { pct: 150, mode: "webview" })).toBe(2);
  });
});

describe("the markup and the source contract", () => {
  it("CardPicture: ONE <img>, never lazy, over the card colour, with its tier", () => {
    const html = renderToStaticMarkup(createElement(CardPicture, { owner: "n1", sourceKey: "poster:x", avgColor: "rgb(1, 2, 3)", cssLongEdge: 272 }));
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).not.toContain("loading");
    expect(html).toContain('data-tier="thumb"');
    expect(html).toContain("background:rgb(1, 2, 3)");
  });
  it("CardMedia: a video card with nothing hovered mounts no <video>; a sound card draws a waveform canvas", () => {
    const video = cardMediaOf({ id: "v1", type: "genVideo", data: { status: "ready", blobKey: "genvid:1", posterKey: "poster:genvid:1" } });
    const html = renderToStaticMarkup(createElement(CardMedia, { nodeId: "v1", source: video, cssLongEdge: 330 }, createElement("span", { className: "badge" })));
    expect(html).not.toContain("<video");
    expect(html).toContain('class="badge"');
    const sound = cardMediaOf({ id: "a1", type: "asset", data: { kind: "audio", status: "ready", path: "c:/a.wav" } });
    const wave = renderToStaticMarkup(createElement(CardMedia, { nodeId: "a1", source: sound, cssLongEdge: 300 }));
    expect(wave).toContain("card-wave-canvas");
    expect(wave).not.toContain("<img");
  });
  it("the sources: decode before swap, no lazy, rVFC reveal with poster= and a slot, no in-page decode or fetch on a card", () => {
    const pic = code(SOURCES["/src/media/card/CardPicture.tsx"]);
    expect(pic).toContain(".decode(");
    expect(pic).not.toMatch(/loading=/);
    const media = code(SOURCES["/src/media/card/CardMedia.tsx"]);
    expect(media).toContain("requestVideoFrameCallback");
    expect(media).toContain("poster={");
    expect(media).toContain("useVideoSlot(");
    expect(media).toContain("clocks.hover.drive(");
    expect(code(SOURCES["/src/media/card/CardWave.tsx"])).toContain("allowInPageDecode: false");
    for (const [f, t] of Object.entries(SOURCES)) {
      expect(code(t), f).not.toMatch(/\bfetch\(|getPeaks\(|decodePeaksInPage\(|allowInPageDecode: true/);
    }
  });
});
