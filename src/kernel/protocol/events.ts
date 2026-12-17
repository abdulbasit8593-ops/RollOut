/**
 * Events: the ONLY door out of the kernel. Every envelope is plain data.
 *
 * RULE (stamped here on purpose): payloads carry ids, keys and MediaHandles —
 * NEVER bytes (Blob, ArrayBuffer, typed arrays), NEVER non-JSON values (Date,
 * Map, Set, class instances, functions, bigint), and NEVER React Flow node or
 * edge objects. `assertPayloadSerializable` is the test helper (and dev-mode
 * guard) for it. A compact agent graph (`{ id, type, position, data }` with
 * whitelisted data) is plain data and passes.
 */
import { z } from "zod";
import { ID_PREFIXES, newId } from "./ids";
import { KernelError } from "./errors";
import { NodeStatusSchema } from "./status";

export const EVENT_NAMES = [
  "command.dispatched",
  "command.completed",
  "command.failed",
  "run.created",
  "run.statusChanged",
  "run.progress",
  "run.finished",
  "canvas.changed",
  "canvas.saved",
  "canvas.opened",
  "canvas.edgeCreated",
  "node.statusChanged",
  "media.urlMinted",
  "media.probeCached",
  "plugin.activated",
  "plugin.failed",
  "plugin.installed",
  "plugin.disabled",
  "plugin.deactivated",
  "settings.changed",
  "theme.changed",
  "docsHub.indexed",
  "work.pendingChanged",
  "terminal.entry",
  "ingest.dropped",
  "ingest.probed",
  "engine.modeChanged",
  "studio.poolChanged",
  "media.urlReplaced",
  "worker.statusChanged",
  "spend.changed",
] as const;

/** The kernel's own names (autocomplete). */
export type CoreEventName = (typeof EVENT_NAMES)[number];
/** Any `namespace.nounPastTense` name — plugins add their own (Phase 7). */
export type EventName = CoreEventName | `${string}.${string}`;
/** What `on()` accepts from Phase 3: an exact name, a `namespace.*` prefix, or everything. */
export type EventPattern = EventName | `${string}.*` | "*";

export const EVENT_NAME_RE = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

export function isKnownEventName(name: string): name is CoreEventName {
  return (EVENT_NAMES as readonly string[]).includes(name);
}

export function assertEventName(name: string): void {
  if (!EVENT_NAME_RE.test(name)) {
    throw new KernelError(
      "BAD_EVENT_NAME",
      `"${name}" is not a valid event name (expected namespace.nounPastTense).`,
      "Use namespace.nounPastTense or namespace.changed in camelCase, e.g. run.statusChanged, canvas.saved.",
    );
  }
}

/** Correlation ids — all optional, all strings. */
export const EventCtxSchema = z.object({
  commandId: z.string().optional().describe("the command whose handler caused this"),
  runId: z.string().optional().describe("the run this belongs to"),
  nodeId: z.string().optional().describe("the canvas node this is about"),
  canvasId: z.string().optional().describe("the canvas this is about"),
  projectId: z.string().optional().describe("the open project"),
  pluginId: z.string().optional().describe("the plugin that emitted it (stamped by the SDK)"),
});
export type EventCtx = z.infer<typeof EventCtxSchema>;

/**
 * `node.statusChanged` — one envelope per node whose status moved (ctx
 * `{ canvasId, nodeId, runId }`). The run registry emits the LIVE moves
 * (queued, running — and a terminal one only for a run that does not settle)
 * with `recorded:false`; the settle emits `recorded:true` after `lastRun` is
 * written. Nothing else announces a card's status (no node-data writer
 * speaks a status word since rebuild step S7).
 */
export const NodeStatusChangedPayloadSchema = z.object({
  nodeId: z.string().describe("the card whose status moved"),
  status: NodeStatusSchema.describe("a NodeStatus (idle, queued, running, done, failed, cancelled, interrupted) - never an old card word (SCHEMA_VERSION 13 retired them)"),
  runId: z.string().optional().describe("the run behind the move"),
  recorded: z.boolean().optional().describe("true = lastRun is already written (the settle); false = a live registry transition"),
});
export type NodeStatusChangedPayload = z.infer<typeof NodeStatusChangedPayloadSchema>;

/**
 * `canvas.saved` — the open canvas was written, announced AFTER the IndexedDB put (ctx `{ canvasId,
 * projectId }`). The save scheduler (rebuild step C5) decides when; `dirtyNodes` / `removedNodes` name
 * what changed since the previous save of this canvas (or its open). A view-only save carries empty lists.
 */
export const CanvasSavedPayloadSchema = z.object({
  canvasId: z.string().describe("the canvas written"),
  rev: z.number().describe("the content revision written"),
  nodes: z.number().describe("node count of the saved document"),
  edges: z.number().describe("edge count of the saved document"),
  ms: z.number().describe("how long the IndexedDB put took"),
  dirtyNodes: z.array(z.string()).optional().describe("ids of the nodes added or changed since the previous save"),
  removedNodes: z.array(z.string()).optional().describe("ids of the nodes removed since the previous save"),
});
export type CanvasSavedPayload = z.infer<typeof CanvasSavedPayloadSchema>;

