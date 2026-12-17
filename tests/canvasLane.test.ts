/**
 * The canvas lane (the node status standard, rebuild step C6): every storage.loadCanvas / saveCanvas in
 * the app runs on ONE promise chain, so a settle for a closed canvas and a switch onto that canvas (or a
 * save of it) are totally ordered. The last test lists every load / save call site in src and checks each
 * one sits inside an onCanvasLane callback.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { laneDepth, onCanvasLane } from "../src/state/canvasLane";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const text = (id: string): Node => ({ id, type: "text", position: { x: 0, y: 0 }, data: { text: id } });
const docOf = (id: string, projectId: string, nodes: Node[]): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id, name: id, projectId, viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 1 });

describe("onCanvasLane", () => {
  it("runs callbacks strictly in the order they were queued, one at a time, whatever each one awaits", async () => {
    const log: string[] = [];
    const job = (name: string, waits: number) =>
      onCanvasLane(async () => {
        log.push(`${name}:start:${laneDepth()}`);
        for (let i = 0; i < waits; i++) await tick();
        log.push(`${name}:end`);
        return name;
      });
    const results = await Promise.all([job("a", 3), job("b", 0), job("c", 1)]);
    expect(results).toEqual(["a", "b", "c"]);
    expect(log).toEqual(["a:start:1", "a:end", "b:start:1", "b:end", "c:start:1", "c:end"]);
    expect(laneDepth()).toBe(0);
  });

  it("a callback that throws rejects its own caller only; the chain carries on", async () => {
    const failing = onCanvasLane(async () => {
      throw new Error("disk full");
    });
    const next = onCanvasLane(async () => "after");
    await expect(failing).rejects.toThrow("disk full");
    await expect(next).resolves.toBe("after");
  });
});

describe("the lane orders the app's canvas IO", () => {
  it("a settle queued before an open of that canvas lands in the loaded document; saveNow and applyClosed never interleave on one document", async () => {
    const { useProjects } = await import("../src/projects/projectsStore");
    const { useApp } = await import("../src/state/appStore");
    const { canvasStore } = await import("../src/state/canvasStore");
    const { getStorage, setStorage } = await import("../src/storage/storage");
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { switchToCanvas, saveNow } = await import("../src/state/controller");
    const { settleNodeRun } = await import("../src/kernel/runs/nodeOutcome");
    armNodeOutcomeSink();
    canvasStore.getState().reset();
    const p = useProjects.getState();
    const proj = (await p.createProject("Lane", "Ai UGC"))!;
    p.openProject(proj);
    const real = getStorage();
    await real.saveCanvas(docOf("qA", proj, [text("a1")]));
    await real.saveCanvas(docOf("qB", proj, [text("b1")]));
    await real.setIndex({ order: ["qA", "qB"], activeId: "qA" });
    useApp.getState().setCanvases((await real.listCanvases()).filter((m) => m.projectId === proj), "qA");
    canvasStore.getState().loadDoc((await real.loadCanvas("qA"))!);

    // every canvas load / save, begin and end, as the lane lets them run
    const ops: string[] = [];
    const spy = Object.create(real) as typeof real;
    spy.loadCanvas = async (id: string) => {
      ops.push(`load:${id}`);
      await tick();
      const d = await real.loadCanvas(id);
      ops.push(`/load:${id}`);
      return d;
    };
    spy.saveCanvas = async (d: CanvasDoc) => {
      ops.push(`save:${d.id}`);
      await tick();
      await real.saveCanvas(d);
      ops.push(`/save:${d.id}`);
    };
    setStorage(spy);
    try {
      canvasStore.getState().addTextNode({ x: 40, y: 40 }); // qA owes a save
      // queued in this order: the settle for the CLOSED qB, then the switch onto qB (its saveNow + its open)
      const settling = settleNodeRun({ canvasId: "qB", nodeId: "b1", outcome: { status: "done", runId: "run_b" }, patch: { words: 7 } });
      const switching = switchToCanvas("qB");
      expect(await settling).toBe("closed");
      await switching;
      // the open loaded the document the settle had written
      expect(canvasStore.getState().id).toBe("qB");
      expect(canvasStore.getState().nodes[0].data).toMatchObject({ words: 7, lastRun: { status: "done", runId: "run_b" } });
      // strictly serial: every op ends before the next begins
      for (let i = 0; i < ops.length; i += 2) expect(ops[i + 1]).toBe(`/${ops[i]}`);
      expect(ops).toEqual(["load:qB", "/load:qB", "save:qB", "/save:qB", "save:qA", "/save:qA", "load:qB", "/load:qB"]);
      await saveNow();
    } finally {
      setStorage(real);
      p.closeProject();
    }
  });
});

/* ------------------------------- the grep ------------------------------- */

