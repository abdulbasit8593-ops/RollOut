/** F2 inline rename: a floating bar for the selected node's name.
 *  Enter commits (node + its library twin), Esc or F2 closes. */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../state/appStore";
import { canvasStore, useCanvas } from "../state/canvasStore";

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
    const node = canvasStore.getState().nodes.find((n) => n.id === nodeId);
    canvasStore.getState().updateNodeData(nodeId, { name: val });
    const libId = (node?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
    if (libId) void import("../library/libraryStore").then(({ useLibrary }) => useLibrary.getState().updateItem(libId, { name: val }));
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
