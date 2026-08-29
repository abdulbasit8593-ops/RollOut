# Phase 3 — Event bus + structured terminal — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One kernel event hub through which every change in the app is announced as plain data (`emit` / `on` / `emitThrottled`), the command bus and the canvas/controller/queue become real sources, the seven hand-placed `bumpQueue` calls become `work.pendingChanged` events, and the Terminal becomes a structured, correlated, clickable log with a "Copy for AI" button.

**Architecture:** `src/kernel/events/hub.ts` is DOM-free and store-free (like the bus): listeners are called in a microtask so they always see the store already updated (`onEdgeCreated` reasoning), except `work.pendingChanged`, which is synchronous because `bumpQueue` is synchronous today and tests read the counter right after an `await`. Sources are wired at module evaluation in modules the tests already import (`appStore.ts`, `canvasStore.ts`, `terminalStore.ts`) — there is no kernel bootstrap in vitest. Correlation ids travel `dispatch → handler → generateImages/Videos(opts.ctx) → GenerateRequest.ctx → JobOptions.ctx → term.withCtx(ctx)` as three additive, optional fields.

**Tech Stack:** TypeScript 5.9 strict, zod 4.5, vitest 4 (Node; fake timers verified: `queueMicrotask` stays real, `setTimeout`/`Date.now`/`performance.now` are faked — spike 2026-08-29), React 19, zustand 5. No new dependencies.

**Spec:** [docs/BCV_PLATFORM_PROMPT.md](../../BCV_PLATFORM_PROMPT.md) — "Phase 3 — Event bus + structured terminal" (P3.1–P3.4 + Gate, v2.1), §1 I5/I9/I12, C2/C5/C9/C17/C22/C27/C29. Pre-flight: [docs/BCV_PREFLIGHT.md](../../BCV_PREFLIGHT.md) §B3 (all nine corrections are folded in below).

## Global Constraints

- **Kernel folder rule (§4):** `src/kernel/events/` imports only `zod`, `../protocol/*`, `../../utils/ids`; `tests/kernelImports.test.ts` enforces it.
- **Payload rule (Phase 1):** ids, keys, handles — never bytes, Dates, Maps, class instances, React Flow node/edge objects. The hub calls `assertPayloadSerializable` in DEV (vitest sets `DEV`), so a bad payload fails a test, not a user.
- **Delivery:** `emit` = `queueMicrotask`; `emitSync` = same tick (only `work.pendingChanged` uses it); `emitThrottled(key, …, ms)` = trailing edge, keep-last, one timer per key. A throwing listener is contained (`console.warn`) and never stops the others (C29).
- **`canvas.changed` means "rev moved", not "content changed"** — it fires on selection, rename, viewport moves, `refreshEdges` and hydration too (documented in the handbook and chapter 17; Phase 5 must not treat it as a content signal). It is throttled to ~10/s per canvas and gated on `s.id` (the `createCanvasStore()` factory never emits).
- **The terminal never subscribes to `"*"`** — a wildcard bridge would evict real errors from the 600-entry cap (C17). It subscribes to `command.failed` only; `command.completed` narration is dropped (the Actions chip is the audit view), and so is the Phase 2 stub's `canvas.changed` / `canvas.opened` debug narration (at ~10 events/s during a drag it would flood the ring exactly like `"*"`).
- **Selection asymmetry (document, do not fix):** `selectAll` / `clearSelection` / `snapshot` do not bump `rev` (no `canvas.changed`), while a click-selection routed through React Flow's `onNodesChange` does — C6 known inconsistency.
- **Line drift since the pre-flight:** the controller's two `bumpQueue` sites are `:315` (enqueueProbe finally) and `:330` (ingestFiles), not `:296/:311`; `IngestQueue(2)` is `:271`, `enqueueProbe` `:281`; the genFeature sites (`:174, :246, :316, :530, :566`) and the IDB put (`controller.ts:49`) are exact. Edit by content, never by number.
- **`flowEngine.test.ts` stays untouched-green:** exactly one `error` entry per failed job — `jobQueue` keeps its direct `term.error`; `run.statusChanged` is NOT wired in this phase (deferred to P4.4 per pre-flight B3).
- **Persisted shape unchanged** (`SCHEMA_VERSION` stays 4). No money-path edits. `bumpQueue` is deleted only when every caller is gone; `queuePending` never goes below 0 (C27).
- **Commit format** `phase-3: <what> (<why>)`; every commit through the husky `npm run check` hook; gate = `bash scripts/verify.sh` → `PASS: gate green`.
- **Chapter 17** gets a Phase 3 migration-log section, an **event catalog** table (name · source file:line · delivery · payload · ctx), a Vocabulary (Phase 3) table and a decision row per autonomous choice below; guide chapters 04/07/09/14/16 and `docs/handbook/events.md` are updated in the last task (I14).

## Decisions needing your go (veto any)

