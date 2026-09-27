/**
 * STILL bodies are pure (the node standard, S3 part 2 — rebuild step N3). A
 * still is what 400 cards render at once, so it may hold no subscription and
 * run no effect:
 *   - no import of a store module (canvasStore, appStore, the graph index
 *     and its hooks, useTimeline, liveEdit, posterUrls, useMediaUrl, zustand);
 *   - no hook call except useMemo;
 *   - no `<textarea>`, `<select>`, `<video>` (inputs and players are live-only).
 * The files held to it: the shell's stillBodies.tsx, every `*Still.tsx` in a
 * card folder, and every file that exports a component a manifest names as
 * `ui.still` — a still lives in a still-only file.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { armBundledNodeTypes, type ArmedBundle } from "./fixtures/bundledNodeTypes";
import { nodeComponent } from "../src/canvas/nodeComponents";
import { PlaceholderStill, StillRows, StillText, stillComponent } from "../src/canvas/shell/stillBodies";
import { EMPTY_FACTS } from "../src/state/canvasIndex";
import type { BodyProps } from "../src/canvas/shell/types";

const RAW = import.meta.glob(["/src/canvas/nodes/**/*.{ts,tsx}", "/src/canvas/shell/**/*.{ts,tsx}", "/src/plugins/*/nodes/**/*.{ts,tsx}", "/src/plugins/sequence-node/**/*.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const STORE_IMPORT = /from\s+["'][^"']*(?:state\/(?:canvasStore|appStore|canvasIndex|useCanvasIndex|liveEdit)|useTimeline|posterUrls|useMediaUrl|\bzustand)["']/;
const HOOK_CALL = /\buse(?!Memo\b)[A-Z]\w*\s*\(/;
const LIVE_TAGS = /<(textarea|select|video)\b/;

/** what makes a still source impure (pure) */
export function stillProblems(src: string): string[] {
  const c = code(src);
  const out: string[] = [];
  if (STORE_IMPORT.test(c)) out.push("imports a store module");
  const hook = HOOK_CALL.exec(c);
  if (hook) out.push(`calls ${hook[0].replace(/\s*\($/, "")}`);
  const tag = LIVE_TAGS.exec(c);
  if (tag) out.push(`mounts <${tag[1]}>`);
  return out;
}

let bundle: ArmedBundle;
beforeAll(async () => {
  bundle = await armBundledNodeTypes();
});
afterAll(async () => {
  await bundle.disarm();
});

function stillFiles(): string[] {
  const named = new Set(bundle.manifests.map((m) => m.ui.still).filter((s): s is string => !!s));
  return Object.keys(RAW)
    .filter((f) => /Still\.tsx$/.test(f) || f.endsWith("/shell/stillBodies.tsx") || [...named].some((n) => new RegExp(`export\\s+(?:const|function)\\s+${n}\\b`).test(RAW[f])))
    .sort();
}

describe("still bodies are pure", () => {
  it("every still file imports no store, calls no hook but useMemo and mounts no input or player", () => {
    const files = stillFiles();
    expect(files).toContain("/src/canvas/shell/stillBodies.tsx");
    for (const f of files) expect(stillProblems(RAW[f]), f).toEqual([]);
  });

  it("every ui.still a bundled manifest names is registered and lives in a still file", () => {
    for (const m of bundle.manifests) {
      if (!m.ui.still) continue;
      expect(nodeComponent(m.ui.still), `${m.id}: ${m.ui.still}`).toBeDefined();
      expect(stillFiles().some((f) => new RegExp(`export\\s+(?:const|function)\\s+${m.ui.still}\\b`).test(RAW[f])), m.ui.still).toBe(true);
    }
  });

  it("the check is armed: a hook, a store import or a live tag is caught; useMemo and memo pass", () => {
    expect(stillProblems(`import { useMemo, memo } from "react";\nexport function AStill() { const x = useMemo(() => 1, []); return <div>{x}</div>; }`)).toEqual([]);
    expect(stillProblems(`export function AStill() { const [a] = useState(0); return <div>{a}</div>; }`)).toEqual(["calls useState"]);
    expect(stillProblems(`import { canvasStore } from "../../state/canvasStore";`)).toEqual(["imports a store module"]);
    expect(stillProblems(`import { useApp } from "../../state/appStore";`)).toContain("imports a store module");
    expect(stillProblems(`export const BStill = () => <textarea />;`)).toEqual(["mounts <textarea>"]);
    expect(stillProblems(`/** useState in a comment */ export const CStill = () => null;`)).toEqual([]);
  });
});

describe("the generic still pieces", () => {
  const props: BodyProps = {
    id: "n1",
    type: "weather.card",
    data: {},
    manifest: undefined,
    box: { w: 240, h: 132 },
    body: { x: 0, y: 28, w: 240, h: 104 },
    facts: EMPTY_FACTS,
    status: { nodeId: "n1", status: "idle", live: false, cancellable: false } as unknown as BodyProps["status"],
    selected: false,
  };

  it("one element each: clamped text, label / value rows, the placeholder", () => {
    const text = renderToStaticMarkup(createElement(StillText, { text: "a\nb", lines: 3 }));
    expect(text).toBe('<div class="ns-still-text" style="-webkit-line-clamp:3">a\nb</div>');
    const rows = renderToStaticMarkup(createElement(StillRows, { rows: [["Model", "small"], ["Language", "en"]] }));
    expect((rows.match(/<[a-z]/g) ?? []).length).toBe(1);
    expect(rows).toContain("Model small\nLanguage en");
    const ph = renderToStaticMarkup(createElement(PlaceholderStill, props));
    expect(ph).toContain("weather.card");
    expect((ph.match(/<[a-z]/g) ?? []).length).toBe(1);
  });

  it("stillComponent wraps a registered still in memo once, app-wide", () => {
    const S = (p: BodyProps) => createElement("i", null, p.id);
    expect(stillComponent(S)).toBe(stillComponent(S));
    expect(stillComponent(undefined)).toBeUndefined();
  });
});
