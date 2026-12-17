/**
 * The provider RUNTIME seam (FP1-1, task 7 — the last I15 leaks): the four
 * questions core used to ask the Google config directly — is test mode on?
 * how wide is the queue? what word arms spending? — are answered here, and
 * the ACTIVE provider plugin configures the answers (google-flow-nodes does
 * it at module evaluation, reading its own live settings). With no provider
 * configured the answers are the SAFE ones: test mode on, nothing can spend.
 * The fourth question — which model's price applies to what is really sent
 * (`pricedModel`) — is the spend gate's: a quote prices the request the
 * provider sends, so test mode's swap is priced too.
 */
export interface ProviderRuntime {
  /** true = the provider forces its cheap tier — nothing can spend */
  testMode(): boolean;
  /** local queue width (how many jobs run concurrently) */
  concurrency(): number;
  /** the typed word that arms spending (the provider's dangerous-setting word) */
  spendWord: string;
  /**
   * The app model id whose price applies to what the provider will REALLY send for a request of this kind and model
   * (the spend gate prices what is sent, not the card's pick: in test mode the provider swaps in its cheap tier). The
   * provider answers from its own rule — core never names a model (I15). It answers for the ACTIVE provider's catalog
   * only (`quoteFor` asks it for that provider); an id it does not list comes back unchanged. Absent = the id as given.
   * It changes only the quote — never what is sent.
   */
  pricedModel?(kind: "image" | "video", appModelId: string): string;
}

const SAFE: ProviderRuntime = { testMode: () => true, concurrency: () => 2, spendWord: "CONFIRM" };

let runtime: ProviderRuntime = SAFE;

export function configureProviderRuntime(r: ProviderRuntime | null): void {
  runtime = r ?? SAFE;
}

export function providerRuntime(): ProviderRuntime {
  return runtime;
}
