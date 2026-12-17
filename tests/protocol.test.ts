import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ID_PREFIXES, newId } from "../src/kernel/protocol/ids";
import { KernelError, KernelErrorSchema, isKernelErrorLike, toKernelError } from "../src/kernel/protocol/errors";
import {
  LEGAL_TRANSITIONS,
  LastRunSchema,
  NODE_STATUSES,
  NodeStatusSchema,
  RETIRED_NODE_KEYS,
  RUN_OWNED_KEYS,
  RUN_STATUSES,
  RunStatusSchema,
  TERMINAL_RUN_STATUSES,
  assertTransition,
  isTerminal,
} from "../src/kernel/protocol/status";
import {
  CanvasSavedPayloadSchema,
  EVENT_NAMES,
  EventEnvelopeSchema,
  NodeStatusChangedPayloadSchema,
  assertEventName,
  assertPayloadSerializable,
  isKnownEventName,
  makeEvent,
} from "../src/kernel/protocol/events";
import { MediaHandleSchema, MediaMetaSchema, handleId } from "../src/kernel/protocol/media";
import {
  CommandDescriptorSchema,
  CommandInvocationSchema,
  CommandResultSchema,
  assertCommandName,
  describeCommand,
} from "../src/kernel/protocol/commands";
import {
  NodeTypeManifestSchema,
  PluginManifestSchema,
  SettingSpecSchema,
  parsePluginManifest,
} from "../src/kernel/protocol/manifests";
import * as barrel from "../src/kernel/protocol";

/** The stable contract of a thrown error is its code, not its text. */
const codeOf = (fn: () => void): string | undefined => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return undefined;
};

describe("protocol/ids", () => {
  it("newId keeps the app's prefix_time_random shape and the kernel prefixes are fixed", () => {
    expect(newId(ID_PREFIXES.run)).toMatch(/^run_[a-z0-9]+_[a-z0-9]{6}$/);
    expect(ID_PREFIXES).toEqual({ command: "cmd", run: "run", event: "evt", plugin: "plg" });
  });
});

describe("protocol/errors", () => {
  it("KernelError keeps code, message and detail separate; toJSON is the wire shape without the stack", () => {
    const e = new KernelError("CONFIG_MISSING", "WeatherGen needs an API key.", "Set it in Settings → Plugins → WeatherGen.");
    expect(e.code).toBe("CONFIG_MISSING");
    expect(e.message).toBe("WeatherGen needs an API key.");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("KernelError");
    const wire = JSON.parse(JSON.stringify(e));
    expect(wire).toEqual({ code: "CONFIG_MISSING", message: "WeatherGen needs an API key.", detail: "Set it in Settings → Plugins → WeatherGen." });
    expect(KernelErrorSchema.safeParse(wire).success).toBe(true);
    expect(JSON.parse(JSON.stringify(new KernelError("X", "y")))).toEqual({ code: "X", message: "y" });
  });

  it("toKernelError duck-types on the code alone (a code without a message still keeps its code)", () => {
    const flowLike = Object.assign(new Error("Could not reach FlowPilot."), { code: "NETWORK", status: 503, detail: "run.py is not running" });
    const k = toKernelError(flowLike);
    expect(k.code).toBe("NETWORK");
    expect(k.message).toBe("Could not reach FlowPilot.");
    expect(k.detail).toBe("run.py is not running");
    const bare = toKernelError({ code: "TIMEOUT" });
    expect(bare.code).toBe("TIMEOUT");
    expect(bare.message).toBe("TIMEOUT");
  });

  it("toKernelError wraps plain errors as INTERNAL with the stack as detail, and non-errors as strings", () => {
    const k = toKernelError(new Error("boom"));
    expect(k.code).toBe("INTERNAL");
    expect(k.message).toBe("boom");
    expect(k.detail).toContain("boom");
    expect(toKernelError("just text").message).toBe("just text");
    expect(toKernelError(new KernelError("X", "y"))).toBeInstanceOf(KernelError);
  });

  it("isKernelErrorLike is the strict wire-shape guard", () => {
    expect(isKernelErrorLike({ code: "A", message: "b" })).toBe(true);
    expect(isKernelErrorLike({ code: "A" })).toBe(false);
    expect(isKernelErrorLike({ message: "b" })).toBe(false);
  });
});

