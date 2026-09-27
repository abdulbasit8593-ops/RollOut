/**
 * The card media characterization (the card media standard R2 on the node
 * shell — rebuild step F2a, for the media card `asset`; F2b / F4 / F5 add
 * their families here).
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
import { cardMediaOf } from "../src/media/card/cardMediaOf";
import { defaultAdjust, mergeAdjust } from "../src/media/grade/schema";
import { canvasStore } from "../src/state/canvasStore";
import { createRun, runRegistry } from "../src/kernel/runs/runRegistry";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const SRC = import.meta.glob(["/src/media/card/*.{ts,tsx}", "/src/canvas/nodes/AssetNode.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const doc = (nodes: Node[]): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-cm", name: "CM", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 0 });
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const props = (n: Node, over: Partial<NodeProps> = {}): NodeProps =>
  ({ id: n.id, type: n.type, data: n.data, selected: false, dragging: false, draggable: true, selectable: true, deletable: true, isConnectable: true, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0, width: n.width, height: n.height, ...over }) as NodeProps;
const render = (id: string, over: Partial<NodeProps> = {}) => renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(NodeShell as never, props(byId(id), over) as never)));

const asset = (id: string, data: Record<string, unknown>) => createNode("asset", { x: 0, y: 0 }, { status: "ready", name: `${id}.file`, ...data }, { id });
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
      asset("bad", { kind: "video", status: "error", path: "C:/bad.mp4", error: "This file could not be read." }),
      asset("reading", { kind: "video", status: "processing", path: "C:/r.mp4" }),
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
    expect(html).toMatch(/data-handleid="note"/);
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
    expect(cardMediaOf({ id: "g", type: "asset", data: { ...VIDEO, status: "ready", adjust: graded } }).adjust).toEqual(graded);
    expect(cardMediaOf({ id: "g", type: "asset", data: { ...VIDEO, status: "ready", adjust: defaultAdjust() } }).adjust).toBeNull();
  });

  it("a video whose clip bytes are stored can repair a failed poster; a disk video cannot (its colour stays)", () => {
    expect(cardMediaOf({ id: "r", type: "asset", data: { kind: "video", status: "ready", blobKey: "genvid:1", posterKey: "poster:genvid:1" } }).repair).toEqual({ blobKey: "genvid:1", posterKey: "poster:genvid:1" });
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

  it("the legacy .asset-card rules the result cards still draw with stay until their shell step (F2b deletes them with the cards)", () => {
    const css = readFileSync("src/styles.css", "utf8"); // vite empties a CSS ?raw import under vitest: read the file
    for (const cls of ["small-name", "name", "dur", "flag"]) expect(css.includes(`.asset-card .${cls} {`), cls).toBe(true);
  });
});
