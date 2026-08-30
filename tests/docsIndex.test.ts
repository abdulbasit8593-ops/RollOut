/**
 * Phase 8 gate, P8.3 — the docs index: hand-rolled frontmatter, headings with
 * slugs (fenced code skipped, duplicates suffixed), scored search, in-hub
 * link resolution — and the REAL handbook: every page indexes with a name
 * and a description (the docs-as-skills format is now enforced).
 */
import { describe, expect, it } from "vitest";
import { buildIndex, extractHeadings, parseFrontmatter, resolveDocLink, searchDocs, slugify, type DocSource } from "../src/kernel/docs/docsIndex";

const HANDBOOK = import.meta.glob("/docs/handbook/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const PLUGIN_INDEX = import.meta.glob("/src/plugins/*/docs/index.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const src = (path: string, markdown: string, over: Partial<DocSource> = {}): DocSource => ({ id: `t:${path}`, group: "t", groupTitle: "Test", path, markdown, ...over });

describe("parseFrontmatter", () => {
  it("reads bare and quoted values, splits the body, tolerates CRLF, and treats a missing or unclosed block as no frontmatter", () => {
    const ok = parseFrontmatter('---\nname: bcv-x\ndescription: "Says things; use when reading."\n---\n\n# Hello\n');
    expect(ok.data).toEqual({ name: "bcv-x", description: "Says things; use when reading." });
    expect(ok.body.trim()).toBe("# Hello");
    const crlf = parseFrontmatter("---\r\nname: y\r\n---\r\nbody\r\n");
    expect(crlf.data.name).toBe("y");
    expect(crlf.body.trim()).toBe("body");
    expect(parseFrontmatter("# No block\n").data).toEqual({});
    const unclosed = parseFrontmatter("---\nname: z\nnothing ends this");
    expect(unclosed.data).toEqual({});
    expect(unclosed.body).toContain("name: z");
  });
});

describe("headings and slugs", () => {
  it("extracts levels 1-4 outside fenced code, strips emphasis, and suffixes duplicate slugs", () => {
    const body = ["# Top", "", "## Words first", "```", "# not a heading", "```", "## `code` and **bold**", "### Words first", "##### too deep"].join("\n");
    expect(extractHeadings(body)).toEqual([
      { level: 1, text: "Top", slug: "top" },
      { level: 2, text: "Words first", slug: "words-first" },
      { level: 2, text: "code and bold", slug: "code-and-bold" },
      { level: 3, text: "Words first", slug: "words-first-2" },
    ]);
    expect(slugify("The FlowPilot section (a money path)")).toBe("the-flowpilot-section-a-money-path");
  });
});

describe("buildIndex", () => {
  it("title falls back frontmatter title → first # heading → file name; name/description come from the block", () => {
    const [a, b, c] = buildIndex([
      src("/x/one.md", "---\nname: bcv-one\ndescription: One thing.\ntitle: The One\n---\n# Ignored\n"),
      src("/x/two.md", "no frontmatter\n# From Heading\n"),
      src("/x/three-page.md", "plain text only\n"),
    ]);
    expect(a).toMatchObject({ title: "The One", name: "bcv-one", description: "One thing." });
    expect(b).toMatchObject({ title: "From Heading", name: "", description: "" });
    expect(c.title).toBe("three-page");
  });

  it("every in-repo plugin docs/index.md carries Agent-Skills frontmatter — P8.4: sync-skills mirrors exactly these files", () => {
    const entries = Object.entries(PLUGIN_INDEX);
    expect(entries.length).toBeGreaterThanOrEqual(5);
    for (const [path, md] of entries) {
      const { data } = parseFrontmatter(md);
      expect(data.name, path).toMatch(/^bcv-plugin-[a-z0-9-]+$/);
      expect((data.description ?? "").length, path).toBeGreaterThan(40);
    }
  });

  it("indexes the REAL handbook: every page has Agent-Skills frontmatter (name + description) — the P8.4 format is enforced", () => {
    const entries = buildIndex(Object.entries(HANDBOOK).map(([path, markdown]) => src(path, markdown, { id: `handbook:${path}`, group: "handbook", groupTitle: "Kernel handbook" })));
    expect(entries.length).toBeGreaterThanOrEqual(13);
    for (const e of entries) {
      expect(e.name, e.path).toMatch(/^bcv-handbook/);
      expect(e.description.length, e.path).toBeGreaterThan(40);
      expect(e.title.length, e.path).toBeGreaterThan(0);
    }
  });
});

describe("searchDocs", () => {
  const entries = buildIndex(Object.entries(HANDBOOK).map(([path, markdown]) => src(path, markdown, { id: `handbook:${path}`, group: "handbook", groupTitle: "Kernel handbook" })));

  it("ranks the settings page first for 'confirm word', with a snippet; empty and no-hit queries answer []", () => {
    const hits = searchDocs(entries, "confirm word");
    expect(hits.length).toBeGreaterThan(1);
    expect(hits[0].id).toBe("handbook:/docs/handbook/settings.md");
    expect(hits[0].snippet.length).toBeGreaterThan(0);
    expect(searchDocs(entries, "")).toEqual([]);
    expect(searchDocs(entries, "?")).toEqual([]);
    expect(searchDocs(entries, "qqqqzzzz")).toEqual([]);
  });

  it("a heading match remembers the scroll slug and the limit caps the list", () => {
    const corpus = buildIndex([
      src("/d/a.md", "---\nname: a\ndescription: none\n---\n# A\n## The consent screen\ntext\n"),
      src("/d/b.md", "---\nname: b\ndescription: consent everywhere\n---\n# B\nconsent body\n"),
    ]);
    const hits = searchDocs(corpus, "consent", 1);
    expect(hits).toHaveLength(1);
    const a = searchDocs(corpus, "consent").find((h) => h.id === "t:/d/a.md")!;
    expect(a.slug).toBe("the-consent-screen");
  });
});

describe("resolveDocLink", () => {
  const entries = buildIndex([
    src("/docs/handbook/index.md", "# Index\n"),
    src("/docs/handbook/command-catalog.md", "# Catalog\n"),
    src("/plug/docs/index.md", "# Plug\n", { id: "p:index", group: "p" }),
    src("/plug/docs/references/extra.md", "# Extra\n", { id: "p:extra", group: "p" }),
  ]);
  const fromIndex = entries[0];
  const fromPlug = entries[2];

  it("resolves siblings, ./, references/ and .. paths; #anchor stays on the page; external links answer null", () => {
    expect(resolveDocLink(fromIndex, "command-catalog.md", entries)).toEqual({ id: "t:/docs/handbook/command-catalog.md", slug: undefined });
    expect(resolveDocLink(fromIndex, "./command-catalog.md", entries)).toEqual({ id: "t:/docs/handbook/command-catalog.md", slug: undefined });
    expect(resolveDocLink(fromPlug, "references/extra.md", entries)).toEqual({ id: "p:extra", slug: undefined });
    expect(resolveDocLink(entries[3], "../index.md", entries)).toEqual({ id: "p:index", slug: undefined });
    expect(resolveDocLink(fromIndex, "#the-plugins-card", entries)).toEqual({ id: fromIndex.id, slug: "the-plugins-card" });
    expect(resolveDocLink(fromIndex, "command-catalog.md#canvas", entries)).toEqual({ id: "t:/docs/handbook/command-catalog.md", slug: "canvas" });
    expect(resolveDocLink(fromIndex, "https://example.com/x.md", entries)).toBeNull();
    expect(resolveDocLink(fromIndex, "mailto:a@b.c", entries)).toBeNull();
    expect(resolveDocLink(fromIndex, "nope.md", entries)).toBeNull();
    expect(resolveDocLink(fromIndex, "src/kernel/protocol/", entries)).toBeNull(); // not a .md link
  });
});
