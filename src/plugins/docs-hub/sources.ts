// Docs Hub sources (Phase 8, P8.3) — the build-time globs.
// `eager: true` + `?raw` makes Vite inline every matched file as a string at
// build time (no runtime fetch, no server.fs concern); the handbook therefore
// ships frozen inside the app bundle, which is exactly what "bundled with the
// app" means. Patterns must stay static literals — a computed path breaks the
// transform.
export const HANDBOOK = import.meta.glob("/docs/handbook/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** In-repo plugin docs (core plugins + this one). Installed plugins' docs are read from disk instead. */
export const PLUGIN_DOCS = import.meta.glob("/src/plugins/*/docs/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
