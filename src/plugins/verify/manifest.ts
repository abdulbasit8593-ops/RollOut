/**
 * The verify plugin's manifest: the checks that judge every arriving take
 * (namespace `check`). No tab — its verdicts show where the takes are. Its
 * checks, store and commands arrive in a later step.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "verify",
  namespace: "check",
  name: "Verify",
  description: "The checks that judge every arriving take: PASS, FAIL, UNSURE or NOT CHECKED, each with its evidence.",
  version: "0.1.0",
  apiVersion: 1,
  contributes: {
    docs: { entry: "docs/index.md", title: "Verify" },
  },
};
