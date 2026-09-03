/**
 * The generator node-type FACTORY (FP1-1, spec §3.1): a provider plugin calls
 * `registerProviderNodeTypes(provider, …)` at activation and gets its two
 * generator types — `<namespace>.imageGen` / `<namespace>.videoGen` — whose
 * ports and defaults DERIVE from the provider's models.json capabilities.
 * The UI shells stay the shared ImageGenNode/VideoGenNode components (named
 * in the manifest; the host resolves them), so a new provider ships zero
 * React to get working generators.
 *
 * The rename bridge (F1): the Google provider registers with aliases
 * `imageGen`/`videoGen`, so every pre-v6 document, saved recipe and test
 * fixture keeps resolving for ONE schema version.
 *
 * `videoRefsAllowed` is the one CODE escape hatch a manifest references by id
 * — now catalog-driven: a video reference is legal exactly when the SELECTED
 * model's capabilities say refs.video and the node is in ingredients mode.
 */
import type { NodeTypeManifest, PortSpec } from "../../kernel/protocol/manifests";
import { registerConnectionPredicate, registerNodeType, unregisterNodeType } from "../../kernel/registry/nodeTypes";
import type { GenerationProvider } from "./provider";

const NOTE_IN: PortSpec = { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" };

export interface ProviderNodeTypeOptions {
  /** the plugin's manifest namespace — node ids become `<ns>.imageGen` / `<ns>.videoGen` */
  namespace: string;
  image: { defaultModelId: string };
  video: { defaultModelId: string; defaultMode: "frames" | "ingredients"; defaultDuration: number };
  /** retired ids that must keep resolving for ONE version (the v6 bridge) */
  aliases?: { imageGen?: string[]; videoGen?: string[] };
}

const ids = (p: GenerationProvider, kind: "image" | "video") => p.models.filter((m) => m.kind === kind).map((m) => m.id);

/** One generator manifest, derived from the provider's catalog. */
export function createGeneratorNodeType(provider: GenerationProvider, kind: "image" | "video", opts: ProviderNodeTypeOptions): NodeTypeManifest {
  const kindModels = provider.models.filter((m) => m.kind === kind);
  const anyFrames = kindModels.some((m) => m.capabilities.frames.first || m.capabilities.frames.last);
  const anyRefs = kindModels.some((m) => m.capabilities.refs.image || m.capabilities.refs.video);
  if (kind === "image") {
    return {
      id: `${opts.namespace}.imageGen`,
      name: "Image generator",
      category: "generators",
      ports: [
        NOTE_IN,
        ...(anyRefs ? [{ id: "ref", dataType: "image", direction: "in", capacity: "many", label: "References" } satisfies PortSpec] : []),
        // kernel-owned: only resultEdge writes from a generator (a generator is never a user-drawn source)
        { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Results", system: true },
      ],
      defaults: { prompt: "", model: opts.image.defaultModelId, aspect: "9:16", batch: 1 },
      agent: {
        description: "Turns a prompt (plus image references) into N image results. Connect images to `ref`; run it with gen.run.",
        paramsHint: `data.prompt (string), data.model (${ids(provider, "image").join("|")}), data.aspect (16:9|4:3|1:1|3:4|9:16), data.batch (1-4) — set with canvas.setNodeParams.`,
      },
      ui: { component: "ImageGenNode", minimapColor: "#a78bfa" },
    };
  }
  return {
    id: `${opts.namespace}.videoGen`,
    name: "Video generator",
    category: "generators",
    // a handle-less connection lands on `ref` (the rulebook's videoGen default)
    defaultInPort: "ref",
    ports: [
      NOTE_IN,
      { id: "ref", dataType: "media", direction: "in", capacity: "many", label: "Ingredients", predicate: "videoRefsAllowed" },
      ...(anyFrames
        ? [
            { id: "frameFirst", dataType: "image", direction: "in", capacity: 1, label: "First frame", slot: "first" } satisfies PortSpec,
            { id: "frameLast", dataType: "image", direction: "in", capacity: 1, label: "Last frame", slot: "last" } satisfies PortSpec,
          ]
        : []),
      { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Results", system: true },
    ],
    defaults: { prompt: "", videoModel: opts.video.defaultModelId, mode: opts.video.defaultMode, durationSec: opts.video.defaultDuration, batch: 1 },
    agent: {
      description: "Turns a prompt (plus references) into N video results. Frames mode: one first-frame and one last-frame image. Ingredients mode: many image references, and video references too on models whose catalog allows them. Run it with gen.run.",
      paramsHint: `data.prompt, data.videoModel (${ids(provider, "video").join("|")}), data.mode (frames|ingredients), data.durationSec (model-dependent), data.batch (1-4) — set with canvas.setNodeParams.`,
    },
    ui: { component: "VideoGenNode", minimapColor: "#2dd4bf" },
  };
}

/** Register both generator types for a provider (+ the catalog-driven video-ref
 *  predicate). Returns the disposer a deactivating plugin calls. */
export function registerProviderNodeTypes(provider: GenerationProvider, opts: ProviderNodeTypeOptions): () => void {
  // catalog-driven: video refs are legal exactly when the SELECTED model says so, in ingredients mode
  registerConnectionPredicate("videoRefsAllowed", ({ target, sourceType }) => {
    if (sourceType !== "video") return true;
    const d = target.data as { videoModel?: string; mode?: string };
    const model = provider.models.find((m) => m.id === (d.videoModel ?? opts.video.defaultModelId));
    return (model?.capabilities.refs.video ?? false) && (d.mode ?? opts.video.defaultMode) === "ingredients";
  });
  const image = createGeneratorNodeType(provider, "image", opts);
  const video = createGeneratorNodeType(provider, "video", opts);
  registerNodeType(image, { aliases: opts.aliases?.imageGen });
  registerNodeType(video, { aliases: opts.aliases?.videoGen });
  return () => {
    unregisterNodeType(image.id);
    unregisterNodeType(video.id);
  };
}
