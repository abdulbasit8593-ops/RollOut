/**
 * The grade renderer's GLSL (FP1-3, spec 3.2). Two fragment passes over one
 * full-screen quad (no vertex buffers — gl_VertexID picks the corner):
 *
 *   LUT pass — the source frame through the 33³ 3D texture `bakeLut` filled
 *   (trilinear filtering; the half-texel offset keeps 0 → cell 0 and 1 → cell
 *   N-1 exact). The whole per-pixel chain lives in that texture, so this pass
 *   IS the export's lut3d filter.
 *
 *   Spatial pass — sharpen (a 1-px unsharp mask), clarity (luma local
 *   contrast against a wide box blur), vignette (a smooth radial ramp;
 *   negative lightens) and particles (hashed grain, re-seeded per frame).
 *   These cannot live in a LUT; the export maps them to the nearest ffmpeg
 *   filters and color-pipeline.md calls them "near-identical".
 *
 * Kept as plain strings so tests can pin them without a GL context.
 * `#version` must be the very first character of each source.
 */

export const VERT = `#version 300 es
precision highp float;
const vec2 P[4] = vec2[4](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
out vec2 v_uv;
void main() {
  vec2 p = P[gl_VertexID];
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const FRAG_LUT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;
uniform sampler3D u_lut;
uniform float u_lutSize;
void main() {
  vec3 rgb = clamp(texture(u_src, v_uv).rgb, 0.0, 1.0);
  // cell centres: 0 -> texel 0, 1 -> texel N-1 (the half-texel offset)
  vec3 lc = rgb * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize;
  o_color = vec4(texture(u_lut, lc).rgb, 1.0);
}
`;

export const FRAG_SPATIAL = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_sharpen;
uniform float u_clarity;
uniform float u_vignette;
uniform float u_particles;
uniform float u_feather;
uniform float u_seed;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + u_seed) * 43758.5453); }
void main() {
  vec3 c = texture(u_src, v_uv).rgb;
  vec3 res = c;
  if (u_sharpen > 0.0) {
    // unsharp mask, one-pixel cross
    vec3 blur = (texture(u_src, v_uv + vec2(u_texel.x, 0.0)).rgb + texture(u_src, v_uv - vec2(u_texel.x, 0.0)).rgb
               + texture(u_src, v_uv + vec2(0.0, u_texel.y)).rgb + texture(u_src, v_uv - vec2(0.0, u_texel.y)).rgb) * 0.25;
    res += (c - blur) * u_sharpen * 1.5;
  }
  if (u_clarity > 0.0) {
    // local contrast on luma against a 5x5 box at a 3-pixel stride
    vec3 wide = vec3(0.0);
    for (int i = -2; i <= 2; i++) {
      for (int j = -2; j <= 2; j++) {
        wide += texture(u_src, v_uv + vec2(float(i), float(j)) * u_texel * 3.0).rgb;
      }
    }
    wide /= 25.0;
    res += (luma(c) - luma(wide)) * u_clarity * 1.2;
  }
  if (u_vignette != 0.0) {
    float r = length(v_uv - 0.5) * 1.4142;
    float v = smoothstep(0.35, 1.05, r) * u_vignette;
    res *= 1.0 - v * 0.8;
  }
  if (u_particles > 0.0) {
    float n = hash(floor(v_uv / u_texel)) - 0.5;
    res += n * u_particles * 0.25;
  }
  // feather: the distance to each edge in pixels, faded over a band of u_feather x a quarter of the short side —
  // straight (un-premultiplied) alpha, the canvas's own convention; the two axis ramps multiply, so a corner rounds
  float alpha = 1.0;
  if (u_feather > 0.0) {
    vec2 px = min(v_uv, 1.0 - v_uv) / u_texel;
    float band = max(1.0, u_feather * 0.25 * min(1.0 / u_texel.x, 1.0 / u_texel.y));
    alpha = smoothstep(0.0, band, px.x) * smoothstep(0.0, band, px.y);
  }
  o_color = vec4(clamp(res, 0.0, 1.0), alpha);
}
`;