| # | Decision | Why |
| --- | --- | --- |
| E1 | `command.completed` is no longer mirrored into the Terminal (Phase 2's stub did, for mutations); the Terminal subscribes to `command.failed` only, as the spec says. The Actions chip remains the per-command audit. | Fewer evictions from the 600-entry cap; the spec names `command.failed` alone. |
| E2 | The controller's ingest telemetry becomes events: `ingest.dropped {count}` and `ingest.probed {nodeId, ok, ms, error?}` (added to `EVENT_NAMES`); `canvas.switch` stays console-only (`canvas.opened` carries the same fact; the ms is a dev timing). | Phase 5's ingest instrumentation (spec :850) wants a stream, not `console.info`. |
| E3 | `node.statusChanged {nodeId, status, genId?, batchId?}` is emitted from `genFeature` at the four status writes (queued at insert, generating, ready, failed) and from `hydrateAsset` transitions (`processing → ready/error`). No consumer yet; agents and Phase 4 get the signal for free. | It is in the Phase 1 catalog; emitting it costs one line per site. |
| E4 | The Terminal's clickable entries only need `ctx.nodeId`; clicking dispatches nothing — it sets `pendingFocus {key:"id", value}` and `view.set canvas` through the bus (`ui` source), so the camera move is itself logged. | Reuses the existing focus mechanism (P9.1 reuses it too). |
| E5 | `"Copy for AI"` copies JSON `{ entry, lastActions: last 5 action-log entries (summaries), engine: engineBanner(), appVersion: __APP_VERSION__, when: ISO }` and lives on **error and warn** entries (warn = caller mistakes such as `BAD_PARAMS`). | The spec says error entries; warn lines are the ones agents produce most. |
| E6 | The two delivery paths for one connection keep this order: `onEdgeCreated` listeners (microtask queued first, inside `onConnect`) run before hub subscribers of `canvas.edgeCreated` (microtask queued second). Documented; a test pins it. | genFeature's slot eviction must run before any new consumer reads the edge list. |
| E7 | `work.pendingChanged` carries `{ delta, reason: "ingest" \| "gen" }` and the adapter clamps at 0 (C27); the adapter lives in `appStore.ts` at module evaluation. | Every test that touches generation imports `appStore` through `genFeature`; a bootstrap-registered adapter would be absent in vitest (pre-flight B3). |
| E8 | `TermEntry.ctx` / `ts` and `term.withCtx(ctx)` are additive; `push` gains an optional fifth `ctx` argument. Every queue narration line carries `{ commandId?, nodeId, canvasId? }`. | Back-compatible with the 9 legacy `log()` call sites. |
| E9 | One `canvas.changed` payload shape: `{ canvasId, rev?, reason }` — `reason: "store"` (from the throttled store emitter, `rev` present) or `"safe-delete"` / `"docs-build"` (the two Phase 2 handler emits, which edit canvases in storage; `rev` absent, extra counts allowed). `workspace.deleteCanvas` stops emitting `canvas.opened` itself (`openCanvas` now does; the handler emit would double it). | Harvest finding: Phase 2 already emits both names from handlers with ad-hoc payloads. |
| E10 | `emitThrottled` is trailing-edge only (first delivery ≤ `ms` after the first burst event; last value wins). The store emitter also ignores `loadDoc` (`rev` N → 0) by requiring `s.id === prev.id && s.rev > prev.rev`, so opening a canvas never fires a spurious `{rev: 0}`. | Simpler than leading+trailing; the gate only needs ≤ ~10/s. Harvest finding: the autosave subscriber pattern fires on every open. |

## File map

| Action | Path | Responsibility |
| --- | --- | --- |
| create | `src/kernel/events/hub.ts`, `src/kernel/events/index.ts` | `createEventHub`, singleton `eventHub`, `emit`/`emitSync`/`emitThrottled`/`on`, pattern matching, DEV payload guard, listener containment |
| modify | `src/kernel/protocol/events.ts` | `EVENT_NAMES` += `ingest.dropped`, `ingest.probed` (catalog); no other change |
| create | `tests/eventBus.test.ts` | the hub |
| modify | `src/commands/hooks.ts` | `emit` → `eventHub.emit`; `log` passes ctx; drop the terminal stub |
| modify | `src/kernel/commands/bus.ts` | `BusHooks.log(level, tag, text, detail?, ctx?)`; `cctx.log` passes `evCtx` (additive) |
| modify | `src/state/appStore.ts` | `pendingFocus.key` widened to `"id" \| "lineId" \| "markId"`; the `work.pendingChanged` adapter at module evaluation; `bumpQueue` removed from the store |
| create | `src/kernel/events/work.ts` | `workPending(delta, reason, ctx?)` = `emitSync("work.pendingChanged", …)` |
| modify | `src/gen/genFeature.ts` (:174, :246, :316, :530, :566 + status writes), `src/state/controller.ts` (:296, :311 + saveNow/openCanvas/ingest telemetry), `src/gen/engine.ts` (`ctx?` on both requests), `src/gen/jobQueue.ts` (`JobOptions.ctx?`, `term.withCtx`) | sources + correlation |
| modify | `src/state/canvasStore.ts` | singleton subscription → `canvas.changed` (throttled, gated on id); `onConnect` → `canvas.edgeCreated` |
| modify | `src/terminal/terminalStore.ts`, `src/terminal/TerminalPanel.tsx`, `src/styles.css` | `ctx`/`ts`, `withCtx`, `formatEntry` suffix, `command.failed` subscription, `terminal.entry` emit, clickable node entries, "Copy for AI" |
| modify | `src/canvas/FlowCanvas.tsx` (pendingFocus effect) | match by `id` when `key === "id"` |
| modify | `vite.config.ts`, create `src/globals.d.ts` | `define: { __APP_VERSION__ }` from package.json |
| modify | `src/commands/defs/gen.ts` | `gen.run` passes `ctx` into `generateImages/Videos` |
| create | `tests/workPending.test.ts`, `tests/canvasEvents.test.ts`, `tests/terminalEvents.test.ts`, `tests/correlation.test.ts` | proofs |
| modify | docs: chapters 04/07/09/14/16/17, `docs/handbook/events.md` (+ `index.md`, `commands.md` one line), `.claude/skills/bcv-kernel/SKILL.md`, `CHANGELOG.md`, `docs/handbook/command-catalog.md` (unchanged names; regenerate only if a description changes) | I14 |

---

### Task 1: The hub (kernel)

**Files:** create `src/kernel/events/hub.ts`, `src/kernel/events/index.ts`; test `tests/eventBus.test.ts`; modify `src/kernel/protocol/events.ts` (two catalog names).

**Interfaces (produced):**
```ts
export type Listener = (e: EventEnvelope) => void;
export interface EventHub {
  emit<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T>;        // microtask delivery
  emitSync<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T>;    // same tick (work.pendingChanged only)
  emitThrottled<T>(key: string, name: EventName, payload: T, ctx?: EventCtx, ms?: number): void; // trailing, keep-last, default 100 ms
  on(pattern: EventPattern, cb: Listener): () => void;
  listenerCount(pattern?: EventPattern): number;
  flushThrottled(): void;                                                          // tests / shutdown: deliver pending keys now
}
export function matchesPattern(pattern: EventPattern, name: string): boolean;
export function createEventHub(opts?: { guardPayloads?: boolean }): EventHub;    // guard default = import.meta.env.DEV
export const eventHub: EventHub;  export const emit, emitSync, emitThrottled, on;  // bound to the singleton
```

- [ ] **Step 1: Write the failing tests** (`tests/eventBus.test.ts`)

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEventHub, matchesPattern } from "../src/kernel/events/hub";
import { EVENT_NAMES, isKnownEventName } from "../src/kernel/protocol/events";

