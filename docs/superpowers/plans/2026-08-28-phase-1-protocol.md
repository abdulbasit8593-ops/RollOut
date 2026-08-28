# Phase 1 — The protocol package — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create `src/kernel/protocol/` — the pure, zod-validated vocabulary every later phase speaks (ids, errors, commands, events, run status, media handles, manifests) — plus the one card-status change it needs (`"cancelled"`, `SCHEMA_VERSION` 3) and the kernel handbook skeleton, with every shape round-trip tested in Node.

**Architecture:** A leaf package with no React/DOM/Tauri/store imports (enforced by a test that greps its imports). Types are designed as a wire format (Phase 10 sends them across a process boundary), so everything is plain JSON-able data plus zod schemas with `.describe()` on every field. The only app code touched outside the package is the `GenStatus` union, the two generated-card components (through a new pure presentation helper), one migration test set, and `canvasBuilder` (routed through `migrateDoc`).

**Tech Stack:** TypeScript 5.9 strict, zod 4.4 (new runtime dependency, named by the spec), vitest 4 (Node env), existing `newId` helper.

**Spec:** [docs/BCV_PLATFORM_PROMPT.md](../../BCV_PLATFORM_PROMPT.md) — "Phase 1 — The protocol package" (P1.1–P1.8, v2.1) and §4 Global conventions. Pre-flight facts: [docs/BCV_PREFLIGHT.md](../../BCV_PREFLIGHT.md) §B1.

## Global Constraints

- **Requires the Phase 0 gate green** (it is: 18 commits on `main`, `bash scripts/verify.sh` → `PASS`).
- **Kernel folder rule (§4):** nothing under `src/kernel/` imports `react`, `react-dom`, `@xyflow/react`, `@tauri-apps/*`, `zustand`, or any slice/feature folder (`state/`, `canvas/`, `gen/`, `media/`, `library/`, `docs/`, `prompts/`, `gallery/`, `terminal/`, `projects/`, `platform/`, `storage/`). Allowed: `zod`, `../../utils/ids`, and **type-only** imports from `../../types` (erased at runtime). Enforced by `tests/kernelImports.test.ts` from Task 1 on.
- **Tests stay under `tests/`** (decision, logged in Task 0): `vite.config.ts` `test.include` and `tsconfig` `include` are NOT widened; `scripts/scaffold.mjs` already writes tests there. The spec allowed either choice.
- **Persisted-shape change** in this phase: `GenStatus` gains `"cancelled"` and `SCHEMA_VERSION` becomes **3** — with the migration tests in the same commit (invariant I7). No other saved shape changes. `AssetStatus` untouched.
- **Money paths untouched:** no edits to `flowConfig.ts` / `flowClient.ts` / `WIRE_MODEL`.
- **Errors never cross a boundary as throws once the bus exists** (Phase 2); in this phase `KernelError` is a class + `toKernelError` normalizer only.
- **Every zod field `.describe()`d** — agents read those strings (§4).
- **Commit format** `phase-1: <what> (<why>)`; the husky hook runs `npm run check` on every commit.
- **Chapter 17 decision log** gets a row for every autonomous choice below (tests location, transition table, `handleId` format, serializability heuristic, CSS class).

## File map

| Action | Path | Responsibility |
| --- | --- | --- |
| modify | `package.json`, `package-lock.json` | add `zod@^4` dependency |
| create | `tests/kernelImports.test.ts` | the §4 folder-rule enforcer (greps `src/kernel/**` import specifiers) |
| create | `src/kernel/protocol/ids.ts` | re-export `newId`; `ID_PREFIXES` (`cmd`, `run`, `evt`, `plg`) |
| create | `src/kernel/protocol/errors.ts` | `KernelError`, `toKernelError` (duck-typed) |
| create | `src/kernel/protocol/status.ts` | `RunStatus`, `LEGAL_TRANSITIONS`, `assertTransition`, `GEN_STATUS_TO_RUN_STATUS`, `runStatusFromCard` |
| create | `src/kernel/protocol/events.ts` | `EVENT_NAMES`, `EventName`, `EventCtx`, `EventEnvelope`, `assertPayloadSerializable` |
| create | `src/kernel/protocol/media.ts` | `MediaHandle`, `MediaMeta`, `handleId`, `MediaHandleSchema` |
| create | `src/kernel/protocol/commands.ts` | `CommandSpec`, `CommandInvocation`, `CommandResult` + zod envelopes |
| create | `src/kernel/protocol/manifests.ts` | zod schemas + inferred types for data types, ports, node types, settings, docs, plugins; `parsePluginManifest` |
| create | `src/kernel/protocol/index.ts` | barrel |
| create | `tests/protocol.test.ts` | round-trips, transitions, mapping, handleId, manifest validation errors |
| modify | `src/types.ts:8,46` | `SCHEMA_VERSION = 3`; `GenStatus` + `"cancelled"` |
| create | `tests/migrations.test.ts` | v2 doc with a cancelled card → stamped 3, nodes untouched; v1 and v99 load without throwing |
| modify | `src/docs/canvasBuilder.ts:248-249` | route the loaded canvas through `migrateDoc` |
| create | `src/canvas/nodes/genStatus.ts` | pure `genStatusPresentation(status)` |
| modify | `src/canvas/nodes/GenImageNode.tsx:44-62`, `src/canvas/nodes/GenVideoNode.tsx:50-72` | render via the helper; explicit `cancelled` branch before the ready branch |
| modify | `src/styles.css` (after line 1958) | `.asset-card.genimg.gencancel` rule |
| create | `docs/handbook/{index,commands,events,runs-and-processes,media-plane,plugins,errors}.md` | kernel handbook skeleton (docs-as-skills frontmatter) |
| modify | `docs/architecture/04-*.md` (§5.3, §5.8), `09-*.md` (§5.12, §4.6), `17-kernel-and-plugins.md`, `CHANGELOG.md`, `.claude/skills/bcv-kernel/SKILL.md` | docs currency |

---

### Task 0: Add zod; record the tests-location decision

**Files:**
- Modify: `package.json`, `package-lock.json`
- Modify: `docs/architecture/17-kernel-and-plugins.md` (decision log)

- [ ] **Step 1: Install**

```bash
cd "c:/Users/Nimra/Desktop/B Roll Software/New folder"
npm install zod@^4
node -e "console.log(require('zod/package.json').version)"
```
Expected: `4.4.x` printed; `package.json` `dependencies` gains `"zod": "^4.4.3"`.

- [ ] **Step 2: Decision-log rows (chapter 17)**

Append under "## Decision log":
```markdown
| 2026-08-28 | `zod@^4` (4.4.x) is the schema library | Named by the spec; v4 ships `z.toJSONSchema()` which Phase 10's `describe_command` needs (v3 would need a second package) | zod v3 + zod-to-json-schema |
| 2026-08-28 | Tests stay under `tests/`; `test.include` / `tsconfig` not widened | One place to look; `scripts/scaffold.mjs` already writes tests there; no risk of a co-located test silently not running | Widening `include` to `src/**/*.test.ts` |
```

- [ ] **Step 3: Gate + commit**

```bash
npm run check
git add package.json package-lock.json docs/architecture/17-kernel-and-plugins.md
git commit -m "phase-1: add zod@^4 (schema library named by the spec; v4 has toJSONSchema for Phase 10)"
```

---

### Task 1: The kernel import-rule test (write it first; it fails until the package exists)

