/** 7.3 -> "0:07", 83.9 -> "1:24" (rounded). */
export function formatDuration(sec: number | undefined): string {
  if (sec == null || !isFinite(sec)) return "";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Which asset kind a filename maps to, or null when we don't handle it. */
const VIDEO_EXT = new Set(["mp4", "mov", "webm", "m4v", "mkv"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp"]);
export function kindFromName(name: string): "video" | "image" | null {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (VIDEO_EXT.has(ext)) return "video";
  if (IMAGE_EXT.has(ext)) return "image";
  return null;
}
