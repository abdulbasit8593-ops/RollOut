/**
 * Display helpers for the Projects gallery: normalized category labels/tones
 * and cover-image selection from a project's imported brief/kit document.
 */
import type { KitDocumentData } from "../docs/types";
import type { Project } from "./types";

export type CategoryTone = "image" | "video" | "pink" | "media" | "note" | "info";

export interface DisplayCategory {
  key: string;
  label: string;
  tone: CategoryTone;
  order: number;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

const CATS: Record<string, DisplayCategory> = {
  "ai-animation": { key: "ai-animation", label: "AI Animation", tone: "image", order: 1 },
  "ugc-avatar": { key: "ugc-avatar", label: "UGC AI Avatar", tone: "video", order: 2 },
  "broll-vo": { key: "broll-vo", label: "B-Roll & Voiceover", tone: "media", order: 3 },
  "ai-song": { key: "ai-song", label: "AI Song", tone: "pink", order: 4 },
  "cinematic-vsl": { key: "cinematic-vsl", label: "Cinematic & VSL", tone: "note", order: 5 },
  "revisions": { key: "revisions", label: "Revisions", tone: "info", order: 6 },
  "ai-podcast": { key: "ai-podcast", label: "AI Podcast", tone: "info", order: 7 },
};

/** Resolve a clean, organized category group & accent tone for a project. */
export function displayCategoryOf(project: Project, kit?: KitDocumentData | null): DisplayCategory {
  const raw = `${kit?.categoryLabel ?? ""} ${kit?.category ?? ""} ${project.category}`.toLowerCase();
  if (/\bsong\b|singing/.test(raw)) return CATS["ai-song"]!;
  if (/\brevision/.test(raw) && !/\banimat|\bavatar/.test(raw)) return CATS["revisions"]!;
  if (/\b3d\b|animat|claymation|skeleton|zack d|talking object/.test(raw)) return CATS["ai-animation"]!;
  if (/cinematic|\bdrama\b|\bstory\b|\bvsl\b/.test(raw)) return CATS["cinematic-vsl"]!;
  if (/podcast/.test(raw)) return CATS["ai-podcast"]!;
  if (/avatar|ai ugc/.test(raw)) {
    // Distinguish pure b-roll kits whose stored category fell back to "Ai UGC"
    const kitOnly = `${kit?.categoryLabel ?? ""} ${kit?.category ?? ""}`.toLowerCase();
    if (kitOnly && !/avatar/.test(kitOnly) && /b-?roll|text-led|voice-?over/.test(kitOnly)) return CATS["broll-vo"]!;
    return CATS["ugc-avatar"]!;
  }
  if (/b-?roll|text-led|voice-?over/.test(raw)) return CATS["broll-vo"]!;
  return CATS["ugc-avatar"]!;
}

/** Pick the first usable local image path from an imported kit document. */
export function coverFromKit(kit?: KitDocumentData | null): string | null {
  if (!kit) return null;
  const pick = (p: string | null | undefined): string | null => {
    if (!p) return null;
    const s = p.trim();
    return s && IMAGE_EXT.test(s) ? s.replace(/\\/g, "/") : null;
  };
  for (const sp of kit.spans) {
    for (const pic of sp.frames) {
      if (pic.exists === false) continue;
      const hit = pick(pic.thumbPath) ?? pick(pic.absPath);
      if (hit) return hit;
    }
  }
  for (const sp of kit.spans) {
    for (const pic of sp.refs) {
      if (pic.exists === false) continue;
      const hit = pick(pic.thumbPath) ?? pick(pic.absPath);
      if (hit) return hit;
    }
  }
  for (const v of kit.scenes.videos) {
    for (const sc of v.scenes) {
      const hit = pick(sc.posterAbsPath);
      if (hit) return hit;
    }
  }
  for (const sh of kit.finalEdit.shots) {
    const hit = pick(sh.thumbPath) ?? pick(sh.frameAbsPath);
    if (hit) return hit;
  }
  return null;
}

/** True when an imported kit includes an available final edit video. */
export function hasFinalEdit(kit?: KitDocumentData | null): boolean {
  if (!kit) return false;
  const fe = kit.finalEdit;
  return Boolean((fe.cutExists && fe.cutAbsPath) || (fe.externalCutExists && fe.externalCut));
}

/** Extract a 1-2 character monogram for projects without a cover image yet. */
export function initialsOf(name: string): string {
  const words = name
    .replace(/[·•—–\-:|/()]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "R";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
}
