---
name: bcv-plugin-replay
description: Explains the replay plugin of B-Roll Canvas — a generation provider that hands back pictures and clips recorded earlier in a kit folder, with simulated costs, so the harness can be shown and tested without spending credits; its three settings (sourcePath, creditsPerVideo, creditsPerImage); use when working under src/plugins/replay/ or setting up a demo.
---
<!-- AUTO-SYNCED from src/plugins/replay/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Replay

## Purpose

Showing or testing the whole production flow — plan, generate, check, approve, cut — should not cost money or depend on a service being up. The **replay** plugin is a generation provider that makes nothing: it answers each request with a picture or clip recorded earlier in a kit folder, and counts a simulated cost, so every later step of the flow runs exactly as it would with a real provider.

Today the plugin is a skeleton: it declares its settings and activates. The provider and the `replay.*` commands arrive in a later step. It is registered AFTER the existing provider plugin, so the existing provider stays the active one (the generation kit uses the first registered).

## Words first

- **Generation provider** — a plugin that turns a request (prompt, model, references) into pictures or clips, through the generation kit.
- **Recorded kit folder** — a folder of an ad made earlier, with its pictures and clips; replay hands those back.
- **Simulated cost** — what a replayed take counts in the spend records; marked simulated, nothing is charged.

## What it contributes

| Kind | What |
| --- | --- |
| Settings | `sourcePath` (string, "Recorded kit folder", default empty — replay has nothing to answer with), `creditsPerVideo` (number, "Simulated credits per video", default 10), `creditsPerImage` (number, "Simulated credits per image", default 0) — shown in Settings → Plugins |
| Tab | none |
| Commands | none yet |
| Provider | none yet |

## How it works

The host registers the three settings when the plugin is registered (before activation), so Settings shows them even while the plugin is switched off. `activate` logs one debug line and returns a no-op disposer.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Replay is a provider plugin like any other | Every later step (checks, approvals, the cut) runs unchanged on a replayed take | A test-only code path |
| Costs are simulated and say so | A demo shows the spend flow without charging anything | No cost at all (the spend flow would go untested) |
| Registered after the existing provider | The existing provider stays the active one | Making replay the default |
| Its descriptions never name another provider | Nothing provider-specific lives outside that provider's own plugin | Naming the provider it stands in for |

## How to extend it

- Register the provider and the commands in `activate` (never at module evaluation); read the settings with `ctx.settings.get`.
- Each new command needs a row in `docs/handbook/command-catalog.md` with `*(plugin: replay)*`.
