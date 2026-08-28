# Chapter 12 — The Documents tab: scripts → hooks/paragraphs/lines → b-roll marks → frames → canvases (and the optional AI structuring)

> **Files covered:** [src/docs/types.ts](../../src/docs/types.ts) · [src/docs/docsCore.ts](../../src/docs/docsCore.ts) · [src/docs/docsStore.ts](../../src/docs/docsStore.ts) · [src/docs/DocsView.tsx](../../src/docs/DocsView.tsx) · [src/docs/TextEditor.tsx](../../src/docs/TextEditor.tsx) · [src/docs/SourceEditor.tsx](../../src/docs/SourceEditor.tsx) · [src/docs/FrameGallery.tsx](../../src/docs/FrameGallery.tsx) · [src/docs/MediaPreview.tsx](../../src/docs/MediaPreview.tsx) · [src/docs/SettingsView.tsx](../../src/docs/SettingsView.tsx) (the extras lists) · [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts) · [src/canvas/LinesNav.tsx](../../src/canvas/LinesNav.tsx) · [src/canvas/GalleryDock.tsx](../../src/canvas/GalleryDock.tsx) (checked — it does NOT serve the Documents tab) · [src-tauri/src/main.rs](../../src-tauri/src/main.rs) (`env_var`) · [a.json](../../a.json) · [tests/docs.test.ts](../../tests/docs.test.ts) · the Documents sections of [README.md](../../README.md) (intent only — several claims there are stale, see §8)
> **Read this after:** chapters 01, 04, 05, 09, 11   **Time to read:** ~60 min

---

## 1. What this part is for (plain words)

A "UGC video" (a short ad where one person talks to the camera) starts as a **script**: a Word file with a few alternative openings ("HOOK 1", "HOOK 2") and a main body ("BODY"). The Documents tab reads that file and turns it into a **tree**: the document has **groups** (each group is a hook or a paragraph), a group has **lines** (one spoken sentence each), and a line can carry **b-roll marks** (a few highlighted words that should be covered by a cut-away clip), **extra words** (bridging words like "So," or "okay?" said before/after the line), a **duration** and a **model** choice, and (in the data, though the UI for it is currently switched off) **start/end frames**.

Why bother with a tree? Because every line of the tree becomes one **video generation job** on the canvas (chapter 09) with a prompt built from a **master prompt** + "She says:" + the spoken text, and every b-roll mark becomes either an image-generator box or the real clip you picked from the Library (chapter 11). The same tree also exports as one JSON file that another program can read. So this tab is the **script hub** that feeds the generation pipeline.

---

## 2. Words you need to know first

- **Store** — one JavaScript object that holds related data plus the functions that change it. The app uses **zustand** (a tiny library) for stores. A React component "subscribes" to one field and re-renders only when that field changes. The Documents store is `useDocs` in `docsStore.ts`.
- **Action** — a function inside a store that changes its data (e.g. `markBroll`).
- **Selector** — the little function you pass to `useDocs((s) => s.selectedId)` that picks one field out of the store.
- **Component** — a React function that returns a piece of screen. **Prop** — an input given to a component, like a function argument.
- **Hook (React)** — a function whose name starts with `use` (`useState`, `useEffect`, `useRef`). Not to be confused with a script **HOOK** (an opening line). In this chapter "hook" without "React" means the script kind.
- **`useRef`** — a React box that keeps a value between renders without causing a re-render when it changes.
- **`useEffect`** — "run this code after the screen has been drawn"; with a cleanup function that runs when the component goes away (unmount).
- **Pure function** — a function that only looks at its inputs and returns a result; it touches no store, no screen, no disk. `docsCore.ts` is all pure functions, which is why it can be unit-tested.
- **Unit test** — a small program that calls a function with known input and checks the output. Run with `vitest` (the test runner this project uses).
- **IndexedDB** — the browser's built-in database (key → JSON value), persisted on disk by the webview. The app uses the small library **idb** to talk to it with `await`. Documents live in their own database named `broll-docs`.
- **Object store** — a "table" inside an IndexedDB database. `broll-docs` has two: `docs` and `settings`.
- **Persist / write-through** — save to disk immediately after every change (no waiting, no batching). That is how the docs store saves.
- **`.docx`** — a Word file. It is really a **ZIP** archive of XML files; the text is inside `word/document.xml`.
- **fflate** — a tiny ZIP library; `unzipSync` opens the archive in memory.
- **XML run** — in Word XML, a `<w:p>` is a paragraph, `<w:r>` is a run (a span of text with one style), `<w:t>` is the actual text, `<w:tab/>` and `<w:br/>` are a tab and a line break, `<w:b/>` means bold, `<w:pStyle w:val="Heading1"/>` means a Heading style.
- **Regex** — a pattern for matching text, like `/^\s*hook\s*(\d+)?/i`. `i` means ignore case.
- **Char offset** — the position of a character counted from the start of a string (0-based). B-roll marks are stored as `start`/`end` offsets into the line text.
- **contentEditable** — an HTML attribute that makes a normal `<div>` typeable like a text box. `"plaintext-only"` is a Chromium/WebView2 value that forbids pasted formatting.
- **Caret** — the blinking text cursor. **Selection / Range** — the highlighted span in the page (`window.getSelection()`).
- **TreeWalker** — a browser helper that visits every text node inside an element in order; used here to convert between a DOM position and a char offset.
- **Debounce** — wait until the user has stopped doing something for N ms, then act once. Line edits are committed 350 ms after the last keystroke.
- **Uncontrolled input** — React seeds the text once and then stops re-rendering it; the DOM owns the text. The Text editor rows work this way so the caret never jumps.
- **Remount** — React throws away an element and builds it fresh. Changing a component's `key` forces a remount. `LineBlock` uses a `nonce` counter in its key for this.
- **Index string** — the label of a line: `H2-L3` = third line of the second hook; `P1-L2` = second line of the first paragraph.
- **B-roll mark** — a highlighted sub-string of a line; stored in `DocLine.brolls` as a `BrollMark`.
- **Extras** — the left/right extra words of a line (`leftExtras`, `rightExtras`); they are spoken but are NOT part of `line.text`.
- **Master prompt** — a reusable text that describes the character/style; it is put in front of every line prompt.
- **Spoken text** — left extras + line + right extras, joined with spaces (`lineSpokenText`).
- **Line prompt** — `"<master prompt> She says: \"<spoken text>\""` (`linePrompt`).
- **Stamp** — a small id written into a canvas node's `data` (`lineId` or `markId`) so the app can later find "the node that belongs to this line".
- **Reconcile** — compare what exists with what should exist; add the missing, update the changed, remove the gone. `canvasBuilder.ts` reconciles canvas nodes against the document.
- **Canvas / node / React Flow** — chapter 05. A **videoGen** node is a video generator box; **imageGen** an image generator; **asset** a media card.
- **`pendingFocus`** — a note in the app store ("when you land on a canvas, find the node stamped X and glide to it") used when navigating from the LinesNav to another canvas.
- **Tauri command / `invoke`** — a small Rust function the web page can call (chapter 03). The only custom one in this app is `env_var`.
- **Environment variable** — a named value set in the operating system (e.g. `OPENROUTER_API_KEY`). The page cannot read it directly; Rust can.
- **OpenRouter** — a web service that forwards chat requests to many AI models; the app asks `openai/gpt-4o-mini` to split a script.
- **Toast** — the small temporary message at the bottom (`useApp.getState().toast(...)`).
- **Terminal** — the in-app log drawer (chapter 09); `log(tag, text)` adds an "info" line.
- **Poster key / blob** — a poster is a thumbnail image; a **blob** is raw bytes; a **poster key** is the id of a poster stored in the app's storage; `usePosterUrl(key)` turns it into an `<img src>` (chapter 08).
- **Dead code** — code that exists but nothing calls or mounts. I grepped for every export; the dead ones are named in §5 and §8.

---

## 3. The big picture

### 3.1 The data tree

```text
DocEntry  (one per project; name, wordMin/wordMax, masterPrompts[], source[], usedSource[])
 └── groups[]: DocGroup { kind: "hook" | "paragraph" }
      └── lines[]: DocLine { text, durationSec, model, leftExtras[], rightExtras[], startFrame?, endFrame? }
           └── brolls[]: BrollMark { start, end, text, clip?, startFrame?, endFrame? }
                └── clip?: ClipRef { itemId, name, posterKey }     (a Library item)

index strings:   H1-L1  H1-L2  H2-L1  P1-L1  P1-L2 ...   (hooks count among hooks, paragraphs among paragraphs)
```

### 3.2 The modules

```text
   .docx / .txt file                       OPENROUTER_API_KEY (OS env)
        │                                          │  Rust: env_var (main.rs)
        ▼  fflate unzip → word/document.xml        ▼  invoke("env_var")
 ┌──────────────────────────────────────────────────────────────────────┐
 │  docsStore.ts  (zustand store `useDocs`)                             │
 │   docs, selectedId, focusedGroupId, activeBroll, midTab, extras …    │
 │   actions: uploadDocument, aiStructure, markBroll, splitLine …       │
 │   persist → IndexedDB "broll-docs" (stores: docs, settings)          │
 └───────────┬───────────────────────────────────┬──────────────────────┘
             │ calls pure functions              │ read by
             ▼                                   ▼
 ┌─────────────────────────┐        ┌──────────────────────────────────┐
 │ docsCore.ts (pure)      │        │ DocsView.tsx  (the tab)          │
 │ docx → paragraphs       │        │  DocNav: Master prompts,         │
 │ matchHeader/autoStructure│       │   Structure | B-Rolls, Upload    │
 │ buildIndexes, word count│        │  Editor: name, WordSlider,       │
 │ addMark/refindMarks     │        │   Build canvases, Export JSON,   │
 │ mergeLines/splitLineAt  │        │   [Text editor | Structure]      │
 │ lineJson/documentJson   │        │  right: LibraryView embed (docs) │
 │ linePrompt/lineSpokenText│       │  TextEditor.tsx (¶ blocks)       │
 └─────────────────────────┘        └──────────────────────────────────┘
             ▲                                   │ "Build canvases"
             │ linePrompt, lineSpokenText        ▼
 ┌──────────────────────────────────────────────────────────────────────┐
 │ canvasBuilder.ts → storage.saveCanvas / canvasStore.mutate           │
 │   "{doc} · UGC"     videoGen nodes stamped lineId                    │
 │   "{doc} · B-Rolls" imageGen / asset nodes stamped markId            │
 └──────────────────────────────────────────────────────────────────────┘
             ▲
             │ reads useDocs + canvas nodes; jumps via pendingFocus
 ┌─────────────────────────┐
 │ canvas/LinesNav.tsx     │  (the Lines/B-Rolls/Other rail on the CANVAS tab)
 └─────────────────────────┘
```

Walk through it: a file comes in at the top. The **store** (`docsStore.ts`) reads the bytes, asks the **pure brain** (`docsCore.ts`) to turn XML into paragraphs and paragraphs into groups, keeps the result in memory, and writes it to IndexedDB. The **view** (`DocsView.tsx` + `TextEditor.tsx`) shows the tree and turns clicks and keystrokes into store actions. When you press **Build canvases**, `canvasBuilder.ts` reads the tree and writes generator nodes into two canvases. On the canvas tab, `LinesNav.tsx` reads the same tree to list lines and jump to their nodes.

**Analogy:** think of a film production office. The **script supervisor** (`docsCore.ts`) knows the rules — how to read the writer's Word file, how to number scenes, how to keep the highlighter marks in place when someone rewrites a sentence — but never touches the filing cabinet. The **production coordinator** (`docsStore.ts`) is the only person who opens the cabinet (IndexedDB), keeps the one current copy, and shouts updates to the room. The **whiteboard** (`DocsView.tsx`) is what everyone looks at; when you write on it, the coordinator updates the file. The **scheduler** (`canvasBuilder.ts`) takes the final script and pins one shooting card per line onto the shooting board (the canvases). The **runner** (`LinesNav.tsx`) walks you from the script line to its card on the board.

This is the classic **store / pure core / view** split (chapter 04 calls it store–controller–view). The pure core is what makes the 21 unit tests possible.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of an upload (`.docx`)

