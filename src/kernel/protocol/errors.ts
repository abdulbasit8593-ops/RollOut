/**
 * The one error shape that crosses kernel boundaries.
 *   code    — machine-readable, SCREAMING_CASE (e.g. "CONFIG_MISSING", "BAD_PARAMS")
 *   message — short, card/agent-safe, NEVER contains the code
 *   detail  — long, says what to do next (stack, response body, a checklist)
 * Modeled on the app's FlowApiError/errorParts house style, but the kernel
 * never imports that feature module: anything with a string `code` is
 * accepted by duck-typing so transports can keep their own error classes.
 */
export class KernelError extends Error {
  readonly code: string;
  readonly detail?: string;
  constructor(code: string, message: string, detail?: string) {
    super(message);
    this.name = "KernelError";
    this.code = code;
    this.detail = detail;
  }
  /** Plain JSON shape for the wire / the action log. */
  toJSON(): { code: string; message: string; detail?: string } {
    return { code: this.code, message: this.message, detail: this.detail };
  }
}

export interface KernelErrorLike {
  code: string;
  message: string;
  detail?: string;
}

export function isKernelErrorLike(x: unknown): x is KernelErrorLike {
  return (
    typeof x === "object" &&
    x !== null &&
    typeof (x as { code?: unknown }).code === "string" &&
    typeof (x as { message?: unknown }).message === "string"
  );
}

/** Normalize any thrown value. Duck-typed: `{ code: string }` wins, then Error, then String(). */
export function toKernelError(err: unknown, fallbackCode = "INTERNAL"): KernelError {
  if (err instanceof KernelError) return err;
  if (isKernelErrorLike(err)) {
    const detail = typeof err.detail === "string" ? err.detail : err instanceof Error ? err.stack : undefined;
    return new KernelError(err.code, err.message, detail);
  }
  if (err instanceof Error) return new KernelError(fallbackCode, err.message, err.stack);
  return new KernelError(fallbackCode, String(err));
}
