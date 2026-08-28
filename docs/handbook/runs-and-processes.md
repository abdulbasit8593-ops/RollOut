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
  ├──────────────────▶ failed        (rejected before it ever started)
  └──────────────────▶ interrupted   (the app closed while still queued)
```

`LEGAL_TRANSITIONS` is the table above (treat each row as a set); `assertTransition(from, to)` throws `KernelError("BAD_TRANSITION")` for anything else; `isTerminal(s)` is true for the four end states; `RunStatusSchema` is the zod enum for the wire. Reserved for Phase 11 (not statuses yet): `unresponsive` (missed heartbeats — a flag on a running run) and `crashed` (→ `interrupted` with stderr detail).

## Card words ↔ run status

Result cards on the canvas (`genImage`, `genVideo`) store a `GenStatus` — a vocabulary the kernel owns (`GEN_STATUSES`; `src/types.ts` re-exports the type). The table `GEN_STATUS_TO_RUN_STATUS` maps it:

| Card word | Run status |
| --- | --- |
| `queued` | `queued` |
| `generating` | `running` |
| `ready` | `done` |
| `failed` | `failed` |
| `cancelled` | `cancelled` |

`interrupted` has no card word. When the app closes while a card is queued or generating, the load-time migration marks it `failed` with the exact text `INTERRUPTED_ERROR` (`"Interrupted — the app closed while this was generating."`, exported by the kernel and imported by `storage/migrations.ts`, so the two cannot drift). `runStatusFromCard(status, error)` returns `interrupted` when a `failed` card's error starts with the `INTERRUPTED_PREFIX` sentinel (`"Interrupted —"`). Note the em dash: a transport error that merely begins with the word "Interrupted" is still `failed`.

RunRecords, cancellation and the Processes tab land in Phase 4.
