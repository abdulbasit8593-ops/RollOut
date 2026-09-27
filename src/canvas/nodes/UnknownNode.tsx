/**
 * The I20 placeholder's LIVE body (FP1-1, 1.5; on the node shell since F1):
 * what a node shows, while hovered or selected, when its TYPE has no
 * registered manifest — its plugin is disabled or uninstalled. The shell
 * draws the rest: the node's stored box byte for byte (else 240 x 132), a bar
 * header with the type id, and ports from the handles its stored edges name
 * (`facts.handlesUsed`) so its arrows keep drawing — never connectable, since
 * nothing may connect to an unknown type. The node's data, position, size and
 * edges are only READ; it stays selectable, movable and deletable, and
 * re-enabling the plugin restores the real card on the next table rebuild.
 * The resting card is UnknownStill.tsx.
 */
import { run } from "../../commands/ui";
import type { LiveBodyProps } from "../shell/types";
import { UNKNOWN_HINT } from "./UnknownStill";

export function UnknownLive(_p: LiveBodyProps) {
  return (
    <div className="unknown-body">
      {UNKNOWN_HINT}{" "}
      {/* the spec's LINK to Settings → Plugins (a command, per I18) */}
      <button className="unknown-open nodrag" onClick={() => void run("view.set", { view: "settings" })}>
        Open Settings → Plugins
      </button>
    </div>
  );
}
