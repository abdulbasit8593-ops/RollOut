/**
 * The Storyboard's person actions that need a question first: send a take
 * back with a note, pass a gate that still has blockers, approve an amount of
 * spending. A button runs them as the UI (`run` — source "ui", a refusal
 * toasts); the Redo key runs `redoWithNote` as the keyboard. Every change is a
 * command; the question (a dialog) is view state.
 */
import { dispatch } from "../../../kernel/commands/bus";
import { run } from "../../../commands/ui";
import { confirmDialog, promptDialog } from "../../../ui/dialogs";
import { useApp } from "../../../state/appStore";

/** ask for the note, then `plan.redo` — as the person's click ("ui") or key ("keyboard"); a cancelled note sends nothing */
export async function redoWithNote(takeId: string, source: "ui" | "keyboard", label = "this take"): Promise<void> {
  const note = await promptDialog({ title: `Send ${label} back`, label: "What should change? The note goes with the redo.", placeholder: "e.g. the hand moves too fast", okLabel: "Send back" });
  if (note === null) return;
  if (source === "ui") {
    await run("plan.redo", { takeId, note });
    return;
  }
  const r = await dispatch("plan.redo", { takeId, note }, { source: "keyboard" });
  if (!r.ok) useApp.getState().toast(r.error.message);
}

/**
 * `plan.passGate` as the person. A gate with blockers (slots of that stage no
 * person approved) is refused unless forced: the person sees the blockers and
 * may pass it anyway (`force: true`).
 */
export async function passGate(planId: string, stage: string, stageLabel: string, blockers: readonly string[]): Promise<void> {
  const r = await dispatch("plan.passGate", { planId, stage }, { source: "ui" });
  let left: readonly string[] = blockers;
  let why = "";
  if (r.ok) {
    const v = (r.value ?? {}) as { state?: string; blockers?: string[] };
    if (v.state === "passed" || !(v.blockers?.length ?? 0)) return;
    left = v.blockers ?? blockers;
  } else if (r.error.code === "NOT_READY" || (r.error.code === "REJECTED" && blockers.length > 0)) {
    why = r.error.message; // refused for its blockers: the person may force it
  } else {
    useApp.getState().toast(r.error.message);
    return;
  }
  const names = left.slice(0, 12).join(", ") + (left.length > 12 ? ` and ${left.length - 12} more` : "");
  const force = await confirmDialog({
    title: `Pass "${stageLabel}" anyway?`,
    message: `${why ? `${why} ` : ""}${left.length ? `${left.length} slot${left.length === 1 ? " has" : "s have"} no approved take for this stage: ${names}.` : ""} Passing records your yes with these open.`,
    okLabel: "Pass anyway",
    danger: true,
  });
  if (force) await run("plan.passGate", { planId, stage, force: true });
}

/** `spend.approve` for this plan: the person types an amount of credits */
export async function approveSpend(planId: string): Promise<void> {
  const typed = await promptDialog({
    title: "Approve spending",
    subtitle: "Paid work for this plan may spend up to this many credits (this session).",
    label: "Credits",
    placeholder: "400",
    okLabel: "Approve",
  });
  if (typed === null) return;
  const amount = Number(typed.replace(/[\s,]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) {
    useApp.getState().toast("Type a number of credits above 0.");
    return;
  }
  await run("spend.approve", { amount, planId });
}