describe("event hub — subscribe and deliver", () => {
  it("delivers in a microtask: the emitter's synchronous code finishes first, then listeners, in emit order", async () => {
    const hub = createEventHub();
    const seq: string[] = [];
    hub.on("canvas.saved", (e) => seq.push(`saved:${(e.payload as { canvasId: string }).canvasId}`));
    hub.emit("canvas.saved", { canvasId: "a" });
    hub.emit("canvas.saved", { canvasId: "b" });
    seq.push("sync");
    await Promise.resolve();
    expect(seq).toEqual(["sync", "saved:a", "saved:b"]);
  });

  it("patterns: exact, namespace.*, and *; unsubscribe works; counts are right", async () => {
    const hub = createEventHub();
    const got: string[] = [];
    const offExact = hub.on("canvas.saved", (e) => got.push(`exact:${e.name}`));
    hub.on("canvas.*", (e) => got.push(`ns:${e.name}`));
    hub.on("*", (e) => got.push(`all:${e.name}`));
    hub.emit("canvas.saved", {});
    hub.emit("run.finished", {});
    await Promise.resolve();
    expect(got).toEqual(["exact:canvas.saved", "ns:canvas.saved", "all:canvas.saved", "all:run.finished"]);
    expect(hub.listenerCount("canvas.saved")).toBe(1);
    offExact();
    expect(hub.listenerCount("canvas.saved")).toBe(0);
    expect(hub.listenerCount()).toBe(2);
    expect(matchesPattern("gen.*", "gen.run")).toBe(true);
    expect(matchesPattern("gen.*", "genx.run")).toBe(false);
  });

  it("ctx passes through untouched and the envelope is canonical (no ctx key when none given)", async () => {
    const hub = createEventHub();
    const seen: unknown[] = [];
    hub.on("*", (e) => seen.push(e));
    const env = hub.emit("run.progress", { pct: 5 }, { runId: "r1", nodeId: "n1" });
    hub.emit("run.finished", { ok: true });
    await Promise.resolve();
    expect(env).toMatchObject({ name: "run.progress", payload: { pct: 5 }, ctx: { runId: "r1", nodeId: "n1" } });
    expect(env.id.startsWith("evt_")).toBe(true);
    expect("ctx" in (seen[1] as object)).toBe(false);
  });

  it("a throwing listener is contained: the others still run and emit never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hub = createEventHub();
    const got: string[] = [];
    hub.on("*", () => { throw new Error("boom"); });
    hub.on("*", (e) => got.push(e.name));
    expect(() => hub.emit("plugin.failed", {})).not.toThrow();
    await Promise.resolve();
    expect(got).toEqual(["plugin.failed"]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("emitSync delivers before emit returns", () => {
    const hub = createEventHub();
    let n = 0;
    hub.on("work.pendingChanged", (e) => (n += (e.payload as { delta: number }).delta));
    hub.emitSync("work.pendingChanged", { delta: 3 });
    expect(n).toBe(3);
  });

  it("rejects a bad name and (in DEV) a payload that is not plain data", () => {
    const hub = createEventHub({ guardPayloads: true });
    expect(() => hub.emit("bad name", {})).toThrowError(expect.objectContaining({ code: "BAD_EVENT_NAME" }));
    expect(() => hub.emit("media.urlMinted", { blob: new Blob(["x"]) })).toThrowError(expect.objectContaining({ code: "BAD_PAYLOAD" }));
    const lax = createEventHub({ guardPayloads: false });
    expect(() => lax.emit("media.urlMinted", { d: new Date() })).not.toThrow();
  });

  it("the catalog gained the ingest events", () => {
    expect(EVENT_NAMES).toContain("ingest.dropped");
    expect(EVENT_NAMES).toContain("ingest.probed");
    expect(isKnownEventName("ingest.probed")).toBe(true);
  });
});

describe("event hub — emitThrottled (fake timers)", () => {
  afterEach(() => vi.useRealTimers());

  it("coalesces a burst into ≤ 1 delivery per window and keeps the LAST payload", async () => {
    vi.useFakeTimers();
    const hub = createEventHub();
    const got: number[] = [];
    hub.on("canvas.changed", (e) => got.push((e.payload as { rev: number }).rev));
    for (let rev = 1; rev <= 300; rev++) {
      hub.emitThrottled("c1", "canvas.changed", { canvasId: "c1", rev }, undefined, 100);
      vi.advanceTimersByTime(10); // 300 bumps over 3 s
    }
    await Promise.resolve();
    expect(got.length).toBeLessThanOrEqual(31);
    expect(got.length).toBeGreaterThanOrEqual(29);
    expect(got.at(-1)).toBe(300);
    for (let i = 1; i < got.length; i++) expect(got[i]).toBeGreaterThan(got[i - 1]);
  });

  it("keys are independent and flushThrottled delivers what is pending", async () => {
    vi.useFakeTimers();
    const hub = createEventHub();
    const got: string[] = [];
    hub.on("canvas.changed", (e) => got.push((e.payload as { canvasId: string }).canvasId));
    hub.emitThrottled("a", "canvas.changed", { canvasId: "a" });
    hub.emitThrottled("b", "canvas.changed", { canvasId: "b" });
    hub.flushThrottled();
    await Promise.resolve();
    expect(got.sort()).toEqual(["a", "b"]);
    hub.emitThrottled("a", "canvas.changed", { canvasId: "a" });
    vi.advanceTimersByTime(100);
    await Promise.resolve();
    expect(got).toHaveLength(3);
  });
});
```

- [ ] **Step 2: Run — FAIL** (module missing).

- [ ] **Step 3: Implement**

```ts
// src/kernel/events/hub.ts
/**
 * The event hub — the only door OUT of the kernel. Plain-data envelopes,
 * delivered in a microtask (listeners see the store already updated — the
 * same reasoning as canvasStore.onEdgeCreated), except emitSync, which
 * work.pendingChanged uses because the counter it feeds was synchronous
 * before and tests read it right after an await. Bursts go through
 * emitThrottled (trailing edge, keep the last payload, one timer per key).
 * A throwing listener is contained (C29). DOM-free, store-free.
 */
import { assertEventName, assertPayloadSerializable, makeEvent, type EventCtx, type EventEnvelope, type EventName, type EventPattern } from "../protocol/events";

export type Listener = (e: EventEnvelope) => void;

export interface EventHub {
  emit<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T>;
  emitSync<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T>;
  emitThrottled<T>(key: string, name: EventName, payload: T, ctx?: EventCtx, ms?: number): void;
  on(pattern: EventPattern, cb: Listener): () => void;
  listenerCount(pattern?: EventPattern): number;
  flushThrottled(): void;
}

export function matchesPattern(pattern: EventPattern, name: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith(".*")) return name.startsWith(pattern.slice(0, -1));
  return pattern === name;
}

const DEV = typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);

