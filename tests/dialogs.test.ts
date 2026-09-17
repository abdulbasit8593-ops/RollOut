/**
 * The app's popups (2026-09-17): the dialog stack, and the two shorthands —
 * a prompt resolves with the text on Save and null on any other close, a
 * confirm resolves true only on its primary action. Headless: the store and
 * the resolution rules, no rendering.
 */
import { describe, expect, it } from "vitest";
import { confirmDialog, openDialog, promptDialog, useDialogs } from "../src/ui/dialogs";

const top = () => useDialogs.getState().stack[useDialogs.getState().stack.length - 1];

describe("the dialog stack", () => {
  it("opens on top, closes the top by default or a named one, and resolves openDialog when closed", async () => {
    useDialogs.setState({ stack: [] });
    let closed = false;
    const p = openDialog({ title: "First", onClose: () => (closed = true) });
    const second = useDialogs.getState().open({ title: "Second" });
    expect(useDialogs.getState().stack.map((d) => d.title)).toEqual(["First", "Second"]);
    useDialogs.getState().close(second);
    expect(useDialogs.getState().stack.map((d) => d.title)).toEqual(["First"]);
    useDialogs.getState().close();
    await p;
    expect(closed).toBe(true);
    expect(useDialogs.getState().stack).toEqual([]);
  });
  it("a confirm resolves true on its primary action and false on a plain close; a prompt resolves the text on Save, null when dismissed", async () => {
    useDialogs.setState({ stack: [] });
    const c1 = confirmDialog({ title: "Delete?", okLabel: "Delete", danger: true });
    const d = top();
    expect(d.actions!.map((a) => a.label)).toEqual(["Cancel", "Delete"]);
    expect(d.actions![1].danger).toBe(true);
    await d.actions![1].run!();
    useDialogs.getState().close(d.id);
    expect(await c1).toBe(true);
    const c2 = confirmDialog({ title: "Again?" });
    useDialogs.getState().close();
    expect(await c2).toBe(false);
    const p1 = promptDialog({ title: "Rename", value: "Old" });
    const pd = top();
    expect(pd.actions![1].label).toBe("Save");
    await pd.actions![1].run!(); // saves what the field holds — the initial value, untouched here
    useDialogs.getState().close(pd.id);
    expect(await p1).toBe("Old");
    const p2 = promptDialog({ title: "Rename" });
    useDialogs.getState().close();
    expect(await p2).toBe(null);
    expect(useDialogs.getState().stack).toEqual([]);
  });
});