**Files:**
- Create: `tests/kernelImports.test.ts`

**Interfaces:**
- Produces: a test that fails if any `.ts` under `src/kernel/` has a *runtime* import of a forbidden module, and fails if `src/kernel/protocol/index.ts` does not exist (so it is red now, green after Task 8).

- [ ] **Step 1: Write the test**

```ts
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(process.cwd(), "src", "kernel");

/** Import specifiers a kernel module may never load at runtime (§4 folder rule). */
const FORBIDDEN = [
  /^react(-dom)?(\/|$)/,
  /^@xyflow\//,
  /^@tauri-apps\//,
  /^zustand(\/|$)/,
  /(^|\/)(state|canvas|gen|media|library|docs|prompts|gallery|terminal|projects|platform|storage|preview|panels|shortcuts)\//,
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** Runtime import/export-from specifiers only — `import type` lines are erased by tsc. */
function runtimeImports(src: string): string[] {
  const specs: string[] = [];
  const re = /^\s*(?:import|export)\s+(?!type\s)[^'"]*?from\s+['"]([^'"]+)['"]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) specs.push(m[1]);
  const side = /^\s*import\s+['"]([^'"]+)['"]/gm;
  while ((m = side.exec(src))) specs.push(m[1]);
  return specs;
}

describe("kernel folder rule (§4)", () => {
  it("src/kernel/protocol exists", () => {
    expect(existsSync(join(ROOT, "protocol", "index.ts"))).toBe(true);
  });

  it("no kernel module has a runtime import of React, React Flow, Tauri, zustand or a slice folder", () => {
    const offenders: string[] = [];
    for (const file of walk(ROOT)) {
      for (const spec of runtimeImports(readFileSync(file, "utf8"))) {
        if (FORBIDDEN.some((re) => re.test(spec))) offenders.push(`${relative(process.cwd(), file)} → ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it — expect the existence check to FAIL**

Run: `npx vitest run tests/kernelImports.test.ts`
Expected: 1 failed (`src/kernel/protocol exists`), 1 passed (no files → no offenders). Do **not** commit yet — Task 2 makes it meaningful; commit the test with Task 8 when both pass. (Commits through the hook must be green, so the test file stays uncommitted until then.)

---

### Task 2: `ids.ts` + `errors.ts`

**Files:**
- Create: `src/kernel/protocol/ids.ts`, `src/kernel/protocol/errors.ts`, `tests/protocol.test.ts` (first cases)

**Interfaces:**
- Produces: `newId(prefix)` re-export; `ID_PREFIXES = { command: "cmd", run: "run", event: "evt", plugin: "plg" } as const`; `class KernelError extends Error { code: string; detail?: string }`; `toKernelError(err: unknown, fallbackCode = "INTERNAL"): KernelError`; `isKernelErrorLike(x): x is { code: string; message: string; detail?: string }`.

