/**
 * Projects are the app's outer shell (think Photoshop documents): every
 * canvas and every script document lives inside exactly one. The category
 * is informational today and load-bearing later — only Ai UGC is open for
 * business right now.
 */

export const PROJECT_CATEGORIES = [
  "Ai UGC",
  "Claymation",
  "Ai Singing",
  "Ai Podcast",
  "Zack D Films",
  "Skeleton",
  "2d Animation",
  "VSL",
  "Talking Objects",
] as const;

export type ProjectCategory = (typeof PROJECT_CATEGORIES)[number];

export const ENABLED_CATEGORIES: ReadonlySet<ProjectCategory> = new Set(["Ai UGC"]);

export interface Project {
  id: string;
  name: string;
  category: ProjectCategory;
  /** optional cover image path on disk (e.g. from an imported kit) */
  coverPath?: string;
  /** optional stored poster key in the canvas posters store */
  coverPosterKey?: string;
  createdAt: number;
  lastOpenedAt: number;
}
