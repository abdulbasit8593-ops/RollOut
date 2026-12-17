/**
 * How the knowledge plugin reads a file the person (or an agent) names: inside
 * the desktop app with plugin-fs, never outside it. One seam, so a test can
 * hand in a reader of its own; nothing else in the plugin touches the disk.
 */
import { KernelError } from "../../kernel/protocol/errors";
import { isTauri } from "../../platform/platform";

export type KnowledgeFileReader = (path: string) => Promise<string>;

/** a file larger than this is refused: a lessons file or a rules file is text of a few hundred kilobytes at most */
export const MAX_IMPORT_BYTES = 5_000_000;

let override: KnowledgeFileReader | null = null;

/** tests only: `null` puts the real reader back */
export function setKnowledgeFileReader(reader: KnowledgeFileReader | null): void {
  override = reader;
}

async function tauriReader(path: string): Promise<string> {
  const fs = await import("@tauri-apps/plugin-fs");
  return fs.readTextFile(path);
}

export async function readKnowledgeFile(path: string): Promise<string> {
  const read = override ?? (isTauri ? tauriReader : null);
  if (!read) throw new KernelError("NOT_AVAILABLE", "Files can be read only inside the desktop app.", "Run the desktop app to import a knowledge file.");
  let text: string;
  try {
    text = await read(path);
  } catch (e) {
    throw new KernelError("NOT_FOUND", `The file "${path}" could not be read.`, e instanceof Error ? e.message : String(e));
  }
  if (text.length > MAX_IMPORT_BYTES) throw new KernelError("BAD_PARAMS", `The file "${path}" is too large to import.`, `Import files up to ${MAX_IMPORT_BYTES} characters.`);
  return text;
}
