/**
 * The generator node-type FACTORY (FP1-1, spec §3.1): a provider plugin calls
 * `registerProviderNodeTypes(provider, …)` at activation and gets its two
 * generator types — `<namespace>.imageGen` / `<namespace>.videoGen` — whose
 * ports and defaults DERIVE from the provider's models.json capabilities.
 * The card is the node standard's (F3): both kinds declare the SAME card —
 * a fixed 480x212 box with the settings bar INSIDE it, a bar header whose
 * chips come from `gen.modelChip` ("2 running" from the run registry on a
 * generator; the model's label from the ACTIVE provider's catalog on an
 * unfinished result — I15-safe: no model id or label is spelled here), no status pill (a generator stays
 * re-runnable; its runs name the result cards), the note badge, and the
 * reference ports' captions, click commands and mode ghosts. The bodies are
 * the shared core `GeneratorStill` / `GeneratorLive` (named in the
 * manifest; the host resolves them; the kind follows the out port's data
 * type), so a new provider ships zero React to get working generators.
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
import { type NodeUi, type PortUi } from "../../kernel/protocol/nodeUi";
import { getChipsFn, registerChipsFn, registerConnectionPredicate, registerNodeType, unregisterConnectionPredicate, unregisterNodeType } from "../../kernel/registry/nodeTypes";
import type { GenerationProvider, ModelEntry } from "./provider";
import { MODEL_CHIP_ID, modelChips } from "./modelChip";
import { armGeneratorRunFacts } from "./genRuns";

/** The generator card's box: 480x212 — the settings bar along its bottom edge holds every setting AND the library / copy / delete icons. */
export const GENERATOR_BOX = { w: 480, h: 212 } as const;

/** The card a generator of this kind declares (the node standard, F3) — everything but the dock button and the ports' presentation. */
function generatorCard(kind: "image" | "video", ports: Record<string, PortUi>): Omit<NodeUi, "dock" | "minimapColor"> {
  return {
    component: "GeneratorLive",
    still: "GeneratorStill",
    size: { mode: "fixed", w: GENERATOR_BOX.w, h: GENERATOR_BOX.h },
    // no title (a generator needs no name): the large kind icon on the left, "2 running" flush in the right corner;
    // the model is NOT in the header (the owner's call) — it lives in the settings bar, where it is changed
    header: { variant: "bar", icon: kind === "image" ? "Image" : "FilmSlate", title: "none", iconSize: "large", chipsFn: MODEL_CHIP_ID },
    // no pill: a generator is never a run's node (its runs name the result cards), so Run stays clickable; the chips say "2 running"
    status: { pill: "none" },
    // interactive only once SELECTED (or while its prompt is being edited): a hovered generator stays a still card, so
    // passing the pointer over it never grows a text box under it (the typing cursor) or any other control
    liveOn: ["select", "edit"],
    ...(Object.keys(ports).length ? { ports } : {}),
  };
}

/** A click on a reference port opens the picker (never React Flow's click-to-connect). */
const refPortUi = (activeWhen?: PortUi["activeWhen"]): PortUi => ({
  icon: "Images",
  click: { command: "gen.addReferenceUploads", nodeParam: "genId" },
  ...(activeWhen ? { activeWhen } : {}),
});
const framePortUi = (slot: "first" | "last"): PortUi => ({
  icon: slot === "first" ? "SkipBack" : "SkipForward",
  click: { command: "gen.setFrameUpload", nodeParam: "genId", params: { slot } },
  activeWhen: { field: "mode", equals: "frames" },
  showFilled: true,
});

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
      ui: {
        ...generatorCard("image", anyRefs ? { ref: refPortUi() } : {}),
        minimapColor: "#a78bfa",
        // FP1-5: the provider's dock button — click adds at the centre, a drag drops where released (canvas.addGenerator takes pos)
        dock: { icon: "Image", label: "Image Gen", group: "generate", order: 10, command: "canvas.addGenerator", params: { kind: id }, draggable: true },
      },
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
    ui: {
      // the mode's other ports are GHOSTS (declared, never mounted): an edge keeps its anchor and nothing moves on a toggle
      ...generatorCard("video", {
        ...(anyRefs ? { ref: refPortUi({ field: "mode", equals: "ingredients" }) } : {}),
        ...(anyFrames ? { frameFirst: framePortUi("first"), frameLast: framePortUi("last") } : {}),
      }),
      minimapColor: "#2dd4bf",
      dock: { icon: "Clapperboard", label: "Video Gen", group: "generate", order: 20, command: "canvas.addGenerator", params: { kind: videoId }, draggable: true },
    },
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
  // the header's chips function: core registers it with the result manifests; a headless arming (a test) may come first.
  // Never unregistered here — the core result cards name it too.
  if (!getChipsFn(MODEL_CHIP_ID)) registerChipsFn(MODEL_CHIP_ID, modelChips);
  registerNodeType(image, { aliases: opts.aliases?.imageGen });
  registerNodeType(video, { aliases: opts.aliases?.videoGen });
  generatorIds.image = image.id;
  generatorIds.video = video.id;
  const offRuns = armGeneratorRunFacts([image.id, video.id]);
  return () => {
    offRuns();
    unregisterNodeType(image.id);
    unregisterNodeType(video.id);
    unregisterConnectionPredicate(predicateId);
    if (generatorIds.image === image.id) generatorIds.image = undefined;
    if (generatorIds.video === video.id) generatorIds.video = undefined;
  };
}
