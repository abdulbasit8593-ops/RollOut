/**
 * The one error shape that crosses kernel boundaries.
 *   code    — machine-readable, SCREAMING_CASE (e.g. "NOT_CONFIGURED", "BAD_PARAMS")
 *   message — short, card/agent-safe, NEVER contains the code
 *   detail  — long, says what to do next (stack, response body, a checklist)
 * Modeled on the app's FlowApiError/errorParts house style, but the kernel
 * never imports that feature module: anything with a string `code` is
 * accepted by duck-typing so transports can keep their own error classes.
 */
import { z } from "zod";

export class KernelError extends Error {
  readonly code: string;
  readonly detail?: string;
  constructor(code: string, message: string, detail?: string) {
    super(message);
    this.name = "KernelError";
    this.code = code;
    this.detail = detail;
  }
  /** Plain JSON shape for the wire / the action log (never the stack). */
  toJSON(): KernelErrorLike {
    return this.detail === undefined ? { code: this.code, message: this.message } : { code: this.code, message: this.message, detail: this.detail };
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
    const e = err as { code: string; message?: unknown; detail?: unknown };
    const message = typeof e.message === "string" && e.message.length > 0 ? e.message : e.code;
    const detail = typeof e.detail === "string" ? e.detail : err instanceof Error ? err.stack : undefined;
    return new KernelError(e.code, message, detail);
  }
  if (err instanceof Error) return new KernelError(fallbackCode, err.message, err.stack);
  return new KernelError(fallbackCode, String(err));
}
