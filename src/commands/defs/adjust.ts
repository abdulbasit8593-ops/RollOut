/**
 * FP1-3 — the colour-grade commands (spec 3.5). `adjust.set` takes a
 * deep-partial of AdjustSchema (the single source of truth: describe_command
 * shows every range from it), validated whole; the bodies in
 * src/inspector/nodeEdits.ts snapshot ONCE and only on a real change (the
 * repo forbids undo:"boundary"). Live slider values ride useLiveEdit.adjust
 * and never pass through here — the commit does (I19). `adjust.copy` /
 * `adjust.paste` move a grade between nodes (one snapshot per paste, however
 * many nodes). All agent-visible (I18).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { useLiveEdit } from "../../inspector/liveEdit";
import { adjustClipboardLabels, copyAdjust, hasAdjustClipboard, pasteAdjust, resetAdjust, setAdjust, setAdjustEnabled } from "../../inspector/nodeEdits";
import { AdjustPatchSchema, AdjustSchema } from "../../media/grade/schema";
import { NodeIdsSchema } from "../schemas";
import { reg } from "../define";

const nodeId = z.string().describe("a media node id — an image/video card or asset (graph.get lists them)");
const AdjustOut = AdjustSchema.nullable().describe("the stored grade, or null = identity (nothing stored)");

export function registerAdjustCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "adjust.set",
      risk: "change",
      title: "Set colour grade",
      description: "Change a media node's colour grade with a deep-partial patch: color (temp, tint, saturation), lightness (exposure, contrast, highlight, shadow, whites, blacks, brilliance), effects (sharpen, clarity, particles, fade, vignette, feather — a soft transparent border), hsl.ranges.{red|orange|yellow|green|teal|blue|purple|magenta}.{hue,saturation,brightness}, the enabled flags. Every value is -100…100 (unipolar effects 0…100); 0 = as shot. One undo step per real change; a grade equal to the default (all zeros, enabled, HSL off) is stored as nothing; the preview and (later) export apply the same baked LUT.",
      params: z.object({ nodeId, patch: AdjustPatchSchema }),
      result: z.object({ adjust: AdjustOut }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, patch }) => {
      try {
        return { adjust: setAdjust(id, patch).adjust };
      } finally {
        useLiveEdit.getState().clearLive(id); // the gesture is over either way
      }
    },
  );

  reg(
    bus,
    {
      name: "adjust.reset",
      risk: "change",
      title: "Reset colour grade",
      description: "Reset a media node's grade: one group (color, lightness, effects, hsl — its enable flag is kept) or everything (all, the default). One undo step.",
      params: z.object({ nodeId, group: z.enum(["color", "lightness", "effects", "hsl", "all"]).optional().describe("which group; omit for everything") }),
      result: z.object({ adjust: AdjustOut }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, group }) => {
      try {
        return { adjust: resetAdjust(id, group ?? "all").adjust };
      } finally {
        useLiveEdit.getState().clearLive(id);
      }
    },
  );

  reg(
    bus,
    {
      name: "adjust.setEnabled",
      risk: "change",
      title: "Bypass a grade section",
      description: "Turn the Adjust section or the HSL section on or off without losing its values (the CapCut-style checkbox). One undo step.",
      params: z.object({ nodeId, section: z.enum(["adjust", "hsl"]).describe("adjust = the whole grade; hsl = the selective-colour section"), enabled: z.boolean() }),
      result: z.object({ adjust: AdjustOut }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, section, enabled }) => {
      try {
        return { adjust: setAdjustEnabled(id, section, enabled).adjust };
      } finally {
        useLiveEdit.getState().clearLive(id); // an orphaned override (pointer cancelled mid-drag) must not outlive the next commit
      }
    },
  );

  reg(
    bus,
    {
      name: "adjust.copy",
      risk: "change",
      title: "Copy colour grade",
      description: "Remember a media node's grade (identity counts) so adjust.paste can apply it to other nodes — the WHOLE grade, or with `paths` only those parameters (color.temp, lightness.exposure, effects.vignette, hsl.ranges.blue.hue …; several copies add up). Session-only; nothing changes.",
      params: z.object({ nodeId, paths: z.array(z.string()).optional().describe("parameter paths to copy; omit = the whole grade") }),
      result: z.object({ adjust: AdjustSchema, clipboard: z.union([z.literal("grade"), z.array(z.string())]).describe("what the clipboard now holds") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId: id, paths }) => ({ adjust: copyAdjust(id, undefined, paths), clipboard: adjustClipboardLabels() ?? "grade" }),
  );

  reg(
    bus,
    {
      name: "adjust.paste",
      risk: "change",
      title: "Paste colour grade",
      description: "Apply the copied grade — or the copied parameters over each node's own grade — to these media nodes (EMPTY_CLIPBOARD when nothing was copied). ONE undo step for the whole paste; nodes already carrying that grade are skipped.",
      params: z.object({ nodeIds: NodeIdsSchema }),
      result: z.object({ applied: z.number().describe("how many nodes changed"), adjust: AdjustOut }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeIds }) => {
      try {
        return pasteAdjust(nodeIds);
      } finally {
        for (const id of nodeIds) useLiveEdit.getState().clearLive(id);
      }
    },
  );

  void hasAdjustClipboard; // exported for the Inspector's Paste button state
}
