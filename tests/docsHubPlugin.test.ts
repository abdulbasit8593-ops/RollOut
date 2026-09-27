/**
 * Phase 8 gate, P8.3 — the Docs Hub PLUGIN: tab + commands on a fresh host,
 * docsHub.indexed with a serializable payload, search through the bus, a
 * disabled plugin's docs excluded (and back after enable), and the renderer:
 * marked tokens → a plain node tree — raw HTML becomes text, never markup.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { KernelError } from "../src/kernel/protocol/errors";
import type { EventEnvelope } from "../src/kernel/protocol/events";
import { createPluginHost } from "../src/kernel/plugins/host";
import type { SettingsAccess } from "../src/kernel/plugins/context";
import { listTabs, resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { resetSettingsSections } from "../src/kernel/registry/settingsSections";
import { resetExecutors } from "../src/kernel/registry/executors";
import { resetThemes } from "../src/kernel/registry/themes";
import * as docsHub from "../src/plugins/docs-hub";
import * as terminal from "../src/plugins/terminal";
import { getDocsHub, resetDocsHub } from "../src/plugins/docs-hub/store";
import { markdownToTree, type MdNode } from "../src/plugins/docs-hub/render";
import { registerCorePlugins } from "../src/plugins/registerCore";

const flush = () => new Promise((r) => setTimeout(r, 0));

const fakeSettings = (): SettingsAccess => ({
  registerSettings: () => {},
  unregisterSettings: () => {},
  get: () => undefined,
  set: async () => {},
  require: () => {
    throw new KernelError("CONFIG_MISSING", "not set");
  },
  onChange: () => () => {},
});

function harness() {
  const bus = createCommandBus();
  const hub = createEventHub({ guardPayloads: true });
  const runs = createRunRegistry({ hub });
  const events: EventEnvelope[] = [];
  hub.on("*", (e) => events.push(e));
  const host = createPluginHost({
    bus,
    hub,
    runs,
    media: createMediaService(),
    settings: fakeSettings(),
    kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  return { bus, hub, host, events };
}

describe("the Docs Hub plugin", () => {
  beforeEach(() => {
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    resetSettingsSections();
    resetExecutors();
    resetThemes();
    resetDocsHub();
  });

  it("activates: the docs-hub tab (order 35, global), three agent-visible commands, docsHub.indexed with a plain payload", async () => {
    const h = harness();
    registerCorePlugins(h.host, [docsHub], new Set());
    await h.host.activateAll();
    await flush();
    expect(listTabs().map((t) => [t.id, t.order, t.scope])).toEqual([["docs-hub", 35, "global"]]);
    for (const n of ["docsHub.search", "docsHub.open", "docsHub.reindex"]) expect(h.bus.getSpec(n), n).toMatchObject({ agentVisible: true, undo: "none" });
    const indexed = h.events.filter((e) => e.name === "docsHub.indexed").at(-1)!;
    expect(indexed.ctx?.pluginId).toBe("docs-hub");
    const payload = indexed.payload as { count: number; groups: { id: string; title: string; pages: number }[] };
    expect(payload.count).toBeGreaterThanOrEqual(15); // 15 handbook pages (workers.md joined in Phase 11) + the hub's own page
    expect(payload.groups.find((g) => g.id === "handbook")).toMatchObject({ title: "Kernel handbook" });
    expect(payload.groups.find((g) => g.id === "docs-hub")).toMatchObject({ title: "Docs Hub", pages: 1 });
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload); // plain data (the guarded hub already enforced it)
  });

  it("search through the bus finds the settings page for 'confirm word'; open selects it and NOT_FOUND names the count", async () => {
    const h = harness();
    registerCorePlugins(h.host, [docsHub], new Set());
    await h.host.activateAll();
    const r = await h.bus.dispatch("docsHub.search", { query: "confirm word" });
    expect(r.ok).toBe(true);
    const hits = (r as { value: { id: string; snippet: string }[] }).value;
    expect(hits[0].id).toBe("handbook:/docs/handbook/settings.md");
    expect(hits[0].snippet.length).toBeGreaterThan(0);
    const open = await h.bus.dispatch("docsHub.open", { id: hits[0].id });
    expect(open.ok).toBe(true);
    expect(getDocsHub().selectedId).toBe("handbook:/docs/handbook/settings.md");
    expect(await h.bus.dispatch("docsHub.open", { id: "nope" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND", detail: expect.stringContaining("documents indexed") } });
  });

  it("a disabled plugin's docs are OUT of the index and come back on enable (the index follows plugin.*)", async () => {
    const h = harness();
    registerCorePlugins(h.host, [terminal, docsHub], new Set());
    await h.host.activateAll();
    await flush();
    const has = () => getDocsHub().entries.some((e) => e.group === "terminal");
    expect(has()).toBe(true);
    await h.host.setEnabled("terminal", false);
    await flush();
    expect(has()).toBe(false);
    expect(getDocsHub().groups.some((g) => g.id === "terminal")).toBe(false);
    await h.host.setEnabled("terminal", true);
    await flush();
    expect(has()).toBe(true);
  });

  it("the default selection is the handbook index and every entry has a title", async () => {
    const h = harness();
    registerCorePlugins(h.host, [docsHub], new Set());
    await h.host.activateAll();
    expect(getDocsHub().selectedId).toBe("handbook:/docs/handbook/index.md");
    for (const e of getDocsHub().entries) expect(e.title.length, e.id).toBeGreaterThan(0);
  });
});

describe("the renderer — marked tokens to a plain tree, no innerHTML anywhere", () => {
  const tags = (nodes: MdNode[]): string[] => nodes.flatMap((n) => (typeof n === "string" ? [] : [n.tag, ...tags(n.children)]));
  const texts = (nodes: MdNode[]): string[] => nodes.flatMap((n) => (typeof n === "string" ? [n] : texts(n.children)));

  it("headings carry slug ids (duplicates suffixed), lists/tables/code/quotes/links map to classed tags", () => {
    const tree = markdownToTree(
      ["# Top", "", "## Words first", "", "## Words first", "", "some `code` and **bold** and [a link](commands.md#x)", "", "- one", "- two", "", "> quoted", "", "```js", "const x = 1;", "```", "", "| A | B |", "| --- | --- |", "| 1 | 2 |"].join("\n"),
    );
    const h1 = tree[0] as Exclude<MdNode, string>;
    expect(h1).toMatchObject({ tag: "h1", props: { id: "top", className: "md-h1" } });
    const h2s = tree.filter((n) => typeof n !== "string" && n.tag === "h2") as Exclude<MdNode, string>[];
    expect(h2s.map((h) => h.props.id)).toEqual(["words-first", "words-first-2"]);
    const all = tags(tree);
    for (const t of ["ul", "li", "blockquote", "pre", "code", "a", "b", "table", "thead", "tbody", "th", "td"]) expect(all, t).toContain(t);
    const link = tree.flatMap((n) => (typeof n === "string" ? [] : [n, ...n.children])).find((n) => typeof n !== "string" && n.tag === "a") as Exclude<MdNode, string>;
    expect(link.props.href).toBe("commands.md#x");
  });

  it("raw HTML becomes visible text — a script tag can never execute", () => {
    const tree = markdownToTree('hello <script>alert("boom")</script> world\n\n<div onclick="x()">block</div>\n');
    expect(tags(tree)).not.toContain("script");
    expect(tags(tree)).not.toContain("div");
    const flat = texts(tree).join("");
    expect(flat).toContain("<script>");
    expect(flat).toContain('<div onclick="x()">');
  });

  it("entities decode and images degrade to their alt text", () => {
    const tree = markdownToTree("a &amp; b — ![poster frame](x.png)\n");
    const flat = texts(tree).join("");
    expect(flat).toContain("a & b");
    expect(flat).toContain("[image: poster frame]");
  });
});
