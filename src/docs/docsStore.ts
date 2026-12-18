/**
 * Documents state + persistence: docs in their own IndexedDB
 * ('broll-docs'), plus the left/right extra-word menus edited in Settings.
 */
import { create } from "zustand";
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "../kernel/services/databases";
import { unzipSync, strFromU8 } from "fflate";
import { useApp } from "../state/appStore";
import { newId } from "../utils/ids";
import {
  addMark as coreAddMark,
  autoStructure,
  buildIndexes,
  docxXmlToParas,
  mergeLines,
  refindMarks,
  removeMark as coreRemoveMark,
  structureBlocks,
  splitIntoLines,
  splitLineAt,
  textToLines,
  type DocxPara,
} from "./docsCore";
import { log } from "../plugins/terminal/store";
import { resolveOpenRouterKey } from "./openrouterKey";
import { oldestProjectId, useProjects } from "../projects/projectsStore";
import {
  DEFAULT_EXTRAS,
  type ClipRef,
  type DocEntry,
  type DocGroup,
  type DocLine,
  type ExtrasSettings,
  type FrameRef,
  type KitDocumentData,
  MODEL_DURATIONS,
  type DocModel,
} from "./types";

let db: Promise<IDBPDatabase> | null = null;
/** The ONE way to open the docs database: any other opener (e.g. the project cascade) must go through this so the
 *  object stores are created on first open — an `openDB("broll-docs", 1)` without the upgrade creates an empty DB. */
export function openDocsDb(): Promise<IDBPDatabase> {
  return getDb();
}

function getDb(): Promise<IDBPDatabase> {
  if (!db) {
    db = openDB("broll-docs", 1, {
      upgrade(d) {
        d.createObjectStore("docs", { keyPath: "id" });
        d.createObjectStore("settings");
      },
    });
  }
  return db;
}
registerDbCloser("broll-docs", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});

function newLine(text: string): DocLine {
  return {
    id: newId("line"),
    text,
    brolls: [],
    leftExtras: [],
    rightExtras: [],
    durationSec: 8,
    model: "veo-3.1",
  };
}

export interface FramePickTarget {
  docId: string;
  lineId: string;
  brollId?: string;
  slot: "start" | "end";
}

interface DocsState {
  ready: boolean;
  docs: Record<string, DocEntry>;
  selectedId: string | null;
  /** which group new source lines flow into */
  targetGroupId: string | null;
  extras: ExtrasSettings;
  framePick: FramePickTarget | null;
  framePickRect: { left: number; top: number; bottom: number } | null;
  /** which line the user is editing / focused on (highlight) */
  activeLineId: string | null;
  /** the b-roll block the mini Library assigns clips to */
  activeBroll: { lineId: string; markId: string } | null;
  /** caret restoration after merges/splits */
  caretTo: { lineId: string; offset: number } | null;
  /** the on-the-fly source editor overlay */
  /** which middle-area tab is showing */
  midTab: "text" | "structure" | "kit";
  /** the zoomable media previewer */
  preview: { kind: "image" | "video"; src: string; name: string } | null;
  /** what the middle section shows: the document or a master prompt editor */
  docView: { kind: "document" } | { kind: "masterPrompt"; id: string };
  /** group to scroll into view (consumed by the editor) */
  navTarget: string | null;
  /** the ONE group the middle section shows */
  focusedGroupId: string | null;
  /** line to scroll/flash after a b-roll jump */
  lineNav: string | null;
  /** the big player docked inside the library panel */
  libPlayer: { itemId: string } | null;

  init: () => Promise<void>;
  uploadDocument: () => Promise<void>;
  /** FP2-2: import plain text (one paragraph per line; HOOK / BODY headers structure it) — replaces the project's document content like an upload */
  importText: (name: string, text: string) => void;
  importParas: (name: string, paras: DocxPara[]) => void;
  /** Upsert a structured kit document for a specific project (preserves id/createdAt on re-import). */
  importKitDoc: (input: {
    projectId: string;
    name: string;
    source: string[];
    groups: DocGroup[];
    masterPrompts?: DocEntry["masterPrompts"];
    kit: KitDocumentData;
  }) => Promise<string>;
  updateKitInstructions: (docId: string, text: string) => void;
  createBlankDocument: () => void;
  deleteDocument: (id: string) => void;
  select: (id: string | null) => void;
  updateDoc: (id: string, patch: Partial<DocEntry>) => void;

