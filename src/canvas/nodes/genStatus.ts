/**
 * One place that turns a result card's status into what to draw. Pure (no
 * React) so it is testable in Node; both GenImageNode and GenVideoNode call it.
 */
import type { GenStatus } from "../../types";

export interface GenStatusPresentation {
  kind: "queued" | "generating" | "failed" | "cancelled" | "ready";
  /** the big word on the card ("" for ready — the media itself is shown) */
  label: string;
  className: string;
  /** red styling + the error text on the card */
  isError: boolean;
  /** spinner instead of a static icon */
  spin: boolean;
}

export function genStatusPresentation(status: GenStatus, _error?: string): GenStatusPresentation {
  switch (status) {
    case "queued":
      return { kind: "queued", label: "Queued", className: "asset-card genimg generating queued", isError: false, spin: false };
    case "generating":
      return { kind: "generating", label: "Generating…", className: "asset-card genimg generating", isError: false, spin: true };
    case "failed":
      return { kind: "failed", label: "Failed", className: "asset-card genimg genfail", isError: true, spin: false };
    case "cancelled":
      return { kind: "cancelled", label: "Cancelled", className: "asset-card genimg generating queued gencancel", isError: false, spin: false };
    case "ready":
    default:
      return { kind: "ready", label: "", className: "asset-card genimg", isError: false, spin: false };
  }
}
