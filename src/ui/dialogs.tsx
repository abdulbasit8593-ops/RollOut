/**
 * The app's popups (2026-09-17): ONE styled dialog for everything that used
 * to be a browser prompt / confirm or an ad-hoc box — the sequence settings,
 * renames, deletes, "add videos to this sequence". A dialog is a spec on a
 * stack: a title, a body (any React, or a function of the close handle), and
 * ACTIONS supplied by whoever opens it (Save / Cancel / Add 3 videos …). The
 * host draws the frame — a close ×, Escape, and a click outside all close it;
 * an action's `run` may return false to keep the dialog open (a form that
 * failed). `promptDialog` / `confirmDialog` are the two shorthands. Plugins
 * reach it through `ctx.ui.dialog / prompt / confirm`. Each open dialog is a
 * blocking MODAL of the key router (`dialog:<id>`, pushed in stack order, so
 * the top dialog owns the keys — over the fullscreen viewer too): Escape
 * closes it, even from its field; Enter outside a field or a button runs the
 * primary action.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { useModal } from "../shortcuts/useSurface";
import type { Binding } from "../kernel/registry/surfaces";

export interface DialogAction {
  label: string;
  /** the accent button (Enter triggers it) */
  primary?: boolean;
  danger?: boolean;
  /** false (or a promise of false) keeps the dialog open */
  run?: () => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
}

export interface DialogSpec {
  title: string;
  /** a line under the title */
  subtitle?: string;
  body?: ReactNode | ((api: { close: () => void }) => ReactNode);
  actions?: DialogAction[];
  /** px; default 440 */
  width?: number;
  /** called once, however the dialog closed (× / Escape / outside / an action) */
  onClose?: () => void;
  /** default true — false keeps a click outside from closing it */
  closeOnBackdrop?: boolean;
}

interface Open extends DialogSpec {
  id: string;
}

interface DialogsState {
  stack: Open[];
  open: (spec: DialogSpec) => string;
  close: (id?: string) => void;
}

let seq = 0;

export const useDialogs = create<DialogsState>((set, get) => ({
  stack: [],
  open: (spec) => {
    const id = `dlg_${++seq}`;
    set((s) => ({ stack: [...s.stack, { ...spec, id }] }));
    return id;
  },
  close: (id) => {
    const top = get().stack[get().stack.length - 1];
    const target = id ? get().stack.find((d) => d.id === id) : top;
    if (!target) return;
    set((s) => ({ stack: s.stack.filter((d) => d.id !== target.id) }));
    try {
      target.onClose?.();
    } catch {
      /* a throwing onClose must not keep the popup */
    }
  },
}));

/** open a dialog; resolves when it closes (whichever way) */
export function openDialog(spec: DialogSpec): Promise<void> {
  return new Promise((resolve) => {
    const prev = spec.onClose;
    useDialogs.getState().open({
      ...spec,
      onClose: () => {
        prev?.();
        resolve();
      },
    });
  });
}

export function closeDialog(id?: string): void {
  useDialogs.getState().close(id);
}

/** a one-line text prompt: resolves with the trimmed text, or null when cancelled */
export function promptDialog(p: { title: string; label?: string; value?: string; placeholder?: string; okLabel?: string; subtitle?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    let value = p.value ?? "";
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    useDialogs.getState().open({
      title: p.title,
      subtitle: p.subtitle,
      width: 400,
      body: () => (
        <PromptBody
          label={p.label}
          value={value}
          placeholder={p.placeholder}
          onChange={(v) => (value = v)}
          onSubmit={() => {
            finish(value.trim() || null);
            useDialogs.getState().close();
          }}
        />
      ),
      actions: [{ label: "Cancel" }, { label: p.okLabel ?? "Save", primary: true, run: () => finish(value.trim() || null) }],
      onClose: () => finish(null),
    });
  });
}

