---
name: bcv-handbook-theming
description: The B-Roll Canvas theme system (Phase 7, FP2-1 palette) — the 66 semantic tokens on :root, the neutral Graphite default and the Forest (green-black) theme, how a theme is a token map a plugin can contribute, cssToken() for the places CSS variables cannot reach, the theme registry and commands, the one-off literals that stay, fonts and the CSP note, and the type-size backlog; use when recolouring the app, adding a theme, or adding a new colour anywhere.
---

# Theming (Phase 7, FP2-1 palette)

**In one sentence:** every recurring colour, radius, shadow and font the app uses is a **token** (`--accent`, `--panel`, …) defined once on `:root`; a **theme** is a map that overrides some of those tokens, and applying it repaints the whole app — CSS, the React Flow edges and minimap, the canvas-2D timeline — with zero source edits.

## Words first

- **Token** — a CSS custom property, e.g. `--accent: #e6e6e6`. CSS uses it as `var(--accent)`; JS reads it with `cssToken("--accent")`.
- **Token map** — `{ "--accent": "#e8762c", "--bg": "#0a100d", … }` — what a theme is.
- **Partial map** — a theme that lists only the tokens it changes; every token it leaves out falls back to the stylesheet's `:root` value.
- **Applier** — the small piece of app code that writes a token map onto `document.documentElement.style` (the kernel never touches the DOM).
- **One-off literal** — a colour that appears once, for one element, and has no semantic name yet. It stays a literal on purpose and is pinned by a gate.
- **Cast** — a faint tint in a "grey" (`#5b6784` is a blue-cast grey; `#6b6b6b` is a true grey). Graphite has none.

## The palette: Graphite (the default since FP2-1)

The default is **neutral**: shades of black, white and grey with no colour cast, after Excalidraw's dark scheme. Surfaces climb from `--bg #121212` through `--panel #1e1e1e` to `--panel-3 #2a2a2a`; borders are `#2e2e2e` / `#333333` / `#454545`; text runs from `--text-bright #f5f5f5` down to `--text-faint #5c5c5c`. The **accent is white** (`--accent #e6e6e6`, `--accent-lit #ffffff`) — a selected chip, the active rail button, a focus ring and the playhead are all white — and because white text on a white fill would vanish, anything that FILLS with the accent writes its text with `--text-on-accent` (`#121212`), never `--white`. The canvas group (edges, grid dots, the minimap wash, the selection outline, the waveform, the scrollbar) is true grey. Identities keep their hues, muted a touch (`--video` teal, `--image` violet, `--note` yellow, `--media` orange, `--pink`); `--blue` keeps its NAME for the handle-hover rule but is a light grey (`#bdbdbd`) now. States (`--danger*`, `--salmon`, `--ok`, `--warn`) stay coloured — a red is a red.

The green-black look the app shipped with before FP2-1 is the **Forest** theme (below). The old blue **Slate** theme is gone; a remembered `theme: slate` is simply not found at boot and the default stays applied.

## The tokens (`src/styles.css` `:root`, mirrored by `DEFAULT_TOKENS` in `src/theme/themes.ts`)

66 tokens (62 from Phase 7 plus the four FP2-1 added, marked *new*):