export function createEventHub(opts: { guardPayloads?: boolean } = {}): EventHub {
  const guard = opts.guardPayloads ?? DEV;
  const subs = new Map<EventPattern, Set<Listener>>();
  const pending = new Map<string, { name: EventName; payload: unknown; ctx?: EventCtx; timer: ReturnType<typeof setTimeout> }>();

  const deliver = (env: EventEnvelope) => {
    for (const [pattern, set] of subs) {
      if (!matchesPattern(pattern, env.name)) continue;
      for (const cb of [...set]) {
        try { cb(env); } catch (err) { console.warn(`[events] listener for ${pattern} threw on ${env.name}`, err); }
      }
    }
  };
  const make = <T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T> => {
    assertEventName(name);
    if (guard) assertPayloadSerializable(payload);
    return makeEvent(name, payload, ctx);
  };

  const hub: EventHub = {
    emit(name, payload, ctx) { const env = make(name, payload, ctx); queueMicrotask(() => deliver(env)); return env; },
    emitSync(name, payload, ctx) { const env = make(name, payload, ctx); deliver(env); return env; },
    emitThrottled(key, name, payload, ctx, ms = 100) {
      const cur = pending.get(key);
      if (cur) { cur.name = name; cur.payload = payload; cur.ctx = ctx; return; }   // keep the LAST payload
      const timer = setTimeout(() => { const p = pending.get(key); pending.delete(key); if (p) hub.emit(p.name, p.payload, p.ctx); }, ms);
      pending.set(key, { name, payload, ctx, timer });
    },
    on(pattern, cb) {
      let set = subs.get(pattern); if (!set) { set = new Set(); subs.set(pattern, set); }
      set.add(cb);
      return () => { set!.delete(cb); if (set!.size === 0) subs.delete(pattern); };
    },
    listenerCount(pattern) {
      if (pattern) return subs.get(pattern)?.size ?? 0;
      let n = 0; for (const s of subs.values()) n += s.size; return n;
    },
    flushThrottled() {
      for (const [key, p] of [...pending]) { clearTimeout(p.timer); pending.delete(key); hub.emit(p.name, p.payload, p.ctx); }
    },
  };
  return hub;
}

export const eventHub: EventHub = createEventHub();
export const emit: EventHub["emit"] = (n, p, c) => eventHub.emit(n, p, c);
export const emitSync: EventHub["emitSync"] = (n, p, c) => eventHub.emitSync(n, p, c);
export const emitThrottled: EventHub["emitThrottled"] = (k, n, p, c, ms) => eventHub.emitThrottled(k, n, p, c, ms);
export const on: EventHub["on"] = (pat, cb) => eventHub.on(pat, cb);
```
(`import.meta.env?.DEV` needs the `vite/client` types — already in tsconfig. `index.ts` re-exports `./hub` and a new `./work` (Task 3).) `src/kernel/protocol/events.ts`: add `"ingest.dropped", "ingest.probed"` after `"terminal.entry"` in `EVENT_NAMES`; update the handbook catalog in Task 8.

- [ ] **Step 4: Run — PASS**: `npx vitest run tests/eventBus.test.ts tests/kernelImports.test.ts tests/protocol.test.ts` (the protocol test may pin the catalog length — update its expectation if it does; adding names is not weakening).

- [ ] **Step 5: Commit** — `phase-3: kernel event hub (microtask delivery, patterns, keep-last throttle, DEV payload guard, listener containment)`

---

### Task 2: The bus emits for real; log hook carries ctx

**Files:** modify `src/commands/hooks.ts`, `src/kernel/commands/bus.ts`; test additions in `tests/commandBus.test.ts` + `tests/coreCommands.test.ts`.

- [ ] **Step 1: Tests**

```ts
// tests/commandBus.test.ts — append
it("log hook receives the correlation ctx (additive 5th argument)", async () => {
  const logs: unknown[] = [];
  const bus = createCommandBus({ log: (level, tag, text, detail, ctx) => logs.push([level, tag, text, detail, ctx]) });
  bus.registerCommand(spec("a.logs"), (_p, ctx) => ctx.log("info", "hello"));
  await bus.dispatch("a.logs");
  expect(logs[0]).toEqual(["info", "a.logs", "hello", undefined, expect.objectContaining({ commandId: expect.stringMatching(/^cmd_/) })]);
});
```
```ts
// tests/coreCommands.test.ts — append to the "core command registry" describe
it("the app hooks route command events into the event hub (the Phase 2 terminal stub is gone)", async () => {
  const { eventHub } = await import("../src/kernel/events/hub");
  const seen: string[] = [];
  const off = eventHub.on("command.*", (e) => seen.push(e.name));
  const fresh = createCommandBus(); registerCoreCommands(fresh);
  await fresh.dispatch("nope.nope");
  await Promise.resolve();
  expect(seen).toEqual(["command.failed"]);
  off();
});
```

- [ ] **Step 2: Implement**

`src/kernel/commands/bus.ts`: `log(level, tag, text, detail?, ctx?)` in `BusHooks` and `CommandCtx.log` calls `hooks.log(level, name, text, detail, evCtx)`. `src/commands/hooks.ts`: replace the whole `emit` stub with `emit: (name, payload, ctx) => eventHub.emit(name, payload, ctx)`; `log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx)` (the terminal gains the ctx argument in Task 5 — until then pass through `term.withCtx(ctx ?? {})[level](tag, text, detail)`; do Task 5's store change first if you prefer). Remove `SOFT_CODES` from hooks (it moves to the terminal subscription in Task 5).

- [ ] **Step 3: Run** `npm run check` → green. **Commit** — `phase-3: command bus events go through the hub; log hook carries ctx`.

---

### Task 3: `work.pendingChanged` replaces the seven `bumpQueue` calls (synchronous, adapter at module evaluation)

**Files:** create `src/kernel/events/work.ts`; modify `src/state/appStore.ts`, `src/gen/genFeature.ts` (:174, :246, :316, :530, :566), `src/state/controller.ts` (:296, :311); test `tests/workPending.test.ts`.

**Interfaces:**
```ts
// src/kernel/events/work.ts
export type WorkReason = "ingest" | "gen";
export interface WorkPendingPayload { delta: number; reason: WorkReason }
export function workPending(delta: number, reason: WorkReason, ctx?: EventCtx): void   // emitSync("work.pendingChanged", { delta, reason }, ctx)
```

- [ ] **Step 1: Tests**

```ts
// tests/workPending.test.ts
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useApp } from "../src/state/appStore";
import { canvasStore } from "../src/state/canvasStore";
import { eventHub } from "../src/kernel/events/hub";
import { workPending } from "../src/kernel/events/work";
import { ingestFiles } from "../src/state/controller";
import { SCHEMA_VERSION } from "../src/types";

beforeEach(() => {
  canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-work", name: "w", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
  useApp.setState({ queuePending: 0 });
});

