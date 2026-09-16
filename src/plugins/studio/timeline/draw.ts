/**
 * Drawing one active clip into a 2D context (FP2-4; split out of Preview.tsx
 * on 2026-09-16 so the EXPORT renders exactly what the preview shows —
 * "preview = export by construction"): opacity × the incoming transition,
 * translate / rotate / scale / flip about the frame's centre, the crop as the
 * source rect, the picture fitted INSIDE the frame (never a crop, black bars
 * where the ratios differ), text clips as text.
 */
import { cssToken } from "../../../theme/cssToken";
import { adjustOf, isDefaultAdjust } from "../../../media/grade/schema";
import { fitSize, sourceSize, type GradeRenderer } from "../../../media/grade/renderer";
import type { ActiveClip } from "./model";

export interface DrawSource {
  el: HTMLVideoElement | HTMLImageElement;
  ready: boolean;
}

/** the clip fitted INSIDE the frame (2026-09-13: the whole picture, black bars where the ratios differ — never a crop) */
export function containRect(sw: number, sh: number, W: number, H: number): [number, number, number, number] {
  const s = Math.min(W / sw, H / sh);
  const dw = sw * s;
  const dh = sh * s;
  return [(W - dw) / 2, (H - dh) / 2, dw, dh];
}

/**
 * the element to draw: the clip's picture, or — when the clip carries a grade and the app's renderer is leased to the caller —
 * that picture through the grade's LUT (the renderer's canvas). A tainted source or a lost context falls back to the raw picture.
 */
function gradedSource(el: HTMLVideoElement | HTMLImageElement, a: ActiveClip, grader: GradeRenderer | null): { src: CanvasImageSource; sw: number; sh: number } {
  const [sw, sh] = sourceSize(el);
  const adjust = a.clip.adjust;
  if (!grader || !adjust || !adjust.enabled || isDefaultAdjust(adjustOf(adjust)) || !grader.available || !sw || !sh) return { src: el, sw, sh };
  const [w, h] = fitSize(sw, sh);
  grader.setGrade(adjustOf(adjust));
  if (!grader.draw(el, w, h)) return { src: el, sw, sh };
  return { src: grader.canvas, sw: w, sh: h };
}

export function drawActive(ctx: CanvasRenderingContext2D, a: ActiveClip, slot: DrawSource | null, W: number, H: number, grader: GradeRenderer | null = null): void {
  const { clip, props } = a;
  const alpha = Math.max(0, Math.min(1, props.opacity)) * a.transitionIn;
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(W / 2 + props.x * W, H / 2 + props.y * H);
  ctx.rotate((props.rotation * Math.PI) / 180);
  ctx.scale(props.scale * (clip.transform.flipH ? -1 : 1), props.scale * (clip.transform.flipV ? -1 : 1));
  ctx.translate(-W / 2, -H / 2);
  if (clip.kind === "text" && clip.text) {
    const t = clip.text;
    ctx.font = `${t.bold ? "700" : "400"} ${t.size}px ${cssToken("--font-head") || "sans-serif"}`;
    ctx.textAlign = t.align;
    ctx.textBaseline = "middle";
    const x = t.align === "left" ? t.x * W - W * 0.4 : t.align === "right" ? t.x * W + W * 0.4 : t.x * W;
    const lines = t.content.split("\n");
    const lh = t.size * 1.2;
    const y0 = t.y * H - ((lines.length - 1) * lh) / 2;
    if (t.background) {
      ctx.fillStyle = t.background;
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const bx = t.align === "left" ? x - 16 : t.align === "right" ? x - widest - 16 : x - widest / 2 - 16;
      ctx.fillRect(bx, y0 - lh / 2 - 8, widest + 32, lines.length * lh + 16);
    }
    ctx.fillStyle = t.color;
    lines.forEach((line, i) => ctx.fillText(line, x, y0 + i * lh));
  } else if (slot && slot.ready) {
    const { src: el, sw, sh } = gradedSource(slot.el, a, grader);
    if (sw && sh) {
      const c = clip.crop;
      const sx = c ? c.left * sw : 0;
      const sy = c ? c.top * sh : 0;
      const sww = c ? Math.max(1, sw * (1 - c.left - c.right)) : sw;
      const shh = c ? Math.max(1, sh * (1 - c.top - c.bottom)) : sh;
      const [dx, dy, dw, dh] = containRect(sww, shh, W, H);
      try {
        ctx.drawImage(el, sx, sy, sww, shh, dx, dy, dw, dh);
      } catch {
        /* a frame not yet decodable — skip this paint */
      }
    }
  }
  ctx.restore();
}
