/**
 * The card media characterization (the card media standard R2 on the node
 * shell — rebuild step F2a, for the media card `asset`; F2b, the generated
 * results `genImage` / `genVideo`; F4 / F5 add their families here).
 *
 * What a media card shows is decided by `cardMediaOf` (data + manifest) and
 * drawn ONLY by CardMedia, a layer of the node shell:
 * - a video: its picture (the thumbnail / poster tier, one persistent <img>
 *   swapped only after decode()), the clip on hover intent over it, revealed
 *   on its first decoded frame (the picture underneath never unmounts);
 * - an image: its picture (a probed image's poster, else its own stored
 *   bytes) — never the original file from disk, never a hover video;
 * - a sound file: its persisted waveform (no picture, never a decode at mount);
 * - the grade (an effective data.adjust asks for the graded tier, in memory);
 * - a picture that fails: the average colour stays, a video with clip bytes
 *   declares a poster repair.
 * The rest of the card is the shell's: the overlay title + duration chip, the
 * tags, the badges (a liked still card keeps its heart), the status pill (a
 * probe in flight, a file that could not be read), the ports.
 *
 * A generated result (F2b) is the same card with a run behind it: its picture
 * (an image's own bytes, a video's poster with the clip on hover), the grade,
 * the "generated" tag once it has bytes, the model chip while it has none, and
 * the status PLATE over the picture — queued / generating / failed (with the
 * reason) / cancelled / interrupted — a static glyph and words, never a spinner
 * or a shine; Cancel (run.cancel) on a live card's plate; like / pick /
 * fullscreen only on a live card with media.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNode } from "../src/canvas/createNode";
import { NodeShell } from "../src/canvas/shell/NodeShell";
import { assetTooltip } from "../src/canvas/nodes/AssetNode";
import { CARD_FALLBACK_COLOR, cardMediaFrom, cardMediaOf } from "../src/media/card/cardMediaOf";
import { CardMedia } from "../src/media/card/CardMedia";
import { clipPictureKey } from "../src/plugins/studio/timeline/model";
import { defaultAdjust, mergeAdjust } from "../src/media/grade/schema";
import { canvasStore } from "../src/state/canvasStore";
import { attachCancel, createRun, runRegistry } from "../src/kernel/runs/runRegistry";
import { resultTooltip } from "../src/canvas/nodes/ResultLive";
import { modelById, videoModelById } from "../src/plugins/gen-kit/catalog";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const SRC = import.meta.glob(["/src/media/card/*.{ts,tsx}", "/src/canvas/nodes/AssetNode.tsx", "/src/canvas/nodes/ResultLive.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const doc = (nodes: Node[]): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-cm", name: "CM", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const props = (n: Node, over: Partial<NodeProps> = {}): NodeProps =>
  ({ id: n.id, type: n.type, data: n.data, selected: false, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over }) as NodeProps;
const render = (id: string, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, props(byId(id), over) as never)));

const asset = (id: string, data: Record<string, unknown>) => createNode("asset", { x: 0, y: 0 }, { name: `${id}.file`, ...data }, { id });
const VIDEO = { kind: "video", path: "C:/v.mp4", posterKey: "poster:h:v", width: 1920, height: 1080, durationSec: 65, avgColor: "rgb(10, 20, 30)" };
const graded = mergeAdjust(defaultAdjust(), { color: { temp: 12 } });

beforeEach(() => {
  runRegistry.reset();
  st().loadDoc(
    doc([
      asset("vid", VIDEO),
      asset("img", { kind: "image", path: "C:/i.png", posterKey: "poster:h:i", width: 900, height: 1200, origin: "uploaded", dup: true }),
      asset("disk", { kind: "image", path: "C:/raw.png", width: 900, height: 1200 }),
      asset("snd", { kind: "audio", path: "C:/s.wav", durationSec: 30, ephemeral: true }),
      asset("liked", { ...VIDEO, liked: true }),
      asset("bad", { kind: "video", path: "C:/bad.mp4", unreadable: true, lastRun: { status: "failed", at: 1, error: "This file could not be read." } }),
      asset("reading", { kind: "video", needsProbe: true, path: "C:/r.mp4" }),
    ]),
  );
});
afterEach(() => runRegistry.reset());

describe("the media card through the shell (still tier)", () => {
  it("a video: the card media layer (data-kind video) with ONE <img> over the average colour, never lazy, no <video> while still; the overlay title + duration; the ports", () => {
    const html = render("vid");
    expect(html).toMatch(/class="card-media" data-kind="video"/);
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(html).not.toContain('loading="lazy"');
    expect(html).toContain("background:rgb(10, 20, 30)");
    expect(html).not.toContain("<video");
    expect(html).toMatch(/class="ns-head ns-head-overlay"[^>]*>.*vid\.file.*1:05/);
    expect(html).not.toMatch(/data-handleid="note"/); // nothing attaches to a card
    expect(html).toMatch(/data-handleid="out"[^>]*class="[^"]*\bport-out\b/);
    expect(html).not.toMatch(/asset-card|audio-tile|media-out-handle|spin/); // the legacy card's markup is gone
    expect(html).not.toContain("ns-content"); // a still media card has no body: it is its picture
  });

  it("an image: its picture, no duration chip; the uploaded and dup tags", () => {
    const html = render("img");
    expect(html).toMatch(/class="card-media" data-kind="image"/);
    expect(html).not.toMatch(/ns-chip/);
    expect(html).toMatch(/<span class="ns-tag" data-tone="default"[^>]*>uploaded<\/span>/);
    expect(html).toMatch(/<span class="ns-tag" data-tone="note"[^>]*>dup<\/span>/);
  });

  it("a sound file: the waveform canvas (no picture, no <img>), the session tag, the duration", () => {
    const html = render("snd");
    expect(html).toMatch(/class="card-media" data-kind="audio"/);
    expect(html).toContain('class="card-wave-canvas"');
    expect(html).not.toContain("<img");
    expect(html).toMatch(/>session<\/span>/);
    expect(html).toContain("0:30");
  });

  it("a liked still card keeps its heart (a static mark); a live one gets the like BUTTON and the tooltip body", () => {
    expect(render("liked")).toMatch(/class="ns-badges" data-liked=""/);
    const live = render("liked", { selected: true });
    expect(live).toMatch(/<button class="ns-badge ns-badge-btn nodrag is-on" title="Unlike"/);
    expect(live).toMatch(/class="asset-live" title="liked\.file — 1920×1080"/);
    expect(live).toContain("is-live");
  });

  it("the status pill shows problems only: a file that could not be read says Failed (the reason in the tooltip); a probe in flight shows its run; a ready card shows none", () => {
    expect(render("bad")).toMatch(/class="status-pill status-pill-card" data-tone="danger" title="[^"]*This file could not be read\.[^"]*"/);
    expect(render("reading")).not.toContain("status-pill");
    createRun({ kind: "ingest.probe", label: "probe r.mp4", nodeId: "reading", canvasId: "c-cm" });
    expect(render("reading")).toMatch(/class="status-pill status-pill-card"[^>]*>.*Queued/);
    expect(render("vid")).not.toContain("status-pill");
  });

  it("a card still being read has no picture yet: the colour, no hover", () => {
    expect(cardMediaOf(byId("reading"))).toMatchObject({ ready: false, pictureKey: null, clip: null, hover: "none" });
  });
});

describe("what the media card shows (cardMediaOf on the declared manifest)", () => {
  it("a video: its poster, the clip on hover; stacked = no hover", () => {
    expect(cardMediaOf(byId("vid"))).toMatchObject({ kind: "video", picture: "poster", pictureKey: "poster:h:v", clip: { src: "file", path: "C:/v.mp4" }, hover: "video" });
    expect(cardMediaOf({ ...byId("vid"), data: { ...byId("vid").data, stacked: true } }).hover).toBe("none");
  });

  it("an image: its probed poster, or its stored bytes — a disk image with neither shows its colour, NEVER the original file", () => {
    expect(cardMediaOf(byId("img"))).toMatchObject({ kind: "image", pictureKey: "poster:h:i", clip: null, hover: "none" });
    expect(cardMediaOf(byId("disk"))).toMatchObject({ kind: "image", pictureKey: null, clip: null });
    expect(render("disk")).not.toContain("C:/raw.png");
  });

  it("a sound file: no picture, the waveform", () => {
    expect(cardMediaOf(byId("snd"))).toMatchObject({ kind: "audio", picture: "none", pictureKey: null, wave: true, sound: { src: "ephemeral", url: "C:/s.wav" } });
  });

  it("the grade: an effective data.adjust is carried (the graded tier, in memory — I16); a neutral one is not", () => {
    expect(cardMediaOf({ id: "g", type: "asset", data: { ...VIDEO, adjust: graded } }).adjust).toEqual(graded);
    expect(cardMediaOf({ id: "g", type: "asset", data: { ...VIDEO, adjust: defaultAdjust() } }).adjust).toBeNull();
  });

  it("a video whose clip bytes are stored can repair a failed poster; a disk video cannot (its colour stays)", () => {
    expect(cardMediaOf({ id: "r", type: "asset", data: { kind: "video", blobKey: "genvid:1", posterKey: "poster:genvid:1" } }).repair).toEqual({ blobKey: "genvid:1", posterKey: "poster:genvid:1" });
    expect(cardMediaOf(byId("vid")).repair).toBeNull();
  });

  it("the tooltip names the file, and its pixel size once known", () => {
    expect(assetTooltip({ name: "a.mp4", width: 1280, height: 720 })).toBe("a.mp4 — 1280×720");
    expect(assetTooltip({ name: "a.mp4" })).toBe("a.mp4");
  });
});

describe("the card media layer in the source (the pins F2b / F4 / F5 keep)", () => {
  it("CardPicture decodes before it swaps and never lazy-loads; CardMedia reveals the hover video on its first frame over a kept poster and holds the canvas.hover slot", () => {
    const pic = code(SRC["/src/media/card/CardPicture.tsx"]);
    expect(pic).toContain(".decode(");
    expect(pic).not.toMatch(/loading=/);
    const media = code(SRC["/src/media/card/CardMedia.tsx"]);
    expect(media).toContain("requestVideoFrameCallback");
    expect(media).toContain("poster={");
    expect(media).toContain("useVideoSlot(p.surface");
    expect(media).toMatch(/surface \?\? "canvas\.hover"/);
    expect(media).toContain("useMediaUrl(live ? s.clip : null)"); // the clip URL only while the card is hovered
  });

  it("the media card's own file draws no media: no <img>, <video>, poster or URL hook, no handle, no hover handlers", () => {
    const body = code(SRC["/src/canvas/nodes/AssetNode.tsx"]);
    expect(body).not.toMatch(/<img\b|<video\b|usePosterUrl|useGradedPoster|useMediaUrl|useVideoSlot|<Handle\b|onMouseEnter|setHover|PosterImg/);
  });

  it("the result card's own file draws no media, no status and no button: only its tooltip", () => {
    const body = code(SRC["/src/canvas/nodes/ResultLive.tsx"]);
    expect(body).not.toMatch(/<img\b|<video\b|usePosterUrl|useGradedPoster|useMediaUrl|useVideoSlot|<Handle\b|onMouseEnter|setHover|PosterImg|<button\b|run\(|status/);
  });

  it("the legacy result-card rules are gone with the cards (F2b): no caption, badge, cancel or generating state, no shine sweep", () => {
    const css = readFileSync("src/styles.css", "utf8"); // vite empties a CSS ?raw import under vitest: read the file
    for (const cls of ["small-name", "name", "dur", "flag"]) expect(css.includes(`.asset-card .${cls} {`), cls).toBe(false);
    expect(css).not.toMatch(/\.genimg|shine-sweep|\.gen-cancel-btn|\.like-btn|\.select-btn|\.fs-btn|\.card-badges|(^|\s)\.stack-count/);
  });
});

/* ------------------------------------------------------------------ the generated results (F2b) */

