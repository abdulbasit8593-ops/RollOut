# Chapter 15 — Keyboard shortcuts, the test suite, and styling (CSS tokens, GSAP, icons)

> **Files covered:** [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) · [src/shortcuts/useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) · [src/shortcuts/Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) · all 14 files in [tests/](../../tests/) · the `test`/`check` scripts of [package.json](../../package.json) · the `test` block of [vite.config.ts](../../vite.config.ts) · [src/styles.css](../../src/styles.css) · every place `gsap` and `lucide-react` are imported
>
> **Read this after:** chapters 01, 02, 04, 05, 06 (and 09–13 help for the tests)   **Time to read:** ~50 min

---

## 1. What this part is for (plain words)

This chapter covers three "support" parts of the app. They are not a feature a user clicks on, but the app would feel broken without them.

1. **Keyboard shortcuts.** When you press a key like `V`, `Ctrl+Z` or hold `Space`, something must decide what that key means *right now* (are you typing in a box? are you on the canvas tab?) and then call the right function. That logic lives in three small files in `src/shortcuts/`.
2. **The test suite.** A folder of test files (14 after Phase 0; 56 files / 486 after Phase 12; **62 files / 519 tests after the conversion + its post-completion cleanup** (the one dropped test left with the deleted gallery store), plus 13 Rust unit tests — 10 app + 3 worker — run by verify.sh, which also builds the worker binary) that run small pieces of the app in plain Node (no window, no browser) and check that the answers are right. They are the app's "safety net" — you run them after every change: `npm run check` chains the type check → vitest → the theme-token gate → `sync-skills --check` (the `.claude/skills` mirrors must match the plugin docs), and the git pre-commit hook first REGENERATES the skill mirrors (`node scripts/sync-skills.mjs` + `git add .claude/skills`) and then runs that whole gate. Since Phase 10 the Rust crate has its own gate — `cargo check`, `cargo clippy -- -D warnings` and `cargo test` — run by `scripts/verify.sh` at session end (NOT by the pre-commit hook: a cargo build per commit would take minutes), so run it by hand for any Rust-touching commit.
3. **Styling.** One big CSS file (`styles.css`) that paints everything: colors, fonts, card shapes, panels, animations. Plus two helper libraries: GSAP (for smooth motion) and lucide-react (for icons).

---

## 2. Words you need to know first

- **Shortcut / keybinding** — a key (or key combination) that triggers an action without clicking.
- **Key event / `KeyboardEvent`** — the JavaScript object the browser hands you when a key goes down or up. It has `.key` (the character, e.g. `"v"`, `"Escape"`), `.ctrlKey`, `.metaKey`, `.shiftKey`, `.altKey` (true/false), `.repeat` (true when the key is being held and auto-repeating), and `.target` (the element that had focus).
- **`metaKey`** — the "Command" key on a Mac, the Windows key on Windows. This app treats it the same as Ctrl.
- **Listener / event listener** — a function you hand to the browser with `window.addEventListener("keydown", fn)`. The browser calls it every time that event happens.
- **Capture phase** — events travel from `window` down to the element, then back up. A listener registered with the third argument `true` runs on the way *down* (early), before normal listeners. Some panels in this app use that to "grab" a key before the global shortcut listener sees it.
- **`preventDefault()`** — tells the browser "do not do your built-in thing for this key" (e.g. Space scrolling the page, Backspace going back).
- **`stopImmediatePropagation()`** — tells the browser "no other listener may see this event after me."
- **Matcher** — a tiny function that looks at a key event and answers true/false: "is this *my* key?"
- **Dispatch** — walk a list of matchers, run the action of the first one that says yes.
- **Hook** — a React function whose name starts with `use`. It lets a component hold state or run side effects (like installing a listener when the component appears and removing it when it goes away).
- **`useEffect`** — the React hook for "run this when I appear / clean up when I disappear."
- **Store (zustand)** — zustand is a tiny library that keeps app data in one JavaScript object and lets React components subscribe to just the piece they need. `useApp` and `canvasStore` are stores (chapter 04).
- **`getState()`** — reads a zustand store *outside* React (no subscription). Used everywhere in the shortcut code because it runs in a plain listener, not a component.
- **Selector** — the small function you pass to a store hook, e.g. `useApp((s) => s.cheatsheetOpen)`, so the component re-renders only when that one field changes.
- **`localStorage`** — a tiny key/value box the browser keeps per site, surviving restarts. Used here to remember rebound keys under the key `"bcv:keys"`.
- **React Flow instance (`getRf()`)** — the object React Flow gives you that can `fitView`, `zoomIn`, `zoomTo`. Chapter 05 explains it; here we only call it.
- **`contentEditable`** — an HTML attribute that turns any element into a typing area. The app uses it for document lines, so the shortcut code must treat such elements like text boxes.
- **Unit test** — a small program that calls one function with known inputs and checks the output against what you expect.
- **vitest** — the test runner used here. It finds `*.test.ts` files, runs them in Node, and prints pass/fail.
- **`describe` / `it` / `expect`** — vitest's three main words: `describe("group name", ...)` groups tests; `it("does X", ...)` is one test; `expect(value).toBe(other)` is an assertion (a check that fails the test if false).
- **Mock / stub** — a fake stand-in for something real (e.g. a fake `fetch` that returns canned JSON instead of calling a server). `vi.fn()` makes a fake function; `vi.stubGlobal("fetch", fn)` swaps the global.
- **fake-indexeddb** — a library that provides an in-memory IndexedDB (the browser database; chapter 04) inside Node, so storage code can run in tests.
- **Transport** — in this app, the object that actually sends a generation request somewhere (to FlowPilot over HTTP, or to the local "placeholder" painter). Chapter 09 owns it; tests swap it.
- **CSS** — the language that says how HTML looks. A *rule* is `selector { property: value; }`.
- **CSS variable / custom property / token** — a named value like `--accent: #e8762c;` defined once (here on `:root`, the whole page) and reused with `var(--accent)`. Change it once, it changes everywhere. "Token" is the designer word for the same thing.
- **Selector specificity / cascade** — when two rules target the same element, the later one (and the more specific one) wins. `styles.css` relies on this heavily: many classes are defined once, then re-defined lower down to tweak them.
- **`z-index`** — a number that says which positioned element sits on top. Higher is closer to your eye.
- **LOD (level of detail)** — when zoomed far out, cards draw as flat colored rectangles instead of real images, to stay fast.
- **Tween** — one animation from value A to value B over some time (short for "in-between"). GSAP makes tweens.
- **GSAP** — the GreenSock Animation Platform, a JavaScript animation library. `gsap.to(target, {...})` tweens to a value; `gsap.fromTo(el, from, to)` tweens from one state to another; `ease` is the speed curve; `.kill()` stops a tween.
- **`prefers-reduced-motion`** — an OS setting ("reduce animations") the page can read with `matchMedia(...)`. Every GSAP call in this app checks it and skips animation if set.
- **lucide-react** — an icon library. Each icon is a React component (e.g. `<Hand size={14}/>`) that renders an inline SVG.
- **Webview / WebView2** — the embedded browser window Tauri uses on Windows (chapter 03). Some keys behave differently inside it than in Chrome.

---

## 3. The big picture

```
                          KEYBOARD
                             │  keydown / keyup / blur (window-level)
                             ▼
   ┌─────────────────────────────────────────────────────────────────┐
   │ useShortcuts.ts  (ONE global listener, installed by              │
   │                   BrollCanvasApp.tsx:47)                          │
   │  1. typing in input/textarea/contentEditable?  → ignore          │
   │  2. Esc cascade (library editor, lib side panels)                 │
   │  3. not on the canvas tab?                     → ignore          │
   │  4. rebindable keys: Ctrl+C copy, Ctrl+V paste, D delete         │
   │  5. F2 rename                                                     │
   │  6. Space held → appStore.spaceHeld = true (keyup/blur → false)   │
   │  7. everything else → dispatchShortcut(e)                         │
   └───────────────┬───────────────────────────────┬──────────────────┘
                   │ matchesKey(e, id)             │ dispatchShortcut(e)
                   ▼                               ▼
   ┌──────────────────────────┐     ┌──────────────────────────────────┐
   │ keymap.ts  (DATA)        │     │ keymap.ts  (DATA)                │
   │ KEY_ACTIONS[] + useKeymap│     │ SHORTCUTS[] — 19 entries         │
   │ (user-rebindable layer,  │     │ keys · label · group · match ·   │
   │  saved in localStorage   │     │ action                           │
   │  "bcv:keys")             │     │ + Ctrl+1..9 special case         │
   └──────────┬───────────────┘     └───────────┬──────────┬───────────┘
              │ edited by                       │ read by  │ actions call
              ▼                                 ▼          ▼
   ┌──────────────────────┐      ┌──────────────────┐  ┌─────────────────────┐
   │ SettingsView.tsx     │      │ Cheatsheet.tsx   │  │ appStore, canvasStore│
   │ (Shortcuts block,    │      │ (the "?" overlay,│  │ controller, getRf()  │
   │  comboFromEvent)     │      │  renders table)  │  │ (chapters 04, 05)    │
   └──────────────────────┘      └──────────────────┘  └─────────────────────┘

   Also listening for keys (capture phase, they "win" over useShortcuts):
   LibraryView editor, Fullscreen   (the RightPanel/NodeEditor/MediaPreview/PlayerModal listeners: removed in Phase 0, see §8)

   ───────────────────────────────────────────────────────────────────────

   TESTS (tests/*.test.ts, 14 files, 103 tests)  ──run by──▶  vitest  (npm test · npm run check)
        read config from vite.config.ts { test: { environment: "node", ... } }
        import real src/ modules; fake-indexeddb replaces the browser DB;
        fetch is stubbed in flowEngine.test.ts; no window, no DOM.

   ───────────────────────────────────────────────────────────────────────

   STYLING
   index.html ──loads Google Fonts (Inter, Poppins) over the internet──▶
   main.tsx  ──imports──▶ @xyflow/react/dist/style.css  then  styles.css
   styles.css: :root tokens (lines 4-26) ──var(--x)──▶ ~2070 lines of rules,
               grouped by comment headers, one section per subsystem.
   gsap: 5 files, small entrance tweens + the Rearrange position tween.
   lucide-react: 24 files, 34 distinct icons.
```

**Walking through it.** A key press lands on `window`. One listener — installed by the `useShortcuts()` hook — looks at it. It first asks "is the user typing?" If yes, it does nothing, because `v` typed into a prompt box must write the letter, not switch tools. Then it runs a few hard-coded checks (Esc cascade, copy/paste, F2, Space), and finally it hands the event to `dispatchShortcut`, which walks the `SHORTCUTS` table in `keymap.ts` and runs the first entry whose `match` says yes. The `Cheatsheet` component reads *the same table* to draw the `?` help overlay, so the help text can never drift from the real bindings. A second, smaller table (`KEY_ACTIONS`) holds keys the user may rebind in Settings; those are stored in `localStorage` and matched with `matchesKey`.

**Analogy.** Think of a hotel switchboard. Every phone in the building (every key) rings *one* operator (`useShortcuts`). The operator first checks "is this guest already on another call?" (typing in an input → leave them alone). Then she looks up the number in *one printed directory* (`SHORTCUTS` in `keymap.ts`) and connects the call (runs the `action`). The directory pinned on the lobby wall for guests (`Cheatsheet`) is a photocopy of the operator's directory — same sheet of paper, so it is always correct. Guests can also write a few personal speed-dial numbers on a sticky note (`KEY_ACTIONS` + `localStorage`).

The tests are the building inspector who comes in after every renovation and checks the wiring with a multimeter (no guests needed — that is why they run in Node, without a browser). The stylesheet is the paint and furniture catalogue: every color is named once at the top (`--accent`, `--panel`), and every room (subsystem) has its own page of the catalogue.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a plain key: the user presses `V` on the canvas

