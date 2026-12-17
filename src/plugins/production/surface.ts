/**
 * The Storyboard's key surface, `plan.storyboard`: the Storyboard tab's
 * default surface (the key router, src/shortcuts/router.ts, owns every key —
 * this is the table it walks on the tab; the view's root carries
 * `data-surface="plan.storyboard"`). It names the plan's undo history
 * ("plan"). Every row reads the store at press time and answers null when
 * there is nothing to act on, or when its command is not registered (a later
 * part of the harness not merged yet) — the key is then not consumed:
 *
 *   ↓ / ↑   next / previous slot of the rows shown        repeat allowed
 *   → / ←   next / previous take of the selected slot     repeat allowed
 *   A       approve the selected take          (plan.approve)
 *   R       send it back with a note           (a dialog, then plan.redo)
 *   P       pick it                            (plan.pick)
 *   G       open it on the canvas              (plan.showTake)
 *   /       focus the search
 *   Esc     close the check popover
 *
 * A key's command is dispatched by the router as the keyboard (source
 * "keyboard"); R's note dialog is view state and its command follows the
 * person's answer, also as the keyboard. `armStoryboard` (activate) registers
 * the surface and arms the store's feed.
 */
import type { PluginContext } from "../../kernel/plugins/context";
import type { Binding, KeyResult } from "../../kernel/registry/surfaces";
import { moveSlot, moveTake, takeOrder } from "./ui/derive";
import { armStoryboardFeed, closePopover, focusSearch, hasSearchField, select, shownRows, useStoryboard } from "./ui/storyboardStore";
import { redoWithNote } from "./ui/actions";

export const STORYBOARD_SURFACE = "plan.storyboard";

export interface StoryboardKeyDeps {
  /** is this command registered now? (a key whose command is unknown answers null) */
  has(name: string): boolean;
}

/** the selected take, when the Storyboard has a plan open and a take selected */
function selectedTakeId(): string | null {
  const s = useStoryboard.getState();
  return s.plan && s.selection?.takeId ? s.selection.takeId : null;
}

/** the table of `plan.storyboard` (a function: the rows read the store at press time) */
export function storyboardBindings(deps: StoryboardKeyDeps): Binding[] {
  const slot = (dir: 1 | -1) => (): KeyResult => {
    if (!useStoryboard.getState().plan || shownRows().length === 0) return null;
    return {
      local: dir > 0 ? "next slot" : "previous slot",
      run: () => {
        const next = moveSlot(shownRows(), useStoryboard.getState().selection, dir);
        if (next) select(next);
      },
    };
  };
  const take = (dir: 1 | -1) => (): KeyResult => {
    const sel = useStoryboard.getState().selection;
    const row = sel ? shownRows().find((r) => r.id === sel.slotId) : undefined;
    if (!row || takeOrder(row).length === 0) return null;
    return {
      local: dir > 0 ? "next take" : "previous take",
      run: () => {
        const next = moveTake(row, useStoryboard.getState().selection, dir);
        if (next) select(next);
      },
    };
  };
  const onTake = (command: string) => (): KeyResult => {
    const takeId = deps.has(command) ? selectedTakeId() : null;
    return takeId ? { command, params: { takeId } } : null;
  };
  return [
    { id: "plan.key.nextSlot", label: "Storyboard · next slot", match: { combo: "ArrowDown" }, repeat: "allow", run: slot(1) },
    { id: "plan.key.prevSlot", label: "Storyboard · previous slot", match: { combo: "ArrowUp" }, repeat: "allow", run: slot(-1) },
    { id: "plan.key.nextTake", label: "Storyboard · next take", match: { combo: "ArrowRight" }, repeat: "allow", run: take(1) },
    { id: "plan.key.prevTake", label: "Storyboard · previous take", match: { combo: "ArrowLeft" }, repeat: "allow", run: take(-1) },
    { id: "plan.key.approve", label: "Storyboard · approve the selected take", match: { combo: "A" }, repeat: "ignore", run: onTake("plan.approve") },
    {
      id: "plan.key.redo",
      label: "Storyboard · send the selected take back with a note",
      match: { combo: "R" },
      repeat: "ignore",
      run: () => {
        const takeId = deps.has("plan.redo") ? selectedTakeId() : null;
        return takeId ? { local: "ask for the redo note", run: () => void redoWithNote(takeId, "keyboard") } : null;
      },
    },
    { id: "plan.key.pick", label: "Storyboard · pick the selected take", match: { combo: "P" }, repeat: "ignore", run: onTake("plan.pick") },
    { id: "plan.key.showTake", label: "Storyboard · open the selected take on the canvas", match: { combo: "G" }, repeat: "ignore", run: onTake("plan.showTake") },
    { id: "plan.key.search", label: "Storyboard · focus the search", match: { combo: "/" }, repeat: "ignore", run: () => (hasSearchField() ? { local: "focus the search", run: focusSearch } : null) },
    { id: "plan.key.closeCheck", label: "Storyboard · close the check", match: { combo: "Escape" }, repeat: "ignore", run: () => (useStoryboard.getState().popover ? { local: "close the check", run: closePopover } : null) },
  ];
}

/** activate()'s one line for the Storyboard's keys and reloads: the surface (default on the Storyboard tab, the "plan" undo history) and the store's feed */
export function armStoryboard(ctx: PluginContext, tabId: string): void {
  ctx.surfaces.register({ id: STORYBOARD_SURFACE, label: "Storyboard", history: "plan", defaultFor: [tabId], bindings: storyboardBindings({ has: (name) => ctx.commands.has(name) }) });
  armStoryboardFeed(ctx);
}
