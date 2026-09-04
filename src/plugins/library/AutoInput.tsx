/**
 * A text input (or textarea) with a lightweight autocomplete dropdown —
 * used for names, descriptions, category/tag entry and the search bar,
 * because across a big b-roll library those strings repeat constantly.
 * The parent supplies the suggestion pool; matching is substring-based.
 */
import { useEffect, useRef, useState } from "react";

interface AutoInputProps {
  value: string;
  onChange: (v: string) => void;
  onCommit?: () => void;
  suggestions: string[];
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  /** complete only the last whitespace-separated token (search bar mode) */
  tokenMode?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  onEnter?: () => void;
}

function lastToken(v: string): { head: string; token: string } {
  const at = v.lastIndexOf(" ");
  return at === -1 ? { head: "", token: v } : { head: v.slice(0, at + 1), token: v.slice(at + 1) };
}

export function AutoInput({
  value,
  onChange,
  onCommit,
  suggestions,
  placeholder,
  multiline,
  className,
  tokenMode,
  inputRef,
  onEnter,
}: AutoInputProps) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const probe = tokenMode ? lastToken(value).token : value;
  // In token mode "@pro" should match categories by their body.
  const bare = probe.replace(/^[@#]/, "").toLowerCase();
  const matches =
    bare.length > 0
      ? suggestions
          .filter((s) => s.toLowerCase().includes(bare) && s.toLowerCase() !== bare)
          .slice(0, 6)
      : [];
  const visible = open && matches.length > 0;

  useEffect(() => setHi(0), [probe]);
  useEffect(() => {
    if (!visible) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [visible]);

  const accept = (s: string) => {
    if (tokenMode) {
      const { head, token } = lastToken(value);
      const prefix = token.startsWith("@") ? "@" : token.startsWith("#") ? "#" : "";
      onChange(`${head}${prefix}${s} `);
    } else {
      onChange(s);
    }
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (visible) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHi((h) => (h + 1) % matches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHi((h) => (h - 1 + matches.length) % matches.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !multiline)) {
        e.preventDefault();
        accept(matches[hi]);
        return;
      }
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        return;
      }
    }
    if (e.key === "Enter" && !multiline) {
      onEnter?.();
      (e.target as HTMLElement).blur();
    }
  };

  const shared = {
    className: `meta-input ${className ?? ""}`,
    placeholder,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value);
      setOpen(true);
    },
    onFocus: () => setOpen(true),
    onBlur: onCommit,
    onKeyDown,
  };

  return (
    <div ref={rootRef} className="auto-wrap">
      {multiline ? (
        <textarea rows={3} {...shared} ref={inputRef as React.RefObject<HTMLTextAreaElement>} />
      ) : (
        <input {...shared} ref={inputRef as React.RefObject<HTMLInputElement>} />
      )}
      {visible && (
        <div className="auto-pop">
          {matches.map((s, i) => (
            <button
              key={s}
              className={i === hi ? "hi" : ""}
              onPointerDown={(e) => {
                e.preventDefault();
                accept(s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
