/**
 * The Studio Media pane (2026-09-16): CapCut's tabs and sidebars (pure),
 * the search / sort over the pool (pure), the pool carrying tags and
 * categories, and the ONE command that drives the pane's view.
 */
import { describe, expect, it } from "vitest";
import { readyVideoPool } from "../src/kernel/media/pool";
import { MediaMetaSchema } from "../src/kernel/protocol/media";
import { DEFAULT_MEDIA_VIEW, MEDIA_TABS, MEDIA_TAB_IDS, defaultSideOf, filterPool, haystackOf, sideItemsOf } from "../src/plugins/studio/mediaPane/model";
import { useStudio } from "../src/plugins/studio/store";

const NODES = [
  { id: "a", type: "asset", data: { kind: "video", status: "ready", name: "Beach walk", path: "C:/a.mp4", durationSec: 12, tags: ["sunny", "b-roll"], categories: ["travel"] } },
  { id: "b", type: "genVideo", data: { status: "ready", name: "Alpha city", blobKey: "genvid:b", durationSec: 5 } },
  { id: "c", type: "asset", data: { kind: "video", status: "ready", name: "zebra", path: "C:/c.mp4", durationSec: 30, tags: ["animals"] } },
];

describe("CapCut's tabs and sidebars", () => {
  it("eleven tabs in CapCut's order, each with a sidebar; only Media › Import › Media, Subprojects and Library are live; groups expand", () => {
    expect(MEDIA_TAB_IDS).toEqual(["media", "audio", "text", "stickers", "effects", "transitions", "captions", "filters", "adjustment", "templates", "ai-avatar"]);
    expect(MEDIA_TABS.map((t) => t.label)).toEqual(["Media", "Audio", "Text", "Stickers", "Effects", "Transitions", "Captions", "Filters", "Adjustment", "Templates", "AI avatar"]);
    expect(sideItemsOf("media").map((i) => i.id)).toEqual(["media", "subprojects", "yours", "generate", "spaces", "library", "dreamina"]);
    expect(sideItemsOf("media").filter((i) => i.live).map((i) => i.id)).toEqual(["media", "subprojects", "library"]); // 2026-09-17: Subprojects lists the canvas sequences; 2026-10-11: Library lists the Library's items
    for (const t of MEDIA_TAB_IDS) expect(sideItemsOf(t).length, t).toBeGreaterThan(0);
    expect(defaultSideOf("media")).toBe("media");
    expect(defaultSideOf("audio")).toBe("extracted"); // 2026-09-17: the live item (the audio cards) opens first
    expect(MEDIA_TABS.flatMap((t) => sideItemsOf(t.id)).filter((i) => i.live)).toHaveLength(4);
  });
});

describe("the pool's search and sort", () => {
  const pool = readyVideoPool(NODES);
  it("the pool carries the cards' tags and categories (only when present) and the meta schema accepts them", () => {
    expect(pool[0].meta).toMatchObject({ tags: ["sunny", "b-roll"], categories: ["travel"] });
    expect("tags" in pool[1].meta).toBe(false);
    expect(MediaMetaSchema.safeParse(pool[0].meta).success).toBe(true);
    expect(haystackOf(pool[0])).toBe("beach walk asset #sunny #b-roll @travel 12s");
  });
  it("every query word must match (name, #tag, @category, type, length); the sort by added / name / length in both directions", () => {
    const by = (q: string) => filterPool(pool, { query: q, sort: "added", dir: "asc" }).map((e) => e.nodeId);
    expect(by("")).toEqual(["a", "b", "c"]);
    expect(by("walk")).toEqual(["a"]);
    expect(by("#sunny")).toEqual(["a"]);
    expect(by("sunny")).toEqual(["a"]);
    expect(by("@travel 12s")).toEqual(["a"]);
    expect(by("genvideo")).toEqual(["b"]);
    expect(by("animals travel")).toEqual([]);
    expect(filterPool(pool, { query: "", sort: "name", dir: "asc" }).map((e) => e.nodeId)).toEqual(["b", "a", "c"]); // Alpha, Beach, zebra — case-insensitive
    expect(filterPool(pool, { query: "", sort: "name", dir: "desc" }).map((e) => e.nodeId)).toEqual(["c", "a", "b"]);
    expect(filterPool(pool, { query: "", sort: "duration", dir: "desc" }).map((e) => e.nodeId)).toEqual(["c", "a", "b"]);
    expect(filterPool(pool, { query: "", sort: "added", dir: "desc" }).map((e) => e.nodeId)).toEqual(["c", "b", "a"]);
  });
});

describe("the view state", () => {
  it("setMediaView patches; a sidebar choice is remembered per tab; the default is Media › Media, grid, sorted as added", () => {
    useStudio.setState({ mediaView: DEFAULT_MEDIA_VIEW });
    expect(useStudio.getState().mediaView).toEqual({ tab: "media", side: { media: "media" }, query: "", sort: "added", dir: "asc", layout: "grid" });
    useStudio.getState().setMediaView({ tab: "audio", side: "extracted" });
    useStudio.getState().setMediaView({ query: "beach", layout: "list" });
    expect(useStudio.getState().mediaView).toMatchObject({ tab: "audio", side: { media: "media", audio: "extracted" }, query: "beach", layout: "list" });
    useStudio.getState().setMediaView({ tab: "media" });
    expect(useStudio.getState().mediaView.side.media).toBe("media"); // the Media tab's own choice survived the trip
    // the command hands EVERY field over, undefined ones included — they must not erase the query / sort / dir / layout (the 2026-09-16 crash)
    useStudio.getState().setMediaView({ tab: "effects", side: undefined, query: undefined, sort: undefined, dir: undefined, layout: undefined });
    expect(useStudio.getState().mediaView).toMatchObject({ tab: "effects", query: "beach", sort: "added", dir: "asc", layout: "list" });
    expect(filterPool([], { query: undefined as never, sort: "added", dir: "asc" })).toEqual([]); // and the filter never throws on a missing query
    useStudio.setState({ mediaView: DEFAULT_MEDIA_VIEW });
  });
});
