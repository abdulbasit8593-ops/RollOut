/**
 * The verify plugin's manifest: the checks that judge every arriving take
 * (namespace `check`). No tab — its verdicts show where the takes are. Its
 * checks and its check.* commands are registered from activate(ctx).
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
    commands: ["check.list", "check.run", "check.verdicts", "check.examples", "check.seed", "check.addExamples", "check.calibrate"],
    docs: { entry: "docs/index.md", title: "Verify" },
  },
};
