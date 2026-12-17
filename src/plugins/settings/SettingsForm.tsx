/**
 * The auto-rendered form for one plugin's declared settings (P7.2.1): the
 * manifest's SettingSpec list IS the form. Secrets are masked — a stored
 * secret shows "set" and a Replace field, never its value — and while the
 * store is the unencrypted fallback every secret field carries the warning.
 */
import { useEffect, useState, type ReactNode } from "react";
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
  const [pending, setPending] = useState<unknown>(undefined); // a dangerous value waiting for its word
  const [word, setWord] = useState("");
  const [error, setError] = useState<string | null>(null);
  const set = (v: unknown, confirm?: string) => {
    if (spec.dangerous && v === spec.dangerous.when && confirm === undefined) {
      setPending(v);
      return;
    }
    void run("settings.set", { pluginId, key: spec.key, value: v, confirm }).then((r) => {
      setError(r.ok ? null : r.error.message);
      if (r.ok) {
        setPending(undefined);
        setWord("");
      }
    });
  };
  const confirmBox =
    pending !== undefined && spec.dangerous ? (
      <div className="set-row set-danger-confirm">
        <small className="lib-note set-warn">⚠ {spec.dangerous.warning}</small>
        <input className="meta-input" placeholder={spec.dangerous.confirmWord} value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === "Enter" && set(pending, word)} />
        <button className="panel-btn danger" disabled={word !== spec.dangerous.confirmWord} onClick={() => set(pending, word)}>
          Confirm
        </button>
        <button className="panel-btn" onClick={() => setPending(undefined)}>
          Cancel
        </button>
      </div>
    ) : null;
  const errorLine = error ? <div className="fail-reason">{error}</div> : null;
  const label = (
    <span className="key-label">
      {spec.label} {spec.required && <em title="required">*</em>}
    </span>
  );
  if (spec.type === "boolean") {
    return (
      <div className="set-field">
        <label className="set-field row">
          <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked)} /> {label}
          <small className="lib-note">{spec.description}</small>
        </label>
        {confirmBox}
        {errorLine}
      </div>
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
        {confirmBox}
        {errorLine}
      </label>
    );
  }
  return <DraftField spec={spec} value={value} set={set} label={label} confirmBox={confirmBox} errorLine={errorLine} />;
}

/** Text / number inputs edit a local draft and commit on blur or Enter — never per keystroke (each commit is a command + a live re-apply). */
function DraftField({ spec, value, set, label, confirmBox, errorLine }: { spec: SettingSpec; value: unknown; set: (v: unknown) => void; label: ReactNode; confirmBox: ReactNode; errorLine: ReactNode }) {
  const shown = value === undefined || value === null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const [editing, setEditing] = useState(false);
  const commit = () => {
    setEditing(false);
    if (draft === shown) return;
    if (spec.type === "number") {
      const n = Number(draft);
      if (draft.trim() === "" || !Number.isFinite(n)) {
        setDraft(shown); // an empty or bad number is not a value
        return;
      }
      set(n);
    } else set(draft);
  };
  return (
    <label className="set-field">
      {label}
      <input
        className="meta-input"
        type={spec.type === "number" ? "number" : "text"}
        value={editing ? draft : shown}
        onFocus={() => {
          setDraft(shown);
          setEditing(true);
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            setDraft(shown);
            setEditing(false);
          }
        }}
      />
      <small className="lib-note">{spec.description}</small>
      {confirmBox}
      {errorLine}
    </label>
  );
}

export function SettingsForm({ pluginId, keys }: { pluginId: string; keys?: string[] }) {
  const d = useDescription(pluginId);
  if (!d || d.specs.length === 0) return null;
  const specs = (keys ? d.specs.filter((s) => keys.includes(s.key)) : d.specs).filter((s) => !s.hidden);
  return (
    <div className="set-form">
      {specs.map((spec) =>
        spec.type === "secret" ? <SecretField key={spec.key} pluginId={pluginId} spec={spec} isSet={Boolean(d.secretsSet[spec.key])} /> : <Field key={spec.key} pluginId={pluginId} spec={spec} value={d.values[spec.key]} />,
      )}
    </div>
  );
}
