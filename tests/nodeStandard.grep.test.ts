/**
 * The node standard's grep RATCHET (rebuild step N3). Card code on the shell
 * may not bring back what the shell replaced:
 *   - a `<Handle>` anywhere but src/canvas/shell/Ports.tsx (one port geometry);
 *   - `rf-selected` (the ring is the shell's ::after);
 *   - NoteAnchor / NoteBadge / useStackInfo / LodContext (ports, badges, facts, the LOD class);
 *   - a whole-graph read `s.nodes` / `s.edges` (graph facts come from useNodeFacts);
 *   - `<video>`, `<img>`, usePosterUrl, useGradedPoster, useMediaUrl (media only through CardMedia);
 *   - useUpdateNodeInternals (declared handles never need a re-measure);
 *   - a `pointerdown` listener (NodePopover owns outside presses).
 *
 * NO EXEMPTIONS (rebuild step R): every bundled type is on the shell, so the
 * checked set is derived, never hand-kept — the shell folder, every file that
 * exports a registered type's live or still body, and everything those files
 * import. A file of the scanned folders that no card reaches is OUTSIDE the
 * rules because it is not card code (the sequence plugin's commands, its
 * video-picker dialog, its store); every file of the card folders
 * (src/canvas/nodes, src/canvas/shell, src/plugins/<id>/nodes) is checked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { armBundledNodeTypes, type ArmedBundle } from "./fixtures/bundledNodeTypes";
import { PLACEHOLDER_LIVE, PLACEHOLDER_STILL } from "../src/canvas/shell/types";

const RAW = import.meta.glob(["/src/canvas/nodes/**/*.{ts,tsx}", "/src/canvas/shell/**/*.{ts,tsx}", "/src/plugins/*/nodes/**/*.{ts,tsx}", "/src/plugins/sequence-node/**/*.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** comments out: a rule's word in a doc comment is not code */
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

export interface Rule {
  id: string;
  re: RegExp;
  allow?: readonly string[];
  why: string;
}

export const RULES: readonly Rule[] = [
  { id: "handle", re: /<Handle\b/, allow: ["/src/canvas/shell/Ports.tsx"], why: "only the shell's Ports.tsx renders a <Handle> (inline from portLayout)" },
  { id: "rf-selected", re: /rf-selected/, why: "the selection ring is the shell's ::after" },
  { id: "legacy-bits", re: /\b(NoteAnchor|NoteBadge|useStackInfo|LodContext|LodProvider)\b/, why: "ports, badges, graph facts and the LOD class are the shell's" },
  { id: "graph-scan", re: /\bs\.(nodes|edges)\b/, why: "read graph facts through useNodeFacts, never the whole graph" },
  { id: "media", re: /<video\b|<img\b|\busePosterUrl\b|\buseGradedPoster\b|\buseMediaUrl\b/, why: "a card shows media only through CardMedia" },
  { id: "internals", re: /\buseUpdateNodeInternals\b/, why: "declared handles never need a re-measure" },
  { id: "pointerdown", re: /addEventListener\(\s*["']pointerdown["']/, allow: ["/src/canvas/shell/NodePopover.tsx"], why: "NodePopover owns outside presses" },
];

export interface TypeLite {
  id: string;
  /** ui.component and ui.still */
  names: readonly string[];
}

export const SHELL_DIR = "/src/canvas/shell/";

function exportsOf(src: string): Set<string> {
  const out = new Set<string>();
  for (const m of src.matchAll(/export\s+(?:const|function|class)\s+([A-Za-z_]\w*)/g)) out.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) for (const part of m[1].split(",")) {
    const name = part.trim().split(/\s+as\s+/).pop()?.trim();
    if (name) out.add(name);
  }
  return out;
}

function resolveImport(from: string, spec: string, files: ReadonlySet<string>): string | null {
  const dir = from.slice(0, from.lastIndexOf("/"));
  const parts = `${dir}/${spec}`.split("/");
  const stack: string[] = [];
  for (const p of parts) {
    if (p === "." || p === "") continue;
    if (p === "..") stack.pop();
    else stack.push(p);
  }
  const base = `/${stack.join("/")}`;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (files.has(c)) return c;
  return null;
}

function importsOf(path: string, src: string, files: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g)) {
    const r = resolveImport(path, m[1], files);
    if (r) out.push(r);
  }
  return out;
}

export interface RatchetResult {
  checked: string[];
  /** scanned files no card reaches: not card code, so not under the card rules */
  outside: string[];
  violations: string[];
  /** a type's body name that no scanned file exports (the ratchet could not find its file) */
  unlocated: string[];
}

