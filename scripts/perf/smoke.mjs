#!/usr/bin/env node
/**
 * The click-level interaction smoke — every step of the canvas rebuild runs it
 * (its verifier too). It seeds a small seed-v2 canvas (every node type) through
 * the dev server, then drives the page with REAL input over CDP and checks what
 * a person would notice:
 *
 *   1 ring       a click on each node type selects it (.selected and the store: the "select:<type>" rows) and a visible
 *                ring surrounds the WHOLE card (the "ring:<type>" rows: screenshot pixels on all four sides of the
 *                card's content box, before vs after the click)
 *   2 box        box-selecting ONE card shows its ring and no dashed group rectangle
 *   3 drag       dragging a card moves it (the store position) and Ctrl+Z restores it
 *   4 connect    a drag from an output port to a compatible input makes an edge; to an incompatible one it does not
 *   5 delete     Delete removes the selected card and Ctrl+Z restores it
 *   6 hover      hovering a video card never shows a blank frame (the bench's per-frame probe)
 *   7 space      with the timeline strip open, holding Space and dragging on the canvas pans the viewport
 *   8 box-fit    no card's content leaves its React Flow box, and every output port sits on the card's right edge (±2 px)
 *   9 playback   a selected video playing in the Inspector for 2 s writes no store per frame; a sequence card's player
 *                (the transport clock, M9) asks for no frame while paused, plays by the clock without a store write
 *                per frame, and a pause commits the playhead once, equal to the clock
 *  10 binding    what React Flow's handlers own (C1 moved them to module functions): Shift-click adds and removes a
 *                card, a rubber band over several cards keeps the dashed group box (box:group-rect-several), each right-click menu opens with its rows (a card, a card in a selection, an arrow, the pane), a
 *                double-click on the pane places a text label, a card dropped on the strip under the canvas or on a
 *                sequence card lands there and stays where it was
 *  11 save       the save scheduler (C5): a content change made just before a 12 s continuous pan is not saved while
 *                the pan runs (past the quiet period AND the 10 s bound) and is in storage within 3 s after it ends
 *  12 tabs       Canvas -> Studio -> Canvas (C8): the hidden canvas keeps its size (visibility, never display:none), the
 *                Inspector yields its video, the Studio tab's keys never reach the canvas, on every other tab no card
 *                of the hidden canvas paints through or takes a click and the tab fills .view-host, the return
 *                re-measures nothing
 *  13 gen        a Run with the placeholder engine (status S6): the result cards are born status-free, ONE run names
 *                them all, nothing writes them until ONE settle write (made while the run is live), the plate leaves;
 *                run.cancel on card 3 of a x4 cancels the batch's one run and every card settles cancelled
 *  14 moving     the moving hint (R2): a two-finger pan puts is-moving on React Flow's root and it leaves after the
 *                pan settles (never on a software-composited page); while it is on, everything inside the viewport is
 *                ONE compositor layer (the DevTools layer tree); settled below the LOD threshold React Flow draws no
 *                arrow, and back above it the arrows return
 *
 * Checks HEAD fails today are listed in EXPECTED_FAIL with the reason and the plan
 * step that fixes them: they print EXPECTED-FAIL and do not fail the run. A listed
 * check that PASSES fails the run ("UNEXPECTED-PASS"): the step that fixed it must
 * delete its row, so the check becomes required (the ratchet only tightens).
 *
 *   node scripts/perf/smoke.mjs              exit 0 = every required check passed
 *   node scripts/perf/smoke.mjs --headed     watch it (an off-screen window)
 *   node scripts/perf/smoke.mjs --only ring,drag
 *   node scripts/perf/smoke.mjs --only ring --shots   keep every card's selected picture (out/shots/smoke-selected-<type>.png)
 *
 * Own port 5198, own Vite cache (scripts/perf/.vite-cache-smoke), a throwaway Edge
 * profile; everything it starts, it stops. Results: out/smoke.json (git-ignored);
 * on a failure, the pictures go to out/shots/smoke-*.png.
 */
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Harness, OUT, SHOTS, MOD_CTRL, MOD_SHIFT, sleep } from "./harness.mjs";

const PORT = 5198;
const N = 32; // the smallest seed that holds every node type (the 4th batch is an image batch → an image generator)

/**
 * The checks HEAD fails, keyed "<check>:<subject>", with the reason and the step that fixes them.
 * A step that fixes one DELETES its row here (the smoke then requires it).
 */
const EXPECTED_FAIL = {
};

/* ------------------------------------------------------------------ args */

const argv = process.argv.slice(2);
const opt = { headed: argv.includes("--headed"), only: null, keepProfileDir: argv.includes("--keep-profile-dir"), shots: argv.includes("--shots") };
{
  const i = argv.indexOf("--only");
  if (i >= 0) opt.only = argv[i + 1].split(",");
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0]);
    process.exit(0);
  }
}
const want = (name) => !opt.only || opt.only.includes(name);

const t0 = Date.now();
const log = (...m) => console.log(`[smoke ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s]`, ...m);
const H = new Harness({ port: PORT, cacheDir: "scripts/perf/.vite-cache-smoke", headed: opt.headed, keepProfileDir: opt.keepProfileDir, log: (...m) => log(...m) });

/* ------------------------------------------------------------------ results */

const results = [];
function record(check, subject, pass, detail) {
  const key = `${check}:${subject}`;
  const exp = EXPECTED_FAIL[key];
  const status = pass ? (exp ? "UNEXPECTED-PASS" : "PASS") : exp ? "EXPECTED-FAIL" : "FAIL";
  results.push({ key, check, subject, status, pass, detail, expected: exp ?? null });
  const extra = !pass && exp ? `  [${exp.step}: ${exp.reason}]` : status === "UNEXPECTED-PASS" ? `  [listed as expected to fail (${exp.step}) — delete its EXPECTED_FAIL row: the check is required now]` : "";
  log(`${status.padEnd(15)} ${key.padEnd(34)} ${detail}${extra}`);
}

/* ------------------------------------------------------------------ page helpers (dev server: the app's own modules) */

const PAGE_HELPERS = String.raw`(async () => {
  if (window.__smoke) return true;
  const [cs, ui, rf, app, hub] = await Promise.all([import("/src/state/canvasStore.ts"), import("/src/commands/ui.ts"), import("/src/canvas/rfInstance.ts"), import("/src/state/appStore.ts"), import("/src/kernel/events/hub.ts")]);
  const store = cs.canvasStore;
  /** every command that completed or failed, and every card-drop event the strip received (the binding check) */
  const cmds = [];
  hub.eventHub.on("command.*", (e) => void cmds.push({ event: e.name, name: e.payload && e.payload.name }));
  const cardDrops = [];
  document.addEventListener("bcv:card-drop", (e) => void cardDrops.push(e.detail), true);
  /** the open right-click menu's top-level labels (null: none open); closes it */
  function takeMenu() {
    const m = app.useApp.getState().ctxMenu;
    app.useApp.getState().openCtxMenu(null);
    return m ? m.items.map((i) => i.label) : null;
  }
  /** a point on an arrow's path, in client pixels (the middle of its length) */
  function edgePoint(id) {
    const path = document.querySelector('.react-flow__edge[data-id="' + CSS.escape(id) + '"] path');
    if (!path) return null;
    const p = path.getPointAtLength(path.getTotalLength() / 2);
    const m = path.getScreenCTM();
    return { x: Math.round(m.a * p.x + m.c * p.y + m.e), y: Math.round(m.b * p.x + m.d * p.y + m.f) };
  }
  /** a point inside the strip's lanes (null: the strip is not open) */
  function laneBox() {
    const lanes = document.querySelector(".canvas-tl-open .tl-lanes");
    if (!lanes) return null;
    const r = lanes.getBoundingClientRect();
    return r.width > 20 && r.height > 20 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(40, r.height / 2)) } : null;
  }
  const paneEl = () => document.querySelector(".react-flow");
  const nodeEl = (id) => document.querySelector('.react-flow__node[data-id="' + CSS.escape(id) + '"]');
  const sizeOf = (n) => ({ w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 });
  function nodes() {
    return store.getState().nodes.map((n) => ({ id: n.id, type: n.type, x: n.position.x, y: n.position.y, ...sizeOf(n), selected: !!n.selected, kind: n.data && n.data.kind, zIndex: n.zIndex ?? 0 }));
  }
  function edges() {
    return store.getState().edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null, targetHandle: e.targetHandle ?? null, kind: e.data && e.data.kind }));
  }
  /** put a world box's top-left at pane-local (px, py) at this zoom */
  function place(box, px, py, zoom) {
    rf.getRf().setViewport({ x: px - box.x * zoom, y: py - box.y * zoom, zoom }, { duration: 0 });
    return true;
  }
  function viewport() {
    const v = rf.getRf().getViewport();
    return { x: v.x, y: v.y, zoom: v.zoom };
  }
  function paneBox() {
    const r = paneEl().getBoundingClientRect();
    return { left: r.left, top: r.top, w: r.width, h: r.height };
  }
  /** the card as a person sees it: the node box united with every visible descendant (ports excluded), clipped by overflow-hidden ancestors inside the node */
  function contentBox(id) {
    const n = nodeEl(id);
    if (!n) return null;
    const nb = n.getBoundingClientRect();
    let box = { l: nb.left, t: nb.top, r: nb.right, b: nb.bottom };
    const worst = { right: null, bottom: null, left: null, top: null };
    for (const el of n.querySelectorAll("*")) {
      if (el.closest(".react-flow__handle")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      let r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      let rect = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      for (let a = el.parentElement; a && a !== n.parentElement; a = a.parentElement) {
        const acs = getComputedStyle(a);
        if (acs.overflow !== "visible" || acs.overflowX !== "visible" || acs.overflowY !== "visible") {
          const ar = a.getBoundingClientRect();
          rect = { l: Math.max(rect.l, ar.left), t: Math.max(rect.t, ar.top), r: Math.min(rect.r, ar.right), b: Math.min(rect.b, ar.bottom) };
        }
        if (a === n) break;
      }
      if (rect.r - rect.l < 1 || rect.b - rect.t < 1) continue;
      const tag = el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "");
      if (rect.r > nb.right + 1 && (!worst.right || rect.r > worst.right.v)) worst.right = { v: rect.r, el: tag };
      if (rect.b > nb.bottom + 1 && (!worst.bottom || rect.b > worst.bottom.v)) worst.bottom = { v: rect.b, el: tag };
      if (rect.l < nb.left - 1 && (!worst.left || rect.l < worst.left.v)) worst.left = { v: rect.l, el: tag };
      if (rect.t < nb.top - 1 && (!worst.top || rect.t < worst.top.v)) worst.top = { v: rect.t, el: tag };
      box = { l: Math.min(box.l, rect.l), t: Math.min(box.t, rect.t), r: Math.max(box.r, rect.r), b: Math.max(box.b, rect.b) };
    }
    const over = [];
    if (worst.right) over.push("right +" + Math.round(worst.right.v - nb.right) + "px (" + worst.right.el + ")");
    if (worst.bottom) over.push("bottom +" + Math.round(worst.bottom.v - nb.bottom) + "px (" + worst.bottom.el + ")");
    if (worst.left) over.push("left +" + Math.round(nb.left - worst.left.v) + "px (" + worst.left.el + ")");
    if (worst.top) over.push("top +" + Math.round(nb.top - worst.top.v) + "px (" + worst.top.el + ")");
    return { node: { l: nb.left, t: nb.top, r: nb.right, b: nb.bottom }, box, over, scroll: { sw: n.scrollWidth, cw: n.clientWidth, sh: n.scrollHeight, ch: n.clientHeight } };
  }
  /** every output port's centre against the card's right edge */
  function ports(id) {
    const n = nodeEl(id);
    if (!n) return null;
    const nb = n.getBoundingClientRect();
    return [...n.querySelectorAll(".react-flow__handle.source")].map((h) => {
      const r = h.getBoundingClientRect();
      return { id: h.getAttribute("data-handleid"), dx: Math.round((r.left + r.width / 2 - nb.right) * 10) / 10, visible: r.width > 0 && r.height > 0 };
    });
  }
  function handleCentre(id, handleId) {
    const n = nodeEl(id);
    const h = n && n.querySelector('.react-flow__handle[data-handleid="' + CSS.escape(handleId) + '"]');
    if (!h) return null;
    const r = h.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }
  /** the dashed group rectangle React Flow draws around a multi-node selection: present and visible? */
  function groupRect() {
    const el = document.querySelector(".react-flow__nodesselection-rect");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { visible: r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0, w: Math.round(r.width), h: Math.round(r.height) };
  }
  /** is the pane itself (no card, no control) under this point? */
  function paneAt(x, y) {
    const el = document.elementFromPoint(x, y);
    return !!el && el.classList.contains("react-flow__pane");
  }
  /** decode two PNG screenshots of one region and measure, per side of the card, the best line (-3..+8 px outside the card's edge) where the pixels changed */
  async function ringSides(pngA, pngB, region, box) {
    const dec = async (b64) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(bmp, 0, 0);
      return { w: bmp.width, h: bmp.height, d: g.getImageData(0, 0, bmp.width, bmp.height).data };
    };
    const A = await dec(pngA);
    const B = await dec(pngB);
    const s = A.w / region.width;
    const changed = (x, y) => {
      const px = Math.round((x - region.x) * s);
      const py = Math.round((y - region.y) * s);
      if (px < 0 || py < 0 || px >= A.w || py >= A.h) return false;
      const i = (py * A.w + px) * 4;
      return Math.abs(A.d[i] - B.d[i]) + Math.abs(A.d[i + 1] - B.d[i + 1]) + Math.abs(A.d[i + 2] - B.d[i + 2]) > 40;
    };
    const line = (horizontal, fixed, from, to) => {
      let n = 0;
      let hit = 0;
      for (let v = from; v <= to; v++) {
        n++;
        if (horizontal ? changed(v, fixed) : changed(fixed, v)) hit++;
      }
      return n ? hit / n : 0;
    };
    const inset = (a, b) => [a + (b - a) * 0.1, b - (b - a) * 0.1];
    const [hx0, hx1] = inset(box.l, box.r);
    const [vy0, vy1] = inset(box.t, box.b);
    const best = (fn) => {
      let m = 0;
      for (let o = -3; o <= 8; o++) m = Math.max(m, fn(o));
      return Math.round(m * 100) / 100;
    };
    return {
      top: best((o) => line(true, Math.round(box.t - o), Math.round(hx0), Math.round(hx1))),
      bottom: best((o) => line(true, Math.round(box.b + o), Math.round(hx0), Math.round(hx1))),
      left: best((o) => line(false, Math.round(box.l - o), Math.round(vy0), Math.round(vy1))),
      right: best((o) => line(false, Math.round(box.r + o), Math.round(vy0), Math.round(vy1))),
    };
  }
  window.__smoke = { store, run: ui.run, nodes, edges, place, viewport, paneBox, contentBox, ports, handleCentre, groupRect, paneAt, ringSides, nodeEl, cmds, cardDrops, takeMenu, edgePoint, laneBox };
  return true;
})()`;

