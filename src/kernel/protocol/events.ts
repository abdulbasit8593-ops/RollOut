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
  return new KernelError(
    "BAD_PAYLOAD",
    `Event payload contains ${what} at ${path}.`,
    "Events carry ids, keys and MediaHandles only. Put bytes in the blob store and pass the key.",
  );
}
