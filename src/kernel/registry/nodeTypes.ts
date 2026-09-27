/**
 * The node-type registry (Phase 6, P6.3/P6.4/H1). Each node type is a plain
 * JSON manifest (`NodeTypeManifestSchema`): its ports, defaults, agent text
 * and how the host renders it. Everything that must be CODE — a connection
 * predicate, a per-port data-type resolver — is referenced by id from the
 * manifest and registered here as a function beside it, so manifests stay
 * exchangeable (nodes.describe, the Docs Hub, plugins) while the rules stay
 * executable.
 *
 * `connectionVerdict` is the one legality rule the rulebook (`edgeRules.ts`)
 * consults: type compatibility, the system-port rejection, a port predicate,
 * and the annotation force-to-`note` case. It never re-validates stored
 * edges — only new connections. Capacity lives in `capacityConflicts`.
 */
import { NodeTypeManifestSchema, type NodeTypeManifest, type PortSpec } from "../protocol/manifests";
import { KernelError } from "../protocol/errors";
import type { Chip } from "../protocol/nodeUi";
import { compatible, getDataType, isUnion, listDataTypes } from "./dataTypes";

export interface NodeLike {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

export interface EdgeLike {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: Record<string, unknown>;
}

/** What a port predicate sees: the two nodes and the source's RESOLVED data type. */
export interface PredicateCtx {
  source: NodeLike;
  target: NodeLike;
  sourceType: string;
  targetPort: PortSpec;
}
export type ConnectionPredicate = (ctx: PredicateCtx) => boolean;

/**
 * A chips function (the node standard): the header chips JSON cannot express
 * (a generator's model label from its provider's catalog, its "2 running").
 * Pure — it reads the node and the card's PLUGIN FACTS (`ext`, keyed by the
 * facts provider's id: what a plugin derives per card from the graph or the
 * run registry) and returns chips; the manifest names it by id in
 * `ui.header.chipsFn`, and it is registered in code beside the manifest.
 */
export type ChipsFn = (node: NodeLike, ext?: Readonly<Record<string, unknown>>) => readonly Chip[];

export interface Verdict {
  valid: boolean;
  /** why (for agents and the terminal), empty when valid */
  reason: string;
  /** the edge kind a valid connection builds */
  kind: "ref" | "note" | null;
  /** the handle the edge docks at (annotation edges always dock at `note`; a handle-less ref keeps `undefined`) */
  targetHandle: string | undefined;
  /** the target port's `slot` (the manifest names it: frameFirst → first), carried on the edge for the app */
  slot: string | undefined;
}

const manifests = new Map<string, NodeTypeManifest>();
const predicates = new Map<string, ConnectionPredicate>();
const chipsFns = new Map<string, ChipsFn>();
/** alias id → canonical id (FP1-1: `imageGen` → `flow.imageGen` for ONE version). */
const aliases = new Map<string, string>();
const changeListeners = new Set<() => void>();

function notifyChanged(): void {
  for (const l of [...changeListeners]) l();
}

/**
 * Subscribe to registrations and removals (FP1-1 smoke fix): the host's React
 * Flow table rebuilds from THIS, so every registration path — a plugin's arm
 * function, `ctx.nodeTypes`, a test — reaches the canvas. Before, only the
 * ctx path invalidated the table and a provider armed from `activate()`
 * rendered its generators as placeholders while Settings said "active".
 */
export function onNodeTypesChanged(cb: () => void): () => void {
  changeListeners.add(cb);
  return () => {
    changeListeners.delete(cb);
  };
}

/**
 * Register a node type. Beyond the shape, the manifest must REFER to things
 * that exist: every port's data type is registered, `defaultInPort` names an
 * in-port, port ids are unique per direction. Registering the SAME manifest
 * twice is a no-op (module re-evaluation under HMR); a DIFFERENT manifest for
 * an existing id is refused unless `{ replace: true }` — a plugin cannot
 * silently hijack `asset`.
 *
 * `aliases` (FP1-1): OLD ids that resolve to this manifest everywhere the
 * registry answers (rendering, edge rules, defaults, capacity) — the one-
 * version bridge for a type rename, so a half-migrated document, an old
 * saved recipe, or a stale test fixture keeps working. Aliases are invisible
 * to listings and agents (`listNodeTypes` / `describeNodeTypes` show only
 * canonical ids); an alias that collides with a registered id or with a
 * different type's alias is a terminal error, never a silent hijack.
 */
export function registerNodeType(manifest: NodeTypeManifest, opts: { replace?: boolean; aliases?: string[] } = {}): void {
  const r = NodeTypeManifestSchema.safeParse(manifest);
  const id = String((manifest as { id?: unknown }).id);
  if (!r.success) throw new KernelError("BAD_MANIFEST", `Node type "${id}" is invalid.`, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
  const problems: string[] = [];
  const seen = new Set<string>();
  r.data.ports.forEach((port, i) => {
    if (!getDataType(port.dataType)) problems.push(`ports.${i}.dataType: unknown data type "${port.dataType}" — register it first (registerDataType) or use image | video | media | annotation`);
    const key = `${port.direction}:${port.id}`;
    if (seen.has(key)) problems.push(`ports.${i}.id: "${port.id}" is declared twice as an ${port.direction} port`);
    seen.add(key);
  });
  if (r.data.defaultInPort && !r.data.ports.some((p) => p.id === r.data.defaultInPort && p.direction === "in")) {
    problems.push(`defaultInPort: "${r.data.defaultInPort}" is not one of the in ports`);
  }
  // the node UI contract's references (node standard S1): ui.ports presents
  // DECLARED ports only, and a chips function must exist before its manifest
  const portIds = [...new Set(r.data.ports.map((p) => p.id))];
  for (const key of Object.keys(r.data.ui.ports ?? {})) {
    if (!portIds.includes(key)) problems.push(`ui.ports.${key}: "${key}" names no port of this node type (its ports: ${portIds.join(", ") || "none"}) — ui.ports only presents a declared port, it never adds one: declare it under ports first, or fix the key`);
  }
  const chipsFn = r.data.ui.header?.chipsFn;
  if (chipsFn !== undefined && !chipsFns.has(chipsFn)) {
    problems.push(`ui.header.chipsFn: "${chipsFn}" is not a registered chips function — call registerChipsFn("${chipsFn}", fn) before registering the node type, or remove the field`);
  }
  if (problems.length) throw new KernelError("BAD_MANIFEST", `Node type "${id}" refers to things that do not exist.`, problems.join("\n"));
  const existing = manifests.get(r.data.id);
  if (existing && !opts.replace && JSON.stringify(existing) !== JSON.stringify(r.data)) {
    throw new KernelError("BAD_MANIFEST", `Node type "${r.data.id}" is already registered with a different manifest.`, "Pick another id, or pass { replace: true } if you really mean to redefine it.");
  }
  // the REVERSE hijack (review N4): a new manifest may not claim an id that is
  // currently someone's ALIAS — getNodeType prefers manifests, so this would
  // silently steal every legacy-id resolution from the aliased type
  const aliasTarget = aliases.get(r.data.id);
  if (aliasTarget !== undefined && aliasTarget !== r.data.id) {
    throw new KernelError("BAD_MANIFEST", `Node type id "${r.data.id}" is a retired id aliased to "${aliasTarget}".`, "Pick another id — registering over an alias would silently steal its legacy resolutions.");
  }
  for (const a of opts.aliases ?? []) {
    if (manifests.has(a)) throw new KernelError("BAD_MANIFEST", `Alias "${a}" for "${r.data.id}" collides with a REGISTERED node type.`, "An alias may only name a retired id — never a live one.");
    const taken = aliases.get(a);
    if (taken !== undefined && taken !== r.data.id) throw new KernelError("BAD_MANIFEST", `Alias "${a}" already points at "${taken}".`, `Two node types cannot claim the same old id ("${r.data.id}" tried to).`);
  }
  manifests.set(r.data.id, r.data);
  for (const a of opts.aliases ?? []) aliases.set(a, r.data.id);
  notifyChanged();
}

/** The canonical id behind an alias ("imageGen" → "flow.imageGen"); a non-alias comes back unchanged. */
export function resolveNodeTypeId(id: string): string {
  return aliases.get(id) ?? id;
}

export function registerConnectionPredicate(id: string, fn: ConnectionPredicate): void {
  predicates.set(id, fn);
}

/** A plugin deactivating takes its predicates with it (review round, FP1-1). */
export function unregisterConnectionPredicate(id: string): void {
  predicates.delete(id);
}

/** Register a chips function by id (register it BEFORE the manifest that names it). */
export function registerChipsFn(id: string, fn: ChipsFn): void {
  chipsFns.set(id, fn);
}

/** A plugin deactivating takes its chips functions with it. */
export function unregisterChipsFn(id: string): void {
  chipsFns.delete(id);
}

/** The chips function a manifest names; undefined when it is not (or no longer) registered. */
export function getChipsFn(id: string | undefined): ChipsFn | undefined {
  return id === undefined ? undefined : chipsFns.get(id);
}

export function getNodeType(id: string | undefined): NodeTypeManifest | undefined {
  if (id === undefined) return undefined;
  return manifests.get(id) ?? manifests.get(aliases.get(id) ?? "");
}

export function listNodeTypes(): NodeTypeManifest[] {
  return [...manifests.values()];
}

export function portOf(type: string | undefined, handleId: string, direction: "in" | "out"): PortSpec | undefined {
  return getNodeType(type)?.ports.find((p) => p.id === handleId && p.direction === direction);
}

/**
 * The effective data type of a port on a given node: `resolveType: { fromData }`
 * reads node data, and the value counts ONLY when it names the port's own type
 * or one of its union members (an asset with `kind: "annotation"` is not a
 * note; `kind: "audio"` resolves to nothing). Otherwise the declared type stays.
 */
export function resolvePortType(port: PortSpec, data: Record<string, unknown>): string {
  if (!port.resolveType) return port.dataType;
  const v = data[port.resolveType.fromData];
  if (typeof v !== "string" || v.length === 0) return port.dataType;
  if (v === port.dataType || getDataType(port.dataType)?.accepts?.includes(v)) return v;
  return port.dataType;
}

function invalid(reason: string): Verdict {
  return { valid: false, reason, kind: null, targetHandle: undefined, slot: undefined };
}

/**
 * The legality of ONE new connection. Mode-gating (which handles are
 * connectable right now) is a UI affordance and is NOT applied here — the
 * rulebook stays mode-agnostic so programmatic wiring keeps working.
 */
export function connectionVerdict(
  source: NodeLike | undefined,
  target: NodeLike | undefined,
  targetHandle: string | null | undefined,
  sourceHandle?: string | null,
): Verdict {
  if (!source || !target) return invalid("both ends must exist");
  if (source.id === target.id) return invalid("a node cannot connect to itself");
  const sm = getNodeType(source.type);
  const tm = getNodeType(target.type);
  if (!sm) return invalid(`unknown source node type "${String(source.type)}"`);
  if (!tm) return invalid(`unknown target node type "${String(target.type)}"`);

  // the source's out port: the named handle (which must exist), else the first non-system out port
  const outPort = sourceHandle ? sm.ports.find((p) => p.id === sourceHandle && p.direction === "out") : sm.ports.find((p) => p.direction === "out" && !p.system);
  if (!outPort) return invalid(sourceHandle ? `"${sm.id}" has no output "${sourceHandle}"` : `"${sm.id}" has no output port`);
  if (outPort.system) return invalid(`"${sm.id}.${outPort.id}" is kernel-owned (result edges only)`);
  const sourceType = resolvePortType(outPort, source.data);
  if (isUnion(sourceType)) return invalid(`"${sm.id}" has not resolved its output type (${sourceType}: ${outPort.resolveType ? `set data.${outPort.resolveType.fromData}` : "declare a concrete type"})`);

  // an annotation attaches to ANY node that has an annotation-in port and always docks there (the note anchor)
  if (sourceType === "annotation") {
    const notePort = tm.ports.find((p) => p.direction === "in" && p.dataType === "annotation");
    if (!notePort) return invalid(`"${tm.id}" takes no notes`);
    return { valid: true, reason: "", kind: "note", targetHandle: notePort.id, slot: notePort.slot };
  }

  const handle = targetHandle ?? tm.defaultInPort ?? null;
  if (handle === null) return invalid(`"${tm.id}" needs a target handle`);
  const port = tm.ports.find((p) => p.id === handle && p.direction === "in");
  if (!port) return invalid(`"${tm.id}" has no input "${handle}"`);
  if (port.system) return invalid(`"${tm.id}.${port.id}" is kernel-owned (result edges only)`);
  if (!compatible(port.dataType, sourceType)) return invalid(`"${tm.id}.${port.id}" takes ${port.dataType}, not ${sourceType}`);
  if (port.predicate) {
    const fn = predicates.get(port.predicate);
    if (!fn) return invalid(`predicate "${port.predicate}" is not registered`);
    if (!fn({ source, target, sourceType, targetPort: port })) return invalid(`"${tm.id}.${port.id}" refuses ${sourceType} for this node's settings`);
  }
  return { valid: true, reason: "", kind: "ref", targetHandle: targetHandle ?? undefined, slot: port.slot };
}

/** The minimap colour for a node: a static colour, or `data[fromData]` with a fallback; unknown types are neutral grey. */
export function minimapColorFor(type: string | undefined, data: Record<string, unknown>): string {
  const m = getNodeType(type);
  const c = m?.ui.minimapColor;
  if (!c) return "#4a4a4a";
  if (typeof c === "string") return c;
  const v = data[c.fromData];
  return typeof v === "string" && v.length > 0 ? v : c.fallback;
}

/** A fresh copy of the manifest's `defaults` (what a new node of this type carries from birth). */
export function defaultsFor(type: string): Record<string, unknown> {
  const m = getNodeType(type);
  if (!m) throw new KernelError("NOT_FOUND", `No node type "${type}".`, "Register its manifest before creating nodes of this type.");
  return structuredClone(m.defaults);
}

export interface CapacityConflicts {
  /** an edge with the same source, target, kind and TARGET PORT already exists — the store ignores the new one */
  duplicate: boolean;
  /** edges the new one displaces: a capacity-1 target port holds ONE edge — the previous occupant leaves */
  evict: EdgeLike[];
}

/**
 * Which in-port of `targetType` an edge lands on: its `data.slot` names a port
 * (the manifest says `frameFirst` carries slot `first`), else its `targetHandle`,
 * else the type's `defaultInPort`. `undefined` when nothing resolves.
 */
export function targetPortOf(edge: EdgeLike, targetType: string | undefined): PortSpec | undefined {
  const m = getNodeType(targetType);
  if (!m) return undefined;
  const slot = edge.data?.slot;
  if (typeof slot === "string") {
    const bySlot = m.ports.find((p) => p.direction === "in" && p.slot === slot);
    if (bySlot) return bySlot;
  }
  const handle = edge.targetHandle ?? m.defaultInPort;
  return handle ? m.ports.find((p) => p.id === handle && p.direction === "in") : undefined;
}

/**
 * Capacity in one place (P6.6/H8). `duplicate` = same source, target, kind and
 * resolved target port; `evict` = every existing edge on the same capacity-1
 * target port (a frame slot). Both sides resolve their port the same way, so a
 * handle-less edge and an explicit one on the same port agree. Callers decide
 * WHEN (the onEdgeCreated listener applies evictions in its microtask; frame
 * assignment applies them synchronously) and own any cascade (deleting a
 * previous frame clone).
 */
export function capacityConflicts(edge: EdgeLike, edges: readonly EdgeLike[], targetType: string | undefined): CapacityConflicts {
  const kind = edge.data?.kind;
  const port = targetPortOf(edge, targetType);
  const samePort = (e: EdgeLike) => (port ? targetPortOf(e, targetType)?.id === port.id : (e.targetHandle ?? undefined) === (edge.targetHandle ?? undefined) && (e.data?.slot ?? undefined) === (edge.data?.slot ?? undefined));
  const others = edges.filter((e) => e.id !== edge.id && e.target === edge.target);
  const duplicate = others.some((e) => e.source === edge.source && e.data?.kind === kind && samePort(e));
  const evict = port && port.capacity === 1 ? others.filter(samePort) : [];
  return { duplicate, evict };
}

/** One port as an agent sees it (kernel-owned ports are not listed — only the kernel writes result edges). */
export interface PortCard {
  id: string;
  direction: "in" | "out";
  dataType: string;
  capacity: 1 | "many";
  label: string;
  /** the id of a code predicate that must also say yes (e.g. a provider's `<ns>.videoRefsAllowed`: video ingredients only on a model+mode its catalog allows) */
  predicate?: string;
  /** the node-data field the concrete data type is read from (an asset out port is image OR video by data.kind) */
  resolveType?: { fromData: string };
  /** the FlowEdgeData.slot edges into this port carry (graph.get shows it) */
  slot?: string;
}

export interface NodeTypeCard {
  id: string;
  name: string;
  category: string;
  description: string;
  paramsHint?: string;
  /** where a handle-less connection lands; absent = a targetHandle is required */
  defaultInPort?: string;
  defaults: Record<string, unknown>;
  ports: PortCard[];
  /** a GENERATOR's selectable models with capabilities (FP1-1 — from its provider's catalog; app ids only) */
  models?: { id: string; label: string; tier: string; capabilities: Record<string, unknown> }[];
}

export interface NodeTypesDescription {
  query: string | null;
  nodeTypes: NodeTypeCard[];
  dataTypes: { id: string; name: string; description?: string; accepts?: string[] }[];
  /** the connection rules in plain words (what connectionVerdict enforces) */
  rules: string[];
}

/** The rules connectionVerdict enforces, in words an agent can act on. */
export const CONNECTION_RULES: readonly string[] = [
  "A connection is legal when the source node's out port carries a data type the target port accepts (media = image or video), the target port is not kernel-owned, and the port's predicate (if it has one) says yes for the target node's current settings.",
  "A text note (annotation) connects to ANY node type that has a note port and always docks at `note` — never to another note, to itself, or to a missing node.",
  "A capacity-1 port keeps ONE edge: connecting something new to it replaces the previous edge (a video generator's frameFirst / frameLast).",
  "A connection without a targetHandle lands on the node type's defaultInPort (a video generator's ref); node types without one need a targetHandle.",
  "Kernel-owned ports are not listed here: a generator's out port and a result card's in port carry result edges the kernel writes when a run finishes. Agents wire references, never results.",
  "The same source → target → port is never wired twice (canvas.connect answers REJECTED: already wired). A sourceHandle you name must be a real out port; leave it out to use the default.",
];

/**
 * The teaching card for agents (nodes.describe, H9): the manifests' agent
 * sections, their port tables (system ports omitted), the data types those
 * ports use, and the rules in words. `query` is a case-insensitive substring
 * on id / name / category / description. Plain JSON, sorted by id.
 */
export function describeNodeTypes(query?: string | null): NodeTypesDescription {
  const q = query?.trim().toLowerCase() ?? "";
  const hit = (m: NodeTypeManifest) => !q || [m.id, m.name, m.category, m.agent.description].some((t) => t.toLowerCase().includes(q));
  const nodeTypes: NodeTypeCard[] = listNodeTypes()
    .filter(hit)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      description: m.agent.description,
      ...(m.agent.paramsHint ? { paramsHint: m.agent.paramsHint } : {}),
      ...(m.defaultInPort ? { defaultInPort: m.defaultInPort } : {}),
      defaults: structuredClone(m.defaults),
      ...(m.models ? { models: structuredClone(m.models) } : {}),
      ports: m.ports
        .filter((p) => !p.system)
        .map((p) => ({
          id: p.id,
          direction: p.direction,
          dataType: p.dataType,
          capacity: p.capacity,
          label: p.label,
          ...(p.predicate ? { predicate: p.predicate } : {}),
          ...(p.resolveType ? { resolveType: { fromData: p.resolveType.fromData } } : {}),
          ...(p.slot ? { slot: p.slot } : {}),
        })),
    }));
  // the data types the listed ports use (plus a union's members); every type when nothing is filtered
  const used = new Set<string>();
  if (q) {
    for (const n of nodeTypes) for (const p of n.ports) {
      used.add(p.dataType);
      for (const member of getDataType(p.dataType)?.accepts ?? []) used.add(member);
    }
  }
  const dataTypes = listDataTypes()
    .filter((t) => !q || used.has(t.id))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t) => ({ id: t.id, name: t.name, ...(t.description ? { description: t.description } : {}), ...(t.accepts ? { accepts: [...t.accepts] } : {}) }));
  return { query: q || null, nodeTypes, dataTypes, rules: [...CONNECTION_RULES] };
}

/** Remove a node type (a plugin deactivating) and every alias pointing at it. Existing nodes of that type keep rendering as plain boxes. */
export function unregisterNodeType(id: string): void {
  manifests.delete(id);
  for (const [a, target] of aliases) if (target === id) aliases.delete(a);
  notifyChanged();
}

/** Tests only. */
export function resetNodeTypes(): void {
  manifests.clear();
  predicates.clear();
  chipsFns.clear();
  aliases.clear();
  notifyChanged();
}