const S = (call, timeoutMs) => H.evaluate(`window.__smoke.${call}`, timeoutMs);

/* ------------------------------------------------------------------ helpers */

async function neutral() {
  const p = await H.bench("neutralPoint()");
  await H.mouseMove(p);
}
async function clearSelection() {
  await neutral();
  await H.evaluate("window.__smoke.store.getState().clearSelection()");
  await sleep(150);
}
/** a node's world box (the store) */
async function nodeById(id) {
  return (await S("nodes()")).find((n) => n.id === id) ?? null;
}
/** put the node's top-left at pane-local (px, py), zoom z; wait two frames + a beat */
async function placeNode(id, px = 80, py = 60, zoom = 1) {
  const n = await nodeById(id);
  await S(`place(${JSON.stringify({ x: n.x, y: n.y })}, ${px}, ${py}, ${zoom})`);
  await sleep(350);
}
async function shot(region) {
  const { data } = await H.page.send("Page.captureScreenshot", { format: "png", clip: { ...region, scale: 1 }, captureBeyondViewport: false });
  return data;
}
function regionAround(box, pad = 14) {
  return { x: Math.max(0, Math.floor(box.l - pad)), y: Math.max(0, Math.floor(box.t - pad)), width: Math.ceil(box.r - box.l + pad * 2), height: Math.ceil(box.b - box.t + pad * 2) };
}
function unite(a, b) {
  return { l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) };
}
function savePng(name, b64) {
  try {
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(join(SHOTS, `smoke-${name}.png`), Buffer.from(b64, "base64"));
  } catch {
    /* a picture is a nicety */
  }
}
const RING_MIN = 0.6; // the share of a side's pixels that must change for that side to count as ringed

/** the subject of a node for the checks: its type, and for an asset its kind */
const subjectOf = (n) => (n.type === "asset" ? `asset.${n.kind}` : n.type);

/** select `id` with a click on a plain spot of the card, then take the pointer away; returns what was under the pointer at the click */
let lastClicked = null;
async function clickSelect(id) {
  const at = await H.bench(`safePoint(${JSON.stringify(id)})`);
  if (!at) return false;
  await H.mouseMove(at);
  await sleep(60);
  lastClicked = await H.evaluate(`(() => { const e = document.elementFromPoint(${at.x}, ${at.y}); return e ? e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(" ").filter(Boolean).join(".") : "") : null; })()`);
  await H.mouseDown(at);
  await H.mouseUp(at);
  await neutral();
  await sleep(450);
  return true;
}

/** screenshots before / after `act` around the card's content box; the ring's per-side verdict */
async function ringAround(id, act) {
  const boxA = (await S(`contentBox(${JSON.stringify(id)})`)).box;
  const pre = await shotLater();
  await act();
  const cb = await S(`contentBox(${JSON.stringify(id)})`);
  const all = unite(boxA, cb.box);
  const region = regionAround(all);
  const a = await pre(region);
  const b = await shot(region);
  const sides = await S(`ringSides(${JSON.stringify(a)}, ${JSON.stringify(b)}, ${JSON.stringify(region)}, ${JSON.stringify(cb.box)})`, 60000);
  const ok = Object.values(sides).every((v) => v >= RING_MIN);
  return { ok, sides, a, b, box: cb.box };
}
/** a screenshot of a region decided later: capture the whole viewport now, crop when the region is known */
async function shotLater() {
  const { data } = await H.page.send("Page.captureScreenshot", { format: "png" });
  return async (region) => H.evaluate(`window.__bench.crop(${JSON.stringify(data)}, ${JSON.stringify(region)})`); // crop() decodes by content, PNG or JPEG
}

/* ------------------------------------------------------------------ the checks */

async function checkRing(subjects) {
  for (const [subject, id] of subjects) {
    await clearSelection();
    await placeNode(id, 90, 70, 1);
    if (!(await H.bench(`safePoint(${JSON.stringify(id)})`))) {
      record("ring", subject, false, "no plain (non-control) spot on the card to click");
      continue;
    }
    const r = await ringAround(id, () => clickSelect(id));
    const selected = await H.evaluate(`!!window.__smoke.nodeEl(${JSON.stringify(id)})?.classList.contains("selected")`);
    const inStore = (await nodeById(id))?.selected ?? false;
    // the selection itself is its own (required) row: a ring row that is expected to fail must not hide a click that stopped selecting
    record("select", subject, selected && inStore, `.selected ${selected}, store ${inStore} (clicked ${lastClicked})`);
    const pass = selected && inStore && r.ok;
    if (!pass) {
      savePng(`ring-${subject}-before`, r.a);
      savePng(`ring-${subject}-after`, r.b);
    } else if (opt.shots) savePng(`selected-${subject}`, r.b); // --shots: the selected card as a person sees it (ring, ports, header)
    record("ring", subject, pass, `selected ${selected}/${inStore} (clicked ${lastClicked}); ring sides ${JSON.stringify(r.sides)} (need >= ${RING_MIN} each)`);
  }
}

async function checkBoxSelect(id) {
  await clearSelection();
  await placeNode(id, 260, 160, 1);
  const cb = await S(`contentBox(${JSON.stringify(id)})`);
  // a rubber band from an empty spot of the pane just outside the card to 30 px inside it, touching no other card
  const n = cb.node;
  const cx = Math.round((n.l + n.r) / 2);
  const cy = Math.round((n.t + n.b) / 2);
  const candidates = [
    [{ x: cx, y: n.t - 30 }, { x: cx + 30, y: n.t + 30 }],
    [{ x: cx, y: n.b + 30 }, { x: cx + 30, y: n.b - 30 }],
    [{ x: n.l - 10, y: cy }, { x: n.l + 30, y: cy + 30 }],
    [{ x: n.r + 10, y: cy }, { x: n.r - 30, y: cy + 30 }],
  ];
  let start = null;
  let end = null;
  for (const [a, b] of candidates) {
    if (!(await S(`paneAt(${Math.round(a.x)}, ${Math.round(a.y)})`))) continue;
    const touched = await H.evaluate(`(() => { const r = { l: ${Math.min(a.x, b.x)}, t: ${Math.min(a.y, b.y)}, r: ${Math.max(a.x, b.x)}, b: ${Math.max(a.y, b.y)} }; return [...document.querySelectorAll(".react-flow__node")].filter((el) => { const q = el.getBoundingClientRect(); return q.right > r.l && q.left < r.r && q.bottom > r.t && q.top < r.b; }).length; })()`);
    if (touched === 1) {
      start = { x: Math.round(a.x), y: Math.round(a.y) };
      end = { x: Math.round(b.x), y: Math.round(b.y) };
      break;
    }
  }
  if (!start) return record("box", "one-card-selected", false, "no empty spot beside the card for a rubber band that touches only it");
  let group = null;
  const r = await ringAround(id, async () => {
    await H.drag(start, end, { steps: 12, ms: 200 });
    await sleep(300);
    group = await S("groupRect()");
    await neutral();
    await sleep(300);
  });
  const selected = (await S("nodes()")).filter((n) => n.selected).map((n) => n.id);
  const one = selected.length === 1 && selected[0] === id;
  const noGroup = !group || !group.visible;
  record("box", "one-card-selected", one, `selected ${JSON.stringify(selected.length === 1 ? subjectOf(await nodeById(selected[0])) : selected.length)}`);
  record("box", "one-card-ring", r.ok, `ring sides ${JSON.stringify(r.sides)}`);
  record("box", "no-group-rect", noGroup, group ? `dashed group rectangle ${group.w}x${group.h} visible ${group.visible}` : "no group rectangle");
  if (!r.ok || !noGroup) savePng("box-after", r.b);
}

