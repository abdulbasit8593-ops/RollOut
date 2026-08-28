/**
 * The documents brain — pure and unit-tested: docx paragraph extraction,
 * H/P-L indexing, word counting against the slider ranges, overlap-safe
 * b-roll marks, copy strings, and the JSON every line block emits.
 */
import type { BrollMark, DocEntry, DocGroup, DocLine } from "./types";

/* ------------------------------ docx parsing ------------------------------ */

/** One docx paragraph: its text plus whether it LOOKS like a header
 *  (a Heading style or any bold run — the sample scripts use both). */
export interface DocxPara {
  text: string;
  strong: boolean;
}

/**
 * word/document.xml → paragraphs with header signals. <w:t> holds the runs;
 * <w:tab/> and <w:br/> become spaces. Empty paragraphs are dropped.
 */
export function docxXmlToParas(xml: string): DocxPara[] {
  const paragraphs = xml.split(/<w:p[ >]/).slice(1);
  const lines: DocxPara[] = [];
  for (const p of paragraphs) {
    // tabs/breaks become synthetic single-space runs BEFORE extraction, so
    // words separated only by a tab don't glue together
    const body = p.split("</w:p>")[0].replace(/<w:(?:tab|br)[^>]*\/>/g, "<w:t> </w:t>");
    // (?:\s…)? boundary matters: plain [^>]* would also match <w:tab/>
    const texts = [...body.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]);
    const raw = texts
      .join("")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/\s+/g, " ")
      .trim();
    if (raw) {
      const strong = /w:pStyle w:val="Heading/.test(body) || /<w:b\s*\/>|<w:b\s>/.test(body);
      lines.push({ text: raw, strong });
    }
  }
  return lines;
}

export function docxXmlToLines(xml: string): string[] {
  return docxXmlToParas(xml).map((p) => p.text);
}

/** Plain .txt fallback: non-empty lines. */
export function textToLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/* -------------------------------- indexing -------------------------------- */

export interface LineIndex {
  /** "H2" or "P4" */
  group: string;
  /** "H2-L3" */
  full: string;
  groupNumber: number;
  lineNumber: number;
  /** 1-based order of the line across the WHOLE document */
  documentLine: number;
}

/** Hooks count among hooks, paragraphs among paragraphs; lines within group. */
export function buildIndexes(groups: DocGroup[]): Map<string, LineIndex> {
  const out = new Map<string, LineIndex>();
  let hooks = 0;
  let paragraphs = 0;
  let documentLine = 0;
  for (const group of groups) {
    const groupNumber = group.kind === "hook" ? ++hooks : ++paragraphs;
    const prefix = group.kind === "hook" ? "H" : "P";
    group.lines.forEach((line, i) => {
      documentLine++;
      out.set(line.id, {
        group: `${prefix}${groupNumber}`,
        full: `${prefix}${groupNumber}-L${i + 1}`,
        groupNumber,
        lineNumber: i + 1,
        documentLine,
      });
    });
  }
  return out;
}

/* ------------------------------- word counts ------------------------------- */

export function countWords(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length;
}

/** Everything the character will SAY: left extras + line + right extras. */
export function lineWordCount(line: DocLine): number {
  return (
    line.leftExtras.reduce((n, w) => n + countWords(w), 0) +
    countWords(line.text) +
    line.rightExtras.reduce((n, w) => n + countWords(w), 0)
  );
}

/** in range → ok (green) · below → under (yellow) · above → over (red). */
export function wordLevel(count: number, min: number, max: number): "ok" | "under" | "over" {
  if (count > max) return "over";
  if (count < min) return "under";
  return "ok";
}

/* -------------------------------- b-roll marks ----------------------------- */

