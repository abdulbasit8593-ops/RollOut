---
name: bcv-plugin-prompts
description: Explains the Prompts plugin of B-Roll Canvas — the prompt library tab (prompts with named versions and example images), the picker that generators and documents open, its four commands, where its images live, and how it stays a plain plugin that other tabs feature-detect; use when working on prompts, the picker, or converting another tab.
---
<!-- AUTO-SYNCED from src/plugins/prompts/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Prompts

Prompts is **retired by default**: it is switched off once at the first boot after the tab plan, and its data is kept. To use it, switch it on in Settings → Plugins; it then stays on.

## Purpose

The Prompts tab is a library of reusable prompts. Each prompt has named *versions* (variants of the same idea, such as "Human" / "Objects") and example images that show what the prompt produces. A *picker* (a small overlay) drops a version's text into a generator's prompt box on the canvas or into a document's master prompt.

We want prompts to be written once and reused anywhere, with pictures beside them, and we want the feature to be a plain plugin: switch it off and the tab, the picker, the commands and every 📖 button disappear together, with nothing else breaking.

We achieve this with one global tab, ONE picker overlay mounted at the app shell (while it is open it is a blocking key MODAL, `prompts.picker`, pushed through `ctx.surfaces`: Esc closes it, even from its search box, and no canvas key fires under it), four `prompts.*` commands registered through the plugin context, a store with its own database (`broll-prompts`, global — prompts are not per project), and feature detection: the places that offer a prompt render their button only when `prompts.openPicker` is registered.

**In one sentence:** a library of reusable prompts (each with named *versions* and example images), a picker that drops a version into a generator's prompt box or a document's master prompt, and a plain plugin.

## What it contributes

- One global tab `prompts` (order 10, icon `BookOpen`).
- One overlay `prompt-picker`, mounted ONCE at the app shell.
- Four commands: `prompts.sendImageToCanvas {promptId, imageId, versionId?}` (an example image becomes a ready image card on the open canvas, then the Canvas tab shows), `prompts.pickForGenerator {genId, text}` (replaces a generator's prompt — one undo step through `commitPrompt`; refuses a node that is not a `flow.imageGen` / `flow.videoGen`), `prompts.openPicker` (UI-only; `{ genId, kind }` or `{ mp: { docId, mpId }, kind }` — the request state lives in the plugin's store), `prompts.closePicker` (UI-only).

## How it uses the SDK

- Toasts go through `ctx.ui.toast` (`notify()` in `store.ts`); the tab switch after "copy to canvas" dispatches `view.set` through `ctx.commands.dispatch` (I12: a plugin never calls a store of the app).
- Example-image bytes go through `ctx.storageBlobs("promptimg:")` — the host allow-lists that prefix for this plugin so existing libraries keep working; tiles render through the card media layer (`PromptThumb` → `CardPictureImg`: the image's 480 px thumbnail `thumb:promptimg:<id>`, made once and kept, decoded before it shows — never the full example image as a tile; the SDK's `ctx.media.usePicture` / `BCV.CardPicture` are the doors a ctx-only plugin uses; importing `src/media/card/` is this core plugin's honest exception).
- The store keeps its own database `broll-prompts` (registered with the kernel's reset list); the library is global, not per project.
- A pick for a document dispatches `docs.setMasterPromptText` (a core bridge command in `src/commands/defs/bridges.ts`) instead of importing the Documents store; a pick for a generator dispatches `prompts.pickForGenerator`.

## Feature detection

The 📖 button on generators and on a document's master prompt renders only when `prompts.openPicker` is registered (`hasCommand`) — disable the plugin (Settings → Plugins, or `DISABLED_CORE_PLUGINS`) and the buttons, the tab and the commands are simply gone.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The picker is ONE overlay contribution mounted at the app shell; its request state lives in the plugin behind `prompts.openPicker` | Two mounted pickers would fight over one request; a plugin's UI state belongs to the plugin, not to `appStore` | A picker per tab; request state in the app store |
| `prompts.pickForGenerator` writes through `commitPrompt` (`undo: "internal"`) | Picking a prompt overwrites the typed one; one Ctrl+Z must bring it back | A raw data update with a boundary snapshot |
| The document branch dispatches `docs.setMasterPromptText` | A plugin must not import another slice's store; a command is the only door between them | Importing the Documents store |
| The 📖 buttons feature-detect with `hasCommand("prompts.openPicker")` | A disabled plugin must leave no dead button; the check is read at render | A reactive `useHasCommand` hook (nothing changes the registry between boot and render) |
| Image bytes live in the shared blob store under the `promptimg:` prefix the host allow-lists | Existing prompt libraries keep their images; a plugin's blobs are namespaced otherwise | Migrating every image to a new prefix |
| The store has its own database, `broll-prompts`, on the factory-reset list; the library is global | Prompts are reused across projects; a database the reset forgets would be a trap | Per-project prompts; a hand-typed reset list |
| Tiles resolve their images lazily through `usePosterUrl`; no eager warm-up | A big library must not read every image at boot | Warming every image on load |
| Toasts, dispatches and blobs go through the plugin context | The citizenship contract: a plugin reaches the app only through ctx | Direct store calls |

## How to extend it

- A new command: add it to `commands.ts` through `ctx.commands.register` and to `manifest.contributes.commands`.
- A new place that picks prompts: dispatch `prompts.openPicker` with a new request shape and teach `PromptPicker.pick` where the text goes — through a command, never a store import.

