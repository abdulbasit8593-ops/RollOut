/**
 * The Danger zone: the factory reset (two confirms, then the command with its
 * confirm word, then a reload) and — separately — forgetting every secret.
 */
import { confirmDialog } from "../../ui/dialogs";
import { run } from "../../commands/ui";
import { FORGET_WORD, RESET_WORD } from "./commands";

export function DangerZone() {
  return (
    <div className="set-block">
      <div className="lib-note">Wipes EVERY project, canvas, document, the whole B-Roll library, the prompts and every preference. Cannot be undone. Secrets are kept unless you forget them below.</div>
      <div className="set-row">
        <button
          className="panel-btn danger"
          onClick={async () => {
            if (!(await confirmDialog({ title: "Factory reset?", message: "Deletes ALL projects, canvases, documents, the entire library, the prompts, every preference and setting (theme, provider settings), the action log and run history. Secrets are kept.", okLabel: "Reset everything", danger: true }))) return;
            if (!(await confirmDialog({ title: "Absolutely sure?", message: "Everything goes. This cannot be undone.", okLabel: "Yes, reset", danger: true }))) return;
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
          onClick={async () => {
            if (!(await confirmDialog({ title: "Forget every stored secret?", message: "API keys and tokens go; plugins that need one will ask again.", okLabel: "Forget them", danger: true }))) return;
            void run("settings.clearSecrets", { confirm: FORGET_WORD });
          }}
        >
          Forget all secrets
        </button>
      </div>
    </div>
  );
}