const result = (id: string, type: "genImage" | "genVideo", data: Record<string, unknown>) => createNode(type, { x: 0, y: 0 }, { genId: "g", batchId: "b", prompt: `the prompt of ${id}`, name: `${id} take`, picked: false, ...data }, { id });
const IMG = { aspect: "16:9", blobKey: "genimg:ri", width: 768, height: 432, avgColor: "rgb(40, 50, 60)" };
const VID = { aspect: "9:16", blobKey: "genvid:rv", posterKey: "poster:genvid:rv", durationSec: 8, width: 720, height: 1280, avgColor: "rgb(70, 80, 90)" };

describe("the generated results through the shell", () => {
  beforeEach(() => {
    runRegistry.reset();
    st().loadDoc(
      doc([
        result("ri", "genImage", IMG),
        result("rv", "genVideo", VID),
        result("rq", "genImage", { aspect: "1:1" }),
        result("rr", "genVideo", { aspect: "9:16", durationSec: 8 }),
        result("rf", "genVideo", { aspect: "9:16", lastRun: { status: "failed", at: 1, error: "the provider refused this prompt" } }),
        result("rc", "genImage", { aspect: "3:4", lastRun: { status: "cancelled", at: 1 } }),
        result("rs", "genImage", { ...IMG, blobKey: "genimg:rs", stacked: true, liked: true }),
        result("rd", "genImage", { ...IMG, blobKey: "genimg:rd", dimmed: true }),
      ]),
    );
  });

  it("a ready image: its own bytes as the ONE picture (no <video>), the overlay title, the generated tag; no model chip, no plate, no pill", () => {
    const html = render("ri");
    expect(html).toMatch(/class="card-media" data-kind="image"/);
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(html).not.toContain("<video");
    expect(html).toContain("background:rgb(40, 50, 60)");
    expect(html).toMatch(/class="ns-head ns-head-overlay"[^>]*>.*ri take/);
    expect(html).toMatch(/<span class="ns-tag" data-tone="default"[^>]*>generated<\/span>/);
    expect(html).not.toMatch(/ns-chip|ns-plate|status-pill/);
    expect(html).not.toMatch(/data-handleid="note"/); // nothing attaches to a card
    expect(html).toMatch(/data-handleid="out"[^>]*class="[^"]*\bport-out\b/);
    expect(html).not.toMatch(/data-handleid="in"/); // the kernel-owned result port shows only while its edge exists
    expect(html).not.toContain("ns-content"); // a still result is its picture alone
  });

  it("a ready video: its poster (no <video> while still), the duration chip, the generated tag", () => {
    const html = render("rv");
    expect(html).toMatch(/class="card-media" data-kind="video"/);
    expect(html).not.toContain("<video");
    expect(html).toMatch(/<span class="ns-chip" data-tone="default"[^>]*>0:08<\/span>/);
    expect(html).toMatch(/>generated<\/span>/);
  });

  it("a live ready card: the like / pick / fullscreen buttons and the prompt as its tooltip", () => {
    const html = render("ri", { selected: true });
    expect(html.match(/class="ns-badge ns-badge-btn nodrag[^"]*"/g)).toHaveLength(3);
    expect(html).toMatch(/title="Fullscreen"/);
    expect(html).toMatch(/class="result-live" title="the prompt of ri"/);
    expect(resultTooltip({ name: "n" })).toBe("n");
  });

  it("a card in a collapsed pile offers no buttons (its heart stays a mark) and plays no hover; an unpicked take is dimmed", () => {
    const html = render("rs", { selected: true });
    expect(html).not.toMatch(/ns-badge-btn/);
    expect(html).toMatch(/class="ns-badges" data-liked=""/);
    expect(cardMediaOf(byId("rs")).hover).toBe("none");
    expect(render("rd")).toMatch(/class="ns ns-h-overlay is-dimmed"/);
  });

  it("the plate: a result with no bytes, no run and no outcome is Interrupted (the orphan rule: the app closed), a queued run says Queued, a running one Generating with Cancel on a live card only", () => {
    const orphan = render("rq");
    expect(orphan).toMatch(/class="ns-plate" data-tone="warn"[^>]*>.*Interrupted.*class="ns-plate-detail">The app closed before this finished\./);
    const runId = createRun({ kind: "gen.image", label: "gen", nodeId: "rq", canvasId: "c-cm", verb: "Generating" }).runId;
    attachCancel(runId, () => {});
    expect(render("rq")).toMatch(/class="ns-plate" data-tone="muted"[^>]*>.*Queued/);
    runRegistry.started(runId);
    const still = render("rq");
    expect(still).toMatch(/class="ns-plate" data-tone="busy"[^>]*>.*Generating/);
    expect(still).not.toContain("ns-plate-cancel"); // a still card offers no button
    const live = render("rq", { selected: true });
    expect(live).toMatch(/<button class="ns-plate-cancel nodrag" title="Cancel this run"/);
    expect(live).not.toMatch(/ns-badge-btn/); // no like / pick / fullscreen on a card without media
    expect(live).not.toContain("status-pill"); // the plate speaks; the header's pill steps aside
  });

  it("a failed take: Failed with the provider's reason; a cancelled one: Cancelled, no reason; both keep the model chip (from the ACTIVE provider's catalog) while they have no bytes", () => {
    const failed = render("rf");
    expect(failed).toMatch(/class="ns-plate" data-tone="danger"[^>]*>.*Failed.*class="ns-plate-detail">the provider refused this prompt/);
    const vModel = videoModelById(undefined).name;
    expect(vModel).toBeTruthy();
    expect(failed).toContain(`>${vModel}</span>`);
    const cancelled = render("rc");
    expect(cancelled).toMatch(/class="ns-plate" data-tone="muted"[^>]*>.*Cancelled/);
    expect(cancelled).not.toContain("ns-plate-detail");
    expect(cancelled).toContain(`>${modelById(undefined).name}</span>`);
    expect(render("ri")).not.toContain(`>${modelById(undefined).name}</span>`); // a finished take is its picture and its name
  });

  it("nothing on a result card animates: no spinner class, no shine, a static glyph", () => {
    const runId = createRun({ kind: "gen.video", label: "gen", nodeId: "rr", canvasId: "c-cm", verb: "Generating" }).runId;
    runRegistry.started(runId);
    for (const id of ["ri", "rv", "rq", "rr", "rf", "rc", "rs", "rd"]) for (const selected of [false, true]) expect(render(id, { selected }), id).not.toMatch(/\bspin\b|ico-spin|shine|generating/);
  });

  it("what a result shows (cardMediaOf on the declared manifests): an image its own bytes, a video its poster + the clip on hover + a poster repair; nothing before the bytes; the grade", () => {
    expect(cardMediaOf(byId("ri"))).toMatchObject({ kind: "image", picture: "self", pictureKey: "genimg:ri", clip: null, hover: "none" });
    expect(cardMediaOf(byId("rv"))).toMatchObject({ kind: "video", picture: "poster", pictureKey: "poster:genvid:rv", clip: { src: "blob", key: "genvid:rv" }, hover: "video", repair: { blobKey: "genvid:rv", posterKey: "poster:genvid:rv" } });
    // before the bytes: nothing to draw (no handle, no poster) — `ready` is the media FACTS (nothing left to read), never a word
    expect(cardMediaOf(byId("rr"))).toMatchObject({ pictureKey: null, clip: null, hover: "none" });
    expect(cardMediaOf({ id: "gg", type: "genImage", data: { ...IMG, adjust: graded } }).adjust).toEqual(graded);
  });
});