| Group | Tokens |
| --- | --- |
| surfaces | `--bg` `--bg-deep` `--bg-sunken` `--bg-well` `--panel` `--panel-2` `--panel-3` `--border` `--border-2` `--border-strong` `--scrollbar` `--scrollbar-hover` *(new)* `--badge-bg` |
| text | `--text` `--text-bright` `--text-soft` `--text-soft-2` `--text-dim` `--text-muted` `--text-faint` `--white` `--handle` |
| accent | `--accent` `--accent-lit` `--accent-soft` `--accent-12` `--accent-07` `--accent-05` `--accent-55` (the number = alpha) `--text-on-accent` *(new — the ink on an accent fill)* |
| identities | `--video` (teal) `--image` (violet) `--note` (yellow) `--media` (orange) `--blue` (a light grey in Graphite) `--pink` |
| states | `--danger` `--danger-soft` `--danger-2` `--danger-3` `--salmon` `--ok` `--warn` `--info` *(new — the Terminal's INFO level and the RUNNING chip)* |
| overlays | `--overlay-72` `--overlay-50` |
| the canvas | `--edge` `--edge-default` `--edge-dim` `--edge-dim-lit` `--grid-dot` `--minimap-bg` `--minimap-mask` `--selection-outline` `--timeline-shade` `--wave` `--wave-dim` `--slot` *(new — the empty frame-slot handle on a video generator)* |
| shape | `--radius-sm` (6) `--radius` (10) `--radius-lg` (14) `--radius-pill` (999) `--shadow` |
| type | `--font-ui` `--font-head` `--font-mono` |

The five `--accent-*` tints are plain `rgba()` tokens, NOT derived from `--accent` — a theme that changes the accent must set them too (Forest does). The newer hover and active washes (`.rail-btn.on`, `.panel-btn.accent:hover`, the document flash, …) use `color-mix(in srgb, var(--accent) N%, transparent)` and follow the accent for free.

A one-shot script (`tokenize-css.mjs`, removed after the conversion — git history has it) did the mechanical replacement once (302 literals → `var(--token)`); `scripts/check-theme-tokens.mjs` runs inside `npm run check` and fails when `:root` and `DEFAULT_TOKENS` drift, when a NEW literal colour appears below `:root`, when a `var()` without a fallback names a token `:root` does not define, or when a raw `ui-monospace` stack comes back.

## The one-off literals that stay

92 distinct colours below `:root` are still literals (`scripts/theme-literals.baseline.txt`; 114 before FP2-1 — the pass promoted the blue slot handle, the scrollbar thumb, the INFO / RUNNING blue and every cool-cast grey to tokens, and flattened the tinted glass washes such as `rgba(12,12,16,x)` to true neutrals `rgba(12,12,12,x)`). What remains: per-state chip colours (amber/green/red states such as `#ffb45e`, `#34d399`, the note's `#241d0e` / `#7a6428` sand), the Library colour labels (`.color-dot.blue #539bf5` is a LABEL, not a cast — it stays blue on purpose), the black-and-white glass washes (`rgba(255,255,255,x)`, `rgba(0,0,0,x)`), and the `var(--x, #fallback)` fallbacks in the Terminal rules that never render while the token exists. They are the long tail — each used once or twice — and naming them would not make a theme better. A theme cannot change them; that is stated here so nobody is surprised.

Honest limits: `--white` means literal white (hover borders, text on the coloured `--media` / `--danger` fills) — text on the ACCENT fill uses `--text-on-accent`, and a light theme must redefine `--text` / `--bg` / `--text-on-accent`, not `--white`; the node identity colours in `nodeManifests.ts` (minimap) bypass `--image` / `--video`, and the minimap's grey fallback (`#4a4a4a`) and the cards' LOD grey (`#3a3a3a`) are literals in TS. When you need a new colour: use an existing token; if none fits, add one to `:root` AND `DEFAULT_TOKENS` (the gate enforces the pair), never a bare literal. After removing literals run `node scripts/check-theme-tokens.mjs --update` once and put the new count here.

## Where CSS variables cannot reach — `cssToken()`

An SVG stroke prop, a React Flow prop and a canvas-2D `fillStyle` cannot say `var(--x)`. `src/theme/cssToken.ts` reads the live value from `:root` (`getComputedStyle`), caches it, and forgets the cache when a theme is applied; in Node (tests) it falls back to `DEFAULT_TOKENS`. The sites: edge strokes (`FlowEdge.tsx`), the grid dots and the minimap mask (`FlowCanvas.tsx`), the waveform/handles/playhead of the timeline (`Timeline.tsx`). Components that read tokens (`FlowEdge`, `FlowCanvas`, `Timeline`) call `useThemeVersion()` so a theme change re-renders them. Without a DOM (tests) `cssToken` answers from the ACTIVE theme's map, then the default map.

## Themes

- `src/kernel/registry/themes.ts` — `registerTheme({ id, name, tokens, fontFaces?, css?, pluginId })`, `applyTheme(id)` (clears the previous theme's keys the new one does not set, so unset tokens fall back to the stylesheet), `listThemes`, `activeTheme`.
- Built-in: `default` — **Graphite**, the `:root` values — and `forest` — **Forest (green-black)**, the pre-FP2-1 palette: green-tinted blacks, the dark-orange accent and its tints, the old identities and blue-grey canvas group. Forest is a PARTIAL map of 45 tokens: only the ones whose value differs from Graphite (a test refuses a repeated default), so the four FP2-1 tokens fall back to Graphite's neutrals — dark ink on the orange accent reads better than the old white did. Forest replaced Slate (cool grey, blue accent) in FP2-1; `SLATE_TOKENS` no longer exists.
- A plugin: `ctx.themes.register({ id: "storm", name: "Storm", tokens: { "--accent": "#123456" } })`. A theme goes away WITH its plugin (Phase 8): deactivating or uninstalling unregisters it, and if it was the active theme the default is re-applied on the spot.
- A third-party THEME PLUGIN is three installed files and zero source edits — the working example is `examples/plugins/storm-theme/`, the walkthrough is `plugin-author-quickstart.md`.
- Commands: `theme.list`, `theme.set { id }` (applies, remembers it as the kernel setting `theme`, emits `theme.changed`); the picker is Settings → Theme. The remembered theme is applied at boot right after the settings load, while the boot overlay still covers the shell.
- The boot splash in `index.html` carries Graphite's colours written out (the static splash and the live `.boot` rules must look identical) — a change to `--bg`, `--panel`, `--border-2`, `--text` or `--text-dim` is a change there too.

## Fonts and the CSP note

Inter and Poppins are fetched from Google Fonts in `index.html` (internet at runtime; offline the stack falls back to Segoe UI). A theme can swap to *installed* fonts through `--font-ui` / `--font-head` / `--font-mono` and may add `@font-face` rules through `fontFaces` (installed or `file://` faces only — a theme cannot add a web font). `app.security.csp` is `null` today; if a CSP is ever set, `font-src`/`style-src` must allow `fonts.googleapis.com` and `fonts.gstatic.com`.

## Not tokenized: type sizes (backlog)

191 `font-size` declarations over 15 px values (68 of them half-pixel — 10.5, 11.5, 12.5 …) stay literal. A theme changes colours, not layout; a type scale needs a layout audit first. Logged in chapter 17.
