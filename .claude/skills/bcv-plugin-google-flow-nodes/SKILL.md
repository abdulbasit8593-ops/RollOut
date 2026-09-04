---
name: bcv-plugin-google-flow-nodes
description: The Google Flow generation provider of B-Roll Canvas — the FlowPilot wire client (submit → poll → download), the declarative models.json catalog, the money-path settings (test mode ON by default; SPEND to disarm), and the honest reference-upload caveat; the folder every future provider (Higgsfield, HeyGen) copies.
---
<!-- AUTO-SYNCED from src/plugins/google-flow-nodes/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Google Flow provider (`google-flow-nodes`)

This plugin is HOW the app talks to Google Flow, through the local **FlowPilot**
service (a FastAPI + Playwright helper that drives a real logged-in Chrome —
default `http://127.0.0.1:8001`). It is deliberately shaped like a third-party
plugin: everything Google-specific lives in this folder and nowhere else (pack
invariant I15).

## What it contributes

- **Two dock buttons** (FP1-5): the gen-kit factory declares `ui.dock` on both generator types ("Image Gen", "Video Gen" — click adds at the centre, drag drops where released), so the bottom dock keeps working with the provider split and empties when this plugin is switched off. Users hide / reorder them in Settings → Dock items.

- **The provider** (`client.ts`): implements the gen-kit's `GenerationProvider`
  contract — `submit` (POST `/api/generate-and-return`), `poll`
  (GET `/api/generation-job`), `download` (the clip URL remembered from the
  COMPLETE poll). The poll LOOP lives in the gen-kit, not here — cadence,
  abort handling and progress heartbeats are identical for every provider.
- **`models.json`**: the declarative catalog (four models today: Nano Banana
  Pro / Nano Banana 2 for images, Veo 3.1 / Omni Flash for video) with each
  model's wire string, test-mode stand-in, tier, and capabilities (aspects,
  durations, frame slots, reference rules, max batch). Validated at load — a
  bad entry is a terminal error naming the field.
- **Settings** (Settings → Google Flow, and the plugin's card): `baseUrl`,
  `projectId`, `concurrency`, and **`testMode`** — ON by default, forcing the
  free/cheapest tier on every request. Turning it OFF is a **dangerous
  setting**: real credits are spent, and you must type `SPEND`.
- **The Settings section**: the engine switch (Google Flow ⇄ placeholder) plus
  the four-value form, moved here from the core Settings tab — a money path
  travels with its plugin.

## The honest caveats (unchanged from day one)

- **References are not sent on the wire.** Image references wired to a
  generator on the canvas are a layout/curation feature today; the FlowPilot
  reference-upload pipeline is not plumbed. A frames-mode video with no
  uploaded start reference fails loudly with FlowPilot's exact field message
  on the card — that is the honest state until the refs pipeline lands.
- `veo-3-1` deliberately wires to the FREE tier (`Veo 3.1 - Lite [Lower
  Priority]`) even with test mode off — upgrading to a paid tier is a
  deliberate `models.json` edit, never an accident.
- A job Google already accepted cannot be recalled: cancelling mid-flight
  stops the app from listening; cancelling during the download means credits
  were already spent — the Terminal says so in both cases.

## Writing your own provider

Copy this folder, then: replace `client.ts` with your wire (implement
`submit`/`poll`/`download`, optionally `cancel`), transcribe your catalog into
`models.json`, rename the settings, and register from `activate()` — export
arm functions that register and return disposers (this plugin's
`armGoogleFlowProvider` / `armGoogleFlowNodeTypes`), call them in `activate`,
and return the combined disposer, so disabling your plugin really disables it.
The handbook's `generation-providers.md` walks through it end to end.
