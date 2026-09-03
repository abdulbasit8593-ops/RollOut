// Docs Hub sources (Phase 8, P8.3) — the build-time globs and the injected
// reader for installed plugins' docs.
// `eager: true` + `?raw` makes Vite inline every matched file as a string at
// build time (no runtime fetch, no server.fs concern); the handbook therefore
// ships frozen inside the app bundle, which is exactly what "bundled with the
// app" means. Patterns must stay static literals — a computed path breaks the
// transform.
export const HANDBOOK = import.meta.glob("/docs/handbook/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Design notes (FP1-0): docs/design/*.md — feature-pack design notes rendered as
 *  their own Hub group. Top level only; refs/ (screenshots + their README) stay out. */
export const DESIGN = import.meta.glob("/docs/design/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** In-repo plugin docs (core plugins + this one). Installed plugins' docs are read from disk instead. */
export const PLUGIN_DOCS = import.meta.glob("/src/plugins/*/docs/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export interface InstalledDocsGroup {
  id: string;
  title: string;
  version?: string;
  pages: { path: string; markdown: string }[];
}
export type InstalledDocsReader = () => Promise<InstalledDocsGroup[]>;

// injected by src/plugins/installedWiring.ts — the kernel folder rule keeps the
// docs-hub plugin from importing the installed-plugins wiring directly, and
// tests simply leave it unconfigured (no installed docs then).
let installedReader: InstalledDocsReader | null = null;

export function configureInstalledDocsReader(r: InstalledDocsReader | null): void {
  installedReader = r;
}

/** Enabled installed plugins' docs — [] when unconfigured or failing (never throws). */
export async function readInstalledDocs(): Promise<InstalledDocsGroup[]> {
  try {
    return (await installedReader?.()) ?? [];
  } catch {
    return [];
  }
}
