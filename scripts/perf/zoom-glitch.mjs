#!/usr/bin/env node
/**
 * The zoom-glitch probe: does a long zoom gesture starve the GPU so the app's chrome (the Inspector, the
 * tab strip, the docks) flashes black?
 *
 * It seeds the bench canvases, opens bench-400 with the panels open, zooms deep in, then runs CONTINUOUS
 * Ctrl+wheel zoom sweeps (deep in -> far out -> deep in, no pause, so the moving hint stays on for the whole
 * gesture) while it:
 *   - screencasts every frame and measures, in each one, how much of the Inspector's area is near-black
 *     (a frame whose Inspector region is mostly black = the glitch the owner saw);
 *   - samples per animation frame whether `is-moving` is on and the zoom, so the drift of the zoom away from
 *     the zoom the layer was made at is known;
 *   - traces cc / gpu / viz and counts the tile manager's out-of-memory signals.
 *
 *   node scripts/perf/zoom-glitch.mjs [--dpr 2] [--prod] [--headed] [--tag name] [--sweeps 3] [--deep 1.6] [--far 0.25]
 *
 * Own port 5197, a throwaway Edge profile, everything it starts is stopped at the end; never port 5173.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Harness, OUT, MOD_CTRL, sleep } from "./harness.mjs";

const args = { dpr: 2, prod: false, headed: false, tag: "zoom-glitch", sweeps: 3, deep: 1.6, far: 0.25, n: 400 };
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i];
  const v = () => process.argv[++i];
  if (k === "--dpr") args.dpr = Number(v());
  else if (k === "--prod") args.prod = true;
  else if (k === "--headed") args.headed = true;
  else if (k === "--tag") args.tag = v();
  else if (k === "--sweeps") args.sweeps = Number(v());
  else if (k === "--deep") args.deep = Number(v());
  else if (k === "--far") args.far = Number(v());
  else if (k === "--n") args.n = Number(v());
  else if (k === "--inject-css") args.injectCss = v();
}

const log = (...m) => console.log("[zoom-glitch]", ...m);
const H = new Harness({ port: 5197, headed: args.headed, dpr: args.dpr, injectCss: args.injectCss ?? null, log });
const bench = (call, t) => H.bench(call, t);

/** one pinch event of exactly the zoom factor `f` (zoom factor = exp(-deltaY / 100), src/canvas/gestures.ts) */
const pinch = (at, f) => H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: -100 * Math.log(f) + 0.00013, modifiers: MOD_CTRL });

async function setZoom(at, target) {
  const vp = await bench("viewport()");
  await pinch(at, target / vp[2]);
  await bench("waitStill(300, 30000)", 60000);
}

/** continuous sweeps: deep -> far -> deep, `steps` events each way at 60 Hz, never a pause */
async function sweeps(at) {
  const steps = 90;
  const fOut = Math.pow(args.far / args.deep, 1 / steps);
  let sent = 0;
  for (let r = 0; r < args.sweeps; r++) {
    for (const f of [fOut, 1 / fOut]) {
      for (let k = 0; k < steps; k++) {
        const t0 = performance.now();
        void pinch(at, f);
        sent++;
        const wait = 1000 / 60 - (performance.now() - t0);
        if (wait > 1) await sleep(wait);
      }
    }
  }
  return sent;
}

const PAGE_SAMPLER = `(() => {
  const root = document.querySelector(".react-flow");
  const s = (window.__glitchSamples = []);
  window.__glitchStop = false;
  const t0 = performance.now();
  const tick = () => {
    const vp = window.__bench.viewport();
    s.push([Math.round(performance.now() - t0), root.classList.contains("is-moving") ? 1 : 0, vp ? vp[2] : null]);
    if (!window.__glitchStop) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
})()`;

/** in the page: the share of near-black pixels inside `rect` (CSS px) of a JPEG screencast frame */
const DARK_SHARE = (b64, rect, scale) => `(async () => {
  const img = new Image();
  img.src = "data:image/jpeg;base64,${b64}";
  await img.decode();
  const s = ${scale};
  const r = ${JSON.stringify(rect)};
  const c = new OffscreenCanvas(Math.max(1, Math.round(r.w * s)), Math.max(1, Math.round(r.h * s)));
  const g = c.getContext("2d");
  g.drawImage(img, r.x * s, r.y * s, r.w * s, r.h * s, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let dark = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { n++; if (d[i] + d[i + 1] + d[i + 2] < 12) dark++; }
  return dark / n;
})()`;

