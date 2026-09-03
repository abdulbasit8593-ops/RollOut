/**
 * I20 (FP1-1, 1.5): a canvas containing node types whose plugin is disabled
 * or uninstalled must keep working — placeholder rendering, data and edges
 * preserved byte for byte, normal selection/deletion — and re-enabling the
 * plugin restores the real cards. Node-env proof: the component TABLE serves
 * the `default` fallback for unregistered types, the store round-trips the
 * foreign node untouched, and re-registration restores the real component.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";

import { canvasStore } from "../src/state/canvasStore";
import { migrateDoc } from "../src/storage/migrations";
import { getNodeType, minimapColorFor, registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { invalidateNodeTypesTable, nodeTypesTable } from "../src/canvas/nodeComponents";
import { UnknownNode } from "../src/canvas/nodes/UnknownNode";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const FOREIGN = {
  id: "n1",
  type: "weather.stormGen",
  position: { x: 10, y: 20 },
  width: 300,
  height: 200,
  data: { prompt: "hail over the alps", intensity: 11, nested: { keep: ["me", 2] } },
};

const doc = (): CanvasDoc =>
  ({
    schemaVersion: SCHEMA_VERSION,
    id: "c-unknown",
    name: "unknown",
    nodes: [FOREIGN, { id: "a1", type: "asset", position: { x: 400, y: 0 }, data: { kind: "image", status: "ready" } }],
    edges: [{ id: "e1", source: "a1", target: "n1", type: "flow", data: { kind: "ref", deletable: true, tone: "normal" } }],
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: 0,
  }) as unknown as CanvasDoc;

describe("I20 — a missing plugin never breaks a canvas", () => {
  it("the component table serves the `default` placeholder for unregistered types; every registered type keeps its own entry", () => {
    invalidateNodeTypesTable();
    const table = nodeTypesTable();
    expect(table.default).toBe(UnknownNode);
    expect(table["weather.stormGen"]).toBeUndefined(); // React Flow falls back to `default` for it
    expect(table["flow.imageGen"]).toBeDefined();
    expect(table.asset).toBeDefined();
  });

  it("a doc with a foreign type loads + migrates without a crash, data and edges byte-identical; delete works like any node", () => {
    const migrated = migrateDoc(doc());
    expect(migrated.nodes.find((n) => n.id === "n1")).toEqual(FOREIGN); // untouched, width/size included
    canvasStore.getState().loadDoc(migrated);
    const s = () => canvasStore.getState();
    expect(s().nodes.find((n) => n.id === "n1")!.data).toEqual(FOREIGN.data);
    expect(s().edges.find((e) => e.id === "e1")).toBeTruthy(); // the edge to the placeholder is KEPT
    expect(minimapColorFor("weather.stormGen", {})).toBe("#4a4a55"); // neutral grey, never a throw
    // deleting the placeholder is a normal delete (its edge goes with it)
    canvasStore.getState().mutate((d) => ({ nodes: d.nodes.filter((n) => n.id !== "n1"), edges: d.edges.filter((e) => e.target !== "n1") }));
    expect(s().nodes.some((n) => n.id === "n1")).toBe(false);
    expect(s().edges.some((e) => e.id === "e1")).toBe(false);
  });

  it("the table FOLLOWS the kernel registry: a type registered through registerNodeType (the plugin arm path, no ctx, no manual invalidate) reaches React Flow — the first smoke's bug", () => {
    nodeTypesTable(); // the canvas built its table BEFORE the provider plugin activated
    registerNodeType({ id: "probe.late", name: "Late", category: "test", ports: [], defaults: {}, agent: { description: "registered after the table was built" }, ui: { component: "TextNode" } });
    try {
      expect(nodeTypesTable()["probe.late"]).toBeDefined(); // no invalidateNodeTypesTable() call anywhere
    } finally {
      unregisterNodeType("probe.late");
    }
    expect(nodeTypesTable()["probe.late"]).toBeUndefined(); // and removal reaches it too
  });

  it("disable → placeholder, re-enable → restored: unregistering flow.videoGen drops its table entry (default takes over) and re-registering brings the real card back", () => {
    const manifest = getNodeType("flow.videoGen")!;
    unregisterNodeType("flow.videoGen");
    try {
      invalidateNodeTypesTable();
      expect(nodeTypesTable()["flow.videoGen"]).toBeUndefined(); // renders as `default` now
      expect(getNodeType("videoGen")).toBeUndefined(); // the alias died with it — no ghost resolution
    } finally {
      registerNodeType(manifest, { aliases: ["videoGen"] });
    }
    invalidateNodeTypesTable();
    expect(nodeTypesTable()["flow.videoGen"]).toBeDefined(); // the real card is back
    expect(getNodeType("videoGen")?.id).toBe("flow.videoGen");
  });
});
