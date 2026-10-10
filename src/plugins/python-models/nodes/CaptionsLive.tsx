/**
 * The Captions card's LIVE body (the node standard S7): the still's subtitle
 * list (CaptionsStill.tsx), now COMPLETE and scrollable, with a switch
 * between the two readings of the same transcription —
 *
 *   Cues    the subtitle lines (a sentence, a pause, 42 characters or 5 s each)
 *   Words   every word on its own line with the moment it was spoken (1:04.37)
 *
 * — and two menus in the foot: Copy (`py.transcriptSrt`, to the clipboard)
 * and Save (`py.exportSrt`, a save dialog), each offering the captions SRT
 * or the word-by-word SRT. Every action is a command (I18); the switch is
 * this body's own state (`listing`), never the store. The first three lines sit where the still draws
 * them, so a still ↔ live swap moves no letter.
 */
import { useState, type MouseEvent, type PointerEvent } from "react";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy";
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { ChoiceMenu } from "../../../canvas/shell/ChoiceMenu";
import { hasCommand, run } from "../../../commands/ui";
import { useApp } from "../../../state/appStore";
import { CaptionLines, captionsFiles, captionsFoot, captionsView, wordTime } from "./CaptionsStill";

type Listing = "cues" | "words";
const SRT_KINDS: readonly Listing[] = ["cues", "words"];
const SRT_LABEL: Record<Listing, string> = { cues: "Captions (SRT)", words: "Word by word (SRT)" };
/** the live list draws at most this many lines (a two-hour talk has 20,000 words; the files hold them all) */
const MAX_LIVE_LINES = 3000;

export function CaptionsLive({ id, data, popover }: LiveBodyProps) {
  const v = captionsView(data);
  const [listing, setListing] = useState<Listing>("cues");
  const stop = (e: PointerEvent) => e.stopPropagation();
  const copySrt = (words: boolean) =>
    void run("py.transcriptSrt", { nodeId: id, words }).then((r) => {
      if (!r.ok) return;
      void navigator.clipboard.writeText((r.value as { srt: string }).srt);
      useApp.getState().toast(words ? "Word-by-word subtitles copied (SRT)" : "Subtitles copied (SRT)");
    });
  /** Copy ▾ / Save ▾: the two SRT readings in the card's popover */
  const openMenu = (e: MouseEvent<HTMLButtonElement>, act: (words: boolean) => void) => {
    e.stopPropagation();
    popover.open(e.currentTarget, (close) => (
      <ChoiceMenu
        items={SRT_KINDS}
        current={listing}
        label={(k) => SRT_LABEL[k]}
        onPick={(k) => {
          close();
          act(k === "words");
        }}
      />
    ));
  };
  const empty = v.cues.length === 0;
  return (
    <div className="py-cap">
      {empty ? (
        <div className="py-cap-empty">No words were recognized.</div>
      ) : listing === "cues" ? (
        <CaptionLines cues={v.cues} lines={MAX_LIVE_LINES} className="is-live nowheel" />
      ) : (
        <ol className="py-cap-lines is-live is-words nowheel">
          {v.words.slice(0, MAX_LIVE_LINES).map((w, i) => (
            <li key={i} data-t={wordTime(w.start)}>
              {w.text}
            </li>
          ))}
        </ol>
      )}
      <div className="py-cap-foot is-live" title={captionsFiles(v)}>
        {!empty && (
          <span className="py-cap-seg" role="tablist">
            <button className={`nodrag${listing === "cues" ? " on" : ""}`} title="The subtitle cues" onPointerDown={stop} onClick={(e) => (e.stopPropagation(), setListing("cues"))}>
              Cues
            </button>
            <button className={`nodrag${listing === "words" ? " on" : ""}`} title="Every word with the moment it was spoken" onPointerDown={stop} onClick={(e) => (e.stopPropagation(), setListing("words"))}>
              Words
            </button>
          </span>
        )}
        <span className="py-cap-foot-text">{captionsFoot(v)}</span>
        <button className="py-cap-btn nodrag" title="Copy the subtitles as SRT — the captions, or word by word" disabled={empty} onPointerDown={stop} onClick={(e) => openMenu(e, copySrt)}>
          <CopyIcon size={13} /> <CaretDownIcon size={9} aria-hidden />
        </button>
        {hasCommand("py.exportSrt") && (
          <button className="py-cap-btn nodrag" title="Save the subtitles as a .srt file — the captions, or word by word" disabled={empty} onPointerDown={stop} onClick={(e) => openMenu(e, (words) => void run("py.exportSrt", { nodeId: id, words }))}>
            <DownloadSimpleIcon size={13} /> <CaretDownIcon size={9} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
