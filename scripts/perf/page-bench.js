/*
 * The page half of the canvas benchmark. Injected into every document with
 * Page.addScriptToEvaluateOnNewDocument BEFORE the app's own scripts run, so it
 * never depends on the app's modules (it works on the dev server and on a
 * production build alike). It installs window.__bench:
 *
 *   start(label) / stop()      rAF frame deltas + longtask + long-animation-frame
 *                              (LoAF, with script attribution) + the viewport's
 *                              transform per frame (how evenly the canvas moved)
 *   canvasCentre(), neutralPoint()
 *   openTab(name)              click a canvas tab, time mount -> all visible cards painted
 *   pickVideoCard(kind, skip)  a ready video card fully in view near the centre
 *   watchNode(id, ms)          per-frame state of one card (poster / video / blank / gone)
 *   state()                    DOM / media / heap counters
 *   counters()                 the app's declared counters (window.__bcvPerf.totals())
 *   pickCard(opts), safePoint(id)   a card in view and a point on it that is not a control
 *   viewTab(title)             click a top-bar tab (Canvas / Studio / …)
 *   playingOutside()           a <video> playing outside the canvas (the Inspector)
 *   countKeys / deleteKeys     the blob store's keys by prefix (raw IndexedDB: the thumbnails)
 *   lsSnapshot / lsRestore     the page's localStorage (panel state) around a scenario
 *
 * Plain ES2020, no imports. Keep it framework-agnostic: it reads the DOM that
 * React Flow renders (.react-flow__node[data-id], .react-flow__viewport).
 * Since the renderer switch (step R) React Flow mounts only the cards in
 * view: every probe reads MOUNTED cards only (the pickers choose among the
 * cards inside the pane; a card that scrolled out is "gone"), and the
 * canvas's size is the root's `data-node-count`, never a DOM count.
 */
