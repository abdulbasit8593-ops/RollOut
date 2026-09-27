/**
 * Decode before swap (the media standard R2, step L2): the shown picture
 * changes only after the new one decoded; a newer target makes an older
 * decode stale; a failed decode keeps the previous picture and says so.
 */
import { describe, expect, it } from "vitest";
import { createSwap } from "../src/media/card/swap";

function decoder() {
  const calls = new Map<string, { resolve(): void; reject(e: unknown): void }>();
  const decode = (url: string) =>
    new Promise<void>((resolve, reject) => {
      calls.set(url, { resolve, reject });
    });
  return { decode, calls };
}
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("createSwap", () => {
  it("shows the new URL only after its decode resolves", async () => {
    const d = decoder();
    const s = createSwap(d.decode);
    let notes = 0;
    s.subscribe(() => notes++);
    s.set("blob:thumb");
    expect(s.get()).toEqual({ shown: null, target: "blob:thumb", failed: null });
    await flush();
    expect(s.get().shown).toBeNull();
    d.calls.get("blob:thumb")!.resolve();
    await flush();
    expect(s.get()).toEqual({ shown: "blob:thumb", target: null, failed: null });
    // a tier change: the thumb stays on screen until the poster decoded
    s.set("blob:poster");
    expect(s.get().shown).toBe("blob:thumb");
    d.calls.get("blob:poster")!.resolve();
    await flush();
    expect(s.get().shown).toBe("blob:poster");
    expect(notes).toBe(4);
  });

  it("a remount starts ON a picture that decoded before: no decode, no empty frame; the next target decodes as usual", async () => {
    const d = decoder();
    const s = createSwap(d.decode, "blob:thumb");
    expect(s.get()).toEqual({ shown: "blob:thumb", target: null, failed: null });
    s.set("blob:thumb"); // the same picture: nothing to decode
    expect(d.calls.size).toBe(0);
    s.set("blob:poster");
    expect(s.get().shown).toBe("blob:thumb");
    d.calls.get("blob:poster")!.resolve();
    await flush();
    expect(s.get().shown).toBe("blob:poster");
  });

  it("a newer target makes the older decode stale", async () => {
    const d = decoder();
    const s = createSwap(d.decode);
    s.set("old");
    s.set("new");
    d.calls.get("new")!.resolve();
    await flush();
    d.calls.get("old")!.resolve(); // resolves last — ignored
    await flush();
    expect(s.get()).toEqual({ shown: "new", target: null, failed: null });
  });

  it("a stale decode's failure is ignored too", async () => {
    const d = decoder();
    const s = createSwap(d.decode);
    s.set("a");
    s.set("b");
    d.calls.get("a")!.reject(new Error("gone"));
    await flush();
    expect(s.get()).toEqual({ shown: null, target: "b", failed: null });
  });

  it("a decode rejection keeps the previous URL and reports the failure", async () => {
    const d = decoder();
    const s = createSwap(d.decode);
    s.set("good");
    d.calls.get("good")!.resolve();
    await flush();
    s.set("broken");
    d.calls.get("broken")!.reject(new Error("EncodingError"));
    await flush();
    expect(s.get()).toEqual({ shown: "good", target: null, failed: "broken" });
  });

  it("a decoder that throws synchronously is a failure, not a crash", async () => {
    const s = createSwap(() => {
      throw new Error("no Image here");
    });
    s.set("x");
    await flush();
    expect(s.get()).toEqual({ shown: null, target: null, failed: "x" });
  });

  it("going back to the shown URL cancels the decode in flight; setting the same target twice decodes once", async () => {
    const d = decoder();
    const s = createSwap(d.decode);
    s.set("a");
    d.calls.get("a")!.resolve();
    await flush();
    s.set("b");
    s.set("b");
    expect(d.calls.size).toBe(2);
    s.set("a");
    expect(s.get()).toEqual({ shown: "a", target: null, failed: null });
    d.calls.get("b")!.resolve();
    await flush();
    expect(s.get().shown).toBe("a");
  });

  it("null clears at once; dispose ignores late decodes", async () => {
    const d = decoder();
    const s = createSwap(d.decode);
    s.set("a");
    d.calls.get("a")!.resolve();
    await flush();
    s.set(null);
    expect(s.get()).toEqual({ shown: null, target: null, failed: null });
    s.set("c");
    s.dispose();
    d.calls.get("c")!.resolve();
    await flush();
    expect(s.get().shown).toBeNull();
  });
});
