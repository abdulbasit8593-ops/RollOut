/**
 * Settings → Plugins (Phase 7, extended in Phase 8): every registered plugin
 * with its status — `failed` shows the error with its detail and a copy
 * button — and the auto-rendered form for its declared settings. Installed
 * plugins (origin appData) additionally get the consent badge, the on/off
 * toggle, Reload (the author's fast loop) and Uninstall; broken installed
 * folders are listed with their problem; the header installs from a folder or
 * a .zip. Everything dispatches commands — the card owns no logic.
 */
import { useCallback, useEffect, useState } from "react";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";
import { settingsService } from "../../kernel/services/settings";
import { SettingsForm } from "./SettingsForm";
import { reviewPlugin } from "./ConsentOverlay";

interface Row {
  id: string;
  name: string;
  version: string;
  status: "registered" | "activating" | "active" | "failed" | "disabled";
  trust: string;
  origin: string;
  enabled: boolean;
  error?: { code: string; message: string; detail?: string };
}

interface InstRow {
  id: string;
  name?: string;
  version?: string;
  dir: string;
  enabled: boolean;
  status: string;
  needsConsent: boolean;
  declined: boolean;
  problem?: { code: string; message: string; detail?: string };
}

const STATUS_HINT: Record<string, string> = {
  active: "running",
  failed: "activation threw — the app continues without it",
  disabled: "switched off — the toggle enables it",
  registered: "registered, not activated yet",
  activating: "activating…",
  broken: "the folder did not load — see the problem below",
};

async function pickAndInstall(zip: boolean): Promise<void> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open(
    zip ? { multiple: false, title: "Install a plugin (.zip)", filters: [{ name: "Plugin zip", extensions: ["zip"] }] } : { directory: true, multiple: false, title: "Install a plugin folder" },
  );
  if (typeof path !== "string") return;
  const r = await run("plugins.install", { path });
  if (!r.ok && r.error?.code === "REJECTED" && r.error.message.includes("already installed")) {
    if (window.confirm(`${r.error.message} Replace it? Consent is asked again when the version changed.`)) await run("plugins.install", { path, replace: true });
  }
}

/** Uninstall: name what goes, ask about the secrets, then type the id (K7 — deleting is not undoable). */
function uninstallFlow(p: { id: string; name?: string; dir: string }): void {
  if (!window.confirm(`Uninstall "${p.name ?? p.id}"?\n\nIts folder (${p.dir}) and its stored settings are deleted. This cannot be undone.`)) return;
  const forgetSecrets = window.confirm("Also forget its stored secrets (API keys, tokens)?\n\nOK = forget them too · Cancel = keep them for a later reinstall");
  const typed = window.prompt(`Type the plugin id (${p.id}) to confirm:`);
  if (typed === null) return;
  if (typed !== p.id) {
    window.alert("The id did not match — nothing was deleted.");
    return;
  }
  void run("plugins.uninstall", { id: p.id, confirm: typed, forgetSecrets });
}

function InstalledActions({ p }: { p: InstRow }) {
  return (
    <div className="plugin-actions">
      {p.needsConsent && (
        <button className="panel-btn consent-review" onClick={() => reviewPlugin(p.id)}>
          Review &amp; enable…
        </button>
      )}
      {p.declined && (
        <button className="panel-btn" title="You declined this version — review it again" onClick={() => reviewPlugin(p.id)}>
          Review again…
        </button>
      )}
      {!p.needsConsent && !p.declined && !p.problem && (
        <button className="panel-btn" onClick={() => void run(p.enabled ? "plugins.disable" : "plugins.enable", { id: p.id })}>
          {p.enabled ? "Disable" : "Enable"}
        </button>
      )}
      <button className="panel-btn" title="Deactivate, re-read the folder and import a FRESH bundle — the author's fast loop" onClick={() => void run("plugins.reload", { id: p.id })}>
        Reload
      </button>
      <button className="panel-btn danger" onClick={() => uninstallFlow(p)}>
        Uninstall…
      </button>
    </div>
  );
}

export function PluginsCard() {
  const [plugins, setPlugins] = useState<Row[]>([]);
  const [installed, setInstalled] = useState<InstRow[]>([]);
  const [canInstall, setCanInstall] = useState(false);
  const load = useCallback(() => {
    void run("settings.listPlugins", {}).then((r) => r.ok && setPlugins(r.value as Row[]));
    void run("plugins.list", {}).then((r) => {
      if (!r.ok) return;
      const v = r.value as { available: boolean; plugins: InstRow[] };
      setCanInstall(v.available);
      setInstalled(v.plugins);
    });
  }, []);
  useEffect(() => {
    load();
    return on("plugin.*", load);
  }, [load]);
  const instOf = (id: string) => installed.find((i) => i.id === id);
  const broken = installed.filter((i) => i.problem);
  return (
    <div className="set-block">
      <div className="set-title">Plugins</div>
      <div className="set-row">
        {canInstall ? (
          <>
            <button className="panel-btn" onClick={() => void pickAndInstall(false)}>
              Install plugin…
            </button>
            <button className="panel-btn" onClick={() => void pickAndInstall(true)}>
              Install .zip…
            </button>
          </>
        ) : (
          <span className="lib-note">Installed plugins need the desktop app — the browser has no file system.</span>
        )}
      </div>
      <div className="lib-note">
        Core plugins ship with the app. Installed plugins live under the app data folder, run only after you consent on their screen, and can be disabled, reloaded or uninstalled here. A
        plugin's settings form is generated from its manifest, never hand-written.
      </div>
      {plugins.map((p) => {
        const inst = instOf(p.id);
        return (
          <div key={p.id} className="set-card plugin-card">
            <div className="panel-title">
              {p.name}{" "}
              <small className="lib-note">
                v{p.version} · {p.trust} · {p.origin}
              </small>
              {inst?.needsConsent && (
                <span className="plugin-status needs-consent" title="This version was not consented yet — Review &amp; enable">
                  needs consent
                </span>
              )}
              {inst?.declined && (
                <span className="plugin-status" title="You declined this version — it stays inert">
                  declined
                </span>
              )}
              <span className={`plugin-status ${p.status}`} title={STATUS_HINT[p.status]}>
                {p.status}
              </span>
            </div>
            {inst && <InstalledActions p={inst} />}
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
        );
      })}
      {broken.map((i) => (
        <div key={i.id} className="set-card plugin-card">
          <div className="panel-title">
            {i.name ?? i.id}{" "}
            <small className="lib-note">
              {i.version ? `v${i.version} · ` : ""}installed · did not load
            </small>
            <span className="plugin-status failed" title={STATUS_HINT.broken}>
              broken
            </span>
          </div>
          {i.problem && (
            <div className="fail-reason">
              <b>{i.problem.code}</b> {i.problem.message}
              {i.problem.detail && <pre className="term-detail">{i.problem.detail}</pre>}
            </div>
          )}
          <InstalledActions p={i} />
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