  addGroup: (docId: string, kind: DocGroup["kind"]) => void;
  /** OpenRouter fallback when a script has no recognizable headers */
  aiStructure: (docId: string) => Promise<void>;
  deleteGroup: (docId: string, groupId: string) => void;
  setTargetGroup: (groupId: string | null) => void;
  addSourceLine: (docId: string, sourceIndex: number) => void;
  addManualLine: (docId: string, groupId: string, text: string) => void;
  deleteLine: (docId: string, groupId: string, lineId: string) => void;
  patchLine: (docId: string, lineId: string, fn: (l: DocLine) => DocLine) => void;

  markBroll: (docId: string, lineId: string, start: number, end: number) => void;
  unmarkBroll: (docId: string, lineId: string, markId: string) => void;
  cycleDuration: (docId: string, lineId: string) => void;
  toggleModel: (docId: string, lineId: string) => void;
  addExtra: (docId: string, lineId: string, side: "left" | "right", word: string) => void;
  removeExtra: (docId: string, lineId: string, side: "left" | "right", at: number) => void;

  openFramePick: (target: FramePickTarget, rect: { left: number; top: number; bottom: number }) => void;
  closeFramePick: () => void;
  setFrame: (target: FramePickTarget, frame: FrameRef | null) => void;

  setExtrasSettings: (extras: ExtrasSettings) => void;

  setActiveLine: (lineId: string | null) => void;
  setActiveBroll: (target: { lineId: string; markId: string } | null) => void;
  updateLineText: (docId: string, lineId: string, text: string) => void;
  mergeLineUp: (docId: string, groupId: string, lineId: string) => void;
  mergeLineDown: (docId: string, groupId: string, lineId: string) => void;
  splitLine: (docId: string, groupId: string, lineId: string, offset: number) => void;
  /** 2026-10-11: a line into another group at a position (the end when omitted) — everything on the line travels */
  moveLine: (docId: string, lineId: string, toGroupId: string, index?: number) => void;
  /** 2026-10-11: the lines from `atLineId` on become a NEW group of the same kind right after; returns its id (null = nothing to split) */
  splitGroup: (docId: string, groupId: string, atLineId: string) => string | null;
  consumeCaret: () => { lineId: string; offset: number } | null;
  assignClip: (target: { lineId: string; markId: string }, clip: ClipRef | null) => void;
  setMidTab: (tab: "text" | "structure" | "kit") => void;
  reparseSource: (docId: string, text: string) => void;
  applyBlocks: (docId: string, blocks: string[], assigns: import("./docsCore").BlockAssign[]) => void;
  openPreview: (p: { kind: "image" | "video"; src: string; name: string }) => void;
  closePreview: () => void;

  setDocView: (v: { kind: "document" } | { kind: "masterPrompt"; id: string }) => void;
  navToGroup: (groupId: string) => void;
  consumeNavTarget: () => string | null;
  focusGroup: (groupId: string) => void;
  navToBroll: (lineId: string, markId: string) => void;
  consumeLineNav: () => string | null;
  openLibPlayer: (itemId: string) => void;
  closeLibPlayer: () => void;
  addMasterPrompt: (docId: string) => void;
  deleteMasterPrompt: (docId: string, mpId: string) => void;
  patchMasterPrompt: (docId: string, mpId: string, patch: { name?: string; text?: string; voice?: "he" | "she" }) => void;
}

