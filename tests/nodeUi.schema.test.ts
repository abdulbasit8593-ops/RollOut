/**
 * The node standard S1: the manifest `ui` contract (src/kernel/protocol/nodeUi.ts)
 * and the references registerNodeType checks (ui.ports keys, chipsFn).
 * The new fields are optional, so an apiVersion-1 manifest that names only
 * `component` keeps loading.
 */
import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { NodeTypeManifestSchema, parsePluginManifest, type NodeTypeManifest } from "../src/kernel/protocol/manifests";
import { matchesCond, NodeUiSchema, NOTE_IN } from "../src/kernel/protocol/nodeUi";
import * as barrel from "../src/kernel/protocol";
import { getChipsFn, getNodeType, listNodeTypes, registerChipsFn, registerNodeType, unregisterChipsFn, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { PY_NODE_TYPES } from "../src/plugins/python-models/nodeTypes";
import { SEQ_NODE_TYPES } from "../src/plugins/sequence-node/index";

const BASE: NodeTypeManifest = {
  id: "test.card",
  name: "Test card",
  category: "test",
  ports: [NOTE_IN, { id: "in", dataType: "video", direction: "in", capacity: 1, label: "Video" }, { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Video" }],
  defaults: {},
  agent: { description: "a test card" },
  ui: { component: "TestNode" },
};

/** Every field of the contract at once — what a fully standard card declares. */
const FULL_UI: NodeTypeManifest["ui"] = {
  component: "TestLive",
  still: "TestStill",
  size: {
    mode: "switch",
    field: "kind",
    cases: {
      video: { mode: "media", area: 56000, maxLong: 330, minShort: 120, ratio: { fromData: ["width", "height"], aspectField: "aspect", fallback: 0.5625, clamp: [0.4, 2.5] }, pending: { w: 170, h: 236 }, chrome: { bottom: 64 } },
      image: { mode: "buckets", ratio: { fromData: ["width", "height"], fallback: 1 }, buckets: [{ minRatio: 0, w: 172, h: 330 }, { minRatio: 1, w: 272, h: 189 }] },
      note: { mode: "auto", w: 220, minH: 72, maxH: 480 },
    },
    default: { mode: "fixed", w: 300, h: 150 },
  },
  header: { variant: "bar", icon: "Clapperboard", title: "displayName", chips: [{ id: "duration", fromData: "durationSec", format: "duration", tone: "muted" }, { id: "vocals", label: "vocals", when: { field: "vocalsSeparated", truthy: true } }], tone: "default" },
  status: { pill: "always", orphan: "interrupted", verb: "Transcribing", plate: true },
  media: { picture: "poster", hover: "video", wave: false, fit: "contain", grade: true },
  ports: { in: { caption: "Video", click: { command: "gen.addReferenceUploads", nodeParam: "genId", params: { slot: "first" } }, activeWhen: { field: "mode", oneOf: ["frames", 2] }, showFilled: true } },
  badges: ["note", "stack", "like", "pick", "fullscreen"],
  tags: [{ id: "uploaded", label: "uploaded", when: { field: "origin", equals: "upload" } }],
  liveOn: ["select", "hover", "edit"],
  minimapColor: { fromData: "avgColor", fallback: "#4a4a4a" },
};

const ok = (ui: unknown) => NodeTypeManifestSchema.safeParse({ ...BASE, ui }).success;
const refused = (ui: unknown) => {
  const r = NodeTypeManifestSchema.safeParse({ ...BASE, ui });
  return r.success ? "" : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
};

describe("the ui schema", () => {
  it("an apiVersion-1 manifest with only `component` still parses (every new field is optional)", () => {
    expect(ok({ component: "X" })).toBe(true);
    expect(ok({ component: "X", minimapColor: "#fff", dock: { icon: "Image", label: "Img", group: "generate", command: "canvas.addGenerator" } })).toBe(true);
    for (const m of listNodeTypes()) expect(NodeTypeManifestSchema.safeParse(m).success, m.id).toBe(true);
  });

  it("the full contract parses and round-trips unchanged", () => {
    const r = NodeUiSchema.safeParse(FULL_UI);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toEqual(FULL_UI);
  });

  it("refuses typos and impossible values, naming the field", () => {
    expect(refused({ component: "X", sizes: {} })).toMatch(/Unrecognized key/);
    expect(refused({ component: "X", size: { mode: "stretch", w: 1, h: 1 } })).toMatch(/^ui\.size\.mode: size\.mode must be/m);
    expect(refused({ component: "X", size: { mode: "fixed", w: 0, h: 10 } })).toMatch(/^ui\.size\.w:/m);
    expect(refused({ component: "X", size: { mode: "fixed", w: 10.5, h: 10 } })).toMatch(/^ui\.size\.w:/m);
    expect(refused({ component: "X", size: { mode: "media", area: 1, maxLong: 100, minShort: 200, ratio: { fallback: 1 } } })).toMatch(/minShort must not exceed maxLong/);
    expect(refused({ component: "X", size: { mode: "media", area: 1, maxLong: 100, minShort: 20, ratio: { fallback: 1, clamp: [2, 1] } } })).toMatch(/clamp is \[min, max\]/);
    expect(refused({ component: "X", size: { mode: "auto", w: 100, minH: 90, maxH: 80 } })).toMatch(/minH must not exceed maxH/);
    expect(refused({ component: "X", size: { mode: "buckets", ratio: { fallback: 1 }, buckets: [] } })).toMatch(/^ui\.size\.buckets:/m);
    expect(refused({ component: "X", size: { mode: "switch", field: "kind", cases: { a: { mode: "switch", field: "x", cases: {}, default: { mode: "fixed", w: 1, h: 1 } } }, default: { mode: "fixed", w: 1, h: 1 } } })).toMatch(/size\.cases\.a/);
    expect(refused({ component: "X", header: { variant: "floating" } })).toMatch(/^ui\.header\.variant:/m);
    expect(refused({ component: "X", header: { variant: "bar", icon: "clapperboard" } })).toMatch(/PascalCase/);
    expect(refused({ component: "X", header: { variant: "bar", chipsFn: "Model Chip" } })).toMatch(/namespaced id/);
    expect(refused({ component: "X", header: { variant: "bar", chips: [{ id: "c" }] } })).toMatch(/fromData or a label/);
    expect(refused({ component: "X", status: { pill: "sometimes" } })).toMatch(/^ui\.status\.pill:/m);
    expect(refused({ component: "X", status: { pill: "problems", legacy: { field: "status", map: {} } } })).toMatch(/Unrecognized key/); // legacy words are read in useNodeStatus, never mapped by a manifest
    expect(refused({ component: "X", media: { picture: "thumb", hover: "none" } })).toMatch(/^ui\.media\.picture:/m);
    expect(refused({ component: "X", ports: { in: { click: { command: "addRef", nodeParam: "genId" } } } })).toMatch(/namespace\.verbObject/);
    expect(refused({ component: "X", ports: { in: { activeWhen: { field: "mode", equals: "a", truthy: true } } } })).toMatch(/exactly ONE test/);
    expect(refused({ component: "X", ports: { in: { activeWhen: { field: "mode" } } } })).toMatch(/exactly ONE test/);
    expect(refused({ component: "X", badges: ["glow"] })).toMatch(/^ui\.badges\.0:/m);
    expect(refused({ component: "X", liveOn: ["drag"] })).toMatch(/^ui\.liveOn\.0:/m);
  });

  it("an installed plugin's manifest error names the ui field and the fix", () => {
    const r = parsePluginManifest({ id: "weather-gen", namespace: "weatherGen", name: "Weather", version: "0.1.0", apiVersion: 1, contributes: { nodeTypes: [{ ...BASE, id: "weatherGen.card", ui: { component: "X", size: { mode: "fixed", w: -1, h: 10 } } }] } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.detail).toMatch(/nodeTypes\.0\.ui\.size\.w:/);
  });

  it("matchesCond: equals, oneOf, truthy; an absent condition holds", () => {
    expect(matchesCond(undefined, {})).toBe(true);
    expect(matchesCond({ field: "mode", equals: "frames" }, { mode: "frames" })).toBe(true);
    expect(matchesCond({ field: "mode", equals: "frames" }, { mode: "ingredients" })).toBe(false);
    expect(matchesCond({ field: "n", equals: 2 }, { n: "2" })).toBe(false);
    expect(matchesCond({ field: "mode", oneOf: ["a", 2] }, { mode: 2 })).toBe(true);
    expect(matchesCond({ field: "mode", oneOf: ["a", 2] }, { mode: true })).toBe(false);
    expect(matchesCond({ field: "on", truthy: true }, { on: "yes" })).toBe(true);
    expect(matchesCond({ field: "on", truthy: false }, {})).toBe(true);
  });

  it("no bundled type declares a note anchor any more (a text label attaches to nothing); NOTE_IN stays a protocol constant for installed plugins", () => {
    const anchors = [...listNodeTypes(), ...PY_NODE_TYPES, ...SEQ_NODE_TYPES].flatMap((m) => m.ports.filter((p) => p.dataType === "annotation"));
    expect(anchors).toEqual([]);
    expect(NOTE_IN).toMatchObject({ id: "note", dataType: "annotation", direction: "in" });
    expect(barrel.NOTE_IN).toBe(NOTE_IN);
    expect(barrel.NodeUiSchema).toBe(NodeUiSchema);
  });
});

describe("registerNodeType checks the ui references", () => {
  it("refuses a ui.ports key that names no port, with a fix-it message", () => {
    let err: unknown;
    try {
      registerNodeType({ ...BASE, ui: { component: "X", ports: { bogus: { caption: "?" }, in: { caption: "Video" } } } });
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: "BAD_MANIFEST" });
    const detail = String((err as { detail?: string }).detail);
    expect(detail).toMatch(/^ui\.ports\.bogus: "bogus" names no port of this node type \(its ports: note, in, out\)/m);
    expect(detail).toMatch(/declare it under ports first, or fix the key/);
    expect(detail).not.toMatch(/ui\.ports\.in:/);
    expect(getNodeType("test.card")).toBeUndefined();
  });

  it("refuses an unregistered chipsFn until the function is registered; the registry answers getChipsFn", () => {
    const m: NodeTypeManifest = { ...BASE, ui: { component: "X", header: { variant: "bar", chipsFn: "test.chips" } } };
    expect(() => registerNodeType(m)).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST", detail: expect.stringMatching(/ui\.header\.chipsFn: "test\.chips" is not a registered chips function — call registerChipsFn\("test\.chips", fn\)/) }));
    const fn = () => [{ id: "model", label: "Model" }];
    registerChipsFn("test.chips", fn);
    expect(() => registerNodeType(m)).not.toThrow();
    expect(getChipsFn("test.chips")).toBe(fn);
    expect(getChipsFn(undefined)).toBeUndefined();
    unregisterChipsFn("test.chips");
    expect(getChipsFn("test.chips")).toBeUndefined();
    unregisterNodeType("test.card");
  });

  it("a port presented in ui.ports may be an in or an out port; a full manifest registers", () => {
    registerChipsFn("test.chips", () => []);
    expect(() => registerNodeType({ ...BASE, ui: { ...FULL_UI, header: { variant: "bar", chipsFn: "test.chips" }, ports: { out: { caption: "Out" }, note: {} } } })).not.toThrow();
    unregisterNodeType("test.card");
    unregisterChipsFn("test.chips");
  });
});
