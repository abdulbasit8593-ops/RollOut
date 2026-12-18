/**
 * The Brief tab as commands (FP2-2): every user action of the tab —
 * importing text, groups, lines, the text of a line, MARKING A B-ROLL,
 * assigning a Library clip, durations, models, extra words, master prompts —
 * is a `docs.*` command an agent can dispatch and the UI dispatches too (I18).
 * The docs store keeps no undo history (a recorded limit), so every command is
 * `undo: "none"`. Three older docs commands live in bridges.ts
 * (setMasterPromptText, printJson, buildCanvases). Reads return ids so an agent
 * can address a line or a mark on the next call.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { reg } from "../define";
import { useDocs } from "../../docs/docsStore";
import { buildIndexes, documentJson } from "../../docs/docsCore";
import { MODEL_DURATIONS, type DocEntry, type DocGroup, type DocLine, type DocModel, type KitDocumentData, type MasterPrompt } from "../../docs/types";
import { libraryAccess } from "../../state/libraryAccess";
import { useProjects } from "../../projects/projectsStore";
import { downloadJson } from "../../utils/download";

const docId = z.string().optional().describe("document id; the selected document when omitted");
const lineId = z.string().describe("line id (docs.get lists them)");
const groupId = z.string().describe("group id (a hook or a paragraph; docs.get lists them)");
const side = z.enum(["left", "right"]).describe("extra words before (left) or after (right) the line");
// the script models come from the Documents vocabulary (MODEL_DURATIONS), never spelled here (I15)
const MODELS = Object.keys(MODEL_DURATIONS) as [DocModel, ...DocModel[]];
const ModelSchema = z.enum(MODELS).describe(`the video model this line is meant for: ${MODELS.join(" | ")}`);

const LineShape = z.object({
  id: z.string(),
  index: z.string().describe('"H1-L2" — hook 1, line 2'),
  text: z.string(),
  durationSec: z.number(),
  model: ModelSchema,
  leftExtras: z.array(z.string()),
  rightExtras: z.array(z.string()),
  brolls: z.array(z.object({ id: z.string(), start: z.number(), end: z.number(), text: z.string(), clipItemId: z.string().optional(), clipName: z.string().optional() })),
});
const DocShape = z.object({
  docId: z.string(),
  name: z.string(),
  projectId: z.string().optional(),
  wordMin: z.number(),
  wordMax: z.number(),
  groups: z.array(z.object({ id: z.string(), kind: z.enum(["hook", "paragraph"]), lines: z.array(LineShape) })),
  masterPrompts: z.array(z.object({ id: z.string(), name: z.string(), voice: z.enum(["he", "she"]), text: z.string() })),
});

async function resolveDoc(id?: string): Promise<DocEntry> {
  await useDocs.getState().init();
  const s = useDocs.getState();
  const key = id ?? s.selectedId ?? Object.values(s.docs).find((d) => d.projectId === useProjects.getState().activeId)?.id;
  const doc = key ? s.docs[key] : undefined;
  if (!doc) throw new KernelError("NOT_FOUND", id ? `No document "${id}".` : "This project has no document yet.", "docs.list shows the documents; docs.create or docs.importText makes one.");
  return doc;
}

function findLine(doc: DocEntry, id: string): { group: DocGroup; line: DocLine } {
  for (const group of doc.groups) {
    const line = group.lines.find((l) => l.id === id);
    if (line) return { group, line };
  }
  throw new KernelError("NOT_FOUND", `Document "${doc.name}" has no line "${id}".`, "docs.get lists the line ids.");
}

function findGroup(doc: DocEntry, id: string): DocGroup {
  const group = doc.groups.find((g) => g.id === id);
  if (!group) throw new KernelError("NOT_FOUND", `Document "${doc.name}" has no group "${id}".`, "docs.get lists the group ids.");
  return group;
}

function fresh(doc: DocEntry): DocEntry {
  return useDocs.getState().docs[doc.id] ?? doc;
}

export function viewOf(doc: DocEntry): z.infer<typeof DocShape> {
  const idx = buildIndexes(doc.groups);
  return {
    docId: doc.id,
    name: doc.name,
    projectId: doc.projectId,
    wordMin: doc.wordMin,
    wordMax: doc.wordMax,
    groups: doc.groups.map((g) => ({
      id: g.id,
      kind: g.kind,
      lines: g.lines.map((l) => ({
        id: l.id,
        index: idx.get(l.id)?.full ?? "?",
        text: l.text,
        durationSec: l.durationSec,
        model: l.model,
        leftExtras: l.leftExtras,
        rightExtras: l.rightExtras,
        brolls: l.brolls.map((m) => ({ id: m.id, start: m.start, end: m.end, text: m.text, clipItemId: m.clip?.itemId, clipName: m.clip?.name })),
      })),
    })),
    masterPrompts: doc.masterPrompts.map((m) => ({ id: m.id, name: m.name, voice: m.voice, text: m.text })),
  };
}

/** the character range a mark request names: explicit offsets, or the n-th occurrence of a text (case-sensitive first, then case-insensitive) */
export function rangeFor(line: DocLine, p: { text?: string; occurrence?: number; start?: number; end?: number }): { start: number; end: number } {
  if (p.start !== undefined && p.end !== undefined) {
    if (!(p.end > p.start) || p.start < 0 || p.end > line.text.length) throw new KernelError("BAD_PARAMS", "The range must lie inside the line with end after start.", `The line has ${line.text.length} characters.`);
    return { start: p.start, end: p.end };
  }
  const needle = (p.text ?? "").trim();
  if (!needle) throw new KernelError("BAD_PARAMS", "Pass the text to mark, or start + end offsets.", 'e.g. { lineId, text: "golden hour" }');
  const nth = Math.max(1, p.occurrence ?? 1);
  const find = (hay: string, n: string) => {
    let from = 0;
    for (let i = 1; ; i++) {
      const at = hay.indexOf(n, from);
      if (at === -1) return -1;
      if (i === nth) return at;
      from = at + n.length;
    }
  };
  let at = find(line.text, needle);
  if (at === -1) at = find(line.text.toLowerCase(), needle.toLowerCase());
  if (at === -1) throw new KernelError("NOT_FOUND", `"${needle}" is not in that line${nth > 1 ? ` ${nth} times` : ""}.`, `The line reads: ${line.text}`);
  return { start: at, end: at + needle.length };
}

