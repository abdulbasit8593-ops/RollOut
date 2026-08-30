---
name: bcv-docs
description: Keeps B-Roll Canvas documentation current — which architecture chapter owns which folder, how to log migrations and decisions in chapter 17, glossary rules, link checking, Docs Hub registration; use for any documentation change or at the end of every phase.
---

# bcv-docs

- Chapter ownership: the folder map in `docs/architecture/01-the-big-picture.md` §5. Touch a folder ⇒ update its chapter, including `../../src/...#Lnn` line links (open the file at that line).
- Every autonomous decision ⇒ one row in `docs/architecture/17-kernel-and-plugins.md` Decision log (date · decision · why · alternatives rejected). Every tree/data change ⇒ a Migration log bullet under the phase heading.
- Glossary (`16-glossary.md`): one line per term, alphabetical, chapter refs in parentheses.
- Style: simple words, define terms inline, ASCII diagrams in fenced `text` blocks, tables with `| --- |` delimiter rows.
- Link check: there is NO checklinks script yet (backlog) — verify relative links by hand when touching them; the handbook's own cross-links are exercised at runtime by the Docs Hub (`resolveDocLink`) and `tests/docsIndex.test.ts`.
- The ClipPilot gate applies to docs too: `grep -rniE "clippilot|merge[ _-]?(contract|surface)" docs/architecture` must be empty (the platform prompt and the pre-flight report are exempt).
- `CHANGELOG.md`: one bullet per phase.
- Every plugin owns `src/plugins/<id>/docs/index.md` (Agent-Skills frontmatter); a change to a plugin's contributions updates that file AND the handbook page it belongs to (`plugins.md`, `settings.md`, `theming.md`, `node-types.md`). The Docs Hub aggregates them live (enabled plugins only), and `scripts/sync-skills.mjs` mirrors them into `.claude/skills/bcv-plugin-<id>/` on every commit — edit the plugin's `docs/`, never a mirror marked AUTO-SYNCED (`npm run check` fails on drift).
