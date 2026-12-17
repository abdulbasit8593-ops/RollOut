/**
 * The one error shape that crosses kernel boundaries.
 *   code    — machine-readable, SCREAMING_CASE (e.g. "NOT_CONFIGURED", "BAD_PARAMS")
 *   message — short, card/agent-safe, NEVER contains the code
 *   detail  — long, says what to do next (stack, response body, a checklist)
 * and, optionally (FR-AGT-07 — a thrower that knows says it; the agent door fills the rest from its guide):
 *   meaning — what it means, one sentence
 *   next    — what to do next, one sentence naming a tool or command
 *   charged — whether anything was charged: "no" | "yes" | "unknown"
 * Modeled on the app's FlowApiError/errorParts house style, but the kernel
 * never imports that feature module: anything with a string `code` is
 * accepted by duck-typing so transports can keep their own error classes.
 */
import { z } from "zod";

/** Whether a failed call charged anything at a provider. */
export const CHARGED = ["no", "yes", "unknown"] as const;
export type Charged = (typeof CHARGED)[number];

/** What a thrower may add to an error for an agent (the 4th argument of KernelError). */
export interface ErrorGuidance {
  next?: string;
  meaning?: string;
  charged?: Charged;
}

export class KernelError extends Error {
  readonly code: string;
  readonly detail?: string;
  readonly next?: string;
  readonly meaning?: string;
  readonly charged?: Charged;
  constructor(code: string, message: string, detail?: string, guide: ErrorGuidance = {}) {
    super(message);
    this.name = "KernelError";
    this.code = code;
    this.detail = detail;
    if (guide.next !== undefined) this.next = guide.next;
    if (guide.meaning !== undefined) this.meaning = guide.meaning;
    if (guide.charged !== undefined) this.charged = guide.charged;
  }
  /** Plain JSON shape for the wire / the action log (never the stack). */
  toJSON(): KernelErrorLike {
    return {
      code: this.code,
      message: this.message,
      ...(this.detail !== undefined ? { detail: this.detail } : {}),
      ...(this.meaning !== undefined ? { meaning: this.meaning } : {}),
      ...(this.next !== undefined ? { next: this.next } : {}),
      ...(this.charged !== undefined ? { charged: this.charged } : {}),
    };
  }
}

/**
 * The message of the `DERIVED_CANVAS` error: a structure command (a `structural` spec — it adds or removes
 * cards or arrows) or a structure write on a canvas DRAWN FROM A PLAN (`CanvasDoc.derivedFrom`). The bus
 * refuses the command; the canvas store backstops the write.
 */
export const DERIVED_CANVAS_MESSAGE = "This canvas is drawn from the plan. Change the plan.";
/** What the `DERIVED_CANVAS` error says to do next (its detail). */
export const DERIVED_CANVAS_DETAIL = "Change the plan (plan.patch or the Storyboard); the app redraws this canvas.";

/** The wire shape of an error — what CommandResult.error and events carry. */
export const KernelErrorSchema = z.object({
  code: z.string().describe("machine-readable SCREAMING_CASE code, e.g. NOT_CONFIGURED"),
  message: z.string().describe("short, card/agent-safe; never contains the code"),
  detail: z.string().optional().describe("long text that says what to do next"),
  meaning: z.string().optional().describe("what it means, one sentence (FR-AGT-07)"),
  next: z.string().optional().describe("what to do next, one sentence naming a tool or command"),
  charged: z.enum(CHARGED).optional().describe("whether anything was charged at a provider: no, yes or unknown"),
});
export type KernelErrorLike = z.infer<typeof KernelErrorSchema>;

/** Strict wire-shape guard: string code AND string message. */
export function isKernelErrorLike(x: unknown): x is KernelErrorLike {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as { code?: unknown }).code === "string" &&
    typeof (x as { message?: unknown }).message === "string"
  );
}

/**
 * Normalize any thrown value. Duck-typed on the CODE alone (`typeof err.code
 * === "string"` wins — a transport error may carry a code without a message),
 * then Error, then String().
 */
export function toKernelError(err: unknown, fallbackCode = "INTERNAL"): KernelError {
  if (err instanceof KernelError) return err;
  if (typeof err === "object" && err !== null && typeof (err as { code?: unknown }).code === "string") {
    const e = err as { code: string; message?: unknown; detail?: unknown; next?: unknown; meaning?: unknown; charged?: unknown };
    const message = typeof e.message === "string" && e.message.length > 0 ? e.message : e.code;
    const detail = typeof e.detail === "string" ? e.detail : err instanceof Error ? err.stack : undefined;
    return new KernelError(e.code, message, detail, guidanceOf(e));
  }
  if (err instanceof Error) return new KernelError(fallbackCode, err.message, err.stack);
  return new KernelError(fallbackCode, String(err));
}

/** The guidance fields a duck-typed error carries (only well-formed ones). */
export function guidanceOf(e: { next?: unknown; meaning?: unknown; charged?: unknown }): ErrorGuidance {
  return {
    ...(typeof e.next === "string" ? { next: e.next } : {}),
    ...(typeof e.meaning === "string" ? { meaning: e.meaning } : {}),
    ...(typeof e.charged === "string" && (CHARGED as readonly string[]).includes(e.charged) ? { charged: e.charged as Charged } : {}),
  };
}
