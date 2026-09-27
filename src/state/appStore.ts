/**
 * App-level UI state: the tab strip, the active tool, which view is showing,
 * the single hover slot (inline card video), the fullscreen slot, panel
 * widths, toasts, and the ingest counter. Everything about the canvas
 * *content* lives in canvasStore instead.
 */
import { create } from "zustand";
import { eventHub } from "../kernel/events/hub";
import type { CanvasMeta, Tool } from "../types";

export interface CtxMenuItem {
  label: string;
  /** 2026-09-17: a shortcut, drawn small and dim at the row's right edge (a trailing "(Ctrl+X)" in the label is lifted out automatically) */
  hint?: string;
  danger?: boolean;
  run?: () => void;
  /** flyout submenu (hover to open) */
  children?: CtxMenuItem[];
}
export interface CtxMenu {
  x: number;
  y: number;
  items: CtxMenuItem[];
}

export interface HoverTarget {
  nodeId: string;
}

/** FP1-2: the Inspector's two tabs */
export type InspectorTab = "edit" | "details";

/**
 * What the fullscreen overlay shows. The NODE form (FP1-2) renders MediaView
 * for a canvas node — trim, speed and (FP1-3) grading included, siblings
 * reachable with the arrow keys. The legacy src form stays for the Library
 * editor and Studio's sequence player (their `loop`/`onEnded` contract).
 */
export type FullscreenTarget =
  | { nodeId: string }
  | { kind: "image" | "video"; src: string; name?: string; libraryItemId?: string; loop?: boolean; onEnded?: () => void; onError?: () => void };

/** Phase 12: a toast may carry ONE action button (e.g. the duplicate-request
 *  hint's "Show it"); actionable toasts live longer so the button is reachable. */
export interface ToastAction {
  label: string;
  run: () => void;
}

interface Toast {
  id: number;
  text: string;
  action?: ToastAction;
}

export interface AppState {
  ready: boolean;
  /** FP2-0: which boot step is running, for the splash (null before the chain starts) */
  bootStage: { label: string; index: number; total: number } | null;
  canvases: CanvasMeta[];
  activeId: string | null;

  tool: Tool;
  spaceHeld: boolean;
  /** true while panning / dragging nodes — hover preview stays away */
  interacting: boolean;

  /** which top-level surface is showing — a tab id from the kernel tab registry (Phase 7: tabs are contributions, so this is a string; `view.set` validates it) */
  view: string;
  hover: HoverTarget | null;
  cheatsheetOpen: boolean;
  /** the Ctrl+K command palette (Phase 2) */
  paletteOpen: boolean;
  /** an imageGen node whose prompt box should grab focus (set by + button) */
  focusPromptId: string | null;
  ctxMenu: CtxMenu | null;
  /** after switching canvases, center on the node carrying this stamp */
  /** "id" matches node.id; "lineId"/"markId" match node.data[key] (Phase 3 widened it for clickable terminal entries; P9.1 reuses it) */
  pendingFocus: { key: "id" | "lineId" | "markId"; value: string } | null;
  /** Phase 12: run.show stamps this; the Processes tab consumes + clears it. */
  pendingRunReveal: string | null;
  /** batch 'Append to prompts…' modal target */
  promptAppend: { ids: string[] } | null;
  /** inspector width per project (null/absent = auto), persisted */
  inspectorW: Record<string, number>;
  /** FP1-2: the canvas Inspector panel — open (persisted), which tab, which grading tab */
  inspectorOpen: boolean;
  /** 2026-09-20: the name of the canvas being opened — the veil over the canvas shows while it is set */
  canvasOpening: string | null;
  setCanvasOpening: (name: string | null) => void;
  /** 2026-09-18: the debug HUD overlay (F8) */
  debugHud: boolean;
  inspectorTab: InspectorTab;
  adjustTab: string | null;
  /** FP3-1: the subpanel RIGHT of the preview (Edit | Details) and the Adjust panel LEFT of it — session state */
  inspectorSub: boolean;
  adjustOpen: boolean;
  fullscreen: FullscreenTarget | null;
  /** library tool panel, per hosting view — `canvas` is DERIVED from the left dock since FP1-4 (open ⇔ sidebarPanel === "library") */
  libOpen: { canvas: boolean; docs: boolean };
  /** FP1-4: the left dock — the open panel id (null = collapsed), the one to restore on expand, the panel width; persisted */
  sidebarPanel: string | null;
  sidebarLast: string;
  sidebarW: number;
  /** F2 inline rename: the node being renamed */
  renamingNode: string | null;

