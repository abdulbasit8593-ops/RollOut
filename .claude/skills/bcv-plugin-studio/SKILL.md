---
name: bcv-plugin-studio
description: Explains the Studio tab of B-Roll Canvas — the ready-video pool of the open canvas fed by ctx.media.pool() with zero re-reads, named reorderable sequences persisted in broll-studio and played through the fullscreen slot as one cancellable run, the studio.* commands, and the explicit v0 non-goals; use when working on Studio, consuming the media pool from a plugin, or as the reference plugin whose every KERNEL interaction goes through the public PluginContext.
---
<!-- AUTO-SYNCED from src/plugins/studio/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Studio

**In one sentence:** every READY video of the open canvas as poster cards, sequences you name and reorder, and a Play that runs the whole cut through the one fullscreen player — the Phase 9 reference plugin.

**The honest boundary of "the reference plugin":** every KERNEL interaction goes through the public `PluginContext` — the pool via `ctx.media.pool()`, commands, events, runs and logging via ctx, ZERO kernel singletons imported (no other core plugin can say that). Three named app-layer exceptions, which in-repo plugins share and an installed third-party bundle cannot reach yet: the view dispatches with the app's `run()` and media hooks (`usePosterUrl` / `useMediaUrl` / `useVideoSlot` — the kernel has no React); the active project id and the fullscreen player come from the app stores (`useProjects` / `useApp` — `setFullscreen` is an I12-exempt surface; a `ctx.project` and a player surface are open SDK gaps, chapter 17); and `broll-studio` registers its closer directly with the kernel databases service (`ctx.databases` does not exist yet).

## What it contributes

- One project-scoped tab `studio` (order 15).
- Commands `studio.listSequences / createSequence / addToSequence / moveClip / removeClip / renameSequence` (agents too) and `studio.deleteSequence / studio.play` (UI only — deleting user data and taking over the screen stay human).
- Its own database `broll-studio` (one `sequences` store, project-scoped by field; in the factory-reset list; `project.delete` cascades it).

## The feed contract (P9.3 — read this before consuming the pool)

- `ctx.media.pool()` → `{ nodeId, nodeType, name, handle, meta }[]`: every READY `genVideo` and `asset` video of the **OPEN canvas**. Piled cards are included (a pile is a layout fact); a ready card that names no source is excluded.
- **Reactivity:** subscribe to `studio.poolChanged` (the kernel's event — ids only, throttled 100 ms, flushed on canvas switch) and re-read the pool. A plugin must **never emit `studio.poolChanged` itself** — the namespace overlap is deliberate, the event belongs to the kernel.
- **Zero re-reads:** playback URLs come from the one kernel URL cache (`useMediaUrl(handle)` / `ctx.media.url`), posters by `meta.posterKey` (`usePosterUrl`). Opening Studio after a generation mints each URL once; every later visit is a cache hit — the gate test proves `urls`, `urlCacheMisses` and `probeCacheMisses` stay flat across tab-switch loops (rules 2 and 5).
- **Durations:** for a generated clip `meta.durationSec` is the REQUESTED length (`requested: true` on its sequence clip), not a probed fact; asset durations are probed.

## Sequences

A `Sequence` is a named ordered list of clips in `broll-studio`. A clip SNAPSHOTS the durable `MediaHandle` plus name/poster/duration — so a sequence still plays after its canvas card is deleted (the bytes live in the blob store). `in`/`out` fields exist in the type for the future timeline and are unused in v0.

## Playback

`studio.play` starts ONE kernel run (`studio.playSequence`, cancellable in Processes) and plays through the fullscreen slot: a single `<video>`, `src` swapped clip by clip (`loop: false`, `onEnded` advances — rule 6: decoders are scarce). Closing the player (Esc/✕) cancels the run; unresolvable clips are skipped with a Terminal warning.

## v0 NON-goals (the roadmap, not oversights)

- No timeline scrubbing engine, no transitions, no export, no in/out trimming — those are future studio items and will slot into runs/workers when they come.
- No clip SKIPPING during playback (close the player and press Play again) — the transport gains it with the future timeline. A clip that fails to load is skipped automatically, with a Terminal warning.
- The pool is the OPEN canvas (the kernel feed's scope), not the whole project.
- Generated clip durations are not probed.
