/**
 * The fal plugin's manifest (namespace `fal`): a second generation provider
 * (fal's official queue API). No tab, no node type, no command: it is reached
 * only by a plan that names it. The key is a `secret` setting — the Settings
 * form's secret field ("Replace" → `secrets.set`) is the "Set the fal key"
 * action; it goes to the keychain and nowhere else.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "fal-provider",
  namespace: "fal",
  name: "fal",
  description: "A second generation provider: pictures and clips made through fal's official queue API. Off until you turn it on and set the key.",
  version: "0.1.0",
  apiVersion: 1,
  contributes: {
    settings: [
      { key: "enabled", type: "boolean", label: "Use fal", description: "Turns the fal provider on. A plan that names it can then generate through it; the canvas generators stay on the active provider.", default: false },
      { key: "accountLabel", type: "string", label: "Account label", description: "A name you recognise for the fal account the key belongs to. Shown in the spend records. Empty = not named.", default: "" },
      { key: "apiKey", type: "secret", label: "fal key", description: "The fal API key (Set the fal key). Stored in the keychain; never shown, logged or sent anywhere but fal." },
    ],
    docs: { entry: "docs/index.md", title: "fal" },
  },
};