async function main() {
  mkdirSync(OUT, { recursive: true });
  let result = null;
  try {
    await H.startServer("dev");
    await H.launchBrowser();
    await H.attachPage();
    const seeded = await H.bootAndSeed({ sizes: [args.n], grid: false, version: 2 });
    if (args.prod) await H.switchToProd();
    await H.loadApp();
    await H.enterProject();
    const canvas = seeded.canvases.find((c) => c.name === `bench-${args.n}`);
    const open = await bench(`openTab(${JSON.stringify(`bench-${args.n}`)}, ${canvas.nodes})`, 180000);
    log(`opened bench-${args.n}: painted ${open.allVisiblePaintedMs} ms`);
    await sleep(1500);
    const at = await bench("canvasCentre()");
    const inspector = await H.evaluate(`(() => { const e = document.querySelector(".insp-group") || document.querySelector(".tools-rail") ; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const chrome = await H.evaluate(`(() => { const e = document.querySelector(".topbar"); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    log(`inspector rect ${JSON.stringify(inspector)}, top bar rect ${JSON.stringify(chrome)}`);
    await setZoom(at, args.deep);
    log(`zoom set to ${(await bench("viewport()"))[2].toFixed(3)}`);

    // screencast + trace + per-frame sampler, then the sweeps
    const frames = [];
    const page = H.page;
    const off = page.on("Page.screencastFrame", (p) => {
      frames.push({ data: p.data, ts: p.metadata.timestamp * 1000 });
      page.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
    });
    const { cdp } = H.browser; // browser-wide tracing: the GPU process's tile work is not the page's
    const traceEvents = [];
    const offTrace = cdp.on("Tracing.dataCollected", (p) => traceEvents.push(...p.value));
    const traceDone = new Promise((res) => {
      const offC = cdp.on("Tracing.tracingComplete", () => {
        offC();
        res();
      });
    });
    await cdp.send("Tracing.start", { traceConfig: { includedCategories: ["cc", "gpu", "viz", "disabled-by-default-cc.debug", "disabled-by-default-cc.debug.scheduler"], recordMode: "recordAsMuchAsPossible" }, transferMode: "ReportEvents" });
    await page.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1 });
    await H.evaluate(PAGE_SAMPLER);
    await sleep(200);
    const tStart = Date.now();
    const sent = await sweeps(at);
    await sleep(800);
    await H.evaluate("window.__glitchStop = true");
    await page.send("Page.stopScreencast");
    off();
    await cdp.send("Tracing.end");
    await traceDone;
    offTrace();
    const samples = await H.evaluate("window.__glitchSamples");
    log(`sent ${sent} pinch events in ${Date.now() - tStart} ms; ${frames.length} screencast frames; ${traceEvents.length} trace events; ${samples.length} rAF samples`);

    // the drift of the zoom away from the zoom the layer was made at, while the hint is on
    let maxDriftOut = 1;
    let maxDriftIn = 1;
    let base = null;
    let onFrames = 0;
    for (const [, on, z] of samples) {
      if (!on || !z) {
        base = null;
        continue;
      }
      onFrames++;
      if (base === null) base = z;
      maxDriftOut = Math.max(maxDriftOut, base / z);
      maxDriftIn = Math.max(maxDriftIn, z / base);
    }

    // dark share of the Inspector (and the top bar) in every frame
    const scale = args.dpr; // screencast frames are device pixels
    const dark = [];
    for (const f of frames) {
      const ins = inspector ? await H.evaluate(DARK_SHARE(f.data, inspector, scale)) : 0;
      const top = chrome ? await H.evaluate(DARK_SHARE(f.data, chrome, scale)) : 0;
      dark.push({ ts: f.ts, ins, top });
    }
    const glitch = dark.filter((d) => d.ins > 0.5 || d.top > 0.5);
    const shotDir = join(OUT, "shots");
    mkdirSync(shotDir, { recursive: true });
    const worst = [...dark].map((d, i) => ({ ...d, i })).sort((a, b) => b.ins + b.top - (a.ins + a.top)).slice(0, 3);
    for (const w of worst) writeFileSync(join(shotDir, `${args.tag}-dpr${args.dpr}-worst-${w.i}.jpg`), Buffer.from(frames[w.i].data, "base64"));

    // trace: the tile manager's memory signals
    const names = new Map();
    for (const e of traceEvents) {
      if (/memory|oom|OOM|Memory/.test(e.name)) names.set(e.name, (names.get(e.name) ?? 0) + 1);
    }
    const notEnough = traceEvents.filter((e) => e.args && JSON.stringify(e.args).match(/had_enough_memory[^,]*false|"oom":true|memory_limit_exceeded/)).length;
    const assignArgs = traceEvents.filter((e) => e.name === "TileManager::AssignGpuMemoryToTiles").slice(0, 3).map((e) => e.args);

    result = {
      tag: args.tag,
      dpr: args.dpr,
      prod: args.prod,
      cards: args.n,
      deep: args.deep,
      far: args.far,
      sweeps: args.sweeps,
      frames: frames.length,
      hintOnFrames: onFrames,
      maxZoomDriftOutWhileOn: Number(maxDriftOut.toFixed(2)),
      maxZoomDriftInWhileOn: Number(maxDriftIn.toFixed(2)),
      glitchFrames: glitch.length,
      worstInspectorDarkShare: Number(Math.max(0, ...dark.map((d) => d.ins)).toFixed(3)),
      worstTopBarDarkShare: Number(Math.max(0, ...dark.map((d) => d.top)).toFixed(3)),
      memoryTraceEvents: Object.fromEntries(names),
      notEnoughMemorySignals: notEnough,
      assignGpuMemoryArgsSample: assignArgs,
      worstShots: worst.map((w) => `scripts/perf/out/shots/${args.tag}-dpr${args.dpr}-worst-${w.i}.jpg`),
    };
    writeFileSync(join(OUT, `${args.tag}-dpr${args.dpr}.json`), JSON.stringify(result, null, 1));
    log(JSON.stringify(result, null, 1));
  } finally {
    await H.close();
  }
  return result;
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