- [ ] **Step 1: Write the failing tests** (`tests/protocol.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { ID_PREFIXES, newId } from "../src/kernel/protocol/ids";
import { KernelError, isKernelErrorLike, toKernelError } from "../src/kernel/protocol/errors";

describe("protocol/ids", () => {
  it("newId keeps the app's prefix_time_random shape and the kernel prefixes are fixed", () => {
    expect(newId(ID_PREFIXES.run)).toMatch(/^run_[a-z0-9]+_[a-z0-9]{6}$/);
    expect(ID_PREFIXES).toEqual({ command: "cmd", run: "run", event: "evt", plugin: "plg" });
  });
});

describe("protocol/errors", () => {
  it("KernelError keeps code, message and detail separate (message never contains the code)", () => {
    const e = new KernelError("CONFIG_MISSING", "WeatherGen needs an API key.", "Set it in Settings → Plugins → WeatherGen.");
    expect(e.code).toBe("CONFIG_MISSING");
    expect(e.message).toBe("WeatherGen needs an API key.");
    expect(e.detail).toContain("Settings");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("KernelError");
  });

  it("toKernelError duck-types anything with a string code (no import of FlowApiError)", () => {
    const flowLike = Object.assign(new Error("Could not reach FlowPilot."), { code: "NETWORK", status: 503, detail: "run.py is not running" });
    const k = toKernelError(flowLike);
    expect(k.code).toBe("NETWORK");
    expect(k.message).toBe("Could not reach FlowPilot.");
    expect(k.detail).toBe("run.py is not running");
  });

  it("toKernelError wraps plain errors as INTERNAL with the stack as detail, and non-errors as strings", () => {
    const k = toKernelError(new Error("boom"));
    expect(k.code).toBe("INTERNAL");
    expect(k.message).toBe("boom");
    expect(k.detail).toContain("boom");
    expect(toKernelError("just text").message).toBe("just text");
    expect(toKernelError(new KernelError("X", "y"))).toBeInstanceOf(KernelError);
  });

  it("isKernelErrorLike accepts plain JSON shapes (wire format)", () => {
    expect(isKernelErrorLike({ code: "A", message: "b" })).toBe(true);
    expect(isKernelErrorLike({ message: "b" })).toBe(false);
  });
});
```

- [ ] **Step 2: Run → FAIL** (`Cannot find module '../src/kernel/protocol/ids'`)

Run: `npx vitest run tests/protocol.test.ts`

- [ ] **Step 3: Implement**

`src/kernel/protocol/ids.ts`
```ts
/**
 * Ids. The app's `newId(prefix)` (timestamp + random suffix) is the one id
 * factory; the kernel only adds the prefixes it owns.
 */
export { newId } from "../../utils/ids";

export const ID_PREFIXES = {
  command: "cmd",
  run: "run",
  event: "evt",
  plugin: "plg",
} as const;
```

`src/kernel/protocol/errors.ts`
```ts
/**
 * The one error shape that crosses kernel boundaries.
 *   code    — machine-readable, SCREAMING_CASE (e.g. "CONFIG_MISSING", "BAD_PARAMS")
 *   message — short, card/agent-safe, NEVER contains the code
 *   detail  — long, says what to do next (stack, response body, a checklist)
 * Modeled on the app's FlowApiError/errorParts house style, but the kernel
 * never imports that feature module: anything with a string `code` is
 * accepted by duck-typing so transports can keep their own error classes.
 */
export class KernelError extends Error {
  readonly code: string;
  readonly detail?: string;
  constructor(code: string, message: string, detail?: string) {
    super(message);
    this.name = "KernelError";
    this.code = code;
    this.detail = detail;
  }
  /** Plain JSON shape for the wire / the action log. */
  toJSON(): { code: string; message: string; detail?: string } {
    return { code: this.code, message: this.message, detail: this.detail };
  }
}

export interface KernelErrorLike {
  code: string;
  message: string;
  detail?: string;
}

export function isKernelErrorLike(x: unknown): x is KernelErrorLike {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as { code?: unknown }).code === "string" &&
    typeof (x as { message?: unknown }).message === "string"
  );
}

/** Normalize any thrown value. Duck-typed: `{ code: string }` wins, then Error, then String(). */
export function toKernelError(err: unknown, fallbackCode = "INTERNAL"): KernelError {
  if (err instanceof KernelError) return err;
  if (isKernelErrorLike(err)) {
    const detail =
      typeof err.detail === "string" ? err.detail : err instanceof Error ? err.stack : undefined;
    return new KernelError(err.code, err.message, detail);
  }
  if (err instanceof Error) return new KernelError(fallbackCode, err.message, err.stack);
  return new KernelError(fallbackCode, String(err));
}
```

- [ ] **Step 4: Run → PASS**, then continue to Task 3 (commit lands with Task 8 once the barrel + import test are green; if you prefer smaller commits, add a temporary `src/kernel/protocol/index.ts` exporting these two files and commit now).

---

### Task 3: `status.ts` — run status machine + the card-word table

**Files:**
- Create: `src/kernel/protocol/status.ts`; extend `tests/protocol.test.ts`

**Interfaces:**
- Produces: `RunStatus`, `RUN_STATUSES`, `LEGAL_TRANSITIONS: Record<RunStatus, readonly RunStatus[]>`, `isTerminal(s)`, `assertTransition(from, to)` (throws `KernelError` code `"BAD_TRANSITION"`), `GEN_STATUS_TO_RUN_STATUS` (5 rows), `runStatusFromCard(status, error?)`.

- [ ] **Step 1: Failing tests**

```ts
import {
  GEN_STATUS_TO_RUN_STATUS, LEGAL_TRANSITIONS, RUN_STATUSES, assertTransition, isTerminal, runStatusFromCard,
} from "../src/kernel/protocol/status";

describe("protocol/status", () => {
  it("has exactly the six run statuses and every legal transition target is a status", () => {
    expect(RUN_STATUSES).toEqual(["queued", "running", "done", "failed", "cancelled", "interrupted"]);
    for (const [from, tos] of Object.entries(LEGAL_TRANSITIONS)) {
      expect(RUN_STATUSES).toContain(from);
      for (const to of tos) expect(RUN_STATUSES).toContain(to);
    }
  });
  it("terminal states allow no transition; queued may go to running/cancelled/failed", () => {
    for (const s of ["done", "failed", "cancelled", "interrupted"] as const) {
      expect(isTerminal(s)).toBe(true);
      expect(LEGAL_TRANSITIONS[s]).toEqual([]);
    }
    expect(LEGAL_TRANSITIONS.queued).toEqual(["running", "cancelled", "failed"]);
    expect(LEGAL_TRANSITIONS.running).toEqual(["done", "failed", "cancelled", "interrupted"]);
  });
  it("assertTransition throws a KernelError with code BAD_TRANSITION on illegal moves and returns on legal ones", () => {
    expect(() => assertTransition("done", "running")).toThrowError(/done → running/);
    try { assertTransition("queued", "done"); } catch (e) { expect((e as { code: string }).code).toBe("BAD_TRANSITION"); }
    expect(() => assertTransition("queued", "running")).not.toThrow();
  });
  it("maps the five card words and derives interrupted from the Interrupted error string", () => {
    expect(GEN_STATUS_TO_RUN_STATUS).toEqual({ queued: "queued", generating: "running", ready: "done", failed: "failed", cancelled: "cancelled" });
    expect(runStatusFromCard("failed", "Interrupted — the app closed while this was generating.")).toBe("interrupted");
    expect(runStatusFromCard("failed", "NETWORK: Could not reach FlowPilot.")).toBe("failed");
    expect(runStatusFromCard("ready")).toBe("done");
  });
});
```

- [ ] **Step 2: Run → FAIL**, then implement

```ts
/**
 * Run lifecycle. The kernel guarantees these transitions for every unit of
 * work (Phase 4 RunRecord); plugins only enrich runs with progress text.
 *
 *   queued ──▶ running ──▶ done
 *     │           ├──────▶ failed
 *     │           ├──────▶ cancelled
 *     │           └──────▶ interrupted   (app closed mid-run; derived on load)
 *     ├──────────────────▶ cancelled     (cancelled while waiting)
 *     └──────────────────▶ failed        (rejected before it ever started)
 *
 * Reserved for Phase 11 OS workers (not statuses yet): "unresponsive" (missed
 * heartbeats — a flag on a running run) and "crashed" (maps to interrupted
 * with stderr detail).
 */
import { KernelError } from "./errors";
import type { GenStatus } from "../../types";

export const RUN_STATUSES = ["queued", "running", "done", "failed", "cancelled", "interrupted"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const LEGAL_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  queued: ["running", "cancelled", "failed"],
  running: ["done", "failed", "cancelled", "interrupted"],
  done: [],
  failed: [],
  cancelled: [],
  interrupted: [],
};

export function isTerminal(s: RunStatus): boolean {
  return LEGAL_TRANSITIONS[s].length === 0;
}

/** Throws KernelError("BAD_TRANSITION") when `from → to` is not in the table. */
export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!LEGAL_TRANSITIONS[from].includes(to)) {
    throw new KernelError(
      "BAD_TRANSITION",
      `Illegal run transition ${from} → ${to}.`,
      `Legal targets from "${from}": ${LEGAL_TRANSITIONS[from].join(", ") || "(none — terminal state)"}.`,
    );
  }
}

/**
 * The card words (GenStatus on genImage/genVideo nodes) → run status. Five
 * rows since Phase 1 added "cancelled". "interrupted" has no card word: it is
 * derived from the migration's `Interrupted —` error text (migrations.ts).
 */
export const GEN_STATUS_TO_RUN_STATUS: Record<GenStatus, RunStatus> = {
  queued: "queued",
  generating: "running",
  ready: "done",
  failed: "failed",
  cancelled: "cancelled",
};

export const INTERRUPTED_PREFIX = "Interrupted";

export function runStatusFromCard(status: GenStatus, error?: string): RunStatus {
  if (status === "failed" && error?.startsWith(INTERRUPTED_PREFIX)) return "interrupted";
  return GEN_STATUS_TO_RUN_STATUS[status];
}
```
Note: `import type { GenStatus }` is a type-only import (allowed by the folder rule); the mapping compiles only after Task 9 adds `"cancelled"` to `GenStatus` — so **do Task 9's `types.ts` edit before running this test** (or temporarily, the test for the 5-row table fails to type-check; ordering in this plan: Task 9's Step 2 may be pulled forward to here — that is acceptable and noted in the commit).

- [ ] **Step 3: Run → PASS**

---

### Task 4: `events.ts`

**Files:**
- Create: `src/kernel/protocol/events.ts`; extend `tests/protocol.test.ts`

**Interfaces:**
- Produces: `EVENT_NAMES` (const tuple), `EventName`, `EventCtx`, `EventEnvelope<T = unknown>`, `makeEvent(name, payload, ctx?)`, `assertPayloadSerializable(payload)` (throws `KernelError("BAD_PAYLOAD")` on Blob / ArrayBuffer / ArrayBufferView / a `nodes`/`edges` array of React-Flow-shaped objects).

- [ ] **Step 1: Failing tests**

