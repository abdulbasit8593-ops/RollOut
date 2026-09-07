/**
 * The mounted preview <video> elements, by node (FP3-1). MediaView registers
 * its element as it mounts and forgets it as it unmounts, so a command can
 * find "the frame the user is looking at" for a node — the screenshot takes
 * exactly that frame. The newest registration wins (the fullscreen viewer
 * above the Inspector), and unmounting one surface uncovers the other.
 * Pure bookkeeping: no DOM calls, so it runs headless.
 */
export interface PreviewVideo {
  nodeId: string;
  surface: string;
  el: HTMLVideoElement;
}

const stack: PreviewVideo[] = [];

export function registerPreviewVideo(nodeId: string, surface: string, el: HTMLVideoElement | null): void {
  const i = stack.findIndex((p) => p.nodeId === nodeId && p.surface === surface);
  if (i >= 0) stack.splice(i, 1);
  if (el) stack.push({ nodeId, surface, el });
}

/** the newest mounted preview of a node, or null */
export function previewVideoFor(nodeId: string): PreviewVideo | null {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].nodeId === nodeId) return stack[i];
  return null;
}

/** tests only */
export function resetPreviewVideos(): void {
  stack.length = 0;
}