async function checkDrag(id) {
  await clearSelection();
  await placeNode(id, 260, 160, 1);
  const before = await nodeById(id);
  const at = await H.bench(`safePoint(${JSON.stringify(id)})`);
  await H.drag(at, { x: at.x + 120, y: at.y + 60 }, { steps: 20, ms: 350 });
  await sleep(300);
  const moved = await nodeById(id);
  const dx = moved.x - before.x;
  const dy = moved.y - before.y;
  const movedOk = Math.abs(dx - 120) <= 30 && Math.abs(dy - 60) <= 30;
  record("drag", "moves", movedOk, `store moved by (${Math.round(dx)}, ${Math.round(dy)}), wanted about (120, 60)`);
  await neutral();
  await H.key("z", { modifiers: MOD_CTRL });
  await sleep(350);
  const back = await nodeById(id);
  record("drag", "undo", Math.abs(back.x - before.x) <= 1 && Math.abs(back.y - before.y) <= 1, `after Ctrl+Z at (${Math.round(back.x)}, ${Math.round(back.y)}), was (${Math.round(before.x)}, ${Math.round(before.y)})`);
}

async function checkConnect(genId, goodId, badId) {
  await clearSelection();
  const ns = await S("nodes()");
  const g = ns.find((n) => n.id === genId);
  const good = ns.find((n) => n.id === goodId);
  const bad = ns.find((n) => n.id === badId);
  const l = Math.min(g.x, good.x, bad.x);
  const t = Math.min(g.y, good.y, bad.y);
  const r = Math.max(g.x + g.w, good.x + good.w, bad.x + bad.w);
  const b = Math.max(g.y + g.h, good.y + good.h, bad.y + bad.h);
  const pane = await S("paneBox()");
  const zoom = Math.min(1, ((pane.w - 160) / (r - l)) * 0.95, ((pane.h - 160) / (b - t)) * 0.95);
  await S(`place(${JSON.stringify({ x: l, y: t })}, 80, 80, ${zoom})`);
  await sleep(400);
  const count = async () => (await S("edges()")).length;
  const n0 = await count();
  const from = await S(`handleCentre(${JSON.stringify(goodId)}, "out")`);
  const to = await S(`handleCentre(${JSON.stringify(genId)}, "ref")`);
  if (!from || !to) return record("connect", "compatible", false, `ports not found (out ${!!from}, ref ${!!to}) at zoom ${zoom.toFixed(2)}`);
  await H.drag(from, to, { steps: 16, ms: 300 });
  await sleep(400);
  const made = (await S("edges()")).filter((e) => e.source === goodId && e.target === genId && e.targetHandle === "ref");
  const n1 = await count();
  record("connect", "compatible", made.length === 1 && n1 === n0 + 1, `image out -> generator ref: edges ${n0} -> ${n1}`);
  if (n1 > n0) {
    await neutral();
    await H.key("z", { modifiers: MOD_CTRL }); // take the new edge back
    await sleep(300);
  }
  const n2 = await count();
  const from2 = await S(`handleCentre(${JSON.stringify(badId)}, "out")`);
  const to2 = await S(`handleCentre(${JSON.stringify(genId)}, "ref")`);
  if (!from2 || !to2) return record("connect", "incompatible", false, "ports not found");
  await H.drag(from2, to2, { steps: 16, ms: 300 });
  await sleep(400);
  const n3 = await count();
  record("connect", "incompatible", n3 === n2, `video out -> image generator ref: edges ${n2} -> ${n3}`);
  await neutral();
}

async function checkDelete(id) {
  await clearSelection();
  await placeNode(id, 260, 160, 1);
  await clickSelect(id);
  const n0 = (await S("nodes()")).length;
  await H.key("Delete");
  await sleep(350);
  const gone = !(await nodeById(id));
  const n1 = (await S("nodes()")).length;
  record("delete", "removes", gone && n1 === n0 - 1, `Delete: nodes ${n0} -> ${n1}, card gone ${gone}`);
  await H.key("z", { modifiers: MOD_CTRL });
  await sleep(350);
  const back = !!(await nodeById(id));
  record("delete", "undo", back && (await S("nodes()")).length === n0, `Ctrl+Z: card back ${back}`);
}

async function checkHover(subject, id) {
  await clearSelection();
  await placeNode(id, 260, 120, 0.6);
  await sleep(600);
  const cb = await S(`contentBox(${JSON.stringify(id)})`);
  const target = { x: Math.round((cb.node.l + cb.node.r) / 2), y: Math.round(cb.node.t + (cb.node.b - cb.node.t) * 0.45) };
  const watch = H.bench(`watchNode(${JSON.stringify(id)}, 1500)`);
  await sleep(60);
  // a person's pointer: onto the card, then a small move (the hover intent ignores the first move after a gesture —
  // placing the view above is one — so a single synthetic move would never hover a card on the node shell)
  await H.mouseMove(target);
  await sleep(30);
  await H.mouseMove({ x: target.x + 3, y: target.y + 2 });
  const states = await watch;
  await neutral();
  const runs = states.runs.map((r) => `${r.state}@${r.fromMs}`).join(" > ");
  record("hover", subject, states.blankFrames === 0, `blank frames ${states.blankFrames}; ${runs}`);
  // and the hover really plays: a check that never saw the video could not have seen a blank frame either
  const played = states.runs.find((r) => r.state === "video-frame");
  record("hover-plays", subject, !!played, played ? `the clip's first frame at ${played.fromMs} ms` : `no video frame within 1.5 s; ${runs}`);
  await sleep(300);
}

/** hold Space over an empty spot of the pane and drag: the viewport must follow the pointer */
async function spaceDrag(subject, note) {
  const pane = await S("paneBox()");
  let from = null;
  for (let y = pane.top + 40; y < pane.top + pane.h * 0.6 && !from; y += 23) for (let x = pane.left + pane.w * 0.55; x < pane.left + pane.w - 60 && !from; x += 31) if (await S(`paneAt(${Math.round(x)}, ${Math.round(y)})`)) from = { x: Math.round(x), y: Math.round(y) };
  if (!from) return record("space", subject, false, "no empty pane spot found");
  const v0 = await S("viewport()");
  await H.mouseMove(from);
  await H.key(" ", { up: false });
  await sleep(120);
  await H.drag(from, { x: from.x - 150, y: from.y + 80 }, { steps: 16, ms: 300 });
  await H.key(" ", { down: false });
  await sleep(300);
  const v1 = await S("viewport()");
  const dx = v1.x - v0.x;
  const dy = v1.y - v0.y;
  record("space", subject, Math.abs(dx + 150) <= 20 && Math.abs(dy - 80) <= 20, `viewport moved by (${Math.round(dx)}, ${Math.round(dy)}), wanted (-150, 80)${note}`);
}

async function checkSpacePan(anchorId) {
  await clearSelection();
  await placeNode(anchorId, 60, 60, 0.6);
  // the control: Space + drag without the strip (proves the probe itself)
  await spaceDrag("pan-no-strip", "");
  await placeNode(anchorId, 60, 60, 0.6);
  const opened = await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: true }).then((r) => r.ok)`);
  await sleep(900);
  const strip = await H.evaluate(`document.body.classList.contains("has-canvas-timeline")`);
  if (!opened || !strip) return record("space", "pan-with-strip", false, `the strip did not open (command ok ${opened}, body class ${strip})`);
  // the strip was the last thing touched: click into it first (a person opens it and works in it)
  const stripSpot = await H.evaluate(`(() => { const s = document.querySelector('.canvas-stage .canvas-tl-open, .canvas-stage [class*="canvas-tl"]'); if (!s) return null; const r = s.getBoundingClientRect(); return r.height > 20 ? { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height * 0.5) } : null; })()`);
  if (stripSpot) {
    await H.click(stripSpot);
    await sleep(200);
  }
  await spaceDrag("pan-with-strip", `; the strip clicked first ${!!stripSpot}`);
  await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: false })`);
  await sleep(400);
}

/**
 * The key router's plugin surfaces and modals, as a person meets them: with a card selected, a click into the strip
 * hands it the keys — Backspace / Delete / Escape with no clip selected are not the strip's, and they must NOT reach
 * the cards (never a sibling surface); Escape closes the palette; a dialog over the fullscreen viewer owns Escape.
 */
async function checkKeys(cardId) {
  await clearSelection();
  await placeNode(cardId, 260, 160, 1);
  await clickSelect(cardId);
  const n0 = (await S("nodes()")).length;
  const opened = await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: true }).then((r) => r.ok)`);
  await sleep(900);
  const spot = await S("laneBox()");
  if (!opened || !spot) {
    record("keys", "strip-keeps-cards", false, `the strip did not open (command ok ${opened}, lanes ${!!spot})`);
  } else {
    await H.click(spot); // a click on the empty lanes: the strip takes the keys (and clears its clip selection)
    await sleep(250);
    for (const k of ["Backspace", "Delete", "Escape"]) {
      await H.key(k);
      await sleep(200);
    }
    const after = await S("nodes()");
    const still = after.find((n) => n.id === cardId);
    record("keys", "strip-keeps-cards", after.length === n0 && !!still && still.selected, `after a strip click, Backspace / Delete / Escape: nodes ${n0} -> ${after.length}, the card still selected ${!!still && still.selected}`);
  }
  await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: false })`);
  await sleep(400);
  // the palette is a modal: Escape closes it
  await H.key("k", { modifiers: MOD_CTRL });
  await sleep(250);
  const palOpen = await H.evaluate(`import("/src/state/appStore.ts").then((m) => m.useApp.getState().paletteOpen)`);
  await H.key("Escape");
  await sleep(250);
  const palClosed = await H.evaluate(`import("/src/state/appStore.ts").then((m) => !m.useApp.getState().paletteOpen)`);
  record("keys", "palette-escape", palOpen && palClosed, `Ctrl+K opened the palette ${palOpen}; Escape closed it ${palClosed}`);
  // a dialog over the fullscreen viewer: the first Escape closes the dialog only, the second the viewer
  await H.evaluate(`window.__smoke.run("media.fullscreen", { nodeId: ${JSON.stringify(cardId)} })`);
  await sleep(500);
  await H.evaluate(`import("/src/ui/dialogs.tsx").then((m) => void m.openDialog({ title: "smoke" }))`);
  await sleep(400);
  const state = () => H.evaluate(`Promise.all([import("/src/state/appStore.ts"), import("/src/ui/dialogs.tsx")]).then(([a, d]) => ({ fs: a.useApp.getState().fullscreen !== null, dialogs: d.useDialogs.getState().stack.length }))`);
  const s0 = await state();
  await H.key("Escape");
  await sleep(300);
  const s1 = await state();
  await H.key("Escape");
  await sleep(300);
  const s2 = await state();
  record("keys", "dialog-over-fullscreen", s0.fs && s0.dialogs === 1 && s1.fs && s1.dialogs === 0 && !s2.fs, `open ${JSON.stringify(s0)} -> Esc ${JSON.stringify(s1)} -> Esc ${JSON.stringify(s2)}`);
  await neutral();
}

