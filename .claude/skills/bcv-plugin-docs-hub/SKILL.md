---
name: bcv-plugin-docs-hub
description: Explains the Docs Hub tab of B-Roll Canvas — the one place every document lives; the kernel handbook (bundled at build time), each enabled plugin's docs pages, client-side search over titles, descriptions and headings, in-hub links, the docsHub.search/open/reindex commands and the docsHub.indexed event; use when reading app documentation, shipping docs with a plugin, or pointing an agent at the docs.
---
<!-- AUTO-SYNCED from src/plugins/docs-hub/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Docs Hub

**In one sentence:** one tab where every document lives — the kernel handbook plus each enabled plugin's `docs/` pages, with one search over all of it.

## What it contributes

- One global tab `docs-hub` (order 35, the book icon). The id is not `docs` — that belongs to the Documents tab.
- Commands `docsHub.search { query, limit? }` (agent-visible — an agent can look things up), `docsHub.open { id, slug? }` (switches to the tab and shows the page, optionally scrolled to a heading), `docsHub.reindex {}`.
- Event `docsHub.indexed { count, groups }` after every (re)index — counts and titles only, never markdown bodies.

## Where the pages come from

1. **The kernel handbook** (`docs/handbook/*.md`) — compiled INTO the app bundle at build time (`import.meta.glob` with `?raw`), so it ships with the app and never touches the network. Frozen per build on purpose.
2. **In-repo plugin docs** (`src/plugins/*/docs/**/*.md`) — the core plugins' pages, bundled the same way.
3. **Installed plugins' docs** — read from each plugin's folder on disk, but ONLY while the plugin is enabled: a plugin you declined or disabled shows no content anywhere. The index rebuilds automatically on every `plugin.*` change.

## How rendering stays safe

The markdown is parsed with `marked`'s lexer and the token tree is turned into React elements directly — there is no `innerHTML` anywhere, so raw HTML inside a document renders as visible text instead of running. Links to other `.md` pages open inside the Hub; `#heading` links scroll; external links are copied to the clipboard (the desktop shell has no browser-opener permission — by design).

## How to extend it

Ship `docs: { entry: "docs/index.md", title: "…" }` in your manifest and put Agent-Skills frontmatter (`name`, third-person `description`) at the top of the page; extra pages go under `docs/references/`. See `plugin-author-quickstart.md` in the handbook group.
