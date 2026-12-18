/**
 * Kit import commands:
 *   - `plan.importKit`: import a single kit (`rollout-kit/1`) or
 *     legacy finished kit (`project/1`) into the currently open project.
 *   - `plan.importKitProject`: create a dedicated RollOut project for a single
 *     kit, import its plan/takes/marks/notes/brief/refAds/document and build
 *     its canvases (overview + one per script section), optionally opening it.
 *   - `plan.importKitsBatch`: import many kits from a `kits/` folder
 *     (`rollout_index.json` or subdirectory scan), each as its own project.
 */
import { z } from "zod";
import { canonicalPath } from "../../../kernel/media/probeCache";
import type { PluginContext } from "../../../kernel/plugins/context";
import { KernelError } from "../../../kernel/protocol/errors";
import { newId } from "../../../kernel/protocol/ids";
import { useProjects } from "../../../projects/projectsStore";
import { createCanvasWriter, upsertNamedCanvas } from "../canvas/write";
import type { PlanRepo } from "../repo";
import { importRolloutKit, projectCategoryFor, type RolloutKitImportResult } from "./importRolloutKit";
import { importKit, type ImportReport } from "./importKit";
import { readAnyKit, readKitIndex, type AnyKit } from "./readKit";

const ReportSchema = z.object({
  mediaRecords: z.number().int().describe("media records listed by the kit"),
  takes: z.number().int().describe("takes made — one per media record"),
  missingFiles: z.number().int().describe("takes whose file was not found on disk (kept, status missing)"),
  marks: z.number().int().describe("decisions imported from the kit's review marks"),
  slots: z.record(z.string(), z.number().int()).describe("slots made, by kind"),
  references: z.number().int().describe("references imported from the kit"),
  warnings: z.array(z.string()).describe("what the importer guessed, skipped, or flagged"),
});

const ImportedCanvasSchema = z.object({
  canvasId: z.string().describe("created or updated canvas id"),
  name: z.string().describe("canvas display name"),
  section: z.string().describe("script section id, or 'overview' for References & Cuts"),
  nodes: z.number().int().describe("number of cards placed on the canvas"),
  edges: z.number().int().describe("number of edges placed on the canvas"),
  created: z.boolean().describe("true when a new canvas was created"),
});

type ImportedCanvas = z.infer<typeof ImportedCanvasSchema>;

interface ProjectSummary {
  id: string;
  name: string;
  category: string;
}

const normPath = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const normName = (s: string): string => s.trim().toLowerCase();

function displayNameOf(any: AnyKit): string {
  if (any.format === "rollout-kit/1") return (any.kit.title || any.kit.slug).trim() || "Imported kit";
  const raw = (any.files.project as { title?: unknown; slug?: unknown } | undefined)?.title ?? (any.files.project as { slug?: unknown } | undefined)?.slug;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  const seg = any.path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1);
  return seg || "Imported kit";
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

function frameOfAspect(aspect: string | undefined): { width: number; height: number } {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect ?? "");
  const w = m ? Number(m[1]) : 9;
  const h = m ? Number(m[2]) : 16;
  if (!(w > 0 && h > 0)) return { width: 1080, height: 1920 };
  if (w < h) return { width: 1080, height: Math.max(16, Math.round((1080 * h) / w)) };
  if (w > h) return { width: Math.max(16, Math.round((1080 * w) / h)), height: 1080 };
  return { width: 1080, height: 1080 };
}

function pickCoverPath(imported: RolloutKitImportResult): string | undefined {
  const kit = imported.docInput.kit;
  const asImg = (p: string | null | undefined): string | undefined => {
    if (!p) return undefined;
    const s = p.trim();
    return s && IMAGE_EXT.test(s) ? canonicalPath(s.replace(/\\/g, "/")) : undefined;
  };
  for (const sp of kit.spans) {
    for (const pic of sp.frames) {
      if (pic.exists === false) continue;
      const hit = asImg(pic.thumbPath) ?? asImg(pic.absPath);
      if (hit) return hit;
    }
  }
  for (const t of imported.takes) {
    if (t.status === "arrived" && t.kind === "image" && t.handle?.src === "file") {
      return canonicalPath(t.handle.path.replace(/\\/g, "/"));
    }
  }
  for (const r of imported.plan.references) {
    if (r.handle?.src === "file") {
      const hit = asImg(r.handle.path);
      if (hit) return hit;
    }
  }
  for (const sp of kit.spans) {
    for (const pic of sp.refs) {
      if (pic.exists === false) continue;
      const hit = asImg(pic.thumbPath) ?? asImg(pic.absPath);
      if (hit) return hit;
    }
  }
  for (const v of kit.scenes.videos) {
    for (const sc of v.scenes) {
      const hit = asImg(sc.posterAbsPath);
      if (hit) return hit;
    }
  }
  for (const sh of kit.finalEdit.shots) {
    const hit = asImg(sh.thumbPath) ?? asImg(sh.frameAbsPath);
    if (hit) return hit;
  }
  return undefined;
}

