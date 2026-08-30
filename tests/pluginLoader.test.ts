/**
 * Phase 8 gate — the installed-plugins story.
 * Part 1 (Task 1): the persisted state store (`broll-kernel` → `plugins`).
 * Later tasks append: discovery/consent/enable-disable/reload (Task 3),
 * install (folder/zip with zip-slip guards) and uninstall (Task 4), the
 * storm-theme example fixture end-to-end (Task 7).
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { closeKernelDb } from "../src/kernel/services/kernelDb";
import { createIdbPluginStatePersistence, type InstalledRecord } from "../src/kernel/services/pluginStateIdb";

const rec = (over: Partial<InstalledRecord> = {}): InstalledRecord => ({
  id: "storm-theme",
  version: "1.0.0",
  enabled: false,
  consentedVersion: null,
  declinedVersion: null,
  installedAt: 1725000000000,
  tombstone: false,
  ...over,
});

describe("installed-plugin state persistence (broll-kernel v3, plugins store)", () => {
  afterEach(async () => {
    await closeKernelDb();
    indexedDB.deleteDatabase("broll-kernel");
  });

  it("round-trips put/getAll/delete keyed by the plugin id", async () => {
    const state = createIdbPluginStatePersistence();
    expect(await state.getAll()).toEqual([]);
    await state.put(rec());
    await state.put(rec({ id: "weather-gen", enabled: true, consentedVersion: "1.0.0" }));
    const all = await state.getAll();
    expect(all.map((r) => r.id).sort()).toEqual(["storm-theme", "weather-gen"]);
    // put with the same id overwrites, never duplicates
    await state.put(rec({ enabled: true, consentedVersion: "1.0.0" }));
    const again = await state.getAll();
    expect(again).toHaveLength(2);
    expect(again.find((r) => r.id === "storm-theme")).toMatchObject({ enabled: true, consentedVersion: "1.0.0" });
    await state.delete("weather-gen");
    expect((await state.getAll()).map((r) => r.id)).toEqual(["storm-theme"]);
  });

  it("survives a restart (a fresh persistence over the same database sees the records)", async () => {
    await createIdbPluginStatePersistence().put(rec({ declinedVersion: "1.0.0" }));
    await closeKernelDb();
    const later = createIdbPluginStatePersistence();
    expect(await later.getAll()).toEqual([rec({ declinedVersion: "1.0.0" })]);
  });
});
