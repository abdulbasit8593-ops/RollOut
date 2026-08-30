/**
 * The auto-rendered form for one plugin's declared settings (P7.2.1): the
 * manifest's SettingSpec list IS the form. Secrets are masked — a stored
 * secret shows "set" and a Replace field, never its value — and while the
 * store is the unencrypted fallback every secret field carries the warning.
 */
import { useEffect, useState } from "react";
import { on } from "../../kernel/events/hub";
import { settingsService, type PluginSettingsDescription } from "../../kernel/services/settings";
import type { SettingSpec } from "../../kernel/protocol/manifests";
import { run } from "../../commands/ui";

function useDescription(pluginId: string): PluginSettingsDescription | undefined {
  const [d, setD] = useState(() => settingsService.describe(pluginId)[0]);
  useEffect(() => on("settings.*", () => setD(settingsService.describe(pluginId)[0])), [pluginId]);
  return d;
}

function SecretField({ pluginId, spec, isSet }: { pluginId: string; spec: SettingSpec; isSet: boolean }) {
  const [draft, setDraft] = useState("");
  const secure = settingsService.isSecure();
  const save = () => {
    if (!draft) return;
    void run("secrets.set", { pluginId, key: spec.key, secret: draft }).then(() => setDraft(""));
  };
  return (
    <label className="set-field">
      <span className="key-label">
        {spec.label} {spec.required && <em title="required">*</em>} <small className="lib-note">{isSet ? "· set" : "· not set"}</small>
      </span>
      <span className="set-row">
        <input className="meta-input grow" type="password" autoComplete="off" placeholder={isSet ? "Replace…" : "Set…"} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button className="panel-btn" disabled={!draft} onClick={save}>
          {isSet ? "Replace" : "Set"}
        </button>
        {isSet && (
          <button className="panel-btn danger" title="Forget this secret" onClick={() => void run("secrets.clear", { pluginId, key: spec.key })}>
            Clear
          </button>
        )}
      </span>
      <small className="lib-note">{spec.description}</small>
      {!secure && <small className="lib-note set-warn">⚠ stored unencrypted — dev mode (no OS keychain in this build)</small>}
    </label>
  );
}

function Field({ pluginId, spec, value }: { pluginId: string; spec: SettingSpec; value: unknown }) {
  const set = (v: unknown) => void run("settings.set", { pluginId, key: spec.key, value: v });
  const label = (
    <span className="key-label">
      {spec.label} {spec.required && <em title="required">*</em>}
    </span>
  );
  if (spec.type === "boolean") {
    return (
      <label className="set-field row">
        <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked)} /> {label}
        <small className="lib-note">{spec.description}</small>
      </label>
    );
  }
  if (spec.type === "enum") {
    return (
      <label className="set-field">
        {label}
        <select className="meta-input" value={String(value ?? "")} onChange={(e) => set(e.target.value)}>
          {(value === undefined || value === null) && <option value="">—</option>}
          {(spec.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <small className="lib-note">{spec.description}</small>
      </label>
    );
  }
  return (
    <label className="set-field">
      {label}
      <input
        className="meta-input"
        type={spec.type === "number" ? "number" : "text"}
        value={value === undefined || value === null ? "" : String(value)}
        onChange={(e) => set(spec.type === "number" ? Number(e.target.value) : e.target.value)}
      />
      <small className="lib-note">{spec.description}</small>
    </label>
  );
}

export function SettingsForm({ pluginId }: { pluginId: string }) {
  const d = useDescription(pluginId);
  if (!d || d.specs.length === 0) return null;
  return (
    <div className="set-form">
      {d.specs.map((spec) =>
        spec.type === "secret" ? <SecretField key={spec.key} pluginId={pluginId} spec={spec} isSet={Boolean(d.secretsSet[spec.key])} /> : <Field key={spec.key} pluginId={pluginId} spec={spec} value={d.values[spec.key]} />,
      )}
    </div>
  );
}
