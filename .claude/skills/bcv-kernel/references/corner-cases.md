# Corner-case ledger C1–C30 (verbatim from the conversion spec, v2.1 — the spec file itself was removed after the conversion completed 2026-08-31; this copy is now the authority, and git history keeps the original)

## Corner-case ledger (check applicable items every phase)

**C1 Browser mode** — feature-detect like `platform.ts`; gateway/workers/keychain are
desktop-only with visible fallbacks; kernel runs in Chrome AND Node.
**C2 StrictMode** — boot registrations idempotent/ref-guarded (dev effects run twice).
**C3 The gate window** — before the FIRST `openCanvas`: `canvasStore.id===null`,
`getRf()` null; but `leaveProject` never resets `canvasStore.id` (nor `getRf()`), so
after the first project switch the gate screen sits over a stale, hidden canvas —
guard `canvasOpen` with `activeId !== null && canvasStore.id !== null` (or reset on
leave; P2.1); `availableWhen` guards + `getRf()?.`; autosave keeps the `s.id` gate.
**C4 `loadDoc` wipes undo** — commands must not assume history across canvas switch;
Actions Undo disables on switch.
**C5 Snapshot discipline** — never snapshot hydration/status patches; one snapshot
per action; the ref-upload ordering quirk (07 §8.8) is pre-existing — log, don't
silently "fix".
**C6 Known inconsistencies stay** unless asked: rename not undoable; selection bumps
rev, selectAll doesn't (04 §5.5e).
**C7 Boot ordering** — `initApp` awaits slice inits before plugin activation and
project side-effects (fixed Phase 5.4); keep the boot trace.
**C8 RF v12** — a node inserted in the same tick as its edges draws them on frame 1
only because its box and `handles` are DECLARED (createNode.ts; step R retired the
rAF `refreshEdges()` / `updateNodeInternals` re-measure — never bring it back, it would
re-measure culled cards); `zIndex` stays 0 (edges inherit and vanish); piles order by
array position.
**C9 Event storms** — `onNodesChange` fires per pointer move; canvas subscribers
throttle ~10/s; terminal never logs per-change events.
**C10 Physical pixels** — Tauri drop coords ÷ `devicePixelRatio` (platform.ts:83-85).
**C11 HTML5 DnD is dead** in-app on Windows — new drags are pointer-based
(dockDrag pattern).
**C12 Placeholder kind lie** — a dropped file's card is born with
`kind: kindFromName(name) ?? "video"` and `needsProbe: true`; the probe reads it
as that kind and its settle writes the facts; never hand-build asset placeholders.
**C13 Posters are shared** — canvas duplication shares keys; deleting a canvas never
deletes posters; any future GC ref-counts across canvas+library+prompts+studio first.
**C14 Ephemeral browser files** die on reload — provenance/handles tolerate dead
paths (`ephemeral` handles render the poster, warn on play).
**C15 Engine safety** — testMode default true; Lite pin; picker "lies" by design;
the Settings credit-spend confirm does not exist yet — Phase 7 (P7.2.4) CREATES it
(today the only switch is the Terminal `EngineChip`, no confirm); §0 item 5 always.
**C16 References ride the request as `GenRef`s** (`refs` / `frames`; the provider decides
bytes-vs-id) — snapshots and Processes must say exactly what was sent, never more.
**C17 The Terminal is a bounded ring (2500 lines, the oldest non-error evicted first)** — audit data lives in action log + run history, never only
the terminal.
**C18 Ids** — keep `newId`; fix hand-rolled stragglers (`takeScreenshot`)
opportunistically.
**C19 `CanvasDoc` embeds RF types** — no React Flow upgrade during this migration.
**C20 `view` widening** ripples into `useShortcuts`/`setView` — but produces ZERO
compiler errors (every consumer is a string comparison or literal argument); the P7.3
grep audit (9 sites in 6 files) is the checklist.
**C21 SCHEMA_VERSION discipline** — bumps at Phases 1 (3) and 12 (4), plus wherever
a normalization lands (P2.3's edge-slot fix); migration + test in the same commit;
load-time funnel semantics preserved: a mismatch ⇒ restamp + normalize, never reject
(the funnel is stamp-only today — the v1→v2 call is commented out).
**C22 Vitest is Node** — no DOM in kernel tests; `fake-indexeddb/auto`;
`createCanvasStore()` factory; guard `localStorage`/`createObjectURL` like existing
code.
**C23 Agent + plugin security** — gateway 127.0.0.1 + bearer only; installed plugins
are full-trust behind consent (v1) — say so plainly in the consent screen and
handbook; secrets never in events/logs/snapshots; ACL never widens for convenience.
**C24 Media golden rules** (Phase 5) bind every phase after it — especially: events
carry handles not Blobs; no `fetch()` of whole media for display; URL cache is the
only URL minter for blob-store keys, and MediaService owns/counts the rest.
**C25 Object URLs are never revoked** by design (speed) — instrument size; GC is a
measured future decision recorded in chapter 17, not a drive-by.
**C26 FlowPilot is external** — may be down/slow/CORS-blocked; placeholder is the
universal fallback, one click away.
**C27 `queuePending` never below 0**; Phase 3 centralizes it — no new manual bumps.
**C28 Windows path dup detection** compares raw strings — known; don't build on
`path` equality; content hash is the real identity.
**C29 Plugin failure containment** — a throwing plugin (activate, handler, executor)
is narrated and contained; the app never white-screens because of a plugin.
**C30 Secrets hygiene** — CONFIG_MISSING details name the setting KEY, never any
stored value; masked in UI; excluded from "Copy for AI". `env_var` is a generic env
reader (the `OPENROUTER_API_KEY` path, docsStore.ts:299-320) — retire or restrict it
once that key moves to a secret (P7.2.5).

---