describe("protocol/status", () => {
  it("has exactly the six run statuses (schema included) and every legal target is a status", () => {
    expect(RUN_STATUSES).toEqual(["queued", "running", "done", "failed", "cancelled", "interrupted"]);
    expect(RunStatusSchema.safeParse("running").success).toBe(true);
    expect(RunStatusSchema.safeParse("ready").success).toBe(false);
    for (const [from, tos] of Object.entries(LEGAL_TRANSITIONS)) {
      expect(RUN_STATUSES).toContain(from);
      for (const to of tos) expect(RUN_STATUSES).toContain(to);
    }
  });

  it("terminal states allow no transition; queued may go to running/cancelled/failed/interrupted", () => {
    for (const s of ["done", "failed", "cancelled", "interrupted"] as const) {
      expect(isTerminal(s)).toBe(true);
      expect(LEGAL_TRANSITIONS[s]).toEqual([]);
    }
    expect(new Set(LEGAL_TRANSITIONS.queued)).toEqual(new Set(["running", "cancelled", "failed", "interrupted"]));
    expect(new Set(LEGAL_TRANSITIONS.running)).toEqual(new Set(["done", "failed", "cancelled", "interrupted"]));
  });

  it("assertTransition throws BAD_TRANSITION on illegal moves and returns on legal ones", () => {
    expect(codeOf(() => assertTransition("done", "running"))).toBe("BAD_TRANSITION");
    expect(codeOf(() => assertTransition("queued", "done"))).toBe("BAD_TRANSITION");
    expect(() => assertTransition("queued", "running")).not.toThrow();
    expect(() => assertTransition("queued", "interrupted")).not.toThrow();
  });

  it("speaks no card status words: the old vocabulary (GEN_STATUSES, runStatusFromCard, the interrupted sentinel) is gone — migrations.ts alone knows the words (SCHEMA_VERSION 13)", async () => {
    const mod = (await import("../src/kernel/protocol/status")) as Record<string, unknown>;
    for (const gone of ["GEN_STATUSES", "GEN_STATUS_TO_RUN_STATUS", "INTERRUPTED_ERROR", "INTERRUPTED_PREFIX", "runStatusFromCard"]) expect(mod[gone], gone).toBeUndefined();
  });
});

