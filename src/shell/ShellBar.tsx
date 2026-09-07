/**
 * The shell bar (FP3-2): a slim strip at the very bottom of the app, on
 * EVERY tab and on the project gate. It is the Terminal's door — the toggle
 * with the unseen-error badge, the live error / warning counts (a click
 * opens the drawer on that level), the last line the app wrote, the pending
 * work, the engine chip and the version. The drawer itself is the Terminal
 * plugin's `shell-bottom` panel, mounted right above this bar.
 */
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/csr/CircleNotch";
import { TerminalWindowIcon } from "@phosphor-icons/react/dist/csr/TerminalWindow";
import { useApp } from "../state/appStore";
import { useTerminal, type TermLevel } from "../plugins/terminal/store";
import { hasCommand, run } from "../commands/ui";
import { EngineChip } from "../plugins/gen-kit/EngineChip";

export function ShellBar() {
  const open = useTerminal((s) => s.open);
  const unseen = useTerminal((s) => s.unseenErrors);
  const entries = useTerminal((s) => s.entries);
  const pending = useApp((s) => s.queuePending);
  const errors = entries.reduce((n, e) => n + (e.level === "error" ? 1 : 0), 0);
  const warns = entries.reduce((n, e) => n + (e.level === "warn" ? 1 : 0), 0);
  const last = entries.length ? entries[entries.length - 1] : null;
  const can = hasCommand("terminal.toggle"); // the drawer is a plugin: no plugin, the door says so
  const openAt = (level: TermLevel | "all") => {
    void run("terminal.toggle", { open: true });
    void run("terminal.setLevel", { level });
  };
  return (
    <footer className="shell-bar" role="contentinfo">
      <button className={`shell-btn${open ? " on" : ""}`} disabled={!can} title={can ? "Terminal — everything the app does, with filters" : "The Terminal plugin is off (Settings → Plugins)"} onClick={() => void run("terminal.toggle")}>
        <TerminalWindowIcon size={13} weight={open ? "fill" : "regular"} />
        Terminal
        {open ? <CaretDownIcon size={10} weight="bold" /> : <CaretUpIcon size={10} weight="bold" />}
        {!open && unseen > 0 && <span className="shell-badge">{unseen}</span>}
      </button>
      <button className={`shell-chip err${errors ? " has" : ""}`} title="Errors in the log — click to see them" onClick={() => openAt("error")}>
        {errors} {errors === 1 ? "error" : "errors"}
      </button>
      <button className={`shell-chip warn${warns ? " has" : ""}`} title="Warnings in the log — click to see them" onClick={() => openAt("warn")}>
        {warns} {warns === 1 ? "warning" : "warnings"}
      </button>
      {last && (
        <button className={`shell-last lv-${last.level}`} title={`${last.text}\n(click to open the Terminal)`} onClick={() => openAt("all")}>
          <span className="shell-tag">[{last.tag}]</span> {last.text}
        </button>
      )}
      <span className="grow" />
      {pending > 0 && (
        <span className="shell-item busy">
          <CircleNotchIcon size={11} className="ico-spin" /> processing {pending}…
        </span>
      )}
      <EngineChip />
      <span className="shell-item dim" title="App version">
        v{__APP_VERSION__}
      </span>
    </footer>
  );
}
