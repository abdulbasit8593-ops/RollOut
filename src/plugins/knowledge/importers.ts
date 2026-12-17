/**
 * The two importers (pure — text in, drafts out; the caller gives each draft
 * an id, a status and the times). Every draft is a PROPOSAL: the files' own
 * statuses are never trusted, a person accepts.
 *
 *   rules/1 JSON    the folder standard's rules file: every `rules[]` is a
 *                   `rule`, every `mistakes[]` a `lesson`, both with a
 *                   guidance binding until a person chooses a rule kind.
 *   lessons markdown  blocks that start `**CODE-NNN. Title.**` followed by
 *                   `- Rule:`, `- Incident:`, … lines. The Incident text is
 *                   NEVER kept (it quotes private chats): only the file and
 *                   the code point back at it.
 *
 * The Scope line is read by GENERIC level words only: a first word of
 * brand / category / model / provider / project / product — followed by
 * whitespace, a colon or the end of the line, so "brand-neutral" and
 * "project-wide" name no level — names that level and the rest of the line
 * (40 characters at most) is the target; anything else is global. The person
 * re-scopes during review.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { SCOPE_LEVELS, type KnowledgeRecord } from "../../kernel/protocol/harness";

export type Draft = Omit<KnowledgeRecord, "id" | "status" | "createdAt" | "updatedAt" | "acceptedAt">;
export type ImportFormat = "rules-json" | "lessons-md";

/** the level words a Scope line may start with (generic words only) */
export const SCOPE_WORDS = ["brand", "category", "model", "provider", "project", "product"] as const;
export const TARGET_MAX = 40;

const HEADING = /^\*\*([A-Z]+-\d{3})\. (.+?)\*\*\s*$/;
const BULLET = /^-\s+([A-Za-z]+)[^:?\n]*[:?]\s*(.*)$/; // "- Rule (newest, 12-11): …", "- Software? Audio."

/** `Scope: brand Acme Water, all ads` → { level: "brand", target: "Acme Water, all ads" } */
export function scopeFromLine(line: string | undefined): KnowledgeRecord["scope"] {
  const text = (line ?? "").replace(/^[^A-Za-z0-9]+/, "");
  // the level word must END there — whitespace, a colon or the end of the line: "brand-neutral" or "project-wide" is no level
  const first = /^([A-Za-z]+)(?=\s|:|$)/.exec(text)?.[1].toLowerCase();
  if (!first || !(SCOPE_WORDS as readonly string[]).includes(first)) return { level: "global" };
  const rest = text.slice(first.length).replace(/^[\s:,;.\-–—]+/, "").trim().slice(0, TARGET_MAX).trim();
  return { level: first as KnowledgeRecord["scope"]["level"], ...(rest ? { target: rest } : {}) };
}

/** a SUGGESTED binding from the Software line (a person chooses the real one) */
export function bindingFromSoftware(line: string | undefined): KnowledgeRecord["binding"] {
  const s = (line ?? "").toLowerCase();
  if (/deterministic|audio|vision/.test(s)) return { kind: "check", blanks: {} };
  if (/human/.test(s)) return { kind: "gate", blanks: {} };
  return { kind: "guidance", blanks: {} };
}

