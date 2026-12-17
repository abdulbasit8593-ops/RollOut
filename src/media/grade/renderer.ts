/**
 * The ONE grade renderer (FP1-3, I17): one <canvas>, one WebGL2 context,
 * app-wide — `getGradeRenderer()` creates it lazily and every surface that
 * shows a graded preview LEASES it (`claim` / `release`; the newest claim
 * wins, the previous owner is told and re-claims when it is free again). The
 * canvas is moved into whichever MediaView holds the lease and overlays the
 * media element with `object-fit: contain`, so its letterboxing matches.
 *
 * A frame is: upload the media element as a texture → the LUT pass (the
 * grade's 33³ LUT as a 3D texture, from the LRU) → optionally the spatial
 * pass through an intermediate framebuffer. Thumbnails render into an
 * OFFSCREEN framebuffer and read back (`renderToImageData`) — the visible
 * canvas never flashes. Context loss is handled (the default is refused, the
 * programs and textures are rebuilt on restore, the last grade re-uploaded).
 * No WebGL2 → `available` is false and the previews say so; nothing throws.
 * The DOM-free helpers (`fitSize`, `sourceSize`) are unit-tested; the GL
 * path is a skipped-when-headless smoke test.
 */
import { LUT_SIZE } from "./bake";
import { getLut } from "./lutCache";
import { hasSpatial, type AdjustParams } from "./schema";
import { FRAG_LUT, FRAG_SPATIAL, VERT } from "./shaders";
import { perf } from "../../debug/perf";
import { noteContextCreated, noteContextLost, noteFrame } from "./gradeStats";

/** the drawing buffer's longest edge — a 4K clip previews at 1080p-class cost; the box is far smaller anyway */
export const MAX_EDGE = 1920;

export type GradeSource = HTMLVideoElement | HTMLImageElement | ImageBitmap | HTMLCanvasElement;

