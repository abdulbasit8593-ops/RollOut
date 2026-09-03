/**
 * The `generationProviders` registry (FP1-1, spec §3.1). Providers register at
 * plugin activation; the kit's model picker, node-type factory and engine
 * resolve them by id. A SECOND registration with the same id is a TERMINAL
 * error — two plugins claiming "google-flow" is a configuration bug the user
 * must see, never a silent last-writer-wins. (Re-registering the exact same
 * object is a no-op for HMR, mirroring registerNodeType.)
 */
import { KernelError } from "../../kernel/protocol/errors";
import type { GenerationProvider } from "./provider";

const providers = new Map<string, GenerationProvider>();

export function registerGenerationProvider(p: GenerationProvider): void {
  const existing = providers.get(p.id);
  if (existing && existing !== p) {
    throw new KernelError("BAD_MANIFEST", `A generation provider "${p.id}" is already registered.`, "Two plugins cannot claim the same provider id — uninstall one, or fix the duplicate id.");
  }
  providers.set(p.id, p);
}

export function getGenerationProvider(id: string): GenerationProvider | undefined {
  return providers.get(id);
}

export function listGenerationProviders(): GenerationProvider[] {
  return [...providers.values()];
}

/** A plugin deactivating takes its provider with it. */
export function unregisterGenerationProvider(id: string): void {
  providers.delete(id);
}

/** Tests only. */
export function resetGenerationProviders(): void {
  providers.clear();
}
