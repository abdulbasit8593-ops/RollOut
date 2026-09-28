/**
 * Does this WebView composite on a GPU? (rebuild step R2)
 *
 * The canvas's moving hint (shell/movingHint.ts) makes the viewport one
 * compositor layer while it moves. On a GPU that is the cheap path; on a
 * software-composited WebView (a GPU-blocklisted WebView2, a remote desktop
 * without a GPU) blending a layer that size every frame costs more than
 * re-rastering the pane (measured with --disable-gpu at DPR 2: pans 57 -> 24
 * fps with the hint), so there the hint stays off.
 *
 * The signal is WebGPU's adapter request — it creates no device and no
 * context (the app keeps ONE WebGL renderer, I17):
 * - no `navigator.gpu` at all (an engine without WebGPU): assume a GPU, the
 *   norm for every WebView the app ships in;
 * - an adapter that is not a fallback adapter: a GPU;
 * - `null`, a fallback (software) adapter or a thrown request: software.
 * Until the answer arrives (a few ms after the canvas first mounts) the hint
 * stays off.
 */
import { log } from "../plugins/terminal/store";

export type CompositingPath = "pending" | "gpu" | "software" | "no-webgpu";

interface AdapterLike {
  isFallbackAdapter?: boolean;
  info?: { isFallbackAdapter?: boolean; vendor?: string; architecture?: string };
}
export interface GpuLike {
  requestAdapter(): Promise<AdapterLike | null>;
}

/** The compositing path from WebGPU's adapter answer (pure over `gpu`). */
export async function probeCompositing(gpu: GpuLike | undefined): Promise<Exclude<CompositingPath, "pending">> {
  if (!gpu || typeof gpu.requestAdapter !== "function") return "no-webgpu";
  try {
    const a = await gpu.requestAdapter();
    if (!a) return "software";
    return (a.isFallbackAdapter ?? a.info?.isFallbackAdapter) === true ? "software" : "gpu";
  } catch {
    return "software";
  }
}

/** a GPU composites this WebView (or nothing says otherwise): the moving hint may run */
export function hintAllowed(path: CompositingPath): boolean {
  return path === "gpu" || path === "no-webgpu";
}

let path: CompositingPath = "pending";
let armed = false;

/** the answer so far ("pending" until the probe resolves) */
export function compositingPath(): CompositingPath {
  return path;
}

/** Ask once per page (the canvas's first mount); the answer is narrated in the Terminal. */
export function armCompositingProbe(): void {
  if (armed) return;
  armed = true;
  const gpu = typeof navigator !== "undefined" ? (navigator as { gpu?: GpuLike }).gpu : undefined;
  void probeCompositing(gpu).then((p) => {
    path = p;
    log("canvas", p === "software" ? "compositing: software (no GPU adapter) — the canvas re-rasters while it moves" : `compositing: ${p === "gpu" ? "GPU" : "assumed GPU (no WebGPU)"} — the viewport is one layer while it moves`);
  });
}
