/**
 * How the knowledge plugin reads and writes a file the person (or an agent) names: inside
 * the desktop app with plugin-fs, never outside it. One seam, so a test can
 * hand in a reader or a writer of its own; nothing else in the plugin touches the disk.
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

/** How the plugin writes a file (a pack, a skill file): inside the desktop app only. One seam, so a test hands in a writer of its own. */
export interface KnowledgeFileWriter {
  exists(path: string): Promise<boolean>;
  write(path: string, text: string): Promise<void>;
}

let writerOverride: KnowledgeFileWriter | null = null;

/** tests only: `null` puts the real writer back */
export function setKnowledgeFileWriter(writer: KnowledgeFileWriter | null): void {
  writerOverride = writer;
}

const tauriWriter: KnowledgeFileWriter = {
  async exists(path) {
    const fs = await import("@tauri-apps/plugin-fs");
    return fs.exists(path);
  },
  async write(path, text) {
    const fs = await import("@tauri-apps/plugin-fs");
    await fs.writeTextFile(path, text);
  },
};

/**
 * Writes a text file the person (or an agent) named. A file already there is never written over unless `replace`
 * is true (REJECTED says how): the plugin never destroys a file by accident.
 */
export async function writeKnowledgeFile(path: string, text: string, opts: { replace?: boolean } = {}): Promise<void> {
  const writer = writerOverride ?? (isTauri ? tauriWriter : null);
  if (!writer) throw new KernelError("NOT_AVAILABLE", "Files can be written only inside the desktop app.", "Run the desktop app to write a pack or a skill file.");
  let there: boolean;
  try {
    there = await writer.exists(path);
  } catch {
    there = false;
  }
  if (there && opts.replace !== true) throw new KernelError("REJECTED", `A file is already at "${path}".`, "Pass replace: true to write over it, or name another path.");
  try {
    await writer.write(path, text);
  } catch (e) {
    throw new KernelError("NOT_AVAILABLE", `The file "${path}" could not be written.`, e instanceof Error ? e.message : String(e));
  }
}
