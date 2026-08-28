/**
 * The model dropdown, styled after the reference: search box, filter chips,
 * rows with an icon tile, name, "New" badge, credit count and description.
 * Renders from gen/models.ts — only Nano Banana Pro / 2 for now.
 */
import { useState } from "react";
import { MODEL_FILTER_CHIPS, MODELS, type ModelInfo, type VideoModelInfo } from "../gen/models";

export function ModelPicker({
  current,
  onPick,
  models = MODELS,
}: {
  current: string;
  onPick: (id: string) => void;
  models?: (ModelInfo | VideoModelInfo)[];
}) {
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<string | null>(null);

  const list = models.filter(
    (m) => m.name.toLowerCase().includes(q.toLowerCase()) && (!chip || m.tags.includes(chip)),
  );

  return (
    <div className="model-picker nodrag nowheel nopan">
      <input
        className="mp-search"
        placeholder="Search all models..."
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="mp-chips">
        {MODEL_FILTER_CHIPS.map((c) => (
          <button key={c} className={chip === c ? "on" : ""} onClick={() => setChip(chip === c ? null : c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="mp-rows">
        {list.map((m) => (
          <button
            key={m.id}
            className={`mp-row ${m.id === current ? "current" : ""}`}
            onClick={() => onPick(m.id)}
          >
            <span className="mp-icon">{m.iconLetter}</span>
            <span className="mp-main">
              <span className="mp-name">
                {m.name}
                {m.badge && <em className="mp-badge">{m.badge}</em>}
                <em className="mp-credits">◎ {m.credits}</em>
              </span>
              <span className="mp-desc">{m.description}</span>
            </span>
          </button>
        ))}
        {list.length === 0 && <div className="mp-empty">No models match</div>}
      </div>
    </div>
  );
}
