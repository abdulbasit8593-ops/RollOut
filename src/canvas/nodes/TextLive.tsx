/**
 * A text label's LIVE body (the node standard): the same handwritten text as
 * the still (TextStill.tsx), and — once the user double-clicks it, or right
 * after it was placed — a textarea in the same metrics to type into.
 *
 * - The textarea sizes itself to its content (`field-sizing: content`), both
 *   ways; the shell measures the body's root while the card is live and
 *   commits the width and height as the card's box (autoHeight.ts) — a
 *   background patch, never mid-gesture.
 * - Typing commits through a COMMAND, `canvas.setNodeParams { patch: { text } }`,
 *   once per typing pause or on blur (useDraft): one pause = one undo step,
 *   never a store write per keystroke.
 * - Leaving an EMPTY label deletes it (`canvas.deleteNodes`), as Excalidraw does:
 *   a stray click never leaves an invisible card behind.
 * - Escape ends the edit (the textarea handles the key itself, so the key
 *   router leaves it alone). A placement (`canvas.addTextNote`) asks for the
 *   focus through `useApp.focusPromptId`; the shell made the card live for it.
 */
import { useEffect, useRef, useState } from "react";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { useDraft } from "../../ui/useDraft";
import type { LiveBodyProps } from "../shell/types";
import { TEXT_PLACEHOLDER } from "./TextStill";

export function TextLive({ id, data, setEditing }: LiveBodyProps) {
  const text = typeof data.text === "string" ? data.text : "";
  const focusMe = useApp((s) => s.focusPromptId === id);
  const [editing, setEdit] = useState(false);
  const draft = useDraft(text, (v) => void run("canvas.setNodeParams", { nodeIds: [id], patch: { text: v } }));
  const ref = useRef<HTMLTextAreaElement>(null);

  // the placement asked for the focus: start editing at once (and consume the request)
  useEffect(() => {
    if (!focusMe) return;
    setEdit(true);
    useApp.getState().setFocusPrompt(null);
  }, [focusMe]);

  useEffect(() => {
    if (!editing) return;
    setEditing(true);
    const el = ref.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing, setEditing]);

  const finish = () => {
    draft.flush();
    setEdit(false);
    setEditing(false);
    if (draft.draft.trim() === "") void run("canvas.deleteNodes", { nodeIds: [id] });
  };

  if (!editing) {
    const empty = text === "";
    return (
      <div className={`txt-text txt-still${empty ? " is-muted" : ""}`} onDoubleClick={() => setEdit(true)} title="Double-click to edit">
        {empty ? TEXT_PLACEHOLDER : text}
      </div>
    );
  }
  return (
    <div className="txt-live">
      <textarea
        ref={ref}
        className="txt-text txt-input nodrag nowheel nopan"
        placeholder={TEXT_PLACEHOLDER}
        value={draft.draft}
        rows={1}
        spellCheck
        onChange={(e) => draft.onChange(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          ref.current?.blur();
        }}
      />
    </div>
  );
}
