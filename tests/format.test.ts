import { describe, expect, it } from "vitest";
import { formatDuration, kindFromName } from "../src/utils/format";

describe("formatDuration", () => {
  it("formats seconds", () => {
    expect(formatDuration(7.3)).toBe("0:07");
    expect(formatDuration(84)).toBe("1:24");
    expect(formatDuration(undefined)).toBe("");
  });
});

describe("kindFromName", () => {
  it("maps extensions to kinds", () => {
    expect(kindFromName("clip.MP4")).toBe("video");
    expect(kindFromName("frame.webp")).toBe("image");
    expect(kindFromName("notes.txt")).toBeNull();
  });
});
