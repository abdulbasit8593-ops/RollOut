/**
 * The Studio tab (Phase 9) — v0 shell; the full pool grid + sequence panel
 * land in the next task. Everything user-initiated dispatches studio.* / view
 * commands; state survives tab switches in the module store.
 */
import { useStudio } from "./store";

export function StudioView() {
  const pool = useStudio((s) => s.pool);
  const sequences = useStudio((s) => s.sequences);
  return (
    <div className="studio-view">
      <div className="lib-note">
        {pool.length} ready clip{pool.length === 1 ? "" : "s"} in the pool · {sequences.length} sequence{sequences.length === 1 ? "" : "s"} — the grid and the sequence panel land next.
      </div>
    </div>
  );
}