describe("protocol/status — the node status vocabulary (node standard S1)", () => {
  it("ONE list: a node status is idle or a run status; the terminal statuses are exactly the ones with no way out", () => {
    expect(NODE_STATUSES).toEqual(["idle", "queued", "running", "done", "failed", "cancelled", "interrupted"]);
    expect(TERMINAL_RUN_STATUSES).toEqual(RUN_STATUSES.filter((st) => isTerminal(st)));
    expect(NodeStatusSchema.safeParse("idle").success).toBe(true);
    for (const legacy of ["generating", "ready", "processing", "error"]) expect(NodeStatusSchema.safeParse(legacy).success).toBe(false); // the card words are not the vocabulary
  });

  it("LastRunSchema is strict: a terminal status + a time, optional run facts; a live status or an unknown key is refused", () => {
    expect(LastRunSchema.safeParse({ status: "done", at: 1 }).success).toBe(true);
    const full = { status: "failed", at: 2, runId: "run_1", kind: "py.transcribe", error: "No answer.", code: "NETWORK", note: "n", resultNodeId: "t1", wrote: ["blobKey", "@box"] };
    expect(LastRunSchema.parse(full)).toEqual(full);
    expect(LastRunSchema.safeParse({ status: "running", at: 1 }).success).toBe(false);
    expect(LastRunSchema.safeParse({ status: "done" }).success).toBe(false);
    expect(LastRunSchema.safeParse({ status: "done", at: 1, progressPct: 50 }).success).toBe(false);
  });

  it("the run-owned keys and the retired keys are two disjoint lists", () => {
    expect(RUN_OWNED_KEYS).toEqual(["lastRun", "needsProbe", "unreadable"]);
    expect(RETIRED_NODE_KEYS).toEqual(["status", "progressPct", "progressNote", "lastRunAt", "lastResultNodeId"]);
    for (const k of RUN_OWNED_KEYS) expect(RETIRED_NODE_KEYS as readonly string[]).not.toContain(k);
  });

  it("node.statusChanged: nodeId + status, runId / recorded for the standard (gen-kit's genId / batchId are gone since S6)", () => {
    expect(NodeStatusChangedPayloadSchema.safeParse({ nodeId: "n", status: "queued", runId: "run_1", recorded: false }).success).toBe(true);
    expect(NodeStatusChangedPayloadSchema.parse({ nodeId: "n", status: "running", genId: "g", batchId: "b" })).toEqual({ nodeId: "n", status: "running" });
    expect(NodeStatusChangedPayloadSchema.safeParse({ status: "queued" }).success).toBe(false);
    // the status is a NodeStatus: an old card word (generating, ready, error, processing) is refused since S8
    for (const word of ["generating", "ready", "error", "processing"]) expect(NodeStatusChangedPayloadSchema.safeParse({ nodeId: "n", status: word }).success, word).toBe(false);
    for (const s of NODE_STATUSES) expect(NodeStatusChangedPayloadSchema.safeParse({ nodeId: "n", status: s }).success, s).toBe(true);
    expect(() => assertPayloadSerializable({ nodeId: "n", status: "done", runId: "run_1", recorded: true })).not.toThrow();
  });

  it("canvas.saved: the counts plus the ids a save carries (C5); the id lists are optional", () => {
    const p = { canvasId: "c1", rev: 4, nodes: 3, edges: 1, ms: 2, dirtyNodes: ["n1"], removedNodes: [] };
    expect(CanvasSavedPayloadSchema.parse(p)).toEqual(p);
    expect(CanvasSavedPayloadSchema.safeParse({ canvasId: "c1", rev: 4, nodes: 3, edges: 1, ms: 2 }).success).toBe(true);
    expect(CanvasSavedPayloadSchema.safeParse({ canvasId: "c1", rev: 4, nodes: 3, edges: 1, ms: 2, dirtyNodes: [1] }).success).toBe(false);
    expect(() => assertPayloadSerializable(p)).not.toThrow();
  });
});

