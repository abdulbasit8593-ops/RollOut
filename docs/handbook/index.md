---
name: bcv-handbook
description: The B-Roll Canvas kernel handbook for plugin authors and agents — commands, events, runs, media handles, manifests, errors; use when building on or talking to the kernel.
---

# Kernel handbook

The kernel is small on purpose. Everything a plugin or an agent can do goes through **commands** (the only door in) and comes back as **events** (the only door out); every unit of work is a **run** with a guaranteed status; every piece of media travels as a **handle**, never as bytes; every node type is a **manifest** the registry answers for; every tab, panel, theme and setting is a **contribution** a plugin makes through its context.

| Page | What it covers | Status |
| --- | --- | --- |
| [commands.md](commands.md) | `CommandSpec`, invocation/result envelopes, naming, the bus pipeline, registering, the I12 scope | Phase 2: the bus is live |
| [command-catalog.md](command-catalog.md) | every core command with params, undo mode, availability, agent visibility | Phase 2 (drift-tested); 102 core commands after FP1-2 (+ the plugin commands, marked) |
| [events.md](events.md) | the hub (subscribe/emit/throttle), the live catalog with payloads and delivery modes, the `canvas.changed` warning | Phase 3: the hub is live; Phase 4 added `run.*` + `engine.modeChanged` |
| [runs-and-processes.md](runs-and-processes.md) | the run registry (guarantee/enrich split), the state machine, cancellation end to end, the Processes tab, `KernelApi`/`system.snapshot`, the `NOT_CONFIGURED` story | Phase 4: runs are live |
| [media-plane.md](media-plane.md) | handles, the kernel URL cache, the probe cache, video slots, the seven golden rules with instruments, the life of one video, the named exceptions | Phase 5: the media plane is live |
| [node-types.md](node-types.md) | the node-type and data-type registries, manifests field by field, the one connection rule, capacity, the legal-connections table, `nodes.describe`, what a third-party node cannot do yet | Phase 6: the registries are live |
| [plugins.md](plugins.md) | the plugin host: the folder, the manifest, `activate(ctx)` member by member, the citizenship obligations the SDK enforces, contribution points, failed/disabled states, the core plugins | Phase 7: the host is live |
| [settings.md](settings.md) | declarative settings and secrets: spec → form → storage (keychain or the warned fallback) → `require` → `CONFIG_MISSING`; dangerous settings and the provider section (moved to google-flow-nodes in FP1-1); the reset | Phase 7 |
| [theming.md](theming.md) | the 60 tokens, themes as token maps, `cssToken()`, the one-off literals that stay, fonts/CSP, the type-size backlog | Phase 7 |
| [errors.md](errors.md) | `KernelError` house style, the canonical `CONFIG_MISSING` story, `NOT_CONFIGURED` for transports | Phase 1, Phase 7 |
| [installing-plugins.md](installing-plugins.md) | installing from a folder or a .zip, the consent screen (arbitrary code — the honest warning), enable/disable/reload, uninstall and the secrets question, troubleshooting | Phase 8: the loader is live |
| [plugin-author-quickstart.md](plugin-author-quickstart.md) | a third-party plugin from zero: the three-file Storm walkthrough, the single-bundle rule, `globalThis.BCV` for components, docs-as-skills, re-consent on version bumps, hot reload | Phase 8 |
| [agent-gateway.md](agent-gateway.md) | the localhost MCP server: connecting Claude Code or curl, the per-launch bearer token, the 14 tools, NO_PROJECT, recipes, the ⚡ badge, the security model | Phase 10: the gateway is live |
| [workers.md](workers.md) | OS workers: the media-worker binary, the supervisor (heartbeats, crash restarts, metrics), NDJSON, byte-for-byte hash parity, the kernel.workerHash flag + fallback, worker.kill | Phase 11: workers are live |
| [generation-providers.md](generation-providers.md) | the gen-kit / provider split: the GenerationProvider contract, the kit-owned poll loop, models.json + capabilities, the node-type factory + v6 aliases, the runtime seam, the I15 wall, and "write the Higgsfield plugin in an afternoon" | FP1-1: providers are live |
| [inspector.md](inspector.md) | the canvas Inspector: MediaView (the one preview box), Edit / Details, trim + speed, contributing a section (`appliesTo`, the scroll rule), the slider undo contract (I19), fullscreen exits and keys, displayName | FP1-2: the Inspector is live |
| [color-pipeline.md](color-pipeline.md) | the colour pipeline: the Adjust schema (Basic + HSL), the per-pixel maths in order, the 33³ LUT (preview = export), the one WebGL2 renderer and its lease, the spatial pass ("near-identical"), graded thumbnails (I16), the `adjust.*` commands, the budgets, what is reserved | FP1-3: grading is live |
| [navigator.md](navigator.md) | the Navigator: canvases + the node tree (result cards under their generator), search by any prompt word, selection mirrored both ways, keyboard and context menu, copy scopes ("copy with workflow"), the `nav.*` commands, the 2 ms selector budget, in-house windowing | FP1-4: the Navigator is live |
| [sidebar-and-dock.md](sidebar-and-dock.md) | the left dock: the icon strip + one open panel, the `sidebarPanels` contribution (registry, `ctx.sidebarPanels.add`, manifest), the three core panels (Navigator, Lines, Library — moved from the right rail), `sidebar.*` + Ctrl+B, persistence, the derived `libOpen.canvas` | FP1-4: the dock is live |

Source of truth for every shape: `src/kernel/protocol/` (zod schemas with `.describe()` on every field). The folder rule — no React, React Flow, Tauri, zustand or slice imports under `src/kernel/` — is enforced by `tests/kernelImports.test.ts`. The bus lives in `src/kernel/commands/`; the app registers its commands from `src/commands/` (Phase 2).
