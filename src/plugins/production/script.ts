/**
 * The script reader: a pasted or imported script text → the plan's `Script`
 * (sections + lines). The rule is deliberately small, because a PERSON
 * confirms the result at the script gate (the source and the first line are
 * what they recognise it by):
 *
 *   heading lines   `Hook 1` / `Hook #2` / `H3` / `Hook:` (the next number) → a hook section H1, H2, …
 *                   `Body` / `B` → the body section B · `CTA` → the section CTA
 *                   (any case; `#`, `>`, `*` and `_` around a heading are ignored; a heading may end
 *                   with `:` or `.`, and may carry the section's first words after `:` or a spaced dash)
 *   no heading      the whole text is one body section B
 *   lines           one per sentence: a cut after `.`, `!` or `?` (and any closing quote or bracket)
 *                   followed by a space, and at every line break; ids `<section>-L01`, `-L02`, …
 *   first line      the first non-empty line of the text, trimmed
 *
 * Text before the first heading of a text that has headings (a title, a note) is kept in a section
 * `PRE` of kind `other` — never dropped, never mistaken for spoken words.
 *
 * A STRUCTURED script (a kit's own sections, each with its words — `scriptFromSections`) keeps its
 * sections as given (ids, labels, kinds: an imported kit's P1 … P12 stay P1 … P12) and cuts each
 * section's words into one line per sentence; its first line is the first spoken sentence.
 */
import type { z } from "zod";
import type { ScriptSchema } from "../../kernel/protocol/harness";

export type Script = z.infer<typeof ScriptSchema>;
type Section = Script["sections"][number];
type Line = Script["lines"][number];

const HEADING = /^(?:hook\s*#?\s*(\d+)?|h(\d+)|(body)|(b)|(cta))(?:\s*[:.]?\s*$|\s*:\s*(.*)$|\s+[-–—]\s+(.*)$)/i;
const CLOSERS = "\"'”’)]»";
const PRE: Section = { id: "PRE", label: "Before the first heading", kind: "other" };

interface Heading {
  section: Section;
  /** words on the heading's own line, after the `:` */
  rest: string;
}

function headingOf(raw: string, nextHook: () => number): Heading | null {
  const bare = raw.replace(/^[#>\s]+/, "").replace(/^[*_]+/, "").replace(/[*_]+$/, "").trim();
  const m = HEADING.exec(bare);
  if (!m) return null;
  const rest = (m[6] ?? m[7] ?? "").replace(/^[*_\s]+/, "").trim();
  if (m[3] || m[4]) return { section: { id: "B", label: "Body", kind: "body" }, rest };
  if (m[5]) return { section: { id: "CTA", label: "CTA", kind: "cta" }, rest };
  const n = Number(m[1] ?? m[2] ?? nextHook());
  return { section: { id: `H${n}`, label: `Hook ${n}`, kind: "hook" }, rest };
}

/** One text line → its sentences: a cut after . ! ? (closing quotes and brackets stay with the sentence) followed by whitespace. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== "." && c !== "!" && c !== "?") continue;
    let j = i + 1;
    while (j < text.length && CLOSERS.includes(text[j])) j++;
    if (j < text.length && /\s/.test(text[j])) {
      out.push(text.slice(start, j).trim());
      start = j;
      i = j;
    }
  }
  out.push(text.slice(start).trim());
  return out.filter((s) => s.length > 0);
}

const lineId = (section: string, n: number): string => `${section}-L${String(n).padStart(2, "0")}`;

/** One section of a structured script: its id, label and kind, and its words. */
export interface ScriptSectionText {
  id: string;
  label: string;
  kind: Section["kind"];
  text: string;
}

/** A structured script → the plan's `Script`: the sections as given, one line per sentence (`<section>-L01` …); the first
 *  line is the first spoken sentence. */
export function scriptFromSections(parts: readonly ScriptSectionText[], source: string): Script {
  const sections: Section[] = [];
  const lines: Line[] = [];
  for (const p of parts) {
    if (sections.some((s) => s.id === p.id)) continue; // the first of a repeated id wins
    sections.push({ id: p.id, label: p.label, kind: p.kind });
    const sentences = p.text.split(/\r?\n/).map((r) => r.trim()).filter((r) => r.length > 0).flatMap(sentencesOf);
    sentences.forEach((t, i) => lines.push({ id: lineId(p.id, i + 1), section: p.id, text: t }));
  }
  return { source, firstLine: lines[0]?.text ?? "", sections, lines };
}

export function parseScriptText(text: string, source: string): Script {
  const rows = text.split(/\r?\n/);
  const firstLine = rows.map((r) => r.trim()).find((r) => r.length > 0) ?? "";
  const sections: Section[] = [];
  const lines: Line[] = [];
  const counts = new Map<string, number>();
  let hookMax = 0;
  const nextHook = () => hookMax + 1;
  const hasHeadings = rows.some((r) => headingOf(r, nextHook) !== null);
  let current: Section | null = hasHeadings ? null : { id: "B", label: "Body", kind: "body" };
  if (current) sections.push(current);

  const enter = (s: Section): Section => {
    const known = sections.find((x) => x.id === s.id);
    if (known) return known;
    sections.push(s);
    return s;
  };
  const add = (words: string) => {
    if (!current) current = enter({ ...PRE });
    for (const sentence of sentencesOf(words)) {
      const n = (counts.get(current.id) ?? 0) + 1;
      counts.set(current.id, n);
      lines.push({ id: lineId(current.id, n), section: current.id, text: sentence });
    }
  };

  for (const row of rows) {
    const trimmed = row.trim();
    if (!trimmed) continue;
    const h = hasHeadings ? headingOf(trimmed, nextHook) : null;
    if (h) {
      if (h.section.kind === "hook") hookMax = Math.max(hookMax, Number(h.section.id.slice(1)));
      current = enter(h.section);
      if (h.rest) add(h.rest);
      continue;
    }
    add(trimmed);
  }
  return { source, firstLine, sections, lines };
}
