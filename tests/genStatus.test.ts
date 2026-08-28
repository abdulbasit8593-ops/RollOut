import { describe, expect, it } from "vitest";
import { genStatusPresentation } from "../src/canvas/nodes/genStatus";

describe("genStatusPresentation", () => {
  it("cancelled is a calm, non-error state with its own class", () => {
    const p = genStatusPresentation("cancelled");
    expect(p.kind).toBe("cancelled");
    expect(p.isError).toBe(false);
    expect(p.label).toBe("Cancelled");
    expect(p.className).toContain("gencancel");
    expect(p.spin).toBe(false);
  });

  it("keeps the four existing states' labels and classes", () => {
    expect(genStatusPresentation("queued")).toMatchObject({ kind: "queued", label: "Queued", className: "asset-card genimg generating queued", spin: false });
    expect(genStatusPresentation("generating")).toMatchObject({ kind: "generating", label: "Generating…", spin: true });
    expect(genStatusPresentation("failed", "NETWORK: x")).toMatchObject({ kind: "failed", label: "Failed", isError: true, className: "asset-card genimg genfail" });
    expect(genStatusPresentation("ready")).toMatchObject({ kind: "ready", className: "asset-card genimg" });
  });
});
