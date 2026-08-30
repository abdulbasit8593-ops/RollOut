/**
 * The consent screen (Phase 8, P8.2, K4). Shown whenever an installed plugin's
 * current version was neither accepted nor declined (after boot, or right
 * after an install), and on demand via reviewPlugin(id) — the "Review…"
 * buttons on the Plugins card. It lists the EXACT contributions the manifest
 * declares and says plainly that an installed plugin is arbitrary code (C23).
 * Enable → plugins.consent accept (activates now); Not now → decline (listed,
 * inert, not asked again for this version).
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";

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

// a tiny module-level signal so the Plugins card can re-open the screen for a declined plugin
let forcedId: string | null = null;
const subs = new Set<() => void>();
const notifyForced = () => {
  for (const f of [...subs]) f();
};
/** Open the consent screen for one plugin (the card's "Review…" buttons). */
export function reviewPlugin(id: string): void {
  forcedId = id;
  notifyForced();
}
const subscribeForced = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function ConsentOverlay() {
  const [rows, setRows] = useState<ConsentRow[]>([]);
  const forced = useSyncExternalStore(subscribeForced, () => forcedId);
  const load = useCallback(() => {
    void run("plugins.list", {}).then((r) => {
      if (r.ok) setRows((r.value as { plugins: ConsentRow[] }).plugins);
    });
  }, []);
  useEffect(() => {
    load();
    return on("plugin.*", load);
  }, [load]);

  const current = rows.find((p) => p.id === forced && !p.problem) ?? rows.find((p) => p.needsConsent);
  if (!current) return null;

  const answer = (accept: boolean) => {
    forcedId = null;
    notifyForced();
    void run("plugins.consent", { id: current.id, accept }).then(load);
  };
  const dismiss = () => {
    // a forced review closes without an answer; a due consent is answered "Not now"
    if (current.id === forced) {
      forcedId = null;
      notifyForced();
    } else answer(false);
  };
  const c = current.contributions;
  const line = (label: string, items: string[]) => (items.length > 0 ? <li key={label}><b>{label}:</b> {items.join(", ")}</li> : null);
  const nothing = c && c.tabs.length === 0 && c.nodeTypes.length === 0 && c.themes.length === 0 && c.settings.length === 0 && c.commands.length === 0 && !c.docs;

  return (
    <div className="consent-backdrop" onClick={dismiss}>
      <div className="consent-modal" onClick={(e) => e.stopPropagation()}>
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
          <button className="panel-btn" onClick={() => answer(false)}>
            Not now
          </button>
          <button className="panel-btn consent-enable" onClick={() => answer(true)}>
            Enable
          </button>
        </div>
      </div>
    </div>
  );
}
