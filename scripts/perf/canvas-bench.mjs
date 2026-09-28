#!/usr/bin/env node
/**
 * Canvas benchmark for B-Roll Canvas — the release gate. See scripts/perf/README.md.
 *
 *   node scripts/perf/canvas-bench.mjs                              headless dev, N = 100,400 -> out/baseline.json
 *   node scripts/perf/canvas-bench.mjs --prod --tag x --append      the production build, appended to out/x.json
 *   node scripts/perf/canvas-bench.mjs --prod --assert R            measure, then judge against thresholds.json "R" (exit 1 on a miss)
 *   node scripts/perf/canvas-bench.mjs --check out/x.json --assert R    judge a stored result, run nothing
 *
 * Flags
 *   --sizes 100,400      card counts (one seeded canvas each; seed v2 — every node type)
 *   --headed             a real (off-screen) window instead of headless — real GPU compositing
 *   --dpr 1              device scale factor (2 ≈ a 4K screen at 200 %)
 *   --prod               measure a production build (vite build + vite preview) instead of the dev server
 *   --no-gpu             software raster + compositing (--disable-gpu): a GPU-blocklisted WebView2
 *   --idle 12000         the idle time (ms) before the "after idle" pans
 *   --browser edge|chrome
 *   --tag last           output file name: out/<tag>.json (the default "last" is git-ignored; the committed baselines are never a default target)
 *   --append             add this run to out/<tag>.json instead of overwriting it (one run per mode)
 *   --compare <file>     print this run next to a run of the same mode in <file>
 *   --assert <profile>   judge the run against scripts/perf/thresholds.json profiles.<profile>; exit 1 on any miss
 *   --check <file>       with --assert: judge every run stored in <file> instead of measuring
 *   --baseline <file>    the results file ratio rules compare with (default out/baseline-v2.json)
 *   --flags k=v,k2       window.__bcvFlags = { k: "v", k2: true } in every page (A/B a switch without a rebuild)
 *   --inject-css "css"   add a stylesheet to every page load (A/B an idea without editing src/)
 *   --seed 1             the first bench's canvases (no notes / references / piles / extras band / thumbnails): reproduces out/baseline.json
 *   --skip-grid          skip the wide-grid scenarios (g_*)
 *   --no-profile         skip the CPU-profile + trace pass
 *   --no-backfill        skip j_backfill
 *   --keep-profile-dir   keep the throwaway browser profile (debugging)
 *   --remake-media       re-record the clips / images in scripts/perf/out/media
 *   --save-trace         keep the raw traces (out/*.trace.json; open them in DevTools > Performance)
 *   --only a,b           run only these scenarios (the cold open always runs): an iteration aid; a gate judges a full run
 *
 * No dependencies: Node's global WebSocket + fetch, a tiny CDP client (cdp.mjs).
 * The browser gets a THROWAWAY --user-data-dir under the OS temp folder; the Vite
 * server is our own on port 5199 (never the user's 5173). Everything this script
 * starts, it stops.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Harness, HERE, ROOT, OUT, SHOTS, START_VIEW, MOD_CTRL, sleep } from "./harness.mjs";
import { evaluateProfile, printVerdicts, resolveProfile } from "./assert.mjs";

const PORT = 5199;

/* ------------------------------------------------------------------ args */

function parseFlags(s) {
  const o = {};
  for (const part of String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const [k, v] = part.split("=");
    o[k] = v === undefined ? true : v === "true" ? true : v === "false" ? false : Number.isFinite(Number(v)) ? Number(v) : v;
  }
  return o;
}

function parseArgs(argv) {
  const a = { sizes: [100, 400], headed: false, dpr: 1, prod: false, noGpu: false, idle: 12000, browser: "edge", tag: "last", append: false, compare: null, profile: true, backfill: true, keepProfileDir: false, remakeMedia: false, saveTrace: false, injectCss: null, flags: {}, flagsRaw: null, skipGrid: false, profileScenarios: [], traceScenarios: [], only: null, seedVersion: 2, assert: null, check: null, baseline: join(OUT, "baseline-v2.json") };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === "--sizes") a.sizes = v().split(",").map(Number).filter((n) => n > 0);
    else if (k === "--headed") a.headed = true;
    else if (k === "--dpr") a.dpr = Number(v());
    else if (k === "--prod") a.prod = true;
    else if (k === "--no-gpu") a.noGpu = true;
    else if (k === "--idle") a.idle = Number(v());
    else if (k === "--browser") a.browser = v();
    else if (k === "--tag") a.tag = v();
    else if (k === "--append") a.append = true;
    else if (k === "--compare") a.compare = v();
    else if (k === "--assert") a.assert = v();
    else if (k === "--check") a.check = v();
    else if (k === "--baseline") a.baseline = v();
    else if (k === "--no-profile") a.profile = false;
    else if (k === "--no-backfill") a.backfill = false;
    else if (k === "--keep-profile-dir") a.keepProfileDir = true;
    else if (k === "--remake-media") a.remakeMedia = true;
    else if (k === "--save-trace") a.saveTrace = true;
    else if (k === "--inject-css") a.injectCss = v();
    else if (k === "--flags") {
      a.flagsRaw = v();
      a.flags = parseFlags(a.flagsRaw);
    } else if (k === "--skip-grid") a.skipGrid = true;
    else if (k === "--profile-scenarios") a.profileScenarios = v().split(",").filter(Boolean);
    else if (k === "--trace-scenarios") a.traceScenarios = v().split(",").filter(Boolean);
    else if (k === "--only") a.only = v().split(",").filter(Boolean);
    else if (k === "--seed") a.seedVersion = Number(v());
    else if (k === "--help" || k === "-h") {
      console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0]);
      process.exit(0);
    } else throw new Error(`unknown flag ${k}`);
  }
  return a;
}
const args = parseArgs(process.argv.slice(2));

/** e.g. dev-headless-dpr1 / prod-headless-dpr2-nogpu / prod-headed-dpr1-css: runs of the same mode are comparable */
const modeName = () => `${args.prod ? "prod" : "dev"}-${args.headed ? "headed" : "headless"}-dpr${args.dpr}${args.noGpu ? "-nogpu" : ""}${args.injectCss ? "-css" : ""}${args.flagsRaw ? `-flags[${args.flagsRaw}]` : ""}${args.seedVersion !== 2 ? `-seed${args.seedVersion}` : ""}`;

const log = (...m) => console.log(`[bench ${new Date().toISOString().slice(11, 19)}]`, ...m);

const H = new Harness({ port: PORT, headed: args.headed, dpr: args.dpr, noGpu: args.noGpu, browser: args.browser, flags: args.flags, injectCss: args.injectCss, keepProfileDir: args.keepProfileDir, log });
const bench = (call, timeoutMs) => H.bench(call, timeoutMs);

/* ------------------------------------------------------------------ input */

/** fire `fn(k)` at `hz` for `durationMs` without waiting for each ack (a touchpad does not wait either); at most 12 in flight */
async function paced(durationMs, hz, fn) {
  const period = 1000 / hz;
  const t0 = performance.now();
  const inflight = [];
  let k = 0;
  for (;;) {
    const target = t0 + k * period;
    if (target - t0 >= durationMs) break;
    const wait = target - performance.now();
    if (wait > 1) await sleep(wait);
    inflight.push(fn(k).catch(() => {}));
    k++;
    if (inflight.length > 12) await inflight.shift();
  }
  await Promise.all(inflight);
  return { sent: k, wallMs: Math.round(performance.now() - t0) };
}

/** a circular two-finger pan: two full loops in 3 s, radius 450 px — ends where it started, stays over the cards */
function panGesture(at, durationMs = 3000) {
  const hz = 60;
  const period = 1500;
  const R = 450;
  const dt = 1000 / hz;
  const w = (2 * Math.PI) / period;
  return paced(durationMs, hz, (k) => {
    const t = k * dt;
    const dx = -R * w * Math.sin(w * t) * dt;
    const dy = R * w * Math.cos(w * t) * dt;
    return H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: Math.round(dx * 10) / 10, deltaY: Math.round(dy * 10) / 10 });
  });
}

/** pinch-style Ctrl+wheel: in ×2, back out, out ×0.4 (crosses the LOD threshold), back in — ends at the start zoom */
function zoomGesture(at, durationMs = 3000) {
  const hz = 60;
  const quarter = Math.round((durationMs / 4) * (hz / 1000));
  return paced(durationMs, hz, (k) => {
    const phase = Math.floor(k / quarter);
    const dy = [-1.5, 1.5, 1.9, -1.9][Math.min(3, phase)] + 0.0001 * (k % 2); // non-integer = a pinch, not a notch
    return H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: dy, modifiers: MOD_CTRL });
  });
}

