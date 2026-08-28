/** F2 inline rename: a floating bar for the selected node's name.
 *  Enter commits (node + its library twin), Esc or F2 closes. */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../state/appStore";
import { useCanvas } from "../state/canvasStore";
import { run } from "../commands/ui";

export function RenameBar() {
  const nodeId = useApp((s) => s.renamingNode);
  const name = useCanvas((s) => {
    const n = nodeId ? s.nodes.find((x) => x.id === nodeId) : undefined;
    return ((n?.data as { name?: string } | undefined)?.name ?? "") as string;
  });
  const [val, setVal] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setVal(name);
    ref.current?.focus();
    ref.current?.select();
  }, [nodeId, name]);
  if (!nodeId) return null;
  const commit = () => {
    if (val.trim() && val !== name) void run("canvas.renameNode", { nodeId, name: val }); // renames the Library twin too
    useApp.getState().setRenamingNode(null);
  };
  return (
    <div className="rename-bar">
      <span>Rename</span>
      <input
        ref={ref}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit();
          if (e.key === "Escape" || e.key === "F2") useApp.getState().setRenamingNode(null);
        }}
      />
    </div>
  );
}