```ts
import { EVENT_NAMES, assertPayloadSerializable, makeEvent } from "../src/kernel/protocol/events";

describe("protocol/events", () => {
  it("has the initial catalog and every name is namespace.dotted", () => {
    for (const n of ["command.dispatched", "run.statusChanged", "canvas.saved", "node.statusChanged", "media.urlMinted", "plugin.activated", "docsHub.indexed", "work.pendingChanged", "terminal.entry"]) {
      expect(EVENT_NAMES).toContain(n);
    }
    for (const n of EVENT_NAMES) expect(n).toMatch(/^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/);
  });
  it("makeEvent stamps id/ts and copies ctx", () => {
    const e = makeEvent("canvas.saved", { canvasId: "c1", nodes: 3 }, { canvasId: "c1" });
    expect(e.id).toMatch(/^evt_/);
    expect(typeof e.ts).toBe("number");
    expect(e.ctx?.canvasId).toBe("c1");
    expect(e.payload).toEqual({ canvasId: "c1", nodes: 3 });
  });
  it("rejects Blobs, ArrayBuffers, typed arrays and node arrays anywhere in a payload", () => {
    expect(() => assertPayloadSerializable({ ok: true, ids: ["a"], nested: { n: 1 } })).not.toThrow();
    expect(() => assertPayloadSerializable({ blob: new Blob(["x"]) })).toThrowError(/Blob/);
    expect(() => assertPayloadSerializable({ buf: new ArrayBuffer(4) })).toThrowError(/ArrayBuffer/);
    expect(() => assertPayloadSerializable({ deep: [{ bytes: new Uint8Array(2) }] })).toThrowError(/typed array/);
    expect(() => assertPayloadSerializable({ nodes: [{ id: "n", type: "asset", position: { x: 0, y: 0 }, data: {} }] })).toThrowError(/node array/);
  });
});
```

- [ ] **Step 2: Implement**

```ts
/**
 * Events: the ONLY door out of the kernel. Every envelope is plain data.
 *
 * RULE (stamped here on purpose): payloads carry ids, keys and MediaHandles —
 * NEVER Blobs, ArrayBuffers, typed arrays, or React Flow node/edge arrays.
 * `assertPayloadSerializable` is the test helper (and dev-mode guard) for it.
 */
import { ID_PREFIXES, newId } from "./ids";
import { KernelError } from "./errors";

export const EVENT_NAMES = [
  "command.dispatched", "command.completed", "command.failed",
  "run.created", "run.statusChanged", "run.progress", "run.finished",
  "canvas.changed", "canvas.saved", "canvas.opened", "canvas.edgeCreated",
  "node.statusChanged",
  "media.urlMinted", "media.probeCached",
  "plugin.activated", "plugin.failed", "plugin.installed", "plugin.disabled",
  "docsHub.indexed",
  "work.pendingChanged",
  "terminal.entry",
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** Correlation ids — all optional, all strings. */
export interface EventCtx {
  commandId?: string;
  runId?: string;
  nodeId?: string;
  canvasId?: string;
  projectId?: string;
  pluginId?: string;
}

export interface EventEnvelope<T = unknown> {
  id: string;
  name: EventName;
  ts: number;
  ctx?: EventCtx;
  payload: T;
}

export function makeEvent<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T> {
  return { id: newId(ID_PREFIXES.event), name, ts: Date.now(), ctx, payload };
}

function looksLikeNodeArray(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((n) => typeof n === "object" && n !== null && "id" in n && "position" in n && "data" in n)
  );
}

/** Throws KernelError("BAD_PAYLOAD") if the payload carries bytes or node arrays. */
export function assertPayloadSerializable(payload: unknown, path = "payload"): void {
  if (typeof Blob !== "undefined" && payload instanceof Blob) throw bad(path, "a Blob");
  if (payload instanceof ArrayBuffer) throw bad(path, "an ArrayBuffer");
  if (ArrayBuffer.isView(payload)) throw bad(path, "a typed array");
  if (looksLikeNodeArray(payload)) throw bad(path, "a node array");
  if (Array.isArray(payload)) payload.forEach((v, i) => assertPayloadSerializable(v, `${path}[${i}]`));
  else if (typeof payload === "object" && payload !== null) {
    for (const [k, v] of Object.entries(payload)) assertPayloadSerializable(v, `${path}.${k}`);
  }
}

function bad(path: string, what: string): KernelError {
  return new KernelError("BAD_PAYLOAD", `Event payload contains ${what} at ${path}.`, "Events carry ids, keys and MediaHandles only. Put bytes in the blob store and pass the key.");
}
```

- [ ] **Step 3: Run → PASS**

---

### Task 5: `media.ts`

**Files:**
- Create: `src/kernel/protocol/media.ts`; extend `tests/protocol.test.ts`

**Interfaces:**
- Produces: `MediaHandle` (3 variants), `MediaHandleSchema` (zod), `MediaMeta`, `MediaMetaSchema`, `handleId(h): string`.

- [ ] **Step 1: Failing tests**

```ts
import { MediaHandleSchema, MediaMetaSchema, handleId } from "../src/kernel/protocol/media";

describe("protocol/media", () => {
  it("handleId is stable, prefix-tagged and never splits nested keys", () => {
    expect(handleId({ src: "blob", key: "poster:genvid:genvid_abc" })).toBe("blob:poster:genvid:genvid_abc");
    expect(handleId({ src: "file", path: "C:\\clips\\a.mp4" })).toBe("file:C:\\clips\\a.mp4");
    expect(handleId({ src: "ephemeral", url: "blob:http://localhost:5173/1" })).toBe("ephemeral:blob:http://localhost:5173/1");
    expect(handleId({ src: "blob", key: "a:b" })).not.toBe(handleId({ src: "file", path: "a:b" }));
  });
  it("schemas validate the three variants and the meta shape", () => {
    expect(MediaHandleSchema.safeParse({ src: "blob", key: "genimg:x" }).success).toBe(true);
    expect(MediaHandleSchema.safeParse({ src: "disk", path: "x" }).success).toBe(false);
    expect(MediaMetaSchema.safeParse({ kind: "video", durationSec: 8, width: 1080, height: 1920, posterKey: "poster:genvid:x" }).success).toBe(true);
    expect(MediaMetaSchema.safeParse({ kind: "audio" }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Implement**

```ts
/**
 * Media handles: how every layer outside the Media Plane refers to bytes.
 * A handle is a small JSON value — never the bytes themselves.
 * Blob keys are OPAQUE strings and they nest (`poster:genvid:<nodeId>`), so
 * nothing here ever splits a key on ":".
 */
import { z } from "zod";

export const MediaHandleSchema = z.discriminatedUnion("src", [
  z.object({
    src: z.literal("blob").describe("bytes live in the shared posters/blob store"),
    key: z.string().min(1).describe("opaque blob-store key, e.g. genvid:<nodeId>, libmedia:<itemId>, poster:genvid:<nodeId>"),
  }),
  z.object({
    src: z.literal("file").describe("a file on disk; plays via the Tauri asset protocol"),
    path: z.string().min(1).describe("absolute OS path"),
  }),
  z.object({
    src: z.literal("ephemeral").describe("browser-mode session blob URL; dies on reload"),
    url: z.string().min(1).describe("blob: URL"),
  }),
]);
export type MediaHandle = z.infer<typeof MediaHandleSchema>;

export const MediaMetaSchema = z.object({
  kind: z.enum(["video", "image"]).describe("media kind"),
  durationSec: z.number().nonnegative().optional().describe("video duration in seconds"),
  width: z.number().int().positive().optional().describe("pixel width"),
  height: z.number().int().positive().optional().describe("pixel height"),
  avgColor: z.string().optional().describe("average color, CSS rgb()/hex — used for LOD rectangles"),
  posterKey: z.string().optional().describe("blob-store key of the poster (may itself be nested, e.g. poster:genvid:<id>)"),
  contentHash: z.string().optional().describe("content fingerprint (br_… style) when known"),
});
export type MediaMeta = z.infer<typeof MediaMetaSchema>;

