---
name: bcv-plugin-processes
description: Explains the Processes tab of B-Roll Canvas — active and recent runs with Cancel, the queue/ingest/busy counters, the Media card, the engine chip and the action-log tail — and how it is a plain plugin contribution; use when reading run status, cancelling work, or converting another tab to a plugin.
---
<!-- AUTO-SYNCED from src/plugins/processes/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Processes

**In one sentence:** the tab that shows what the kernel is doing right now — every *run* (a unit of slow work with a guaranteed lifecycle) with a Cancel button, plus the pressure counters — and, since Phase 7, a plain plugin.

## What it contributes
- One global tab `processes` (order 30, icon `Activity`).
- No commands of its own: Cancel dispatches the kernel's `run.cancel` / `run.cancelAll`; "show node" dispatches `workspace.switchCanvas` + `view.set`.

## How it works
- The run registry is read through one cached snapshot (`useSyncExternalStore`) that `run.*` events invalidate — the subscription is made with `ctx.events.on` in `activate`, so deactivating the plugin also unsubscribes.
- While a run is active a 1 s tick refreshes elapsed times and stall detection; idle, a slow tick keeps the Media card honest.
- Rows are attributed: a run started by a plugin shows `plugin <id>` on hover.

## How to extend it
- A new card: add a `.proc-card` in `ProcessesView.tsx`; read kernel instruments only (`runRegistry`, `mediaService.stats()`, the action log) — never a slice store.
- The engine chip becomes a read-only badge once the FlowPilot settings section exists (Phase 7, Task 10).