/**
 * The key router's leftovers and the cursor tools (L7b), with the strip under the canvas OPEN: the zoom pill and its
 * cursor tools stay visible and clickable (the strip hides only the dock's node buttons), H / V / Z switch the tool
 * after a click on the canvas, and `/` focuses the Navigator's node search (a canvas-tab binding, no listener of its own).
 */
async function checkTools() {
  const app = (expr) => H.evaluate(`import("/src/state/appStore.ts").then((m) => { const s = m.useApp.getState(); return ${expr}; })`);
  const panel0 = await app("s.sidebarPanel");
  const opened = await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: true }).then((r) => r.ok)`);
  await sleep(900);
  if (!opened) return record("tools", "strip-open", false, "the strip did not open");
  const pill = await H.evaluate(`(() => {
    const tools = document.querySelector(".canvas-stage-main .zoom-ctl .cursor-tools");
    if (!tools) return null;
    const btns = [...tools.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return { x: Math.round(x), y: Math.round(y), w: r.width, hit: tools.contains(document.elementFromPoint(x, y)) }; });
    const dock = document.querySelector(".dock");
    return { btns, shown: tools.checkVisibility({ visibilityProperty: true }), dockHidden: !dock || getComputedStyle(dock).display === "none" };
  })()`);
  const visible = !!pill && pill.shown && pill.btns.length === 4 && pill.btns.every((b) => b.w > 0 && b.hit);
  record("tools", "visible-with-strip", visible, `the pill's cursor tools ${JSON.stringify(pill)}`);
  if (pill?.btns[1]?.hit) {
    await H.click(pill.btns[1]); // the Hand button
    await sleep(200);
    const hand = await app("s.tool");
    await H.click(pill.btns[0]); // back to Select
    await sleep(200);
    record("tools", "click-with-strip", hand === "hand" && (await app("s.tool")) === "select", `a click on the Hand button -> ${hand}; on Select -> ${await app("s.tool")}`);
  }
  // the canvas takes the keys again (a click on the empty pane), then H / Z / V
  await clearSelection();
  const emptyPane = () => H.evaluate(`(() => { const r = document.querySelector(".react-flow__pane").getBoundingClientRect(); for (let fy = 0.15; fy < 0.9; fy += 0.1) for (let fx = 0.1; fx < 0.9; fx += 0.1) { const x = r.left + r.width * fx, y = r.top + r.height * fy; if (window.__smoke.paneAt(x, y)) return { x: Math.round(x), y: Math.round(y) }; } return null; })()`);
  const p = await emptyPane();
  if (!p) return record("tools", "keys-with-strip", false, "no empty pane point to click");
  await H.click(p);
  await sleep(200);
  const seen = [];
  for (const k of ["h", "z", "v"]) {
    await H.key(k);
    await sleep(200);
    seen.push(await app("s.tool"));
  }
  record("tools", "keys-with-strip", seen.join(",") === "hand,zoom,select", `H, Z, V with the strip open -> ${seen.join(", ")}`);
  // '/' focuses the Navigator's search (the panel open), and Escape in it leaves the field
  await H.evaluate(`window.__smoke.run("sidebar.setPanel", { id: "navigator" })`);
  await sleep(400);
  await H.click((await emptyPane()) ?? p);
  await sleep(200);
  await H.key("/");
  await sleep(200);
  const focused = await H.evaluate(`!!document.activeElement && document.activeElement.classList.contains("navp-search") && document.activeElement.value === ""`);
  await H.key("Escape");
  await sleep(150);
  record("tools", "slash-focuses-search", focused, `'/' focused the Navigator search (empty, no slash typed): ${focused}`);
  await H.evaluate(`import("/src/state/appStore.ts").then((m) => m.useApp.getState().setSidebarPanel(${JSON.stringify(panel0)}))`);
  await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: false })`);
  await sleep(400);
  await neutral();
}

/**
 * The hidden canvas tab (C8): Canvas -> Studio -> Canvas. On the Studio tab the canvas stays laid out at its size but
 * is invisible and unhit (visibility, never display:none), the Inspector yields its video, and the canvas's keys stay
 * off (the key router does not keep the hidden canvas surface: Delete on the Studio tab never deletes the selected
 * card). Back on the canvas React Flow re-measures nothing, the pane has its size, and the Inspector plays again.
 */
async function checkTabs(videoId) {
  const playingSoon = async () => {
    for (let i = 0; i < 40; i++) {
      const p = await H.bench("playingOutside()");
      if (p.count > 0) return p;
      await sleep(200);
    }
    return null;
  };
  await clearSelection();
  await placeNode(videoId, 90, 70, 0.6);
  await clickSelect(videoId); // the canvas surface is the last one clicked; the Inspector plays the card
  const before = await playingSoon();
  const pane0 = await S("paneBox()");
  const n0 = (await S("nodes()")).length;
  const away = await H.bench(`viewTab("Studio")`);
  if (away !== true) return record("tabs", "studio-canvas", false, `no Studio tab (tabs: ${away})`);
  await sleep(800);
  const hidden = await H.evaluate(`(() => {
    const v = document.querySelector(".canvas-view");
    const r = document.querySelector(".react-flow")?.getBoundingClientRect();
    const playing = [...document.querySelectorAll(".canvas-view video")].filter((x) => !x.paused).length;
    return { cls: v ? v.className : null, vis: v ? getComputedStyle(v).visibility : null, w: Math.round(r ? r.width : 0), h: Math.round(r ? r.height : 0), playing };
  })()`);
  record("tabs", "canvas-laid-out-hidden", (hidden.cls ?? "").split(" ").includes("is-hidden") && hidden.vis === "hidden" && Math.abs(hidden.w - Math.round(pane0.w)) <= 1 && Math.abs(hidden.h - Math.round(pane0.h)) <= 1, `on the Studio tab the canvas view is "${hidden.cls}" (visibility ${hidden.vis}), the pane ${hidden.w}x${hidden.h} (on the canvas ${Math.round(pane0.w)}x${Math.round(pane0.h)})`);
  record("tabs", "inspector-yields", !!before && hidden.playing === 0, `the Inspector played on the canvas ${!!before}; videos playing inside the hidden canvas on the Studio tab: ${hidden.playing}`);
  const surface = await H.evaluate(`import("/src/shortcuts/router.ts").then((m) => m.activeSurface())`);
  await H.key("Delete");
  await sleep(300);
  const n1 = (await S("nodes()")).length;
  record("tabs", "keys-on-studio", surface !== "canvas" && n1 === n0, `the active key surface on the Studio tab is "${surface}"; Delete there: canvas nodes ${n0} -> ${n1}`);
  // every other tab: React Flow writes an inline visibility:visible on each measured card and gives cards / ports
  // pointer-events:all, and the absolute canvas view paints after a tab's in-flow box - so visibility / pointer-events
  // on the hidden view alone let the cards paint over, and take clicks from, a tab without positioned panes (Documents,
  // Library, Settings...; the Studio's positioned panes hide it). content-visibility:hidden is what stops it: a grid of
  // hit tests over the window must never land inside the hidden canvas, and each tab fills the view host.
  const labels = await H.evaluate(`[...document.querySelectorAll(".topbar .view-switch button")].map((b) => b.textContent.trim() || b.title)`);
  const sweep = [];
  for (const label of labels.filter((l) => l && l !== "Canvas")) {
    if ((await H.bench(`viewTab(${JSON.stringify(label)})`)) !== true) continue;
    await sleep(400);
    sweep.push({ label, ...(await H.evaluate(`(() => {
      let hits = 0;
      for (let x = 5; x < innerWidth; x += 20) for (let y = 5; y < innerHeight; y += 20) if (document.elementFromPoint(x, y)?.closest(".canvas-view")) hits++;
      const host = document.querySelector(".view-host"), tab = host?.lastElementChild;
      const h = host?.getBoundingClientRect(), t = tab?.getBoundingClientRect();
      const fills = !!h && !!t && tab !== document.querySelector(".canvas-view") && Math.abs(h.width - t.width) <= 1 && Math.abs(h.height - t.height) <= 1;
      return { hits, fills };
    })()`)) });
  }
  const leaks = sweep.filter((t) => t.hits > 0);
  record("tabs", "no-paint-through", sweep.length >= 2 && leaks.length === 0, `hit tests landing inside the hidden canvas per tab: ${sweep.map((t) => `${t.label} ${t.hits}`).join(", ")}`);
  const short = sweep.filter((t) => !t.fills);
  record("tabs", "tab-fills-host", sweep.length >= 2 && short.length === 0, short.length ? `tabs that do not fill .view-host: ${short.map((t) => t.label).join(", ")}` : `${sweep.length} tabs fill .view-host`);
  if ((await H.bench(`viewTab("Studio")`)) === true) await sleep(300);
  const c0 = await H.counters();
  await H.bench(`viewTab("Canvas")`);
  await sleep(600);
  const c1 = await H.counters();
  const pane1 = await S("paneBox()");
  const remeasured = c0 && c1 ? c1.totals.rfDimensionChanges - c0.totals.rfDimensionChanges : null;
  record("tabs", "return-no-remeasure", remeasured === 0 && Math.abs(pane1.w - pane0.w) <= 1 && Math.abs(pane1.h - pane0.h) <= 1, `back on the canvas: React Flow re-measured ${remeasured} nodes; the pane ${Math.round(pane1.w)}x${Math.round(pane1.h)}`);
  const again = await playingSoon();
  record("tabs", "inspector-plays-again", !!again, `the Inspector plays the selected card again after the return: ${!!again}`);
  await clearSelection();
}

async function checkBoxFit(subjects) {
  for (const [subject, id] of subjects) {
    await clearSelection();
    await placeNode(id, 90, 70, 1);
    const cb = await S(`contentBox(${JSON.stringify(id)})`);
    const ports = await S(`ports(${JSON.stringify(id)})`);
    const fits = cb.over.length === 0;
    record("box-fit", subject, fits, fits ? `inside its ${Math.round(cb.node.r - cb.node.l)}x${Math.round(cb.node.b - cb.node.t)} box (scroll ${cb.scroll.sw}/${cb.scroll.cw} x ${cb.scroll.sh}/${cb.scroll.ch})` : `overflows its ${Math.round(cb.node.r - cb.node.l)}x${Math.round(cb.node.b - cb.node.t)} box: ${cb.over.join("; ")}`);
    const off = ports.filter((p) => Math.abs(p.dx) > 2);
    if (ports.length) record("ports", subject, off.length === 0, off.length ? `output ports off the right edge: ${off.map((p) => `${p.id} ${p.dx > 0 ? "+" : ""}${p.dx}px`).join(", ")}` : `${ports.map((p) => p.id).join(", ")} on the right edge`);
  }
}

/**
 * waves (media standard S6): a sound card on screen never reads or decodes its file — its waveform is a
 * persisted peaks need (a dotted line until the clip is opened once). The old per-card getPeaks fetched
 * the whole file an idle slice after mount (every card mounts at open). Each sound card is brought into
 * view, then 2.5 s pass; no resource entry since the page loaded may name its file. It runs before every
 * other check: selecting (the Inspector), hovering and playing a card read its file on purpose.
 */
async function checkWaves(ids) {
  for (const [subject, id] of ids) {
    await clearSelection();
    await placeNode(id, 120, 80, 1);
    await sleep(2500);
    const files = await H.evaluate(`(() => {
      const n = window.__smoke.store.getState().nodes.find((x) => x.id === ${JSON.stringify(id)});
      const d = (n && n.data) || {};
      const want = [d.path, d.blobKey].filter(Boolean).map((p) => String(p).split("/").pop());
      const hit = performance.getEntriesByType("resource").map((e) => e.name).filter((u) => want.some((w) => w && u.includes(w)));
      return { want, hit };
    })()`);
    record("waves", subject, files.hit.length === 0, files.hit.length === 0 ? `no read of ${files.want.join(", ") || "its bytes"} at mount` : `the card read its file: ${files.hit.join(", ")}`);
  }
  // opening one in the Inspector makes its waveform (the AudioView's need may decode in the page, once)
  const [, first] = ids[0];
  await placeNode(first, 120, 80, 1);
  await clickSelect(first);
  let made = 0;
  for (let i = 0; i < 40 && made < 1; i++) {
    await sleep(200);
    made = await H.evaluate(`import("/src/media/jobs/peaksJob.ts").then((m) => m.peaksStats().made)`);
  }
  record("waves", "inspect-makes", made >= 1, made >= 1 ? `the Inspector made ${made} waveform(s)` : `the Inspector made no waveform within 8 s (media q ${JSON.stringify(await H.evaluate('import("/src/media/mediaWiring.ts").then((m) => m.mediaScheduler.stats())'))})`);
  await clearSelection();
}

async function checkPlayback(id) {
  await clearSelection();
  await placeNode(id, 90, 70, 0.6);
  await clickSelect(id);
  let playing = null;
  for (let i = 0; i < 40; i++) {
    playing = await H.bench("playingOutside()");
    if (playing.count > 0) break;
    await sleep(200);
  }
  if (!playing || playing.count === 0) return record("playback", "inspector-store-writes", false, "the Inspector did not play the selected video within 8 s");
  // M4: the Inspector's poster comes through the media scheduler (usePicture, the poster tier) - the same decodable picture as before
  const poster = await H.evaluate(`(async () => {
    const v = [...document.querySelectorAll("video")].find((x) => !x.closest(".react-flow"));
    const src = v?.getAttribute("poster") ?? null;
    if (!src) return { src: null, w: 0 };
    const img = new Image();
    img.src = src;
    try { await img.decode(); } catch { return { src, w: -1 }; }
    return { src: src.slice(0, 5), w: img.naturalWidth, h: img.naturalHeight };
  })()`);
  record("playback", "inspector-poster", !!poster?.src && poster.w > 0, `the Inspector video's poster= ${poster?.src ?? "missing"} decodes at ${poster?.w ?? 0}x${poster?.h ?? 0}`);
  await sleep(500);
  const a = await H.counters();
  const t1 = playing.t;
  await sleep(2000);
  const b = await H.counters();
  const after = await H.bench("playingOutside()");
  const writes = b.totals.storeUpdates - a.totals.storeUpdates;
  const advanced = after.count > 0 && after.t !== t1;
  record("playback", "inspector-store-writes", advanced && writes <= 2, `2 s of Inspector playback (video advancing ${advanced}): ${writes} store writes (per-frame writing would be ~${2 * 60}+; allowed <= 2 event commits)`);
  await clearSelection();
}

