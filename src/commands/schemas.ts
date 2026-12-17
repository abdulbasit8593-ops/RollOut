/**
 * Shared zod pieces for the core commands. Every field is described — agents
 * read those strings through describeCommand / commands.list.
 */
import { z } from "zod";
import { LastRunSchema, NODE_STATUSES, RunStatusSchema } from "../kernel/protocol/status";
import { KernelErrorSchema } from "../kernel/protocol/errors";
import { CommandDescriptorSchema } from "../kernel/protocol/commands";

export const PointSchema = z
  .object({ x: z.number().describe("x in canvas (flow) coordinates"), y: z.number().describe("y in canvas (flow) coordinates") })
  .describe("a point in canvas (flow) coordinates");

export const ClientPointSchema = z
  .object({ x: z.number().describe("screen x in CSS pixels"), y: z.number().describe("screen y in CSS pixels") })
  .describe("a point on screen");

export const NodeIdsSchema = z.array(z.string().describe("node id")).min(1).describe("one or more node ids");

export const DroppedFileSchema = z
  .object({
    path: z.string().describe("absolute path (desktop) or blob: URL (browser)"),
    name: z.string().describe("file name with extension"),
    ephemeral: z.boolean().describe("true when the path dies with the session (browser drops)"),
    size: z.number().int().nonnegative().optional().describe("bytes, when known (keys the probe cache with lastModified)"),
    lastModified: z.number().optional().describe("epoch ms, when known"),
  })
  .describe("a file as the platform layer reports it");

export const FrameSpecSchema = z
  .object({
    name: z.string().describe("display name"),
    path: z.string().optional().describe("absolute path when the image is a file"),
    blobKey: z.string().optional().describe("blob-store key when the bytes live in IndexedDB"),
    posterKey: z.string().optional().describe("thumbnail key"),
    width: z.number().optional().describe("pixel width"),
    height: z.number().optional().describe("pixel height"),
  })
  .describe("an image that may not be on the canvas yet");

export const ASPECT_VALUES = ["16:9", "4:3", "1:1", "3:4", "9:16"] as const;

export const GenParamsPatchSchema = z
  .strictObject({
    model: z.string().optional().describe("image model id from the active provider's catalog (nodes.describe lists them); a video model's id is refused (BAD_PARAMS); an id the catalog does not list is priced as not known"),
    aspect: z.enum(ASPECT_VALUES).optional().describe("aspect ratio"),
    batch: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional().describe("results per run"),
    videoModel: z.string().optional().describe("video model id from the active provider's catalog (nodes.describe lists them); an image model's id is refused (BAD_PARAMS); an id the catalog does not list is priced as not known"),
    mode: z.enum(["frames", "ingredients"]).optional().describe("video reference mode"),
    durationSec: z.number().int().min(1).max(30).optional().describe("clip length in seconds"),
    text: z.string().optional().describe("a text label's text (not a generator's prompt — that is canvas.commitPrompt)"),
    name: z.string().optional().describe("card name"),
  })
  .describe("user-settable node settings — never status, genId, batchId, picked or the prompt (canvas.commitPrompt)");

export const CompactNodeSchema = z
  .object({
    id: z.string().describe("node id"),
    type: z.string().describe("node type: asset, flow.imageGen, flow.videoGen, genImage, genVideo, text — plus any plugin-contributed type"),
    position: PointSchema,
    width: z.number().optional().describe("measured or declared width"),
    height: z.number().optional().describe("measured or declared height"),
    selected: z.boolean().optional().describe("true when selected"),
    displayName: z.string().describe("the ONE derived name (FP1-2 displayName(): data.name if set, else prompt / parent generator · n / filename / first text line) — what the Inspector, fullscreen and Navigator show"),
    status: z
      .enum([...NODE_STATUSES, "unknown"])
      .optional()
      .describe("the node's DERIVED status (never a stored word): its active run's (queued / running), else its last outcome's (done / failed / cancelled / interrupted), else idle; unknown = an unreadable outcome. Present on nodes that show a status or ran"),
    lastRun: LastRunSchema.optional().describe("the node's last recorded run outcome (status, when, error text for a failure, note, resultNodeId)"),
    mediaReady: z.boolean().optional().describe("media cards only: the media is usable (it names its bytes, its metadata is read, it is not broken) — wait on this, not on a status word"),
    data: z.record(z.string().describe("field"), z.unknown().describe("value")).describe("whitelisted data fields for the node type"),
    omittedKeys: z.array(z.string().describe("a data key")).optional().describe("the data keys this node has that `data` does not show (names only, never values)"),
  })
  .describe("one node, compact");

export const CompactEdgeSchema = z
  .object({
    id: z.string().describe("edge id"),
    source: z.string().describe("source node id"),
    target: z.string().describe("target node id"),
    kind: z.string().optional().describe("ref, result, link or note"),
    slot: z.string().optional().describe("first or last for a frame-slot reference"),
  })
  .describe("one edge, compact");

