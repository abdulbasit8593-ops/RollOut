/**
 * Details / Name & info (every node, order 0): the display-name override
 * (empty = derived), the node type, and what is known about the media —
 * dimensions, length, size (through the Library twin when it has one).
 * Created time shows when a node records one; today none do, so it reads "—"
 * (logged as partial in chapter 17).
 */
import { useEffect, useState } from "react";
import { run } from "../../commands/ui";
import { canvasStore, useCanvas } from "../../state/canvasStore";
import { useLibrary } from "../../library/libraryStore";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { displayName } from "../../canvas/displayName";
import { clipDuration } from "../../media/editSchema";
import { formatDuration } from "../../utils/format";
import { fmtTime } from "./trimSpeed";

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[u]}`;
}

export function NameInfoSection({ nodeId }: { nodeId: string }) {
  const node = useCanvas((s) => s.nodes.find((n) => n.id === nodeId));
  const d = (node?.data ?? {}) as Record<string, unknown> & { name?: string; width?: number; height?: number; createdAt?: number; libraryItemId?: string; durationSec?: number; mediaDurationSec?: number };
  const libSize = useLibrary((s) => (d.libraryItemId ? s.items[d.libraryItemId]?.size : undefined));
  const [draft, setDraft] = useState(d.name ?? "");
  useEffect(() => setDraft(d.name ?? ""), [nodeId, d.name]);
  if (!node) return null;
  const derived = displayName({ id: node.id, type: node.type, data: d }, (id) => canvasStore.getState().nodes.find((n) => n.id === id));
  const manifest = getNodeType(node.type);
  const commit = () => {
    if (draft.trim() === (d.name ?? "").trim()) return;
    void run("node.rename", { nodeId, name: draft });
  };
  const duration = clipDuration(d);
  return (
    <div className="name-info">
      <label className="meta-label">Display name</label>
      <input
        className="meta-input"
        value={draft}
        placeholder={derived.derived ? derived.text : ""}
        title="Empty = the derived name (prompt, file name, first line)"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            commit();
            e.currentTarget.blur();
          } else if (e.key === "Escape") setDraft(d.name ?? "");
        }}
      />
      <div className="meta-facts">
        <div>
          <em>Type</em>
          {manifest?.name ?? node.type} <span className="mono">{node.type}</span>
        </div>
        <div>
          <em>Created</em>
          {typeof d.createdAt === "number" ? new Date(d.createdAt).toLocaleString() : "—"}
        </div>
        <div>
          <em>Size</em>
          {d.width && d.height ? `${d.width}×${d.height}` : "—"}
          {duration ? ` · ${fmtTime(duration)}${d.mediaDurationSec === undefined && d.durationSec ? " (requested)" : ""}` : ""}
          {typeof libSize === "number" ? ` · ${formatBytes(libSize)}` : ""}
        </div>
        {duration && d.durationSec && d.mediaDurationSec !== undefined && Math.abs(d.mediaDurationSec - d.durationSec) > 0.05 ? (
          <div>
            <em>Length</em>
            {formatDuration(d.mediaDurationSec)} real · {formatDuration(d.durationSec)} requested
          </div>
        ) : null}
      </div>
    </div>
  );
}
