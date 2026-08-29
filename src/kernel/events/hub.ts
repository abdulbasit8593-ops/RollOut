/**
 * The event hub — the only door OUT of the kernel. Plain-data envelopes,
 * delivered in a microtask (listeners see the store already updated — the
 * same reasoning as canvasStore.onEdgeCreated), except emitSync, which
 * work.pendingChanged uses because the counter it feeds was synchronous
 * before and tests read it right after an await. Bursts go through
 * emitThrottled (trailing edge, keep the last payload, one timer per key).
 * A throwing listener is contained (C29). DOM-free, store-free.
 *
 * Spike facts this design rests on (2026-08-29, vitest 4.1.10): fake timers
 * leave queueMicrotask REAL (delivery is visible after any `await`), and fake
 * setTimeout/Date.now — so the throttle is testable with vi.advanceTimersByTime.
 */
import {
  assertEventName,
  assertPayloadSerializable,
  EVENT_NAMES,
  isKnownEventName,
  makeEvent,
  type EventCtx,
  type EventEnvelope,
  type EventName,
  type EventPattern,
} from "../protocol/events";

export type Listener = (e: EventEnvelope) => void;

export interface EventHub {
  /** Announce something that happened. Listeners run in a microtask. Returns the envelope. */
  emit<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T>;
  /** Same-tick delivery — only work.pendingChanged uses this (its consumers read a counter synchronously). */
  emitSync<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T>;
  /** Coalesce a burst: at most one delivery per `ms` per key, the LAST payload wins (trailing edge). */
  emitThrottled<T>(key: string, name: EventName, payload: T, ctx?: EventCtx, ms?: number): void;
  /** Subscribe to an exact name, a `namespace.*` prefix, or `*`. Returns unsubscribe. */
  on(pattern: EventPattern, cb: Listener): () => void;
  listenerCount(pattern?: EventPattern): number;
  /** Tests / shutdown: deliver every pending throttled key now. */
  flushThrottled(): void;
  /** Deliver ONE pending throttled key now (e.g. the old canvas's pending change on switch). No-op when nothing is pending. */
  flushThrottledKey(key: string): void;
  /** Forget ONE pending throttled key WITHOUT delivering it (a run that was reset away). No-op when nothing is pending. */
  dropThrottledKey(key: string): void;
}

export function matchesPattern(pattern: EventPattern, name: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith(".*")) return name.startsWith(pattern.slice(0, -1));
  return pattern === name;
}

const DEV = Boolean(import.meta.env?.DEV);

/** Core namespaces from the catalog — a name like "canvas.change" in one of them is almost certainly a typo (DEV warning). */
const CORE_NAMESPACES = new Set(EVENT_NAMES.map((n) => n.split(".")[0]));

export function createEventHub(opts: { guardPayloads?: boolean } = {}): EventHub {
  const guard = opts.guardPayloads ?? DEV;
  const subs = new Map<EventPattern, Set<Listener>>();
  const pending = new Map<string, { name: EventName; payload: unknown; ctx?: EventCtx; timer: ReturnType<typeof setTimeout> }>();

  const deliver = (env: EventEnvelope) => {
    for (const [pattern, set] of subs) {
      if (!matchesPattern(pattern, env.name)) continue;
      for (const cb of [...set]) {
        try {
          cb(env);
        } catch (err) {
          console.warn(`[events] listener for ${pattern} threw on ${env.name}`, err);
        }
      }
    }
  };

  const make = <T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T> => {
    assertEventName(name);
    if (guard) {
      assertPayloadSerializable(payload); // DEV only: a bad payload fails a test, not a user
      if (!isKnownEventName(name) && CORE_NAMESPACES.has(name.split(".")[0])) {
        console.warn(`[events] "${name}" is not in EVENT_NAMES — a typo, or extend the catalog (protocol/events.ts + handbook)`);
      }
    }
    return makeEvent(name, payload, ctx);
  };

  const hub: EventHub = {
    emit(name, payload, ctx) {
      const env = make(name, payload, ctx);
      queueMicrotask(() => deliver(env));
      return env;
    },
    emitSync(name, payload, ctx) {
      const env = make(name, payload, ctx);
      deliver(env);
      return env;
    },
    emitThrottled(key, name, payload, ctx, ms = 100) {
      // validate EAGERLY — a bad name/payload must blame the call site, not a later timer callback
      assertEventName(name);
      if (guard) assertPayloadSerializable(payload);
      const cur = pending.get(key);
      if (cur) {
        cur.name = name;
        cur.payload = payload;
        cur.ctx = ctx; // keep the LAST payload
        return;
      }
      const timer = setTimeout(() => {
        const p = pending.get(key);
        pending.delete(key);
        if (p) hub.emit(p.name, p.payload, p.ctx);
      }, ms);
      pending.set(key, { name, payload, ctx, timer });
    },
    on(pattern, cb) {
      let set = subs.get(pattern);
      if (!set) {
        set = new Set();
        subs.set(pattern, set);
      }
      set.add(cb);
      return () => {
        if (!set.delete(cb)) return; // idempotent: a double-called disposer must not tear down a LATER subscription under the same pattern
        if (set.size === 0) subs.delete(pattern);
      };
    },
    listenerCount(pattern) {
      if (pattern) return subs.get(pattern)?.size ?? 0;
      let n = 0;
      for (const s of subs.values()) n += s.size;
      return n;
    },
    flushThrottled() {
      for (const key of [...pending.keys()]) hub.flushThrottledKey(key);
    },
    flushThrottledKey(key) {
      const p = pending.get(key);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(key);
      hub.emit(p.name, p.payload, p.ctx);
    },
    dropThrottledKey(key) {
      const p = pending.get(key);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(key);
    },
  };
  return hub;
}

/** The app singleton. Tests build their own with createEventHub() when they need isolation. */
export const eventHub: EventHub = createEventHub();
export const emit: EventHub["emit"] = (n, p, c) => eventHub.emit(n, p, c);
export const emitSync: EventHub["emitSync"] = (n, p, c) => eventHub.emitSync(n, p, c);
export const emitThrottled: EventHub["emitThrottled"] = (k, n, p, c, ms) => eventHub.emitThrottled(k, n, p, c, ms);
export const on: EventHub["on"] = (pat, cb) => eventHub.on(pat, cb);
