/**
 * Themes (Phase 7, J12): a theme is a TOKEN MAP — `--token: value` pairs the
 * host applies to `:root` — plus optional font faces / extra CSS. The kernel
 * holds the maps and knows which theme is active; applying them to the DOM is
 * an injected `ThemeApplier` (the kernel never touches `document`).
 */
import { KernelError } from "../protocol/errors";

export interface ThemeContribution {
  id: string;
  name: string;
  /** `--token` → CSS value; unknown tokens are allowed (a theme may add its own) */
  tokens: Record<string, string>;
  /** extra @font-face rules (a theme cannot fetch a web font; installed fonts only) */
  fontFaces?: string;
  /** extra CSS appended after the tokens */
  css?: string;
  pluginId: string;
}

export interface ThemeApplier {
  /** set these custom properties on :root; clear the ones in `clear` first */
  apply(tokens: Record<string, string>, clear: string[], css: string): void;
}

const KEBAB = /^[a-z][a-z0-9-]*$/;
const themes = new Map<string, ThemeContribution>();
const listeners = new Set<() => void>();
let cache: ThemeContribution[] | null = null;
let activeId: string | null = null;
let appliedKeys: string[] = [];
let applier: ThemeApplier | null = null;

function bump(): void {
  cache = null;
  for (const l of [...listeners]) l();
}

export function registerTheme(t: ThemeContribution): () => void {
  if (!KEBAB.test(t.id)) throw new KernelError("BAD_MANIFEST", `Theme id "${t.id}" is not kebab-case.`, "Use lowercase letters, digits and dashes, e.g. slate.");
  for (const k of Object.keys(t.tokens)) {
    if (!k.startsWith("--")) throw new KernelError("BAD_MANIFEST", `Theme "${t.id}" token "${k}" is not a CSS custom property.`, "Token names start with --, e.g. --accent.");
  }
  const cur = themes.get(t.id);
  if (cur && cur.pluginId !== t.pluginId) throw new KernelError("BAD_MANIFEST", `A theme with id "${t.id}" already exists (registered by "${cur.pluginId}").`, "Pick another id.");
  const rec: ThemeContribution = { ...t, tokens: { ...t.tokens } };
  themes.set(t.id, rec);
  bump();
  return () => {
    if (themes.get(t.id) === rec) unregisterTheme(t.id);
  };
}

/**
 * Remove a theme (Phase 8: a plugin's themes go with the plugin). If it was
 * the ACTIVE theme the app must not stay painted in a theme that no longer
 * exists: the registered `default` theme is applied, or — if even that is
 * gone (tests) — the applied tokens are cleared so the stylesheet shows.
 */
export function unregisterTheme(id: string): void {
  if (!themes.has(id)) return;
  const wasActive = activeId === id;
  themes.delete(id);
  if (wasActive) {
    if (themes.has("default")) {
      applyTheme("default");
      return; // applyTheme bumped
    }
    try {
      applier?.apply({}, appliedKeys, "");
    } catch (e) {
      console.warn(`[themes] the applier threw while clearing "${id}"`, e);
    }
    appliedKeys = [];
    activeId = null;
  }
  bump();
}

export function listThemes(): ThemeContribution[] {
  if (!cache) cache = [...themes.values()].sort((a, b) => (a.id === "default" ? -1 : b.id === "default" ? 1 : a.name.localeCompare(b.name)));
  return cache;
}

export function getTheme(id: string): ThemeContribution | undefined {
  return themes.get(id);
}

export function activeTheme(): string | null {
  return activeId;
}

export function configureThemeApplier(a: ThemeApplier | null): void {
  applier = a;
}

/**
 * Apply a registered theme: the previous theme's tokens are cleared first so a
 * token the new theme does not set falls back to the stylesheet default.
 */
export function applyTheme(id: string): ThemeContribution {
  const t = themes.get(id);
  if (!t) throw new KernelError("NOT_FOUND", `No theme "${id}".`, `Registered themes: ${[...themes.keys()].join(", ") || "none"}.`);
  const css = [t.fontFaces ?? "", t.css ?? ""].filter(Boolean).join("\n");
  try {
    applier?.apply(t.tokens, appliedKeys.filter((k) => !(k in t.tokens)), css);
  } catch (e) {
    console.warn(`[themes] the applier threw while applying "${id}" — the registry still records it as active`, e);
  }
  appliedKeys = Object.keys(t.tokens);
  activeId = id;
  bump();
  return t;
}

export function subscribeThemes(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Tests only. */
export function resetThemes(): void {
  themes.clear();
  activeId = null;
  appliedKeys = [];
  bump();
}
