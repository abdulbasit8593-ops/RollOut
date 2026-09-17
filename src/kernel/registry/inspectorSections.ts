/**
 * Inspector sections (FP1-2, spec §3.2) — "sections, not branches": anything
 * that varies by node type in the Inspector is a CONTRIBUTION with an
 * `appliesTo` rule, never a `type === "…"` check inside the panel. A plugin
 * adds one through `ctx.inspectorSections.add`; core code calls
 * `registerInspectorSection` directly. Components are opaque values (the
 * kernel never imports React); the Inspector resolves them.
 *
 * `appliesTo` is an OR of three criteria: `nodeTypes` (canonical ids — an
 * alias resolves), `dataTypes` (what MEDIA the node carries — decided from its
 * manifest: the resolved type of a non-system out port, so an asset answers by
 * `data.kind`, a result card by its port, and a generator — whose out port is
 * kernel-owned — is not media), and a code `predicate`. "Every node" is
 * `predicate: () => true`.
 *
 * `adjustTabs` is the Edit tab's grading sub-registry (Basic, HSL in FP1-3;
 * Curves / Color wheel / Mask later — contributions, not edits).
 */
import { KernelError } from "../protocol/errors";
import { getNodeType, resolveNodeTypeId, resolvePortType, type NodeLike } from "./nodeTypes";

/** edit / details = the subpanel's tabs; adjust = the Adjust panel LEFT of the preview (FP3-1) */
export type InspectorTab = "edit" | "details" | "adjust";
/** 2026-09-17: `audio` joined — a card whose out port resolves to audio (the python-models Audio card, an audio asset); `media` still means image | video (the grade never applies to sound) */
export type MediaDataType = "image" | "video" | "audio" | "media";

/** 2026-09-17: a plugin-drawn PREVIEW for the Inspector's preview aside — the sequence node's player, say; the first whose `appliesTo` matches wins over MediaView */
export interface InspectorPreviewSpec {
  id: string;
  appliesTo: InspectorAppliesTo;
  /** a React component taking `{ nodeId }` (opaque to the kernel) */
  component: unknown;
  order: number;
  pluginId: string;
}

export interface InspectorAppliesTo {
  /** node type ids (canonical; a v6 alias resolves before comparing) */
  nodeTypes?: string[];
  /** the media the node carries — `media` = image or video */
  dataTypes?: MediaDataType[];
  /** a code rule for anything JSON cannot say (`() => true` = every node) */
  predicate?: (node: NodeLike) => boolean;
}

export interface InspectorSectionSpec {
  id: string;
  tab: InspectorTab;
  order: number;
  appliesTo: InspectorAppliesTo;
  title: string;
  component: unknown;
  /** a CapCut-style checkbox in the section header that bypasses the section (rendered by the FP1-3 adjust sections) */
  enableToggle?: boolean;
  pluginId: string;
}

export type InspectorSectionInput = Omit<InspectorSectionSpec, "order" | "pluginId"> & { order?: number; pluginId?: string };

export interface AdjustTabSpec {
  id: string;
  title: string;
  order: number;
  component: unknown;
  pluginId: string;
}

const ID = /^[a-z][a-z0-9-]*$/;
const TABS: readonly InspectorTab[] = ["edit", "details", "adjust"];

const sections = new Map<string, InspectorSectionSpec>();
const previews = new Map<string, InspectorPreviewSpec>();
const adjustTabs = new Map<string, AdjustTabSpec>();
const listeners = new Set<() => void>();
let sectionCache: InspectorSectionSpec[] | null = null;
let tabCache: AdjustTabSpec[] | null = null;

function bump(): void {
  sectionCache = null;
  tabCache = null;
  for (const l of [...listeners]) l();
}

export function registerInspectorSection(s: InspectorSectionInput): () => void {
  if (!ID.test(s.id)) throw new KernelError("BAD_MANIFEST", `Inspector section id "${s.id}" is invalid.`, "kebab-case, e.g. trim-speed.");
  if (!TABS.includes(s.tab)) throw new KernelError("BAD_MANIFEST", `Inspector section "${s.id}" names tab "${String(s.tab)}".`, `The tabs are ${TABS.join(" | ")}.`);
  const a = s.appliesTo;
  if (!a || (!a.nodeTypes?.length && !a.dataTypes?.length && !a.predicate)) {
    throw new KernelError("BAD_MANIFEST", `Inspector section "${s.id}" applies to nothing.`, "Give appliesTo at least one of nodeTypes, dataTypes or predicate (predicate: () => true for every node).");
  }
  const cur = sections.get(s.id);
  if (cur) throw new KernelError("BAD_MANIFEST", `An Inspector section with id "${s.id}" already exists (registered by "${cur.pluginId}").`, "Pick another id.");
  const rec: InspectorSectionSpec = {
    id: s.id,
    tab: s.tab,
    order: s.order ?? 100,
    appliesTo: { ...a, nodeTypes: a.nodeTypes?.map(resolveNodeTypeId) },
    title: s.title,
    component: s.component,
    ...(s.enableToggle ? { enableToggle: true } : {}),
    pluginId: s.pluginId ?? "core",
  };
  sections.set(s.id, rec);
  bump();
  return () => {
    if (sections.get(s.id) === rec) {
      sections.delete(s.id);
      bump();
    }
  };
}