1. You click **Upload document** in the left nav ([DocsView.tsx:287](../../src/docs/DocsView.tsx#L287)) or in the empty state ([DocsView.tsx:925](../../src/docs/DocsView.tsx#L925)). Both call `useDocs.getState().uploadDocument()`.
2. `uploadDocument` ([docsStore.ts:226](../../src/docs/docsStore.ts#L226)) creates a detached `<input type="file" accept=".docx,.txt">` (never added to the page) and clicks it ([docsStore.ts:228-232](../../src/docs/docsStore.ts#L228)). This is the plain browser file picker, NOT the Tauri dialog plugin — a browser `File` gives the bytes directly with `arrayBuffer()` (the raw bytes of the file), which works the same in Tauri and in browser demo mode.
3. If the name ends in `.docx`: `unzipSync(new Uint8Array(await file.arrayBuffer()))` ([docsStore.ts:238](../../src/docs/docsStore.ts#L238)) opens the ZIP in memory; the entry `word/document.xml` is decoded with `strFromU8` and handed to `docxXmlToParas` ([docsCore.ts:21](../../src/docs/docsCore.ts#L21)). If it is `.txt`: `textToLines` ([docsCore.ts:52](../../src/docs/docsCore.ts#L52)) splits on newlines; every line is marked `strong: false`. Any error → toast "Couldn't read that file" ([docsStore.ts:247](../../src/docs/docsStore.ts#L247)) and stop.
4. `autoStructure(paras)` ([docsCore.ts:278](../../src/docs/docsCore.ts#L278)) looks for HOOK/BODY headers and returns groups + the indexes of source paragraphs it consumed. Each group's line texts become `DocLine`s via `newLine` ([docsStore.ts:53](../../src/docs/docsStore.ts#L53)) — default 8 s, model `veo-3.1`, no marks, no extras.
5. A `DocEntry` is built ([docsStore.ts:262](../../src/docs/docsStore.ts#L262)): `name` = file name without extension, `projectId` = the active project, `source` = every paragraph text, `usedSource` = the consumed indexes, `wordMin 14`, `wordMax 22`. One document per project: if a document already exists for this project, its `id` and `masterPrompts` are kept ([docsStore.ts:261](../../src/docs/docsStore.ts#L261), [:266](../../src/docs/docsStore.ts#L266)).
6. `set(...)` puts the doc in `docs`, selects it, focuses the first group, shows the document view and the **Text editor** tab ([docsStore.ts:276](../../src/docs/docsStore.ts#L276)). `persist(id)` writes it to IndexedDB ([docsStore.ts:161](../../src/docs/docsStore.ts#L161)).
7. A toast says either "Auto-structured: N hooks · M paragraphs" or "Imported N lines — no HOOK/BODY headers found, structure it manually or with AI" ([docsStore.ts:286-289](../../src/docs/docsStore.ts#L286)); the Terminal gets a `docs` line ([docsStore.ts:291](../../src/docs/docsStore.ts#L291)).
8. React re-renders `DocsView`: `DocNav` lists the groups, `Editor` shows the `TextEditor` seeded from `doc.source`.

The same upload, drawn as a pipeline (every id comes from `newId(prefix)` = `prefix_<time36>_<random>`, [ids.ts:2](../../src/utils/ids.ts#L2)):

```text
 file (.docx | .txt)                                   uploadDocument      docsStore.ts:226
   │ .docx: unzipSync → "word/document.xml" → strFromU8 → docxXmlToParas   docsCore.ts:21
   │ .txt:  file.text() → textToLines → { text, strong: false }            docsCore.ts:52
   ▼
 DocxPara[]  { text, strong }          one per non-empty paragraph
   │ autoStructure: matchHeader(text, strong) on each paragraph          docsCore.ts:278 / 232
   │   header?  → open a new group (its "rest" becomes line 1)
   │   HOOKS?   → every following paragraph is its own hook
   │   else     → join the current group   (before any header → ignored)
   ▼
 AutoStructure { groups: AutoGroup[] {kind, lines: string[]}, used: number[] }
   │ newLine(text) for every string  → DocLine { id "line_…", 8 s, "veo-3.1", no marks/extras }
   │ newId("grp") per group
   ▼
 DocEntry { id "doc_…", groups: DocGroup[], source, usedSource, wordMin 14, wordMax 22 }
   │ set(...)  → React re-renders          │ persist(id) → IndexedDB broll-docs / docs
   ▼                                       ▼
```

Nothing here is undoable (the docs store keeps no history). The save is synchronous from the user's point of view (a fire-and-forget `put` — the write is started and nobody waits for it to finish).

### 4.2 Life of "Structure with AI (OpenRouter)"

Only reachable when the **Structure** tab is showing AND the document has zero groups ([DocsView.tsx:848-853](../../src/docs/DocsView.tsx#L848)).

1. `aiStructure(docId)` ([docsStore.ts:299](../../src/docs/docsStore.ts#L299)) bails if there is no source.
2. If running inside Tauri (`isTauri`, [platform.ts:18](../../src/platform/platform.ts#L18)) it calls `invoke("env_var", { name: "OPENROUTER_API_KEY" })` ([docsStore.ts:306](../../src/docs/docsStore.ts#L306)). The Rust side ([main.rs:9](../../src-tauri/src/main.rs#L9)) is three lines: `std::env::var(name).ok()` — returns the value or `None`. In browser mode the key stays `null`.
3. No key → toast "OPENROUTER_API_KEY not found in your environment" ([docsStore.ts:312](../../src/docs/docsStore.ts#L312)) and stop.
4. Toast "Asking the model to structure the script…". The source paragraphs are numbered `0: text`, `1: text`… ([docsStore.ts:317](../../src/docs/docsStore.ts#L317)).
5. `fetch("https://openrouter.ai/api/v1/chat/completions")` ([docsStore.ts:318](../../src/docs/docsStore.ts#L318)) with `Authorization: Bearer <key>`, model `openai/gpt-4o-mini`, `temperature: 0`, and two messages: a **system** prompt ([docsStore.ts:326](../../src/docs/docsStore.ts#L326)) that says, word for word: *"You segment video ad scripts. Given numbered source lines, group them into hooks (alternate openers) and paragraphs (the main script body). Respond with STRICT JSON only: {"groups":[{"kind":"hook"|"paragraph","lineIndexes":[numbers]}]}. Header-only lines like 'HOOK 1' or 'BODY' must not appear in any group."* — and a **user** message with the numbered lines. The fetch goes straight from the webview to the internet; Tauri's CSP (Content Security Policy — the rule list a web page can carry that blocks requests to outside hosts) is `null` ([tauri.conf.json:22](../../src-tauri/tauri.conf.json#L22)), so nothing blocks it.
6. The reply's `choices[0].message.content` is stripped of ```` ```json ```` fences and `JSON.parse`d ([docsStore.ts:336](../../src/docs/docsStore.ts#L336)). For each group: kind becomes `"hook"` only if it says exactly `"hook"`, else `"paragraph"`; each integer index that exists in `doc.source` becomes a line (`splitIntoLines` then `newLine`). Empty groups are skipped; zero groups → throw.
7. `patchDoc` replaces `groups` and `usedSource` ([docsStore.ts:353](../../src/docs/docsStore.ts#L353)); toast "AI structured: N blocks"; Terminal tag `ai`. Any failure → toast "AI structuring failed — check the console" ([docsStore.ts:358](../../src/docs/docsStore.ts#L358)).

This is **async** (three awaits: the `invoke`, the `fetch`, and `res.json()`); nothing is queued; the result is persisted by `patchDoc`.

### 4.3 Life of typing inside a line (Structure tab)

Each line's text is a `contentEditable="plaintext-only"` `<div class="doc-text-core">` ([DocsView.tsx:467-470](../../src/docs/DocsView.tsx#L467)).

1. You type. `onInput` → `commitSoon` ([DocsView.tsx:391](../../src/docs/DocsView.tsx#L391)) restarts a 350 ms timer.
2. When the timer fires, `commitNow` ([DocsView.tsx:385](../../src/docs/DocsView.tsx#L385)) reads `el.textContent`, replaces non-breaking spaces with normal spaces, and if it differs from `line.text` calls `updateLineText` ([docsStore.ts:517](../../src/docs/docsStore.ts#L517)).
3. `updateLineText` sets the new text AND re-anchors every mark with `refindMarks(text, l.brolls)` ([docsCore.ts:322](../../src/docs/docsCore.ts#L322)): each mark's words are searched again (sequentially, so repeated words keep their order); marks whose words vanished are dropped; frames/clips ride along on the surviving marks.
4. The store changes → `LineBlock` re-renders. The editable `<div>` is keyed by `${line.id}:${nonce}` so React does NOT rebuild it on every keystroke (the DOM keeps the caret). On **blur** (the element loses focus) the component calls `commitNow()` and bumps `nonce` ([DocsView.tsx:475-478](../../src/docs/DocsView.tsx#L475)) → the `<div>` remounts with clean segments (`lineSegments`, [docsCore.ts:145](../../src/docs/docsCore.ts#L145)) so the highlight spans line up with the re-found marks.

**Enter** ([DocsView.tsx:402](../../src/docs/DocsView.tsx#L402)): commit now, read the caret offset with `caretOffsetIn` ([DocsView.tsx:58](../../src/docs/DocsView.tsx#L58)), call `splitLine` ([docsStore.ts:563](../../src/docs/docsStore.ts#L563)) → `splitLineAt` ([docsCore.ts:357](../../src/docs/docsCore.ts#L357)) makes two lines (the tail gets a new id, no extras, no frames; marks partition; a mark cut by the caret is dropped). The store sets `caretTo = { lineId: tail.id, offset: 0 }`; the new tail's `LineBlock` sees `caretTo` in an effect ([DocsView.tsx:372-383](../../src/docs/DocsView.tsx#L372)), calls `consumeCaret`, and places the caret with `setCaretAt` ([DocsView.tsx:72](../../src/docs/DocsView.tsx#L72)). Terminal: `edit` "split P1-L2 into two lines".

**Backspace at offset 0** ([DocsView.tsx:410](../../src/docs/DocsView.tsx#L410)): `mergeLineUp` ([docsStore.ts:520](../../src/docs/docsStore.ts#L520)) → `mergeLines(prev, line)` ([docsCore.ts:337](../../src/docs/docsCore.ts#L337)) appends this line to the previous one, shifting the absorbed marks by `head.length + 1`; caret goes to the junction of the previous line. **Delete at the end** ([DocsView.tsx:417](../../src/docs/DocsView.tsx#L417)): `mergeLineDown` ([docsStore.ts:541](../../src/docs/docsStore.ts#L541)) does the mirror. **Escape** blurs.

None of this is undoable. Every step persists.

### 4.4 Life of "Mark as B-Roll"

1. You drag-select words inside a line and release the mouse. `onMouseUp` ([DocsView.tsx:427](../../src/docs/DocsView.tsx#L427)) checks the selection is inside this line's `<div>`, commits pending text first ("commit first so offsets match the store"), walks the text nodes to turn the DOM range into `start`/`end` char offsets, and shows a floating **Mark as B-Roll** button (`markAsk`) above the selection ([DocsView.tsx:552-564](../../src/docs/DocsView.tsx#L552)).
2. Click it → `markBroll(doc.id, line.id, start, end)` ([docsStore.ts:445](../../src/docs/docsStore.ts#L445)) → `addMark` ([docsCore.ts:121](../../src/docs/docsCore.ts#L121)): clamps the range, trims spaces off the selection and snaps the offsets to the trimmed words, rejects empty or **overlapping** ranges (`s < m.end && e > m.start`, [docsCore.ts:135](../../src/docs/docsCore.ts#L135)), and inserts the mark sorted by `start`.
3. Rejected → toast "That selection overlaps an existing b-roll". Accepted → Terminal `broll` line: `marked "biofilm" on H1-L1 (1 on this line)` ([docsStore.ts:458](../../src/docs/docsStore.ts#L458)).
4. `LineBlock` remounts the text (`nonce++`) so the new `<span class="doc-mark">` (orange tint + accent underline, [styles.css:1159](../../src/styles.css#L1159)) appears; a `BrollRow` appears under the line ([DocsView.tsx:618](../../src/docs/DocsView.tsx#L618)); the nav's **B-Rolls** tab count goes up.
5. Click a highlight when NOT editing → `unmarkBroll` ([DocsView.tsx:484-495](../../src/docs/DocsView.tsx#L484)). While editing, clicks just move the caret.

### 4.5 Life of assigning a clip from the mini Library

1. Click a `BrollRow` ([DocsView.tsx:627](../../src/docs/DocsView.tsx#L627)) → `setActiveBroll({ lineId, markId })` ([docsStore.ts:515](../../src/docs/docsStore.ts#L515)). The row shows "← pick a clip in the Library panel".
2. The right side of the tab is the real Library view embedded: `<LibraryView embed={{ mode: "docs", onPick }}>` ([DocsView.tsx:904-910](../../src/docs/DocsView.tsx#L904)). In docs mode the Library pre-filters to videos ([LibraryView.tsx:1338-1343](../../src/library/LibraryView.tsx#L1338)) and the card's `onClick` calls `embed.onPick(item)` ([LibraryView.tsx:351-354](../../src/library/LibraryView.tsx#L351)).
3. `onPick` reads `activeBroll`; if set, calls `assignClip(active, { itemId, name, posterKey })` ([docsStore.ts:589](../../src/docs/docsStore.ts#L589)) → the mark gets `clip`; Terminal `broll`; toast "B-roll ← name" (and DocsView adds a second toast "Assigned …").
4. The `BrollRow` now shows a `ClipCard` ([DocsView.tsx:571](../../src/docs/DocsView.tsx#L571)): poster from `usePosterUrl(posterKey)` (falls back to `itemSrc`), hover plays the video, the × clears the clip (`assignClip(..., null)`).
5. The panel can be hidden/shown with the `ToolsRail host="docs"` button ([ToolsRail.tsx:84-93](../../src/canvas/ToolsRail.tsx#L84)) which toggles `useApp.libOpen.docs` (default `true`, [appStore.ts:137](../../src/state/appStore.ts#L137)).

### 4.6 Life of the Text editor (write or fix the script, then leave the tab)

1. `TextEditor` ([TextEditor.tsx:23](../../src/docs/TextEditor.tsx#L23)) seeds `blocksRef` from `doc.source` (+ saved `doc.blockAssigns`) once per `docId:updatedAt` ([TextEditor.tsx:32-40](../../src/docs/TextEditor.tsx#L32)). Each block is one `TeRow` with an **uncontrolled** `contentEditable` — the text is written into the DOM exactly once ([TextEditor.tsx:206](../../src/docs/TextEditor.tsx#L206)); typing updates `blocksRef` via `onCommit`, React never re-renders the text.
2. **Enter** splits the block at the caret ([TextEditor.tsx:112-120](../../src/docs/TextEditor.tsx#L112)); **Backspace at start** merges it into the previous block ([TextEditor.tsx:122-131](../../src/docs/TextEditor.tsx#L122)); both bump `version` so rows remount with new keys, then `focusRow` places the caret.
3. **Right-click** a row ([TextEditor.tsx:137-152](../../src/docs/TextEditor.tsx#L137)) opens the app context menu with "→ Hook n" for each hook the parser currently sees, "→ New hook", "→ New paragraph", and — only when the block is already routed — "Auto (continue previous)" to clear the routing ([TextEditor.tsx:150](../../src/docs/TextEditor.tsx#L150)). The choice is a `BlockAssign` kept next to the block; the gutter shows `→H2`, `→H+` or `→P` instead of `¶n` ([TextEditor.tsx:178-183](../../src/docs/TextEditor.tsx#L178)).
4. **Leaving**: `useEffect(() => apply, [apply])` ([TextEditor.tsx:63](../../src/docs/TextEditor.tsx#L63)) returns `apply` as the cleanup — so it runs when the component unmounts (you switch to the Structure tab, or to another top-level tab, or the doc changes). `apply` ([TextEditor.tsx:42-60](../../src/docs/TextEditor.tsx#L42)) skips if nothing is routed and the text equals `doc.source`; otherwise calls `applyBlocks(docId, texts, assigns)` ([docsStore.ts:643](../../src/docs/docsStore.ts#L643)).
5. `applyBlocks` runs `structureBlocks(paras, assigns)` ([docsCore.ts:473](../../src/docs/docsCore.ts#L473)) — the header rules plus the manual routing — and then does something important: lines whose **text is unchanged keep their old `DocLine` object** (same `id`, marks, extras, duration, model) via a text→old-lines map ([docsStore.ts:657-668](../../src/docs/docsStore.ts#L657)). The comment says why: "canvas stamps stay stable, so rebuilds don't churn". Then `source`, `usedSource`, `groups`, `blockAssigns` are replaced and the Terminal gets `docs` "applied text-editor blocks → N hooks + M paragraphs" ([docsStore.ts:675](../../src/docs/docsStore.ts#L675)). The toast "Restructured — N hooks · M paragraphs" is shown by `TextEditor.apply` itself after the store call returns ([TextEditor.tsx:54-57](../../src/docs/TextEditor.tsx#L54)).

### 4.7 Life of "Build canvases" and the jump back from the canvas

1. Click **Build canvases** ([DocsView.tsx:820-826](../../src/docs/DocsView.tsx#L820)); the button is `disabled` while the document has zero groups ([DocsView.tsx:818](../../src/docs/DocsView.tsx#L818)). The module is loaded lazily (`import("./canvasBuilder")`) and `buildDocCanvases(doc)` ([canvasBuilder.ts:269](../../src/docs/canvasBuilder.ts#L269)) runs.
2. `ugcSpecs(doc)` ([canvasBuilder.ts:43](../../src/docs/canvasBuilder.ts#L43)) makes one spec per line: `label` (`H1-L1`), `lineText` (spoken text), `prompt = linePrompt(masterPrompts[0], lineSpokenText(line))`, `durationSec`, `videoModel = docVideoModel(line.model)` (`veo-3.1 → "veo-3-1"`, `omni → "omni-flash"`, [canvasBuilder.ts:29](../../src/docs/canvasBuilder.ts#L29)).
3. `upsertCanvas(doc, "UGC", reconcile)` ([canvasBuilder.ts:229](../../src/docs/canvasBuilder.ts#L229)) looks for a canvas named `"{doc.name} · UGC"` in this project via `storage.listCanvases()`. If that canvas is the one open right now, it edits the live `canvasStore` with `mutate` and `saveNow()` ([canvasBuilder.ts:240-246](../../src/docs/canvasBuilder.ts#L240)); otherwise it loads (or creates, with viewport `{ x: 0, y: 0, zoom: 0.8 }`) the `CanvasDoc`, reconciles, `saveCanvas`, and appends the new id to the workspace index (the saved list of canvas ids in tab order — chapter 04) ([canvasBuilder.ts:248-265](../../src/docs/canvasBuilder.ts#L248)).
4. `reconcileUgc` ([canvasBuilder.ts:115](../../src/docs/canvasBuilder.ts#L115)): existing `videoGen` nodes are keyed by `data.lineId`; nodes whose line is gone are removed; nodes whose prompt/duration/model changed get patched in place (position untouched — "untouched lines stay byte-identical on the canvas", [canvasBuilder.ts:135](../../src/docs/canvasBuilder.ts#L135)); missing lines get a new node at `x: 90, y: 90 + i*360` (nudged by `freeSpot` if occupied), `width: 380`, with `data: { prompt, videoModel, mode: "frames", durationSec, batch: 1, lineId, label, lineText }` ([canvasBuilder.ts:142-149](../../src/docs/canvasBuilder.ts#L142)).
5. The same for `"{doc.name} · B-Rolls"` with `brollSpecs` ([canvasBuilder.ts:76](../../src/docs/canvasBuilder.ts#L76)), positions `x: 90, y: 90 + i*380`: a mark with an assigned Library clip becomes an `asset` node (176×313, `kind` from the item, `path` from `itemAbsPath`, `blobKey`, `posterKey`, `status: "ready"`, `durationSec`, `width`, `height`, `markId`); a bare mark becomes an `imageGen` node (`width: 380`) with `data: { prompt: mark.text, model: "nano-banana-2", aspect: "9:16", batch: 1, markId }` ([canvasBuilder.ts:190-222](../../src/docs/canvasBuilder.ts#L190)). A mark that flips clip↔gen is dropped and re-added ([canvasBuilder.ts:184-186](../../src/docs/canvasBuilder.ts#L184)).

The whole build, as a flow:

```text
 Build canvases (DocsView)
      │ import("./canvasBuilder")
      ▼
 buildDocCanvases(doc)                         canvasBuilder.ts:269
      │
      ├─► upsertCanvas(doc, "UGC", reconcileUgc ∘ ugcSpecs)
      │      ├─ storage.listCanvases() → find "{doc} · UGC" in this project
      │      ├─ is it the OPEN canvas?  yes → canvasStore.mutate (undo snapshot) + saveNow()
      │      │                          no  → loadCanvas / new CanvasDoc → reconcile → saveCanvas (+ setIndex if new)
      │      └─ returns { added, updated, removed }
      │
      ├─► upsertCanvas(doc, "B-Rolls", reconcileBroll ∘ brollSpecs(doc, library.items, library.roots))
      │
      ├─► refreshTabs()            → the tab strip learns about the new canvases
      └─► log("build", …)          → Terminal; DocsView toasts the summary

 reconcile (both canvases):  existing nodes ──keyed by stamp (lineId | markId)──► 
      gone from the doc?  → remove        changed?  → patch data in place (position kept)
      new in the doc?     → add at x:90, y:90 + i*step (freeSpot nudges 36px if occupied)
```

6. `await refreshTabs()` ([canvasBuilder.ts:274](../../src/docs/canvasBuilder.ts#L274)) — "without this the new canvases exist but stay invisible" in the tab strip. Terminal `build`: `"doc" → UGC: +3 ~0 −0 · B-Rolls: +2 ~0 −0`; DocsView toasts "Canvases built — …".
7. Later, when a generator runs (chapter 09), `resultName` ([genFeature.ts:150-154](../../src/gen/genFeature.ts#L150)) names the results `"P1-L1 - First, apples."` using the `label` and `lineText` stamps.
8. On the canvas tab, open the **Lines & B-Rolls navigator** (left rail button, [LeftRail.tsx:10](../../src/canvas/LeftRail.tsx#L10)) → `LinesNav`. Click a line → `jumpToStamp("lineId", line.id, ...)` ([LinesNav.tsx:33](../../src/canvas/LinesNav.tsx#L33)): if a node with that stamp is on the open canvas, `centerOn` selects it and `fitView`s to it; otherwise it finds the `"{doc} · UGC"` canvas meta, sets `useApp.pendingFocus = { key, value }` ([LinesNav.tsx:40](../../src/canvas/LinesNav.tsx#L40)) and `switchToCanvas(meta.id)`. `FlowCanvas` has an effect on `[pendingFocus, canvasId]` ([FlowCanvas.tsx:293-306](../../src/canvas/FlowCanvas.tsx#L293)): once the canvas with the stamped node is loaded it clears `pendingFocus`, selects the node and glides to it. No canvas built yet → toast "Build the canvases first".

Undo: when the target canvas is the live one, `mutate` is called without `{ snapshot: false }` so it **does** take an undo snapshot (chapter 04); when the target is another canvas the write goes straight to storage and is not undoable.

### 4.8 Life of Export JSON / Copy JSON / Copy string

- **Export JSON** ([DocsView.tsx:832](../../src/docs/DocsView.tsx#L832)) → `documentJson(doc)` ([docsCore.ts:197](../../src/docs/docsCore.ts#L197)) → `downloadJson(name, data)` ([libraryFs.ts:211](../../src/library/libraryFs.ts#L211)) makes a Blob + object URL + hidden `<a download>` click. Terminal `json`.
- **Copy this line's JSON** ([DocsView.tsx:523](../../src/docs/DocsView.tsx#L523)) → `lineJson(index, kind, line, doc.masterPrompts[0])` to the clipboard. **This is what produced [a.json](../../a.json)** — see §5.14.
- **Copy** ([DocsView.tsx:512](../../src/docs/DocsView.tsx#L512)) → `copyString` = `"H1-L1 - the line text"`.
- The Terminal's own "print doc JSON" button ([TerminalPanel.tsx:148-153](../../src/terminal/TerminalPanel.tsx#L148)) pushes `documentJson(doc)` into the log.

### 4.9 Small interactions

- **Extras**: the `+` buttons left/right of a line (`ExtraMenu`, [DocsView.tsx:298](../../src/docs/DocsView.tsx#L298)) list `useDocs.extras.left/right`; click a word → `addExtra` ([docsStore.ts:478](../../src/docs/docsStore.ts#L478)); click a green chip → `removeExtra`. The lists are edited in Settings (§5.9).
- **Duration chip** → `cycleDuration` ([docsStore.ts:464](../../src/docs/docsStore.ts#L464)) walks `MODEL_DURATIONS[model]` in order: Veo 8→6→4→8, Omni 10→8→6→4→10. **Model chip** → `toggleModel` ([docsStore.ts:471](../../src/docs/docsStore.ts#L471)) flips Veo 3.1 ⇄ Omni and clamps the duration to an allowed value.
- **Word slider** (`WordSlider`, [DocsView.tsx:698](../../src/docs/DocsView.tsx#L698)) → `updateDoc(doc.id, { wordMin | wordMax })`, min kept below max, range 1–40. Each line shows `Nw` colored by `wordLevel` — green in range, yellow under, red over ([styles.css:1326-1328](../../src/styles.css#L1326)).
- **Master prompts**: `+` in the nav → `addMasterPrompt` ([docsStore.ts:713](../../src/docs/docsStore.ts#L713)) → `docView = { kind: "masterPrompt", id }` → `MasterPromptEditor` ([DocsView.tsx:725](../../src/docs/DocsView.tsx#L725)) with name, She/He voice chips, a "Library" button that opens the Prompts picker targeted at this master prompt (`openPromptPicker({ mp: {docId, mpId}, kind: "video" })`, [DocsView.tsx:751](../../src/docs/DocsView.tsx#L751); the picker writes back via `patchMasterPrompt`, [PromptPicker.tsx:92-97](../../src/prompts/PromptPicker.tsx#L92)), and a live preview of `linePrompt(mp, "…the line itself…")`.

---

## 5. File by file

### 5.1 [src/docs/types.ts](../../src/docs/types.ts) — the data model

**Purpose:** every TypeScript shape the Documents tab stores. The header comment ([types.ts:1-8](../../src/docs/types.ts#L1)) is the one-paragraph spec of the tab.

| Export | Line | What it is |
| --- | --- | --- |
| `DocModel` | [10](../../src/docs/types.ts#L10) | `"veo-3.1" \| "omni"` — the per-line model choice (the docs tab's own names; `canvasBuilder.docVideoModel` maps them to the canvas ids). |
| `MODEL_DURATIONS` | [13](../../src/docs/types.ts#L13) | `{ "veo-3.1": [8,6,4], omni: [10,8,6,4] }` — allowed seconds per model, in cycling order. |
| `FrameRef` | [19](../../src/docs/types.ts#L19) | `{ nodeId, key?, name }` — a canvas image picked as a start/end frame; `key` is a poster/blob key so a thumbnail can render anywhere. |
| `ClipRef` | [27](../../src/docs/types.ts#L27) | `{ itemId, name, posterKey? }` — a Library item assigned to a b-roll mark. `itemId` is the content-based `br_…` id (chapter 11). |
| `BrollMark` | [34](../../src/docs/types.ts#L34) | `{ id, start, end, text, startFrame?, endFrame?, clip? }` — a highlighted sub-string; `start`/`end` are char offsets into `DocLine.text`; `text` is the slice itself (kept so marks can be re-found after edits). |
| `DocLine` | [45](../../src/docs/types.ts#L45) | `{ id, text, brolls, leftExtras, rightExtras, startFrame?, endFrame?, durationSec, model }` — "the core line — extras are NOT part of this text" ([types.ts:47](../../src/docs/types.ts#L47)). |
| `DocGroup` | [58](../../src/docs/types.ts#L58) | `{ id, kind: "hook" \| "paragraph", lines }`. |
| `MasterPrompt` | [65](../../src/docs/types.ts#L65) | `{ id, name, text, voice: "he" \| "she" }` — voice decides "He says:" / "She says:". |
| `DocEntry` | [73](../../src/docs/types.ts#L73) | the document: `id, name, projectId?, blockAssigns?, masterPrompts, source, usedSource, groups, wordMin, wordMax, createdAt, updatedAt`. `source` = raw paragraphs in order; `usedSource` = which of them were placed into blocks; `blockAssigns` = the Text editor's per-block routing, parallel to `source`. |
| `ExtrasSettings` | [94](../../src/docs/types.ts#L94) | `{ left: string[], right: string[] }` — the two menus. |
| `DEFAULT_EXTRAS` | [99](../../src/docs/types.ts#L99) | `left: ["And","So","Listen,","Now,","Because"]`, `right: ["okay?","right?","you see.","and then…"]`. |

**Gotchas:** `DocEntry.blockAssigns` imports its type from `docsCore` (`import("./docsCore").BlockAssign[]`, [types.ts:79](../../src/docs/types.ts#L79)) — a type-only circular reference, harmless. Frames exist on both lines and marks, but nothing in the current UI sets them (§5.7). The comment on `wordMin`/`wordMax` ([types.ts:86](../../src/docs/types.ts#L86)) says ">min → orange, >max → red" — stale: the live colors are green / yellow (under) / red (over), see `wordLevel` and §8 item 5.

### 5.2 [src/docs/docsCore.ts](../../src/docs/docsCore.ts) — the pure brain

**Purpose:** every rule of the tab as pure functions: docx reading, header recognition, indexing, word counts, marks, live-edit math, JSON output, prompts. No store, no DOM. This is the file the tests cover.

| Export | Line | What it does | Called by |
| --- | --- | --- | --- |
| `DocxPara` | [12](../../src/docs/docsCore.ts#L12) | `{ text, strong }` — one paragraph and whether it *looks like* a header (Heading style or any bold run). | everywhere |
| `docxXmlToParas` | [21](../../src/docs/docsCore.ts#L21) | XML → paragraphs. | `uploadDocument` |
| `docxXmlToLines` | [47](../../src/docs/docsCore.ts#L47) | same, texts only. | tests only |
| `textToLines` | [52](../../src/docs/docsCore.ts#L52) | `.txt` → non-empty trimmed lines. | `uploadDocument`, `reparseSource` |
| `LineIndex` / `buildIndexes` | [61](../../src/docs/docsCore.ts#L61) / [73](../../src/docs/docsCore.ts#L73) | line id → `{ group: "H2", full: "H2-L3", groupNumber, lineNumber, documentLine }`. | DocsView, `documentJson`, `indexOf` |
| `countWords`, `lineWordCount` | [97](../../src/docs/docsCore.ts#L97), [103](../../src/docs/docsCore.ts#L103) | words of a string (split on whitespace); extras + line together. | `countWords`: only `lineWordCount` (no other caller in `src`); `lineWordCount`: DocsView, `lineJson`, tests |
| `wordLevel` | [112](../../src/docs/docsCore.ts#L112) | `"ok" \| "under" \| "over"` against min/max. | DocsView |
| `addMark`, `removeMark` | [121](../../src/docs/docsCore.ts#L121), [140](../../src/docs/docsCore.ts#L140) | overlap-safe insert (sorted by start) / delete. | store |
| `lineSegments` | [145](../../src/docs/docsCore.ts#L145) | plain text interleaved with marks, for rendering. | `LineBlock` |
| `copyString` | [160](../../src/docs/docsCore.ts#L160) | `"P2-L3 - text"`. | DocsView |
| `lineJson` | [165](../../src/docs/docsCore.ts#L165) | the per-line JSON (see a.json). | DocsView copy, `documentJson` |
| `documentJson` | [197](../../src/docs/docsCore.ts#L197) | `{ schema: "broll-document", version: 1, name, wordRange, masterPrompts, groups[] }`. | Export, Terminal |
| `HeaderMatch` / `matchHeader` | [226](../../src/docs/docsCore.ts#L226) / [232](../../src/docs/docsCore.ts#L232) | header recognition. | `autoStructure`, `classifyParas`, `structureBlocks` |
| `stripQuotes` | [250](../../src/docs/docsCore.ts#L250) | removes wrapping `"…"`, `“…”`, `'…'`, `‘…’` repeatedly. | `splitIntoLines`, hooks list |
| `splitIntoLines` | [261](../../src/docs/docsCore.ts#L261) | **one block → exactly one line** (after `stripQuotes`); empty → `[]`. | all structurers |
| `AutoGroup`, `AutoStructure`, `autoStructure` | [266](../../src/docs/docsCore.ts#L266)… [278](../../src/docs/docsCore.ts#L278) | paragraphs → groups + used indexes. | upload, reparse, SourceEditor |
| `refindMarks` | [322](../../src/docs/docsCore.ts#L322) | re-anchor marks after a text edit. | `updateLineText` |
| `mergeLines` | [337](../../src/docs/docsCore.ts#L337) | join two lines, shifting marks. | `mergeLineUp/Down` |
| `splitLineAt` | [357](../../src/docs/docsCore.ts#L357) | cut one line into two at an offset. | `splitLine` |
| `toggleQueryToken` | [386](../../src/docs/docsCore.ts#L386) | add/remove `@cat`/`#tag` in a query string. | **no callers in src** (only the test) — leftover from the old mini-library search. |
| `RowClass` / `classifyParas` | [395](../../src/docs/docsCore.ts#L395) / [403](../../src/docs/docsCore.ts#L403) | per-row role + label for the (dead) SourceEditor gutter. Its comment ("`P2-L3 (+2)` when the row splits into sentences", [docsCore.ts:397](../../src/docs/docsCore.ts#L397)) is stale — nothing splits any more, so `(+n)` can never appear (`splitIntoLines` returns at most one line). | SourceEditor (not mounted), tests |
| `BlockAssign` / `structureBlocks` | [462](../../src/docs/docsCore.ts#L462) / [473](../../src/docs/docsCore.ts#L473) | autoStructure + manual routing. | `applyBlocks`, TextEditor menu |
| `lineSpokenText` | [536](../../src/docs/docsCore.ts#L536) | `leftExtras + text + rightExtras`, single-spaced. | `lineJson`, `ugcSpecs` |
| `linePrompt` | [542](../../src/docs/docsCore.ts#L542) | `"<mp> She says: \"…\""`; voice defaults to "she"; no mp → just the says-part. | `lineJson`, `ugcSpecs`, MasterPromptEditor preview |

**How a `.docx` is read** ([docsXmlToParas](../../src/docs/docsCore.ts#L21)):

```text
word/document.xml (one long string)
  │ split on "<w:p " or "<w:p>"  → one chunk per paragraph (slice(1) drops the preamble)
  ▼
per chunk:  take text before "</w:p>"
            replace <w:tab/> and <w:br/> with "<w:t> </w:t>"   (so "Hello<tab>world" ≠ "Helloworld")
            collect every <w:t …>TEXT</w:t>  (the regex boundary (?:\s[^>]*)? avoids matching <w:tab/>)
            join, unescape &amp; &lt; &gt; &quot; &apos;, squeeze whitespace, trim
            drop empty paragraphs
            strong = /w:pStyle w:val="Heading/  OR  /<w:b\s*\/>|<w:b\s>/   (Heading style or any bold run)
```

It is a regex scan, not a real XML parser — deliberate and small; the test at [docs.test.ts:34-39](../../tests/docs.test.ts#L34) pins the behavior (runs, tabs, entities, empty paragraphs dropped).

**Header recognition** ([matchHeader](../../src/docs/docsCore.ts#L232)). The comment at [docsCore.ts:215-225](../../src/docs/docsCore.ts#L215) lists the real shapes: `"HOOK 1"` alone, `"HOOK 1This will…"` (bold header glued to content), `"HOOK 2: \"quoted…\""`, `"BODY"`, `"BODY (VO):"`, `"BODYFirst, apples…"`, bare `"HOOKS"`. The rules, in order:

1. `/^\s*hooks\s*[:\-–—.]?\s*$/i` → `{ kind: "hook", rest: "", list: true }` — a bare HOOKS heading: every following paragraph becomes its own hook group.
2. `/^\s*hook\s*#?\s*(\d+)?\s*(\([^)]*\))?\s*([:\-–—.])?\s*/i` — "hook", optional `#`, optional number, optional `(note)`, optional separator. **Accepted only if** there is a number, or a separator, or nothing after it, or the paragraph is `strong` ([docsCore.ts:239](../../src/docs/docsCore.ts#L239)). That guard is why *"Hook them with a bold claim…"* (a sentence that merely starts with "hook", not bold) is NOT a header — tested at [docs.test.ts:172-176](../../tests/docs.test.ts#L172).
3. The same for `body|paragraph(s)|para|main script|script|main` → `kind: "paragraph"`.
4. `rest` = whatever follows the header on the same paragraph (the glued content), trimmed.

**Grouping** ([autoStructure](../../src/docs/docsCore.ts#L278)): walk paragraphs; a header opens a new group (with `rest` as its first line if present); after a `HOOKS` list header each paragraph is its own hook; any other paragraph joins the current group; paragraphs before the first header are ignored (not `used`). If no header was ever seen → `{ groups: [], used: [] }` so the caller can say "structure it manually". Empty groups are filtered out ([docsCore.ts:312](../../src/docs/docsCore.ts#L312)).

**There is NO automatic sentence splitting.** `splitIntoLines` ([docsCore.ts:259-264](../../src/docs/docsCore.ts#L259)) says: "A source block is exactly one line — no automatic sentence splitting; the person divides lines by hand (Enter in the editors)". The test "blocks are never auto-split — one source block is one line" ([docs.test.ts:127-128](../../tests/docs.test.ts#L127)) pins it. The README's "~24 words" sentence splitting is **stale** (§8).

**`structureBlocks`** ([docsCore.ts:473](../../src/docs/docsCore.ts#L473)) is `autoStructure` plus a parallel `assigns[]`: a routed block (`{kind:"hook",n}` / `hook-new` / `paragraph-new`) goes to that group and becomes the "current" group so following unrouted blocks flow into it. Gotcha: the final `filter((g) => g.lineTexts.length > 0 || true)` ([docsCore.ts:529](../../src/docs/docsCore.ts#L529)) is a no-op (it keeps everything, because `|| true` is always true) — **empty groups survive here** (e.g. a "HOOK 3" header with nothing after it yields an empty hook group), unlike `autoStructure`.

**`refindMarks`** ([docsCore.ts:322](../../src/docs/docsCore.ts#L322)): for each mark (in start order) `indexOf(m.text, from)`; if not found from there, `indexOf(m.text)` from 0; if still not found, drop; skip if it would overlap an already-placed mark; advance `from`. Tested at [docs.test.ts:181-190](../../tests/docs.test.ts#L181).

**`mergeLines`** ([docsCore.ts:337](../../src/docs/docsCore.ts#L337)): `head` = prev text without trailing spaces; `tail` = this text without leading spaces; absorbed marks shift by `base = head.length + 1` minus the trimmed lead. Frames/clips on the marks ride along (test [docs.test.ts:192-201](../../tests/docs.test.ts#L192)).

**`splitLineAt`** ([docsCore.ts:357](../../src/docs/docsCore.ts#L357)): returns `null` if either side would be empty; head keeps marks that end inside it; tail (new id, no extras, no frames) keeps marks that start at/after `tailStart` re-based; a mark straddling the cut is lost. The expression for `tailStart` at [docsCore.ts:362-364](../../src/docs/docsCore.ts#L362) is hard to read — in plain words it finds where the trimmed tail actually begins (skipping the spaces after the caret). Test at [docs.test.ts:203-216](../../tests/docs.test.ts#L203).

**Output** — `lineJson` and `documentJson` are explained with a.json in §5.14. One fact to notice now: `documentJson` calls `lineJson(index, kind, line)` **without** a master prompt ([docsCore.ts:208](../../src/docs/docsCore.ts#L208)), so inside a full export every `prompt` is just `She says: "…"`; only the per-line **Copy JSON** button passes `doc.masterPrompts[0]` ([DocsView.tsx:523](../../src/docs/DocsView.tsx#L523)).

### 5.3 [src/docs/docsStore.ts](../../src/docs/docsStore.ts) — state + persistence

**Purpose:** the one `useDocs` zustand store: every document, the UI selection state of the tab, the extras menus, and the write-through to IndexedDB `broll-docs`.

**Persistence** ([docsStore.ts:40-51](../../src/docs/docsStore.ts#L40)): `openDB("broll-docs", 1)` with object stores `docs` (keyPath `id` — the field IndexedDB uses as each record's key) and `settings` (no keyPath; the key is passed by hand, `"extras"`). This is a **separate database** from the canvas one (`broll-canvas`) and the others; the Settings "Factory reset" deletes all five by name ([SettingsView.tsx:74](../../src/docs/SettingsView.tsx#L74)). Four helpers are closed over inside `create` (defined inside the store factory so they can use `get`/`set` but are not part of the public state):

- `persist(id)` ([:161](../../src/docs/docsStore.ts#L161)) — `d.put("docs", doc)`, fire-and-forget, no debounce.
- `patchDoc(id, fn)` ([:166](../../src/docs/docsStore.ts#L166)) — apply `fn`, stamp `updatedAt`, `set`, `persist`. Almost every action goes through it.
- `patchLine(docId, lineId, fn)` ([:174](../../src/docs/docsStore.ts#L174)) — `patchDoc` that maps one line. (It is also exposed as the `patchLine` action at [:443](../../src/docs/docsStore.ts#L443) — I found no outside callers.)
- `indexOf(docId, lineId)` ([:183](../../src/docs/docsStore.ts#L183)) — `"H1-L2"` for Terminal lines.

**State fields** (interface at [docsStore.ts:72-101](../../src/docs/docsStore.ts#L72)):

| Field | Line | Meaning |
| --- | --- | --- |
| `ready` | [73](../../src/docs/docsStore.ts#L73) | `init()` finished. |
| `docs` | [74](../../src/docs/docsStore.ts#L74) | `Record<id, DocEntry>` — all documents of all projects (filtered by `projectId` in the views). |
| `selectedId` | [75](../../src/docs/docsStore.ts#L75) | the document shown. `DocsView` forces it to the active project's doc ([DocsView.tsx:879-883](../../src/docs/DocsView.tsx#L879)). |
| `targetGroupId` | [77](../../src/docs/docsStore.ts#L77) | "which group new source lines flow into" — set by `addGroup`/`setTargetGroup`, read by `addSourceLine`; **no UI uses it any more**. |
| `extras` | [78](../../src/docs/docsStore.ts#L78) | the left/right menus (global, saved in `settings/extras`). |
| `framePick`, `framePickRect` | [79-80](../../src/docs/docsStore.ts#L79) | the frame-gallery target + anchor rectangle — only set by `openFramePick`, which has **no callers**. |
| `activeLineId` | [82](../../src/docs/docsStore.ts#L82) | the line with the `active` highlight. |
| `activeBroll` | [84](../../src/docs/docsStore.ts#L84) | the b-roll the mini Library assigns clips to. |
| `caretTo` | [86](../../src/docs/docsStore.ts#L86) | caret restoration after merges/splits (consumed once by the target `LineBlock`). |
| `midTab` | [89](../../src/docs/docsStore.ts#L89) | `"text" \| "structure"` — which middle tab shows; default `"text"`. |
| `preview` | [91](../../src/docs/docsStore.ts#L91) | the zoomable previewer's content — only `MediaPreview` reads it, and that component is not mounted. |
| `docView` | [93](../../src/docs/docsStore.ts#L93) | `{ kind: "document" }` or `{ kind: "masterPrompt", id }`. |
| `navTarget` | [95](../../src/docs/docsStore.ts#L95) | group to scroll to; only `navToGroup` sets it and `navToGroup` has **no callers**. |
| `focusedGroupId` | [97](../../src/docs/docsStore.ts#L97) | "the ONE group the middle section shows" on the Structure tab. |
| `lineNav` | [99](../../src/docs/docsStore.ts#L99) | line to scroll/flash after a B-Rolls-tab jump. |
| `libPlayer` | [101](../../src/docs/docsStore.ts#L101) | `{ itemId }` for the "big player docked inside the library panel" — `openLibPlayer` is called by `ClipCard` double-click ([DocsView.tsx:586](../../src/docs/DocsView.tsx#L586)) but **nothing reads `libPlayer`** (I grepped all of `src`), so double-clicking a clip card does nothing visible. |

**Actions** (all inside `create`, [docsStore.ts:160-740](../../src/docs/docsStore.ts#L160)):

| Action | Line | What it does |
| --- | --- | --- |
| `init` | [208](../../src/docs/docsStore.ts#L208) | load all docs + extras from IndexedDB once; docs without `projectId` are adopted by the oldest project (`oldestProjectId`, [projectsStore.ts:26](../../src/projects/projectsStore.ts#L26)) and re-saved once ([:213-221](../../src/docs/docsStore.ts#L213)); missing `masterPrompts`/`voice` get defaults. Only two callers (grepped): `DocsView` ([DocsView.tsx:887-889](../../src/docs/DocsView.tsx#L887)) and `LinesNav` ([LinesNav.tsx:47-49](../../src/canvas/LinesNav.tsx#L47)); `controller`, `TerminalPanel` and `PromptPicker` only read/patch the store with `getState()`. |
| `uploadDocument` | [226](../../src/docs/docsStore.ts#L226) | §4.1. |
| `createBlankDocument` | [616](../../src/docs/docsStore.ts#L616) | "Untitled script" with empty source — refuses if the project already has a doc; shows the Text editor. |
| `deleteDocument` | [362](../../src/docs/docsStore.ts#L362) | removes from memory + IndexedDB — **no callers** (README's "right-click a doc icon to delete" no longer exists). Project deletion removes docs directly in `projectsStore` ([projectsStore.ts:143-146](../../src/projects/projectsStore.ts#L143)). |
| `select` | [371](../../src/docs/docsStore.ts#L371) | set `selectedId`, reset target/docView/activeBroll/libPlayer, focus first group. Also called by `controller.enterProject` to drop a doc from another project ([controller.ts:124-126](../../src/state/controller.ts#L124)). |
| `updateDoc` | [380](../../src/docs/docsStore.ts#L380) | shallow patch (name, wordMin/Max). |
| `addGroup` | [382](../../src/docs/docsStore.ts#L382) | append an empty hook/paragraph; make it target + focused. |
| `aiStructure` | [299](../../src/docs/docsStore.ts#L299) | §4.2. |
| `deleteGroup` | [388](../../src/docs/docsStore.ts#L388) | remove a group and free its source lines (matched by text) from `usedSource`; re-focus first group if needed. |
| `setTargetGroup`, `addSourceLine` | [406](../../src/docs/docsStore.ts#L406), [408](../../src/docs/docsStore.ts#L408) | the old "click a source line to place it" flow — **no callers**. |
| `addManualLine` | [426](../../src/docs/docsStore.ts#L426) | the "Type a line and press Enter…" input under a group. |
| `deleteLine` | [435](../../src/docs/docsStore.ts#L435) | trash icon on a line. |
| `markBroll`, `unmarkBroll` | [445](../../src/docs/docsStore.ts#L445), [462](../../src/docs/docsStore.ts#L462) | §4.4. |
| `cycleDuration`, `toggleModel` | [464](../../src/docs/docsStore.ts#L464), [471](../../src/docs/docsStore.ts#L471) | §4.9. |
| `addExtra`, `removeExtra` | [478](../../src/docs/docsStore.ts#L478), [483](../../src/docs/docsStore.ts#L483) | push/remove a word in `leftExtras`/`rightExtras`. |
| `openFramePick`, `closeFramePick`, `setFrame` | [490](../../src/docs/docsStore.ts#L490)–[493](../../src/docs/docsStore.ts#L493) | frame picking for a line or a mark (`FramePickTarget` at [:65](../../src/docs/docsStore.ts#L65)); `setFrame` writes `startFrame`/`endFrame` and logs `frame`. Only `FrameGallery` (not mounted) calls `setFrame`; `openFramePick` has no callers. |
| `setActiveLine`, `setActiveBroll` | [514](../../src/docs/docsStore.ts#L514), [515](../../src/docs/docsStore.ts#L515) | highlight state; activating a b-roll also activates its line. |
| `updateLineText`, `mergeLineUp`, `mergeLineDown`, `splitLine`, `consumeCaret` | [517](../../src/docs/docsStore.ts#L517)–[583](../../src/docs/docsStore.ts#L583) | §4.3. |
| `assignClip` | [589](../../src/docs/docsStore.ts#L589) | set/clear `mark.clip` on the selected doc; logs + toasts. |
| `setMidTab` | [599](../../src/docs/docsStore.ts#L599) | Text editor ⇄ Structure. |
| `reparseSource` | [601](../../src/docs/docsStore.ts#L601) | rebuild everything from a raw text (used by the dead `SourceEditor`'s Apply): `textToLines` → `autoStructure` → new groups, **marks and frames reset**, `blockAssigns` cleared. |
| `applyBlocks` | [643](../../src/docs/docsStore.ts#L643) | §4.6 — the identity-preserving rebuild from the Text editor. |
| `openPreview`, `closePreview` | [678](../../src/docs/docsStore.ts#L678) | the previewer — no callers of `openPreview`. |
| `setDocView`, `navToGroup`, `focusGroup` | [681](../../src/docs/docsStore.ts#L681)–[684](../../src/docs/docsStore.ts#L684) | middle-section routing. `navToGroup` unused. |
| `navToBroll`, `consumeLineNav` | [686](../../src/docs/docsStore.ts#L686), [699](../../src/docs/docsStore.ts#L699) | B-Rolls tab jump: focus the group, activate the mark + line, set `lineNav`. |
| `openLibPlayer`, `closeLibPlayer` | [705](../../src/docs/docsStore.ts#L705) | set/clear `libPlayer` (unread). |
| `consumeNavTarget` | [707](../../src/docs/docsStore.ts#L707) | read-and-clear `navTarget`. |
| `addMasterPrompt`, `deleteMasterPrompt`, `patchMasterPrompt` | [713](../../src/docs/docsStore.ts#L713)–[729](../../src/docs/docsStore.ts#L729) | master prompt CRUD (create / read / update / delete); a new one is named `Master prompt N`, voice `she`; adding switches `docView` to its editor; deleting the one being edited switches back to the document. |
| `setExtrasSettings` | [735](../../src/docs/docsStore.ts#L735) | replace the menus + `put("settings", extras, "extras")`. |

**Gotchas:**

- *Replacing an existing document (my reading, not run):* in `uploadDocument` the new entry reuses `existing.id` but is stored under the **fresh** key `id` ([docsStore.ts:276-277](../../src/docs/docsStore.ts#L276): `docs: { ...s.docs, [id]: doc }, selectedId: id`). So when a project already has a document, memory ends up with two entries for the project — the old one under its old key and the new one under the new key but carrying the old `.id`. `DocsView`'s effect picks the project's doc with `Object.values(docsMap).find(...)` ([DocsView.tsx:881](../../src/docs/DocsView.tsx#L881)), which returns the **old** entry first, and re-selects it — so the screen can keep showing the old content until the app restarts (IndexedDB itself is overwritten correctly because `put` keys by `doc.id`). I could not run the app to confirm; treat it as a likely bug.
- The docs store keeps **no undo history** and never takes canvas snapshots. Every action is final (and saved).
- `assignClip` uses `get().selectedId` as the doc id, not a passed `docId`.

### 5.4 [src/docs/DocsView.tsx](../../src/docs/DocsView.tsx) — the tab

**Purpose:** the whole Documents screen. Mounted by `BrollCanvasApp` when `view === "docs"` ([BrollCanvasApp.tsx:88](../../src/BrollCanvasApp.tsx#L88)); the TopBar's "Documents" button (it is the first button in the view switch) sets that view ([TopBar.tsx:29-31](../../src/canvas/TopBar.tsx#L29)).

**Layout** (class `library-view docs-view`, [DocsView.tsx:892](../../src/docs/DocsView.tsx#L892)):

```text
┌ DocNav (aside .doc-nav) ┬ Editor (.doc-main) ───────────────────────────┬ LibraryView embed (.doc-lib) ┬ ToolsRail ┐
│ ▸ Master prompts  [+]   │ [name input] [Words 14–22 slider] [Build canvases] [Export JSON]          │ Library grid (videos)        │ ▣ toggle  │
│   • Master prompt 1     │ [ Text editor | Structure ]                                               │ + library editor             │           │
│ [Structure | B-Rolls n] │  Text tab:  ¶1 ¶2 ¶3 … (TextEditor)                                       │                              │           │
│  Hooks  n               │  Structure tab: ONE GroupCard (focused group)                             │                              │           │
│   H1  first line…       │    H1  hook  3 lines  [🗑]                                                │                              │           │
│   [+ Hook]              │    ┌ H1-L1  16w  [And]+ text with ‹marks› +[okay?]  [copy][{}][🗑]       │                              │           │
│  Paragraphs n           │    │         8s  Veo 3.1                                                   │                              │           │
│   P1  first line…       │    │  1 biofilm        no clip yet                       [×]              │                              │           │
│   [+ Paragraph]         │    │  2 parasites,     [clip card]                        [×]              │                              │           │
│ …                       │    └ …                                                                     │                              │           │
│ [Upload document]       │    [Type a line and press Enter…]                                          │                              │           │
└─────────────────────────┴───────────────────────────────────────────────────────────────────────────┴──────────────────────────────┴───────────┘
```

Note: the README's "icon rail with one icon per document" and "source-editor icon at the bottom" are gone; today the left column is `DocNav`.

**Components (top to bottom of the file):**

| Component / helper | Line | Role |
| --- | --- | --- |
| `caretOffsetIn(el)` | [58](../../src/docs/DocsView.tsx#L58) | DOM selection → char offset (TreeWalker over text nodes); `null` if not collapsed/inside. |
| `setCaretAt(el, offset)` | [72](../../src/docs/DocsView.tsx#L72) | char offset → DOM caret. |
| `useClickDouble(single, double)` | [92](../../src/docs/DocsView.tsx#L92) | fire single OR double, not both (230 ms window). |
| `groupEls` | [115](../../src/docs/DocsView.tsx#L115) | module-level `Map<groupId, element>` for scroll-to-group (only used by the dead `navTarget` path). |
| `NavSection` | [119](../../src/docs/DocsView.tsx#L119) | collapsible nav block with title/count/action. |
| `StructurePanel` | [149](../../src/docs/DocsView.tsx#L149) | the **Structure | B-Rolls** tabs: Structure lists hooks then paragraphs (`focusGroup` on click, `+ Hook`/`+ Paragraph` → `addGroup`); B-Rolls lists every mark in document order with a `nav-clipdot` (teal when `clip` is set, [styles.css:1674](../../src/styles.css#L1674)) and `navToBroll` on click. |
| `DocNav` | [227](../../src/docs/DocsView.tsx#L227) | the left aside: Master prompts section (+ adds, rows open the editor, trash deletes), `StructurePanel`, **Upload document**. Labels `H1/P1` are computed per doc ([DocsView.tsx:229-234](../../src/docs/DocsView.tsx#L229)). |
| `ExtraMenu` | [298](../../src/docs/DocsView.tsx#L298) | the `+` popover listing `extras[side]`; closes on outside pointerdown, registered in the capture phase (the listener runs before the clicked element's own handlers, so it cannot be swallowed). |
| `LineBlock` | [337](../../src/docs/DocsView.tsx#L337) | one line: index, word chip, left extras, editable core, right extras, copy/JSON/delete, duration/model chips, `BrollRow`s, the floating Mark button. Details in §4.3/§4.4. |
| `ClipCard` | [571](../../src/docs/DocsView.tsx#L571) | the assigned clip thumbnail (hover → inline `<video>`; single click toggles active b-roll; double click → `openLibPlayer` (no effect today); × clears). |
| `BrollRow` | [618](../../src/docs/DocsView.tsx#L618) | order number, mark text, clip card or "no clip yet / ← pick a clip…", × → `unmarkBroll`. |
| `GroupCard` | [655](../../src/docs/DocsView.tsx#L655) | the focused group: head (label, kind, count, delete), its `LineBlock`s, the add-line input. |
| `WordSlider` | [698](../../src/docs/DocsView.tsx#L698) | two overlapping `<input type="range">` (1–40) → `updateDoc`. |
| `MasterPromptEditor` | [725](../../src/docs/DocsView.tsx#L725) | name, She/He, Library (Prompts picker), Copy, Delete, textarea, live "Every line becomes:" preview. |
| `Editor` | [782](../../src/docs/DocsView.tsx#L782) | head row + mid tabs; keeps `focusedGroupId` valid ([:788-793](../../src/docs/DocsView.tsx#L788)); Structure tab with zero groups shows the "Divide the script" empty state with **Structure with AI** and +Hook/+Paragraph ([:848-862](../../src/docs/DocsView.tsx#L848)). |
| `DocsView` (export) | [875](../../src/docs/DocsView.tsx#L875) | the shell: force-selects the project's doc, `init()`, renders `DocNav`, `PromptPicker`, `MasterPromptEditor`/`Editor`, the Library embed (when `libOpen.docs`), `ToolsRail host="docs"`, or the empty state with **Upload document** / **Start writing**. |

**Gotchas:** `copyString({ full: indexFull } as never, line)` ([DocsView.tsx:512](../../src/docs/DocsView.tsx#L512)) fakes a `LineIndex` with only `full` — fine because `copyString` reads only `full`. `LineBlock` subscribes to `caretTo` and `lineNav` for every line — cheap, but it means every line re-renders when those change. The `key` of the editable div includes `nonce`, so after Enter/Backspace/Delete/blur/mark the div is rebuilt on purpose.

### 5.5 [src/docs/TextEditor.tsx](../../src/docs/TextEditor.tsx) — the ¶ blocks editor

**Purpose:** edit the raw script as neutral blocks ("¶1, ¶2 — a block is exactly what the parser will later read as one unit", [TextEditor.tsx:2-3](../../src/docs/TextEditor.tsx#L2)). Roles are NOT shown here; that is the Structure tab's job — except the optional right-click routing.

| Export / part | Line | Notes |
| --- | --- | --- |
| `TextEditor({ doc })` | [23](../../src/docs/TextEditor.tsx#L23) | only export; rendered by `Editor` when `midTab === "text"`. |
| `blocksRef` | [24](../../src/docs/TextEditor.tsx#L24) | `{ text, ov: BlockAssign }[]` — the truth while editing (a ref, so typing never re-renders). |
| seed | [32-40](../../src/docs/TextEditor.tsx#L32) | per `docId:updatedAt`; empty source → one empty block. |
| `apply` | [42-60](../../src/docs/TextEditor.tsx#L42) | §4.6 step 4–5; runs as the effect cleanup at [:63](../../src/docs/TextEditor.tsx#L63). |
| `focusRow`, `caretIn` | [65](../../src/docs/TextEditor.tsx#L65), [95](../../src/docs/TextEditor.tsx#L95) | caret helpers (TreeWalker). |
| `onKeyDown(i)` | [109](../../src/docs/TextEditor.tsx#L109) | Enter splits (tail gets `ov: null`), Backspace-at-start merges (keeps previous block's `ov`). |
| `routeMenu(i)` | [137](../../src/docs/TextEditor.tsx#L137) | builds the context menu from a dry-run `structureBlocks` (run only to look at the result, nothing is applied) to know how many hooks exist. |
| `ovLabel` | [178](../../src/docs/TextEditor.tsx#L178) | `→H2` / `→H+` / `→P` chips. |
| `TeRow` | [185](../../src/docs/TextEditor.tsx#L185) | one uncontrolled row; seeds `textContent` once ([:206](../../src/docs/TextEditor.tsx#L206)); registers itself in `rowEls`. |

**Why uncontrolled?** The header comment ([TextEditor.tsx:6-11](../../src/docs/TextEditor.tsx#L6)): "Bug-free editing is the whole point, so the rows are UNCONTROLLED: React seeds each row's text once and never renders it again; typing mutates the DOM and a ref, so nothing can yank the caret." A controlled contentEditable (React re-rendering the text on every keystroke) loses the caret position — this design sidesteps it.

**Gotcha (my reading):** the seed key includes `doc.updatedAt`. Any store change to the doc while the Text tab is open (renaming in the head input, dragging the word slider, adding a master prompt) bumps `updatedAt` and re-seeds `blocksRef` from `doc.source` during the next render, while the DOM rows keep their typed text (their keys use `version`, not `updatedAt`). Rows you then keep typing in re-sync through `onCommit`, but rows you already edited and don't touch again would be applied from the stale `blocksRef`. I did not run this; it is a possible edge case worth testing.

### 5.6 [src/docs/SourceEditor.tsx](../../src/docs/SourceEditor.tsx) — the structure overlay (DEAD, does not compile)

**Purpose (as written):** an overlay showing `doc.source` one row per paragraph with a live gutter badge from `classifyParas` (`H1`, `P2-L3`, `unused`) and a summary from `autoStructure` ([SourceEditor.tsx:46-55](../../src/docs/SourceEditor.tsx#L46)); Enter splits a row, Backspace merges, Esc closes, **Apply & restructure** → `reparseSource(doc.id, live.join("\n"))` ([SourceEditor.tsx:175](../../src/docs/SourceEditor.tsx#L175)).

**Status:** it is imported **nowhere** (grep), and it reads `s.sourceEditorOpen` / `setSourceEditorOpen` ([SourceEditor.tsx:41](../../src/docs/SourceEditor.tsx#L41), [:60](../../src/docs/SourceEditor.tsx#L60)) which **do not exist** in `DocsState`. Because `tsconfig.json` includes all of `src`, `npx tsc --noEmit` fails on it (I ran it: errors at SourceEditor.tsx 41 and 60, plus unrelated ones in `NodeEditor.tsx` and `PlayerModal.tsx`). So `npm run build` (which is `tsc --noEmit && vite build`) currently fails, while `npm run dev` / `tauri dev` work because Vite does not typecheck and never bundles an un-imported file. The `TextEditor` replaced it; the README's "source editor (bottom rail icon)" text describes this dead component.

### 5.7 [src/docs/FrameGallery.tsx](../../src/docs/FrameGallery.tsx) — frame picker (not mounted)

**Purpose (as written, header [FrameGallery.tsx:1-9](../../src/docs/FrameGallery.tsx#L1)):** a popover to pick a start/end frame from the **canvas's** images: it reads `useCanvas.nodes` ([:59](../../src/docs/FrameGallery.tsx#L59)), collects ready `asset` images and ready `genImage` results with their `posterKey ?? blobKey` and `liked` flag ([:65-86](../../src/docs/FrameGallery.tsx#L65)); search box auto-focused; **♥ liked filter on by default**; liked first; `Tab`/`Shift+Tab` cycle tiles, arrows move (4 columns), `Enter` picks, `Esc` closes ([:117-144](../../src/docs/FrameGallery.tsx#L117)); × clears (`setFrame(target, null)`); it anchors under the button rect and flips above if it would overflow ([:111-115](../../src/docs/FrameGallery.tsx#L111)); a small GSAP fade-in (GSAP is the animation library the app uses; `gsap.fromTo` slides an element from one style to another over a duration) unless the OS asks for reduced motion.

**Status:** not imported anywhere, and `openFramePick` (the only way to set `framePick`) has no callers. README confirms: "Frames moved out of this tab entirely (the data survives in the model and JSON; the canvas pipeline uses it)". `canvasBuilder` does NOT actually read `startFrame`/`endFrame` either (I checked every use in `canvasBuilder.ts` — none). So today frames are **data only**.

### 5.8 [src/docs/MediaPreview.tsx](../../src/docs/MediaPreview.tsx) — zoomable previewer (not mounted)

**Purpose (as written):** full-screen overlay for `useDocs.preview`; images zoom (wheel ×1.12, buttons ×1.25, clamp 0.4–8, drag to pan with pointer capture — the element keeps receiving pointer moves even after the pointer leaves it —, double-click resets), videos just play with controls; Esc closes via a capture-phase window listener ([MediaPreview.tsx:21-31](../../src/docs/MediaPreview.tsx#L21)).

**Status:** not imported anywhere; `openPreview` has no callers. The canvas has its own fullscreen overlay (`FullscreenOverlay` in `BrollCanvasApp`, chapter 06).

### 5.9 [src/docs/SettingsView.tsx](../../src/docs/SettingsView.tsx) — the parts that feed the tab

**Purpose:** the Settings screen. It lives in `src/docs/` because its first job was the extras menus; chapter 13 covers the rest (shortcuts, library hygiene).

- `WordList({ side, title, hint })` ([SettingsView.tsx:9](../../src/docs/SettingsView.tsx#L9)) reads `useDocs.extras[side]`; add = trim, skip duplicates, `setExtrasSettings({ ...extras, [side]: next })` ([:12-15](../../src/docs/SettingsView.tsx#L12)); chips with × remove.
- `SettingsView` renders **Left extra words** and **Right extra words** ([:54-63](../../src/docs/SettingsView.tsx#L54)), then the Danger zone (factory reset deletes `broll-docs` among others, [:74](../../src/docs/SettingsView.tsx#L74)), Shortcuts, Library hygiene.
- The **word bounds slider is NOT here** — it is per document, in `DocsView`'s `WordSlider` (§5.4). Settings has no word-bounds control.

### 5.10 [src/docs/canvasBuilder.ts](../../src/docs/canvasBuilder.ts) — document → canvases

**Purpose:** header at [canvasBuilder.ts:1-15](../../src/docs/canvasBuilder.ts#L1): build `"{doc} · UGC"` (one video generator per line) and `"{doc} · B-Rolls"` (per mark: the clip as an asset, or an image generator seeded with the marked text); **rebuildable** because nodes are stamped.

| Export | Line | Notes |
| --- | --- | --- |
| `docVideoModel(m)` | [29](../../src/docs/canvasBuilder.ts#L29) | `"omni" → "omni-flash"`, else `"veo-3-1"`. |
| `UgcSpec`, `ugcSpecs(doc)` | [33](../../src/docs/canvasBuilder.ts#L33), [43](../../src/docs/canvasBuilder.ts#L43) | per line: `lineId, label, lineText, prompt, durationSec, videoModel`; uses `masterPrompts[0]`. Tested [docs.test.ts:296-325](../../tests/docs.test.ts#L296). |
| `BrollSpec`, `brollSpecs(doc, items, roots)` | [64](../../src/docs/canvasBuilder.ts#L64), [76](../../src/docs/canvasBuilder.ts#L76) | `clip` spec (from the Library item: `mediaKind`, `name`, `path` via `itemAbsPath`, `blobKey = mediaBlobKey`, `posterKey`, `durationSec`, `width`, `height`) or `gen` spec (`prompt = mark.text`). A mark whose `clip.itemId` is no longer in the Library falls back to `gen`. Tested [docs.test.ts:327-359](../../tests/docs.test.ts#L327). |
| `buildDocCanvases(doc)` | [269](../../src/docs/canvasBuilder.ts#L269) | the driver; returns the summary string. |

Internal: `itemAbsPath` ([:68](../../src/docs/canvasBuilder.ts#L68)) first live location's `absPath`; `freeSpot` ([:104](../../src/docs/canvasBuilder.ts#L104)) nudges 36 px down-right up to 16 times if another node is within 30 px; `reconcileUgc` ([:115](../../src/docs/canvasBuilder.ts#L115)) and `reconcileBroll` ([:154](../../src/docs/canvasBuilder.ts#L154)) as in §4.7; `upsertCanvas` ([:229](../../src/docs/canvasBuilder.ts#L229)) finds by `projectId + name`.

**Gotchas:** the canvas is found **by name**, so renaming the document and building again creates a *second* pair of canvases and leaves the old ones. Non-stamped nodes on those canvases (things you added by hand) are never touched. Result nodes from earlier runs survive a rebuild because only stamped generator/asset nodes are reconciled. Positions of kept nodes are never moved.

### 5.11 [src/canvas/LinesNav.tsx](../../src/canvas/LinesNav.tsx) — the canvas-side navigator

**Purpose:** a right-docked, drag-resizable rail on the **canvas** tab listing the project's script lines (grouped), b-rolls, and "Other" media; click → jump to the stamped node (§4.7 step 8). Mounted in `BrollCanvasApp` when `useApp.linesOpen` ([BrollCanvasApp.tsx:73](../../src/BrollCanvasApp.tsx#L73)); toggled by the left rail button.

- Finds the doc by `projectId` ([LinesNav.tsx:50-53](../../src/canvas/LinesNav.tsx#L50)) and calls `useDocs.init()` on project change ([:47-49](../../src/canvas/LinesNav.tsx#L47)) "opening a project straight into the canvas must still know its script".
- Width remembered per project in `localStorage` key `bcv:linesnav:<projectId>` (`none` when no project) ([:57-61](../../src/canvas/LinesNav.tsx#L57)), default 264 px, clamped 200–520 while dragging ([:144](../../src/canvas/LinesNav.tsx#L144)).
- **Status dots** ([:65-91](../../src/canvas/LinesNav.tsx#L65)): from the live canvas, map each stamped `videoGen`/`imageGen` to its stamp; then for every result node (`genId`), mark the stamp `done` if any result is `picked`, `liked` if any is liked. The selector returns a joined **string** (primitive) so zustand's equality check is cheap — same trick as `GalleryDock`. Green dot = done ([styles.css:1794](../../src/styles.css#L1794)), heart = liked. For b-rolls the dot is also green when a clip is assigned.
- **Other** tab ([:94-112](../../src/canvas/LinesNav.tsx#L94)): assets and gen results on this canvas that belong to no stamped generator.
- `centerOn(nodeId)` ([:21](../../src/canvas/LinesNav.tsx#L21)) selects (no undo snapshot) and `fitView`s with `maxZoom 1`, 420 ms.

### 5.12 [src/canvas/GalleryDock.tsx](../../src/canvas/GalleryDock.tsx) — checked: not part of the Documents tab

The assignment asked me to cover it "if it serves the docs frame picking". It does not: it imports nothing from `src/docs`, it is the canvas's right-side **Gallery inspector** (canvas images + the Gallery tab's images; right-click → start/end frame or ingredient on the *selected video generators*, double-click → add to canvas). It belongs to chapter 06. The only link to this chapter is indirect: the frames it assigns go into `videoGen` nodes, including the ones `canvasBuilder` created.

### 5.13 [src-tauri/src/main.rs](../../src-tauri/src/main.rs) — `env_var`

The Rust side is "deliberately minimal" ([main.rs:1-3](../../src-tauri/src/main.rs#L1)). The **only** custom command is `env_var(name) -> Option<String>` ([main.rs:6-11](../../src-tauri/src/main.rs#L6)), registered at [main.rs:17](../../src-tauri/src/main.rs#L17). `Option<String>` serializes to a string or `null`, which is why the TS side types it `invoke<string | null>`. It exists only so the Documents tab can read `OPENROUTER_API_KEY` without hard-coding a secret in the web bundle (the built JavaScript files shipped inside the app, which anyone can open and read). (Chapter 03 explains `invoke`.)

### 5.14 [a.json](../../a.json) — one exported line, field by field

This is the output of the per-line **Copy JSON** button (it carries the master prompt, which the full export does not). Produced by `lineJson` ([docsCore.ts:165-195](../../src/docs/docsCore.ts#L165)):

| Field | Value in a.json | Where it comes from |
| --- | --- | --- |
| `index` | `"H1-L1"` | `LineIndex.full` — first hook, first line. |
| `kind` | `"hook"` | the group's `kind`. |
| `order.group` | `1` | `groupNumber` — hooks are counted among hooks only. |
| `order.line` | `1` | `lineNumber` inside the group. |
| `order.documentLine` | `1` | 1-based position across the whole document. |
| `line` | `"This will break down everything trapped in your gut, biofilm, parasites, and years of stuck waste."` | `line.text` — extras NOT included. |
| `prompt` | `"Static camera. Strong american accent. She says: \"This will break…\""` | `linePrompt(masterPrompts[0], lineSpokenText(line))` — master prompt text, then `She says:` (voice "she"), then the spoken text in quotes. |
| `leftExtras`, `rightExtras` | `[]`, `[]` | the bridging words (none here). |
| `words` | `16` | `lineWordCount` = extras + line. |
| `durationSec` | `8` | the line's duration (default). |
| `model` | `"veo-3.1"` | the line's `DocModel`. |
| `startFrame`, `endFrame` | `null` | `FrameRef` or `null` (no UI sets them today). |
| `brolls[]` | three marks | sorted by `start`; each has `order` (1-based occurrence), `text`, `start`/`end` offsets, `startFrame`/`endFrame` (null), `clip`. |
| `brolls[0]` | `"biofilm"` 53–60, `clip: null` | a mark without a Library clip → would become an **imageGen** node on the B-Rolls canvas. |
| `brolls[1]` | `"parasites,"` 62–72, clip `br_3d0610655ab264e1` | `ClipRef`: `itemId` = Library content id, `name`, `posterKey: "libposter:br_…"` (the Library's poster key prefix, [libraryStore.ts:155](../../src/library/libraryStore.ts#L155)) → would become an **asset** node. |
| `brolls[2]` | `"and years of stuck waste."` 73–98, clip `br_8a9b6cc8f972f639` | same. |

Check the offsets yourself: `line.slice(53, 60)` is `"biofilm"`. The full-document export (`documentJson`) wraps such objects in `{ schema: "broll-document", version: 1, name, wordRange: { min, max }, masterPrompts: [{ name, text, voice }], groups: [{ kind, index: "H1", lines: [...] }] }` ([docsCore.ts:197-211](../../src/docs/docsCore.ts#L197)).

### 5.15 [tests/docs.test.ts](../../tests/docs.test.ts) — the spec for the brain

I ran `npx vitest run tests/docs.test.ts`: **21 tests pass**. What each block proves:

| Block | Lines | Proves |
| --- | --- | --- |
| docx parsing | [34-39](../../tests/docs.test.ts#L34) | runs joined, `<w:tab/>` becomes a space, `&amp;` unescaped, empty `<w:p>` dropped. |
| indexing | [41-57](../../tests/docs.test.ts#L41) | `H1-L1, H1-L2, P1-L1, H2-L1, P2-L1`; `documentLine` counts across groups (5). |
| word counts & levels | [59-67](../../tests/docs.test.ts#L59) | extras count; under/ok/over thresholds. |
| b-roll marks | [69-87](../../tests/docs.test.ts#L69) | marks sort by occurrence regardless of insert order; overlap rejected; segments re-join to the text; selection with spaces trims to the word. |
| output contract | [89-110](../../tests/docs.test.ts#L89) | copy string; JSON keeps extras separate and brolls ordered with `order` 1,2. |
| auto-structure | [112-177](../../tests/docs.test.ts#L112) | Heading-style HOOK/BODY; glued bold headers (`HOOK 1This…`, `BODYFirst, apples…`); `HOOK 1: "…"` and `BODY (VO):` with quoted content; bare `HOOKS` list; "Hook them with…" is content; **blocks are never auto-split**. |
| live editing math | [180-217](../../tests/docs.test.ts#L180) | `refindMarks`, `mergeLines` (clip rides along), `splitLineAt` (straddler dropped; offset 0 → null). |
| query tokens | [219-225](../../tests/docs.test.ts#L219) | `toggleQueryToken` (function has no app callers any more). |
| per-row classification | [227-254](../../tests/docs.test.ts#L227) | gutter roles/labels for the (dead) SourceEditor. |
| structureBlocks | [256-280](../../tests/docs.test.ts#L256) | routing into hook 2 / new paragraph; unrouted blocks follow the current group. |
| linePrompt | [283-293](../../tests/docs.test.ts#L283) | master prompt + He/She says + quoted line; no mp → `She says: "Hello."`. |
| canvas pipeline specs | [295-360](../../tests/docs.test.ts#L295) | UGC prompt includes extras (`"And Never eat tilapia. okay?"`), `omni → omni-flash`, label `H1-L1`; b-roll clip vs gen specs with `path` from roots. |

Nothing in the store or the React components is tested (they need a DOM and IndexedDB). The README's "15 tests: history, storage, keymap, grid, format" is stale — this file alone has 21.

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Owned by |
| --- | --- | --- |
| docs → **storage (IndexedDB)** | its own `openDB("broll-docs")` — not the `StorageAdapter` | this chapter (adapter: chapter 04) |
| docs → **app store** | `useApp.toast`, `openCtxMenu` (TextEditor routing menu), `openPromptPicker({ mp })`, `libOpen.docs`, `setPendingFocus` (LinesNav), `view === "docs"` | chapter 04 / 14 |
| docs → **projects** | `useProjects.activeId` (one doc per project), `oldestProjectId` (legacy adoption); `projectsStore.deleteProject` deletes docs from `broll-docs` directly | chapter 14 |
| docs → **Library** | `<LibraryView embed={{ mode: "docs", onPick }}>`, `useLibrary.items/roots`, `itemSrc`, `downloadJson`, `usePosterUrl`, `libposter:` keys | chapter 11 / 08 |
| docs → **Prompts** | `PromptPicker` writes into a master prompt via `useDocs.patchMasterPrompt` — it reaches the docs store through a dynamic `import("../docs/docsStore")` ([PromptPicker.tsx:94](../../src/prompts/PromptPicker.tsx#L94)), so the prompts folder does not statically depend on docs | chapter 13 |
| docs → **canvas + storage** | `canvasBuilder`: `getStorage().listCanvases/loadCanvas/saveCanvas/getIndex/setIndex`, `canvasStore.mutate`, `saveNow`, `refreshTabs` | chapter 04 / 05 |
| docs → **generation** | node `data` stamps `lineId/markId/label/lineText`; `resultName` in `genFeature.ts` names takes `"P1-L1 - …"` | chapter 09 |
| docs → **Terminal** | `log(tag, text)` with tags `docs`, `ai`, `broll`, `frame`, `edit`, `prompt`, `json`, `build`; `TerminalPanel` prints `documentJson` (the older `TerminalDrawer.tsx` has the same button at [:106-111](../../src/terminal/TerminalDrawer.tsx#L106) but is not mounted anywhere — grepped) | chapter 09 |
| docs → **Tauri** | `invoke("env_var")` + `isTauri` | chapter 03 |
| **canvas** → docs | `LinesNav` reads `useDocs.docs` by project and calls `init()`; `FlowCanvas` consumes `pendingFocus` | chapter 05 / 06 |
| **controller** → docs | `enterProject` calls `useDocs.select(null)` if the selected doc belongs to another project | chapter 04 |
| **Settings** → docs | `setExtrasSettings` | chapter 13 |

---

## 7. System design view

**Patterns in use**

1. **Store / pure core / view** — `docsStore.ts` owns state + persistence, `docsCore.ts` is pure rules, `DocsView.tsx`/`TextEditor.tsx` are views that only call actions. Evidence: the header of `docsCore.ts` says "pure and unit-tested" ([docsCore.ts:1-5](../../src/docs/docsCore.ts#L1)); 21 tests exist for the core and zero for the views. Trade-off: some duplication (`autoStructure`, `classifyParas`, `structureBlocks` each re-walk the header rules) in exchange for testability.
2. **Write-through persistence in a dedicated database** — every `patchDoc` calls `persist` ([docsStore.ts:166-172](../../src/docs/docsStore.ts#L166)). Simple and crash-safe; no debounce means many small writes while typing (softened by the 350 ms commit debounce in `LineBlock`). Using a separate `broll-docs` DB keeps the canvas `StorageAdapter` (the ClipPilot merge seam, chapter 04) untouched — but it also means the docs do NOT go through the adapter, so a host app that swaps storage would not carry documents along. (My reading; `docs/MERGE_CONTRACT.md` never mentions the Documents tab — its "Document versioning" section is about the canvas JSON schema.)
3. **Content-anchored marks** — a mark stores its `text`, not just offsets, so `refindMarks` can survive edits ([docsCore.ts:317-321](../../src/docs/docsCore.ts#L317)). This is what lets the text *be* the editor instead of a locked field.
4. **Uncontrolled editing** — both editors keep the DOM authoritative during typing and only sync to the store on debounce/blur/structural keys. The reason is spelled out in [TextEditor.tsx:6-11](../../src/docs/TextEditor.tsx#L6): "nothing can yank the caret".
5. **Stable identity + stamps** — `applyBlocks` reuses old `DocLine` objects for unchanged text ([docsStore.ts:654-668](../../src/docs/docsStore.ts#L654)) so `lineId` stays stable; `canvasBuilder` stamps `lineId/markId` into node data and **reconciles** (add/update/remove) instead of rebuilding ([canvasBuilder.ts:11-14](../../src/docs/canvasBuilder.ts#L11)). Together they make "press Build again" idempotent (doing it twice gives the same result as doing it once): positions and generated results survive. If you broke either (new ids on every apply, or rebuild-from-scratch), every rebuild would wipe the user's layout and takes.
6. **Dependency inversion for the AI key** — the page never sees a baked-in secret; it asks Rust (`env_var`) at runtime and degrades to a toast ([docsStore.ts:303-313](../../src/docs/docsStore.ts#L303)). The feature is optional by design.
7. **Embedding instead of duplicating** — the mini Library is the real `LibraryView` with an `embed` contract (`mode`, `onPick`, `onDouble`, `menuExtras`, [LibraryView.tsx:84-89](../../src/library/LibraryView.tsx#L84)), not a copy. Same for the Prompts picker (`mp` target).
8. **Cross-view navigation by stamp, not by id** — `LinesNav` → `pendingFocus` → `FlowCanvas` effect. The canvas id is never stored in the document; the pair is found by name (`"{doc} · UGC"`) and the node by stamp, so the document never depends on canvas internals.
9. **Primitive selectors** — `LinesNav` joins its derived status into one string so zustand's `===` check prevents re-render storms while the canvas updates (same trick as `GalleryDock`).

**What the design protects:** the user's marks during rewrites; caret stability; idempotent canvas builds; offline behavior (everything but the AI call works with no network); a secret-free bundle.

**How to extend it**

- *A new per-line setting* (e.g. aspect): add the field to `DocLine` ([types.ts:45](../../src/docs/types.ts#L45)), default it in `newLine` ([docsStore.ts:53](../../src/docs/docsStore.ts#L53)), add a chip in `LineBlock`'s `.doc-line-meta` row, include it in `lineJson`, and carry it in `ugcSpecs` → `reconcileUgc` (both the "changed" check and the new-node data).
- *A new header word* (e.g. "CTA"): extend the regex in `matchHeader` ([docsCore.ts:241](../../src/docs/docsCore.ts#L241)) and add a test case in the auto-structure block.
- *Frames back in the UI*: mount `FrameGallery` in `DocsView`, add a button that calls `openFramePick(target, rect)`, and read `startFrame/endFrame` in `reconcileUgc` to connect frame assets.
- *A different AI provider*: only `aiStructure` changes (URL, headers, model, response parsing).

---

## 8. Things that trip people up

1. **No ~24-word sentence splitting.** README ("long paragraphs split into sentence lines past ~24 words") and the brief for this chapter say so; the code says the opposite ([docsCore.ts:259-264](../../src/docs/docsCore.ts#L259)) and the tests pin it ([docs.test.ts:127](../../tests/docs.test.ts#L127)). One block = one line; you split with Enter.
2. **Three files in `src/docs/` are dead:** `SourceEditor.tsx`, `FrameGallery.tsx`, `MediaPreview.tsx` are imported nowhere. `SourceEditor.tsx` references store fields that no longer exist, so **`tsc --noEmit` (and therefore `npm run build`) fails** today; `vite`/`tauri dev` still run.
3. **Dead store actions:** `deleteDocument`, `setTargetGroup`, `addSourceLine`, `navToGroup`, `openFramePick`, `openPreview/closePreview`, `patchLine` (as an action) have no callers; `libPlayer` is written by `openLibPlayer` but never read, so double-clicking a clip card does nothing. `toggleQueryToken` in `docsCore` has no app callers. The README passages about an icon rail, right-click-to-delete documents, "click source lines to place them", frame cards, and the docked big player describe older versions.
4. **Three prompt composers, two behaviors:** per-line Copy JSON and Build canvases use `masterPrompts[0]`; **Export JSON does not** (`documentJson` passes no master prompt, [docsCore.ts:208](../../src/docs/docsCore.ts#L208)). Only the *first* master prompt is ever used for prompts; extra master prompts are stored and exported but never applied.
5. **Word colors:** README says "orange past the lower bound"; the code returns `under` = yellow ([docsCore.ts:111-116](../../src/docs/docsCore.ts#L111), CSS [styles.css:1327](../../src/styles.css#L1327)); the old `.doc-words.warn` orange class at [styles.css:1148](../../src/styles.css#L1148) is unused.
6. **`contentEditable="plaintext-only"`** was for years a Chromium/WebKit-only value (Firefox only added it in version 136, 2025 — my knowledge, not something the code can tell you). The app targets WebView2 (Chromium) so it is fine; a browser that does not know the value treats it as plain `contentEditable` (pasted formatting could sneak in).
7. **Header guard:** a paragraph that starts with "Hook" but is not bold, has no number, no separator, and has text after it is **content**, not a header. If your `.docx` uses plain (not bold, not Heading) `HOOK 1` lines, the number makes them match anyway; plain `BODY` alone matches because nothing follows it.
8. **Replacing a document by uploading again** keeps the id and master prompts, but the in-memory map key mismatch (§5.3 gotcha) may show the old content until restart — my reading, worth verifying.
9. **Renaming the document and pressing Build canvases** makes a new `"{new name} · UGC"` pair; the old canvases stay.
10. **`structureBlocks` keeps empty groups** (no-op filter at [docsCore.ts:529](../../src/docs/docsCore.ts#L529)), `autoStructure` drops them — so the Text editor path can produce an empty hook card that the upload path would not.
11. **AI structuring is only offered when the Structure tab shows zero groups.** Once any group exists the button disappears; delete the groups (or re-upload) to see it again. In browser demo mode it always toasts "not found" because `isTauri` is false.
12. **`reparseSource` resets marks and frames** (the dead SourceEditor's path); `applyBlocks` (the live TextEditor path) preserves them for unchanged lines. Editing a line's text in the Text editor gives it a new id, so its canvas node is removed and re-added on the next build (and its marks are gone).
13. **The Text editor applies on unmount**, which includes switching to the Canvas/Library tab — edits you thought were "just typing" get committed and can restructure the document (with a toast).
14. **Terminal tags** used here: `docs`, `ai`, `broll`, `frame`, `edit`, `prompt`, `json`, `build` — all at level `info` via the legacy `log()` ([terminalStore.ts:96](../../src/terminal/terminalStore.ts#L96)).
15. **Factory reset** in Settings deletes the `broll-docs` database — documents are gone with the projects.
16. **Stale text inside the live code:** the header comment of `DocsView.tsx` ([DocsView.tsx:1-17](../../src/docs/DocsView.tsx#L1)) still describes the icon rail, frame cards and the docked player of the older version, and the Structure tab's empty state says "fix the source (bottom-left icon)" ([DocsView.tsx:851](../../src/docs/DocsView.tsx#L851)) — that icon (the dead `SourceEditor`) no longer exists. Trust the code below the comments, not the comments.
17. **`PromptPicker` is mounted twice while the Documents tab is open** — once by `BrollCanvasApp` for everyone ([BrollCanvasApp.tsx:90](../../src/BrollCanvasApp.tsx#L90)) and once more inside `DocsView` ([DocsView.tsx:894](../../src/docs/DocsView.tsx#L894)). Both read the same `useApp.promptPicker` and both render `null` until it is set, so normally nothing shows; when you press "Library" on a master prompt, two identical overlays are stacked and the top one takes the click (picking closes both). Harmless as far as I can tell, but wasteful — my reading, not run.

---

## 9. Check yourself

1. **Q:** Where are documents saved, and is it the same place as canvases?  **A:** In IndexedDB database `broll-docs` (stores `docs` and `settings`) opened directly with `idb` in `docsStore.ts`; canvases use the `StorageAdapter` and a different database.
2. **Q:** How does the app read a `.docx`?  **A:** `fflate.unzipSync` opens the ZIP, takes `word/document.xml`, and `docxXmlToParas` regex-scans `<w:p>`/`<w:t>` (tabs/breaks → spaces, entities unescaped) and flags a paragraph `strong` if it has a Heading style or a bold run.
3. **Q:** What makes `"HOOK 1This will break…"` a header but `"Hook them with a bold claim…"` not?  **A:** `matchHeader` accepts only with a number, a separator, nothing after it, or a `strong` paragraph; the first has a number (and is bold), the second has none of those.
4. **Q:** A user edits a line and deletes the word that was marked. What happens to the mark?  **A:** `updateLineText` runs `refindMarks`; a mark whose text is not found is dropped; others are re-anchored by searching their text in order.
5. **Q:** What is in `prompt` inside a.json, and why is it different from the same line inside an Export JSON file?  **A:** `"<master prompt> She says: \"<spoken text>\""`; Copy JSON passes `masterPrompts[0]` to `lineJson`, `documentJson` passes none, so the export has only `She says: "…"`.
6. **Q:** Why can you press Build canvases twice without ruining your layout?  **A:** nodes are stamped `lineId`/`markId`; `reconcileUgc/Broll` update in place, add new, remove gone; kept nodes keep positions; `applyBlocks` keeps line ids stable for unchanged text.
7. **Q:** How does clicking a line in `LinesNav` reach a node on a canvas that is not open?  **A:** `jumpToStamp` finds the `"{doc} · UGC"` canvas by project + name, sets `useApp.pendingFocus = { key: "lineId", value }`, calls `switchToCanvas`; `FlowCanvas`'s effect finds the stamped node after the switch, clears `pendingFocus`, selects and `fitView`s to it.
8. **Q:** Where does the OpenRouter key come from, and what if it is missing?  **A:** `invoke("env_var", { name: "OPENROUTER_API_KEY" })` → Rust `std::env::var`; missing (or browser mode) → toast "OPENROUTER_API_KEY not found in your environment" and nothing is sent.
9. **Q:** Which files in `src/docs/` are not part of the running app?  **A:** `SourceEditor.tsx` (also breaks `tsc`), `FrameGallery.tsx`, `MediaPreview.tsx` — none is imported.
10. **Q:** Is anything in this tab undoable with Ctrl+Z?  **A:** No — the docs store has no history. The only undo snapshot is taken when Build canvases edits the *currently open* canvas through `canvasStore.mutate`.