(() => {
  if (window.__bench) return;

  const now = () => performance.now();
  /** the next frame — or 1 s, whichever comes first: a page whose frames STOP (a stalled renderer) must not hang a probe forever */
  let rafStalls = 0;
  const raf = () =>
    new Promise((r) => {
      let done = false;
      const t = setTimeout(() => {
        if (done) return;
        done = true;
        rafStalls++;
        r();
      }, 1000);
      requestAnimationFrame(() => {
        if (done) return;
        done = true;
        clearTimeout(t);
        r();
      });
    });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ------------------------------------------------------------------ recording */

  let rec = null; // the active recording

  function parseTransform(t) {
    // React Flow writes "translate(Xpx, Ypx) scale(Z)"
    const m = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)\s*scale\(([-\d.e]+)\)/.exec(t || "");
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }

  // how many wheel events the PAGE received (vs how many were sent): tells whether the browser coalesced them
  window.addEventListener(
    "wheel",
    () => {
      if (!rec) return;
      rec.wheels++;
      rec.wheelsThisFrame++;
    },
    { capture: true, passive: true },
  );

  function frameLoop(ts) {
    if (!rec) return;
    rec.stamps.push(ts);
    if (rec.wheelsThisFrame > rec.maxWheelsPerFrame) rec.maxWheelsPerFrame = rec.wheelsThisFrame;
    if (rec.wheelsThisFrame > 0) rec.framesWithWheel++;
    rec.wheelsThisFrame = 0;
    const vp = document.querySelector(".react-flow__viewport");
    rec.transforms.push(vp ? parseTransform(vp.style.transform) : null);
    rec.raf = requestAnimationFrame(frameLoop);
  }

  let longTaskObs = null;
  let loafObs = null;
  try {
    longTaskObs = new PerformanceObserver((list) => {
      if (!rec) return;
      for (const e of list.getEntries()) rec.longTasks.push({ start: e.startTime, ms: e.duration });
    });
    longTaskObs.observe({ type: "longtask", buffered: false });
  } catch {
    longTaskObs = null;
  }
  try {
    if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
      loafObs = new PerformanceObserver((list) => {
        if (!rec) return;
        for (const e of list.getEntries()) {
          rec.loafs.push({
            start: e.startTime,
            ms: e.duration,
            blockingMs: e.blockingDuration,
            renderStart: e.renderStart,
            styleAndLayoutStart: e.styleAndLayoutStart,
            scripts: (e.scripts || []).map((s) => ({
              ms: s.duration,
              invoker: s.invoker,
              invokerType: s.invokerType,
              fn: s.sourceFunctionName,
              url: s.sourceURL,
              forcedLayoutMs: s.forcedStyleAndLayoutDuration,
            })),
          });
        }
      });
      loafObs.observe({ type: "long-animation-frame", buffered: false });
    }
  } catch {
    loafObs = null;
  }

  const visibilityLog = [];
  const logVis = (what) => visibilityLog.push({ t: Math.round(now()), what, vis: document.visibilityState, focus: document.hasFocus() });
  document.addEventListener("visibilitychange", () => logVis("visibilitychange"));
  window.addEventListener("blur", () => logVis("blur"));
  window.addEventListener("focus", () => logVis("focus"));

  function start(label) {
    if (rec) cancelAnimationFrame(rec.raf);
    rec = { label, t0: now(), stamps: [], transforms: [], longTasks: [], loafs: [], raf: 0, wheels: 0, wheelsThisFrame: 0, maxWheelsPerFrame: 0, framesWithWheel: 0 };
    rec.raf = requestAnimationFrame(frameLoop);
    return true;
  }

  function pct(sorted, p) {
    if (sorted.length === 0) return 0;
    const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[i];
  }
  const r1 = (v) => Math.round(v * 10) / 10;

  function foldLoafs(loafs) {
    let total = 0;
    let blocking = 0;
    let scriptMs = 0;
    let styleLayoutMs = 0;
    let forcedLayoutMs = 0;
    const byScript = new Map();
    for (const l of loafs) {
      total += l.ms;
      blocking += l.blockingMs || 0;
      const end = l.start + l.ms;
      if (l.styleAndLayoutStart) styleLayoutMs += Math.max(0, end - l.styleAndLayoutStart);
      for (const s of l.scripts) {
        scriptMs += s.ms;
        forcedLayoutMs += s.forcedLayoutMs || 0;
        const url = (s.url || "").replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
        const key = `${s.invokerType || "?"} ${s.invoker || ""} ${s.fn ? `fn=${s.fn}` : ""} ${url}`.trim();
        byScript.set(key, (byScript.get(key) || 0) + s.ms);
      }
    }
    const top = [...byScript.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, ms]) => ({ ms: Math.round(ms), what: k }));
    return {
      count: loafs.length,
      totalMs: Math.round(total),
      blockingMs: Math.round(blocking),
      scriptMs: Math.round(scriptMs),
      styleLayoutMs: Math.round(styleLayoutMs),
      forcedLayoutMs: Math.round(forcedLayoutMs),
      topScripts: top,
    };
  }

  /** how evenly the canvas moved: per-frame displacement of the viewport (px on screen) */
  function foldMotion(transforms) {
    const steps = [];
    let still = 0;
    for (let i = 1; i < transforms.length; i++) {
      const a = transforms[i - 1];
      const b = transforms[i];
      if (!a || !b) continue;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.abs(Math.log(b[2] / a[2])) * 500;
      if (d < 0.01) still++;
      else steps.push(d);
    }
    if (steps.length === 0) return { movingFrames: 0, stillFrames: still };
    const mean = steps.reduce((s, v) => s + v, 0) / steps.length;
    const sd = Math.sqrt(steps.reduce((s, v) => s + (v - mean) ** 2, 0) / steps.length);
    const zooms = transforms.filter(Boolean).map((t) => t[2]);
    return {
      movingFrames: steps.length,
      stillFrames: still,
      meanStepPx: r1(mean),
      stepCv: Math.round((sd / mean) * 100) / 100, // 0 = perfectly even motion; high = jerky
      zoomMin: Math.round(Math.min(...zooms) * 1000) / 1000,
      zoomMax: Math.round(Math.max(...zooms) * 1000) / 1000,
    };
  }

  function stop() {
    if (!rec) return null;
    cancelAnimationFrame(rec.raf);
    const r = rec;
    rec = null;
    const t1 = now();
    const deltas = [];
    for (let i = 1; i < r.stamps.length; i++) deltas.push(r.stamps[i] - r.stamps[i - 1]);
    const sorted = [...deltas].sort((a, b) => a - b);
    const span = r.stamps.length > 1 ? r.stamps[r.stamps.length - 1] - r.stamps[0] : 0;
    const lt = r.longTasks.map((x) => x.ms);
    return {
      label: r.label,
      durationMs: Math.round(t1 - r.t0),
      frames: deltas.length,
      fps: span > 0 ? r1((deltas.length * 1000) / span) : 0,
      p50FrameMs: r1(pct(sorted, 50)),
      p95FrameMs: r1(pct(sorted, 95)),
      p99FrameMs: r1(pct(sorted, 99)),
      maxFrameMs: r1(sorted[sorted.length - 1] || 0),
      framesOver25ms: deltas.filter((d) => d > 25).length,
      framesOver50ms: deltas.filter((d) => d > 50).length,
      longTasks: lt.length,
      longestTaskMs: r1(lt.reduce((m, v) => Math.max(m, v), 0)),
      longTaskTotalMs: Math.round(lt.reduce((s, v) => s + v, 0)),
      wheel: { received: r.wheels, framesWithWheel: r.framesWithWheel, maxPerFrame: r.maxWheelsPerFrame },
      loaf: foldLoafs(r.loafs),
      motion: foldMotion(r.transforms),
      frameDeltas: deltas.map((d) => r1(d)),
    };
  }

  /* ------------------------------------------------------------------ geometry */

  function pane() {
    return document.querySelector(".react-flow");
  }

  function canvasCentre() {
    const el = pane();
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
  }

  /** a point off the canvas (the top bar) — where the pointer rests while "the user is away" */
  function neutralPoint() {
    const wrap = document.querySelector(".canvas-wrap");
    const r = wrap ? wrap.getBoundingClientRect() : { top: 40, left: 0, width: innerWidth };
    return { x: Math.round(r.left + r.width * 0.6), y: Math.max(2, Math.round(r.top / 3)) };
  }

  function inView(rect, box) {
    return rect.right > box.left && rect.left < box.right && rect.bottom > box.top && rect.top < box.bottom;
  }

  /** the nodes intersecting the pane and whether each one's picture is decoded */
  function paintState() {
    const el = pane();
    if (!el) return { nodes: 0, visible: 0, painted: 0, pending: 0 };
    const box = el.getBoundingClientRect();
    const nodes = el.querySelectorAll(".react-flow__node");
    let visible = 0;
    let painted = 0;
    for (const n of nodes) {
      const rect = n.getBoundingClientRect();
      if (!inView(rect, box)) continue;
      visible++;
      const imgs = n.querySelectorAll("img");
      const hasMedia = n.querySelector(".card-media");
      if (!hasMedia) {
        painted++; // generators / notes: mounted = painted
        continue;
      }
      // the node shell's media layer: a waveform and the colour tier (far zoom) are what the card means to show
      if (n.querySelector(".card-wave, .card-pic[data-tier=color]")) {
        painted++;
        continue;
      }
      if (imgs.length === 0) continue;
      let ok = true;
      for (const img of imgs) if (!(img.complete && img.naturalWidth > 0)) ok = false;
      if (ok) painted++;
    }
    // culling (step R) keeps most cards out of the DOM: the React Flow root carries the store's node count
    const storeCount = Number(el.getAttribute("data-node-count") || 0);
    return { nodes: Math.max(nodes.length, storeCount), domNodes: nodes.length, visible, painted, pending: visible - painted };
  }

  /* ------------------------------------------------------------------ open / switch */

  function tabByName(name) {
    return [...document.querySelectorAll(".tabsbar .tab")].find((t) => t.textContent.trim() === name) || null;
  }
  function activeTabName() {
    const t = document.querySelector(".tabsbar .tab.active");
    return t ? t.textContent.trim() : null;
  }
  function veilUp() {
    return !!document.querySelector(".canvas-veil");
  }

  /**
   * Click a canvas tab and time it: t=0 at the click, then per frame
   *  mounted  = the node count reached `expectNodes`
   *  veilGone = the loading veil is down
   *  painted  = every card intersecting the pane has a decoded picture (+1 frame)
   * The rAF sampler + long tasks run for the whole window.
   */
  async function openTab(name, expectNodes, timeoutMs = 90000) {
    const tab = tabByName(name);
    if (!tab) throw new Error(`no canvas tab named ${name}; tabs: ${[...document.querySelectorAll(".tabsbar .tab")].map((t) => t.textContent.trim()).join(", ")}`);
    start(`open ${name}`);
    const t0 = now();
    tab.click();
    let mountedAt = null;
    let veilSeen = false;
    let veilGoneAt = null;
    let paintedAt = null;
    let last = null;
    while (now() - t0 < timeoutMs) {
      await raf();
      const t = now() - t0;
      const v = veilUp();
      if (v) veilSeen = true;
      const s = paintState();
      last = s;
      if (mountedAt === null && s.nodes >= expectNodes && activeTabName() === name) mountedAt = t;
      if (veilGoneAt === null && mountedAt !== null && !v) veilGoneAt = t;
      if (mountedAt !== null && veilGoneAt !== null && s.visible > 0 && s.pending === 0) {
        await raf();
        paintedAt = now() - t0;
        break;
      }
    }
    const frames = stop();
    return {
      mountedMs: mountedAt === null ? null : Math.round(mountedAt),
      veilSeen,
      veilGoneMs: veilGoneAt === null ? null : Math.round(veilGoneAt),
      allVisiblePaintedMs: paintedAt === null ? null : Math.round(paintedAt),
      visibleCards: last ? last.visible : 0,
      unpaintedAtEnd: last ? last.pending : null,
      frames,
    };
  }

  async function waitVeilDown(timeoutMs = 90000) {
    const t0 = now();
    while (now() - t0 < timeoutMs) {
      if (document.querySelector(".react-flow") && !veilUp()) return Math.round(now() - t0);
      await sleep(50);
    }
    throw new Error("canvas veil never came down");
  }

  /* ------------------------------------------------------------------ hover */

  /** a ready video card fully inside the pane, nearest the centre; `kind` = "generated" | "asset" */
  function pickVideoCard(kind, skipIds = []) {
    const el = pane();
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const c = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    let best = null;
    for (const n of el.querySelectorAll(".react-flow__node")) {
      const id = n.getAttribute("data-id");
      if (skipIds.includes(id)) continue;
      const isGen = n.classList.contains("react-flow__node-genVideo");
      const isAssetVideo = n.classList.contains("react-flow__node-asset") && n.querySelector(".card-media[data-kind=video]");
      if (kind === "generated" ? !isGen : !isAssetVideo) continue;
      if (!n.querySelector("img")) continue;
      const r = n.getBoundingClientRect();
      if (r.left < box.left + 8 || r.right > box.right - 8 || r.top < box.top + 8 || r.bottom > box.bottom - 60) continue;
      const d = Math.hypot(r.left + r.width / 2 - c.x, r.top + r.height / 2 - c.y);
      if (!best || d < best.d) best = { d, id, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
    }
    return best ? { id: best.id, rect: best.rect } : null;
  }

  function nodeEl(id) {
    return document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
  }

  function cardState(id) {
    const n = nodeEl(id);
    if (!n) return { s: "gone" };
    const cs = getComputedStyle(n);
    const r = n.getBoundingClientRect();
    if (cs.visibility === "hidden" || Number(cs.opacity) === 0 || r.width === 0 || r.height === 0) return { s: "node-hidden", el: n };
    const v = n.querySelector("video");
    const img = n.querySelector("img");
    const imgOk = !!(img && img.complete && img.naturalWidth > 0);
    if (v) {
      // the node shell's hover video (CardMedia's .card-live) shows only once revealed on its first decoded frame
      const revealed = !v.classList.contains("card-live") || v.hasAttribute("data-shown");
      if (v.readyState >= 2 && revealed) return { s: "video-frame", el: n };
      return { s: imgOk ? "video-loading+poster" : "video-no-frame(blank)", el: n };
    }
    if (n.querySelector(".card-pic[data-tier=color]")) return { s: "flat-colour", el: n }; // the shell's colour tier hides a kept picture
    if (imgOk) return { s: "poster", el: n };
    if (img) return { s: "img-not-decoded(blank)", el: n };
    return { s: "empty(blank)", el: n };
  }

  /** per animation frame for `ms`: what the card shows; runs of equal states are merged */
  async function watchNode(id, ms = 1500) {
    const t0 = now();
    const runs = [];
    let firstEl = null;
    let remounts = 0;
    let lastEl = null;
    while (now() - t0 < ms) {
      const st = cardState(id);
      const t = Math.round(now() - t0);
      if (st.el) {
        if (!firstEl) firstEl = st.el;
        if (lastEl && st.el !== lastEl) remounts++;
        lastEl = st.el;
      }
      const cur = runs[runs.length - 1];
      if (cur && cur.state === st.s) {
        cur.toMs = t;
        cur.frames++;
      } else runs.push({ state: st.s, fromMs: t, toMs: t, frames: 1 });
      await raf();
    }
    const blankFrames = runs.filter((r) => /blank|hidden|gone/.test(r.state)).reduce((s, r) => s + r.frames, 0);
    return { runs, nodeRemounts: remounts, blankFrames };
  }

  /* ------------------------------------------------------------------ counters */

  function state() {
    const mem = performance.memory;
    return {
      domNodes: document.getElementsByTagName("*").length,
      flowNodes: document.querySelectorAll(".react-flow__node").length,
      imgs: document.querySelectorAll(".react-flow__node img").length,
      videos: document.querySelectorAll("video").length,
      heapMb: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
      visibility: document.visibilityState,
      focus: document.hasFocus(),
      activeTab: activeTabName(),
      veil: veilUp(),
      viewport: (() => {
        const vp = document.querySelector(".react-flow__viewport");
        return vp ? parseTransform(vp.style.transform) : null;
      })(),
      paint: paintState(),
      rafStalls,
    };
  }

  /** click the project's row on the project gate (the same element a user clicks) */
  async function enterProjectByName(name, timeoutMs = 60000) {
    const t0 = now();
    while (now() - t0 < timeoutMs) {
      if (document.querySelector(".tabsbar .tab.active")) return "already-in";
      const row = [...document.querySelectorAll(".gate-row")].find((r) => r.textContent.includes(name));
      if (row) {
        row.click();
        while (now() - t0 < timeoutMs && !document.querySelector(".tabsbar .tab.active")) await sleep(50);
        await waitVeilDown(timeoutMs);
        return "entered";
      }
      await sleep(100);
    }
    throw new Error(`project gate: no row named ${name}`);
  }

  /** resolve once the viewport transform has not changed for `quietMs` (a slow canvas keeps easing long after the last input) */
  async function waitStill(quietMs = 400, maxMs = 20000) {
    const t0 = now();
    let last = null;
    let since = now();
    while (now() - t0 < maxMs) {
      await raf();
      const vp = document.querySelector(".react-flow__viewport");
      const t = vp ? vp.style.transform : "";
      if (t !== last) {
        last = t;
        since = now();
      } else if (now() - since >= quietMs) return Math.round(since - t0);
    }
    return Math.round(now() - t0);
  }

  async function measureRefresh(ms = 1000) {
    start("refresh");
    await sleep(ms);
    const r = stop();
    return { p50FrameMs: r.p50FrameMs, fps: r.fps };
  }

  /** crop a screencast frame (base64 JPEG of the whole viewport) to a CSS-px rect; returns base64 PNG */
  async function crop(b64, rect) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    const s = bmp.width / innerWidth;
    const c = new OffscreenCanvas(Math.round(rect.width * s), Math.round(rect.height * s));
    c.getContext("2d").drawImage(bmp, rect.x * s, rect.y * s, rect.width * s, rect.height * s, 0, 0, c.width, c.height);
    const blob = await c.convertToBlob({ type: "image/png" });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let out = "";
    for (let i = 0; i < buf.length; i += 0x8000) out += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(out);
  }

  function viewport() {
    const vp = document.querySelector(".react-flow__viewport");
    return vp ? parseTransform(vp.style.transform) : null;
  }


  /* ------------------------------------------------------------------ app counters + cards */

  /** the app's declared counters since the page loaded (null: a build without window.__bcvPerf) */
  function counters() {
    const g = window.__bcvPerf;
    return g ? { build: g.build, totals: g.totals() } : null;
  }

  /** the node type of a mounted React Flow node element (its `react-flow__node-<type>` class) */
  function typeOfEl(n) {
    for (const c of n.classList) if (c.startsWith("react-flow__node-")) return c.slice("react-flow__node-".length);
    return null;
  }

  const CONTROL = "button, a, input, textarea, select, video, audio, canvas, [contenteditable=''], [contenteditable='true'], .nodrag, .react-flow__handle";

  /** a point on the card that is NOT a control (a click there selects, a press there drags); prefers the upper-left quarter */
  function safePoint(id) {
    const n = nodeEl(id);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    const cand = [];
    for (let fy = 0.06; fy < 0.95; fy += 0.08) for (let fx = 0.1; fx < 0.95; fx += 0.08) cand.push([fx, fy]);
    cand.sort((a, b) => a[1] + a[0] * 0.5 - (b[1] + b[0] * 0.5));
    for (const [fx, fy] of cand) {
      const x = Math.round(r.left + r.width * fx);
      const y = Math.round(r.top + r.height * fy);
      const el = document.elementFromPoint(x, y);
      if (!el || !n.contains(el)) continue;
      if (el.closest(CONTROL)) continue;
      return { x, y };
    }
    return null;
  }

  /**
   * a mounted card fully inside the pane (margin px), nearest the anchor ("centre" | "left"):
   *   types: node type ids to accept (all when empty); has: a selector the card must contain (optional);
   *   notIds: ids to skip; test: an extra predicate over the element
   */
  function pickCard({ types = [], notIds = [], margin = 24, anchor = "centre", maxRight = 1, has = null } = {}) {
    const el = pane();
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const a = anchor === "left" ? { x: box.left + box.width * 0.3, y: box.top + box.height * 0.45 } : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    let best = null;
    for (const n of el.querySelectorAll(".react-flow__node")) {
      const id = n.getAttribute("data-id");
      if (notIds.includes(id)) continue;
      const t = typeOfEl(n);
      if (types.length && !types.includes(t)) continue;
      if (has && !n.querySelector(has)) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      if (r.left < box.left + margin || r.right > box.left + box.width * maxRight - margin || r.top < box.top + margin || r.bottom > box.bottom - margin) continue;
      const d = Math.hypot(r.left + r.width / 2 - a.x, r.top + r.height / 2 - a.y);
      if (!best || d < best.d) best = { d, id, type: t, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
    }
    return best ? { id: best.id, type: best.type, rect: best.rect } : null;
  }

  /** click a top-bar tab by its text or title (the user's path: view.set) */
  function viewTab(label) {
    const btns = [...document.querySelectorAll(".topbar .view-switch button")];
    const b = btns.find((x) => x.textContent.trim() === label || x.title === label);
    if (!b) return btns.map((x) => x.textContent.trim() || x.title).join(" | ");
    b.click();
    return true;
  }

  /** the <video> elements playing OUTSIDE the canvas (the Inspector's preview): how many, and the first one's time */
  function playingOutside() {
    const vids = [...document.querySelectorAll("video")].filter((v) => !v.closest(".react-flow") && !v.paused && v.readyState >= 2);
    return { count: vids.length, t: vids.length ? vids[0].currentTime : null };
  }

  /** mounted nodes per type */
  function nodesByType() {
    const out = {};
    for (const n of document.querySelectorAll(".react-flow__node")) {
      const t = typeOfEl(n) ?? "?";
      out[t] = (out[t] ?? 0) + 1;
    }
    return out;
  }

  /* ------------------------------------------------------------------ the blob store, raw (no app modules: works on a production build) */

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("broll-canvas");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  function range(prefix) {
    return IDBKeyRange.bound(prefix, prefix + "\uffff");
  }
  /** how many blob-store records have a key starting with `prefix` */
  async function countKeys(prefix) {
    const db = await idb();
    try {
      return await new Promise((res, rej) => {
        const q = db.transaction("posters", "readonly").objectStore("posters").count(range(prefix));
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
    } finally {
      db.close();
    }
  }
  /** delete every blob-store record whose key starts with `prefix` (the bench profile's own data) */
  async function deleteKeys(prefix) {
    const before = await countKeys(prefix);
    const db = await idb();
    try {
      await new Promise((res, rej) => {
        const tx = db.transaction("posters", "readwrite");
        tx.objectStore("posters").delete(range(prefix));
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    } finally {
      db.close();
    }
    return before;
  }

  function lsSnapshot() {
    const o = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      o[k] = localStorage.getItem(k);
    }
    return o;
  }
  function lsRestore(snap) {
    for (const k of Object.keys(lsSnapshot())) if (!(k in snap)) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(snap)) localStorage.setItem(k, v);
    return true;
  }

  window.__bench = {
    counters,
    typeOfEl,
    safePoint,
    pickCard,
    viewTab,
    playingOutside,
    nodesByType,
    countKeys,
    deleteKeys,
    lsSnapshot,
    lsRestore,
    nodeEl,
    crop,
    viewport,
    start,
    stop,
    canvasCentre,
    neutralPoint,
    paintState,
    openTab,
    activeTabName,
    waitVeilDown,
    pickVideoCard,
    watchNode,
    state,
    enterProjectByName,
    measureRefresh,
    waitStill,
    visibilityLog,
    hasLoaf: !!loafObs,
    rafStalls: () => rafStalls,
  };
})();
