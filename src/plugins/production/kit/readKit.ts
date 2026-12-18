/**
 * Reads either:
 *   - a finished kit folder in folder standard `project/1` (`project.json` +
 *     `media.json`, plus optional `plan/`, `review/`, `brief/script.txt`), or
 *   - a kit export manifest `rollout_kit.json` (`rollout-kit/1`), or
 *   - a `kits/` folder index `rollout_index.json` (`rollout-index/1`),
 *     falling back to scanning immediate subdirectories for `rollout_kit.json`.
 *
 * Inside the desktop app files are read with `@tauri-apps/plugin-fs` (loaded
 * lazily so Node and Vitest never need Tauri); tests inject a reader with
 * `useKitFs`.
 */
import { z } from "zod";
import { KernelError } from "../../../kernel/protocol/errors";
import type { KitFiles } from "./importKit";
import { RollOutIndexSchema, RollOutKitSchema, type RollOutIndex, type RollOutIndexEntry, type RollOutKit } from "./rolloutKitTypes";

export interface KitDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
}

export interface KitFs {
  readTextFile(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  readDir?(path: string): Promise<KitDirEntry[]>;
}

let override: KitFs | null = null;
/** Use this reader instead of plugin-fs (tests). Returns the disposer. */
export function useKitFs(fs: KitFs): () => void {
  override = fs;
  return () => {
    if (override === fs) override = null;
  };
}

async function defaultFs(): Promise<KitFs> {
  if (override) return override;
  try {
    const fs = await import("@tauri-apps/plugin-fs");
    return {
      readTextFile: (p) => fs.readTextFile(p),
      exists: (p) => fs.exists(p),
      readDir: async (p) => {
        const entries = await fs.readDir(p);
        return entries.map((e) => ({ name: e.name, isDirectory: Boolean(e.isDirectory), isFile: Boolean(e.isFile) }));
      },
    };
  } catch {
    throw new KernelError("NOT_AVAILABLE", "Reading a kit folder needs the desktop app.", "Open the app on the desktop and retry.");
  }
}

const norm = (p: string): string => {
  const trimmed = p.trim();
  const unquoted =
    trimmed.length >= 2 && ((trimmed[0] === '"' && trimmed[trimmed.length - 1] === '"') || (trimmed[0] === "'" && trimmed[trimmed.length - 1] === "'"))
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  return unquoted.replace(/\\/g, "/").replace(/\/+$/, "");
};

async function readJson(reader: KitFs, fullPath: string, hint: string): Promise<unknown> {
  let text: string;
  try {
    text = await reader.readTextFile(fullPath);
  } catch (e) {
    throw new KernelError("NOT_FOUND", `Could not read ${fullPath}.`, e instanceof Error ? e.message : String(e));
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new KernelError("BAD_PARAMS", `${fullPath} is not valid JSON.`, hint);
  }
}

export async function readKit(root: string, fs?: KitFs): Promise<KitFiles> {
  const reader = fs ?? (await defaultFs());
  const base = norm(root);
  const at = (rel: string): string => `${base}/${rel}`;
  const parse = async (rel: string): Promise<unknown> => {
    let text: string;
    try {
      text = await reader.readTextFile(at(rel));
    } catch (e) {
      throw new KernelError("NOT_FOUND", `The kit folder ${base} has no readable ${rel}.`, e instanceof Error ? e.message : String(e));
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new KernelError("BAD_PARAMS", `${rel} in ${base} is not valid JSON.`, "A kit's files are JSON in the project/1 standard.");
    }
  };
  for (const required of ["project.json", "media.json"]) {
    if (!(await reader.exists(at(required)))) {
      throw new KernelError("NOT_FOUND", `The kit folder ${base} has no ${required}.`, "A kit folder in the project/1 standard holds project.json and media.json.");
    }
  }
  const optional = async (rel: string): Promise<unknown> => ((await reader.exists(at(rel))) ? parse(rel) : undefined);
  const project = await parse("project.json");
  const media = await parse("media.json");
  const plan = await optional("plan/plan.json");
  const slotsRel = (plan as { broll?: { slots?: unknown } } | undefined)?.broll?.slots;
  const slots = await optional(typeof slotsRel === "string" && slotsRel ? slotsRel : "plan/broll/plan_slots.json");
  const marks = await optional("review/marks.json");
  const checks = await optional("review/checks.json");
  const script = (await reader.exists(at("brief/script.txt"))) ? await reader.readTextFile(at("brief/script.txt")) : undefined;
  return {
    project,
    media,
    ...(plan !== undefined ? { plan } : {}),
    ...(slots !== undefined ? { slots } : {}),
    ...(marks !== undefined ? { marks } : {}),
    ...(checks !== undefined ? { checks } : {}),
    ...(script !== undefined ? { script } : {}),
  };
}

export type AnyKit =
  | { format: "rollout-kit/1"; path: string; kit: RollOutKit }
  | { format: "project/1"; path: string; files: KitFiles };

/** Read a single kit: either `rollout_kit.json` (file or parent folder) or a `project/1` folder. */
export async function readAnyKit(root: string, fs?: KitFs): Promise<AnyKit> {
  const reader = fs ?? (await defaultFs());
  const base = norm(root);
  const isManifestFile = /\/rollout_kit\.json$/i.test(base) || /^rollout_kit\.json$/i.test(base);
  const manifestPath = isManifestFile ? base : `${base}/rollout_kit.json`;

  if (isManifestFile || (await reader.exists(manifestPath))) {
    const raw = await readJson(reader, manifestPath, "Expected a rollout_kit.json manifest (schema rollout-kit/1).");
    const parsed = RollOutKitSchema.safeParse(raw);
    if (!parsed.success) {
      throw new KernelError("BAD_PARAMS", `${manifestPath} does not match the rollout-kit/1 schema.`, z.prettifyError(parsed.error));
    }
    const kitFolder = isManifestFile ? base.replace(/\/[^/]+$/, "") : base;
    return { format: "rollout-kit/1", path: kitFolder || base, kit: parsed.data };
  }

  if (await reader.exists(`${base}/project.json`)) {
    const files = await readKit(base, reader);
    return { format: "project/1", path: base, files };
  }

  if (await reader.exists(`${base}/rollout_index.json`)) {
    throw new KernelError(
      "NOT_FOUND",
      `The folder ${base} is a kits index folder (contains rollout_index.json), not a single kit.`,
      'Switch to "All kits folder" to import multiple kits, or pick a single kit subfolder inside it.',
    );
  }

  const hasKitPy = await reader.exists(`${base}/kit.py`);
  throw new KernelError(
    "NOT_FOUND",
    hasKitPy
      ? `The kit folder ${base} has not been exported yet (no rollout_kit.json found).`
      : `The folder ${base} has no rollout_kit.json (or project.json).`,
    hasKitPy
      ? "Run the kit exporter to generate rollout_kit.json, or choose an already-exported kit folder."
      : "Choose an exported kit folder containing rollout_kit.json, or a legacy project/1 folder containing project.json and media.json.",
  );
}

/** Read a `kits/` index (`rollout_index.json`), or scan immediate subdirectories for `rollout_kit.json`. */
export async function readKitIndex(root: string, fs?: KitFs): Promise<RollOutIndex> {
  const reader = fs ?? (await defaultFs());
  const base = norm(root);
  const isIndexFile = /\/rollout_index\.json$/i.test(base) || /^rollout_index\.json$/i.test(base);
  const indexPath = isIndexFile ? base : `${base}/rollout_index.json`;
  const kitsDir = isIndexFile ? base.replace(/\/[^/]+$/, "") : base;

  if (isIndexFile || (await reader.exists(indexPath))) {
    const raw = await readJson(reader, indexPath, "Expected a rollout_index.json file (schema rollout-index/1).");
    const parsed = RollOutIndexSchema.safeParse(raw);
    if (!parsed.success) {
      throw new KernelError("BAD_PARAMS", `${indexPath} does not match the rollout-index/1 schema.`, z.prettifyError(parsed.error));
    }
    return parsed.data;
  }

  if (!reader.readDir) {
    throw new KernelError("NOT_FOUND", `No rollout_index.json found in ${base}.`, "Export the kits index first, or pass a folder containing rollout_index.json.");
  }

  let entries: KitDirEntry[];
  try {
    entries = await reader.readDir(base);
  } catch (e) {
    throw new KernelError("NOT_FOUND", `Could not list folder ${base}.`, e instanceof Error ? e.message : String(e));
  }

  const kits: RollOutIndexEntry[] = [];
  const errors: Record<string, unknown>[] = [];
  for (const ent of entries.filter((e) => e.isDirectory).sort((a, b) => a.name.localeCompare(b.name))) {
    const mp = `${base}/${ent.name}/rollout_kit.json`;
    if (!(await reader.exists(mp))) continue;
    try {
      const any = await readAnyKit(mp, reader);
      if (any.format !== "rollout-kit/1") continue;
      const k = any.kit;
      kits.push({
        slug: k.slug,
        title: k.title || k.slug,
        brand: k.brand,
        category: k.category,
        categoryLabel: k.categoryLabel,
        isPractice: k.isPractice,
        manifestPath: mp,
        hasAnalysis: k.analysis.exists,
        hasDocument: k.document.hasDocument,
        hasScript: Boolean(k.document.script.trim()),
        spanCount: k.document.spans.length,
        hasFinalEdit: k.finalEdit.cutExists || k.finalEdit.shots.length > 0,
        finalEditNotHere: k.finalEdit.notCompletedHere,
        hasRevisions: k.timeline.hasRevisions,
        revisionCount: k.timeline.revisions.length,
        hasScenes: k.scenes.hasVideos,
        sceneVideos: k.scenes.videos.length,
        itemCount: k.stats.itemCount,
        resolvedMedia: k.stats.resolvedMedia,
        missingMedia: k.stats.missingMedia,
      });
    } catch (e) {
      errors.push({ slug: ent.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { schema: "rollout-index/1", kitsDir, count: kits.length, kits, errors };
}

/** Return the manifest paths (or kit folder paths) listed under a `kits/` directory. */
export async function listKitFolders(root: string, fs?: KitFs): Promise<string[]> {
  const index = await readKitIndex(root, fs);
  return index.kits.map((k) => k.manifestPath || `${norm(index.kitsDir)}/${k.slug}/rollout_kit.json`);
}
