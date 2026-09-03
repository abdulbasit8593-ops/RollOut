/**
 * The Danger zone: the factory reset (two confirms, then the command with its
 * confirm word, then a reload) and — separately — forgetting every secret.
 */
import { run } from "../../commands/ui";
import { FORGET_WORD, RESET_WORD } from "./commands";

export function DangerZone() {
  return (
    <div className="set-block">
      <div className="set-title">Danger zone</div>
      <div className="lib-note">Wipes EVERY project, canvas, document, the whole B-Roll library, the prompts and every preference. Cannot be undone. Secrets are kept unless you forget them below.</div>
      <div className="set-row">
        <button
          className="panel-btn danger"
          onClick={() => {
            if (!window.confirm("Factory reset: delete ALL projects, canvases, documents, the entire library, the prompts, every preference and setting (theme, provider settings), the action log and run history? Secrets are kept.")) return;
            if (!window.confirm("Absolutely sure? Everything goes.")) return;
            void run("settings.factoryReset", { confirm: RESET_WORD }).then((r) => {
              if (!r.ok) return; // the toast says why; nothing was deleted, so no reload
              const v = r.value as { blocked: string[]; failed: string[] };
              const left = [...v.blocked, ...v.failed];
              if (left.length > 0) window.alert(`Not everything could be deleted (${left.join(", ")}) — another window may still be open. Reloading; run the reset again if data remains.`);
              location.reload();
            });
          }}
        >
          Factory reset — wipe projects + library
        </button>
        <button
          className="panel-btn danger"
          title="Delete every stored API key / token of every plugin"
          onClick={() => {
            if (!window.confirm("Forget every stored secret (API keys, tokens)? Plugins that need one will ask again.")) return;
            void run("settings.clearSecrets", { confirm: FORGET_WORD });
          }}
        >
          Forget all secrets
        </button>
      </div>
    </div>
  );
}
