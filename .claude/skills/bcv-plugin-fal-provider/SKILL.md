---
name: bcv-plugin-fal-provider
description: Explains the fal plugin of B-Roll Canvas — a second generation provider on fal's official queue API, added with no change to the core; its three settings (enabled, accountLabel, the key), its four models and usd prices, how a request becomes a job (submit, poll, result, cancel), why it does not claim to dedupe a request number, and what to do if the desktop app's web view is refused by fal's CORS rules; use when working under src/plugins/fal-provider/, turning fal on, or adding another provider.
---
<!-- AUTO-SYNCED from src/plugins/fal-provider/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# fal

## Purpose

The app must not depend on one maker of pictures and clips. The **fal** plugin is a second generation provider: it sends a request to fal's official queue API and hands the finished picture or clip back through the generation kit, exactly as the first provider does. Nothing in the core knows its name: a plan that names the provider `fal` uses it, and that is all.

What we want from it: a second way to make a take, with a price in US dollars the spend gate can read; the key kept in the keychain and nowhere else; and proof that a provider is only a folder (`tests/falProvider.test.ts`).

## Words first

- **Queue API** — fal's way to run a model: you POST the request, get a **request id**, ask its status until it is `COMPLETED`, then read the result. You can also cancel it.
- **Job id** — the kit's name for the job. Here it is `<model>|<request id>`, so after a restart the app still knows which model's address to ask.
- **usd** — a price counted in US dollars (the other unit is a provider's own credits).
- **Request number** — the key the kit writes in the spend ledger before it sends a paid request.

## What it contributes

| Kind | What |
| --- | --- |
| Settings | `enabled` (boolean, default off), `accountLabel` (string, default empty — a name you recognise, shown in the spend records), `apiKey` ("fal key", a secret: it goes to the keychain through `secrets.set`; the Settings form's secret field is the "Set the fal key" action) |
| Provider | `fal`, registered `neverActive` only while `enabled` is on: reached by a plan that names it, never the canvas's active provider. Turning `enabled` off removes it at once |
| Models | `gpt-image-edit` (`openai/gpt-image-2.6/flare/edit`) and `gpt-image-2-edit` (`openai/gpt-image-2/edit`, for edits that fix text): stills from 1 to 16 reference pictures, `kling-v4-video` ($0.157 a second), `wan-3-video` ($0.05 a second) — prices are the owner's notes of 2026-12; a model with no price (the two stills: fal counts them in tokens) can only be run by a person after a quote that says "not known" |
| Commands, tabs | none |

## How it works

1. `submit` builds the model's input (a size from the aspect; references and frames as data URLs) and POSTs it to `https://queue.fal.run/<model>` with `Authorization: Key <key>`. The key is read through the secrets door at that moment and never kept. Without it the error is `NOT_CONFIGURED` and names the setting to fill; nothing is sent.
2. `poll` asks the status endpoint: `IN_QUEUE` is queued (with the queue place), `IN_PROGRESS` is running, `COMPLETED` is done.
3. `downloadAll` reads the result (`images[]` or `video`) and downloads each file from fal's media host (no key is sent there).
4. `cancel` calls the cancel endpoint.
5. `lookup` — asked about an unfinished request: with a stored job id it asks the status endpoint (a 404 is "not found"; any other failure is "unknown"); with no job id it answers "unknown", because fal cannot be asked by request number.

All HTTP lives in `http.ts`. Every call takes the signal. A key never appears in a URL, an error, a log or an answer.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| `dedupesRequestKey` is not declared | fal's queue API gives every submit a new request id and documents no key that returns the same job again, so sending the same number twice could pay twice | claiming it because the kit's retry looks harmless |
| No `balance` | the owner's notes document no balance call | guessing an endpoint |
| `neverActive`, and only while `enabled` | adding a provider must not change the canvas; an off plugin must provide nothing | taking the active slot, or arming at module load |
| The key is a `secret` setting | the Settings form already stores it in the keychain and masks it | a text setting, or a command carrying the key |
| Job id = `<model>\|<request id>` | fal's status address needs the model; this survives a restart | keeping a map in memory only |

## Rules

- Only `http.ts` talks to fal; only this folder may say fal's address (`tests/providerIsolation.test.ts` refuses it elsewhere).
- No live call is made by a test: the tests give `http.ts` a fake fetch (`useFalFetch`).
- If the desktop app's web view is refused by fal's CORS rules (found only in a live test), the fix is Tauri's HTTP plugin. That is a new dependency and needs the owner's yes; this plugin does not add it.

## Trip-ups

- Only endpoint ids in the owner's notes are used; the notes also name a text-to-image endpoint, which the app does not use yet (only the edit endpoints are wired; adding it is a `models.json` row after the owner's first live test). A still model needs references and refuses a request with none, and a video model refuses a request with no first frame, both before anything is sent.
- The request field names are taken from the owner's notes and fal's usual shapes and still need the owner's first live test: `prompt`, `image_size` (a custom width and height), `quality`, `num_images`, `image_urls` (stills); `start_image_url`, `end_image_url`, `duration`, `resolution`, `aspect_ratio` and, for Wan, `audio: false` (videos). Wan is always asked for a silent clip because its quoted price is for one.
- fal's status, result and cancel addresses use the first two segments of the model path; the addresses fal names in its answer to a submit are preferred while the app runs.
