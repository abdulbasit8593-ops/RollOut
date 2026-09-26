/**
 * FP3-2 — "everything that happens shows in the Terminal": the log bridge
 * narrates hub events and successful commands into the Terminal, skips the
 * chatter and never loops on its own lines; the ring evicts non-errors first;
 * topics derive from tags; the filters and the read are commands.
 */
import { describe, expect, it, beforeEach } from "vitest";
import { z } from "zod";
import { createEventHub } from "../src/kernel/events/hub";
import { createCommandBus } from "../src/kernel/commands/bus";
import { installLogBridge, narrateAction, narrateEvent, SKIPPED_EVENTS } from "../src/state/logBridge";
import { createTermLog } from "../src/plugins/terminal/log";
import { MAX, topicOf, useTerminal, visibleEntries, termLog } from "../src/plugins/terminal/store";

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  useTerminal.getState().clear();
  useTerminal.getState().setFilter("all");
  useTerminal.getState().setTopic("all");
  useTerminal.getState().setChannel("all");
  useTerminal.getState().setQuery("");
});

describe("narration (pure)", () => {
  it("skips the chatter and the loop; narrates runs, canvas, ingest, plugins, settings (key only), a plugin's own events", () => {
    for (const n of ["terminal.entry", "command.completed", "run.progress", "canvas.changed", "media.urlMinted", "work.pendingChanged"]) {
      expect(SKIPPED_EVENTS.has(n), n).toBe(true);
      expect(narrateEvent({ name: n as never, payload: {} })).toBeNull();
    }
    expect(narrateEvent({ name: "run.finished", payload: { runId: "run_1", kind: "gen.image", status: "done", durationMs: 1200, waitedMs: 30 } })).toMatchObject({ level: "debug", tag: "run" });
    expect(narrateEvent({ name: "run.finished", payload: { runId: "run_1", kind: "gen.image", status: "failed", error: { code: "X", message: "boom" } } })).toMatchObject({ level: "warn", text: expect.stringContaining("boom") });
    expect(narrateEvent({ name: "canvas.opened", payload: { canvasId: "c1", name: "Main", nodes: 4 } })).toMatchObject({ level: "info", tag: "canvas", text: expect.stringContaining('"Main"') });
    expect(narrateEvent({ name: "ingest.probed", payload: { nodeId: "n1", ok: false, ms: 40, error: "decode failed" } })).toMatchObject({ level: "warn", tag: "ingest" });
    expect(narrateEvent({ name: "plugin.failed", payload: { pluginId: "weather", error: { message: "no key" } } })).toMatchObject({ level: "error", tag: "plugins" });
    const s = narrateEvent({ name: "settings.changed", payload: { pluginId: "google-flow-nodes", key: "testMode", value: "SECRET" } });
    expect(s?.text).toBe("google-flow-nodes.testMode changed");
    expect(JSON.stringify(s)).not.toContain("SECRET"); // the key only, never a value (C30)
    expect(narrateEvent({ name: "weather.updated", payload: { city: "Lahore" } })).toMatchObject({ level: "debug", tag: "weather", text: "weather.updated", detail: expect.stringContaining("Lahore") });
  });

  it("a successful command becomes one debug cmd line with source, duration and the bounded params; failures are left to the service", () => {
    const ok = { id: "cmd_1", name: "canvas.addNode", source: "ui" as const, ts: 1, durationMs: 3, ok: true, undo: "internal" as const, params: { kind: "text" }, snapshotted: true };
    expect(narrateAction(ok)).toMatchObject({ level: "debug", tag: "cmd", text: "canvas.addNode · ui · 3 ms · snapshot · undo:internal", detail: expect.stringContaining('"kind": "text"') });
    expect(narrateAction({ ...ok, ok: false, error: { code: "X", message: "m" } })).toBeNull();
  });
});