/**
 * The transport clock (M9): the sequence card's player in the Inspector drives clocks.transport. Paused, its draw loop
 * asks for no frame; playing, the clock moves and the store is not written per frame; a pause commits once = the clock.
 * The page counts requestAnimationFrame calls made from the Preview's loop (the dev server keeps file names in stacks).
 */
async function checkTransport(seqNodeId) {
  await clearSelection();
  const seqDoc = await H.evaluate(`window.__smoke.store.getState().nodes.find((n) => n.id === ${JSON.stringify(seqNodeId)})?.data?.sequenceId ?? null`);
  if (!seqDoc) return record("playback", "transport-drives", false, "the seeded sequence card has no sequenceId");
  await H.evaluate(`(async () => {
    const st = await import("/src/plugins/studio/timeline/store.ts");
    await st.initTimelines();
    st.useTimeline.getState().setActive(${JSON.stringify(seqDoc)});
    if (!window.__m9raf) {
      window.__m9raf = { n: 0 };
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        const stack = new Error().stack ?? "";
        if (/previewLoop|drawLoop/.test(stack)) window.__m9raf.n++;
        return raf(cb);
      };
    }
  })()`);
  await placeNode(seqNodeId, 90, 70, 0.6);
  await clickSelect(seqNodeId);
  const clockOf = `import("/src/kernel/media/playClock.ts").then((m) => { const f = m.clocks.transport.get(); return { t: f.t, playing: f.playing, sourceId: f.sourceId }; })`;
  let f = null;
  for (let i = 0; i < 30; i++) {
    f = await H.evaluate(clockOf);
    if (f.sourceId === seqDoc) break;
    await sleep(200);
  }
  record("playback", "transport-drives", f?.sourceId === seqDoc, `the sequence card's player drives clocks.transport (sourceId ${f?.sourceId ?? "none"}, want ${seqDoc})`);
  if (f?.sourceId !== seqDoc) return clearSelection();
  await sleep(600);
  const rafIdle0 = await H.evaluate("window.__m9raf.n");
  await sleep(1500);
  const rafIdle = (await H.evaluate("window.__m9raf.n")) - rafIdle0;
  record("playback", "transport-paused-no-frames", rafIdle === 0, `1.5 s paused: the Preview's loop asked for ${rafIdle} frame(s) (want 0)`);
  await H.evaluate(`window.__smoke.run("studio.seek", { sec: 0 }).then(() => window.__smoke.run("studio.togglePlay", {}))`);
  await sleep(400);
  const a = await H.counters();
  const r0 = await H.evaluate("window.__m9raf.n");
  const c0 = await H.evaluate(clockOf);
  await sleep(2000);
  const b = await H.counters();
  const r1 = await H.evaluate("window.__m9raf.n");
  const c1 = await H.evaluate(clockOf);
  const writes = b.totals.storeUpdates - a.totals.storeUpdates;
  const moved = c1.playing && c1.t > c0.t + 0.5;
  record("playback", "transport-store-writes", moved && writes <= 2 && r1 - r0 >= 30, `2 s of sequence playback: the clock ${c0.t.toFixed(2)} -> ${c1.t.toFixed(2)} (playing ${c1.playing}), ${r1 - r0} Preview frames, ${writes} store writes (per-frame writing would be ~120; allowed <= 2)`);
  const paused = await H.evaluate(`window.__smoke.run("studio.togglePlay", {}).then(async () => {
    const st = await import("/src/plugins/studio/timeline/store.ts");
    const pc = await import("/src/kernel/media/playClock.ts");
    const f = pc.clocks.transport.get();
    return { committed: st.useTimeline.getState().transport.playheadSec, clock: f.t, playing: f.playing };
  })`);
  record("playback", "transport-pause-commits", !paused.playing && Math.abs(paused.committed - paused.clock) < 0.001 && paused.committed > 0, `pause: committed ${paused.committed} vs clock ${paused.clock.toFixed(4)} (playing ${paused.playing})`);
  await sleep(500);
  const p0 = await H.evaluate("window.__m9raf.n");
  await sleep(1500);
  const p1 = (await H.evaluate("window.__m9raf.n")) - p0;
  record("playback", "transport-paused-after-play", p1 === 0, `1.5 s after the pause: the Preview's loop asked for ${p1} frame(s) (want 0)`);
  // a cut boundary holds: played across the first cut of the main track, the clock never stops or steps back
  const cut = await H.evaluate(`import("/src/plugins/studio/timeline/store.ts").then((st) => {
    const d = st.useTimeline.getState().docs.find((x) => x.id === ${JSON.stringify(seqDoc)});
    const main = d?.tracks.find((t) => t.main);
    const c = main && main.clips.length > 1 ? main.clips[0] : null;
    return c ? c.startSec + (c.outSec - c.inSec) / c.speed : null;
  })`);
  if (cut === null) record("playback", "transport-cut", false, "the seeded sequence has fewer than two clips on its main track");
  else {
    await H.evaluate(`window.__smoke.run("studio.seek", { sec: ${Math.max(0, cut - 0.6)} }).then(() => window.__smoke.run("studio.togglePlay", {}))`);
    const ts = [];
    for (let i = 0; i < 16; i++) {
      await sleep(100);
      ts.push((await H.evaluate(clockOf)).t);
    }
    await H.evaluate(`window.__smoke.run("studio.pausePreview", {})`);
    const back = ts.some((t, i) => i > 0 && t < ts[i - 1] - 0.001);
    let stall = 0;
    for (let i = 1, run = 0; i < ts.length; i++) {
      run = ts[i] - ts[i - 1] < 0.001 ? run + 100 : 0;
      stall = Math.max(stall, run);
    }
    const crossed = ts.at(-1) > cut + 0.4;
    record("playback", "transport-cut", crossed && !back && stall <= 300, `across the cut at ${cut.toFixed(2)} s: the clock ${ts[0].toFixed(2)} -> ${ts.at(-1).toFixed(2)}, longest stall ${stall} ms, stepped back ${back}`);
  }
  await clearSelection();
}

/** a right-click (press + release of the right button): the browser fires contextmenu */
async function rightClick(p) {
  await H.mouseMove(p);
  await H.page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "right", buttons: 2, clickCount: 1 });
  await H.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "right", buttons: 0, clickCount: 1 });
  await sleep(250);
  return S("takeMenu()");
}
/** a click with the Shift key held down the way a person does it (React Flow reads the key; the handler reads shiftKey);
 *  `jitter` px of pointer movement between the press and the release, as a real hand makes */