describe("work.pendingChanged", () => {
  it("the adapter is installed by importing appStore (no bootstrap needed) and is synchronous", () => {
    workPending(3, "gen");
    expect(useApp.getState().queuePending).toBe(3);
    workPending(-1, "gen");
    expect(useApp.getState().queuePending).toBe(2);
  });

  it("never goes below zero (C27)", () => {
    workPending(-5, "ingest");
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("a 10-file drop counts 10 → 0 (positive assertion) and announces ingest.dropped / ingest.probed", async () => {
    const dropped: unknown[] = [];
    const probed: unknown[] = [];
    const off1 = eventHub.on("ingest.dropped", (e) => dropped.push(e.payload));
    const off2 = eventHub.on("ingest.probed", (e) => probed.push(e.payload));
    const files = Array.from({ length: 10 }, (_, i) => ({ path: `/p/${i}.png`, name: `${i}.png`, ephemeral: false }));
    ingestFiles(files, { x: 0, y: 0 });
    expect(useApp.getState().queuePending).toBe(10);
    expect(dropped).toEqual([{ count: 10 }]);
    await vi.waitFor(() => expect(useApp.getState().queuePending).toBe(0), { timeout: 5000 }); // probes fail in Node (no <video>) — each still counts down
    expect(probed).toHaveLength(10);
    expect(probed.every((p) => (p as { ok: boolean }).ok === false)).toBe(true);
    off1(); off2();
  });

  it("bumpQueue is gone from the store", () => {
    expect((useApp.getState() as unknown as { bumpQueue?: unknown }).bumpQueue).toBeUndefined();
  });

  it("hub-driven 10 → 0 (the gate's literal count; Batch tops out at 4 so no single Run can produce it)", () => {
    for (let i = 0; i < 10; i++) workPending(1, "gen", { nodeId: `n${i}` });
    expect(useApp.getState().queuePending).toBe(10);
    for (let i = 0; i < 10; i++) workPending(-1, "gen", { nodeId: `n${i}` });
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("a Run counts its batch mid-flight (the clamp at 0 would hide an under-count; this is the real check)", async () => {
    const { generateImages } = await import("../src/gen/genFeature");
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 4, prompt: "p" });
    const p = generateImages(genId, { instant: true });
    expect(useApp.getState().queuePending).toBe(4); // synchronous +4 at insertBatch
    await p;
    expect(useApp.getState().queuePending).toBe(0);
  });
});
```
(The 10-file ingest case relies on `probeAndPoster` failing fast in Node — there is no `document`, the job throws, the `finally` still counts down. If it turns out to hang, keep the hub-driven and mid-flight cases and mark the ingest one `it.skip` with the reason in chapter 17 — never a vacuous `toBe(0)`.)
```

- [ ] **Step 2: Implement**

`src/kernel/events/work.ts` as above (imports `emitSync` from `./hub`). `src/state/appStore.ts`: delete `bumpQueue` (type + impl); after `export const useApp = create(...)`, add
```ts
// The one adapter between the kernel's work stream and the UI counter (StatusBar, EmptyHint).
// Installed here, at module evaluation, because every test that generates or ingests imports this store — there is no kernel bootstrap in vitest.
eventHub.on("work.pendingChanged", (e) => {
  const { delta } = e.payload as { delta: number };
  useApp.setState((s) => ({ queuePending: Math.max(0, s.queuePending + delta) }));
});
```
Sites: `genFeature.ts:174` → `workPending(created.length, "gen", { canvasId: canvasStore.getState().id ?? undefined })`; `:246`/`:316` → `workPending(-1, "gen", { nodeId: n.id })`; `:530`/`:566` → `workPending(created.length, "ingest")`; `controller.ts:311` → `workPending(created.length, "ingest")`, `:296` → `workPending(-1, "ingest", { nodeId })`. Also in the same controller edit: `console.info("ingest.dropped", …)` → `emit("ingest.dropped", { count: kept.length })` (keep the console line if you like — the event is the contract), and the two `ingest.job` console lines → `emit("ingest.probed", { nodeId, ok, ms, error? }, { nodeId })`. Remove the `import { useApp }` from genFeature only if nothing else uses it (toasts do — keep).

- [ ] **Step 3: Run** `npx vitest run tests/workPending.test.ts tests/flowEngine.test.ts tests/genFeature.test.ts` (flowEngine's `queuePending` assertions at :305/:328 must still pass — they read after an await, and the adapter is synchronous). `grep -rn bumpQueue src` → empty. **Commit** — `phase-3: work.pendingChanged (synchronous) replaces the 7 bumpQueue sites; ingest.* events; adapter in appStore`.

---

### Task 4: Canvas + controller sources (`canvas.changed` throttled, `canvas.saved`, `canvas.opened`, `canvas.edgeCreated`)

**Files:** modify `src/state/canvasStore.ts` (after the singleton), `src/state/controller.ts` (`saveNow`, `openCanvas`); test `tests/canvasEvents.test.ts`.

- [ ] **Step 1: Tests**

```ts
// tests/canvasEvents.test.ts
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore, createCanvasStore, onEdgeCreated } from "../src/state/canvasStore";
import { eventHub } from "../src/kernel/events/hub";
import { SCHEMA_VERSION } from "../src/types";

const doc = (id: string | null) => ({ schemaVersion: SCHEMA_VERSION, id: id ?? "x", name: "e", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

describe("canvas.changed", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("a 3-second drag (300 rev bumps) yields ≤ ~10 events per second, the last one carries the final rev, and it means 'rev moved'", async () => {
    vi.useFakeTimers();
    canvasStore.getState().loadDoc(doc("c-drag"));
    const got: { canvasId: string; rev: number }[] = [];
    const off = eventHub.on("canvas.changed", (e) => got.push(e.payload as { canvasId: string; rev: number }));
    for (let i = 0; i < 300; i++) {
      canvasStore.getState().setViewport({ x: i, y: 0, zoom: 1 }); // a viewport move bumps rev too — "rev moved", not "content changed"
      vi.advanceTimersByTime(10);
    }
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got.length).toBeLessThanOrEqual(32);
    expect(got.at(-1)).toEqual({ canvasId: "c-drag", rev: canvasStore.getState().rev });
    off();
  });

  it("is gated on the store id: a factory store never emits, and reset() (id null) stops emitting", async () => {
    const got: unknown[] = [];
    const off = eventHub.on("canvas.changed", (e) => got.push(e.payload));
    const s = createCanvasStore();
    s.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().reset();
    canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got).toEqual([]);
    off();
  });
});

describe("canvas.edgeCreated", () => {
  it("fires after onConnect with the edge id, AFTER the onEdgeCreated listeners (documented order)", async () => {
    canvasStore.getState().loadDoc(doc("c-edge"));
    const s = canvasStore.getState();
    const created = s.addAssetPlaceholders([{ path: "/a.png", name: "a.png", ephemeral: false }], { x: 0, y: 0 });
    s.hydrateAsset(created[0].nodeId, { kind: "image", status: "ready" });
    const gen = s.addGenNode("imageGen", { x: 300, y: 0 });
    const seq: string[] = [];
    onEdgeCreated(() => seq.push("onEdgeCreated"));
    const off = eventHub.on("canvas.edgeCreated", (e) => seq.push(`hub:${(e.payload as { edgeId: string }).edgeId}`));
    canvasStore.getState().onConnect({ source: created[0].nodeId, target: gen, sourceHandle: "out", targetHandle: "ref" });
    await Promise.resolve();
    const edgeId = canvasStore.getState().edges[0].id;
    expect(seq).toEqual(["onEdgeCreated", `hub:${edgeId}`]);
    off();
  });
});
```
```ts
// tests/controller.test.ts — append a describe
describe("canvas.saved / canvas.opened", () => {
  it("openCanvas announces the canvas; saveNow announces only after the IDB put", async () => {
    const { switchToCanvas, saveNow } = await import("../src/state/controller");
    const { eventHub } = await import("../src/kernel/events/hub");
    const { getStorage } = await import("../src/storage/storage");
    const p = useProjects.getState();
    const a = (await p.createProject("Ev", "Ai UGC"))!;
    p.openProject(a);
    await getStorage().saveCanvas(doc("cE1", a));
    await getStorage().saveCanvas(doc("cE2", a));
    await getStorage().setIndex({ order: ["cE1", "cE2"], activeId: "cE1" });
    useApp.getState().setCanvases((await getStorage().listCanvases()).filter((m) => m.projectId === a), "cE1");
    canvasStore.getState().loadDoc((await getStorage().loadCanvas("cE1"))!);
    const got: string[] = [];
    const off = eventHub.on("canvas.*", (e) => got.push(`${e.name}:${(e.payload as { canvasId: string }).canvasId}`));
    canvasStore.getState().addTextNode({ x: 0, y: 0 }); // rev moves → a save is due
    await switchToCanvas("cE2");                          // saveNow(cE1) then openCanvas(cE2)
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got.filter((g) => !g.startsWith("canvas.changed"))).toEqual(["canvas.saved:cE1", "canvas.opened:cE2"]);
    expect((await getStorage().loadCanvas("cE1"))!.nodes).toHaveLength(1); // the put happened before the event
    await saveNow(); // nothing to save → no event
    off();
  });
});
```

- [ ] **Step 2: Implement**

`canvasStore.ts` (bottom, after `export const canvasStore = createCanvasStore();`):
```ts
// Phase 3: the ONE canvas the app shows announces "rev moved" — throttled (drags fire per pointer move, C9),
// gated on id (the createCanvasStore() test factory stays silent). It is NOT a content signal.
canvasStore.subscribe((s, prev) => {
  // s.id === prev.id && rev increased: loadDoc sets rev back to 0 (N → 0 would satisfy `!==`) and reset() clears the id
  if (s.id && s.id === prev.id && s.rev > prev.rev) {
    eventHub.emitThrottled(`canvas.changed:${s.id}`, "canvas.changed", { canvasId: s.id, rev: s.rev, reason: "store" }, { canvasId: s.id }, 100);
  }
});
```
`src/commands/defs/workspace.ts`: delete the handler's `ctx.emit("canvas.opened", …)` line (E9) and make its `canvas.changed` payload `{ canvasId: r.mergedInto, reason: "safe-delete" }`; `src/commands/defs/bridges.ts` (`docs.buildCanvases`): payload `{ canvasId: c.id, reason: "docs-build", live: c.live, added, updated, removed }`. Add to `tests/canvasEvents.test.ts`: a `loadDoc` (rev N → 0) emits nothing.
and in `onConnect`, after `notifyEdgeCreated(edge)`: `eventHub.emit("canvas.edgeCreated", { canvasId: get().id, edgeId: edge.id, source: edge.source, target: edge.target, kind: (edge.data as {kind?:string})?.kind, slot: (edge.data as {slot?:string})?.slot }, get().id ? { canvasId: get().id! } : undefined);` — `notifyEdgeCreated` queues its microtask first, so genFeature's listener runs before hub subscribers (E6).

`controller.ts`: in `saveNow`, right after `await getStorage().saveCanvas(doc)` + `lastSavedRev = s.rev`: `eventHub.emit("canvas.saved", { canvasId: doc.id, nodes: doc.nodes.length, edges: doc.edges.length, ms: Math.round(performance.now() - t0) }, { canvasId: doc.id, projectId: doc.projectId })`; in `openCanvas`, after `refreshTabList(doc.id)`: `eventHub.emit("canvas.opened", { canvasId: doc.id, name: doc.name, nodes: doc.nodes.length }, { canvasId: doc.id, projectId: doc.projectId })`. Keep `console.info("canvas.switch")` (decision E2).

- [ ] **Step 3: Run** `npx vitest run tests/canvasEvents.test.ts tests/controller.test.ts tests/history.test.ts` → green. **Commit** — `phase-3: canvas.changed (throttled, rev moved), canvas.saved after the put, canvas.opened, canvas.edgeCreated after onEdgeCreated`.

---

### Task 5: Structured terminal (`ctx`, `ts`, `withCtx`, `command.failed` subscription, `terminal.entry`)

**Files:** modify `src/terminal/terminalStore.ts`; test `tests/terminalEvents.test.ts`.

**Interfaces:**
```ts
export interface TermEntry { id; time; ts?: number; level; tag; text; detail?; ctx?: EventCtx }
push(level, tag, text, detail?, ctx?)
term.debug|info|warn|error(tag, text, detail?, ctx?)
term.withCtx(ctx: EventCtx): { debug, info, warn, error }   // same four, ctx pre-bound
formatEntry(e)  → "HH:MM:SS [LEVEL] [tag] text · cmd=cmd_… node=… run=… plugin=…\n<detail>"
export const SOFT_CODES: ReadonlySet<string>               // moved here from hooks.ts
```

- [ ] **Step 1: Tests**

```ts
// tests/terminalEvents.test.ts
import { beforeEach, describe, expect, it } from "vitest";
import { formatEntry, term, useTerminal } from "../src/terminal/terminalStore";
import { eventHub } from "../src/kernel/events/hub";
import { createCommandBus } from "../src/kernel/commands/bus";
import { installBusHooks } from "../src/commands/hooks";
import { z } from "zod";

beforeEach(() => useTerminal.getState().clear());

describe("structured terminal", () => {
  it("entries carry ts and ctx; formatEntry appends the correlation ids; withCtx pre-binds", () => {
    term.withCtx({ commandId: "cmd_1", nodeId: "n1" }).info("gen", "hello", "detail");
    const e = useTerminal.getState().entries[0];
    expect(e).toMatchObject({ level: "info", tag: "gen", text: "hello", ctx: { commandId: "cmd_1", nodeId: "n1" } });
    expect(typeof e.ts).toBe("number");
    expect(formatEntry(e)).toMatch(/\[INFO\] \[gen\] hello · cmd=cmd_1 node=n1\ndetail$/);
    term.info("plain", "no ctx");
    expect(formatEntry(useTerminal.getState().entries[1])).not.toContain("·");
  });

  it("every push announces terminal.entry (id, level, tag — never the text)", async () => {
    const got: unknown[] = [];
    const off = eventHub.on("terminal.entry", (e) => got.push(e.payload));
    term.warn("x", "careful");
    await Promise.resolve();
    expect(got).toEqual([{ id: expect.any(Number), level: "warn", tag: "x" }]);
    off();
  });

  it("subscribes to command.failed — soft codes warn, the rest error — and never to *", async () => {
    const bus = createCommandBus();
    installBusHooks(bus);
    bus.registerCommand({ name: "t.boom", title: "t", description: "throws for the test", params: z.object({}), undo: "none", agentVisible: false }, () => { throw new Error("kaboom"); });
    await bus.dispatch("nope.nope");
    await bus.dispatch("t.boom");
    await Promise.resolve();
    const entries = useTerminal.getState().entries.filter((e) => e.tag === "cmd");
    expect(entries.map((e) => e.level)).toEqual(["warn", "error"]);
    expect(entries[0].text).toContain("nope.nope");
    expect(entries[1].ctx?.commandId).toMatch(/^cmd_/);
    expect(eventHub.listenerCount("*")).toBe(0);
  });
});
```

- [ ] **Step 2: Implement** — `terminalStore.ts`: add `ctx?`/`ts?` to `TermEntry`; `push(level, tag, text, detail, ctx)` sets `ts: Date.now()` and `ctx` only when given, then `eventHub.emit("terminal.entry", { id, level, tag })` (payload never includes text — the hub's DEV guard would otherwise walk long strings for nothing); `term.*` gain the `ctx?` argument; `term.withCtx(ctx)`; `formatEntry` appends ` · cmd=… node=… run=… canvas=… plugin=…` for the ctx keys present; move `SOFT_CODES` here and add at module evaluation:
```ts
eventHub.on("command.failed", (e) => {
  const p = e.payload as { name: string; error: KernelErrorLike };
  const text = `${p.name} failed: ${p.error.message}`;
  useTerminal.getState().push(SOFT_CODES.has(p.error.code) ? "warn" : "error", "cmd", text, p.error.detail, e.ctx);
});
```
(The terminal store imports the hub — slice → kernel, allowed.) `hooks.ts` `log` passes ctx straight through.

- [ ] **Step 3: Run** `npx vitest run tests/terminalEvents.test.ts tests/flowEngine.test.ts tests/coreCommands.test.ts` — flowEngine still sees exactly one error entry per failed job (the `cmd` tag never appears there: `gen.run` succeeds; job failures are per card). **Commit** — `phase-3: structured terminal (ctx + ts, withCtx, command.failed subscription, terminal.entry)`.

---

### Task 6: Correlation end to end (`gen.run` → generateImages/Videos → engine → jobQueue → narration) + `node.statusChanged`

**Files:** modify `src/gen/genFeature.ts`, `src/gen/engine.ts`, `src/gen/jobQueue.ts`, `src/commands/defs/gen.ts`, `src/state/canvasStore.ts` (`hydrateAsset` status events); test `tests/correlation.test.ts`.

- [ ] **Step 1: Tests**

```ts
// tests/correlation.test.ts
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { canvasStore } from "../src/state/canvasStore";
import { generateImages } from "../src/gen/genFeature";
import { useTerminal } from "../src/terminal/terminalStore";
import { eventHub } from "../src/kernel/events/hub";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { SCHEMA_VERSION } from "../src/types";

beforeEach(() => {
  canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-corr", name: "c", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
  useTerminal.getState().clear();
});

describe("correlation ids travel from the command to the queue narration", () => {
  it("generateImages(genId, { ctx }) stamps every queue line with the command id and the result node id", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 2 });
    await generateImages(genId, { instant: true, ctx: { commandId: "cmd_test" } });
    const lines = useTerminal.getState().entries.filter((e) => e.tag === "queue");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const l of lines) {
      expect(l.ctx?.commandId).toBe("cmd_test");
      expect(l.ctx?.nodeId).toMatch(/^genimg_/);
    }
  });

  it("gen.run passes its own command id; node.statusChanged fires queued → generating → ready per card", async () => {
    const bus = createCommandBus(); registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    const statuses: string[] = [];
    const off = eventHub.on("node.statusChanged", (e) => statuses.push((e.payload as { status: string }).status));
    const r = await bus.dispatch("gen.run", { genId });
    expect(r.ok).toBe(true);
    await new Promise((res) => setTimeout(res, 50)); // the placeholder job settles
    await Promise.resolve();
    expect(statuses[0]).toBe("queued");
    expect(statuses).toContain("generating");
    expect(statuses.at(-1)).toBe("ready");
    const queueLine = useTerminal.getState().entries.find((e) => e.tag === "queue");
    expect(queueLine?.ctx?.commandId).toBe(r.id);
    off();
  });
});
```

- [ ] **Step 2: Implement** (all additive)
- `engine.ts`: `ctx?: EventCtx` on `GenerateRequest` and `GenerateVideoRequest`; pass `ctx: req.ctx` into `submitJob`; the `term.debug("gen", …)` lines use `term.withCtx(req.ctx ?? {})` (or pass ctx as the 4th arg).
- `jobQueue.ts`: `JobOptions.ctx?: EventCtx`; every `term.*("queue", …)` → `t.<level>(…)` with `const t = opts.ctx ? term.withCtx(opts.ctx) : term;`. The `term.error` on failure stays (one error entry per failed job).
- `genFeature.ts`: `generateImages(genId, opts?: { instant?: boolean; ctx?: EventCtx })` (same for videos); per job `ctx: { ...opts?.ctx, nodeId: n.id }`; `node.statusChanged` emits: after `insertBatch` one per card `{ nodeId, status: "queued", genId, batchId }`; in `onStatus` generating; at ready/failed writes — a small local helper `announce(n.id, status)`; `term.info("gen", "run: …")` gets the ctx.
- `canvasStore.hydrateAsset`: when `patch.status` is set and differs, `eventHub.emit("node.statusChanged", { nodeId, status: patch.status }, id ? { canvasId: id, nodeId } : { nodeId })` — gated on the singleton? `hydrateAsset` is a store action shared with factory stores; emit only when `get().id` is set.
- `defs/gen.ts` `gen.run`: `generateImages(genId, { ctx: { ...ctx.ctx, commandId: ctx.commandId, nodeId: genId } })`.

- [ ] **Step 3: Run** `npx vitest run tests/correlation.test.ts tests/flowEngine.test.ts tests/videoGen.test.ts tests/genFeature.test.ts` → green. **Commit** — `phase-3: correlation ctx dispatch → genFeature → engine → jobQueue narration; node.statusChanged`.

---

### Task 7: Terminal UI — "Copy for AI", clickable node entries, `__APP_VERSION__`

**Files:** modify `src/terminal/TerminalPanel.tsx`, `src/state/appStore.ts` (`pendingFocus.key`), `src/canvas/FlowCanvas.tsx` (effect), `vite.config.ts`, create `src/globals.d.ts`, `src/styles.css`.

- [ ] **Step 1: Implement**
- `vite.config.ts`: `import pkg from "./package.json"` (with `resolveJsonModule` — add `"resolveJsonModule": true` to tsconfig only if tsc complains; vite config is not in tsconfig `include`, so prefer `JSON.parse(readFileSync(...))` via `node:fs` — allowed in vite.config.ts because Vite runs it under Node) and `define: { __APP_VERSION__: JSON.stringify(pkg.version) }`; `src/globals.d.ts`: `declare const __APP_VERSION__: string;`. Vitest reads the same config, so tests see it.
- `appStore.ts`: `pendingFocus: { key: "id" | "lineId" | "markId"; value: string } | null` (+ setter type). `FlowCanvas.tsx` effect: `const n = nodes.find((x) => pendingFocus.key === "id" ? x.id === pendingFocus.value : (x.data as Record<string, unknown>)[pendingFocus.key] === pendingFocus.value)`.
- The Copy-for-AI builder lives in `TerminalPanel.tsx` (or a new `src/terminal/copyForAI.ts`), never in `terminalStore.ts` — `engine.ts` imports the store, so calling `engineBanner()` from the store would be an import cycle. `__APP_VERSION__` reaches vitest as a global (spike), so tests can assert on it.
- `TerminalPanel.tsx`: in `TermLine`, when `e.ctx?.nodeId`: the tag/text area gets `className="term-link"` + `onClick={() => { void run("view.set", { view: "canvas" }); useApp.getState().setPendingFocus({ key: "id", value: e.ctx!.nodeId! }); }}` and a title "Show this card on the canvas". When `e.level === "error" || e.level === "warn"`: a second button **Copy for AI** (`Sparkles` icon) that copies `JSON.stringify({ entry: { ...e, formatted: formatEntry(e) }, lastActions: commandBus.actionLog.entries().slice(-5), engine: engineBanner(), appVersion: __APP_VERSION__, when: new Date().toISOString() }, null, 2)`. CSS: `.term-link { cursor: pointer; text-decoration: underline dotted; } .term-copy.ai { opacity: 0.85; }`.

- [ ] **Step 2: Run** `npm run check && npm run build`. Add a unit test for the focus matcher only if it is extracted (`src/canvas/focusMatch.ts` — `matchesFocus(node, focus)`, 6 lines, tested in `tests/canvasEvents.test.ts`); otherwise the change is UI-only and covered by the smoke. **Commit** — `phase-3: terminal Copy-for-AI, clickable node entries, __APP_VERSION__`.

---

### Task 8: Docs, skills, changelog, gate, review

- Chapter 17: "### Phase 3 — Event bus + structured terminal (2026-08-29)" migration log; **Event catalog** table (every `EVENT_NAMES` entry: source file:line, delivery = sync/microtask/throttled 100 ms, payload fields, ctx keys, first consumer); Vocabulary (Phase 3): `eventHub`, `emit/emitSync/emitThrottled/on`, `workPending`, `term.withCtx`, `SOFT_CODES`, `pendingFocus key id`, `__APP_VERSION__`; decision rows E1–E8 + the timers spike result + "two delivery paths order" + "terminal never subscribes to *".
- `docs/handbook/events.md`: replace the Phase 1 catalog table with the full one (payload fields per event), add "Subscribing" (`on(pattern)`, patterns, microtask semantics, containment), "Emitting" (plain data, DEV guard, `emitThrottled` keys), and the `canvas.changed` warning; `index.md` row → "Phase 3: hub live"; `commands.md`: one line on `ctx.emit`/`ctx.log`.
- Chapter 09 §5.8 (`ctx`/`ts`/`withCtx`/`formatEntry`; reconcile the "9 modules" / chapter 14's "12 files" `log()` counts by grep), §5.9 (Copy for AI, clickable entries, `command.failed` subscription), §5.2 (`JobOptions.ctx`; fix the `onPhase` doc comment that says "queued and generating" — it also reports ready/failed); chapter 04 §5.6 (saveNow/openCanvas emit; bumpQueue gone; `ingest.*`; re-point `IngestQueue(2)` L261→L271 and `enqueueProbe` L271→L281); chapter 07 §4.11 (two delivery paths order); chapter 14 §6.2 (the hub row: "Everything → everything: `eventHub.on(pattern)`" with the catalog pointer) and §6.1 (`useApp` writer list: the adapter); chapter 16 (event hub, envelope, throttle, correlation id, microtask); chapter 01 §5 (`src/kernel/events/`).
- `.claude/skills/bcv-kernel/SKILL.md`: an "Events (Phase 3)" section (emit plain data; `on` patterns; never `*` into the terminal; `emitThrottled` for anything per pointer move; `canvas.changed` is not a content signal; sources register at module evaluation in modules tests import).
- `CHANGELOG.md` Phase 3 bullets. Then `bash scripts/verify.sh` → PASS; three-lens review workflow (spec · tests/Node · design) → apply must/should fixes → commit → update the memory file.

**Manual smokes (user):** Chrome — drag a node for 3 s while watching the Terminal (no flood); run a generator, click a queue line → the card centers; force a failure (Paste with empty clipboard) → warn line; Copy for AI on it → paste somewhere and check the JSON; drop 10 files → status bar counts down to 0. Tauri — OS drop + Import (the `ingest.*` events).

## Self-review
- **Spec coverage:** P3.1 hub (emit/on/emitThrottled, microtask, sync exception, DOM-free, timers spike) → Task 1; P3.2 sources (bus, `canvas.changed` throttled/gated/documented, `canvas.saved` after put, `canvas.opened` from `openCanvas` only, `canvas.edgeCreated` + order, 7 `bumpQueue` sites → sync `work.pendingChanged` + adapter at module evaluation + positive test, ingest telemetry decision, `bumpQueue` deleted) → Tasks 2–4; P3.3 (`ctx`+`ts`, `withCtx`, `command.failed` subscription, `run.statusChanged` deferred, no `*`, Copy for AI with `__APP_VERSION__`) → Tasks 5, 7; P3.4 (ctx through the three additive extensions, clickable entries via widened `pendingFocus`) → Tasks 6, 7; Gate (`eventBus.test.ts` cases, drag ≤10/s with fake timers, 10 → 0 positive, flowEngine untouched, chapter 17 catalog, `events.md`) → Tasks 1, 3, 4, 8.
- **Type consistency:** `EventCtx` everywhere for ctx; `workPending(delta, reason, ctx?)`; `push(level, tag, text, detail?, ctx?)`; `generateImages(genId, opts?: { instant?, ctx? })`; `GenerateRequest.ctx?`; `JobOptions.ctx?`; `pendingFocus.key` union used in both appStore and FlowCanvas.