/** a pinch OUT from `hi` to `lo` (below both LOD thresholds), HOLD (a settle-time LOD flips), back IN to `hi`, hold — `rounds` times */
async function zoomSweep(at, { lo = 0.2, hi = 0.6, rounds = 2, holdMs = 600 } = {}) {
  const steps = 40;
  const dy = (100 * Math.log(hi / lo)) / steps + 0.00013; // never an integer: an integer >= 40 reads as a mouse notch
  const wheel = (d) => H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: d, modifiers: MOD_CTRL });
  let sent = 0;
  for (let r = 0; r < rounds; r++) {
    sent += (await paced((steps * 1000) / 60, 60, () => wheel(dy))).sent;
    await sleep(holdMs);
    sent += (await paced((steps * 1000) / 60, 60, () => wheel(-dy))).sent;
    await sleep(holdMs);
  }
  return { sent, lo, hi, rounds };
}

/** a card drag: press on the card, a 2 s loop of radius 110 px at 60 Hz, release 40 px right of the start */
async function dragGesture(from, durationMs = 2000) {
  const hz = 60;
  const R = 110;
  const w = (2 * Math.PI) / durationMs;
  await H.mouseMove(from);
  await H.mouseDown(from);
  const r = await paced(durationMs, hz, (k) => {
    const t = (k * 1000) / hz;
    const x = from.x + R * Math.sin(w * t) + (40 * t) / durationMs;
    const y = from.y + R * (1 - Math.cos(w * t)) * 0.5;
    return H.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
  });
  const end = { x: from.x + 40, y: from.y };
  await H.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: end.x, y: end.y, button: "left", buttons: 1 });
  await H.mouseUp(end);
  return { ...r, end };
}

/* ------------------------------------------------------------------ measurement */

const METRIC_KEYS = ["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "LayoutCount", "RecalcStyleCount"];

async function metrics() {
  const { metrics: m } = await H.page.send("Performance.getMetrics");
  const o = {};
  for (const x of m) o[x.name] = x.value;
  return o;
}
function metricDelta(a, b) {
  const d = {};
  for (const k of METRIC_KEYS) {
    const v = (b[k] ?? 0) - (a[k] ?? 0);
    d[k.endsWith("Duration") ? `${k}Ms` : k] = k.endsWith("Duration") ? Math.round(v * 1000) : v;
  }
  d.JSHeapUsedMb = Math.round((b.JSHeapUsedSize ?? 0) / 1048576);
  d.Nodes = b.Nodes;
  return d;
}

/** the app's counters between two readings: the deltas and the per-second rates over `ms` */
function counterDelta(a, b, ms) {
  if (!a || !b) return null;
  const delta = {};
  const perSec = {};
  for (const k of Object.keys(b.totals)) {
    delta[k] = b.totals[k] - (a.totals[k] ?? 0);
    perSec[k] = ms > 0 ? Math.round((delta[k] * 10000) / ms) / 10 : 0;
  }
  return { build: b.build, delta, perSec, ms: Math.round(ms) };
}

/**
 * run `body` (the input) between a page sampler start/stop; for a gesture (`settle`), the recording
 * continues until the viewport has stopped moving — `lagAfterInputMs` = how long the canvas kept
 * catching up after the LAST input event (0-ish on a smooth canvas; seconds on a choking one).
 * The app's declared counters are read around it (`counters`).
 */
async function measured(label, body, { settle = true, tailMs = 0 } = {}) {
  const m0 = await metrics();
  const c0 = await H.counters();
  await bench(`start(${JSON.stringify(label)})`);
  const t0 = performance.now();
  const input = await body();
  let lagAfterInputMs = null;
  if (settle) lagAfterInputMs = await bench("waitStill(400, 30000)", 60000);
  if (tailMs) await sleep(tailMs);
  const frames = await bench("stop()");
  const ms = performance.now() - t0;
  const c1 = await H.counters();
  const m1 = await metrics();
  const { frameDeltas, ...rest } = frames;
  return { ...rest, input, lagAfterInputMs, cdp: metricDelta(m0, m1), counters: counterDelta(c0, c1, ms), frameDeltasHead: frameDeltas.slice(0, 2000) };
}

/** open a canvas tab (timed by the page probe), then keep reading the counters until `windowMs` after the click */
async function openMeasured(name, nodes, windowMs = 10000) {
  const c0 = await H.counters();
  const t0 = Date.now();
  const r = await bench(`openTab(${JSON.stringify(name)}, ${nodes})`, 180000);
  const cOpen = await H.counters();
  const rest = windowMs - (Date.now() - t0);
  if (rest > 0) await sleep(rest);
  const c1 = await H.counters();
  r.counters = { open: counterDelta(c0, cOpen, Date.now() - t0), window: counterDelta(c0, c1, windowMs), windowMs };
  return r;
}

/**
 * Put the view back EXACTLY where the canvas document opens (x, y, zoom) with real input: one pinch
 * event of the exact size (zoom factor = exp(-deltaY / 100), src/canvas/gestures.ts), then plain-wheel
 * pans (a pan moves the view by exactly its delta). Every scenario starts from the same view.
 */
async function restoreViewport(target, tries = 3) {
  const at = await bench("canvasCentre()");
  for (let i = 0; i < tries; i++) {
    let vp = await bench("viewport()");
    if (!vp) return null;
    if (Math.abs(Math.log(vp[2] / target.zoom)) > 0.0005) {
      const dy = 100 * Math.log(vp[2] / target.zoom) + 0.00013; // never an integer: an integer >= 40 reads as a mouse notch
      await H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: dy, modifiers: MOD_CTRL });
      await bench("waitStill(300, 30000)", 60000);
      vp = await bench("viewport()");
    }
    let dx = vp[0] - target.x;
    let dy = vp[1] - target.y;
    while (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      const sx = Math.max(-400, Math.min(400, dx));
      const sy = Math.max(-400, Math.min(400, dy));
      await H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: Math.round(sx * 100) / 100, deltaY: Math.round(sy * 100) / 100 });
      dx -= sx;
      dy -= sy;
    }
    await bench("waitStill(300, 30000)", 60000);
    vp = await bench("viewport()");
    if (Math.abs(vp[0] - target.x) < 2 && Math.abs(vp[1] - target.y) < 2 && Math.abs(vp[2] / target.zoom - 1) < 0.002) return vp;
  }
  return bench("viewport()");
}

/** a picture of the whole page (what the cards look like), out/shots/<tag>-<mode>-<name>.jpg — JPEG: a full-page PNG at DPR 2 is
 *  tens of MB, and a CDP reply that large closes the DevTools socket */
async function snap(name) {
  try {
    const { data } = await H.page.send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
    writeFileSync(join(SHOTS, `${args.tag}-${modeName()}-${name}.jpg`), Buffer.from(data, "base64"));
  } catch {
    /* a picture is a nicety */
  }
}

/** the viewport that shows a whole world box of `w` x `h` (from 0,0) in the pane */
async function fitView(w, h) {
  const c = await bench("canvasCentre()");
  const zoom = Math.min(c.w / w, c.h / h) * 0.97;
  return { x: Math.round((c.w - w * zoom) / 2), y: Math.round((c.h - h * zoom) / 2), zoom: Math.round(zoom * 10000) / 10000 };
}

async function pan(label) {
  const centre = await bench("canvasCentre()");
  await H.mouseMove(centre); // the pointer arrives over the canvas, then the fingers move
  const r = await measured(label, () => panGesture(centre));
  r.pane = { w: centre.w, h: centre.h };
  return r;
}

async function goNeutral() {
  const p = await bench("neutralPoint()");
  await H.mouseMove(p);
}

/** the initial localStorage (panel state) — restored before every fresh page load, so a scenario that closed panels leaves no trace */
let lsInitial = null;
async function freshLoad() {
  if (lsInitial) await H.evaluate(`window.__bench.lsRestore(${JSON.stringify(lsInitial)})`);
  await H.loadApp();
  await H.enterProject();
}

/* -------- hidden window (minimise), with a headless fallback (another tab in front) */

async function hideWindow() {
  const { cdp } = H.browser;
  const page = H.page;
  try {
    const { windowId } = await cdp.send("Browser.getWindowForTarget", { targetId: page.targetId });
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
    await sleep(500);
    const vis = await H.evaluate("document.visibilityState");
    if (vis === "hidden") return { method: "minimise", restore: async () => cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } }) };
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  } catch {
    /* headless has no real window */
  }
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", background: false });
  await cdp.send("Target.activateTarget", { targetId });
  await sleep(300);
  return {
    method: "another tab in front",
    restore: async () => {
      await cdp.send("Target.activateTarget", { targetId: page.targetId });
      await cdp.send("Target.closeTarget", { targetId });
      await page.send("Page.bringToFront");
    },
  };
}

/* -------- CPU profile: the top self-time functions */

