/**
 * The Captions card's LIVE body (the node standard S7): the still's subtitle
 * lines (CaptionsStill.tsx) plus the two actions — Copy SRT (`py.transcriptSrt`
 * to the clipboard) and Save .srt… (`py.exportSrt`, a save dialog) — in the
 * foot. Every action is a command (I18); the body keeps no state.
 */
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy";
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { hasCommand, run } from "../../../commands/ui";
import { useApp } from "../../../state/appStore";
import { CaptionLines, captionsFoot, captionsView } from "./CaptionsStill";

export function CaptionsLive({ id, data }: LiveBodyProps) {
  const v = captionsView(data);
  const copySrt = (e: React.MouseEvent) => {
    e.stopPropagation();
    void run("py.transcriptSrt", { nodeId: id }).then((r) => {
      if (!r.ok) return;
      void navigator.clipboard.writeText((r.value as { srt: string }).srt);
      useApp.getState().toast("Subtitles copied (SRT)");
    });
  };
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <div className="py-cap">
      {v.cues.length > 0 ? <CaptionLines cues={v.cues} /> : <div className="py-cap-empty">No words were recognized.</div>}
      <div className="py-cap-foot is-live" title={v.srtPath ?? undefined}>
        <span className="py-cap-foot-text">{captionsFoot(v)}</span>
        <button className="py-cap-btn nodrag" title="Copy the subtitles as SRT" disabled={v.cues.length === 0} onPointerDown={stop} onClick={copySrt}>
          <CopyIcon size={12} /> Copy
        </button>
        {hasCommand("py.exportSrt") && (
          <button className="py-cap-btn nodrag" title="Save the subtitles as a .srt file…" disabled={v.cues.length === 0} onPointerDown={stop} onClick={(e) => (e.stopPropagation(), void run("py.exportSrt", { nodeId: id }))}>
            <DownloadSimpleIcon size={12} /> Save
          </button>
        )}
      </div>
    </div>
  );
}
