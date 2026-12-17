/**
 * A clip's fixed-field description, read-only (FR-LIB-03): who wrote it
 * (agent / person / plan), the fields, the parts, and the warnings in red.
 * Writing goes through `library.describe`, never from here.
 */
import type { ClipDescription } from "./types";

const ROWS: { key: "shows" | "who" | "product" | "action" | "place"; label: string }[] = [
  { key: "shows", label: "Shows" },
  { key: "who", label: "Who" },
  { key: "product", label: "Product" },
  { key: "action", label: "Action" },
  { key: "place", label: "Place" },
];

export function ClipDescriptionView({ desc }: { desc: ClipDescription }) {
  return (
    <div className="meta-facts clip-desc">
      <div>
        <em>Described</em>
        <span>by {desc.describedBy} · quality {desc.quality} of 5</span>
      </div>
      {ROWS.filter((r) => desc[r.key]).map((r) => (
        <div key={r.key} className="fact-prompt">
          <em>{r.label}</em>
          <span>{desc[r.key]}</span>
        </div>
      ))}
      {desc.goodFor.length > 0 && (
        <div className="fact-prompt">
          <em>Good for</em>
          <span>{desc.goodFor.join(", ")}</span>
        </div>
      )}
      {desc.warnings.length > 0 && (
        <div className="fact-prompt clip-warn">
          <em>Warnings</em>
          <span>{desc.warnings.join("; ")}</span>
        </div>
      )}
      {desc.doNotUse && (
        <div className="fact-prompt clip-warn">
          <em>Do not use</em>
          <span>{desc.doNotUse}</span>
        </div>
      )}
      {desc.parts.map((p, i) => (
        <div key={i} className="fact-prompt">
          <em>
            {p.inSec.toFixed(1)}–{p.outSec.toFixed(1)} s
          </em>
          <span>
            {p.shows}
            {p.warnings.length > 0 && <span className="clip-warn"> · {p.warnings.join("; ")}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
