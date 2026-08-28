---
name: bcv-handbook-runs
description: The B-Roll Canvas run lifecycle (queued, running, done, failed, cancelled, interrupted), the legal transitions the kernel guarantees, and how result-card words map onto run statuses; use when starting, reporting or displaying work.
---

# Runs and processes

A **run** is one unit of work with a guaranteed lifecycle. The kernel owns the transitions; a plugin only *enriches* a run (progress percent, status text). Today runs are logical (a generation, a probe); when OS workers arrive (Phase 11) real processes join the same table.

```text
queued ──▶ running ──▶ done
  │           ├──────▶ failed
  │           ├──────▶ cancelled
  │           └──────▶ interrupted   (the app closed mid-run; derived on load)
  ├──────────────────▶ cancelled     (cancelled while waiting)
  └──────────────────▶ failed        (rejected before it ever started)
```

`LEGAL_TRANSITIONS` is the table above; `assertTransition(from, to)` throws `KernelError("BAD_TRANSITION")` for anything else; `isTerminal(s)` is true for the four end states. Reserved for Phase 11 (not statuses yet): `unresponsive` (missed heartbeats — a flag on a running run) and `crashed` (→ `interrupted` with stderr detail).

## Card words ↔ run status

Result cards on the canvas (`genImage`, `genVideo`) store a `GenStatus`; the table `GEN_STATUS_TO_RUN_STATUS` maps it:

| Card word | Run status |
| --- | --- |
| `queued` | `queued` |
| `generating` | `running` |
| `ready` | `done` |
| `failed` | `failed` |
| `cancelled` | `cancelled` |

`interrupted` has no card word: `runStatusFromCard(status, error)` returns it when a `failed` card's error starts with `Interrupted` — the text the load-time migration writes for cards that were in flight when the app closed.

RunRecords, cancellation and the Processes tab land in Phase 4.
