/**
 * Docs currency (I14): the handbook command catalog names every registered
 * command. Regenerate it when this fails (see docs/handbook/command-catalog.md
 * header) — never delete a command from the docs to make it pass.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";

const CATALOG = import.meta.glob("/docs/handbook/command-catalog.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("handbook command catalog", () => {
  it("names every registered command", () => {
    const md = Object.values(CATALOG)[0];
    expect(md, "docs/handbook/command-catalog.md must exist").toBeTruthy();
    const bus = createCommandBus();
    registerCoreCommands(bus);
    const names = bus.listCommands().map((d) => d.name);
    const missing = names.filter((n) => !md.includes(`\`${n}\``));
    expect(missing).toEqual([]);
    expect(md).toContain(`_${names.length} commands.`);
  });
});
