# Chapter 09 — The generation engine: jobs, the priority queue, the two transports (placeholder vs FlowPilot/Google Flow), and the Terminal

> **FP1-1 note (2026-09-05):** the `src/gen/` slice this chapter describes MOVED — provider-agnostic files now live in `src/plugins/gen-kit/` (`models.ts` became `catalog.ts`, `flowTypes.ts` became `transport.ts`), and everything Google-specific in `src/plugins/google-flow-nodes/` (`flowClient.ts` → `client.ts`, `flowConfig.ts` → `config.ts`, `flowSettings.ts` → `settings.ts`). File paths in this chapter have been remapped; module names in prose and `#L` line anchors are as-built history and may not match the moved files. The living reference is `docs/handbook/generation-providers.md` + chapter 17's FP1-1 entry.


> **Files covered:** [src/plugins/gen-kit/engine.ts](../../src/plugins/gen-kit/engine.ts) · [src/plugins/gen-kit/jobQueue.ts](../../src/plugins/gen-kit/jobQueue.ts) · [src/plugins/gen-kit/placeholder.ts](../../src/plugins/gen-kit/placeholder.ts) · [src/plugins/gen-kit/catalog.ts](../../src/plugins/gen-kit/catalog.ts) · [src/plugins/google-flow-nodes/client.ts](../../src/plugins/google-flow-nodes/client.ts) · [src/plugins/google-flow-nodes/config.ts](../../src/plugins/google-flow-nodes/config.ts) · [src/plugins/gen-kit/transport.ts](../../src/plugins/gen-kit/transport.ts) · [src/plugins/terminal/store.ts](../../src/plugins/terminal/store.ts) + [TerminalPanel.tsx](../../src/plugins/terminal/TerminalPanel.tsx) *(moved in Phase 7; the old `src/terminal/*` shims were removed in Phase 8 — in-chapter line links may still name the old paths, chapter 17 has the map)* · [tests/flowEngine.test.ts](../../tests/flowEngine.test.ts) · the generation types in [src/types.ts](../../src/types.ts) (`ModelId`, `VideoModelId`, `GenStatus`, `Aspect`, `VideoMode`)
> **Read this after:** chapters 01, 04, 05 (chapter 08 helps for "poster" and "blob")   **Time to read:** ~60 min

---

## 1. What this part is for (plain words)

When you press **Run** on a generator card, something has to turn your prompt (the text you typed) into real pixels (an image file or a video file). This chapter is about the machine that does that.

The machine has four layers. The **engine** is the front door: two functions, `generateImage()` and `generateVideo()`, and nothing above them knows or cares how the pixels are made. The **job queue** makes sure only a couple of generations run at once and tells the card "queued → generating → ready/failed". The **transports** are the two ways of actually producing pixels: a free **placeholder** painter that draws fake gradients on your own computer, and the **FlowPilot** client that talks over HTTP to a separate local program that drives Google Flow in a real Chrome browser. Finally the **Terminal** is the panel on the right of the canvas where every one of these layers writes a line about what it is doing, so you never have to guess "which engine answered my click, and why did it fail?".

---

## 2. Words you need to know first

- **Engine** — here, the two functions in `engine.ts` that every caller uses to make pixels. Not a library, just a file.
- **Seam** — a place in code where you can swap one implementation for another without touching the callers. `generateImage()` is a seam: the caller does not know if a fake painter or Google Flow is behind it.
- **Transport** — the thing that actually produces pixels. The code has two: `placeholderTransport` and `flowTransport`. Both follow the same TypeScript **interface** (a contract listing the function names and their argument/return types) called `FlowTransport`.
- **Job** — one unit of work for the queue: "make one image" or "make one video". Each result card on the canvas is exactly one job.
- **Queue** — a waiting line. Jobs wait in it until there is a free "slot" to run.
- **Lane** — a separate waiting line by priority. The queue has three: `high`, `normal`, `low`.
- **FIFO** — "first in, first out": within one lane, the job that arrived first runs first.
- **Concurrency** — how many jobs may run at the same time. Here it is a number from `flowConfig` (default `2`).
- **pump()** — the small function that looks at the lanes and starts jobs until the slots are full. "Pump" as in pumping water through a pipe.
- **Phase** (`JobPhase`) — where a job is in its life: `"queued"`, `"generating"`, `"ready"`, `"failed"`.
- **Callback** — a function you hand to someone else so they can call you back later. `onStatus` / `onPhase` are callbacks: the queue calls them when the phase changes.
- **Promise** — a JavaScript object that represents a value that will arrive later. `await` pauses until it arrives. A Promise can **resolve** (succeed) or **reject** (fail).
- **async / await** — JavaScript keywords for writing code that waits for Promises without blocking the whole page.
- **Blob** — a chunk of raw bytes in the browser (for example the bytes of a JPEG or a WebM file). You can store it, download it, or show it.
- **Object URL** — a temporary `blob:` address that lets an `<img>` or `<video>` tag show a Blob. Chapter 08 owns this (`posterUrls.ts`).
- **Poster** — a still image used as the thumbnail of a video. For a generated video the poster is a JPEG.
- **IndexedDB** — the browser's built-in database for storing lots of data (including Blobs) on the user's machine. Chapter 04 owns the storage adapter.
- **Posters store** — the IndexedDB table named `"posters"` where generated image/video bytes are saved under a string key like `genimg:<nodeId>`.
- **store** (zustand) — one JavaScript object that holds app data; React components **subscribe** (ask to be told when a piece changes) using a **selector** (a tiny function that picks the piece). The terminal has one: `useTerminal`.
- **Hook** — a React function starting with `use…` that a component calls to get data or behaviour (`useTerminal`, `useEffect`, `useRef`, `useState`).
- **Component** — a function that returns the HTML-like picture of a piece of the screen (`TerminalPanel`, `EngineChip`).
- **Re-render** — React running a component function again because something it subscribed to changed.
- **Mount / unmount** — React "mounts" a component when it first puts it on the screen and "unmounts" it when it removes it. "Not mounted anywhere" means no file ever renders that component, so it never appears.
- **Module / module variable** — one source file is a "module". A variable declared at the top level of a file (outside any function) is a *module variable*: there is exactly one copy for the whole app, made when the file is first imported, alive until the page closes. `mode` in `engine.ts` and `lanes`/`running` in `jobQueue.ts` are module variables. React does not watch them.
- **Flex sibling** — a box laid out side by side with another box by CSS flexbox (a layout mode that lines boxes up in a row). The terminal panel is one such box next to the canvas, so opening it makes the canvas narrower instead of covering it.
- **localStorage** — a tiny key → string storage in the browser that survives restarts. This chapter uses two keys: `bcv:engine-mode` and `bcv:terminal-open`. (The terminal panel's width is stored by `appStore` under a third key, `bcv:inspectorW`, which chapter 06 owns.)
- **Headless** — running with no window and no DOM (for example inside tests in Node). The code checks `typeof window === "undefined"` or `typeof document === "undefined"` to detect it.
- **DOM** — the live tree of HTML elements in a page. `document.createElement("canvas")` makes a new DOM element.
- **`<canvas>` element** — an HTML element you can draw on with JavaScript (lines, gradients, circles). The placeholder paints on one.
- **Gradient** — a smooth colour fade from one colour to another.
- **Hue** — where a colour sits on the colour wheel, 0–360 degrees (0 = red, 120 = green, 240 = blue). The placeholder picks a hue from the prompt's hash.
- **MIME type** — a short label for a file format, like `image/jpeg` or `video/webm`. Every Blob carries one.
- **`captureStream()`** — a browser function that turns whatever is drawn on a `<canvas>` into a live video stream, like pointing a camera at it.
- **MediaRecorder** — a browser object that records a media stream into a real video file (here WebM).
- **WebM** — an open video file format that browsers can record and play.
- **requestAnimationFrame (rAF)** — "call me back right before the next screen repaint" (about 60 times a second). Used to animate the fake video.
- **Hash** — a function that turns any text into a number in a repeatable way. The same prompt always gives the same number, so the same prompt always gives the same fake colours.
- **Seed** — a number that makes a random-looking result repeatable.
- **HTTP** — the request/response protocol browsers use to talk to servers. `fetch()` is the browser function that sends an HTTP request.
- **HTTP status code / 2xx** — the three-digit number in every HTTP response. `2xx` (200–299) means success; anything else (404, 500, …) is a failure. `res.ok` in the code is true only for 2xx.
- **Payload / body** — the data carried inside a request or response (here, JSON text or raw bytes).
- **Origin** — a web address's scheme + host + port (for example `http://localhost:5173`, or the special origin Tauri gives our page). Browsers treat two different origins as strangers.
- **REST / endpoint** — an HTTP address that does one thing, like `POST /api/generate-and-return` (send a job) or `GET /api/generation-job?jobId=…` (ask about a job).
- **JSON** — text that encodes objects, like `{"success": true}`. The FlowPilot service speaks JSON.
- **Envelope** — a fixed outer shape around every response. FlowPilot's envelope is `{ success, error }`.
- **Polling** — asking "are you done yet?" again and again with a short sleep between asks, until the answer is yes or time runs out.
- **Timeout** — a deadline after which we give up waiting.
- **CORS** — browser security rules about which web origins may call which servers. If the FlowPilot service did not allow our origin, `fetch` would fail with a network error.
- **FlowPilot** — according to the code comments, a separate program running on the user's computer at `http://127.0.0.1:8001`, built with FastAPI (a Python library for writing small web servers) and Playwright (a library that remote-controls a real browser the way a human would click). It opens a real, logged-in Chrome and drives Google Flow (Google's generation web app). **It is not in this repository.** The spec the comments refer to (`docs.html`) is also not in this repository.
- **Google Flow** — Google's web app that generates images (Nano Banana models) and videos (Veo models). We never call Google directly; FlowPilot does.
- **Test mode (`testMode`)** — a flag in `flowConfig` that is `true` by default and forces the cheapest model names onto every wire request so nobody burns credits by accident.
- **Wire / on the wire** — what is actually sent over HTTP, as opposed to what the UI shows.
- **Credits** — the currency Google Flow charges per generation. The placeholder costs zero; FlowPilot jobs may cost credits.
- **Narrate** — to write a human-readable line into the Terminal.
- **Level** (`TermLevel`) — how important a terminal line is: `debug`, `info`, `warn`, `error`.
- **Detail** — an optional long payload attached to a terminal line (JSON body, stack trace), hidden behind a "detail" toggle and included when you copy the line.
- **Stack (trace)** — the list of function calls that led to an error.
- **Migration** — code that fixes up an old saved document when it loads so it matches today's shape. Chapter 04 owns `migrations.ts`.
- **Undo snapshot** — a saved copy of nodes+edges taken before a user action so Ctrl+Z can go back (chapter 04). Status patches do NOT take one.
- **Autosave** — the controller saves the canvas to IndexedDB 500 ms after the last change (chapter 04).
- **Vitest** — the test runner this project uses. `tests/flowEngine.test.ts` runs under it in Node (no window).
- **Mock / stub** — a fake replacement for something real during a test. The tests replace the global `fetch` with a fake FlowPilot.

---

## 3. The big picture

```text
                     USER clicks Run on a generator card
                                      │
                                      ▼
   ┌────────────────────────────────────────────────────────────────┐
   │ genFeature.ts  (chapter 10)                                    │
   │  generateImages()/generateVideos():                            │
   │  • inserts N result cards with status "queued" (one undo step) │
   │  • for each card: await engine.generateImage({... onStatus})   │
   │  • on success: setPoster(blobKey, blob) → card "ready"         │
   │  • on error:   card "failed" + errorParts(err).message         │
   └───────────────────────────────┬────────────────────────────────┘
                                   │ generateImage(req) / generateVideo(req)
                                   ▼
   ┌────────────────────────────────────────────────────────────────┐
   │ engine.ts — THE SEAM                                           │
   │  mode: "placeholder" | "flow"   (module variable, localStorage)│
   │  looks up ASPECT_RENDER[aspect] → width/height                 │
   │  openRun(): RunRecord + AbortController (Phase 4), then        │
   │  submitJob({ label, onPhase, signal, ctx: {…, runId},          │
   │              run: (jc) => transport().generateImage(req, jc) })│
   └───────────────────────────────┬────────────────────────────────┘
                                   │ submitJob(opts)
                                   ▼
   ┌────────────────────────────────────────────────────────────────┐
   │ jobQueue.ts — lanes high → normal → low, FIFO inside a lane    │
   │  running < flowConfig.concurrency (2) ? start : wait           │
   │  onPhase: queued (sync) → generating → ready|failed|cancelled  │
   │  signal aborted → leave the lane / race run() → cancelled      │
   │  term.debug/term.error on every transition                     │
   └───────────────┬───────────────────────────────┬────────────────┘
                   │ opts.run()                    │ opts.run()
     mode="placeholder"                       mode="flow"
                   ▼                               ▼
   ┌──────────────────────────┐   ┌─────────────────────────────────────┐
   │ placeholder.ts           │   │ flow/flowClient.ts (HTTP lives here)│
   │ paints gradient on a     │   │ 1 POST /api/generate-and-return     │
   │ <canvas>; records a 2.4s │   │ 2 GET  /api/generation-job (poll)   │
   │ webm via MediaRecorder.  │   │ 3 GET  {baseUrl}{clipUrl} (bytes)   │
   │ ZERO credits, no network │   │ uses flowConfig (baseUrl, testMode) │
   └──────────────────────────┘   └──────────────┬──────────────────────┘
                                                  │ HTTP (localhost:8001)
                                                  ▼
                                  ┌─────────────────────────────────────┐
                                  │ FlowPilot (EXTERNAL program, not in  │
                                  │ this repo): FastAPI + Playwright     │
                                  │ drives a logged-in Chrome → Google   │
                                  │ Flow → returns clip/thumb bytes      │
                                  └─────────────────────────────────────┘

   Every box above also writes lines into:
   ┌────────────────────────────────────────────────────────────────┐
   │ terminal/terminalStore.ts  (zustand)  ← term.debug/info/warn/  │
   │   entries[], filter, open, unseenErrors          error + log() │
   │ terminal/TerminalPanel.tsx  (right-docked panel; ENGINE chip   │
   │   toggles placeholder ⇄ flow; copy button per line)            │
   └────────────────────────────────────────────────────────────────┘
```

