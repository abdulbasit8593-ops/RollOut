---
name: bcv-handbook-theming
description: The B-Roll Canvas theme system (Phase 7) — the 60 semantic tokens on :root, how a theme is a token map a plugin can contribute, cssToken() for the places CSS variables cannot reach, the theme registry and commands, the one-off literals that stay, fonts and the CSP note, and the type-size backlog; use when recolouring the app, adding a theme, or adding a new colour anywhere.
---

# Theming (Phase 7)

**In one sentence:** every recurring colour, radius, shadow and font the app uses is a **token** (`--accent`, `--panel`, …) defined once on `:root`; a **theme** is a map that overrides some of those tokens, and applying it repaints the whole app — CSS, the React Flow edges and minimap, the canvas-2D timeline — with zero source edits.

## Words first

- **Token** — a CSS custom property, e.g. `--accent: #e8762c`. CSS uses it as `var(--accent)`; JS reads it with `cssToken("--accent")`.
- **Token map** — `{ "--accent": "#6c8cff", "--bg": "#0b0e14", … }` — what a theme is.
- **Applier** — the small piece of app code that writes a token map onto `document.documentElement.style` (the kernel never touches the DOM).
- **One-off literal** — a colour that appears once, for one element, and has no semantic name yet. It stays a literal on purpose and is pinned by a gate.

## The tokens (`src/styles.css` `:root`, mirrored by `DEFAULT_TOKENS` in `src/theme/themes.ts`)

| Group | Tokens |
| --- | --- |
| surfaces | `--bg` `--bg-deep` `--bg-sunken` `--bg-well` `--panel` `--panel-2` `--panel-3` `--border` `--border-2` `--border-strong` `--scrollbar` `--badge-bg` |
| text | `--text` `--text-bright` `--text-soft` `--text-soft-2` `--text-dim` `--text-muted` `--text-faint` `--white` `--handle` |
| accent | `--accent` `--accent-lit` `--accent-soft` `--accent-12` `--accent-07` `--accent-05` `--accent-55` (the number = alpha) |
| identities | `--video` (teal) `--image` (violet) `--note` (yellow) `--media` (orange) `--blue` `--pink` |
| states | `--danger` `--danger-soft` `--danger-2` `--danger-3` `--salmon` `--ok` `--warn` |
| overlays | `--overlay-72` `--overlay-50` |
| the canvas | `--edge` `--edge-default` `--edge-dim` `--edge-dim-lit` `--grid-dot` `--minimap-bg` `--minimap-mask` `--selection-outline` `--timeline-shade` `--wave` `--wave-dim` |
| shape | `--radius-sm` (6) `--radius` (10) `--radius-lg` (14) `--radius-pill` (999) `--shadow` |
| type | `--font-ui` `--font-head` `--font-mono` |

A one-shot script (`tokenize-css.mjs`, removed after the conversion — git history has it) did the mechanical replacement once (302 literals → `var(--token)`); `scripts/check-theme-tokens.mjs` runs inside `npm run check` and fails when `:root` and `DEFAULT_TOKENS` drift, when a NEW literal colour appears below `:root`, or when a raw `ui-monospace` stack comes back.

## The one-off literals that stay

114 distinct colours below `:root` are still literals (`scripts/theme-literals.baseline.txt`): pile tints, per-state chip colours (amber/green/red states such as `#ffb45e`, `#34d399`), the identity dot `.color-dot.orange`, the placeholder painters' `hsl()` content colours. The accent tints (`rgba(232,118,44,x)`) are `color-mix(in srgb, var(--accent) N%, transparent)` now, so a theme's accent recolours hovers, the active rail button and the selection wash too. Honest limits: `--white` means literal white (text on accent fills, hover borders) — a light theme must redefine `--text`/`--bg`, not `--white`; the node identity colours in `nodeManifests.ts` (minimap) bypass `--image`/`--video`. They are the long tail — each used once or twice — and naming them would not make a theme better. A theme cannot change them; that is stated here so nobody is surprised. When you need a new colour: use an existing token; if none fits, add one to `:root` AND `DEFAULT_TOKENS` (the gate enforces the pair), never a bare literal.

## Where CSS variables cannot reach — `cssToken()`

An SVG stroke prop, a React Flow prop and a canvas-2D `fillStyle` cannot say `var(--x)`. `src/theme/cssToken.ts` reads the live value from `:root` (`getComputedStyle`), caches it, and forgets the cache when a theme is applied; in Node (tests) it falls back to `DEFAULT_TOKENS`. The sites: edge strokes (`FlowEdge.tsx`), the grid dots and the minimap mask (`FlowCanvas.tsx`), the waveform/handles/playhead of the timeline (`Timeline.tsx`). Components that read tokens (`FlowEdge`, `FlowCanvas`, `Timeline`) call `useThemeVersion()` so a theme change re-renders them. Without a DOM (tests) `cssToken` answers from the ACTIVE theme's map, then the default map.

## Themes

- `src/kernel/registry/themes.ts` — `registerTheme({ id, name, tokens, fontFaces?, css?, pluginId })`, `applyTheme(id)` (clears the previous theme's keys the new one does not set, so unset tokens fall back to the stylesheet), `listThemes`, `activeTheme`.
- Built-in: `default` (the `:root` values) and `slate` (cool grey, blue accent — the proof that a recolour is a map, not a source edit).
- A plugin: `ctx.themes.register({ id: "storm", name: "Storm", tokens: { "--accent": "#123456" } })`. A theme goes away WITH its plugin (Phase 8): deactivating or uninstalling unregisters it, and if it was the active theme the default is re-applied on the spot.
- A third-party THEME PLUGIN is three installed files and zero source edits — the working example is `examples/plugins/storm-theme/`, the walkthrough is `plugin-author-quickstart.md`.
- Commands: `theme.list`, `theme.set { id }` (applies, remembers it as the kernel setting `theme`, emits `theme.changed`); the picker is Settings → Theme. The remembered theme is applied at boot right after the settings load, while the boot overlay still covers the shell.

## Fonts and the CSP note

Inter and Poppins are fetched from Google Fonts in `index.html` (internet at runtime; offline the stack falls back to Segoe UI). A theme can swap to *installed* fonts through `--font-ui` / `--font-head` / `--font-mono` and may add `@font-face` rules through `fontFaces` (installed or `file://` faces only — a theme cannot add a web font). `app.security.csp` is `null` today; if a CSP is ever set, `font-src`/`style-src` must allow `fonts.googleapis.com` and `fonts.gstatic.com`.

## Not tokenized: type sizes (backlog)

191 `font-size` declarations over 15 px values (68 of them half-pixel — 10.5, 11.5, 12.5 …) stay literal. A theme changes colours, not layout; a type scale needs a layout audit first. Logged in chapter 17.
