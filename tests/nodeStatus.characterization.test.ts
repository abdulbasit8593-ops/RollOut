/**
 * The node status characterization (the node status standard R1-R12; armed
 * in rebuild step S4b). A grep gate over src/: status is a RUN's (the
 * registry) or an OUTCOME's (`data.lastRun`, written only by the one
 * terminal writer), media readiness is a FACT (`isMediaReady` — a handle,
 * no `needsProbe`, not `unreadable`), and no card draws status itself.
 *
 * THE LEGACY ALLOWLIST. The writers that still speak the old words convert
 * step by step: S5 the asset ingest (controller / canvasStore — done), S6 gen-kit
 * (done), S7 python-models and the constant "ready" writers, S8 the v11 migration
 * that deletes the legacy readers (the branch in `isMediaSettled`, the read
 * adapter in useNodeStatus). Each LEGACY entry names the step that removes
 * it, and an entry whose file no longer offends FAILS the test — the list
 * can only shrink, so S8 finds no stragglers. The PERMANENT entries are not
 * node data at all (a run record, a wire type, a schema) and say why.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SRC = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
// the stylesheets are read from disk (vitest serves CSS modules empty); the glob only lists them
const CSS = Object.fromEntries(Object.keys(import.meta.glob("/src/**/*.css")).map((p) => [p, readFileSync(`.${p}`, "utf8")])) as Record<string, string>;
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** the saved-shape rewrite is the one place the old words may be spoken freely */
const MIGRATIONS = "/src/storage/migrations.ts";

type Step = "S5" | "S6" | "S7" | "S8";
interface Allow {
  /** LEGACY: the step that converts the file (the entry must still match — stale entries fail) */
  legacy?: Step;
  /** PERMANENT: why this is not a node-data write */
  why?: string;
}

/** files whose comment-stripped code matches `re` on some line (migrations.ts excepted) */
function offenders(re: RegExp, files: Record<string, string> = SRC): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [path, raw] of Object.entries(files)) {
    if (path === MIGRATIONS) continue;
    const hits = code(raw)
      .split("\n")
      .map((l, i) => [l, i + 1] as const)
      .filter(([l]) => re.test(l))
      .map(([l, n]) => `${n}: ${l.trim().slice(0, 120)}`);
    if (hits.length) out[path] = hits;
  }
  return out;
}

/** every offender is allowlisted; every LEGACY entry still offends (the list shrinks as steps convert) */
function expectAllowlisted(rule: string, found: Record<string, string[]>, allow: Record<string, Allow>): void {
  const unexpected = Object.fromEntries(Object.entries(found).filter(([p]) => !allow[p]));
  expect(unexpected, `${rule}: offenders outside the allowlist`).toEqual({});
  const stale = Object.entries(allow)
    .filter(([p, a]) => a.legacy && !found[p])
    .map(([p, a]) => `${p} (${a.legacy})`);
  expect(stale, `${rule}: LEGACY entries that no longer offend — delete them from the allowlist`).toEqual([]);
  for (const [p, a] of Object.entries(allow)) {
    expect(SRC[p] ?? CSS[p], `${rule}: allowlisted file ${p} exists`).toBeDefined();
    expect(!!a.legacy !== !!a.why, `${rule}: ${p} is either LEGACY (a step) or PERMANENT (a reason)`).toBe(true);
  }
}

