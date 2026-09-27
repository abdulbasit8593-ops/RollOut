/**
 * The shared half of the bench (canvas-bench.mjs) and the smoke (smoke.mjs):
 * our OWN Vite server on our own port, a browser with a THROWAWAY profile, a
 * page with page-bench.js injected, real input over CDP, the media files and the
 * seed (seed-page.js, through the app's own modules — dev server only).
 *
 * Nothing here touches the user's data or processes: the Vite server is started
 * on `port` (never 5173) with its own dependency cache; the browser profile lives
 * in the OS temp folder and is deleted afterwards; `close()` stops everything
 * this harness started, and only that.
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient } from "./cdp.mjs";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "..", "..");
export const OUT = join(HERE, "out");
export const MEDIA = join(OUT, "media");
export const SHOTS = join(OUT, "shots");
export const PROJECT = "perf-bench";
export const SEED = 1234;
/** the seeded documents' viewport (seed-page.js) */
export const START_VIEW = { x: 60, y: 60, zoom: 0.6 };
export const MOD_CTRL = 2;
export const MOD_SHIFT = 8;

const BROWSERS = {
  edge: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  chrome: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

async function httpOk(url, timeoutMs = 2000) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}

async function waitHttp(url, predicate, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const body = await httpOk(url);
    if (body !== null && predicate(body)) return true;
    await sleep(300);
  }
  return false;
}

const VITE = join(ROOT, "node_modules", "vite", "bin", "vite.js");
const VITE_CONFIG = join(HERE, "vite.perf.config.mjs");
const APP_READY = `!!(document.querySelector('.gate') || document.querySelector('.tabsbar')) && !document.querySelector('.boot')`;

/** a 16-bit mono PCM WAV: a few seconds of voice-like tones (the audio asset card's file; recorded clips carry no sound) */
function makeWav(seconds = 6, rate = 22050) {
  const n = seconds * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const syllable = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.1 * t); // ~3 "words" a second
    const v = syllable * (0.5 * Math.sin(2 * Math.PI * 180 * t) + 0.3 * Math.sin(2 * Math.PI * 360 * t) + 0.15 * Math.sin(2 * Math.PI * 740 * t));
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 12000), 44 + i * 2);
  }
  return buf;
}

/**
 * opts: { port, cacheDir, headed, dpr, noGpu, browser, flags (object for window.__bcvFlags), injectCss, log }
 */
export class Harness {
  constructor(opts) {
    this.o = { headed: false, dpr: 1, noGpu: false, browser: "edge", flags: {}, injectCss: null, log: console.log, cacheDir: "scripts/perf/.vite-cache", ...opts };
    this.origin = `http://localhost:${this.o.port}`;
    this.started = []; // {name, pid} of every process WE started — the only ones we ever stop
    this.server = null;
    this.browser = null;
    this.page = null;
    this.buildDir = null;
    this.consoleErrors = [];
  }

  log(...m) {
    this.o.log(...m);
  }

  /* ------------------------------------------------------------------ vite */

