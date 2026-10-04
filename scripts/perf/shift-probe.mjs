#!/usr/bin/env node
/**
 * The Shift-click probe: does adding cards to a selection with Shift + click keep the selection?
 *
 * It seeds the bench canvases, opens bench-100, and runs the gestures a person makes:
 *   still     — Shift + click with the pointer perfectly still (what the smoke's shift row does)
 *   jitter    — Shift + click with the pointer moving 2 px between the press and the release
 *               (a real hand on a mouse or a trackpad)
 *   inside    — with two cards selected, Shift + click a THIRD card that lies inside the dashed group box
 *               React Flow draws around the selection
 * and prints the selection after each, against what it should be.
 *
 *   node scripts/perf/shift-probe.mjs [--headed]
 *
 * Own port 5196, a throwaway Edge profile, everything it starts is stopped at the end; never port 5173.
 */
import { Harness, MOD_SHIFT, sleep } from "./harness.mjs";

const headed = process.argv.includes("--headed");
const log = (...m) => console.log("[shift-probe]", ...m);
const H = new Harness({ port: 5196, cacheDir: "scripts/perf/.vite-cache-shift", headed, log });

const selected = () => H.evaluate(`import("/src/state/canvasStore.ts").then((m) => m.canvasStore.getState().nodes.filter((n) => n.selected).map((n) => n.id).sort())`);
const clear = async () => {
  await H.mouseMove(await H.bench("neutralPoint()"));
  await H.evaluate(`import("/src/state/canvasStore.ts").then((m) => m.canvasStore.getState().clearSelection())`);
  await sleep(200);
};
const shiftDown = () => H.key("Shift", { code: "ShiftLeft", vk: 16, modifiers: MOD_SHIFT, up: false });
const shiftUp = () => H.key("Shift", { code: "ShiftLeft", vk: 16, modifiers: 0, down: false });

/** a plain click (no Shift) */
async function click(p) {
  await H.mouseMove(p);
  await sleep(40);
  await H.mouseDown(p);
  await H.mouseUp(p);
  await sleep(300);
}
/** Shift + click; `jitter` px of pointer movement between the press and the release, the way a hand does it */
async function shiftClick(p, jitter = 0) {
  await shiftDown();
  await H.mouseMove(p);
  await sleep(40);
  await H.mouseDown(p, MOD_SHIFT);
  let q = p;
  if (jitter) {
    q = { x: p.x + jitter, y: p.y + Math.ceil(jitter / 2) };
    await H.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: q.x, y: q.y, button: "left", buttons: 1, modifiers: MOD_SHIFT });
  }
  await H.mouseUp(q, MOD_SHIFT);
  await shiftUp();
  await sleep(300);
}