let initOnce: Promise<void> | null = null;
/** Tests only: forget the memoized load so initApp can be exercised again. */
export function _resetInitForTests(): void {
  initOnce = null;
} // one in-flight init (Phase 5, G9)
export const useDocs = create<DocsState>((set, get) => {
  const persist = (id: string) => {
    const doc = get().docs[id];
    if (doc) void getDb().then((d) => d.put("docs", doc));
  };

  const patchDoc = (id: string, fn: (doc: DocEntry) => DocEntry) => {
    const doc = get().docs[id];
    if (!doc) return;
    const next = { ...fn(doc), updatedAt: Date.now() };
    set((s) => ({ docs: { ...s.docs, [id]: next } }));
    persist(id);
  };

  const patchLine = (docId: string, lineId: string, fn: (l: DocLine) => DocLine) =>
    patchDoc(docId, (doc) => ({
      ...doc,
      groups: doc.groups.map((g) => ({
        ...g,
        lines: g.lines.map((l) => (l.id === lineId ? fn(l) : l)),
      })),
    }));

  const indexOf = (docId: string, lineId: string): string => {
    const doc = get().docs[docId];
    if (!doc) return "?";
    return buildIndexes(doc.groups).get(lineId)?.full ?? "?";
  };

  return {
    ready: false,
    docs: {},
    selectedId: null,
    targetGroupId: null,
    extras: DEFAULT_EXTRAS,
    framePick: null,
    framePickRect: null,
    activeLineId: null,
    activeBroll: null,
    docView: { kind: "document" } as const,
    navTarget: null,
    focusedGroupId: null,
    lineNav: null,
    libPlayer: null,
    caretTo: null,
    midTab: "text" as const,
    preview: null,

    init: () =>
      initOnce ??
      (initOnce = (async () => {
      if (get().ready) return;
      const d = await getDb();
      const [docs, extras] = await Promise.all([d.getAll("docs"), d.get("settings", "extras")]);
      const map: Record<string, DocEntry> = {};
      const adopt = oldestProjectId(useProjects.getState().projects) ?? undefined;
      for (const raw of docs as DocEntry[]) {
        const entry = {
          ...raw,
          masterPrompts: (raw.masterPrompts ?? []).map((m) => ({ ...m, voice: m.voice ?? ("she" as const) })),
          projectId: raw.projectId ?? adopt,
        };
        map[raw.id] = entry;
        if (!raw.projectId && adopt) void d.put("docs", entry); // stamp legacy docs once
      }
      set({ ready: true, docs: map, extras: (extras as ExtrasSettings) ?? DEFAULT_EXTRAS });
      })().catch((e: unknown) => {
        initOnce = null; // a failed load is retryable (review M3)
        throw e;
      })),

    uploadDocument: async () => {
      const file = await new Promise<File | null>((res) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".docx,.txt";
        input.onchange = () => res(input.files?.[0] ?? null);
        input.click();
      });
      if (!file) return;
      let paras: DocxPara[] = [];
      try {
        if (file.name.toLowerCase().endsWith(".docx")) {
          const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
          const entry = zip["word/document.xml"];
          if (!entry) throw new Error("no word/document.xml");
          paras = docxXmlToParas(strFromU8(entry));
        } else {
          paras = textToLines(await file.text()).map((text) => ({ text, strong: false }));
        }
      } catch (err) {
        console.warn("docs.parse", String(err));
        useApp.getState().toast("Couldn't read that file");
        return;
      }
      get().importParas(file.name.replace(/\.(docx|txt)$/i, ""), paras);
    },

    // FP2-2: the text door an agent uses (`docs.importText`) — the same pipeline as a file upload minus the picker
    importText: (name, text) => get().importParas(name, textToLines(text).map((t) => ({ text: t, strong: false }))),

    importParas: (name, paras) => {
      // Recognize HOOK/BODY headers and build the blocks automatically.
      const auto = autoStructure(paras);
      const groups: DocGroup[] = auto.groups.map((g) => ({
        id: newId("grp"),
        kind: g.kind,
        lines: g.lines.map(newLine),
      }));
      const id = newId("doc");
      // one document per project: an upload replaces the existing one's
      // content (master prompts and identity survive)
      const projectId = useProjects.getState().activeId ?? undefined;
      const existing = Object.values(get().docs).find((d) => d.projectId === projectId);
      const doc: DocEntry = {
        id: existing?.id ?? id,
        name,
        projectId,
        masterPrompts: existing?.masterPrompts ?? [],
        source: paras.map((p) => p.text),
        usedSource: auto.used,
        groups,
        wordMin: 14,
        wordMax: 22,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      set((s) => ({
        docs: { ...s.docs, [doc.id]: doc },
        selectedId: doc.id,
        targetGroupId: null,
        focusedGroupId: doc.groups[0]?.id ?? null,
        docView: { kind: "document" },
        midTab: "text",
      }));
      persist(doc.id);
      const hooks = groups.filter((g) => g.kind === "hook").length;
      const pars = groups.length - hooks;
      useApp.getState().toast(
        groups.length > 0
          ? `Auto-structured: ${hooks} hook${hooks === 1 ? "" : "s"} · ${pars} paragraph${pars === 1 ? "" : "s"}`
          : `Imported ${paras.length} lines — no HOOK/BODY headers found, structure it manually or with AI`,
      );
      log(
        "docs",
        groups.length > 0
          ? `read "${doc.name}" → ${paras.length} source paragraphs → ${hooks} hooks + ${pars} paragraphs (${groups.reduce((n, g) => n + g.lines.length, 0)} lines)`
          : `read "${doc.name}" → ${paras.length} source paragraphs, no HOOK/BODY headers recognized`,
      );
    },

    aiStructure: async (docId) => {
      const doc = get().docs[docId];
      if (!doc || doc.source.length === 0) return;
      const toast = useApp.getState().toast;
      // Phase 8 (Q3): the declared secret is the ONLY source — the environment fallback is gone
      const { key } = await resolveOpenRouterKey();
      if (!key) {
        toast("No OpenRouter key — set it in Settings → Plugins → Documents → OpenRouter API key");
        return;
      }
      toast("Asking the model to structure the script…");
      try {
        const numbered = doc.source.map((l, i) => `${i}: ${l}`).join("\n");
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: "openai/gpt-4o-mini",
            temperature: 0,
            messages: [
              {
                role: "system",
                content:
                  "You segment video ad scripts. Given numbered source lines, group them into hooks (alternate openers) and paragraphs (the main script body). Respond with STRICT JSON only: {\"groups\":[{\"kind\":\"hook\"|\"paragraph\",\"lineIndexes\":[numbers]}]}. Header-only lines like 'HOOK 1' or 'BODY' must not appear in any group.",
              },
              { role: "user", content: numbered },
            ],
          }),
        });
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const raw = data.choices?.[0]?.message?.content ?? "";
        const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim()) as {
          groups?: { kind?: string; lineIndexes?: number[] }[];
        };
        const groups: DocGroup[] = [];
        const used: number[] = [];
        for (const g of parsed.groups ?? []) {
          const kind = g.kind === "hook" ? "hook" : "paragraph";
          const lines = (g.lineIndexes ?? [])
            .filter((i) => Number.isInteger(i) && doc.source[i] != null)
            .flatMap((i) => {
              used.push(i);
              return splitIntoLines(doc.source[i]);
            })
            .map(newLine);
          if (lines.length > 0) groups.push({ id: newId("grp"), kind, lines });
        }
        if (groups.length === 0) throw new Error("model returned no groups");
        patchDoc(docId, (d) => ({ ...d, groups, usedSource: used }));
        toast(`AI structured: ${groups.length} blocks`);
        log("ai", `OpenRouter structured "${doc.name}" into ${groups.length} blocks`);
      } catch (err) {
        console.warn("docs.ai", String(err));
        toast("AI structuring failed — check the console");
      }
    },

    deleteDocument: (id) => {
      set((s) => {
        const docs = { ...s.docs };
        delete docs[id];
        return { docs, selectedId: s.selectedId === id ? null : s.selectedId };
      });
      void getDb().then((d) => d.delete("docs", id));
    },

    select: (id) =>
      set((s) => ({
        selectedId: id,
        targetGroupId: null,
        docView: { kind: "document" },
        activeBroll: null,
        libPlayer: null,
        focusedGroupId: id ? (s.docs[id]?.groups[0]?.id ?? null) : null,
      })),
    updateDoc: (id, patch) => patchDoc(id, (doc) => ({ ...doc, ...patch })),

    addGroup: (docId, kind) => {
      const group: DocGroup = { id: newId("grp"), kind, lines: [] };
      patchDoc(docId, (doc) => ({ ...doc, groups: [...doc.groups, group] }));
      set({ targetGroupId: group.id, focusedGroupId: group.id });
    },

    deleteGroup: (docId, groupId) => {
      patchDoc(docId, (doc) => {
        const gone = doc.groups.find((g) => g.id === groupId);
        // free the source lines this group had claimed
        const freedTexts = new Set(gone?.lines.map((l) => l.text) ?? []);
        return {
          ...doc,
          groups: doc.groups.filter((g) => g.id !== groupId),
          usedSource: doc.usedSource.filter((i) => !freedTexts.has(doc.source[i])),
        };
      });
      set((s) => {
        if (s.focusedGroupId !== groupId) return {};
        const doc = s.selectedId ? s.docs[s.selectedId] : undefined;
        return { focusedGroupId: doc?.groups[0]?.id ?? null };
      });
    },

    setTargetGroup: (groupId) => set({ targetGroupId: groupId }),

    addSourceLine: (docId, sourceIndex) => {
      const { targetGroupId } = get();
      const doc = get().docs[docId];
      if (!doc || doc.usedSource.includes(sourceIndex)) return;
      const groupId = targetGroupId ?? doc.groups[doc.groups.length - 1]?.id;
      if (!groupId) {
        useApp.getState().toast("Create a Hook or Paragraph block first");
        return;
      }
      patchDoc(docId, (d) => ({
        ...d,
        usedSource: [...d.usedSource, sourceIndex],
        groups: d.groups.map((g) =>
          g.id === groupId ? { ...g, lines: [...g.lines, newLine(d.source[sourceIndex])] } : g,
        ),
      }));
    },

    addManualLine: (docId, groupId, text) => {
      const clean = text.trim();
      if (!clean) return;
      patchDoc(docId, (doc) => ({
        ...doc,
        groups: doc.groups.map((g) => (g.id === groupId ? { ...g, lines: [...g.lines, newLine(clean)] } : g)),
      }));
    },

    deleteLine: (docId, groupId, lineId) =>
      patchDoc(docId, (doc) => ({
        ...doc,
        groups: doc.groups.map((g) =>
          g.id === groupId ? { ...g, lines: g.lines.filter((l) => l.id !== lineId) } : g,
        ),
      })),

    patchLine,

    moveLine: (docId, lineId, toGroupId, index) =>
      patchDoc(docId, (doc) => {
        const line = doc.groups.flatMap((g) => g.lines).find((l) => l.id === lineId);
        if (!line || !doc.groups.some((g) => g.id === toGroupId)) return doc;
        const without = doc.groups.map((g) => ({ ...g, lines: g.lines.filter((l) => l.id !== lineId) }));
        return {
          ...doc,
          groups: without.map((g) => {
            if (g.id !== toGroupId) return g;
            const lines = [...g.lines];
            const at = index === undefined ? lines.length : Math.min(Math.max(0, index), lines.length);
            lines.splice(at, 0, line);
            return { ...g, lines };
          }),
        };
      }),

    splitGroup: (docId, groupId, atLineId) => {
      let made: string | null = null;
      patchDoc(docId, (doc) => {
        const i = doc.groups.findIndex((g) => g.id === groupId);
        if (i === -1) return doc;
        const g = doc.groups[i];
        const at = g.lines.findIndex((l) => l.id === atLineId);
        if (at <= 0) return doc; // unknown, or the first line: the old group would be empty
        const tail: DocGroup = { id: newId("grp"), kind: g.kind, lines: g.lines.slice(at) };
        made = tail.id;
        return { ...doc, groups: [...doc.groups.slice(0, i), { ...g, lines: g.lines.slice(0, at) }, tail, ...doc.groups.slice(i + 1)] };
      });
      return made;
    },

    markBroll: (docId, lineId, start, end) => {
      let rejected = false;
      patchLine(docId, lineId, (l) => {
        const next = coreAddMark(l, newId("mark"), start, end);
        if (!next) rejected = true;
        return next ?? l;
      });
      if (rejected) useApp.getState().toast("That selection overlaps an existing b-roll");
      else {
        const line = Object.values(get().docs[docId]?.groups ?? [])
          .flatMap((g) => g.lines)
          .find((l) => l.id === lineId);
        const added = line?.brolls[line.brolls.length - 1];
        log("broll", `marked "${added?.text ?? "?"}" on ${indexOf(docId, lineId)} (${line?.brolls.length ?? "?"} on this line)`);
      }
    },

    unmarkBroll: (docId, lineId, markId) => patchLine(docId, lineId, (l) => coreRemoveMark(l, markId)),

    cycleDuration: (docId, lineId) =>
      patchLine(docId, lineId, (l) => {
        const options = MODEL_DURATIONS[l.model];
        const at = options.indexOf(l.durationSec);
        return { ...l, durationSec: options[(at + 1) % options.length] ?? options[0] };
      }),

    toggleModel: (docId, lineId) =>
      patchLine(docId, lineId, (l) => {
        const model: DocModel = l.model === "veo-3.1" ? "omni" : "veo-3.1";
        const options = MODEL_DURATIONS[model];
        return { ...l, model, durationSec: options.includes(l.durationSec) ? l.durationSec : options[0] };
      }),

    addExtra: (docId, lineId, side, word) =>
      patchLine(docId, lineId, (l) =>
        side === "left" ? { ...l, leftExtras: [...l.leftExtras, word] } : { ...l, rightExtras: [...l.rightExtras, word] },
      ),

    removeExtra: (docId, lineId, side, at) =>
      patchLine(docId, lineId, (l) =>
        side === "left"
          ? { ...l, leftExtras: l.leftExtras.filter((_, i) => i !== at) }
          : { ...l, rightExtras: l.rightExtras.filter((_, i) => i !== at) },
      ),

    openFramePick: (target, rect) => set({ framePick: target, framePickRect: rect }),
    closeFramePick: () => set({ framePick: null }),

    setFrame: (target, frame) => {
      patchLine(target.docId, target.lineId, (l) => {
        if (target.brollId) {
          return {
            ...l,
            brolls: l.brolls.map((m) =>
              m.id === target.brollId
                ? { ...m, [target.slot === "start" ? "startFrame" : "endFrame"]: frame ?? undefined }
                : m,
            ),
          };
        }
        return { ...l, [target.slot === "start" ? "startFrame" : "endFrame"]: frame ?? undefined };
      });
      set({ framePick: null });
      log(
        "frame",
        `${frame ? `set ${target.slot} frame "${frame.name}"` : `cleared ${target.slot} frame`} on ${indexOf(target.docId, target.lineId)}${target.brollId ? " (b-roll)" : ""}`,
      );
    },

    setActiveLine: (activeLineId) => set({ activeLineId }),
    setActiveBroll: (activeBroll) => set({ activeBroll, activeLineId: activeBroll?.lineId ?? get().activeLineId }),

    updateLineText: (docId, lineId, text) =>
      patchLine(docId, lineId, (l) => ({ ...l, text, brolls: refindMarks(text, l.brolls) })),

    mergeLineUp: (docId, groupId, lineId) => {
      const doc = get().docs[docId];
      const group = doc?.groups.find((g) => g.id === groupId);
      if (!group) return;
      const at = group.lines.findIndex((l) => l.id === lineId);
      if (at <= 0) return;
      const prev = group.lines[at - 1];
      const junction = prev.text.replace(/\s+$/, "").length;
      const merged = mergeLines(prev, group.lines[at]);
      patchDoc(docId, (d) => ({
        ...d,
        groups: d.groups.map((g) =>
          g.id === groupId
            ? { ...g, lines: g.lines.filter((l) => l.id !== lineId).map((l) => (l.id === prev.id ? merged : l)) }
            : g,
        ),
      }));
      set({ caretTo: { lineId: prev.id, offset: junction }, activeLineId: prev.id });
      log("edit", `merged ${indexOf(docId, prev.id)} ← next line`);
    },

    mergeLineDown: (docId, groupId, lineId) => {
      const doc = get().docs[docId];
      const group = doc?.groups.find((g) => g.id === groupId);
      if (!group) return;
      const at = group.lines.findIndex((l) => l.id === lineId);
      if (at === -1 || at >= group.lines.length - 1) return;
      const line = group.lines[at];
      const junction = line.text.replace(/\s+$/, "").length;
      const merged = mergeLines(line, group.lines[at + 1]);
      const nextId = group.lines[at + 1].id;
      patchDoc(docId, (d) => ({
        ...d,
        groups: d.groups.map((g) =>
          g.id === groupId
            ? { ...g, lines: g.lines.filter((l) => l.id !== nextId).map((l) => (l.id === lineId ? merged : l)) }
            : g,
        ),
      }));
      set({ caretTo: { lineId, offset: junction } });
      log("edit", `merged ${indexOf(docId, lineId)} ← next line`);
    },

    splitLine: (docId, groupId, lineId, offset) => {
      const doc = get().docs[docId];
      const group = doc?.groups.find((g) => g.id === groupId);
      const line = group?.lines.find((l) => l.id === lineId);
      if (!group || !line) return;
      const parts = splitLineAt(line, offset, newId("line"));
      if (!parts) return;
      const [head, tail] = parts;
      patchDoc(docId, (d) => ({
        ...d,
        groups: d.groups.map((g) =>
          g.id === groupId
            ? { ...g, lines: g.lines.flatMap((l) => (l.id === lineId ? [head, tail] : [l])) }
            : g,
        ),
      }));
      set({ caretTo: { lineId: tail.id, offset: 0 }, activeLineId: tail.id });
      log("edit", `split ${indexOf(docId, lineId)} into two lines`);
    },

    consumeCaret: () => {
      const c = get().caretTo;
      if (c) set({ caretTo: null });
      return c;
    },

    assignClip: (target, clip) => {
      patchLine(get().selectedId ?? "", target.lineId, (l) => ({
        ...l,
        brolls: l.brolls.map((m) => (m.id === target.markId ? { ...m, clip: clip ?? undefined } : m)),
      }));
      const docId = get().selectedId ?? "";
      log("broll", clip ? `assigned clip "${clip.name}" to a b-roll on ${indexOf(docId, target.lineId)}` : `cleared a b-roll clip on ${indexOf(docId, target.lineId)}`);
      if (clip) useApp.getState().toast(`B-roll ← ${clip.name}`);
    },

    setMidTab: (midTab) => set({ midTab }),

    reparseSource: (docId, text) => {
      const paras = textToLines(text).map((t) => ({ text: t, strong: false }));
      const auto = autoStructure(paras);
      const groups: DocGroup[] = auto.groups.map((g) => ({
        id: newId("grp"),
        kind: g.kind,
        lines: g.lines.map(newLine),
      }));
      patchDoc(docId, (d) => ({ ...d, source: paras.map((p) => p.text), usedSource: auto.used, groups, blockAssigns: undefined }));
      set({ focusedGroupId: groups[0]?.id ?? null, activeBroll: null });
      const hooks = groups.filter((g) => g.kind === "hook").length;
      log("docs", `re-read the source → ${hooks} hooks + ${groups.length - hooks} paragraphs (${groups.reduce((n, g) => n + g.lines.length, 0)} lines)`);
      useApp.getState().toast("Document re-structured");
    },

    createBlankDocument: () => {
      const projectId = useProjects.getState().activeId ?? undefined;
      if (Object.values(get().docs).some((d) => d.projectId === projectId)) return;
      const doc: DocEntry = {
        id: newId("doc"),
        name: "Untitled script",
        projectId,
        masterPrompts: [],
        source: [],
        usedSource: [],
        groups: [],
        wordMin: 14,
        wordMax: 22,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      void getDb().then((d) => d.put("docs", doc));
      set((st) => ({
        docs: { ...st.docs, [doc.id]: doc },
        selectedId: doc.id,
        focusedGroupId: null,
        midTab: "text",
        docView: { kind: "document" },
      }));
      log("docs", 'created a blank script — write in the Text editor');
    },

    applyBlocks: (docId, blocks, assigns) => {
      const paras = blocks.map((t) => ({ text: t, strong: false }));
      const built = structureBlocks(paras, assigns);
      const groups: DocGroup[] = built.groups.map((g) => ({
        id: newId("grp"),
        kind: g.kind,
        lines: g.lineTexts.map(newLine),
      }));
      // lines whose text is unchanged KEEP their identity — ids, b-roll
      // marks, durations, models, extras all survive the round-trip (and
      // canvas stamps stay stable, so rebuilds don't churn)
      {
        const doc0 = get().docs[docId];
        if (doc0) {
          const oldByText = new Map<string, import("./types").DocLine[]>();
          for (const g of doc0.groups)
            for (const l of g.lines) {
              const list = oldByText.get(l.text) ?? [];
              list.push(l);
              oldByText.set(l.text, list);
            }
          for (const g of groups)
            g.lines = g.lines.map((l) => {
              const list = oldByText.get(l.text);
              const old = list?.shift();
              return old ?? l;
            });
        }
      }
      patchDoc(docId, (d) => ({ ...d, source: blocks, usedSource: built.used, groups, blockAssigns: assigns }));
      set({ focusedGroupId: groups[0]?.id ?? null, activeBroll: null });
      const hooks = groups.filter((g) => g.kind === "hook").length;
      log("docs", `applied text-editor blocks → ${hooks} hooks + ${groups.length - hooks} paragraphs`);
    },

    openPreview: (preview) => set({ preview }),
    closePreview: () => set({ preview: null }),

    setDocView: (docView) => set({ docView }),
    navToGroup: (groupId) => set({ docView: { kind: "document" }, navTarget: groupId, focusedGroupId: groupId }),

    focusGroup: (groupId) => set({ docView: { kind: "document" }, focusedGroupId: groupId }),

    navToBroll: (lineId, markId) => {
      const doc = get().selectedId ? get().docs[get().selectedId!] : undefined;
      const group = doc?.groups.find((g) => g.lines.some((l) => l.id === lineId));
      if (!group) return;
      set({
        docView: { kind: "document" },
        focusedGroupId: group.id,
        activeBroll: { lineId, markId },
        activeLineId: lineId,
        lineNav: lineId,
      });
    },

    consumeLineNav: () => {
      const t = get().lineNav;
      if (t) set({ lineNav: null });
      return t;
    },

    openLibPlayer: (itemId) => set({ libPlayer: { itemId } }),
    closeLibPlayer: () => set({ libPlayer: null }),
    consumeNavTarget: () => {
      const t = get().navTarget;
      if (t) set({ navTarget: null });
      return t;
    },

    addMasterPrompt: (docId) => {
      const doc = get().docs[docId];
      if (!doc) return;
      const mp = { id: newId("mp"), name: `Master prompt ${doc.masterPrompts.length + 1}`, text: "", voice: "she" as const };
      patchDoc(docId, (d) => ({ ...d, masterPrompts: [...d.masterPrompts, mp] }));
      set({ docView: { kind: "masterPrompt", id: mp.id } });
      log("prompt", `added "${mp.name}"`);
    },

    deleteMasterPrompt: (docId, mpId) => {
      const gone = get().docs[docId]?.masterPrompts.find((m) => m.id === mpId);
      patchDoc(docId, (d) => ({ ...d, masterPrompts: d.masterPrompts.filter((m) => m.id !== mpId) }));
      set((s) => (s.docView.kind === "masterPrompt" && s.docView.id === mpId ? { docView: { kind: "document" } } : {}));
      if (gone) log("prompt", `deleted "${gone.name}"`);
    },

    patchMasterPrompt: (docId, mpId, patch) =>
      patchDoc(docId, (d) => ({
        ...d,
        masterPrompts: d.masterPrompts.map((m) => (m.id === mpId ? { ...m, ...patch } : m)),
      })),

    importKitDoc: async (input) => {
      await get().init();
      const existing = Object.values(get().docs).find((d) => d.projectId === input.projectId);
      const now = Date.now();
      const id = existing?.id ?? newId("doc");
      const doc: DocEntry = {
        id,
        name: input.name.trim() || "Imported kit",
        projectId: input.projectId,
        masterPrompts: input.masterPrompts && input.masterPrompts.length > 0 ? input.masterPrompts : (existing?.masterPrompts ?? []),
        source: input.source,
        usedSource: input.source.map((_, i) => i),
        groups: input.groups,
        wordMin: existing?.wordMin ?? 14,
        wordMax: existing?.wordMax ?? 22,
        kit: input.kit,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      const isActive = useProjects.getState().activeId === input.projectId;
      set((s) => ({
        docs: { ...s.docs, [id]: doc },
        ...(isActive
          ? {
              selectedId: id,
              targetGroupId: null,
              focusedGroupId: doc.groups[0]?.id ?? null,
              docView: { kind: "document" as const },
              midTab: "kit" as const,
            }
          : {}),
      }));
      await getDb().then((d) => d.put("docs", doc));
      log("docs", `imported kit document "${doc.name}" (${doc.groups.length} groups, ${input.kit.spans.length} spans)`);
      return id;
    },

    updateKitInstructions: (docId, text) =>
      patchDoc(docId, (d) => (d.kit ? { ...d, kit: { ...d.kit, instructions: text } } : d)),

    setExtrasSettings: (extras) => {
      set({ extras });
      void getDb().then((d) => d.put("settings", extras, "extras"));
    },
  };
});
