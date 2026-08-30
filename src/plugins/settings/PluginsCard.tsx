/**
 * Settings → Plugins: every registered plugin with its status — `failed`
 * shows the error with its detail and a copy button — and the auto-rendered
 * form for its declared settings. The list comes from settings.listPlugins
 * (what an agent sees too); enable/disable toggles arrive with the consent
 * flow in Phase 8 — a code-level disable shows as `disabled` here.
 */
import { useEffect, useState } from "react";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";
import { settingsService } from "../../kernel/services/settings";
import { SettingsForm } from "./SettingsForm";

interface Row {
  id: string;
  name: string;
  version: string;
  status: "registered" | "activating" | "active" | "failed" | "disabled";
  trust: string;
  origin: string;
  error?: { code: string; message: string; detail?: string };
}

const STATUS_HINT: Record<string, string> = {
  active: "running",
  failed: "activation threw — the app continues without it",
  disabled: "switched off in this build — Phase 8 adds the on/off toggle",
  registered: "registered, not activated yet",
  activating: "activating…",
};

export function PluginsCard() {
  const [plugins, setPlugins] = useState<Row[]>([]);
  useEffect(() => {
    const load = () => void run("settings.listPlugins", {}).then((r) => r.ok && setPlugins(r.value as Row[]));
    load();
    return on("plugin.*", load);
  }, []);
  return (
    <div className="set-block">
      <div className="set-title">Plugins</div>
      <div className="lib-note">Core plugins ship with the app; installed plugins arrive in Phase 8. A plugin's settings come from its manifest — the form below is generated, never hand-written.</div>
      {plugins.map((p) => (
        <div key={p.id} className="set-card plugin-card">
          <div className="panel-title">
            {p.name} <small className="lib-note">v{p.version} · {p.trust} · {p.origin}</small>
            <span className={`plugin-status ${p.status}`} title={STATUS_HINT[p.status]}>
              {p.status}
            </span>
          </div>
          {p.error && (
            <div className="fail-reason">
              <b>{p.error.code}</b> {p.error.message}
              {p.error.detail && <pre className="term-detail">{p.error.detail}</pre>}
              <button className="panel-btn" onClick={() => void navigator.clipboard?.writeText(`${p.error!.code}: ${p.error!.message}\n${p.error!.detail ?? ""}`)}>
                Copy
              </button>
            </div>
          )}
          <SettingsForm pluginId={p.id} />
        </div>
      ))}
      {settingsService
        .describe()
        .filter((d) => d.pluginId !== "kernel" && !plugins.some((p) => p.id === d.pluginId) && d.specs.length > 0)
        .map((d) => (
          <div key={d.pluginId} className="set-card plugin-card">
            <div className="panel-title">
              {d.pluginName} <small className="lib-note">app · not a plugin yet</small>
            </div>
            <SettingsForm pluginId={d.pluginId} />
          </div>
        ))}
    </div>
  );
}
