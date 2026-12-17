/**
 * Reads a kit folder (folder standard `project/1`) into the parsed files the
 * importer takes. Only `project.json` and `media.json` are required; every
 * other file is optional and its absence is not an error. Inside the desktop
 * app the files are read with plugin-fs (loaded on first use, so Node and the
 * tests never need Tauri); a test injects its own reader with `useKitFs`.
 */
import { KernelError } from "../../../kernel/protocol/errors";
import type { KitFiles } from "./importKit";

export interface KitFs {
  readTextFile(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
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
    return { readTextFile: (p) => fs.readTextFile(p), exists: (p) => fs.exists(p) };
  } catch {
    throw new KernelError("NOT_AVAILABLE", "Reading a kit folder needs the desktop app.", "Open the app on the desktop and retry.");
  }
}

export async function readKit(root: string, fs?: KitFs): Promise<KitFiles> {
  const reader = fs ?? (await defaultFs());
  const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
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
    if (!(await reader.exists(at(required)))) throw new KernelError("NOT_FOUND", `The kit folder ${base} has no ${required}.`, "A kit folder in the project/1 standard holds project.json and media.json.");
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
  return { project, media, ...(plan !== undefined ? { plan } : {}), ...(slots !== undefined ? { slots } : {}), ...(marks !== undefined ? { marks } : {}), ...(checks !== undefined ? { checks } : {}), ...(script !== undefined ? { script } : {}) };
}