export function parseLessonsMarkdown(text: string, file: string): Draft[] {
  const drafts: Draft[] = [];
  let cur: { code: string; title: string; fields: Map<string, string> } | null = null;
  const close = () => {
    if (!cur) return;
    const rule = cur.fields.get("rule");
    drafts.push({
      kind: "lesson",
      title: cur.title,
      text: rule && rule.length > 0 ? rule : cur.title,
      words: [],
      scope: scopeFromLine(cur.fields.get("scope")),
      binding: bindingFromSoftware(cur.fields.get("software")),
      source: { file, codes: [cur.code] },
    });
    cur = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h = HEADING.exec(line);
    if (h) {
      close();
      cur = { code: h[1], title: h[2].replace(/\.$/, "").trim(), fields: new Map() };
      continue;
    }
    if (!cur) continue;
    const b = BULLET.exec(line);
    if (b) {
      const label = b[1].toLowerCase();
      if (label !== "incident" && !cur.fields.has(label)) cur.fields.set(label, b[2].trim()); // the Incident is read past, never kept
    } else if (/^#{1,6}\s/.test(line)) close(); // a markdown heading ends the block
  }
  close();
  return drafts;
}

const QuoteLoose = z.object({ quote: z.string(), date: z.string().nullish() });
const RulesFile = z.object({
  schema: z.literal("rules/1"),
  scope: z.object({ kind: z.string(), id: z.string().nullish() }),
  rules: z
    .array(
      z.object({
        id: z.string(),
        ref: z.string().nullish(),
        title: z.string(),
        text: z.string(),
        user_words: z.array(QuoteLoose).default([]),
        since: z.string().nullish(),
        status: z.string().nullish(),
        status_note: z.string().nullish(),
      }),
    )
    .default([]),
  mistakes: z
    .array(
      z.object({
        id: z.string(),
        ref: z.string().nullish(),
        date: z.string().nullish(),
        title: z.string(),
        what_happened: z.string().nullish(),
        correction: z.string().nullish(),
        user_words: z.array(QuoteLoose).default([]),
      }),
    )
    .default([]),
});

const wordsOf = (list: z.infer<typeof QuoteLoose>[]): KnowledgeRecord["words"] => list.map((q) => ({ quote: q.quote, ...(q.date ? { date: q.date } : {}) }));

export function parseRulesJson(text: string, file: string): Draft[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new KernelError("BAD_PARAMS", "The file is not JSON.", e instanceof Error ? e.message : String(e));
  }
  const parsed = RulesFile.safeParse(json);
  if (!parsed.success) throw new KernelError("BAD_PARAMS", 'The file is not a "rules/1" rules file.', z.prettifyError(parsed.error));
  const f = parsed.data;
  const level = (SCOPE_LEVELS as readonly string[]).includes(f.scope.kind) ? (f.scope.kind as KnowledgeRecord["scope"]["level"]) : "global";
  const target = level !== "global" && f.scope.id ? f.scope.id : undefined;
  const scope: KnowledgeRecord["scope"] = { level, ...(target ? { target } : {}) };
  const refOf = (ref: string | null | undefined, id: string) => ref ?? [f.scope.kind, f.scope.id, id].filter(Boolean).join("/");
  const out: Draft[] = [];
  for (const r of f.rules) {
    out.push({
      kind: "rule",
      title: r.title,
      text: r.text,
      words: wordsOf(r.user_words),
      ...(r.since ? { date: r.since } : {}),
      scope: { ...scope },
      binding: { kind: "guidance", blanks: {} },
      source: { file, ref: refOf(r.ref, r.id), codes: [] },
      ...(r.status === "conflict" && r.status_note ? { conflict: r.status_note } : {}),
    });
  }
  for (const m of f.mistakes) {
    const happened = (m.what_happened ?? "").trim();
    const correction = (m.correction ?? "").trim();
    out.push({
      kind: "lesson",
      title: m.title,
      text: [happened, correction ? `Correction: ${correction}` : ""].filter(Boolean).join(" ") || m.title,
      words: wordsOf(m.user_words),
      ...(m.date ? { date: m.date } : {}),
      scope: { ...scope },
      binding: { kind: "guidance", blanks: {} },
      source: { file, ref: refOf(m.ref, m.id), codes: [] },
    });
  }
  return out;
}

/** "auto" looks at the file: a JSON object with `schema: "rules/1"` is a rules file, text with `**CODE-NNN. …**` headings is lessons */
export function detectFormat(text: string, path: string): ImportFormat {
  if (/\.json$/i.test(path) || /^\s*\{/.test(text)) return "rules-json";
  if (text.split(/\r?\n/).some((l) => HEADING.test(l))) return "lessons-md";
  throw new KernelError("BAD_PARAMS", "This file is neither a rules/1 JSON file nor a lessons markdown file.", 'Pass format: "rules-json" or "lessons-md", or use a file in one of those shapes.');
}

export function parseImport(text: string, path: string, format: "auto" | ImportFormat = "auto"): Draft[] {
  const f = format === "auto" ? detectFormat(text, path) : format;
  return f === "rules-json" ? parseRulesJson(text, path) : parseLessonsMarkdown(text, path);
}
