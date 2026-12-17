/**
 * Where a pack or a skill file goes, or comes from: the desktop app's own
 * open / save dialogs, else a typed path (the popup system). Each answers
 * null when the person cancels.
 */
import { promptDialog } from "../../../ui/dialogs";
import { isTauri } from "../../../platform/platform";

const typed = async (title: string, label: string, placeholder: string): Promise<string | null> => {
  const t = await promptDialog({ title, label, placeholder, okLabel: "OK" });
  return t && t.trim() ? t.trim() : null;
};

/** a file to read, with the given extension (without the dot) */
export async function pickOpenPath(title: string, ext: string, label: string): Promise<string | null> {
  if (isTauri) {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ multiple: false, title, filters: [{ name: label, extensions: [ext] }] });
      if (typeof picked === "string") return picked;
      if (picked === null) return null;
    } catch {
      /* fall through to the typed path */
    }
  }
  return typed(title, `Path of the ${label.toLowerCase()} (.${ext})`, `D:\\folder\\file.${ext}`);
}

/** a file to write; the save dialog has already asked whether to write over a file there */
export async function pickSavePath(title: string, defaultPath: string, ext: string, label: string): Promise<{ path: string; asked: boolean } | null> {
  if (isTauri) {
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const picked = await save({ title, defaultPath, filters: [{ name: label, extensions: [ext] }] });
      return picked ? { path: picked, asked: true } : null;
    } catch {
      /* fall through to the typed path */
    }
  }
  const path = await typed(title, `Path of the ${label.toLowerCase()} to write (.${ext})`, `D:\\folder\\${defaultPath}`);
  return path ? { path, asked: false } : null;
}
