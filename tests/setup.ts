/**
 * Vitest setup (FP1-1): the generator node types are registered by the
 * google-flow-nodes plugin since the v6 rename — in the app, registerCore's
 * import chain arms them before anything renders. Tests get the same
 * guarantee here (provider + transport + `flow.imageGen`/`flow.videoGen`
 * manifests + the one-version `imageGen`/`videoGen` aliases), so every suite
 * that creates a generator keeps working without importing the plugin itself.
 */
import "../src/plugins/google-flow-nodes/nodes";
