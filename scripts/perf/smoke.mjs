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
 *   9 playback   a selected video playing in the Inspector for 2 s writes no store per frame
 *
 * Checks HEAD fails today are listed in EXPECTED_FAIL with the reason and the plan
 * step that fixes them: they print EXPECTED-FAIL and do not fail the run. A listed
 * check that PASSES fails the run ("UNEXPECTED-PASS"): the step that fixed it must
 * delete its row, so the check becomes required (the ratchet only tightens).
 *
 *   node scripts/perf/smoke.mjs              exit 0 = every required check passed
 *   node scripts/perf/smoke.mjs --headed     watch it (an off-screen window)
 *   node scripts/perf/smoke.mjs --only ring,drag
 *
 * Own port 5198, own Vite cache (scripts/perf/.vite-cache-smoke), a throwaway Edge
 * profile; everything it starts, it stops. Results: out/smoke.json (git-ignored);
 * on a failure, the pictures go to out/shots/smoke-*.png.
 */
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Harness, OUT, SHOTS, MOD_CTRL, sleep } from "./harness.mjs";

const PORT = 5198;
const N = 32; // the smallest seed that holds every node type (the 4th batch is an image batch → an image generator)

/**
 * The checks HEAD fails, keyed "<check>:<subject>", with the reason and the step that fixes them.
 * A step that fixes one DELETES its row here (the smoke then requires it).
 */
const FOCUS = "the click focuses the node and xyflow's `.react-flow__node.selectable:focus { outline: none }` hides the `.selected` outline ring (C1: nodesFocusable={false})";
const BADGE = "the attached note's badge (noteBits .note-badge) pokes 9 px outside the React Flow box, so no ring on the box surrounds it (the shell's badges sit inside)";
const PORT_OFF = "the output port's dot is centred about 7 px right of the box (the handle CSS); the shell's Ports draw it ON the edge";
const EXPECTED_FAIL = {
  "ring:asset.audio": { step: "C1", reason: FOCUS },
  "ring:asset.image": { step: "C1", reason: FOCUS },
  "ring:asset.video": { step: "C1", reason: FOCUS },
  "ring:bench.retiredPlugin": { step: "C1", reason: FOCUS },
  "ring:genImage": { step: "C1", reason: FOCUS },
  "ring:genVideo": { step: "C1", reason: FOCUS },
  "ring:py.audio": { step: "C1", reason: FOCUS },
  "ring:py.transcribe": { step: "C1", reason: FOCUS },
  "ring:seq.sequence": { step: "C1", reason: FOCUS },
  "ring:text": { step: "C1", reason: FOCUS },
  "ring:flow.imageGen": { step: "F3", reason: `${FOCUS}; then ${BADGE}` },
  "ring:flow.videoGen": { step: "F3", reason: `${FOCUS}; then ${BADGE}` },
  "ring:py.transcript": { step: "F4", reason: `${FOCUS}; then ${BADGE}` },
  "box:no-group-rect": { step: "C1", reason: "React Flow draws the dashed nodes-selection rectangle after ANY rubber-band selection, even of one card (C1 shows it only for more than one, decided in onSelectionEnd)" },
  "hover:genVideo": { step: "F2b", reason: "the hover <video> replaces the poster before its first frame is decoded: about 5 blank frames (the shell keeps the picture until requestVideoFrameCallback)" },
  "hover:asset.video": { step: "F2a", reason: "the hover <video> replaces the poster before its first frame is decoded: about 5 blank frames (CardMedia reveals the video on its first frame)" },
  "space:pan-with-strip": { step: "L6", reason: "once the strip under the canvas was clicked, its own key listener takes Space (play / pause) even over the canvas; the key router gives Space to the panel under the pointer" },
  "box-fit:flow.imageGen": { step: "F3", reason: BADGE },
  "box-fit:flow.videoGen": { step: "F3", reason: BADGE },
  "box-fit:py.transcript": { step: "F4", reason: BADGE },
  "ports:asset.audio": { step: "F2a", reason: PORT_OFF },
  "ports:asset.image": { step: "F2a", reason: PORT_OFF },
  "ports:asset.video": { step: "F2a", reason: PORT_OFF },
  "ports:genImage": { step: "F2b", reason: PORT_OFF },
  "ports:genVideo": { step: "F2b", reason: PORT_OFF },
  "ports:flow.imageGen": { step: "F3", reason: PORT_OFF },
  "ports:flow.videoGen": { step: "F3", reason: PORT_OFF },
  "ports:py.audio": { step: "F4", reason: PORT_OFF },
  "ports:py.transcript": { step: "F4", reason: PORT_OFF },
  "ports:seq.sequence": { step: "F5", reason: PORT_OFF },
  "ports:text": { step: "F1", reason: PORT_OFF },
  "playback:inspector-store-writes": { step: "M8", reason: "MediaView's rAF writes usePlayhead.setT every frame while the Inspector plays (about 150 store writes a second); the Inspector clock writes none" },
};

/* ------------------------------------------------------------------ args */

const argv = process.argv.slice(2);
const opt = { headed: argv.includes("--headed"), only: null, keepProfileDir: argv.includes("--keep-profile-dir") };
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
  const [cs, ui, rf] = await Promise.all([import("/src/state/canvasStore.ts"), import("/src/commands/ui.ts"), import("/src/canvas/rfInstance.ts")]);
  const store = cs.canvasStore;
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
  window.__smoke = { store, run: ui.run, nodes, edges, place, viewport, paneBox, contentBox, ports, handleCentre, groupRect, paneAt, ringSides, nodeEl };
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
    }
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
  await H.mouseMove(target);
  const states = await watch;
  await neutral();
  const runs = states.runs.map((r) => `${r.state}@${r.fromMs}`).join(" > ");
  record("hover", subject, states.blankFrames === 0, `blank frames ${states.blankFrames}; ${runs}`);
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

/* ------------------------------------------------------------------ main */

async function main() {
  let failed = false;
  try {
    await H.startServer("dev");
    await H.launchBrowser();
    await H.attachPage();
    await H.page.send("Emulation.setFocusEmulationEnabled", { enabled: true }); // keys reach the page as if its window had focus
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
    if (want("box-fit")) await checkBoxFit(subjects);
    if (want("playback")) await checkPlayback(videoGens[1]?.id ?? videoGens[0].id);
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
