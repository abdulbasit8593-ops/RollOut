/**
 * The documentation index (Phase 8, P8.3, K11). PURE functions — no DOM, no
 * fetch, no markdown library: the frontmatter reader is hand-rolled (the spec
 * forbids a YAML dependency), headings come from a line scan that skips
 * fenced code, and search is a scored token match over titles, frontmatter
 * descriptions, headings and bodies. The Docs Hub plugin feeds it sources
 * (the bundled handbook, the in-repo plugin docs, enabled installed plugins'
 * docs) and renders the results; this module never knows where markdown
 * came from.
 */

/** One markdown file as the caller hands it in. */
export interface DocSource {
  /** unique across the whole index (the Hub uses "<group>:<path>") */
  id: string;
  group: string;
  groupTitle: string;
  /** the manifest version for the sidebar badge (plugin groups) */
  version?: string;
  /** the file's path — link resolution is relative to it */
  path: string;
  markdown: string;
}

export interface DocHeading {
  level: 1 | 2 | 3 | 4;
  text: string;
  slug: string;
}

/** A parsed page: frontmatter split off, headings extracted. */
export interface DocEntry extends DocSource {
  /** frontmatter `name` (the Agent-Skills id), "" when absent */
  name: string;
  title: string;
  /** frontmatter `description`, "" when absent */
  description: string;
  headings: DocHeading[];
  /** the markdown WITHOUT the frontmatter block — what the Hub renders */
  body: string;
}

export interface DocHit {
  id: string;
  title: string;
  groupTitle: string;
  score: number;
  /** the first matching heading — the Hub scrolls to it */
  slug?: string;
  snippet: string;
}

/**
 * Read the `---` block at the very top: `key: value` lines, quotes stripped.
 * No YAML — values are plain one-line strings, which is all the docs format
 * uses. A file without the block returns `{}` and the whole text as body.
 */
export function parseFrontmatter(md: string): { data: Record<string, string>; body: string } {
  const lines = md.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { data: {}, body: md };
  const data: Record<string, string> = {};
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") return { data, body: lines.slice(i + 1).join("\n") };
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (m) {
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) v = v.slice(1, -1);
      data[m[1]] = v;
    }
  }
  return { data: {}, body: md }; // an unclosed block is not frontmatter
}

/** GitHub-style anchor: lowercase, code/emphasis marks dropped, spaces → dashes. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** `#`–`####` headings outside fenced code; duplicate slugs get -2, -3, … */
export function extractHeadings(body: string): DocHeading[] {
  const out: DocHeading[] = [];
  const seen = new Map<string, number>();
  let inFence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const text = m[2].replace(/[`*_]/g, "").trim();
    let slug = slugify(m[2]);
    const n = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, n);
    if (n > 1) slug = `${slug}-${n}`;
    out.push({ level: m[1].length as DocHeading["level"], text, slug });
  }
  return out;
}

const baseName = (p: string) => p.split("/").pop()?.replace(/\.md$/i, "") ?? p;

/** Parse every source into an entry (caller order kept). */
export function buildIndex(sources: DocSource[]): DocEntry[] {
  return sources.map((s) => {
    const { data, body } = parseFrontmatter(s.markdown);
    const headings = extractHeadings(body);
    const h1 = headings.find((h) => h.level === 1);
    return { ...s, name: data.name ?? "", description: data.description ?? "", title: data.title ?? h1?.text ?? baseName(s.path), headings, body };
  });
}

const terms = (query: string) =>
  query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);

/**
 * Scored search: title 5, description 3, a heading 2 (remembered for the
 * scroll target), name 2, body 1 per term. The snippet is the text around
 * the first body match, else the description.
 */
export function searchDocs(entries: DocEntry[], query: string, limit = 20): DocHit[] {
  const ts = terms(query);
  if (ts.length === 0) return [];
  const hits: DocHit[] = [];
  for (const e of entries) {
    const title = e.title.toLowerCase();
    const desc = e.description.toLowerCase();
    const name = e.name.toLowerCase();
    const body = e.body.toLowerCase();
    let score = 0;
    let slug: string | undefined;
    let snippet = "";
    for (const t of ts) {
      if (title.includes(t)) score += 5;
      if (desc.includes(t)) score += 3;
      if (name.includes(t)) score += 2;
      const h = e.headings.find((x) => x.text.toLowerCase().includes(t));
      if (h) {
        score += 2;
        slug ??= h.slug;
      }
      const at = body.indexOf(t);
      if (at >= 0) {
        score += 1;
        if (!snippet) snippet = `…${e.body.slice(Math.max(0, at - 40), at + 60).replace(/\s+/g, " ").trim()}…`;
      }
    }
    if (score > 0) hits.push({ id: e.id, title: e.title, groupTitle: e.groupTitle, score, slug, snippet: snippet || e.description });
  }
  return hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

/** Collapse `.` and `..` segments of an absolute-ish slash path. */
function normalizePath(p: string): string {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return `/${out.join("/")}`;
}

/**
 * Resolve a link INSIDE a rendered page: `#anchor` → same page + slug;
 * `x.md`, `./x.md`, `references/x.md`, `../y/x.md` → the entry whose path
 * matches relative to the current page; anything external → null (the Hub
 * copies external links to the clipboard instead of navigating).
 */
export function resolveDocLink(from: DocEntry, href: string, entries: DocEntry[]): { id: string; slug?: string } | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return null; // http:, https:, mailto:, tauri:, …
  const [target, anchor] = href.split("#");
  const slug = anchor ? decodeURIComponent(anchor) : undefined;
  if (!target) return { id: from.id, slug };
  if (!/\.md$/i.test(target)) return null;
  const dir = from.path.slice(0, from.path.lastIndexOf("/") + 1);
  const resolved = normalizePath(target.startsWith("/") ? target : dir + target);
  const entry = entries.find((e) => normalizePath(e.path) === resolved) ?? entries.find((e) => e.group === from.group && e.path.endsWith(`/${target}`));
  return entry ? { id: entry.id, slug } : null;
}
