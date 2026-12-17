/**
 * Task 6 — the Library that understands its clips: a description belongs to
 * the file (its fingerprint), search reads the described fields, every use
 * is counted and a brand's no-repeat rule refuses the second use.
 */
import "fake-indexeddb/auto";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import * as library from "../src/plugins/library";
import { useLibrary } from "../src/plugins/library/libraryStore";
import { buildId, mergeScan, parseManifest, toManifest } from "../src/plugins/library/libraryCore";
import { DESCRIBE_BUDGET_MS, clearDescribeCache, prepareClip, registerDescribeCommands, undescribed, type DescribeDeps } from "../src/plugins/library/describe";
import type { LibraryItem } from "../src/kernel/protocol/libraryTypes";

const seed = (id: string, extra: Partial<LibraryItem>): LibraryItem => ({ id, hash: id, size: 10, locations: [], name: id, description: "", categories: [], tags: [], stars: 0, color: null, addedAt: 0, updatedAt: 0, ...extra });
const FIELDS = { shows: "a man pours golden serum on his scalp", who: "a man", product: "Infuse", action: "pouring", place: "a bathroom", quality: 4, goodFor: ["hook"], warnings: ["logo is blurred"], parts: [] };

function makeHost(extra?: (bus: ReturnType<typeof createCommandBus>) => void) {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  extra?.(bus);
  const hub = createEventHub();
  const host = createPluginHost({
    bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} }, nodeComponents: { register: () => () => {} },
  });
  return { bus, host };
}