export const CompactGraphSchema = z
  .object({
    canvasId: z.string().nullable().describe("open canvas id"),
    name: z.string().describe("canvas name"),
    rev: z.number().describe("store revision (bumps on every persisted-worthy change)"),
    viewport: z
      .object({ x: z.number().describe("pan x"), y: z.number().describe("pan y"), zoom: z.number().describe("zoom factor") })
      .describe("camera"),
    nodes: z.array(CompactNodeSchema).describe("nodes"),
    edges: z.array(CompactEdgeSchema).describe("edges"),
    note: z.string().optional().describe("what the view leaves out (see each node's omittedKeys)"),
    derivedFrom: z
      .object({
        planId: z.string().describe("the plan this canvas is drawn from"),
        section: z.string().optional().describe("the plan's section it shows"),
        builtAt: z.number().describe("when the plan last drew it, epoch ms"),
      })
      .optional()
      .describe("present when the canvas is DRAWN FROM A PLAN: commands that add or remove cards or arrows are refused there (DERIVED_CANVAS) — change the plan (plan.patch) and draw it again (plan.buildCanvas)"),
  })
  .describe("the compact agent view of the open canvas");
export type CompactGraph = z.infer<typeof CompactGraphSchema>;

export const CanvasMetaSchema = z
  .object({
    id: z.string().describe("canvas id"),
    name: z.string().describe("canvas name"),
    updatedAt: z.number().describe("last save, epoch ms"),
    derivedFrom: z
      .object({ planId: z.string().describe("the plan this canvas is drawn from"), section: z.string().optional().describe("the plan's section it shows") })
      .optional()
      .describe("present when the canvas is DRAWN FROM A PLAN: it refuses commands that add or remove cards or arrows (DERIVED_CANVAS) — change the plan instead"),
  })
  .describe("a canvas in the tab strip");

export const WorkspaceListSchema = z
  .object({
    projectId: z.string().nullable().describe("active project id"),
    activeId: z.string().nullable().describe("active canvas id"),
    canvases: z.array(CanvasMetaSchema).describe("canvases of the active project, in tab order"),
  })
  .describe("what the tab strip shows");

export const SystemStatusSchema = z
  .object({
    engine: z.enum(["placeholder", "flow"]).describe("where pixels come from"),
    testMode: z.boolean().describe("the active provider's test mode (cheap tiers forced) — read only"),
    queuePending: z.number().describe("busy counter shown in the status bar"),
    view: z.string().describe("the visible tab"),
    projectOpen: z.boolean().describe("a project is open"),
    canvasOpen: z.boolean().describe("a canvas is open inside that project"),
    commands: z.number().describe("agent-visible command count (what commands.list returns)"),
    commandsTotal: z.number().describe("every registered command, pickers included"),
    schemaVersion: z.number().describe("saved-canvas schema version"),
  })
  .describe("a quick health/status snapshot");

export const RunViewSchema = z
  .object({
    runId: z.string(),
    kind: z.string().describe("gen.image | gen.video | ingest.probe | a plugin kind"),
    label: z.string(),
    pluginId: z.string().optional(),
    nodeId: z.string().optional().describe("the primary card (defaults to nodeIds[0])"),
    nodeIds: z.array(z.string()).describe("every card whose live status this run is (a xN batch = N cards; [] = no card)"),
    canvasId: z.string().optional().describe("the canvas the cards live on, captured at start"),
    projectId: z.string().optional().describe("the open project at creation — how run history scopes (Phase 12)"),
    lane: z.string().optional().describe("the queue it waits in (gen, ingest, worker:<id>)"),
    verb: z.string().optional().describe("the running word (Generating, Transcribing); absent = Running"),
    settles: z.boolean().describe("true = the owner records each card's outcome (lastRun)"),
    commandId: z.string().optional(),
    runKey: z.string().optional().describe("the duplicate-request fingerprint a gen run carries (Phase 12)"),
    unresponsive: z.boolean().optional().describe("stored worker verdict: 3 heartbeats missed (Phase 11 — a flag, never a status)"),
    status: RunStatusSchema,
    error: KernelErrorSchema.optional(),
    createdAt: z.number(),
    startedAt: z.number().optional(),
    endedAt: z.number().optional(),
    progress: z.object({ pct: z.number().optional(), note: z.string().optional() }).optional(),
    cancellable: z.boolean().describe("run.cancel can stop it (ingest probes cannot be)"),
    stalled: z.boolean().describe("running with no signal for 2 min — a flag, not a status"),
    ahead: z.number().optional().describe("queued only: earlier active runs in the same lane"),
  })
  .describe("one kernel run (plain data)");

/** a count per media-scheduler lane (src/kernel/media/scheduler.ts LANES) */
const MediaLanesSchema = z.object({ io: z.number(), encode: z.number(), gpu: z.number(), decode: z.number(), worker: z.number() });

