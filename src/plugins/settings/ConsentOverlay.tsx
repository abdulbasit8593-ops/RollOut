/**
 * The consent screen (Phase 8, P8.2, K4). Shown whenever an installed plugin's
 * current version was neither accepted nor declined (after boot, or right
 * after an install), and on demand via reviewPlugin(id) — the "Review…"
 * buttons on the Plugins card. It lists the EXACT contributions the manifest
 * declares and says plainly that an installed plugin is arbitrary code (C23).
 *
 * Only the "Not now" BUTTON records a decline (persisted per version).
 * Clicking outside or pressing Escape merely SNOOZES the screen for this
 * session — an accidental click must never burn the one-time ask (review
 * round, A1/C2); the disclosure line under the buttons says all of this.
 * While shown it is a blocking MODAL of the key router ("settings.consent"):
 * Escape snoozes, and no key reaches the canvas under it.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";
import { useModal } from "../../shortcuts/useSurface";

interface ConsentRow {
  id: string;
  name?: string;
  version?: string;
  author?: string;
  description?: string;
  needsConsent: boolean;
  declined: boolean;
  problem?: { code: string; message: string };
  contributions?: {
    tabs: { id: string; title: string }[];
    nodeTypes: { id: string; name: string }[];
    themes: { id: string; name: string }[];
    settings: { key: string; label: string; secret: boolean }[];
    commands: string[];
    docs: boolean;
  };
}

// module-level signals: a forced review (the card's Review… buttons) and the
// session-only snooze set (backdrop / Escape — never a recorded decline)
let forcedId: string | null = null;
const snoozed = new Set<string>();
let version = 0;
const subs = new Set<() => void>();
const bump = () => {
  version += 1;
  for (const f of [...subs]) f();
};
/** Open the consent screen for one plugin (clears its snooze). */
export function reviewPlugin(id: string): void {
  snoozed.delete(id);
  forcedId = id;
  bump();
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function ConsentOverlay() {
  const [rows, setRows] = useState<ConsentRow[]>([]);
  useSyncExternalStore(subscribe, () => version);
  const load = useCallback(() => {
    void run("plugins.list", {}).then((r) => {
      if (r.ok) setRows((r.value as { plugins: ConsentRow[] }).plugins);
    });
  }, []);
  useEffect(() => {
    load();
    return on("plugin.*", load);
  }, [load]);

  const current = rows.find((p) => p.id === forcedId && !p.problem) ?? rows.find((p) => p.needsConsent && !snoozed.has(p.id));

  const snooze = useCallback(() => {
    if (current) snoozed.add(current.id);
    forcedId = null;
    bump();
  }, [current]);

  useModal(current ? { id: "settings.consent", block: true, bindings: [{ id: "settings.consent.snooze", label: "Close until the next start", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "snooze the consent screen", run: snooze }) }] } : null);

  if (!current) return null;

  const answer = (accept: boolean) => {
    forcedId = null;
    bump();
    void run("plugins.consent", { id: current.id, accept }).then(load);
  };
  const c = current.contributions;
  const line = (label: string, items: string[]) => (items.length > 0 ? <li key={label}><b>{label}:</b> {items.join(", ")}</li> : null);
  const nothing = c && c.tabs.length === 0 && c.nodeTypes.length === 0 && c.themes.length === 0 && c.settings.length === 0 && c.commands.length === 0 && !c.docs;

  return (
    <div
      className="consent-backdrop"
      onMouseDown={(e) => {
        // mousedown ON the backdrop itself — a text-selection drag that ends outside the modal never lands here (review round)
        if (e.target === e.currentTarget) snooze();
      }}
    >
      <div className="consent-modal" role="dialog" aria-modal="true" aria-label={`Enable ${current.name ?? current.id}?`}>
        <div className="panel-title">
          Enable {current.name ?? current.id} {current.version ?? ""}?
        </div>
        <div className="lib-note">
          by {current.author ?? "author not stated"}
          {current.description ? ` — ${current.description}` : ""}
        </div>
        {c && !nothing && (
          <>
            <div className="consent-what">This plugin will add:</div>
            <ul className="consent-list">
              {line("Tabs", c.tabs.map((t) => t.title))}
              {line("Node types", c.nodeTypes.map((n) => n.name))}
              {line("Themes", c.themes.map((t) => t.name))}
              {line("Settings", c.settings.map((s) => (s.secret ? `${s.label} (secret)` : s.label)))}
              {line("Commands", c.commands)}
              {c.docs ? (
                <li key="docs">
                  <b>Docs:</b> a page in the Docs Hub
                </li>
              ) : null}
            </ul>
          </>
        )}
        {nothing && <div className="lib-note">Its manifest declares no contributions — check its docs before enabling.</div>}
        <div className="set-danger-confirm">
          <div className="set-warn">An installed plugin is arbitrary code.</div>
          Once enabled it runs inside B-Roll Canvas with the same power as the app itself: it can read and write any file on this computer, reach the network, and use every command. Enable only plugins from authors you trust. You can disable or uninstall it any time in Settings → Plugins.
        </div>
        <div className="set-row consent-actions">
          <button className="panel-btn" autoFocus onClick={() => answer(false)}>
            Not now
          </button>
          <button className="panel-btn consent-enable" onClick={() => answer(true)}>
            Enable
          </button>
        </div>
        <div className="lib-note">
          "Not now" keeps it installed but inert, and you will not be asked again for this version ("Review again…" on its card reopens this). Clicking outside or Escape just closes this screen until the
          next start.
        </div>
      </div>
    </div>
  );
}