/** Add a mark if the range is sane and doesn't overlap an existing one. */
export function addMark(
  line: DocLine,
  id: string,
  start: number,
  end: number,
): DocLine | null {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(line.text.length, Math.max(start, end));
  const text = line.text.slice(from, to).trim();
  if (!text) return null;
  // snap to the trimmed text
  const lead = line.text.slice(from, to).indexOf(text);
  const s = from + lead;
  const e = s + text.length;
  if (line.brolls.some((m) => s < m.end && e > m.start)) return null; // overlap
  const mark: BrollMark = { id, start: s, end: e, text };
  return { ...line, brolls: [...line.brolls, mark].sort((a, b) => a.start - b.start) };
}

export function removeMark(line: DocLine, markId: string): DocLine {
  return { ...line, brolls: line.brolls.filter((m) => m.id !== markId) };
}

/** Render segments: plain text interleaved with marks, in order. */
export function lineSegments(line: DocLine): { text: string; mark?: BrollMark }[] {
  const out: { text: string; mark?: BrollMark }[] = [];
  let at = 0;
  for (const mark of [...line.brolls].sort((a, b) => a.start - b.start)) {
    if (mark.start > at) out.push({ text: line.text.slice(at, mark.start) });
    out.push({ text: line.text.slice(mark.start, mark.end), mark });
    at = mark.end;
  }
  if (at < line.text.length) out.push({ text: line.text.slice(at) });
  return out;
}

/* ---------------------------------- output --------------------------------- */

/** `P2-L3 - "the line without extras"` */
export function copyString(index: LineIndex, line: DocLine): string {
  return `${index.full} - ${line.text}`;
}

/** The JSON one line block emits — extras kept separate, b-rolls by occurrence. */
export function lineJson(index: LineIndex, kind: DocGroup["kind"], line: DocLine, mp?: { text: string; voice?: "he" | "she" }) {
  return {
    index: index.full,
    kind,
    order: {
      group: index.groupNumber,
      line: index.lineNumber,
      documentLine: index.documentLine,
    },
    line: line.text,
    prompt: linePrompt(mp, lineSpokenText(line)),
    leftExtras: line.leftExtras,
    rightExtras: line.rightExtras,
    words: lineWordCount(line),
    durationSec: line.durationSec,
    model: line.model,
    startFrame: line.startFrame ?? null,
    endFrame: line.endFrame ?? null,
    brolls: [...line.brolls]
      .sort((a, b) => a.start - b.start)
      .map((m, i) => ({
        order: i + 1,
        text: m.text,
        start: m.start,
        end: m.end,
        startFrame: m.startFrame ?? null,
        endFrame: m.endFrame ?? null,
        clip: m.clip ?? null,
      })),
  };
}

export function documentJson(doc: DocEntry) {
  const indexes = buildIndexes(doc.groups);
  return {
    schema: "broll-document",
    version: 1,
    name: doc.name,
    wordRange: { min: doc.wordMin, max: doc.wordMax },
    masterPrompts: doc.masterPrompts.map((m) => ({ name: m.name, text: m.text, voice: m.voice ?? "she" })),
    groups: doc.groups.map((g) => ({
      kind: g.kind,
      index: indexes.get(g.lines[0]?.id ?? "")?.group ?? null,
      lines: g.lines.map((l) => lineJson(indexes.get(l.id)!, g.kind, l)),
    })),
  };
}

/* ----------------------------- auto-structuring ---------------------------- */

/**
 * Recognize the section headers the real scripts use, in all their shapes:
 *   "HOOK 1" as its own Heading paragraph
 *   "HOOK 1This will…"       (bold header GLUED to the content)
 *   "HOOK 2: \"quoted…\""     (colon separator)
 *   "BODY", "BODY (VO):", "BODYFirst, apples…"
 *   bare "HOOKS" — the following paragraphs are alternate hooks, one each
 * A header is only accepted when it has a number, a separator, nothing after
 * it, or a strong (heading/bold) paragraph — so content that merely STARTS
 * with the word "hook" is left alone.
 */
