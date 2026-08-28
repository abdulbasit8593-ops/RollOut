# Chapter 13 — The Prompts tab (recipe book + picker), the Gallery, and Settings

> **Files covered:** `src/prompts/types.ts`, `src/prompts/promptsCore.ts`, `src/prompts/promptsStore.ts`, `src/prompts/canvasOut.ts`, `src/prompts/PromptsView.tsx`, `src/prompts/PromptPicker.tsx`, `src/gallery/galleryStore.ts`, `src/gallery/galleryMedia.ts`, `src/gallery/GalleryView.tsx`, `src/canvas/GalleryDock.tsx`, `src/docs/SettingsView.tsx`, the 📖 button in `src/canvas/nodes/ImageGenNode.tsx` and `src/canvas/nodes/VideoGenNode.tsx`, `tests/prompts.test.ts`
> **Read this after:** chapters 01, 04, 05, 08 (blob store + poster URLs), 11, 12   **Time to read:** ~45 min

---

## 1. What this part is for (plain words)

This chapter covers three small "side rooms" of the app that are not the canvas.

1. **The Prompts tab** is a recipe book for prompts. A prompt is text you give to an AI image/video model. The book stores the text, plus photos of what that text produced, plus named "versions" of the same idea. Later you find a prompt by the *look* of its photos, not by re-reading words. From the canvas, every generator card has a 📖 button that opens the same book as a **picker**; one click copies a version's text into the generator's prompt box.
2. **The Gallery** was a photo wall for images: folders of pictures from disk, plus images you "published" from a project canvas. Today its two screens (`GalleryView`, `GalleryDock`) are **never shown** — the code exists but nothing mounts it. Its data was folded into the Library (chapter 11). I explain what it does, what is still reachable, and what is dead, honestly.
3. **Settings** is one page with five boxes (two word-list cards plus three blocks) that hold four kinds of setting: the left/right "extra words" lists used by the Documents tab, a factory-reset button, rebindable keyboard shortcuts, and three Library hygiene buttons.

---

## 2. Words you need to know first

