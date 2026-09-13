/**
 * The Inspector's Words section (PY-3, Details tab, Word-timeline cards
 * only): the language and the model, every word with its time (click →
 * the preview seeks there through the shared playhead), and the two SRT
 * doors (copy / save).
 */
import { useCanvas } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { usePlayhead } from "../../inspector/liveEdit";
import { fmtTime } from "../../inspector/format";
import { run } from "../../commands/ui";
import { isTauri } from "../../platform/platform";
import { wordIndexAt, type Word } from "./transcript";

export function WordsSection({ nodeId }: { nodeId: string }) {
  const d = useCanvas((s) => s.nodes.find((n) => n.id === nodeId)?.data as { words?: Word[]; language?: string; languageProb?: number; model?: string; device?: string; vocalsSeparated?: boolean } | undefined);
  const t = usePlayhead((s) => s.t);
  if (!d) return null;
  const words = d.words ?? [];
  const active = wordIndexAt(words, t);
  const copy = () =>
    void run("py.transcriptSrt", { nodeId }).then((r) => {
      if (r.ok) {
        void navigator.clipboard.writeText((r.value as { srt: string }).srt);
        useApp.getState().toast("Subtitles copied (SRT)");
      }
    });
  return (
    <div className="py-wordlist-wrap">
      <div className="py-wordlist-facts">
        <span>{d.language ?? "?"}{d.languageProb !== undefined ? ` (${Math.round(d.languageProb * 100)}%)` : ""}</span>
        <span>·</span>
        <span>{d.model ?? "?"}{d.device ? ` on ${d.device}` : ""}</span>
        {d.vocalsSeparated && <span>· vocals separated</span>}
        <span className="grow" />
        <button className="chip-btn" onClick={copy}>
          Copy SRT
        </button>
        {isTauri && (
          <button className="chip-btn" onClick={() => void run("py.exportSrt", { nodeId })}>
            Save .srt…
          </button>
        )}
      </div>
      <div className="py-wordlist">
        {words.map((w, i) => (
          <button key={i} className={`py-wordrow${i === active ? " on" : ""}`} title={`${fmtTime(w.start)} → ${fmtTime(w.end)}${w.prob !== undefined ? ` · ${Math.round(w.prob * 100)}%` : ""}`} onClick={() => usePlayhead.getState().requestSeek(w.start)}>
            <span className="py-wordrow-time">{fmtTime(w.start)}</span>
            <span className="py-wordrow-text">{w.text}</span>
          </button>
        ))}
        {words.length === 0 && <div className="lib-note">No words.</div>}
      </div>
    </div>
  );
}
