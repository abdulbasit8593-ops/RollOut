/**
 * The Google Flow generator node types — `flow.imageGen` / `flow.videoGen` —
 * built by the gen-kit FACTORY from this provider's models.json capabilities
 * and registered at module evaluation (the nodeManifests pattern: HMR-safe,
 * armed the moment the plugin module loads, which registerCore's import chain
 * guarantees happens before anything renders). The old `imageGen`/`videoGen`
 * ids ride along as ALIASES for one schema version (F1): pre-v6 documents,
 * saved recipes and fixtures keep resolving; the v6 migration rewrites docs.
 */
import "../../canvas/dataTypes"; // the generator ports use image/media/annotation — register them first
import { registerProviderNodeTypes } from "../gen-kit/nodeTypes";
import { googleFlowProvider } from "./client";

registerProviderNodeTypes(googleFlowProvider, {
  namespace: "flow",
  image: { defaultModelId: "nano-banana-2" },
  video: { defaultModelId: "veo-3-1", defaultMode: "frames", defaultDuration: 8 },
  aliases: { imageGen: ["imageGen"], videoGen: ["videoGen"] },
});
