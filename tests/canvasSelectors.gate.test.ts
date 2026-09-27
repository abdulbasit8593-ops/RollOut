/**
 * The selector gate (rebuild step C2b, data plane R2): no component selects
 * over the whole graph.
 *
 * Before the graph index, a panel or a card that wanted one fact ran a
 * `useCanvas((s) => s.nodes...)` selector, and every one of those ran again
 * on EVERY store write — sixty times a second during a drag, each O(N). The
 * graph index (src/state/canvasIndex.ts) computes the facts once per change
 * and the hooks in src/state/useCanvasIndex.ts hand each reader its own
 * piece. This file keeps it that way:
 *
 * 1. The argument of every `useCanvas(` names neither `nodes` nor `edges`.
 *    `useCanvas` is for scalar fields (id, name, past.length…). The ONE
 *    exception is the React Flow binding itself — FlowCanvas.tsx's
 *    `(s) => s.nodes` and `(s) => s.edges`, the arrays React Flow draws —
 *    and it is a rule of its own below, not an allowlist row: there is NO
 *    allowlist. Every selector is an inline arrow whose parameter is only
 *    ever read as `s.<field>`, so no scan hides behind a named selector or
 *    a helper handed the whole state.
 * 2. Nobody reads the store through another hook (`useStore(canvasStore`,
 *    `useZustand(canvasStore`) or under another name (`useCanvas as`), and
 *    `useCanvas()` always takes a selector.
 * 3. Only src/state/ subscribes to the store (`canvasStore.subscribe(` /
 *    `useCanvas.subscribe(`): the index is the one derived-facts subscription.
 * 4. A card or an edge component — and everything in the node shell and the
 *    sequence card's plugin — never reads `getState().nodes` / `.edges`
 *    (a handler reads `canvasIndex.current()`).
 */
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** the text between the "(" at `open` and its matching ")", skipping strings, template literals and comments */
function argumentAt(src: string, open: number): string {
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      i = src.indexOf("\n", i);
      if (i < 0) break;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i + 2) + 2;
      if (i < 2) break;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return src.slice(open + 1, i);
    i++;
  }
  throw new Error(`unbalanced parentheses after offset ${open}`);
}

interface Call {
  file: string;
  line: number;
  arg: string;
}

/** every `useCanvas(` call in the source tree (not useCanvasKey / useCanvasTimeline…: the next char must be "(") */
function useCanvasCalls(): Call[] {
  const out: Call[] = [];
  for (const [file, src] of Object.entries(SOURCES)) {
    for (const m of src.matchAll(/\buseCanvas\s*\(/g)) {
      const open = m.index! + m[0].length - 1;
      out.push({ file, line: src.slice(0, open).split("\n").length, arg: argumentAt(src, open) });
    }
  }
  return out;
}

const squash = (s: string) => s.replace(/\s+/g, "");
const GRAPH_WORD = /\b(nodes|edges)\b/;

/** THE React Flow binding: the only file and the only two selectors that may name the arrays */
const BINDING_FILE = "/src/canvas/FlowCanvas.tsx";
const BINDING_ARGS = ["(s)=>s.nodes", "(s)=>s.edges"];

describe("the selector gate (rebuild step C2b): nobody selects over the whole graph", () => {
  const calls = useCanvasCalls();

  it("finds the calls it polices (the extractor works)", () => {
    expect(calls.length).toBeGreaterThan(5);
    expect(calls.some((c) => squash(c.arg) === "(s)=>s.id")).toBe(true);
    expect(argumentAt("f(a, (b) => g(c, ')'), /* ) */ d)", 1)).toBe("a, (b) => g(c, ')'), /* ) */ d");
  });

  it("no useCanvas selector names nodes or edges — outside the React Flow binding (no allowlist)", () => {
    const offenders = calls
      .filter((c) => GRAPH_WORD.test(c.arg))
      .filter((c) => !(c.file === BINDING_FILE && BINDING_ARGS.includes(squash(c.arg))))
      .map((c) => `${c.file}:${c.line} useCanvas(${squash(c.arg).slice(0, 90)})`);
    expect(offenders, "read the graph index instead: useNodeFacts / useNodeContent / useNodeData / useCanvasKey / useStructureDerived / useNavigatorModel (src/state/useCanvasIndex.ts)").toEqual([]);
  });

  it("the binding is exactly two identity selectors, s.nodes and s.edges, in FlowCanvas.tsx", () => {
    const binding = calls.filter((c) => c.file === BINDING_FILE && GRAPH_WORD.test(c.arg)).map((c) => squash(c.arg));
    expect(binding.sort()).toEqual([...BINDING_ARGS].sort());
  });

  it("useCanvas always takes a selector, and never the whole state", () => {
    const bad = calls.filter((c) => !c.arg.trim() || /^\(?\s*(\w+)\s*\)?\s*=>\s*\1\s*$/.test(c.arg.trim())).map((c) => `${c.file}:${c.line}`);
    expect(bad).toEqual([]);
  });

  it("every selector is an inline arrow that only reads fields of the state (a named selector or a helper handed the whole state would hide a scan from this gate)", () => {
    const bad = calls
      .filter((c) => {
        const m = /^\s*\(?\s*(\w+)\s*\)?\s*=>([\s\S]*)$/.exec(c.arg);
        if (!m) return true; // not an inline arrow: `useCanvas(pickNodes)`
        const [, param, body] = m;
        // every use of the parameter is a member read (`s.id`, `s?.past`), never `f(s)` / `{ ...s }` / `s[k]`
        return [...body.matchAll(new RegExp(`\\b${param}\\b`, "g"))].some((u) => !/^\s*\??\./.test(body.slice(u.index! + param.length)));
      })
      .map((c) => `${c.file}:${c.line} useCanvas(${squash(c.arg).slice(0, 90)})`);
    expect(bad).toEqual([]);
  });

  it("the store is read through useCanvas only, under its own name", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([file, src]) => file !== "/src/state/canvasStore.ts" && /\buse(Store|Zustand)\s*\(\s*canvasStore\b|\buseCanvas\s+as\s+\w/.test(src))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("only src/state/ subscribes to the canvas store", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([file, src]) => !file.startsWith("/src/state/") && /\b(canvasStore|useCanvas)\.subscribe\s*\(/.test(src))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("no card or edge component reads getState().nodes / .edges", () => {
    // step R: no exemption left — the node shell, and the sequence card's plugin (its bodies live at the plugin's root, beside the
    // commands, menu rows and listeners that used to scan the store once per call) are held to it too
    const inComponents = (file: string) =>
      file.startsWith("/src/canvas/nodes/") || file.startsWith("/src/canvas/edges/") || file.startsWith("/src/canvas/shell/") || file.startsWith("/src/plugins/sequence-node/") || /^\/src\/plugins\/[^/]+\/nodes\//.test(file);
    const offenders = Object.entries(SOURCES)
      .filter(([file, src]) => inComponents(file) && /getState\(\)\s*\.\s*(nodes|edges)\b/.test(src))
      .map(([file]) => file);
    expect(Object.keys(SOURCES).some(inComponents), "the component folders exist").toBe(true);
    expect(offenders, "a handler reads canvasIndex.current().nodeById").toEqual([]);
  });
});
