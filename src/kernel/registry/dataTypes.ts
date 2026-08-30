/**
 * The data-type registry (Phase 6, P6.2/H2). A data type is what flows
 * through a port: `image`, `video`, the union `media` (an asset's `out` port,
 * resolved per node from `data.kind`), `annotation` (a text note). Plain
 * JSON manifests (`DataTypeManifestSchema`); the colour is for docs and the
 * minimap only — handle CSS is untouched.
 */
import { DataTypeManifestSchema, type DataTypeManifest } from "../protocol/manifests";
import { KernelError } from "../protocol/errors";

const types = new Map<string, DataTypeManifest>();

/**
 * Register a data type. Registering the SAME manifest twice is a no-op (module
 * re-evaluation under HMR); a DIFFERENT manifest for an existing id is refused
 * unless `{ replace: true }` — a plugin cannot silently redefine `image`.
 */
export function registerDataType(manifest: DataTypeManifest, opts: { replace?: boolean } = {}): void {
  const r = DataTypeManifestSchema.safeParse(manifest);
  if (!r.success) throw new KernelError("BAD_MANIFEST", `Data type "${String((manifest as { id?: unknown }).id)}" is invalid.`, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
  const existing = types.get(r.data.id);
  if (existing && !opts.replace && JSON.stringify(existing) !== JSON.stringify(r.data)) {
    throw new KernelError("BAD_MANIFEST", `Data type "${r.data.id}" is already registered with a different manifest.`, "Pick another id, or pass { replace: true } if you really mean to redefine it.");
  }
  types.set(r.data.id, r.data);
}

export function getDataType(id: string): DataTypeManifest | undefined {
  return types.get(id);
}

export function listDataTypes(): DataTypeManifest[] {
  return [...types.values()];
}

/**
 * Can a source of type `source` flow into a port of type `target`? Equal ids
 * match, and a union target (`media`) accepts what it declares. Nothing else:
 * an unresolved union SOURCE (an asset whose `data.kind` is missing) never
 * enters a concrete port — `connectionVerdict` refuses it outright.
 */
export function compatible(target: string, source: string): boolean {
  if (target === source) return true;
  return types.get(target)?.accepts?.includes(source) ?? false;
}

/** A union type stands for several concrete ones (`media` = image | video); a source must resolve past it. */
export function isUnion(id: string): boolean {
  return (types.get(id)?.accepts?.length ?? 0) > 0;
}

/** Remove a data type (a plugin deactivating). */
export function unregisterDataType(id: string): void {
  types.delete(id);
}

/** Tests only. */
export function resetDataTypes(): void {
  types.clear();
}
