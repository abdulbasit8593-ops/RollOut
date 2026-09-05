/**
 * The boot overlay (FP2-0): the same splash `index.html` paints before the
 * bundle loads (same class names — the handoff is invisible), now driven by
 * the app: the bar fills one step at a time and the label names the step
 * (`useApp.bootStage`, set by BrollCanvasApp's boot chain). It sits over the
 * shell until `ready`; a step that fails is contained by the chain and the
 * splash simply moves on.
 */
import { useApp } from "./state/appStore";

/** the boot chain's steps, in order, with the words the splash shows for each */
export const BOOT_STEPS: ReadonlyArray<readonly [id: string, label: string]> = [
  ["settings", "Loading your settings"],
  ["theme", "Applying the theme"],
  ["installed plugins", "Looking for installed plugins"],
  ["plugins", "Starting plugins"],
  ["app", "Opening projects, documents and the Library"],
  ["agent bridge", "Connecting the agent gateway"],
  ["worker bridge", "Starting the media worker"],
];

export function bootLabel(id: string): string {
  return BOOT_STEPS.find(([k]) => k === id)?.[1] ?? id;
}

export function BootSplash() {
  const stage = useApp((s) => s.bootStage);
  const pct = stage ? Math.round((stage.index / stage.total) * 100) : 0;
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot-card">
        <div className="boot-mark">
          <span className="boot-clap" />
        </div>
        <div className="boot-title">B-Roll Canvas</div>
        <div className="boot-bar">
          <span className={stage ? "boot-bar-fill det" : "boot-bar-fill"} style={stage ? { width: `${Math.max(6, pct)}%` } : undefined} />
        </div>
        <div className="boot-step">{stage ? `${stage.label}…` : "Starting…"}</div>
      </div>
    </div>
  );
}
