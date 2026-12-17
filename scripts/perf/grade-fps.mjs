#!/usr/bin/env node
/**
 * The grading frame-rate bench (NFR-PERF-06: "colour-grade a playing clip at the screen's frame rate").
 *
 * It seeds the bench project (dev server, the app's own modules), grades ONE video card through the real command
 * (`adjust.set`: warm, contrast, saturation, vignette, a red HSL push — so the grade renderer really draws), saves,
 * switches to the PRODUCTION build on the same origin, opens the canvas, clicks that card so the Inspector plays it,
 * and for `--seconds` (10) reads what the page presents:
 *
 *   - the page's frame times (a requestAnimationFrame loop — the same measure as the debug HUD's frame graph:
 *     `PerfSampler.frame` is fed by exactly this loop), folded into fps per second;
 *   - the video's presented frames (`requestVideoFrameCallback`) against what the clip owes: its own fps (the decoder's
 *     totalVideoFrames per media second played) x the media seconds that really passed (a looping clip is fine; a pause is not);
 *   - the grade renderer's own counter `gradeDraws` (src/debug/perf.ts COUNTERS, read through window.__bcvPerf): one
 *     per NEW video frame it drew, so graded frames per presented frame is measured, not inferred from the page rate;
 *   - the screen's refresh rate (rAF with nothing playing, 1.5 s before the clip starts).
 *
 * It writes out/grade-fps-<local date>[-<n>].json: pageMedianFps / pageP5Fps (the page's rAF rate, per-second fps),
 * refreshHz, the video numbers, gradedNewFrames, gradedPerPresented and a one-line `claim` stating what was measured.
 * `--assert` passes only when pageMedianFps >= 0.95 x refreshHz AND gradedPerPresented >= 0.98 AND
 * videoFramesPresented >= 0.95 x videoFramesExpected (exit 1 otherwise). `--no-grade` is the ungraded baseline (no
 * gradedPerPresented rule; its file is named -nograde).
 *
 *   node scripts/perf/grade-fps.mjs                    seed, build, measure 10 s (headed, off-screen: real GPU compositing)
 *   node scripts/perf/grade-fps.mjs --assert           ... and judge it
 *   node scripts/perf/grade-fps.mjs --headless         software compositing (a GPU-blocklisted WebView2); not the default
 *   node scripts/perf/grade-fps.mjs --seconds 10 --tag x --dpr 1 --no-grade   (--no-grade = the ungraded baseline)
 *
 * Own port 5199 (the canvas bench's: never run both), a throwaway Edge profile, never 5173; what it starts it stops.
 * Run it on an idle machine: no builds or tests in parallel.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Harness, OUT, sleep } from "./harness.mjs";

const args = { seconds: 10, headed: true, dpr: 1, tag: null, assert: false, grade: true, browser: "edge", size: 32 };
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i];
  if (k === "--seconds") args.seconds = Number(process.argv[++i]);
  else if (k === "--headless") args.headed = false;
  else if (k === "--headed") args.headed = true;
  else if (k === "--dpr") args.dpr = Number(process.argv[++i]);
  else if (k === "--tag") args.tag = process.argv[++i];
  else if (k === "--assert") args.assert = true;
  else if (k === "--no-grade") args.grade = false;
  else if (k === "--browser") args.browser = process.argv[++i];
  else if (k === "--help" || k === "-h") {
    console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
    process.exit(0);
  } else throw new Error(`unknown flag ${k}`);
}
const log = (...m) => console.log(new Date().toTimeString().slice(0, 8), ...m);
const H = new Harness({ port: 5199, headed: args.headed, dpr: args.dpr, browser: args.browser, log, cacheDir: "scripts/perf/.vite-cache" });

const PERCENTILE = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * s.length)))] : null;
};
const round = (x, d = 2) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);

/** the sampler the page runs while the clip plays: rAF deltas, the video's presented frames (rVFC) and the grade renderer's own counter */
const SAMPLER = String.raw`(async (seconds) => {
  const vids = [...document.querySelectorAll("video")].filter((v) => !v.closest(".react-flow") && !v.paused && v.readyState >= 2);
  const v = vids[0];
  if (!v) return { error: "no video is playing outside the canvas" };
  const perf = window.__bcvPerf;
  if (!perf || !perf.counters.includes("gradeDraws")) return { error: "this build has no gradeDraws counter" };
  const q0 = v.getVideoPlaybackQuality();
  const draws0 = perf.totals().gradeDraws;
  const deltas = [];
  const times = new Set();
  let firstPf = null, lastPf = 0, prevMedia = null, mediaAdvanced = 0, wraps = 0;
  let stop = false, last = performance.now();
  const t0 = last;
  const tick = (now) => { deltas.push(now - last); last = now; if (!stop) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const onFrame = (_now, md) => {
    if (firstPf === null) firstPf = md.presentedFrames;
    lastPf = md.presentedFrames;
    times.add(md.mediaTime.toFixed(4));
    if (prevMedia !== null) { const d = md.mediaTime - prevMedia; if (d >= 0) mediaAdvanced += d; else wraps++; }
    prevMedia = md.mediaTime;
    if (!stop) v.requestVideoFrameCallback(onFrame);
  };
  v.requestVideoFrameCallback(onFrame);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  stop = true;
  const elapsed = (performance.now() - t0) / 1000;
  const q = v.getVideoPlaybackQuality();
  const canvases = [...document.querySelectorAll("canvas")].filter((c) => !c.closest(".react-flow") && c.getBoundingClientRect().width > 50 && getComputedStyle(c).visibility !== "hidden");
  const gl = canvases.filter((c) => { try { return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } });
  const rect = v.getBoundingClientRect();
  return {
    deltas, elapsed, presentedFrames: firstPf === null ? 0 : lastPf - firstPf + 1,
    distinctMediaTimes: times.size, mediaAdvanced, wraps,
    gradeDraws: perf.totals().gradeDraws - draws0,
    dropped: q.droppedVideoFrames - q0.droppedVideoFrames, decoded: q.totalVideoFrames - q0.totalVideoFrames,
    videoWidth: v.videoWidth, videoHeight: v.videoHeight, shown: { w: Math.round(rect.width), h: Math.round(rect.height) },
    duration: v.duration, loop: v.loop, rate: v.playbackRate, endedAtEnd: v.ended, pausedAtEnd: v.paused,
    videoVisibility: getComputedStyle(v).visibility, videoOpacity: getComputedStyle(v).opacity,
    glCanvasesOnScreen: gl.length, canvasesOnScreen: canvases.length, hidden: document.hidden,
  };
})(`;

