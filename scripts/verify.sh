#!/usr/bin/env bash
# Phase gate: type-check + unit tests + production bundle + the ClipPilot grep.
# Exit non-zero on any failure. Runs under Git Bash on Windows.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== npm run check"; npm run check
echo "== npm run build"; npm run build
echo "== ClipPilot gate (must be empty)"
if grep -rniE "clippilot|merge[ _-]?(contract|surface)" src README.md docs/architecture; then
  echo "FAIL: ClipPilot mentions remain"; exit 1
fi
echo "PASS: gate green"