async function maybeCreateSequence(ctx: PluginContext, any: Extract<AnyKit, { format: "rollout-kit/1" }>, projectId: string): Promise<string | undefined> {
  if (!ctx.commands.has("studio.createSequenceFromMedia")) return undefined;
  const fe = any.kit.finalEdit;
  const cutPath = fe.cutExists && fe.cutAbsPath ? fe.cutAbsPath : fe.externalCutExists && fe.externalCut ? fe.externalCut : null;
  let clips: { handle: { src: "file"; path: string }; kind: "video"; label: string; durationSec?: number }[] = [];
  if (cutPath) {
    clips = [
      {
        handle: { src: "file", path: canonicalPath(cutPath.replace(/\\/g, "/")) },
        kind: "video",
        label: "Final edit",
        ...(fe.duration > 0 ? { durationSec: fe.duration } : {}),
      },
    ];
  } else if (!fe.notCompletedHere) {
    clips = fe.shots
      .filter((s) => Boolean(s.videoAbsPath))
      .map((s) => ({
        handle: { src: "file", path: canonicalPath(s.videoAbsPath!.replace(/\\/g, "/")) },
        kind: "video",
        label: s.id,
        ...(s.seconds > 0 ? { durationSec: s.seconds } : {}),
      }));
  }
  if (clips.length === 0) return undefined;
  if (ctx.project.current() === projectId && ctx.commands.has("studio.listSequences")) {
    const existing = await ctx.commands.dispatch("studio.listSequences", {});
    if (existing.ok && Array.isArray(existing.value) && (existing.value as { name?: string }[]).some((s) => s.name === "Final edit")) {
      return undefined;
    }
  }
  const { width, height } = frameOfAspect(any.kit.aspect);
  const r = await ctx.commands.dispatch("studio.createSequenceFromMedia", { projectId, name: "Final edit", width, height, clips, open: false });
  return r.ok ? undefined : `Could not create Studio sequence: ${r.error.message}`;
}

