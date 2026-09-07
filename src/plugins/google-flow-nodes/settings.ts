/**
 * The Google Flow plugin's settings (FP1-1, task 4 — the money path moved
 * WITH the plugin, F14). The four values that were the `kernel` pseudo-
 * plugin's flow* settings now live under this plugin's own namespace
 * (`google-flow-nodes.baseUrl` …), declared in the manifest so the Settings
 * tab renders them; turning test mode OFF still requires typing the confirm
 * word, with the credit warning verbatim (C15).
 *
 * CARRY-OVER (one-time, idempotent): the old values rest under
 * `kernel.flowBaseUrl` etc. in a flat, unversioned store with no migration
 * hook — at activation each value is copied ONLY when the new key has never
 * been written. Exception: a legacy `flowTestMode: false` is NOT carried —
 * copying it would silently re-arm real spending without the confirm word;
 * the user re-types SPEND once instead (the safe direction, logged in ch17).
 */
import type { SettingSpec } from "../../kernel/protocol/manifests";
import { settingsService } from "../../kernel/services/settings";
import { getFlowConfig, setFlowConfig } from "./config";

export const PLUGIN_ID = "google-flow-nodes";
export const SPEND_WORD = "SPEND";

export const GF_KEYS = ["baseUrl", "projectId", "concurrency", "testMode"] as const;

export const GF_SETTINGS: SettingSpec[] = [
  { key: "baseUrl", type: "string", label: "FlowPilot URL", description: "Where the FlowPilot service listens (REST + WebSocket on one port). Unset = http://127.0.0.1:8001.", default: "http://127.0.0.1:8001" },
  { key: "projectId", type: "string", label: "Flow project id", description: "Pin every generation to one Google Flow project. Blank = the project FlowPilot has open.", default: "" },
  { key: "concurrency", type: "number", label: "Concurrent jobs", description: "How many Run clicks are in flight at once. One Run click is ONE job whatever its quantity: a x4 batch is one request that returns four results (FlowPilot allows at most 6 in flight). Unset = 2.", default: 2 },
  {
    key: "testMode",
    type: "boolean",
    label: "Test mode (free models)",
    description: "ON: every request is forced to the free/cheapest tier (Veo 3.1 Lite, Nano Banana 2) whatever the card says — no credits are spent. OFF: the models you pick go on the wire and REAL CREDITS ARE SPENT (Omni Flash = 240 credits per video).",
    default: true,
    dangerous: {
      when: false,
      confirmWord: SPEND_WORD,
      warning: "Turning test mode OFF makes every Run spend real Google Flow credits at the price of the model on the card (Omni Flash: 240 credits per video). Nothing stops a batch of 4 from costing ~1000 credits. Type SPEND to confirm.",
    },
  },
];

/** Push the stored values into the runtime config (idempotent; safe before the settings are registered — defaults then). */
export function applyFlowSettings(): void {
  const get = <T>(key: string, fallback: T): T => {
    try {
      const v = settingsService.get<T>(PLUGIN_ID, key);
      return v === undefined || v === null || (typeof v === "string" && v.length === 0 && typeof fallback !== "string") ? fallback : v;
    } catch {
      return fallback;
    }
  };
  const cur = getFlowConfig();
  setFlowConfig({
    baseUrl: get("baseUrl", cur.baseUrl) || cur.baseUrl,
    projectId: get("projectId", cur.projectId),
    concurrency: Math.max(1, Math.min(6, Math.round(get("concurrency", cur.concurrency)))),
    testMode: get("testMode", cur.testMode),
  });
}

/** Re-apply whenever one of this plugin's settings changes (the section edits take effect at once). Returns the disposer. */
export function watchFlowSettings(): () => void {
  return settingsService.onChange((pluginId, key) => {
    if (pluginId === PLUGIN_ID && (GF_KEYS as readonly string[]).includes(key)) applyFlowSettings();
  });
}

/** The old kernel.flow* → plugin-namespace copy (see the header). Never overwrites, never resurrects spending. */
export async function carryOverLegacyFlowSettings(): Promise<void> {
  const LEGACY: Array<[old: string, next: (typeof GF_KEYS)[number]]> = [
    ["flowBaseUrl", "baseUrl"],
    ["flowProjectId", "projectId"],
    ["flowConcurrency", "concurrency"],
    ["flowTestMode", "testMode"],
  ];
  for (const [oldKey, newKey] of LEGACY) {
    try {
      // raw reads on BOTH sides: the old namespace has no registered specs any
      // more, and a spec-checked get() would fill the new key's default in
      if (settingsService.rawStored(PLUGIN_ID, newKey) !== undefined) continue; // ever written — never overwrite
      const legacy = settingsService.rawStored("kernel", oldKey);
      if (legacy === undefined || legacy === null) continue;
      if (newKey === "testMode" && legacy === false) continue; // never silently re-arm spending
      await settingsService.set(PLUGIN_ID, newKey, legacy);
    } catch {
      /* a carry-over failure must never break activation — defaults apply */
    }
  }
}