function topSelf(profile, n = 15) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const self = new Map();
  const { samples, timeDeltas } = profile;
  for (let i = 0; i < samples.length; i++) {
    const dt = (timeDeltas[i + 1] ?? 0) / 1000; // the delta AFTER a sample is that sample's duration
    const node = byId.get(samples[i]);
    if (!node) continue;
    const cf = node.callFrame;
    const url = (cf.url || "").replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
    const key = `${cf.functionName || "(anonymous)"}  ${url}${url ? `:${cf.lineNumber + 1}` : ""}`;
    self.set(key, (self.get(key) ?? 0) + dt);
  }
  const total = [...self.values()].reduce((s, v) => s + v, 0);
  const rows = [...self.entries()].sort((a, b) => b[1] - a[1]);
  const idle = rows.filter(([k]) => /^\((idle|program)\)/.test(k)).map(([k, ms]) => ({ what: k.trim(), ms: Math.round(ms) }));
  return {
    totalMs: Math.round(total),
    idleAndProgram: idle,
    top: rows
      .filter(([k]) => !/^\((idle|program)\)/.test(k))
      .slice(0, n)
      .map(([k, ms]) => ({ selfMs: Math.round(ms * 10) / 10, pct: Math.round((ms / total) * 1000) / 10, fn: k.split("  ")[0], src: k.split("  ")[1] || "" })),
  };
}

async function profiled(name, body) {
  const page = H.page;
  await page.send("Profiler.enable");
  await page.send("Profiler.setSamplingInterval", { interval: 250 });
  await page.send("Profiler.start");
  const result = await body();
  const { profile } = await page.send("Profiler.stop");
  await page.send("Profiler.disable");
  const file = join(OUT, `${args.tag}-${modeName()}-${name}.cpuprofile`);
  writeFileSync(file, JSON.stringify(profile));
  return { file: file.replace(ROOT + "\\", "").replaceAll("\\", "/"), result, ...topSelf(profile) };
}

/** `--trace-scenarios a,b`: that scenario runs under a trace (kept); `--profile-scenarios a,b`: under a CPU profile (its file and top self-time functions are printed; the numbers are then slightly pessimistic) */
async function maybeProfiled(name, scenario, body) {
  if (args.traceScenarios.includes(scenario)) {
    const keep = args.saveTrace;
    args.saveTrace = true; // --trace-scenarios: that scenario's trace is always kept (out/<tag>-<mode>-<name>.trace.json)
    const t = await traced(name, body);
    args.saveTrace = keep;
    log(`   trace ${scenario}: ${t.events} events`);
    for (const [th, v] of Object.entries(t.threads ?? {})) log(`      ${th}: ${JSON.stringify(v).slice(0, 300)}`);
    return t.result;
  }
  if (!args.profileScenarios.includes(scenario)) return body();
  const p = await profiled(name, body);
  log(`   CPU profile ${scenario}: ${p.file}`);
  for (const t of p.top ?? []) log(`        ${String(t.selfMs).padStart(7)} ms  ${String(t.pct).padStart(5)} %  ${t.fn}  ${t.src}`);
  return p.result;
}

/* -------- trace: where the main thread / compositor / raster / GPU time goes, by event name */

const TRACE_CATEGORIES = ["toplevel", "devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame", "disabled-by-default-devtools.timeline.invalidationTracking", "v8.execute", "blink.user_timing", "cc", "viz", "gpu"];

