/**
 * The app-wide terminal, rebuilt debug-first. Every entry carries a LEVEL
 * (debug / info / warn / error) and can carry a DETAIL payload — the full
 * stack, API response body, or JSON that would be noise inline but is gold
 * when copied into a bug report. The drawer filters by level, shows a red
 * unseen-error badge while collapsed, and puts a copy button on every entry.
 *
 * Call sites:
 *   log(tag, text)                        — legacy, maps to info (9 modules)
 *   term.debug|info|warn|error(tag, text, detail?)
 */
import { create } from "zustand";

export type TermLevel = "debug" | "info" | "warn" | "error";

export interface TermEntry {
  id: number;
  time: string;
  level: TermLevel;
  tag: string;
  text: string;
  /** long-form payload (stack, response body) — collapsed behind a toggle */
  detail?: string;
}

export type TermFilter = TermLevel | "all";

interface TerminalState {
  open: boolean;
  entries: TermEntry[];
  filter: TermFilter;
  /** errors logged while the drawer was closed — the red badge count */
  unseenErrors: number;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  clear: () => void;
  setFilter: (f: TermFilter) => void;
  push: (level: TermLevel, tag: string, text: string, detail?: string) => void;
}

const MAX = 600;
let nextId = 1;

function stamp(): string {
  return new Date().toLocaleTimeString([], { hour12: false });
}

/** Open by default — the terminal is a first-class debugging surface now.
 *  The choice persists per machine (guarded: no localStorage in tests). */
function initialOpen(): boolean {
  try {
    if (typeof localStorage !== "undefined") return localStorage.getItem("bcv:terminal-open") !== "0";
  } catch {
    /* ignore */
  }
  return true;
}

function persistOpen(open: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem("bcv:terminal-open", open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export const useTerminal = create<TerminalState>((set) => ({
  open: initialOpen(),
  entries: [],
  filter: "all",
  unseenErrors: 0,
  toggle: () =>
    set((s) => {
      persistOpen(!s.open);
      return {
        open: !s.open,
        // opening the panel acknowledges the badge
        unseenErrors: s.open ? s.unseenErrors : 0,
      };
    }),
  setOpen: (open) =>
    set((s) => {
      persistOpen(open);
      return { open, unseenErrors: open ? 0 : s.unseenErrors };
    }),
  clear: () => set({ entries: [], unseenErrors: 0 }),
  setFilter: (f) => set({ filter: f }),
  push: (level, tag, text, detail) =>
    set((s) => ({
      entries: [...s.entries.slice(-MAX + 1), { id: nextId++, time: stamp(), level, tag, text, detail }],
      unseenErrors: level === "error" && !s.open ? s.unseenErrors + 1 : s.unseenErrors,
    })),
}));

/** Legacy signature — existing narrate-style call sites stay untouched. */
export function log(tag: string, text: string): void {
  useTerminal.getState().push("info", tag, text);
}

/** The debug-first API for new code (engine, queue, flow client). */
export const term = {
  debug: (tag: string, text: string, detail?: string) => useTerminal.getState().push("debug", tag, text, detail),
  info: (tag: string, text: string, detail?: string) => useTerminal.getState().push("info", tag, text, detail),
  warn: (tag: string, text: string, detail?: string) => useTerminal.getState().push("warn", tag, text, detail),
  error: (tag: string, text: string, detail?: string) => useTerminal.getState().push("error", tag, text, detail),
};

/** One line per entry, detail included — what the copy button writes. */
export function formatEntry(e: TermEntry): string {
  const head = `${e.time} [${e.level.toUpperCase()}] [${e.tag}] ${e.text}`;
  return e.detail ? `${head}\n${e.detail}` : head;
}
