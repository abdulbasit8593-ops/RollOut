/**
 * Phase 12: the duplicate-request fingerprint ("honest caching", P6/P7).
 * Generation is non-deterministic and no seed rides the wire, so an identical
 * request is NEVER skipped — the runKey only powers a non-blocking hint:
 * "You generated this exact request before — [Show it]".
 *
 * What goes in (and why NOT the wire model string): the wire mapping is
 * private to the provider's wire client (the money-path file), and while testMode is ON every
 * model collapses to the free tier — hashing the wire string would make
 * different models collide and flip every key on a testMode toggle. Hashing
 * the APP model id + the testMode flag + the engine mode captures both the
 * user's intent and the real-spend identity. References are included by their
 * best stable identity even though they do not reach the wire yet — the safe
 * direction (the hint under-fires rather than lies).
 */
import { hashString } from "../../kernel/media/probeCache";

export interface RunKeyInputs {
  kind: "gen.image" | "gen.video";
  /** the APP model id from the catalog, never the wire string */
  model: string;
  testMode: boolean;
  engineMode: string;
  aspect: string;
  durationSec?: number;
  mode?: string;
  prompt: string;
  /** ref identities (refIdentity below); order-insensitive */
  refs: string[];
}

export function computeRunKey(i: RunKeyInputs): string {
  const canon = JSON.stringify({
    v: 1, // versions the recipe — a future input change must not alias old keys
    kind: i.kind,
    model: i.model,
    testMode: i.testMode,
    engineMode: i.engineMode,
    aspect: i.aspect,
    durationSec: i.durationSec ?? null,
    mode: i.mode ?? null,
    prompt: i.prompt,
    refs: [...i.refs].sort(),
  });
  return hashString(canon);
}

/** The best STABLE identity a reference node offers today (no ref carries a
 *  content hash yet — contentHash is declared but unwritten until it isn't). */
export function refIdentity(node: { id: string; data?: unknown }): string {
  const d = (node.data ?? {}) as Record<string, unknown>;
  return (
    (typeof d.contentHash === "string" && d.contentHash) ||
    (typeof d.blobKey === "string" && d.blobKey) ||
    (typeof d.posterKey === "string" && d.posterKey) ||
    (typeof d.path === "string" && d.path) ||
    node.id
  );
}

/** The injected lookup seam (P7): genFeature stays IDB-free and the pinned
 *  generation tests run with the default no-op. historyWiring connects the
 *  real history service at boot. */
export interface GenHistoryHooks {
  find(projectId: string, runKey: string): Promise<{ nodeId?: string; canvasId?: string; ts: number; count: number } | undefined>;
}

let hooks: GenHistoryHooks | null = null;

export function configureGenHistory(h: GenHistoryHooks | null): void {
  hooks = h;
}

export function genHistory(): GenHistoryHooks | null {
  return hooks;
}
