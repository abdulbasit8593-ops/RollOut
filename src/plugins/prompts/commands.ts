/**
 * The Prompts plugin's commands, registered through ctx.commands (auto-
 * namespaced, source "plugin" when the plugin dispatches them itself).
 * `openPicker` replaces the `promptPicker` request state that used to live in
 * appStore: generators and documents dispatch it, the overlay reads the store.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { requireNode } from "../../commands/defs/canvas";
import { usePrompts } from "./store";
import { sendPromptImageToCanvas } from "./canvasOut";
import { applyPromptToGenerator } from "./applyPrompt";

const Kind = z.enum(["image", "video"]).describe("pre-filter the picker to this medium");
const PickerRequest = z.union([
  z.object({ genId: z.string().describe("the generator whose prompt box receives the pick"), kind: Kind }),
  z.object({ mp: z.object({ docId: z.string().describe("document id"), mpId: z.string().describe("master prompt id") }), kind: Kind }),
]);

export function registerPromptsCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "sendImageToCanvas",
      risk: "change",
      title: "Copy prompt image to canvas",
      description: "Drop one of a prompt's example images onto the open canvas as a ready image card, then show the Canvas tab.",
      params: z.object({
        promptId: z.string().describe("prompt id"),
        imageId: z.string().describe("image id inside one of the prompt versions"),
        versionId: z.string().optional().describe("narrow the search to one version"),
      }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    async ({ promptId, imageId, versionId }) => {
      await usePrompts.getState().init();
      const prompt = usePrompts.getState().prompts[promptId];
      if (!prompt) throw new KernelError("NOT_FOUND", `No prompt "${promptId}".`, "Open the Prompts tab to see prompt ids.");
      const versions = versionId ? prompt.versions.filter((v) => v.id === versionId) : prompt.versions;
      const img = versions.flatMap((v) => v.images).find((i) => i.id === imageId);
      if (!img) throw new KernelError("NOT_FOUND", `Prompt "${promptId}" has no image "${imageId}".`, "Image ids live under the prompt versions.");
      sendPromptImageToCanvas(img, prompt.title);
    },
  );

  ctx.commands.register(
    {
      name: "pickForGenerator",
      risk: "change",
      title: "Apply prompt to generator",
      description: "Replace a generator's prompt with the given text (one undo step).",
      params: z.object({ genId: z.string().describe("imageGen or videoGen node id"), text: z.string().describe("prompt text") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ genId, text }) => {
      const n = requireNode(genId);
      if (n.type !== "flow.imageGen" && n.type !== "flow.videoGen") throw new KernelError("NOT_A_GENERATOR", `Node "${genId}" is a ${n.type ?? "node"}, not a generator.`, "Pass a flow.imageGen or flow.videoGen id.");
      applyPromptToGenerator(genId, text);
    },
  );

  ctx.commands.register(
    {
      name: "openPicker",
      risk: "change",
      title: "Pick a prompt",
      description: "Open the prompt picker for a generator ({ genId, kind }) or a document's master prompt ({ mp: { docId, mpId }, kind }); the pick is applied through prompts.pickForGenerator or docs.setMasterPromptText.",
      params: PickerRequest,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    (req) => usePrompts.getState().openPicker(req),
  );

  ctx.commands.register(
    {
      name: "closePicker",
      risk: "change",
      title: "Close the prompt picker",
      description: "Dismiss the prompt picker without picking.",
      params: z.object({}),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    () => usePrompts.getState().closePicker(),
  );
}
