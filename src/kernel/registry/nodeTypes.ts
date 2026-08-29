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
import { compatible, getDataType, listDataTypes } from "./dataTypes";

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

export interface Verdict {
  valid: boolean;
  /** why (for agents and the terminal), empty when valid */
  reason: string;
  /** the edge kind a valid connection builds */
  kind: "ref" | "note" | null;
  /** the handle the edge docks at (annotation edges always dock at `note`; a handle-less ref keeps `undefined`) */
  targetHandle: string | undefined;
  slot: "first" | "last" | undefined;
}

const manifests = new Map<string, NodeTypeManifest>();
const predicates = new Map<string, ConnectionPredicate>();

export function registerNodeType(manifest: NodeTypeManifest): void {
  const r = NodeTypeManifestSchema.safeParse(manifest);
  if (!r.success) throw new KernelError("BAD_MANIFEST", `Node type "${String((manifest as { id?: unknown }).id)}" is invalid.`, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
  manifests.set(r.data.id, r.data);
}

export function registerConnectionPredicate(id: string, fn: ConnectionPredicate): void {
  predicates.set(id, fn);
}

export function getNodeType(id: string | undefined): NodeTypeManifest | undefined {
  return id === undefined ? undefined : manifests.get(id);
}

export function listNodeTypes(): NodeTypeManifest[] {
  return [...manifests.values()];
}

export function portOf(type: string | undefined, handleId: string, direction: "in" | "out"): PortSpec | undefined {
  return getNodeType(type)?.ports.find((p) => p.id === handleId && p.direction === direction);
}

/** The effective data type of a port on a given node (`resolveType: { fromData }` reads node data). */
export function resolvePortType(port: PortSpec, data: Record<string, unknown>): string {
  if (!port.resolveType) return port.dataType;
  const v = data[port.resolveType.fromData];
  return typeof v === "string" && v.length > 0 ? v : port.dataType;
}

const SLOT_OF: Record<string, "first" | "last"> = { frameFirst: "first", frameLast: "last" };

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

  const outPort = (sourceHandle ? sm.ports.find((p) => p.id === sourceHandle && p.direction === "out") : undefined) ?? sm.ports.find((p) => p.direction === "out" && !p.system);
  if (!outPort) return invalid(`"${sm.id}" has no output port`);
  if (outPort.system) return invalid(`"${sm.id}.${outPort.id}" is kernel-owned (result edges only)`);
  const sourceType = resolvePortType(outPort, source.data);

  // an annotation attaches to ANY node that has an annotation-in port and always docks there (the note anchor)
  if (sourceType === "annotation") {
    const notePort = tm.ports.find((p) => p.direction === "in" && p.dataType === "annotation");
    if (!notePort) return invalid(`"${tm.id}" takes no notes`);
    return { valid: true, reason: "", kind: "note", targetHandle: notePort.id, slot: undefined };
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
  return { valid: true, reason: "", kind: "ref", targetHandle: targetHandle ?? undefined, slot: SLOT_OF[port.id] };
}

/** The minimap colour for a node: a static colour, or `data[fromData]` with a fallback; unknown types are neutral grey. */
export function minimapColorFor(type: string | undefined, data: Record<string, unknown>): string {
  const m = getNodeType(type);
  const c = m?.ui.minimapColor;
  if (!c) return "#4a4a55";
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
  /** an identical edge (source, target, kind, slot) already exists — the store ignores the new one */
  duplicate: boolean;
  /** edges the new one displaces: a capacity-1 target port holds ONE edge — the previous occupant leaves */
  evict: EdgeLike[];
}

/**
 * Capacity in one place (P6.6/H8). `duplicate` is the store's four-field
 * match; `evict` is every existing edge on the same capacity-1 target port
 * (a frame slot). Callers decide WHEN (the onEdgeCreated listener applies
 * evictions in its microtask; frame assignment applies them synchronously)
 * and own any cascade (deleting a previous frame clone).
 */
export function capacityConflicts(edge: EdgeLike, edges: readonly EdgeLike[], targetType: string | undefined): CapacityConflicts {
  const kind = edge.data?.kind;
  const slot = edge.data?.slot;
  const duplicate = edges.some((e) => e.id !== edge.id && e.source === edge.source && e.target === edge.target && e.data?.kind === kind && e.data?.slot === slot);
  const handle = edge.targetHandle ?? getNodeType(targetType)?.defaultInPort ?? null;
  const port = handle ? portOf(targetType, handle, "in") : undefined;
  const evict =
    port && port.capacity === 1
      ? edges.filter((e) => e.id !== edge.id && e.target === edge.target && (e.data?.slot ?? undefined) === (slot ?? undefined) && (e.data?.slot !== undefined || (e.targetHandle ?? undefined) === (edge.targetHandle ?? undefined)))
      : [];
  return { duplicate, evict };
}

/** One port as an agent sees it (kernel-owned ports are not listed — only the kernel writes result edges). */
export interface PortCard {
  id: string;
  direction: "in" | "out";
  dataType: string;
  capacity: 1 | "many";
  label: string;
  /** the id of a code predicate that must also say yes (e.g. videoRefsAllowed: video ingredients only on Omni Flash + Ingredients) */
  predicate?: string;
  /** the node-data field the concrete data type is read from (an asset out port is image OR video by data.kind) */
  resolvesFrom?: string;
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
  "The same source → target → handle pair is never wired twice (canvas.connect refuses the duplicate).",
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
      ports: m.ports
        .filter((p) => !p.system)
        .map((p) => ({
          id: p.id,
          direction: p.direction,
          dataType: p.dataType,
          capacity: p.capacity,
          label: p.label,
          ...(p.predicate ? { predicate: p.predicate } : {}),
          ...(p.resolveType ? { resolvesFrom: p.resolveType.fromData } : {}),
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

/** Tests only. */
export function resetNodeTypes(): void {
  manifests.clear();
  predicates.clear();
}
