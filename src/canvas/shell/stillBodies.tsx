/**
 * The shell's generic STILL pieces (the node standard, S3 part 2). A still
 * body is what a card shows when it is not live — pure: no hook except
 * useMemo, no store import, no effect, no `<video>` / `<textarea>` /
 * `<select>` (tests/nodeStandard.still.test.ts reads this file). The DOM
 * budget is small (tests/nodeStandard.budget.test.ts: a whole still card is
 * at most 16 elements), so every piece here is one or two elements.
 *
 * - A card with media and no `ui.still` shows only the shell's picture layer
 *   (CardMedia) — no body at all; a card with neither shows its header only.
 * - `StillText` / `StillRows` are the building blocks node types compose
 *   their own stills from (a note's text, a generator's prompt, a tool's
 *   label / value rows).
 * - `PlaceholderStill` is the generic body of a card whose node type is not
 *   registered (I20: its data is kept; the plugin is off).
 * - `stillComponent` wraps a registered still in `memo` once, so a card that
 *   re-renders for a drag frame skips its still body.
 */
import { memo, type ComponentType } from "react";
import type { BodyProps } from "./types";

/** Clamped, pre-wrapped text in one element (`lines` = the clamp, default 5). */
export function StillText({ text, lines = 5, muted = false, className }: { text: string; lines?: number; muted?: boolean; className?: string }) {
  return (
    <div className={`ns-still-text${muted ? " is-muted" : ""}${className ? ` ${className}` : ""}`} style={{ WebkitLineClamp: lines }}>
      {text}
    </div>
  );
}

/** Label / value rows as ONE element: each row is a line of text ("Model  Whisper small"). */
export function StillRows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return <div className="ns-still-rows">{rows.map(([label, value]) => `${label} ${value}`).join("\n")}</div>;
}

/** The body of a card whose node type is not registered (its plugin is off, I20): its data and edges are kept. */
export function PlaceholderStill(p: BodyProps) {
  return <StillText text={`This card needs the plugin that provides "${p.type}". It is not enabled — its data is kept until it is.`} lines={4} muted />;
}

const memoized = new WeakMap<ComponentType<BodyProps>, ComponentType<BodyProps>>();

/** The registered still body as a memo component (one wrapper per component, app-wide). */
export function stillComponent(c: unknown): ComponentType<BodyProps> | undefined {
  if (typeof c !== "function" && (typeof c !== "object" || c === null)) return undefined;
  const comp = c as ComponentType<BodyProps>;
  let m = memoized.get(comp);
  if (!m) {
    m = memo(comp) as unknown as ComponentType<BodyProps>;
    memoized.set(comp, m);
  }
  return m;
}
