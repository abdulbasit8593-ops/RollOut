---
name: bcv-plugin-storm-theme
description: Explains the Storm theme example plugin — the smallest real installed plugin (a manifest, one bundle that registers a deep-blue token map, this page); use as the template for a third-party theme plugin or as the install acceptance demo.
---

# Storm theme

**In one sentence:** the smallest real installed plugin — three files that recolour the whole app with zero source edits.

## What it contributes

- One theme, `storm` ("Storm (deep blue)") — a token map over `--bg`, the panels, the borders and `--accent`.

## How it works

`plugin.json` declares the theme and this docs page; `ui/bundle.js` exports `activate(ctx)` which calls `ctx.themes.register(...)` with the token map. The moment the plugin is enabled the theme appears in Settings → Theme and `theme.list`; picking it repaints CSS, the canvas edges, the minimap and the timeline. Disabling or uninstalling the plugin removes the theme — and if Storm was active, the default look returns.

## How to extend it

Copy the folder, change `id`/`namespace`/`name` and the token values (`docs/handbook/theming.md` lists every token), bump `version`, install it. A theme may also carry `fontFaces` (installed fonts only) and extra `css`.
