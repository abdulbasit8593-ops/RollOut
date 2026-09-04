/**
 * Details / Library — the Inspector section this plugin contributes (FP1-6,
 * replacing the temporary core section of FP1-2): the ref-02 form for a
 * library-backed node (`data.libraryItemId`), or one button — Send to
 * Library (`library.sendNodeToLibrary`) — for finished media not filed yet.
 * Registered through `ctx.inspector.registerSection` with `appliesTo` =
 * media nodes; the plugin leaving takes the section with it.
 */
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { useLibrary } from "./libraryStore";
import { isDisplayable } from "../../preview/displayable";
import { ItemMetaForm } from "./ItemMetaForm";

export function LibraryMetaSection({ nodeId }: { nodeId: string }) {
  const node = useCanvas((s) => s.nodes.find((n) => n.id === nodeId));
  const libId = (node?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
  const item = useLibrary((s) => (libId ? s.items[libId] : undefined));
  if (!node) return null;
  if (item) return <ItemMetaForm item={item} />;
  if (!isDisplayable(node)) return <div className="lib-note">The Library takes finished media — this one is not ready yet.</div>;
  return (
    <div className="library-meta">
      <div className="lib-note">Not in the Library yet.</div>
      <div className="meta-actions">
        <button className="panel-btn" title="File it under Canvas · <this canvas> in the Library (same bytes, one identity)" onClick={() => void run("library.sendNodeToLibrary", { nodeId })}>
          Send to Library
        </button>
      </div>
    </div>
  );
}
