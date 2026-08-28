---
name: bcv-handbook-media
description: How B-Roll Canvas refers to media without moving bytes — MediaHandle (blob, file, ephemeral), MediaMeta and handleId; use when passing media between plugins, commands or events.
---

# Media plane (stub — the service lands in Phase 5)

Bytes live in exactly one place (the shared blob store, or a file on disk). Everything else passes a **handle**:

| Handle | Example | Meaning |
| --- | --- | --- |
| `{ src: "blob", key }` | `{ src: "blob", key: "genvid:genvid_abc" }` | bytes in the shared blob store; the key is opaque and may nest (`poster:genvid:<id>`) |
| `{ src: "file", path }` | `{ src: "file", path: "C:\\clips\\a.mp4" }` | on disk; plays through the Tauri asset protocol, never read into memory for display |
| `{ src: "ephemeral", url }` | `{ src: "ephemeral", url: "blob:http://…" }` | browser-mode session blob; dies on reload |

`handleId(h)` gives a stable map key: `<src>:<locator>` — the locator is never split or parsed. `MediaMeta` (`kind`, `durationSec`, `width`, `height`, `avgColor`, `posterKey`, `contentHash`) travels beside a handle, never inside it.

Phase 5 adds the `MediaService` (URL cache, probe cache, instrumentation) and the seven golden rules; until then this page only fixes the shapes.
