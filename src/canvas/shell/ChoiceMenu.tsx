/**
 * A popover's list of choices — the ONE menu a card opens through the shell's
 * NodePopover for a setting with a few values (a generator's aspect and
 * duration, the Transcribe card's model / language / vocals). Never a native
 * `<select>` inside a card: the browser's own popup draws outside the app's
 * theme (grey rows, its own font) and gets clipped by the card's box.
 */
export function ChoiceMenu<T extends string | number>({ items, current, label, onPick }: { items: readonly T[]; current: T; label: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <div className="mini-menu">
      {items.map((v) => (
        <button key={String(v)} className={v === current ? "on" : ""} onClick={() => onPick(v)}>
          {label(v)}
        </button>
      ))}
    </div>
  );
}