function perSecondFps(deltas) {
  const out = [];
  let acc = 0, n = 0;
  for (const d of deltas) {
    acc += d;
    n++;
    if (acc >= 1000) {
      out.push((n * 1000) / acc);
      acc = 0;
      n = 0;
    }
  }
  return out;
}

async function main() {
  let result = null;
  try {
    await H.startServer("dev");
    await H.launchBrowser();
    await H.attachPage();
    await H.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const seeded = await H.bootAndSeed({ sizes: [args.size], grid: false });
    await H.loadApp();
    await H.enterProject();
    await H.clickTab(`bench-${args.size}`);
    await sleep(1000);

    // the card: a ready portrait video asset on the seeded canvas; the grade goes on it through the real command
    const pick = await H.evaluate(`(async () => {
      const { canvasStore } = await import("/src/state/canvasStore.ts");
      const ui = await import("/src/commands/ui.ts");
      const ctl = await import("/src/state/controller.ts");
      const cards = canvasStore.getState().nodes.filter((n) => n.type === "asset" && n.data && n.data.kind === "video" && n.data.path);
      const card = cards[0];
      if (!card) return { error: "the seed has no ready video card" };
      ${args.grade ? `const r = await ui.run("adjust.set", { nodeId: card.id, patch: { color: { temp: 35, tint: -10, saturation: 30 }, lightness: { exposure: 10, contrast: 25, highlight: -20, shadow: 15 }, effects: { vignette: 30, clarity: 20 }, hsl: { enabled: true, ranges: { red: { hue: 8, saturation: 20, brightness: -5 } } } } });
      if (!r.ok) return { error: "adjust.set refused: " + JSON.stringify(r.error) };` : ""}
      await ctl.saveNow();
      const stored = canvasStore.getState().nodes.find((n) => n.id === card.id);
      return { id: card.id, graded: !!(stored.data.adjust), adjust: stored.data.adjust ?? null };
    })()`);
    if (pick.error) throw new Error(pick.error);
    log(`card ${pick.id}: graded ${pick.graded}`);
    await sleep(2500);

    await H.switchToProd();
    await H.loadApp();
    await H.enterProject();
    await H.clickTab(`bench-${args.size}`);
    await sleep(1500);

    // fit so the card is mounted, then the refresh rate with nothing playing
    const refresh = await H.bench("measureRefresh(1500)");
    const env = await H.evaluate(`({ ua: navigator.userAgent, dpr: devicePixelRatio, w: innerWidth, h: innerHeight, build: window.__bcvPerf ? window.__bcvPerf.build : null })`);
    log(`refresh: ${refresh.fps} fps (p50 frame ${refresh.p50FrameMs} ms); ${env.w}x${env.h} @${env.dpr}; build ${env.build}`);

    // click the card (the user's path) until the Inspector plays it
    let selected = false;
    for (let attempt = 0; attempt < 3 && !selected; attempt++) {
      const at = await H.bench(`safePoint(${JSON.stringify(pick.id)})`);
      if (!at) {
        await sleep(500);
        continue;
      }
      await H.mouseMove(at);
      await sleep(60);
      await H.mouseDown(at);
      await H.mouseUp(at);
      await H.mouseMove({ x: 5, y: 5 });
      for (let i = 0; i < 40 && !selected; i++) {
        selected = (await H.bench("playingOutside()")).count > 0;
        if (!selected) await sleep(200);
      }
    }
    if (!selected) throw new Error("the Inspector never played the clicked card (is the card on screen in the prod build? safePoint found " + JSON.stringify(await H.bench(`safePoint(${JSON.stringify(pick.id)})`)) + ")");
    await sleep(1500); // the grade's first bakes and the decoder settle

    const m = await H.evaluate(`${SAMPLER}${args.seconds})`, (args.seconds + 60) * 1000);
    if (m.error) throw new Error(m.error);
    const perSec = perSecondFps(m.deltas);
    const sorted = [...m.deltas].sort((x, y) => x - y);
    const clipFps = m.decoded / m.mediaAdvanced; // the decoder's own frame count (totalVideoFrames) per media second that passed
    const expected = clipFps * m.mediaAdvanced * 1; // the frames the clip owes for the media time that really passed
    const video = {
      width: m.videoWidth, height: m.videoHeight, shown: m.shown, durationSec: round(m.duration, 2), playbackRate: m.rate,
      clipFps: round(clipFps, 2), distinctMediaTimesSeen: m.distinctMediaTimes, decodedFrames: m.decoded, mediaSecondsPlayed: round(m.mediaAdvanced, 2),
      loops: m.wraps, ended: m.endedAtEnd, pausedAtEnd: m.pausedAtEnd,
      videoFramesExpected: round(expected, 1), videoFramesPresented: m.presentedFrames,
      presentedPerExpected: round(m.presentedFrames / expected, 4), droppedByDecoder: m.dropped, decoded: m.decoded,
    };
    const pageMedianFps = round(PERCENTILE(perSec, 50), 1);
    result = {
      about: "grading frame rate (NFR-PERF-06); see scripts/perf/grade-fps.mjs",
      date: new Date().toISOString(),
      graded: pick.graded,
      adjust: pick.adjust,
      mode: `${args.headed ? "headed-offscreen" : "headless"}-dpr${args.dpr}-prod`,
      seconds: args.seconds,
      refreshHz: round(refresh.fps, 1),
      refreshP50FrameMs: refresh.p50FrameMs,
      pageMedianFps,
      pageP5Fps: round(PERCENTILE(perSec, 5), 1),
      perSecondPageFps: perSec.map((x) => round(x, 1)),
      pageFrameMs: { p50: round(PERCENTILE(sorted, 50), 2), p95: round(PERCENTILE(sorted, 95), 2), p99: round(PERCENTILE(sorted, 99), 2), max: round(sorted.at(-1), 1), frames: m.deltas.length, over33ms: m.deltas.filter((x) => x > 33).length },
      video,
      gradedNewFrames: m.gradeDraws,
      gradedPerPresented: round(m.gradeDraws / Math.max(1, m.presentedFrames), 4),
      screen: { glCanvasesOnScreen: m.glCanvasesOnScreen, canvasesOnScreen: m.canvasesOnScreen, videoElementVisibility: m.videoVisibility, videoElementOpacity: m.videoOpacity, pageHidden: m.hidden, viewport: `${env.w}x${env.h}@${env.dpr}` },
      browser: env.ua,
      consoleErrors: H.consoleErrors,
    };
    const needFps = round(0.95 * result.refreshHz, 1);
    const checks = {
      pageMedianFps: { need: needFps, got: pageMedianFps, pass: pageMedianFps >= needFps },
      videoFramesPresented: { need: round(0.95 * expected, 1), got: m.presentedFrames, pass: m.presentedFrames >= 0.95 * expected },
      playedWholeWindow: { got: !m.pausedAtEnd && m.mediaAdvanced > 0, pass: !m.pausedAtEnd && m.mediaAdvanced > 0 },
      ...(pick.graded ? { gradedPerPresented: { need: 0.98, got: result.gradedPerPresented, pass: result.gradedPerPresented >= 0.98 } } : {}),
    };
    result.assert = { rule: "pageMedianFps >= 0.95 x refreshHz AND gradedPerPresented >= 0.98 AND videoFramesPresented >= 0.95 x videoFramesExpected (and the clip played the whole window)", checks, pass: Object.values(checks).every((c) => c.pass) };
    result.claim = pick.graded
      ? `In a ${result.seconds} s window with a graded clip playing in the Inspector, the page ran at ${pageMedianFps} fps against a ${result.refreshHz} Hz screen, the grade renderer drew ${m.gradeDraws} new frames for ${m.presentedFrames} presented video frames (${result.gradedPerPresented} per frame), and the video presented ${m.presentedFrames} of ${round(expected, 0)} frames its ${video.clipFps} fps owed. The clip's own rate is ${video.clipFps} fps, so this does not claim a screen-rate clip.`
      : `UNGRADED BASELINE: the page ran at ${pageMedianFps} fps against a ${result.refreshHz} Hz screen while the clip played with no grade; the video presented ${m.presentedFrames} of ${round(expected, 0)} frames. Nothing here is graded (gradeDraws ${m.gradeDraws}).`;
    mkdirSync(OUT, { recursive: true });
    const dt = new Date();
    const day = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`; // the LOCAL date
    const base = args.tag ? `grade-fps-${day}-${args.tag}` : args.grade ? `grade-fps-${day}` : `grade-fps-${day}-nograde`;
    let name = `${base}.json`;
    for (let n = 2; existsSync(join(OUT, name)); n++) name = `${base}-${n}.json`;
    writeFileSync(join(OUT, name), JSON.stringify(result, null, 1));
    log(`wrote ${join(OUT, name)}`);
    log(result.claim);
    log(`assert ${result.assert.pass ? "PASS" : "FAIL"}: ${JSON.stringify(checks)}`);
  } finally {
    await H.close();
  }
  if (args.assert && result) process.exit(result.assert.pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  H.killAll();
  process.exit(1);
});