async function shiftClick(p, jitter = 0) {
  await H.key("Shift", { code: "ShiftLeft", vk: 16, modifiers: MOD_SHIFT, up: false });
  if (!jitter) await H.click(p, MOD_SHIFT);
  else {
    const q = { x: p.x + jitter, y: p.y + Math.ceil(jitter / 2) };
    await H.mouseMove(p);
    await H.mouseDown(p, MOD_SHIFT);
    await H.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: q.x, y: q.y, button: "left", buttons: 1, modifiers: MOD_SHIFT });
    await H.mouseUp(q, MOD_SHIFT);
  }
  await H.key("Shift", { code: "ShiftLeft", vk: 16, modifiers: 0, down: false });
  await sleep(300);
}
/** fit a few cards into the pane (at most 100 %) */
async function frame(ids) {
  const ns = (await S("nodes()")).filter((n) => ids.includes(n.id));
  const l = Math.min(...ns.map((n) => n.x));
  const t = Math.min(...ns.map((n) => n.y));
  const r = Math.max(...ns.map((n) => n.x + n.w));
  const b = Math.max(...ns.map((n) => n.y + n.h));
  const pane = await S("paneBox()");
  const zoom = Math.min(1, ((pane.w - 160) / (r - l)) * 0.95, ((pane.h - 160) / (b - t)) * 0.95);
  await S(`place(${JSON.stringify({ x: l, y: t })}, 80, 80, ${zoom})`);
  await sleep(400);
}
const selectedIds = async () => (await S("nodes()")).filter((n) => n.selected).map((n) => n.id).sort();

async function checkBinding({ a, b, textId, videoId, seqId }) {
  // Shift-click adds a card to the selection, a second Shift-click takes it out again
  await clearSelection();
  await frame([a, b]);
  await clickSelect(a);
  await shiftClick(await H.bench(`safePoint(${JSON.stringify(b)})`));
  const both = await selectedIds();
  record("shift", "adds", JSON.stringify(both) === JSON.stringify([a, b].sort()), `selected after Shift-click: ${both.length} (${both.join(", ")})`);
  await shiftClick(await H.bench(`safePoint(${JSON.stringify(a)})`));
  const one = await selectedIds();
  record("shift", "removes", JSON.stringify(one) === JSON.stringify([b]), `selected after a second Shift-click on the first: ${one.join(", ") || "none"}`);
  // the same with a hand's 2 px of movement between the press and the release (Shift is not React Flow's rubber-band key,
  // so the press never starts a box that clears the selection)
  await shiftClick(await H.bench(`safePoint(${JSON.stringify(a)})`), 2);
  const jittered = await selectedIds();
  record("shift", "jitter-adds", JSON.stringify(jittered) === JSON.stringify([a, b].sort()), `selected after a Shift-click that moved 2 px: ${jittered.join(", ") || "none"}`);
  await neutral();

  // the other half of box:no-group-rect: a rubber band over SEVERAL cards keeps React Flow's dashed group box
  await clearSelection();
  await frame([a, b]);
  const pb = await S("paneBox()");
  let bandFrom = null;
  for (let y = pb.top + 12; y < pb.top + 78 && !bandFrom; y += 11) for (let x = pb.left + 12; x < pb.left + 78 && !bandFrom; x += 11) if (await S(`paneAt(${Math.round(x)}, ${Math.round(y)})`)) bandFrom = { x: Math.round(x), y: Math.round(y) };
  const bandTo = await H.bench(`safePoint(${JSON.stringify(b)})`);
  let several = null;
  if (bandFrom && bandTo) {
    await H.drag(bandFrom, bandTo, { steps: 14, ms: 250 });
    await sleep(300);
    several = await S("groupRect()");
  }
  const boxed = await selectedIds();
  await neutral();
  record("box", "group-rect-several", boxed.length > 1 && !!several && several.visible, bandFrom ? `boxed ${boxed.length} card(s); ${several ? `dashed group rectangle ${several.w}x${several.h} visible ${several.visible}` : "no group rectangle"}` : "no empty pane spot to start a rubber band");

  // the right-click menus: a card, the selection box around two selected cards, an arrow, the pane
  await clearSelection();
  const card = await rightClick(await H.bench(`safePoint(${JSON.stringify(a)})`));
  record("menu", "node", !!card && card.at(-1) === "Delete", `rows: ${card ? card.join(" | ") : "no menu"}`);
  await clearSelection();
  await H.evaluate(`window.__smoke.store.getState().mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((n) => ({ ...n, selected: n.id === ${JSON.stringify(a)} || n.id === ${JSON.stringify(b)} })) }), { snapshot: false })`);
  await sleep(300);
  // the dashed selection box lets clicks through (pointer-events: none), so a right-click on a selected CARD is the
  // selection's menu: its batch rows and "Delete 2 node(s)"
  const sel = await rightClick(await H.bench(`safePoint(${JSON.stringify(b)})`));
  record("menu", "selection", !!sel && sel.at(-1) === "Delete 2 node(s)", `rows: ${sel ? sel.join(" | ") : "no menu"}`);
  await clearSelection();
  const edge = (await S("edges()"))[0];
  await frame([edge.source, edge.target]);
  const ep = await S(`edgePoint(${JSON.stringify(edge.id)})`);
  const em = ep ? await rightClick(ep) : null;
  record("menu", "edge", !!em && em.join() === "Delete connection", ep ? `rows: ${em ? em.join(" | ") : "no menu"}` : "arrow not drawn");
  const pane = await S("paneBox()");
  let spot = null;
  for (let y = pane.top + 30; y < pane.top + pane.h - 30 && !spot; y += 23) for (let x = pane.left + 30; x < pane.left + pane.w - 30 && !spot; x += 31) if (await S(`paneAt(${Math.round(x)}, ${Math.round(y)})`)) spot = { x: Math.round(x), y: Math.round(y) };
  const pm = spot ? await rightClick(spot) : null;
  record("menu", "pane", !!pm && pm.join() === "Add text", spot ? `rows: ${pm ? pm.join(" | ") : "no menu"}` : "no empty pane spot");

  // a text label: a double-click on the empty pane places one, selected and open for typing (a textarea in the handwriting
  // font); a label has no port; leaving it empty deletes it
  await clearSelection();
  const n0 = (await S("nodes()")).length;
  if (spot) {
    await H.mouseMove(spot);
    await H.page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: spot.x, y: spot.y, button: "left", buttons: 1, clickCount: 1 });
    await H.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: spot.x, y: spot.y, button: "left", buttons: 0, clickCount: 1 });
    await H.page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: spot.x, y: spot.y, button: "left", buttons: 1, clickCount: 2 });
    await H.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: spot.x, y: spot.y, button: "left", buttons: 0, clickCount: 2 });
    await sleep(500);
  }
  const texts = (await S("nodes()")).filter((n) => n.type === "text");
  const fresh = texts.find((n) => n.selected && n.id !== textId);
  const editing = await H.evaluate(`(() => { const a = document.activeElement; return !!a && a.classList.contains("txt-input") ? getComputedStyle(a).fontFamily : null; })()`);
  record("text", "dblclick-places", !!spot && !!fresh && !!editing && /Virgil/.test(editing), spot ? `nodes ${n0} -> ${(await S("nodes()")).length}; focused: ${editing}` : "no empty pane spot");
  const ports = fresh ? await S(`ports(${JSON.stringify(fresh.id)})`) : null;
  record("text", "no-ports", !!fresh && Array.isArray(ports) && ports.length === 0, fresh ? `ports on the label: ${JSON.stringify(ports)}` : "no label");
  if (fresh) {
    await H.key("Escape", { code: "Escape", vk: 27 }); // leaves the empty label: it deletes itself
    await sleep(400);
  }
  record("text", "empty-deletes", !!fresh && !(await S("nodes()")).some((n) => n.id === fresh.id), fresh ? `nodes now ${(await S("nodes()")).length}` : "no label");

  // a card dropped on the strip under the canvas lands there (the strip's event) and stays where it was
  await clearSelection();
  const opened = await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: true }).then((r) => r.ok)`);
  await sleep(900);
  await placeNode(videoId, 120, 40, 0.6);
  const lane = await S("laneBox()");
  const v0 = await nodeById(videoId);
  const drops0 = await H.evaluate("window.__smoke.cardDrops.length");
  if (opened && lane) {
    await H.drag(await H.bench(`safePoint(${JSON.stringify(videoId)})`), lane, { steps: 20, ms: 400 });
    await sleep(500);
  }
  const drops = await H.evaluate(`window.__smoke.cardDrops.slice(${drops0})`);
  const v1 = await nodeById(videoId);
  const stayed = Math.abs(v1.x - v0.x) <= 1 && Math.abs(v1.y - v0.y) <= 1;
  record("drop", "strip", !!lane && drops.length === 1 && drops[0].nodeIds.includes(videoId) && stayed, lane ? `card-drop events ${drops.length}; the card stayed ${stayed}` : `the strip's lanes are not shown (opened ${opened})`);
  await H.evaluate(`window.__smoke.run("studio.toggleCanvasTimeline", { open: false })`);
  await sleep(400);

  // a card dropped ON a sequence card joins it (seq.addTo) and stays where it was
  await clearSelection();
  await frame([videoId, seqId]);
  const s0 = await nodeById(videoId);
  const c0 = await H.evaluate("window.__smoke.cmds.length");
  const target = await H.bench(`safePoint(${JSON.stringify(seqId)})`);
  if (target) {
    await H.drag(await H.bench(`safePoint(${JSON.stringify(videoId)})`), target, { steps: 20, ms: 400 });
    await sleep(600);
  }
  const ran = (await H.evaluate(`window.__smoke.cmds.slice(${c0})`)).filter((c) => c.name === "seq.addTo");
  const s1 = await nodeById(videoId);
  const kept = Math.abs(s1.x - s0.x) <= 1 && Math.abs(s1.y - s0.y) <= 1;
  record("drop", "sequence", !!target && ran.some((c) => c.event === "command.completed") && kept, target ? `seq.addTo ${ran.map((c) => c.event.split(".")[1]).join(", ") || "not dispatched"}; the card stayed ${kept}` : "no spot on the sequence card");
  await clearSelection();
}

/* ------------------------------------------------------------------ main */

/**
 * The node status standard (S4a): a card's status is read per node through ONE presentation. A failed outcome
 * (`lastRun`, what the one terminal writer or the SCHEMA_VERSION 13 migration writes — node data holds no status
 * word since S8) on a result card shows the Inspector header's inline pill (danger, "Failed") and the Navigator row's dot
 * (danger, never animated); a live run on the card moves the pill Queued -> "{verb} 42%" with its bar and the
 * status bar's chip "1 queued" -> "1 running", and the chip leaves when the run ends. Restores the card's data.
 */
