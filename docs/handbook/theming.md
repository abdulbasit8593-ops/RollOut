---
name: bcv-handbook-theming
description: The B-Roll Canvas theme system — the 87 semantic tokens on :root, the neutral Graphite default and the Forest (green-black) theme, how a theme is a token map a plugin can contribute, cssToken() for the places CSS variables cannot reach, the theme registry and commands, the theme-token gate, the one-off literals that stay, fonts and the CSP note, and the type-size backlog; use when recolouring the app, adding a theme, or adding a new colour anywhere.
---

# Theming

## Purpose

A **theme** is the set of colours, radii, shadows and fonts the whole app is drawn with. The theming system exists so that the app can be recoloured — by the user picking a theme, or by a plugin shipping one — with **zero source edits**, and so that a new colour can never sneak into the stylesheet as a bare literal that no theme could reach.

The goal is one source of truth per colour. Every recurring colour, radius, shadow and font is a **token**: a CSS custom property such as `--accent` or `--panel`, defined once on `:root` in `src/styles.css`. CSS uses a token as `var(--accent)`; JavaScript that cannot use CSS variables (an SVG stroke, a canvas-2D fill) reads the same value through `cssToken("--accent")`.

A theme is then simply a **token map** — `{ "--accent": "#e8762c", … }` — that overrides some tokens. Applying it writes the map onto `document.documentElement.style`, and everything that reads tokens repaints: the CSS, the React Flow edges, the canvas-2D timeline. The kernel's theme registry (`src/kernel/registry/themes.ts`) holds the maps and knows which theme is active; the DOM writer is injected by the app, so the kernel never touches `document`.

A gate inside `npm run check` (`scripts/check-theme-tokens.mjs`) keeps the system honest: the `:root` block and its JavaScript mirror `DEFAULT_TOKENS` must be byte-identical, no NEW literal colour may appear below `:root`, and no `var()` may name a token `:root` does not define.

## Words first

- **Token** — a CSS custom property, e.g. `--accent: #e6e6e6`. CSS uses it as `var(--accent)`; JS reads it with `cssToken("--accent")`.
- **Token map** — `{ "--accent": "#e8762c", "--bg": "#0a100d", … }` — what a theme is.
- **Partial map** — a theme that lists only the tokens it changes; every token it leaves out falls back to the stylesheet's `:root` value.
- **Applier** — the small piece of app code that writes a token map onto `document.documentElement.style` (the kernel never touches the DOM). It lives in `src/plugins/hostWiring.ts` (`configureThemeApplier`).
- **One-off literal** — a colour that appears once, for one element, and has no semantic name. It stays a literal on purpose and is pinned by the gate.
- **Cast** — a faint tint in a "grey" (`#5b6784` is a blue-cast grey; `#6b6b6b` is a true grey). Graphite has none.

## The palette: Graphite (the default)

The default is **neutral**: shades of black, white and grey with no colour cast, after Excalidraw's dark scheme. Surfaces climb from `--bg #121212` through `--panel #1e1e1e` to `--panel-3 #2a2a2a`; borders are `#2e2e2e` / `#333333` / `#454545`; text runs from `--text-bright #f5f5f5` down to `--text-faint #5c5c5c`. The **accent is white** (`--accent #e6e6e6`, `--accent-lit #ffffff`) — a selected chip, the active rail button, a focus ring and the playhead are all white — and because white text on a white fill would vanish, anything that FILLS with the accent writes its text with `--text-on-accent` (`#121212`), never `--white`. The canvas group (edges, grid dots, the selection outline, the waveform, the scrollbar) is true grey. Identities keep their hues, muted a touch (`--video` teal, `--image` violet, `--note` yellow, `--media` orange, `--pink`); `--blue` keeps its NAME for the handle-hover rule but is a light grey (`#bdbdbd`). States (`--danger*`, `--salmon`, `--ok`, `--warn`) stay coloured — a red is a red. The cards sit a step lighter than the panels (`--card-bg #262626`, `--card-head #2c2c2c` for a bar header, `--card-bar #202020` for a generator's settings bar). There is ONE blue, by the owner's choice: `--port-active` (`#4f8cff`), the colour of a media port — `--port-image`, `--port-video`, `--port-media` and `--port-asset` point at it, so the media ports, a filled frame slot and the references port are blue; the arrows and everything else in the media colour keep `--media`'s orange. Nothing else is blue.

