---
name: bcv-handbook
description: The B-Roll Canvas kernel handbook for plugin authors and agents — commands, events, runs, media handles, manifests, errors; use when building on or talking to the kernel.
---

# Kernel handbook

## Purpose

The handbook is the reference for two readers: a **plugin author** who builds on the kernel, and an **agent** that talks to it through the command bus or the MCP gateway. Each page states the shapes, the rules and the doors of one part of the platform — what a command looks like, what an event carries, how a run is guaranteed a status, how media travels, what a manifest may declare. The architecture guide in `docs/architecture` explains the *design* — why the parts are shaped this way; the handbook tells you how to use them.

The kernel is small on purpose. Everything a plugin or an agent can do goes through **commands** (the only door in) and comes back as **events** (the only door out); every unit of work is a **run** with a guaranteed status; every piece of media travels as a **handle**, never as bytes; every node type is a **manifest** the registry answers for; every tab, panel, theme and setting is a **contribution** a plugin makes through its context.

## Pages

| Page | What it covers |
| --- | --- |
| [commands.md](commands.md) | `CommandSpec`, invocation / result envelopes, naming, the bus pipeline, registering, the I12 scope |
| [command-catalog.md](command-catalog.md) | every core command with params, undo mode, availability, agent visibility (plus the plugin commands, marked) |
| [events.md](events.md) | the hub (subscribe / emit / throttle), the live catalog with payloads and delivery modes (`run.*`, `engine.modeChanged`, …), the `canvas.changed` warning |
| [runs-and-processes.md](runs-and-processes.md) | the run registry (guarantee / enrich split), the state machine, cancellation end to end, the Processes tab, `KernelApi` / `system.snapshot`, the `NOT_CONFIGURED` story |
| [media-plane.md](media-plane.md) | handles, the kernel URL cache, the probe cache, video slots, the seven golden rules with instruments, the life of one video, the named exceptions |
| [node-types.md](node-types.md) | the node-type and data-type registries, manifests field by field, the one connection rule, capacity, the legal-connections table, `nodes.describe`, what a third-party node cannot do |
| [plugins.md](plugins.md) | the plugin host: the folder, the manifest, `activate(ctx)` member by member, the citizenship obligations the SDK enforces, contribution points, failed / disabled states, the core plugins |
| [settings.md](settings.md) | declarative settings and secrets: spec → form → storage (keychain or the warned fallback) → `require` → `CONFIG_MISSING`; dangerous settings and the provider section; the reset |
| [theming.md](theming.md) | the tokens, themes as token maps, `cssToken()`, the one-off literals that stay, fonts / CSP |
| [errors.md](errors.md) | `KernelError` house style, the canonical `CONFIG_MISSING` story, `NOT_CONFIGURED` for transports |
| [installing-plugins.md](installing-plugins.md) | installing from a folder or a .zip, the consent screen (arbitrary code — the honest warning), enable / disable / reload, uninstall and the secrets question, troubleshooting |
| [plugin-author-quickstart.md](plugin-author-quickstart.md) | a third-party plugin from zero: the three-file walkthrough, the single-bundle rule, `globalThis.BCV` for components, docs-as-skills, re-consent on version bumps, hot reload |
| [agent-gateway.md](agent-gateway.md) | the localhost MCP server: connecting Claude Code or curl, the per-launch bearer token, the tools, NO_PROJECT, recipes, the ⚡ badge, the security model |
| [workers.md](workers.md) | OS workers: the worker binaries, the supervisor (heartbeats, crash restarts, metrics), NDJSON, byte-for-byte hash parity, the `kernel.workerHash` flag + fallback, `worker.kill` |
| [generation-providers.md](generation-providers.md) | the gen-kit / provider split: the `GenerationProvider` contract, the kit-owned poll loop, one job per Run click, references on the wire, the provider ref on cards and the `flow.*` media commands, `models.json` + capabilities, the node-type factory, the runtime seam, the I15 wall, "write the next provider in an afternoon" |
| [inspector.md](inspector.md) | the canvas Inspector: one column with MediaView (the one preview box), the Adjust aside, the Audio section for sound, the collapsible Details block, contributing a section or a preview (`appliesTo`, the scroll rule), the slider undo contract (I19), the screenshot, fullscreen exits and keys, `displayName` |
| [color-pipeline.md](color-pipeline.md) | the colour pipeline: the Adjust schema (Basic + HSL), the per-pixel maths in order, the 33³ LUT (preview = export), the one WebGL2 renderer and its lease, the spatial pass ("near-identical"), graded thumbnails (I16), the `adjust.*` commands, the budgets, what is reserved |
| [navigator.md](navigator.md) | the Navigator: canvases + the node tree (result cards under their generator), search by any prompt word, selection mirrored both ways, keyboard and context menu, copy scopes ("copy with workflow"), the `nav.*` commands, the 2 ms selector budget, in-house windowing |
| [sidebar-and-dock.md](sidebar-and-dock.md) | the left dock: the icon strip + one open panel, the `sidebarPanels` contribution (registry, `ctx.sidebar.registerPanel`, manifest), the three core panels (Navigator, Lines, Library with its own head), `sidebar.*` + Ctrl+B, persistence, the derived `libOpen.canvas`, the bottom dock's node-type buttons from manifests |

The **harness** (the plan of record, the Storyboard, the four checks, knowledge, replay) is one architecture chapter — [chapter 19](../architecture/19-the-harness.md). Its handbook parts: the plugins' rows and command lists in [plugins.md](plugins.md), every `plan.*` / `check.*` / `knowledge.*` / `replay.*` / `spend.*` command in [command-catalog.md](command-catalog.md), the spend gate in [commands.md](commands.md), `spend.changed` and `plan.changed` in [events.md](events.md), `NEEDS_APPROVAL` in [errors.md](errors.md) and the agent door's tools (including `briefing`) in [agent-gateway.md](agent-gateway.md).

Source of truth for every shape: `src/kernel/protocol/` (zod schemas with `.describe()` on every field). The folder rule — no React, React Flow, Tauri, zustand or slice imports under `src/kernel/` — is enforced by `tests/kernelImports.test.ts`. The bus lives in `src/kernel/commands/`; the app registers its commands from `src/commands/`.