/**
 * `spend.changed` — the spend book moved for a project: a person approved or revoked an amount, or the spend gate held,
 * settled or released a paid command's quote. Ids only: listeners re-read `spend.list`.
 */
export const SpendChangedPayloadSchema = z.object({
  projectId: z.string().nullable().describe("the project whose approvals moved (null = no project was open)"),
});
export type SpendChangedPayload = z.infer<typeof SpendChangedPayloadSchema>;

export const EventEnvelopeSchema = z.object({
  id: z.string().describe("evt_… id"),
  name: z.string().regex(EVENT_NAME_RE, "namespace.nounPastTense").describe("event name"),
  ts: z.number().describe("Date.now() at emit"),
  ctx: EventCtxSchema.optional().describe("correlation ids"),
  payload: z.unknown().describe("plain data: ids, keys, MediaHandles — never bytes"),
});

export interface EventEnvelope<T = unknown> {
  id: string;
  name: EventName;
  ts: number;
  ctx?: EventCtx;
  payload: T;
}

/** Builds an envelope; `ctx` is only present when given (canonical shape). */
export function makeEvent<T>(name: EventName, payload: T, ctx?: EventCtx): EventEnvelope<T> {
  return ctx ? { id: newId(ID_PREFIXES.event), name, ts: Date.now(), ctx, payload } : { id: newId(ID_PREFIXES.event), name, ts: Date.now(), payload };
}

/* ----------------------------- serializability ----------------------------- */

const RF_NODE_ONLY_KEYS = ["measured", "internals", "dragging", "positionAbsolute", "resizing"];

function isReactFlowNode(v: unknown): boolean {
  return typeof v === "object" && v !== null && "id" in v && "position" in v && RF_NODE_ONLY_KEYS.some((k) => k in (v as object));
}

function isReactFlowEdge(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  // string endpoints, not merely the keys — a JSON-Schema `properties` object of a connect command has the keys too
  return typeof o.source === "string" && typeof o.target === "string" && ("sourceHandle" in o || "targetHandle" in o || "markerEnd" in o || "animated" in o);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Throws KernelError("BAD_PAYLOAD") unless the payload is plain JSON data:
 * primitives (no bigint/symbol/function), arrays, and plain objects — and none
 * of them a React Flow node/edge object. Cycles are reported, not overflowed.
 */
export function assertPayloadSerializable(payload: unknown, path = "payload", seen: WeakSet<object> = new WeakSet()): void {
  if (payload === null || payload === undefined) return;
  const t = typeof payload;
  if (t === "string" || t === "number" || t === "boolean") return;
  if (t === "bigint") throw bad(path, "a bigint (not JSON)");
  if (t === "symbol") throw bad(path, "a symbol (not JSON)");
  if (t === "function") throw bad(path, "a function");
  if (typeof Blob !== "undefined" && payload instanceof Blob) throw bad(path, "a Blob");
  if (payload instanceof ArrayBuffer) throw bad(path, "an ArrayBuffer");
  if (ArrayBuffer.isView(payload)) throw bad(path, "a typed array");
  if (payload instanceof Date) throw bad(path, "a Date (send a number or ISO string)");
  if (payload instanceof Map || payload instanceof Set) throw bad(path, "a Map/Set (send an array or a plain object)");
  if (seen.has(payload as object)) throw bad(path, "a circular reference");
  seen.add(payload as object);
  if (isReactFlowNode(payload)) throw bad(path, "a React Flow node object (send the node id)");
  if (isReactFlowEdge(payload)) throw bad(path, "a React Flow edge object (send the edge id)");
  if (Array.isArray(payload)) {
    payload.forEach((v, i) => assertPayloadSerializable(v, `${path}[${i}]`, seen));
    return;
  }
  if (!isPlainObject(payload)) throw bad(path, `a ${(payload as object).constructor?.name ?? "class"} instance (send plain data; call toJSON() first)`);
  for (const [k, v] of Object.entries(payload)) {
    // C30: a secret never rides on an event — a key that NAMES one with a string value is refused outright
    if (typeof v === "string" && v.length > 0 && SECRET_KEY_RE.test(k)) throw bad(`${path}.${k}`, "a secret-looking value (keys named secret/apiKey/token/password carry only booleans or nothing)");
    assertPayloadSerializable(v, `${path}.${k}`, seen);
  }
}

/** Payload keys that must never carry a string (Phase 7, C30). */
export const SECRET_KEY_RE = /^(secret|apiKey|api_key|token|password|passphrase)$/i;

function bad(path: string, what: string): KernelError {
  return new KernelError(
    "BAD_PAYLOAD",
    `Event payload contains ${what} at ${path}.`,
    "Events carry ids, keys and MediaHandles only. Put bytes in the blob store and pass the key; send plain JSON data.",
  );
}
