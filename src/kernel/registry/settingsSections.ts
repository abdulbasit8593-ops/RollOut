/**
 * Settings sections (Phase 7, J8): a kernel service any code may call — a
 * plugin through `ctx.settingsSections.add`, an unconverted slice (docs
 * extras, shortcuts, library hygiene) directly. The Settings plugin renders
 * them in order. Components are opaque values (the kernel never imports React).
 */
import { KernelError } from "../protocol/errors";

export interface SettingsSection {
  id: string;
  title: string;
  order: number;
  component: unknown;
  pluginId: string;
}

const sections = new Map<string, SettingsSection>();
const listeners = new Set<() => void>();
let cache: SettingsSection[] | null = null;

function bump(): void {
  cache = null;
  for (const l of [...listeners]) l();
}

export function registerSettingsSection(s: { id: string; title: string; order?: number; component: unknown; pluginId?: string }): () => void {
  const cur = sections.get(s.id);
  if (cur) throw new KernelError("BAD_MANIFEST", `A settings section with id "${s.id}" already exists (registered by "${cur.pluginId}").`, "Pick another id.");
  const rec: SettingsSection = { id: s.id, title: s.title, order: s.order ?? 100, component: s.component, pluginId: s.pluginId ?? "core" };
  sections.set(s.id, rec);
  bump();
  return () => {
    if (sections.get(s.id) === rec) {
      sections.delete(s.id);
      bump();
    }
  };
}

/** By order, then title — a stable array until something changes. */
export function listSettingsSections(): SettingsSection[] {
  if (!cache) cache = [...sections.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  return cache;
}

export function subscribeSettingsSections(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Tests only. */
export function resetSettingsSections(): void {
  sections.clear();
  bump();
}
