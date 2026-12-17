/**
 * FP1-2 — the Inspector's commands (spec 2.3): rename, trim, speed, the
 * panel's tab state and fullscreen. Every one is agentVisible (I18). The
 * three that change node data are `undo: "internal"`: their bodies
 * (src/inspector/nodeEdits.ts) snapshot ONCE and only when the value really
 * changes. Live slider values never pass through here — the Inspector keeps
 * them in `useLiveEdit` and dispatches on commit (I19).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { listAdjustTabs } from "../../kernel/registry/inspectorSections";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useLiveEdit } from "../../inspector/liveEdit";
import { mirrorNameToLibrary, mirrorTagsToLibrary, setNodeTags, renameNode, setSpeed, setTrim } from "../../inspector/nodeEdits";
import { isDisplayable } from "../../preview/displayable";
import { SpeedSchema, TrimFieldsSchema } from "../../media/editSchema";
import { reg } from "../define";
import { screenshotNode } from "../../media/screenshot";

const nodeId = z.string().describe("node id (graph.get lists them)");
const TrimOut = z.object({ inSec: z.number(), outSec: z.number() }).nullable().describe("the stored window, or null = the whole clip");

export function registerInspectorCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "node.rename",
      risk: "change",
      title: "Rename node",
      description: "Set a node's display name (the Inspector header; also its Library twin when it has one). One undo step when it actually changed. An empty name clears the override on generators and notes (their name derives from the prompt / first line again); media and result cards keep needing a name.",
      params: z.object({ nodeId, name: z.string().describe("the new name; empty = clear the override (generators and notes only)") }),
      result: z.object({ name: z.string().nullable().describe("the stored override, null = derived"), changed: z.boolean() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId: id, name }) => {
      const r = renameNode(id, name);
      if (r.changed && r.name) await mirrorNameToLibrary(id, r.name);
      return r;
    },
  );

  reg(
    bus,
    {
      name: "node.setTags",
      risk: "change",
      title: "Set tags & categories",
      description: "Set a media card's #tags and / or @categories (each list replaces its predecessor; omit one to keep it). One undo step when something changed; the Library twin of a filed card follows. The Details panel's search box (# tag, @ category).",
      params: z.object({ nodeId, tags: z.array(z.string()).optional().describe("the tags to keep (replaces)"), categories: z.array(z.string()).optional().describe("the categories to keep (replaces)") }),
      result: z.object({ tags: z.array(z.string()), categories: z.array(z.string()), changed: z.boolean() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, tags, categories }) => {
      const r = setNodeTags(id, { tags, categories });
      if (r.changed) mirrorTagsToLibrary(id, r.tags, r.categories);
      return r;
    },
  );

  reg(
    bus,
    {
      name: "trim.set",
      risk: "change",
      title: "Set trim",
      description: "Set a video's playable window (In/Out in seconds of the original clip); playback and (later) export loop inside it, the stored bytes never change. Out is clamped to the clip's length; a window covering the whole clip clears the trim. One undo step. Video cards and video assets only.",
      params: TrimFieldsSchema.extend({ nodeId }),
      result: z.object({ trim: TrimOut }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, inSec, outSec }) => {
      try {
        return { trim: setTrim(id, { inSec, outSec }).trim };
      } finally {
        useLiveEdit.getState().clearLive(id); // the gesture is over either way — a REFUSED commit must not leave the preview on a value the store never got (review M1)
      }
    },
  );

  reg(
    bus,
    {
      name: "speed.set",
      risk: "change",
      title: "Set playback speed",
      description: "Set a video's playback speed multiplier (0.1× … 8×; 1 = normal, stored as no override). Preview honours it at once; export will too. One undo step. Video cards and video assets only.",
      params: z.object({ nodeId, speed: SpeedSchema }),
      result: z.object({ speed: z.number() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, speed }) => {
      try {
        return { speed: setSpeed(id, speed).speed };
      } finally {
        useLiveEdit.getState().clearLive(id);
      }
    },
  );

  reg(
    bus,
    {
      name: "inspector.toggle",
      risk: "change",
      title: "Toggle Inspector",
      description: "Open or close the Inspector panel (the selected node's preview at full quality, with its Details / Edit subpanel and the Adjust panel).",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / closed (false); omit to flip") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ open }) => {
      const app = useApp.getState();
      app.setInspectorOpen(open ?? !app.inspectorOpen);
    },
  );

  reg(
    bus,
    {
      name: "inspector.setTab",
      risk: "change",
      title: "Inspector tab",
      description: "Show the Inspector's details block (under the preview) on its Details tab (name, tags, provenance, library metadata) — or the Edit tab when a plugin contributes edit sections (the core trim moved to the canvas timeline, the speed to the Adjust panel). Expands the block.",
      params: z.object({ tab: z.enum(["edit", "details"]).describe("edit | details") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ tab }) => {
      const app = useApp.getState();
      app.setInspectorTab(tab);
      app.setInspectorSub(true);
    },
  );

  reg(
    bus,
    {
      name: "inspector.toggleSub",
      risk: "change",
      title: "Inspector subpanel",
      description: "Expand or collapse the Inspector's details block under the preview (Details, and a plugin's Edit sections).",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / closed (false); omit to flip") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ open }) => {
      const app = useApp.getState();
      app.setInspectorSub(open ?? !app.inspectorSub);
    },
  );

  reg(
    bus,
    {
      name: "inspector.toggleAdjust",
      risk: "change",
      title: "Adjust panel",
      description: "Open or close the colour Adjust panel (left of the Inspector's preview).",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / closed (false); omit to flip") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ open }) => {
      const app = useApp.getState();
      app.setAdjustOpen(open ?? !app.adjustOpen);
    },
  );

  reg(
    bus,
    {
      name: "inspector.reveal",
      risk: "change",
      title: "Show the Inspector",
      description: "Open the Inspector for the selection: sub=true (a double click on a card) also expands the details block under the preview; sub=false (a single click) leaves the block as it was.",
      params: z.object({ sub: z.boolean().describe("true = expand the details block too, false = leave it as it is") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ sub }) => {
      const app = useApp.getState();
      app.setInspectorOpen(true);
      if (sub) app.setInspectorSub(true); // 2026-09-17: the block lives under the preview — a single click no longer hides it
    },
  );

  reg(
    bus,
    {
      name: "media.screenshot",
      risk: "change",
      title: "Take screenshot",
      description: "Save the frame the mounted preview (Inspector or fullscreen) is showing, at the clip's native size, as a NEW image card right of the clip. NOT_READY when the clip is not open in a preview.",
      params: z.object({ nodeId }),
      result: z.object({ newNodeId: z.string(), width: z.number(), height: z.number(), atSec: z.number() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ nodeId }) => screenshotNode(nodeId),
  );

  reg(
    bus,
    {
      name: "inspector.setAdjustTab",
      risk: "change",
      title: "Inspector adjust tab",
      description: "Pick which grading tab the Inspector's Adjust section shows (a registered adjust tab: basic, hsl, … — NOT_FOUND otherwise).",
      params: z.object({ tab: z.string().describe("an adjust tab id from the registry") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ tab }) => {
      const tabs = listAdjustTabs();
      if (!tabs.some((t) => t.id === tab)) throw new KernelError("NOT_FOUND", `No adjust tab "${tab}".`, `Registered: ${tabs.map((t) => t.id).join(", ") || "none"}.`);
      useApp.getState().setAdjustTab(tab);
    },
  );

  reg(
    bus,
    {
      name: "media.fullscreen",
      risk: "change",
      title: "Fullscreen",
      description: "Open a ready media node (an image or video asset, a result card) in the fullscreen viewer — trim and speed apply; Left/Right step through the batch's siblings; Esc, a double-click, the backdrop or the toggle key close it.",
      params: z.object({ nodeId }),
      result: z.object({ nodeId: z.string() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id }) => {
      const n = canvasStore.getState().nodes.find((x) => x.id === id);
      if (!n) throw new KernelError("NOT_FOUND", `No node "${id}" on the open canvas.`, "graph.get lists the node ids.");
      if (!isDisplayable(n)) throw new KernelError("UNSUPPORTED_NODE", `"${id}" cannot be shown fullscreen.`, "Only READY media shows: an image or video asset, or a finished result card — generators and notes have no media.");
      useApp.getState().setFullscreen({ nodeId: id });
      return { nodeId: id };
    },
  );

  reg(
    bus,
    {
      name: "media.exitFullscreen",
      risk: "change",
      title: "Exit fullscreen",
      description: "Close the fullscreen viewer if it is open.",
      params: z.object({}),
      result: z.object({ closed: z.boolean().describe("false when nothing was open") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => {
      const was = useApp.getState().fullscreen !== null;
      if (was) useApp.getState().setFullscreen(null);
      return { closed: was };
    },
  );
}
