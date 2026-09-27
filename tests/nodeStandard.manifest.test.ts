/**
 * The node standard's manifest gate (rebuild step N3): what the shell reads
 * from a manifest must resolve, and the bundled families move onto the shell
 * WHOLE.
 *
 * - every bundled type's `ui.component` (the live body) and `ui.still`
 *   resolve in the host component registry; its header icon is in the
 *   shell's icon table; its chips function is registered;
 * - a bundled type that declares `ui.size` declares `ui.header` and
 *   `ui.status` too (a family moves in one step — size alone would give it a
 *   declared box with no shell);
 * - the types still waiting for their family step are named in
 *   LEGACY_UNTIL_FAMILY — a RATCHET: a listed type that declares its card
 *   fails until the row is removed, and a new bundled type cannot join the
 *   list silently (step R empties it and makes the three fields required);
 * - the React Flow table routes a type to the ONE NodeShell exactly when
 *   `rendersOnShell` (ui.size + ui.header); every other type keeps its
 *   component; `default` is the shell too (its I20 placeholder path).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NodeTypeManifest } from "../src/kernel/protocol/manifests";
import { NOTE_IN } from "../src/kernel/protocol/nodeUi";
import { getChipsFn, registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { nodeComponent, nodeTypesTable, registerNodeComponent } from "../src/canvas/nodeComponents";
import { rendersOnShell } from "../src/canvas/createNode";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { hasNodeIcon, nodeIcon, FALLBACK_NODE_ICON, NODE_ICONS } from "../src/canvas/shell/icons";
import { armBundledNodeTypes, type ArmedBundle } from "./fixtures/bundledNodeTypes";

/**
 * The bundled types whose family step has not moved them onto the shell yet — EMPTY since F5 moved the
 * sequence card (F1 moved the text note, F2a the media card, F2b the results, F3 the generators, F4 the
 * python-models cards). A new bundled type cannot join it silently: step R makes the three fields required.
 */
const LEGACY_UNTIL_FAMILY: readonly string[] = [];

let bundle: ArmedBundle;
beforeAll(async () => {
  bundle = await armBundledNodeTypes();
});
afterAll(async () => {
  await bundle.disarm();
});

describe("every bundled manifest resolves what the shell reads", () => {
  it("the live body, the still body, the header icon and the chips function exist", () => {
    expect(bundle.manifests.length).toBeGreaterThanOrEqual(LEGACY_UNTIL_FAMILY.length);
    for (const m of bundle.manifests) {
      expect(nodeComponent(m.ui.component), `${m.id}: ui.component ${m.ui.component}`).toBeDefined();
      if (m.ui.still) expect(nodeComponent(m.ui.still), `${m.id}: ui.still ${m.ui.still}`).toBeDefined();
      if (m.ui.header?.icon) expect(hasNodeIcon(m.ui.header.icon), `${m.id}: icon ${m.ui.header.icon} is not in src/canvas/shell/icons.ts`).toBe(true);
      if (m.ui.header?.chipsFn) expect(getChipsFn(m.ui.header.chipsFn), `${m.id}: chipsFn ${m.ui.header.chipsFn}`).toBeDefined();
    }
  });

  it("a type that declares its size declares its header and status too (a family moves whole)", () => {
    for (const m of bundle.manifests.filter((x) => x.ui.size)) {
      expect(m.ui.header, `${m.id}: ui.header`).toBeDefined();
      expect(m.ui.status, `${m.id}: ui.status`).toBeDefined();
    }
  });

  it("the legacy list is a ratchet: only listed types may lack their card, and a listed type that declares it must leave the list", () => {
    const ids = bundle.manifests.map((m) => m.id);
    for (const id of LEGACY_UNTIL_FAMILY) expect(ids, `${id} is listed but not registered — remove the row`).toContain(id);
    for (const m of bundle.manifests) {
      const declared = !!m.ui.size && !!m.ui.header && !!m.ui.status;
      if (LEGACY_UNTIL_FAMILY.includes(m.id)) expect(declared, `${m.id} is on the shell now — remove it from LEGACY_UNTIL_FAMILY`).toBe(false);
      else expect(declared, `${m.id} is a new bundled type: declare ui.size, ui.header and ui.status`).toBe(true);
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

  it("ui.size + ui.header → the one NodeShell; size alone or neither → the type's own component; default → the shell's I20 placeholder path", () => {
    const t = nodeTypesTable();
    expect(rendersOnShell(shellType)).toBe(true);
    expect(t["routetest.shell"]).toBe(NodeShell);
    expect(t["routetest.sized"]).toBe(RouteLegacy);
    expect(t["routetest.legacy"]).toBe(RouteLegacy);
    expect(t.default).toBe(NodeShell);
    expect(nodeComponent("UnknownStill"), "the placeholder's still body").toBeDefined();
    expect(nodeComponent("UnknownLive"), "the placeholder's live body").toBeDefined();
  });

  it("the families move one step at a time: a listed type keeps its own component, a moved one (the text note, the media card, the results, the generators, the python cards, the sequence card) reaches the shell", () => {
    const t = nodeTypesTable();
    for (const id of LEGACY_UNTIL_FAMILY) expect(t[id], id).not.toBe(NodeShell);
    for (const id of ["text", "asset", "genImage", "genVideo", "flow.imageGen", "flow.videoGen", "py.audio", "py.transcribe", "py.transcript", "seq.sequence"]) expect(t[id], id).toBe(NodeShell);
  });
});
