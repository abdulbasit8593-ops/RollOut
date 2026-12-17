/**
 * Activation of the Docs Hub plugin (Phase 8, P8.3): one global tab, three
 * commands, one index over three source kinds — the bundled kernel handbook,
 * the in-repo (core) plugin docs of every ACTIVE plugin, and enabled
 * installed plugins' docs read from disk through the injected reader. The
 * index rebuilds on every `plugin.*` change and announces itself with
 * `docsHub.indexed` (counts and titles only — never markdown bodies).
 */
import { z } from "zod";
import type { Activate, PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { buildIndex, searchDocs, type DocSource } from "../../kernel/docs/docsIndex";
import { manifest } from "./manifest";
import { DocsHubView } from "./DocsHubView";
import { DESIGN, HANDBOOK, PLUGIN_DOCS, readInstalledDocs } from "./sources";
import { getDocsHub, resetDocsHub, setDocsHub, type DocsHubGroup } from "./store";

const IN_REPO_ID = /\/src\/plugins\/([^/]+)\//;

// overlapping reindexes (a burst of plugin.* events) must not finish out of order (review round, B13)
let generation = 0;

async function reindex(ctx: PluginContext): Promise<void> {
  const gen = ++generation;
  const sources: DocSource[] = [];
  for (const [path, markdown] of Object.entries(HANDBOOK)) sources.push({ id: `handbook:${path}`, group: "handbook", groupTitle: "Kernel handbook", path, markdown });
  for (const [path, markdown] of Object.entries(DESIGN)) sources.push({ id: `design:${path}`, group: "design", groupTitle: "Design notes", path, markdown });
  const hostPlugins = ctx.plugins.list();
  for (const [path, markdown] of Object.entries(PLUGIN_DOCS)) {
    const id = IN_REPO_ID.exec(path)?.[1];
    const p = hostPlugins.find((x) => x.manifest.id === id);
    if (!p || p.status !== "active" || !p.manifest.contributes.docs) continue; // a disabled plugin's docs are not shown (P8.3)
    sources.push({ id: `${id}:${path}`, group: id!, groupTitle: p.manifest.contributes.docs.title, version: p.manifest.version, path, markdown });
  }
  for (const g of await readInstalledDocs()) {
    for (const page of g.pages) sources.push({ id: `${g.id}:${page.path}`, group: g.id, groupTitle: g.title, version: g.version, path: `/installed/${g.id}/${page.path}`, markdown: page.markdown });
  }
  if (gen !== generation) return; // a newer reindex superseded this one during the disk read
  const entries = buildIndex(sources);
  const groups: DocsHubGroup[] = [];
  for (const e of entries) {
    let g = groups.find((x) => x.id === e.group);
    if (!g) {
      g = { id: e.group, title: e.groupTitle, version: e.group === "handbook" ? undefined : e.version, pages: [] };
      groups.push(g);
    }
    g.pages.push({ id: e.id, title: e.title });
  }
  groups.sort((a, b) => (a.id === "handbook" ? -1 : b.id === "handbook" ? 1 : a.title.localeCompare(b.title)));
  for (const g of groups) g.pages.sort((a, b) => Number(!a.id.endsWith("/index.md")) - Number(!b.id.endsWith("/index.md")) || a.title.localeCompare(b.title));
  const cur = getDocsHub();
  const selectedId =
    cur.selectedId && entries.some((e) => e.id === cur.selectedId) ? cur.selectedId : (entries.find((e) => e.group === "handbook" && e.path.endsWith("/index.md"))?.id ?? entries[0]?.id ?? null);
  setDocsHub({ entries, groups, selectedId, hits: cur.query ? searchDocs(entries, cur.query) : [], indexedAt: Date.now() });
  ctx.events.emit("docsHub.indexed", { count: entries.length, groups: groups.map((g) => ({ id: g.id, title: g.title, pages: g.pages.length })) });
}

const HitShape = z.object({
  id: z.string().describe("the document id — feed it to docsHub.open"),
  title: z.string(),
  groupTitle: z.string(),
  score: z.number(),
  slug: z.string().optional().describe("the matching heading — docsHub.open scrolls to it"),
  snippet: z.string(),
});

export const activate: Activate = (ctx) => {
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: DocsHubView });

  ctx.commands.register(
    {
      name: "search",
      risk: "read",
      title: "Search the docs",
      description: "Search every indexed document — the kernel handbook plus each enabled plugin's docs — over titles, frontmatter descriptions, headings and bodies.",
      params: z.object({ query: z.string().describe("words to look for"), limit: z.number().optional().describe("max hits (default 20)") }),
      result: z.array(HitShape),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ query, limit }) => searchDocs(getDocsHub().entries, query, limit),
  );

  ctx.commands.register(
    {
      name: "open",
      risk: "change",
      title: "Open a document",
      description: "Show one document in the Docs Hub tab; with a slug it scrolls to that heading. Ids come from docsHub.search.",
      params: z.object({ id: z.string().describe("the document id"), slug: z.string().optional().describe("a heading slug to scroll to") }),
      result: z.object({ id: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ id, slug }) => {
      const e = getDocsHub().entries.find((x) => x.id === id);
      if (!e) throw new KernelError("NOT_FOUND", `No document "${id}".`, `docsHub.search lists ids; there are ${getDocsHub().entries.length} documents indexed.`);
      setDocsHub({ selectedId: id, pendingSlug: slug ?? null });
      await ctx.commands.dispatch("view.set", { view: "docs-hub" }); // needs an open project; the selection is set either way
      return { id };
    },
  );

  ctx.commands.register(
    {
      name: "reindex",
      risk: "change",
      title: "Rebuild the docs index",
      description: "Rebuild the documentation index now (it also rebuilds itself on every plugin change) and emit docsHub.indexed.",
      params: z.object({}),
      result: z.object({ count: z.number() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async () => {
      await reindex(ctx);
      return { count: getDocsHub().entries.length };
    },
  );

  ctx.events.on("plugin.*", () => void reindex(ctx)); // installs, consents, toggles, reloads — the index follows
  void reindex(ctx);
  ctx.log.debug("Docs Hub tab, 3 commands, index building");
  return () => resetDocsHub();
};

export { manifest };
