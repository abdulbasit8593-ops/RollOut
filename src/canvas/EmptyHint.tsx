/** Shown on a blank canvas — an empty screen is an invitation to act. */
import { CloudArrowDownIcon } from "@phosphor-icons/react/dist/csr/CloudArrowDown";
import { useApp } from "../state/appStore";
import { useCanvas } from "../state/canvasStore";

export function EmptyHint() {
  const empty = useCanvas((s) => s.nodes.length === 0);
  const pending = useApp((s) => s.queuePending);
  if (!empty || pending > 0) return null;
  return (
    <div className="empty-hint">
      <div>
        <div className="empty-hint-glyph">
          <CloudArrowDownIcon size={34} weight="thin" />
        </div>
        <div className="big">Drop videos or images here</div>
        <div>or add a node from the dock below · press ? for shortcuts</div>
      </div>
    </div>
  );
}
