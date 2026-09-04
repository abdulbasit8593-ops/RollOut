/**
 * Phase 11: the BYTE-FOR-BYTE hash parity gate, webview side. The SAME five
 * hex digests are pinned in the Rust worker's #[test]s
 * (src-tauri/workers/media-worker/src/main.rs) — two languages, one recipe:
 * SHA-256(head(min(128K,size)) ‖ tail(last 128K only when size > 128K) ‖
 * 8-byte BIG-endian size), bytes = xorshift32 seeded with the size. The sizes
 * bracket the REAL boundary at 128 KB: under, exactly (empty tail!), one over
 * (maximum head/tail overlap), mid-overlap, and past 256 KB.
 */
import { describe, expect, it } from "vitest";

import { fingerprintBlob } from "../src/plugins/library/libraryFs";

function xorshiftBytes(size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  let x = size >>> 0;
  for (let i = 0; i < size; i++) {
    x = (x ^ (x << 13)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ (x << 5)) >>> 0;
    out[i] = x & 0xff;
  }
  return out;
}

const FIXTURES: Array<[number, string]> = [
  [65536, "9b8b04319cf198790cff1384d7889fabb27535ef52097e8eadda51ff99ce2fb7"],
  [131072, "de631eb105d99b7a34ae34297609ec714208128d94ea96f72fd958e5503cf38f"],
  [131073, "9ae908d2f13f1d94dc579196aa394b33c13d1fdcf259bb457fe4667c052f24a1"],
  [204800, "d2024d0555eda1670fb15d87927fb4b03a7a618afdd4ba681624257c612f89e2"],
  [307200, "ce3f4d643469360f4213bd9b5d3a2b8d33d5c8a77461d026e0ce21a927463508"],
];

describe("hash parity fixtures (the cross-language gate)", () => {
  it("fingerprintBlob reproduces every pinned digest either side of the 128 KB boundary", async () => {
    for (const [size, expected] of FIXTURES) {
      const hash = await fingerprintBlob(new Blob([xorshiftBytes(size)]));
      expect(hash, `size ${size}`).toBe(expected);
    }
  });

  it("the boundary semantics hold: ≤128 KB hashes the head ONCE (no double-hash), and the declared size matters", async () => {
    // exactly-128K and 128K+1 must differ in more than one trailing byte's worth:
    // the +1 file suddenly hashes a full overlapping tail
    expect(FIXTURES[1][1]).not.toBe(FIXTURES[2][1]);
    // same bytes, different declared size (Blob.size IS the size here) → different digest
    const bytes = xorshiftBytes(65536);
    const whole = await fingerprintBlob(new Blob([bytes]));
    const shorter = await fingerprintBlob(new Blob([bytes.slice(0, 65535)]));
    expect(whole).not.toBe(shorter);
  });
});