describe("protocol/events", () => {
  it("has the initial catalog; every name passes the name rule; unknown but well-formed names are allowed", () => {
    for (const n of ["command.dispatched", "run.statusChanged", "canvas.saved", "node.statusChanged", "media.urlMinted", "plugin.activated", "docsHub.indexed", "work.pendingChanged", "terminal.entry"]) {
      expect(EVENT_NAMES).toContain(n);
      expect(isKnownEventName(n)).toBe(true);
    }
    for (const n of EVENT_NAMES) expect(() => assertEventName(n)).not.toThrow();
    expect(isKnownEventName("weatherGen.fetched")).toBe(false);
    expect(() => assertEventName("weatherGen.fetched")).not.toThrow();
    expect(codeOf(() => assertEventName("fetched"))).toBe("BAD_EVENT_NAME");
    expect(codeOf(() => assertEventName("Weather.Fetched"))).toBe("BAD_EVENT_NAME");
  });

  it("makeEvent stamps id/ts, copies ctx only when given, and the envelope schema accepts it", () => {
    const e = makeEvent("canvas.saved", { canvasId: "c1", nodes: 3 }, { canvasId: "c1" });
    expect(e.id).toMatch(/^evt_/);
    expect(typeof e.ts).toBe("number");
    expect(e.ctx?.canvasId).toBe("c1");
    expect(e.payload).toEqual({ canvasId: "c1", nodes: 3 });
    expect(EventEnvelopeSchema.safeParse(JSON.parse(JSON.stringify(e))).success).toBe(true);
    expect(Object.keys(makeEvent("canvas.saved", {}))).toEqual(["id", "name", "ts", "payload"]);
  });

  it("accepts plain JSON data, including a compact agent graph", () => {
    expect(() => assertPayloadSerializable({ ok: true, ids: ["a"], nested: { n: 1, none: null } })).not.toThrow();
    expect(() => assertPayloadSerializable({ nodes: [{ id: "n", type: "asset", position: { x: 0, y: 0 }, data: { name: "x" } }], edges: [{ id: "e", source: "a", target: "b" }] })).not.toThrow();
  });

  it("rejects bytes, non-JSON values, React Flow objects and cycles with BAD_PAYLOAD", () => {
    const bad = (payload: unknown) => codeOf(() => assertPayloadSerializable(payload));
    expect(bad({ blob: new Blob(["x"]) })).toBe("BAD_PAYLOAD");
    expect(bad({ buf: new ArrayBuffer(4) })).toBe("BAD_PAYLOAD");
    expect(bad({ deep: [{ bytes: new Uint8Array(2) }] })).toBe("BAD_PAYLOAD");
    expect(bad({ when: new Date() })).toBe("BAD_PAYLOAD");
    expect(bad({ m: new Map() })).toBe("BAD_PAYLOAD");
    expect(bad({ f: () => 1 })).toBe("BAD_PAYLOAD");
    expect(bad({ big: 1n })).toBe("BAD_PAYLOAD");
    expect(bad({ err: new KernelError("X", "y") })).toBe("BAD_PAYLOAD");
    expect(bad({ node: { id: "n", position: { x: 0, y: 0 }, data: {}, measured: { width: 1, height: 1 } } })).toBe("BAD_PAYLOAD");
    expect(bad({ edge: { id: "e", source: "a", target: "b", sourceHandle: "out" } })).toBe("BAD_PAYLOAD");
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.self = cyc;
    expect(() => assertPayloadSerializable(cyc)).toThrowError(/circular/);
  });
});

describe("protocol/media", () => {
  it("handleId is stable, prefix-tagged and never splits nested keys", () => {
    expect(handleId({ src: "blob", key: "poster:genvid:genvid_abc" })).toBe("blob:poster:genvid:genvid_abc");
    expect(handleId({ src: "file", path: "C:\\clips\\a.mp4" })).toBe("file:C:\\clips\\a.mp4");
    expect(handleId({ src: "ephemeral", url: "blob:http://localhost:5173/1" })).toBe("ephemeral:blob:http://localhost:5173/1");
    expect(handleId({ src: "blob", key: "a:b" })).not.toBe(handleId({ src: "file", path: "a:b" }));
  });

  it("schemas validate the three variants and the meta shape (strict: unknown keys fail)", () => {
    expect(MediaHandleSchema.safeParse({ src: "blob", key: "genimg:x" }).success).toBe(true);
    expect(MediaHandleSchema.safeParse({ src: "disk", path: "x" }).success).toBe(false);
    expect(MediaHandleSchema.safeParse({ src: "blob", key: "k", extra: 1 }).success).toBe(false);
    expect(MediaMetaSchema.safeParse({ kind: "video", durationSec: 8, width: 1080, height: 1920, posterKey: "poster:genvid:x" }).success).toBe(true);
    expect(MediaMetaSchema.safeParse({ kind: "audio" }).success).toBe(true); // 2026-09-17: sound rides the pool
    expect(MediaMetaSchema.safeParse({ kind: "text" }).success).toBe(false);
  });
});

