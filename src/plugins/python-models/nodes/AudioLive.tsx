/**
 * The Audio card's LIVE body (the node standard S7): a clip's SOUND on the
 * canvas. Its bytes are its source video's (mirrored media fields — a
 * reference, never a copy); the node shell draws everything else from the
 * manifest (the header and its chips, the persisted waveform with the played
 * part lit while the Inspector plays it, the note badge, the ports).
 * Double-click plays it in the Inspector (the canvas reveals the Inspector for
 * any media card — this card IS media: its out port is `audio`); the
 * Inspector's Audio section edits its trim, speed, volume and mute.
 *
 * Live adds only the card's tooltip over the still's footer line.
 */
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { audioFooter } from "./AudioStill";

export function AudioLive(p: LiveBodyProps) {
  const f = audioFooter(p);
  const name = typeof p.data.name === "string" && p.data.name ? p.data.name : "Audio";
  return (
    <div className="py-audio-live" title={`${name} — double-click to play it in the Inspector`}>
      <div className={`py-audio-foot${f.gone ? " is-gone" : ""}`}>{f.text}</div>
    </div>
  );
}
