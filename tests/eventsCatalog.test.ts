/**
 * Docs currency (I14): the handbook event catalog names every event in
 * EVENT_NAMES — the same drift guard the command catalog has. Regenerate the
 * table row when this fails; never trim EVENT_NAMES to make it pass.
 */
import { describe, expect, it } from "vitest";
import { EVENT_NAMES } from "../src/kernel/protocol/events";

const CATALOG = import.meta.glob("/docs/handbook/events.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("handbook event catalog", () => {
  it("names every event in EVENT_NAMES", () => {
    const md = Object.values(CATALOG)[0];
    expect(md, "docs/handbook/events.md must exist").toBeTruthy();
    const missing = EVENT_NAMES.filter((n) => !md.includes(`\`${n}\``));
    expect(missing).toEqual([]);
  });
});
