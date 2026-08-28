/** Clickable ★★★★★ — click the current value to clear back to 0. */
import { Star } from "lucide-react";
import type { Stars } from "./types";

export function StarRow({
  value,
  onChange,
  size = 14,
}: {
  value: Stars;
  onChange?: (v: Stars) => void;
  size?: number;
}) {
  return (
    <span className={`star-row ${onChange ? "editable" : ""}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          disabled={!onChange}
          className={n <= value ? "on" : ""}
          title={`${n} star${n > 1 ? "s" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            onChange?.((n === value ? 0 : n) as Stars);
          }}
        >
          <Star size={size} fill={n <= value ? "currentColor" : "none"} />
        </button>
      ))}
    </span>
  );
}