export const KernelSnapshotSchema = z
  .object({
    project: z.object({ id: z.string().nullable(), name: z.string().optional() }),
    canvas: CompactGraphSchema.nullable().describe("graph.get of the open canvas, or null"),
    runs: z.array(RunViewSchema).describe("active runs (finished ones: run.* events / the Activity tab)"),
    engineMode: z.enum(["placeholder", "flow"]),
    testMode: z.boolean(),
    queue: z.object({ running: z.number(), queued: z.number() }),
    pending: z.number().describe("the status-bar busy counter (gen + ingest)"),
    ingest: z.object({ pending: z.number() }),
    media: z
      .object({
        urls: z.number().describe("blob-store keys with a live object URL"),
        blobBytesEstimate: z.number().describe("bytes behind those URLs (+ registered foreign URLs)"),
        foreignUrls: z.number().describe("object URLs minted outside the cache that registered themselves"),
        probeCacheHits: z.number(),
        probeCacheMisses: z.number(),
        urlCacheHits: z.number().describe("URL cache answers from memory (a tab switch adds only these)"),
        urlCacheMisses: z.number().describe("URL cache store reads"),
        activeVideoSlots: z.number().describe("mounted <video> elements right now"),
        peakVideoSlots: z.number(),
        gradeBakeMs: z.number().describe("FP1-3: the last colour-grade LUT bake (ms)"),
        gradeFrameMs: z.number().describe("FP1-3: a moving average of one graded frame's draw (ms)"),
        gradedPosters: z.number().describe("FP1-3: graded thumbnails in the in-memory LRU"),
        gradeContexts: z.number().describe("FP1-3: WebGL contexts the grade pipeline created (≤ 1 by I17)"),
        scheduler: z
          .object({
            queued: MediaLanesSchema.describe("jobs waiting per lane"),
            running: MediaLanesSchema.describe("jobs running per lane"),
            parked: z.number().describe("jobs whose kind has no handler yet"),
            done: z.number(),
            failed: z.number(),
            cancelled: z.number(),
            flushes: z.number().describe("frame flushes that delivered results"),
          })
          .describe("the media scheduler's queue (the HUD's media q)"),
      })
      .describe("the media plane instruments (Phase 5 + the FP1-3 grade budgets)"),
    schemaVersion: z.number(),
    when: z.number().describe("epoch ms"),
  })
  .describe("the one JSON an agent reads to orient (kernel.getSnapshot)");

export const CommandListSchema = z.array(CommandDescriptorSchema).describe("agent-visible command descriptors");

export const SettingsDescriptionSchema = z
  .array(
    z.object({
      pluginId: z.string(),
      pluginName: z.string(),
      specs: z.array(z.record(z.string(), z.unknown())).describe("the SettingSpec list from the manifest (key, type, label, description, required?, default?, options?)"),
      values: z.record(z.string(), z.unknown()).describe("effective non-secret values (stored, else default)"),
      secretsSet: z.record(z.string(), z.boolean()).describe("secret key → whether a value is stored (never the value)"),
    }),
  )
  .describe("what the Settings tab renders (settings.describe)");

export const PortCardSchema = z
  .object({
    id: z.string().describe("handle id — use it as sourceHandle / targetHandle in canvas.connect"),
    direction: z.enum(["in", "out"]).describe("in = target handle, out = source handle"),
    dataType: z.string().describe("data type id (see dataTypes)"),
    capacity: z.union([z.literal(1), z.literal("many")]).describe("1 = the next connection replaces the previous edge"),
    label: z.string(),
    predicate: z.string().optional().describe("a code rule that must also say yes for the target node's settings"),
    resolvesFrom: z.string().optional().describe("the node-data field the concrete type is read from (asset.out: data.kind)"),
  })
  .describe("one connectable port (kernel-owned ports are not listed)");

export const NodeTypeCardSchema = z
  .object({
    id: z.string().describe("node type id (CanvasDoc.nodes[].type)"),
    name: z.string(),
    category: z.string(),
    description: z.string().describe("what this node does"),
    paramsHint: z.string().optional().describe("how to fill node data (canvas.setNodeParams)"),
    defaultInPort: z.string().optional().describe("where a handle-less connection lands; absent = give a targetHandle"),
    defaults: z.record(z.string(), z.unknown()).describe("the node data a fresh node of this type starts with"),
    ports: z.array(PortCardSchema),
    models: z
      .array(
        z.object({
          id: z.string().describe("what data.model / data.videoModel takes (canvas.setNodeParams)"),
          label: z.string(),
          tier: z.string().describe("price grouping: cheap|standard|premium"),
          capabilities: z.record(z.string(), z.unknown()).describe("aspects, durations, frames, refs, maxBatch — what this model accepts"),
        }),
      )
      .optional()
      .describe("a generator's selectable models, from its provider's catalog (FP1-1)"),
  })
  .describe("one node type as an agent should understand it");

export const NodeTypesDescriptionSchema = z
  .object({
    query: z.string().nullable().describe("the filter that was applied (null = everything)"),
    nodeTypes: z.array(NodeTypeCardSchema).describe("matching node types, sorted by id"),
    dataTypes: z
      .array(z.object({ id: z.string(), name: z.string(), description: z.string().optional(), accepts: z.array(z.string()).optional().describe("a union type: the concrete types it stands for") }))
      .describe("the data types the listed ports use (every type when unfiltered)"),
    rules: z.array(z.string()).describe("the connection rules in plain words"),
  })
  .describe("the teaching card: what each node type is and what connects to what (nodes.describe)");