describe("protocol/commands", () => {
  it("enforces namespace.verbObject names by code", () => {
    expect(() => assertCommandName("canvas.ingestFiles")).not.toThrow();
    for (const bad of ["ingestFiles", "Canvas.ingest", "canvas.Ingest", "canvas.ingest_files", "a.b.c"]) {
      expect(codeOf(() => assertCommandName(bad))).toBe("BAD_COMMAND_NAME");
    }
  });

  it("invocation and result envelopes round-trip as plain JSON; a result is ok+value or !ok+error, never both", () => {
    const inv = { id: "cmd_1", name: "canvas.undo", params: {}, source: "keyboard", ts: 1, ctx: { nodeId: "n1" } };
    expect(CommandInvocationSchema.parse(JSON.parse(JSON.stringify(inv)))).toEqual(inv);
    expect(CommandInvocationSchema.safeParse({ ...inv, source: "robot" }).success).toBe(false);
    const fail = { id: "cmd_1", ok: false, error: { code: "BAD_PARAMS", message: "x", detail: "y" }, durationMs: 3 };
    expect(CommandResultSchema.parse(fail)).toEqual(fail);
    expect(CommandResultSchema.safeParse({ id: "cmd_1", ok: true, value: 1, durationMs: 0 }).success).toBe(true);
    expect(CommandResultSchema.safeParse({ id: "cmd_1", ok: false, durationMs: 0 }).success).toBe(false);
    expect(CommandResultSchema.safeParse({ id: "cmd_1", ok: true, error: { code: "X", message: "y" }, durationMs: 0 }).success).toBe(false);
  });

  it("describeCommand projects a spec to JSON Schema the palette and MCP can serialize", () => {
    const spec = {
      name: "canvas.addGenerator",
      title: "Add generator",
      description: "Adds an image or video generator at a position.",
      params: z.object({ kind: z.enum(["imageGen", "videoGen"]).describe("which generator"), x: z.number(), y: z.number() }),
      undo: "internal" as const,
      availableWhen: "canvasOpen" as const,
      agentVisible: true,
    };
    const d = describeCommand(spec);
    expect(CommandDescriptorSchema.safeParse(d).success).toBe(true);
    expect(d.paramsSchema).toMatchObject({ type: "object" });
    expect(JSON.stringify(d)).toContain("which generator");
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
  });
});