describe("the Library describes its clips (Task 6)", () => {
  it("FR-LIB-03: a clip is described once by its fingerprint, in fixed fields, with parts", async () => {
    const { bus, host } = makeHost();
    host.register(library.manifest, library.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    await vi.waitFor(() => expect(useLibrary.getState().ready).toBe(true));
    const id = buildId("ab".repeat(32));
    useLibrary.setState({ ready: true, roots: [{ id: "r1", path: "C:\\x", name: "x", addedAt: 0 }], items: { [id]: seed(id, { hash: "ab".repeat(32), name: "pour", mediaKind: "video", durationSec: 20, addedAt: 1, locations: [{ rootId: "r1", relPath: "a/pour.mp4" }] }), br_other: seed("br_other", { addedAt: 2 }) } } as never);

    // the queue offers it; the fields are fixed (a missing quality is refused)
    expect(undescribed(Object.values(useLibrary.getState().items)).map((i) => i.id)).toEqual([id, "br_other"]);
    const bad = await bus.dispatch("library.describe", { itemId: id, desc: { shows: "x" } }, { source: "agent" });
    expect(bad.ok).toBe(false);
    const parts = [{ ...FIELDS, shows: "the pour", inSec: 0, outSec: 8 }, { ...FIELDS, shows: "the rub", inSec: 8, outSec: 20 }];
    const done = await bus.dispatch("library.describe", { itemId: id, desc: { ...FIELDS, source: "ours", brand: "trevo", parts } }, { source: "agent" });
    expect(done.ok).toBe(true);
    const d = useLibrary.getState().items[id].desc!;
    expect(d).toMatchObject({ shows: FIELDS.shows, quality: 4, describedBy: "agent", source: "ours" });
    expect(d.parts.map((p) => [p.inSec, p.outSec])).toEqual([[0, 8], [8, 20]]);
    expect(undescribed(Object.values(useLibrary.getState().items)).map((i) => i.id)).toEqual(["br_other"]); // never queued twice

    // a person's description is never overwritten by an agent; a person can always edit
    await bus.dispatch("library.describe", { itemId: id, desc: { ...FIELDS, shows: "edited by a person" } }, { source: "ui" });
    expect(useLibrary.getState().items[id].desc).toMatchObject({ shows: "edited by a person", describedBy: "person" });
    const refused = await bus.dispatch("library.describe", { itemId: id, desc: FIELDS }, { source: "agent" });
    expect(!refused.ok && refused.error.code).toBe("REJECTED");
    expect(!refused.ok && refused.error.message).toBe("A person described this clip.");

    // the description follows the FILE: another folder with the same bytes keeps it, and the sidecar carries it
    const item = useLibrary.getState().items[id];
    const merged = mergeScan({ [id]: item }, "r2", [{ relPath: "copy/pour.mp4", size: 10, hash: item.hash } as never], null, 5);
    expect(Object.keys(merged)).toEqual([id]);
    expect(merged[id].desc?.shows).toBe("edited by a person");
    const side = parseManifest(JSON.stringify(toManifest({ [id]: item }, "r1", 9)))!;
    const adopted = mergeScan({}, "r3", [{ relPath: "elsewhere.mp4", size: 10, hash: item.hash } as never], side, 9);
    expect(adopted[id].desc?.shows).toBe("edited by a person");

    // library.get shows the description and the use count
    const got = await bus.dispatch("library.get", { itemId: id });
    expect(got.ok && got.value).toMatchObject({ desc: { describedBy: "person" }, useCount: 0 });

    // the queue's preparation: a sheet for a video, the words only with sound, shots offered for a long clip
    const calls: string[] = [];
    const deps: DescribeDeps = {
      sheetDir: async () => "C:/sheets",
      frameSheet: async (_p, out) => void calls.push(`sheet ${out}`),
      hasSound: async () => true,
      transcribe: async () => "pour it slowly",
      detectShots: async () => [{ inSec: 0, outSec: 8 }],
    };
    const ready = await prepareClip(item, "C:\\x\\a\\pour.mp4", "C:/sheets", deps, new AbortController().signal);
    expect(ready).toMatchObject({ sheetPath: `C:/sheets/${id}.jpg`, words: "pour it slowly", suggestedParts: [{ inSec: 0, outSec: 8 }] });
    const silent = await prepareClip({ ...item, durationSec: 5 }, "C:\\x\\a\\pour.mp4", "C:/sheets", { ...deps, hasSound: async () => false }, new AbortController().signal);
    expect(silent.words).toBeUndefined();
    expect(silent.suggestedParts).toEqual([]);
    await host.setEnabled("library", false);
  });

  it("FR-LIB-04: search finds clips by their described fields and counts every use; a second use for the same brand is refused", async () => {
    // the knowledge plugin's answer is faked: no pack for "loose", noRepeat for "trevo"
    const { bus, host } = makeHost((b) => {
      b.registerCommand(
        { name: "knowledge.brand", title: "Read a brand", description: "A fake brand pack for this test, nothing more.", params: z.object({ name: z.string() }), undo: "none", availableWhen: "always", agentVisible: true, risk: "read" } as never,
        async ({ name }: { name: string }) => ({ edit: { noRepeat: name === "trevo" } }),
      );
    });
    host.register(library.manifest, library.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    await vi.waitFor(() => expect(useLibrary.getState().ready).toBe(true));
    const desc = (shows: string, quality: number, extra = {}) => ({ ...FIELDS, shows, quality, parts: [], describedBy: "agent" as const, describedAt: 1, ...extra });
    useLibrary.setState({
      ready: true, roots: [],
      items: {
        br_a: seed("br_a", { name: "clip a", mediaKind: "video", addedAt: 1, desc: desc("a man pours serum", 4, { brand: "trevo", product: "Infuse" }) }),
        br_b: seed("br_b", { name: "clip b", mediaKind: "video", addedAt: 2, desc: desc("a dog runs on a beach", 2, { place: "a beach" }) }),
        br_c: seed("br_c", { name: "serum macro", mediaKind: "video", addedAt: 3 }),
      },
    } as never);
    const find = async (p: object) => {
      const r = await bus.dispatch("library.search", p);
      if (!r.ok) throw new Error(r.error.message);
      return r.value as { items: { itemId: string; score: number; uses: number }[]; total: number };
    };
    expect((await find({ words: "serum" })).items.map((i) => i.itemId)).toEqual(["br_c", "br_a"]); // the name counts most
    expect((await find({ words: "beach dog" })).items.map((i) => i.itemId)).toEqual(["br_b"]); // every word must be found
    expect((await find({ minQuality: 3 })).items.map((i) => i.itemId)).toEqual(["br_a"]);
    expect((await find({ brand: "trevo", product: "infuse" })).items.map((i) => i.itemId)).toEqual(["br_a"]);

    const use = (itemId: string, slotId: string, brand?: string, planId = "p1") => bus.dispatch("library.countUse", { itemId, planId, slotId, ...(brand ? { brand } : {}) });
    const first = await use("br_a", "s1", "trevo");
    expect(first.ok && first.value).toEqual({ uses: 1 });
    const again = await use("br_a", "s1", "trevo"); // the same slot twice counts once
    expect(again.ok && again.value).toEqual({ uses: 1 });
    const second = await use("br_a", "s2", "trevo");
    expect(!second.ok && second.error.code).toBe("REJECTED");
    expect(!second.ok && second.error.message).toBe("Already used for this brand in p1 s1.");
    const other = await use("br_a", "s2", "loose"); // another brand with no noRepeat rule
    expect(other.ok && other.value).toEqual({ uses: 2 });
    const uses = await bus.dispatch("library.uses", { itemId: "br_a" });
    expect(uses.ok && (uses.value as { uses: { slotId: string }[] }).uses.map((u) => u.slotId)).toEqual(["s1", "s2"]);
    expect((await find({ words: "serum" })).items.find((i) => i.itemId === "br_a")?.uses).toBe(2);
    await host.setEnabled("library", false);
  });
});


describe("describeQueue stays inside the gateway's 25 s (fix round 1)", () => {
  it("FR-LIB-03: the queue starts no clip after the budget, and a second call answers finished clips from the cache", async () => {
    clearDescribeCache();
    let clock = 0;
    let transcribed = 0;
    let sheets = 0;
    const deps: DescribeDeps = {
      now: () => clock,
      sheetDir: async () => "C:/sheets",
      frameSheet: async () => void sheets++,
      hasSound: async () => true,
      transcribe: async () => {
        transcribed++;
        clock += 10_000; // a slow transcription
        return "words";
      },
    };
    const { bus, host } = makeHost();
    host.register({ ...library.manifest, contributes: { commands: ["library.describeQueue"] } }, (ctx) => registerDescribeCommands(ctx, deps), { trust: "core", origin: "bundled" });
    await host.activateAll();
    useLibrary.setState({
      ready: true,
      roots: [{ id: "r1", path: "C:\\x", name: "x", addedAt: 0 }],
      items: Object.fromEntries([1, 2, 3, 4].map((n) => [`br_${n}`, seed(`br_${n}`, { hash: `h${n}`, name: `c${n}`, mediaKind: "video", durationSec: 5, addedAt: n, locations: [{ rootId: "r1", relPath: `c${n}.mp4` }] })])),
    } as never);
    expect(DESCRIBE_BUDGET_MS).toBe(15_000);
    type Ans = { items: { itemId: string }[]; total: number; returned: number };
    const ask = async () => {
      const r = await bus.dispatch("library.describeQueue", {});
      if (!r.ok) throw new Error(r.error.message);
      return r.value as Ans;
    };
    const first = await ask();
    expect(first.items.map((i) => i.itemId)).toEqual(["br_1", "br_2"]); // the third was not started: 20 s > 15 s
    expect(first).toMatchObject({ total: 4, returned: 2 });
    expect(transcribed).toBe(2);
    clock = 0;
    const second = await ask();
    expect(second.items.map((i) => i.itemId)).toEqual(["br_1", "br_2", "br_3", "br_4"].slice(0, second.returned));
    expect(second.items.length).toBeGreaterThanOrEqual(3);
    expect(transcribed).toBe(4); // clips 1 and 2 came from the cache: only 3 and 4 were made
    expect(sheets).toBe(4);
    await host.setEnabled("library", false);
  });
});
