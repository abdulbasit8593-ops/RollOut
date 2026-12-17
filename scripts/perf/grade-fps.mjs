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
 *   - the video's presented frames (`requestVideoFrameCallback`: how many distinct frames reached the screen against
 *     what the clip owes: its own fps x the seconds);
 *   - the screen's refresh rate (rAF with nothing playing, 1.5 s before the clip starts).
 *
 * It writes out/grade-fps-<date>[-<n>].json: medianFps and p5Fps (the 5th-percentile of the per-second fps, i.e. the
 * slow tail), refreshHz, the video numbers and whether the graded canvas was really on screen. `--assert` passes
 * when medianFps >= 0.95 x refreshHz (exit 1 otherwise).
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

/** the sampler the page runs while the clip plays: rAF deltas + the video's presented frames */
const SAMPLER = String.raw`(async (seconds) => {
  const vids = [...document.querySelectorAll("video")].filter((v) => !v.closest(".react-flow") && !v.paused && v.readyState >= 2);
  const v = vids[0];
  if (!v) return { error: "no video is playing outside the canvas" };
  const deltas = [];
  const stamps = [];
  const media = new Set();
  let presented = 0, total0 = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0, dropped0 = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().droppedVideoFrames : 0;
  let firstPf = null, lastPf = 0;
  let stop = false, last = performance.now();
  const t0 = last;
  const tick = (now) => { deltas.push(now - last); stamps.push(now - t0); last = now; if (!stop) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const onFrame = (_now, md) => { if (firstPf === null) firstPf = md.presentedFrames; lastPf = md.presentedFrames; media.add(md.mediaTime.toFixed(4)); presented++; if (!stop) v.requestVideoFrameCallback(onFrame); };
  v.requestVideoFrameCallback(onFrame);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  stop = true;
  const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  const canvases = [...document.querySelectorAll("canvas")].filter((c) => !c.closest(".react-flow") && c.getBoundingClientRect().width > 50 && getComputedStyle(c).visibility !== "hidden");
  const gl = canvases.filter((c) => { try { return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } });
  const rect = v.getBoundingClientRect();
  return {
    deltas, stamps, presented, presentedFrames: firstPf === null ? 0 : lastPf - firstPf + 1,
    dropped: q ? q.droppedVideoFrames - dropped0 : null, decoded: q ? q.totalVideoFrames - total0 : null, elapsed: (performance.now() - t0) / 1000,
    videoWidth: v.videoWidth, videoHeight: v.videoHeight, shown: { w: Math.round(rect.width), h: Math.round(rect.height) },
    duration: v.duration, loop: v.loop, rate: v.playbackRate,
    glCanvasesOnScreen: gl.length, canvasesOnScreen: canvases.length,
    hidden: document.hidden,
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
    const sorted = [...m.deltas].sort((a, b) => a - b);
    const presentedVideoFps = m.presentedFrames / m.elapsed;
    const decodedVideoFps = m.decoded === null ? null : m.decoded / m.elapsed;
    result = {
      about: "grading frame rate (NFR-PERF-06); see scripts/perf/grade-fps.mjs",
      date: new Date().toISOString(),
      graded: pick.graded,
      adjust: pick.adjust,
      mode: `${args.headed ? "headed-offscreen" : "headless"}-dpr${args.dpr}-prod`,
      seconds: args.seconds,
      refreshHz: round(refresh.fps, 1),
      refreshP50FrameMs: refresh.p50FrameMs,
      medianFps: round(PERCENTILE(perSec, 50), 1),
      p5Fps: round(PERCENTILE(perSec, 5), 1),
      perSecondFps: perSec.map((x) => round(x, 1)),
      frameMs: { p50: round(PERCENTILE(sorted, 50), 2), p95: round(PERCENTILE(sorted, 95), 2), p99: round(PERCENTILE(sorted, 99), 2), max: round(sorted.at(-1), 1), frames: m.deltas.length, over33ms: m.deltas.filter((d) => d > 33).length },
      video: { width: m.videoWidth, height: m.videoHeight, shown: m.shown, loop: m.loop, playbackRate: m.rate, durationSec: round(m.duration, 2), framesPresented: m.presentedFrames, presentedVideoFps: round(presentedVideoFps, 1), decodedVideoFps: round(decodedVideoFps, 1), droppedByDecoder: m.dropped },
      screen: { glCanvasesOnScreen: m.glCanvasesOnScreen, canvasesOnScreen: m.canvasesOnScreen, pageHidden: m.hidden, viewport: `${env.w}x${env.h}@${env.dpr}` },
      browser: env.ua,
      consoleErrors: H.consoleErrors,
    };
    const need = round(0.95 * result.refreshHz, 1);
    result.assert = { rule: "medianFps >= 0.95 x refreshHz", need, pass: result.medianFps >= need };
    mkdirSync(OUT, { recursive: true });
    const day = result.date.slice(0, 10);
    const base = args.tag ? `grade-fps-${day}-${args.tag}` : `grade-fps-${day}`;
    let name = `${base}.json`;
    for (let n = 2; existsSync(join(OUT, name)); n++) name = `${base}-${n}.json`;
    writeFileSync(join(OUT, name), JSON.stringify(result, null, 1));
    log(`wrote ${join(OUT, name)}`);
    log(`median ${result.medianFps} fps, p5 ${result.p5Fps} fps, refresh ${result.refreshHz} Hz; video presented ${result.video.presentedVideoFps} fps (${result.video.framesPresented} frames, ${result.video.droppedByDecoder} dropped), graded canvas on screen: ${m.glCanvasesOnScreen}; ${result.assert.pass ? "PASS" : "FAIL"} (need ${need})`);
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
