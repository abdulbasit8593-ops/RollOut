/**
 * Pictures for takes that are files on disk (FR-PLN-05): a deterministic key per
 * file, and the `filePicture` job that stores the poster once through the one
 * picture writer and remembers a failure for the session.
 */
import { describe, expect, it, vi } from "vitest";
import { filePictureKey } from "../src/media/filePictureKey";
import { filePictureHandler, filePictureJob, filePictureJobKey, type FilePictureDeps } from "../src/media/jobs/filePictureJob";
import type { PictureWrite } from "../src/media/pictures";
import type { ProbeResult } from "../src/media/probe";

const ctx = { signal: new AbortController().signal } as never;

function deps(over: Partial<FilePictureDeps> = {}) {
  const stored: PictureWrite[] = [];
  const have = new Set<string>();
  const d: FilePictureDeps = {
    available: () => true,
    srcOf: (p) => `asset://${p}`,
    probe: vi.fn(async () => ({ poster: new Blob(["x"]), thumb: new Blob(["t"]), width: 10, height: 20, avgColor: "#000" }) as ProbeResult),
    has: async (k) => have.has(k),
    store: vi.fn(async (w: PictureWrite) => {
      stored.push(w);
      have.add(w.sourceKey);
    }),
    log: vi.fn(),
    ...over,
  };
  return { d, stored };
}

describe("file take pictures", () => {
  it("FR-PLN-05: a file take's picture key is the same for the same file in any plan", () => {
    const a = filePictureKey("C:\\Kits\\EL41\\a.mp4");
    expect(filePictureKey("c:/Kits/EL41/a.mp4")).toBe(a);
    expect(filePictureKey("c:/Kits/EL41/b.mp4")).not.toBe(a);
    expect(a.startsWith("filepic:")).toBe(true);
  });

  it("FR-PLN-05: the file picture job stores the poster once through storePicture and remembers a failure", async () => {
    const { d, stored } = deps();
    const h = filePictureHandler(d);
    await h.run({ path: "c:/k/a.mp4", kind: "video" }, ctx);
    await h.run({ path: "C:\\k\\a.mp4", kind: "video" }, ctx);
    expect(stored).toHaveLength(1);
    expect(stored[0].sourceKey).toBe(filePictureKey("c:/k/a.mp4"));
    expect(filePictureJob({ path: "c:/k/a.mp4", kind: "video" }).key).toBe(filePictureJobKey("c:/k/a.mp4"));

    const bad = deps({ probe: vi.fn(async () => Promise.reject(new Error("no such file"))) });
    const hb = filePictureHandler(bad.d);
    await expect(hb.run({ path: "c:/k/gone.mp4", kind: "video" }, ctx)).rejects.toThrow();
    await expect(hb.run({ path: "c:/k/gone.mp4", kind: "video" }, ctx)).rejects.toThrow();
    expect(bad.d.probe).toHaveBeenCalledTimes(1);
    expect(bad.d.log).toHaveBeenCalledTimes(1);
  });

  it("FR-PLN-05: without file access the job answers unavailable and stores nothing", async () => {
    const { d, stored } = deps({ available: () => false });
    await expect(filePictureHandler(d).run({ path: "c:/k/a.png", kind: "image" }, ctx)).rejects.toThrow(/unavailable/);
    expect(stored).toHaveLength(0);
  });
});