/** Stable map key: the variant tag plus the raw locator, untouched. */
export function handleId(h: MediaHandle): string {
  switch (h.src) {
    case "blob":
      return `blob:${h.key}`;
    case "file":
      return `file:${h.path}`;
    case "ephemeral":
      return `ephemeral:${h.url}`;
  }
}
```

- [ ] **Step 3: Run → PASS**

---

### Task 6: `commands.ts`

**Files:**
- Create: `src/kernel/protocol/commands.ts`; extend `tests/protocol.test.ts`

**Interfaces:**
- Produces: `CommandSpec<P, R>`, `CommandInvocation`, `CommandResult`, `COMMAND_SOURCES`, `CommandInvocationSchema`, `CommandResultSchema` (wire envelopes), `assertCommandName(name)` (`namespace.verbObject`).

- [ ] **Step 1: Failing tests**

```ts
import { CommandInvocationSchema, CommandResultSchema, assertCommandName } from "../src/kernel/protocol/commands";

describe("protocol/commands", () => {
  it("enforces namespace.verbObject names", () => {
    expect(() => assertCommandName("canvas.ingestFiles")).not.toThrow();
    for (const bad of ["ingestFiles", "Canvas.ingest", "canvas.Ingest", "canvas.ingest_files", "a.b.c"]) {
      expect(() => assertCommandName(bad)).toThrowError(/namespace\.verbObject/);
    }
  });
  it("invocation and result envelopes round-trip as plain JSON", () => {
    const inv = { id: "cmd_1", name: "canvas.undo", params: {}, source: "keyboard", ts: 1 };
    expect(CommandInvocationSchema.parse(JSON.parse(JSON.stringify(inv)))).toEqual(inv);
    const res = { id: "cmd_1", ok: false, error: { code: "BAD_PARAMS", message: "x", detail: "y" }, durationMs: 3 };
    expect(CommandResultSchema.parse(res)).toEqual(res);
    expect(CommandInvocationSchema.safeParse({ ...inv, source: "robot" }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Implement**

```ts
/**
 * Commands: the ONLY door into the kernel (Phase 2 builds the bus on these).
 * A CommandSpec is what a plugin or core module registers; an Invocation is
 * one call; a Result is its outcome. Failures are values, never throws.
 */
import { z } from "zod";
import { KernelError } from "./errors";

export const COMMAND_SOURCES = ["ui", "keyboard", "agent", "plugin", "system"] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];

export type UndoMode = "none" | "boundary" | "internal";
export type Availability = "always" | "canvasOpen" | "projectOpen";

export interface CommandSpec<P = unknown, R = unknown> {
  /** namespace.verbObject, e.g. "canvas.ingestFiles" */
  name: string;
  /** short human title (command palette) */
  title: string;
  /** agent-facing description — say what it does and when to use it */
  description: string;
  params: z.ZodType<P>;
  result?: z.ZodType<R>;
  /** none = never snapshots · boundary = the bus snapshots before the handler · internal = the handler snapshots itself */
  undo: UndoMode;
  availableWhen?: Availability;
  agentVisible: boolean;
}

export interface CommandInvocation {
  id: string;
  name: string;
  params: unknown;
  source: CommandSource;
  pluginId?: string;
  ts: number;
}

export interface CommandResult {
  id: string;
  ok: boolean;
  value?: unknown;
  error?: { code: string; message: string; detail?: string };
  durationMs: number;
}

const NAME_RE = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

export function assertCommandName(name: string): void {
  if (!NAME_RE.test(name)) {
    throw new KernelError("BAD_COMMAND_NAME", `"${name}" is not a valid command name.`, "Use namespace.verbObject in camelCase, e.g. canvas.ingestFiles, run.cancel.");
  }
}

export const CommandInvocationSchema = z.object({
  id: z.string().describe("cmd_… id"),
  name: z.string().regex(NAME_RE).describe("namespace.verbObject"),
  params: z.unknown().describe("validated later against the command's params schema"),
  source: z.enum(COMMAND_SOURCES).describe("who dispatched it"),
  pluginId: z.string().optional().describe("set when source is plugin"),
  ts: z.number().describe("Date.now() at dispatch"),
});

export const CommandResultSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
  value: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string(), detail: z.string().optional() }).optional(),
  durationMs: z.number().nonnegative(),
});
```

- [ ] **Step 3: Run → PASS**

---

### Task 7: `manifests.ts` — zod schemas whose errors name the field and the fix

**Files:**
- Create: `src/kernel/protocol/manifests.ts`; extend `tests/protocol.test.ts`

**Interfaces:**
- Produces: `DataTypeManifestSchema`, `PortSpecSchema`, `NodeTypeManifestSchema`, `SettingSpecSchema`, `DocsManifestSchema`, `PluginManifestSchema` (+ inferred types `DataTypeManifest`, `PortSpec`, `NodeTypeManifest`, `SettingSpec`, `DocsManifest`, `PluginManifest`); `parsePluginManifest(input): { ok: true; value: PluginManifest } | { ok: false; error: KernelError }`.

- [ ] **Step 1: Failing tests**

```ts
import { PluginManifestSchema, NodeTypeManifestSchema, parsePluginManifest } from "../src/kernel/protocol/manifests";

const GOOD = {
  id: "weather-gen", name: "WeatherGen", version: "0.1.0", apiVersion: 1, trust: "core",
  contributes: {
    docs: { entry: "docs/index.md", title: "WeatherGen" },
    settings: [{ key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true }],
    nodeTypes: [{
      id: "weatherGen", name: "Weather", category: "generators",
      ports: [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Image" }],
      defaults: { city: "Lahore" },
      agent: { description: "Generates a weather card image for a city." },
      ui: { component: "WeatherGenNode", minimapColor: "#a78bfa" },
    }],
  },
};

describe("protocol/manifests", () => {
  it("accepts a well-formed plugin manifest", () => {
    expect(PluginManifestSchema.safeParse(GOOD).success).toBe(true);
    expect(parsePluginManifest(GOOD).ok).toBe(true);
  });
  it("names the field and the fix on failure", () => {
    const r = parsePluginManifest({ ...GOOD, id: "Weather Gen", apiVersion: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("BAD_MANIFEST");
      expect(r.error.detail).toMatch(/id:/);
      expect(r.error.detail).toMatch(/kebab-case/);
      expect(r.error.detail).toMatch(/apiVersion:/);
    }
  });
  it("port capacity is 1 or many; settings type is closed; minimapColor may be data-driven", () => {
    expect(NodeTypeManifestSchema.safeParse({ ...GOOD.contributes.nodeTypes[0], ports: [{ id: "in", dataType: "image", direction: "in", capacity: 2, label: "x" }] }).success).toBe(false);
    expect(NodeTypeManifestSchema.safeParse({ ...GOOD.contributes.nodeTypes[0], ui: { component: "X", minimapColor: { fromData: "avgColor", fallback: "#4a4a55" } } }).success).toBe(true);
    expect(PluginManifestSchema.safeParse({ ...GOOD, contributes: { settings: [{ key: "k", type: "color", label: "l", description: "d" }] } }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Implement**

```ts
/**
 * Manifests — what a plugin (core or installed) declares. Pure data, zod-
 * validated; every field is described because agents and the Docs Hub read
 * these strings. Validation errors name the field AND the fix.
 */
import { z } from "zod";
import { KernelError } from "./errors";

const KEBAB = /^[a-z][a-z0-9-]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;

export const DataTypeManifestSchema = z.object({
  id: z.string().regex(CAMEL, "camelCase id, e.g. image").describe("data type id, camelCase"),
  name: z.string().describe("human name"),
  color: z.string().optional().describe("CSS color for docs/minimap (handles keep their own CSS)"),
  description: z.string().optional().describe("what flows through ports of this type"),
});
export type DataTypeManifest = z.infer<typeof DataTypeManifestSchema>;

export const PortSpecSchema = z.object({
  id: z.string().regex(CAMEL).describe("handle id, e.g. ref, frameFirst, out, note"),
  dataType: z.string().describe("a data type id"),
  direction: z.enum(["in", "out"]).describe("target (in) or source (out) handle"),
  capacity: z.union([z.literal(1), z.literal("many")]).describe("how many edges may attach"),
  label: z.string().describe("label shown on the wire / in docs"),
  system: z.boolean().optional().describe("true for kernel-owned ports users cannot connect (e.g. generator → result)"),
});
export type PortSpec = z.infer<typeof PortSpecSchema>;

export const NodeTypeManifestSchema = z.object({
  id: z.string().regex(CAMEL).describe("node type id used in CanvasDoc.nodes[].type"),
  name: z.string().describe("human name"),
  category: z.string().describe("palette group, e.g. generators, media, notes"),
  ports: z.array(PortSpecSchema).describe("all handles"),
  defaults: z.record(z.string(), z.unknown()).describe("initial node data"),
  agent: z.object({
    description: z.string().describe("what this node does, for agents"),
    paramsHint: z.string().optional().describe("how to fill node data, for agents"),
  }),
  ui: z.object({
    component: z.string().describe("name of the React component that renders it (resolved by the host, not the kernel)"),
    minimapColor: z
      .union([z.string(), z.object({ fromData: z.literal("avgColor"), fallback: z.string() })])
      .optional()
      .describe("static CSS color, or read node data.avgColor with a fallback"),
  }),
});
export type NodeTypeManifest = z.infer<typeof NodeTypeManifestSchema>;

export const SettingSpecSchema = z.object({
  key: z.string().regex(CAMEL).describe("setting key; stored as <pluginId>.<key>"),
  type: z.enum(["string", "number", "boolean", "enum", "secret"]).describe("secret = OS keychain, never logged"),
  label: z.string().describe("form label"),
  description: z.string().describe("help text; say what happens when unset"),
  required: z.boolean().optional().describe("executors throw CONFIG_MISSING when a required setting is unset"),
  default: z.unknown().optional().describe("initial value (never for secrets)"),
  options: z.array(z.string()).optional().describe("choices for type enum"),
});
export type SettingSpec = z.infer<typeof SettingSpecSchema>;

export const DocsManifestSchema = z.object({
  entry: z.literal("docs/index.md").describe("docs entry file, Agent-Skills frontmatter"),
  title: z.string().describe("Docs Hub sidebar title"),
});
export type DocsManifest = z.infer<typeof DocsManifestSchema>;

export const PluginManifestSchema = z.object({
  id: z.string().regex(KEBAB, "kebab-case id, e.g. weather-gen").describe("plugin id, kebab-case"),
  name: z.string().describe("human name"),
  version: z.string().regex(/^\d+\.\d+\.\d+/, "semver, e.g. 0.1.0").describe("semver"),
  apiVersion: z.literal(1).describe("kernel API version this plugin was built for"),
  trust: z.enum(["core", "trusted"]).describe("core = ships with the app; trusted = installed after consent"),
  contributes: z.object({
    commands: z.array(z.string().regex(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/)).optional().describe("command names it registers"),
    tabs: z.array(z.object({ id: z.string().regex(KEBAB), title: z.string(), order: z.number().optional(), scope: z.enum(["global", "project"]).optional() })).optional(),
    nodeTypes: z.array(NodeTypeManifestSchema).optional(),
    dataTypes: z.array(DataTypeManifestSchema).optional(),
    themes: z.array(z.object({ id: z.string().regex(KEBAB), name: z.string() })).optional(),
    settings: z.array(SettingSpecSchema).optional(),
    docs: DocsManifestSchema.optional(),
    settingsSections: z.array(z.string()).optional().describe("Settings sections it renders"),
  }),
});
export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export function parsePluginManifest(input: unknown): { ok: true; value: PluginManifest } | { ok: false; error: KernelError } {
  const r = PluginManifestSchema.safeParse(input);
  if (r.success) return { ok: true, value: r.data };
  const lines = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
  return {
    ok: false,
    error: new KernelError("BAD_MANIFEST", "The plugin manifest is invalid.", `Fix these fields:\n${lines.join("\n")}`),
  };
}
```
(zod 4 puts a custom message in `issues[].message`; the regex messages above are what the test greps for.)

- [ ] **Step 3: Run → PASS**

---

### Task 8: Barrel + the import-rule test goes green; first protocol commit

**Files:**
- Create: `src/kernel/protocol/index.ts`

- [ ] **Step 1: Barrel**

```ts
export * from "./ids";
export * from "./errors";
export * from "./status";
export * from "./events";
export * from "./media";
export * from "./commands";
export * from "./manifests";
```

- [ ] **Step 2: Gate**

Run: `npm run check` → PASS (`tests/kernelImports.test.ts` 2/2, `tests/protocol.test.ts` all green; total files 16).

- [ ] **Step 3: Commit**

```bash
git add src/kernel tests/kernelImports.test.ts tests/protocol.test.ts
git commit -m "phase-1: kernel protocol package (ids, errors, status, events, media, commands, manifests) + folder-rule test"
```
(If Task 3 needed the `types.ts` edit early, include `src/types.ts` here and say so in the message; Task 9's migration tests still come next.)

---

### Task 9: `"cancelled"` card status + `SCHEMA_VERSION` 3 + migration tests + `canvasBuilder` through the funnel (P1.7a)

**Files:**
- Modify: `src/types.ts:8` (`SCHEMA_VERSION = 3`), `src/types.ts:46` (`GenStatus`), `src/storage/migrations.ts` header comment (mention v3), `src/docs/canvasBuilder.ts:248-249`
- Create: `tests/migrations.test.ts`

- [ ] **Step 1: Failing tests** (`tests/migrations.test.ts`)

```ts
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc, type GenImageData } from "../src/types";

const base = (schemaVersion: number, nodes: unknown[] = []): CanvasDoc =>
  ({ schemaVersion, id: "c", name: "c", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 }) as unknown as CanvasDoc;

describe("migrations: schema stamping (v3)", () => {
  it("SCHEMA_VERSION is 3", () => expect(SCHEMA_VERSION).toBe(3));

  it("a v2 doc with a cancelled card loads stamped 3 with the card untouched", () => {
    const out = migrateDoc(base(2, [
      { id: "a", type: "genImage", position: { x: 0, y: 0 }, data: { status: "cancelled", genId: "g", batchId: "b", seq: 1 } },
      { id: "b", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", seq: 2 } },
    ]));
    expect(out.schemaVersion).toBe(3);
    const d = (id: string) => out.nodes.find((n) => n.id === id)!.data as GenImageData;
    expect(d("a").status).toBe("cancelled");
    expect(d("a").error).toBeUndefined();
    expect(d("b").status).toBe("ready");
  });

  it("v1 and v99 docs load without throwing and come out stamped with the current version", () => {
    expect(migrateDoc(base(1)).schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrateDoc(base(99)).schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("still turns interrupted in-flight cards into failed (unchanged rule)", () => {
    const out = migrateDoc(base(3, [{ id: "a", type: "genVideo", position: { x: 0, y: 0 }, data: { status: "generating", genId: "g", batchId: "b" } }]));
    const d = out.nodes[0].data as GenImageData;
    expect(d.status).toBe("failed");
    expect(d.error).toMatch(/^Interrupted/);
  });
});
```

- [ ] **Step 2: Run → FAIL** (`SCHEMA_VERSION is 3`), then edit

`src/types.ts:8` → `export const SCHEMA_VERSION = 3;`
`src/types.ts:46` → `export type GenStatus = "queued" | "generating" | "ready" | "failed" | "cancelled";` and extend the doc comment: `/** Real job lifecycle of a generated result card. "cancelled" (Phase 1) = the user stopped it; never produced by the engine until Phase 4. */`
`src/storage/migrations.ts` header: add the sentence "SCHEMA_VERSION history: 1 = first shape · 2 = interrupted-card rule + seq fill · 3 = GenStatus gained \"cancelled\" (Phase 1; stamp-only, no data rewrite)."
`src/docs/canvasBuilder.ts:248-249`:
```ts
  const target: CanvasDoc = meta
    ? migrateDoc((await storage.loadCanvas(meta.id))!)
```
with `import { migrateDoc } from "../storage/migrations";` added to the imports (this makes "Build canvases" re-save with the current stamp and run the same normalizations `openCanvas` runs).

- [ ] **Step 3: Gate + commit**

Run: `npm run check` → PASS (the existing `flowEngine.test.ts` migration test asserts `SCHEMA_VERSION` symbolically, so it stays green).
```bash
git add src/types.ts src/storage/migrations.ts src/docs/canvasBuilder.ts tests/migrations.test.ts
git commit -m "phase-1: GenStatus gains cancelled; SCHEMA_VERSION 3 (stamp-only) with the first schema tests; canvasBuilder loads through migrateDoc (I7)"
```

---

### Task 10: `genStatusPresentation` + explicit `cancelled` branch on both cards (P1.7b)

**Files:**
- Create: `src/canvas/nodes/genStatus.ts`; extend `tests/protocol.test.ts` (or a new `tests/genStatus.test.ts`)
- Modify: `src/canvas/nodes/GenImageNode.tsx:44-62`, `src/canvas/nodes/GenVideoNode.tsx:50-72`, `src/styles.css` (after the `.genfail` rules ≈ line 1960-1970)

**Interfaces:**
- Produces: `genStatusPresentation(status: GenStatus, error?: string): { kind: "queued" | "generating" | "failed" | "cancelled" | "ready"; label: string; className: string; isError: boolean; spin: boolean }`.

- [ ] **Step 1: Failing test** (`tests/genStatus.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { genStatusPresentation } from "../src/canvas/nodes/genStatus";

describe("genStatusPresentation", () => {
  it("cancelled is a calm, non-error state with its own class", () => {
    const p = genStatusPresentation("cancelled");
    expect(p.kind).toBe("cancelled");
    expect(p.isError).toBe(false);
    expect(p.label).toBe("Cancelled");
    expect(p.className).toContain("gencancel");
    expect(p.spin).toBe(false);
  });
  it("keeps the four existing states' labels and classes", () => {
    expect(genStatusPresentation("queued")).toMatchObject({ kind: "queued", label: "Queued", className: "asset-card genimg generating queued", spin: false });
    expect(genStatusPresentation("generating")).toMatchObject({ kind: "generating", label: "Generating…", spin: true });
    expect(genStatusPresentation("failed", "NETWORK: x")).toMatchObject({ kind: "failed", label: "Failed", isError: true, className: "asset-card genimg genfail" });
    expect(genStatusPresentation("ready")).toMatchObject({ kind: "ready", className: "asset-card genimg" });
  });
});
```

- [ ] **Step 2: Implement `src/canvas/nodes/genStatus.ts`**

```ts
/**
 * One place that turns a result card's status into what to draw. Pure (no
 * React) so it is testable in Node; both GenImageNode and GenVideoNode call it.
 */
import type { GenStatus } from "../../types";

export interface GenStatusPresentation {
  kind: "queued" | "generating" | "failed" | "cancelled" | "ready";
  label: string;
  className: string;
  isError: boolean;
  spin: boolean;
}

export function genStatusPresentation(status: GenStatus, _error?: string): GenStatusPresentation {
  switch (status) {
    case "queued":
      return { kind: "queued", label: "Queued", className: "asset-card genimg generating queued", isError: false, spin: false };
    case "generating":
      return { kind: "generating", label: "Generating…", className: "asset-card genimg generating", isError: false, spin: true };
    case "failed":
      return { kind: "failed", label: "Failed", className: "asset-card genimg genfail", isError: true, spin: false };
    case "cancelled":
      return { kind: "cancelled", label: "Cancelled", className: "asset-card genimg generating queued gencancel", isError: false, spin: false };
    case "ready":
    default:
      return { kind: "ready", label: "", className: "asset-card genimg", isError: false, spin: false };
  }
}
```

- [ ] **Step 3: Use it in both cards — keep the JSX per state, add the cancelled branch BEFORE the ready branch**

In `GenImageNode.tsx` replace the ternary chain (lines 44–62 today) with:
```tsx
      {(() => {
        const p = genStatusPresentation(d.status, d.error);
        if (p.kind === "queued" || p.kind === "generating" || p.kind === "cancelled") {
          return (
            <div className={p.className} title={d.prompt}>
              {p.kind === "queued" ? <Clock3 size={18} /> : p.kind === "generating" ? <Loader2 size={18} className="spin" /> : <Ban size={18} />}
              <div>{p.label}</div>
              <div className="small-name">{modelById(d.model).name}</div>
            </div>
          );
        }
        if (p.kind === "failed") {
          return (
            <div className={p.className} title={d.error ?? "Generation failed"}>
              <AlertTriangle size={18} />
              <div>{p.label}</div>
              <div className="small-name fail-reason">{d.error ?? "unknown error"}</div>
            </div>
          );
        }
        return null;
      })() ?? (
        <div className="asset-card genimg" title={d.prompt || d.name}>
          …existing ready-branch JSX unchanged…
        </div>
      )}
```
Add `Ban` to the lucide import. Do the same in `GenVideoNode.tsx` (its `small-name` shows `videoModelById(d.videoModel).name · {d.durationSec}s`).

- [ ] **Step 4: CSS — after the `.genfail .fail-reason` rule**

```css
/* cancelled: calm gray like queued, with a slash icon; NOT an error */
.asset-card.genimg.gencancel { color: var(--text-faint, #7d877f); background: #14141a; }
.asset-card.genimg.gencancel::after { animation: none; opacity: 0; }
```

- [ ] **Step 5: Gate, manual check, commit**

Run: `npm run check` → PASS.
Manual (Chrome): in the browser console, `canvasStore` is not global — instead temporarily set a result card to cancelled through the terminal-visible path: open DevTools → Application → IndexedDB → `broll-canvas/canvases` → edit one `genImage` node's `data.status` to `"cancelled"` → reload → the card shows the gray "Cancelled" state with no red. (Or write a 5-line vitest that renders nothing — the presentation test above is the automated proof.)
```bash
git add src/canvas/nodes/genStatus.ts src/canvas/nodes/GenImageNode.tsx src/canvas/nodes/GenVideoNode.tsx src/styles.css tests/genStatus.test.ts
git commit -m "phase-1: pure genStatusPresentation + explicit cancelled branch on both result cards (gray, non-error)"
```

---

### Task 11: Kernel handbook skeleton (P1.8)

**Files:**
- Create: `docs/handbook/index.md`, `commands.md`, `events.md`, `runs-and-processes.md`, `media-plane.md`, `plugins.md`, `errors.md`

- [ ] **Step 1: Write the seven files** — each starts with docs-as-skills frontmatter. `index.md`:

```markdown
---
name: bcv-handbook
description: The B-Roll Canvas kernel handbook for plugin authors and agents — commands, events, runs, media handles, manifests, errors; use when building on or talking to the kernel.
---

# Kernel handbook

The kernel is small on purpose. Everything a plugin or an agent can do goes through **commands** (the only door in) and comes back as **events** (the only door out); every unit of work is a **run** with a guaranteed status; every piece of media travels as a **handle**, never as bytes.

| Page | What it covers | Status |
| --- | --- | --- |
| [commands.md](commands.md) | `CommandSpec`, invocation/result envelopes, naming | Phase 1 shapes; the bus lands in Phase 2 |
| [events.md](events.md) | the event catalog, `EventCtx`, the no-bytes rule | Phase 1 shapes; the hub lands in Phase 3 |
| [runs-and-processes.md](runs-and-processes.md) | `RunStatus` state machine, the card-word mapping | Phase 1 shapes; RunRecords land in Phase 4 |
| [media-plane.md](media-plane.md) | `MediaHandle`, `MediaMeta`, `handleId` | stub until Phase 5 |
| [plugins.md](plugins.md) | manifests, contribution points, the citizenship contract | stub until Phase 7 |
| [errors.md](errors.md) | `KernelError` house style, the CONFIG_MISSING story | Phase 1 |

Source of truth for every shape: `src/kernel/protocol/` (zod schemas with `.describe()` on every field).
```
`commands.md` — the `CommandSpec` fields explained one per line (name rule, undo modes with the I5 meaning, `availableWhen`, `agentVisible`), the invocation/result envelopes as JSON examples, and "Command failures are values: `{ ok: false, error }`".
`events.md` — the catalog as a table (name → when it fires → payload ids), `EventCtx`, and the rule paragraph: "payloads carry ids, keys and handles — never Blobs, ArrayBuffers or node arrays (`assertPayloadSerializable` enforces it in tests)".
`runs-and-processes.md` — the ASCII state diagram from `status.ts`, the 5-row card table, "the kernel guarantees the lifecycle; plugins enrich with progress", and the note that `interrupted` is derived from the `Interrupted —` error text.
`media-plane.md` — the three handle variants with one example each, `handleId` format, "keys are opaque and nest", `MediaMeta` fields; "(stub — the service, the probe cache and the seven golden rules land in Phase 5)".
`plugins.md` — the manifest shapes summarized from `manifests.ts` with one full JSON example, "(stub — the host and the citizenship contract land in Phase 7)".
`errors.md` — `KernelError { code, message, detail }`, the house style (short message, detail says what to do next), `toKernelError` duck-typing, and the canonical story: "a node needs an API key the user never set → `CONFIG_MISSING` … (setting: weathergen.apiKey)".

- [ ] **Step 2: Commit**

```bash
git add docs/handbook && git commit -m "phase-1: kernel handbook skeleton (docs-as-skills format; Docs Hub kernel section)"
```

---

### Task 12: Docs currency, gate, close-out

**Files:**
- Modify: `docs/architecture/04-the-core-state-controller-and-storage.md` (§5.3 `GenStatus` five words + `SCHEMA_VERSION` 3; §5.8 migrations — v3 stamp-only), `docs/architecture/09-*.md` (§5.12 "GenStatus and JobPhase are two names for the same four words" → five vs four, cancelled; §4.6 unchanged), `docs/architecture/05-*.md` (cards' status branches — new `genStatus.ts` helper), `docs/architecture/12-*.md` (canvasBuilder now migrates), `docs/architecture/17-kernel-and-plugins.md` (Phase 1 migration log + decisions + a "Vocabulary" section listing the protocol types), `.claude/skills/bcv-kernel/SKILL.md` (mention `src/kernel/protocol` and the import test), `CHANGELOG.md`

- [ ] **Step 1: Chapter 17 — Phase 1 section**

Migration log bullets: zod added; `src/kernel/protocol/` (7 files) + barrel; `tests/kernelImports.test.ts`, `tests/protocol.test.ts`, `tests/migrations.test.ts`, `tests/genStatus.test.ts`; `GenStatus` + cancelled; `SCHEMA_VERSION` 2 → 3 (stamp-only; a v3 doc opened by an older build is stamped back to 2 — single-user desktop, acceptable); `canvasBuilder.upsertCanvas` through `migrateDoc`; `genStatus.ts` + `.gencancel`; handbook skeleton. Decision rows: transition table shape; `handleId` = `<src>:<locator>`; payload-serializability heuristic (Blob/ArrayBuffer/typed array/node-shaped arrays); `cancelled` reuses the queued gray + `.gencancel`; `rearrange`'s `isKeep` treats only `generating` as in-flight so cancelled cards pile like failed ones (kept on purpose). New "## Vocabulary (Phase 1)" section: one line per exported type/function with its file.

- [ ] **Step 2: Chapter updates** (04 §5.3/§5.8, 05 cards, 09 §5.12, 12 canvasBuilder) — edit the sentences that state "four words" / "SCHEMA_VERSION = 2" / the ternary chain; add a line link to `genStatus.ts`. Run the link checker.

- [ ] **Step 3: Gate**

```bash
bash scripts/verify.sh          # PASS: gate green
node scripts/checklinks.mjs docs/architecture 2>/dev/null || node "<scratchpad>/checklinks.mjs" docs/architecture   # 0 broken
git add -A docs .claude CHANGELOG.md
git commit -m "phase-1: docs currency (guide 04/05/09/12, chapter 17 vocabulary + logs, handbook, skill) — phase complete"
git log --oneline | grep -c "phase-1:"
```
Expected: ~8 `phase-1:` commits; 17 test files; gate green. Do **not** start Phase 2 in this session.

---

## Self-review

- **Spec coverage:** P1.1 → Tasks 0, 1, 2 (zod, ids/errors, tests location decision, import-rule test) · P1.2 → Task 6 · P1.3 → Task 4 · P1.4 → Task 3 · P1.5 → Task 5 · P1.6 → Task 7 · P1.7 → Tasks 9, 10 · P1.8 → Task 11 · Gate → Tasks 8, 12 (protocol tests, transitions, v2→v3 + v1/v99, `genStatusPresentation("cancelled")`, import grep, handbook, chapter 17 vocabulary).
- **Ordering note:** Task 3's mapping table needs `"cancelled"` in `GenStatus` (Task 9 Step 2) to type-check — the plan says to pull that one-line edit forward and mention it in Task 8's commit; the migration tests still land in Task 9.
- **Placeholders:** none — every file has its code; handbook pages have their required content listed.
- **Type consistency:** `KernelError(code, message, detail?)` everywhere; `RunStatus`/`GenStatus` names match `status.ts`; `handleId` format `<src>:<locator>` used in tests and docs; `genStatusPresentation(status, error?)` signature used by both cards and the test.