export interface HeaderMatch {
  kind: "hook" | "paragraph";
  rest: string;
  list?: boolean; // bare "HOOKS": one group per following line
}

export function matchHeader(text: string, strong: boolean): HeaderMatch | null {
  const hooks = text.match(/^\s*hooks\s*[:\-–—.]?\s*$/i);
  if (hooks) return { kind: "hook", rest: "", list: true };

  const hook = text.match(/^\s*hook\s*#?\s*(\d+)?\s*(\([^)]*\))?\s*([:\-–—.])?\s*/i);
  if (hook && hook[0].trim()) {
    const rest = text.slice(hook[0].length).trim();
    if (hook[1] || hook[3] || rest === "" || strong) return { kind: "hook", rest };
  }
  const body = text.match(/^\s*(?:body|paragraphs?|para|main\s*script|script|main)\s*(\d+)?\s*(\([^)]*\))?\s*([:\-–—.])?\s*/i);
  if (body && body[0].trim()) {
    const rest = text.slice(body[0].length).trim();
    if (body[1] || body[3] || rest === "" || strong) return { kind: "paragraph", rest };
  }
  return null;
}

/** Strip decorative wrapping quotes the scripts sometimes carry. */
export function stripQuotes(text: string): string {
  let t = text.trim();
  const pairs: [string, string][] = [['"', '"'], ["\u201c", "\u201d"], ["'", "'"], ["\u2018", "\u2019"]];
  for (const [open, close] of pairs) {
    while (t.startsWith(open) && t.endsWith(close) && t.length > 1) t = t.slice(1, -1).trim();
  }
  return t;
}

/** A source block is exactly one line — no automatic sentence splitting;
 *  the person divides lines by hand (Enter in the editors). */
export function splitIntoLines(text: string): string[] {
  const clean = stripQuotes(text);
  return clean ? [clean] : [];
}

export interface AutoGroup {
  kind: "hook" | "paragraph";
  lines: string[];
}

export interface AutoStructure {
  groups: AutoGroup[];
  /** source paragraph indexes that were consumed */
  used: number[];
}

/** Turn raw paragraphs into hook/paragraph groups. Empty when no headers. */
export function autoStructure(paras: DocxPara[]): AutoStructure {
  const groups: AutoGroup[] = [];
  const used: number[] = [];
  let current: AutoGroup | null = null;
  let hooksList = false;
  let sawHeader = false;

  paras.forEach((para, i) => {
    const header = matchHeader(para.text, para.strong);
    if (header) {
      sawHeader = true;
      used.push(i);
      if (header.list) {
        hooksList = true;
        current = null;
        return;
      }
      hooksList = false;
      current = { kind: header.kind, lines: header.rest ? splitIntoLines(header.rest) : [] };
      groups.push(current);
      return;
    }
    if (hooksList) {
      used.push(i);
      groups.push({ kind: "hook", lines: [stripQuotes(para.text)] });
      return;
    }
    if (current) {
      used.push(i);
      current.lines.push(...splitIntoLines(para.text));
    }
  });

  if (!sawHeader) return { groups: [], used: [] };
  return { groups: groups.filter((g) => g.lines.length > 0), used };
}

/* ------------------------------ live text editing ------------------------- */

/**
 * After the user edits a line's text, relocate every mark by finding its
 * words again (sequentially, so repeated words stay in order). Marks whose
 * words were deleted are dropped; frames/clips ride along.
 */
