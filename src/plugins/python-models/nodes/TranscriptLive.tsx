/**
 * The Word-timeline card's LIVE body (the node standard S7): the still's word
 * strip (TranscriptStill.tsx — the same cached bitmap) plus what moves while
 * the card's clip plays on hover:
 *
 * - the played part, the spoken word's block and the cursor over the axis,
 *   and the readout (time · word) — written IMPERATIVELY from the hover clock
 *   (`clocks.hover`, which the shell's CardMedia drives with this card's id
 *   while its hover video plays) by `useClockDom`: no React render per frame,
 *   no 15 Hz state;
 * - Copy SRT (`py.transcriptSrt`, then the clipboard).
 * The poster, the hover video and the fullscreen badge are the shell's.
 */
import { useRef } from "react";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { clocks, type ClockFrame } from "../../../kernel/media/playClock";
import { useClockDom } from "../../../media/useClock";
import { fmtTime } from "../../../inspector/format";
import { useApp } from "../../../state/appStore";
import { run } from "../../../commands/ui";
import { stripDuration, stripFrame } from "./wordStrip";
import { StripAxis, stripData } from "./TranscriptStill";

const pct = (f: number) => `${(f * 100).toFixed(3)}%`;

export function TranscriptLive({ id, data, box }: LiveBodyProps) {
  const strip = stripData(data);
  const dur = stripDuration(strip.words, strip.durationSec);
  const ref = useRef<HTMLDivElement | null>(null);

  // the lit layers follow the hover clock while it names this card; at rest they sit at 0
  useClockDom(clocks.hover, ref, (el: HTMLDivElement, f: Readonly<ClockFrame>) => {
    const t = f.sourceId === id ? f.t : 0;
    const s = stripFrame(strip.words, dur, t);
    const [played, word, cursor, now] = [el.querySelector<HTMLElement>(".py-strip-played"), el.querySelector<HTMLElement>(".py-strip-word"), el.querySelector<HTMLElement>(".py-strip-cursor"), el.parentElement?.querySelector<HTMLElement>(".py-strip-now") ?? null];
    if (played) played.style.width = pct(s.played);
    if (cursor) cursor.style.left = pct(s.played);
    if (word) {
      word.style.display = s.word ? "block" : "none";
      if (s.word) {
        word.style.left = pct(s.word[0]);
        word.style.width = pct(s.word[1]);
      }
    }
    if (now) {
      now.dataset.time = fmtTime(t);
      const text = now.firstChild;
      if (text && text.nodeType === 3) text.nodeValue = s.text;
    }
  });

  const copySrt = (e: React.MouseEvent) => {
    e.stopPropagation();
    void run("py.transcriptSrt", { nodeId: id }).then((r) => {
      if (!r.ok) return;
      void navigator.clipboard.writeText((r.value as { srt: string }).srt);
      useApp.getState().toast("Subtitles copied (SRT)");
    });
  };

  return (
    <>
      <StripAxis nodeId={id} strip={strip} boxW={box.w} />
      <div className="py-strip-lit" ref={ref} aria-hidden>
        <span className="py-strip-played" />
        <span className="py-strip-word" />
        <span className="py-strip-cursor" />
      </div>
      <div className="py-strip-now" data-time={fmtTime(0)} title={`${strip.words.length} words — the lit one is being spoken`}>
        {strip.words.length ? "…" : "no words"}
      </div>
      <button className="py-strip-srt nodrag" title="Copy the subtitles as SRT" onPointerDown={(e) => e.stopPropagation()} onClick={copySrt}>
        <ClosedCaptioningIcon size={12} weight="fill" />
      </button>
    </>
  );
}
