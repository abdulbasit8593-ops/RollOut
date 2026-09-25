---
name: bcv-docs
description: Keeps B-Roll Canvas documentation current — which architecture chapter owns which folder, the chapter template (Purpose / Words / How it works / Decisions / Rules / Where / Trip-ups / Terms), how a decision is recorded (a row in the owning chapter's Decisions table, never a dated diary), the handbook and plugin-docs rules, the Docs Hub; use for any documentation change.
---

# bcv-docs

- The docs describe the program AS IT IS. No version history inside the docs: no dates, no phase or feature-pack names, no "used to" / "moved from" / "since". History lives in `CHANGELOG.md` and `git log` only.
- Chapter ownership: the folder map in `docs/architecture/01-the-big-picture.md`. Touch a folder ⇒ update its chapter. Links are relative file links without line numbers (line numbers rot).
- Every chapter follows the template in `docs/architecture/00-start-here.md`: **Purpose** (what it is for, what we achieve, how), **Words you need**, **How it works**, **Decisions** (a table: decision · why · what we rejected), **Rules that must hold**, **Where it lives**, **Things that trip people up**, **Terms for the glossary**.
- Every autonomous decision ⇒ one row in the OWNING CHAPTER's Decisions table (present tense: "The X does Y" · why · rejected). Never a dated entry. A decision that touches several chapters gets a row in each.
- A new term ⇒ the chapter's "Terms for the glossary" list AND one line in `docs/architecture/18-glossary.md` (alphabetical, chapter refs in parentheses).
- Style: simple words, define terms inline, ASCII diagrams in fenced `text` blocks, tables with `| --- |` delimiter rows, present tense, always the why.
- The handbook (`docs/handbook/`, rendered by the app's Docs tab): every page has Agent-Skills frontmatter (`name: bcv-handbook…`, `description` > 40 chars), a `## Purpose` section after the title, a `## Decisions` table, and no history markers. `command-catalog.md` and `events.md` are drift-tested (`tests/commandCatalog.test.ts`, `tests/eventsCatalog.test.ts`): every command and event name must appear in backticks; the catalog's `_N commands._` line counts core commands only.
- Every plugin owns `src/plugins/<id>/docs/index.md` (Agent-Skills frontmatter, a `## Purpose` section, a `## Decisions` table, every manifest command in backticks). A change to a plugin's contributions updates that file AND the handbook page it belongs to (`plugins.md`, `settings.md`, `theming.md`, `node-types.md`). The Docs Hub aggregates them live (enabled plugins only), and `scripts/sync-skills.mjs` mirrors them into `.claude/skills/bcv-plugin-<id>/` on every commit — edit the plugin's `docs/`, never a mirror marked AUTO-SYNCED (`npm run check` fails on drift).
- Link check: there is no checklinks script — verify relative links by hand when touching them; the handbook's cross-links are exercised at runtime by the Docs Hub (`resolveDocLink`) and `tests/docsIndex.test.ts`.
- The ClipPilot gate applies to docs: `grep -rniE "clippilot|merge[ _-]?(contract|surface)" docs/architecture` must be empty.
- `CHANGELOG.md`: one entry per shipped batch — the only history.
