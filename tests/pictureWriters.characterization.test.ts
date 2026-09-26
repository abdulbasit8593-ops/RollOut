/**
 * The picture writers (the media standard S3, rebuild step M3): a picture a
 * card shows is written by ONE writer, `storePicture` (src/media/pictures.ts),
 * so its thumbnail is made, primed and indexed with it. This test reads the
 * source tree:
 *
 * - `primePosterUrl(` appears only in pictures.ts plus a whitelist — every
 *   row gives its reason (the definition; clip bytes, which are not a
 *   picture; the writers that move in a named later step);
 * - no `primePosterUrl(` / `setPoster(` of a POSTER key outside pictures.ts,
 *   except the PENDING rows (they name the step that moves them);
 * - the moved writers call `storePicture(`;
 * - `urlCache.prime(` is reached only through `primePosterUrl`.
 *
 * A whitelist row whose file no longer needs it fails the test: delete the
 * row in the commit that moves the writer.
 */
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** the code without its comments (block comments, and line comments that start a line or follow whitespace) */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}
const files = Object.entries(SOURCES).map(([p, text]) => ({ path: p.replace(/^\//, ""), text }));
const withText = (needle: RegExp) => files.filter((f) => needle.test(f.text)).map((f) => f.path);

const WRITER = "src/media/pictures.ts";

/** may call primePosterUrl( — and why */
const PRIME_WHITELIST: Record<string, string> = {
  "src/media/posterUrls.ts": "the definition (the thin shim over urlCache.prime)",
  "src/plugins/gen-kit/genFeature.ts": "a generated clip's bytes (not a picture); its image bytes and proven poster move to storePicture in status S6",
  "src/plugins/google-flow-nodes/media.ts": "a downloaded CLIP's bytes (an image download goes through storePicture)",
  "src/plugins/library/libraryStore.ts": "the Library's copy of a session clip (mediaBlob — clip bytes)",
  "src/plugins/library/librarify.ts": "a clip's bytes read back to warm its URL (an image's bytes go through storePicture)",
  "src/state/controller.ts": "PENDING: the ingest poster moves to storePicture in status S5 (the back-fill makes its thumbnail until then)",
  "src/media/repairPoster.ts": "PENDING: the poster repair becomes the posterRepair job (storePicture replace) in media S7 / M7",
};

/** still write a POSTER key themselves (setPoster / primePosterUrl) — each names the step that moves it */
const PENDING_POSTER_WRITERS: Record<string, string> = {
  "src/state/controller.ts": "status S5 (ingest settles through the one writer)",
  "src/plugins/gen-kit/genFeature.ts": "status S6 (generation settles through the one writer)",
  "src/media/repairPoster.ts": "media S7 / M7 (the posterRepair job)",
};

/** a call whose first argument names a poster key, e.g. `primePosterUrl(posterKey, …)` / `setPoster(d.posterKey, …)` */
const POSTER_PRIME = /primePosterUrl\(\s*[\w.]*poster\w*\s*,/i;
const POSTER_SET = /\.setPoster\(\s*[\w.]*poster\w*\s*,/i;

describe("the picture writers", () => {
  it("primePosterUrl( appears only in pictures.ts and the reasoned whitelist", () => {
    const users = withText(/primePosterUrl\(/).filter((p) => p !== WRITER);
    expect(users.filter((p) => !(p in PRIME_WHITELIST))).toEqual([]);
    for (const reason of Object.values(PRIME_WHITELIST)) expect(reason.length).toBeGreaterThan(20);
  });

  it("every whitelist row is still needed (a moved writer deletes its row)", () => {
    const users = new Set(withText(/primePosterUrl\(/));
    expect(Object.keys(PRIME_WHITELIST).filter((p) => !users.has(p))).toEqual([]);
    const posterWriters = new Set(files.filter((f) => POSTER_PRIME.test(f.text) || POSTER_SET.test(f.text)).map((f) => f.path));
    expect(Object.keys(PENDING_POSTER_WRITERS).filter((p) => !posterWriters.has(p))).toEqual([]);
  });

  it("no poster key is primed or written outside pictures.ts, except the PENDING writers", () => {
    const offenders = files.filter((f) => f.path !== WRITER && !(f.path in PENDING_POSTER_WRITERS) && (POSTER_PRIME.test(f.text) || POSTER_SET.test(f.text))).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("the moved writers store through storePicture(", () => {
    const moved = ["src/media/screenshot.ts", "src/plugins/google-flow-nodes/media.ts", "src/plugins/library/librarify.ts", "src/plugins/library/libraryStore.ts", "src/plugins/prompts/store.ts"];
    const callers = new Set(withText(/storePicture\(/));
    expect(moved.filter((p) => !callers.has(p))).toEqual([]);
  });

  it("the screenshot and the prompt examples no longer prime by hand", () => {
    const get = (p: string) => files.find((f) => f.path === p)!.text;
    for (const p of ["src/media/screenshot.ts", "src/plugins/prompts/store.ts"]) expect(get(p)).not.toMatch(/primePosterUrl|setPoster\(/);
  });

  it("urlCache.prime( is reached only through primePosterUrl", () => {
    expect(withText(/urlCache\.prime\(/)).toEqual(["src/media/posterUrls.ts"]);
  });

  it("thumb: keys are spelled only by thumbKeyOf (the one key rule) and written only by pictures.ts", () => {
    const spelled = files.filter((f) => f.path !== "src/kernel/media/pictureKeys.ts" && /["'`]thumb:/.test(code(f.text))).map((f) => f.path);
    expect(spelled).toEqual([]);
    const thumbWriters = files.filter((f) => f.path !== WRITER && /setPoster\(\s*(thumbKeyOf|tk\b|thumbKey)/.test(f.text)).map((f) => f.path);
    expect(thumbWriters).toEqual([]);
  });
});
