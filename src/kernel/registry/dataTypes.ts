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

export function registerDataType(manifest: DataTypeManifest): void {
  const r = DataTypeManifestSchema.safeParse(manifest);
  if (!r.success) throw new KernelError("BAD_MANIFEST", `Data type "${String((manifest as { id?: unknown }).id)}" is invalid.`, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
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
 * match; a union target (`media`) accepts what it declares; an unresolved
 * union source is accepted by a port that accepts one of its members.
 */
export function compatible(target: string, source: string): boolean {
  if (target === source) return true;
  const t = types.get(target);
  if (t?.accepts?.includes(source)) return true;
  const s = types.get(source);
  if (s?.accepts?.includes(target)) return true;
  if (t?.accepts && s?.accepts) return s.accepts.some((m) => t.accepts!.includes(m));
  return false;
}

/** Tests only. */
export function resetDataTypes(): void {
  types.clear();
}
