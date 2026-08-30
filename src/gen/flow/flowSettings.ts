/**
 * The FlowPilot settings section (Phase 7, P7.2.4 — a money path, approved by
 * the user on 2026-08-30). Until now `flowConfig` was an in-memory literal
 * with NO persistence and no UI, and the only engine switch was a one-click
 * chip. Now the four values live as declared settings of the `kernel`
 * pseudo-plugin, persist in `broll-kernel`, are re-applied at boot BEFORE the
 * first job can run, and turning test mode OFF requires typing the confirm
 * word — the warning spells out that real credits are spent (C15).
 */
import type { SettingSpec } from "../../kernel/protocol/manifests";
import { settingsService } from "../../kernel/services/settings";
import { getFlowConfig, setFlowConfig } from "./flowConfig";

export const SPEND_WORD = "SPEND";

export const FLOW_KEYS = ["flowBaseUrl", "flowProjectId", "flowConcurrency", "flowTestMode"] as const;

export const FLOW_SETTINGS: SettingSpec[] = [
  { key: "flowBaseUrl", type: "string", label: "FlowPilot URL", description: "Where the FlowPilot service listens (REST + WebSocket on one port). Unset = http://127.0.0.1:8001.", default: "http://127.0.0.1:8001" },
  { key: "flowProjectId", type: "string", label: "Flow project id", description: "Pin every generation to one Google Flow project. Blank = the project FlowPilot has open.", default: "" },
  { key: "flowConcurrency", type: "number", label: "Concurrent jobs", description: "How many generations run at the same time locally (FlowPilot allows at most 6 in flight). Unset = 2.", default: 2 },
  {
    key: "flowTestMode",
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

/** Push the stored values into flowConfig (idempotent; safe before the settings are registered — defaults then). */
export function applyFlowSettings(): void {
  const get = <T>(key: string, fallback: T): T => {
    try {
      const v = settingsService.get<T>("kernel", key);
      return v === undefined || v === null || (typeof v === "string" && v.length === 0 && typeof fallback !== "string") ? fallback : v;
    } catch {
      return fallback;
    }
  };
  const cur = getFlowConfig();
  setFlowConfig({
    baseUrl: get("flowBaseUrl", cur.baseUrl) || cur.baseUrl,
    projectId: get("flowProjectId", cur.projectId),
    concurrency: Math.max(1, Math.min(6, Math.round(get("flowConcurrency", cur.concurrency)))),
    testMode: get("flowTestMode", cur.testMode),
  });
}

/** Re-apply whenever a FlowPilot setting changes (the section edits take effect at once). Returns the disposer. */
export function watchFlowSettings(): () => void {
  return settingsService.onChange((pluginId, key) => {
    if (pluginId === "kernel" && (FLOW_KEYS as readonly string[]).includes(key)) applyFlowSettings();
  });
}
