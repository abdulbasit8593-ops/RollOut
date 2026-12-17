/**
 * Activation of the fal plugin (namespace `fal`): arms the fal provider —
 * registered `neverActive`, so the existing provider stays the active one and
 * only a plan that names `fal` uses it — but ONLY while the setting `enabled`
 * is on (turning it on or off in Settings arms / disarms it at once). The key
 * is read through the settings service's secret door at every call
 * (`settings.require`), never copied.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { armFalProvider } from "./provider";

export const activate: Activate = (ctx) => {
  let disarm: (() => void) | null = null;
  const sync = (): void => {
    const on = ctx.settings.get<unknown>("enabled") === true;
    if (on && !disarm) {
      disarm = armFalProvider({
        key: () => {
          try {
            const k = ctx.settings.require<string>("apiKey");
            return typeof k === "string" && k !== "" ? k : null;
          } catch {
            return null;
          }
        },
        accountLabel: () => {
          const v = ctx.settings.get<unknown>("accountLabel");
          return typeof v === "string" ? v : "";
        },
      });
      ctx.log.debug("fal provider armed: only a plan that names it uses it; the existing provider stays the active one");
    } else if (!on && disarm) {
      disarm();
      disarm = null;
    }
  };
  sync();
  const off = ctx.settings.onChange((key) => {
    if (key === "enabled") sync();
  });
  return () => {
    off();
    disarm?.();
    disarm = null;
  };
};

export { manifest };