describe("the node status characterization (grep gate, armed in S4b)", () => {
  it("(a) the retired progress / outcome keys (progressPct, progressNote, lastResultNodeId, lastRunAt) appear only where allowlisted", () => {
    expectAllowlisted("(a)", offenders(/\b(progressPct|progressNote|lastResultNodeId|lastRunAt)\b/), {
      "/src/plugins/python-models/executor.ts": { legacy: "S7" },
      "/src/canvas/status/useNodeStatus.ts": { legacy: "S8" }, // the legacy read adapter reads the old keys
      "/src/kernel/protocol/status.ts": { why: "RETIRED_NODE_KEYS declares them (and LastRunSchema's migration note names lastRunAt)" },
      "/src/canvas/status/presentation.ts": { why: "StatusPresentation.progressPct is the pill's own field (a LIVE run's percent from the registry), never node data" },
      "/src/canvas/status/StatusPill.tsx": { why: "draws StatusPresentation.progressPct (the registry's live percent), never node data" },
    });
  });

  it("(b) no status word is written into node data outside the LEGACY writers (run records, wire types and outcomes are not node data)", () => {
    const re = /\bstatus\s*:\s*["'](idle|queued|generating|running|processing|ready|done|error|failed|cancelled)["']/;
    const found = offenders(re);
    expectAllowlisted("(b)", found, {
      // S7: python-models and the constant "ready" writers
      "/src/plugins/python-models/executor.ts": { legacy: "S7" },
      "/src/plugins/python-models/commands.ts": { legacy: "S7" },
      "/src/plugins/python-models/nodeTypes.ts": { legacy: "S7" },
      "/src/plugins/sequence-node/commands.tsx": { legacy: "S7" },
      "/src/plugins/sequence-node/index.ts": { legacy: "S7" },
      "/src/plugins/library/canvasIn.ts": { legacy: "S7" },
      "/src/plugins/library/ItemPreview.tsx": { legacy: "S7" },
      "/src/plugins/prompts/canvasOut.ts": { legacy: "S7" },
      "/src/canvas/frameAssign.ts": { legacy: "S7" },
      "/src/canvas/placeBeside.ts": { legacy: "S7" },
      "/src/docs/canvasBuilder.ts": { legacy: "S7" },
      // S8: the legacy read adapter BUILDS LastRun objects from the old words (never writes node data)
      "/src/canvas/status/useNodeStatus.ts": { legacy: "S8" },
      // not node data
      "/src/kernel/plugins/host.ts": { why: "the executor host's settle OUTCOMES ({ status: 'done' | 'failed' | 'cancelled' } for settleNodeRun), the run's terminal status" },
      "/src/state/controller.ts": { why: "the ingest probe's settle OUTCOMES ({ status: 'done' | 'failed' } for settleNodeRun(s)), the run's terminal status - the card is born with needsProbe, never a word" },
      "/src/plugins/gen-kit/genFeature.ts": { why: "the generation batch's settle OUTCOMES ({ status: 'done' | 'failed' | 'cancelled' } for settleNodeRuns), the run's terminal status - a result card is born status-free (S6)" },
      "/src/kernel/runs/nodeView.ts": { why: "the NodeRunView it returns (idle), a derived view" },
      "/src/kernel/runs/runRegistry.ts": { why: "a RunRecord born queued (R4)" },
      "/src/plugins/google-flow-nodes/client.ts": { why: "the FlowPilot wire's job-status type" },
    });
    // S6: every word gen-kit still spells sits inside a settle OUTCOME (never a card's data)
    const gen = found["/src/plugins/gen-kit/genFeature.ts"] ?? [];
    expect(gen.length).toBeGreaterThan(0);
    expect(gen.filter((l) => !/\boutcome\s*:/.test(l))).toEqual([]);
  });

  it("(c) no code compares a status word with the old ready word — readiness is isMediaReady (R5); the one legacy branch sits in pool.ts until S8", () => {
    const re = /\bstatus\s*[!=]==?\s*["']ready["']|["']ready["']\s*[!=]==?\s*[\w.?]*\bstatus\b/;
    const found = offenders(re);
    expectAllowlisted("(c)", found, { "/src/kernel/media/pool.ts": { legacy: "S8" } });
    expect(found["/src/kernel/media/pool.ts"], "the legacy branch is the one line in isMediaSettled").toHaveLength(1);
  });

  it("(d) lastRun / needsProbe / unreadable are written only by the one terminal writer, its sink, the undo carry and the migration", () => {
    // an object-literal key (a ternary's `x ? a.lastRun : b` or a `lastRun: unknown` parameter is not a write)
    const re = /(^\s*|[{,]\s*)(lastRun|needsProbe|unreadable)\s*:(?!\s*(unknown|LastRun)\b\s*[,;)])/;
    expectAllowlisted("(d)", offenders(re), {
      "/src/kernel/runs/nodeOutcome.ts": { why: "settleNodeRun / settleNodeRuns — the one terminal writer (R2)" },
      "/src/state/nodeOutcomeSink.ts": { why: "the app sink of the one writer (the store's outcome ledger)" },
      "/src/state/outcomeCarry.ts": { why: "carrySettled: undo / redo keep the current outcome (R8)" },
      "/src/state/canvasStore.ts": { why: "addAssetPlaceholders writes needsProbe: true (spec rule d): a dropped file's card is born with its metadata unread" },
      "/src/state/controller.ts": { why: "the ingest probe's settle PATCHES handed to settleNodeRun(s) (needsProbe deleted, unreadable set) - the one writer writes them" },
      "/src/canvas/status/useNodeStatus.ts": { legacy: "S8" }, // the legacy read adapter's LegacyRead objects
      "/src/commands/schemas.ts": { why: "the compact graph's schema (graph.get exposes the outcome, derived)" },
      "/src/navigator/selector.ts": { why: "a NavRow CARRIES the node's lastRun to its status dot (a read, never a write)" },
    });
  });

  it("(e) node component files never import a status widget or a spinner and never use the spinning / status classes (the shell draws status, R6)", () => {
    const nodeFiles = Object.keys(SRC).filter((p) => /^\/src\/canvas\/nodes\/[^/]+\.tsx$/.test(p) || /^\/src\/plugins\/.+\/nodes\/[^/]+\.tsx$/.test(p) || /^\/src\/plugins\/sequence-node\/Sequence[^/]*\.tsx$/.test(p));
    expect(nodeFiles.length).toBeGreaterThan(10);
    const bad: string[] = [];
    for (const p of nodeFiles) {
      const c = code(SRC[p]);
      if (/import[^;]*\b(StatusPill|genStatus|GenStatusIcon|Loader2)\b/.test(c)) bad.push(`${p}: imports a status widget / spinner`);
      if (/className\s*=\s*\{?\s*[`"'][^`"']*(?<![\w-])(spin|ico-spin|py-status[\w-]*|status-pill)(?![\w-])/.test(c)) bad.push(`${p}: uses a spinning / status class`);
    }
    expect(bad).toEqual([]);
  });

  it("(f) the StatusPill component is imported only by the node shell (it hosts the card's pill — no card does), the Inspector, the Navigator and the Processes tab", () => {
    const ALLOWED = ["/src/canvas/shell/Header.tsx", "/src/canvas/shell/NodeShell.tsx", "/src/inspector/InspectorPanel.tsx", "/src/navigator/NavigatorPanel.tsx", "/src/plugins/processes/ProcessesView.tsx"];
    const importers = Object.entries(SRC)
      .filter(([p, raw]) => p !== "/src/canvas/status/StatusPill.tsx" && /import\s*\{[^}]*\bStatusPill\b[^}]*\}\s*from/.test(code(raw)))
      .map(([p]) => p)
      .sort();
    expect(importers).toContain("/src/canvas/shell/NodeShell.tsx"); // the gate sees the real importer (a regex that finds nothing proves nothing)
    expect(importers.filter((p) => !ALLOWED.includes(p))).toEqual([]);
  });

  it("(g) every infinite CSS animation sits on an allowlisted off-canvas selector — never a card, the canvas or a status on it (R7)", () => {
    const ALLOWED: Record<string, string> = {
      ".boot-clap": "the boot splash (before the canvas exists)",
      ".boot-bar-fill": "the boot splash's indeterminate bar",
      ".spin": "off-canvas chrome only (buttons / dialogs); node files may not use it — rule (e)",
      ".ico-spin": "the Processes tab's running glyph and the StatusBar's 'N running' chip, both off the canvas",
    };
    const found: string[] = [];
    for (const [path, raw] of Object.entries(CSS)) {
      const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
      const re = /animation(?:-iteration-count)?\s*:[^;{}]*\binfinite\b/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(css))) {
        const open = css.lastIndexOf("{", m.index);
        const start = Math.max(css.lastIndexOf("}", open), css.lastIndexOf(";", open)) + 1;
        const selector = css.slice(start, open).trim();
        for (const sel of selector.split(",").map((s) => s.trim())) found.push(`${path} ${sel}`);
      }
    }
    expect(found.some((f) => f.endsWith(" .spin")), "the scan finds the known animations (a parser that finds nothing proves nothing)").toBe(true);
    const bad = found.filter((f) => !ALLOWED[f.split(" ").slice(1).join(" ")]);
    expect(bad, "an infinite animation on a selector outside the allowlist").toEqual([]);
    for (const sel of Object.keys(ALLOWED)) expect(sel, "no allowlisted selector is a canvas / card selector").not.toMatch(/^\.(react-flow|asset-|genimg|py-|seq-|node-)/);
  });

  it("(h) nothing in src/canvas/status reads the whole graph (s.nodes / s.edges) — status is per node (R10)", () => {
    const found = offenders(/\bs\.(nodes|edges)\b/, Object.fromEntries(Object.entries(SRC).filter(([p]) => p.startsWith("/src/canvas/status/"))));
    expect(found).toEqual({});
  });

  it("(i) the agent's graph view never whitelists the raw status word or its error text (status / lastRun / mediaReady are derived)", () => {
    const view = code(SRC["/src/commands/graphView.ts"]);
    const whitelist = view.slice(view.indexOf("const WHITELIST"), view.indexOf("};", view.indexOf("const WHITELIST")));
    expect(whitelist.length).toBeGreaterThan(50);
    expect(whitelist).not.toMatch(/["'](status|error|lastRun|progressPct|progressNote)["']/);
  });
});
