/**
 * The writer of the canvases drawn from a plan (FR-CMP-02): `buildCanvases(planId, section?)` draws ONE
 * canvas per section that has slots to draw (or the one section asked for) and saves each through the
 * controller's builder door, `upsertDerivedCanvas` (which writes inside the canvas lane, keeps the workspace
 * index and the tab strip current, and takes the drawing live in one store write when it is the open canvas).
 *
 * For each section:
 *   1. find its canvas: the one `plan.canvases[section]` names, else a canvas of the plan's project whose
 *      `derivedFrom` names this plan and section (a plan can lose its record; the canvas says what it is)
 *   2. never redraw a canvas while one of its cards has a live run (the run registry) — BUSY, nothing written
 *   3. read the drawing as it is now: the OPEN canvas's live content (newer than its last save), else the
 *      stored document, read inside the canvas lane
 *   4. draw it again (`buildSectionGraph`): the cards the person moved keep their place (`movedPositions`),
 *      and what the canvas learned about each card survives (`carryOver`)
 *   5. the same drawing as before → nothing is written (the open canvas keeps its undo history); else save it
 *      as `"<plan title> · <section label> (plan)"` with `derivedFrom { planId, section, builtAt }`
 *   6. record the canvas id in `plan.canvases[section]` (one plan write, only when an id changed)
 * Builds run one at a time (a second waits for the first), so two quick calls never make two canvases for
 * one section.
 */
import type { Edge, Node, Viewport } from "@xyflow/react";
import { KernelError } from "../../../kernel/protocol/errors";
import type { Plan } from "../../../kernel/protocol/harness";
import { newId } from "../../../kernel/protocol/ids";
import { useProjects } from "../../../projects/projectsStore";
import { canvasStore } from "../../../state/canvasStore";
import { onCanvasLane } from "../../../state/canvasLane";
import { refreshTabs, upsertDerivedCanvas } from "../../../state/controller";
import { migrateDoc } from "../../../storage/migrations";
import { getStorage } from "../../../storage/storage";
import { SCHEMA_VERSION, type CanvasDoc, type CanvasMeta } from "../../../types";
import { planOf as planInProject } from "../planOf";
import type { PlanRepo } from "../repo";
import { buildSectionGraph, carryOver, drawnSections, movedPositions, sameDrawing, sectionLabel } from "./build";

/** what a live run says about where it works (the run registry's RunView carries both) */
export interface LiveRun {
  canvasId?: string;
  nodeIds: readonly string[];
}

export interface CanvasWriterDeps {
  repo: PlanRepo;
  /** the open project: a plan is drawn only while its project is open */
  project(): string | null;
  /** the active runs (the run registry): a canvas with one on its cards is never redrawn */
  activeRuns(): readonly LiveRun[];
}

export interface DrawnCanvas {
  section: string;
  name: string;
  canvasId: string;
  nodes: number;
  edges: number;
  /** a new canvas was made for the section */
  created: boolean;
  /** the drawing was written (false = it was already the plan's drawing) */
  redrawn: boolean;
}

export interface BuildResult {
  canvases: DrawnCanvas[];
  /** sections that were not drawn, with why (kept media) */
  skipped: { section: string; why: string }[];
}

/** a drawing as it is now (the open canvas's live content, or the stored document) */
export interface Drawing {
  canvasId: string;
  name: string;
  viewport: Viewport;
  nodes: Node[];
  edges: Edge[];
}

/** The refusal for a take that is not part of any drawing (the owner's ruling). */
export const KEPT_MEDIA_MESSAGE = "This take is kept media, not part of the plan's drawing; it stays in the Storyboard.";
const KEPT_SECTION = "kept media only (an imported kit's uploads, copies and cleaned pictures): it stays in the Storyboard";
/** where a new canvas opens its view */
const NEW_VIEW: Viewport = { x: 40, y: 40, zoom: 0.6 };

/** the canvas's name: "<section label>" (the project chip already names the project) */
export const canvasNameOf = (plan: Plan, section: string): string => sectionLabel(plan, section);

