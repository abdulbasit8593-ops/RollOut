/**
 * Rebindable key actions (FP2-4): the fixed list in src/shortcuts/keymap.ts
 * (KEY_ACTIONS) is the core's; a plugin registers its own through
 * `ctx.keys.register` and they land here — the Settings → Shortcuts card lists
 * them, `keyOf` / `matchesKey` resolve them, and they leave with the plugin.
 * Pure registry (a Map + listeners); the keymap reads it.
 */
export interface KeyActionSpec {
  /** namespaced, e.g. "studio.split" */
  id: string;
  label: string;
  /** the default combo, e.g. "Ctrl+B", "Shift+Z", "ArrowLeft" */
  def: string;
  pluginId?: string;
}

const extra = new Map<string, KeyActionSpec>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of [...listeners]) l();
}

export function registerKeyActions(actions: KeyActionSpec[]): () => void {
  for (const a of actions) {
    if (!/^[a-zA-Z][\w-]*\.[\w.-]+$/.test(a.id)) throw new Error(`key action id "${a.id}" must be namespaced (ns.action)`);
    extra.set(a.id, a);
  }
  notify();
  return () => {
    for (const a of actions) if (extra.get(a.id) === a) extra.delete(a.id);
    notify();
  };
}

export function listRegisteredKeyActions(): KeyActionSpec[] {
  return [...extra.values()];
}

export function getRegisteredKeyAction(id: string): KeyActionSpec | undefined {
  return extra.get(id);
}

export function onKeyActionsChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export function resetKeyActions(): void {
  extra.clear();
  notify();
}