/** what got invalidated (paint / layout / style) and why, by element — the answer to "what repaints every frame?" */
function invalidations(events) {
  const counts = new Map();
  for (const e of events) {
    if (!/InvalidationTracking$/.test(e.name)) continue;
    const d = e.args?.data ?? {};
    const key = `${e.name.replace("InvalidationTracking", "")} · ${d.reason ?? d.invalidationSet ?? "?"} · ${d.nodeName ?? d.frame ?? "?"}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([what, count]) => ({ count, what }));
}

function traceBreakdown(events) {
  const threadName = new Map();
  const procName = new Map();
  for (const e of events) {
    if (e.ph !== "M") continue;
    if (e.name === "thread_name") threadName.set(`${e.pid}:${e.tid}`, e.args?.name);
    if (e.name === "process_name") procName.set(e.pid, e.args?.name);
  }
  // per thread: complete events (X) + B/E pairs as intervals
  const byThread = new Map();
  const open = new Map();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    let iv = null;
    if (e.ph === "X" && typeof e.dur === "number") iv = { name: e.name, ts: e.ts, dur: e.dur };
    else if (e.ph === "B") {
      if (!open.has(key)) open.set(key, []);
      open.get(key).push(e);
    } else if (e.ph === "E") {
      const b = open.get(key)?.pop();
      if (b) iv = { name: b.name, ts: b.ts, dur: e.ts - b.ts };
    }
    if (!iv) continue;
    if (!byThread.has(key)) byThread.set(key, []);
    byThread.get(key).push(iv);
  }
  // the renderer = the process whose CrRendererMain has the most events
  let renderer = null;
  let most = 0;
  for (const [key, list] of byThread) {
    if (threadName.get(key) === "CrRendererMain" && list.length > most) {
      most = list.length;
      renderer = key.split(":")[0];
    }
  }
  const out = {};
  for (const [key, list] of byThread) {
    const [pid] = key.split(":");
    const tname = threadName.get(key) ?? "?";
    const pname = procName.get(Number(pid)) ?? "?";
    const interesting = (pid === renderer && /CrRendererMain|Compositor|Raster|ImageDecode|ThreadPool|Media/.test(tname)) || /GPU/i.test(pname) || /VizCompositor|CrGpuMain/.test(tname);
    if (!interesting) continue;
    list.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const stack = [];
    let busy = 0;
    for (const iv of list) {
      while (stack.length && stack[stack.length - 1].ts + stack[stack.length - 1].dur <= iv.ts) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent && iv.ts + iv.dur <= parent.ts + parent.dur + 1) parent.selfLeft -= iv.dur;
      else if (!parent) busy += iv.dur;
      iv.selfLeft = iv.dur;
      stack.push(iv);
    }
    const self = new Map();
    for (const iv of list) self.set(iv.name, (self.get(iv.name) ?? 0) + Math.max(0, iv.selfLeft));
    const label = `${pid === renderer ? "renderer" : pname} / ${tname}`;
    const prev = out[label];
    if (prev) {
      prev.busyMs += Math.round(busy / 1000);
      prev.threads++;
      for (const [name, us] of self) prev._self.set(name, (prev._self.get(name) ?? 0) + us);
    } else out[label] = { busyMs: Math.round(busy / 1000), threads: 1, _self: self };
  }
  for (const v of Object.values(out)) {
    v.top = [...v._self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([name, us]) => ({ name, selfMs: Math.round(us / 100) / 10 }));
    delete v._self;
  }
  return out;
}

async function traced(name, body) {
  const { cdp } = H.browser;
  const done = cdp.once("Tracing.tracingComplete", undefined, () => true, 180000);
  await cdp.send("Tracing.start", { traceConfig: { includedCategories: TRACE_CATEGORIES, recordMode: "recordAsMuchAsPossible" }, transferMode: "ReturnAsStream" });
  const result = await body();
  await cdp.send("Tracing.end");
  const { stream } = await done;
  const parts = [];
  for (;;) {
    const r = await cdp.send("IO.read", { handle: stream, size: 1 << 20 });
    parts.push(r.base64Encoded ? Buffer.from(r.data, "base64") : Buffer.from(r.data, "utf8"));
    if (r.eof) break;
  }
  await cdp.send("IO.close", { handle: stream });
  const raw = Buffer.concat(parts).toString("utf8");
  const parsed = JSON.parse(raw);
  const events = Array.isArray(parsed) ? parsed : parsed.traceEvents;
  if (args.saveTrace) writeFileSync(join(OUT, `${args.tag}-${modeName()}-${name}.trace.json`), raw);
  return { result, events: events.length, threads: traceBreakdown(events), invalidations: invalidations(events) };
}

/* -------- hover: what the card shows, frame by frame, plus screencast pictures */

async function hoverProbe(n, kind, skip) {
  const page = H.page;
  await goNeutral();
  await sleep(900);
  const pick = await bench(`pickVideoCard(${JSON.stringify(kind)}, ${JSON.stringify(skip)})`);
  if (!pick) return { skipped: `no ${kind} video card fully in view` };
  skip.push(pick.id);
  const target = { x: pick.rect.x + Math.round(pick.rect.w / 2), y: pick.rect.y + Math.round(pick.rect.h * 0.45) };
  // frame-by-frame DOM state + the frame sampler, pointer enters ~60 ms after the watch starts
  await bench(`start("hover ${kind}")`);
  const watch = bench(`watchNode(${JSON.stringify(pick.id)}, 1600)`);
  await sleep(60);
  // a person's pointer: onto the card, then at once a small move — the hover intent ignores the first move over a card after a
  // gesture (the view reset before every scenario is one), so one synthetic move would never hover a card on the node shell
  await H.mouseMove(target);
  await H.mouseMove({ x: target.x + 3, y: target.y + 2 });
  const states = await watch;
  const frames = await bench("stop()");
  const { frameDeltas, ...frameStats } = frames;
  const firstVideoFrameMs = states.runs.find((r) => r.state === "video-frame")?.fromMs ?? null;

  // pictures of a SECOND card of the same kind (its clip URL not minted yet): a screencast delivers every
  // compositor frame with its real timestamp (captureScreenshot is too slow to catch a 2-frame flash)
  await goNeutral();
  await sleep(900);
  const pick2 = await bench(`pickVideoCard(${JSON.stringify(kind)}, ${JSON.stringify(skip)})`);
  const shots = [];
  if (pick2) {
    skip.push(pick2.id);
    const pad = 14;
    const rect = { x: Math.max(0, pick2.rect.x - pad), y: Math.max(0, pick2.rect.y - pad), width: pick2.rect.w + pad * 2, height: pick2.rect.h + pad * 2 };
    const tgt = { x: pick2.rect.x + Math.round(pick2.rect.w / 2), y: pick2.rect.y + Math.round(pick2.rect.h * 0.45) };
    const got = [];
    const off = page.on("Page.screencastFrame", (p) => {
      got.push({ data: p.data, ts: p.metadata.timestamp * 1000 });
      page.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
    });
    await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
    await sleep(250);
    const watch2 = bench(`watchNode(${JSON.stringify(pick2.id)}, 1500)`);
    await sleep(60);
    const tMove = Date.now();
    await H.mouseMove(tgt);
    await H.mouseMove({ x: tgt.x + 3, y: tgt.y + 2 });
    await sleep(1300);
    await page.send("Page.stopScreencast");
    off();
    const states2 = await watch2;
    const keep = got.filter((f) => f.ts >= tMove - 120 && f.ts <= tMove + 900).slice(0, 40);
    for (let i = 0; i < keep.length; i++) {
      const ms = Math.round(keep[i].ts - tMove);
      const png = await H.evaluate(`window.__bench.crop(${JSON.stringify(keep[i].data)}, ${JSON.stringify(rect)})`);
      const name = `${args.tag}-${modeName()}-hover-n${n}-${kind}-${String(i).padStart(2, "0")}-${ms < 0 ? "m" + -ms : ms}ms.png`;
      writeFileSync(join(SHOTS, name), Buffer.from(png, "base64"));
      shots.push({ file: `scripts/perf/out/shots/${name}`, msAfterPointerEnter: ms });
    }
    await goNeutral();
    return { card: pick, states, firstVideoFrameMs, frames: frameStats, screenshotCard: pick2, screenshotStates: states2, screencastFrames: got.length, shots };
  }
  await goNeutral();
  return { card: pick, states, firstVideoFrameMs, frames: frameStats, shots };
}

/* -------- the new scenarios (seed v2) */

/** i) a video card selected → the Inspector plays it (select = play and loop) → pan: frames + store writes per second */
async function panInspectorPlaying() {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  const pick = (await bench(`pickVideoCard("generated", [])`)) ?? (await bench(`pickVideoCard("asset", [])`));
  if (!pick) return { skipped: "no video card in view" };
  const at = await bench(`safePoint(${JSON.stringify(pick.id)})`);
  if (!at) return { skipped: "no clickable point on the video card" };
  await H.click(at);
  await goNeutral();
  let playing = null;
  for (let i = 0; i < 40; i++) {
    playing = await bench("playingOutside()");
    if (playing.count > 0) break;
    await sleep(200);
  }
  if (!playing || playing.count === 0) {
    await H.key("Escape");
    return { skipped: "the Inspector did not play the selected video within 8 s", card: pick };
  }
  await sleep(1000); // steady playback
  const r = await pan("pan with the Inspector playing");
  r.card = pick;
  r.playingAfter = await bench("playingOutside()");
  await goNeutral();
  await H.key("Escape"); // deselect
  await sleep(500);
  return r;
}

/** l) one generator selected (a live card: its editor mounted) → pan */
async function panLiveGenerator(genTypes) {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  const pick = await bench(`pickCard(${JSON.stringify({ types: genTypes, margin: 8 })})`);
  if (!pick) return { skipped: "no generator fully in view" };
  const at = await bench(`safePoint(${JSON.stringify(pick.id)})`);
  if (!at) return { skipped: "no clickable point on the generator" };
  await H.click(at);
  await goNeutral();
  await sleep(600);
  const selected = await H.evaluate(`!!window.__bench.nodeEl(${JSON.stringify(pick.id)})?.classList.contains("selected")`);
  const r = await pan("pan with a live generator selected");
  r.card = { ...pick, selected };
  await H.key("Escape");
  await sleep(500);
  return r;
}

/** k) drag one image card for 2 s (60 Hz moves), release; frames, script time, counters; Ctrl+Z puts it back */
async function dragCard() {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  let pick = await bench(`pickCard(${JSON.stringify({ types: ["asset"], margin: 140, has: ".asset-image, .card-media[data-kind=image]" })})`);
  if (!pick) pick = await bench(`pickCard(${JSON.stringify({ types: ["asset", "genImage"], margin: 140 })})`);
  if (!pick) return { skipped: "no card with room around it" };
  const at = await bench(`safePoint(${JSON.stringify(pick.id)})`);
  if (!at) return { skipped: "no draggable point on the card" };
  const r = await measured("drag a card", () => dragGesture(at), { settle: false, tailMs: 300 });
  const moved = await H.evaluate(`(() => { const n = window.__bench.nodeEl(${JSON.stringify(pick.id)}); if (!n) return null; const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top) }; })()`);
  await H.key("z", { modifiers: MOD_CTRL });
  await sleep(400);
  const back = await H.evaluate(`(() => { const n = window.__bench.nodeEl(${JSON.stringify(pick.id)}); if (!n) return null; const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top) }; })()`);
  await H.key("Escape");
  r.card = pick;
  r.movedTo = moved;
  r.afterUndo = back;
  r.restored = !!back && Math.abs(back.x - pick.rect.x) <= 2 && Math.abs(back.y - pick.rect.y) <= 2;
  await goNeutral();
  await sleep(500);
  return r;
}

/** g) away to the Studio tab for 3 s and back: what the return re-measures, and the first pan after it */
async function tabReturn() {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  const away = await bench(`viewTab("Studio")`);
  if (away !== true) return { skipped: `no Studio tab (tabs: ${away})` };
  await sleep(3000);
  const c0 = await H.counters();
  const t0 = Date.now();
  const back = await bench(`viewTab("Canvas")`);
  if (back !== true) return { skipped: `no Canvas tab (tabs: ${back})` };
  await H.waitFor("!!document.querySelector('.react-flow') && document.querySelector('.react-flow').getBoundingClientRect().width > 0", 30000, "the canvas to show again");
  const returnMs = Date.now() - t0;
  await sleep(300);
  const r = await pan("first pan after returning from the Studio");
  const c1 = await H.counters();
  r.returnMs = returnMs;
  r.returnCounters = counterDelta(c0, c1, Date.now() - t0);
  return r;
}

/** g) the grid canvas at zoom 0.35 with EVERY panel closed (Ctrl+Space = view.focusWorkflow): the most cards a real screen shows */
async function panFullPane() {
  const ls = await H.evaluate("window.__bench.lsSnapshot()");
  await goNeutral();
  await H.key(" ", { modifiers: MOD_CTRL });
  await sleep(1200);
  const view = { x: 60, y: 60, zoom: 0.35 };
  await restoreViewport(view);
  await goNeutral();
  await sleep(2500); // the settle-time LOD, the pictures decode
  const before = await bench("paintState()");
  await snap("g_pan_z035_full");
  const r = await maybeProfiled("g_pan_z035_full", "g_pan_z035_full", () => pan("pan at zoom 0.35, panels closed"));
  r.view = view;
  r.before = before;
  r.dom = await bench("state()");
  await H.evaluate(`window.__bench.lsRestore(${JSON.stringify(ls)})`);
  return r;
}

/** j) the thumbnails deleted (a canvas made before the picture tier), a fresh open, a pan at once: the back-fill's cost and progress */
async function backfill(n, canvas) {
  const deleted = await bench(`deleteKeys("thumb:")`);
  await freshLoad();
  await sleep(1500);
  await goNeutral();
  const c0 = await H.counters();
  const t0 = Date.now();
  const open = await bench(`openTab(${JSON.stringify(`bench-${n}`)}, ${canvas.nodes})`, 180000);
  await sleep(300);
  const r = await pan("pan during the thumbnail back-fill");
  // the rest of the 20 s: the jobs the pan held run now (idle slices) — their own long tasks, apart from the pan's
  await bench(`start("back-fill after the pan")`);
  const rest = 20000 - (Date.now() - t0);
  if (rest > 0) await sleep(rest);
  const after = await bench("stop()");
  r.idle = { durationMs: after?.durationMs ?? null, longTasks: after?.longTasks ?? null, longestTaskMs: after?.longestTaskMs ?? null, fps: after?.fps ?? null };
  const c1 = await H.counters();
  r.open = { mountedMs: open.mountedMs, allVisiblePaintedMs: open.allVisiblePaintedMs };
  r.deletedThumbs = deleted;
  r.thumbsAfter20s = await bench(`countKeys("thumb:")`);
  r.window = counterDelta(c0, c1, Date.now() - t0);
  await goNeutral();
  await H.clickTab("bench-empty");
  return r;
}

/* ------------------------------------------------------------------ the run */

/** every declared counter of a scenario as metrics: `<name>` = the delta, `<name>PerSec` = the rate */
function flatCounters(c) {
  const o = {};
  if (!c) return o;
  for (const [k, v] of Object.entries(c.delta)) {
    o[k] = v;
    o[`${k}PerSec`] = c.perSec[k];
  }
  return o;
}

function row(n, name, s, notes = "", metrics = {}) {
  const f = s && typeof s.fps === "number" ? s : s?.frames;
  return {
    n,
    scenario: name,
    fps: f?.fps ?? null,
    p50FrameMs: f?.p50FrameMs ?? null,
    p95FrameMs: f?.p95FrameMs ?? null,
    maxFrameMs: f?.maxFrameMs ?? null,
    framesOver50ms: f?.framesOver50ms ?? null,
    longTasks: f?.longTasks ?? null,
    longestTaskMs: f?.longestTaskMs ?? null,
    lagMs: s?.lagAfterInputMs ?? null,
    metrics: { scriptMs: s?.cdp?.ScriptDurationMs ?? null, taskMs: s?.cdp?.TaskDurationMs ?? null, ...flatCounters(s?.counters), ...metrics },
    notes,
  };
}

async function runSize(n, canvas, gridCanvas, types) {
  const res = { cards: n, canvas, scenarios: {} };
  const S = res.scenarios;
  /** --only: a scenario block runs when it holds one of the named scenarios */
  const want = (...keys) => !args.only || keys.some((k) => args.only.includes(k));
  log(`— N=${n}: fresh page load, cold open`);
  await freshLoad();
  await sleep(1500);
  await goNeutral();

  // e) cold open: the first time this page shows the canvas (pictures come from IndexedDB, decode from scratch); counters for 10 s after the click
  const openCold = () => openMeasured(`bench-${n}`, canvas.nodes, 10000);
  if (args.profile && n === Math.max(...args.sizes)) {
    // the FIRST open of this canvas in this browser profile is the slow one — profile it here (adds a little overhead)
    const p = await profiled(`n${n}-open-cold-first`, openCold);
    S.e_open_cold = p.result;
    res.profileOpenColdFirst = { file: p.file, totalMs: p.totalMs, idleAndProgram: p.idleAndProgram, top: p.top };
  } else S.e_open_cold = await openCold();
  S.e_open_cold.state = await bench("state()");
  S.e_open_cold.byType = await bench("nodesByType()");
  log(`   open cold: mounted ${S.e_open_cold.mountedMs} ms, veil down ${S.e_open_cold.veilGoneMs} ms, all visible painted ${S.e_open_cold.allVisiblePaintedMs} ms (${S.e_open_cold.visibleCards} visible); 10 s after: ${JSON.stringify(S.e_open_cold.counters.window?.delta ?? {})}`);
  await snap(`n${n}-open`);

  // a) fresh pan, then the same pan again right away (from the same view)
  if (want("a_pan_fresh", "a2_pan_repeat")) {
  S.a_pan_fresh = await pan("pan fresh");
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(300);
  S.a2_pan_repeat = await pan("pan repeat");
  log(`   pan fresh ${S.a_pan_fresh.fps} fps p95 ${S.a_pan_fresh.p95FrameMs} ms · repeat ${S.a2_pan_repeat.fps} fps p95 ${S.a2_pan_repeat.p95FrameMs} ms`);
  await goNeutral();
  await sleep(1000);
  }

  // c) idle with the page visible and untouched, then pan (the user's case) — BEFORE any zoom
  if (want("c_idle_visible", "c_pan_after_idle")) {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  S.c_idle_visible = await measured("idle visible", () => sleep(args.idle), { settle: false });
  S.c_pan_after_idle = await pan("pan after idle (visible)");
  log(`   idle ${args.idle / 1000}s visible (${S.c_idle_visible.longTasks} long tasks, store/s ${S.c_idle_visible.counters?.perSec.storeUpdates}) -> pan ${S.c_pan_after_idle.fps} fps p95 ${S.c_pan_after_idle.p95FrameMs} ms lag ${S.c_pan_after_idle.lagAfterInputMs} ms`);
  await goNeutral();
  await sleep(1000);
  }

  // d) idle with the window hidden (minimised; headless: another tab in front), come back, pan at once
  if (want("d_pan_after_hidden")) {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  {
    const visBefore = (await H.evaluate("window.__bench.visibilityLog.length")) ?? 0;
    const h = await hideWindow();
    const visHidden = await H.evaluate("document.visibilityState");
    await sleep(args.idle);
    await h.restore();
    await sleep(50);
    const visBack = await H.evaluate("document.visibilityState");
    S.d_pan_after_hidden = await pan("pan after hidden");
    S.d_pan_after_hidden.hide = { method: h.method, visibilityWhileHidden: visHidden, visibilityAfter: visBack, events: (await H.evaluate(`window.__bench.visibilityLog.slice(${visBefore})`)) ?? [] };
    log(`   hidden ${args.idle / 1000}s (${h.method}, page was "${visHidden}") -> pan ${S.d_pan_after_hidden.fps} fps p95 ${S.d_pan_after_hidden.p95FrameMs} ms lag ${S.d_pan_after_hidden.lagAfterInputMs} ms`);
  }
  await goNeutral();
  await sleep(1000);
  }

  // b) pinch zoom in / out across the LOD threshold, then b2) the same pan as a), from the same view
  if (want("b_zoom", "b2_pan_after_zoom")) {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  {
    const centre = await bench("canvasCentre()");
    await H.mouseMove(centre);
    S.b_zoom = await maybeProfiled(`n${n}-b_zoom`, "b_zoom", () => measured("zoom", () => zoomGesture(centre)));
    S.b_zoom.viewAfter = await bench("viewport()");
    log(`   zoom ${S.b_zoom.fps} fps p95 ${S.b_zoom.p95FrameMs} ms (zoom ${S.b_zoom.motion.zoomMin}–${S.b_zoom.motion.zoomMax}) lag ${S.b_zoom.lagAfterInputMs} ms`);
  }
  S.b_zoom.viewRestored = await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(1000);
  S.b2_pan_after_zoom = await pan("pan after zoom");
  log(`   pan after zoom ${S.b2_pan_after_zoom.fps} fps p95 ${S.b2_pan_after_zoom.p95FrameMs} ms lag ${S.b2_pan_after_zoom.lagAfterInputMs} ms`);
  await goNeutral();
  await sleep(1000);
  }

  // b3) zoom sweep 0.6 -> 0.2 (hold) -> 0.6 (hold), twice — the level of detail flips down and up twice; b4) the pan after it
  if (want("b3_zoom_sweep", "b4_pan_after_sweep")) {
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(500);
  {
    const centre = await bench("canvasCentre()");
    await H.mouseMove(centre);
    S.b3_zoom_sweep = await maybeProfiled(`n${n}-b3_zoom_sweep`, "b3_zoom_sweep", () => measured("zoom sweep x2", () => zoomSweep(centre)));
    log(`   zoom sweep ${S.b3_zoom_sweep.fps} fps p95 ${S.b3_zoom_sweep.p95FrameMs} ms max ${S.b3_zoom_sweep.maxFrameMs} (zoom ${S.b3_zoom_sweep.motion.zoomMin}–${S.b3_zoom_sweep.motion.zoomMax}) long tasks ${S.b3_zoom_sweep.longTasks}`);
  }
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(1000);
  S.b4_pan_after_sweep = await pan("pan after sweep");
  log(`   pan after sweep ${S.b4_pan_after_sweep.fps} fps p95 ${S.b4_pan_after_sweep.p95FrameMs} ms lag ${S.b4_pan_after_sweep.lagAfterInputMs} ms`);
  await goNeutral();
  await sleep(1000);
  }

  // e) warm open: away to the empty canvas and back (pictures already have object URLs); counters for 10 s after the click
  if (want("e_open_warm")) {
  await H.clickTab("bench-empty");
  await sleep(1000);
  S.e_open_warm = await openMeasured(`bench-${n}`, canvas.nodes, 20000); // 20 s: the "no save, no poster read after an open" window
  log(`   open warm: mounted ${S.e_open_warm.mountedMs} ms, all visible painted ${S.e_open_warm.allVisiblePaintedMs} ms; 20 s after: ${JSON.stringify(S.e_open_warm.counters.window?.delta ?? {})}`);
  }

  // f) hover a generated video card and an imported video card
  if (want("f_hover_generated", "f_hover_asset")) {
  await restoreViewport(START_VIEW);
  const skip = [];
  S.f_hover_generated = await hoverProbe(n, "generated", skip);
  S.f_hover_asset = await hoverProbe(n, "asset", skip);
  for (const k of ["f_hover_generated", "f_hover_asset"]) {
    const h = S[k];
    if (h.skipped) log(`   ${k}: ${h.skipped}`);
    else log(`   ${k}: first video frame ${h.firstVideoFrameMs} ms after watch start, blank frames ${h.states.blankFrames}, node remounts ${h.states.nodeRemounts}; runs ${h.states.runs.map((r) => `${r.state}@${r.fromMs}`).join(" > ")}`);
  }
  }

  // i) the Inspector playing a selected video while panning; l) a live generator selected while panning
  if (want("i_pan_inspector_playing")) {
  S.i_pan_inspector_playing = await panInspectorPlaying();
  log(`   pan, Inspector playing: ${S.i_pan_inspector_playing.skipped ?? `${S.i_pan_inspector_playing.fps} fps p95 ${S.i_pan_inspector_playing.p95FrameMs} ms, store writes ${S.i_pan_inspector_playing.counters?.perSec.storeUpdates}/s`}`);
  }
  if (want("l_pan_live")) {
  S.l_pan_live = await panLiveGenerator(types.generators);
  log(`   pan, live generator: ${S.l_pan_live.skipped ?? `${S.l_pan_live.fps} fps p95 ${S.l_pan_live.p95FrameMs} ms (selected ${S.l_pan_live.card.selected})`}`);
  }

  // k) a card drag
  if (want("k_drag")) {
  S.k_drag = await dragCard();
  log(`   drag: ${S.k_drag.skipped ?? `${S.k_drag.fps} fps p95 ${S.k_drag.p95FrameMs} ms, script ${S.k_drag.cdp.ScriptDurationMs} ms, store writes ${S.k_drag.counters?.delta.storeUpdates}, undo restored ${S.k_drag.restored}`}`);
  }

  // g) away to the Studio and back
  if (want("g_tab_return")) {
  S.g_tab_return = await tabReturn();
  log(`   tab return: ${S.g_tab_return.skipped ?? `back in ${S.g_tab_return.returnMs} ms, re-measured ${S.g_tab_return.returnCounters?.delta.rfDimensionChanges} nodes, first pan ${S.g_tab_return.fps} fps p95 ${S.g_tab_return.p95FrameMs} ms`}`);
  }
  res.stateAtEnd = await bench("state()");

  // g) the same cards as a WIDE grid (bench-<n>g): zoomed out at 0.30, at the zoom that fits ALL, and at 0.35 with every panel closed
  if (gridCanvas && !args.skipGrid && want("g_open_grid", "g_pan_z03", "g_pan_fit", "g_pan_z035_full")) {
    S.g_open = await bench(`openTab(${JSON.stringify(gridCanvas.name)}, ${gridCanvas.nodes})`, 180000);
    log(`   grid open: mounted ${S.g_open.mountedMs} ms, all visible painted ${S.g_open.allVisiblePaintedMs} ms`);
    await sleep(1500);
    for (const [key, view] of [
      ["g_pan_z03", { x: 60, y: 60, zoom: 0.3 }],
      ["g_pan_fit", await fitView(gridCanvas.grid.worldW, gridCanvas.grid.worldH)],
    ]) {
      if (!want(key)) continue;
      await restoreViewport(view);
      await goNeutral();
      await sleep(2500); // the settle-time LOD, the pictures decode
      const before = await bench("paintState()");
      await snap(`n${n}-${key}`);
      S[key] = await maybeProfiled(`n${n}-${key}`, key, () => pan(`${key}`));
      S[key].view = view;
      S[key].before = before;
      S[key].dom = await bench("state()");
      log(`   ${key} (zoom ${view.zoom}, ${before.visible} cards in view, ${before.domNodes} in the DOM): ${S[key].fps} fps p50 ${S[key].p50FrameMs} p95 ${S[key].p95FrameMs} ms lag ${S[key].lagAfterInputMs} ms`);
      await goNeutral();
      await sleep(800);
    }
    if (want("g_pan_z035_full")) {
    S.g_pan_z035_full = await panFullPane();
    log(`   g_pan_z035_full (panels closed, pane ${S.g_pan_z035_full.pane.w}x${S.g_pan_z035_full.pane.h}, ${S.g_pan_z035_full.before.visible} cards in view): ${S.g_pan_z035_full.fps} fps p95 ${S.g_pan_z035_full.p95FrameMs} ms lag ${S.g_pan_z035_full.lagAfterInputMs} ms`);
    }
  }

  // leave on bench-empty so the next fresh load opens an empty canvas (the next cold open stays cold)
  await goNeutral();
  await H.clickTab("bench-empty");
  await sleep(2500); // the index write + autosave settle
  return res;
}

async function profilePass(n, canvas) {
  // a second cold open (CPU profile) -> pan (trace) -> idle -> pan (trace) -> zoom -> pan (trace) -> pan (CPU profile)
  log(`— profile pass N=${n}`);
  const out = {};
  await freshLoad();
  await sleep(1500);
  await goNeutral();
  out.open_cold_again = await profiled(`n${n}-open-cold-again`, () => bench(`openTab(${JSON.stringify(`bench-${n}`)}, ${canvas.nodes})`, 180000));
  out.open_cold_again.result = { mountedMs: out.open_cold_again.result.mountedMs, allVisiblePaintedMs: out.open_cold_again.result.allVisiblePaintedMs };
  await sleep(2000);
  await restoreViewport(START_VIEW);
  const brief = (r) => ({ fps: r.fps, p95FrameMs: r.p95FrameMs, maxFrameMs: r.maxFrameMs, lagAfterInputMs: r.lagAfterInputMs, wheel: r.wheel, cdp: r.cdp });
  await goNeutral();
  await sleep(1000);
  out.trace_pan_fresh = await traced(`n${n}-pan-fresh`, () => pan("traced pan fresh"));
  out.trace_pan_fresh.result = brief(out.trace_pan_fresh.result);
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(args.idle);
  out.trace_pan_after_idle = await traced(`n${n}-pan-after-idle`, () => pan("traced pan after idle"));
  out.trace_pan_after_idle.result = brief(out.trace_pan_after_idle.result);
  // the zoom (LOD round trip), then the worst pan: traced, then CPU-profiled
  await restoreViewport(START_VIEW);
  {
    const centre = await bench("canvasCentre()");
    await H.mouseMove(centre);
    await zoomGesture(centre);
    await bench("waitStill(400, 30000)", 60000);
  }
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(1000);
  out.trace_pan_after_zoom = await traced(`n${n}-pan-after-zoom`, () => pan("traced pan after zoom"));
  out.trace_pan_after_zoom.result = brief(out.trace_pan_after_zoom.result);
  await restoreViewport(START_VIEW);
  await goNeutral();
  await sleep(1000);
  out.pan_after_zoom = await profiled(`n${n}-pan-after-zoom`, () => pan("profiled pan after zoom"));
  out.pan_after_zoom.result = brief(out.pan_after_zoom.result);
  out.domAfterZoom = await bench("state()");
  await goNeutral();
  await H.clickTab("bench-empty");
  await sleep(2500);
  return out;
}

async function envInfo() {
  const version = await H.browser.cdp.send("Browser.getVersion");
  let gpu = null;
  try {
    const info = await H.browser.cdp.send("SystemInfo.getInfo");
    gpu = {
      devices: (info.gpu.devices || []).map((d) => `${d.deviceString || ""} ${d.driverVersion || ""}`.trim()).filter(Boolean),
      featureStatus: info.gpu.featureStatus,
    };
  } catch (e) {
    gpu = { error: String(e.message ?? e) };
  }
  const view = await H.evaluate("({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent, loaf: window.__bench.hasLoaf, build: window.__bcvPerf ? window.__bcvPerf.build : null })");
  let commit = null;
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT }).toString().trim();
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "src"], { cwd: ROOT }).toString().trim();
    if (dirty) commit += " (src has uncommitted changes)";
  } catch {
    /* not a git checkout */
  }
  return { browser: version.product, headless: !args.headed, dpr: args.dpr, noGpu: args.noGpu, flags: args.flags, viewport: view, gpu, commit };
}

function printTable(rows) {
  const cols = ["n", "scenario", "fps", "p50FrameMs", "p95FrameMs", "maxFrameMs", "framesOver50ms", "longTasks", "longestTaskMs", "notes"];
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? "").length)));
  const line = (vals) => vals.map((v, i) => String(v ?? "").padEnd(w[i])).join("  ");
  console.log(line(cols));
  console.log(w.map((x) => "-".repeat(x)).join("  "));
  for (const r of rows) console.log(line(cols.map((c) => r[c])));
}

/** an open's numbers: painted / mounted, what the open itself did, and what happened in the window after the click */
function openMetrics(o) {
  const w = o.counters?.window?.delta;
  const op = o.counters?.open?.delta;
  return { paintedMs: o.allVisiblePaintedMs, mountedMs: o.mountedMs, windowMs: o.counters?.windowMs ?? null, posterReadsAfterOpen: w?.posterReads ?? null, savesAfterOpen: w?.saves ?? null, contentRevsAfterOpen: w?.contentRevs ?? null, rfDimensionChangesOnOpen: op?.rfDimensionChanges ?? null, storeUpdatesOnOpen: op?.storeUpdates ?? null };
}

function summarize(runs) {
  const rows = [];
  for (const [n, r] of Object.entries(runs)) {
    const S = r.scenarios;
    const N = Number(n);
    const skipped = (k) => (!S[k] ? true : S[k].skipped ? rows.push(row(N, k, null, S[k].skipped)) || true : false);
    const has = (k) => !!S[k];
    rows.push(row(N, "e_open_cold", S.e_open_cold.frames, `mounted ${S.e_open_cold.mountedMs} ms · painted ${S.e_open_cold.allVisiblePaintedMs} ms · ${S.e_open_cold.visibleCards} visible · 10 s after: posterReads ${S.e_open_cold.counters.window?.delta.posterReads ?? "-"} saves ${S.e_open_cold.counters.window?.delta.saves ?? "-"}`, openMetrics(S.e_open_cold)));
    if (has("a_pan_fresh")) rows.push(row(N, "a_pan_fresh", S.a_pan_fresh, `lag ${S.a_pan_fresh.lagAfterInputMs} ms · stepCv ${S.a_pan_fresh.motion.stepCv} · wheels ${S.a_pan_fresh.wheel.received}/${S.a_pan_fresh.input.sent}`));
    if (has("a2_pan_repeat")) rows.push(row(N, "a2_pan_repeat", S.a2_pan_repeat, `lag ${S.a2_pan_repeat.lagAfterInputMs} ms · stepCv ${S.a2_pan_repeat.motion.stepCv}`));
    if (has("c_idle_visible")) rows.push(row(N, "c_idle_visible", S.c_idle_visible, `${args.idle / 1000} s untouched (the idle page itself) · store/s ${S.c_idle_visible.counters?.perSec.storeUpdates ?? "-"} · term/s ${S.c_idle_visible.counters?.perSec.termNotifies ?? "-"}`, {}));
    if (has("c_pan_after_idle")) rows.push(row(N, "c_pan_after_idle", S.c_pan_after_idle, `lag ${S.c_pan_after_idle.lagAfterInputMs} ms · stepCv ${S.c_pan_after_idle.motion.stepCv}`));
    if (has("d_pan_after_hidden")) rows.push(row(N, "d_pan_after_hidden", S.d_pan_after_hidden, `lag ${S.d_pan_after_hidden.lagAfterInputMs} ms · ${S.d_pan_after_hidden.hide.method}, page ${S.d_pan_after_hidden.hide.visibilityWhileHidden}`));
    if (has("b_zoom")) rows.push(row(N, "b_zoom", S.b_zoom, `lag ${S.b_zoom.lagAfterInputMs} ms · zoom ${S.b_zoom.motion.zoomMin}–${S.b_zoom.motion.zoomMax}`));
    if (has("b2_pan_after_zoom")) rows.push(row(N, "b2_pan_after_zoom", S.b2_pan_after_zoom, `lag ${S.b2_pan_after_zoom.lagAfterInputMs} ms · stepCv ${S.b2_pan_after_zoom.motion.stepCv}`));
    if (has("b3_zoom_sweep")) rows.push(row(N, "b3_zoom_sweep", S.b3_zoom_sweep, `lag ${S.b3_zoom_sweep.lagAfterInputMs} ms · zoom ${S.b3_zoom_sweep.motion.zoomMin}–${S.b3_zoom_sweep.motion.zoomMax} · 2 LOD round trips`));
    if (has("b4_pan_after_sweep")) rows.push(row(N, "b4_pan_after_sweep", S.b4_pan_after_sweep, `lag ${S.b4_pan_after_sweep.lagAfterInputMs} ms · stepCv ${S.b4_pan_after_sweep.motion.stepCv}`));
    if (has("e_open_warm")) rows.push(row(N, "e_open_warm", S.e_open_warm.frames, `mounted ${S.e_open_warm.mountedMs} ms · painted ${S.e_open_warm.allVisiblePaintedMs} ms · 20 s after: posterReads ${S.e_open_warm.counters.window?.delta.posterReads ?? "-"} saves ${S.e_open_warm.counters.window?.delta.saves ?? "-"}`, openMetrics(S.e_open_warm)));
    for (const k of ["f_hover_generated", "f_hover_asset"]) {
      const h = S[k];
      if (!h) continue;
      if (h.skipped) rows.push(row(N, k, null, h.skipped));
      else rows.push(row(N, k, h.frames, `1st video frame ${h.firstVideoFrameMs} ms · blank frames ${h.states.blankFrames}/${h.screenshotStates?.blankFrames ?? "-"} · remounts ${h.states.nodeRemounts}`, { blankFrames: Math.max(h.states.blankFrames, h.screenshotStates?.blankFrames ?? 0), firstVideoFrameMs: h.firstVideoFrameMs }));
    }
    if (!skipped("i_pan_inspector_playing")) {
      const s = S.i_pan_inspector_playing;
      rows.push(row(N, "i_pan_inspector_playing", s, `lag ${s.lagAfterInputMs} ms · store writes ${s.counters?.perSec.storeUpdates ?? "-"}/s · playing after: ${s.playingAfter?.count ?? "-"}`));
    }
    if (!skipped("l_pan_live")) rows.push(row(N, "l_pan_live", S.l_pan_live, `lag ${S.l_pan_live.lagAfterInputMs} ms · generator selected ${S.l_pan_live.card.selected}`));
    if (!skipped("k_drag")) {
      const s = S.k_drag;
      rows.push(row(N, "k_drag", s, `script ${s.cdp.ScriptDurationMs} ms · store writes ${s.counters?.delta.storeUpdates ?? "-"} · index builds ${s.counters?.delta.indexBuilds ?? "-"} · undo restored ${s.restored}`, { undoRestored: s.restored ? 1 : 0 }));
    }
    if (!skipped("g_tab_return")) {
      const s = S.g_tab_return;
      rows.push(row(N, "g_tab_return", s, `back in ${s.returnMs} ms · re-measured ${s.returnCounters?.delta.rfDimensionChanges ?? "-"} · lag ${s.lagAfterInputMs} ms`, { rfDimensionChangesOnReturn: s.returnCounters?.delta.rfDimensionChanges ?? null, returnMs: s.returnMs }));
    }
    if (S.g_open) rows.push(row(N, "g_open_grid", S.g_open.frames, `mounted ${S.g_open.mountedMs} ms · painted ${S.g_open.allVisiblePaintedMs} ms`, { paintedMs: S.g_open.allVisiblePaintedMs }));
    for (const k of ["g_pan_z03", "g_pan_fit", "g_pan_z035_full"]) {
      const g = S[k];
      if (g) rows.push(row(N, k, g, `zoom ${g.view.zoom} · pane ${g.pane.w}x${g.pane.h} · ${g.before.visible} in view (${g.before.painted} painted) · ${g.before.domNodes} DOM cards · lag ${g.lagAfterInputMs} ms`, { cardsInView: g.before.visible }));
    }
    if (r.j_backfill) {
      const j = r.j_backfill;
      if (j.skipped) rows.push(row(N, "j_backfill", null, j.skipped));
      else rows.push(row(N, "j_backfill", j, `deleted ${j.deletedThumbs} thumbs · ${j.thumbsAfter20s} back after 20 s · after the pan ${j.idle?.longTasks ?? "-"} long tasks · mediaQueued ${j.window?.delta.mediaQueued ?? "-"} · open painted ${j.open.allVisiblePaintedMs} ms`, { thumbsAfter20s: j.thumbsAfter20s, deletedThumbs: j.deletedThumbs, mediaQueuedIn20s: j.window?.delta.mediaQueued ?? null, idleLongTasks: j.idle?.longTasks ?? null, idleLongestTaskMs: j.idle?.longestTaskMs ?? null }));
    }
  }
  return rows;
}

function compareWith(file, run) {
  if (!existsSync(file)) return log(`compare: ${file} not found`);
  const other = JSON.parse(readFileSync(file, "utf8"));
  // the same mode, else the same mode without the seed / flags / css suffixes (a --seed 1 run against the first baseline), else the first run
  const base = run.meta.mode.replace(/-(seed\d+|flags\[.*\]|css)/g, "");
  const prev = (other.runs ?? []).find((r) => r.meta.mode === run.meta.mode) ?? (other.runs ?? []).find((r) => r.meta.mode === base) ?? (other.runs ?? [])[0];
  if (!prev) return log("compare: no run in that file");
  console.log(`\nCOMPARE with ${file} (${prev.meta.mode}, ${prev.meta.date})  — before -> now`);
  const key = (r) => `${r.n}|${r.scenario}`;
  const before = new Map(prev.summary.map((r) => [key(r), r]));
  for (const r of run.summary) {
    const b = before.get(key(r));
    if (!b) continue;
    console.log(`${String(r.n).padEnd(4)} ${r.scenario.padEnd(24)} fps ${b.fps} -> ${r.fps}   p95 ${b.p95FrameMs} -> ${r.p95FrameMs} ms   max ${b.maxFrameMs} -> ${r.maxFrameMs} ms   long tasks ${b.longTasks} -> ${r.longTasks}`);
  }
}

/** judge runs against a thresholds profile; true = every applicable check passed */
function judge(profileName, runs) {
  const thresholds = JSON.parse(readFileSync(join(HERE, "thresholds.json"), "utf8"));
  const profile = resolveProfile(thresholds, profileName);
  const files = {};
  if (existsSync(args.baseline)) files["baseline-v2"] = JSON.parse(readFileSync(args.baseline, "utf8"));
  // a measured run is judged whatever its mode (a profile with no rule for it FAILS: the wrong mode was run);
  // a stored file of several modes is judged on the modes the profile names, and at least one must be there
  let ok = true;
  let judged = 0;
  for (const run of runs) {
    const verdict = evaluateProfile(profile, run, files);
    if (args.check && verdict.applied === 0) {
      console.log(`\nASSERT ${profileName} on ${run.meta.mode}: not applicable (the profile names no rule for this mode)`);
      continue;
    }
    judged++;
    ok = printVerdicts(profileName, run.meta.mode, verdict) && ok;
  }
  if (judged === 0) {
    ok = false;
    console.log(`\nASSERT ${profileName}: no run of a mode this profile names`);
  }
  console.log(ok ? `\nASSERT ${profileName}: PASS` : `\nASSERT ${profileName}: FAIL`);
  return ok;
}

async function main() {
  if (args.check) {
    if (!args.assert) throw new Error("--check needs --assert <profile>");
    const doc = JSON.parse(readFileSync(args.check, "utf8"));
    process.exit(judge(args.assert, doc.runs ?? []) ? 0 : 1);
  }
  mkdirSync(SHOTS, { recursive: true });
  const mode = modeName();
  log(`mode ${mode}, sizes ${args.sizes.join(",")}, idle ${args.idle} ms`);
  // old screenshots of this mode go (a re-run replaces them)
  for (const f of readdirSync(SHOTS)) if (f.startsWith(`${args.tag}-${modeName()}-hover-`)) rmSync(join(SHOTS, f));

  let run = null;
  try {
    await H.startServer("dev");
    await H.launchBrowser();
    await H.attachPage();
    if (Object.keys(args.flags).length) log(`window.__bcvFlags = ${JSON.stringify(args.flags)}`);
    if (args.injectCss) log(`injecting CSS into every page: ${args.injectCss}`);
    const seeded = await H.bootAndSeed({ sizes: args.sizes, remakeMedia: args.remakeMedia, grid: !args.skipGrid, version: args.seedVersion });
    const types = await H.evaluate(`(async () => { const m = await import("/src/plugins/gen-kit/nodeTypes.ts"); return { generators: [m.generatorTypeId("video"), m.generatorTypeId("image")] }; })()`);

    if (args.prod) await H.switchToProd();

    await H.loadApp();
    await H.enterProject();
    lsInitial = await H.evaluate("window.__bench.lsSnapshot()");
    const refresh = await bench("measureRefresh(1500)");
    const env = await envInfo();
    log(`env: ${env.browser}, viewport ${env.viewport.w}x${env.viewport.h} @${env.viewport.dpr}, build ${env.viewport.build}, rAF ${refresh.fps} fps, gpu ${JSON.stringify(env.gpu.featureStatus?.gpu_compositing ?? env.gpu)}`);

    const runs = {};
    for (const n of args.sizes) {
      const canvas = seeded.canvases.find((c) => c.name === `bench-${n}`);
      runs[n] = await runSize(n, canvas, seeded.canvases.find((c) => c.name === `bench-${n}g`), types);
      const pf = runs[n].profileOpenColdFirst;
      if (pf) {
        log(`   CPU profile of the FIRST cold open: ${pf.file}`);
        for (const t of pf.top.slice(0, 15)) log(`      ${String(t.selfMs).padStart(8)} ms ${String(t.pct).padStart(5)} %  ${t.fn}  ${t.src}`);
      }
    }
    const nMax = Math.max(...args.sizes);
    let profiles = null;
    if (args.profile) {
      profiles = await profilePass(nMax, seeded.canvases.find((c) => c.name === `bench-${nMax}`));
      for (const [k, p] of Object.entries(profiles)) {
        if (p.top) {
          log(`   CPU profile ${k}: ${p.file} (${JSON.stringify({ ...p.result, cdp: undefined })})`);
          for (const t of p.top.slice(0, 15)) log(`      ${String(t.selfMs).padStart(8)} ms ${String(t.pct).padStart(5)} %  ${t.fn}  ${t.src}`);
        } else if (p.threads) {
          log(`   trace ${k}: ${JSON.stringify({ fps: p.result.fps, p95: p.result.p95FrameMs, lag: p.result.lagAfterInputMs })}`);
          for (const [th, v] of Object.entries(p.threads).sort((a, b) => b[1].busyMs - a[1].busyMs)) {
            if (v.busyMs < 50) continue;
            log(`      ${th}: busy ${v.busyMs} ms (${v.threads} thr) - ${v.top.slice(0, 8).map((x) => `${x.name} ${x.selfMs}`).join(" | ")}`);
          }
          for (const inv of (p.invalidations ?? []).slice(0, 8)) log(`      invalidated ${String(inv.count).padStart(6)} x  ${inv.what}`);
        }
      }
    }
    // j) LAST (it deletes the thumbnails): the back-fill on the largest canvas
    if (args.backfill) {
      log(`— j_backfill N=${nMax}: thumbnails deleted, fresh open, pan during the back-fill`);
      runs[nMax].j_backfill = await backfill(nMax, seeded.canvases.find((c) => c.name === `bench-${nMax}`));
      const j = runs[nMax].j_backfill;
      log(`   back-fill: deleted ${j.deletedThumbs}, ${j.thumbsAfter20s} back after 20 s; pan ${j.fps} fps p95 ${j.p95FrameMs} ms, ${j.longTasks} long tasks; after the pan ${j.idle?.longTasks ?? "-"} long tasks (longest ${j.idle?.longestTaskMs ?? "-"} ms); counters ${JSON.stringify(j.window?.delta ?? {})}`);
    }

    const summary = summarize(runs);
    run = {
      meta: { mode, date: new Date().toISOString(), idleMs: args.idle, seed: seeded.seedVersion, sizes: args.sizes, injectCss: args.injectCss, refresh, ...env, seeded, consoleErrors: H.consoleErrors },
      summary,
      runs,
      profiles,
    };
    console.log("\nSUMMARY");
    printTable(summary);
    const file = join(OUT, `${args.tag}.json`);
    let doc = { about: "B-Roll Canvas canvas benchmark — see scripts/perf/README.md", runs: [] };
    if (args.append && existsSync(file)) doc = JSON.parse(readFileSync(file, "utf8"));
    doc.runs = (doc.runs ?? []).filter((r) => r.meta.mode !== mode);
    doc.runs.push(run);
    writeFileSync(file, JSON.stringify(doc, null, 1));
    log(`wrote ${file}`);
    if (args.compare) compareWith(args.compare, run);
  } finally {
    await H.close();
  }
  if (args.assert && run) process.exit(judge(args.assert, [run]) ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  H.killAll();
  process.exit(1);
});
