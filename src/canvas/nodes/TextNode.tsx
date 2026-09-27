/**
 * The text note's LIVE body (the node standard, F1): a sticky note whose text
 * attaches to other cards — drag from its `note-out` port (drawn by the
 * shell) onto any card and that card carries the text as extra information.
 *
 * - The text commits through a COMMAND: `canvas.setNodeParams { patch: { text } }`
 *   once per typing pause or on blur (useDraft), so one pause is one undo step
 *   and one action-log row — never a store write per keystroke.
 * - The note is the ONE measured type (`ui.size` auto {w 220, minH 72, maxH 480}):
 *   the textarea grows with its text, the body's root sizes to it, and the
 *   shell measures that root while the card is live and commits the height
 *   (shell/autoHeight.ts: clamped, a background patch, never mid-gesture).
 *   Past maxH the textarea scrolls inside the box.
 * - The still tier is NoteStill.tsx (the same type metrics, so nothing jumps).
 * The shell draws the box, the header ("Text note"), the port and the ring.
 */
import { useLayoutEffect, useRef } from "react";
import { resolveSize } from "../../kernel/registry/nodeGeometry";
import { run } from "../../commands/ui";
import { useDraft } from "../../ui/useDraft";
import type { LiveBodyProps } from "../shell/types";
import { NOTE_PLACEHOLDER } from "./NoteStill";

/** The tallest the textarea may grow before it scrolls: the size rule's maxH minus what sits above the body (pure). */
export function noteMaxBodyH(manifest: LiveBodyProps["manifest"], data: Readonly<Record<string, unknown>>, bodyY: number): number {
  const size = manifest?.ui.size;
  const s = size ? resolveSize(size, data) : null;
  return s && s.mode === "auto" ? Math.max(0, s.maxH - bodyY) : Number.POSITIVE_INFINITY;
}

export function TextNode({ id, data, manifest, body, setEditing }: LiveBodyProps) {
  const text = typeof data.text === "string" ? data.text : "";
  const draft = useDraft(text, (v) => void run("canvas.setNodeParams", { nodeIds: [id], patch: { text: v } }));
  const ref = useRef<HTMLTextAreaElement>(null);
  const maxH = noteMaxBodyH(manifest, data, body.y);

  // the textarea is as tall as its text (up to the box's limit): the body root follows, the shell measures it
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    const full = el.scrollHeight;
    el.style.height = `${Math.min(full, maxH)}px`;
    el.style.overflowY = full > maxH ? "auto" : "hidden";
  }, [draft.draft, maxH]);

  return (
    <div className="note-live">
      <textarea
        ref={ref}
        className="note-text note-input nodrag nowheel"
        placeholder={NOTE_PLACEHOLDER}
        value={draft.draft}
        rows={2}
        spellCheck
        onChange={(e) => draft.onChange(e.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          draft.flush();
          setEditing(false);
        }}
      />
    </div>
  );
}
