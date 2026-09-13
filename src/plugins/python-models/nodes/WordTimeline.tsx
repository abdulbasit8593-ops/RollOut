/**
 * The word timeline strip (PY-3): every word as a block on a time axis
 * (start → end over the clip's length); the word spoken at `t` is lit. A
 * pure view — the card feeds it the hover video's time, the Inspector's
 * section the playhead.
 */
import { memo } from "react";
import { fmtTime } from "../../../inspector/format";
import { wordIndexAt, type Word } from "../transcript";

export const WordTimeline = memo(function WordTimeline({ words, durationSec, t, onSeek }: { words: Word[]; durationSec: number; t: number; onSeek?: (sec: number) => void }) {
  const dur = Math.max(durationSec || 0, words.length ? words[words.length - 1].end : 0, 0.001);
  const active = wordIndexAt(words, t);
  const current = active >= 0 ? words[active] : null;
  return (
    <div className="py-words nodrag" title={`${words.length} words — the lit one is being spoken`}>
      <div className="py-words-axis">
        {words.map((w, i) => (
          <span
            key={i}
            className={`py-word${i === active ? " on" : ""}${i < active ? " past" : ""}`}
            style={{ left: `${(w.start / dur) * 100}%`, width: `${Math.max(0.4, ((w.end - w.start) / dur) * 100)}%` }}
            title={`${w.text} · ${fmtTime(w.start)} → ${fmtTime(w.end)}`}
            onClick={onSeek ? () => onSeek(w.start) : undefined}
          />
        ))}
        <span className="py-words-cursor" style={{ left: `${(Math.min(t, dur) / dur) * 100}%` }} />
      </div>
      <div className="py-words-now">
        <span className="py-words-time">{fmtTime(t)}</span>
        <span className="py-words-text ell">{current ? current.text : words.length ? "…" : "no words"}</span>
      </div>
    </div>
  );
});