async function importIntoProject(
  ctx: PluginContext,
  repo: PlanRepo,
  any: AnyKit,
  projectId: string,
  opts: { readOnly?: boolean; buildCanvases?: boolean; populateDoc?: boolean; createSequence?: boolean },
): Promise<{ planId: string; format: AnyKit["format"]; canvases: ImportedCanvas[]; report: ImportReport; fp?: RolloutKitImportResult }> {
  const now = Date.now();
  const makeId = () => newId("id");

  if (any.format === "project/1") {
    const imported = importKit(any.files, { planId: newId("plan"), projectId, root: any.path, now, newId: makeId });
    const plan = opts.readOnly === false ? { ...imported.plan, readOnly: false } : imported.plan;
    const stored = await repo.putPlan(plan);
    await repo.putTakes(imported.takes);
    await repo.putMarks(imported.marks);
    const canvases: ImportedCanvas[] = [];
    if (opts.buildCanvases === true) {
      const writer = createCanvasWriter({ repo, project: () => projectId, activeRuns: () => ctx.kernel.getRuns().active });
      const built = await writer.buildCanvases(stored.id);
      for (const c of built.canvases) canvases.push({ canvasId: c.canvasId, name: c.name, section: c.section, nodes: c.nodes, edges: c.edges, created: c.created });
    }
    return { planId: stored.id, format: "project/1", canvases, report: imported.report };
  }

  const imported = importRolloutKit(any.kit, {
    planId: newId("plan"),
    projectId,
    sourcePath: any.path,
    now,
    readOnly: opts.readOnly ?? false,
    newId: makeId,
  });
  const stored = await repo.putPlan(imported.plan);
  await repo.putTakes(imported.takes);
  await repo.putMarks(imported.marks);
  if (imported.notes.length > 0) await repo.addNotes(imported.notes);
  if (imported.brief.clientBrief || imported.brief.agentInstructions) {
    await repo.updateBrief(projectId, (cur) => ({
      schema: "brief/1",
      projectId,
      clientBrief: imported.brief.clientBrief || cur?.clientBrief || "",
      agentInstructions: imported.brief.agentInstructions || cur?.agentInstructions || "",
      updatedAt: now,
    }));
  }
  for (const ad of imported.refAds) await repo.putRefAd(ad);

  if ((opts.populateDoc ?? true) && ctx.commands.has("docs.importKitDoc")) {
    const dr = await ctx.commands.dispatch("docs.importKitDoc", imported.docInput);
    if (!dr.ok) imported.report.warnings.push(`Could not populate the Brief document: ${dr.error.message}`);
  }

  const canvases: ImportedCanvas[] = [];
  if (opts.buildCanvases ?? true) {
    if (imported.overviewNodes.length > 0) {
      const ovName = "References & Cuts";
      const ov = await upsertNamedCanvas(projectId, ovName, imported.overviewNodes, [`${stored.title} · References & Cuts`]);
      canvases.push({ canvasId: ov.canvasId, name: ovName, section: "overview", nodes: imported.overviewNodes.length, edges: 0, created: ov.created });
    }
    const writer = createCanvasWriter({ repo, project: () => projectId, activeRuns: () => ctx.kernel.getRuns().active });
    const built = await writer.buildCanvases(stored.id);
    for (const c of built.canvases) canvases.push({ canvasId: c.canvasId, name: c.name, section: c.section, nodes: c.nodes, edges: c.edges, created: c.created });
  }

  const coverPath = pickCoverPath(imported);
  if (coverPath) {
    const cur = useProjects.getState().projects[projectId];
    if (cur && !cur.coverPath) useProjects.getState().setProjectCover(projectId, { coverPath });
  }

  if (opts.createSequence !== false) {
    const warn = await maybeCreateSequence(ctx, any, projectId);
    if (warn) imported.report.warnings.push(warn);
  }

  return { planId: stored.id, format: "rollout-kit/1", canvases, report: imported.report, fp: imported };
}

async function listProjects(ctx: PluginContext): Promise<ProjectSummary[]> {
  if (!ctx.commands.has("project.list")) return [];
  const r = await ctx.commands.dispatch("project.list", {});
  if (!r.ok) return [];
  const val = r.value as { projects?: ProjectSummary[] };
  return Array.isArray(val.projects) ? val.projects : [];
}

async function findExistingProject(ctx: PluginContext, repo: PlanRepo, name: string, sourcePath: string): Promise<ProjectSummary | undefined> {
  const projects = await listProjects(ctx);
  const wantName = normName(name);
  const wantPath = normPath(sourcePath);
  for (const p of projects) {
    if (normName(p.name) === wantName) return p;
  }
  for (const p of projects) {
    const plans = await repo.listPlans(p.id);
    if (plans.some((pl) => pl.source?.path && normPath(pl.source.path) === wantPath)) return p;
  }
  return undefined;
}

async function runImportKitProject(
  ctx: PluginContext,
  repo: PlanRepo,
  p: {
    path: string;
    projectName?: string;
    readOnly?: boolean;
    buildCanvases?: boolean;
    populateDoc?: boolean;
    createSequence?: boolean;
    open?: boolean;
    ifExists?: "skip" | "createNew";
  },
) {
  const any = await readAnyKit(p.path);
  const name = p.projectName?.trim() || displayNameOf(any);
  if ((p.ifExists ?? "createNew") === "skip") {
    const existing = await findExistingProject(ctx, repo, name, any.path);
    if (existing) {
      return { projectId: existing.id, projectName: existing.name, planId: "", format: any.format, skipped: true, canvases: [] as ImportedCanvas[], report: null as ImportReport | null };
    }
  }

  const category = any.format === "rollout-kit/1" ? projectCategoryFor(any.kit) : "Ai UGC";
  let created = await ctx.commands.dispatch("project.create", { name, category });
  if (!created.ok && created.error.code === "CATEGORY_DISABLED" && category !== "Ai UGC") {
    created = await ctx.commands.dispatch("project.create", { name, category: "Ai UGC" });
  }
  if (!created.ok) throw new KernelError(created.error.code, created.error.message, created.error.detail);
  const projectId = (created.value as { projectId: string }).projectId;

  const res = await importIntoProject(ctx, repo, any, projectId, {
    readOnly: p.readOnly,
    buildCanvases: p.buildCanvases,
    populateDoc: p.populateDoc,
    createSequence: p.createSequence,
  });

  const shouldOpen = p.open !== false;
  if (shouldOpen && ctx.commands.has("project.enter")) {
    const er = await ctx.commands.dispatch("project.enter", { projectId });
    if (!er.ok) res.report.warnings.push(`Project created, but could not open it automatically: ${er.error.message}`);
  }

  return { projectId, projectName: name, planId: res.planId, format: res.format, skipped: false, canvases: res.canvases, report: res.report };
}

