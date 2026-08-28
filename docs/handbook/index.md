---
name: bcv-handbook
description: The B-Roll Canvas kernel handbook for plugin authors and agents — commands, events, runs, media handles, manifests, errors; use when building on or talking to the kernel.
---

# Kernel handbook

The kernel is small on purpose. Everything a plugin or an agent can do goes through **commands** (the only door in) and comes back as **events** (the only door out); every unit of work is a **run** with a guaranteed status; every piece of media travels as a **handle**, never as bytes.

| Page | What it covers | Status |
| --- | --- | --- |
| [commands.md](commands.md) | `CommandSpec`, invocation/result envelopes, naming | Phase 1 shapes; the bus lands in Phase 2 |
| [events.md](events.md) | the event catalog, `EventCtx`, the no-bytes rule | Phase 1 shapes; the hub lands in Phase 3 |
| [runs-and-processes.md](runs-and-processes.md) | `RunStatus` state machine, the card-word mapping | Phase 1 shapes; RunRecords land in Phase 4 |
| [media-plane.md](media-plane.md) | `MediaHandle`, `MediaMeta`, `handleId` | stub until Phase 5 |
| [plugins.md](plugins.md) | manifests, contribution points, the citizenship contract | stub until Phase 7 |
| [errors.md](errors.md) | `KernelError` house style, the CONFIG_MISSING story | Phase 1 |

Source of truth for every shape: `src/kernel/protocol/` (zod schemas with `.describe()` on every field). The folder rule — no React, React Flow, Tauri, zustand or slice imports under `src/kernel/` — is enforced by `tests/kernelImports.test.ts`.
