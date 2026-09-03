/**
 * The Google Flow generator node types — `flow.imageGen` / `flow.videoGen` —
 * built by the gen-kit FACTORY from this provider's models.json capabilities.
 * Since the review round they arm from `activate()` (review M2: registration
 * must live and DIE with the plugin — disabling it now really removes the
 * generators, and existing cards render the I20 placeholder), with the old
 * `imageGen`/`videoGen` ids riding along as ALIASES for one schema version
 * (F1): pre-v6 documents, saved recipes and fixtures keep resolving; the v6
 * migration rewrites docs. Registration is idempotent (same manifests, no-op).
 */
import "../../canvas/dataTypes"; // the generator ports use image/media/annotation — register them first
import { registerProviderNodeTypes } from "../gen-kit/nodeTypes";
import { googleFlowProvider } from "./client";

export function armGoogleFlowNodeTypes(): () => void {
  return registerProviderNodeTypes(googleFlowProvider, {
    namespace: "flow",
    image: { defaultModelId: "nano-banana-2" },
    video: { defaultModelId: "veo-3-1", defaultMode: "frames", defaultDuration: 8 },
    aliases: { imageGen: ["imageGen"], videoGen: ["videoGen"] },
  });
}