export function registerKitCommands(ctx: PluginContext, repo: PlanRepo): void {
  ctx.commands.register(
    {
      name: "plan.importKit",
      risk: "change",
      title: "Import a kit",
      description:
        "Read a production kit (`rollout_kit.json`, schema rollout-kit/1) or a legacy finished kit folder (`project.json` + `media.json`, schema project/1) and import it into the open project. For rollout-kit/1 kits it imports the plan, takes (linked in place with no copying), marks, notes, brief, reference ads, the full Brief/Kit brief document, and builds one canvas per section plus a References & Cuts overview canvas. Returns `{ planId, format, canvases, report }`.",
      params: z.object({
        path: z.string().min(1).describe("absolute path to the kit folder or rollout_kit.json file (read only)"),
        readOnly: z.boolean().optional().describe("keep the imported plan read-only; defaults to false for rollout-kit/1 and true for project/1"),
        buildCanvases: z.boolean().optional().describe("build section canvases (and References & Cuts overview for rollout-kit/1); defaults to true for rollout-kit/1 and false for project/1"),
        populateDoc: z.boolean().optional().describe("populate the project's Brief document tab with the script, marks, and Kit brief data; defaults to true for rollout-kit/1"),
        createSequence: z.boolean().optional().describe("when Studio is active and the kit has a final edit, also create a Studio timeline sequence (defaults to true)"),
      }),
      result: z.object({
        planId: z.string().describe("the imported plan's id"),
        format: z.enum(["rollout-kit/1", "project/1"]).describe("detected kit format"),
        canvases: z.array(ImportedCanvasSchema).describe("canvases created or updated during import"),
        report: ReportSchema,
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ path, readOnly, buildCanvases, populateDoc, createSequence }) => {
      const projectId = ctx.project.current();
      if (!projectId) throw new KernelError("NOT_AVAILABLE", "Open a project first.", "Plans belong to a project: open one (project.enter), then retry.");
      const any = await readAnyKit(path);
      const res = await importIntoProject(ctx, repo, any, projectId, { readOnly, buildCanvases, populateDoc, createSequence });
      return { planId: res.planId, format: res.format, canvases: res.canvases, report: res.report };
    },
  );

  ctx.commands.register(
    {
      name: "plan.importKitProject",
      risk: "change",
      title: "Import a kit as a new project",
      description:
        "Read a production kit (`rollout_kit.json`) or legacy `project/1` folder, create a dedicated RollOut project for it, import its plan, takes, marks, notes, brief, reference ads, and Brief document, and build its multi-canvas layout (References & Cuts plus one canvas per script section). Works from the project gate.",
      params: z.object({
        path: z.string().min(1).describe("absolute path to the kit folder or rollout_kit.json file (read only)"),
        projectName: z.string().trim().min(1).optional().describe("override name for the new RollOut project; defaults to the kit title"),
        readOnly: z.boolean().optional().describe("keep the imported plan read-only; defaults to false for rollout-kit/1 and true for project/1"),
        buildCanvases: z.boolean().optional().describe("build section canvases and References & Cuts overview; defaults to true for rollout-kit/1"),
        populateDoc: z.boolean().optional().describe("populate the new project's Brief document tab; defaults to true for rollout-kit/1"),
        createSequence: z.boolean().optional().describe("when Studio is active and the kit has a final edit, also create a Studio timeline sequence (defaults to true)"),
        open: z.boolean().optional().describe("open the newly created project when done; defaults to true"),
        ifExists: z.enum(["skip", "createNew"]).optional().describe("what to do when a project with the same name or kit path already exists; defaults to createNew"),
      }),
      result: z.object({
        projectId: z.string().describe("created or existing project id"),
        projectName: z.string().describe("project display name"),
        planId: z.string().describe("imported plan id (empty when skipped)"),
        format: z.enum(["rollout-kit/1", "project/1"]).describe("detected kit format"),
        skipped: z.boolean().describe("true when an existing project matched and ifExists was skip"),
        canvases: z.array(ImportedCanvasSchema).describe("canvases created or updated for the project"),
        report: ReportSchema.nullable().describe("import summary, or null when skipped"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    (params) => runImportKitProject(ctx, repo, params),
  );

  ctx.commands.register(
    {
      name: "plan.importKitsBatch",
      risk: "change",
      title: "Import a folder of production kits",
      description:
        "Read a `kits/` folder (`rollout_index.json` or subdirectory scan) and import each selected kit as its own RollOut project (with canvases and Brief documents, staying on the current view without switching projects). Failures on one kit are reported without stopping the rest.",
      params: z.object({
        path: z.string().min(1).describe("absolute path to the kits folder or rollout_index.json file"),
        slugs: z.array(z.string().min(1)).optional().describe("optional list of kit slugs to import; omit to import all matching kits"),
        includePractice: z.boolean().optional().describe("include practice and automated test kits when slugs is omitted; defaults to false"),
        buildCanvases: z.boolean().optional().describe("build section canvases and References & Cuts overview for each kit; defaults to true"),
        populateDoc: z.boolean().optional().describe("populate the Brief document tab for each kit; defaults to true"),
        ifExists: z.enum(["skip", "createNew"]).optional().describe("what to do when a matching project already exists; defaults to skip"),
      }),
      result: z.object({
        total: z.number().int().describe("number of kits selected for import"),
        imported: z
          .array(
            z.object({
              slug: z.string().describe("kit slug"),
              title: z.string().describe("project display name"),
              projectId: z.string().describe("created project id"),
              planId: z.string().describe("imported plan id"),
              canvases: z.number().int().describe("number of canvases created"),
              takes: z.number().int().describe("number of takes imported"),
            }),
          )
          .describe("kits imported into new projects"),
        skipped: z
          .array(
            z.object({
              slug: z.string().describe("kit slug"),
              title: z.string().describe("kit title"),
              projectId: z.string().describe("existing project id"),
              reason: z.string().describe("why the kit was skipped"),
            }),
          )
          .describe("kits skipped because a matching project already exists"),
        failed: z
          .array(
            z.object({
              slug: z.string().describe("kit slug"),
              title: z.string().describe("kit title"),
              error: z.string().describe("error message"),
            }),
          )
          .describe("kits that failed to import"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ path, slugs, includePractice, buildCanvases, populateDoc, ifExists }) => {
      const index = await readKitIndex(path);
      const want = slugs && slugs.length > 0 ? new Set(slugs) : null;
      const selected = index.kits.filter((k) => {
        if (want) return want.has(k.slug);
        return includePractice ? true : !k.isPractice;
      });
      const base = index.kitsDir.replace(/\\/g, "/").replace(/\/+$/, "");
      const imported: { slug: string; title: string; projectId: string; planId: string; canvases: number; takes: number }[] = [];
      const skipped: { slug: string; title: string; projectId: string; reason: string }[] = [];
      const failed: { slug: string; title: string; error: string }[] = [];

      for (const entry of selected) {
        const target = entry.manifestPath || `${base}/${entry.slug}/rollout_kit.json`;
        try {
          const r = await runImportKitProject(ctx, repo, {
            path: target,
            buildCanvases: buildCanvases ?? true,
            populateDoc: populateDoc ?? true,
            open: false,
            ifExists: ifExists ?? "skip",
          });
          if (r.skipped) {
            skipped.push({ slug: entry.slug, title: entry.title, projectId: r.projectId, reason: "Project already exists" });
          } else {
            imported.push({
              slug: entry.slug,
              title: r.projectName,
              projectId: r.projectId,
              planId: r.planId,
              canvases: r.canvases.length,
              takes: r.report?.takes ?? 0,
            });
          }
        } catch (e) {
          failed.push({ slug: entry.slug, title: entry.title, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { total: selected.length, imported, skipped, failed };
    },
  );
}
