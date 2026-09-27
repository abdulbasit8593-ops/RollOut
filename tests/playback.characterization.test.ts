/**
 * The playback characterization (the media standard S8 + S9, rebuild steps
 * M8 and M9): a playhead is a clock, never a store written per frame.
 *
 * The TRANSPORT half (S9): `transport.playheadSec` is the commit; the
 * Studio Preview drives `clocks.transport` through a lease and draws through
 * the invalidation-driven loop (no perpetual rAF, no React render per media
 * event); tickTransport publishes and commits only at the end; the commands
 * read `livePlayhead()`; the timeline's line reads the transport clock.
 *
 * The INSPECTOR half (S8):
 *
 * - Source pins: `usePlayhead` is gone from the app; MediaView and AudioView
 *   run the one loop (`attachPlaybackLoop`) with no bare rAF; AudioView sets
 *   `playing` only from events and draws its time through `useClockDom`; the
 *   Inspector hands MediaView `clock="inspector"` and the setting's autoplay;
 *   the Library pane draws its readout / marker from the clock and seeks by
 *   request; the strip has no per-frame mirror and no echo flag.
 * - Behaviour: the strip sync commits the transport ONCE per pause / seek /
 *   ended and never per frame; a strip seek asks the Inspector back unless it
 *   already stands there; `livePlayhead()` reads the live source; a looping
 *   window that runs to the media's end wraps without a pause; the document
 *   going hidden pauses and resumes; the setting reads safely.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createPlayClock, type ClockEvent } from "../src/kernel/media/playClock";
import { attachPlaybackLoop, pauseWhileHidden, type DocLike, type MediaLike } from "../src/media/playbackLoop";
import { askInspectorSeek, followInspector, stripLineClock, stripMapping, SYNC_EPS } from "../src/plugins/studio/inspectorSync";
import { driveTransport, livePlayhead, setLivePlayheadSource, useTimeline } from "../src/plugins/studio/timeline/store";
import { INSPECTOR_PLAYBACK_KEY, inspectorAutoPlay, parseInspectorPlayback } from "../src/media/inspectorPlayback";

const src = (p: string) => readFileSync(p, "utf8"); // vitest runs from the repo root
/** the file without its comments (a pin must not match a sentence that explains what is gone) */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

type Ev = "play" | "pause" | "ended" | "seeked";
class FakeMedia implements MediaLike {
  paused = true;
  ended = false;
  currentTime = 0;
  refusePlay = false;
  listeners: Record<string, Set<() => void>> = {};
  addEventListener(t: Ev, f: () => void) {
    (this.listeners[t] ??= new Set()).add(f);
  }
  removeEventListener(t: Ev, f: () => void) {
    this.listeners[t]?.delete(f);
  }
  fire(t: Ev) {
    for (const f of [...(this.listeners[t] ?? [])]) f();
  }
  play() {
    if (this.refusePlay) return Promise.reject(new Error("NotAllowedError"));
    if (!this.paused) return Promise.resolve();
    this.paused = false;
    this.ended = false;
    this.fire("play");
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.fire("pause");
  }
  /** the media reaches its own end: the browser sets paused + ended and fires pause, then ended */
  reachEnd(duration: number) {
    this.currentTime = duration;
    this.paused = true;
    this.ended = true;
    this.fire("pause");
    this.fire("ended");
  }
}

function fakeRaf() {
  const pending = new Map<number, () => void>();
  let next = 1;
  let requested = 0;
  return {
    raf: (cb: () => void) => {
      requested++;
      const h = next++;
      pending.set(h, cb);
      return h;
    },
    caf: (h: number) => void pending.delete(h),
    run() {
      const cbs = [...pending.values()];
      pending.clear();
      for (const cb of cbs) cb();
    },
    requested: () => requested,
    pending: () => pending.size,
  };
}

