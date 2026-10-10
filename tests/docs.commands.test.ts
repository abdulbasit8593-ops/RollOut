/**
 * FP2-2 — the Documents tab as commands: an agent builds a script through the
 * bus alone (create → groups → lines → MARK A B-ROLL by its words → assign a
 * clip → read it back), the error codes are honest, the text importer
 * structures HOOK / BODY headers, and the UI-only commands are not agent
 * visible. Headless: fake-indexeddb, no DOM.
 */
import "fake-indexeddb/auto";
import { beforeAll, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { useProjects } from "../src/projects/projectsStore";
import { useDocs } from "../src/docs/docsStore";
import { rangeFor } from "../src/commands/defs/docs";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const ok = async <T,>(name: string, params: unknown): Promise<T> => {
  const r = await bus.dispatch(name, params);
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.value as T;
};
const fail = async (name: string, params: unknown) => {
  const r = await bus.dispatch(name, params);
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
};

beforeAll(() => {
  useProjects.setState({ activeId: "p_docs" } as never);
});

describe("an agent writes a script through docs.*", () => {
  it("create → addGroup → addLine → markBroll by words → get → overlap refused → unmark; assignClip needs the Library plugin", async () => {
    expect(await ok("docs.list", {})).toEqual([]);
    expect((await fail("docs.get", {})).code).toBe("NOT_FOUND");
    const { docId } = await ok<{ docId: string }>("docs.create", { name: "Launch script" });
    expect((await fail("docs.create", {})).code).toBe("EXISTS");
    const { groupId } = await ok<{ groupId: string }>("docs.addGroup", { docId, kind: "hook" });
    const { lineId } = await ok<{ lineId: string }>("docs.addLine", { docId, groupId, text: "We shot the golden hour twice, the golden hour never waits." });
    expect((await fail("docs.addLine", { docId, groupId, text: "   " })).code).toBe("BAD_PARAMS");

    const mark = await ok<{ markId: string; start: number; end: number; text: string }>("docs.markBroll", { docId, lineId, text: "golden hour", occurrence: 2 });
    expect(mark.text).toBe("golden hour");
    expect(mark.start).toBe("We shot the golden hour twice, the ".length);
    const second = await ok<{ markId: string }>("docs.markBroll", { docId, lineId, text: "NEVER WAITS" }); // case-insensitive fallback
    expect((await fail("docs.markBroll", { docId, lineId, text: "hour never" })).code).toBe("BAD_PARAMS"); // overlaps both
    expect((await fail("docs.markBroll", { docId, lineId, text: "moonlight" })).code).toBe("NOT_FOUND");

    const doc = await ok<{ groups: { id: string; kind: string; lines: { id: string; index: string; text: string; brolls: { id: string; text: string; clipItemId?: string }[] }[] }[] }>("docs.get", { docId });
    expect(doc.groups[0].id).toBe(groupId);
    expect(doc.groups[0].lines[0].index).toBe("H1-L1");
    expect(doc.groups[0].lines[0].brolls.map((m) => m.text)).toEqual(["golden hour", "never waits"]);

    expect((await fail("docs.assignClip", { docId, lineId, markId: mark.markId, itemId: "br_x" })).code).toBe("NOT_AVAILABLE"); // the Library plugin is off in this test
    await ok("docs.assignClip", { docId, lineId, markId: mark.markId, itemId: null });
    await ok("docs.setActiveBroll", { lineId, markId: second.markId });
    expect(useDocs.getState().activeBroll).toEqual({ lineId, markId: second.markId });
    await ok("docs.setActiveBroll", { lineId: null });
    expect(useDocs.getState().activeBroll).toBeNull();

    await ok("docs.unmarkBroll", { docId, lineId, markId: second.markId });
    expect((await fail("docs.unmarkBroll", { docId, lineId, markId: second.markId })).code).toBe("NOT_FOUND");
    const after = await ok<{ groups: { lines: { brolls: unknown[] }[] }[] }>("docs.get", { docId });
    expect(after.groups[0].lines[0].brolls).toHaveLength(1);
  });

  it("splitGroup cuts a paragraph before a line into a new group of the same kind; moveLine carries a line (marks and all) into another group at a position — with honest codes (2026-10-11)", async () => {
    const list = await ok<{ docId: string }[]>("docs.list", {});
    const docId = list[0].docId;
    const { groupId } = await ok<{ groupId: string }>("docs.addGroup", { docId, kind: "paragraph" });
    const ids: string[] = [];
    for (const text of ["one scene opens", "two keeps going", "three turns", "four ends"]) ids.push((await ok<{ lineId: string }>("docs.addLine", { docId, groupId, text })).lineId);
    await ok("docs.markBroll", { docId, lineId: ids[2], text: "turns" });
    expect((await fail("docs.splitGroup", { docId, groupId, atLineId: ids[0] })).code).toBe("BAD_PARAMS"); // the first line: the old group would be empty
    expect((await fail("docs.splitGroup", { docId, groupId, atLineId: "line_nope" })).code).toBe("NOT_FOUND");
    const split = await ok<{ groupId: string; lines: number }>("docs.splitGroup", { docId, groupId, atLineId: ids[2] });
    expect(split.lines).toBe(2);
    let doc = await ok<{ groups: { id: string; kind: string; lines: { id: string; text: string; brolls: unknown[] }[] }[] }>("docs.get", { docId });
    const gi = doc.groups.findIndex((g) => g.id === groupId);
    expect(doc.groups[gi].lines.map((l) => l.text)).toEqual(["one scene opens", "two keeps going"]);
    expect(doc.groups[gi + 1]).toMatchObject({ id: split.groupId, kind: "paragraph" }); // right after the old one, the same kind
    expect(doc.groups[gi + 1].lines.map((l) => l.text)).toEqual(["three turns", "four ends"]);
    expect(doc.groups[gi + 1].lines[0].brolls).toHaveLength(1); // the mark travelled
    expect((await fail("docs.moveLine", { docId, lineId: ids[3], toGroupId: "grp_nope" })).code).toBe("NOT_FOUND");
    const moved = await ok<{ groupId: string; index: number }>("docs.moveLine", { docId, lineId: ids[3], toGroupId: groupId, index: 0 });
    expect(moved).toEqual({ groupId, index: 0 });
    const toEnd = await ok<{ groupId: string; index: number }>("docs.moveLine", { docId, lineId: ids[2], toGroupId: groupId });
    expect(toEnd.index).toBe(3);
    doc = await ok("docs.get", { docId });
    expect(doc.groups[gi].lines.map((l) => l.text)).toEqual(["four ends", "one scene opens", "two keeps going", "three turns"]);
    expect(doc.groups[gi].lines[3].brolls).toHaveLength(1);
    expect(doc.groups[gi + 1].lines).toEqual([]); // the new group is empty now (docs.deleteGroup removes it)
    await ok("docs.deleteGroup", { docId, groupId: split.groupId });
    await ok("docs.deleteGroup", { docId, groupId });
  });

  it("text, split, merge, duration, model, extras, master prompts, rename, word range — with honest codes", async () => {
    const list = await ok<{ docId: string }[]>("docs.list", {});
    const docId = list[0].docId;
    const { groupId } = await ok<{ groupId: string }>("docs.addGroup", { docId, kind: "paragraph" });
    const { lineId } = await ok<{ lineId: string }>("docs.addLine", { docId, groupId, text: "First half and second half" });
    const split = await ok<{ headId: string; tailId: string }>("docs.splitLine", { docId, lineId, offset: "First half".length });
    expect(split.headId).toBe(lineId);
    let doc = await ok<{ groups: { id: string; lines: { id: string; text: string; durationSec: number; model: string; leftExtras: string[] }[] }[] }>("docs.get", { docId });
    const para = doc.groups.find((g) => g.id === groupId)!;
    expect(para.lines.map((l) => l.text)).toEqual(["First half", "and second half"]);
    expect((await fail("docs.mergeLine", { docId, lineId, direction: "up" })).code).toBe("BAD_PARAMS"); // first of its group
    await ok("docs.mergeLine", { docId, lineId, direction: "down" });
    doc = await ok("docs.get", { docId });
    expect(doc.groups.find((g) => g.id === groupId)!.lines.map((l) => l.text)).toEqual(["First half and second half"]);

    expect((await fail("docs.setLineDuration", { docId, lineId, durationSec: 10 })).code).toBe("BAD_PARAMS"); // veo-3.1 has no 10
    await ok("docs.setLineModel", { docId, lineId, model: "omni" });
    await ok("docs.setLineDuration", { docId, lineId, durationSec: 10 });
    await ok("docs.addExtra", { docId, lineId, side: "left", word: "slowly" });
    expect((await fail("docs.removeExtra", { docId, lineId, side: "left", word: "quickly" })).code).toBe("NOT_FOUND");
    await ok("docs.setLineText", { docId, lineId, text: "Second half only" });
    doc = await ok("docs.get", { docId });
    const line = doc.groups.find((g) => g.id === groupId)!.lines[0];
    expect(line).toMatchObject({ text: "Second half only", model: "omni", durationSec: 10, leftExtras: ["slowly"] });
    await ok("docs.removeExtra", { docId, lineId, side: "left", word: "slowly" });

    const { mpId } = await ok<{ mpId: string }>("docs.addMasterPrompt", { docId, name: "Studio look", text: "soft light", voice: "he" });
    expect((await fail("docs.setMasterPrompt", { docId, mpId, patch: { colour: "red" } })).code).toBe("BAD_PARAMS"); // strict
    await ok("docs.setMasterPrompt", { docId, mpId, patch: { voice: "she" } });
    await ok("docs.rename", { docId, name: "Launch script v2" });
    expect((await fail("docs.setWordRange", { docId, wordMin: 20, wordMax: 10 })).code).toBe("BAD_PARAMS");
    await ok("docs.setWordRange", { docId, wordMin: 10, wordMax: 20 });
    const full = await ok<{ name: string; wordMin: number; wordMax: number; masterPrompts: { id: string; name: string; voice: string; text: string }[] }>("docs.get", { docId });
    expect(full).toMatchObject({ name: "Launch script v2", wordMin: 10, wordMax: 20 });
    expect(full.masterPrompts).toEqual([{ id: mpId, name: "Studio look", voice: "she", text: "soft light" }]);
    await ok("docs.deleteMasterPrompt", { docId, mpId });
    await ok("docs.deleteLine", { docId, lineId });
    await ok("docs.deleteGroup", { docId, groupId });
    expect((await fail("docs.deleteGroup", { docId, groupId })).code).toBe("NOT_FOUND");
  });

  it("importText replaces the content and structures HOOK / BODY headers; the UI-only commands are not agent visible", async () => {
    const r = await ok<{ docId: string; hooks: number; paragraphs: number; lines: number }>("docs.importText", { name: "Imported", text: "HOOK\nA bold opening line.\nBODY\nThe first paragraph.\nThe second paragraph." });
    expect(r.hooks).toBe(1);
    expect(r.paragraphs).toBe(1);
    expect(r.lines).toBe(3);
    const doc = await ok<{ name: string; groups: { kind: string; lines: { text: string }[] }[] }>("docs.get", {});
    expect(doc.name).toBe("Imported");
    expect(doc.groups.map((g) => g.kind)).toEqual(["hook", "paragraph"]);
    for (const [name, visible] of [["docs.delete", false], ["docs.aiStructure", false], ["docs.exportJson", false], ["docs.markBroll", true], ["docs.get", true]] as const) {
      expect(bus.getSpec(name)?.agentVisible, name).toBe(visible);
    }
  });
});

describe("rangeFor (pure)", () => {
  const line = { id: "l", text: "one two one two", brolls: [], leftExtras: [], rightExtras: [], durationSec: 8, model: "veo-3.1" as const };
  it("finds the n-th occurrence, falls back case-insensitively, validates offsets", () => {
    expect(rangeFor(line, { text: "one" })).toEqual({ start: 0, end: 3 });
    expect(rangeFor(line, { text: "one", occurrence: 2 })).toEqual({ start: 8, end: 11 });
    expect(rangeFor(line, { text: "TWO" })).toEqual({ start: 4, end: 7 });
    expect(rangeFor(line, { start: 4, end: 7 })).toEqual({ start: 4, end: 7 });
    expect(() => rangeFor(line, { start: 7, end: 4 })).toThrow();
    expect(() => rangeFor(line, { text: "three" })).toThrow();
    expect(() => rangeFor(line, {})).toThrow();
  });
});
