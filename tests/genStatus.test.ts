import { describe, expect, it } from "vitest";
import { genStatusPresentation } from "../src/canvas/nodes/genStatus";
import { GEN_STATUSES } from "../src/kernel/protocol/status";

describe("genStatusPresentation", () => {
  it("cancelled is a calm, non-error state with its own class and the ban icon", () => {
    expect(genStatusPresentation("cancelled")).toEqual({
      kind: "cancelled",
      label: "Cancelled",
      className: "asset-card genimg gencancel",
      icon: "ban",
      isError: false,
    });
  });

  it("pins the other four states exactly", () => {
    expect(genStatusPresentation("queued")).toEqual({ kind: "queued", label: "Queued", className: "asset-card genimg generating queued", icon: "clock", isError: false });
    expect(genStatusPresentation("generating")).toEqual({ kind: "generating", label: "Generating…", className: "asset-card genimg generating", icon: "spinner", isError: false });
    expect(genStatusPresentation("failed")).toEqual({ kind: "failed", label: "Failed", className: "asset-card genimg genfail", icon: "alert", isError: true });
    expect(genStatusPresentation("ready")).toEqual({ kind: "ready", label: "", className: "asset-card genimg", icon: null, isError: false });
  });

  it("covers every card word the kernel defines", () => {
    for (const s of GEN_STATUSES) expect(genStatusPresentation(s).kind).toBe(s);
  });
});
