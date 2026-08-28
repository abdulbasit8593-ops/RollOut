/**
 * App-level UI state: the tab strip, the active tool, which overlays are open
 * (hover preview / player modal / cheatsheet), toasts, and the ingest counter.
 * Everything about the canvas *content* lives in canvasStore instead.
 */
import { create } from "zustand";
import type { CanvasMeta, Tool } from "../types";

export interface CtxMenuItem {
  label: string;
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
  /** client (screen) coords captured on mouse-enter, used to place the card */
  x: number;
  y: number;
}

interface Toast {
  id: number;
  text: string;
}

export interface AppState {
  ready: boolean;
  canvases: CanvasMeta[];
  activeId: string | null;

  tool: Tool;
  spaceHeld: boolean;
  /** true while panning / dragging nodes — hover preview stays away */
  interacting: boolean;

  /** which top-level surface is showing */
  view: "canvas" | "library" | "prompts" | "docs" | "settings" | "gallery";
  /** the generator asking for a prompt from the library, if any */
  promptPicker:
    | { genId: string; kind: "image" | "video" }
    | { mp: { docId: string; mpId: string }; kind: "image" | "video" }
    | null;
  hover: HoverTarget | null;
  /** the node shown in the right panel + which tab + open/collapsed states */
  inspectorNodeId: string | null;
  rightTab: "preview" | "metadata";
  rightOpen: boolean;
  leftOpen: boolean;
  cheatsheetOpen: boolean;
  /** an imageGen node whose prompt box should grab focus (set by + button) */
  focusPromptId: string | null;
  ctxMenu: CtxMenu | null;
  /** after switching canvases, center on the node carrying this stamp */
  pendingFocus: { key: "lineId" | "markId"; value: string } | null;
  /** batch 'Append to prompts…' modal target */
  promptAppend: { ids: string[] } | null;
  /** inspector width per project (null/absent = auto), persisted */
  inspectorW: Record<string, number>;
  fullscreen: { kind: "image" | "video"; src: string; name?: string; libraryItemId?: string } | null;
  galleryDockOpen: boolean;
  /** canvas tools rail: embedded library panel */
  /** library tool panel, per hosting view */
  libOpen: { canvas: boolean; docs: boolean };
  /** F2 inline rename: the node being renamed */
  renamingNode: string | null;
  linesOpen: boolean;

  queuePending: number;
  toasts: Toast[];

  setReady: (v: boolean) => void;
  setCanvases: (list: CanvasMeta[], activeId: string | null) => void;
  setTool: (t: Tool) => void;
  setSpaceHeld: (v: boolean) => void;
  setInteracting: (v: boolean) => void;
  setHover: (h: HoverTarget | null) => void;
  setView: (view: "canvas" | "library" | "prompts" | "docs" | "settings" | "gallery") => void;
  openPromptPicker: (
    picker: { genId: string; kind: "image" | "video" } | { mp: { docId: string; mpId: string }; kind: "image" | "video" },
  ) => void;
  closePromptPicker: () => void;
  openInspector: (nodeId: string, tab: "preview" | "metadata") => void;
  setInspectorNode: (nodeId: string | null) => void;
  setRightTab: (tab: "preview" | "metadata") => void;
  toggleRight: (open?: boolean) => void;
  toggleLeft: (open?: boolean) => void;
  toggleCheatsheet: (open?: boolean) => void;
  setFocusPrompt: (nodeId: string | null) => void;
  openCtxMenu: (menu: CtxMenu) => void;
  setPendingFocus: (f: { key: "lineId" | "markId"; value: string } | null) => void;
  setPromptAppend: (t: { ids: string[] } | null) => void;
  setInspectorW: (projectId: string, w: number | null) => void;
  setFullscreen: (f: { kind: "image" | "video"; src: string; name?: string; libraryItemId?: string } | null) => void;
  setGalleryDockOpen: (open: boolean) => void;
  setLibOpen: (view: "canvas" | "docs", open: boolean) => void;
  setRenamingNode: (id: string | null) => void;
  setLinesOpen: (open: boolean) => void;
  closeCtxMenu: () => void;
  bumpQueue: (delta: number) => void;
  toast: (text: string) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;

export const useApp = create<AppState>((set) => ({
  ready: false,
  canvases: [],
  activeId: null,

  tool: "select",
  spaceHeld: false,
  interacting: false,

  view: "canvas",
  promptPicker: null,
  hover: null,
  inspectorNodeId: null,
  rightTab: "metadata",
  rightOpen: false,
  leftOpen: false,
  cheatsheetOpen: false,
  focusPromptId: null,
  ctxMenu: null,
  pendingFocus: null,
  promptAppend: null,
  fullscreen: null,
  galleryDockOpen: false,
  libOpen: { canvas: false, docs: true },
  renamingNode: null,
  linesOpen: false,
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
  setCanvases: (list, activeId) => set({ canvases: list, activeId }),
  setTool: (t) => set({ tool: t }),
  setSpaceHeld: (v) => set({ spaceHeld: v }),
  setInteracting: (v) => set((s) => ({ interacting: v, hover: v ? null : s.hover })),
  setHover: (h) => set({ hover: h }),
  setView: (view) => set({ view, hover: null }),
  openPromptPicker: (promptPicker) => set({ promptPicker }),
  closePromptPicker: () => set({ promptPicker: null }),
  setPendingFocus: (pendingFocus) => set({ pendingFocus }),
  setPromptAppend: (promptAppend) => set({ promptAppend }),
  setFullscreen: (fullscreen) => set({ fullscreen }),
  setGalleryDockOpen: (galleryDockOpen) => set({ galleryDockOpen }),
  setLibOpen: (view, open) => set((st) => ({ libOpen: { ...st.libOpen, [view]: open } })),
  setRenamingNode: (renamingNode) => set({ renamingNode }),
  setLinesOpen: (linesOpen) => set({ linesOpen }),
  setInspectorW: (projectId, w) =>
    set((st) => {
      const inspectorW = { ...st.inspectorW };
      if (w == null) delete inspectorW[projectId];
      else inspectorW[projectId] = Math.round(w);
      localStorage.setItem("bcv:inspectorW", JSON.stringify(inspectorW));
      return { inspectorW };
    }),
  openInspector: (nodeId, tab) => set({ inspectorNodeId: nodeId, rightTab: tab, rightOpen: true, hover: null }),
  setInspectorNode: (nodeId) => set({ inspectorNodeId: nodeId }),
  setRightTab: (tab) => set({ rightTab: tab }),
  toggleRight: (open) => set((s) => ({ rightOpen: open ?? !s.rightOpen })),
  toggleLeft: (open) => set((s) => ({ leftOpen: open ?? !s.leftOpen })),
  toggleCheatsheet: (open) => set((s) => ({ cheatsheetOpen: open ?? !s.cheatsheetOpen })),
  setFocusPrompt: (nodeId) => set({ focusPromptId: nodeId }),
  openCtxMenu: (menu) => set({ ctxMenu: menu }),
  closeCtxMenu: () => set({ ctxMenu: null }),
  bumpQueue: (delta) => set((s) => ({ queuePending: Math.max(0, s.queuePending + delta) })),
  toast: (text) =>
    set((s) => {
      const id = toastSeq++;
      setTimeout(() => useApp.getState().dismissToast(id), 2600);
      return { toasts: [...s.toasts.slice(-3), { id, text }] };
    }),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