const overlaps = (line: DocLine, s: number, e: number) => line.brolls.some((m) => s < m.end && e > m.start);

export function registerDocsCommands(bus: CommandBus): void {
  const base = { undo: "none" as const, availableWhen: "projectOpen" as const, agentVisible: true };

  reg(
    bus,
    {
      name: "docs.list",
      risk: "read",
      title: "List documents",
      description: "The documents of the open project: id, name and counts. A project has one script document.",
      params: z.object({}),
      result: z.array(z.object({ docId: z.string(), name: z.string(), groups: z.number(), lines: z.number(), brolls: z.number(), selected: z.boolean() })),
      ...base,
    },
    async () => {
      await useDocs.getState().init();
      const s = useDocs.getState();
      const pid = useProjects.getState().activeId;
      return Object.values(s.docs)
        .filter((d) => d.projectId === pid)
        .map((d) => ({ docId: d.id, name: d.name, groups: d.groups.length, lines: d.groups.reduce((n, g) => n + g.lines.length, 0), brolls: d.groups.reduce((n, g) => n + g.lines.reduce((m, l) => m + l.brolls.length, 0), 0), selected: d.id === s.selectedId }));
    },
  );

  reg(
    bus,
    {
      name: "docs.get",
      risk: "read",
      title: "Read a document",
      description: "The whole script with every id an agent needs: groups (hooks / paragraphs), lines with their H1-L2 index, text, duration, model, extra words, and each B-roll mark with its character range and assigned clip.",
      params: z.object({ docId }),
      result: DocShape,
      ...base,
    },
    async ({ docId: id }) => viewOf(await resolveDoc(id)),
  );

  reg(
    bus,
    {
      name: "docs.create",
      risk: "change",
      title: "Create a blank document",
      description: "Start the project's script document (empty; add groups and lines next). Refuses when the project already has one.",
      params: z.object({ name: z.string().trim().min(1).optional().describe('defaults to "Untitled script"') }),
      result: z.object({ docId: z.string() }),
      ...base,
    },
    async ({ name }) => {
      await useDocs.getState().init();
      const pid = useProjects.getState().activeId;
      const existing = Object.values(useDocs.getState().docs).find((d) => d.projectId === pid);
      if (existing) throw new KernelError("EXISTS", `This project already has the document "${existing.name}".`, "A project holds one script; edit it, or docs.importText replaces its content.");
      useDocs.getState().createBlankDocument();
      const doc = Object.values(useDocs.getState().docs).find((d) => d.projectId === pid);
      if (!doc) throw new KernelError("INTERNAL", "The document was not created.", "Open a project first.");
      if (name) useDocs.getState().updateDoc(doc.id, { name });
      return { docId: doc.id };
    },
  );

  reg(
    bus,
    {
      name: "docs.importText",
      risk: "change",
      title: "Import a script from text",
      description: "Replace the project document's content with this text — one paragraph per line; lines reading HOOK / BODY (or Hook 1, Paragraph 2 …) become the structure, as a .txt upload does. Master prompts and the document id survive; every existing line, mark and clip is replaced.",
      params: z.object({ name: z.string().trim().min(1).describe("the script's name"), text: z.string().min(1).describe("the script, one paragraph per line") }),
      result: z.object({ docId: z.string(), hooks: z.number(), paragraphs: z.number(), lines: z.number() }),
      ...base,
    },
    async ({ name, text }) => {
      await useDocs.getState().init();
      useDocs.getState().importText(name, text);
      const doc = await resolveDoc();
      const hooks = doc.groups.filter((g) => g.kind === "hook").length;
      return { docId: doc.id, hooks, paragraphs: doc.groups.length - hooks, lines: doc.groups.reduce((n, g) => n + g.lines.length, 0) };
    },
  );

  const KitBrollMarkParam = z.object({
    id: z.string().describe("unique mark id"),
    start: z.number().int().min(0).describe("start character offset in the line"),
    end: z.number().int().min(0).describe("end character offset in the line"),
    text: z.string().describe("marked substring"),
    spanId: z.string().optional().describe("source kit span id"),
    kind: z.string().optional().describe("span kind such as broll, hook, or avatar"),
    status: z.string().optional().describe("span production status"),
    title: z.string().optional().describe("short span title"),
    thinking: z.string().optional().describe("notes and reasoning for the span"),
  });
  const KitLineParam = z.object({
    id: z.string().describe("unique line id"),
    text: z.string().describe("spoken line text"),
    brolls: z.array(KitBrollMarkParam).describe("B-roll marks mapped from kit spans"),
    leftExtras: z.array(z.string()).describe("leading extra words before the line"),
    rightExtras: z.array(z.string()).describe("trailing extra words after the line"),
    durationSec: z.number().describe("clip duration in seconds"),
    model: ModelSchema,
  });
  const KitGroupParam = z.object({
    id: z.string().describe("unique group id"),
    kind: z.enum(["hook", "paragraph"]).describe("whether the group is a hook or a body paragraph"),
    label: z.string().optional().describe("optional display label from the kit section"),
    lines: z.array(KitLineParam).describe("lines belonging to this group"),
  });
  const KitMasterPromptParam = z.object({
    id: z.string().describe("unique master prompt id"),
    name: z.string().describe("display name of the master prompt"),
    text: z.string().describe("master prompt text"),
    voice: z.enum(["he", "she"]).describe("narrator pronoun: he or she"),
  });

  reg(
    bus,
    {
      name: "docs.importKitDoc",
      risk: "change",
      title: "Import a kit document",
      description: "Create or replace a project's script document with structured groups, B-roll marks, optional master prompts, and the full Kit brief payload (spans, instructions, analysis, final edit status, revisions, reference scenes, and external sources). Works from the project gate when projectId is passed.",
      params: z.object({
        projectId: z.string().optional().describe("target project id; defaults to the currently open project"),
        name: z.string().trim().min(1).describe("document display name"),
        source: z.array(z.string()).describe("raw source lines of the script in document order"),
        groups: z.array(KitGroupParam).describe("structured hook and paragraph groups with lines and B-roll marks"),
        masterPrompts: z.array(KitMasterPromptParam).optional().describe("optional master prompts such as performance direction"),
        kit: z
          .object({
            schema: z.literal("rollout-kit/1").describe("kit document payload schema identifier"),
            slug: z.string().min(1).describe("kit folder slug"),
            title: z.string().describe("kit title"),
            script: z.string().describe("full raw script text"),
            spans: z.array(z.record(z.string(), z.unknown())).describe("annotated document spans with references and frames"),
          })
          .passthrough()
          .describe("full KitDocumentData payload for the Kit brief sub-tab"),
      }),
      result: z.object({ docId: z.string().describe("created or updated document id") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ projectId, name, source, groups, masterPrompts, kit }) => {
      const targetProjectId = projectId ?? useProjects.getState().activeId ?? undefined;
      if (!targetProjectId) {
        throw new KernelError("BAD_PARAMS", "Pass a projectId or open a project first.", "Each document belongs to a project.");
      }
      const id = await useDocs.getState().importKitDoc({
        projectId: targetProjectId,
        name,
        source,
        groups: groups as DocGroup[],
        masterPrompts: masterPrompts as MasterPrompt[] | undefined,
        kit: kit as unknown as KitDocumentData,
      });
      return { docId: id };
    },
  );

  reg(
    bus,
    {
      name: "docs.updateKitInstructions",
      risk: "change",
      title: "Update kit standing instructions",
      description: "Save edited standing instructions (imported from claude_instructions.md) on a project document's Kit brief payload.",
      params: z.object({
        docId,
        text: z.string().describe("updated standing instructions markdown text"),
      }),
      ...base,
    },
    async ({ docId: id, text }) => {
      const doc = await resolveDoc(id);
      if (!doc.kit) {
        throw new KernelError("BAD_PARAMS", `Document "${doc.name}" is not linked to an imported kit.`, "Import a kit first.");
      }
      useDocs.getState().updateKitInstructions(doc.id, text);
    },
  );

  reg(
    bus,
    {
      name: "docs.rename",
      risk: "change",
      title: "Rename a document",
      description: "Set the document's name.",
      params: z.object({ docId, name: z.string().trim().min(1).describe("the new name") }),
      ...base,
    },
    async ({ docId: id, name }) => {
      const doc = await resolveDoc(id);
      useDocs.getState().updateDoc(doc.id, { name });
    },
  );

  reg(
    bus,
    {
      name: "docs.setWordRange",
      risk: "change",
      title: "Set the word-count range",
      description: "The two-way word slider: lines over wordMin turn orange, over wordMax red.",
      params: z.object({ docId, wordMin: z.number().int().min(1).max(40), wordMax: z.number().int().min(1).max(40) }),
      ...base,
    },
    async ({ docId: id, wordMin, wordMax }) => {
      if (!(wordMax > wordMin)) throw new KernelError("BAD_PARAMS", "wordMax must be above wordMin.", `${wordMin} … ${wordMax}`);
      const doc = await resolveDoc(id);
      useDocs.getState().updateDoc(doc.id, { wordMin, wordMax });
    },
  );

  reg(
    bus,
    {
      name: "docs.addGroup",
      risk: "change",
      title: "Add a hook or paragraph",
      description: "Append an empty group (a hook or a paragraph block) to the document and focus it.",
      params: z.object({ docId, kind: z.enum(["hook", "paragraph"]) }),
      result: z.object({ groupId: z.string() }),
      ...base,
    },
    async ({ docId: id, kind }) => {
      const doc = await resolveDoc(id);
      useDocs.getState().addGroup(doc.id, kind);
      const g = fresh(doc).groups.at(-1);
      if (!g) throw new KernelError("INTERNAL", "The group was not added.", "");
      return { groupId: g.id };
    },
  );

  reg(
    bus,
    {
      name: "docs.deleteGroup",
      risk: "change",
      title: "Delete a hook or paragraph",
      description: "Remove a group with every line in it (the source paragraphs it used become available again).",
      params: z.object({ docId, groupId }),
      ...base,
    },
    async ({ docId: id, groupId: gid }) => {
      const doc = await resolveDoc(id);
      findGroup(doc, gid);
      useDocs.getState().deleteGroup(doc.id, gid);
    },
  );

  reg(
    bus,
    {
      name: "docs.addLine",
      risk: "change",
      title: "Add a line",
      description: "Append one line of script to a group.",
      params: z.object({ docId, groupId, text: z.string().trim().min(1).describe("the line's text") }),
      result: z.object({ lineId: z.string() }),
      ...base,
    },
    async ({ docId: id, groupId: gid, text }) => {
      const doc = await resolveDoc(id);
      findGroup(doc, gid);
      useDocs.getState().addManualLine(doc.id, gid, text);
      const line = findGroup(fresh(doc), gid).lines.at(-1);
      if (!line) throw new KernelError("INTERNAL", "The line was not added.", "");
      return { lineId: line.id };
    },
  );

  reg(
    bus,
    {
      name: "docs.deleteLine",
      risk: "change",
      title: "Delete a line",
      description: "Remove one line (and its B-roll marks).",
      params: z.object({ docId, lineId }),
      ...base,
    },
    async ({ docId: id, lineId: lid }) => {
      const doc = await resolveDoc(id);
      const { group } = findLine(doc, lid);
      useDocs.getState().deleteLine(doc.id, group.id, lid);
    },
  );

  reg(
    bus,
    {
      name: "docs.setLineText",
      risk: "change",
      title: "Set a line's text",
      description: "Replace the text of a line. Its B-roll marks are re-found by their words; a mark whose words are gone is dropped.",
      params: z.object({ docId, lineId, text: z.string().describe("the new text") }),
      result: z.object({ brolls: z.number().describe("marks that survived") }),
      ...base,
    },
    async ({ docId: id, lineId: lid, text }) => {
      const doc = await resolveDoc(id);
      findLine(doc, lid);
      useDocs.getState().updateLineText(doc.id, lid, text);
      return { brolls: findLine(fresh(doc), lid).line.brolls.length };
    },
  );

  reg(
    bus,
    {
      name: "docs.splitLine",
      risk: "change",
      title: "Split a line",
      description: "Cut a line in two at a character offset (Enter in the editor). A mark across the cut is dropped; the new line gets the tail.",
      params: z.object({ docId, lineId, offset: z.number().int().min(0).describe("characters from the start of the line") }),
      result: z.object({ headId: z.string(), tailId: z.string() }),
      ...base,
    },
    async ({ docId: id, lineId: lid, offset }) => {
      const doc = await resolveDoc(id);
      const { group, line } = findLine(doc, lid);
      if (offset > line.text.length) throw new KernelError("BAD_PARAMS", "The offset must fall inside the line.", `The line has ${line.text.length} characters.`);
      useDocs.getState().splitLine(doc.id, group.id, lid, offset);
      const lines = findGroup(fresh(doc), group.id).lines;
      const at = lines.findIndex((l) => l.id === lid);
      const tail = lines[at + 1];
      if (at === -1 || !tail) throw new KernelError("BAD_PARAMS", "Nothing to split there.", "Both halves would be empty.");
      return { headId: lid, tailId: tail.id };
    },
  );

  reg(
    bus,
    {
      name: "docs.mergeLine",
      risk: "change",
      title: "Merge a line with its neighbour",
      description: "Join a line with the previous one (up — Backspace at the start) or the next one (down — Delete at the end).",
      params: z.object({ docId, lineId, direction: z.enum(["up", "down"]) }),
      ...base,
    },
    async ({ docId: id, lineId: lid, direction }) => {
      const doc = await resolveDoc(id);
      const { group } = findLine(doc, lid);
      const at = group.lines.findIndex((l) => l.id === lid);
      if (direction === "up" && at === 0) throw new KernelError("BAD_PARAMS", "That is the first line of its group.", "Nothing above it to merge with.");
      if (direction === "down" && at === group.lines.length - 1) throw new KernelError("BAD_PARAMS", "That is the last line of its group.", "Nothing below it to merge with.");
      if (direction === "up") useDocs.getState().mergeLineUp(doc.id, group.id, lid);
      else useDocs.getState().mergeLineDown(doc.id, group.id, lid);
    },
  );

  // 2026-10-11 (the owner's MCP test): docs.importText puts the whole BODY into ONE paragraph, and nothing could move a line or
  // cut a group — an agent had to delete and re-add lines (losing their marks) to make real paragraphs
  reg(
    bus,
    {
      name: "docs.moveLine",
      risk: "change",
      title: "Move a line to another group",
      description: "Move one line into another hook or paragraph (its B-roll marks, extras, frames and settings travel with it) at a position — the end of the group when omitted. With docs.splitGroup, this is how the one BODY paragraph docs.importText makes becomes real paragraphs.",
      params: z.object({ docId, lineId, toGroupId: z.string().describe("the hook or paragraph it moves to (docs.get lists the group ids)"), index: z.number().int().min(0).optional().describe("position in the target group (0 = first); the end when omitted") }),
      result: z.object({ groupId: z.string(), index: z.number().describe("where the line landed") }),
      ...base,
    },
    async ({ docId: id, lineId: lid, toGroupId, index }) => {
      const doc = await resolveDoc(id);
      findLine(doc, lid);
      findGroup(doc, toGroupId);
      useDocs.getState().moveLine(doc.id, lid, toGroupId, index);
      return { groupId: toGroupId, index: findGroup(fresh(doc), toGroupId).lines.findIndex((l) => l.id === lid) };
    },
  );

  reg(
    bus,
    {
      name: "docs.splitGroup",
      risk: "change",
      title: "Split a hook or paragraph",
      description: "Cut a group in two before a line: that line and every line after it form a NEW group of the same kind, placed right after the old one. The way to turn the one BODY paragraph docs.importText makes into several paragraphs (each a scene of 2–4 lines, say).",
      params: z.object({ docId, groupId, atLineId: z.string().describe("the line that starts the new group (docs.get lists the line ids)") }),
      result: z.object({ groupId: z.string().describe("the new group's id"), lines: z.number().describe("lines it took") }),
      ...base,
    },
    async ({ docId: id, groupId: gid, atLineId }) => {
      const doc = await resolveDoc(id);
      const group = findGroup(doc, gid);
      const at = group.lines.findIndex((l) => l.id === atLineId);
      if (at === -1) throw new KernelError("NOT_FOUND", `Group "${gid}" has no line "${atLineId}".`, "docs.get lists each group's lines.");
      if (at === 0) throw new KernelError("BAD_PARAMS", "That is the group's first line — the old group would be empty.", "Name the second line or a later one; docs.moveLine moves a single line.");
      const made = useDocs.getState().splitGroup(doc.id, gid, atLineId);
      if (!made) throw new KernelError("INTERNAL", "The group was not split.", "");
      return { groupId: made, lines: group.lines.length - at };
    },
  );

  reg(
    bus,
    {
      name: "docs.markBroll",
      risk: "change",
      title: "Mark words as a B-roll",
      description: "Highlight a stretch of a line as a B-roll — the words a clip will cover. Name the TEXT (first occurrence unless occurrence says otherwise) or give start / end character offsets. Refuses a range that overlaps an existing mark.",
      params: z.object({
        docId,
        lineId,
        text: z.string().optional().describe("the words to mark, as they appear in the line"),
        occurrence: z.number().int().min(1).optional().describe("which occurrence of the text (1 = first)"),
        start: z.number().int().min(0).optional().describe("character offset (with end) instead of text"),
        end: z.number().int().min(0).optional(),
      }),
      result: z.object({ markId: z.string(), start: z.number(), end: z.number(), text: z.string() }),
      ...base,
    },
    async ({ docId: id, lineId: lid, ...p }) => {
      const doc = await resolveDoc(id);
      const { line } = findLine(doc, lid);
      const { start, end } = rangeFor(line, p);
      if (overlaps(line, start, end)) throw new KernelError("BAD_PARAMS", "That range overlaps an existing B-roll mark.", "docs.unmarkBroll the other mark first, or pick different words.");
      useDocs.getState().markBroll(doc.id, lid, start, end);
      const after = findLine(fresh(doc), lid).line;
      const mark = after.brolls.find((m) => m.start <= start && m.end >= end - 1 && !line.brolls.some((old) => old.id === m.id));
      if (!mark) throw new KernelError("BAD_PARAMS", "Nothing to mark there.", "The range holds no words.");
      return { markId: mark.id, start: mark.start, end: mark.end, text: mark.text };
    },
  );

  reg(
    bus,
    {
      name: "docs.unmarkBroll",
      risk: "change",
      title: "Remove a B-roll mark",
      description: "Un-highlight a B-roll mark (its assigned clip goes with it).",
      params: z.object({ docId, lineId, markId: z.string() }),
      ...base,
    },
    async ({ docId: id, lineId: lid, markId }) => {
      const doc = await resolveDoc(id);
      const { line } = findLine(doc, lid);
      if (!line.brolls.some((m) => m.id === markId)) throw new KernelError("NOT_FOUND", `Line "${lid}" has no mark "${markId}".`, "docs.get lists the marks.");
      useDocs.getState().unmarkBroll(doc.id, lid, markId);
    },
  );

  reg(
    bus,
    {
      name: "docs.assignClip",
      risk: "change",
      title: "Assign a Library clip to a B-roll",
      description: "Attach a Library item (by id) to a B-roll mark — what picking a clip in the Documents Library panel does; null clears it.",
      params: z.object({ docId, lineId, markId: z.string(), itemId: z.string().nullable().describe("a Library item id (br_…), or null to clear") }),
      ...base,
    },
    async ({ docId: id, lineId: lid, markId, itemId }) => {
      const doc = await resolveDoc(id);
      const { line } = findLine(doc, lid);
      if (!line.brolls.some((m) => m.id === markId)) throw new KernelError("NOT_FOUND", `Line "${lid}" has no mark "${markId}".`, "docs.get lists the marks.");
      let clip: { itemId: string; name: string; posterKey?: string } | null = null;
      if (itemId) {
        const lib = libraryAccess();
        if (!lib.present) throw new KernelError("NOT_AVAILABLE", "The Library plugin is switched off.", "Settings → Plugins → Library.");
        await lib.store.getState().init();
        const item = lib.store.getState().items[itemId];
        if (!item) throw new KernelError("NOT_FOUND", `No Library item "${itemId}".`, "Library item ids start with br_.");
        clip = { itemId: item.id, name: item.name, ...(item.posterKey ? { posterKey: item.posterKey } : {}) };
      }
      const s = useDocs.getState();
      if (s.selectedId !== doc.id) s.select(doc.id); // assignClip writes the selected document
      s.assignClip({ lineId: lid, markId }, clip);
    },
  );

  reg(
    bus,
    {
      name: "docs.setActiveBroll",
      risk: "change",
      title: "Point the Library at a B-roll",
      description: "Make one B-roll mark the active target (the next clip picked in the Library panel goes to it) and reveal its line; null clears the target.",
      params: z.object({ lineId: z.string().nullable(), markId: z.string().optional() }),
      ...base,
    },
    async ({ lineId: lid, markId }) => {
      const s = useDocs.getState();
      if (lid === null) {
        s.setActiveBroll(null);
        return;
      }
      if (!markId) throw new KernelError("BAD_PARAMS", "markId is required with a lineId.", "");
      const doc = await resolveDoc();
      const { line } = findLine(doc, lid);
      if (!line.brolls.some((m) => m.id === markId)) throw new KernelError("NOT_FOUND", `Line "${lid}" has no mark "${markId}".`, "docs.get lists the marks.");
      s.navToBroll(lid, markId);
    },
  );

  reg(
    bus,
    {
      name: "docs.setLineDuration",
      risk: "change",
      title: "Set a line's duration",
      description: `The seconds this line's clip should run — one of its model's options (${MODELS.map((m) => `${m}: ${MODEL_DURATIONS[m].join(" / ")}`).join("; ")}).`,
      params: z.object({ docId, lineId, durationSec: z.number().int().describe("seconds") }),
      ...base,
    },
    async ({ docId: id, lineId: lid, durationSec }) => {
      const doc = await resolveDoc(id);
      const { line } = findLine(doc, lid);
      const options = MODEL_DURATIONS[line.model];
      if (!options.includes(durationSec)) throw new KernelError("BAD_PARAMS", `${line.model} offers ${options.join(" / ")} seconds.`, `Got ${durationSec}.`);
      useDocs.getState().patchLine(doc.id, lid, (l) => ({ ...l, durationSec }));
    },
  );

  reg(
    bus,
    {
      name: "docs.setLineModel",
      risk: "change",
      title: "Set a line's model",
      description: `Which video model the line is meant for (${MODELS.join(" or ")}); the duration snaps to that model's options when needed.`,
      params: z.object({ docId, lineId, model: ModelSchema }),
      ...base,
    },
    async ({ docId: id, lineId: lid, model }) => {
      const doc = await resolveDoc(id);
      findLine(doc, lid);
      useDocs.getState().patchLine(doc.id, lid, (l) => {
        const options = MODEL_DURATIONS[model];
        return { ...l, model, durationSec: options.includes(l.durationSec) ? l.durationSec : options[0] };
      });
    },
  );

  reg(
    bus,
    {
      name: "docs.addExtra",
      risk: "change",
      title: "Add an extra word",
      description: "Attach an extra word before (left) or after (right) a line — the small chips the generator prompt gets around the line's text.",
      params: z.object({ docId, lineId, side, word: z.string().trim().min(1) }),
      ...base,
    },
    async ({ docId: id, lineId: lid, side: sd, word }) => {
      const doc = await resolveDoc(id);
      findLine(doc, lid);
      useDocs.getState().addExtra(doc.id, lid, sd, word);
    },
  );

  reg(
    bus,
    {
      name: "docs.removeExtra",
      risk: "change",
      title: "Remove an extra word",
      description: "Drop one extra word from a line's left or right side, by its word (first match) or by position.",
      params: z.object({ docId, lineId, side, word: z.string().optional(), at: z.number().int().min(0).optional().describe("0-based position instead of the word") }),
      ...base,
    },
    async ({ docId: id, lineId: lid, side: sd, word, at }) => {
      const doc = await resolveDoc(id);
      const { line } = findLine(doc, lid);
      const list = sd === "left" ? line.leftExtras : line.rightExtras;
      const index = at ?? (word !== undefined ? list.indexOf(word) : -1);
      if (index < 0 || index >= list.length) throw new KernelError("NOT_FOUND", `No such extra word on the ${sd} of that line.`, `It has: ${list.join(", ") || "none"}.`);
      useDocs.getState().removeExtra(doc.id, lid, sd, index);
    },
  );

  reg(
    bus,
    {
      name: "docs.addMasterPrompt",
      risk: "change",
      title: "Add a master prompt",
      description: "Add a master prompt to the document (the style / character text every line's prompt starts with) and open it.",
      params: z.object({ docId, name: z.string().trim().min(1).optional().describe("the prompt's name"), text: z.string().optional().describe("the master prompt text"), voice: z.enum(["he", "she"]).optional().describe("the narrator's pronoun: he | she") }),
      result: z.object({ mpId: z.string() }),
      ...base,
    },
    async ({ docId: id, name, text, voice }) => {
      const doc = await resolveDoc(id);
      useDocs.getState().addMasterPrompt(doc.id);
      const mp = fresh(doc).masterPrompts.at(-1);
      if (!mp) throw new KernelError("INTERNAL", "The master prompt was not added.", "");
      if (name || text !== undefined || voice) useDocs.getState().patchMasterPrompt(doc.id, mp.id, { ...(name ? { name } : {}), ...(text !== undefined ? { text } : {}), ...(voice ? { voice } : {}) });
      return { mpId: mp.id };
    },
  );

  reg(
    bus,
    {
      name: "docs.setMasterPrompt",
      risk: "change",
      title: "Edit a master prompt",
      description: "Change a master prompt's name, text or voice (he / she) — only the fields given change.",
      params: z.object({ docId, mpId: z.string().describe("master prompt id (mp_…)"), patch: z.object({ name: z.string().trim().min(1), text: z.string(), voice: z.enum(["he", "she"]).describe("the narrator's pronoun: he | she") }).partial().strict().describe("the fields to change") }),
      ...base,
    },
    async ({ docId: id, mpId, patch }) => {
      const doc = await resolveDoc(id);
      if (!doc.masterPrompts.some((m) => m.id === mpId)) throw new KernelError("NOT_FOUND", `Document "${doc.name}" has no master prompt "${mpId}".`, "docs.get lists them.");
      if (Object.keys(patch).length) useDocs.getState().patchMasterPrompt(doc.id, mpId, patch);
    },
  );

  reg(
    bus,
    {
      name: "docs.deleteMasterPrompt",
      risk: "change",
      title: "Delete a master prompt",
      description: "Remove a master prompt from the document.",
      params: z.object({ docId, mpId: z.string() }),
      ...base,
    },
    async ({ docId: id, mpId }) => {
      const doc = await resolveDoc(id);
      if (!doc.masterPrompts.some((m) => m.id === mpId)) throw new KernelError("NOT_FOUND", `Document "${doc.name}" has no master prompt "${mpId}".`, "docs.get lists them.");
      useDocs.getState().deleteMasterPrompt(doc.id, mpId);
    },
  );

  reg(
    bus,
    {
      name: "docs.focusGroup",
      risk: "change",
      title: "Reveal a group",
      description: "Scroll the Brief tab to a hook or paragraph and highlight it.",
      params: z.object({ groupId }),
      ...base,
    },
    async ({ groupId: gid }) => {
      const doc = await resolveDoc();
      findGroup(doc, gid);
      useDocs.getState().navToGroup(gid);
    },
  );

  reg(
    bus,
    {
      name: "docs.delete",
      risk: "change",
      title: "Delete a document",
      description: "Delete the document — its lines, marks and master prompts. A user's decision: UI only.",
      params: z.object({ docId: z.string() }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ docId: id }) => {
      const doc = await resolveDoc(id);
      useDocs.getState().deleteDocument(doc.id);
    },
  );

  reg(
    bus,
    {
      name: "docs.aiStructure",
      risk: "outward",
      title: "AI structure",
      description: "Ask the OpenRouter model to split the script into hooks and paragraphs (spends the OpenRouter key: UI only).",
      params: z.object({ docId }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ docId: id }) => {
      const doc = await resolveDoc(id);
      await useDocs.getState().aiStructure(doc.id);
    },
  );

  reg(
    bus,
    {
      name: "docs.exportJson",
      risk: "change",
      title: "Export document JSON",
      description: "Download the document as a JSON file (the Brief tab's Export button). Agents read docs.get instead.",
      params: z.object({ docId }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ docId: id }) => {
      const doc = await resolveDoc(id);
      downloadJson(`${doc.name}.json`, documentJson(doc));
    },
  );
}