describe("the bridge on live seams", () => {
  it("hub events and successful commands land in the Terminal with their ctx; terminal.entry never loops; the disposer stops it", async () => {
    const hub = createEventHub();
    const bus = createCommandBus();
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void hub.emit(name as never, payload, ctx) });
    bus.registerCommand({ name: "t.ping", title: "t", description: "for the test", params: z.object({ n: z.number() }), undo: "none", agentVisible: true }, () => ({ pong: true }));
    const off = installLogBridge({ hub, actionLog: bus.actionLog, win: null });
    hub.emit("run.created", { runId: "run_9", kind: "gen.video", label: "clip" }, { runId: "run_9" });
    await flush();
    const runLine = termLog.entries().find((e) => e.tag === "run");
    expect(runLine).toMatchObject({ level: "debug", ctx: { runId: "run_9" } });
    expect(runLine?.text).toContain("gen.video");
    await bus.dispatch("t.ping", { n: 1 });
    await flush();
    const cmd = termLog.entries().find((e) => e.tag === "cmd");
    expect(cmd?.text).toContain("t.ping · ui");
    expect(cmd?.ctx?.commandId).toMatch(/^cmd_/);
    // no loop: every line emits terminal.entry on the SINGLETON hub; on this hub the bridge skips it by name
    const before = termLog.entries().length;
    hub.emit("terminal.entry", { id: 1, level: "info", tag: "x" });
    await flush();
    expect(termLog.entries().length).toBe(before);
    off();
    hub.emit("canvas.opened", { canvasId: "c", name: "after", nodes: 0 });
    await flush();
    expect(termLog.entries().some((e) => e.text.includes("after"))).toBe(false);
  });
});

describe("topics, the ring, the search", () => {
  it("topicOf derives the part of the app from the tag; unknown tags are app", () => {
    expect(topicOf("flow")).toBe("api");
    expect(topicOf("google-flow-nodes")).toBe("api");
    expect(topicOf("agent")).toBe("api");
    expect(topicOf("gen")).toBe("generation");
    expect(topicOf("cmd")).toBe("commands");
    expect(topicOf("run")).toBe("runs");
    expect(topicOf("library")).toBe("library");
    expect(topicOf("docs")).toBe("documents");
    expect(topicOf("studio")).toBe("studio");
    expect(topicOf("worker")).toBe("workers");
    expect(topicOf("settings")).toBe("settings");
    expect(topicOf("whatever")).toBe("app");
  });

  it("the ring holds MAX lines and evicts the OLDEST NON-ERROR first — chatter never pushes an error out (C17)", () => {
    // the ring is termLog's two lanes now (log.ts); the full C17 cases live in terminalLog.test.ts
    expect(MAX).toBe(2500);
    const ring = createTermLog({ schedule: null, time: () => "" });
    ring.push("error", "t", "0");
    for (let i = 1; i < MAX; i++) ring.push("debug", "t", `${i}`);
    expect(ring.entries()).toHaveLength(MAX); // at the cap nothing went yet
    ring.push("debug", "t", "next");
    const after = ring.entries();
    expect(after).toHaveLength(MAX);
    expect(after[0].level).toBe("error"); // the error stayed, the oldest debug went
    expect(after[1].text).toBe("2");
    const allErrors = createTermLog({ schedule: null, time: () => "" });
    for (let i = 0; i < MAX; i++) allErrors.push("error", "t", `${i}`);
    allErrors.push("error", "t", "one more");
    expect(allErrors.entries()[0].text).toBe("1"); // only errors left: the oldest goes
    expect(after[0].topic).toBe("app");
  });

  it("visibleEntries narrows by topic and by a case-insensitive search over text / tag / ids", () => {
    const t = useTerminal.getState();
    t.push("info", "flow", "job J1 accepted", undefined, { runId: "run_a" });
    t.push("warn", "library", "scan slow");
    t.push("debug", "cmd", "canvas.addNode · user · 2 ms", undefined, { commandId: "cmd_7" });
    const s = { ...useTerminal.getState(), entries: termLog.entries() };
    expect(visibleEntries({ ...s, topic: "api" }).map((e) => e.text)).toEqual(["job J1 accepted"]);
    expect(visibleEntries({ ...s, topic: "all", query: "RUN_A" }).map((e) => e.text)).toEqual(["job J1 accepted"]);
    expect(visibleEntries({ ...s, query: "cmd_7" }).map((e) => e.tag)).toEqual(["cmd"]);
    expect(visibleEntries({ ...s, filter: "warn", topic: "library" })).toHaveLength(1);
    expect(visibleEntries({ ...s, topic: "studio" })).toHaveLength(0);
    expect(visibleEntries({ entries: s.entries, filter: "all", channel: "all" })).toHaveLength(3); // the old call shape still works
  });
});
