/** The Inspector's two little formatters (shared by its sections; pure, tested). */

/** m:ss.ss — a timecode for trim points and clip lengths */
export function fmtTime(t: number): string {
  if (!Number.isFinite(t) || t < 0) return "0:00.00";
  const m = Math.floor(t / 60);
  const s = (t - m * 60).toFixed(2).padStart(5, "0");
  return `${m}:${s}`;
}

/** 999 B · 1.5 KB · 12 MB — bytes for a human */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[u]}`;
}
