/**
 * MediaView's grade overlay (FP1-3): while the effective grade changes pixels
 * this hook leases the ONE renderer, parks its canvas in the box's overlay
 * slot and keeps it painted — every presented video frame (through
 * requestVideoFrameCallback where the platform has it, a paused-aware rAF
 * loop otherwise), once per image load, and again whenever the grade's hash
 * changes (a slider moving — the LUT re-bakes from the live override, the
 * store is untouched). When another surface takes the lease (the fullscreen
 * viewer) this one goes dark and re-claims the moment the renderer is free.
 * Returns what MediaView shows: "on", "off", or "unavailable" (no WebGL2 —
 * the notice).
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { adjustHash, type AdjustParams } from "./schema";
import { fitSize, getGradeRenderer, sourceSize } from "./renderer";

export type OverlayState = "off" | "on" | "unavailable";

type VideoWithFrames = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

let seq = 0;

export function useGradeOverlay(opts: {
  /** the absolutely-positioned slot the canvas is parked in */
  slot: RefObject<HTMLElement | null>;
  /** the media element being graded (a <video> or an <img>) */
  source: RefObject<HTMLVideoElement | HTMLImageElement | null>;
  grade: AdjustParams;
  /** false = nothing to grade (identity / bypassed / no media) */
  active: boolean;
  /** changes when the media element is re-mounted (the URL) so the lease re-attaches */
  sourceKey: string | null;
}): OverlayState {
  const [state, setState] = useState<OverlayState>("off");
  const tokenRef = useRef<string | null>(null);
  if (!tokenRef.current) tokenRef.current = `grade-overlay-${++seq}`;
  const token = tokenRef.current;
  const gradeRef = useRef(opts.grade);
  gradeRef.current = opts.grade;
  const drawRef = useRef<() => void>(() => {});
  const hash = adjustHash(opts.grade);

  // the lease + the frame loop (re-attaches when the element re-mounts)
  useEffect(() => {
    if (!opts.active) {
      setState("off");
      return;
    }
    const r = getGradeRenderer();
    if (!r) {
      setState("unavailable");
      return;
    }
    const el = opts.source.current;
    const slot = opts.slot.current;
    if (!el || !slot) {
      setState("off");
      return;
    }
    let stopped = false;
    const attach = () => {
      r.claim(token);
      if (r.canvas.parentElement !== slot) slot.appendChild(r.canvas);
      r.setGrade(gradeRef.current);
      setState(r.available ? "on" : "unavailable");
    };
    const draw = () => {
      if (stopped || r.owner !== token) return;
      if (el instanceof HTMLVideoElement && el.readyState < 2) return; // nothing decoded yet
      const [sw, sh] = sourceSize(el);
      if (!sw || !sh) return;
      const [w, h] = fitSize(sw, sh);
      r.draw(el, w, h);
    };
    drawRef.current = draw;
    attach();
    const cleanups: (() => void)[] = [];
    if (el instanceof HTMLVideoElement) {
      const v = el as VideoWithFrames;
      if (typeof v.requestVideoFrameCallback === "function") {
        let id = 0;
        const onFrame = () => {
          if (stopped) return;
          draw();
          id = v.requestVideoFrameCallback!(onFrame);
        };
        id = v.requestVideoFrameCallback(onFrame);
        cleanups.push(() => v.cancelVideoFrameCallback?.(id));
      } else {
        let raf = 0;
        const loop = () => {
          if (stopped) return;
          if (!v.paused) draw();
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        cleanups.push(() => cancelAnimationFrame(raf));
      }
      for (const ev of ["seeked", "loadeddata"]) {
        v.addEventListener(ev, draw);
        cleanups.push(() => v.removeEventListener(ev, draw));
      }
    } else if (el.complete && el.naturalWidth) {
      draw();
    } else {
      el.addEventListener("load", draw);
      cleanups.push(() => el.removeEventListener("load", draw));
    }
    draw();
    const unsub = r.subscribe(() => {
      if (stopped) return;
      if (r.owner === token) {
        // a context loss / restore on our lease
        setState(r.available ? "on" : "unavailable");
        if (r.available) {
          r.setGrade(gradeRef.current);
          draw();
        }
      } else if (r.owner === null) {
        attach(); // the other surface let go — take the canvas back
        draw();
      } else {
        setState("off"); // someone else holds it (the fullscreen viewer) — go dark until they release
      }
    });
    return () => {
      stopped = true;
      for (const c of cleanups) c();
      unsub();
      drawRef.current = () => {};
      r.release(token);
      if (r.canvas.parentElement === slot) slot.removeChild(r.canvas);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.active, opts.sourceKey, token]);

  // the grade moved: re-bake (or take the LUT from the LRU) and repaint — no re-attach
  useEffect(() => {
    const r = getGradeRenderer();
    if (!r || r.owner !== token) return;
    r.setGrade(gradeRef.current);
    drawRef.current();
  }, [hash, token]);

  return state;
}