/** every source file of the app, as text (vite's raw glob: no fs types in the app build) */
const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** the index of the character that closes the string / template / comment starting at `i` (templates nest `${…}`) */
function skipNonCode(src: string, i: number): number {
  const ch = src[i];
  if (ch === "/" && src[i + 1] === "/") return src.indexOf("\n", i);
  if (ch === "/" && src[i + 1] === "*") return src.indexOf("*/", i) + 1;
  if (ch === '"' || ch === "'") {
    for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === "\\") i++;
    return i;
  }
  // a template literal: skip to its closing backtick, walking every ${ … } as code
  for (i++; i < src.length && src[i] !== "`"; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "$" && src[i + 1] === "{") i = matchClose(src, i + 1, "{", "}");
  }
  return i;
}

/** the index of the bracket that closes the one at `open` (strings, templates and comments skipped) */
function matchClose(src: string, open: number, o: string, c: string): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if ((ch === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) || ch === '"' || ch === "'" || ch === "`") {
      i = skipNonCode(src, i);
      continue;
    }
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i;
  }
  return src.length;
}

/** `src` with every comment blanked (same length, newlines kept) — prose never counts as a call or a use */
function blankComments(src: string): string {
  let out = "";
  let last = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (!((ch === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) || ch === '"' || ch === "'" || ch === "`")) continue;
    const end = skipNonCode(src, i);
    const stop = end < 0 ? src.length : end;
    if (ch === "/") out += src.slice(last, i) + src.slice(i, stop + 1).replace(/[^\n]/g, " ");
    else out += src.slice(last, stop + 1);
    last = stop + 1;
    i = stop;
  }
  return out + src.slice(last);
}

/** [start, end] of every `onCanvasLane(` call's argument list */
function laneRanges(src: string): [number, number][] {
  const ranges: [number, number][] = [];
  for (let at = src.indexOf("onCanvasLane("); at !== -1; at = src.indexOf("onCanvasLane(", at + 1)) {
    const open = at + "onCanvasLane".length;
    ranges.push([open, matchClose(src, open, "(", ")")]);
  }
  return ranges;
}

/**
 * The functions whose EVERY use sits inside a lane callback or inside another such function (the
 * controller's `putDoc` / `takeLeaving`: helpers the lane callbacks call) — their bodies count as lane code.
 */
function laneBoundExtents(src: string, lanes: [number, number][]): [number, number][] {
  const fns = new Map<string, { at: number; extent: [number, number] }>();
  const def = /(?:async\s+)?function\s+(\w+)\s*\(/g;
  for (let m = def.exec(src); m; m = def.exec(src)) {
    const paren = m.index + m[0].length - 1;
    const body = src.indexOf("{", matchClose(src, paren, "(", ")"));
    fns.set(m[1], { at: m.index, extent: [m.index, matchClose(src, body, "{", "}")] });
  }
  const bound = new Map<string, boolean>();
  const isBound = (name: string, seen: Set<string>): boolean => {
    if (bound.has(name)) return bound.get(name)!;
    if (seen.has(name)) return false;
    seen.add(name);
    const f = fns.get(name)!;
    const use = new RegExp(`\\b${name}\\b`, "g");
    let ok = true;
    let any = false;
    for (let m = use.exec(src); m && ok; m = use.exec(src)) {
      if (m.index >= f.at && m.index <= f.at + 40) continue; // its own definition
      any = true;
      const inside = (r: [number, number]) => m!.index > r[0] && m!.index < r[1];
      if (lanes.some(inside)) continue;
      const host = [...fns.entries()].find(([n, g]) => n !== name && inside(g.extent));
      ok = !!host && isBound(host[0], seen);
    }
    const r = ok && any;
    bound.set(name, r);
    return r;
  };
  return [...fns.entries()].filter(([n]) => isBound(n, new Set())).map(([, f]) => f.extent);
}

describe("every canvas load / save outside src/storage runs inside the canvas lane (the call-site list)", () => {
  const sites: { file: string; line: number; inLane: boolean }[] = [];
  for (const [path, text] of Object.entries(SOURCES)) {
    const file = path.replace(/^\//, "");
    if (file.startsWith("src/storage/")) continue;
    const src = blankComments(text);
    const re = /\.(loadCanvas|saveCanvas)\(/g;
    const lanes = laneRanges(src);
    const ranges = [...lanes, ...laneBoundExtents(src, lanes)];
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const line = src.slice(0, m.index).split("\n").length;
      sites.push({ file, line, inLane: ranges.some(([a, b]) => m!.index > a && m!.index < b) });
    }
  }

  it("the call sites are exactly the known files", () => {
    expect([...new Set(sites.map((s) => s.file))].sort()).toEqual([
      "src/docs/canvasBuilder.ts",
      "src/plugins/production/canvas/write.ts", // the plan builder reads a closed derived canvas
      "src/projects/projectsStore.ts",
      "src/state/controller.ts",
      "src/state/nodeOutcomeSink.ts",
    ].sort());
  });

  it("each one sits inside an onCanvasLane callback", () => {
    expect(sites.length).toBeGreaterThanOrEqual(12);
    expect(sites.filter((s) => !s.inLane)).toEqual([]);
  });
});
