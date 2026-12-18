/**
 * Pure summary counts for an imported kit's script (shared between the
 * Document tab and the Storyboard tab).
 */
import type { KitDocumentData } from "./types";

export interface KitScriptSummary {
  spans: number;
  matched: number;
  approved: number;
  openRequests: number;
  takeaway: string;
}

export function kitScriptSummaryOf(kit: KitDocumentData): KitScriptSummary {
  const script = kit.script.replace(/\r\n?/g, "\n");
  const lower = script.toLowerCase();
  let matched = 0;
  let approved = 0;
  for (const sp of kit.spans) {
    if (sp.status === "approved") approved++;
    let ok = false;
    if (typeof sp.start === "number" && typeof sp.end === "number" && sp.start >= 0 && sp.end <= script.length && sp.end > sp.start) {
      ok = true;
    } else if (sp.quote && lower.includes(sp.quote.toLowerCase())) {
      ok = true;
    }
    if (ok) matched++;
  }
  const openRequests = kit.requests.filter((r) => r.status === "new").length;
  return {
    spans: kit.spans.length,
    matched,
    approved,
    openRequests,
    takeaway: kit.analysis?.takeaway?.trim() ?? "",
  };
}
