---
name: bcv-plugin-docs-hub
description: Explains the Docs Hub tab of B-Roll Canvas — the one place every document lives; the kernel handbook (bundled at build time), the design notes, each enabled plugin's docs pages, client-side search over titles, descriptions, headings and bodies, in-hub links, the docsHub.search / open / reindex commands and the docsHub.indexed event; use when reading app documentation, shipping docs with a plugin, or pointing an agent at the docs.
---
<!-- AUTO-SYNCED from src/plugins/docs-hub/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Docs Hub

## Purpose

The Docs Hub is the one tab where every document of the app lives: the kernel *handbook* (the pages under `docs/handbook/` that describe the platform), the design notes, and the `docs/` pages of every enabled plugin. A reader — a person or an agent — looks in one place and searches once.

We want two things. First, the documentation must ship WITH the app and never depend on the network or on a folder outside the bundle: the handbook and the core plugins' pages are compiled into the app at build time. Second, a plugin's documentation must follow the plugin: an installed plugin's pages appear only while that plugin is enabled, and disappear when it is disabled or declined.

We achieve this with one *index* (a list of every page with its title, description, headings and body, built by `buildIndex` in `src/kernel/docs/docsIndex.ts`) that the plugin rebuilds whenever a plugin changes, three commands an agent can call (`docsHub.search`, `docsHub.open`, `docsHub.reindex`), and a renderer that turns markdown into React elements without ever writing raw HTML into the page.

One file serves three readers: a plugin's `docs/index.md` is rendered here, mirrored into `.claude/skills/` for Claude Code by `scripts/sync-skills.mjs`, and read by an agent through `docsHub.search`. Edit the plugin's `docs/`, never the mirror.

**In one sentence:** one tab where every document lives — the kernel handbook, the design notes and each enabled plugin's `docs/` pages, with one search over all of it.

## What it contributes

- One global tab `docs-hub` (order 35, the book icon). The id is not `docs` — that belongs to the Documents tab.
- Commands `docsHub.search { query, limit? }` (agent-visible — an agent can look things up; each hit carries the document id, a heading slug when a heading matched, a score and a snippet), `docsHub.open { id, slug? }` (switches to the tab and shows the page, optionally scrolled to a heading; it needs an open project because it dispatches `view.set`), `docsHub.reindex {}` (rebuilds the index now and answers the page count).
- Event `docsHub.indexed { count, groups }` after every (re)index — counts and titles only, never markdown bodies.

## Where the pages come from

1. **The kernel handbook** (`docs/handbook/*.md`) — compiled INTO the app bundle at build time (`import.meta.glob` with `?raw`, eager), so it ships with the app and never touches the network. Frozen per build on purpose. It is always the first group.
2. **The design notes** (`docs/design/*.md`, top level only) — bundled the same way, as their own group.
3. **In-repo plugin docs** (`src/plugins/*/docs/**/*.md`) — the core plugins' pages, bundled the same way; a page is listed only while its plugin is `active` and its manifest declares `docs`.
4. **Installed plugins' docs** — read from each plugin's folder on disk through an injected reader (`configureInstalledDocsReader`; the plugin never imports the installed-plugins wiring itself), and ONLY while the plugin is enabled: a plugin you declined or disabled shows no content anywhere.

The index rebuilds automatically on every `plugin.*` event (installs, consents, toggles, reloads). Overlapping rebuilds carry a generation counter, so a slow disk read can never overwrite a newer index. Groups sort with the handbook first, then by title; inside a group the `index.md` page comes first. The selection survives a rebuild when its page still exists; otherwise the handbook's index page is shown.

## How rendering stays safe

The markdown is parsed with `marked`'s lexer only and the token tree is turned into React elements directly (`render.tsx`) — there is no `innerHTML` anywhere, so raw HTML inside a document renders as visible text instead of running. Links to other `.md` pages open inside the Hub; `#heading` links scroll; external links are copied to the clipboard (the desktop shell has no browser-opener permission — by design). Images render as their alt text (`[image: …]`).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The handbook, the design notes and the core plugins' pages are bundled at build time (`import.meta.glob`, `?raw`, eager) | The docs ship with the app: no network, no server file-system concern, the same content in dev, release and tests | Fetching pages at runtime; reading the repo folder from disk |
| The architecture guide (1.6 MB) stays OUT of the app bundle | It is developer-only content and would double the bundle | Bundling `docs/architecture/` |
| `marked` LEXES only; the token tree becomes React elements; raw HTML renders as text; images render as their alt text | Safe by construction — there is no sanitizer to trust and no `innerHTML` to audit; the docs are prose | `dangerouslySetInnerHTML` plus a sanitizer; a real asset story for images |
| External links copy to the clipboard | The desktop shell has no opener / shell permission and none is widened for a hyperlink | Adding the opener plugin |
| A disabled or declined plugin's docs are not shown | The docs follow the plugin: what does not run must not advertise itself | Showing every installed plugin's pages regardless of consent |
| Installed docs come through an injected reader | The kernel folder rule keeps the plugin from importing the installed-plugins wiring; tests leave it unconfigured | A direct import of the wiring |
| The index rebuilds on every `plugin.*` event, with a generation counter | Installs, consents and toggles change what is documented; a burst of events must not finish out of order | A manual reindex only; a debounce that could drop the last event |
| `docsHub.indexed` carries counts and titles only | An event listener must never become a second copy of the markdown | Full bodies in the payload |
| The tab id is `docs-hub` | `docs` is the Documents tab's id | Sharing or renaming the Documents id |
| Search is a scored token match over titles, frontmatter descriptions, headings and bodies | An agent asking "where is X explained" needs body hits, not only titles | Title-only search |
| `scripts/sync-skills.mjs` mirrors each plugin's `docs/` into `.claude/skills/bcv-plugin-<id>/`, touches only folders whose SKILL.md carries the full AUTO-SYNCED marker, and `npm run check` verifies with `--check` | One file serves the plugin, the Hub and Claude Code; a hand-written skill must be untouchable by tooling; a verify-only gate keeps drift out of history | Build-time-only mirroring; deleting any `bcv-plugin-*` folder by name; a bare-word marker (prose could match it) |
| Every plugin `docs/index.md` carries Agent-Skills frontmatter (`name` matching `bcv-plugin-<id>`, a description over 40 characters) | The mirror IS a Claude Code skill; `tests/docsIndex.test.ts` enforces the format | Free-form pages |

## How to extend it

Ship `docs: { entry: "docs/index.md", title: "…" }` in your manifest and put Agent-Skills frontmatter (`name`, third-person `description`) at the top of the page; extra pages go under `docs/references/`. See `plugin-author-quickstart.md` in the handbook group.