**Walk-through.** Reading top to bottom: the feature code (chapter 10) creates the cards and asks the engine for pixels. The engine does not make pixels itself. It wraps the request into a job and hands it to the queue. The queue waits for a free slot, then calls the job's `run` function. `run` calls whichever transport the mode points at. The placeholder transport draws locally and returns a Blob; the flow transport sends HTTP to FlowPilot, polls until done, downloads bytes, and returns a Blob. The result flows back up the same path as a resolved Promise, and the feature code saves the Blob and flips the card. At every step someone writes a line into the terminal store, which the Terminal panel shows.

**The analogy.** Think of a restaurant. `genFeature` is the waiter who takes your order and sets a placemat ("Queued") at your table. `engine.ts` is the order window: the waiter pins the ticket there and walks away — he never enters the kitchen. `jobQueue` is the head chef who only lets two cooks work at once and calls the orders in priority order. The "transport" is which cook makes the dish: the **placeholder** is a cook who makes a plastic display dish in two seconds for free; **FlowPilot** is a cook who phones an outside catering company (Google Flow) and waits for the delivery. The **Terminal** is the kitchen's order-screen that prints every event ("#7 queued", "#7 start", "#7 FAILED — phone line dead"), and the ENGINE chip on that screen is the switch that says which cook is on duty tonight.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of one image Run in **flow** mode (FlowPilot running, everything works)

Assume: batch `1`, prompt `castor oil hero shot`, picker model `nano-banana-pro`, aspect `9:16`, `testMode` left at its default `true`, terminal open.

