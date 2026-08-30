/**
 * The Prompts library: reusable prompt recipes with EXAMPLE OUTPUTS attached,
 * because the art style a prompt produces matters more than its words. Each
 * prompt has named VERSIONS (defaults: "Human" and "Objects") — same idea,
 * tuned for different subjects — and every version carries its own text and
 * its own gallery of result images.
 */

export type PromptKind = "image" | "video";

export interface PromptImage {
  id: string;
  /** bytes live in the shared blob store under this key */
  blobKey: string;
  width?: number;
  height?: number;
  addedAt: number;
}

export interface PromptVersion {
  id: string;
  name: string;
  text: string;
  images: PromptImage[];
}

export interface PromptEntry {
  id: string;
  title: string;
  kind: PromptKind;
  versions: PromptVersion[];
  createdAt: number;
  updatedAt: number;
}

export const DEFAULT_VERSION_NAMES = ["Human", "Objects"];

export interface PromptFilters {
  query: string;
  kind: "all" | PromptKind;
}
