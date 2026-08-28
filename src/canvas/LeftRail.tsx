/** Left tools rail — mirror of the right one. First tool: the Lines
 *  navigator, collapsed by default. */
import { ListOrdered } from "lucide-react";
import { useApp } from "../state/appStore";

export function LeftRail() {
  const open = useApp((s) => s.linesOpen);
  return (
    <div className="tools-rail left-rail">
      <button className={`rail-btn ${open ? "on" : ""}`} title="Lines & B-Rolls navigator" onClick={() => useApp.getState().setLinesOpen(!open)}>
        <ListOrdered size={16} />
      </button>
    </div>
  );
}
