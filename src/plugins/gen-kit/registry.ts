/**
 * The `generationProviders` registry (FP1-1, spec §3.1). Providers register at
 * plugin activation; the kit's model picker, node-type factory and engine
 * resolve them by id. A SECOND registration with the same id is a TERMINAL
 * error — two plugins claiming "google-flow" is a configuration bug the user
 * must see, never a silent last-writer-wins. (Re-registering the exact same
 * object is a no-op for HMR, mirroring registerNodeType.)
 *
 * The ACTIVE provider is the first one registered that may be active
 * (`listGenerationProviders()[0]`). A provider registered `neverActive` (the
 * replay provider) is reached only by its id — a plan that names it — and is
 * never listed, so it never becomes the active one, whatever the order in
 * which plugins are switched on and off.
 */
import { KernelError } from "../../kernel/protocol/errors";
import type { GenerationProvider } from "./provider";
import type { GenTransport } from "./transport";

const providers = new Map<string, GenerationProvider>();
const transports = new Map<string, GenTransport>();
/** ids reached only by name: never the active provider */
const byNameOnly = new Set<string>();

/** `transport` is the provider's EXECUTION adapter (built on `runProviderJob`
 *  plus its own post-processing: pixel inspection, posters). The engine
 *  resolves it by provider id — its last static provider import died here.
 *  `neverActive`: the provider is used only where its id is named (a plan's
 *  provider); it never becomes the active one. */
export function registerGenerationProvider(p: GenerationProvider, opts: { transport?: GenTransport; neverActive?: boolean } = {}): void {
  const existing = providers.get(p.id);
  if (existing && existing !== p) {
    throw new KernelError("BAD_MANIFEST", `A generation provider "${p.id}" is already registered.`, "Two plugins cannot claim the same provider id — uninstall one, or fix the duplicate id.");
  }
  providers.set(p.id, p);
  if (opts.transport) transports.set(p.id, opts.transport);
  if (opts.neverActive) byNameOnly.add(p.id);
}

export function getProviderTransport(id: string): GenTransport | undefined {
  return transports.get(id);
}

/** any registered provider by its id — the active one or one reached only by name */
export function getGenerationProvider(id: string): GenerationProvider | undefined {
  return providers.get(id);
}

/** the providers that may be active, in registration order; [0] is the ACTIVE provider. A `neverActive` one is not listed. */
export function listGenerationProviders(): GenerationProvider[] {
  return [...providers.values()].filter((p) => !byNameOnly.has(p.id));
}

/** A plugin deactivating takes its provider with it. */
export function unregisterGenerationProvider(id: string): void {
  providers.delete(id);
  transports.delete(id);
  byNameOnly.delete(id);
}

/** Tests only. */
export function resetGenerationProviders(): void {
  providers.clear();
  transports.clear();
  byNameOnly.clear();
}