export function refindMarks(text: string, marks: BrollMark[]): BrollMark[] {
  const out: BrollMark[] = [];
  let from = 0;
  for (const m of [...marks].sort((a, b) => a.start - b.start)) {
    let at = text.indexOf(m.text, from);
    if (at === -1) at = text.indexOf(m.text);
    if (at === -1) continue;
    if (out.some((o) => at < o.end && at + m.text.length > o.start)) continue;
    out.push({ ...m, start: at, end: at + m.text.length });
    from = at + m.text.length;
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Backspace at line start: append this line onto the previous one. */
export function mergeLines(prev: DocLine, line: DocLine): DocLine {
  const head = prev.text.replace(/\s+$/, "");
  const tailRaw = line.text;
  const tail = tailRaw.replace(/^\s+/, "");
  const trimmedLead = tailRaw.length - tail.length;
  const base = head.length + 1;
  const shifted = line.brolls.map((m) => ({
    ...m,
    start: m.start - trimmedLead + base,
    end: m.end - trimmedLead + base,
  }));
  return {
    ...prev,
    text: tail ? `${head} ${tail}` : head,
    brolls: [...prev.brolls, ...shifted].sort((a, b) => a.start - b.start),
  };
}

/** Enter mid-line: split into two lines at the caret; marks that straddle
 *  the cut are dropped, the rest partition and re-base. */
export function splitLineAt(line: DocLine, offset: number, newId: string): [DocLine, DocLine] | null {
  const at = Math.max(0, Math.min(offset, line.text.length));
  const headText = line.text.slice(0, at).replace(/\s+$/, "");
  const tailText = line.text.slice(at).replace(/^\s+/, "");
  if (!headText || !tailText) return null;
  const tailStart = line.text.length - line.text.slice(at).replace(/^\s+/, "").length
    ? line.text.indexOf(tailText, at)
    : at;
  const head: DocLine = {
    ...line,
    text: headText,
    brolls: line.brolls.filter((m) => m.end <= headText.length),
  };
  const tail: DocLine = {
    ...line,
    id: newId,
    text: tailText,
    startFrame: undefined,
    endFrame: undefined,
    leftExtras: [],
    rightExtras: [],
    brolls: line.brolls
      .filter((m) => m.start >= tailStart)
      .map((m) => ({ ...m, start: m.start - tailStart, end: m.end - tailStart })),
  };
  return [head, tail];
}

/** Toggle an "@category" / "#tag" token inside a search query string. */
export function toggleQueryToken(query: string, token: string): string {
  const parts = query.split(/\s+/).filter(Boolean);
  const next = parts.includes(token) ? parts.filter((p) => p !== token) : [...parts, token];
  return next.join(" ");
}

/* ------------------------- per-row classification -------------------------- */

/** What one source row IS, for the structure editor's gutter. */
export interface RowClass {
  role: "hookHeader" | "paraHeader" | "hooksList" | "hookLine" | "paraLine" | "unused";
  /** e.g. "H1", "P2-L3", "P2-L3 (+2)" when the row splits into sentences */
  label: string;
}

/** Mirror of autoStructure that reports, per source row, its role and the
 *  index it will land at — recomputed live while the user edits. */
export function classifyParas(paras: DocxPara[]): RowClass[] {
  const out: RowClass[] = [];
  let hooks = 0;
  let paragraphs = 0;
  let lineInGroup = 0;
  let current: "hook" | "paragraph" | null = null;
  let hooksList = false;

  for (const para of paras) {
    const header = matchHeader(para.text, para.strong);
    if (header) {
      if (header.list) {
        hooksList = true;
        current = null;
        out.push({ role: "hooksList", label: "HOOKS" });
        continue;
      }
      hooksList = false;
      current = header.kind;
      lineInGroup = 0;
      const n = header.kind === "hook" ? ++hooks : ++paragraphs;
      const tag = header.kind === "hook" ? `H${n}` : `P${n}`;
      if (header.rest) {
        const pieces = splitIntoLines(header.rest);
        lineInGroup = pieces.length;
        out.push({
          role: header.kind === "hook" ? "hookHeader" : "paraHeader",
          label: pieces.length > 1 ? `${tag}-L1 (+${pieces.length - 1})` : `${tag}-L1`,
        });
      } else {
        out.push({ role: header.kind === "hook" ? "hookHeader" : "paraHeader", label: tag });
      }
      continue;
    }
    if (hooksList) {
      hooks++;
      out.push({ role: "hookLine", label: `H${hooks}-L1` });
      continue;
    }
    if (current) {
      const pieces = splitIntoLines(para.text);
      const first = lineInGroup + 1;
      lineInGroup += pieces.length;
      const n = current === "hook" ? hooks : paragraphs;
      const tag = current === "hook" ? `H${n}` : `P${n}`;
      out.push({
        role: current === "hook" ? "hookLine" : "paraLine",
        label: pieces.length > 1 ? `${tag}-L${first} (+${pieces.length - 1})` : `${tag}-L${first}`,
      });
      continue;
    }
    out.push({ role: "unused", label: "—" });
  }
  return out;
}

/* --------------------- block assignments (text editor) --------------------- */

/** A per-block routing override from the Text editor's right-click menu. */
export type BlockAssign =
  | { kind: "hook"; n: number }
  | { kind: "hook-new" }
  | { kind: "paragraph-new" }
  | null;

/** autoStructure, but each block can be routed by hand: into an existing
 *  hook (1-based), a new hook, or a new paragraph. Unrouted blocks follow
 *  the automatic rules — headers open groups, others continue the current
 *  one. A routed block becomes the current group, so following auto blocks
 *  flow into it. */
export function structureBlocks(
  paras: DocxPara[],
  assigns: BlockAssign[],
): { groups: { kind: "hook" | "paragraph"; lineTexts: string[] }[]; used: number[] } {
  const groups: { kind: "hook" | "paragraph"; lineTexts: string[] }[] = [];
  const used: number[] = [];
  let current: { kind: "hook" | "paragraph"; lineTexts: string[] } | null = null;
  let hooksList = false;

  const hooks = () => groups.filter((g) => g.kind === "hook");
  const push = (kind: "hook" | "paragraph") => {
    const g = { kind, lineTexts: [] as string[] };
    groups.push(g);
    return g;
  };

  paras.forEach((para, i) => {
    const a = assigns[i] ?? null;
    if (a) {
      hooksList = false;
      if (a.kind === "hook") {
        current = hooks()[a.n - 1] ?? push("hook");
      } else if (a.kind === "hook-new") {
        current = push("hook");
      } else {
        current = push("paragraph");
      }
      current.lineTexts.push(...splitIntoLines(para.text));
      used.push(i);
      return;
    }
    const header = matchHeader(para.text, para.strong);
    if (header) {
      if (header.list) {
        hooksList = true;
        current = null;
        used.push(i);
        return;
      }
      hooksList = false;
      current = push(header.kind);
      if (header.rest) current.lineTexts.push(...splitIntoLines(header.rest));
      used.push(i);
      return;
    }
    if (hooksList) {
      push("hook").lineTexts.push(para.text);
      used.push(i);
      return;
    }
    if (current) {
      current.lineTexts.push(...splitIntoLines(para.text));
      used.push(i);
    }
  });

  return { groups: groups.filter((g) => g.lineTexts.length > 0 || true), used };
}

/* ------------------------------ line prompts ------------------------------- */

/** Everything the avatar speaks for a line: left extras, the line, right
 *  extras — in order. */
export function lineSpokenText(line: Pick<DocLine, "text" | "leftExtras" | "rightExtras">): string {
  return [...line.leftExtras, line.text, ...line.rightExtras].join(" ").replace(/\s+/g, " ").trim();
}

/** The ready-to-generate prompt for a line: the document's master prompt,
 *  then the voice tag, then the spoken line in quotes. */
export function linePrompt(mp: { text: string; voice?: "he" | "she" } | undefined, lineText: string): string {
  const says = (mp?.voice ?? "she") === "he" ? "He says:" : "She says:";
  const base = mp?.text.trim();
  return `${base ? base + " " : ""}${says} "${lineText.trim()}"`;
}
