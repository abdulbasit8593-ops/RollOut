/**
 * Phase 11 (review): the REAL scanRoot desktop lane over a mocked plugin-fs —
 * the one limb no other test drove: hashPath failing per-file → onHashFallback
 * → fingerprintPath producing the SAME digest the worker would have (the
 * pinned cross-language fixture literal), plus the lying-size lane (a stale
 * stat) matching the Rust worker byte for byte. This is what makes I1's
 * "byte-identical fallback" a tested claim instead of a believed one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fsMock = vi.hoisted(() => {
  const files = new Map<string, Uint8Array>(); // absolute path → bytes
  const sizes = new Map<string, number>(); // absolute path → DECLARED size
  return { files, sizes };
});

vi.mock("../src/platform/platform", async (importOriginal) => ({ ...(await importOriginal<object>()), isTauri: true }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  SeekMode: { Start: 0 },
  exists: vi.fn(async () => false),
  readTextFile: vi.fn(async () => ""),
  writeTextFile: vi.fn(async () => undefined),
  readDir: vi.fn(async () => [...fsMock.files.keys()].map((abs) => ({ name: abs.split("\\").pop()!, isFile: true, isDirectory: false }))),
  stat: vi.fn(async (abs: string) => ({ size: fsMock.sizes.get(abs) ?? fsMock.files.get(abs)?.length ?? 0 })),
  open: vi.fn(async (abs: string) => {
    const data = fsMock.files.get(abs);
    if (!data) throw new Error(`no such file: ${abs}`);
    let pos = 0;
    return {
      seek: async (offset: number) => {
        pos = offset;
      },
      read: async (buf: Uint8Array) => {
        const n = Math.min(buf.length, Math.max(0, data.length - pos));
        if (n === 0) return 0;
        buf.set(data.subarray(pos, pos + n));
        pos += n;
        return n;
      },
      close: async () => undefined,
    };
  }),
}));

import { scanRoot } from "../src/plugins/library/libraryFs";
import type { LibraryRoot } from "../src/plugins/library/types";

/** The SAME generator as the Rust worker's fixtures (xorshift32, seed = n). */
function xorshiftBytes(n: number, seed = n): Uint8Array<ArrayBuffer> {
  let x = seed >>> 0;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    out[i] = x & 0xff;
  }
  return out;
}

const root: LibraryRoot = { id: "root_x", path: "C:\\lib", name: "lib", addedAt: 0 };
const abs = (name: string) => `C:\\lib\\${name}`;

// pinned in src-tauri/workers/media-worker/src/main.rs FIXTURES (204800)
const WORKER_DIGEST_204800 = "d2024d0555eda1670fb15d87927fb4b03a7a618afdd4ba681624257c612f89e2";
// pinned in main.rs a_lying_size_still_matches_the_webview (100 000 real bytes, declared 300 000)
const WORKER_DIGEST_LYING = "4aecca6eb841f8dcc2bcc8c2c02a783b9d3b75ebabc7aa31dfc73d02db426fc9";

describe("scanRoot's desktop fallback lane (real fingerprintPath)", () => {
  beforeEach(() => {
    fsMock.files.clear();
    fsMock.sizes.clear();
  });

  it("a failing hashPath falls back per file to the SAME digest the worker pins", async () => {
    fsMock.files.set(abs("a.mp4"), xorshiftBytes(204800));
    const onHashFallback = vi.fn();
    const entries = await scanRoot(root, undefined, {
      hashPath: async () => {
        throw new Error("WORKER_GONE");
      },
      onHashFallback,
    });
    expect(onHashFallback).toHaveBeenCalled();
    expect(entries).toHaveLength(1);
    expect(entries[0].hash).toBe(WORKER_DIGEST_204800);
  });

  it("a healthy hashPath is used as-is (no silent second hashing)", async () => {
    fsMock.files.set(abs("a.mp4"), xorshiftBytes(1000));
    const entries = await scanRoot(root, undefined, { hashPath: async () => "w".repeat(64) });
    expect(entries[0].hash).toBe("w".repeat(64));
  });

  it("a LYING stat (stale size) still matches the Rust worker byte for byte", async () => {
    // 100 000 real bytes, the caller's stat claims 300 000 — both languages
    // truncate the short reads (never zero-pad) and encode the DECLARED size
    fsMock.files.set(abs("a.mp4"), xorshiftBytes(100000));
    fsMock.sizes.set(abs("a.mp4"), 300000);
    const entries = await scanRoot(root);
    expect(entries[0].size).toBe(300000);
    expect(entries[0].hash).toBe(WORKER_DIGEST_LYING);
  });

  it("cancelled() between files throws SCAN_CANCELLED through the real loop", async () => {
    fsMock.files.set(abs("a.mp4"), xorshiftBytes(100));
    await expect(scanRoot(root, undefined, { cancelled: () => true })).rejects.toMatchObject({ code: "SCAN_CANCELLED" });
  });
});