async function checkStatus(id) {
  const J = JSON.stringify(id);
  await clearSelection();
  await placeNode(id, 160, 90, 1);
  const before = await H.evaluate(`(() => { const d = window.__smoke.store.getState().nodes.find((n) => n.id === ${J}).data; return { lastRun: d.lastRun ?? null }; })()`);
  await H.evaluate(`window.__smoke.run("sidebar.setPanel", { id: "navigator" })`);
  await H.evaluate(`window.__smoke.store.getState().updateNodeData(${J}, { lastRun: { status: "failed", at: Date.now(), error: "smoke: the provider said no" } })`);
  await clickSelect(id);
  await sleep(400);
  const read = () =>
    H.evaluate(`(() => {
      const pill = document.querySelector(".insp-head .status-pill");
      const dot = document.querySelector(".navp-tree-row.on .navp-status");
      const chip = document.querySelector(".statusbar .status-runs");
      return {
        // a running pill with a known percent wears the determinate ring (.status-ring, its angle from --pct) in the glyph place
        pill: pill ? { tone: pill.getAttribute("data-tone"), text: pill.textContent.trim(), ring: pill.querySelector(".status-ring")?.style.getPropertyValue("--pct") ?? null, anim: getComputedStyle(pill).animationName } : null,
        dot: dot ? { tone: dot.getAttribute("data-tone"), anim: getComputedStyle(dot).animationName } : null,
        chip: chip ? chip.textContent.trim() : null,
      };
    })()`);
  const failed = await read();
  record("status", "inspector-pill", failed.pill?.tone === "danger" && failed.pill.text.includes("Failed") && failed.pill.anim === "none", `pill ${JSON.stringify(failed.pill)}`);
  record("status", "navigator-dot", failed.dot?.tone === "danger" && failed.dot.anim === "none", `dot ${JSON.stringify(failed.dot)}`);
  const runId = await H.evaluate(`import("/src/kernel/runs/runRegistry.ts").then((m) => m.runRegistry.createRun({ kind: "smoke", label: "smoke run", nodeId: ${J}, canvasId: window.__smoke.store.getState().id, verb: "Smoking" }).runId)`);
  await sleep(300);
  const queued = await read();
  await H.evaluate(`import("/src/kernel/runs/runRegistry.ts").then((m) => { m.runRegistry.started(${JSON.stringify(runId)}); m.runRegistry.progress(${JSON.stringify(runId)}, 42, "halfway"); })`);
  await sleep(300);
  const running = await read();
  await H.evaluate(`import("/src/kernel/runs/runRegistry.ts").then((m) => m.runRegistry.transition(${JSON.stringify(runId)}, "done"))`);
  await sleep(300);
  const after = await read();
  const ok =
    queued.pill?.text === "Queued" && queued.chip === "1 queued" &&
    running.pill?.text === "Smoking 42%" && running.pill.ring === "42" && running.pill.tone === "busy" && running.dot?.tone === "busy" && running.dot.anim === "none" && running.chip === "1 running" &&
    after.chip === null;
  record("status", "live-run", ok, `queued ${JSON.stringify(queued)} | running ${JSON.stringify(running)} | after ${JSON.stringify(after)}`);
  // JSON drops an undefined value: spell it, so a card that had no lastRun loses the injected one
  await H.evaluate(`window.__smoke.store.getState().updateNodeData(${J}, { lastRun: ${before.lastRun ? JSON.stringify(before.lastRun) : "undefined"} })`);
  await clearSelection();
}

/**
 * The save scheduler (C5): a content change made right before a 12 s continuous two-finger pan waits for the pan
 * (QUIET_MS and MAX_WAIT_MS both pass mid-gesture: still no save), then lands in storage soon after it ends
 * (the gesture's 160 ms end + BUSY_RETRY_MS + an idle slice). The probe key is a harmless extra data key.
 */
async function checkSave(textId) {
  await clearSelection();
  await placeNode(textId, 200, 160, 0.6);
  await sleep(2500); // anything owed from the checks before lands first
  const stamp = Date.now();
  await H.evaluate(`window.__smoke.store.getState().updateNodeData(${JSON.stringify(textId)}, { smokeSaveProbe: ${stamp} })`);
  const a = await H.counters();
  const pane = await S("paneBox()");
  const at = { x: Math.round(pane.left + pane.w / 2), y: Math.round(pane.top + pane.h / 2) };
  const t0 = Date.now();
  for (let k = 0; Date.now() - t0 < 12000; k++) {
    await H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: k % 60 < 30 ? 6 : -6, deltaY: 0 });
    await sleep(30);
  }
  const b = await H.counters();
  const during = b.totals.saves - a.totals.saves;
  record("save", "none-mid-gesture", during === 0, `${during} saves during a ${Math.round((Date.now() - t0) / 1000)} s continuous pan (a content change was owed from its start)`);
  const probe = `import("/src/storage/storage.ts").then((m) => m.getStorage().loadCanvas(window.__smoke.store.getState().id)).then((d) => d?.nodes.find((n) => n.id === ${JSON.stringify(textId)})?.data?.smokeSaveProbe === ${stamp})`;
  const ended = Date.now();
  let saved = false;
  while (!saved && Date.now() - ended < 3000) {
    await sleep(100);
    saved = await H.evaluate(probe);
  }
  record("save", "after-gesture", saved, saved ? `in storage ${Date.now() - ended} ms after the pan's last wheel event` : "not in storage 3 s after the pan ended");
}

/**
 * Generation settles through the one writer (status S6), in the real page with the placeholder engine: a Run's
 * result cards are born status-free, the ONE batch run names them all (lane gen, verb Generating), nothing writes
 * those cards until the settle, and the settle is ONE store write carrying every card's bytes + lastRun, made while
 * the run is still live (so no card ever reads Interrupted); the plate leaves once the picture is there. Then
 * run.cancel on card 3 of a x4 batch cancels the batch's one run and every card settles cancelled in one write.
 * The engine mode is restored and the made cards are removed afterwards (one undo of the Run's insert each).
 */
async function checkGen(genId) {
  const J = JSON.stringify(genId);
  await clearSelection();
  await placeNode(genId, 120, 120, 0.6);
  const runBatch = (batch, cancelThird) =>
    H.evaluate(
      `(async () => {
        const [eng, runs] = await Promise.all([import("/src/plugins/gen-kit/engine.ts"), import("/src/kernel/runs/runRegistry.ts")]);
        const st = window.__smoke.store;
        const prevMode = eng.getEngineMode();
        eng.setEngineMode("placeholder");
        try {
          await window.__smoke.run("canvas.setNodeParams", { nodeIds: [${J}], patch: { batch: ${batch} } });
          const before = new Set(st.getState().nodes.map((n) => n.id));
          const canvasId = st.getState().id;
          let ids = [];
          let cardWrites = 0;
          let liveAtFirstWrite = null;
          let prev = null;
          const off = st.subscribe((s) => {
            if (!ids.length) return;
            const now = ids.map((id) => s.nodes.find((n) => n.id === id));
            if (prev && now.some((n, i) => n !== prev[i])) {
              cardWrites++;
              if (liveAtFirstWrite === null) liveAtFirstWrite = ids.every((id) => runs.runRegistry.activeForNode(id) !== undefined);
            }
            prev = now;
          });
          const r = await window.__smoke.run("gen.run", { genId: ${J} });
          const made = st.getState().nodes.filter((n) => !before.has(n.id) && n.type === "genImage");
          ids = made.map((n) => n.id);
          prev = ids.map((id) => st.getState().nodes.find((n) => n.id === id));
          const born = made.map((n) => ({ status: n.data.status ?? null, lastRun: n.data.lastRun ?? null, runId: n.data.runId ?? null }));
          const run = ids.length ? runs.runRegistry.activeForNode(ids[0]) : undefined;
          const runView = run ? { nodeIds: run.nodeIds, canvasId: run.canvasId, lane: run.lane, verb: run.verb, status: run.status } : null;
          const everyCardReadsTheRun = ids.every((id) => runs.runRegistry.activeForNode(id)?.runId === run?.runId);
          let cancel = null;
          if (${cancelThird ? "true" : "false"} && ids[2]) cancel = await window.__smoke.run("run.cancel", { nodeId: ids[2] });
          const t0 = performance.now();
          while (performance.now() - t0 < 20000 && !ids.every((id) => st.getState().nodes.find((n) => n.id === id)?.data?.lastRun)) await new Promise((res) => setTimeout(res, 50));
          const settleMs = Math.round(performance.now() - t0);
          await new Promise((res) => setTimeout(res, 50));
          off();
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
          await new Promise((res) => setTimeout(res, 400));
          const after = ids.map((id) => {
            const d = st.getState().nodes.find((n) => n.id === id)?.data ?? {};
            const el = document.querySelector('.react-flow__node[data-id="' + id + '"]');
            const plate = el?.querySelector(".ns-plate-label");
            return { status: d.status ?? null, lastRun: d.lastRun ? { status: d.lastRun.status, runId: d.lastRun.runId ?? null, error: d.lastRun.error ?? null } : null, blobKey: d.blobKey ?? null, runId: d.runId ?? null, mounted: !!el, plate: plate ? plate.textContent.trim() : null };
          });
          const stillLive = ids.filter((id) => runs.runRegistry.activeForNode(id) !== undefined).length;
          const runEnd = run ? runs.runRegistry.getRun(run.runId)?.status ?? null : null;
          return { ok: r.ok, ids, canvasId, born, runView, everyCardReadsTheRun, cancel: cancel && cancel.ok ? cancel.value : cancel, runId: run?.runId ?? null, cardWrites, liveAtFirstWrite, settleMs, after, stillLive, runEnd };
        } finally {
          eng.setEngineMode(prevMode);
        }
      })()`,
      30000,
    );

  const pastBefore = await H.evaluate("window.__smoke.store.getState().past.length");
  const a = await runBatch(2, false);
  const bornClean = a.born.length === 2 && a.born.every((b) => b.status === null && b.lastRun === null && b.runId === null);
  record("gen", "born-status-free", a.ok && bornClean, `gen.run ok ${a.ok}; ${a.born.length} card(s) born ${JSON.stringify(a.born)}`);
  const rv = a.runView;
  record("gen", "one-run-names-every-card", !!rv && JSON.stringify(rv.nodeIds) === JSON.stringify(a.ids) && rv.canvasId === a.canvasId && rv.lane === "gen" && rv.verb === "Generating" && a.everyCardReadsTheRun, `run ${JSON.stringify(rv)}; cards ${JSON.stringify(a.ids)}; every card reads it ${a.everyCardReadsTheRun}`);
  const doneAll = a.after.length === 2 && a.after.some((x) => x.mounted) && a.after.every((x) => x.status === null && x.lastRun?.status === "done" && x.lastRun.runId === a.runId && x.runId === a.runId && !!x.blobKey && x.plate === null);
  record("gen", "one-settle-write", a.cardWrites === 1 && a.liveAtFirstWrite === true && doneAll && a.stillLive === 0 && a.runEnd === "done", `${a.cardWrites} write(s) touching the cards between the Run and the settle (live at it: ${a.liveAtFirstWrite}); settled in ${a.settleMs} ms; after ${JSON.stringify(a.after)}; run ${a.runEnd}`);

  const c = await runBatch(4, true);
  // a card outside the view is culled (no element): its plate is checked on the cards that are mounted
  const cancelledAll = c.after.length === 4 && c.after.some((x) => x.mounted) && c.after.every((x) => x.lastRun?.status === "cancelled" && x.lastRun.error === null && x.lastRun.runId === c.runId && !x.blobKey && (!x.mounted || x.plate === "Cancelled"));
  record("gen", "cancel-card-3", JSON.stringify(c.cancel) === JSON.stringify({ cancelled: 1, runIds: [c.runId] }) && cancelledAll && c.cardWrites === 1 && c.runEnd === "cancelled", `run.cancel {card 3} -> ${JSON.stringify(c.cancel)}; ${c.cardWrites} write(s) touching the cards; after ${JSON.stringify(c.after)}; run ${c.runEnd}`);

  // leave the seed as it was: undo the batch params and the two Runs' inserts (one undo step each)
  await H.evaluate(`(async () => { for (let k = 0; k < 8 && window.__smoke.store.getState().past.length > ${pastBefore}; k++) await window.__smoke.run("canvas.undo", {}); })()`);
  await clearSelection();
}

