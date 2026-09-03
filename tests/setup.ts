/**
 * Vitest setup (FP1-1): the generator node types + the provider register from
 * the google-flow-nodes plugin's activate() since the review round (M2 —
 * registration lives and dies with the plugin). In the app the host activates
 * it at boot; tests get the same guarantee by ARMING explicitly here
 * (provider + transport + runtime seam + `flow.imageGen`/`flow.videoGen`
 * manifests + the one-version `imageGen`/`videoGen` aliases), so every suite
 * that creates a generator keeps working without importing the plugin.
 * Each test file runs in its own worker (vitest isolate), so this arms fresh
 * per file; the disposers are irrelevant here.
 */
import { armGoogleFlowProvider } from "../src/plugins/google-flow-nodes/client";
import { armGoogleFlowNodeTypes } from "../src/plugins/google-flow-nodes/nodes";

armGoogleFlowProvider();
armGoogleFlowNodeTypes();
