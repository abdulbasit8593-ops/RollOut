#!/usr/bin/env bash
# Phase gate: type-check + unit tests + production bundle + the ClipPilot grep.
# Exit non-zero on any failure. Runs under Git Bash on Windows.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== npm run check"; npm run check
echo "== npm run build"; npm run build
echo "== the worker binary (Phase 11: bundle.externalBin needs it; dev probes it too)"
node scripts/build-worker.mjs
echo "== cargo check + clippy + test (the WORKSPACE: app + media-worker; the pre-commit hook stays JS-only)"
(cd src-tauri && cargo check --workspace --quiet && cargo clippy --workspace --all-targets --quiet -- -D warnings && cargo test --workspace --quiet)
echo "== ClipPilot gate (must be empty; chapter 17 is the historical log and may name what was removed)"
if grep -rniE "clippilot|merge[ _-]?(contract|surface)" src README.md docs/architecture --exclude=17-kernel-and-plugins.md; then
  echo "FAIL: ClipPilot mentions remain"; exit 1
fi
echo "== Phase 2 gate: UI files dispatch commands, never call doorways directly (tests/commandGate.test.ts is the full list)"
if grep -rnE "(^|[^A-Za-z0-9_])(ingestFiles|importViaPicker|generateImages|generateVideos|addItemToCanvas|sendPromptImageToCanvas|buildDocCanvases|spawnFrameGens|spawnIngredientGens|assignFrameFromSpec|deleteActiveCanvas|sendToLibrary)\(" src --include=*.tsx | grep -v "^src/commands/"; then echo "FAIL: a UI file calls a doorway directly"; exit 1; fi
echo "PASS: gate green"
