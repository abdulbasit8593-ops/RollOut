/**
 * Settings → Plugins (Phase 7, extended in Phase 8): every registered plugin
 * with its status — `failed` shows the error with its detail and a copy
 * button — and the auto-rendered form for its declared settings. Installed
 * plugins (origin appData) additionally get the consent badge, the on/off
 * toggle, Reload (the author's fast loop) and Uninstall (an inline confirm
 * panel: the secrets checkbox + type-the-id — one honest Cancel, review
 * round A4); broken installed folders are listed with their problem; the
 * header installs from a folder or a .zip. Everything dispatches commands —
 * the card owns no logic.
 */
import { confirmDialog } from "../../ui/dialogs";
import { useCallback, useEffect, useState } from "react";
import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { FolderSimplePlusIcon } from "@phosphor-icons/react/dist/csr/FolderSimplePlus";
import { HourglassIcon } from "@phosphor-icons/react/dist/csr/Hourglass";
import { PackageIcon } from "@phosphor-icons/react/dist/csr/Package";
import { PowerIcon } from "@phosphor-icons/react/dist/csr/Power";
import { ProhibitIcon } from "@phosphor-icons/react/dist/csr/Prohibit";
import { ShieldWarningIcon } from "@phosphor-icons/react/dist/csr/ShieldWarning";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { on } from "../../kernel/events/hub";
import { run } from "../../commands/ui";
import { settingsService } from "../../kernel/services/settings";
import { useApp } from "../../state/appStore";
import { SettingsForm } from "./SettingsForm";
import { reviewPlugin } from "./ConsentOverlay";
import { ESSENTIAL_CORE_PLUGINS } from "../corePluginSwitch";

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
  if (!r.ok && r.error?.code === "ALREADY_INSTALLED") {
    if (await confirmDialog({ title: "Replace the installed plugin?", message: `${r.error.message} Consent is asked again when the version or the code changed.`, okLabel: "Replace" })) await run("plugins.install", { path, replace: true });
  }
}

/** The inline uninstall confirm (K7): names what goes, the secrets checkbox, type the id — Cancel really cancels. */
function UninstallPanel({ p, onDone }: { p: InstRow; onDone: () => void }) {
  const [forget, setForget] = useState(false);
  const [typed, setTyped] = useState("");
  return (
    <div className="set-danger-confirm">
      <div className="set-warn">Uninstall "{p.name ?? p.id}"?</div>
      <div className="lib-note">Its folder ({p.dir}) and its stored settings are deleted. This cannot be undone.</div>
      <label className="lib-note">
        <input type="checkbox" checked={forget} onChange={(e) => setForget(e.target.checked)} /> also forget its stored secrets (API keys, tokens) — keep them for a later reinstall otherwise
      </label>
      <input className="dh-search" placeholder={`type ${p.id} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type the plugin id to confirm" />
      <div className="set-row">
        <button className="panel-btn" onClick={onDone}>
          Cancel
        </button>
        <button
          className="panel-btn danger"
          disabled={typed !== p.id}
          onClick={() => {
            onDone();
            void run("plugins.uninstall", { id: p.id, confirm: typed, forgetSecrets: forget }).then((r) => {
              // a tombstoned uninstall must be visible, not a Terminal secret (review round, A5)
              if (r.ok && !(r.value as { removed: boolean }).removed) useApp.getState().toast(`Uninstalled — the folder could not be deleted; remove it by hand: ${p.dir}`);
            });
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function InstalledActions({ p, reload }: { p: InstRow; reload: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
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
        <button className="panel-btn" title="Deactivate, re-read the folder and import a FRESH bundle — the author's fast loop" onClick={() => void run("plugins.reload", { id: p.id }).then(reload)}>
          Reload
        </button>
        <button className="panel-btn danger" onClick={() => setConfirming((v) => !v)}>
          Uninstall…
        </button>
      </div>
      {confirming && <UninstallPanel p={p} onDone={() => setConfirming(false)} />}
    </>
  );
}

/** the glyph a plugin's status pill wears (FP2-1b) */
const STATUS_GLYPH: Record<string, Icon> = {
  active: CheckCircleIcon,
  failed: WarningCircleIcon,
  disabled: PowerIcon,
  registered: HourglassIcon,
  activating: HourglassIcon,
};

function StatusGlyph({ status }: { status: string }) {
  const Glyph = STATUS_GLYPH[status];
  return Glyph ? <Glyph size={11} weight={status === "active" || status === "failed" ? "fill" : "regular"} /> : null;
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
      <div className="set-row">
        {canInstall ? (
          <>
            <button className="panel-btn ico-btn" onClick={() => void pickAndInstall(false)}>
              <FolderSimplePlusIcon size={13} /> Install plugin…
            </button>
            <button className="panel-btn ico-btn" onClick={() => void pickAndInstall(true)}>
              <PackageIcon size={13} /> Install .zip…
            </button>
          </>
        ) : (
          <span className="lib-note">Installed plugins need the desktop app — the browser has no file system.</span>
        )}
      </div>
      <div className="lib-note">
        Core plugins ship with the app and can be switched off here too (Settings itself excepted) — a switched-off plugin's nodes stay on the canvas as placeholders until it is switched back on.
        Installed plugins live under the app data folder, run only after you consent on their screen, and can be disabled, reloaded or uninstalled here. A plugin's settings form is generated
        from its manifest, never hand-written.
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
                  <ShieldWarningIcon size={11} weight="fill" /> needs consent
                </span>
              )}
              {inst?.declined && (
                <span className="plugin-status" title="You declined this version — it stays inert">
                  <ProhibitIcon size={11} /> declined
                </span>
              )}
              <span className={`plugin-status ${p.status}`} title={inst?.needsConsent ? "waiting for your consent — Review & enable" : STATUS_HINT[p.status]}>
                <StatusGlyph status={p.status} /> {p.status}
              </span>
            </div>
            {inst && <InstalledActions p={inst} reload={load} />}
            {!inst && p.origin === "bundled" && !ESSENTIAL_CORE_PLUGINS.has(p.id) && (
              // FP1-1 smoke fix: core plugins get the same switch (the spec's disable → placeholders → re-enable needs a UI door)
              <div className="plugin-actions">
                <button
                  className="panel-btn"
                  title={p.enabled ? "Deactivate it now and keep it off across restarts — its nodes become placeholders" : "Activate it now and keep it on"}
                  onClick={() => void run(p.enabled ? "plugins.disable" : "plugins.enable", { id: p.id })}
                >
                  {p.enabled ? "Switch off" : "Switch on"}
                </button>
              </div>
            )}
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
              <WarningCircleIcon size={11} weight="fill" /> broken
            </span>
          </div>
          {i.problem && (
            <div className="fail-reason">
              <b>{i.problem.code}</b> {i.problem.message}
              {i.problem.detail && <pre className="term-detail">{i.problem.detail}</pre>}
            </div>
          )}
          <InstalledActions p={i} reload={load} />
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