const GOOD = {
  id: "weather-gen",
  namespace: "weatherGen",
  name: "WeatherGen",
  version: "0.1.0",
  apiVersion: 1,
  contributes: {
    commands: ["weatherGen.fetch"],
    docs: { entry: "docs/index.md", title: "WeatherGen" },
    settings: [{ key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true }],
    nodeTypes: [
      {
        id: "weatherGen",
        name: "Weather",
        category: "generators",
        ports: [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Image" }],
        defaults: { city: "Lahore" },
        agent: { description: "Generates a weather card image for a city." },
        ui: { component: "WeatherGenNode", minimapColor: "#a78bfa" },
      },
    ],
  },
};

describe("protocol/manifests", () => {
  it("accepts a well-formed plugin manifest (trust is NOT a manifest field)", () => {
    expect(PluginManifestSchema.safeParse(GOOD).success).toBe(true);
    expect(parsePluginManifest(GOOD).ok).toBe(true);
    expect(PluginManifestSchema.safeParse({ ...GOOD, trust: "core" }).success).toBe(false);
  });

  it("accepts the optional author and description (Phase 8 consent screen) and rejects wrong types", () => {
    expect(PluginManifestSchema.safeParse({ ...GOOD, author: "Ada Lovelace", description: "A weather card generator." }).success).toBe(true);
    expect(parsePluginManifest({ ...GOOD, author: "Ada Lovelace" }).ok).toBe(true);
    const bad = parsePluginManifest({ ...GOOD, author: 5 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.detail).toMatch(/^author: /m);
  });

  it("names the field and the fix on failure, including nested union branches and the namespace rule", () => {
    const r = parsePluginManifest({ ...GOOD, id: "Weather Gen", apiVersion: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("BAD_MANIFEST");
      expect(r.error.detail).toMatch(/^id: .*kebab-case/m);
      expect(r.error.detail).toMatch(/^apiVersion: .*must be 1/m);
    }
    const node = GOOD.contributes.nodeTypes[0];
    const cap = parsePluginManifest({ ...GOOD, contributes: { ...GOOD.contributes, nodeTypes: [{ ...node, ports: [{ ...node.ports[0], capacity: 2 }] }] } });
    expect(cap.ok).toBe(false);
    if (!cap.ok) expect(cap.error.detail).toMatch(/ports\.0\.capacity: .*many/);
    const ns = parsePluginManifest({ ...GOOD, contributes: { ...GOOD.contributes, commands: ["weather.fetch"] } });
    expect(ns.ok).toBe(false);
    if (!ns.ok) expect(ns.error.detail).toMatch(/commands\.0: .*weatherGen\./);
  });

  it("is strict about unknown keys, semver, settings cross-field rules and minimapColor", () => {
    expect(PluginManifestSchema.safeParse({ ...GOOD, contributes: { ...GOOD.contributes, nodeType: [] } }).success).toBe(false);
    expect(PluginManifestSchema.safeParse({ ...GOOD, version: "1.2.3garbage" }).success).toBe(false);
    expect(PluginManifestSchema.safeParse({ ...GOOD, version: "1.2.3-beta.1" }).success).toBe(true);
    expect(SettingSpecSchema.safeParse({ key: "k", type: "secret", label: "l", description: "d", default: "x" }).success).toBe(false);
    expect(SettingSpecSchema.safeParse({ key: "k", type: "enum", label: "l", description: "d" }).success).toBe(false);
    expect(SettingSpecSchema.safeParse({ key: "k", type: "enum", label: "l", description: "d", options: ["a"] }).success).toBe(true);
    const node = GOOD.contributes.nodeTypes[0];
    expect(NodeTypeManifestSchema.safeParse({ ...node, ui: { component: "X", minimapColor: { fromData: "avgColor", fallback: "#4a4a55" } } }).success).toBe(true);
    expect(NodeTypeManifestSchema.safeParse({ ...node, ui: { component: "X", minimapColor: { fromData: "name" } } }).success).toBe(false);
    expect(PluginManifestSchema.safeParse({ ...GOOD, contributes: { settings: [{ key: "k", type: "color", label: "l", description: "d" }] } }).success).toBe(false);
  });
});

describe("protocol schemas: every field is described (agents read the strings)", () => {
  function undescribed(schema: unknown, path = "$"): string[] {
    const out: string[] = [];
    const walk = (node: unknown, p: string) => {
      if (typeof node !== "object" || node === null) return;
      const n = node as Record<string, unknown>;
      for (const [k, v] of Object.entries((n.properties as Record<string, unknown>) ?? {})) {
        const child = v as Record<string, unknown>;
        if (!("description" in child)) out.push(`${p}.${k}`);
        walk(child, `${p}.${k}`);
      }
      if (n.items) walk(n.items, `${p}[]`);
      for (const key of ["anyOf", "oneOf", "allOf"]) {
        const arr = n[key] as unknown[] | undefined;
        if (Array.isArray(arr)) arr.forEach((v, i) => walk(v, `${p}<${key}${i}>`));
      }
    };
    walk(z.toJSONSchema(schema as z.ZodType, { unrepresentable: "any" }), path);
    return out;
  }
  it("PluginManifest, CommandInvocation/Result/Descriptor, EventEnvelope, MediaHandle, MediaMeta, KernelError, the worker wire", () => {
    for (const [name, s] of Object.entries({
      PluginManifestSchema,
      CommandInvocationSchema,
      CommandResultSchema,
      CommandDescriptorSchema,
      EventEnvelopeSchema,
      MediaHandleSchema,
      MediaMetaSchema,
      KernelErrorSchema,
      // the node status standard
      LastRunSchema,
      NodeStatusChangedPayloadSchema,
      CanvasSavedPayloadSchema,
      // Phase 11: the OS-worker protocol + what the webview receives
      WorkerMessageSchema: barrel.WorkerMessageSchema,
      SupervisorEventSchema: barrel.SupervisorEventSchema,
      WorkerMetricsSchema: barrel.WorkerMetricsSchema,
      // the python worker's peaks kind (media standard S6)
      PeaksTaskPayloadSchema: barrel.PeaksTaskPayloadSchema,
      PeaksResultSchema: barrel.PeaksResultSchema,
    })) {
      expect(undescribed(s, name)).toEqual([]);
    }
  });
});

describe("the worker wire's started line (status S2)", () => {
  it("both unions accept { type: 'started', taskId } and refuse extra keys or a missing taskId", () => {
    const line = { type: "started", taskId: "task_1" };
    expect(barrel.WorkerStartedSchema.parse(line)).toEqual(line);
    expect(barrel.WorkerMessageSchema.safeParse(line).success).toBe(true);
    expect(barrel.SupervisorEventSchema.safeParse(line).success).toBe(true);
    expect(barrel.WorkerMessageSchema.safeParse({ ...line, pct: 1 }).success).toBe(false); // strict
    expect(barrel.SupervisorEventSchema.safeParse({ type: "started" }).success).toBe(false);
  });
});

describe("the python worker's peaks kind (media standard S6)", () => {
  it("PYTHON_WORKER_KINDS includes peaks, and it runs on the LIGHT lane (never behind a transcription)", () => {
    expect(barrel.PYTHON_WORKER_KINDS).toContain("peaks");
    expect(barrel.PYTHON_LIGHT_KINDS).toContain("peaks");
    expect(barrel.PYTHON_LIGHT_KINDS).not.toContain("transcribe");
    expect(barrel.PYTHON_LIGHT_KINDS).not.toContain("seedFault");
    for (const k of ["frameSheet", "compareImages", "scanVideo", "seedFault"]) expect(barrel.PYTHON_WORKER_KINDS).toContain(k);
    for (const k of barrel.PYTHON_LIGHT_KINDS) expect(barrel.PYTHON_WORKER_KINDS).toContain(k);
  });
  it("the task and the answer are strict: 640 buckets by default, no audio = hasAudio false", () => {
    expect(barrel.PEAKS_WIRE_BUCKETS).toBe(640);
    expect(barrel.PeaksTaskPayloadSchema.safeParse({ path: "c:/a.mp4", buckets: 640 }).success).toBe(true);
    expect(barrel.PeaksTaskPayloadSchema.safeParse({ path: "" }).success).toBe(false);
    expect(barrel.PeaksTaskPayloadSchema.safeParse({ path: "c:/a.mp4", extra: 1 }).success).toBe(false);
    expect(barrel.PeaksResultSchema.safeParse({ peaks: [0, 1], durationSec: 2, hasAudio: true }).success).toBe(true);
    expect(barrel.PeaksResultSchema.safeParse({ peaks: [], durationSec: null, hasAudio: false }).success).toBe(true);
    expect(barrel.PeaksResultSchema.safeParse({ peaks: [], hasAudio: false }).success).toBe(false);
  });
});

describe("protocol barrel", () => {
  it("re-exports every module", () => {
    expect(typeof barrel.newId).toBe("function");
    expect(typeof barrel.KernelError).toBe("function");
    expect(barrel.RUN_STATUSES.length).toBe(6);
    expect(barrel.EVENT_NAMES.length).toBeGreaterThan(10);
    expect(typeof barrel.handleId).toBe("function");
    expect(typeof barrel.assertCommandName).toBe("function");
    expect(typeof barrel.parsePluginManifest).toBe("function");
    expect(typeof barrel.describeCommand).toBe("function");
  });
});