/* ------------------------------------------------------------------ the surfaces off the canvas (media S10) */

const ALL_SRC = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const OFF_CANVAS = {
  timeline: "/src/plugins/studio/timeline/TimelineEditor.tsx",
  pool: "/src/plugins/studio/mediaPane/MediaPane.tsx",
  picker: "/src/plugins/sequence-node/VideoPicker.tsx",
  library: "/src/plugins/library/LibraryView.tsx",
  docs: "/src/docs/DocsView.tsx",
  prompts: "/src/plugins/prompts/PromptsView.tsx",
  promptPicker: "/src/plugins/prompts/PromptPicker.tsx",
  promptThumb: "/src/plugins/prompts/PromptThumb.tsx",
} as const;

describe("the surfaces off the canvas draw through the card media layer (media S10)", () => {
  it("usePosterUrl( is called only by the players (MediaView, Fullscreen) — no tile asks for the 1280 poster", () => {
    const allowed = new Set(["/src/media/MediaView.tsx", "/src/media/Fullscreen.tsx", "/src/media/posterUrls.ts"]);
    const offenders = Object.entries(ALL_SRC)
      .filter(([f, t]) => !allowed.has(f) && /\busePosterUrl\(/.test(code(t)))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it("each listed surface shows the thumbnail tier through CardPicture / CardMedia / usePicture, off the canvas zoom, under its own owner", () => {
    const src = (k: keyof typeof OFF_CANVAS) => code(ALL_SRC[OFF_CANVAS[k]]);
    expect(src("timeline")).toMatch(/usePicture\(clipPictureKey\(clip\), \{ tier: "thumb"/);
    expect(src("timeline")).not.toMatch(/useMediaUrl|usePosterUrl/);
    expect(src("pool")).toMatch(/<CardMedia\b[^>]*zoomAware=\{false\}[^>]*hovered=\{hovered\}[^>]*surface="studio\.hover"/);
    expect(src("pool")).toMatch(/useCardPicture\(\{ owner: `studio\.seq:/); // the subprojects' sequence entries
    expect(src("picker")).toMatch(/<CardPicture\b[^>]*zoomAware=\{false\}/);
    expect(src("library")).toMatch(/<CardMedia\b[^>]*zoomAware=\{false\}[^>]*surface="library\.hover"/);
    expect(src("docs")).toMatch(/<CardMedia\b[^>]*zoomAware=\{false\}[^>]*surface="docs\.card"/);
    expect(src("promptThumb")).toMatch(/<CardPictureImg\b[^>]*zoomAware=\{false\}/);
    for (const k of ["prompts", "promptPicker"] as const) {
      expect(src(k)).toContain("<PromptThumb");
      expect(src(k)).not.toMatch(/<img\b/);
    }
    // an owner off the canvas is never a bare node id (the hidden canvas keeps its cards' needs)
    for (const k of ["pool", "picker", "library", "docs", "promptThumb", "timeline"] as const) expect(src(k), k).toMatch(/useId\(\)/);
  });

  it("cardMediaFrom: a video its poster + the clip on hover (+ a repair for stored clip bytes); an image its poster or its STORED bytes, never a file; a sound its waveform", () => {
    const vid = cardMediaFrom({ kind: "video", handle: { src: "blob", key: "genvid:1" }, posterKey: "poster:genvid:1", avgColor: "rgb(1, 2, 3)", width: 720, height: 1280, durationSec: 8 });
    expect(vid).toMatchObject({ kind: "video", pictureKey: "poster:genvid:1", clip: { src: "blob", key: "genvid:1" }, hover: "video", ready: true, avgColor: "rgb(1, 2, 3)", repair: { blobKey: "genvid:1", posterKey: "poster:genvid:1" }, wave: false });
    expect(vid.aspect).toBeCloseTo(720 / 1280);
    expect(cardMediaFrom({ kind: "video", handle: { src: "file", path: "C:/v.mp4" }, posterKey: "poster:h:v", hover: false })).toMatchObject({ hover: "none", repair: null, avgColor: CARD_FALLBACK_COLOR });
    expect(cardMediaFrom({ kind: "video", handle: null, posterKey: "libposter:a" })).toMatchObject({ pictureKey: "libposter:a", clip: null, hover: "none" });
    expect(cardMediaFrom({ kind: "image", handle: { src: "blob", key: "genimg:2" } })).toMatchObject({ pictureKey: "genimg:2", clip: null, hover: "none" });
    expect(cardMediaFrom({ kind: "image", posterKey: "poster:h:i", blobKey: "libimg:3" }).pictureKey).toBe("poster:h:i");
    expect(cardMediaFrom({ kind: "image", handle: { src: "file", path: "C:/raw.png" } }).pictureKey).toBeNull();
    expect(cardMediaFrom({ kind: "audio", handle: { src: "file", path: "C:/s.wav" }, durationSec: 30 })).toMatchObject({ picture: "none", pictureKey: null, wave: true, sound: { src: "file", path: "C:/s.wav" }, durationSec: 30 });
  });

  it("a timeline clip tile's picture: the poster, an image clip's stored bytes, a compound's first poster — never a file, nothing for sound or text", () => {
    expect(clipPictureKey({ kind: "video", posterKey: "poster:h:v", handle: { src: "file", path: "C:/v.mp4" } })).toBe("poster:h:v");
    expect(clipPictureKey({ kind: "video", handle: { src: "file", path: "C:/v.mp4" } })).toBeNull();
    expect(clipPictureKey({ kind: "image", handle: { src: "blob", key: "genimg:1" } })).toBe("genimg:1");
    expect(clipPictureKey({ kind: "image", handle: { src: "file", path: "C:/i.png" } })).toBeNull();
    expect(clipPictureKey({ kind: "compound", posterKey: "poster:genvid:9" })).toBe("poster:genvid:9");
    expect(clipPictureKey({ kind: "audio", posterKey: "poster:x" })).toBeNull();
    expect(clipPictureKey({ kind: "text" })).toBeNull();
  });

  it("CardMedia off the canvas: its own owner, a CONTROLLED hover (no app hover intent handlers), the picture over the colour, no <video> while not hovered", () => {
    const source = cardMediaFrom({ kind: "video", handle: { src: "file", path: "C:/v.mp4" }, posterKey: "poster:h:v", avgColor: "rgb(9, 8, 7)" });
    const html = renderToStaticMarkup(createElement(CardMedia, { nodeId: "n1", owner: "studio.pool:n1:r0", source, cssLongEdge: 220, zoomAware: false, hovered: false, surface: "studio.hover" }));
    expect(html).toMatch(/class="card-media" data-kind="video"/);
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(html).toContain("background:rgb(9, 8, 7)");
    expect(html).not.toContain("<video");
    const media = code(SRC["/src/media/card/CardMedia.tsx"]);
    expect(media).toMatch(/canHover && !controlled && p\.feedHover !== false \? cardHover\(\)/); // a controlled surface never feeds the canvas's hover slot
    expect(media).toMatch(/const owner = p\.owner \?\? p\.nodeId/);
  });
});