1. **User clicks Run** on an `ImageGenNode`. The button's `onClick` calls `generateImages(id)` ([ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127)). (Right-click "Run all" does the same for every selected generator — [FlowCanvas.tsx:151-166](../../src/canvas/FlowCanvas.tsx#L151-L166).)
2. **`generateImages`** ([genFeature.ts:190](../../src/plugins/gen-kit/genFeature.ts#L190)) reads the node's settings, computes positions, and writes its first terminal line ([genFeature.ts:202](../../src/plugins/gen-kit/genFeature.ts#L202)):
   `[INFO] [gen] run: 1× image — nano-banana-pro · 9:16 — "castor oil hero shot"`
3. It builds one `genImage` node with `data.status = "queued"` and inserts it with `insertBatch` ([genFeature.ts:166-175](../../src/plugins/gen-kit/genFeature.ts#L166-L175)). That is **one undo snapshot** (`canvasStore.mutate` defaults to taking one — chapter 04) and it **bumps the status-bar counter** (`useApp.bumpQueue(+1)`, [appStore.ts:158](../../src/state/appStore.ts#L158)). The user now sees a card with a clock icon and the word **Queued** ([GenImageNode.tsx:44-49](../../src/canvas/nodes/GenImageNode.tsx#L44-L49)).
4. For that card it calls **`generateImage({...})`** ([genFeature.ts:220-229](../../src/plugins/gen-kit/genFeature.ts#L220-L229)) with `label: 'image "castor oil hero shot" 1/1'` and an `onStatus` callback that only reacts to `"generating"` ([genFeature.ts:226-228](../../src/plugins/gen-kit/genFeature.ts#L226-L228)).
5. **`engine.generateImage`** ([engine.ts:97-116](../../src/plugins/gen-kit/engine.ts#L97-L116)) looks up `ASPECT_RENDER["9:16"]` = `432×768` ([models.ts:66](../../src/plugins/gen-kit/catalog.ts#L66)), writes
   `[DEBUG] [gen] image "castor oil hero shot" 1/1 → FlowPilot` ([engine.ts:100](../../src/plugins/gen-kit/engine.ts#L100)),
   and calls `submitJob` with `run: () => transport().generateImage(...)` ([engine.ts:101-115](../../src/plugins/gen-kit/engine.ts#L101-L115)). Nothing has run yet — `run` is just a function waiting to be called.
6. **`submitJob`** ([jobQueue.ts:55-90](../../src/plugins/gen-kit/jobQueue.ts#L55-L90)) gives the job `id = 1`, pushes it on the `normal` lane ([jobQueue.ts:85](../../src/plugins/gen-kit/jobQueue.ts#L85)), writes
   `[DEBUG] [queue] #1 queued image "castor oil hero shot" 1/1 [normal] (position 1, running 0)` ([jobQueue.ts:86](../../src/plugins/gen-kit/jobQueue.ts#L86)),
   calls `onPhase("queued")` **synchronously** ([jobQueue.ts:153](../../src/plugins/gen-kit/jobQueue.ts#L153)) — genFeature ignores it because the card is already "queued" — and calls `pump()` ([jobQueue.ts:160](../../src/plugins/gen-kit/jobQueue.ts#L160)).
7. **`pump()`** ([jobQueue.ts:43-52](../../src/plugins/gen-kit/jobQueue.ts#L43-L52)) sees `running (0) < concurrency (2)`, takes the first job from the first non-empty lane, does `running++`, and calls `job.start()`.
8. **`start`** ([jobQueue.ts:61-83](../../src/plugins/gen-kit/jobQueue.ts#L61-L83)) writes
   `[DEBUG] [queue] #1 start image "castor oil hero shot" 1/1 (waited 0ms, running 1, queued 0)`,
   calls `onPhase("generating")` → genFeature patches the card to `status: "generating"` with `updateNodeData` (no undo snapshot — [canvasStore.ts:169-173](../../src/state/canvasStore.ts#L169-L173)) → **the user sees the spinner and "Generating…"** ([GenImageNode.tsx:50-55](../../src/canvas/nodes/GenImageNode.tsx#L50-L55)). Then it calls `opts.run()`.
   > Note the ordering: the card says "Generating…" **before** any HTTP request has been sent. It means "the local queue started this job", not "Google started rendering". See §8.
9. **`flowTransport.generateImage`** ([flowClient.ts:314-331](../../src/plugins/google-flow-nodes/client.ts#L314-L331)): `requireConfig()` returns `baseUrl = "http://127.0.0.1:8001"`; `wireModel("nano-banana-pro", "image")` → `effectiveModel(...)` → because `testMode` is on it becomes **`"Nano Banana 2"`**, not the picker's Nano Banana Pro ([flowConfig.ts:59-62](../../src/plugins/google-flow-nodes/config.ts#L59-L62)). It builds `settings = { mode: "image", modelName: "Nano Banana 2", aspectRatio: "9:16", quantity: "x1" }` (no `seconds`, no `subMode`) and writes
   `[DEBUG] [flow] image submit → Nano Banana 2 9:16` (detail: `prompt: castor oil hero shot`) ([flowClient.ts:324](../../src/plugins/google-flow-nodes/client.ts#L324)).
10. **`runJob`** step 1 SUBMIT ([flowClient.ts:215-232](../../src/plugins/google-flow-nodes/client.ts#L215-L232)): writes
    `[DEBUG] [flow] POST /api/generate-and-return (image)` (detail: the full JSON payload), then `fetchJson` POSTs `{ prompt, settings }` (no `projectId` because it is blank). FlowPilot answers `{ success: true, accepted: true, jobId: "J1", status: "queued" }`. It writes
    `[INFO] [flow] image job accepted → J1, waiting for Google Flow` (detail: the response JSON).
11. **`runJob`** step 2 POLL ([flowClient.ts:234-268](../../src/plugins/google-flow-nodes/client.ts#L234-L268)): `pollUntil` calls `GET /api/generation-job?jobId=J1` every `pollIntervalMs` = 2500 ms. Each time the server's `job.status` changes it writes a line such as
    `[DEBUG] [flow] job J1: queued → generating (3s)` (detail: the job JSON),
    `[DEBUG] [flow] job J1: generating → downloading (41s)`,
    `[DEBUG] [flow] job J1: downloading → complete (44s)`.
    If nothing changes for 10 polls (25 s) it writes `[DEBUG] [flow] job J1: still generating (28s)` so a long wait looks alive ([flowClient.ts:254-256](../../src/plugins/google-flow-nodes/client.ts#L254-L256)). When `status === "complete"` the loop returns the job. Then
    `[INFO] [flow] image job J1 complete in 44s — downloading media` ([flowClient.ts:269](../../src/plugins/google-flow-nodes/client.ts#L269)).
12. **`runJob`** step 3 picks `clips[0]` ([flowClient.ts:272-280](../../src/plugins/google-flow-nodes/client.ts#L272-L280)). Back in `generateImage`, `fetchBytes(baseUrl + clip.clipUrl)` downloads the image bytes as a Blob ([flowClient.ts:327](../../src/plugins/google-flow-nodes/client.ts#L327)). `inspectImage` decodes it to get the real width/height and a 1-pixel average colour ([flowClient.ts:287-309](../../src/plugins/google-flow-nodes/client.ts#L287-L309)). It writes
    `[DEBUG] [flow] image done → m-001 768×1365 (312 KB)` ([flowClient.ts:329](../../src/plugins/google-flow-nodes/client.ts#L329)) and returns `{ blob, width, height, avgColor }`.
13. Back in the queue's `then` ([jobQueue.ts:67-73](../../src/plugins/gen-kit/jobQueue.ts#L67-L73)): `running--`, writes
    `[DEBUG] [queue] #1 done image "castor oil hero shot" 1/1 in 45.2s`, calls `onPhase("ready")` (genFeature ignores it), **resolves** the Promise, and calls `pump()` so the next waiting job (if any) starts.
14. Back in **genFeature** ([genFeature.ts:230-238](../../src/plugins/gen-kit/genFeature.ts#L230-L238)): `blobKey = "genimg:<nodeId>"`; `await getStorage().setPoster(blobKey, result.blob)` **writes the bytes into IndexedDB's `posters` store** ([storage.ts:85-88](../../src/storage/storage.ts#L85-L88)); `primePosterUrl(blobKey, blob)` pre-makes the object URL so the card paints instantly (chapter 08, [posterUrls.ts:41](../../src/media/posterUrls.ts#L41)); then `updateNodeData(id, { status: "ready", blobKey, width, height, avgColor })`.
15. **React re-renders** `GenImageNode`; `usePosterUrl(d.blobKey)` gives the object URL; **the user sees the real picture**. The `finally` does `bumpQueue(-1)` ([genFeature.ts:246](../../src/plugins/gen-kit/genFeature.ts#L246)) so the status bar's "processing N…" ([StatusBar.tsx:14](../../src/canvas/StatusBar.tsx#L14)) goes down. When all cards of the batch settle, `rearrange([genId])` tidies the layout ([genFeature.ts:251](../../src/plugins/gen-kit/genFeature.ts#L251)).
16. **Saved?** Every `updateNodeData` bumps `rev`, and the controller's one subscription schedules an autosave 500 ms later ([controller.ts:30](../../src/state/controller.ts#L30), [controller.ts:66-68](../../src/state/controller.ts#L66-L68)). So the "ready" status, blobKey and sizes reach IndexedDB's canvas document shortly after. **Undoable?** Only the insertion of the cards (step 3) is an undo step. The status patches are not.

The same trace as a sequence diagram, with the terminal column on the right:

```text
 genFeature        engine        jobQueue       flowClient         FlowPilot(HTTP)     IndexedDB     Terminal line
 ──────────        ──────        ────────       ──────────         ───────────────     ─────────     ─────────────
 insert "queued"                                                                                     [INFO][gen] run: 1× image …
 card; workPending +1
 generateImage() ─▶ debug ──────────────────────────────────────────────────────────────────────────▶ [DEBUG][gen] image "…" 1/1 → FlowPilot
                    submitJob() ─▶ push lane
                                   onPhase(queued)                                                   [DEBUG][queue] #1 queued … [normal] (position 1, running 0)
                                   pump(): running++
                                   start() ─▶ onPhase(generating) ── card "Generating…"              [DEBUG][queue] #1 start … (waited 0ms, running 1, queued 0)
                                   run() ─────▶ wireModel→"Nano Banana 2"                            [DEBUG][flow] image submit → Nano Banana 2 9:16
                                                POST /api/generate-and-return ─▶                     [DEBUG][flow] POST /api/generate-and-return (image)
                                                ◀─ {accepted:true, jobId:"J1"}                      [INFO][flow] image job accepted → J1, waiting for Google Flow
                                                GET /api/generation-job?jobId=J1 ─▶ (every 2.5 s)
                                                ◀─ {job:{status:"generating"}}                      [DEBUG][flow] job J1: queued → generating (3s)
                                                ◀─ …                                                 [DEBUG][flow] job J1: still generating (28s)
                                                ◀─ {job:{status:"complete", result:{clips:[…]}}}    [DEBUG][flow] job J1: generating → complete (44s)
                                                                                                     [INFO][flow] image job J1 complete in 44s — downloading media
                                                GET {baseUrl}{clipUrl} ─▶
                                                ◀─ bytes (Blob)
                                                inspectImage → w,h,avgColor                          [DEBUG][flow] image done → m-001 768×1365 (312 KB)
                                   ◀── resolve  running--, pump()                                    [DEBUG][queue] #1 done … in 45.2s
 ◀── result
 setPoster("genimg:<id>", blob) ─────────────────────────────────────────────────────▶ posters store
 primePosterUrl; updateNodeData(ready) ── card shows picture; bumpQueue-1; autosave in 500 ms
```

### 4.2 The same Run when FlowPilot is **not running**

Steps 1–10 are identical up to the `POST`. Then `fetch` throws (connection refused). `fetchJson` catches it and throws a `FlowApiError` with `code: "NETWORK"`, message `"Could not reach FlowPilot."`, and a detail that ends with the **checklist** ([flowClient.ts:110-119](../../src/plugins/google-flow-nodes/client.ts#L110-L119)):

> Checklist: is FlowPilot running (run.py, http://127.0.0.1:8001)? If it is and this is a browser/webview fetch, the service may need CORS headers for this origin (FastAPI CORSMiddleware).

The error travels back into the queue's rejection handler ([jobQueue.ts:74-81](../../src/plugins/gen-kit/jobQueue.ts#L74-L81)): `running--`, `errorParts(err)` turns it into `message = "NETWORK: Could not reach FlowPilot."` and `detail = <stack + checklist>`; the queue writes
`[ERROR] [queue] #1 FAILED image "castor oil hero shot" 1/1 — NETWORK: Could not reach FlowPilot.` (with the detail behind the toggle, and a red copy button),
calls `onPhase("failed")`, **re-throws** (rejects) the Promise, and `pump()`s the next job. genFeature's `catch` ([genFeature.ts:260](../../src/plugins/gen-kit/genFeature.ts#L260) — it first asks `isCancellation`, Phase 4) patches the card to `status: "failed", error: "NETWORK: Could not reach FlowPilot."`. The user sees a red triangle, **Failed**, and that exact text on the card ([GenImageNode.tsx:56-61](../../src/canvas/nodes/GenImageNode.tsx#L56-L61)). If the terminal panel is closed, the tools-rail terminal icon grows a red badge with the unseen-error count ([ToolsRail.tsx:37](../../src/canvas/ToolsRail.tsx#L37)).

The test `"service unreachable → NETWORK error…"` ([flowEngine.test.ts:308-329](../../tests/flowEngine.test.ts#L308-L329)) pins exactly this behaviour, including that the detail contains `run.py`.

### 4.3 The same Run in **placeholder** mode

Steps 1–8 are identical, except the engine's debug line says `→ placeholder painter (no FlowPilot call)` ([engine.ts:100](../../src/plugins/gen-kit/engine.ts#L100)). At step 9 `transport()` returns `placeholderTransport` ([engine.ts:73-75](../../src/plugins/gen-kit/engine.ts#L73-L75)). `paintImage` ([placeholder.ts:30-69](../../src/plugins/gen-kit/placeholder.ts#L30-L69)) makes a 432×768 `<canvas>`, fills it with a two-tone gradient whose hue comes from a hash of `prompt|model|seed`, adds five translucent circles, encodes it to a JPEG Blob (`canvas.toBlob(..., "image/jpeg", 0.85)`), then **deliberately sleeps 900–2300 ms** so you can see the "Generating…" state ([placeholder.ts:67](../../src/plugins/gen-kit/placeholder.ts#L67)). No network. No credits. No terminal lines from the transport itself (the placeholder never calls `term.*`). Then steps 13–16 are identical.

### 4.4 Life of a **video** Run in flow mode (what is different)

- `generateVideos` ([genFeature.ts:256](../../src/plugins/gen-kit/genFeature.ts#L256)) writes `[INFO] [gen] run: 1× video — veo-3-1 · 9:16 · 8s frames — "…"` ([genFeature.ts:269](../../src/plugins/gen-kit/genFeature.ts#L269)) and calls `generateVideo({ prompt, model, durationSec, aspect, mode, seed, label, onStatus })` ([genFeature.ts:287-298](../../src/plugins/gen-kit/genFeature.ts#L287-L298)).
- `engine.generateVideo` ([engine.ts:142-164](../../src/plugins/gen-kit/engine.ts#L142-L164)) defaults `aspect` to `"9:16"` and `subMode` to `"frames"` and submits the job.
- `flowTransport.generateVideo` ([flowClient.ts:333-368](../../src/plugins/google-flow-nodes/client.ts#L333-L368)) builds `settings = { mode: "video", modelName: "Veo 3.1 - Lite [Lower Priority]" (test mode), aspectRatio, quantity: "x1", subMode: "frames", seconds: "8s" }`. **No reference images are sent** — the comment at [flowClient.ts:24-27](../../src/plugins/google-flow-nodes/client.ts#L24-L27) says reference upload "is NOT plumbed yet", so — according to that comment — a frames-mode job with no start frame is refused by FlowPilot's validator and the card shows FlowPilot's exact field message. (I could not confirm the validator's behaviour from this repo, because FlowPilot is an external program; the code path that *would* show the message is the `accepted === false` branch at [flowClient.ts:223-229](../../src/plugins/google-flow-nodes/client.ts#L223-L229).)
- After the clip bytes, it fetches the **poster** from `clip.thumbUrl` best-effort ([flowClient.ts:354-364](../../src/plugins/google-flow-nodes/client.ts#L354-L364)). A missing or failed thumbnail only produces a `[WARN] [flow] …` line and an empty JPEG Blob — it never fails the job. `avgColor` comes from the poster; `width/height` are the **requested** render size, not probed from the clip ([flowClient.ts:367](../../src/plugins/google-flow-nodes/client.ts#L367)).
- genFeature saves two blobs: `genvid:<id>` (clip) and `poster:genvid:<id>` (poster) ([genFeature.ts:299-304](../../src/plugins/gen-kit/genFeature.ts#L299-L304)).

### 4.5 Toggling the engine

**Phase 7 (P7.2.4, a money path the user approved):** the chip no longer toggles. The switch is Settings → FlowPilot, a radio that dispatches `engine.setMode { mode, confirm? }`; switching TO FlowPilot while test mode is OFF is refused without the word `SPEND`. Test mode itself is the declared setting `kernel.flowTestMode` — turning it OFF opens a confirm box whose warning spells out the credit spend. The chip in the Terminal header and the Processes tab is a read-only badge that opens Settings. The steps below describe the pre-Phase-7 chip.

1. User clicks the **ENGINE chip** in the Terminal header (it reads `FlowPilot` in orange or `Placeholder` in yellow) — `EngineChip` ([TerminalPanel.tsx:95-114](../../src/terminal/TerminalPanel.tsx#L95-L114)).
2. `setEngineMode(next)` ([engine.ts:55-64](../../src/plugins/gen-kit/engine.ts#L55-L64)) changes the module variable `mode`, writes `localStorage["bcv:engine-mode"]`, and writes `term.info("gen", engineBanner())`:
   `[INFO] [gen] engine: LOCAL PLACEHOLDER — Run clicks paint fake gradients, no FlowPilot call is made (toggle in the Terminal header)` or
   `[INFO] [gen] engine: FlowPilot @ http://127.0.0.1:8001 — Run clicks submit real Google Flow jobs`.
3. The chip also shows a toast ([TerminalPanel.tsx:108](../../src/terminal/TerminalPanel.tsx#L108)). The chip re-renders because the terminal `entries` changed (see §5.9 for the trick). Jobs already running are not affected; the next `Run` reads the new mode.
4. On next app start, `resolveDefaultMode()` ([engine.ts:38-47](../../src/plugins/gen-kit/engine.ts#L38-L47)) reads the stored choice back.

### 4.6 Reload while a generation is in flight → "Interrupted"

The queue and its jobs live only in memory. If the app closes while a card is `queued` or `generating`, the saved document still says so. On the next load, `openCanvas` runs `migrateDoc` ([controller.ts:150](../../src/state/controller.ts#L150)), and the migration rewrites any `genImage`/`genVideo` node with status `queued`/`generating` to `status: "failed", error: "Interrupted — the app closed while this was generating."` ([migrations.ts:38-47](../../src/storage/migrations.ts#L38-L47)). So the card shows **Failed / Interrupted** instead of spinning forever. The test `"loads queued/generating result cards as failed, leaves ready alone"` ([flowEngine.test.ts:366-387](../../tests/flowEngine.test.ts#L366-L387)) pins this. (Nothing re-submits the job; the user presses Run again.)

---

## 5. File by file

### 5.1 [src/plugins/gen-kit/engine.ts](../../src/plugins/gen-kit/engine.ts) — the seam and the mode switch

**(a) Purpose.** The only two functions that turn a prompt into pixels, plus the placeholder/flow switch. Its header comment draws the whole picture ([engine.ts:1-16](../../src/plugins/gen-kit/engine.ts#L1-L16)): *"caller (genFeature) ──▶ engine ──▶ jobQueue (priority + concurrency) ──▶ transport (the mode switch)"*.

**(b) Exports.**

| Export | Lines | What it does | Who calls it |
| --- | --- | --- | --- |
| `type EngineMode = "placeholder" \| "flow"` | [26](../../src/plugins/gen-kit/engine.ts#L26) | the two modes | internal; `TerminalPanel` passes the strings |
| `resolveDefaultMode()` | [38-47](../../src/plugins/gen-kit/engine.ts#L38-L47) | no `window` → `"placeholder"`; else stored `bcv:engine-mode` if valid; else `"flow"` | module init ([49](../../src/plugins/gen-kit/engine.ts#L49)); `flowEngine.test.ts:392` |
| `getEngineMode()` | [51-53](../../src/plugins/gen-kit/engine.ts#L51-L53) | read the current mode | `TerminalPanel.EngineChip` |
| `setEngineMode(next)` | [55-64](../../src/plugins/gen-kit/engine.ts#L55-L64) | change mode, persist to localStorage, log banner | `TerminalPanel.EngineChip` ([TerminalPanel.tsx:107](../../src/terminal/TerminalPanel.tsx#L107)); tests |
| `engineBanner()` | [67-71](../../src/plugins/gen-kit/engine.ts#L67-L71) | one honest sentence about where pixels come from | `setEngineMode`, `TerminalPanel` (title + mount banner) |
| `interface GenerateRequest` | [77-88](../../src/plugins/gen-kit/engine.ts#L77-L88) | `prompt, model, aspect, seed, priority?, label?, onStatus?` | `genFeature` builds it inline |
| `interface GenerateResult` | [90-95](../../src/plugins/gen-kit/engine.ts#L90-L95) | `blob, width, height, avgColor` | `genFeature` |
| `generateImage(req)` | [97-116](../../src/plugins/gen-kit/engine.ts#L97-L116) | the image seam | [genFeature.ts:220](../../src/plugins/gen-kit/genFeature.ts#L220); tests (the retired `imageGenFeature.ts` also called it — removed in Phase 0, see §8) |
| `interface GenerateVideoRequest` | [120-131](../../src/plugins/gen-kit/engine.ts#L120-L131) | `aspect?, prompt, model, mode?, durationSec, seed, priority?, label?, onStatus?` | `genFeature` |
| `interface GenerateVideoResult` | [133-140](../../src/plugins/gen-kit/engine.ts#L133-L140) | `blob, poster, width, height, avgColor` | `genFeature` |
| `generateVideo(req)` | [142-164](../../src/plugins/gen-kit/engine.ts#L142-L164) | the video seam | [genFeature.ts:287](../../src/plugins/gen-kit/genFeature.ts#L287) |

**(c) Important logic.**

- **The mode is a plain module variable** — `let mode: EngineMode = resolveDefaultMode();` ([engine.ts:49](../../src/plugins/gen-kit/engine.ts#L49)). It is *not* in a zustand store, so React does not automatically re-render when it changes. The Terminal's chip works around that (see §5.9).
- **Default is `flow` in the app, `placeholder` in tests.** The comment explains why ([engine.ts:28-37](../../src/plugins/gen-kit/engine.ts#L28-L37)): *"the placeholder silently answering real Run clicks is exactly the 'why did I get the fake video?' trap. If FlowPilot isn't running you now get a loud NETWORK-failed card + terminal checklist, not a convincing fake."* `typeof window === "undefined"` is the headless test (Vitest runs in `environment: "node"` — [vite.config.ts:23-27](../../vite.config.ts#L23-L27)).
- **`transport()`** ([engine.ts:73-75](../../src/plugins/gen-kit/engine.ts#L73-L75)) is the whole switch: `mode === "flow" ? flowTransport : placeholderTransport`. Both objects satisfy `FlowTransport`, so the rest of the function does not change.
- **The engine adapts the request shape.** The caller speaks in app words (`GenerateRequest`: `aspect`, `model` as `ModelId`). The transport speaks in wire-ish words (`FlowImageRequest`: plus `width`/`height` from `ASPECT_RENDER`, `priority` defaulted to `"normal"`) ([engine.ts:106-114](../../src/plugins/gen-kit/engine.ts#L106-L114)). This is the **adapter** step.
- **The engine passes `onStatus` to the QUEUE, not to the transport.** `onPhase` goes into `submitJob`; the transport is called as `transport().generateImage(req, { signal, progress })` ([engine.ts:89-113](../../src/plugins/gen-kit/engine.ts#L89-L113), `openRun`). Since Phase 4 the second argument is the run context: the abort signal and a `progress` reporter (the transport's old `onPhase?` parameter, which the engine never passed, was replaced by it). Consequence, unchanged: the "generating" flip on the card comes from the local queue starting the job; what FlowPilot reports arrives as **progress notes** on the run ("still queued at Google, 45 s" — the Processes tab shows them). See §8.
- **Every job is a run (Phase 4).** `openRun` ([engine.ts:89](../../src/plugins/gen-kit/engine.ts#L89)) creates a `RunRecord` in the kernel registry, owns one `AbortController`, attaches `cancel`, stamps `runId` into the ctx (every queue line reads `run=…`), moves the run to `running` on the "generating" phase and to `done` / `failed` / `cancelled` when the promise settles (`track`). Chapter 17 and `docs/handbook/runs-and-processes.md` tell the whole story.
- `label` defaults to `image "<first 32 chars of prompt>"` ([engine.ts:99](../../src/plugins/gen-kit/engine.ts#L99)); genFeature always passes a better one (`image "<name>" i/n`).

**(d) Gotchas.** The header says test mode forces the cheap model *"at low priority"* ([engine.ts:14-15](../../src/plugins/gen-kit/engine.ts#L14-L15)). The model part is true; the priority part is not wired: nothing calls `effectivePriority`, and no caller passes `priority`, so every production job sits in the `normal` lane (grep evidence in §5.6 and §8).

---

### 5.2 [src/plugins/gen-kit/jobQueue.ts](../../src/plugins/gen-kit/jobQueue.ts) — three lanes, two slots, one narrator (Phase 3: `JobOptions.ctx?` stamps every narration line; Phase 4: `JobOptions.signal?` makes a job cancellable and `onPhase` reports five steps — queued, generating, ready, failed, cancelled)

**(a) Purpose.** A small in-memory queue so that (header, [jobQueue.ts:1-12](../../src/plugins/gen-kit/jobQueue.ts#L1-L12)) *"at most `concurrency` requests hit the API at once (like ingestQueue), priority lanes are respected (high → normal → low, FIFO within a lane), every lifecycle transition … is reported to the caller AND narrated in the terminal with timings."* It is **transport-agnostic**: `run` is any async function.

**(b) Exports.**

| Export | Lines | What | Who calls |
| --- | --- | --- | --- |
| `interface JobOptions<T>` | [37-52](../../src/plugins/gen-kit/jobQueue.ts#L37-L52) | `label`, `priority?`, `run: (ctx: JobRunCtx) => Promise<T>`, `onPhase?`, `onProgress?`, `ctx?`, `signal?` (Phase 4) | `engine.ts` |
| `interface JobRunCtx` | [31-35](../../src/plugins/gen-kit/jobQueue.ts#L31-L35) | what `run` receives: `signal?` + `progress(pct?, note?)` | the transports (through the engine) |
| `submitJob<T>(opts)` | [82-158](../../src/plugins/gen-kit/jobQueue.ts#L82-L158) | enqueue; returns a Promise that resolves/rejects with `run`'s result; an aborted `signal` removes a waiting job from its lane ([92](../../src/plugins/gen-kit/jobQueue.ts#L92)) or races a running one ([118](../../src/plugins/gen-kit/jobQueue.ts#L118)) | `engine.ts` (`openRun`); tests |
| `queueStats()` | [161-163](../../src/plugins/gen-kit/jobQueue.ts#L161-L163) | `{ running, queued }` | the Processes tab and `system.snapshot` (Phase 4 — it finally has production callers); tests |

**(c) Internal logic — the queue drawn.**

```text
   submitJob(opts)
        │  id = nextId++ ; priority = opts.priority ?? "normal"
        │  lanes[priority].push({ id, label, start })      ◀── FIFO: push at the end
        │  term.debug("queue", "#id queued …")
        │  opts.onPhase("queued")      (SYNCHRONOUS, before submitJob returns)
        │  pump()
        ▼
   ┌──────────── lanes (module state) ────────────┐
   │  high:   [ ]                                 │   LANES = ["high","normal","low"]
   │  normal: [ #3, #4, #5 ]  ◀─ shift() from front│   pump() always looks at high first,
   │  low:    [ #6 ]                               │   then normal, then low.
   └──────────────────────────────────────────────┘
        │ pump(): while running < max(1, flowConfig.concurrency):
        │           lane = first non-empty lane; job = lanes[lane].shift(); running++; job.start()
        ▼
   running slots (concurrency = 2 by default)
   ┌──────────┐ ┌──────────┐
   │  #1      │ │  #2      │   start(): term.debug("#id start … waited Xms")
   │  run()…  │ │  run()…  │            onPhase("generating"); opts.run().then(ok, fail)
   └────┬─────┘ └────┬─────┘
        │ ok: running--; debug "#id done in Ns"; onPhase("ready");  resolve(result); pump()
        │ fail: running--; term.error("#id FAILED … — message", detail); onPhase("failed"); reject(err); pump()
        ▼
   the next waiting job starts in the freed slot
```

Key details:

- **Lanes are fixed arrays in module scope** ([jobQueue.ts:34-37](../../src/plugins/gen-kit/jobQueue.ts#L34-L37)); `running` and `nextId` are module counters. There is one queue for the whole app (image and video share it).
- **`pump()` reads `concurrency` fresh each time** from `getFlowConfig()` ([jobQueue.ts:44](../../src/plugins/gen-kit/jobQueue.ts#L44)) and clamps it to at least 1. So `setFlowConfig({ concurrency: 1 })` takes effect for the next start (the test at [flowEngine.test.ts:125-144](../../tests/flowEngine.test.ts#L125-L144) relies on this).
- **Priority = which array, FIFO = `push` at the back + `shift` from the front.** `LANES.find((p) => lanes[p].length > 0)` ([jobQueue.ts:46](../../src/plugins/gen-kit/jobQueue.ts#L46)) means a `high` job always jumps ahead of waiting `normal` jobs, but never interrupts a job that is already running.
- **`onPhase("queued")` is synchronous** ([jobQueue.ts:153](../../src/plugins/gen-kit/jobQueue.ts#L153)) — it fires before `submitJob` returns its Promise. The comment in `JobOptions` says so ([jobQueue.ts:44](../../src/plugins/gen-kit/jobQueue.ts#L44)).
- **Errors are logged, then re-thrown** ([jobQueue.ts:74-81](../../src/plugins/gen-kit/jobQueue.ts#L74-L81)). `errorParts(err)` splits any thrown thing into a short card-safe `message` and a long `detail`; `term.error` stores both; then `reject(...)` passes the original error up. The header says why: *"the caller owns marking its card failed."* Non-`Error` throws are wrapped in `new Error(String(err))` ([jobQueue.ts:79](../../src/plugins/gen-kit/jobQueue.ts#L79)).
- **`running--` happens before `resolve`/`reject`, and `pump()` after.** So by the time the caller's `await` continues, the slot is already free and the next job has been started.
- **Timings in every line**: `waited Xms` (time in the lane) and `done in N.Ns` (time running) ([jobQueue.ts:62-63](../../src/plugins/gen-kit/jobQueue.ts#L62-L63), [jobQueue.ts:69](../../src/plugins/gen-kit/jobQueue.ts#L69)).

**(d) Gotchas.** There is no retry and no per-job timeout in the queue itself (the flow client has a poll timeout; the placeholder is short). Cancel exists since Phase 4 but the queue does not own it: it only **observes** `opts.signal` — the engine holds the `AbortController` and attaches `abort` to the RunRecord. A cancelled running job frees its slot immediately; when the transport settles later, that result is dropped by a `settled` guard (no double `running--`, no second phase). A cancel narrates at **info**, never error. The `id` counter is per app session, so "#1" repeats after reload.

---

### 5.3 [src/plugins/gen-kit/placeholder.ts](../../src/plugins/gen-kit/placeholder.ts) — the zero-credit painters

**(a) Purpose.** Fake-but-real files made locally so you can test layout, undo, batches and piles without spending credits ([placeholder.ts:1-6](../../src/plugins/gen-kit/placeholder.ts#L1-L6)). It *implements* `FlowTransport`, which is the reason the engine can swap it in.

**(b) Exports.**

| Export | Lines | What | Who calls |
| --- | --- | --- | --- |
| `placeholderTransport: FlowTransport` | [164-174](../../src/plugins/gen-kit/placeholder.ts#L164-L174) | `generateImage(req, ctx?)` → `paintImage`, `generateVideo(req, ctx?)` → `paintVideo`; each first `throwIfAborted(ctx?.signal)` (Phase 4) | `engine.ts` (`transport()`) |

Everything else is private: `hash`, `hsl`, `paintImage`, `CAPTURE_MS`, `paintVideo`.

**(c) Internal logic.**

- **`hash(str)`** ([placeholder.ts:17-24](../../src/plugins/gen-kit/placeholder.ts#L17-L24)) is a tiny FNV-style hash (FNV = Fowler–Noll–Vo, a well-known simple hash recipe: start from a fixed number, then for each character XOR in its character code and multiply by `16777619`, keeping 32 bits). Same text → same number. The comment: *"so the same prompt gives the same colors."*
- **`hsl(h, s, l)`** ([placeholder.ts:26-28](../../src/plugins/gen-kit/placeholder.ts#L26-L28)) builds a CSS colour string; hue is wrapped with `% 360`.
- **`paintImage`** ([placeholder.ts:30-69](../../src/plugins/gen-kit/placeholder.ts#L30-L69)):
  1. `seed = hash(prompt|model|seed)`, `hue = seed % 360`, `avgColor = hsl(hue, 42, 34)`.
  2. **No DOM?** return a tiny stub Blob `"placeholder <seed>"` typed `image/png` ([placeholder.ts:38-40](../../src/plugins/gen-kit/placeholder.ts#L38-L40)) — *"the graph logic is what's under test, not the pixels."*
  3. Make a `<canvas>` of the requested `width×height`, get its 2D context ([placeholder.ts:42-45](../../src/plugins/gen-kit/placeholder.ts#L42-L45)).
  4. Fill a diagonal two-stop gradient from the hue ([placeholder.ts:48-52](../../src/plugins/gen-kit/placeholder.ts#L48-L52)); add 5 translucent circles at hash-derived positions for texture ([placeholder.ts:55-61](../../src/plugins/gen-kit/placeholder.ts#L55-L61)).
  5. `canvas.toBlob(cb, "image/jpeg", 0.85)` wrapped in a Promise ([placeholder.ts:63-65](../../src/plugins/gen-kit/placeholder.ts#L63-L65)).
  6. **Fake latency** `900 + (seed % 1400)` ms ([placeholder.ts:67](../../src/plugins/gen-kit/placeholder.ts#L67)) so the "Generating…" state is visible and cards finish staggered.
- **`paintVideo`** ([placeholder.ts:74-148](../../src/plugins/gen-kit/placeholder.ts#L74-L148)):
  1. Seed from `prompt|model|durationSec|seed`; no-DOM stub returns `video/webm` + `image/jpeg` stub Blobs ([placeholder.ts:80-88](../../src/plugins/gen-kit/placeholder.ts#L80-L88)).
  2. `drawFrame(t)` ([placeholder.ts:94-113](../../src/plugins/gen-kit/placeholder.ts#L94-L113)) paints a gradient whose hues drift with time `t` and four circles orbiting with cos/sin — an animation.
  3. **Poster** = frame at `t = 0`, encoded as JPEG ([placeholder.ts:115-118](../../src/plugins/gen-kit/placeholder.ts#L115-L118)).
  4. `stream = canvas.captureStream(30)` — a 30 fps video stream of the canvas ([placeholder.ts:122](../../src/plugins/gen-kit/placeholder.ts#L122)). Pick the first supported MIME among `video/webm;codecs=vp9`, `video/webm;codecs=vp8`, `video/webm` ([placeholder.ts:123-125](../../src/plugins/gen-kit/placeholder.ts#L123-L125)). Make a `MediaRecorder`, collect `ondataavailable` chunks, `rec.start()` ([placeholder.ts:126-130](../../src/plugins/gen-kit/placeholder.ts#L126-L130)).
  5. A `requestAnimationFrame` loop redraws frames until `CAPTURE_MS = 2400` ms have passed ([placeholder.ts:72](../../src/plugins/gen-kit/placeholder.ts#L72), [placeholder.ts:132-141](../../src/plugins/gen-kit/placeholder.ts#L132-L141)). The comment: *"How long the placeholder actually records (the badge shows the chosen duration)"* — i.e. the clip is always ~2.4 s even if the card says 8 s.
  6. `rec.stop()`, stop the tracks, await `onstop`, join chunks into one `Blob` typed with the chosen MIME ([placeholder.ts:143-146](../../src/plugins/gen-kit/placeholder.ts#L143-L146)).
- **`avgColor`** is computed from the hue, not measured.

**(d) Gotchas.** The placeholder never writes to the terminal itself; the lines you see in placeholder mode all come from `engine.ts`/`jobQueue.ts`. Since Phase 4 it honours the run context: the image path's fake-latency sleep is an `abortableSleep` and the video path checks `signal.aborted` inside every rAF tick ([placeholder.ts:142](../../src/plugins/gen-kit/placeholder.ts#L142)), stopping the recorder and its tracks before throwing `CANCELLED`. In tests (no DOM) both painters return synchronously, so there is no cancel window — the cancel tests use the mocked flow wire instead.

---

### 5.4 [src/plugins/gen-kit/catalog.ts](../../src/plugins/gen-kit/catalog.ts) — the catalogs and size tables

**(a) Purpose.** Pure data: which image/video models exist, their credits/tags/descriptions, which aspect ratios exist, how big a card is on the canvas and how big a render is in pixels, and small helpers. The header: *"Adding a model later = adding one entry here; the picker, chips and settings pill all render from this data."*

**(b) Exports (every one).**

| Export | Lines | What | Who uses it (grep) |
| --- | --- | --- | --- |
| `interface ModelInfo` | [8-17](../../src/plugins/gen-kit/catalog.ts#L8-L17) | `id, name, iconLetter, credits, badge?, tags, description` | `ModelPicker.tsx` |
| `MODELS` | [19-37](../../src/plugins/gen-kit/catalog.ts#L19-L37) | `nano-banana-pro` (450 credits, "New", Realistic) and `nano-banana-2` (333, Realistic+Fast) | `ModelPicker.tsx` |
| `MODEL_FILTER_CHIPS` | [39](../../src/plugins/gen-kit/catalog.ts#L39) | `["Realistic","Upscaling","Editing","Fast","Low Cost"]` | `ModelPicker.tsx` |
| `DEFAULT_MODEL` | [41](../../src/plugins/gen-kit/catalog.ts#L41) | `"nano-banana-2"` | `genFeature` |
| `DEFAULT_ASPECT` | [42](../../src/plugins/gen-kit/catalog.ts#L42) | `"9:16"` | `ImageGenNode`, `VideoGenNode`, `genFeature` |
| `DEFAULT_BATCH` | [43](../../src/plugins/gen-kit/catalog.ts#L43) | `1` | same as above |
| `modelById(id)` | [45-47](../../src/plugins/gen-kit/catalog.ts#L45-L47) | find or fall back to `MODELS[1]` (= nano-banana-2) | `GenImageNode`, `ImageGenNode` |
| `ASPECTS` | [49](../../src/plugins/gen-kit/catalog.ts#L49) | `["16:9","4:3","1:1","3:4","9:16"]` | `FlowCanvas`, `ImageGenNode`, `VideoGenNode` |
| `ASPECT_CARD` | [52-58](../../src/plugins/gen-kit/catalog.ts#L52-L58) | card size on the canvas per aspect (e.g. `9:16` → 176×313) | `genFeature` |
| `ASPECT_RENDER` | [61-67](../../src/plugins/gen-kit/catalog.ts#L61-L67) | render pixel size per aspect (e.g. `9:16` → 432×768) | `engine.ts` |
| `cycleBatch(b)` | [69-71](../../src/plugins/gen-kit/catalog.ts#L69-L71) | 1→2→3→4→1 | `ImageGenNode`, `VideoGenNode` |
| `interface VideoModelInfo` | [75-85](../../src/plugins/gen-kit/catalog.ts#L75-L85) | like `ModelInfo` plus `durations: number[]`, badge may be `"Low priority"` | `ModelPicker.tsx` |
| `VIDEO_MODELS` | [87-107](../../src/plugins/gen-kit/catalog.ts#L87-L107) | `veo-3-1` (620 credits, durations 4/6/8) and `omni-flash` (240, durations 4/6/8/10) | `VideoGenNode` |
| `DEFAULT_VIDEO_MODEL` | [109](../../src/plugins/gen-kit/catalog.ts#L109) | `"veo-3-1"` | `edgeRules`, `genFeature` |
| `DEFAULT_VIDEO_MODE` | [110](../../src/plugins/gen-kit/catalog.ts#L110) | `"frames"` | `edgeRules`, `VideoGenNode`, `genFeature` |
| `DEFAULT_DURATION` | [111](../../src/plugins/gen-kit/catalog.ts#L111) | `8` | `VideoGenNode`, `genFeature` |
| `videoModelById(id)` | [113-115](../../src/plugins/gen-kit/catalog.ts#L113-L115) | find or fall back to `VIDEO_MODELS[1]` (= **omni-flash**, not the default veo) | `GenVideoNode`, `VideoGenNode` |
| `clampDuration(model, sec)` | [118-121](../../src/plugins/gen-kit/catalog.ts#L118-L121) | if the model cannot do `sec`, use its longest | `FlowCanvas`, `VideoGenNode`, `batchOps`, tests |
| `VIDEO_CARD`, `VIDEO_RENDER` | [124-125](../../src/plugins/gen-kit/catalog.ts#L124-L125) | aliases for the 9:16 sizes | **unused — I found no callers outside this file** |
| `videoRefsAllowed(model, mode)` | [128-130](../../src/plugins/gen-kit/catalog.ts#L128-L130) | only `omni-flash` + `ingredients` may take VIDEO files as references | `edgeRules`, `VideoGenNode`, `genFeature` |

**(c) Duration rules.** `durations` per model is the single source of truth. `clampDuration` makes switching models safe: if you had 10 s on Omni Flash and switch to Veo 3.1, it becomes 8 s (the last entry). Chapter 10 covers where the UI calls it.

**(d) Gotchas.** The two "by id" fallbacks are not symmetric: an unknown image id falls back to Nano Banana 2 (which is also the default), but an unknown video id falls back to Omni Flash while the default is Veo 3.1. The `credits` numbers are display-only; nothing in this chapter sends them anywhere. The `badge: "Low priority"` on Veo is a label only.

---

### 5.5 [src/plugins/gen-kit/transport.ts](../../src/plugins/gen-kit/transport.ts) — the transport contract

**(a) Purpose.** The TypeScript shapes that define the seam. The header ([flowTypes.ts:1-7](../../src/plugins/gen-kit/transport.ts#L1-L7)): *"the engine … is written against the `FlowTransport` interface below and never sees HTTP. flowClient.ts is the only implementation that talks to the wire."*

**(b) Exports.**

| Export | Lines | What | Who uses |
| --- | --- | --- | --- |
| `type JobPriority = "low" \| "normal" \| "high"` | [11](../../src/plugins/gen-kit/transport.ts#L11) | lane names | engine, jobQueue, flowConfig |
| `type JobPhase = "queued" \| "generating" \| "ready" \| "failed"` | [14](../../src/plugins/gen-kit/transport.ts#L14) | lifecycle (same words as `GenStatus` in types.ts) | engine, jobQueue, placeholder, flowClient |
| `interface FlowImageRequest` | [16-25](../../src/plugins/gen-kit/transport.ts#L16-L25) | `prompt, model, aspect, width, height, seed, priority` | both transports |
| `interface FlowImageResult` | [27-32](../../src/plugins/gen-kit/transport.ts#L27-L32) | `blob, width, height, avgColor` | both transports |
| `interface FlowVideoRequest` | [34-45](../../src/plugins/gen-kit/transport.ts#L34-L45) | adds `subMode: VideoMode`, `durationSec` | both transports |
| `interface FlowVideoResult` | [47-53](../../src/plugins/gen-kit/transport.ts#L47-L53) | adds `poster: Blob` | both transports |
| `interface TransportCtx` | [63-66](../../src/plugins/gen-kit/transport.ts#L63-L66) | `{ signal?, progress?(pct?, note?) }` — what the owner hands a transport for one job (Phase 4) | engine (builds), placeholder + flowClient (honour) |
| `interface FlowTransport` | [69-72](../../src/plugins/gen-kit/transport.ts#L69-L72) | `generateImage(req, ctx?)`, `generateVideo(req, ctx?)` | engine (type), placeholder + flowClient (implement) |
| `cancelledError`, `isCancellation` | [115-131](../../src/plugins/gen-kit/transport.ts#L115-L131) | the one `CANCELLED` error, and the check every catch runs BEFORE wrapping into NETWORK | jobQueue, flowClient, placeholder, genFeature, engine |
| `type FlowErrorCode` | [67-74](../../src/plugins/gen-kit/transport.ts#L67-L74) | `SPEC_MISSING, NOT_CONFIGURED, HTTP, TIMEOUT, JOB_FAILED, BAD_RESPONSE, NETWORK` | `FlowApiError` |
| `class FlowApiError extends Error` | [81-93](../../src/plugins/gen-kit/transport.ts#L81-L93) | `code`, optional `status`, optional `detail`; `name = "FlowApiError"` | thrown only in flowClient |
| `errorParts(err)` | [96-103](../../src/plugins/gen-kit/transport.ts#L96-L103) | any thrown value → `{ message, detail? }` | jobQueue (terminal line), genFeature (card text) |

**(c) Important logic.** `errorParts` formats a `FlowApiError` as `"<CODE>: <message>"` or `"<CODE> (HTTP <status>): <message>"` with `detail = err.detail ?? err.stack`; a plain `Error` as `message` + stack; anything else as `String(err)`. Because **both** the queue's terminal line and the card use `errorParts`, *"failures read identically on the canvas and in the terminal"* ([genFeature.ts:240-243](../../src/plugins/gen-kit/genFeature.ts#L240-L243)).

**(d) Gotchas.** `SPEC_MISSING` is defined but never thrown anywhere (grep: only its definition). `CANCELLED` (Phase 4) is the one code that is **not** a failure: cards show the calm gray Cancelled face and the terminal narrates it at info. The old `FlowTransport.onPhase` parameter is gone — server-side phases arrive as `ctx.progress` notes on the run.

---

### 5.6 [src/plugins/google-flow-nodes/config.ts](../../src/plugins/google-flow-nodes/config.ts) — knobs and the cheap-tier rule

**Phase 7:** `flowConfig` is still the in-memory object every request reads, but it is no longer a hard-coded literal: `src/plugins/google-flow-nodes/settings.ts` declares `flowBaseUrl`, `flowProjectId`, `flowConcurrency` and `flowTestMode` as settings of the `kernel` pseudo-plugin (persisted in `broll-kernel`), `applyFlowSettings()` pushes them in at boot BEFORE any job can run, and `watchFlowSettings()` re-applies on change. `setFlowConfig` stays exported (the tests drive it directly).

**(a) Purpose.** Runtime settings for the FlowPilot client, and the **HARD RULE** ([flowConfig.ts:7-18](../../src/plugins/google-flow-nodes/config.ts#L7-L18)): *"while `testMode` is on — and it is ON BY DEFAULT — every request that reaches FlowPilot is forced to the cheapest tier for its mode, regardless of what the node's picker says … The card still displays the user's chosen model; only the wire request is overridden."*

**(b) Exports.**

| Export | Lines | Value / what | Who uses |
| --- | --- | --- | --- |
| `interface FlowConfig` | [22-35](../../src/plugins/google-flow-nodes/config.ts#L22-L35) | `baseUrl, projectId, testMode, concurrency, pollIntervalMs, pollTimeoutMs` | — |
| `TEST_VIDEO_MODEL` | [37](../../src/plugins/google-flow-nodes/config.ts#L37) | `"Veo 3.1 - Lite [Lower Priority]"` | `effectiveModel`, tests |
| `TEST_IMAGE_MODEL` | [38](../../src/plugins/google-flow-nodes/config.ts#L38) | `"Nano Banana 2"` | `effectiveModel`, tests |
| `TEST_PRIORITY` | [39](../../src/plugins/google-flow-nodes/config.ts#L39) | `"low"` | `effectivePriority`, tests |
| `getFlowConfig()` | [50-52](../../src/plugins/google-flow-nodes/config.ts#L50-L52) | read-only view of the one config object | engine (banner), jobQueue (concurrency), flowClient |
| `setFlowConfig(patch)` | [54-56](../../src/plugins/google-flow-nodes/config.ts#L54-L56) | `Object.assign` a partial patch (copies only the fields you pass onto the one config object) | **only tests** (the string at [flowClient.ts:95](../../src/plugins/google-flow-nodes/client.ts#L95) merely mentions it) — there is no settings UI for it |
| `effectiveModel(requested, mode)` | [59-62](../../src/plugins/google-flow-nodes/config.ts#L59-L62) | testMode on → the TEST_ model for that mode; off → as requested | `flowClient.wireModel` |
| `effectivePriority(requested)` | [65-67](../../src/plugins/google-flow-nodes/config.ts#L65-L67) | testMode on → `"low"`; off → as requested | **only tests — no production caller** |

Defaults ([flowConfig.ts:41-48](../../src/plugins/google-flow-nodes/config.ts#L41-L48)): `baseUrl "http://127.0.0.1:8001"`, `projectId ""`, `testMode true`, `concurrency 2`, `pollIntervalMs 2500`, `pollTimeoutMs 600000` (10 minutes).

**(c) Why per-mode test models.** The comment ([flowConfig.ts:11-14](../../src/plugins/google-flow-nodes/config.ts#L11-L14)) says model strings are *mode-scoped*: the free Veo tier is not a valid `mode:"image"` model, so images get the cheapest listed image model instead.

**(d) Gotchas.** Because `setFlowConfig` has no UI, changing `baseUrl`, turning `testMode` off, or pinning a `projectId` means **editing this file** (or calling it from code). The `concurrency` comment notes FlowPilot itself "allows max 6 generations in flight"; our local 2 is well under that.

---

### 5.7 [src/plugins/google-flow-nodes/client.ts](../../src/plugins/google-flow-nodes/client.ts) — the only file that talks HTTP

**(a) Purpose.** Implements `FlowTransport` against the FlowPilot service: **submit → poll → download** ([flowClient.ts:1-30](../../src/plugins/google-flow-nodes/client.ts#L1-L30)). The header calls it *"THE ONLY FILE THAT TALKS HTTP"* — read that as "the only file in the generation engine that talks HTTP". Elsewhere in the app, `docsStore.ts` calls `fetch` to reach OpenRouter for AI structuring ([docsStore.ts:318](../../src/docs/docsStore.ts#L318), chapter 12), and a few library/panel files call `fetch` on local media URLs to read bytes (chapter 11). The header lists the wire rules it honours: exact mode-scoped model strings; image settings must not carry `seconds`/`subMode`; `quantity` is always `"x1"` (*"each canvas card is its own FlowPilot job, so the existing per-card lifecycle/undo/batch contract stays intact"*); frames mode needs a `role:"start"` reference which is not plumbed; no auth because the Google login lives in FlowPilot's Chrome profile.

**(b) Exports.**

| Export | Lines | What | Who uses |
| --- | --- | --- | --- |
| `flowTransport: FlowTransport` | [313-369](../../src/plugins/google-flow-nodes/client.ts#L313-L369) | `generateImage`, `generateVideo` | [engine.ts:74](../../src/plugins/gen-kit/engine.ts#L74) |

Private pieces, in order of appearance:

- **Wire shapes** ([flowClient.ts:45-85](../../src/plugins/google-flow-nodes/client.ts#L45-L85)): `SubmitResponse { success, accepted?, valid?, errors?, jobId?, status?, error? }`, `JobClip { mediaName?, tileId?, isVideo?, localFile?, clipUrl?, thumbUrl? }`, `JobResult { expectedCount?, completedCount?, failedCount?, missingCount?, errors?, clips? }`, `GenerationJob { jobId, status, phase?, error?, result? }`, `JobResponse { success, job?, error? }`. These are what FlowPilot sends back; only some fields are used (`accepted`, `jobId`, `errors`, `status`, `error`, `result.clips[0].clipUrl/thumbUrl/mediaName`, `result.errors[].message`).
- **`requireConfig()`** ([flowClient.ts:89-100](../../src/plugins/google-flow-nodes/client.ts#L89-L100)): blank `baseUrl` → throw `NOT_CONFIGURED` **before any network**; strips a trailing slash. Test: [flowEngine.test.ts:331-345](../../tests/flowEngine.test.ts#L331-L345).
- **`fetchJson(url, init)`** ([flowClient.ts:107-137](../../src/plugins/google-flow-nodes/client.ts#L107-L137)) — the error mapper:
  - `fetch` throws → `FlowApiError("Could not reach FlowPilot.", { code: "NETWORK", detail: <message+stack+CHECKLIST> })`.
  - non-2xx → read the body; if it parses as `{ error }` use that text, else `"FlowPilot responded <status>."`; code `HTTP`, `status`, `detail = body.slice(0, 4000)`.
  - 2xx but not JSON → `BAD_RESPONSE` with the body as detail.
  - otherwise return the parsed object.
- **`fetchBytes(url)`** ([flowClient.ts:140-162](../../src/plugins/google-flow-nodes/client.ts#L140-L162)): same idea for binary; on success `res.blob()`. On error the endpoint *"emits the envelope"*, so the body is parsed for `error`.
- **`pollUntil(check, label)`** ([flowClient.ts:165-179](../../src/plugins/google-flow-nodes/client.ts#L165-L179)): loop forever: `hit = await check()`; return if defined; if `Date.now() - t0 > pollTimeoutMs` throw `TIMEOUT` (*"Timed out waiting for job J1."*, detail shows seconds waited); else sleep `pollIntervalMs`.
- **`WIRE_MODEL`** ([flowClient.ts:185-190](../../src/plugins/google-flow-nodes/client.ts#L185-L190)) maps app ids to FlowPilot strings: `nano-banana-pro → "Nano Banana Pro"`, `nano-banana-2 → "Nano Banana 2"`, `veo-3-1 → "Veo 3.1 - Lite [Lower Priority]"`, `omni-flash → "Omni Flash"`. The comment: *"keep every production default on the free video tier so nothing ever silently burns credits — upgrade the map deliberately when a paid tier is intended."* So even with `testMode` off, `veo-3-1` maps to the **Lite** tier.
- **`wireModel(appId, mode)`** ([flowClient.ts:192-194](../../src/plugins/google-flow-nodes/client.ts#L192-L194)) = `effectiveModel(WIRE_MODEL[appId] ?? appId, mode)` — map, then apply the test override.
- **`FlowPilotSettings`** ([flowClient.ts:198-205](../../src/plugins/google-flow-nodes/client.ts#L198-L205)): `mode, modelName, aspectRatio, quantity, subMode?, seconds?`.
- **`runJob(baseUrl, projectId, prompt, settings, ctx, logTag)`** ([flowClient.ts:214](../../src/plugins/google-flow-nodes/client.ts#L214)) — the shared submit/poll/pick; `ctx.signal` rides on every fetch and `ctx.progress` is called on every poll (Phase 4):
  1. payload `{ prompt, settings, ...(projectId ? { projectId } : {}) }` ([216](../../src/plugins/google-flow-nodes/client.ts#L216)); debug line with the JSON as detail; `POST {baseUrl}/api/generate-and-return` with `Content-Type: application/json` ([218-222](../../src/plugins/google-flow-nodes/client.ts#L218-L222)).
  2. `accepted === false` or no `jobId` → `JOB_FAILED` *"FlowPilot refused the request (settings validation)."* with the `errors` map flattened to `field: message` lines as detail ([223-229](../../src/plugins/google-flow-nodes/client.ts#L223-L229)). Test: [flowEngine.test.ts:269-285](../../tests/flowEngine.test.ts#L269-L285).
  3. info line *"job accepted → J1, waiting for Google Flow"*; progress note "job accepted — waiting for Google Flow" ([240](../../src/plugins/google-flow-nodes/client.ts#L240)).
  4. poll loop ([241-268](../../src/plugins/google-flow-nodes/client.ts#L241-L268)): `GET {baseUrl}/api/generation-job?jobId=<encoded>`; no `job` in the response → `BAD_RESPONSE`; status change → debug line `job J1: a → b (Ns)` with the job JSON; every 10 unchanged polls → `still <status>`; **every** poll → `ctx.progress("still <status> at Google, Ns")` ([267](../../src/plugins/google-flow-nodes/client.ts#L267)) — the run's heartbeat, so a long Google queue never looks stalled; the sleep between polls is `abortableSleep` and an abort throws `CANCELLED` plus the honesty line *"cancelled — FlowPilot may still finish it server-side; we stopped listening"* ([278](../../src/plugins/google-flow-nodes/client.ts#L278)); `"failed"` → `JOB_FAILED` with **Google's own `job.error` text** as the message (test: [flowEngine.test.ts:287-306](../../tests/flowEngine.test.ts#L287-L306)); `"complete"` → return the job.
  5. info line *"job J1 complete in Ns — downloading media"*; `clips[0]` must have a `clipUrl`, else `JOB_FAILED` with the first `result.errors[].message` or *"Job completed but delivered no media."* ([272-279](../../src/plugins/google-flow-nodes/client.ts#L272-L279)).
- **`inspectImage(blob, fallback)`** ([flowClient.ts:287-309](../../src/plugins/google-flow-nodes/client.ts#L287-L309)): no `createImageBitmap`/`document` (tests) → fallback size + grey `#3a3a44`; else decode with `createImageBitmap` (a browser function that turns image bytes into a drawable picture), draw it onto a **1×1 canvas** (the browser averages all pixels into that one), read the pixel → `#rrggbb`, real `bmp.width/height`; any error → fallback.
- **`flowTransport.generateImage`** ([flowClient.ts:314-331](../../src/plugins/google-flow-nodes/client.ts#L314-L331)): settings as in §4.1 step 9; `runJob`; `fetchBytes(baseUrl + clip.clipUrl)` (clipUrl is **relative**, so it is prefixed — pinned by the test at [flowEngine.test.ts:230-232](../../tests/flowEngine.test.ts#L230-L232)); `inspectImage`; debug `image done → <mediaName> w×h (KB)`.
- **`flowTransport.generateVideo`** ([flowClient.ts:333-368](../../src/plugins/google-flow-nodes/client.ts#L333-L368)): settings add `subMode` and `seconds: "<n>s"`; `runJob`; clip bytes; poster best-effort (warn lines at [359](../../src/plugins/google-flow-nodes/client.ts#L359) and [361](../../src/plugins/google-flow-nodes/client.ts#L361)); `avgColor` from the poster; width/height = requested.

**(c) The NETWORK failure checklist**, verbatim from [flowClient.ts:116-118](../../src/plugins/google-flow-nodes/client.ts#L116-L118):

> Checklist: is FlowPilot running (run.py, http://127.0.0.1:8001)? If it is and this is a browser/webview fetch, the service may need CORS headers for this origin (FastAPI CORSMiddleware).

Two plain-words causes: (1) the FlowPilot program is not started; (2) it is started but, because our page runs in a webview at a different origin, the browser refuses the cross-origin request unless FlowPilot sends CORS headers.

**(d) Gotchas.**
- **References are not sent.** Nothing in the request carries reference images, first/last frames, or ingredients. The canvas shows them; FlowPilot never receives them.
- **The wire has no priority field.** `FlowImageRequest.priority` arrives at the transport and is ignored.
- **Video width/height are not real** (requested render size). Image width/height are real (decoded).
- **Error body is truncated** to 4000 characters in `detail`.
- The fields `valid`, `status` (submit), `tileId`, `isVideo`, `localFile`, `phase`, `expectedCount`… are typed but unused.

---

### 5.8 [src/terminal/terminalStore.ts](../../src/terminal/terminalStore.ts) — the app-wide log store

**Phase 7:** the file moved to `src/plugins/terminal/store.ts` (the old path is a one-phase shim that re-exports `log`, `term`, `useTerminal`, `formatEntry`, `SOFT_CODES`). The service is module-evaluated and always on; it gained a per-plugin **channel** (`channel`, `setChannel`, `visibleEntries`, `channelsOf` — entries are attributed by the `pluginId` the SDK stamps).

**(a) Purpose.** One zustand store holding the terminal lines, plus two tiny APIs to write into it: legacy `log(tag, text)` (→ info) and `term.debug|info|warn|error(tag, text, detail?)` ([terminalStore.ts:1-11](../../src/terminal/terminalStore.ts#L1-L11)).

**(b) Exports.**

| Export | Lines | What | Who uses |
| --- | --- | --- | --- |
| `type TermLevel` | [14](../../src/terminal/terminalStore.ts#L14) | `"debug" \| "info" \| "warn" \| "error"` | store, panel |
| `interface TermEntry` | [16-24](../../src/terminal/terminalStore.ts#L16-L24) | `id, time, level, tag, text, detail?` | panel, `formatEntry` |
| `type TermFilter` | [26](../../src/terminal/terminalStore.ts#L26) | a level or `"all"` | panel |
| `useTerminal` (zustand store) | [67-93](../../src/terminal/terminalStore.ts#L67-L93) | see fields below | `TerminalPanel`, `ToolsRail`, tests |
| `log(tag, text)` | [96-98](../../src/terminal/terminalStore.ts#L96-L98) | legacy → `push("info", …)` | 9 modules (see table in §6) |
| `term` | [101-106](../../src/terminal/terminalStore.ts#L101-L106) | four level functions | engine, jobQueue, flowClient, genFeature |
| `formatEntry(e)` | [109-112](../../src/terminal/terminalStore.ts#L109-L112) | `"HH:MM:SS [LEVEL] [tag] text"` + newline + detail | copy button, tests |

**Store fields** (`TerminalState`, [terminalStore.ts:28-39](../../src/terminal/terminalStore.ts#L28-L39)):

| Field | Meaning |
| --- | --- |
| `open: boolean` | is the panel shown; initial value from `localStorage["bcv:terminal-open"] !== "0"` → **open by default** ([50-57](../../src/terminal/terminalStore.ts#L50-L57)) |
| `entries: TermEntry[]` | the lines, capped at `MAX = 600` ([41](../../src/terminal/terminalStore.ts#L41)); `push` keeps the last 599 and appends ([90](../../src/terminal/terminalStore.ts#L90)) |
| `filter: TermFilter` | the active chip, default `"all"` |
| `unseenErrors: number` | errors pushed while `open === false`; shown as the red badge; reset to 0 when opening ([78](../../src/terminal/terminalStore.ts#L78), [84](../../src/terminal/terminalStore.ts#L84)) |
| `toggle()` | flip `open`, persist, acknowledge badge if opening |
| `setOpen(open)` | set explicitly, persist, acknowledge if opening |
| `clear()` | empty `entries`, zero `unseenErrors` |
| `setFilter(f)` | change the chip |
| `push(level, tag, text, detail?)` | append an entry with `id = nextId++` and `time = stamp()` (24-hour local time, [44-46](../../src/terminal/terminalStore.ts#L44-L46)); bump `unseenErrors` if `level === "error"` and closed |

**(c) Why a store and not `console.log`.** Because the terminal is a **UI**: React components subscribe to `entries` and re-render on every push. `console.log` would only reach DevTools, which end-users of a desktop app do not open.

**(d) Gotchas.** `persistOpen`/`initialOpen` are wrapped in try/catch so tests without `localStorage` do not crash. The 600-line cap means very chatty sessions lose their oldest lines — copy errors early.

---

**Phase 3 (structured terminal).** `TermEntry` gained `ts?: number` (numeric time — `time` is a locale string) and `ctx?: EventCtx` (correlation ids); `push` takes them as optional 5th argument, `term.debug/info/warn/error` take a 4th, and `term.withCtx(ctx)` pre-binds them for a whole flow (the job queue narrates through it, so every `queue` line carries the command id and the result card id). `formatEntry` appends ` · node=… cmd=…` when ids are present. The store also SUBSCRIBES to the event hub: `command.failed` becomes a `cmd` line (soft codes warn, real failures error — `SOFT_CODES` lives here now), and every push announces `terminal.entry {id, level, tag}` — ids only, never the text. It never subscribes to `*` (a wildcard would evict real errors from the 600-entry ring).

### 5.9 [src/terminal/TerminalPanel.tsx](../../src/terminal/TerminalPanel.tsx) — the right-docked terminal (the one that is mounted)

**Phase 7:** the panel is a `canvas-right` PANEL contribution of the `terminal` plugin (`src/plugins/terminal/`): the shell renders the slot where the panel used to be hard-mounted. New: the channel dropdown next to the level chips; "Doc JSON" dispatches `docs.printJson` (no docs-store import); the engine chip is read-only.

**(a) Purpose.** The terminal as *"a right-docked panel (a real flex sibling of the canvas, like the embedded library) toggled by the Terminal icon in the tools rail. Open by default"* ([TerminalPanel.tsx:1-15](../../src/terminal/TerminalPanel.tsx#L1-L15)). Mounted exactly once, in [BrollCanvasApp.tsx:82](../../src/BrollCanvasApp.tsx#L82), inside `.canvas-wrap` next to `CanvasLibPanel` and `ToolsRail`.

**(b) Exports.**

| Export | Lines | Who mounts it |
| --- | --- | --- |
| `TerminalPanel()` | [116-218](../../src/terminal/TerminalPanel.tsx#L116-L218) | `BrollCanvasApp` |

Private: `copyText` ([25-44](../../src/terminal/TerminalPanel.tsx#L25-L44)), `FILTERS` ([46-52](../../src/terminal/TerminalPanel.tsx#L46-L52)), `TermLine` ([54-92](../../src/terminal/TerminalPanel.tsx#L54-L92)), `EngineChip` ([95-114](../../src/terminal/TerminalPanel.tsx#L95-L114)).

**(c) Internal logic.**

- **`copyText`** tries `navigator.clipboard.writeText`, and on failure falls back to a hidden `<textarea>` + `document.execCommand("copy")` — *"WebView2-safe fallback"* (the clipboard API can be blocked in the Tauri webview).
- **`TermLine`** renders one entry: head row (`.term-time`, `.term-level`, `.term-tag`, copy button `.term-copy` — always visible in red for errors via the `always` class), then `.term-msg` with the text in a `<pre>`, a `detail` expander button if `e.detail` exists, and the `<pre class="term-detail">` when expanded. The copy button copies `formatEntry(e)` (message **and** detail) and shows a check mark for 1.2 s.
- **`EngineChip`** — the engine toggle UI. It calls `getEngineMode()` on each render. Because the mode lives outside React, it subscribes to `useTerminal((s) => s.entries.length)` ([TerminalPanel.tsx:98](../../src/terminal/TerminalPanel.tsx#L98)) so that the banner line `setEngineMode` logs makes it re-render ("subscribe to entries so the chip re-reads the mode after setEngineMode logs its banner"). On click it flips the mode and toasts. CSS: `.term-engine.flow` (accent/orange) vs `.term-engine.fake` (yellow) ([styles.css:2051-2058](../../src/styles.css#L2051-L2058)). (My reading: even if `entries.length` did not change because the 600 cap was hit, the parent `TerminalPanel` subscribes to `entries` itself and re-renders its children, so the chip still updates.)
- **`TerminalPanel`**:
  - selectors: `open`, `entries`, `filter`; `manualW = useApp.inspectorW["terminal"]` (persisted width, chapter 06); `visible` = filtered entries; `errorCount` for the Error chip ([117-126](../../src/terminal/TerminalPanel.tsx#L117-L126)).
  - **Banner on mount**: `useEffect(() => push("info","gen", engineBanner()), [])` ([129-131](../../src/terminal/TerminalPanel.tsx#L129-L131)) — the first line you see in a fresh session tells you which engine is live. (It is the first line because React runs a child's effects before its parent's: the panel's banner effect fires before `BrollCanvasApp`'s `initApp()` effect, which is what starts logging. My reading: the comment says "once per app session", but strictly it is once per *mount* — if you leave to the project gate and re-enter a project, the whole canvas tree remounts and the banner prints again.)
  - **Autoscroll only while pinned** ([134-137](../../src/terminal/TerminalPanel.tsx#L134-L137), [142-146](../../src/terminal/TerminalPanel.tsx#L142-L146)): `pinnedRef` is true when the scroll position is within 24 px of the bottom; scrolling up holds still.
  - `if (!open) return null` ([139](../../src/terminal/TerminalPanel.tsx#L139)) — hooks above this line still run, so the banner effect fires even if the panel starts closed.
  - width: stored width clamped to `[280, 60% of window]`, default 360 ([140](../../src/terminal/TerminalPanel.tsx#L140)); a `.panel-resize` drag handle updates `useApp.setInspectorW("terminal", …)` ([157-173](../../src/terminal/TerminalPanel.tsx#L157-L173)).
  - header `.term-head`: title, entry count, `EngineChip`, **Doc JSON** button (prints the selected Documents-tab document's JSON as an info line — [148-153](../../src/terminal/TerminalPanel.tsx#L148-L153), chapter 12), **Clear** (trash icon).
  - filter chips `.term-filters` / `.term-chip` with the error count in bold when `> 0` ([194-205](../../src/terminal/TerminalPanel.tsx#L194-L205)).
  - body `.term-body`: the lines, or `"The app will narrate its work here."` / `"No entries at this level."` when empty.

**(d) Gotchas.** There is no keyboard shortcut for the terminal (grep of `src/shortcuts` finds none); the toggle is the `SquareTerminal` icon in `ToolsRail` ([ToolsRail.tsx:31-38](../../src/canvas/ToolsRail.tsx#L31-L38)), which also shows the unseen-error badge (`.rail-badge`) while closed.

---

**Phase 2 additions.** (1) A sixth chip, **Actions**, swaps the body for [ActionsPanel.tsx](../../src/terminal/ActionsPanel.tsx): the kernel's *action log* (the last 200 commands, newest first — time, source badge `ui`/`keyboard`/`agent`, name, duration, `ok` or the error code; hover shows the parameters or the error detail) with an **Undo** button on the most recent undoable entry of the open canvas. The tooltip says why it is not "undo *that* action": snapshot undo is last-in-first-out, so the button reverts the most recent snapshot, which may belong to a later drag or Run. The panel reads the log with `useSyncExternalStore` (the log keeps the same array reference until it changes). (2) Until Phase 3 builds the event hub, the bus's `command.completed` / `command.failed` events are narrated here by the `cmd` tag (`debug` for completions, `warn` for caller mistakes such as `BAD_PARAMS` or `NOT_AVAILABLE`, `error` for real failures with the detail under the toggle). `terminal.clear` empties the log lines but never the action log (C17).

**Phase 3 additions to the panel.** A line whose `ctx` carries a `nodeId` is a link (dotted underline + a crosshair button): clicking sets `pendingFocus {key:"id", value}` and dispatches `view.set canvas`, so the canvas centers that card and the jump itself is logged. Warn and error lines get **Copy for AI** (the sparkles button): one JSON paste with the formatted entry, the last 5 action-log entries, `engineBanner()` and `__APP_VERSION__` (defined in vite.config.ts from package.json).

### 5.10 `src/terminal/TerminalDrawer.tsx` — removed in Phase 0

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).*

It was the previous terminal UI (a collapsible bar at the bottom of the app). `TerminalPanel` (5.9) is the only terminal UI now; `BrollCanvasApp` mounts it at [BrollCanvasApp.tsx:82](../../src/BrollCanvasApp.tsx#L82). The drawer's CSS (`.term-bar`, `.term-line`, … at [styles.css:1303-1318](../../src/styles.css#L1303)) is still in the stylesheet, and README line 160 still says "the Terminal drawer at the very bottom of the whole app" — both stale.

---

### 5.11 [tests/flowEngine.test.ts](../../tests/flowEngine.test.ts) — what the tests prove

Runs under Vitest in Node (no window, no DOM; `fake-indexeddb/auto` at [line 7](../../tests/flowEngine.test.ts#L7) gives a working IndexedDB so `setPoster` succeeds). The `afterEach` ([46-57](../../tests/flowEngine.test.ts#L46-L57)) restores `fetch`, sets the engine back to `"placeholder"` and resets `flowConfig` so other suites see defaults (it resets `baseUrl`, `projectId`, `testMode`, `concurrency` and `pollIntervalMs`; `pollTimeoutMs` is not touched, but no test changes it).

**The mock FlowPilot** ([61-92](../../tests/flowEngine.test.ts#L61-L92)): `mockFlowPilot({ submit, polls, media })` replaces the global `fetch` (`vi.stubGlobal`) with a router: a URL containing `/api/generate-and-return` returns `submit` as JSON; `/api/generation-job` returns `polls[i]` in order (the last one repeats); anything else returns bytes. `submittedBody(fn)` digs the POST body back out so tests can assert the exact wire shape.

| Block | Lines | Proves |
| --- | --- | --- |
| `jobQueue` | [94-162](../../tests/flowEngine.test.ts#L94-L162) | phases `queued → generating → ready`; failure logs an error **with detail** and rejects; **normal lane drains before low** (with `concurrency: 1` and a "blocker" job holding the slot); never more than `concurrency` running (`queueStats`) |
| `engine (placeholder mode)` | [164-178](../../tests/flowEngine.test.ts#L164-L178) | `generateImage` resolves through the queue with the three phases |
| `flow mode` happy path | [181-233](../../tests/flowEngine.test.ts#L181-L233) | card ends `ready` with a `blobKey`; body has `mode:"image"`, `modelName === TEST_IMAGE_MODEL` (not the picker's Pro), `quantity:"x1"`, `aspectRatio:"9:16"`, **no** `seconds`/`subMode`, no `projectId`; clip fetched at `baseUrl + clipUrl` |
| video path | [235-267](../../tests/flowEngine.test.ts#L235-L267) | `subMode:"frames"`, `seconds:"8s"`, `modelName === TEST_VIDEO_MODEL`; card gets `blobKey` **and** `posterKey` |
| validator refusal | [269-285](../../tests/flowEngine.test.ts#L269-L285) | HTTP 200 + `accepted:false` → card `failed` with `JOB_FAILED` + "refused"; terminal detail has `modelName: Unknown model 'Bad'` |
| Google-side failure | [287-306](../../tests/flowEngine.test.ts#L287-L306) | poll `status:"failed"` → card text contains Google's `error`; `queuePending` back to 0 |
| unreachable | [308-329](../../tests/flowEngine.test.ts#L308-L329) | batch of 2 → both cards `NETWORK` / "Could not reach FlowPilot"; ≥2 error entries; last detail contains `run.py`; counter back to 0 |
| blank baseUrl | [331-345](../../tests/flowEngine.test.ts#L331-L345) | `NOT_CONFIGURED` and `fetch` never called |
| test-mode override | [348-364](../../tests/flowEngine.test.ts#L348-L364) | `effectiveModel`/`effectivePriority` force the cheap tier when on, pass through when off |
| migration | [366-387](../../tests/flowEngine.test.ts#L366-L387) | `queued`/`generating` cards load as `failed` with "Interrupted"; `ready` untouched; `schemaVersion` bumped |
| default resolution | [389-394](../../tests/flowEngine.test.ts#L389-L394) | headless → `"placeholder"` |
| terminal store | [396-421](../../tests/flowEngine.test.ts#L396-L421) | open by default; unseen-error badge counts while closed and resets on open; `formatEntry` includes `[ERROR]`, text and detail; legacy `log()` lands as `info` |

---

### 5.12 The generation types in [src/types.ts](../../src/types.ts)

| Type | Line | Values / fields | Used here for |
| --- | --- | --- | --- |
| `ModelId` | [17](../../src/types.ts#L17) | `"nano-banana-pro" \| "nano-banana-2"` | `GenerateRequest.model`, `MODELS[].id` |
| `VideoModelId` | [19](../../src/types.ts#L19) | `"veo-3-1" \| "omni-flash"` | `GenerateVideoRequest.model`, `VIDEO_MODELS[].id` |
| `VideoMode` | [21](../../src/types.ts#L21) | `"frames" \| "ingredients"` | `subMode` on the wire |
| `Aspect` | [22](../../src/types.ts#L22) | `"16:9" \| "4:3" \| "1:1" \| "3:4" \| "9:16"` | keys of `ASPECT_CARD`/`ASPECT_RENDER`, `aspectRatio` on the wire |
| `Batch` | [23](../../src/types.ts#L23) | `1 \| 2 \| 3 \| 4` | how many jobs one Run creates |
| `GenStatus` | [51](../../src/types.ts#L51) | `"queued" \| "generating" \| "ready" \| "failed" \| "cancelled"` | the card's `data.status` — the same five words as `JobPhase` since Phase 4 |
| `GenImageData` | [49-74](../../src/types.ts#L49-L74) | `status, error?, genId, batchId, blobKey?, prompt, model, aspect, width?, height?, name, avgColor?, …` | what genFeature patches from the engine result |
| `GenVideoData` | [77-100](../../src/types.ts#L77-L100) | adds `posterKey?`, `videoModel`, `durationSec` | same |

`GenStatus` (the card) and `JobPhase` (the engine) share the same five words on purpose: the engine reports a phase, the feature writes it as the card's status. `cancelled` (a card word since Phase 1) is produced since Phase 4: `run.cancel` aborts the job, the queue reports the `cancelled` phase, and `genFeature`'s catch writes the calm status (no error text, no snapshot). The kernel maps card words to run statuses in [status.ts](../../src/kernel/protocol/status.ts) (`GEN_STATUS_TO_RUN_STATUS`).

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Other end owned by |
| --- | --- | --- |
| `genFeature.ts` → `engine.ts` | `generateImage()` / `generateVideo()` with `onStatus` | chapter 10 (caller), this chapter (callee) |
| `engine.ts` → `jobQueue.ts` | `submitJob({ label, priority, onPhase, onProgress, ctx, signal, run })` | this chapter |
| `engine.ts` → the kernel run registry | `createRun` / `attachCancel` / `transition` / `progress` — one RunRecord per job (Phase 4) | chapter 17, `docs/handbook/runs-and-processes.md` |
| `jobQueue.ts` → transports | `opts.run()` → `transport().generateImage/Video(req)` | this chapter |
| `jobQueue.ts` → `flowConfig.ts` | `getFlowConfig().concurrency` | this chapter |
| `flowClient.ts` → FlowPilot | HTTP `fetch` to `http://127.0.0.1:8001/api/*` | **external program** (not in repo) |
| `flowClient.ts` → `flowConfig.ts` | `getFlowConfig()`, `effectiveModel()` | this chapter |
| engine/queue/flowClient/genFeature → `terminalStore.ts` | `term.debug/info/warn/error` | this chapter |
| 9 other modules → `terminalStore.ts` | legacy `log(tag, text)` | docsStore (13 calls), libraryStore (6), FlowCanvas (7), projectsStore (4), frameAssign (2), clipboard (2), canvasBuilder (1), DocsView (1) — galleryStore's two calls left with the file in the post-completion cleanup — chapters 05, 06, 07, 11, 12, 13, 14 (recounted after Phase 0: `LeftPanel` was removed in Phase 0 and its two calls moved to `frameAssign.ts`; FlowCanvas lost one call when the "Make available globally" item was removed) |
| `ToolsRail.tsx` → `terminalStore.ts` | `useTerminal(s => s.open / s.unseenErrors)`, `toggle()` | chapter 06 |
| `TerminalPanel.tsx` → `engine.ts` | `getEngineMode`, `setEngineMode`, `engineBanner` | this chapter |
| `TerminalPanel.tsx` → `appStore` | `toast()`, `inspectorW["terminal"]`, `setInspectorW` | chapter 04 / 06 |
| `TerminalPanel.tsx` → `docsStore`/`docsCore` | `documentJson(doc)` for the Doc JSON button | chapter 12 |
| `genFeature.ts` → `canvasStore` | `updateNodeData` (status/blobKey patches), `mutate` (insert cards) | chapter 04 |
| `genFeature.ts` → storage | `getStorage().setPoster(key, blob)` → IndexedDB `posters` store | chapter 04 |
| `genFeature.ts` → `posterUrls.ts` | `primePosterUrl(key, blob)`; cards read with `usePosterUrl` | chapter 08 |
| `genFeature.ts` → the event hub | `workPending(±1, "gen")` → `work.pendingChanged` → the appStore adapter → `queuePending` → StatusBar "processing N…" | chapter 04 / 06 / 17 |
| `migrations.ts` → cards | rewrites stale `queued/generating` to `failed` "Interrupted" | chapter 04 |
| `models.ts` → UI | `MODELS`, `VIDEO_MODELS`, `ASPECTS`, `cycleBatch`, `clampDuration`, `videoRefsAllowed`, `modelById`, `videoModelById` | chapters 05 (nodes, `ModelPicker`, `edgeRules`), 10 (`batchOps`) |
| `engine.ts` → `models.ts` | `ASPECT_RENDER` | this chapter |

**Terminal narration by module** (counts from grep): `flowClient.ts` 11 `term.*` calls (7 debug, 2 info, 2 warn), `jobQueue.ts` 4 (3 debug, 1 error), `engine.ts` 3 (2 debug, 1 info), `genFeature.ts` 2 info, plus the 38 legacy `log()` calls in the nine modules above. Tags you will see: `[gen]`, `[queue]`, `[flow]`, `[json]`, and the legacy ones (`[docs]`, `[library]`, `[gallery]`, `[batch]`, …).

---

## 7. System design view

### 7.1 Patterns, with evidence

- **Seam / Strategy (pluggable transport).** (Strategy = the design-pattern name for "several interchangeable ways to do one job, picked at runtime".) Two implementations of one interface, chosen at runtime by a one-line switch ([engine.ts:73-75](../../src/plugins/gen-kit/engine.ts#L73-L75)). The comment in `placeholder.ts` says it directly: *"They implement FlowTransport so the engine can swap between 'placeholder' and 'flow' without caring which is behind the seam."* What it buys: every higher layer (cards, batches, piles, undo, tests) is written once and works with both.
- **Dependency inversion.** (= the high-level code depends on an interface, and the low-level details are written to fit that interface — not the other way round.) The engine depends on the *abstract* `FlowTransport` ([flowTypes.ts:61-64](../../src/plugins/gen-kit/transport.ts#L61-L64)), not on HTTP. `flowTypes.ts` header: *"every endpoint path, auth header, and poll shape goes there [flowClient] and ONLY there."* The concrete HTTP details are pushed to the edge.
- **Bounded worker pool with priority lanes.** (Worker pool = a fixed number of "slots" that take work from a waiting line; "bounded" = never more than that many at once.) `jobQueue` is a fixed-size pool (`concurrency`) fed by three FIFO arrays ([jobQueue.ts:34-52](../../src/plugins/gen-kit/jobQueue.ts#L34-L52)). The header ties it to the media `IngestQueue` ("like ingestQueue") — same idea (and the same default of 2, [ingestQueue.ts:17](../../src/media/ingestQueue.ts#L17), chapter 08), plus lanes and narration.
- **Adapter.** The engine translates `GenerateRequest` (app words) into `FlowImageRequest` (transport words), adding `width/height` from `ASPECT_RENDER` ([engine.ts:106-114](../../src/plugins/gen-kit/engine.ts#L106-L114)).
- **Observer / callbacks for lifecycle.** (Observer = "tell me when something happens" — the interested party hands over a function and gets called back.) `onPhase` lets the queue tell the card about transitions without the queue knowing what a card is ([jobQueue.ts:153](../../src/plugins/gen-kit/jobQueue.ts#L153) queued, [107](../../src/plugins/gen-kit/jobQueue.ts#L107) generating, [131](../../src/plugins/gen-kit/jobQueue.ts#L131) ready, [145](../../src/plugins/gen-kit/jobQueue.ts#L145) failed, [99](../../src/plugins/gen-kit/jobQueue.ts#L99) cancelled).
- **Errors as data with two audiences.** `FlowApiError { code, status, detail }` + `errorParts` produce a short string for the card and a long one for the terminal copy button ([flowTypes.ts:76-103](../../src/plugins/gen-kit/transport.ts#L76-L103)). The queue logs and re-throws so that *"the caller owns marking its card failed"*.
- **Centralised narration (pub/sub through a store).** (pub/sub = publish/subscribe: writers "publish" lines without knowing who reads them; readers "subscribe" and get told when something new arrives.) Everyone writes to one zustand store; the panel subscribes. This is what makes the terminal the "debugging surface" the comments talk about ([terminalStore.ts:48](../../src/terminal/terminalStore.ts#L48)).
- **Safe-by-default configuration.** `testMode: true` + `WIRE_MODEL` on the Lite tier means the app cannot accidentally spend on a paid video tier; the comments say so in three places ([flowConfig.ts:7-18](../../src/plugins/google-flow-nodes/config.ts#L7-L18), [flowClient.ts:181-184](../../src/plugins/google-flow-nodes/client.ts#L181-L184), [engine.ts:14-15](../../src/plugins/gen-kit/engine.ts#L14-L15)).
- **Loud failure over silent fake.** The default mode in the app is `flow`, so a missing FlowPilot produces a red card and a checklist instead of a believable fake ([engine.ts:28-37](../../src/plugins/gen-kit/engine.ts#L28-L37)).

### 7.2 Trade-offs

- **Per-card jobs (`quantity: "x1"`).** A batch of 4 = 4 FlowPilot jobs, not one job with 4 tiles. Simpler lifecycle/undo per card (the comment's reason), at the cost of 4 submits and 4 poll loops.
- **Polling, not push.** FlowPilot also offers WebSockets (the config comment says "REST + WS live on the same port"), but the client polls every 2.5 s. Simple and robust; a little latency and chatter.
- **Local concurrency 2** keeps the browser and FlowPilot calm, but long Google waits (minutes) mean a batch of 4 videos needs two "rounds".
- **Mode in a module variable**, not a store: simplest possible switch, but React cannot see it change — hence the chip's subscription trick.
- **No references on the wire.** Honest failure ("frames mode requires a start reference") rather than a half-working upload path.
- **600-line terminal cap**: memory stays small; old lines disappear.

### 7.3 What the design protects

- **Undo correctness** — only the card insertion is a snapshot; phase patches use `updateNodeData` which deliberately takes no snapshot ([canvasStore.ts:84](../../src/state/canvasStore.ts#L84)), so Ctrl+Z never has to "un-generate" a status tick.
- **Credits** — test mode and the Lite mapping.
- **Debuggability** — every failure is on the card *and* in the terminal with full detail and a copy button; the first terminal line of a session is the engine banner.
- **Offline / no-FlowPilot behaviour** — `NOT_CONFIGURED` before any network, `NETWORK` with a checklist, the placeholder as a one-click fallback.
- **Restart safety** — the migration turns stale in-flight cards into "Interrupted".

### 7.4 How you would extend it

- **Add a third transport (say, a direct API):** implement `FlowTransport` in a new file; add a mode string to `EngineMode` ([engine.ts:26](../../src/plugins/gen-kit/engine.ts#L26)); extend `transport()` ([engine.ts:73-75](../../src/plugins/gen-kit/engine.ts#L73-L75)), `engineBanner()` and the chip's toggle logic ([TerminalPanel.tsx:106](../../src/terminal/TerminalPanel.tsx#L106)). Nothing in genFeature changes.
- **Add a model:** one entry in `MODELS`/`VIDEO_MODELS` ([models.ts:19](../../src/plugins/gen-kit/catalog.ts#L19), [87](../../src/plugins/gen-kit/catalog.ts#L87)), the id in `ModelId`/`VideoModelId` ([types.ts:17-19](../../src/types.ts#L17-L19)), and its FlowPilot string in `WIRE_MODEL` ([flowClient.ts:185-190](../../src/plugins/google-flow-nodes/client.ts#L185-L190)).
- **Really use priority:** pass `priority` from the caller (nothing does today), and/or call `effectivePriority` in the engine; add a wire field in `FlowPilotSettings` if FlowPilot supports one.
- **Send references:** extend `FlowVideoRequest`/`FlowImageRequest` with reference data, have genFeature collect the ref nodes' blobs, and add the upload step in `flowClient` — the comment at [flowClient.ts:24-27](../../src/plugins/google-flow-nodes/client.ts#L24-L27) marks this as the known gap.
- **Turn off test mode / change the URL:** today, edit `flowConfig.ts` or call `setFlowConfig` from code; a Settings UI would call `setFlowConfig` (chapter 13 is where settings live).
- **A new terminal tag:** just call `term.info("mytag", …)` — no registration needed.

---

## 8. Things that trip people up

1. **"Generating…" does not mean Google started.** In flow mode the card flips to `generating` when the *local queue* starts the job — before the POST. What FlowPilot reports arrives as **progress notes** on the run ("still queued at Google, 45 s", every poll) — see them in the Processes tab or on `run.progress`; the terminal's `[flow] job J1: queued → generating` line marks the real server-side moment.
2. **Priority is a no-op today.** No production caller passes `priority`; `effectivePriority` is called only by the test; the wire carries no priority. All jobs are `normal`. The engine header's "at low priority" ([engine.ts:15](../../src/plugins/gen-kit/engine.ts#L15)) is aspirational.
3. **The picker lies on purpose in test mode.** The card says Nano Banana Pro / Veo 3.1; the wire says Nano Banana 2 / Veo 3.1 Lite. That is the documented test discipline, not a bug ([flowConfig.ts:16-17](../../src/plugins/google-flow-nodes/config.ts#L16-L17)). Note too that even with `testMode` off, `veo-3-1` maps to the **Lite** tier via `WIRE_MODEL`.
4. **Your references are not sent to FlowPilot.** The canvas shows first/last frames and ingredient piles, but `generateVideo` sends only prompt + settings. Frames mode therefore fails at FlowPilot's validator until upload is plumbed.
5. **FlowPilot and `docs.html` are not in this repo.** Grep finds `docs.html` and `run.py` only inside code comments (`flowClient.ts`, `flowConfig.ts`, `flowTypes.ts`, one line of `TerminalPanel.tsx`), two error-message strings in `flowClient.ts` (the `NOT_CONFIGURED` detail at [flowClient.ts:95-96](../../src/plugins/google-flow-nodes/client.ts#L95-L96) and the NETWORK checklist at [flowClient.ts:116](../../src/plugins/google-flow-nodes/client.ts#L116)), and the tests — never as a real file. You need the separate FlowPilot program running at `127.0.0.1:8001` (and it may need CORS for the webview origin).
6. **Default engine differs by environment.** App window → `flow` (unless you toggled); tests → `placeholder`. The stored toggle is in `localStorage["bcv:engine-mode"]`.
7. **`setFlowConfig` has no UI.** `baseUrl`, `projectId`, `testMode`, `concurrency`, poll settings are code-only.
8. **Stale tooltips:** the Run buttons still say "Generate (placeholder renders for now)" ([ImageGenNode.tsx:127](../../src/canvas/nodes/ImageGenNode.tsx#L127), [VideoGenNode.tsx:167](../../src/canvas/nodes/VideoGenNode.tsx#L167)) although the app defaults to FlowPilot.
9. **Stale docs and retired files:** README line 160 still says the Terminal is a "drawer at the very bottom" (it is a right-docked panel; the old `TerminalDrawer.tsx` was removed in Phase 0). `src/gen/` today holds `engine.ts`, `jobQueue.ts`, `placeholder.ts`, `models.ts`, `genFeature.ts`, `batchOps.ts` and the `flow/` folder — `imageGenFeature.ts`, an older image-only feature file that only its own test imported, was removed in Phase 0 together with that test; production has always used `genFeature.ts`.
10. **Unused exports** (grep-confirmed): `effectivePriority` (tests only), `VIDEO_CARD`/`VIDEO_RENDER` (nobody), `FlowErrorCode "SPEC_MISSING"` (never thrown). `queueStats` gained production callers in Phase 4 (the Processes tab, `system.snapshot`). (`TerminalDrawer`, the old never-mounted export, was removed in Phase 0.)
11. **Video size and colour are approximations.** Width/height come from the requested render size; `avgColor` from the thumbnail (or grey `#3a3a44` if it could not be decoded). Image size is real.
12. **The placeholder video is always ~2.4 s** even if the card says 8 s (`CAPTURE_MS`), and the placeholder image waits an artificial 0.9–2.3 s.
13. **Windows/WebView2 realities:** the clipboard API may be blocked, so copy has an `execCommand` fallback; `MediaRecorder` MIME support is probed at runtime (`vp9` → `vp8` → plain webm); `fetch` to `127.0.0.1` from the webview origin is a cross-origin request, hence the CORS note in the checklist.
14. **Closing the app mid-generation** leaves no job to resume; the card reopens as "Interrupted". Run again.
15. **Terminal lines are capped at 600** and the `#id` job numbers restart each session.

---

## 9. Check yourself

1. **Which two functions are "the seam", and what does the caller NOT know?** — `generateImage()` and `generateVideo()` in `engine.ts`; the caller does not know whether a fake painter or FlowPilot/Google Flow produced the pixels.
2. **In what order does `pump()` pick jobs, and how many can run at once?** — `high` lane first, then `normal`, then `low`; FIFO inside a lane; at most `flowConfig.concurrency` (default 2) running.
3. **Which `onPhase` call is synchronous, and which phase does genFeature actually react to?** — `"queued"` fires inside `submitJob` before it returns; genFeature only reacts to `"generating"` (it sets `ready`/`failed` itself after the Promise settles).
4. **What decides the default engine mode, and where is a manual choice stored?** — `resolveDefaultMode()`: no `window` → `placeholder`; else `localStorage["bcv:engine-mode"]` if set; else `flow`.
5. **What three HTTP calls does one FlowPilot image job make?** — `POST /api/generate-and-return`, repeated `GET /api/generation-job?jobId=…`, then `GET {baseUrl}{clipUrl}` for the bytes (videos add a `GET` for the thumbnail).
6. **You pick Nano Banana Pro and Run. What model name goes on the wire, and why?** — `"Nano Banana 2"`, because `testMode` is `true` by default and `effectiveModel` forces the cheapest image model.
7. **FlowPilot is not running. What does the card say and where is the checklist?** — The card says `NETWORK: Could not reach FlowPilot.`; the checklist (run.py / port 8001 / CORS) is in the `detail` of the `[ERROR] [queue] #N FAILED …` terminal line (copy button).
8. **Where do the generated bytes end up, and under what key?** — In IndexedDB's `posters` store via `getStorage().setPoster`, key `genimg:<nodeId>` for images, `genvid:<nodeId>` + `poster:genvid:<nodeId>` for videos.
9. **How does the placeholder make a real video file without any server?** — It draws animated frames on a `<canvas>`, turns the canvas into a stream with `captureStream(30)`, records it with `MediaRecorder` for 2.4 s, and joins the chunks into a WebM Blob; the poster is the first frame as JPEG.
10. **Why does a card that was "generating" show "Interrupted" after a restart?** — The queue lives only in memory; `migrateDoc` rewrites stale `queued`/`generating` result cards to `failed` with that message at load time.
11. **Which terminal component is actually on screen, and how do you open/close it?** — `TerminalPanel` (right-docked, mounted in `BrollCanvasApp`); the `SquareTerminal` button in `ToolsRail` calls `useTerminal.toggle()`; the old bottom `TerminalDrawer` was removed in Phase 0.
12. **Name two things the comments promise that the code does not do yet.** — Sending references (first/last frame, ingredients) to FlowPilot; applying a low priority lane in test mode (`effectivePriority` is never called).
