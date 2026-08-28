/**
 * One place that turns a result card's status into what to draw. Pure (no
 * React) so it is testable in Node; both GenImageNode and GenVideoNode call it
 * and render `icon`/`label`/`className` from it — a future status word needs
 * no JSX edit. The switch is exhaustive (no default): adding a GenStatus word
 * without a branch fails `tsc`.
 */
import type { GenStatus } from "../../types";

export type GenStatusIcon = "clock" | "spinner" | "alert" | "ban" | null;

export interface GenStatusPresentation {
  kind: GenStatus;
  /** the big word on the card ("" for ready — the media itself is shown) */
  label: string;
  className: string;
  icon: GenStatusIcon;
  /** red styling + the error text on the card */
  isError: boolean;
}

export function genStatusPresentation(status: GenStatus): GenStatusPresentation {
  switch (status) {
    case "queued":
      return { kind: "queued", label: "Queued", className: "asset-card genimg generating queued", icon: "clock", isError: false };
    case "generating":
      return { kind: "generating", label: "Generating…", className: "asset-card genimg generating", icon: "spinner", isError: false };
    case "failed":
      return { kind: "failed", label: "Failed", className: "asset-card genimg genfail", icon: "alert", isError: true };
    case "cancelled":
      return { kind: "cancelled", label: "Cancelled", className: "asset-card genimg gencancel", icon: "ban", isError: false };
    case "ready":
      return { kind: "ready", label: "", className: "asset-card genimg", icon: null, isError: false };
  }
}