async function main() {
  const results = [];
  const record = (name, ok, detail) => {
    results.push({ name, ok, detail });
    log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
  };
  try {
    await H.startServer("dev");
    await H.launchBrowser();
    await H.attachPage();
    await H.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await H.bootAndSeed({ sizes: [100], grid: false });
    await H.loadApp();
    await H.enterProject();
    await H.clickTab("bench-100");
    await sleep(2000);

    // three media cards in view: a (top-left-most), b (bottom-right-most), c (a card whose centre lies between them)
    const cards = await H.evaluate(`(() => {
      const pane = document.querySelector(".react-flow").getBoundingClientRect();
      const out = [];
      for (const n of document.querySelectorAll(".react-flow__node-asset")) {
        const r = n.getBoundingClientRect();
        if (r.left < pane.left + 30 || r.right > pane.right - 30 || r.top < pane.top + 30 || r.bottom > pane.bottom - 30) continue;
        out.push({ id: n.getAttribute("data-id"), x: r.left, y: r.top, w: r.width, h: r.height });
      }
      return out;
    })()`);
    if (cards.length < 3) throw new Error(`only ${cards.length} media cards in view`);
    const by = (f) => [...cards].sort((p, q) => f(p) - f(q));
    const a = by((c) => c.x + c.y)[0];
    const b = by((c) => -(c.x + c.w + c.y + c.h))[0];
    const inside = cards.find((c) => c.id !== a.id && c.id !== b.id && c.x + c.w / 2 > a.x && c.x + c.w / 2 < b.x + b.w && c.y + c.h / 2 > a.y && c.y + c.h / 2 < b.y + b.h);
    const pt = async (c) => H.bench(`safePoint(${JSON.stringify(c.id)})`);
    log(`a ${a.id}, b ${b.id}, inside ${inside?.id ?? "none"}; ${cards.length} media cards in view`);

    // still: click a, Shift + click b
    await clear();
    await click(await pt(a));
    await shiftClick(await pt(b));
    let s = await selected();
    record("still: Shift + click adds the second card", JSON.stringify(s) === JSON.stringify([a.id, b.id].sort()), `selected ${JSON.stringify(s)}`);

    // jitter: click a, Shift + click b with 2 px of movement
    await clear();
    await click(await pt(a));
    await shiftClick(await pt(b), 2);
    s = await selected();
    record("jitter: Shift + click (2 px of movement) adds the second card", JSON.stringify(s) === JSON.stringify([a.id, b.id].sort()), `selected ${JSON.stringify(s)}`);
    // the same 2 px Shift + click on a selected card takes it out again, and the card does not move
    const posOf = (id) => H.evaluate(`import("/src/state/canvasStore.ts").then((m) => { const n = m.canvasStore.getState().nodes.find((x) => x.id === ${JSON.stringify(id)}); return n ? [n.position.x, n.position.y] : null; })`);
    const before = await posOf(a.id);
    await shiftClick(await pt(a), 2);
    s = await selected();
    const after = await posOf(a.id);
    record("jitter: Shift + click on a selected card removes it", JSON.stringify(s) === JSON.stringify([b.id]), `selected ${JSON.stringify(s)}`);
    record("jitter: the clicked card stays where it was", JSON.stringify(before) === JSON.stringify(after), `position ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);

    // inside: a and b selected, Shift + click a card inside their dashed group box
    if (inside) {
      await clear();
      await click(await pt(a));
      await shiftClick(await pt(b));
      const box = await H.evaluate(`!!document.querySelector(".react-flow__nodesselection-rect")`);
      const ip = await pt(inside);
      const under = await H.evaluate(`(() => { const e = document.elementFromPoint(${ip?.x ?? 0}, ${ip?.y ?? 0}); return e ? (e.closest(".react-flow__nodesselection-rect") ? "the group box" : e.closest(".react-flow__node") ? "the card" : e.className) : null; })()`);
      await shiftClick(ip ?? { x: inside.x + inside.w / 2, y: inside.y + inside.h / 2 });
      s = await selected();
      record("inside: Shift + click a card inside the group box adds it", JSON.stringify(s) === JSON.stringify([a.id, b.id, inside.id].sort()), `group box shown ${box}; under the pointer: ${under}; selected ${JSON.stringify(s)}`);
      // and with jitter
      await clear();
      await click(await pt(a));
      await shiftClick(await pt(b));
      await shiftClick(ip ?? { x: inside.x + inside.w / 2, y: inside.y + inside.h / 2 }, 2);
      s = await selected();
      record("inside + jitter: adds the third card", JSON.stringify(s) === JSON.stringify([a.id, b.id, inside.id].sort()), `selected ${JSON.stringify(s)}`);
    } else {
      log("no card lies between a and b — the inside cases are skipped");
    }
  } finally {
    await H.close();
  }
  const failed = results.filter((r) => !r.ok).length;
  log(`${results.length - failed} pass, ${failed} fail`);
  return failed;
}

main().then(
  (failed) => process.exit(failed ? 1 : 0),
  (e) => {
    console.error(e);
    process.exit(2);
  },
);