  /** our own server on our port: dev, or preview of `outDir`. A port already serving something is refused (it could be another tree's code). */
  async startServer(kind, outDir) {
    if ((await httpOk(`${this.origin}/`)) !== null) throw new Error(`port ${this.o.port} is already serving something — stop it first (only a server this script started is measured)`);
    const argv = kind === "dev" ? [VITE, "--config", VITE_CONFIG] : [VITE, "preview", "--config", VITE_CONFIG, "--outDir", outDir];
    const env = { ...process.env, BCV_PERF_PORT: String(this.o.port), BCV_PERF_CACHE: this.o.cacheDir };
    const child = spawn(process.execPath, argv, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    this.started.push({ name: `vite ${kind}`, pid: child.pid });
    const ok = await waitHttp(`${this.origin}/`, (b) => b.includes("B-Roll Canvas"), 90000);
    if (!ok) throw new Error(`vite ${kind} did not come up on ${this.o.port}:\n${out}`);
    this.log(`vite ${kind} up on ${this.o.port} (pid ${child.pid})`);
    this.server = child;
    return child;
  }

  stopServer() {
    const child = this.server;
    if (!child) return;
    killTree(child.pid);
    const i = this.started.findIndex((s) => s.pid === child.pid);
    if (i >= 0) this.started.splice(i, 1);
    this.server = null;
  }

  /** the production bundle (vite build) into the OS temp folder, with the bench media next to it */
  buildProd() {
    const outDir = join(tmpdir(), `bcv-perf-build-${this.o.port}-${Date.now()}`);
    this.log(`vite build -> ${outDir} (production bundle, takes a while)`);
    execFileSync(process.execPath, [VITE, "build", "--config", VITE_CONFIG, "--outDir", outDir, "--emptyOutDir"], { cwd: ROOT, stdio: "inherit", env: { ...process.env, BCV_PERF_PORT: String(this.o.port), BCV_PERF_CACHE: this.o.cacheDir } });
    cpSync(MEDIA, join(outDir, "scripts", "perf", "out", "media"), { recursive: true }); // the seeded asset paths point here
    this.buildDir = outDir;
    return outDir;
  }

  /** seed through the dev server, then (prod) stop it, build, and serve the bundle on the SAME origin (IndexedDB belongs to the origin) */
  async switchToProd() {
    this.stopServer();
    this.buildProd();
    await this.startServer("preview", this.buildDir);
  }

  /* ------------------------------------------------------------------ browser */

  async launchBrowser() {
    const exe = BROWSERS[this.o.browser] ?? this.o.browser;
    if (!existsSync(exe)) throw new Error(`browser not found: ${exe}`);
    const profileDir = join(tmpdir(), `bcv-perf-profile-${this.o.port}-${Date.now()}`);
    mkdirSync(profileDir, { recursive: true });
    const flags = [
      `--user-data-dir=${profileDir}`,
      "--remote-debugging-port=0",
      "--remote-allow-origins=*",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-sync",
      "--disable-default-apps",
      "--disable-component-update",
      "--autoplay-policy=no-user-gesture-required",
      `--force-device-scale-factor=${this.o.dpr}`,
      "--window-size=1920,1080",
    ];
    // software raster + compositing: what a GPU-blocklisted WebView2 does
    if (this.o.noGpu) flags.push("--disable-gpu", "--disable-gpu-compositing");
    if (this.o.headed) {
      // a real window with real GPU compositing, parked off-screen; Windows' occlusion tracking would
      // otherwise treat it as hidden and throttle it (that would measure the wrong thing)
      flags.push("--window-position=-3000,0", "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--app=data:text/html,<title>bench</title>");
    } else {
      flags.push("--headless", "about:blank");
    }
    const child = spawn(exe, flags, { stdio: "ignore", windowsHide: false });
    this.started.push({ name: this.o.browser, pid: child.pid });
    const portFile = join(profileDir, "DevToolsActivePort");
    const t0 = Date.now();
    while (!existsSync(portFile) && Date.now() - t0 < 30000) await sleep(100);
    if (!existsSync(portFile)) throw new Error("the browser never wrote DevToolsActivePort");
    await sleep(200);
    const [port, path] = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
    const cdp = await CdpClient.connect(`ws://127.0.0.1:${port}${path}`);
    // msedge.exe may relaunch itself: the pid we spawned is not always the browser. Ask the browser for its own
    // pid and remember it, so every exit path (even a dead CDP socket) can stop the whole tree we started.
    let browserPid = null;
    try {
      const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
      browserPid = processInfo.find((p) => p.type === "browser")?.id ?? null;
    } catch {
      browserPid = null;
    }
    if (browserPid && browserPid !== child.pid) this.started.push({ name: `${this.o.browser} (browser process)`, pid: browserPid });
    this.log(`${this.o.browser} up (pid ${child.pid}${browserPid && browserPid !== child.pid ? `, browser process ${browserPid}` : ""}, ${this.o.headed ? "headed off-screen" : "headless"}, dpr ${this.o.dpr}${this.o.noGpu ? ", NO GPU" : ""}), profile ${profileDir}`);
    this.browser = { cdp, child, profileDir, browserPid };
    return this.browser;
  }

  /** the page, with page-bench.js (and the flags / CSS injections) installed before every document */
  async attachPage() {
    const { cdp } = this.browser;
    const { targetInfos } = await cdp.send("Target.getTargets");
    let target = targetInfos.find((t) => t.type === "page");
    if (!target) target = { targetId: (await cdp.send("Target.createTarget", { url: "about:blank" })).targetId };
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    const page = cdp.session(sessionId);
    page.targetId = target.targetId;
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Performance.enable", { timeDomain: "timeTicks" });
    const errs = this.consoleErrors;
    page.on("Runtime.exceptionThrown", (p) => errs.length < 30 && errs.push(p.exceptionDetails?.exception?.description?.slice(0, 300) ?? p.exceptionDetails?.text));
    page.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error" && errs.length < 30) errs.push(p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: readFileSync(join(HERE, "page-bench.js"), "utf8") });
    // --flags: a generic switchboard the app may read (window.__bcvFlags) — A/B an idea without a rebuild
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__bcvFlags = Object.freeze(${JSON.stringify(this.o.flags ?? {})});` });
    if (this.o.injectCss) {
      const css = JSON.stringify(this.o.injectCss);
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.dataset.bench = "inject-css"; s.textContent = ${css}; document.head.appendChild(s); });` });
    }
    this.page = page;
    return page;
  }

  /* ------------------------------------------------------------------ page helpers */

  async evaluate(expression, timeoutMs = 300000) {
    const r = await this.page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, timeoutMs);
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(`page threw: ${d.exception?.description ?? d.text}`);
    }
    return r.result.value;
  }

  /** window.__bench.<call> */
  bench(call, timeoutMs) {
    return this.evaluate(`window.__bench.${call}`, timeoutMs);
  }

  async navigate(url) {
    const loaded = this.page.once("Page.loadEventFired", () => true, 120000);
    await this.page.send("Page.navigate", { url });
    await loaded;
  }

  async waitFor(expr, timeoutMs = 120000, what = expr) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try {
        if (await this.evaluate(expr, 10000)) return;
      } catch {
        /* the page may be mid-navigation */
      }
      await sleep(200);
    }
    throw new Error(`timeout waiting for ${what}`);
  }

  async loadApp() {
    await this.navigate(`${this.origin}/`);
    await this.waitFor(APP_READY, 180000, "the app to boot (gate or canvas)");
  }

  /** gate -> project -> make sure `canvas` (bench-empty) is the open canvas */
  async enterProject(canvas = "bench-empty") {
    await this.bench(`enterProjectByName(${JSON.stringify(PROJECT)})`, 180000);
    if ((await this.bench("activeTabName()")) !== canvas) await this.clickTab(canvas);
  }

  /** click a canvas tab by its name (the user's path: workspace.switchCanvas) and wait for the veil to come down */
  async clickTab(name) {
    const ok = await this.evaluate(`(() => { const t = [...document.querySelectorAll('.tabsbar .tab')].find(t => t.textContent.trim() === ${JSON.stringify(name)}); if (!t) return [...document.querySelectorAll('.tabsbar .tab')].map(t => t.textContent.trim()).join(' | '); t.click(); return true; })()`);
    if (ok !== true) throw new Error(`no canvas tab "${name}" (tabs: ${ok})`);
    await sleep(200);
    await this.bench("waitVeilDown()", 180000);
  }

  /** the app's running counters: { build, totals } (window.__bcvPerf); null when the build has none */
  counters() {
    return this.evaluate("window.__bench.counters()");
  }

  /* ------------------------------------------------------------------ input */

  mouseMove(p, buttons = 0) {
    return this.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y, buttons, ...(buttons ? { button: "left" } : {}) });
  }
  mouseDown(p, modifiers = 0) {
    return this.page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", buttons: 1, clickCount: 1, modifiers });
  }
  mouseUp(p, modifiers = 0) {
    return this.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", buttons: 0, clickCount: 1, modifiers });
  }
  async click(p, modifiers = 0) {
    await this.mouseMove(p);
    await this.mouseDown(p, modifiers);
    await this.mouseUp(p, modifiers);
  }
  /** a press-move-release in `steps` moves over `ms` (a real drag: React Flow needs the moves) */
  async drag(from, to, { steps = 20, ms = 300, modifiers = 0, before = null } = {}) {
    await this.mouseMove(from);
    await this.mouseDown(from, modifiers);
    if (before) await before();
    for (let i = 1; i <= steps; i++) {
      const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
      await this.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y, button: "left", buttons: 1, modifiers });
      await sleep(ms / steps);
    }
    await this.mouseUp(to, modifiers);
  }
  /** a key press: `key` as KeyboardEvent.key, `code`, virtual key code, modifiers (2 = Ctrl, 8 = Shift) */
  async key(key, { code, vk, modifiers = 0, up = true, down = true } = {}) {
    const k = KEYS[key] ?? {};
    const base = { key, code: code ?? k.code ?? key, windowsVirtualKeyCode: vk ?? k.vk ?? 0, nativeVirtualKeyCode: vk ?? k.vk ?? 0, modifiers };
    // as Puppeteer does it: a key with text (and no Ctrl) is a "keyDown" carrying the text, anything else a "rawKeyDown"
    const text = k.text && !(modifiers & MOD_CTRL) ? k.text : undefined;
    if (down) await this.page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) });
    if (up) await this.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  /* ------------------------------------------------------------------ media + seed */

  /** the media files (made once into out/media, reused; `remake` redoes them) */
  async ensureMedia(remake = false) {
    mkdirSync(MEDIA, { recursive: true });
    const manifestFile = join(MEDIA, "media.json");
    let media = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : null;
    if (media && [...media.portrait, ...media.landscape, ...media.images].some((f) => !existsSync(join(MEDIA, f)))) media = null;
    if (!media || remake) {
      this.log("recording the bench clips (MediaRecorder, 6 s each, 4 in parallel) + images");
      const made = await this.evaluate("window.__benchSeed.makeMedia()");
      const CHUNK = 2 * 1024 * 1024;
      for (const f of made.files) {
        const parts = [];
        for (let off = 0; off < f.bytes; off += CHUNK) parts.push(Buffer.from(await this.evaluate(`window.__benchSeed.chunk(${JSON.stringify(f.name)}, ${off}, ${CHUNK})`), "base64"));
        writeFileSync(join(MEDIA, f.name), Buffer.concat(parts));
      }
      media = made.manifest;
      this.log(`   ${made.files.map((f) => `${f.name} ${Math.round(f.bytes / 1024)} KB`).join(", ")} (${media.clipType})`);
    }
    // seed v2: the audio asset's file (Node writes it; the recorded clips carry no sound)
    if (!media.audio || media.audio.some((f) => !existsSync(join(MEDIA, f)))) {
      writeFileSync(join(MEDIA, "audio-0.wav"), makeWav(6));
      media.audio = ["audio-0.wav"];
      media.audioSeconds = 6;
    }
    writeFileSync(manifestFile, JSON.stringify(media, null, 1));
    return media;
  }

  /** boot twice (the first load of a fresh dependency cache may re-optimise deps), install the seeder, make the media, seed */
  async bootAndSeed({ sizes, remakeMedia = false, grid = true, version = 2 }) {
    this.log("booting the app (first load warms Vite's dependency cache)");
    await this.loadApp();
    await sleep(1500);
    await this.loadApp();
    await this.evaluate(readFileSync(join(HERE, "seed-page.js"), "utf8"));
    const media = await this.ensureMedia(remakeMedia);
    this.log("seeding canvases through the app's own modules (project.create/enter, getStorage().setPoster/saveCanvas, the Studio's document helpers)");
    const seeded = await this.evaluate(`window.__benchSeed.seedAll({ sizes: ${JSON.stringify(sizes)}, media: ${JSON.stringify(media)}, projectName: ${JSON.stringify(PROJECT)}, seed: ${SEED}, grid: ${grid}, version: ${version} })`, 900000);
    seeded.media = media;
    this.log(`   seeded (v${seeded.seedVersion}) in ${seeded.ms} ms: ${seeded.canvases.map((c) => `${c.name} (${c.nodes} nodes / ${c.edges} edges)`).join(", ")}; posters ${seeded.posters} x ~${seeded.posterAvgKb} KB, thumbnails ~${seeded.thumbAvgKb} KB, clip bytes ${seeded.clipBytesMb} MB`);
    await sleep(2500); // the rename autosave
    return seeded;
  }

  /* ------------------------------------------------------------------ teardown */

  async close() {
    const b = this.browser;
    if (b) {
      try {
        await b.cdp.send("Browser.close", {}, undefined, 5000);
      } catch {
        /* killed below anyway */
      }
      b.cdp.close();
      await sleep(800);
      killTree(b.child.pid);
      if (b.browserPid) killTree(b.browserPid);
      if (!this.o.keepProfileDir) {
        for (let i = 0; i < 10; i++) {
          try {
            rmSync(b.profileDir, { recursive: true, force: true });
            break;
          } catch {
            await sleep(500);
          }
        }
      }
      this.browser = null;
    }
    this.stopServer();
    for (const s of this.started) killTree(s.pid); // anything else we started
    this.started = [];
    if (this.buildDir) rmSync(this.buildDir, { recursive: true, force: true });
    this.buildDir = null;
  }

  /** stop everything synchronously (a crash path) */
  killAll() {
    for (const s of this.started) killTree(s.pid);
  }
}

/** the keys the scripts press: KeyboardEvent.code and the Windows virtual key code */
const KEYS = {
  " ": { code: "Space", vk: 32, text: " " },
  Delete: { code: "Delete", vk: 46 },
  Escape: { code: "Escape", vk: 27 },
  z: { code: "KeyZ", vk: 90, text: "z" },
  y: { code: "KeyY", vk: 89, text: "y" },
  r: { code: "KeyR", vk: 82, text: "r" },
  b: { code: "KeyB", vk: 66, text: "b" },
  h: { code: "KeyH", vk: 72, text: "h" },
  v: { code: "KeyV", vk: 86, text: "v" },
  "/": { code: "Slash", vk: 191, text: "/" },
  F8: { code: "F8", vk: 119 },
};
