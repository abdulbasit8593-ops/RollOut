---
name: bcv-verify
description: Runs the B-Roll Canvas phase gate and smoke checklists (type-check, tests, build, ClipPilot grep, Chrome and Tauri smokes) before any claim of "done", "verified" or "gate green"; use at the end of every task or phase.
---

# bcv-verify

1. `bash scripts/verify.sh` — must end with `PASS: gate green` (check + build + ClipPilot grep). Paste the tail of its output as evidence.
2. Chrome smoke (`npm run dev` → http://localhost:5173): open a project → drop an image → placeholder Run (engine chip in the Terminal header set to *placeholder*) → Ctrl+Z → Ctrl+Shift+Z → Ctrl+C / Ctrl+V a card → visit every tab twice → reload → data intact; no console errors.
3. Tauri smoke (`npm run tauri dev`) whenever Rust or platform code was touched: OS drop, Import picker, hover playback.
4. Phase-specific grep audits and instrumentation numbers from the phase section of `docs/BCV_PLATFORM_PROMPT.md`.
5. Never assert green without the command output. If a gate fails, stop and report — do not weaken assertions (invariant I4).
