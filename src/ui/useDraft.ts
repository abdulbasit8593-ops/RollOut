/**
 * A text field that commits through a COMMAND (the FP2-2 rule of the Documents tab, as a shared hook): the
 * draft is local while the user types, and the command fires once after a
 * pause (`delay`, default 400 ms) or on blur — never per keystroke. One pause
 * = one action-log row and, for a command that snapshots, one undo step.
 *
 * The pure half (`createDraftCommitter`) holds the rules so they can be
 * tested with fake timers:
 * - `change(v)` restarts the pause timer; `flush()` commits now (blur);
 * - nothing is committed when the draft equals the stored value;
 * - `setBase(v)` is the stored value arriving: our own commit coming back is
 *   KEPT (the user may already be typing further), anything else (an undo, an
 *   agent's write) is ADOPTED and drops the pending commit;
 * - `dispose()` commits what is pending (the field unmounts mid-pause).
 */
import { useEffect, useRef, useState } from "react";

export interface DraftCommitter {
  /** the user typed: restart the pause timer */
  change(v: string): void;
  /** commit the pending draft now (blur); a no-op when nothing is pending */
  flush(): void;
  /** the stored value changed: "keep" = our own commit came back, "adopt" = an outside change the field must show */
  setBase(v: string): "keep" | "adopt";
  /** flush and stop (the field unmounts) */
  dispose(): void;
}

export function createDraftCommitter(opts: { base: string; delay: number; commit: (v: string) => void }): DraftCommitter {
  let base = opts.base;
  let pending: string | null = null;
  let lastSent: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const flush = () => {
    stop();
    const v = pending;
    pending = null;
    if (v === null || v === base) return;
    lastSent = v;
    opts.commit(v);
  };
  return {
    change(v) {
      pending = v;
      stop();
      timer = setTimeout(flush, opts.delay);
    },
    flush,
    setBase(v) {
      base = v;
      const ours = v === lastSent;
      lastSent = null; // the echo is consumed: the same value arriving again later (a redo) is an outside change
      if (ours) return "keep";
      pending = null;
      stop();
      return "adopt";
    },
    dispose: flush,
  };
}

/** The React half: `draft` is what the field shows; wire `onChange` and call `flush` on blur. */
export function useDraft(value: string, commit: (v: string) => void, delay = 400): { draft: string; onChange: (v: string) => void; flush: () => void } {
  const [draft, setDraft] = useState(value);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const core = useRef<DraftCommitter | null>(null);
  core.current ??= createDraftCommitter({ base: value, delay, commit: (v) => commitRef.current(v) });
  useEffect(() => {
    if (core.current!.setBase(value) === "adopt") setDraft(value);
  }, [value]);
  useEffect(() => () => core.current!.dispose(), []);
  return {
    draft,
    onChange: (v) => {
      setDraft(v);
      core.current!.change(v);
    },
    flush: () => core.current!.flush(),
  };
}