- **component** — a function that returns a piece of screen (React UI). Example: `PromptsView`.
- **prop** — an input passed into a component, like a function argument. Example: `<Thumb img={...} />`.
- **state** — data that can change while the app runs. When it changes, React redraws the parts of the screen that use it.
- **hook** — a special function you call inside a component to get state or run side effects. Names start with `use`. Example: `useState`, `useEffect`, `usePrompts`.
- **zustand** — a tiny library that keeps app data in one JavaScript object (a "store") and lets components subscribe to just the slice they need. `create<...>((set, get) => ({...}))` builds a store. `useX((s) => s.field)` is a **selector** (a function that picks one piece). `useX.getState()` reads the whole store outside of React.
- **subscribe** — "tell me when this piece changes". A component that calls `usePrompts((s) => s.prompts)` re-renders only when `prompts` changes.
- **store** — in this chapter, a zustand store (`usePrompts`, `useGallery`, `useApp`, `useDocs`, `useKeymap`, `canvasStore`).
- **IndexedDB** — the browser's built-in database. It stores JavaScript objects and binary data on disk, per app. It survives restarts. It is **asynchronous** (you wait for a Promise).
- **idb** — a small library that wraps IndexedDB in Promises: `openDB(name, version, { upgrade })`, `db.put(store, value)`, `db.getAll(store)`, `db.delete(store, key)`.
- **object store** — a "table" inside one IndexedDB database. `keyPath: "id"` means the record's own `id` field is the key.
- **blob** — a chunk of binary bytes with a MIME type (e.g. `image/png`). `File` is a `Blob` with a name.
- **blob store / blob key** — in this app, the `posters` object store inside the `broll-canvas` IndexedDB database, reached through `getStorage().getPoster / setPoster / deletePoster` ([storage.ts:23-25](../../src/storage/storage.ts#L23)). A *blob key* is the string name of one stored blob, e.g. `promptimg:pimg_abc`. Chapter 04/08 own the store.
- **poster** — the app's word for a small stored image (a thumbnail or a still). `posterKey` is the key of that image in the blob store.
- **object URL** — a temporary `blob:` URL that a browser makes from a Blob so an `<img>` can show it. `posterUrls.ts` caches key → object URL ([posterUrls.ts](../../src/media/posterUrls.ts)). `usePosterUrl(key)` is the hook that gives you the URL; `getPosterUrl` loads it; `peekPosterUrl` only looks in the cache; `primePosterUrl` puts a fresh blob into the cache without a storage read.
- **adapter** — an object that hides *where* data is stored behind a fixed set of functions. `StorageAdapter` ([storage.ts:15](../../src/storage/storage.ts#L15)) is one.
- **Tauri** — the desktop shell (chapter 03). The UI runs inside a **webview** (an embedded browser; on Windows it is **WebView2**, which is Chromium). Tauri **plugins** give the web page access to native things: `@tauri-apps/plugin-dialog` (file-open dialogs), `@tauri-apps/plugin-fs` (read files/folders).
- **`isTauri`** — `"__TAURI_INTERNALS__" in window` ([platform.ts:18](../../src/platform/platform.ts#L18)). True inside the desktop app, false in a plain browser (`npm run dev` in Chrome).
- **asset protocol / `convertFileSrc`** — Tauri's way to let `<img src>` load a file from disk: it turns `C:\x.png` into a special URL. Enabled with scope `**` in [tauri.conf.json:23-26](../../src-tauri/tauri.conf.json#L23).
- **capabilities** — Tauri's permission file that says which plugin commands the page may call ([default.json](../../src-tauri/capabilities/default.json)). `fs:allow-read-file` and `fs:allow-read-dir` with path `**` are there.
- **ClipboardItem** — the browser API object used to put a *non-text* thing (like a PNG) on the clipboard.
- **ImageBitmap / `createImageBitmap`** — a decoded picture in memory. Used to learn width/height and to redraw onto a `<canvas>` element for PNG transcoding.
- **React Flow** — the library that draws the canvas (chapter 05). A **node** is a card; an **edge** is a line between cards; the **viewport** is the visible window onto the infinite canvas; `screenToFlowPosition` converts a screen pixel to a canvas coordinate.
- **`canvasStore.mutate`** — the generic "change nodes/edges" function ([canvasStore.ts:79-82](../../src/state/canvasStore.ts#L79)). It takes an **undo snapshot** by default (so Ctrl+Z can go back). `updateNodeData` patches one node's data **without** an undo snapshot ([canvasStore.ts:83-84](../../src/state/canvasStore.ts#L83)).
- **toast** — a small message that pops at the bottom for ~2.6 s (`useApp.getState().toast("...")`, [appStore.ts:185-190](../../src/state/appStore.ts#L185)).
- **overlay / modal** — a box drawn over the whole screen that you must close (the picker is one).
- **gsap** — an animation library; used here for small fades/slides. `prefers-reduced-motion` is an OS setting; the code skips animations when it is on.
- **localStorage** — a tiny synchronous key→string store in the browser. This app prefixes every key with `bcv:`.
- **dynamic import** — `import("../x").then(...)`: load a module only when needed (keeps start-up light and avoids import cycles).
- **dead code** — code that exists but no running path reaches it. I say this only after grepping for callers.
- **frame clone / start frame / end frame / ingredient** — video generators take reference images: a **start** ("first") frame, an **end** ("last") frame, or loose **ingredients**. When the app wires an image into a generator it makes a per-generator duplicate node marked `frameClone: true` (chapter 10 and [LeftPanel.tsx:1-7](../../src/panels/LeftPanel.tsx#L1)).
- **identity (of an image)** — `blobKey ?? posterKey ?? path` — the one string that says "this is the same picture" even if several nodes show it ([galleryStore.ts:231-233](../../src/gallery/galleryStore.ts#L231)).
- **primitive selector** — a zustand selector that returns a string/number instead of an array/object, so zustand's `Object.is` comparison can tell "nothing changed" and skip a re-render.

---

## 3. The big picture

```
                        TOP BAR (TopBar.tsx)   [Documents] [Canvas]   ...   [Prompts] [Library] [⚙]
                                                  │                             │               │
                   useApp.view = "docs" | "canvas" | "prompts" | "library" | "settings"  ("gallery" exists in the type, but no tab sets it)
                                                  │                             │               │
  ┌──────────────────────────────────────────┐    │     ┌──────────────────────────────┐       ┌──────────────────────────┐
  │ CANVAS (chapter 05)                      │    │     │ PROMPTS TAB  (PromptsView)   │       │ SETTINGS (SettingsView)  │
  │  ImageGenNode ──📖──┐                    │    │     │  Sidebar (covers-first list) │       │  Left / Right extra words│
  │  VideoGenNode ──📖──┤ openPromptPicker   │    │     │  Editor: title, kind,        │       │   → useDocs.extras       │
  │                     │ ({genId, kind})    │    │     │   version chips, text,       │       │  Danger zone: wipe DBs   │
  └─────────────────────┼────────────────────┘    │     │   9:16 gallery of outputs    │       │  Shortcuts → useKeymap   │
                        │                         │     └──────────────┬───────────────┘       │  Library hygiene →       │
  ┌─────────────────────┼────────────────────┐    │                    │                       │   useLibrary (lazy)      │
  │ DOCS (chapter 12)   │                    │    │                    │                       └──────────────────────────┘
  │  MasterPromptEditor ─"Library" button    │    │                    ▼
  │   openPromptPicker({mp:{docId,mpId}})    │    │         usePrompts  (zustand store)
  └─────────────────────┼────────────────────┘    │         prompts / selectedId / activeVersion / filters
                        ▼                         │                    │                 │
              useApp.promptPicker (state)         │      metadata ─────┘                 └──── image bytes
                        │                         │          ▼                                   ▼
                 PromptPicker overlay             │   IndexedDB "broll-prompts"          blob store: IndexedDB "broll-canvas"
                 (mounted in BrollCanvasApp       │   object store "prompts"             object store "posters", keys "promptimg:…"
                  AND again inside DocsView)      │   (PromptEntry records)              via getStorage().setPoster / getPoster
                        │                         │                                                 │
          click a version → pick(text)            │                                      posterUrls cache → object URLs → <img>
           ├─ genId → canvasStore.updateNodeData(genId, {prompt})
           └─ mp    → useDocs.patchMasterPrompt(docId, mpId, {text})

  Double-click an output image in the Prompts tab → canvasOut.sendPromptImageToCanvas → new "asset" node on the canvas (blobKey-backed)

  ─────────────────────────────── THE GALLERY (mostly unreachable today) ───────────────────────────────
  FlowCanvas selection menu "Make available globally" ──► useGallery.publish ──► IndexedDB "broll-gallery" ("items","roots")
                                                                                         │
                                     GalleryView (not mounted)  ◄──── reads ────┤
                                     GalleryDock (not mounted)  ◄──── reads ────┘
                                     libraryStore.migrateGalleryData: ONE-TIME copy of gallery data into the Library, then deletes "broll-gallery"
```

**Walk-through.** The top bar (chapter 06) flips one field, `useApp.view` ([appStore.ts:45](../../src/state/appStore.ts#L45)). `BrollCanvasApp` renders exactly one of `LibraryView`, `PromptsView`, `DocsView`, `SettingsView` for that value ([BrollCanvasApp.tsx:86-89](../../src/BrollCanvasApp.tsx#L86)); the canvas is always mounted but hidden with `display:none` when another view is on ([BrollCanvasApp.tsx:71](../../src/BrollCanvasApp.tsx#L71)). The Prompts tab owns a zustand store, `usePrompts`, with two homes on disk: the prompt *records* live in their own IndexedDB database `broll-prompts`, and the *image bytes* go into the shared blob store under `promptimg:` keys ([promptsStore.ts:1-6](../../src/prompts/promptsStore.ts#L1)). The picker is a separate overlay component that reads `useApp.promptPicker` to know who asked for a prompt (a generator node or a document master prompt) and writes the chosen text back to that asker.

**Analogy.** The Prompts tab is a **cookbook with photos**. Each recipe (a `PromptEntry`) has a title, a "for images" or "for videos" label, and several variations ("Human", "Objects" — like "for 2 people" / "for 6 people"). Each variation has its own text and its own photos of the finished dish. The book itself does not hold the photos; it holds *photo numbers* (`blobKey`s) that point into a photo album in the back (the blob store). The 📖 button on a generator is you **opening the cookbook at the stove**: you point at one variation and its text is poured into the pot. The Gallery was a **photo wall** in the hallway; the wall has since been taken down (nobody renders it), and its photos were moved into the Library's shelves (chapter 11). Settings is the **fuse box**: a few switches that other rooms read.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of "open the Prompts tab for the first time"

1. User clicks **Prompts** in the top bar → `setView("prompts")` ([TopBar.tsx:38](../../src/canvas/TopBar.tsx#L38)) → `useApp.view = "prompts"` ([appStore.ts:157](../../src/state/appStore.ts#L157)).
2. `BrollCanvasApp` renders `<PromptsView />` ([BrollCanvasApp.tsx:87](../../src/BrollCanvasApp.tsx#L87)).
3. `PromptsView` runs a `useEffect` that calls `usePrompts.init()` ([PromptsView.tsx:388-392](../../src/prompts/PromptsView.tsx#L388)). This is **async**.
4. `init` returns at once if `ready` is already true ([promptsStore.ts:118](../../src/prompts/promptsStore.ts#L118)). Otherwise it opens (or creates) the IndexedDB database `broll-prompts` with one object store `prompts` keyed by `id` ([promptsStore.ts:20-29](../../src/prompts/promptsStore.ts#L20)), reads **all** records with `getAll` ([promptsStore.ts:120](../../src/prompts/promptsStore.ts#L120)), builds a `Record<string, PromptEntry>` map, and — for every image of every version — fires `getPosterUrl(img.blobKey)` *without waiting* ([promptsStore.ts:124](../../src/prompts/promptsStore.ts#L124)). That warms the object-URL cache so covers appear quickly.
5. `set({ ready: true, prompts: map })` ([promptsStore.ts:126](../../src/prompts/promptsStore.ts#L126)) → every component subscribed to `prompts` re-renders: the `Sidebar` lists cards, the `Editor` shows the empty state ("Your prompt recipes, with receipts") because `selectedId` is `null` ([PromptsView.tsx:306-313](../../src/prompts/PromptsView.tsx#L306)).

Nothing is saved and nothing is undoable here; it is a pure read.

### 4.2 Life of "New prompt"

1. User clicks **New prompt** ([PromptsView.tsx:90](../../src/prompts/PromptsView.tsx#L90)) → `usePrompts.getState().createPrompt()`.
2. `createPrompt(kind = "image")` ([promptsStore.ts:129-149](../../src/prompts/promptsStore.ts#L129)) makes a `PromptEntry` with id `prompt_…` (from `newId`, [ids.ts:2](../../src/utils/ids.ts#L2)), title `"New prompt"`, and **two** starter versions `"Human"` and `"Objects"` with empty text and no images.
3. It writes the entry into `prompts`, sets `selectedId` to it, and sets `activeVersion[id]` to the first version's id ([promptsStore.ts:142-146](../../src/prompts/promptsStore.ts#L142)).
4. `persist(id)` ([promptsStore.ts:89-92](../../src/prompts/promptsStore.ts#L89)) → `db.put("prompts", entry)` — async, fire-and-forget (`void`). **Saved.**
5. React: the sidebar shows a slim one-line card (no images yet, [PromptsView.tsx:46-59](../../src/prompts/PromptsView.tsx#L46)); the editor pane fades in via gsap ([PromptsView.tsx:299-304](../../src/prompts/PromptsView.tsx#L299)).

Not undoable (the Prompts tab has no undo; only the canvas has history).

### 4.3 Life of "add example images to a version" (the file dialog path)

1. User clicks the dashed **+** tile ([PromptsView.tsx:251-260](../../src/prompts/PromptsView.tsx#L251)) → `usePrompts.getState().addImages(prompt.id, versionId)`; when the Promise resolves the gallery expands (`setExpanded(true)`).
2. `addImages` ([promptsStore.ts:206-244](../../src/prompts/promptsStore.ts#L206)) branches on `isTauri`:
   - **Desktop:** `openDialog({ multiple: true, title: "Add example images", filters: [png/jpg/jpeg/webp] })` from `@tauri-apps/plugin-dialog` ([promptsStore.ts:209-213](../../src/prompts/promptsStore.ts#L209)) → array of absolute paths. For each path, `readFile(path)` from `@tauri-apps/plugin-fs` ([promptsStore.ts:216](../../src/prompts/promptsStore.ts#L216)) returns raw bytes (`Uint8Array`); the MIME type is guessed from the extension ([promptsStore.ts:217-218](../../src/prompts/promptsStore.ts#L217)); a `Blob` is built. (The capability file allows `fs:allow-read-file` on `**`, [default.json:86](../../src-tauri/capabilities/default.json#L86).)
   - **Browser:** a hidden `<input type="file" accept="image/*" multiple>` is created and clicked; the chosen `File`s are used as Blobs ([promptsStore.ts:222-230](../../src/prompts/promptsStore.ts#L222)).
3. If nothing was picked, return ([promptsStore.ts:232](../../src/prompts/promptsStore.ts#L232)).
4. For each blob, **sequentially** (`await` in a `for` loop): make id `pimg_…`, key `promptimg:${id}`; `getStorage().setPoster(blobKey, blob)` writes the bytes into the `posters` store of `broll-canvas` ([promptsStore.ts:238](../../src/prompts/promptsStore.ts#L238), [storage.ts:85-89](../../src/storage/storage.ts#L85)); `primePosterUrl(blobKey, blob)` puts an object URL into the cache immediately ([promptsStore.ts:239](../../src/prompts/promptsStore.ts#L239)); `imageDims(blob)` decodes it with `createImageBitmap` to learn width/height ([promptsStore.ts:31-40](../../src/prompts/promptsStore.ts#L31)); a `PromptImage { id, blobKey, width, height, addedAt }` is pushed.
5. `patchVersion(...)` appends the new images to that version, bumps `updatedAt`, `set`s the store and `persist`s the prompt record ([promptsStore.ts:242](../../src/prompts/promptsStore.ts#L242), [promptsStore.ts:94-108](../../src/prompts/promptsStore.ts#L94)). **Two saves happened:** bytes in `broll-canvas/posters`, metadata in `broll-prompts/prompts`.
6. Toast "Added N image(s)" ([promptsStore.ts:243](../../src/prompts/promptsStore.ts#L243)).
7. React: the sidebar card flips from slim to the cover card (up to 3 exact 9:16 tiles + "+N", [PromptsView.tsx:42-44](../../src/prompts/PromptsView.tsx#L42)); the editor's stack button shows the newest 3 fanned out ([PromptsView.tsx:244](../../src/prompts/PromptsView.tsx#L244)); the expanded grid shows every tile at 9:16 (`.pr-tile { aspect-ratio: 9 / 16 }`, [styles.css:1041](../../src/styles.css#L1041)).

### 4.4 Life of "double-click an output image → it lands on the canvas"

1. User double-clicks a tile → `sendPromptImageToCanvas(img, prompt.title)` ([PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184)).
2. [canvasOut.ts:12-43](../../src/prompts/canvasOut.ts#L12): get the React Flow instance with `getRf()` ([rfInstance.ts:13](../../src/canvas/rfInstance.ts#L13)); compute the canvas coordinate under the **screen center** with `rf.screenToFlowPosition({ x: innerWidth/2, y: innerHeight/2 })` (fallback `{0,0}` if the canvas has not mounted yet).
3. `canvasStore.getState().mutate(draft => ...)` — **with** an undo snapshot (default) → **undoable on the canvas**. The draft: deselect every node, then append one new node. The exact shape ([canvasOut.ts:21-37](../../src/prompts/canvasOut.ts#L21)):

   ```ts
   {
     id: newId("asset"),                 // "asset_<time36>_<rand>"
     type: "asset",
     position: { x: center.x - 88, y: center.y - 155 },   // centers a ~176×310 card
     selected: true,
     data: {
       path: "",                         // no file on disk — bytes are in the blob store
       blobKey: img.blobKey,             // "promptimg:pimg_…"
       posterKey: img.blobKey,           // same key doubles as the card's poster
       name: promptTitle,
       kind: "image",
       status: "ready",
       width: img.width, height: img.height,
       origin: "uploaded",               // shows the "uploaded" badge on the card
     },
   }
   ```
   `AssetNode` shows it through `usePosterUrl(d.posterKey ?? d.blobKey)` because `status === "ready"` ([AssetNode.tsx:30](../../src/canvas/nodes/AssetNode.tsx#L30)). The `AssetNodeData.blobKey` field exists precisely for this ("blob-store key when the bytes live in storage (e.g. prompt images)", [types.ts:121-122](../../src/types.ts#L121)).
4. `useApp.getState().setView("canvas")` and toast "Copied to canvas" ([canvasOut.ts:41-42](../../src/prompts/canvasOut.ts#L41)).
5. `mutate` bumps `rev`, so the controller's autosave writes the canvas document (chapter 04). **Saved** (as part of the canvas).

### 4.5 Life of "copy an output image as PNG"

1. Hover a tile, click the clipboard icon ([PromptsView.tsx:188-197](../../src/prompts/PromptsView.tsx#L188)); `e.stopPropagation()` so the tile's double-click does not fire.
2. `copyImageToClipboard(blobKey)` ([promptsStore.ts:43-61](../../src/prompts/promptsStore.ts#L43)): read the blob back from storage (`getStorage().getPoster`), decode it (`createImageBitmap`), draw it onto an off-screen `<canvas>` element, `canvas.toBlob(..., "image/png")` to **transcode to PNG** (comment: "Chromium clipboards want PNG — transcode whatever we stored", [promptsStore.ts:42](../../src/prompts/promptsStore.ts#L42)), then `navigator.clipboard.write([new ClipboardItem({ "image/png": png })])`.
3. Returns `true/false`; the tile toasts "Image copied" or "Couldn't copy image". Nothing is saved.

### 4.6 Life of "📖 on a generator → pick a version"

1. On an image generator, the pill button with `<BookOpen>` ([ImageGenNode.tsx:163-170](../../src/canvas/nodes/ImageGenNode.tsx#L163)) calls `useApp.getState().openPromptPicker({ genId: id, kind: "image" })` ([ImageGenNode.tsx:167](../../src/canvas/nodes/ImageGenNode.tsx#L167)). The video generator does the same with `kind: "video"` ([VideoGenNode.tsx:217-224](../../src/canvas/nodes/VideoGenNode.tsx#L217), [VideoGenNode.tsx:221](../../src/canvas/nodes/VideoGenNode.tsx#L221)). Both stop pointer-down/click propagation so React Flow does not start a drag or selection.
2. `openPromptPicker` just stores the object in `useApp.promptPicker` ([appStore.ts:158](../../src/state/appStore.ts#L158)). Its type is a **union** ([appStore.ts:47-50](../../src/state/appStore.ts#L47)):
   ```ts
   | { genId: string; kind: "image" | "video" }                    // a generator asked
   | { mp: { docId: string; mpId: string }; kind: "image" | "video" } // a document master prompt asked
   | null                                                            // closed
   ```
3. `PromptPicker` (always mounted, [BrollCanvasApp.tsx:90](../../src/BrollCanvasApp.tsx#L90)) subscribes to `promptPicker` ([PromptPicker.tsx:61](../../src/prompts/PromptPicker.tsx#L61)). When it becomes non-null, the effect ([PromptPicker.tsx:69-78](../../src/prompts/PromptPicker.tsx#L69)) calls `init()` (in case the Prompts tab was never opened), clears the search, clears the version filter, **pre-sets the kind chip to the asker's medium** (`setKind(picker.kind)` — comment "generators open pre-filtered to their medium"), and plays a small gsap pop-in.
4. The list is `searchPrompts(Object.values(prompts), { query, kind })` ([PromptPicker.tsx:82](../../src/prompts/PromptPicker.tsx#L82)); each `Row` shows up to 3 covers at true 9:16 (`.prp-cover { aspect-ratio: 9 / 16 }`, [styles.css:1071](../../src/styles.css#L1071)) and one button per version ([PromptPicker.tsx:49-54](../../src/prompts/PromptPicker.tsx#L49)).
5. Click a version → `onPick(v.text)` → `pick(text)` ([PromptPicker.tsx:91-102](../../src/prompts/PromptPicker.tsx#L91)):
   - If `"mp" in picker` → dynamic `import("../docs/docsStore")` then `useDocs.getState().patchMasterPrompt(docId, mpId, { text })` (chapter 12; persisted into `broll-docs`).
   - Else → `canvasStore.getState().updateNodeData(picker.genId, { prompt: text })` ([PromptPicker.tsx:98](../../src/prompts/PromptPicker.tsx#L98)). **No undo snapshot** (that is what `updateNodeData` means, [canvasStore.ts:83](../../src/state/canvasStore.ts#L83)); `rev` bumps so autosave runs.
   - Toast "Prompt applied", then `closePromptPicker()` → `promptPicker = null` → the overlay unmounts (`if (!picker) return null`, [PromptPicker.tsx:80](../../src/prompts/PromptPicker.tsx#L80)).
6. Clicking the dark backdrop itself (`e.target === e.currentTarget`) or pressing Escape in the search box closes it ([PromptPicker.tsx:105](../../src/prompts/PromptPicker.tsx#L105), [PromptPicker.tsx:115](../../src/prompts/PromptPicker.tsx#L115)).

### 4.7 Life of "Library button on a document's master prompt"

Same as 4.6 but the asker is a document: `openPromptPicker({ mp: { docId, mpId }, kind: "video" })` ([DocsView.tsx:751](../../src/docs/DocsView.tsx#L751)). Note `DocsView` **also** renders its own `<PromptPicker />` ([DocsView.tsx:894](../../src/docs/DocsView.tsx#L894)) even though `BrollCanvasApp` already mounts one — see §8.

### 4.8 Life of "change a Settings extra-words list"

1. Type a word in the **Left extra words** card and press Enter → `add()` ([SettingsView.tsx:16-20](../../src/docs/SettingsView.tsx#L16)) → `commit([...words, w])` → `useDocs.getState().setExtrasSettings({ ...extras, left: next })` ([SettingsView.tsx:12-15](../../src/docs/SettingsView.tsx#L12)).
2. `setExtrasSettings` sets `extras` in the docs store and writes it to IndexedDB `broll-docs`, object store `settings`, key `"extras"` ([docsStore.ts:735-738](../../src/docs/docsStore.ts#L735)). **Saved.** Read back at boot by `useDocs.init` ([docsStore.ts:211](../../src/docs/docsStore.ts#L211), [docsStore.ts:223](../../src/docs/docsStore.ts#L223)); defaults are `DEFAULT_EXTRAS` ([docs/types.ts:99-102](../../src/docs/types.ts#L99)).
3. Who reads it: the **+** menus at each end of a line in the Documents tab (`ExtraMenu`, [DocsView.tsx:298-330](../../src/docs/DocsView.tsx#L298)) list `useDocs.extras[side]`; picking one calls `addExtra` ([docsStore.ts:478](../../src/docs/docsStore.ts#L478)), which appends to the line's `leftExtras`/`rightExtras`; the word count includes them ([docsCore.ts:103](../../src/docs/docsCore.ts#L103)). Chapter 12 owns that side.

### 4.9 Life of "rebind a shortcut"

1. Click a key field in the **Shortcuts** card; press a combo. `KeyRow.onKeyDown` ([SettingsView.tsx:124-132](../../src/docs/SettingsView.tsx#L124)) calls `e.preventDefault()`; Backspace → `useKeymap.getState().setKey(id, null)` (reset to default); anything else → `comboFromEvent(e)` builds a string like `"Ctrl+Shift+Space"` ([keymap.ts:280-289](../../src/shortcuts/keymap.ts#L280)) and `setKey(id, combo)`.
2. `setKey` updates `overrides` and writes the whole map to `localStorage["bcv:keys"]` ([keymap.ts:258-265](../../src/shortcuts/keymap.ts#L258)). **Saved** (localStorage, synchronous).
3. Consumers call `matchesKey(e, actionId)` at event time ([keymap.ts:292-304](../../src/shortcuts/keymap.ts#L292)): canvas copy/paste/delete in `useShortcuts` ([useShortcuts.ts:46-67](../../src/shortcuts/useShortcuts.ts#L46)), and the video editor keys (`editor.*`) in `Fullscreen.tsx` ([Fullscreen.tsx:32-57](../../src/media/Fullscreen.tsx#L32)) and `LibraryView.tsx` ([LibraryView.tsx:969-992](../../src/library/LibraryView.tsx#L969)). Chapter 15 owns the keymap.

### 4.10 Life of "Factory reset"

1. Two `window.confirm` dialogs ([SettingsView.tsx:70-71](../../src/docs/SettingsView.tsx#L70)). Either "Cancel" aborts.
2. Every `localStorage` key starting with `bcv:` is removed ([SettingsView.tsx:72](../../src/docs/SettingsView.tsx#L72)) — shortcuts, tile sizes, inspector widths, `bcv:galleryMigrated`, engine mode, terminal-open, lines-nav.
3. `indexedDB.deleteDatabase` for `broll-canvas`, `broll-library`, `broll-projects`, `broll-docs`, `broll-gallery` ([SettingsView.tsx:74](../../src/docs/SettingsView.tsx#L74)). Each request resolves on success, error **or blocked** ([SettingsView.tsx:77](../../src/docs/SettingsView.tsx#L77)). Because the app keeps connections open, "blocked" is the normal outcome; my reading is that the deletion completes when the page reloads and the connections close.
4. `location.reload()` ([SettingsView.tsx:80](../../src/docs/SettingsView.tsx#L80)).
5. **Not** deleted: `broll-prompts`. See §8 for what that means.

---

## 5. File by file

### 5.1 `src/prompts/types.ts` — the data model

**Purpose:** the shapes of a prompt record. The header comment states the design goal: "the art style a prompt produces matters more than its words" ([types.ts:1-7](../../src/prompts/types.ts#L1)).

| Export | Kind | Meaning |
|---|---|---|
| `PromptKind` ([L9](../../src/prompts/types.ts#L9)) | type | `"image" \| "video"` — what kind of model this prompt is for. |
| `PromptImage` ([L11-18](../../src/prompts/types.ts#L11)) | interface | one example output. `id` (`pimg_…`), `blobKey` ("bytes live in the shared blob store under this key"), optional `width`/`height` (pixels, learned at import), `addedAt` (ms timestamp). |
| `PromptVersion` ([L20-25](../../src/prompts/types.ts#L20)) | interface | `id` (`ver_…`), `name` ("Human", "Objects", "Version 3", or user-typed), `text` (the prompt text), `images: PromptImage[]`. |
| `PromptEntry` ([L27-34](../../src/prompts/types.ts#L27)) | interface | the record stored in IndexedDB: `id` (`prompt_…`), `title`, `kind`, `versions` (always ≥ 1), `createdAt`, `updatedAt`. |
| `DEFAULT_VERSION_NAMES` ([L36](../../src/prompts/types.ts#L36)) | const | `["Human", "Objects"]` — used by `nextVersionName`. |
| `PromptFilters` ([L38-41](../../src/prompts/types.ts#L38)) | interface | `query: string`, `kind: "all" \| PromptKind` — the sidebar's search + chip state. |

**Design note.** Every field is plain JSON (strings, numbers, arrays). That is why a whole `PromptEntry` can be `put` into IndexedDB as-is and `getAll`-ed back with no (de)serialization code. Images are referenced by key, never embedded — so a prompt record stays tiny even with 50 screenshots attached.

### 5.2 `src/prompts/promptsCore.ts` — pure helpers (tested)

**Purpose:** logic with no React and no storage, so it can be unit-tested in Node ([promptsCore.ts:1](../../src/prompts/promptsCore.ts#L1)).

| Export | What it does | Callers |
|---|---|---|
| `nextVersionName(existing)` ([L5-12](../../src/prompts/promptsCore.ts#L5)) | returns the first of `"Human"`, `"Objects"` not yet used; else `"Version N"` where N starts at `existing.length + 1` and climbs until unused. | `addVersion` in promptsStore ([L178](../../src/prompts/promptsStore.ts#L178)) |
| `searchPrompts(prompts, f)` ([L15-25](../../src/prompts/promptsCore.ts#L15)) | keeps prompts whose `kind` matches (unless `"all"`) and whose title + every version name + every version text (joined, lower-cased) contains the trimmed lower-cased query; sorts **newest `updatedAt` first**. | `Sidebar` ([PromptsView.tsx:87](../../src/prompts/PromptsView.tsx#L87)), `PromptPicker` ([PromptPicker.tsx:82](../../src/prompts/PromptPicker.tsx#L82)) |
| `coverImages(p, max)` ([L28-30](../../src/prompts/promptsCore.ts#L28)) | flattens all versions' images in version order and takes the first `max`. | `SideCard` ([PromptsView.tsx:42](../../src/prompts/PromptsView.tsx#L42)), picker `Row` ([PromptPicker.tsx:31](../../src/prompts/PromptPicker.tsx#L31)) |

**Gotcha:** the comment on `coverImages` says "newest version order preserved" but the code is plain `versions.flatMap(...)`, i.e. *array* order (first version first). There is no date sort inside. Covers therefore come from "Human" before "Objects".

### 5.3 `src/prompts/promptsStore.ts` — state + persistence

**Purpose:** the `usePrompts` zustand store, its IndexedDB, and the clipboard helper.

**Module-level pieces**

- `getDb()` ([L19-29](../../src/prompts/promptsStore.ts#L19)) — lazily opens IndexedDB **`broll-prompts`**, version 1, one object store **`prompts`** with `keyPath: "id"`. The Promise is cached in `db` so the database is opened once.
- `imageDims(blob)` ([L31-40](../../src/prompts/promptsStore.ts#L31)) — `createImageBitmap` → `{width,height}`; swallows errors and returns `{}`.
- `copyImageToClipboard(blobKey)` ([L43-61](../../src/prompts/promptsStore.ts#L43)) — exported; see trace 4.5. Called only by `ImageTile` in PromptsView.

**State fields** (`PromptsState`, [L63-86](../../src/prompts/promptsStore.ts#L63))

| Field | Type | Persisted? | Meaning |
|---|---|---|---|
| `ready` | boolean | no | `init` finished once. |
| `prompts` | `Record<string, PromptEntry>` | yes (`broll-prompts/prompts`) | all prompts by id. |
| `selectedId` | `string \| null` | no | which prompt the editor shows. |
| `activeVersion` | `Record<promptId, versionId>` | no ("ui memory") | which version chip is active per prompt. After a restart the editor falls back to the first version ([PromptsView.tsx:315](../../src/prompts/PromptsView.tsx#L315)). |
| `filters` | `PromptFilters` | no | sidebar search + kind chip. |

**Actions**

| Action | Lines | What it does | Saves? |
|---|---|---|---|
| `init()` | [117-127](../../src/prompts/promptsStore.ts#L117) | load all, warm poster URLs, `ready=true`. Idempotent. | read only |
| `createPrompt(kind="image")` | [129-149](../../src/prompts/promptsStore.ts#L129) | new entry with "Human"+"Objects"; selects it; returns id. | yes |
| `deletePrompt(id)` | [151-161](../../src/prompts/promptsStore.ts#L151) | for every image of every version → `getStorage().deletePoster?.(blobKey)` (bytes gone), remove from map, clear `selectedId` if it pointed here, `db.delete`. | yes |
| `updatePrompt(id, patch)` | [163-168](../../src/prompts/promptsStore.ts#L163) | shallow-merge + `updatedAt = now`; persist. Used for title, kind, and the versions array. | yes |
| `select(id)` | [170](../../src/prompts/promptsStore.ts#L170) | set `selectedId`. | no |
| `setFilters(patch)` | [171](../../src/prompts/promptsStore.ts#L171) | merge into `filters`. | no |
| `addVersion(promptId)` | [173-184](../../src/prompts/promptsStore.ts#L173) | new version named by `nextVersionName`, appended via `updatePrompt`; becomes active. | yes |
| `renameVersion(promptId, versionId, name)` | [186-187](../../src/prompts/promptsStore.ts#L186) | `patchVersion`; empty names are ignored (`name.trim() \|\| v.name`). | yes |
| `deleteVersion(promptId, versionId)` | [189-198](../../src/prompts/promptsStore.ts#L189) | refuses if only one version left ("always keep one"); deletes its image blobs; removes it; makes another version active. | yes |
| `setVersionText(promptId, versionId, text)` | [200-201](../../src/prompts/promptsStore.ts#L200) | `patchVersion`. Called on **every keystroke** of the textarea → one IndexedDB `put` per keystroke (no debounce). | yes |
| `setActiveVersion(promptId, versionId)` | [203-204](../../src/prompts/promptsStore.ts#L203) | UI memory only. | no |
| `addImages(promptId, versionId)` | [206-244](../../src/prompts/promptsStore.ts#L206) | trace 4.3. | yes (2 places) |
| `removeImage(promptId, versionId, imageId)` | [246-251](../../src/prompts/promptsStore.ts#L246) | delete blob, drop from version. | yes |

**Internal helpers inside `create`:** `persist(id)` ([L89-92](../../src/prompts/promptsStore.ts#L89)) writes the *current* record of that id (whole record, not a diff). `patchVersion(promptId, versionId, fn)` ([L94-108](../../src/prompts/promptsStore.ts#L94)) maps over versions, applies `fn` to the matching one, bumps `updatedAt`, sets and persists.

**Gotchas**

- Writes are fire-and-forget (`void getDb().then(...)`). If the app closes a few ms after a keystroke, the last `put` may not have landed. Nothing awaits or reports errors.
- `deletePoster?.()` uses optional chaining although `deletePoster` is required on `StorageAdapter` ([storage.ts:25](../../src/storage/storage.ts#L25)). Harmless defensive code (my reading: guards a future adapter that lacks it).
- The image bytes live in the **canvas** database (`broll-canvas` → `posters`). So prompts straddle two databases. See §8 (factory reset).

### 5.4 `src/prompts/PromptsView.tsx` — the tab

**Purpose:** the full Prompts screen: sidebar index + editor. Header comment: "covers first, words second — because you hunt for an art style with your eyes, not by reading" ([PromptsView.tsx:1-9](../../src/prompts/PromptsView.tsx#L1)).

Exports: `PromptsView` ([L388-399](../../src/prompts/PromptsView.tsx#L388)) and `PROMPTS_ICON = BookOpen` ([L401](../../src/prompts/PromptsView.tsx#L401)). I found **no importer** of `PROMPTS_ICON` (TopBar imports `BookOpen` from lucide directly) — it looks unused.

Internal components, top to bottom:

| Component | Lines | Job |
|---|---|---|
| `reducedMotion()` | [30-31](../../src/prompts/PromptsView.tsx#L30) | `matchMedia("(prefers-reduced-motion: reduce)")` check; gsap is skipped when true. |
| `Thumb` | [33-36](../../src/prompts/PromptsView.tsx#L33) | `usePosterUrl(img.blobKey)` → `<img loading="lazy" decoding="async">` or a dark placeholder `pr-thumb-empty`. |
| `SideCard` | [40-82](../../src/prompts/PromptsView.tsx#L40) | one sidebar row. Subscribes to `selectedId === prompt.id` (a boolean selector, so other cards do not re-render when the selection moves). `coverImages(prompt, 99)` → first 3 as exact 9:16 tiles (`.pr-cover { aspect-ratio: 9/16; object-fit: cover }`, [styles.css:966](../../src/styles.css#L966)) on top of a blurred big copy (`pr-cover-bg`), plus `+N` ([L74](../../src/prompts/PromptsView.tsx#L74)). Prompts without images render a **slim one-line row** instead ("not a giant box", [L46-59](../../src/prompts/PromptsView.tsx#L46)). |
| `Sidebar` | [84-118](../../src/prompts/PromptsView.tsx#L84) | New prompt button, search input bound to `filters.query`, three kind chips (`facet-chip`), and the list from `searchPrompts`. Empty note when nothing matches. Width 300px (`.pr-sidebar`, [styles.css:946](../../src/styles.css#L946)). |
| `VersionChip` | [122-175](../../src/prompts/PromptsView.tsx#L122) | one pill per version. Click → `setActiveVersion`; **double-click → inline rename input** (local `editing` state; Enter blurs, Escape cancels, blur commits via `renameVersion`). A small `×` (`pr-ver-x`, shown on hover) deletes the version when `deletable` (more than one version). |
| `ImageTile` | [177-211](../../src/prompts/PromptsView.tsx#L177) | one 9:16 tile in the expanded grid; double-click → canvas; hover actions: clipboard copy, remove. |
| `Gallery` | [213-290](../../src/prompts/PromptsView.tsx#L213) | the "Example outputs (N)" section. Local `expanded` state resets when the `${prompt.id}:${versionId}` key changes ([L227](../../src/prompts/PromptsView.tsx#L227)). A dashed **+** tile (`pr-add-tile`), a **stack** button showing the newest 3 images fanned by 7px steps ([L269-273](../../src/prompts/PromptsView.tsx#L269)) with a count badge, and — when expanded — the `pr-expand` grid of `ImageTile`s. gsap animates height open/closed ([L229-242](../../src/prompts/PromptsView.tsx#L229)). |
| `Editor` | [292-386](../../src/prompts/PromptsView.tsx#L292) | reads the selected prompt with a selector that returns the entry (`s.prompts[s.selectedId]`); empty state when none. Resolves the active version (`activeMap[prompt.id]` or the first). Title input → `updatePrompt({title})` per keystroke; Image/Video `view-switch` → `updatePrompt({kind})`; Delete → `confirm` then `deletePrompt`; version row of `VersionChip`s + "+ version"; textarea → `setVersionText` per keystroke; **Copy prompt** → `navigator.clipboard.writeText(version.text)` with a 1.4 s "Copied" check state ([L318-324](../../src/prompts/PromptsView.tsx#L318)). |
| `PromptsView` | [388-399](../../src/prompts/PromptsView.tsx#L388) | calls `init()` once; renders `library-view` wrapper with `Sidebar` + `Editor`. It reuses the Library's layout classes (`library-view`, `lib-sidebar`, `lib-add`, `lib-note`, `lib-empty`) so the tab looks like the Library tab. |

**Gotcha:** `Editor` uses `const s = usePrompts.getState;` ([L316](../../src/prompts/PromptsView.tsx#L316)) and then `s().updatePrompt(...)` — calling store actions through `getState()` inside handlers avoids subscribing the component to the actions themselves. That is the pattern everywhere in this file (`usePrompts.getState().select(...)`).

### 5.5 `src/prompts/PromptPicker.tsx` — the picker overlay

**Purpose:** "Text AND look side by side" ([PromptPicker.tsx:1-6](../../src/prompts/PromptPicker.tsx#L1)). Export: `PromptPicker` ([L60-148](../../src/prompts/PromptPicker.tsx#L60)).

- `Cover` ([L17-20](../../src/prompts/PromptPicker.tsx#L17)) — same idea as `Thumb`.
- `Row` ([L22-58](../../src/prompts/PromptPicker.tsx#L22)) — `coverImages(prompt, 3)` on the left (`prp-covers`; "no images" text if none), title with a kind icon, then **one button per version** whose `<p>` shows the text or "(empty)". If a `versionFilter` is set (e.g. "Human"), only versions with that exact name are listed; a row with zero matching versions renders `null`.
- `PromptPicker` — local state `query`, `kind` (starts `"image"`, overwritten from `picker.kind` on open), `versionFilter`. `versionNames` ([L84-89](../../src/prompts/PromptPicker.tsx#L84)) is the set of all version names in use, sorted "Human" first, "Objects" second, then alphabetical, capped at 6 — rendered as dashed `facet-chip cat` toggles ([L123-132](../../src/prompts/PromptPicker.tsx#L123)). The `pick` function is explained in trace 4.6.

**Who opens it:** `ImageGenNode` ([L167](../../src/canvas/nodes/ImageGenNode.tsx#L167)), `VideoGenNode` ([L221](../../src/canvas/nodes/VideoGenNode.tsx#L221)), `DocsView` master-prompt editor ([L751](../../src/docs/DocsView.tsx#L751)). **Who mounts it:** `BrollCanvasApp` ([L90](../../src/BrollCanvasApp.tsx#L90)) and `DocsView` ([L894](../../src/docs/DocsView.tsx#L894)).

**Gotcha:** the picker does not know *which* version will suit the generator; it always pastes the whole version text and **replaces** the generator's current prompt (`{ prompt: text }`), it does not append.

### 5.6 `src/prompts/canvasOut.ts` — Prompts → canvas

**Purpose:** one function, `sendPromptImageToCanvas(img, promptTitle)` ([L12-43](../../src/prompts/canvasOut.ts#L12)), described in trace 4.4. Header: "drops it onto the current canvas as a blob-backed image card at the viewport center, selected and ready to wire into a generator" ([L1-5](../../src/prompts/canvasOut.ts#L1)). Only caller: `ImageTile` ([PromptsView.tsx:184](../../src/prompts/PromptsView.tsx#L184)).

Note that the new node carries **no `width`/`height` on the node object itself** (only inside `data`), unlike `GalleryDock.addToCanvas` which sets node `width`/`height` from `nodeSizeFor`. How an asset card sizes itself from `data.width/height` is chapter 05/07's business.

### 5.7 `src/gallery/galleryStore.ts` — the Gallery store

**Purpose:** "the image-side sibling of the b-roll Library" ([galleryStore.ts:1-7](../../src/gallery/galleryStore.ts#L1)). Items come from scanned image folders and from images **published** from a project canvas. It has its own IndexedDB **`broll-gallery`** with two object stores, `items` and `roots` ([L42-50](../../src/gallery/galleryStore.ts#L42)).

**Reachability (important).** `useGallery` is read by `GalleryView` and `GalleryDock` — and **neither is mounted anywhere** (grep for `GalleryView`/`GalleryDock` outside their own files finds no importer). The only reachable entry point is `publish`, called from the canvas selection context menu "Make available globally (N images)" in `FlowCanvas` ([FlowCanvas.tsx:166-193](../../src/canvas/FlowCanvas.tsx#L166)). Two other callers exist in `NodeEditor.tsx` ([L87-104](../../src/canvas/NodeEditor.tsx#L87)) and `RightPanel.tsx` ([L338-360](../../src/panels/RightPanel.tsx#L338)) but those components are not mounted either (and `NodeEditor.tsx` does not even typecheck — see §8). Finally, `libraryStore.migrateGalleryData` ([libraryStore.ts:241-310](../../src/library/libraryStore.ts#L241)) copies gallery roots → library directories and published items → library items **once** (guarded by `localStorage["bcv:galleryMigrated"]`) and then **deletes the `broll-gallery` database** ([libraryStore.ts:305](../../src/library/libraryStore.ts#L305)). After that, a `publish` re-creates an empty `broll-gallery` and writes into it, but nothing displays it.

**Types**

| Export | Lines | Fields |
|---|---|---|
| `GalleryRoot` | [17-21](../../src/gallery/galleryStore.ts#L17) | `id` (`groot_…`), `path` (absolute folder), `name` (last path segment). |
| `GalleryItem` | [23-36](../../src/gallery/galleryStore.ts#L23) | `id` (`gimg_…`), `name`, `source` = `{kind:"fs", rootId, absPath}` **or** `{kind:"published", projectId, projectName, blobKey?, posterKey?}`, `liked?`, `tags: string[]`, `category?`, `width?`, `height?`, `addedAt`. |
| `CanvasImage` | [218-229](../../src/gallery/galleryStore.ts#L218) | a deduped image currently on the canvas: `nodeId` (a representative node), `identity`, `name`, `blobKey?`, `posterKey?`, `path?`, `liked?`, `startUses` ("how many video gens use this image as their START frame"). |

**State + actions** (`GalleryState`, [L64-83](../../src/gallery/galleryStore.ts#L64); store at [L85](../../src/gallery/galleryStore.ts#L85))

| Member | Lines | What it does |
|---|---|---|
| `ready`, `items`, `roots` | — | loaded flag; items by id; folder list. |
| `init()` | [93-100](../../src/gallery/galleryStore.ts#L93) | `getAll("items")`, `getAll("roots")`. Idempotent. |
| `addRoot()` | [102-110](../../src/gallery/galleryStore.ts#L102) | desktop only: folder dialog (`openDialog({ directory: true })`), save a `GalleryRoot`, then `rescan()`. |
| `rescan()` | [112-153](../../src/gallery/galleryStore.ts#L112) | desktop only. Walks every root with `walkImages` (recursive `readDir` from plugin-fs, skips dot-files, keeps `IMG_EXT` = png/jpg/jpeg/webp/gif/bmp/avif, [L38](../../src/gallery/galleryStore.ts#L38), [L53-62](../../src/gallery/galleryStore.ts#L53)); adds new files as `fs` items; removes `fs` items whose file vanished or whose root failed to read ([L143-151](../../src/gallery/galleryStore.ts#L143)); logs "scan complete" to the terminal ([L152](../../src/gallery/galleryStore.ts#L152)). Dedup key is the absolute path. |
| `toggleLike(id)` | [155-161](../../src/gallery/galleryStore.ts#L155) | flip `liked`, persist. |
| `patchItem(id, patch)` | [163-169](../../src/gallery/galleryStore.ts#L163) | limited to `tags`, `category`, `name`, `width`, `height`; persist. |
| `removeRoot(rootId)` | [171-182](../../src/gallery/galleryStore.ts#L171) | delete the root and all its `fs` items. |
| `publish(spec)` | [184-212](../../src/gallery/galleryStore.ts#L184) | dedupe rule "one publish per identity (blob) per project" — compares `(blobKey ?? posterKey)` and `projectId` ([L185-192](../../src/gallery/galleryStore.ts#L185)); creates a `published` item with `category: "From: <projectName>"` ([L204](../../src/gallery/galleryStore.ts#L204)); logs. |

**Pure helpers at the bottom** (no store access — testable):

- `imageIdentity(d)` ([L231-233](../../src/gallery/galleryStore.ts#L231)) — `blobKey ?? posterKey ?? path ?? ""`.
- `canvasImages(nodes, edges)` ([L237-273](../../src/gallery/galleryStore.ts#L237)) — every distinct image on the canvas: image assets (`type==="asset" && data.kind==="image"`) and **ready** generated images (`type==="genImage" && status==="ready"`); folds duplicates (frame clones) by identity, OR-ing `liked`; then counts edges with `data.kind==="ref" && data.slot==="first"` by the **source node's identity** ([L261-271](../../src/gallery/galleryStore.ts#L261)); liked first. Tested in [tests/batchOps.test.ts:125-148](../../tests/batchOps.test.ts#L125) ("dedupes by identity and counts start-frame uses": two nodes sharing `blobKey b1` → one entry with `startUses 2`).

### 5.8 `src/gallery/galleryMedia.ts` — URLs and sizes for gallery images

| Export | Lines | What it does | Callers |
|---|---|---|---|
| `gallerySrc(item)` | [8-11](../../src/gallery/galleryMedia.ts#L8) | `fs` item → `convertFileSrc(absPath)` in Tauri, `null` in the browser; `published` item → `peekPosterUrl(blobKey ?? posterKey)` (**sync cache peek only** — `null` until something else warmed that key). | GalleryView, GalleryDock |
| `canvasImageSrc(img)` | [13-18](../../src/gallery/galleryMedia.ts#L13) | prefer a cached poster URL; else `convertFileSrc(path)` (or raw `path` in the browser); else `null`. | GalleryDock |
| `probeImageDims(src)` | [21-28](../../src/gallery/galleryMedia.ts#L21) | loads an `Image()` just to read `naturalWidth/Height`; resolves `null` on error. | `GalleryDock.addToCanvas` |
| `nodeSizeFor(w, h)` | [31-35](../../src/gallery/galleryMedia.ts#L31) | canvas card size: **fixed 300px tall**, width by ratio clamped to 110…560; default `176×300` when unknown. | `GalleryDock.addToCanvas` |

Since GalleryView/GalleryDock are unmounted, these four functions currently have no live callers. `isTauri` is re-computed locally here and in galleryStore ([L6](../../src/gallery/galleryMedia.ts#L6), [galleryStore.ts:39](../../src/gallery/galleryStore.ts#L39)) instead of importing `platform.ts`'s — a small duplication.

### 5.9 `src/gallery/GalleryView.tsx` — the Gallery tab (not reachable)

**Purpose:** "deliberately the Library's twin, but for images" ([GalleryView.tsx:1-6](../../src/gallery/GalleryView.tsx#L1)). Export: `GalleryView` ([L21-117](../../src/gallery/GalleryView.tsx#L21)).

**Reachability:** `useApp.view` includes `"gallery"` in its type ([appStore.ts:45](../../src/state/appStore.ts#L45)), but (a) `TopBar` has no Gallery button ([TopBar.tsx:28-46](../../src/canvas/TopBar.tsx#L28)), (b) no code calls `setView("gallery")` (grep), and (c) `BrollCanvasApp` never imports or renders `GalleryView` ([BrollCanvasApp.tsx:86-89](../../src/BrollCanvasApp.tsx#L86)). **It is dead UI.** It still typechecks, so it is not flagged by the build.

What it would do if mounted:

- Left rail: title, scope `view-switch` **Global / This project** ([L57-64](../../src/gallery/GalleryView.tsx#L57)) — project scope keeps only `published` items whose `projectId` equals `useProjects.activeId` ([L44](../../src/gallery/GalleryView.tsx#L44)); search box (`matches`: every whitespace-separated part must appear in name+tags+category, [L15-19](../../src/gallery/GalleryView.tsx#L15)); chips All / ♥ Liked / one per category; the **Folders** list with remove buttons; **Add folder**, **Rescan**; a count.
- Middle: a masonry grid (`lib-grid gallery-columns`, CSS `column-width: var(--tile-w)`, [styles.css:1964](../../src/styles.css#L1964)) of `GalleryCard`s; tile width from `useTileSize("gallery", 180)` → `localStorage["bcv:tiles:gallery"]` ([SizeCtl.tsx:5-15](../../src/media/SizeCtl.tsx#L5)).
- `GalleryCard` ([L119-166](../../src/gallery/GalleryView.tsx#L119)): `<img>` with `aspect-ratio` from known dims; **on load it back-fills width/height into the item** via `patchItem` if missing ([L135-139](../../src/gallery/GalleryView.tsx#L135)); like heart; fullscreen button and double-click → `useApp.setFullscreen({kind:"image", src, name})` (chapter 06); a project label for published items.
- `GalleryDetails` ([L168-255](../../src/gallery/GalleryView.tsx#L168)): right panel (380px) with preview, Like, Fullscreen, Category input (commits on blur), tag chips + "Add a tag, press Enter", facts (Type, Size, Path/Project with a copy-path button).

Sorting: liked first, then newest ([L48](../../src/gallery/GalleryView.tsx#L48)).

**Stale CSS:** `.gallery-view`, `.gallery-bar`, `.gallery-search`, `.gallery-roots`, `.gallery-grid`, `.gallery-foot` ([styles.css:1867-1898](../../src/styles.css#L1867)) are used by **no** component (grep) — leftovers from an older layout of this view.

### 5.10 `src/canvas/GalleryDock.tsx` — the canvas image dock (not reachable)

**Purpose:** "the canvas's image dock, docked on the RIGHT and collapsed to a slim rail by default. It replaces the old S/E panel" ([GalleryDock.tsx:1-11](../../src/canvas/GalleryDock.tsx#L1)). Export: `GalleryDock` ([L100-177](../../src/canvas/GalleryDock.tsx#L100)).

**Reachability:** no file imports `GalleryDock` (grep). It reads `useApp.galleryDockOpen` ([appStore.ts:68](../../src/state/appStore.ts#L68)); the only *other* writer of that flag is the collapsed tab of `LeftPanel` ([LeftPanel.tsx:123](../../src/panels/LeftPanel.tsx#L123)) — and `LeftPanel` the component is also not mounted (only its helper functions `assignFrame`, `assignFrameFromSpec`, `FrameSpec` are imported by FlowCanvas, ToolsRail, spawnGens, GalleryDock). So `galleryDockOpen` / `setGalleryDockOpen` are dead state. The *live* replacement is the Library panel on the canvas tools rail (`ToolsRail` / `CanvasLibPanel`, [ToolsRail.tsx:1-8](../../src/canvas/ToolsRail.tsx#L1)), which offers the same right-click "Set as START/END frame / Add as ingredient" menu ([ToolsRail.tsx:146-148](../../src/canvas/ToolsRail.tsx#L146)) — chapter 06/11.

What it would do if mounted:

- Collapsed: a `gdock-tab` button with an `Images` icon that sets `galleryDockOpen=true` ([L140-146](../../src/canvas/GalleryDock.tsx#L140)).
- Open: header with a `SizeCtl` (tile width in `localStorage["bcv:tiles:gallerydock"]`, default 108) and a collapse button; a hint line; section **On this canvas** (`CanvasTile`s from `canvasImages`) and section **Gallery** (`GalleryTile`s from `useGallery.items`, liked first then newest).
- The canvas list uses a **primitive selector** ([L109-114](../../src/canvas/GalleryDock.tsx#L109)): `useCanvas` is asked for one big string (rows joined by `\u241E`, fields by `\u0001`) built from `canvasImages(nodes, edges)`; a `useMemo` splits it back into objects ([L115-133](../../src/canvas/GalleryDock.tsx#L115)). My reading of why: `canvasImages` returns a **new array each call**, so returning it straight from a selector would make zustand think the value changed on every store update and re-render (or, in zustand v5, warn about an unstable snapshot). A string compares by value, so nothing re-renders unless an image actually appeared/disappeared/changed. The same trick appears in `LeftPanel` and `NodeEditor` (`SEP`).
- `tileMenu` ([L33-52](../../src/canvas/GalleryDock.tsx#L33)) → `useApp.openCtxMenu` with 4 items: START frame, END frame (via `assignFrame(nodeId, slot)` when the image is already a node, else `assignFrameFromSpec(spec, slot)`), ingredient (`assignFrameFromSpec(spec, "ingredient")`), Add to canvas.
- `addToCanvas(spec)` ([L54-98](../../src/canvas/GalleryDock.tsx#L54)): if the spec lacks dims, `probeImageDims(canvasImageSrc(spec))` first ("learn the image's REAL dimensions first — the node then honors them"); `nodeSizeFor`; `store.snapshot()` then `mutate(..., { snapshot: false })` (one undo step); new `asset` node at the screen center with node-level `width/height` and `data { kind:"image", status:"ready", name, path, blobKey, posterKey, width, height }`. Node id uses `Math.random()` ([L76](../../src/canvas/GalleryDock.tsx#L76)) instead of `newId` — inconsistent but harmless.
- `CanvasTile` ([L179-207](../../src/canvas/GalleryDock.tsx#L179)) shows a `gdock-uses` badge with `startUses` and a fullscreen button; `GalleryTile` ([L209-217](../../src/canvas/GalleryDock.tsx#L209)) is the plain version.

### 5.11 `src/docs/SettingsView.tsx` — Settings

**Purpose:** the Settings page. The header comment ([SettingsView.tsx:1-3](../../src/docs/SettingsView.tsx#L1)) only mentions "the two extra-word menus" — it is **out of date**; the page has four cards. Export: `SettingsView` ([L51-112](../../src/docs/SettingsView.tsx#L51)); rendered by `BrollCanvasApp` when `view === "settings"` ([BrollCanvasApp.tsx:89](../../src/BrollCanvasApp.tsx#L89)), reached by the ⚙ button ([TopBar.tsx:44](../../src/canvas/TopBar.tsx#L44)).

| Card | Lines | Setting | Stored where | Who reads it |
|---|---|---|---|---|
| **Left extra words** / **Right extra words** (`WordList`, [L9-49](../../src/docs/SettingsView.tsx#L9)) | [54-63](../../src/docs/SettingsView.tsx#L54) | two string lists, `extras.left` / `extras.right`; add on Enter or **+**, remove with ×; duplicates ignored. | `useDocs.extras` → IndexedDB `broll-docs`, store `settings`, key `"extras"` ([docsStore.ts:735-738](../../src/docs/docsStore.ts#L735)); defaults `DEFAULT_EXTRAS` = left `["And","So","Listen,","Now,","Because"]`, right `["okay?","right?","you see.","and then…"]` ([docs/types.ts:99-102](../../src/docs/types.ts#L99)). | `ExtraMenu` in `DocsView` ([L298-330](../../src/docs/DocsView.tsx#L298)) — chapter 12. |
| **Danger zone** | [64-85](../../src/docs/SettingsView.tsx#L64) | Factory reset (trace 4.10). | wipes `bcv:*` localStorage + 5 IndexedDB databases. | — |
| **Shortcuts** (`KeyRow`, [L115-136](../../src/docs/SettingsView.tsx#L115)) | [86-94](../../src/docs/SettingsView.tsx#L86) | one recorder per entry of `KEY_ACTIONS` ([keymap.ts:232-243](../../src/shortcuts/keymap.ts#L232)): `canvas.delete` (D), `canvas.copy` (Ctrl+C), `canvas.paste` (Ctrl+V), `editor.playPause` (Ctrl+Space), `editor.restart` (Ctrl+Shift+Space), `editor.screenshot` (F), `editor.seekBackFrames` (ArrowLeft), `editor.seekFwdFrames` (ArrowRight), `editor.seekBack5s` (Ctrl+ArrowLeft), `editor.seekFwd5s` (Ctrl+ArrowRight). Field shows `overrides[id] ?? def`. | `useKeymap.overrides` → `localStorage["bcv:keys"]` ([keymap.ts:250-266](../../src/shortcuts/keymap.ts#L250)). | `matchesKey` callers (trace 4.9) — chapter 15. |
| **Library hygiene** | [95-109](../../src/docs/SettingsView.tsx#L95) | **Remove offline items** → `useLibrary.purgeOffline()` ([libraryStore.ts:403](../../src/library/libraryStore.ts#L403)); **Reset library** (confirm) → `resetLibrary()` ([L411](../../src/library/libraryStore.ts#L411)); **Seed 5,000 test items** (dev) → `seedFake(5000)` ([L417](../../src/library/libraryStore.ts#L417)). All three via dynamic `import("../library/libraryStore")`. | library store — chapter 11. | — |

**What is *not* here:** the per-document word-count bounds (`wordMin`/`wordMax`) live on each document, not in Settings ([docs/types.ts:86-88](../../src/docs/types.ts#L86)) — chapter 12. The engine mode (`bcv:engine-mode`) and terminal state are set elsewhere (chapter 09).

CSS: `.settings-view` is a wrapping flex row ([styles.css:1268](../../src/styles.css#L1268)); `.set-card` ([L1269](../../src/styles.css#L1269)), `.set-block` ([L1979](../../src/styles.css#L1979)), `.keys-grid` / `.key-row` / `.key-input` ([L2085-2089](../../src/styles.css#L2085)). Oddly the file lives in `src/docs/` because it started as docs-only settings.

### 5.12 The 📖 button in `ImageGenNode.tsx` / `VideoGenNode.tsx`

Both generators render a "floating settings pill" under the card (`gen-pill`). After a `pill-sep` comes an icon button titled **"Insert a prompt from your library"** with the lucide `BookOpen` icon ([ImageGenNode.tsx:163-170](../../src/canvas/nodes/ImageGenNode.tsx#L163), [VideoGenNode.tsx:217-224](../../src/canvas/nodes/VideoGenNode.tsx#L217)). Two details matter:

- `onPointerDown={(e) => e.stopPropagation()}` — React Flow starts node drags on pointer-down; stopping it keeps a click on the book from moving the card.
- `onClick` also calls `e.stopPropagation()` then `openPromptPicker({ genId: id, kind: "image" | "video" })`. `id` is the node's own id, so the picker knows which node to write into.

Everything else on those nodes is chapter 05/09.

### 5.13 `tests/prompts.test.ts`

Runs under vitest in the `node` environment ([vite.config.ts](../../vite.config.ts), `test.environment: "node"`), so it can only test the pure module `promptsCore`:

- `mk()` ([L5-16](../../tests/prompts.test.ts#L5)) builds a `PromptEntry` fixture ("Muted iPhone realism", two versions).
- **version naming** ([L18-25](../../tests/prompts.test.ts#L18)): `[]→"Human"`, `["Human"]→"Objects"`, `["Human","Objects"]→"Version 3"`, then `"Version 4"`.
- **search** ([L27-52](../../tests/prompts.test.ts#L27)): kind filter returns only the video prompt; query `"linen"` finds the prompt whose *version text* contains it; empty query sorts newest `updatedAt` first (`["b","a"]`); `coverImages` collects across versions in order (`["i1","i2"]`).

Not tested: the store (needs IndexedDB), the views, the picker, `canvasOut`, the gallery store's persistence. `canvasImages` is tested from `tests/batchOps.test.ts` (§5.7). Chapter 15 covers the test setup.

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Other end owned by |
|---|---|---|
| Prompts tab → blob store | `getStorage().setPoster / getPoster / deletePoster` with `promptimg:` keys | chapter 04 (storage), 08 (posters) |
| Prompts tab → poster URL cache | `getPosterUrl`, `primePosterUrl`, `usePosterUrl` | chapter 08 |
| Prompts tab → canvas | `canvasStore.getState().mutate(...)` in `canvasOut.ts` (undoable add of an `asset` node) | chapter 04/05 |
| Prompts tab → app shell | `useApp.setView("canvas")`, `useApp.toast` | chapter 06 |
| Prompts tab → Tauri | `@tauri-apps/plugin-dialog` `open`, `@tauri-apps/plugin-fs` `readFile`; `isTauri` from `platform.ts` | chapter 03 |
| Generators / Docs → picker | `useApp.openPromptPicker({genId,kind} \| {mp,kind})`; `useApp.promptPicker`; `closePromptPicker` | appStore (chapter 04), ImageGenNode/VideoGenNode (05), DocsView (12) |
| Picker → generator | `canvasStore.getState().updateNodeData(genId, { prompt })` (no undo) | chapter 04/05 |
| Picker → document | `useDocs.getState().patchMasterPrompt(docId, mpId, { text })` (dynamic import) | chapter 12 |
| Canvas selection menu → Gallery | `useGallery.getState().publish(spec)` from `FlowCanvas.batchItems` | chapter 05/10 |
| Gallery → Library (one-time) | `useLibrary.migrateGalleryData()` reads `broll-gallery` directly with `openDB`, then deletes it | chapter 11 |
| GalleryDock → frame wiring | `assignFrame`, `assignFrameFromSpec`, `FrameSpec` from `LeftPanel.tsx` (unmounted component, live helpers) | chapter 10 |
| GalleryDock / GalleryView → overlays | `useApp.openCtxMenu`, `useApp.setFullscreen` | chapter 06 |
| Gallery → terminal | `log("gallery", …)` | chapter 09 |
| Settings → docs | `useDocs.extras`, `useDocs.setExtrasSettings` | chapter 12 |
| Settings → shortcuts | `KEY_ACTIONS`, `useKeymap`, `comboFromEvent` | chapter 15 |
| Settings → library | `useLibrary.purgeOffline / resetLibrary / seedFake` (dynamic import) | chapter 11 |
| Settings → everything | `localStorage` `bcv:*` wipe + `indexedDB.deleteDatabase` ×5 + `location.reload()` | chapters 04, 11, 12 |

**Event/listener contracts:** none of these files add window listeners. Everything is store-driven: a component subscribes to a store field; an action sets it.

**Databases touched by this chapter:**

| Database (IndexedDB) | Object stores | Written by | Read by |
|---|---|---|---|
| `broll-prompts` | `prompts` | `promptsStore` | `promptsStore.init` |
| `broll-canvas` | `posters` (only that store here) | `promptsStore.addImages` (via `setPoster`) | `posterUrls` / `copyImageToClipboard` |
| `broll-gallery` | `items`, `roots` | `galleryStore` | `galleryStore.init`, `libraryStore.migrateGalleryData` (once) |
| `broll-docs` | `settings` (key `extras`) | `docsStore.setExtrasSettings` (from Settings) | `docsStore.init` |
| `localStorage` | `bcv:keys`, `bcv:tiles:gallery`, `bcv:tiles:gallerydock` | `useKeymap`, `useTileSize` | same |

---

## 7. System design view

### 7.1 Patterns

1. **Store / view split with module-level actions.** Each area has one zustand store (`usePrompts`, `useGallery`) holding data *and* the functions that change it. Views only render and call actions through `getState()`. This is the same shape as `canvasStore`/`appStore` (chapter 04). Benefit: any code (not just React) can call `usePrompts.getState().createPrompt()`; the views stay thin.

2. **Two-tier persistence: metadata DB + shared blob store.** Prompt records are small JSON in `broll-prompts`; image bytes go through the `StorageAdapter` into the shared `posters` store with a namespaced key prefix `promptimg:` ([promptsStore.ts:237](../../src/prompts/promptsStore.ts#L237)). The header comment gives the reason: "so covers/tiles render through the normal poster URL cache" ([promptsStore.ts:3-5](../../src/prompts/promptsStore.ts#L3)). One cache, one hook (`usePosterUrl`), one adapter — the Prompts tab got image display "for free". Trade-off: two databases must agree; there is no transaction across them (see §8 on factory reset), and deleting a prompt must remember to delete its blobs (it does: [promptsStore.ts:154](../../src/prompts/promptsStore.ts#L154)).

3. **Key-based references (a light form of content addressing).** Nothing copies image bytes around. A prompt image, a canvas asset made from it, and the poster cache all point at the **same** `blobKey`. `canvasOut.ts` sets both `blobKey` and `posterKey` to it ([canvasOut.ts:28-29](../../src/prompts/canvasOut.ts#L28)). `canvasImages` uses the same idea as an *identity* to fold duplicates ([galleryStore.ts:231](../../src/gallery/galleryStore.ts#L231)). Trade-off: if a blob is deleted (e.g. `removeImage`), any canvas card that still points at that key loses its picture — there is no reference counting. I found no code that protects against this.

4. **Pure core + thin shell.** `promptsCore.ts` has the sortable/searchable logic with no I/O and is unit-tested; the store and views wrap it. Same for `canvasImages`/`imageIdentity`. This is why the tests can run in plain Node.

5. **A request object in `useApp` as the picker's "who asked" channel.** Instead of passing callbacks through React props from a node deep inside React Flow to an overlay at the app root, the asker writes a small description (`{genId,kind}` or `{mp,kind}`) into `useApp.promptPicker`; the overlay reads it and knows how to reply. This is a tiny **command/request pattern** over a store: decoupled, serializable, and the overlay can live anywhere in the tree. Cost: the type is a union that every reader must narrow (`"mp" in picker`, [PromptPicker.tsx:92](../../src/prompts/PromptPicker.tsx#L92)).

6. **Platform branching on `isTauri`.** Both file pickers do `if (isTauri) { native dialog + readFile } else { <input type=file> }` ([promptsStore.ts:208-231](../../src/prompts/promptsStore.ts#L208)). The Gallery's folder scan is desktop-only (`if (!isTauri) return;`, [galleryStore.ts:103](../../src/gallery/galleryStore.ts#L103), [L113](../../src/gallery/galleryStore.ts#L113)) because browsers cannot walk a folder. Note: `platform.ts`'s header still says it is "The ONLY file that talks to Tauri" ([platform.ts:1-3](../../src/platform/platform.ts#L1)) — `promptsStore.ts`, `galleryStore.ts` and `galleryMedia.ts` all import `@tauri-apps/*` directly, so that claim is stale (chapter 03 lists all nine).

7. **Idempotent lazy `init()`.** Both stores load on first use and guard with `ready`. `PromptsView` and `PromptPicker` each call `init()`; whichever runs first does the work. Trade-off: the first picker open pays the load cost; nothing pre-loads prompts at boot.

8. **Dynamic imports at the seams.** Settings pulls `libraryStore` lazily ([SettingsView.tsx:98-104](../../src/docs/SettingsView.tsx#L98)); the picker pulls `docsStore` lazily ([PromptPicker.tsx:94](../../src/prompts/PromptPicker.tsx#L94)); FlowCanvas pulls `galleryStore` lazily ([FlowCanvas.tsx:173](../../src/canvas/FlowCanvas.tsx#L173)). My reading of why: keeps the canvas bundle from importing the docs/library/gallery modules (and their IndexedDB opens) until a user actually needs them, and avoids import cycles between stores.

### 7.2 What the design protects

- **Undo correctness on the canvas.** Adding a prompt image to the canvas goes through `mutate` (snapshot → undoable). Applying a picked prompt goes through `updateNodeData` (no snapshot) — the same rule the rest of the app uses for "data patches" vs "graph edits" (chapter 04). So Ctrl+Z removes the dropped card, but does not revert a pasted prompt text.
- **Performance of the tab.** Covers use `loading="lazy" decoding="async"`; the object-URL cache means a prompt with 50 images never re-reads IndexedDB; `init` warms the cache up front ([promptsStore.ts:124](../../src/prompts/promptsStore.ts#L124)). Sidebar cards subscribe to a boolean (`selectedId === prompt.id`) so selecting a card re-renders two cards, not all.
- **Offline behaviour.** Everything in this chapter is local: IndexedDB, localStorage, local files. No network.

### 7.3 Trade-offs I can see

- **No debounce on text edits** — one IndexedDB write per keystroke in title and textarea. Fine at this scale; would matter with very long prompts or slow disks.
- **`activeVersion`, `selectedId`, `filters` are not persisted** — the tab forgets where you were after a restart. Simple, but slightly annoying.
- **Prompts are global, not per project** (README line 96-97 confirms: "the Prompts library and the b-roll Library stay global"). `PromptEntry` has no `projectId`. Good for reuse; means no per-project scoping.
- **Dead surfaces left in the tree** (Gallery). They cost nothing at runtime because they are never imported, but they confuse readers and `galleryDockOpen`/`"gallery"` view value linger in `appStore`.

### 7.4 How you would extend it

- **Add a third default version name** → edit `DEFAULT_VERSION_NAMES` ([types.ts:36](../../src/prompts/types.ts#L36)); `nextVersionName` picks it up; `createPrompt` hard-codes "Human"/"Objects" ([promptsStore.ts:135-138](../../src/prompts/promptsStore.ts#L135)) so also change it there; update the picker's sort ranks ([PromptPicker.tsx:86](../../src/prompts/PromptPicker.tsx#L86)) and the test.
- **Add a field to a prompt (e.g. `notes`)** → `PromptEntry` in types.ts; `createPrompt` default; an input in `Editor` calling `updatePrompt`; nothing in IndexedDB needs a migration because records are schemaless JSON — old records just lack the field (use `?? ""`).
- **Let the picker append instead of replace** → in `pick`, read the node's current `data.prompt` from `canvasStore.getState().nodes` and pass `{ prompt: old + "\n" + text }`.
- **Make "Copy prompt" undoable on the canvas** → switch `updateNodeData` to `mutate` in `pick`.
- **Persist the active version** → add `activeVersion` to the record (or a second object store) and write it in `setActiveVersion`.
- **Bring the Gallery back** → import `GalleryView` in `BrollCanvasApp`, add a TopBar button calling `setView("gallery")`, and stop `migrateGalleryData` from deleting the DB. (Or, more in line with the current direction, delete `src/gallery/*`, `GalleryDock.tsx`, the `"gallery"` view value, `galleryDockOpen`, and the three `publish` call sites, and route "make available globally" into the Library instead.)

---

## 8. Things that trip people up

1. **Factory reset does not delete `broll-prompts`, but it does delete `broll-canvas`.** Prompt records survive; their image bytes (in `broll-canvas/posters`) do not. After a reset you get every prompt back with **empty dark tiles** (`pr-thumb-empty`) where images were, and `copyImageToClipboard` returns false for them. Either add `"broll-prompts"` to the list at [SettingsView.tsx:74](../../src/docs/SettingsView.tsx#L74) or accept this. The card's own text ("Wipes EVERY project, canvas, document, and the whole B-Roll library") is accurate — it just never promised prompts.
2. **The Gallery is dead UI.** `GalleryView` and `GalleryDock` are not imported anywhere; `"gallery"` is in the `view` union but nothing sets it; `galleryDockOpen` is only toggled from an unmounted `LeftPanel`. The one live path — right-click selection → "Make available globally" — writes into `broll-gallery`, which `libraryStore.migrateGalleryData` already emptied and deleted on first boot (guarded by `bcv:galleryMigrated`). **Published images after that go nowhere visible.** I found no mounted reader of `useGallery.items`.
3. **`PromptPicker` is mounted twice while on the Documents tab** — once by `BrollCanvasApp` ([L90](../../src/BrollCanvasApp.tsx#L90)) and once inside `DocsView` ([L894](../../src/docs/DocsView.tsx#L894)). Both read the same `useApp.promptPicker`, so when a docs "Library" button opens the picker, **two identical overlays** render on top of each other (both `position: fixed; inset: 0; z-index: 300`, [styles.css:1054](../../src/styles.css#L1054)). The top one receives the clicks, so it works, but the backdrop is twice as dark and `init()` + the gsap intro run twice. My reading: the `DocsView` mount is a leftover from before the picker moved to the app root. Remove one.
4. **`tsc --noEmit` fails today** (I ran it): `src/canvas/NodeEditor.tsx` references `useApp.nodeEditor` / `setNodeEditor`, which do not exist; `src/docs/SourceEditor.tsx` and `src/preview/PlayerModal.tsx` have the same kind of stale references. `npm run build` is `tsc --noEmit && vite build`, and `tauri build` calls `npm run build` — so a production build fails until those dead files are fixed or deleted. `NodeEditor.tsx` is one of the three `useGallery.publish` call sites. (Chapter 02 owns the build; I mention it because the gallery analysis led me there.)
5. **`ready` does not mean "images loaded".** `init` fires `getPosterUrl` for every image but does not wait. Tiles use `usePosterUrl`, which subscribes per key, so they pop in as blobs arrive. In the unmounted Gallery, `gallerySrc` uses `peekPosterUrl` (sync) — a published image would stay a `fd-hole` until some other code warmed that key.
6. **`coverImages` comment vs behaviour** — "newest version order preserved" is really "array order"; new versions are appended last, so covers favour the oldest version's images.
7. **Version filter in the picker matches by exact name.** If you renamed "Human" to "human" in one prompt, that prompt's version disappears when the "Human" chip is on (and "human" becomes its own chip, within the 6-chip cap).
8. **Keystroke-level persistence.** Title and text saves happen on every `onChange`. If you paste a 5,000-character prompt, that is one write — fine; typing it is thousands of small writes — also fine for IndexedDB, but do not add anything heavy to `persist`.
9. **Windows/WebView2 clipboard.** `navigator.clipboard.write` needs the document to be focused and, in WebView2, works for `image/png` — which is exactly why the code transcodes to PNG ([promptsStore.ts:42](../../src/prompts/promptsStore.ts#L42)). If you ever store WebP and skip the transcode, the copy fails.
10. **Tauri file reads need permissions.** `readFile` works because `default.json` grants `fs:allow-read-file` on `**` ([default.json:86](../../src-tauri/capabilities/default.json#L86)); `readDir` (gallery scan) needs `fs:allow-read-dir` ([default.json:12](../../src-tauri/capabilities/default.json#L12)); `<img src={convertFileSrc(...)}>` needs `assetProtocol.scope` ([tauri.conf.json:23-26](../../src-tauri/tauri.conf.json#L23)). Tighten any of those and these features silently break.
11. **`SettingsView.tsx` lives in `src/docs/`** and its header comment describes only the extras lists. The file is really app-wide settings.
12. **`PROMPTS_ICON` is exported but unused**; `TopBar` imports `BookOpen` itself.
13. **Docs that are out of date:** `platform.ts` header ("The ONLY file that talks to Tauri") — `promptsStore.ts`, `galleryStore.ts`, `galleryMedia.ts` import Tauri plugins directly. `docs/CODE_TOUR.md` does not mention `src/prompts/`, `src/gallery/` or `SettingsView` at all. README's Prompts section ([README.md:166-180](../../README.md#L166)) is accurate for the Prompts tab.
14. **Prompt images dropped on the canvas have `path: ""`.** Any code that assumes an asset always has a real path (for example "reveal in Explorer") must check `blobKey` first. `AssetNodeData.blobKey` was added for this case ([types.ts:121-122](../../src/types.ts#L121)).

---

## 9. Check yourself

1. **Where are prompt records stored, and where are their image bytes?**
   Records: IndexedDB `broll-prompts`, store `prompts`. Bytes: the shared blob store — IndexedDB `broll-canvas`, store `posters`, keys `promptimg:<id>` — via `getStorage().setPoster`.

2. **What does the sidebar show for a prompt with zero images, and why?**
   A slim one-line row (`pr-side-card slim`) instead of a cover card — "Prompts without images stay a slim one-line row, not a giant box" ([PromptsView.tsx:46](../../src/prompts/PromptsView.tsx#L46)).

3. **What does `nextVersionName(["Human","Objects","Version 3"])` return?**
   `"Version 4"` (tested in [prompts.test.ts:18-25](../../tests/prompts.test.ts#L18)).

4. **Is applying a picked prompt to a generator undoable? Is dropping a prompt image on the canvas undoable?**
   No (uses `updateNodeData`, no snapshot) and yes (uses `mutate`, snapshot by default).

5. **What are the two shapes of `useApp.promptPicker` and who writes each?**
   `{ genId, kind }` from `ImageGenNode`/`VideoGenNode`; `{ mp: { docId, mpId }, kind }` from the master-prompt editor in `DocsView`. `null` means closed.

6. **Why does the clipboard copy redraw the image onto a `<canvas>`?**
   To transcode whatever format was stored into PNG, because "Chromium clipboards want PNG" ([promptsStore.ts:42](../../src/prompts/promptsStore.ts#L42)); the PNG goes out via `ClipboardItem`.

7. **Can a user open the Gallery tab today? Can they open the Gallery dock?**
   No and no. `GalleryView` and `GalleryDock` are not mounted; there is no TopBar button for `"gallery"`; `galleryDockOpen` is only set from the unmounted `LeftPanel`.

8. **What does "Make available globally" do right now?**
   It calls `useGallery.publish`, which writes an item into `broll-gallery` — a database the Library migration already deleted once and that no mounted component reads. So: nothing visible.

9. **Which Settings card is read by the Documents tab, and from which database?**
   Left/Right extra words → `useDocs.extras`, stored in `broll-docs`, object store `settings`, key `"extras"`.

10. **What survives a factory reset?**
    `broll-prompts` (prompt records) — but not their image bytes, which were in `broll-canvas`. All `bcv:*` localStorage keys are removed.

11. **Why does `GalleryDock` turn the canvas image list into one long string inside its selector?**
    So zustand compares a primitive by value; `canvasImages()` returns a fresh array each call, which would otherwise look "changed" on every store update (my reading; the code comment says "via a primitive selector", [GalleryDock.tsx:109](../../src/canvas/GalleryDock.tsx#L109)).