/** a yes / no question: resolves true on the primary action */
export function confirmDialog(p: { title: string; message?: ReactNode; okLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    useDialogs.getState().open({
      title: p.title,
      width: 420,
      body: p.message ? <div className="dlg-text">{p.message}</div> : undefined,
      actions: [{ label: p.cancelLabel ?? "Cancel" }, { label: p.okLabel ?? "OK", primary: !p.danger, danger: p.danger, run: () => finish(true) }],
      onClose: () => finish(false),
    });
  });
}

function PromptBody({ label, value, placeholder, onChange, onSubmit }: { label?: string; value: string; placeholder?: string; onChange: (v: string) => void; onSubmit: () => void }) {
  const [v, setV] = useState(value);
  return (
    <label className="dlg-field">
      {label && <span>{label}</span>}
      <input
        className="dlg-input"
        autoFocus
        value={v}
        placeholder={placeholder}
        onChange={(e) => {
          setV(e.target.value);
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") onSubmit();
        }}
        onFocus={(e) => e.currentTarget.select()}
      />
    </label>
  );
}

/** a dialog's key table: Escape closes it (even from its field); Enter outside a textarea / field / button runs the primary action (null = the key stays the widget's) */
export function dialogBindings(close: () => void, primary: (() => void) | null): Binding[] {
  return [
    { id: "dialog.close", label: "Close the dialog", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "close the dialog", run: close }) },
    { id: "dialog.primary", label: "Run the dialog's main action", match: { combo: "Enter" }, repeat: "ignore", run: (k) => (k.target.inTextarea || k.target.inFormControl || !primary ? null : { local: "the dialog's main action", run: primary }) },
  ];
}

function DialogBox({ d }: { d: Open }) {
  const close = () => useDialogs.getState().close(d.id);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const act = async (a: DialogAction) => {
    if (busy || a.disabled) return;
    setBusy(true);
    try {
      const r = await a.run?.();
      if (r !== false) close();
    } catch (e) {
      console.warn("[dialog] an action threw", e);
    } finally {
      setBusy(false);
    }
  };
  const primary = d.actions?.find((a) => a.primary);
  useModal({ id: `dialog:${d.id}`, block: true, bindings: dialogBindings(close, primary ? () => void act(primary) : null) });
  useEffect(() => {
    // focus the first field, else the box itself, so Escape / Enter land here
    const box = boxRef.current;
    if (!box) return;
    const first = box.querySelector<HTMLElement>("input, select, textarea, [tabindex]");
    (first ?? box).focus();
  }, []);
  const body = typeof d.body === "function" ? d.body({ close }) : d.body;
  return (
    <div className="dlg-backdrop" onPointerDown={() => d.closeOnBackdrop !== false && close()} onContextMenu={(e) => e.preventDefault()}>
      <div className="dlg" ref={boxRef} role="dialog" aria-modal="true" aria-label={d.title} tabIndex={-1} style={{ width: d.width ?? 440 }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="dlg-head">
          <div>
            <div className="dlg-title">{d.title}</div>
            {d.subtitle && <div className="dlg-subtitle">{d.subtitle}</div>}
          </div>
          <button className="icon-btn dlg-close" title="Close (Esc)" onClick={close}>
            <XIcon size={14} />
          </button>
        </div>
        {body && <div className="dlg-body">{body}</div>}
        {d.actions && d.actions.length > 0 && (
          <div className="dlg-actions">
            {d.actions.map((a, i) => (
              <button key={i} className={`panel-btn${a.primary ? " accent" : ""}${a.danger ? " danger" : ""}`} disabled={busy || a.disabled} onClick={() => void act(a)}>
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** mounted once by the app shell */
export function DialogHost() {
  const stack = useDialogs((s) => s.stack);
  if (stack.length === 0) return null;
  return (
    <>
      {stack.map((d) => (
        <DialogBox key={d.id} d={d} />
      ))}
    </>
  );
}
