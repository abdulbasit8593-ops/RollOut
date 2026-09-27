/**
 * The node standard's manifest gate (rebuild step N3): what the shell reads
 * from a manifest must resolve, and the bundled families move onto the shell
 * WHOLE.
 *
 * - every bundled type's `ui.component` (the live body) and `ui.still`
 *   resolve in the host component registry; its header icon is in the
 *   shell's icon table; its chips function is registered;
 * - EVERY bundled type declares `ui.size`, `ui.header` and `ui.status`
 *   (REQUIRED since step R: the families moved one step at a time, F1-F5,
 *   and the legacy list they left is gone — a new bundled type cannot ship
 *   without its card);
 * - the React Flow table routes a type to the ONE NodeShell exactly when
 *   `rendersOnShell` (ui.size + ui.header); any other registered type (an
 *   installed apiVersion-1 node plugin) renders its component inside the
 *   legacy frame; `default` is the shell too (its I20 placeholder path).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NodeTypeManifest } from "../src/kernel/protocol/manifests";
import { NOTE_IN } from "../src/kernel/protocol/nodeUi";
import { getChipsFn, registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { nodeComponent, nodeTypesTable, registerNodeComponent } from "../src/canvas/nodeComponents";
import { rendersOnShell } from "../src/canvas/createNode";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { legacyFramed } from "../src/canvas/shell/LegacyFrame";
import { hasNodeIcon, nodeIcon, FALLBACK_NODE_ICON, NODE_ICONS } from "../src/canvas/shell/icons";
import { armBundledNodeTypes, type ArmedBundle } from "./fixtures/bundledNodeTypes";

let bundle: ArmedBundle;
beforeAll(async () => {
  bundle = await armBundledNodeTypes();
});
afterAll(async () => {
  await bundle.disarm();
});

describe("every bundled manifest resolves what the shell reads", () => {
  it("the live body, the still body, the header icon and the chips function exist", () => {
    expect(bundle.manifests.length).toBeGreaterThanOrEqual(10);
    for (const m of bundle.manifests) {
      expect(nodeComponent(m.ui.component), `${m.id}: ui.component ${m.ui.component}`).toBeDefined();
      if (m.ui.still) expect(nodeComponent(m.ui.still), `${m.id}: ui.still ${m.ui.still}`).toBeDefined();
      if (m.ui.header?.icon) expect(hasNodeIcon(m.ui.header.icon), `${m.id}: icon ${m.ui.header.icon} is not in src/canvas/shell/icons.ts`).toBe(true);
      if (m.ui.header?.chipsFn) expect(getChipsFn(m.ui.header.chipsFn), `${m.id}: chipsFn ${m.ui.header.chipsFn}`).toBeDefined();
    }
  });

  it("EVERY bundled type declares ui.size, ui.header and ui.status (required since step R: no legacy list, no legacy route)", () => {
    for (const m of bundle.manifests) {
      expect(m.ui.size, `${m.id}: ui.size`).toBeDefined();
      expect(m.ui.header, `${m.id}: ui.header`).toBeDefined();
      expect(m.ui.status, `${m.id}: ui.status`).toBeDefined();
      expect(rendersOnShell(m), `${m.id} renders on the shell`).toBe(true);
    }
  });

  it("the icon table resolves every name it lists; an unknown name draws the fallback", () => {
    for (const name of Object.keys(NODE_ICONS)) expect(nodeIcon(name)).toBe(NODE_ICONS[name]);
    expect(nodeIcon("NoSuchIcon")).toBe(FALLBACK_NODE_ICON);
    expect(nodeIcon(undefined)).toBeNull();
  });
});

describe("the React Flow table routes by the manifest", () => {
  const shellType: NodeTypeManifest = {
    id: "routetest.shell",
    name: "Shell",
    category: "test",
    ports: [NOTE_IN],
    defaults: {},
    agent: { description: "a card on the shell" },
    ui: { component: "RouteLive", size: { mode: "fixed", w: 200, h: 100 }, header: { variant: "bar" }, status: { pill: "none" } },
  };
  const sizedOnly: NodeTypeManifest = { ...shellType, id: "routetest.sized", ui: { component: "RouteLegacy", size: { mode: "fixed", w: 200, h: 100 } } };
  const legacy: NodeTypeManifest = { ...shellType, id: "routetest.legacy", ui: { component: "RouteLegacy" } };
  const RouteLegacy = () => null;
  const RouteLive = () => null;
  const offs: (() => void)[] = [];
  beforeAll(() => {
    offs.push(registerNodeComponent("RouteLegacy", RouteLegacy), registerNodeComponent("RouteLive", RouteLive));
    for (const m of [shellType, sizedOnly, legacy]) registerNodeType(m, { replace: true });
  });
  afterAll(() => {
    for (const m of [shellType, sizedOnly, legacy]) unregisterNodeType(m.id);
    for (const off of offs) off();
  });

  it("ui.size + ui.header → the one NodeShell; size alone or neither (an installed apiVersion-1 type) → its component in the legacy frame; default → the shell's I20 placeholder path", () => {
    const t = nodeTypesTable();
    expect(rendersOnShell(shellType)).toBe(true);
    expect(t["routetest.shell"]).toBe(NodeShell);
    expect(t["routetest.sized"]).toBe(legacyFramed(RouteLegacy));
    expect(t["routetest.legacy"]).toBe(legacyFramed(RouteLegacy));
    expect(t["routetest.legacy"]).not.toBe(RouteLegacy); // no legacy component route: nothing draws its own frame, ring or handles
    expect(t.default).toBe(NodeShell);
    expect(nodeComponent("UnknownStill"), "the placeholder's still body").toBeDefined();
    expect(nodeComponent("UnknownLive"), "the placeholder's live body").toBeDefined();
  });

  it("every bundled type reaches the shell (the text note, the media card, the results, the generators, the python cards, the sequence card)", () => {
    const t = nodeTypesTable();
    for (const id of ["text", "asset", "genImage", "genVideo", "flow.imageGen", "flow.videoGen", "py.audio", "py.transcribe", "py.transcript", "seq.sequence"]) expect(t[id], id).toBe(NodeShell);
  });
});