/** Every section, by tab, then order, then title — a stable array until something changes. */
export function listInspectorSections(): InspectorSectionSpec[] {
  if (!sectionCache) sectionCache = [...sections.values()].sort((x, y) => x.tab.localeCompare(y.tab) || x.order - y.order || x.title.localeCompare(y.title));
  return sectionCache;
}

/**
 * The MEDIA a node carries, decided from its manifest: the resolved data type
 * of a non-system out port (`resolvePortType` reads `data.kind` for an asset).
 * A generator's out port is kernel-owned, so a generator is not media; an
 * unresolved union (an asset without a kind) is not media either.
 */
export function mediaTypeOf(node: NodeLike): "image" | "video" | "audio" | null {
  const m = getNodeType(node.type);
  if (!m) return null;
  for (const p of m.ports) {
    if (p.direction !== "out" || p.system) continue;
    const t = resolvePortType(p, node.data ?? {});
    if (t === "image" || t === "video" || t === "audio") return t;
  }
  return null;
}

export function sectionApplies(s: InspectorSectionSpec, node: NodeLike): boolean {
  const a = s.appliesTo;
  if (a.nodeTypes?.length && node.type !== undefined && a.nodeTypes.includes(resolveNodeTypeId(node.type))) return true;
  if (a.dataTypes?.length) {
    const t = mediaTypeOf(node);
    if (t && (a.dataTypes.includes(t) || (a.dataTypes.includes("media") && t !== "audio"))) return true;
  }
  if (a.predicate) {
    try {
      if (a.predicate(node)) return true;
    } catch {
      /* a throwing predicate hides its section rather than the panel */
    }
  }
  return false;
}

/** The sections a tab shows for one node, in order. */
export function sectionsFor(node: NodeLike, tab: InspectorTab): InspectorSectionSpec[] {
  return listInspectorSections().filter((s) => s.tab === tab && sectionApplies(s, node));
}

export function registerAdjustTab(t: { id: string; title: string; order?: number; component: unknown; pluginId?: string }): () => void {
  if (!ID.test(t.id)) throw new KernelError("BAD_MANIFEST", `Adjust tab id "${t.id}" is invalid.`, "kebab-case, e.g. basic.");
  const cur = adjustTabs.get(t.id);
  if (cur) throw new KernelError("BAD_MANIFEST", `An adjust tab with id "${t.id}" already exists (registered by "${cur.pluginId}").`, "Pick another id.");
  const rec: AdjustTabSpec = { id: t.id, title: t.title, order: t.order ?? 100, component: t.component, pluginId: t.pluginId ?? "core" };
  adjustTabs.set(t.id, rec);
  bump();
  return () => {
    if (adjustTabs.get(t.id) === rec) {
      adjustTabs.delete(t.id);
      bump();
    }
  };
}

/** The Edit tab's grading tabs, by order then title — only what was registered (the strip renders nothing else). */
export function listAdjustTabs(): AdjustTabSpec[] {
  if (!tabCache) tabCache = [...adjustTabs.values()].sort((x, y) => x.order - y.order || x.title.localeCompare(y.title));
  return tabCache;
}

/** One subscription covers both registries (sections and adjust tabs). */
export function registerInspectorPreview(p: { id: string; appliesTo: InspectorAppliesTo; component: unknown; order?: number; pluginId?: string }): () => void {
  if (!ID.test(p.id)) throw new KernelError("BAD_MANIFEST", `Inspector preview id "${p.id}" is not kebab-case.`, "Use lowercase letters, digits and dashes.");
  if (previews.has(p.id)) throw new KernelError("BAD_MANIFEST", `An Inspector preview "${p.id}" already exists.`, "Pick another id.");
  const rec: InspectorPreviewSpec = { id: p.id, appliesTo: p.appliesTo, component: p.component, order: p.order ?? 100, pluginId: p.pluginId ?? "core" };
  previews.set(p.id, rec);
  bump();
  return () => {
    if (previews.get(p.id) === rec) {
      previews.delete(p.id);
      bump();
    }
  };
}

/** the plugin preview for a node, or null (MediaView then) */
export function previewFor(node: NodeLike): InspectorPreviewSpec | null {
  const hits = [...previews.values()].filter((p) => sectionApplies({ ...p, tab: "details", title: "", component: p.component } as InspectorSectionSpec, node)).sort((a, b) => a.order - b.order);
  return hits[0] ?? null;
}

export function subscribeInspectorSections(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Tests only. */
export function resetInspectorSections(): void {
  sections.clear();
  adjustTabs.clear();
  previews.clear();
  bump();
}
