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
import { KernelError } from "../../kernel/protocol/errors";
import type { NodeTypeManifest, PortSpec } from "../../kernel/protocol/manifests";
import { registerConnectionPredicate, registerNodeType, unregisterConnectionPredicate, unregisterNodeType } from "../../kernel/registry/nodeTypes";
import type { GenerationProvider, ModelEntry } from "./provider";

const NOTE_IN: PortSpec = { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" };

/** The ACTIVE provider's registered generator type ids — how the kit (catalog
 *  defaults, canvasBuilder) names generators WITHOUT hardcoding a provider
 *  namespace (review: "flow.*" literals inside the agnostic kit). */
const generatorIds: { image?: string; video?: string } = {};
export function generatorTypeId(kind: "image" | "video"): string | undefined {
  return generatorIds[kind];
}

export interface ProviderNodeTypeOptions {
  /** the plugin's manifest namespace — node ids become `<ns>.imageGen` / `<ns>.videoGen` */
  namespace: string;
  image: { defaultModelId: string };
  video: { defaultModelId: string; defaultMode: "frames" | "ingredients"; defaultDuration: number };
  /** retired ids that must keep resolving for ONE version (the v6 bridge) */
  aliases?: { imageGen?: string[]; videoGen?: string[] };
}

const ids = (p: GenerationProvider, kind: "image" | "video") => p.models.filter((m) => m.kind === kind).map((m) => m.id);

/** The manifest's agent-facing model cards: APP ids + capabilities only —
 *  wireId/testModeWireId/ui never leave the provider (nodes.describe shows these). */
const modelCards = (list: ModelEntry[]) => list.map((m) => ({ id: m.id, label: m.label, tier: m.tier as string, capabilities: structuredClone(m.capabilities) as unknown as Record<string, unknown> }));

/** One generator manifest, derived from the provider's catalog. */
export function createGeneratorNodeType(provider: GenerationProvider, kind: "image" | "video", opts: ProviderNodeTypeOptions): NodeTypeManifest {
  const kindModels = provider.models.filter((m) => m.kind === kind);
  const anyFrames = kindModels.some((m) => m.capabilities.frames.first || m.capabilities.frames.last);
  const anyRefs = kindModels.some((m) => m.capabilities.refs.image || m.capabilities.refs.video);
  if (kind === "image") {
    const id = `${opts.namespace}.imageGen`;
    return {
      id,
      name: "Image generator",
      category: "generators",
      ports: [
        NOTE_IN,
        ...(anyRefs ? [{ id: "ref", dataType: "image", direction: "in", capacity: "many", label: "References" } satisfies PortSpec] : []),
        // kernel-owned: only resultEdge writes from a generator (a generator is never a user-drawn source)
        { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Results", system: true },
      ],
      defaults: { prompt: "", model: opts.image.defaultModelId, aspect: "9:16", batch: 1 },
      models: modelCards(kindModels),
      agent: {
        description: "Turns a prompt (plus image references) into N image results. Connect images to `ref`; run it with gen.run.",
        paramsHint: `data.prompt (string), data.model (${ids(provider, "image").join("|")}), data.aspect (16:9|4:3|1:1|3:4|9:16), data.batch (1-4) — set with canvas.setNodeParams.`,
      },
      // FP1-5: the provider's dock button — click adds at the centre, a drag drops where released (canvas.addGenerator takes pos)
      ui: { component: "ImageGenNode", minimapColor: "#a78bfa", dock: { icon: "Image", label: "Image Gen", group: "generate", order: 10, command: "canvas.addGenerator", params: { kind: id }, draggable: true } },
    };
  }
  const videoId = `${opts.namespace}.videoGen`;
  const videoRefPorts: PortSpec[] = anyRefs
    ? [{ id: "ref", dataType: "media", direction: "in", capacity: "many", label: "Ingredients", predicate: `${opts.namespace}.videoRefsAllowed` }]
    : [];
  return {
    id: videoId,
    name: "Video generator",
    category: "generators",
    // a handle-less connection lands on `ref` (the rulebook's videoGen default) — when the provider has one
    ...(anyRefs ? { defaultInPort: "ref" } : {}),
    ports: [
      NOTE_IN,
      ...videoRefPorts,
      ...(anyFrames
        ? [
            { id: "frameFirst", dataType: "image", direction: "in", capacity: 1, label: "First frame", slot: "first" } satisfies PortSpec,
            { id: "frameLast", dataType: "image", direction: "in", capacity: 1, label: "Last frame", slot: "last" } satisfies PortSpec,
          ]
        : []),
      { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Results", system: true },
    ],
    defaults: { prompt: "", videoModel: opts.video.defaultModelId, mode: opts.video.defaultMode, durationSec: opts.video.defaultDuration, batch: 1 },
    models: modelCards(kindModels),
    agent: {
      description: "Turns a prompt (plus references) into N video results. Frames mode: one first-frame and one last-frame image. Ingredients mode: many image references, and video references too on models whose catalog allows them. Run it with gen.run.",
      paramsHint: `data.prompt, data.videoModel (${ids(provider, "video").join("|")}), data.mode (frames|ingredients), data.durationSec (model-dependent), data.batch (1-4) — set with canvas.setNodeParams.`,
    },
    ui: { component: "VideoGenNode", minimapColor: "#2dd4bf", dock: { icon: "Clapperboard", label: "Video Gen", group: "generate", order: 20, command: "canvas.addGenerator", params: { kind: videoId }, draggable: true } },
  };
}

/** Register both generator types for a provider (+ its NAMESPACED video-ref
 *  predicate — two providers never clobber each other's rule, review S9).
 *  The declared default model ids are validated against the catalog HERE,
 *  terminally: a default that misses would make every unknown-model card fall
 *  through to an arbitrary (possibly premium) entry (review S10).
 *  Returns the disposer a deactivating plugin calls. */
export function registerProviderNodeTypes(provider: GenerationProvider, opts: ProviderNodeTypeOptions): () => void {
  for (const [kind, id] of [["image", opts.image.defaultModelId], ["video", opts.video.defaultModelId]] as const) {
    if (!provider.models.some((m) => m.kind === kind && m.id === id)) {
      throw new KernelError("BAD_MANIFEST", `Provider "${provider.id}" declares default ${kind} model "${id}" but its catalog has no such ${kind} model.`, "Fix the default or add the model to models.json — a silent fallback could pick a premium tier.");
    }
  }
  const predicateId = `${opts.namespace}.videoRefsAllowed`;
  // catalog-driven: video refs are legal exactly when the SELECTED model says so, in ingredients mode
  registerConnectionPredicate(predicateId, ({ target, sourceType }) => {
    if (sourceType !== "video") return true;
    const d = target.data as { videoModel?: string; mode?: string };
    const model = provider.models.find((m) => m.id === (d.videoModel ?? opts.video.defaultModelId));
    return (model?.capabilities.refs.video ?? false) && (d.mode ?? opts.video.defaultMode) === "ingredients";
  });
  const image = createGeneratorNodeType(provider, "image", opts);
  const video = createGeneratorNodeType(provider, "video", opts);
  registerNodeType(image, { aliases: opts.aliases?.imageGen });
  registerNodeType(video, { aliases: opts.aliases?.videoGen });
  generatorIds.image = image.id;
  generatorIds.video = video.id;
  return () => {
    unregisterNodeType(image.id);
    unregisterNodeType(video.id);
    unregisterConnectionPredicate(predicateId);
    if (generatorIds.image === image.id) generatorIds.image = undefined;
    if (generatorIds.video === video.id) generatorIds.video = undefined;
  };
}