  queuePending: number;
  toasts: Toast[];

  setSidebarPanel: (id: string | null) => void;
  setSidebarW: (w: number) => void;
  setReady: (v: boolean) => void;
  setBootStage: (s: AppState["bootStage"]) => void;
  setCanvases: (list: CanvasMeta[], activeId: string | null) => void;
  setTool: (t: Tool) => void;
  setSpaceHeld: (v: boolean) => void;
  setInteracting: (v: boolean) => void;
  setHover: (h: HoverTarget | null) => void;
  setView: (view: string) => void;
  toggleCheatsheet: (open?: boolean) => void;
  togglePalette: (open?: boolean) => void;
  setFocusPrompt: (nodeId: string | null) => void;
  openCtxMenu: (menu: CtxMenu) => void;
  setPendingFocus: (f: { key: "id" | "lineId" | "markId"; value: string } | null) => void;
  setPendingRunReveal: (runId: string | null) => void;
  setPromptAppend: (t: { ids: string[] } | null) => void;
  setInspectorW: (projectId: string, w: number | null) => void;
  setInspectorOpen: (open: boolean) => void;
  setDebugHud: (on: boolean) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setAdjustTab: (tab: string | null) => void;
  setInspectorSub: (open: boolean) => void;
  setAdjustOpen: (open: boolean) => void;
  setFullscreen: (f: FullscreenTarget | null) => void;
  setLibOpen: (view: "canvas" | "docs", open: boolean) => void;
  setRenamingNode: (id: string | null) => void;
  closeCtxMenu: () => void;
  toast: (text: string, action?: ToastAction) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;

// FP1-4: the left dock's persisted choices (a private window simply forgets them)
const SIDEBAR_DEFAULT = "navigator";
/** the persisted choice: absent = the default (Navigator), "" = collapsed, else the panel id */
export const parseSidebarChoice = (raw: string | null): string | null => (raw === null ? SIDEBAR_DEFAULT : raw === "" ? null : raw);
const readSidebar = (): string | null => {
  try {
    return parseSidebarChoice(localStorage.getItem("bcv:sidebarPanel"));
  } catch {
    return SIDEBAR_DEFAULT;
  }
};
export const SIDEBAR_MIN_W = 220;
/** the dock may take up to 60 % of the window (no window = tests: no upper clamp) */
export const clampSidebarW = (w: number): number => Math.round(Math.min(typeof window === "undefined" ? Infinity : Math.round(window.innerWidth * 0.6), Math.max(SIDEBAR_MIN_W, w)));
const persistSidebar = (id: string | null) => {
  try {
    localStorage.setItem("bcv:sidebarPanel", id ?? "");
  } catch {
    /* not persisted */
  }
};
const readSidebarW = (): number => {
  try {
    return Number(localStorage.getItem("bcv:sidebarW")) || 280;
  } catch {
    return 280;
  }
};
const initialSidebar = readSidebar();

export const useApp = create<AppState>((set) => ({
  ready: false,
  bootStage: null,
  canvases: [],
  activeId: null,

  tool: "select",
  spaceHeld: false,
  interacting: false,
  canvasOpening: null,

  view: "canvas",
  hover: null,
  cheatsheetOpen: false,
  paletteOpen: false,
  focusPromptId: null,
  ctxMenu: null,
  pendingFocus: null,
  pendingRunReveal: null,
  promptAppend: null,
  fullscreen: null,
  libOpen: { canvas: initialSidebar === "library", docs: true },
  sidebarPanel: initialSidebar,
  sidebarLast: initialSidebar ?? SIDEBAR_DEFAULT,
  sidebarW: readSidebarW(),
  renamingNode: null,
  inspectorOpen: (() => {
    try {
      return localStorage.getItem("bcv:inspectorOpen") !== "0";
    } catch {
      return true;
    }
  })(),
  debugHud: (() => {
    try {
      return localStorage.getItem("bcv:debugHud") === "1";
    } catch {
      return false;
    }
  })(),
  inspectorTab: "details",
  adjustTab: null,
  inspectorSub: true, // 2026-09-17: the Details block under the preview starts open
  adjustOpen: false,
  inspectorW: (() => {
    try {
      return JSON.parse(localStorage.getItem("bcv:inspectorW") ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  })(),

  queuePending: 0,
  toasts: [],

  setReady: (v) => set({ ready: v }),
  setBootStage: (bootStage) => set({ bootStage }),
  setCanvases: (list, activeId) => set({ canvases: list, activeId }),
  setTool: (t) => set({ tool: t }),
  setSpaceHeld: (v) => set({ spaceHeld: v }),
  setInteracting: (v) => set((s) => ({ interacting: v, hover: v ? null : s.hover })),
  setCanvasOpening: (canvasOpening) => set({ canvasOpening }),
  setHover: (h) => set({ hover: h }),
  setView: (view) => set({ view, hover: null }),
  setPendingFocus: (pendingFocus) => set({ pendingFocus }),
  setPendingRunReveal: (pendingRunReveal) => set({ pendingRunReveal }),
  setPromptAppend: (promptAppend) => set({ promptAppend }),
  setFullscreen: (fullscreen) => set({ fullscreen }),
  setInspectorOpen: (inspectorOpen) => {
    try {
      localStorage.setItem("bcv:inspectorOpen", inspectorOpen ? "1" : "0");
    } catch {
      /* private mode etc. — the choice just does not persist */
    }
    set({ inspectorOpen });
  },
  setDebugHud: (on) => {
    try {
      localStorage.setItem("bcv:debugHud", on ? "1" : "0");
    } catch {
      /* private mode */
    }
    set({ debugHud: on });
  },
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setAdjustTab: (adjustTab) => set({ adjustTab }),
  setInspectorSub: (inspectorSub) => set({ inspectorSub }),
  setAdjustOpen: (adjustOpen) => set({ adjustOpen }),
  setLibOpen: (view, open) =>
    set((st) => {
      if (view !== "canvas") return { libOpen: { ...st.libOpen, [view]: open } };
      // the canvas Library IS the dock's library panel (FP1-4): opening it opens the panel, closing it collapses the dock only when it was showing the Library
      const id = open ? "library" : st.sidebarPanel === "library" ? null : st.sidebarPanel;
      persistSidebar(id);
      return { sidebarPanel: id, sidebarLast: id ?? st.sidebarLast, libOpen: { ...st.libOpen, canvas: id === "library" } };
    }),
  setSidebarPanel: (id) =>
    set((st) => {
      persistSidebar(id);
      return { sidebarPanel: id, sidebarLast: id ?? st.sidebarLast, libOpen: { ...st.libOpen, canvas: id === "library" } };
    }),
  setSidebarW: (w) => {
    const clamped = clampSidebarW(w);
    try {
      localStorage.setItem("bcv:sidebarW", String(clamped));
    } catch {
      /* not persisted */
    }
    set({ sidebarW: clamped });
  },
  setRenamingNode: (renamingNode) => set({ renamingNode }),
  setInspectorW: (projectId, w) =>
    set((st) => {
      const inspectorW = { ...st.inspectorW };
      if (w == null) delete inspectorW[projectId];
      else inspectorW[projectId] = Math.round(w);
      localStorage.setItem("bcv:inspectorW", JSON.stringify(inspectorW));
      return { inspectorW };
    }),
  toggleCheatsheet: (open) => set((s) => ({ cheatsheetOpen: open ?? !s.cheatsheetOpen })),
  togglePalette: (open) => set((s) => ({ paletteOpen: open ?? !s.paletteOpen })),
  setFocusPrompt: (nodeId) => set({ focusPromptId: nodeId }),
  openCtxMenu: (menu) => set({ ctxMenu: menu }),
  closeCtxMenu: () => set({ ctxMenu: null }),
  toast: (text, action) =>
    set((s) => {
      const id = toastSeq++;
      // an actionable toast needs time to be clicked (Phase 12)
      setTimeout(() => useApp.getState().dismissToast(id), action ? 6000 : 2600);
      return { toasts: [...s.toasts.slice(-3), { id, text, ...(action ? { action } : {}) }] };
    }),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

// The one adapter between the kernel's work stream and the UI counter
// (the shell bar's "processing N…", EmptyHint). Installed HERE, at module
// evaluation, because every test that generates or ingests imports this
// store — there is no kernel bootstrap in vitest (Phase 3). Clamped at 0 (C27).
eventHub.on("work.pendingChanged", (e) => {
  const { delta } = e.payload as { delta: number };
  useApp.setState((s) => ({ queuePending: Math.max(0, s.queuePending + delta) }));
});