/** The card folders: every file in them is card code, so every one must be checked. */
export const CARD_DIRS: readonly RegExp[] = [/^\/src\/canvas\/nodes\//, /^\/src\/canvas\/shell\//, /^\/src\/plugins\/[^/]+\/nodes\//];

/** The ratchet, pure over (sources, types): which files are checked, which are outside, what breaks a rule. */
export function ratchet(sources: Record<string, string>, types: readonly TypeLite[], rules: readonly Rule[] = RULES): RatchetResult {
  const files = new Set(Object.keys(sources));
  const clean = new Map([...files].map((f) => [f, code(sources[f])]));
  const exporters = new Map<string, string[]>();
  for (const f of files) for (const name of exportsOf(clean.get(f)!)) (exporters.get(name) ?? exporters.set(name, []).get(name)!).push(f);
  const roots = new Set<string>([...files].filter((f) => f.startsWith(SHELL_DIR)));
  const unlocated: string[] = [];
  for (const t of types) {
    for (const name of t.names) {
      const at = exporters.get(name);
      if (!at) unlocated.push(`${t.id}: ${name}`);
      else for (const f of at) roots.add(f);
    }
  }
  const checked = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (checked.has(f)) continue;
    checked.add(f);
    for (const dep of importsOf(f, clean.get(f)!, files)) if (!checked.has(dep)) queue.push(dep);
  }
  const violations: string[] = [];
  for (const f of [...checked].sort()) {
    const src = clean.get(f)!;
    for (const r of rules) if (!r.allow?.includes(f) && r.re.test(src)) violations.push(`${f}: ${r.id} — ${r.why}`);
  }
  return { checked: [...checked].sort(), outside: [...files].filter((f) => !checked.has(f)).sort(), violations, unlocated };
}

let bundle: ArmedBundle;
beforeAll(async () => {
  bundle = await armBundledNodeTypes();
});
afterAll(async () => {
  await bundle.disarm();
});

/** the I20 placeholder's bodies are always on the shell (they have no manifest, so no type names them) */
const PLACEHOLDER: TypeLite = { id: "(I20 placeholder)", names: [PLACEHOLDER_STILL, PLACEHOLDER_LIVE] };
const liteOf = (b: ArmedBundle): TypeLite[] => [...b.manifests.map((m) => ({ id: m.id, names: [m.ui.component, ...(m.ui.still ? [m.ui.still] : [])] })), PLACEHOLDER];

describe("the node standard's grep ratchet (real sources)", () => {
  it("every checked card file keeps the rules; every file of the card folders is checked", () => {
    const r = ratchet(RAW, liteOf(bundle));
    expect(r.unlocated, "a type's body must be exported under its manifest name by a card file").toEqual([]);
    expect(r.violations).toEqual([]);
    for (const f of Object.keys(RAW).filter((x) => CARD_DIRS.some((d) => d.test(x)))) expect(r.checked, `${f} is card code`).toContain(f);
    for (const f of ["TextNode.tsx", "NoteStill.tsx", "UnknownNode.tsx", "UnknownStill.tsx", "AssetNode.tsx", "ResultLive.tsx", "GeneratorLive.tsx", "GeneratorStill.tsx"]) expect(r.checked).toContain(`/src/canvas/nodes/${f}`);
    for (const f of ["SequenceLive.tsx", "SequenceStill.tsx", "deck.ts", "summary.ts"]) expect(r.checked).toContain(`/src/plugins/sequence-node/${f}`);
  });

  it("no exemption is left: every bundled type is on the shell, and a scanned file outside the rules is one no card reaches", () => {
    for (const m of bundle.manifests) expect(!!m.ui.size && !!m.ui.header && !!m.ui.status, `${m.id} is on the shell`).toBe(true);
    const r = ratchet(RAW, liteOf(bundle));
    expect(r.outside.some((f) => CARD_DIRS.some((d) => d.test(f))), "a card folder file is outside the rules").toBe(false);
    // what is outside is the sequence plugin's non-card code (derived: no card file imports it)
    for (const f of r.outside) expect(f.startsWith("/src/plugins/sequence-node/"), f).toBe(true);
  });
});

describe("the ratchet is armed (synthetic sources)", () => {
  const card = "/src/canvas/nodes/DemoNode.tsx";
  const helper = "/src/canvas/nodes/demoBits.tsx";
  const sources = {
    [card]: `import { Bit } from "./demoBits";\nexport function DemoNode() { return <div><Handle id="x" /><Bit /></div>; }`,
    [helper]: `export function Bit() { return <img src="x" />; }`,
    "/src/canvas/shell/Ports.tsx": `export function Ports() { return <Handle id="p" />; }`,
    "/src/canvas/shell/NodePopover.tsx": `document.addEventListener("pointerdown", f, true);`,
  };

  it("a registered body's file AND what it imports fall under the rules", () => {
    const r = ratchet(sources, [{ id: "demo", names: ["DemoNode"] }]);
    expect(r.violations).toEqual([`${card}: handle — ${RULES[0].why}`, `${helper}: media — ${RULES[4].why}`]);
    expect(r.outside).toEqual([]);
  });

  it("a scanned file no card reaches is outside the rules (not card code)", () => {
    const r = ratchet(sources, []);
    expect(r.violations).toEqual([]);
    expect(r.outside).toEqual([helper, card].sort());
  });

  it("the allowances: Ports.tsx renders the handles, NodePopover listens for outside presses; a comment is not code", () => {
    const r = ratchet({ ...sources, "/src/canvas/shell/Header.tsx": "/** a <Handle> in a comment */\nexport const H = 1; // useMediaUrl" }, []);
    expect(r.violations).toEqual([]);
    const bad = ratchet({ "/src/canvas/shell/Header.tsx": "export function H() { return <Handle />; }" }, []);
    expect(bad.violations).toHaveLength(1);
  });

  it("a type whose body no card file exports is reported (the ratchet cannot be dodged by a rename)", () => {
    expect(ratchet(sources, [{ id: "demo", names: ["Nowhere"] }]).unlocated).toEqual(["demo: Nowhere"]);
  });
});
