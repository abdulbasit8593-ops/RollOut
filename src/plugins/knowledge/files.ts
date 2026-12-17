/**
 * How the knowledge plugin reads and writes a file the person (or an agent) names: inside
 * the desktop app with plugin-fs, never outside it. One seam, so a test can
 * hand in a reader or a writer of its own; nothing else in the plugin touches the disk.
 */
import type { CommandSource } from "../../kernel/protocol/commands";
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

/** a person: a dispatch from the app's UI or keyboard (the save dialog has asked them) */
const isPerson = (by: CommandSource) => by === "ui" || by === "keyboard";

/**
 * The ONE rule for writing over a file, used by every writer that takes `replace` (both exports): only a PERSON
 * may replace a file that is already there. Any other source (an agent, a plugin, a recipe, the system) asking
 * `replace: true` is FORBIDDEN; a path where a file exists is REJECTED for everyone without `replace`, and the
 * words tell an agent that a person can replace it. Called before anything is written.
 */
export function checkReplace(by: CommandSource, there: boolean, replace: boolean | undefined, path: string): void {
  if (replace === true && !isPerson(by)) {
    throw new KernelError("FORBIDDEN", "Only a person can replace a file.", `Name a new path (nothing is at it yet), or ask the person to write over "${path}" in the app.`);
  }
  if (there && replace !== true) {
    throw isPerson(by)
      ? new KernelError("REJECTED", `A file is already at "${path}".`, "Pass replace: true to write over it, or name another path.")
      : new KernelError("REJECTED", "A file is already there. Pick a new name, or a person can replace it.", `"${path}" exists; nothing was written.`);
  }
}

/**
 * Writes a text file the person (or an agent) named. A file already there is never written over unless `replace`
 * is true AND the dispatch came from a person (`checkReplace`): the plugin never destroys a file by accident, and
 * an agent never destroys one at all.
 */
export async function writeKnowledgeFile(path: string, text: string, opts: { replace?: boolean; by: CommandSource }): Promise<void> {
  const writer = writerOverride ?? (isTauri ? tauriWriter : null);
  if (!writer) throw new KernelError("NOT_AVAILABLE", "Files can be written only inside the desktop app.", "Run the desktop app to write a pack or a skill file.");
  let there: boolean;
  try {
    there = await writer.exists(path);
  } catch {
    there = false;
  }
  checkReplace(opts.by, there, opts.replace, path);
  try {
    await writer.write(path, text);
  } catch (e) {
    throw new KernelError("NOT_AVAILABLE", `The file "${path}" could not be written.`, e instanceof Error ? e.message : String(e));
  }
}
