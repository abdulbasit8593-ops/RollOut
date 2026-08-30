---
name: bcv-plugin-prompts
description: Explains the Prompts plugin of B-Roll Canvas — the prompt library tab (prompts with named versions and example images), the picker that generators and documents open, its four commands, where its images live, and how it was converted from a slice to a plugin; use when working on prompts, the picker, or converting another tab.
---
<!-- AUTO-SYNCED from src/plugins/prompts/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Prompts

**In one sentence:** a library of reusable prompts (each with named *versions* such as "Human" / "Objects" and example images), a picker that drops a version into a generator's prompt box or a document's master prompt, and — since Phase 7 — a plain plugin.

## What it contributes
- One global tab `prompts` (order 10, icon `BookOpen`).
- One overlay `prompt-picker`, mounted ONCE at the app shell (before Phase 7 the Documents tab mounted a second copy).
- Four commands: `prompts.sendImageToCanvas` (an example image becomes an image card), `prompts.pickForGenerator` (one undo step through `commitPrompt`), `prompts.openPicker` (replaces the old `appStore.promptPicker` request state; `{ genId, kind }` or `{ mp: { docId, mpId }, kind }`), `prompts.closePicker`.

## How it uses the SDK
- Toasts go through `ctx.ui.toast` (`notify()` in `store.ts`); the tab switch after "copy to canvas" dispatches `view.set` through `ctx.commands.dispatch`.
- Example-image bytes go through `ctx.storageBlobs("promptimg:")` — the host allow-lists that legacy prefix for this plugin so existing libraries keep working; tiles render through the app's `usePosterUrl` hook (a Phase 8 SDK hook will replace it).
- The store keeps its own database `broll-prompts` (registered with the kernel's reset list); the library is global, not per project.
- A pick for a document dispatches `docs.setMasterPromptText` (registered by the Documents slice) instead of importing its store.

## Feature detection
The 📖 button on generators and on a document's master prompt renders only when `prompts.openPicker` is registered — disable the plugin (`DISABLED_CORE_PLUGINS`) and the buttons, the tab and the commands are simply gone.

## How to extend it
- A new command: add it to `commands.ts` through `ctx.commands.register` and to `manifest.contributes.commands`.
- A new place that picks prompts: dispatch `prompts.openPicker` with a new request shape and teach `PromptPicker.pick` where the text goes — through a command, never a store import.