/** scale (w, h) down so the longest edge is ≤ maxEdge; never up */
export function fitSize(w: number, h: number, maxEdge = MAX_EDGE): [number, number] {
  const edge = Math.max(w, h);
  if (!(edge > 0)) return [0, 0];
  const k = Math.min(1, maxEdge / edge);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/**
 * The `crossOrigin` a media element needs so WebGL may READ it: nothing for
 * same-origin / blob: / data: URLs, "anonymous" for a foreign origin (the
 * Tauri asset protocol answers with Access-Control-Allow-Origin for the
 * window origin, so disk files load untainted; a foreign URL without CORS
 * simply fails to load instead of loading tainted).
 */
export function crossOriginFor(url: string | null | undefined): "anonymous" | undefined {
  if (!url || url.startsWith("blob:") || url.startsWith("data:") || typeof location === "undefined") return undefined;
  try {
    return new URL(url, location.href).origin === location.origin ? undefined : "anonymous";
  } catch {
    return undefined;
  }
}

/** the source's intrinsic size (0 × 0 until a video has metadata / an image has loaded) */
export function sourceSize(src: GradeSource): [number, number] {
  if (typeof HTMLVideoElement !== "undefined" && src instanceof HTMLVideoElement) return [src.videoWidth, src.videoHeight];
  if (typeof HTMLImageElement !== "undefined" && src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight];
  return [(src as { width: number }).width, (src as { height: number }).height];
}

// alpha: the feather fades the frame's edges to TRANSPARENT (2026-10-11) — the compositor and the overlay take the canvas as
// straight RGBA (premultipliedAlpha stays false: the shader writes un-premultiplied colour and alpha)
const ATTRS: WebGLContextAttributes = { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" };

interface Pass {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export class GradeRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private lutPass: Pass | null = null;
  private spatialPass: Pass | null = null;
  private srcTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private mid: Target | null = null;
  private readback: Target | null = null;
  private grade: AdjustParams | null = null;
  private lutHash: string | null = null;
  private lost = false;
  private broken = false;
  private created = false;
  private frame = 0;
  private _owner: string | null = null;
  private readonly subs = new Set<() => void>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.className = "grade-canvas";
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault(); // "yes, please restore"
      this.lost = true;
      noteContextLost();
      this.notify();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      this.init();
      this.notify();
    });
    this.init();
  }

  /** a context exists, was not lost, and the programs compiled */
  get available(): boolean {
    return this.gl !== null && !this.broken && !this.lost;
  }

  get owner(): string | null {
    return this._owner;
  }

  /** the newest claim wins; the previous owner learns through subscribe() */
  claim(token: string): void {
    if (this._owner === token) return;
    this._owner = token;
    this.notify();
  }

  release(token: string): void {
    if (this._owner !== token) return;
    this._owner = null;
    this.notify();
  }

  subscribe(cb: () => void): () => void {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  }

  private notify(): void {
    for (const cb of [...this.subs]) cb();
  }

  private init(): void {
    const gl = this.gl ?? this.canvas.getContext("webgl2", ATTRS);
    if (!gl) {
      this.broken = true;
      return;
    }
    this.gl = gl;
    if (!this.created) {
      this.created = true;
      noteContextCreated();
    }
    try {
      this.lutPass = this.compile(gl, VERT, FRAG_LUT, ["u_src", "u_lut", "u_lutSize"]);
      this.spatialPass = this.compile(gl, VERT, FRAG_SPATIAL, ["u_src", "u_texel", "u_sharpen", "u_clarity", "u_vignette", "u_particles", "u_feather", "u_seed"]);
    } catch (e) {
      console.warn("[grade] shader compile failed — colour previews stay off", e);
      this.broken = true;
      return;
    }
    this.srcTex = this.texture2d(gl);
    this.lutTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    this.mid = null;
    this.readback = null;
    this.lutHash = null;
    this.broken = false;
    if (this.grade) this.uploadLut(this.grade);
  }

  private compile(gl: WebGL2RenderingContext, vs: string, fs: string, uniforms: string[]): Pass {
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) throw new Error("createShader failed");
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader error");
      return s;
    };
    const prog = gl.createProgram();
    if (!prog) throw new Error("createProgram failed");
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(prog) ?? "link error");
    const u: Pass["u"] = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
    return { prog, u };
  }

  private texture2d(gl: WebGL2RenderingContext): WebGLTexture {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(gl: WebGL2RenderingContext, cur: Target | null, w: number, h: number): Target {
    if (cur && cur.w === w && cur.h === h) return cur;
    if (cur) {
      gl.deleteFramebuffer(cur.fbo);
      gl.deleteTexture(cur.tex);
    }
    gl.activeTexture(gl.TEXTURE0); // never create the render target's texture on the LUT's unit (review R5)
    const tex = this.texture2d(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, w, h };
  }

  /** the grade to apply from now on; bakes (or takes from the LRU) and uploads the LUT when it changed */
  setGrade(a: AdjustParams): void {
    this.grade = a;
    if (this.available) this.uploadLut(a);
  }

  private uploadLut(a: AdjustParams): void {
    const gl = this.gl!;
    const { hash, data } = getLut(a);
    if (hash === this.lutHash) return;
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, LUT_SIZE, LUT_SIZE, LUT_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this.lutHash = hash;
  }

  private upload(src: GradeSource): void {
    const gl = this.gl!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1); // row 0 = the image's bottom row, so the quad draws it upright
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  /** the two passes into `target` (null = the canvas) — the LUT texture follows `a` (a no-op when its hash is already up) */
  private run(a: AdjustParams, w: number, h: number, target: WebGLFramebuffer | null): void {
    const gl = this.gl!;
    this.uploadLut(a);
    const spatial = hasSpatial(a);
    if (spatial) this.mid = this.target(gl, this.mid, w, h);
    // LUT pass: source (unit 0) × lut (unit 1)
    gl.bindFramebuffer(gl.FRAMEBUFFER, spatial ? this.mid!.fbo : target);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.lutPass!.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.lutPass!.u.u_src, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.uniform1i(this.lutPass!.u.u_lut, 1);
    gl.uniform1f(this.lutPass!.u.u_lutSize, LUT_SIZE);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (!spatial) return;
    // spatial pass: the LUT result (unit 0) → target
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.spatialPass!.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mid!.tex);
    const u = this.spatialPass!.u;
    gl.uniform1i(u.u_src, 0);
    gl.uniform2f(u.u_texel, 1 / w, 1 / h);
    gl.uniform1f(u.u_sharpen, a.effects.sharpen / 100);
    gl.uniform1f(u.u_clarity, a.effects.clarity / 100);
    gl.uniform1f(u.u_vignette, a.effects.vignette / 100);
    gl.uniform1f(u.u_particles, a.effects.particles / 100);
    gl.uniform1f(u.u_feather, a.effects.feather / 100);
    gl.uniform1f(u.u_seed, target === null ? (this.frame % 1000) * 0.37 : 0); // grain moves on screen, is fixed in thumbnails
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private lastDrawn: GradeSource | null = null;
  private lastDrawnAt = -1;

  /** one frame onto the canvas at w × h (the source's fitted size); false when nothing could be drawn */
  draw(src: GradeSource, w: number, h: number): boolean {
    if (!this.available || !this.grade || w <= 0 || h <= 0) return false;
    const t0 = performance.now();
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.frame += 1;
    try {
      this.upload(src);
    } catch {
      return false; // SecurityError: a cross-origin element without CORS cannot be read by WebGL
    }
    this.run(this.grade, w, h, null);
    // a NEW source frame (another element, or another media time) is one graded frame; a redraw of the same frame is not
    const at = typeof HTMLVideoElement !== "undefined" && src instanceof HTMLVideoElement ? src.currentTime : 0;
    if (src !== this.lastDrawn || at !== this.lastDrawnAt) perf.count("gradeDraws");
    this.lastDrawn = src;
    this.lastDrawnAt = at;
    noteFrame(performance.now() - t0);
    return true;
  }

  /**
   * The graded frame as pixels, rendered OFFSCREEN (the visible canvas is
   * untouched, and the lease-holder's grade stays current — the next draw
   * re-uploads its LUT from the LRU) — the thumbnail path. Null when the
   * source is cross-origin tainted (a foreign scheme without CORS).
   */
  renderToImageData(src: GradeSource, a: AdjustParams, w: number, h: number): ImageData | null {
    if (!this.available || w <= 0 || h <= 0) return null;
    const gl = this.gl!;
    this.readback = this.target(gl, this.readback, w, h);
    try {
      this.upload(src);
    } catch {
      return null; // SecurityError: a tainted source
    }
    this.run(a, w, h, this.readback.fbo);
    const px = new Uint8ClampedArray(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.readback.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // readPixels hands rows bottom-up; ImageData wants top-down
    const row = w * 4;
    const flipped = new Uint8ClampedArray(px.length);
    for (let y = 0; y < h; y++) flipped.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    return new ImageData(flipped, w, h);
  }
}

let instance: GradeRenderer | null | undefined;

/** the app-wide renderer, or null where WebGL2 is missing (headless tests, a crippled GPU) — decided once */
export function getGradeRenderer(): GradeRenderer | null {
  if (instance !== undefined) return instance;
  if (typeof document === "undefined") return (instance = null);
  const r = new GradeRenderer(document.createElement("canvas"));
  instance = r.available ? r : null;
  return instance;
}

/** tests only */
export function _resetGradeRendererForTests(): void {
  instance = undefined;
}
