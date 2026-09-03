/**
 * The provider RUNTIME seam (FP1-1, task 7 — the last I15 leaks): the four
 * questions core used to ask the Google config directly — is test mode on?
 * how wide is the queue? what word arms spending? — are answered here, and
 * the ACTIVE provider plugin configures the answers (google-flow-nodes does
 * it at module evaluation, reading its own live settings). With no provider
 * configured the answers are the SAFE ones: test mode on, nothing can spend.
 */
export interface ProviderRuntime {
  /** true = the provider forces its cheap tier — nothing can spend */
  testMode(): boolean;
  /** local queue width (how many jobs run concurrently) */
  concurrency(): number;
  /** the typed word that arms spending (the provider's dangerous-setting word) */
  spendWord: string;
}

const SAFE: ProviderRuntime = { testMode: () => true, concurrency: () => 2, spendWord: "CONFIRM" };

let runtime: ProviderRuntime = SAFE;

export function configureProviderRuntime(r: ProviderRuntime | null): void {
  runtime = r ?? SAFE;
}

export function providerRuntime(): ProviderRuntime {
  return runtime;
}