/**
 * The moving hint (R2): the class follows a real pan; while it is on the viewport is one layer; the low level of detail
 * hands React Flow no arrows (a tile's plain port anchors are tests/nodeStandard.budget.test.ts's).
 */
async function checkMoving(anchorId) {
  await clearSelection();
  await placeNode(anchorId, 200, 160, 0.6);
  await sleep(600); // the placement's own hint (a programmatic move) has gone
  const path = await H.evaluate(`import("/src/canvas/compositing.ts").then((m) => m.compositingPath())`);
  const gpu = path === "gpu" || path === "no-webgpu";
  // 1. a real two-finger pan: sample the root's class every frame, during and after
  await H.evaluate(`(() => { const root = document.querySelector(".react-flow"); const s = (window.__movingSamples = []); const t0 = performance.now(); const tick = () => { s.push([Math.round(performance.now() - t0), root.classList.contains("is-moving")]); if (performance.now() - t0 < 2500) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
  const pane = await S("paneBox()");
  const at = { x: Math.round(pane.left + pane.w * 0.5), y: Math.round(pane.top + pane.h * 0.5) };
  await H.mouseMove(at);
  for (let k = 0; k < 30; k++) {
    await H.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 6.5, deltaY: 3.5 });
    await sleep(16);
  }
  await sleep(2100);
  const samples = await H.evaluate("window.__movingSamples");
  const onFrames = samples.filter(([, on]) => on).length;
  const lastOn = samples.filter(([, on]) => on).map(([t]) => t).pop() ?? null;
  const endsOff = samples.length > 0 && samples[samples.length - 1][1] === false;
  record("moving", "class-while-panning", gpu ? onFrames > 10 && endsOff : onFrames === 0, `compositing ${path}; is-moving on ${onFrames} of ${samples.length} frames, last at ${lastOn} ms; off at the end ${endsOff}`);
  // 2. while the hint is on, everything inside the viewport is ONE layer (the plate keeps every card and arrow in it)
  if (gpu) {
    await H.evaluate(`import("/src/canvas/shell/lod.ts").then((m) => (m.viewportMoveStarted(), true))`);
    await sleep(400);
    const page = H.page;
    let layers = null;
    const off = page.on("LayerTree.layerTreeDidChange", (p) => {
      if (p.layers) layers = p.layers;
    });
    await page.send("DOM.enable");
    await page.send("LayerTree.enable");
    for (let i = 0; i < 20 && !layers; i++) {
      await H.evaluate(`(() => { const s = document.body.style; s.outlineColor = s.outlineColor === "transparent" ? "" : "transparent"; return true; })()`);
      await sleep(150);
    }
    if (typeof off === "function") off();
    await page.send("LayerTree.disable");
    const inside = [];
    for (const l of layers ?? []) {
      if (!l.backendNodeId) continue;
      try {
        const { object } = await page.send("DOM.resolveNode", { backendNodeId: l.backendNodeId });
        const r = await page.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function(){ const e = this.nodeType === 1 ? this : this.parentElement; const v = e && e.closest('.react-flow__viewport'); return v ? (e === v ? 'viewport' : e.tagName.toLowerCase() + '.' + String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).split(' ')[0]) : null; }", returnByValue: true });
        if (r.result.value) inside.push(r.result.value);
      } catch {
        /* the node went away */
      }
    }
    await H.evaluate(`import("/src/canvas/shell/lod.ts").then((m) => (m.viewportMoveEnded(), true))`);
    await sleep(400);
    record("moving", "one-layer", layers !== null && inside.length === 1 && inside[0] === "viewport", layers === null ? "no layer tree" : `layers inside the viewport: ${inside.join(", ") || "none"}`);
  }
  // 3. below the LOD threshold (settled): no arrow; above it the arrows are back
  await placeNode(anchorId, 200, 160, 0.15);
  await sleep(700);
  const low = await H.evaluate(`(() => { const root = document.querySelector(".react-flow"); return { lodLow: root.classList.contains("lod-low"), edges: root.querySelectorAll(".react-flow__edge").length }; })()`);
  await placeNode(anchorId, 200, 160, 0.6);
  await sleep(700);
  const full = await H.evaluate(`(() => { const root = document.querySelector(".react-flow"); return { lodLow: root.classList.contains("lod-low"), edges: root.querySelectorAll(".react-flow__edge").length }; })()`);
  record("moving", "no-arrows-when-low", low.lodLow && low.edges === 0 && !full.lodLow && full.edges > 0, `zoom 0.15: lod-low ${low.lodLow}, ${low.edges} arrows; zoom 0.6: lod-low ${full.lodLow}, ${full.edges} arrows`);
}

async function main() {
  let failed = false;
  try {
    await H.startServer("dev");
    await H.launchBrowser();
    await H.attachPage();
    await H.page.send("Emulation.setFocusEmulationEnabled", { enabled: true }); // keys reach the page as if its window had focus
    // every resource the page loads stays listed (the default buffer of 250 fills with Vite's modules first): the waves check reads it
    await H.page.send("Page.addScriptToEvaluateOnNewDocument", { source: "performance.setResourceTimingBufferSize(1000000)" });
    const seeded = await H.bootAndSeed({ sizes: [N], grid: false });
    await H.loadApp();
    await H.enterProject();
    await H.clickTab(`bench-${N}`);
    await H.evaluate(PAGE_HELPERS);
    await sleep(1500);

    const ns = await S("nodes()");
    const es = await S("edges()");
    const bySubject = new Map();
    for (const n of ns) if (!bySubject.has(subjectOf(n)) && !(n.type === "genImage" && ns.some((m) => m.id !== n.id && m.type === "genImage" && m.x === n.x && m.y === n.y))) bySubject.set(subjectOf(n), n.id);
    const subjects = [...bySubject.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    log(`seeded bench-${N}: ${ns.length} nodes, ${es.length} edges; subjects ${subjects.map((s) => s[0]).join(", ")}`);
    const kinds = seeded.canvases.find((c) => c.name === `bench-${N}`)?.kinds ?? {};
    const missing = ["asset", "genImage", "genVideo", "text", "seq.sequence", "py.audio", "py.transcribe", "py.transcript", "bench.retiredPlugin"].filter((t) => !kinds[t]);
    if (missing.length) throw new Error(`the seed lacks node types: ${missing.join(", ")}`);

    const imageAssets = ns.filter((n) => n.type === "asset" && n.kind === "image");
    const connected = new Set(es.flatMap((e) => [e.source, e.target]));
    const freeImage = imageAssets.find((n) => !connected.has(n.id)) ?? imageAssets[0];
    const videoGens = ns.filter((n) => n.type === "genVideo");
    const assetVideo = ns.find((n) => n.type === "asset" && n.kind === "video");
    const genTypes = await H.evaluate(`import("/src/plugins/gen-kit/nodeTypes.ts").then((m) => ({ image: m.generatorTypeId("image"), video: m.generatorTypeId("video") }))`);
    const imageGen = ns.find((n) => n.type === genTypes.image);

    // FIRST, before any check selects, hovers or plays a card (those read files on purpose)
    if (want("waves")) {
      const sound = ns.find((n) => n.type === "asset" && n.kind === "audio");
      const pyAudio = ns.find((n) => n.type === "py.audio");
      await checkWaves([["asset.audio", sound.id], ["py.audio", pyAudio.id]]);
    }
    if (want("ring")) await checkRing(subjects);
    if (want("box")) await checkBoxSelect(freeImage.id);
    if (want("drag")) await checkDrag(freeImage.id);
    if (want("connect")) {
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const good = imageAssets.filter((n) => !es.some((e) => e.source === n.id && e.target === imageGen.id)).sort((a, b) => dist(a, imageGen) - dist(b, imageGen))[0];
      const bad = ns.filter((n) => n.type === "asset" && n.kind === "video").sort((a, b) => dist(a, imageGen) - dist(b, imageGen))[0];
      await checkConnect(imageGen.id, good.id, bad.id);
    }
    if (want("delete")) await checkDelete(freeImage.id);
    if (want("hover")) {
      await checkHover("genVideo", videoGens[0].id);
      await checkHover("asset.video", assetVideo.id);
    }
    if (want("space")) await checkSpacePan(freeImage.id);
    if (want("keys")) await checkKeys(freeImage.id);
    if (want("tools")) await checkTools();
    if (want("box-fit")) await checkBoxFit(subjects);
    if (want("playback")) {
      await checkPlayback(videoGens[1]?.id ?? videoGens[0].id);
      await checkTransport(ns.find((n) => n.type === "seq.sequence").id);
    }
    if (want("tabs")) await checkTabs(assetVideo.id);
    if (want("binding")) {
      const text = ns.find((n) => n.type === "text");
      const other = imageAssets.find((n) => n.id !== freeImage.id) ?? assetVideo;
      const seq = ns.find((n) => n.type === "seq.sequence");
      await checkBinding({ a: freeImage.id, b: other.id, textId: text.id, videoId: assetVideo.id, seqId: seq.id });
    }
    if (want("status")) await checkStatus(ns.find((n) => n.type === "genImage").id);
    if (want("save")) await checkSave(ns.find((n) => n.type === "text").id);
    if (want("gen")) await checkGen(imageGen.id);
    if (want("moving")) await checkMoving(freeImage.id);
  } catch (e) {
    failed = true;
    console.error(e);
    record("smoke", "ran", false, String(e.message ?? e).slice(0, 300));
  } finally {
    await H.close();
  }
  const fails = results.filter((r) => r.status === "FAIL" || r.status === "UNEXPECTED-PASS");
  const expected = results.filter((r) => r.status === "EXPECTED-FAIL");
  const stale = Object.keys(EXPECTED_FAIL).filter((k) => !results.some((r) => r.key === k) && (!opt.only || opt.only.includes(k.split(":")[0])));
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "smoke.json"), JSON.stringify({ date: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), results, consoleErrors: H.consoleErrors }, null, 1));
  console.log(`\nSMOKE: ${results.filter((r) => r.status === "PASS").length} pass, ${expected.length} expected-fail, ${fails.length} fail, ${Math.round((Date.now() - t0) / 1000)} s`);
  const byStep = new Map();
  for (const r of expected) byStep.set(r.expected.step, [...(byStep.get(r.expected.step) ?? []), r.key]);
  for (const [step, keys] of byStep) console.log(`  EXPECTED-FAIL until ${step}: ${keys.join(", ")}`);
  for (const r of fails) console.log(`  ${r.status} ${r.key}: ${r.detail}`);
  // a row that matched no check on a full run is STALE (its subject was renamed or retired): it fails the run, so the
  // ratchet never loses a row silently — the step that retired the subject deletes the row
  for (const k of stale) console.log(`  STALE EXPECTED_FAIL row "${k}" matched no check this run — delete it (or fix the check that should have produced it)`);
  process.exit(failed || fails.length || stale.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  H.killAll();
  process.exit(1);
});