describe("the Inspector playhead is a clock (source pins)", () => {
  it("usePlayhead is gone: liveEdit keeps only the live slider values, and no app file names it", () => {
    const live = code("src/inspector/liveEdit.ts");
    expect(live).not.toMatch(/usePlayhead|PlayheadState|requestSeek/);
    for (const f of ["src/media/MediaView.tsx", "src/media/AudioView.tsx", "src/inspector/InspectorPanel.tsx", "src/plugins/library/ItemPreview.tsx", "src/plugins/studio/CanvasTimelinePanel.tsx", "src/media/card/CardWave.tsx"]) {
      expect(code(f), f).not.toMatch(/usePlayhead/);
    }
  });

  it("MediaView and AudioView run the one loop (attachPlaybackLoop) — no bare rAF, no per-frame reporter, no hand-made wrap flag", () => {
    for (const f of ["src/media/MediaView.tsx", "src/media/AudioView.tsx"]) {
      const c = code(f);
      expect(c, f).toContain("attachPlaybackLoop(");
      expect(c, f).toContain("pauseWhileHidden(");
      expect(c, f).not.toMatch(/requestAnimationFrame\(/);
      expect(c, f).not.toMatch(/\bonTime\b|\bfollowSeek\b|\bwrapping\b/);
      expect(c, f).toMatch(/e\.type !== "seekRequest"/); // a seek comes as a clock request, acted on by the driving view only
    }
  });

  it("AudioView: playing is set by the element's events only; the readout and the lit waveform are drawn from the clock", () => {
    const c = code("src/media/AudioView.tsx");
    expect(c).not.toMatch(/setT\(|useState\(0\)/); // no time in React state
    expect(c).not.toMatch(/setPlaying\(\(prev/); // no per-frame read of the element
    expect(c).toMatch(/addEventListener\("play", sync\)/);
    expect((c.match(/useClockDom\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("the Inspector drives clocks.inspector with the setting's autoplay; the fullscreen viewer drives no clock", () => {
    const insp = code("src/inspector/InspectorPanel.tsx");
    expect(insp).toContain('clock="inspector"');
    expect(insp).toContain("autoPlay={inspectorAutoPlay(playback)}");
    expect(code("src/media/Fullscreen.tsx")).not.toMatch(/clock=/);
  });

  it("the Library pane: clock readout and marker, seeks by request", () => {
    const c = code("src/plugins/library/ItemPreview.tsx");
    expect(c).toContain('clock="inspector"');
    expect(c).toContain("useClockDom(");
    expect(c).toContain('clocks.inspector.requestSeek(sec, "library")');
    expect(c).toContain("playhead={{ clock: clocks.inspector, sourceId: item.id }}");
    expect(c).toContain('data-surface="library.preview"'); // the key router's gate greps it too (L7a)
    const rd = code("src/inspector/RangeDual.tsx");
    expect(rd).toContain("useClockDom(");
    expect(rd).not.toMatch(/pct\(p\.playhead\)/);
  });

  it("the strip: no per-frame mirror, no echo flag — events, a mapped line clock and a seek request", () => {
    const c = code("src/plugins/studio/CanvasTimelinePanel.tsx");
    expect(c).not.toMatch(/useTimeline\.subscribe|syncing/);
    expect(c).toContain("followInspector(clocks.inspector");
    expect(c).toContain("stripLineClock(clocks.inspector");
    expect(c).toContain("askInspectorSeek(clocks.inspector");
    expect(c).toContain("setLivePlayheadSource(");
    const ed = code("src/plugins/studio/timeline/TimelineEditor.tsx");
    expect(ed).toContain("lineClock");
    expect(ed).toContain("const playheadNow = () => livePlayhead()");
  });

  it("kernel.inspectorPlayback is declared (play | still, default play) and the Settings row writes it through settings.set", () => {
    const w = src("src/state/settingsWiring.ts");
    expect(w).toMatch(/key: "inspectorPlayback",\s*type: "enum",[\s\S]*?options: \["play", "still"\],\s*default: "play"/);
    expect(INSPECTOR_PLAYBACK_KEY).toBe("inspectorPlayback");
    expect(code("src/shell/InterfaceSettings.tsx")).toContain('run("settings.set", { pluginId: "kernel", key: INSPECTOR_PLAYBACK_KEY, value: opt })');
  });
});

describe("the transport clock (source pins, S9)", () => {
  it("Preview: the lease and the invalidation-driven loop — no module driver token, no store write per frame, no React render per media event", () => {
    const c = code("src/plugins/studio/timeline/Preview.tsx");
    expect(c).toContain("armPreviewLoop(");
    expect(c).toContain("driveTransport(");
    expect(c).toContain("useClockEvery(clocks.transport, 0.25)");
    expect(c).not.toMatch(/let driver\b|driver === me/);
    expect(c).not.toMatch(/setTransport\(/);
    expect(c).not.toMatch(/\bbump\(|useState\(/);
    expect(c).not.toMatch(/requestAnimationFrame\(loop\)|useTimeline\.subscribe/);
    expect(c).toContain("v.onseeked = invalidate");
    expect(c).toContain("grader?.subscribe(invalidate)");
    const loop = code("src/plugins/studio/timeline/previewLoop.ts");
    expect(loop).toContain("createDrawLoop(");
    expect(loop).toMatch(/continuing \? "again" : "done"/);
  });

  it("store: livePlayhead is exported; tickTransport publishes and never writes the store — the end is the one commit", () => {
    const c = code("src/plugins/studio/timeline/store.ts");
    expect(c).toMatch(/export function livePlayhead\(/);
    const tick = c.slice(c.indexOf("export function tickTransport("), c.indexOf("export function publishTransport("));
    expect(tick).toContain("l.driver.publish(");
    expect(tick).not.toMatch(/setTransport\(/);
    const end = c.slice(c.indexOf("function endTransport("), c.indexOf("export function tickTransport("));
    expect((end.match(/setTransport\(/g) ?? []).length).toBe(1);
    expect(c).toMatch(/\[s\.activeId\]: livePlayheadOf\(s\)/); // setActive saves the live playhead
  });

  it("commands read livePlayhead() and pause through pauseTransport (the commit); the timeline's line reads the transport clock", () => {
    const c = code("src/plugins/studio/timeline/commands.ts");
    expect(c).not.toMatch(/transport\.playheadSec/);
    expect(c).not.toMatch(/setTransport\(\{ playing: false/);
    expect((c.match(/pauseTransport\(\)/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(code("src/plugins/studio/index.ts")).toContain("pauseTransport()");
    const ed = code("src/plugins/studio/timeline/TimelineEditor.tsx");
    expect(ed).toContain("clocks.transport.subscribe(");
  });
});

describe("the strip follows the Inspector by events", () => {
  const map = stripMapping({ startSec: 10, inSec: 2, speed: 2 });

  it("the mapping: source seconds ↔ timeline seconds through the clip", () => {
    expect(map.toTimeline(2)).toBe(10);
    expect(map.toTimeline(6)).toBe(12);
    expect(map.toSource(12)).toBe(6);
    expect(map.toSource(5)).toBe(2); // before the clip: its In point
  });

  it("pause / seek / ended commit ONCE each; play and every per-frame publish commit nothing; another card commits nothing", () => {
    const clock = createPlayClock("inspector");
    const commits: number[] = [];
    const off = followInspector(clock, "card", map, (tl) => commits.push(tl));
    const d = clock.drive("mediaview:canvas.inspector", "card");
    d.play();
    for (let i = 0; i < 300; i++) d.publish(2 + i / 60); // five seconds of frames
    expect(commits).toEqual([]);
    d.pause();
    expect(commits).toEqual([map.toTimeline(2 + 299 / 60)]);
    d.seeked(4);
    expect(commits).toHaveLength(2);
    expect(commits[1]).toBe(11);
    d.play();
    d.ended();
    expect(commits).toHaveLength(3);
    const other = clock.drive("mediaview:canvas.inspector", "someone-else");
    other.play();
    other.seeked(1);
    other.pause();
    expect(commits).toHaveLength(3);
    off();
  });

  it("a strip seek asks the Inspector once; the Inspector's own commit coming back asks nothing (no echo)", () => {
    const clock = createPlayClock("inspector");
    const asks: ClockEvent[] = [];
    clock.on((e) => void (e.type === "seekRequest" && asks.push(e)));
    const d = clock.drive("mediaview:canvas.inspector", "card");
    d.publish(3); // timeline 10.5
    expect(askInspectorSeek(clock, "card", map, 12)).toBe(true);
    expect(asks).toEqual([{ type: "seekRequest", t: 6, by: "strip" }]);
    d.seeked(6); // the video moved; its seek event commits timeline 12 — which the strip reports as a seek again
    expect(askInspectorSeek(clock, "card", map, 12)).toBe(false);
    expect(askInspectorSeek(clock, "card", map, 12 + SYNC_EPS / 2)).toBe(false);
    expect(askInspectorSeek(clock, "other", map, 14)).toBe(false); // the Inspector plays another card
    expect(asks).toHaveLength(1);
  });

  it("the line clock reads the Inspector in timeline seconds", () => {
    const clock = createPlayClock("inspector");
    const line = stripLineClock(clock, "card", map);
    const d = clock.drive("mv", "card");
    d.play();
    d.publish(4);
    expect(line.sourceId).toBe("card");
    expect(line.clock.get()).toMatchObject({ t: 11, playing: true, sourceId: "card" });
  });

  it("livePlayhead: the live source's time for its document while it has one, else the committed playhead", () => {
    useTimeline.setState((s) => ({ activeId: "doc-a", transport: { ...s.transport, playheadSec: 1.5 } }));
    expect(livePlayhead()).toBe(1.5);
    let live: number | null = 7.25;
    const off = setLivePlayheadSource({ docId: "doc-a", read: () => live });
    expect(livePlayhead()).toBe(7.25);
    live = null; // paused: nothing live to say
    expect(livePlayhead()).toBe(1.5);
    live = 8;
    useTimeline.setState({ activeId: "doc-b" }); // another document is being edited
    expect(livePlayhead()).toBe(1.5);
    useTimeline.setState({ activeId: "doc-a" });
    off();
    expect(livePlayhead()).toBe(1.5);
    // S9: the transport clock while it PLAYS the active document; paused, the commit is the truth
    useTimeline.setState((s) => ({ transport: { ...s.transport, playing: false } }));
    const lease = driveTransport("preview:char", "doc-a");
    expect(livePlayhead()).toBe(1.5);
    useTimeline.setState((s) => ({ transport: { ...s.transport, playing: true, rate: 1 } }));
    lease.driver.publish(4.1234);
    expect(livePlayhead()).toBe(4.123);
    lease.release();
    useTimeline.setState((s) => ({ activeId: null, transport: { ...s.transport, playing: false, rate: 0, playheadSec: 0 } }));
  });
});

describe("the one loop at the media's end, and a hidden document", () => {
  it("a looping window that runs to the media's end wraps to In and plays on — the clock never says pause (no commit per loop)", async () => {
    const el = new FakeMedia();
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    const events: string[] = [];
    clock.on((e) => events.push(e.type));
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 1, outSec: 8 }), loop: () => true, driver: clock.drive("av", "a1") });
    await el.play();
    el.currentTime = 7.96; // the last frame sits a frame before the end: no tick reaches outSec
    r.run();
    el.reachEnd(8);
    await Promise.resolve();
    expect(el.currentTime).toBe(1);
    expect(el.paused).toBe(false);
    expect(clock.get()).toMatchObject({ t: 1, playing: true });
    expect(events).toEqual(["play"]);
    expect(r.pending()).toBe(1); // ticking again
  });

  it("the same end without loop is a real end; a refused play() after the wrap tells the clock it paused", async () => {
    const el = new FakeMedia();
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    const events: string[] = [];
    clock.on((e) => events.push(e.type));
    let loop = false;
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 0, outSec: 5 }), loop: () => loop, driver: clock.drive("av", "a1") });
    await el.play();
    el.reachEnd(5);
    expect(events).toEqual(["play", "pause", "ended"]);
    loop = true;
    await el.play();
    el.refusePlay = true;
    el.reachEnd(5);
    await Promise.resolve();
    await Promise.resolve();
    expect(clock.get().playing).toBe(false);
    expect(events.slice(3)).toEqual(["play", "pause"]);
  });

  it("pauseWhileHidden pauses a playing element while hidden and resumes it — never a pause the user made", () => {
    const el = new FakeMedia();
    const listeners = new Set<() => void>();
    const doc: DocLike & { hidden: boolean } = {
      hidden: false,
      addEventListener: (_t, f) => void listeners.add(f),
      removeEventListener: (_t, f) => void listeners.delete(f),
    };
    const flip = (hidden: boolean) => {
      doc.hidden = hidden;
      for (const f of listeners) f();
    };
    const off = pauseWhileHidden(el, doc);
    void el.play();
    flip(true);
    expect(el.paused).toBe(true);
    flip(false);
    expect(el.paused).toBe(false);
    el.pause(); // the user paused it
    flip(true);
    flip(false);
    expect(el.paused).toBe(true);
    off();
    expect(listeners.size).toBe(0);
  });

  it("the setting reads safely: anything but still is play; still starts nothing, play keeps each kind's default", () => {
    expect(parseInspectorPlayback("still")).toBe("still");
    expect(parseInspectorPlayback(undefined)).toBe("play");
    expect(parseInspectorPlayback("bogus")).toBe("play");
    expect(inspectorAutoPlay("still")).toBe(false);
    expect(inspectorAutoPlay("play")).toBeUndefined();
  });
});