The second built-in theme is **Forest** (green-black, below). A remembered theme id that no registered theme claims is simply not found at boot and the default stays applied.

## The tokens (`src/styles.css` `:root`, mirrored by `DEFAULT_TOKENS` in `src/theme/themes.ts`)

87 tokens:

| Group | Tokens |
| --- | --- |
| surfaces | `--bg` `--bg-deep` `--bg-sunken` `--bg-well` `--panel` `--panel-2` `--panel-3` `--border` `--border-2` `--border-strong` `--scrollbar` `--scrollbar-hover` `--badge-bg` |
| text | `--text` `--text-bright` `--text-soft` `--text-soft-2` `--text-dim` `--text-muted` `--text-faint` `--white` `--handle` |
| accent | `--accent` `--accent-lit` `--accent-soft` `--accent-12` `--accent-07` `--accent-05` `--accent-55` (the number = alpha) `--text-on-accent` (the ink on an accent fill) |
| identities | `--video` (teal) `--image` (violet) `--note` (yellow) `--media` (orange) `--blue` (a light grey in Graphite) `--pink` |
| states | `--danger` `--danger-soft` `--danger-2` `--danger-3` `--salmon` `--ok` `--warn` `--info` (the Terminal's INFO level and the RUNNING chip) |
| overlays | `--overlay-72` `--overlay-50` |
| the canvas | `--edge` `--edge-default` `--edge-dim` `--edge-dim-lit` `--grid-dot` `--minimap-bg` `--minimap-mask` `--selection-outline` `--timeline-shade` `--wave` `--wave-dim` `--slot` (the empty frame-slot handle on a video generator) |
| shape | `--radius-sm` (4 px) `--radius-card` (3 px — the one radius of `.react-flow__node`, the node shell's `.ns-card` and its selection ring) `--radius` (6 px) `--radius-lg` (8 px) `--radius-pill` (999 px) `--shadow` |
| type | `--font-ui` (Inter) `--font-head` (Poppins) `--font-mono` |
| the Terminal and the HUD | `--term-bg` (the Terminal's black) `--hud-bg` `--hud-ok` `--hud-warn` (the debug overlay's traffic lights) |
| the node shell | `--port-active` (the one blue: a media port) `--port-default` `--port-image` `--port-video` `--port-media` `--port-asset` `--port-audio` `--port-sound` `--port-annotation` `--port-transcript` `--port-sequence` (the colour of a port by its resolved data type; the four media ones point at `--port-active`, the note one at `--note`) `--ring-gap` (between a card and its selection ring) `--card-fallback` (a card with no average colour) `--card-bg` `--card-head` `--card-bar` (a card's body, its bar header, a generator's settings bar — a step lighter than the panels) |

The five `--accent-*` tints are plain `rgba()` tokens, NOT derived from `--accent` — a theme that changes the accent must set them too (Forest does). The hover and active washes (`.rail-btn.on`, `.panel-btn.accent:hover`, the document flash, …) use `color-mix(in srgb, var(--accent) N%, transparent)` and follow the accent for free.

`scripts/check-theme-tokens.mjs` runs inside `npm run check` and fails when `:root` and `DEFAULT_TOKENS` drift (names or values), when a NEW literal colour appears below `:root`, when a `var()` without a fallback names a token `:root` does not define (an unresolvable `var()` silently voids the whole declaration), or when a raw `ui-monospace` font stack comes back. It prints the live counts: `theme-token gate OK: 87 tokens, 76 one-off literals pinned`.

## The one-off literals that stay

76 distinct colours below `:root` are literals, pinned in `scripts/theme-literals.baseline.txt`. What they are: per-state chip colours (amber / green / red states such as `#ffb45e`, `#34d399`, the note's `#241d0e` / `#7a6428` sand), the Library colour labels (`.color-dot.blue #539bf5` is a LABEL, not a cast — it stays blue on purpose), the black-and-white glass washes (`rgba(255,255,255,x)`, `rgba(0,0,0,x)`), and the `var(--x, #fallback)` fallbacks in the Terminal rules that never render while the token exists. They are the long tail — each used once or twice — and naming them would not make a theme better. A theme cannot change them; that is stated here so nobody is surprised.

Honest limits: `--white` means literal white (hover borders, text on the coloured `--media` / `--danger` fills) — text on the ACCENT fill uses `--text-on-accent`, and a light theme must redefine `--text` / `--bg` / `--text-on-accent`, not `--white`. Two greys live in TypeScript, out of a theme's reach: the node manifests' average-colour fallback (`#4a4a4a` in `src/canvas/nodeManifests.ts`, the `minimapColor` declaration kept for a later minimap — the canvas draws none) and the cards' LOD grey (`#3a3a3a` in the node components). When you need a new colour: use an existing token; if none fits, add one to `:root` AND `DEFAULT_TOKENS` (the gate enforces the pair), never a bare literal. After removing literals run `node scripts/check-theme-tokens.mjs --update` once and put the new count here.

## Where CSS variables cannot reach — `cssToken()`

An SVG stroke prop, a React Flow prop and a canvas-2D `fillStyle` cannot say `var(--x)`. `src/theme/cssToken.ts` reads the live value from `:root` (`getComputedStyle`), caches it, and forgets the cache when a theme is applied (`theme.changed`, and the registry's own subscription); in Node (tests) it answers from the ACTIVE theme's map, then `DEFAULT_TOKENS`. The sites: the edge strokes (`src/canvas/edges/FlowEdge.tsx`), the grid dots (`src/canvas/CanvasBackground.tsx`), the Inspector's dual-range slider (`src/inspector/RangeDual.tsx`) and the Studio timeline's compositor (`src/plugins/studio/timeline/draw.ts`). React components that read tokens at render (`FlowEdge`, `CanvasBackground`, `RangeDual`) call `useThemeVersion()` (`src/theme/useThemeVersion.ts`) so a theme change re-renders them.

## Themes

- `src/kernel/registry/themes.ts` — `registerTheme({ id, name, tokens, fontFaces?, css?, pluginId })` (a kebab-case id; every token name must start with `--`; a second plugin cannot take a taken id) returns a disposer; `applyTheme(id)` clears the previous theme's keys the new one does not set, so unset tokens fall back to the stylesheet; `listThemes` (the default first, then by name), `getTheme`, `activeTheme`, `subscribeThemes`.
- Built-in (`registerBuiltInThemes` in `src/theme/themes.ts`): `default` — **Graphite (default)**, the `:root` values — and `forest` — **Forest (green-black)**: green-tinted blacks, a dark-orange accent and its tints, saturated identities, a blue `--blue`, and a blue-grey canvas group. Forest is a PARTIAL map of 45 tokens: only the ones whose value differs from Graphite (a test refuses a repeated default), so `--scrollbar-hover`, `--info`, `--slot` and `--text-on-accent` fall back to Graphite's neutrals — dark ink on the orange accent reads better than white.
- A plugin: `ctx.themes.register({ id: "storm", name: "Storm", tokens: { "--accent": "#123456" } })`. A theme goes away WITH its plugin: deactivating or uninstalling unregisters it, and if it was the active theme the default is re-applied on the spot and `theme.changed` is emitted. `plugins.uninstall` also rewrites a remembered `kernel.theme` that names a theme nobody registers back to `default`.
- A third-party THEME PLUGIN is three installed files and zero source edits — the working example is `examples/plugins/storm-theme/`, the walkthrough is [plugin-author-quickstart.md](plugin-author-quickstart.md).
- Commands: `theme.list` (every theme with its owner, whether it is active, and how many tokens it overrides), `theme.set { id }` (applies, remembers it as the kernel setting `theme`, emits `theme.changed`); the picker is Settings → Theme. The remembered theme is applied at boot right after the settings load (`applyStoredTheme`), while the boot overlay still covers the shell; a theme owned by an installed plugin does not exist until that plugin activates, so `activatePlugins()` re-applies the stored id once the plugins are up.
- The boot splash in `index.html` carries Graphite's colours written out (the static splash and the live `.boot` rules must look identical — `BootSplash.tsx` uses the same class names) — a change to `--bg`, `--panel`, `--border-2`, `--text` or `--text-dim` is a change there too.

## Fonts and the CSP note

Inter and Poppins are fetched from Google Fonts in `index.html` (internet at runtime; offline the stack falls back to Segoe UI). A theme can swap to *installed* fonts through `--font-ui` / `--font-head` / `--font-mono` and may add `@font-face` rules through `fontFaces` (installed or `file://` faces only — a theme cannot add a web font). `app.security.csp` is `null` in `tauri.conf.json`; if a CSP is ever set, `font-src` / `style-src` must allow `fonts.googleapis.com` and `fonts.gstatic.com`, and `script-src` must allow `blob:` for installed plugin bundles.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every recurring colour, radius, shadow and font is a token on `:root`, mirrored byte for byte by `DEFAULT_TOKENS` | One source of truth per colour; JS and CSS read the same value; a theme reaches everything | Colours spread through the stylesheet |
| A theme is a token map applied by an injected applier; the kernel never touches `document` | The registry runs in Node for tests; a plugin theme is pure data | A theme as a stylesheet file |
| The default palette is Graphite: neutral greys with a white accent and no blue anywhere but the ports | A neutral chrome lets the media's own colours read true; Excalidraw's dark scheme is the model | The green-black Forest look (kept as a second theme); a blue accent |
| The media ports are blue (`--port-active`), the one exception to "no blue", by the owner's choice; the arrows keep `--media`'s orange | a port must be found at a glance on a grey card, and blue is the one hue the palette never uses elsewhere | an orange port (lost against the orange arrows); a grey port |
| A card is a step lighter than the panels (`--card-bg` / `--card-head` / `--card-bar`) | a card must read as a thing on the canvas, not a hole in it | cards in the panel colour |
| Anything filled with the accent writes its text with `--text-on-accent`, never `--white` | White text on the white accent would vanish; a light theme redefines the ink, not `--white` | Deriving the ink from the accent at run time |
| `--blue` keeps its name but is a light grey in Graphite | The handle-hover rule names it; renaming a token rewrites every theme for a cosmetic gain | Renaming the token |
| The accent tints are plain `rgba()` tokens a theme must set itself | CSS cannot derive an alpha from a hex token portably; Forest sets its own | Computed tints |
| Newer washes use `color-mix(in srgb, var(--accent) N%, transparent)` | They follow the accent for free with no extra token | Five more tint tokens |
| The theme-token gate runs inside `npm run check` and ratchets the literal count | A new literal below `:root` fails the build; a removed one tightens the baseline; a typo'd `var()` cannot silently void a rule | A one-time cleanup with no guard |
| 76 one-off literals stay literals, pinned in a baseline file | Each is used once or twice; naming them would not make a theme better | Tokenising the long tail |
| The Library's colour labels stay literal (`.color-dot.blue #539bf5`) | A label is content, not chrome | A token per label |
| Slider gradients are content (CSS strings beside the schema field), not tokens | A temperature ramp means "blue → yellow" in every theme; the gate scans `styles.css` only | Tokens per ramp |
| Forest is a PARTIAL map; the applier clears what the previous theme set and the new one does not | An unset token falls back to the stylesheet, so a theme lists only what it changes | Full maps for every theme |
| A plugin's theme dies with the plugin; an active theme that disappears is replaced by the default at once | The app must never stay painted in a theme that does not exist | Leaving the tokens applied |
| The remembered theme is re-applied after the plugins activate | A theme owned by an installed plugin is not registered until then | Applying only at the settings step |
| `cssToken()` caches and forgets on `theme.changed`; components that read it call `useThemeVersion()` | `getComputedStyle` per frame is too slow; a theme change must repaint the edges and the timeline | Reading `:root` on every render |
| The boot splash in `index.html` repeats Graphite's colours as literals | It must paint before the bundle (and the tokens) exist | A JS-only splash |
| Fonts come from Google Fonts; a theme may add installed `@font-face` rules only | The app ships no font files; a theme must not fetch a web font behind the user's back | Bundled fonts; theme web fonts |
| The canvas draws no minimap; `--minimap-bg` / `--minimap-mask` and the manifests' `minimapColor` stay | The user does not want one; the tokens and declarations cost nothing and a later minimap reads them | Deleting the tokens |
| Type sizes are not tokens | A theme changes colours, not layout; a type scale needs a layout audit first | Tokenising font sizes with the colours |

## Not tokenized: type sizes (backlog)

366 `font-size` declarations over 17 distinct pixel values (129 of them half-pixel — 10.5, 11.5, 12.5 …) stay literal in `src/styles.css`. A theme changes colours, not layout; a type scale needs a layout audit first. The interface scale (`kernel.uiScale`, Settings → Interface) is how the whole app grows on a large screen — see [settings.md](settings.md).