1. The browser fires `keydown` on `window` with `e.key === "v"`.
2. `onKeyDown` in [useShortcuts.ts:26](../../src/shortcuts/useShortcuts.ts#L26) runs. It grabs `const app = useApp.getState()` (a plain read of the app store, no React involved).
3. [useShortcuts.ts:29](../../src/shortcuts/useShortcuts.ts#L29) — `isEditableTarget(e)` ([keymap.ts:197](../../src/shortcuts/keymap.ts#L197)) checks `e.target.tagName`. It is the React Flow pane (a `DIV`), not `INPUT`/`TEXTAREA`/`SELECT`, and not `contentEditable` → false → continue.
4. Not Escape, so the Esc cascade (lines 24–41) is skipped.
5. [useShortcuts.ts:64](../../src/shortcuts/useShortcuts.ts#L64) — `app.view === "canvas"` → continue.
6. `matchesKey(e, "canvas.copy")` / `"canvas.paste"` / `"canvas.delete"` ([useShortcuts.ts:86-71](../../src/shortcuts/useShortcuts.ts#L86)) — default combos are `Ctrl+C`, `Ctrl+V`, `D`; `v` matches none.
7. Not `F2`, not Space.
8. [useShortcuts.ts:113](../../src/shortcuts/useShortcuts.ts#L113) — `dispatchShortcut(e)` ([keymap.ts:208](../../src/shortcuts/keymap.ts#L208)). Not Ctrl+digit. Loop over `SHORTCUTS`: the first entry is `V` with `match: (e) => plain(e, "v")` ([keymap.ts:45](../../src/shortcuts/keymap.ts#L45)). `plain` ([keymap.ts:30](../../src/shortcuts/keymap.ts#L30)) requires no Ctrl/Meta, no Alt, and `e.key.toLowerCase() === "v"` → true.
9. Its `action` runs: `useApp.getState().setTool("select")` ([keymap.ts:46](../../src/shortcuts/keymap.ts#L46)) → the `tool` field in `appStore` ([appStore.ts:133](../../src/state/appStore.ts#L133)) becomes `"select"`.
10. `dispatchShortcut` returns `true`, so `useShortcuts` calls `e.preventDefault()`.
11. React re-renders anything subscribed to `tool`: `FlowCanvas` ([FlowCanvas.tsx:228-243](../../src/canvas/FlowCanvas.tsx#L228)) recomputes `handActive`, and `DockBar` lights the Select button (`.dock-btn.active`, [styles.css:99](../../src/styles.css#L99)).

Nothing is saved, nothing is queued, nothing is undoable — the tool is UI state only.

### 4.2 Life of hold-Space (temporary hand tool)

1. User presses Space. `keydown` with `e.key === " "`, `e.repeat === false`.
2. Same gates as above (not typing, on canvas tab). Copy/paste/delete/F2 do not match.
3. [useShortcuts.ts:93-83](../../src/shortcuts/useShortcuts.ts#L93): because `!e.repeat`, it calls `app.setSpaceHeld(true)` and then **blurs** the focused element if it is not `<body>` (line 79). The comment explains why: "a focused dock button / just-added node steals the hold — release it so the pane owns the drag." Then `e.preventDefault()` so the page does not scroll, and `return` — Space never reaches `dispatchShortcut`.
4. While the key auto-repeats, `e.repeat` is true, so only `preventDefault()` runs again.
5. `FlowCanvas` reads `spaceHeld` ([FlowCanvas.tsx:229](../../src/canvas/FlowCanvas.tsx#L229)); `handActive = tool === "hand" || spaceHeld` (line 243). That flips `panOnDrag`, `selectionOnDrag`, `nodesDraggable` ([FlowCanvas.tsx:467-486](../../src/canvas/FlowCanvas.tsx#L467)) and adds the `tool-hand` class ([FlowCanvas.tsx:387](../../src/canvas/FlowCanvas.tsx#L387)) which the CSS turns into a grab cursor ([styles.css:204-205](../../src/styles.css#L204)).
6. User releases Space → `keyup` → `onKeyUp` ([useShortcuts.ts:108-90](../../src/shortcuts/useShortcuts.ts#L108)) → `setSpaceHeld(false)`.
7. Safety net: if the window loses focus while Space is held (Alt+Tab), the `blur` listener ([useShortcuts.ts:111](../../src/shortcuts/useShortcuts.ts#L111)) also sets it false, so the hand tool cannot get "stuck on".

Note: the `Space (hold)` row in `SHORTCUTS` ([keymap.ts:85-65](../../src/shortcuts/keymap.ts#L85)) has `match: () => false` and a no-op action. It exists **only so the cheatsheet lists it**. The comment says so: "handled specially in useShortcuts (keydown+keyup)".

### 4.3 Life of `Ctrl+Z` (undo) — and why React Flow's own Delete is turned off

1. `keydown`, `e.key === "z"`, `e.ctrlKey === true`.
2. Gates pass. `matchesKey` calls: `"canvas.copy"` is `Ctrl+C` → key mismatch; the others mismatch too.
3. `dispatchShortcut`: not a digit. Loop: `V`..`Ctrl + 0` do not match (Ctrl is set, so `plain()` fails for `Z`; the zoom entries need `=`, `-`, `0`). `Delete` needs no Ctrl. `Ctrl + A` needs `a`. `Ctrl + D` needs `d`. **`Ctrl + Z`** ([keymap.ts:150-132](../../src/shortcuts/keymap.ts#L150)) matches: `ctrl(e) && !e.shiftKey && key === "z"`.
4. Action: `canvasStore.getState().undo()` → chapter 04 pops a history snapshot and replaces nodes/edges. The canvas re-renders; the autosave debounce in the controller later writes the document (chapter 04).
5. Why is `Delete` in this table at all, when React Flow has a built-in Delete key? Because FlowCanvas sets `deleteKeyCode={null}` ([FlowCanvas.tsx:470](../../src/canvas/FlowCanvas.tsx#L470)) with the comment "Delete goes through our keymap (clean undo history)". So the keymap's `Delete` entry ([keymap.ts:129-111](../../src/shortcuts/keymap.ts#L129)) calls `canvasStore.deleteSelected()`, which takes exactly one undo snapshot.

### 4.4 Life of `Esc` (the cascade)

Esc is the one key handled in **two** places, in a fixed order:

1. `onKeyDown` → typing check. If you are in an input, Esc is left to the input.
2. [useShortcuts.ts:39-41](../../src/shortcuts/useShortcuts.ts#L39) — the cascade that works on **every** tab:
   - If the Library editor is open (`useLibrary.getState().editingId`, [libraryStore.ts:52](../../src/library/libraryStore.ts#L52)) → `openEditor(null)` and stop.
   - Else if on the canvas tab and the embedded library panel is open (`app.libOpen.canvas`) → `setLibOpen("canvas", false)` and stop.
   - Else if on the docs tab and its library panel is open → `setLibOpen("docs", false)` and stop.
3. If none of those, and the view is not `"canvas"`, stop (line 44).
4. Otherwise `dispatchShortcut` reaches the `Esc` entry ([keymap.ts:164-150](../../src/shortcuts/keymap.ts#L164)): close the cheatsheet if open → else `canvasStore.clearSelection()`. (Until Phase 0 there was a middle step, "close the right panel if open", that read `app.rightOpen`; the panel and the flag are gone.)

So one Esc press peels off exactly one layer, top-most first. (Other overlays — Fullscreen and the Library editor — register their own **capture-phase** Esc listeners and call `stopImmediatePropagation()`, so they win before this code even runs; see §6.)

### 4.5 Life of `?` (the cheatsheet)

1. On a US keyboard `?` is Shift+`/`; the browser reports `e.key === "?"`. The matcher ([keymap.ts:184](../../src/shortcuts/keymap.ts#L184)) checks only `e.key === "?"`, not `shiftKey`, which is correct for any layout.
2. `dispatchShortcut` → action `useApp.getState().toggleCheatsheet()` ([keymap.ts:185](../../src/shortcuts/keymap.ts#L185)) → `cheatsheetOpen` flips ([appStore.ts:154](../../src/state/appStore.ts#L154)).
3. `Cheatsheet` ([Cheatsheet.tsx:10-13](../../src/shortcuts/Cheatsheet.tsx#L10)) is subscribed with `useApp((s) => s.cheatsheetOpen)`; when true it renders a `.modal-backdrop` ([styles.css:186](../../src/styles.css#L186), z-index 80) with a `.cheatsheet` box inside, looping `GROUPS` × `SHORTCUTS.filter(group)`.
4. Click on the backdrop → `toggle(false)`; click inside the box is stopped with `stopPropagation` so it does not close. Esc also closes it (4.4 step 4).

**Gotcha:** because of the `app.view !== "canvas"` gate, `?` opens the cheatsheet **only while the canvas tab is showing**. On Library / Prompts / Docs / Settings, pressing `?` does nothing. I could not find any other path that opens it.

### 4.6 Life of `Ctrl+3` (jump to canvas 3)

1. `keydown`, `e.key === "3"`, Ctrl held.
2. Gates pass. `dispatchShortcut` ([keymap.ts:210-209](../../src/shortcuts/keymap.ts#L210)) special-cases **before** the table: Ctrl/Meta, no Shift, no Alt, and `"1" <= e.key <= "9"` (string comparison works because they are single digits) → `void jumpToCanvas(Number(e.key))` (the controller, chapter 04) → returns true.
3. The table entry `Ctrl + 1…9` ([keymap.ts:187-180](../../src/shortcuts/keymap.ts#L187)) has a matching `match` but a no-op `action`; it is there for the cheatsheet and as a fallback that still swallows the key (returns true) if the special case were ever skipped.
4. `jumpToCanvas` is async (it loads the other canvas from storage); the `void` drops the promise — the shortcut does not wait.

### 4.7 Life of a rebind: the user changes "Video · play / pause" to `P` in Settings

1. In `SettingsView` ([SettingsView.tsx:86-94](../../src/docs/SettingsView.tsx#L86)) the "Shortcuts" block maps `KEY_ACTIONS` ([keymap.ts:237-242](../../src/shortcuts/keymap.ts#L237)) to `KeyRow` components.
2. `KeyRow` ([SettingsView.tsx:115-136](../../src/docs/SettingsView.tsx#L115)) shows a read-only `<input class="meta-input key-input">` whose value is `useKeymap((s) => s.overrides[id] ?? def)`.
3. The user clicks the field and presses `P`. Because the target is an `INPUT`, `useShortcuts` ignores the event (`isEditableTarget`). The input's own `onKeyDown` runs: `e.preventDefault()`; not Backspace; `comboFromEvent(e)` ([keymap.ts:305-288](../../src/shortcuts/keymap.ts#L305)) builds `"P"` (Ctrl/Shift/Alt prefixes would be added as `"Ctrl+"` etc.; a lone modifier key returns `null` and is ignored).
4. `useKeymap.getState().setKey("editor.playPause", "P")` ([keymap.ts:283-264](../../src/shortcuts/keymap.ts#L283)) copies `overrides`, writes the new combo, saves the whole map to `localStorage["bcv:keys"]` as JSON, and sets state → the field re-renders showing `P`.
5. Later, in the Library editor, a key press reaches `matchesKey(e, "editor.playPause")` ([LibraryView.tsx:933](../../src/library/LibraryView.tsx#L933)). `matchesKey` ([keymap.ts:317-303](../../src/shortcuts/keymap.ts#L317)) calls `keyOf` → override `"P"` wins over the default `"Ctrl+Space"`; it splits on `+`, requires each modifier to be present *iff* it is in the combo, and compares the last part with `normalizeKeyName(e.key)` (`" "` → `"Space"`, single chars upper-cased).
6. Backspace in the field → `setKey(id, null)` deletes the override → back to the default.

The overrides are **not** part of the canvas document and are not undoable; they are per-machine browser storage.

### 4.8 Life of `npx vitest run tests/keymap.test.ts`

1. vitest starts, finds [vite.config.ts](../../vite.config.ts) and reads its `test` block ([vite.config.ts:23-27](../../vite.config.ts#L23)): `environment: "node"` (no fake browser DOM), `globals: true` (`describe`/`it`/`expect` exist without import), `include: ["tests/**/*.test.ts"]`.
2. It loads `tests/keymap.test.ts` through Vite's transformer (TypeScript → JS on the fly). The test imports `SHORTCUTS` and `isEditableTarget` from `../src/shortcuts/keymap` ([keymap.test.ts:7](../../tests/keymap.test.ts#L7)).
3. Importing `keymap.ts` pulls in `appStore`, `canvasStore`, `controller`, `rfInstance` and zustand. None of them touch `window` at import time, so this works in Node. (`useShortcuts.ts` would **not** work here: it imports `mouseTracker.ts`, which calls `window.addEventListener` at load — [mouseTracker.ts:3](../../src/canvas/mouseTracker.ts#L3). That is one reason the matchers live in `keymap.ts`, "pure enough to unit-test".)
4. Module-load code in `keymap.ts` runs: `useKeymap` reads `localStorage` inside `try/catch` ([keymap.ts:282-256](../../src/shortcuts/keymap.ts#L282)); in Node that throws or returns nothing → `{}`. Safe.
5. Each `it(...)` runs. Example: `find("V").match(ev({ key: "v" }))` builds a fake event object with just the five fields the matchers read ([keymap.test.ts:9-11](../../tests/keymap.test.ts#L9)) and asserts `true`.
6. vitest prints a summary. For the whole suite I re-ran `npx vitest run` after Phase 0: **14 files, 103 tests, all passing, under 2 seconds.** (Before Phase 0 it was 15 files / 107 tests; `imageGenFeature.test.ts` and its 5 duplicate cases were deleted, and `projects.test.ts` gained one — see 5.5.)

### 4.9 Life of a Rearrange tween (GSAP)

1. The user clicks Rearrange (chapter 10). `rearrange()` in `genFeature.ts` records every node's position in a `before` map, computes the new layout with the pure math in `autoLayout.ts`, writes the **final** positions to the store, then calls `animateToCurrentPositions(before)` ([genFeature.ts:991](../../src/plugins/gen-kit/genFeature.ts#L991)).
2. That function kills any previous tween ([genFeature.ts:992](../../src/plugins/gen-kit/genFeature.ts#L992)). If there is no `document` (tests) or the OS asks for reduced motion (lines 995–997) it returns — the layout has already landed, so nothing is lost.
3. It collects only nodes that actually moved more than 0.5 px into `finals` (lines 998–1005), **resets them to their old positions** with `mutate(..., { snapshot: false })` (lines 1007–1013) — `snapshot: false` means "do not add an undo step for this cosmetic write".
4. `gsap.to(proxy, { t: 1, duration: 0.45, ease: "power3.inOut", onUpdate })` ([genFeature.ts:1015](../../src/plugins/gen-kit/genFeature.ts#L1015)) tweens a plain number `proxy.t` from 0 to 1. On every animation frame `onUpdate` writes interpolated positions `from + (to - from) * t` into the store, again with `snapshot: false`.
5. React Flow re-renders each frame; when `t` reaches 1 the nodes sit exactly where the layout put them. Only one undo step exists for the whole rearrange (taken by `rearrange()` itself before the layout), which is why this is designed as "layout first, animate after".

### 4.10 Life of a CSS token change

1. You edit `--accent` at [styles.css:14](../../src/styles.css#L14).
2. Vite hot-reloads the stylesheet (chapter 02). Every `var(--accent)` use — selection rings ([styles.css:142](../../src/styles.css#L142)), React Flow handles (line 207), active dock button (line 99), the minimap stroke, doc marks (line 1102), facet chips (line 684)… — changes at once. No JS runs.
3. Since Phase 7 the handles use `var(--media)` and the React Flow dotted background reads `cssToken("--grid-dot")` in JSX, so they follow too; only the 114 one-off tints pinned in `scripts/theme-literals.baseline.txt` do **not**. See §8 and `docs/handbook/theming.md`.

---

## 5. File by file

### 5.1 [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts) — the shortcut table (data) + the rebindable layer

**Phase 2 update (2026-08-29).** Every row's `action` now *dispatches a command by name* — `dispatch("canvas.undo", {}, { source: "keyboard" })` — instead of calling a store or the controller. The bodies live behind the bus (`src/commands/defs/*.ts`, chapter 17). That is why this file imports only the DOM-free kernel bus and `useApp` (read-only, for the Esc cascade): nothing that touches `window` at import time, so `tests/keymap.test.ts` keeps running in Node. Two consequences: (1) a key press with no registered command is harmless — `dispatch` returns an `ok:false` value, never throws; (2) camera and tool keys (`F`, `Z`, `V`, `H`, `Ctrl+=/-/0`) became commands too (`view.*`, `tool.set`), so the `Ctrl+K` palette lists them (decision D5, chapter 17).

**(a) Purpose.** One file that *is* the list of shortcuts, plus the small functions that test an event against the list. The header comment ([keymap.ts:1-8](../../src/shortcuts/keymap.ts#L1)) states the rule: "Every keyboard shortcut in the app lives in THIS list. The `?` cheatsheet renders from it, so the list is also the documentation." It also records the one deliberate non-binding: "Ctrl+W (browsers/OS windows own it) — close canvases from the tab strip instead."

**(b) Exports.**

| Export | Kind | What it does | Who uses it |
|---|---|---|---|
| `ShortcutEntry` ([L18](../../src/shortcuts/keymap.ts#L18)) | interface | `{ keys, label, group, match, action }` — the shape of one row | `SHORTCUTS`, `Cheatsheet` |
| `SHORTCUTS` ([L39](../../src/shortcuts/keymap.ts#L39)) | const array | the 20 rows (19 bindings + the display-only `Ctrl + K` row; table below) | `dispatchShortcut`, `Cheatsheet.tsx`, `tests/keymap.test.ts` |
| `isEditableTarget(e)` ([L197](../../src/shortcuts/keymap.ts#L197)) | function | true if the event target is `INPUT`, `TEXTAREA`, `SELECT` or `isContentEditable` — "duck-typed so it's testable outside a browser" | `useShortcuts.ts:21`, `tests/keymap.test.ts` |
| `dispatchShortcut(e)` ([L208](../../src/shortcuts/keymap.ts#L208)) | function | Ctrl+digit special case (dispatches `workspace.jumpToCanvas`), then first matching row's `action`; returns true if handled | `useShortcuts.ts:85` |
| `KeyAction` ([L231](../../src/shortcuts/keymap.ts#L231)) | interface | `{ id, label, def }` — one rebindable action | `KEY_ACTIONS` |
| `KEY_ACTIONS` ([L237](../../src/shortcuts/keymap.ts#L237)) | const array | 10 rebindable actions with default combos | `SettingsView.tsx:90`, `keyOf` |
| `useKeymap` ([L281](../../src/shortcuts/keymap.ts#L281)) | zustand store | `{ overrides, setKey }` — user overrides, persisted to `localStorage["bcv:keys"]` | `SettingsView.tsx:116,127,131`, `keyOf` |
| `keyOf(actionId)` ([L293](../../src/shortcuts/keymap.ts#L293)) | function | override if any, else default combo, else `""` | only `matchesKey` inside this file — exported but I found no outside callers |
| `comboFromEvent(e)` ([L305](../../src/shortcuts/keymap.ts#L305)) | function | builds `"Ctrl+Shift+Space"`-style strings from an event; `null` for lone modifiers | `SettingsView.tsx:130` (the recorder) |
| `matchesKey(e, actionId)` ([L317](../../src/shortcuts/keymap.ts#L317)) | function | does this event equal the (possibly overridden) combo? | `useShortcuts.ts:46,51,67`, `LibraryView.tsx:969-992`, `Fullscreen.tsx:32-57` |

Private helpers: `ctrl(e)` ([L27](../../src/shortcuts/keymap.ts#L27)) = `ctrlKey || metaKey` ("ctrl on Windows/Linux, cmd on macOS — treated the same everywhere"); `plain(e, key)` ([L30](../../src/shortcuts/keymap.ts#L30)) = no Ctrl/Meta, no Alt, lower-cased key equals; `fitAll()` ([L16](../../src/commands/defs/view.ts#L16)) and `zoomToSelection()` ([L20](../../src/commands/defs/view.ts#L20)) call `getRf()?.fitView(...)` — `zoomToSelection` falls back to `fitAll` when nothing is selected; `normalizeKeyName(k)` ([L299](../../src/shortcuts/keymap.ts#L299)) maps `" "` → `"Space"` and upper-cases single characters.

**(c) The full fixed table — every entry of `SHORTCUTS`, read from the code (Phase 2: the `action` column names the command each row dispatches).**

| # | `keys` (display) | `label` | `group` | `match` (what must be true) | `action` → command | Lines |
|---|---|---|---|---|---|---|
| 1 | `V` | Select tool | Tools | `plain(e,"v")` — no Ctrl/Meta/Alt, key `v` | `tool.set { tool: "select" }` | [41-47](../../src/shortcuts/keymap.ts#L41) |
| 2 | `H` | Hand tool (pan) | Tools | `plain(e,"h")` | `tool.set { tool: "hand" }` | [48-54](../../src/shortcuts/keymap.ts#L48) |
| 3 | `Space (hold)` | Temporary hand tool | Tools | **always false** (display only) | no-op; real work in `useShortcuts` | [55-61](../../src/shortcuts/keymap.ts#L55) |
| 4 | `F` | Fit everything in view | View | `plain(e,"f")` | `view.fitAll` | [64-70](../../src/shortcuts/keymap.ts#L64) |
| 5 | `Z` | Zoom to selection | View | `plain(e,"z")` | `view.zoomToSelection` (falls back to fit-all when nothing is selected) | [71-77](../../src/shortcuts/keymap.ts#L71) |
| 6 | `Ctrl + =` | Zoom in | View | Ctrl and key `=` **or** `+` | `view.zoomIn` | [78-84](../../src/shortcuts/keymap.ts#L78) |
| 7 | `Ctrl + -` | Zoom out | View | Ctrl and key `-` | `view.zoomOut` | [85-91](../../src/shortcuts/keymap.ts#L85) |
| 8 | `Ctrl + 0` | Zoom to 100% | View | Ctrl and key `0` | `view.zoomTo { zoom: 1 }` | [92-98](../../src/shortcuts/keymap.ts#L92) |
| 9 | `Delete` | Delete selection | Edit | **no** Ctrl and key `Delete` **or** `Backspace` | `canvas.deleteSelection` | [101-107](../../src/shortcuts/keymap.ts#L101) |
| 10 | `Ctrl + A` | Select all | Edit | Ctrl, no Shift, key `a` | `canvas.selectAll` | [108-114](../../src/shortcuts/keymap.ts#L108) |
| 11 | `Ctrl + D` | Duplicate selection | Edit | Ctrl and key `d` | `canvas.duplicateSelection` | [115-121](../../src/shortcuts/keymap.ts#L115) |
| 12 | `Ctrl + Z` | Undo | Edit | Ctrl, no Shift, key `z` | `canvas.undo` | [122-128](../../src/shortcuts/keymap.ts#L122) |
| 13 | `Ctrl + Shift + Z` | Redo | Edit | (Ctrl, Shift, `z`) **or** (Ctrl, `y`) | `canvas.redo` | [129-135](../../src/shortcuts/keymap.ts#L129) |
| 14 | `Esc` | Clear selection / close overlay | Edit | key `Escape` | cheatsheet open → `help.toggleCheatsheet {open:false}`; palette open → `help.togglePalette {open:false}`; else `canvas.clearSelection` | [136-147](../../src/shortcuts/keymap.ts#L136) |
| 15 | `Ctrl + T` | New canvas | Canvases | Ctrl and key `t` | `workspace.createCanvas` | [150-156](../../src/shortcuts/keymap.ts#L150) |
| 16 | `Ctrl + Tab` | Next canvas | Canvases | Ctrl, no Shift, key `Tab` | `workspace.cycleCanvas { dir: 1 }` | [157-163](../../src/shortcuts/keymap.ts#L157) |
| 17 | `Ctrl + Shift + Tab` | Previous canvas | Canvases | Ctrl, Shift, key `Tab` | `workspace.cycleCanvas { dir: -1 }` | [164-170](../../src/shortcuts/keymap.ts#L164) |
| 18 | `Ctrl + 1…9` | Jump to canvas 1…9 | Canvases | Ctrl, no Shift/Alt, key between `"1"` and `"9"` | no-op here; `dispatchShortcut` handles it first with `workspace.jumpToCanvas { index }` | [171-177](../../src/shortcuts/keymap.ts#L171) |
| 19 | `?` | Show this cheatsheet | Help | key `?` | `help.toggleCheatsheet` | [180-186](../../src/shortcuts/keymap.ts#L180) |
| 20 | `Ctrl + K` | Command palette (every tab) | Help | **always false** (display only) | no-op; `useShortcuts` handles `Ctrl+K` before the canvas-only gate → `help.togglePalette` | [187-193](../../src/shortcuts/keymap.ts#L187) |

Things to notice in the matchers:
- **Ctrl and Meta are one thing** everywhere (`ctrl()`), so the same table works on macOS. On Windows, Meta is the Windows key; most Win+letter combos are taken by the OS before the app sees them, so in practice this means Ctrl.
- **Letters compare lower-cased** (`e.key.toLowerCase()`), so Caps Lock does not break `V`.
- **`Ctrl+Y`** is accepted as redo as well as `Ctrl+Shift+Z` — the display string only shows one.
- **Backspace deletes too**, even though the label says `Delete`.
- The first matching row wins and the loop stops. Order matters: e.g. `Ctrl + Z` (no Shift) is listed before `Ctrl + Shift + Z`, and both check `shiftKey` explicitly, so they cannot collide.

**(d) The rebindable layer — every entry of `KEY_ACTIONS`.**

| `id` | `label` | default `def` | Who checks it |
|---|---|---|---|
| `canvas.deleteSelection` | Canvas · delete selection | `D` | `useShortcuts.ts:87` — dispatches the command of the same name |
| `canvas.copySelection` | Canvas · copy selection | `Ctrl+C` | `useShortcuts.ts:66` — dispatches the command of the same name |
| `canvas.pasteGraph` | Canvas · paste | `Ctrl+V` | `useShortcuts.ts:71` → `pasteAt` (the chooser) → `canvas.pasteGraph` |
| `editor.playPause` | Video · play / pause | `Ctrl+Space` | `LibraryView.tsx:976`, `Fullscreen.tsx:37` |
| `editor.restart` | Video · restart from In point | `Ctrl+Shift+Space` | `LibraryView.tsx:969`, `Fullscreen.tsx:32` |
| `editor.screenshot` | Video · take screenshot | `F` | `LibraryView.tsx:980`, `Fullscreen.tsx:41` |
| `editor.seekBackFrames` | Video · back 3 frames | `ArrowLeft` | `LibraryView.tsx:988`, `Fullscreen.tsx:53` |
| `editor.seekFwdFrames` | Video · forward 3 frames | `ArrowRight` | same |
| `editor.seekBack5s` | Video · back 5 seconds | `Ctrl+ArrowLeft` | `LibraryView.tsx:984`, `Fullscreen.tsx:49` |
| `editor.seekFwd5s` | Video · forward 5 seconds | `Ctrl+ArrowRight` | same |

Phase 2 renamed the three canvas ids to the command names they trigger (decision D4); `loadOverrides()` ([keymap.ts:288](../../src/shortcuts/keymap.ts#L288)) migrates a saved `bcv:keys` entry from the old id (`canvas.delete` → `canvas.deleteSelection`, …) once, so rebinds survive. The `editor.*` ids are NOT commands: they drive a `<video>` element inside the Library editor and the fullscreen overlay. The comment at [keymap.ts:229](../../src/shortcuts/keymap.ts#L229) explains the design: "A second, user-editable layer on top of the fixed table above. Every action has a default combo; overrides persist; consumers call `matchesKey(e, id)` at event time." Note the `import { create } from "zustand"` sits in the middle of the file (line 223) — legal, just unusual.

**(e) Gotchas in this file.**
- The header says "every shortcut lives in THIS list", but that is only true for the **fixed** table. `Ctrl+C`, `Ctrl+V`, `D`, `F2` and the whole video-transport set are *not* in `SHORTCUTS`, so **the `?` cheatsheet does not show them**. Settings shows the rebindable ten; `F2` is shown nowhere. (My reading: the comment predates the rebindable layer.)
- `F` is both "Fit everything" (fixed table) and the default for `editor.screenshot`. They never collide because the screenshot listeners run in capture phase and stop propagation (see §6), so `F` is "screenshot" inside the Library editor / Fullscreen and "fit" on the canvas.
- `D` (delete) vs `Ctrl + D` (duplicate): `matchesKey(e, "canvas.delete")` requires Ctrl to be **absent** (combo `"D"` has no `Ctrl` part, line 299), so `Ctrl+D` falls through to the duplicate row. If a user rebinds `canvas.delete` to `Ctrl+D`, delete wins (it is checked first in `useShortcuts`) and duplicate becomes unreachable. Nothing prevents that.
- `keyOf` is exported but has no external callers.

### 5.2 [src/shortcuts/useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) — the one global listener

**Phase 2 update (2026-08-29).** The listener dispatches commands (`source: "keyboard"`). Two keys are handled *before* the canvas-only gate so they work on every tab: `Ctrl+K` (→ `help.togglePalette`) and `Esc` (palette first). Copy and delete dispatch `canvas.copySelection` / `canvas.deleteSelection`; paste still goes through `pasteAt` (the chooser that asks "selection or whole workflow?") whose rows dispatch `canvas.pasteGraph`. This is the ONLY file that imports `mouseTracker.ts` (a `window` listener at import time) — which is exactly why `keymap.ts` stays Node-safe.

**(a) Purpose.** A React hook that installs the `keydown`, `keyup` and `blur` listeners on `window` once (empty dependency array, [useShortcuts.ts:121](../../src/shortcuts/useShortcuts.ts#L121)) and removes them on unmount. Called exactly once, from `BrollCanvasApp` ([BrollCanvasApp.tsx:46](../../src/BrollCanvasApp.tsx#L46)). The header comment: "Installs the global keyboard listeners: the shortcut table from keymap.ts, plus the hold-Space-to-pan behavior. Typing in an input/textarea suppresses single-key shortcuts entirely (pressing "v" in a prompt must not switch tools)."

**(b) Exports.** One: `useShortcuts(): void` ([L24](../../src/shortcuts/useShortcuts.ts#L24)).

**(c) Internal order of `onKeyDown` — this order IS the behavior (Phase 2).**

| Step | Line | Check | Result |
|---|---|---|---|
| 1 | [29](../../src/shortcuts/useShortcuts.ts#L29) | `isEditableTarget(e)` | return — inputs behave natively |
| 2 | [32](../../src/shortcuts/useShortcuts.ts#L32) | `Ctrl+K` (any tab) | dispatch `help.togglePalette`, `preventDefault`, return |
| 3 | [39](../../src/shortcuts/useShortcuts.ts#L39) | `Escape` cascade (palette → library editor → canvas lib panel → docs lib panel) | close one layer, `preventDefault`, return |
| 4 | [64](../../src/shortcuts/useShortcuts.ts#L64) | `app.view !== "canvas"` | return — canvas shortcuts must not fire under the other tabs |
| 5 | [66](../../src/shortcuts/useShortcuts.ts#L66) | `matchesKey(e,"canvas.copySelection")` | dispatch `canvas.copySelection`, return |
| 6 | [71](../../src/shortcuts/useShortcuts.ts#L71) | `matchesKey(e,"canvas.pasteGraph")` | `pasteAt({...lastMouse})` — pastes directly or opens the chooser; either way ends in `canvas.pasteGraph` |
| 7 | [77](../../src/shortcuts/useShortcuts.ts#L77) | `F2` with exactly one selected node | toggle `app.setRenamingNode(id)` (UI state; the rename bar's Enter dispatches `canvas.renameNode`) |
| 8 | [87](../../src/shortcuts/useShortcuts.ts#L87) | `matchesKey(e,"canvas.deleteSelection")` (default `D`) | dispatch `canvas.deleteSelection`, return |
| 9 | [93](../../src/shortcuts/useShortcuts.ts#L93) | Space | set `spaceHeld`, blur focused element, `preventDefault`, return |
| 10 | [105](../../src/shortcuts/useShortcuts.ts#L105) | `dispatchShortcut(e)` | if true → `preventDefault` |

`onKeyUp` ([108-110](../../src/shortcuts/useShortcuts.ts#L108)) and `onBlur` ([111](../../src/shortcuts/useShortcuts.ts#L111)) only clear `spaceHeld`.

**(d) Gotchas.**
- The hook reads stores with `getState()` inside the listener, never through React subscriptions, so the listener is created once and still always sees fresh state.
- Because of step 3, **all** of `SHORTCUTS` (including `?`, `Ctrl+T`, `Ctrl+Tab`, zoom keys) is canvas-tab-only. Only the Esc cascade works on other tabs.
- This file cannot be imported in Node tests (see 4.8 step 3), which is why `tests/keymap.test.ts` tests `keymap.ts` only.

### 5.3 [src/shortcuts/Cheatsheet.tsx](../../src/shortcuts/Cheatsheet.tsx) — the `?` overlay

**(a) Purpose.** "Press ? anywhere. Renders straight from the SHORTCUTS table in keymap.ts, so it can never drift out of date." ([Cheatsheet.tsx:1-4](../../src/shortcuts/Cheatsheet.tsx#L1)). (See 4.5 for why "anywhere" really means "on the canvas tab".)

**(b) Exports.** `Cheatsheet()` component ([L10](../../src/shortcuts/Cheatsheet.tsx#L10)), mounted once in [BrollCanvasApp.tsx:92](../../src/BrollCanvasApp.tsx#L92), *outside* `.app-shell` so its fixed backdrop covers everything.

**(c) Logic.** Two selectors: `cheatsheetOpen` and `toggleCheatsheet`. If closed → `null`. If open → `.modal-backdrop` (click closes) → `.cheatsheet` (click stopped) → `<h2>`, a `.hint` line (it is here that "Ctrl+W is deliberately unbound — delete canvases from the tab strip" is shown to users, [Cheatsheet.tsx:19-22](../../src/shortcuts/Cheatsheet.tsx#L19)) → for each of `GROUPS = ["Tools","View","Edit","Canvases","Help"]` ([L8](../../src/shortcuts/Cheatsheet.tsx#L8)) an `<h3>` and one `.row` per matching entry with `<span>{label}</span><kbd>{keys}</kbd>`. The `kbd` look comes from the base rule at [styles.css:33-36](../../src/styles.css#L33).

**(d) Gotchas.** `GROUPS` here must stay in sync with the `group` union in `ShortcutEntry` — the test "every entry has a group the cheatsheet renders" ([keymap.test.ts:37-40](../../tests/keymap.test.ts#L37)) pins exactly those five names, so adding a sixth group without updating both places fails the test. `key={s.keys}` assumes display strings are unique (they are).

### 5.4 [vite.config.ts](../../vite.config.ts) (test block), [package.json](../../package.json), [tsconfig.json](../../tsconfig.json)

**What vitest is, in one paragraph.** vitest is a test runner built on Vite (the same tool that serves the app in dev, chapter 02). You write files named `something.test.ts` that `import` real modules from `src/` and use three functions: `describe(name, fn)` to group related tests, `it(name, fn)` (alias `test`) for one test case, and `expect(actual).matcher(expected)` to assert — e.g. `.toBe(3)` (exact equality), `.toEqual([...])` (deep equality), `.toHaveLength(2)`, `.toBeNull()`, `.toContain("x")`, `.rejects.toThrow("boom")` for promises. `beforeEach`/`afterEach` run setup/teardown around every `it`. `vi` is the helper namespace for fakes: `vi.fn()` makes a recording fake function, `vi.stubGlobal(name, value)` overrides a global like `fetch`, `vi.unstubAllGlobals()` undoes it. If any `expect` fails, that `it` is reported red with a diff.

**The config block** ([vite.config.ts:23-27](../../vite.config.ts#L23)):
```ts
test: {
  environment: "node",          // no fake browser; `window`/`document` are undefined
  globals: true,                // describe/it/expect available without import
  include: ["tests/**/*.test.ts"],
}
```
The triple-slash line at the top, `/// <reference types="vitest/config" />` ([vite.config.ts:1](../../vite.config.ts#L1)), is what lets TypeScript accept a `test` key inside `defineConfig`. There is no separate `vitest.config.ts` — vitest reads this file. There are no `setupFiles`; each test that needs IndexedDB imports `"fake-indexeddb/auto"` itself.

**Why `environment: "node"` matters.** Several source modules have `if (typeof document === "undefined")` branches precisely for this: the placeholder painter returns a tiny stub `Blob` instead of drawing pixels ([placeholder.ts:36-40](../../src/plugins/gen-kit/placeholder.ts#L36)); `animateToCurrentPositions` skips the GSAP tween ([genFeature.ts:995](../../src/plugins/gen-kit/genFeature.ts#L995)); `posterUrls` skips `URL.createObjectURL` when it does not exist ([posterUrls.ts:14-15](../../src/media/posterUrls.ts#L14)); `resolveDefaultMode()` returns `"placeholder"` when there is no `window` ([engine.ts:38-39](../../src/plugins/gen-kit/engine.ts#L38)). The tests therefore exercise graph/layout/state logic, never rendering.

**Scripts and versions.** `"test": "vitest run"` ([package.json:10](../../package.json#L10)) — `run` means "run once and exit" (plain `npx vitest` would watch). `"check": "tsc --noEmit && vitest run"` ([package.json:11](../../package.json#L11)) is the **gate** added in Phase 0: type-check first, then the whole suite; a husky pre-commit hook runs it before every commit. Dev dependencies: `vitest ^4.1.10` ([L37](../../package.json#L37)), `fake-indexeddb ^6.2.5` ([L33](../../package.json#L33)), `husky ^9.1.7` ([L34](../../package.json#L34)). `tsconfig.json` includes both `src` and `tests` ([tsconfig.json:16](../../tsconfig.json#L16)) and adds `"vitest/globals"` to `types` ([L14](../../tsconfig.json#L14)) so `describe` etc. type-check even without imports (the tests import them anyway, which is clearer).

**How to run.**
```bash
npm test                               # all 14 files, once
npm run check                          # tsc --noEmit, then the same 14 files (the commit gate)
npx vitest run tests/keymap.test.ts    # one file
npx vitest run -t "undo"               # only tests whose name contains "undo"
npx vitest                             # watch mode: re-runs on save
```

### 5.5 The test files — what each one proves (14 when this chapter was written; 27 after Phase 2)

All paths are under [tests/](../../tests/). "Mocks" lists anything faked; "none" means the test calls real code with plain data.

| File | Module(s) under test | Key assertions in plain words | Mocks / setup | Run |
|---|---|---|---|---|
| [autoLayout.test.ts](../../tests/autoLayout.test.ts) | `src/canvas/autoLayout.ts` (chapter 10) | `columnLayout` centers a stack on `centerY` and uses `COLUMN_GAP_Y` between cards; right-aligns to a `rightEdgeX`, left-aligns to a `leftEdgeX`. `stackLayout` offsets each card by the same step (cascade). `batchColumnX` puts later batches further right by width + `BATCH_GAP_X`. `keepPileColumn` gives the pile a slot strictly below the last keep card, and `null` when there is no pile. | none (pure math) | `npx vitest run tests/autoLayout.test.ts` |
| [batchOps.test.ts](../../tests/batchOps.test.ts) | `src/plugins/gen-kit/batchOps.ts`, plus `genFeature.rearrange`, `canvas/frameAssign.assignFrame`, `canvas/clipboard.workflowClosure` (chapters 10, 06; the gallery `canvasImages` suite left with `galleryStore.ts` in the post-completion cleanup) | `planQuantity` targets only generator nodes; `planDuration` skips models that cannot do 10 s (Omni only). `collectNoteTexts` gathers trimmed text from `note` edges only, in edge order, ignoring empty text. `rearrange` stacks an attached text note above its target, roughly centered. `assignFrame` duplicates an image per selected generator and re-assigning swaps instead of piling up. `appendedPrompt` joins with one space and handles empties. `workflowClosure` expands a selection to its connected workflow. | none; it uses the app-singleton `canvasStore` via `loadDoc` and `mutate` ([L41-60](../../tests/batchOps.test.ts#L41)); uses dynamic `await import(...)` | `npx vitest run tests/batchOps.test.ts` |
| [docs.test.ts](../../tests/docs.test.ts) | `src/docs/docsCore.ts`, `src/docs/canvasBuilder.ts` (chapter 12) | `docxXmlToLines` extracts paragraph text from Word XML (runs, tabs, `&amp;`). `buildIndexes` numbers hooks `H1-L1…` and paragraphs `P1-L1…` independently plus a document-wide line number. `lineWordCount`/`wordLevel` (under/ok/over). Marks: `addMark` keeps occurrence order, rejects overlaps, trims to whole words; `lineSegments` round-trips the text; `removeMark`. Output contract: `copyString` = `"P1-L1 - text"`, `lineJson` keeps extras separate and brolls ordered. `autoStructure` handles real script shapes (HOOK n / BODY headers, glued headers, colon+quotes, bare HOOKS list, and header-free docs stay manual). `refindMarks`, `mergeLines`, `splitLineAt`. `toggleQueryToken`. `classifyParas` labels rows. `structureBlocks` routes blocks. `linePrompt` prepends master prompt + voice. `ugcSpecs`/`brollSpecs` build canvas specs. | none (pure functions with literal data) | `npx vitest run tests/docs.test.ts` |
| [flowEngine.test.ts](../../tests/flowEngine.test.ts) | `src/plugins/gen-kit/jobQueue.ts`, `src/plugins/gen-kit/engine.ts`, `src/plugins/gen-kit/genFeature.ts`, `src/plugins/google-flow-nodes/config.ts`, `src/storage/migrations.ts`, `src/terminal/terminalStore.ts` (chapter 09) | Job queue reports `queued → generating → ready`, or `→ failed` and rejects with an error entry carrying the stack; drains the normal lane before the low lane; never exceeds `concurrency`. Placeholder engine resolves through the queue with phases. **Flow mode over a mocked wire**: happy path submit → poll → download makes the card `ready`, and the request body is pinned (prompt, `mode:"image"`, test-mode model, `x1`, aspect, no `seconds`/`subMode`, relative `clipUrl` prefixed with `baseUrl`); video path sends `subMode` + `seconds` + the free Veo tier; validator refusal (HTTP 200 `accepted:false`) → card failed with field messages in the terminal; Google-side failure mid-flight → Flow's error on the card, `queuePending` back to 0; unreachable service → `NETWORK` error with the FlowPilot checklist; blank base URL → `NOT_CONFIGURED` without touching `fetch`. Test-mode override forces cheap models / low priority and passes through when off. `migrateDoc` turns stale `queued/generating` cards into `failed ("Interrupted")`. `resolveDefaultMode()` is `"placeholder"` headless. Terminal store opens by default, counts unseen errors, `formatEntry` includes detail, legacy `log()` lands as info. | `import "fake-indexeddb/auto"`; `vi.stubGlobal("fetch", vi.fn(...))` routed by URL ([L65-83](../../tests/flowEngine.test.ts#L65)); `beforeEach` reloads an empty doc + clears terminal; `afterEach` unstubs globals, resets engine mode to `placeholder` and `setFlowConfig` to defaults ([L46-57](../../tests/flowEngine.test.ts#L46)) | `npx vitest run tests/flowEngine.test.ts` |
| [format.test.ts](../../tests/format.test.ts) | `src/utils/format.ts` | `formatDuration(7.3)` → `"0:07"`, `84` → `"1:24"`, `undefined` → `""`. `kindFromName` maps `.MP4` → video, `.webp` → image, `.txt` → `null`. | none | `npx vitest run tests/format.test.ts` |
| [genFeature.test.ts](../../tests/genFeature.test.ts) | `src/plugins/gen-kit/genFeature.ts` (chapters 09–10) | `generateImages` creates `batch` preview nodes wired with non-deletable `result` edges, all to the right of the generator, and marks them ready; a second run forms a new batch column further right. `togglePick` dims + stacks the rest and re-tones edges; exactly one visible pile edge carries the count. `expandBatch` spreads the pile (still dimmed); `deleteUnpicked` removes it. Reference piles: `collapseRefs` hides all but one counted edge, `expandRefs` restores. `rearrange`: liked results stay in a tidy non-overlapping column; everything stays expanded; with multiple batches columns stay separate and a second click moves nothing (idempotent); a result feeding another generator stays expanded and undimmed. | `import "fake-indexeddb/auto"`; `beforeEach` loads an empty doc; `{ instant: true }` makes `generateImages` await completion ([genFeature.ts:253](../../src/plugins/gen-kit/genFeature.ts#L253)); the default placeholder transport returns stub blobs | `npx vitest run tests/genFeature.test.ts` |
| [gridPlace.test.ts](../../tests/gridPlace.test.ts) | `src/media/gridPlace.ts` (chapter 07) | One item lands exactly on the drop point; 30 items get unique positions one `CELL_W`/`CELL_H` apart; rows wrap at `GRID_COLS`. | none | `npx vitest run tests/gridPlace.test.ts` |
| [history.test.ts](../../tests/history.test.ts) | `src/state/canvasStore.ts` via the `createCanvasStore()` factory (chapter 04) | Undo/redo across add, duplicate, delete. Connect is undoable; duplicating a connected pair clones the edge **between the clones**, not the originals. Deleting a node removes its edges. | none; uses a **fresh store per test** from the factory ([canvasStore.ts:126](../../src/state/canvasStore.ts#L126)) "to keep tests isolated from the app singleton" | `npx vitest run tests/history.test.ts` |
| *(imageGenFeature.test.ts)* | — | **Removed in Phase 0** together with `src/gen/imageGenFeature.ts`: its five cases were verbatim duplicates of the first three `describe` blocks of `genFeature.test.ts`. | — | — |
| [keymap.test.ts](../../tests/keymap.test.ts) | `src/shortcuts/keymap.ts` | Plain letters match `V`/`F`/`Z` and **not** with Ctrl; `Ctrl+Z` vs `Ctrl+Shift+Z` distinguish Shift; `Ctrl+Y` also redoes; Meta works like Ctrl; the set of groups is exactly the five the cheatsheet renders. `isEditableTarget` is true for `TEXTAREA`, `INPUT`, a contentEditable `DIV`, false for a plain `DIV` and for a null target. | none — fake event objects with five fields ([L9-11](../../tests/keymap.test.ts#L9)); "Actions touch stores/react-flow, so we assert on matching, not side effects" | `npx vitest run tests/keymap.test.ts` |
| [library.test.ts](../../tests/library.test.ts) | `src/library/libraryCore.ts` (chapter 11) | `buildId` derives a stable `br_` + 16 hex id from the content hash; `isVideoFile`, `filenameStem`. `mergeScan`: identical bytes in two directories collapse into one item with two locations (first sighting names it); a vanished file flips to `missing` but keeps tags/stars and revives when it reappears. `dropRoot` deletes a root's only-home items, keeps multi-home ones and app-owned blobs. Manifest round-trip: a fresh machine adopts name/tags/stars/color and trim/speed edits from the sidecar; manifests only carry that root's items. `applyFilters` combines query, tags, stars, root, color; `parseQuery` pulls `@category`/`#tag` tokens. `sanitizeFilename`. `upsertExternalItem` dedupes canvas-sent clips by content and merges with scanned files. | none (pure core) | `npx vitest run tests/library.test.ts` |
| [projects.test.ts](../../tests/projects.test.ts) | `src/projects/types.ts`, `src/projects/projectsStore.ts` | **`deleteProject` cascade** (added in Phase 0 as a characterization test for invariant I10, [L8-39](../../tests/projects.test.ts#L8)): with two projects each owning canvases, deleting one removes only *its* canvases and workspace-index entries and the other project survives. Then: nine categories, only "Ai UGC" enabled; `createProject` refuses locked categories and trims names; `oldestProjectId` picks the earliest `createdAt`. | `import "fake-indexeddb/auto"` (the store persists) | `npx vitest run tests/projects.test.ts` |
| [prompts.test.ts](../../tests/prompts.test.ts) | `src/prompts/promptsCore.ts` (chapter 13) | `nextVersionName` walks Human → Objects → Version N. `searchPrompts` filters by kind, matches text inside versions, sorts by `updatedAt` desc. `coverImages` collects images across versions up to a limit. | none | `npx vitest run tests/prompts.test.ts` |
| [storage.test.ts](../../tests/storage.test.ts) | `src/storage/storage.ts` `IdbStorage` (chapter 04) | Save two canvases + index, list, load (nested `data.prompt` survives), delete → `null`. Poster blobs round-trip with their MIME type and bytes, then delete → `null`. Header: "proves the adapter contract without a browser. Posters travel as ArrayBuffer records precisely so this works in any structured-clone environment." | `import "fake-indexeddb/auto"` | `npx vitest run tests/storage.test.ts` |
| [videoGen.test.ts](../../tests/videoGen.test.ts) | `src/plugins/gen-kit/genFeature.ts` (`generateVideos`, `slotEdgeOf`), `src/canvas/edgeRules.ts` (`isValidConnection`), `src/plugins/gen-kit/catalog.ts` (`clampDuration`) (chapters 05, 09) | `generateVideos` creates `batch` previews carrying model + duration, with `blobKey` and `posterKey`, wired by non-deletable result edges. Connection rules: frame slots accept images never videos; video refs are legal only on Omni Flash in Ingredients mode; a new frame-slot connection replaces the previous one (`await Promise.resolve()` flushes the edge-created microtask). `clampDuration("veo-3-1", 10)` → 8. | `fake-indexeddb/auto`; `beforeEach` empty doc; `seedAssets()` adds placeholder assets and `hydrateAsset`s them to ready | `npx vitest run tests/videoGen.test.ts` |

**Patterns across the suite.**
- **Pure cores get the most tests** (`docsCore`, `libraryCore`, `promptsCore`, `autoLayout`, `batchOps`, `keymap`). They take plain data and return plain data, so no mocks are needed. This is the payoff of the "core vs. store vs. view" split described in chapters 04, 11, 12, 13.
- **Store tests reset state in `beforeEach`** with `loadDoc(emptyDoc())` or use the `createCanvasStore()` factory.
- **Only one test file talks to "the network"**, and it does so through a URL-routed fake `fetch` — the engine's transport seam (chapter 09) is what makes that possible.
- **No UI is tested.** There is no jsdom, no React Testing Library. Components are untested by design; the logic they call is.

**Added in Phases 1–2** (all Node, all under `tests/`): `protocol.test.ts` and `kernelImports.test.ts` (Phase 1 — the kernel vocabulary and the folder rule); `actionLog.test.ts`, `commandBus.test.ts` (the pipeline: unknown names, availability, `BAD_PARAMS`, boundary snapshot round-trip, the double-snapshot guard, failures logged, events + correlation ids), `coreCommands.test.ts` (every spec-named command is registered and describable; handlers behave over the live store), `graphView.test.ts` (the compact agent view is plain JSON), `commandGate.test.ts` (no `.tsx` calls a doorway function directly — the I12 gate), `controller.test.ts` (project-scoped safe delete, D1), `spawnGens.test.ts`, `migrations.test.ts` (v4), `fuzzy.test.ts` (palette scoring), `commandCatalog.test.ts` (the handbook catalog names every command), plus two Phase 2 cases in `history.test.ts` and three in `keymap.test.ts` (actions dispatch without throwing; `KEY_ACTIONS` ids are command names; the `Ctrl + K` row is display-only).

### 5.6 [src/styles.css](../../src/styles.css) — organization, not a dump

This is one 2067-line file (it was 2231 before Phase 0 pruned ~70 orphan rules for the deleted components — `.gdock*`, `.gallery-*`, `.gen-node` family, `.plus-btn*`, `.panel-edge-tab*`, `.fg-*`, `.fd-*`, `.node-editor`, `.rf-right-open`/`.rf-left-open` — so every line number below has shifted), imported once in [main.tsx:9](../../src/main.tsx#L9) right after React Flow's own base sheet ([main.tsx:8](../../src/main.tsx#L8), `@xyflow/react/dist/style.css`) — order matters, because `styles.css` overrides React Flow's defaults and must come later. There are no other `.css` files and no CSS-in-JS; a few components set inline `style={{...}}` for values that are truly dynamic (positions, the LOD rectangle color).

**(a) The token block** ([styles.css:4-26](../../src/styles.css#L4)). Before Phase 7 everything the app called "the theme" was 18 custom properties on `:root` (62 since Phase 7 — see the note below and `docs/handbook/theming.md`):

**Phase 7:** the block is 60 tokens now (surfaces, text, accent tints, identities, states, overlays, the canvas, shape, three fonts incl. `--font-mono`; `--dot` is gone) and `src/theme/themes.ts` `DEFAULT_TOKENS` mirrors it exactly — `scripts/check-theme-tokens.mjs` (inside `npm run check`) fails on drift, on a NEW literal colour below `:root` (124 one-off tints are pinned in `scripts/theme-literals.baseline.txt`) and on a raw mono stack. The JSX sites read `cssToken()`. The handbook page is `docs/handbook/theming.md`; the table below is the pre-Phase-7 block.

| Token | Value | Meaning (from the comments) |
|---|---|---|
| `--bg` | `#0a100d` | "the app's black — green-tinted" |
| `--dot` | `#1f2a23` | "grid dots" — **defined but never used** (`var(--dot)` has zero hits in `src/`; the real dots come from React Flow's `<Background color="#26262e">`, [FlowCanvas.tsx:491](../../src/canvas/FlowCanvas.tsx#L491)) |
| `--panel` | `#121a15` | "bars, cards" |
| `--panel-2` | `#18211b` | "raised surfaces (dock, node headers)" |
| `--border`, `--border-strong` | `#24312a`, `#35463c` | two border weights |
| `--text`, `--text-dim`, `--text-faint` | `#e8eee9`, `#9aa79d`, `#6f7d72` | three text levels |
| `--accent` | `#e8762c` | "dark orange — selection, handles, active tool" |
| `--accent-soft` | `rgba(232,118,44,0.16)` | tinted fills |
| `--video` | `#2dd4bf` | "video-gen identity color (teal)" |
| `--image` | `#a78bfa` | "image-gen identity color (violet)" |
| `--danger` | `#e5636e` | errors |
| `--radius` | `10px` | card corner radius |
| `--shadow` | `0 8px 28px rgba(0,0,0,0.45)` | floating-panel shadow |
| `--font-ui` | `"Inter", "Segoe UI", system-ui, sans-serif` | "CutNote's type system: Inter for UI" |
| `--font-head` | `"Poppins", "Segoe UI", system-ui, sans-serif` | "Poppins for titles" |

Also in `:root`: `font-family: var(--font-ui)` and `font-size: 13px` — the whole app is 13 px base.

**(b) Fonts.** Inter (weights 300–600) and Poppins (600–800) are loaded by `index.html` from Google Fonts ([index.html:6-11](../../index.html#L6)): two `preconnect` hints and one stylesheet link. **This needs internet at runtime.** Offline, the browser falls through the stack to `"Segoe UI"` (present on every Windows machine) or the system font — the app still works, it just looks slightly different. The "type scale" block ([styles.css:1035-1041](../../src/styles.css#L1035)) is where headings are told to use `--font-head`: `.brand, .panel-title, .pr-title, .prp-title, .lib-empty .big, .gen-head` (the last one is an orphan since `GenNode.tsx` was removed in Phase 0).

**(c) Base resets** ([styles.css:28-36](../../src/styles.css#L28)): `box-sizing: border-box` everywhere; `html, body, #root` 100% height; `body` gets `background: var(--bg)` and `overflow: hidden` (the app never scrolls as a page; panels scroll inside themselves); `button` loses its default look; `kbd` gets the little key-cap look used by the cheatsheet.

**(d) The major sections by comment header.** The file grew in layers — each feature phase appended a block. Later blocks freely **re-declare** earlier classes to adjust them (the cascade makes the later rule win). That is why you will see e.g. `.side-panel.right` at [L486](../../src/styles.css#L486) and again at [L881](../../src/styles.css#L881), `.doc-line` at [L1085](../../src/styles.css#L1085) and [L1224](../../src/styles.css#L1224), `.plus-wrap` at [L427](../../src/styles.css#L427) and [L598](../../src/styles.css#L598), `.like-btn`/`.select-btn` restyled at [L1722](../../src/styles.css#L1722) with `!important`. When a style looks wrong, **search the whole file for the class, and read the last match first.**

| Lines | Header / block | Main classes | Owned by chapter |
|---|---|---|---|
| [1-26](../../src/styles.css#L1) | Theme tokens | `:root` custom properties | this chapter |
| [28-43](../../src/styles.css#L28) | resets, app shell | `.app-shell`, `.canvas-wrap`, `.boot` (z 100) | 01, 02 |
| [45-82](../../src/styles.css#L45) | Top bar + tab strip | `.topbar`, `.brand`, `.canvas-name`, `.tabsbar`, `.tab`, `.tab.active`, `.icon-btn` | 06 |
| [84-109](../../src/styles.css#L84) | Dock (bottom-center pill) | `.dock` (z 20), `.dock-btn`, `.dock-btn.active`, `.dock-ghost` (z 60, the pointer-drag ghost) | 06, 07 |
| [111-136](../../src/styles.css#L111) | Status bar + toasts + empty hint | `.statusbar` (z 15), `.toasts` (z 70), `.toast`, `.empty-hint` (z 5) | 06 |
| [138-142](../../src/styles.css#L138) | Generation node cards ("ElevenLabs-style shells") | only one rule is left: `.rf-selected .gen-node, .rf-selected .asset-card` (the selection ring). The `.gen-node`/`.gen-head`/`.gen-well`/`.gen-foot`/`.gen-run`/`.gen-chips` family was orphan CSS for `nodes/GenNode.tsx`, which was never in `nodeTypes` ([FlowCanvas.tsx:274-296](../../src/canvas/FlowCanvas.tsx#L274)); Phase 0 deleted the file and the rules | 05 |
| [144-181](../../src/styles.css#L144) | Asset node cards | `.asset-card`, `.poster`, `.name`, `.dur`, `.flag`, `.pending`, `.broken`, **`.asset-lod`**, `.spin` + `@keyframes spin` | 05, 08 |
| [183-198](../../src/styles.css#L183) | Cheatsheet backdrop | `.modal-backdrop` (z 80), `.cheatsheet`, `.row`, `.hint` | this chapter |
| [200-244](../../src/styles.css#L200) | React Flow overrides | `.react-flow`, `.react-flow.tool-hand .react-flow__pane` (grab cursor), `.react-flow__handle`, `__edge-path`, `__minimap`, `__controls`, `__selection`, `__nodesselection-rect` (the dashed group box, "physically EXPANDS the box 14px past the nodes") | 05 |
| [246-475](../../src/styles.css#L246) | image generation module | `.node-float-head`, `.gen2-card` (the real generator card), `.gen2-prompt`, `.run-btn`, `.chip-btn`, `.gen-pill`, `.pill-btn`, `.model-picker` (z 40), `.mp-*`, `.mini-menu`, `.mention-pop` (z 41), `.ref-handle`, `.out-handle`, `.tiny-handle`, `.asset-card.genimg.generating` + `@keyframes shine-sweep`, `.genimg-wrap.dimmed`, `.select-btn`, `.stack-count`, `.plus-wrap`/`.plus-menu` (z 45 — orphans of `PlusButton.tsx`, removed in Phase 0; `.plus-btn` itself was pruned), `.edge-x`, `.edge-count`, `.ctx-backdrop` (z 90)/`.ctx-menu` | 05, 09, 10 |
| [477-576](../../src/styles.css#L477) | side panels (preview / metadata / library) | `.side-panel` (z 30), `.panel-head`, `.panel-tab-btn`, `.preview-*`, `.meta-*`, `.tag-chip`, `.panel-btn`, `.ref-handle.slot(.filled/.ghost)` (the `.panel-edge-tab` and `.rf-right-open`/`.rf-left-open` rules that slid React Flow's corner widgets went in Phase 0 with the right/left panels) | 06 |
| [578-607](../../src/styles.css#L578) | rearrange, media handles, edge tags | `.canvas-actions` (z 25), `.media-out-handle`, `.edge-tag` | 10 |
| [609-766](../../src/styles.css#L609) | Library tab | `.view-switch`, `.library-view`, `.lib-sidebar`, `.lib-root-row`, `.lib-toolbar`, `.facet-chip`, `.star-row`, `.color-dot.*`, `.lib-grid`, `.lib-masonry`, `.lib-card`, `.lib-thumb`, `.loc-badge`, `.missing-overlay`, `.lib-details` | 11 |
| [768-844](../../src/styles.css#L768) | library editor, search, scrollbars | **global thin scrollbars** (`* { scrollbar-width: thin }`, `::-webkit-scrollbar*`, "Chromium/WebView2"), `.hoverv`, `.card-stars`, `.auto-pop` (z 60), `.edit-*` (trim editor) | 11 |
| [846-886](../../src/styles.css#L846) | hearts, bucket, mute | `.like-btn`, `.bucket-badge`, `.mute-btn`; `.side-panel.right` becomes a full-height rail | 06, 10 |
| [888-1033](../../src/styles.css#L888) | Prompts tab | `.pr-*`, `.prp-overlay` (z 300, the picker modal), `.prp-*` | 13 |
| [1035-1041](../../src/styles.css#L1035) | type scale (CutNote) | heading vs UI font assignment | this chapter |
| [1043-1190](../../src/styles.css#L1043) | Documents tab | `.doc-*`, `.doc-mark`, `.doc-extra`, `.extra-pop` (z 80), `.doc-mark-ask` (z 120), `.dual-range`, `.settings-view`, `.set-card` (the `/* frame gallery */` header at [L1183](../../src/styles.css#L1183) is now empty — its `.fg-*` rules went in Phase 0) | 12, 13 |
| [1192-1346](../../src/styles.css#L1192) | documents editor (v2) | `.doc-rail`, `.rail-btn`, `.doc-section`, `.doc-line` (card rows), `.doc-words.ok/under/over`, `.frame-card`, `.doc-broll`, `.doc-clip`, `.doc-lib`, `.term*` (first terminal drawer), `.se-*` (old source editor), `.mp-overlay` (z 400, old media previewer) — the last three families are orphans of components removed in Phase 0 (`TerminalDrawer`, `SourceEditor`, `MediaPreview`); they survived the prune because they share names with live classes (`.mp-*` is also the model-picker prefix) | 12, 09 |
| [1348-1414](../../src/styles.css#L1348) | documents editor (v3) | `.doc-nav`, `.nav-*`, `.doc-lib` half-screen, `.doc-clip-card`, `@keyframes doc-flash`, `.mp-text` | 12 |
| [1416-1453](../../src/styles.css#L1416) | project gate | `.gate*`, `.project-chip` | 13/14 |
| [1455-1558](../../src/styles.css#L1455) | phase 2: batch, notes, selection colors | per-type selection rings (`.react-flow__node-imageGen .rf-selected .gen2-card` → violet, video → teal), `.react-flow__selection` (z 30) and `__nodesselection-rect` redone with `!important` ("clicks pass through so shift-click can toggle nodes underneath"), `.text-node*`, `.note-anchor`, `body.noting`, `.note-badge`, `.ctx-sub`/`.ctx-flyout`, `.panel-notes`, `.panel-resize` | 05, 10 |
| [1560-1692](../../src/styles.css#L1560) | phase 3: documents restructure | `.nav-tabs`, `.se-row.*` (old structure editor, orphan), `.te-*` (text editor), `.nav-upload`, `.mp-preview` | 12 |
| [1694-1743](../../src/styles.css#L1694) | canvas navigator + chrome polish | `.canvas-stage`, `.lines-nav`, `.tab-new`, `.zoom-badge` (z 6), glass `.like-btn`/`.select-btn` (`!important`), `.take-pick`/`.take-like` | 06 |
| [1745-1754](../../src/styles.css#L1745) | frame dock | `.fd-hole` (the one `.fd-*` rule kept, because it is shared), `.append-box`; `.react-flow__node-videoGen .gen2-card { width: 440px }` | 10 |
| [1756-1811](../../src/styles.css#L1756) | gallery + fullscreen + sliders | `.gcard-*` (orphans of the removed `GalleryView`), `.fs-overlay` (z 200), `.fs-*`, `.size-ctl`, `--tile-w` usage; the `.gdock*` and `.gallery-*` rules were pruned in Phase 0 | 13, 06 |
| [1813-1822](../../src/styles.css#L1813) | virtualized library + hygiene | `.lib-abs`, `.lib-abs-cell`, `.offline-chip`, `.scan-pct`, `.panel-btn.danger`, `.set-block` | 11 |
| [1824-1842](../../src/styles.css#L1824) | library layout hardening | `.lib-main`, `.lib-grid`, `.lib-grid .lib-size-float` ("the feedback-loop killers: the grid's width comes from the layout, never from its own virtual canvas") | 11 |
| [1844-1918](../../src/styles.css#L1844) | cycle 4: rail, node editor, embeds | `.tools-rail`, `.rail-btn` (again), `.canvas-lib`, `.library-view.embed …`, `.ne-note` (orphan of `NodeEditor`, removed in Phase 0), `.card-badges` (one badge column), `.lib-topline`, `.side-toggle`, `.canvas-stage > .lib-details` (z 40) | 06, 11, 14 |
| [1920-1925](../../src/styles.css#L1920) | settings: shortcut editor | `.keys-grid`, `.key-row`, `.key-label`, `.key-input` | this chapter (5.1 d) |
| [1927-1953](../../src/styles.css#L1927) | locations dropdown, shot-proof, delete menu, rename bar | `.loc-details`, `.shot-proof` (z 300), `.del-menu` (z 80), `.rename-bar` (z 70) | 11, 06 |
| [1955-1971](../../src/styles.css#L1955) | gen job lifecycle states | `.asset-card.genimg.generating.queued` (no shine), `.genfail`, `.fail-reason` | 09 |
| [1973-2067](../../src/styles.css#L1973) | terminal, debug-first; side panel; engine chip; rail badge | `.term-badge`, `.term-filters`, `.term-chip`, `.term-line.lv-*`, `.term-copy`, `.term-detail`, `.term-side`, `.term-head`, `.term-engine.flow/.fake`, `.rail-badge` | 09 |

**(e) Naming conventions.** Plain class names, no BEM, no CSS modules. Each subsystem has a short prefix: `gen2-`/`pill-`/`mp-` (image-gen module), `lib-` (library), `pr-`/`prp-` (prompts, prompt picker), `doc-`/`nav-`/`te-` (documents), `fs-` (fullscreen), `term-` (terminal), `gate-` (project gate), `key-` (shortcut editor). A few prefixes now belong to nothing — `se-` (old source editor), `gcard-` (old gallery), `ne-` (old node editor), the lone `.fd-hole` — leftovers of components removed in Phase 0 that the prune kept because they share names with live rules; the `fg-`, `gdock-` and `.gen-node` families were pruned outright. State is a second bare class: `.on`, `.active`, `.picked`, `.dimmed`, `.missing`, `.set`, `.hi`, `.dragging`, `.flash`. Selection comes from React Flow's `selected` prop turned into the **`rf-selected`** class by each node component (e.g. [AssetNode.tsx:51](../../src/canvas/nodes/AssetNode.tsx#L51)); React Flow itself adds `react-flow__node-<type>` per node type, which is how per-type selection colors work ([styles.css:1459-1467](../../src/styles.css#L1459)).

**(f) The dotted dark grid — how it is drawn.** Not by CSS. `FlowCanvas` renders React Flow's `<Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#26262e" />` ([FlowCanvas.tsx:491](../../src/canvas/FlowCanvas.tsx#L491)) — an SVG pattern React Flow manages. The CSS only sets the pane color: `.react-flow { background: var(--bg); }` ([styles.css:203](../../src/styles.css#L203)). The `--dot` token is a leftover.

**(g) The LOD rect classes.** When the zoom is below `LOD_THRESHOLD = 0.28` ([LodContext.tsx:10](../../src/canvas/LodContext.tsx#L10)), one provider ([LodContext.tsx:14-17](../../src/canvas/LodContext.tsx#L14)) flips a boolean; `AssetNode`, `GenImageNode`, `GenVideoNode` then return `<div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a44" }} />` ([AssetNode.tsx:34-36](../../src/canvas/nodes/AssetNode.tsx#L34)). The class itself is tiny: `.asset-lod { width: 100%; height: 100%; border-radius: var(--radius); }` ([styles.css:177](../../src/styles.css#L177)) — the color is inline because it is per-card data (the probed average color, chapter 08).

**(h) Node card classes.** Generators: `.gen2-card` ([L257](../../src/styles.css#L257), 380 px; video 440 px at [L1754](../../src/styles.css#L1754)), `.gen2-prompt`, `.gen-pill`/`.pill-btn`, `.run-btn`. Results and uploads: `.asset-card` ([L147](../../src/styles.css#L147)) with `.genimg` / `.generating` / `.queued` / `.genfail` states, `.genimg-wrap.dimmed`, `.card-badges` holding `.like-btn`, `.select-btn`, `.fs-btn`, `.note-badge` (and a `.plus-wrap` rule nothing renders any more). Notes: `.text-node` ([L1492](../../src/styles.css#L1492), yellow). Handles: `.ref-handle`, `.ref-handle.slot(.filled/.ghost)`, `.out-handle`, `.media-out-handle`, `.tiny-handle`, `.note-anchor`, `.text-node-handle`.

**(i) Panels.** `.side-panel` (+ `.right`/`.left`, later made a full-height rail), `.panel-head`, `.panel-btn`, `.lib-details` (the inspector, "transplanted" from the library editor), `.canvas-lib` (embedded library), `.tools-rail`, `.lines-nav`, `.term-side`.

**(j) The z-index stack (every `z-index` in the file, low → high).**

| z | Classes (line) |
|---|---|
| 5 | `.empty-hint` (133), `.plus-wrap` (427), `.panel-resize` (1556), `.lib-size-float` (1805) |
| 6 | `.select-btn` (573), `.like-btn` (853), `.note-badge` (1526), `.zoom-badge` (1715), `.lib-grid .lib-size-float` (1833), `.card-badges` (1894) |
| 15 | `.statusbar` (115) |
| 20 | `.dock` (91) |
| 25 | `.canvas-actions` (583) |
| 30 | `.side-panel` (480), `.react-flow__selection` (1474) |
| 40 | `.model-picker` (303), `.mini-menu` (342), `.canvas-stage > .lib-details` (1917) |
| 41 | `.mention-pop` (355) |
| 45 | `.plus-menu` (432) |
| 60 | `.dock-ghost` (104), `.auto-pop` (805) |
| 70 | `.toasts` (124), `.rename-bar` (1951) |
| 80 | `.modal-backdrop` (187, cheatsheet), `.extra-pop` (1123), `.del-menu` (1947) |
| 90 | `.ctx-backdrop` (457, right-click menu) |
| 100 | `.boot` (42) |
| 120 | `.doc-mark-ask` (1156) |
| 200 | `.fs-overlay` (1777, fullscreen) |
| 300 | `.prp-overlay` (999, prompt picker), `.shot-proof` (1937) |
| 400 | `.mp-overlay` (1334, the old media previewer — orphan since Phase 0) |

(Gone in Phase 0: z 28 `.gdock-tab`/`.gdock` and z 250 `.fg-overlay`, whose components were deleted.)

Reading it: canvas chrome lives in 5–30; popups 40–60; toasts 70; app-wide modals 80–100; document-tab overlays 120–400. A new overlay should pick a number that says where it belongs.

**(k) Animations.** Three keyframes: `spin` ([L179](../../src/styles.css#L179), the loading spinner), `shine-sweep` ([L404](../../src/styles.css#L404), the "generating" shimmer — "the shine sweeps as a GPU transform… so the loop has no visible snap or tear"; disabled for `.queued` at [L1958](../../src/styles.css#L1958)), `doc-flash` ([L1410](../../src/styles.css#L1410), highlight a jumped-to group/line). Everything else is short `transition:` on opacity/transform/border-color (hover reveals of buttons, handles, stars). No CSS animation runs continuously except the spinner and shimmer on in-flight cards.

### 5.7 GSAP — where motion comes from (version `3.13.0`, [package.json:21](../../package.json#L21))

A **tween** is one animation that moves a value from A to B over a duration along an easing curve. GSAP is the library that runs tweens on a timer and calls you back (or writes CSS) each frame. The app uses it in exactly five files (seven before Phase 0 removed `RightPanel.tsx` and `FrameGallery.tsx`), always small, always guarded by `prefers-reduced-motion`:

| File | Line | What tweens | Kind |
|---|---|---|---|
| [genFeature.ts](../../src/plugins/gen-kit/genFeature.ts#L988) | 988–1037 | node positions after Rearrange: `gsap.to(proxy, { t: 1, duration: 0.45, ease: "power3.inOut", onUpdate })` writing to `canvasStore` with `snapshot: false`; kept in `rearrangeTween` so a second click can `.kill()` the first | **data tween** (no DOM) — see 4.9 |
| [ContextMenu.tsx](../../src/canvas/ContextMenu.tsx#L48) | 48–52 | the right-click menu box: `fromTo` scale 0.94→1, opacity 0→1, 0.13 s | entrance |

| [LibraryView.tsx](../../src/library/LibraryView.tsx#L865) | 908 | library editor panel slides in from x=36, 0.26 s | entrance |
| [PromptsView.tsx](../../src/prompts/PromptsView.tsx#L231) | 231–241, 302 | image strip expands (`height: 0 → "auto"`) and collapses (`gsap.to … height: 0, onComplete: setExpanded(false)`); editor pane fades in | expand/collapse + entrance |
| [PromptPicker.tsx](../../src/prompts/PromptPicker.tsx#L76) | 76 | picker modal box rises y=16→0, scale 0.98→1, 0.18 s | entrance |

Two files define their own local `reducedMotion()` helper ([LibraryView.tsx:62-62](../../src/library/LibraryView.tsx#L62), [PromptsView.tsx:30-31](../../src/prompts/PromptsView.tsx#L30)); the others call `matchMedia("(prefers-reduced-motion: reduce)").matches` inline. There is **no shared animation module** — a small duplication. There is no "camera glide" tween: viewport moves use React Flow's own `fitView({ duration })` / `zoomIn({ duration })` (keymap.ts), not GSAP.

### 5.8 lucide-react — the icon set (version `^1.24.0`, [package.json:23](../../package.json#L23))

lucide-react is a set of ~1,500 line icons shipped as React components. You import the ones you need by name — e.g. `import { Clapperboard, Hand, Image as ImageIcon, MousePointer2, StickyNote, Upload } from "lucide-react"` in [DockBar.tsx:8](../../src/canvas/DockBar.tsx#L8) — and render `<Hand size={14} />`. Each renders an inline `<svg>` that inherits `color` from CSS (`currentColor`), so `.like-btn svg, .select-btn svg { width: 13px; height: 13px }` ([styles.css:1728](../../src/styles.css#L1728)) can style them. I counted **24 files importing it and 34 distinct icon names** across `src/` after Phase 0 (grep `from "lucide-react"`; it was 36 files / 47 icons before the unmounted components were deleted). Because Vite tree-shakes named imports, only the icons used end up in the bundle. Note `Image` is always aliased (`Image as ImageIcon`) to avoid clashing with the browser's global `Image` constructor used by the probe code.

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Owned by |
|---|---|---|
| `keymap.ts` → `appStore` | `useApp.getState().setTool / toggleCheatsheet`, reads `cheatsheetOpen` (the `toggleRight`/`rightOpen` pair went in Phase 0) | chapter 04 |
| `keymap.ts` → `canvasStore` | `getState().deleteSelected / selectAll / duplicateSelected / undo / redo / clearSelection`, reads `nodes[].selected` | chapter 04 |
| `keymap.ts` → `controller.ts` | `createCanvas()`, `cycleCanvas(±1)`, `jumpToCanvas(n)` | chapter 04 |
| `keymap.ts` → React Flow | `getRf()?.fitView / zoomIn / zoomOut / zoomTo` ([rfInstance.ts:13](../../src/canvas/rfInstance.ts#L13)) | chapter 05 |
| `keymap.ts` → browser | `localStorage["bcv:keys"]` | — |
| `useShortcuts.ts` → `appStore` | `setSpaceHeld`, `setLibOpen`, `setRenamingNode`; reads `view`, `libOpen`, `renamingNode` | chapter 04 |
| `useShortcuts.ts` → `libraryStore` | `editingId`, `openEditor(null)` | chapter 11 |
| `useShortcuts.ts` → `clipboard.ts` | `copySelection()`, `pasteAt(lastMouse)` | chapter 05/07 |
| `useShortcuts.ts` → `mouseTracker.ts` | reads `lastMouse` (module-level, updated on every `pointermove`) | chapter 05 |
| `appStore.spaceHeld` / `tool` → `FlowCanvas` | `handActive` → `panOnDrag`, `selectionOnDrag`, `nodesDraggable`, `tool-hand` class | chapter 05 |
| `Cheatsheet.tsx` ← `BrollCanvasApp.tsx:92` | mounted once, outside the shell | chapter 01/06 |
| `useShortcuts()` ← `BrollCanvasApp.tsx:46` | called once | chapter 01 |
| `KEY_ACTIONS`, `comboFromEvent`, `useKeymap` ← `SettingsView.tsx` | the rebind UI | chapter 13 |
| `matchesKey` ← `LibraryView.tsx` (editor), `Fullscreen.tsx` | video transport keys | chapters 11, 06 |
| `FlowCanvas` → React Flow | `deleteKeyCode={null}` so Delete reaches the keymap | chapter 05 |
| tests → `src/**` | direct imports; `fake-indexeddb/auto`; `vi.stubGlobal("fetch")` | every chapter's core |
| `styles.css` ← `main.tsx:9` | imported after React Flow's base CSS | chapter 02 |
| `index.html` → Google Fonts | `<link>` over HTTPS | chapter 02/03 |

**Other keyboard listeners in the app (who else hears keys, and who wins).** All of these register on `window` with the **capture** flag (`true`) and call `e.stopImmediatePropagation()` for the keys they own, so they run *before* `useShortcuts` and hide the key from it:

| File | Keys it owns | Registration |
|---|---|---|
| [LibraryView.tsx:902-1011](../../src/library/LibraryView.tsx#L902) | Esc, Ctrl+C (copy image), transport via `matchesKey`, W/S speed, Ctrl+A/Ctrl+D trim nudges — while the editor is open | capture ([L968](../../src/library/LibraryView.tsx#L968)); a second capture listener at [L1324](../../src/library/LibraryView.tsx#L1324) |
| [Fullscreen.tsx:22-62](../../src/media/Fullscreen.tsx#L22) | Esc, Space (close image), transport via `matchesKey` | capture |
| *(RightPanel, NodeEditor, MediaPreview, PlayerModal)* | Space / Esc / ←→ listeners in four unmounted files | **removed in Phase 0**, see §8 |
| [SettingsView.tsx:124-132](../../src/docs/SettingsView.tsx#L124) | any key inside a `.key-input` (the recorder) | element `onKeyDown` (never reaches `useShortcuts` because the target is an `INPUT`) |

---

## 7. System design view

**Pattern 1 — shortcuts as data, one source of truth.** `SHORTCUTS` is an array of plain objects with a `match` function and an `action` function. Three consumers read it: the dispatcher (behavior), the cheatsheet (documentation), the test (verification). The code comment states the goal — "add an entry here and it ships with its own help text" ([keymap.ts:2-4](../../src/shortcuts/keymap.ts#L2)). **Trade-off:** matchers are code, not strings, so a generic "rebind any key" UI cannot rewrite them — which is exactly why a second, string-based layer (`KEY_ACTIONS` + `matchesKey`) had to be added for the keys users wanted to change. Two layers means two mental models; the price of starting simple.

**Pattern 2 — the table is separable from the listener.** `keymap.ts` (the data) and `useShortcuts.ts` (the one `window` listener) are deliberately two files: a future host shell could register the same entries in its own shortcut registry and simply not mount the listener, and the cheatsheet would read the same table either way. (This used to be written down as a contract for one specific host app; that wording was removed in Phase 0, but the separation is still the design.)

**Pattern 3 — one listener, explicit precedence.** A single `window` listener with a fixed if-chain is easy to reason about: you can read the order in §5.2 and know exactly which rule wins. Panels that need to "own" keys temporarily use capture-phase listeners plus `stopImmediatePropagation` rather than editing the global chain — a small **chain-of-responsibility**. **What it protects:** typing (inputs are never hijacked), the canvas-only rule (library/docs keys never delete canvas nodes — the comment at [useShortcuts.ts:62-43](../../src/shortcuts/useShortcuts.ts#L62)), and undo correctness (`deleteKeyCode={null}` routes Delete through the store's own snapshotting). **What would break if you did it differently:** registering one listener per component would make precedence depend on mount order and make "ignore when typing" something every component has to remember.

**Pattern 4 — pure cores make cheap tests.** The suite is almost entirely functions of the form `data in → data out` (`docsCore`, `libraryCore`, `promptsCore`, `autoLayout`, `batchOps`, the matchers). Where a store is involved, the tests go through its public API (`loadDoc`, `mutate`, `addGenNode`) and reset in `beforeEach`. Where the outside world is involved (IndexedDB, HTTP), a seam exists (the `StorageAdapter` interface, the engine transport) and the test plugs a fake into the seam (`fake-indexeddb`, a URL-routed `fetch`). This is **dependency inversion** paying off: the code under test never knows it is being tested. Evidence: [storage.test.ts:1-5](../../tests/storage.test.ts#L1) "proves the adapter contract without a browser"; [flowEngine.test.ts:1-6](../../tests/flowEngine.test.ts#L1) lists the seams it drives; [history.test.ts:1-4](../../tests/history.test.ts#L1) explains the factory.

**Pattern 5 — tokens + append-only layering in CSS.** Colors and fonts are declared once as custom properties; the rest of the file is organized by subsystem and grew by appending blocks that override earlier ones. **Trade-off:** very fast to add a feature (append a block), easy to find a subsystem's styles (search the prefix), but the file has drift: duplicated definitions, a few hard-coded hex values in the image-gen block that ignore the tokens, and a few orphan blocks left over from components deleted in Phase 0. **What it protects:** performance rules are encoded in CSS comments and selectors — e.g. `.asset-card video.poster` sizing ([styles.css:152-154](../../src/styles.css#L152)), the LOD rectangle, `content-visibility: auto` on library cards ([L723](../../src/styles.css#L723)), GPU-only `transform` for the shimmer.

**Discoverability — one file each.** Want to know every shortcut? Open `keymap.ts`. Every test? `ls tests/`. Every style? `styles.css`, search the prefix. Every animation? grep `gsap`. Every icon? grep `lucide-react`. That "one obvious place" property is the quiet design rule of this whole area, and the README says so ([README.md:55](../../README.md#L55): "Every shortcut in one file, rendered as the `?` cheatsheet").

**How you would extend it.**
- *New fixed shortcut:* add one object to `SHORTCUTS` (choose a `group` from the five); if it needs keyup or repeat handling, special-case it in `useShortcuts` like Space. Run `npx vitest run tests/keymap.test.ts`.
- *New rebindable action:* add `{ id, label, def }` to `KEY_ACTIONS`; call `matchesKey(e, id)` where the key should work; Settings picks it up automatically.
- *New test:* create `tests/<name>.test.ts`; import from `../src/...`; add `import "fake-indexeddb/auto"` if the code persists; reset stores in `beforeEach`.
- *New subsystem styles:* append a block with a comment header and a new prefix; use tokens, not hex; pick a `z-index` from the table in 5.6(j).
- *New animation:* guard with `prefers-reduced-motion`; prefer `fromTo` with `clearProps` for entrances; for store-driven motion copy the `proxy.t` + `snapshot: false` idiom from `animateToCurrentPositions`.

---

## 8. Things that trip people up

1. **`npm run build` failed type-checking before Phase 0.** `npx tsc --noEmit` gave 7 errors, all in three files nobody imported: `NodeEditor.tsx` (`nodeEditor`, `setNodeEditor` missing on `AppState`), `SourceEditor.tsx` (`sourceEditorOpen`, `setSourceEditorOpen` missing on `DocsState`), `PlayerModal.tsx` (`playerNodeId`, `openPlayer` missing on `AppState`). `vite dev` does not type-check, so the app ran fine, but `"build": "tsc --noEmit && vite build"` ([package.json:8](../../package.json#L8)) stopped at `tsc`. Phase 0 deleted the three files; `tsc` is green, and `npm run check` ([package.json:11](../../package.json#L11)) plus the pre-commit hook keep it that way.
2. **Dead code around shortcuts/styles — mostly gone since Phase 0:** `GenNode.tsx`, `PlayerModal.tsx` and `src/gen/imageGenFeature.ts` (plus its test) were deleted, and ~70 orphan CSS rules with them. What is left: the `--dot` token is still unused, one `.gen-node` selector survives inside a shared rule ([styles.css:142](../../src/styles.css#L142)), and a few orphan families the prune kept because they share names with live classes (`.se-*`, `.gcard-*`, `.ne-note`, `.mp-overlay`, `.plus-wrap`/`.plus-menu`, `.fd-hole`).
3. **The cheatsheet is not the whole truth.** `Ctrl+C`, `Ctrl+V`, `D`, `F2`, and the ten video-transport keys do not appear in `?` (they are not in `SHORTCUTS`). The file header's "Every keyboard shortcut in the app lives in THIS list" is stale.
4. **`?` and every fixed shortcut only work on the canvas tab** ([useShortcuts.ts:64](../../src/shortcuts/useShortcuts.ts#L64)). On Library/Docs/Prompts/Settings only the Esc cascade runs.
5. **Capture-phase listeners win silently.** If a key "does nothing" on the canvas, check whether the Library editor is open (F, A, D, W, S, arrows taken) or Fullscreen is up. (The right panel's Space listener that used to be on this list went with `RightPanel.tsx` in Phase 0.)
6. **Space blurs the focused element** ([useShortcuts.ts:98-79](../../src/shortcuts/useShortcuts.ts#L98)). If you were on a focused button, holding Space to pan will drop that focus — intended, but surprising.
7. **`Ctrl+W` is unbound on purpose** ([keymap.ts:12-7](../../src/shortcuts/keymap.ts#L12)); in the Tauri/WebView2 window I could not confirm from the code whether WebView2 would close anything on Ctrl+W (there is no Tauri accelerator or menu defined in `src-tauri/`), but the app deliberately does not rely on it. `Ctrl+Tab`/`Ctrl+Shift+Tab` are bound by the app; whether the WebView ever swallows them before the page sees them I also could not confirm from the code.
8. **`metaKey` = Ctrl.** On Windows, Win+key mostly never reaches the page; on macOS this is what makes Cmd shortcuts work.
9. **Backspace deletes nodes.** The `Delete` row matches `Backspace` too. Because typing in inputs is excluded, this is safe — but if you add a custom text surface that is *not* an input/textarea/contentEditable, Backspace will delete the selection instead of a character.
10. **Rebinding can create collisions.** `matchesKey` for `canvas.delete` is checked before `dispatchShortcut`, so binding it to `Ctrl+D` hides "duplicate". Nothing warns.
11. **`useShortcuts` cannot be imported in tests** — its import of `mouseTracker.ts` touches `window` at load time. Test the matchers in `keymap.ts` instead; that is what `keymap.test.ts` does.
12. **`globals: true` but explicit imports.** Every test imports `describe/it/expect` from `"vitest"` anyway; both work. If you write a test without the import, `tsconfig`'s `"vitest/globals"` makes TypeScript accept it.
13. **Tests share the singleton `canvasStore`** (except `history.test.ts`). vitest isolates *files* from each other, but tests inside one file see the same store, so every such file resets in `beforeEach`. Forgetting that gives order-dependent failures.
14. **`imageGenFeature.test.ts` and `genFeature.test.ts` used to overlap.** Phase 0 deleted the older module and its test, so picking/pile behaviour now has one spec, `genFeature.test.ts`.
15. **Fonts need internet.** Inter/Poppins come from Google Fonts ([index.html:6-11](../../index.html#L6)). Offline the app falls back to Segoe UI; nothing breaks, but screenshots will differ. For a fully offline desktop app you would bundle the font files.
16. **Read CSS bottom-up.** Many classes are re-declared lower in `styles.css` (often with `!important`). The last rule wins; `.like-btn` defined at line 848 is *not* what you see — line 1722 is.
17. **React Flow's base CSS must stay first** in `main.tsx`. Swap the two imports and half the overrides in "React Flow overrides" stop applying.
18. **The image-gen block uses hard-coded colors** (`#ff8a3c`, `#121a15`, `#1b2620`…) instead of tokens, so retheming via `:root` leaves those handles/menus unchanged.
19. **Stale comments noticed:** `useShortcuts.ts:5` mentions a ←/→ listener in the right panel's preview tab (the panel was removed in Phase 0); `keymap.ts:2` "every shortcut" (see 3); `platform.ts:1-3` "THE ONLY file that talks to Tauri" (several files import `@tauri-apps` directly — see chapter 03). (The README's old "15 tests" line and the stale `CODE_TOUR.md` were both removed in Phase 0.)

---

## 9. Check yourself

1. **Q:** You press `V` while the cursor is in a generator's prompt box. What happens, and which line decides it?  
   **A:** The letter `v` is typed; nothing else. `isEditableTarget(e)` at [useShortcuts.ts:29](../../src/shortcuts/useShortcuts.ts#L29) returns true for a `TEXTAREA` and the listener returns early.

2. **Q:** Why does the `Space (hold)` row in `SHORTCUTS` have `match: () => false`?  
   **A:** Space needs keydown *and* keyup (and `e.repeat`) handling, which a one-shot matcher cannot express; `useShortcuts` handles it. The row exists only so the cheatsheet lists it.

3. **Q:** Name the three consumers of the `SHORTCUTS` array.  
   **A:** `dispatchShortcut` (runs actions), `Cheatsheet.tsx` (renders help), `tests/keymap.test.ts` (checks matchers and groups).

4. **Q:** Where are user-rebound keys stored, and which function reads them at event time?  
   **A:** `localStorage["bcv:keys"]` through the `useKeymap` zustand store; `matchesKey(e, actionId)` → `keyOf(actionId)` reads the override or default.

5. **Q:** Why is React Flow's built-in Delete key disabled?  
   **A:** `deleteKeyCode={null}` ([FlowCanvas.tsx:470](../../src/canvas/FlowCanvas.tsx#L470)) so Delete goes through the keymap → `canvasStore.deleteSelected()`, which takes one clean undo snapshot.

6. **Q:** A test needs `IdbStorage`. What one line makes that possible in Node?  
   **A:** `import "fake-indexeddb/auto";` at the top of the test file.

7. **Q:** How does `flowEngine.test.ts` talk to FlowPilot without a server?  
   **A:** `vi.stubGlobal("fetch", vi.fn(...))` with a function that routes by URL (`/api/generate-and-return` → submit JSON, `/api/generation-job` → the next poll response, anything else → media bytes).

8. **Q:** Is the dotted canvas background drawn by `styles.css`?  
   **A:** No. It is React Flow's `<Background variant="dots" gap={22} size={1.2} color="#26262e" />` in `FlowCanvas.tsx`; CSS only sets the pane color to `var(--bg)`. The `--dot` token is unused.

9. **Q:** What does `{ snapshot: false }` mean in the Rearrange tween's `mutate` calls, and why is it there?  
   **A:** "Write to the store without adding an undo step." The tween writes a position every animation frame; without it, one rearrange would create dozens of undo entries.

10. **Q:** Why did `npx vitest run` pass while `npm run build` failed before Phase 0 — and what is the gate now?  
    **A:** Vitest transpiles without type-checking and never imported the three dead files; `build` runs `tsc --noEmit` first, which type-checked all of `src/` including `NodeEditor.tsx`, `SourceEditor.tsx`, `PlayerModal.tsx`, whose store fields no longer existed. Phase 0 deleted them and added `npm run check` (`tsc --noEmit && vitest run`), run by a pre-commit hook, so the two can no longer disagree unnoticed.
