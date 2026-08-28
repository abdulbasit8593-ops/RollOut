import { describe, expect, it } from "vitest";
import { ID_PREFIXES, newId } from "../src/kernel/protocol/ids";
import { KernelError, isKernelErrorLike, toKernelError } from "../src/kernel/protocol/errors";
import {
  GEN_STATUS_TO_RUN_STATUS,
  LEGAL_TRANSITIONS,
  RUN_STATUSES,
  assertTransition,
  isTerminal,
  runStatusFromCard,
} from "../src/kernel/protocol/status";
import { EVENT_NAMES, assertPayloadSerializable, makeEvent } from "../src/kernel/protocol/events";
import { MediaHandleSchema, MediaMetaSchema, handleId } from "../src/kernel/protocol/media";
import { CommandInvocationSchema, CommandResultSchema, assertCommandName } from "../src/kernel/protocol/commands";
import { NodeTypeManifestSchema, PluginManifestSchema, parsePluginManifest } from "../src/kernel/protocol/manifests";
import * as barrel from "../src/kernel/protocol";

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
    expect(JSON.parse(JSON.stringify(e))).toEqual({ code: "CONFIG_MISSING", message: "WeatherGen needs an API key.", detail: "Set it in Settings → Plugins → WeatherGen." });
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
    let code = "";
    try {
      assertTransition("queued", "done");
    } catch (e) {
      code = (e as { code: string }).code;
    }
    expect(code).toBe("BAD_TRANSITION");
    expect(() => assertTransition("queued", "running")).not.toThrow();
  });

  it("maps the five card words and derives interrupted from the Interrupted error string", () => {
    expect(GEN_STATUS_TO_RUN_STATUS).toEqual({ queued: "queued", generating: "running", ready: "done", failed: "failed", cancelled: "cancelled" });
    expect(runStatusFromCard("failed", "Interrupted — the app closed while this was generating.")).toBe("interrupted");
    expect(runStatusFromCard("failed", "NETWORK: Could not reach FlowPilot.")).toBe("failed");
    expect(runStatusFromCard("ready")).toBe("done");
  });
});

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

const GOOD = {
  id: "weather-gen",
  name: "WeatherGen",
  version: "0.1.0",
  apiVersion: 1,
  trust: "core",
  contributes: {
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
    const node = GOOD.contributes.nodeTypes[0];
    expect(NodeTypeManifestSchema.safeParse({ ...node, ports: [{ id: "in", dataType: "image", direction: "in", capacity: 2, label: "x" }] }).success).toBe(false);
    expect(NodeTypeManifestSchema.safeParse({ ...node, ui: { component: "X", minimapColor: { fromData: "avgColor", fallback: "#4a4a55" } } }).success).toBe(true);
    expect(PluginManifestSchema.safeParse({ ...GOOD, contributes: { settings: [{ key: "k", type: "color", label: "l", description: "d" }] } }).success).toBe(false);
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
  });
});