export function createCanvasWriter(deps: CanvasWriterDeps) {
  let lane: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(job: () => Promise<T>): Promise<T> => {
    const next = lane.then(job);
    lane = next.catch(() => undefined);
    return next;
  };

  /** a plan of the OPEN project only (the shared rule of planOf.ts) */
  const planOf = (planId: string): Promise<Plan> => planInProject(deps.repo, planId, deps.project());

  /** the canvas a section is drawn on: the one the plan recorded, else one whose derivedFrom names this plan and section */
  const metaOf = (plan: Plan, section: string, metas: readonly CanvasMeta[]): CanvasMeta | undefined => {
    const mine = (m: CanvasMeta) => m.projectId === plan.projectId && m.derivedFrom?.planId === plan.id && (m.derivedFrom.section ?? "") === section;
    const recorded = plan.canvases[section];
    return metas.find((m) => m.id === recorded && mine(m)) ?? metas.find(mine);
  };

  /** the drawing now: the open canvas's live content, else the stored document (read in the canvas lane) */
  const read = async (meta: CanvasMeta): Promise<Drawing | null> => {
    if (canvasStore.getState().id === meta.id) {
      const live = canvasStore.getState().serialize();
      return { canvasId: meta.id, name: live.name, viewport: live.viewport, nodes: live.nodes, edges: live.edges };
    }
    const doc = await onCanvasLane(async () => {
      const raw = await getStorage().loadCanvas(meta.id);
      return raw ? migrateDoc(raw) : null;
    });
    return doc ? { canvasId: meta.id, name: doc.name, viewport: doc.viewport, nodes: doc.nodes, edges: doc.edges } : null;
  };

  /** the drawing of one section as it is now, or null when the section has no canvas yet */
  const existingDrawing = async (plan: Plan, section: string): Promise<Drawing | null> => {
    const meta = metaOf(plan, section, await getStorage().listCanvases());
    return meta ? read(meta) : null;
  };

  const buildCanvases = (planId: string, section?: string): Promise<BuildResult> =>
    oneAtATime(async () => {
      const plan = await planOf(planId);
      const drawable = drawnSections(plan).map((s) => s.id);
      const keptOnly = [...new Set(plan.slots.map((s) => s.section))].filter((s) => !drawable.includes(s));
      const skipped: BuildResult["skipped"] = [];
      let targets: string[];
      if (section !== undefined) {
        if (!drawable.includes(section) && plan.canvases[section] === undefined) {
          if (keptOnly.includes(section)) throw new KernelError("REJECTED", `The section "${section}" holds kept media only: it is not drawn on a canvas; it stays in the Storyboard.`, `Sections drawn from this plan: ${drawable.join(", ") || "none yet"}.`);
          throw new KernelError("NOT_FOUND", `The plan has no slots to draw in section "${section}".`, `Sections with slots to draw: ${drawable.join(", ") || "none yet (plan.propose adds slots)"}.`);
        }
        targets = [section];
      } else {
        // every section with slots to draw, then a section drawn before whose slots are gone (drawn again, empty — a canvas never shows a stale plan)
        targets = [...drawable, ...Object.keys(plan.canvases).filter((s) => !drawable.includes(s))];
        for (const s of keptOnly) if (!targets.includes(s)) skipped.push({ section: s, why: KEPT_SECTION });
      }

      const metas = await getStorage().listCanvases();
      const found = new Map(targets.map((s) => [s, metaOf(plan, s, metas)] as const));
      // never redraw a canvas while a card on it has a live run (its settle would land on a card the drawing replaced)
      const runs = deps.activeRuns();
      const busy = targets.map((s) => found.get(s)).filter((m): m is CanvasMeta => !!m && runs.some((r) => r.canvasId === m.id && r.nodeIds.length > 0));
      if (busy.length > 0) {
        throw new KernelError("BUSY", `Work is running on a card of ${busy.map((m) => `"${m.name}"`).join(", ")}: it is drawn again once that work ends.`, "Processes shows the run; build again when it has finished.");
      }

      const [takes, marks] = await Promise.all([deps.repo.takesOf(plan.id), deps.repo.marksOf(plan.id)]);
      const canvases: DrawnCanvas[] = [];
      for (const s of targets) {
        const meta = found.get(s);
        const prev = meta ? await read(meta) : null;
        const graph = buildSectionGraph({ plan, takes, marks, section: s, ...(prev ? { keepPositions: movedPositions(prev.nodes) } : {}) });
        const nodes = prev ? carryOver(graph.nodes, prev.nodes) : graph.nodes;
        const name = canvasNameOf(plan, s);
        if (prev && sameDrawing(prev, { name, nodes, edges: graph.edges })) {
          canvases.push({ section: s, name, canvasId: prev.canvasId, nodes: nodes.length, edges: graph.edges.length, created: false, redrawn: false });
          continue;
        }
        const now = Date.now();
        const doc: CanvasDoc = {
          schemaVersion: SCHEMA_VERSION,
          id: meta?.id ?? "",
          name,
          projectId: plan.projectId,
          viewport: prev?.viewport ?? NEW_VIEW,
          nodes,
          edges: graph.edges,
          updatedAt: now,
          derivedFrom: { planId: plan.id, section: s, builtAt: now },
        };
        const r = await upsertDerivedCanvas(doc);
        canvases.push({ section: s, name, canvasId: r.canvasId, nodes: nodes.length, edges: graph.edges.length, created: r.created, redrawn: true });
      }

      // the plan remembers where each section is drawn
      const record = Object.fromEntries(canvases.map((c) => [c.section, c.canvasId]));
      const differs = (p: Plan) => Object.entries(record).some(([s, id]) => p.canvases[s] !== id);
      if (differs(plan)) await deps.repo.updatePlan(plan.id, (p) => (differs(p) ? { ...p, canvases: { ...p.canvases, ...record } } : null));
      return { canvases, skipped };
    });

  return { buildCanvases, existingDrawing };
}

export type CanvasWriter = ReturnType<typeof createCanvasWriter>;

/** Create or update an editable (non-derived) canvas for a project inside the canvas lane (e.g. a kit overview canvas). */
export async function upsertNamedCanvas(projectId: string, name: string, nodes: Node[], aliases: readonly string[] = []): Promise<{ canvasId: string; created: boolean }> {
  const storage = getStorage();
  const metas = await storage.listCanvases();
  const matchNames = new Set([name, ...aliases]);
  const existing = metas.find((m) => m.projectId === projectId && matchNames.has(m.name) && !m.derivedFrom);
  const now = Date.now();
  const result = await onCanvasLane(async () => {
    const id = existing?.id ?? newId("canvas");
    const prev = existing ? await storage.loadCanvas(existing.id) : null;
    const doc: CanvasDoc = {
      schemaVersion: SCHEMA_VERSION,
      id,
      name,
      projectId,
      viewport: prev?.viewport ?? NEW_VIEW,
      nodes,
      edges: prev?.edges ?? [],
      updatedAt: now,
    };
    await storage.saveCanvas(doc);
    if (!existing) {
      const index = await storage.getIndex();
      if (!index.order.includes(id)) await storage.setIndex({ ...index, order: [...index.order, id] });
    }
    return { canvasId: id, created: !existing };
  });
  if (useProjects.getState().activeId === projectId) await refreshTabs();
  return result;
}
