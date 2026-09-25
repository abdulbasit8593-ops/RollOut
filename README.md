# B-Roll Canvas

B-Roll Canvas is a desktop app for making short videos out of generated and collected clips. The **Studio** tab is the main video editor: a multi-track timeline with a preview, growing toward a complete CapCut-style editor. The **canvas** is the thinking and generating brain: generation providers (Google Flow today, others later) are nodes on an infinite canvas, and while clips are still generating the user makes fast edits right there — a **sequence card** puts one clip over another as B-roll, and the **strip under the canvas** shows the selected clip's own timeline for In / Out / speed. Canvas sequences reach the Studio's Media panel as compound clips. The **Inspector** is for quick viewing, colour adjustments and tagging clips for the B-roll **Library**. Every user action is a command on one command bus, and a localhost MCP gateway lets an external agent (Claude Code) dispatch those commands and read the terminal and the action log, so the app can be operated and diagnosed without a human at the keyboard. Performance is the core requirement: heavy work never freezes the picture.

Under the hood it is a small **kernel** (commands, events, runs, media handles, the plugin host) with every user-facing part — tabs, panels, node types, themes, settings — living as a **plugin**.

## Run it (Windows, desktop)

You need Node.js, Rust (via rustup), the MSVC build tools and the WebView2 runtime.

```bash
npm install                      # also installs the pre-commit hook
node scripts/build-worker.mjs    # once: the media-worker binary (optional — without it, hashing runs in the page)
node scripts/setup-python.mjs    # once: the Python environment for the local model nodes (optional; --cuda for an NVIDIA GPU)
npm run tauri dev                # the desktop app with hot reload
npm run tauri build              # the .msi installer, under src-tauri/target/release/bundle/msi/
```

Drag video files from Explorer onto the window. Every project, canvas and document autosaves.

## Run it (browser)

```bash
npm run dev                      # then open http://localhost:5173 in Chrome
```

The same page, with honest limits: dropped files are session-only (no real paths), the Library cannot scan folders, there are no worker processes, no agent gateway and no installed plugins, and secrets are stored unencrypted with a visible warning. Use it for UI work and quick looks; the desktop app is the real thing.

## The gates

```bash
npm run check           # before every commit: tsc, vitest, the theme-token gate, the skills-mirror check — the pre-commit hook runs it
npm run build           # before ending a session: the type check + the production bundle
bash scripts/verify.sh  # the full gate: check + build + the worker binary + cargo check / clippy -D warnings / test + the vocabulary and doorway greps
```

Any commit that touches `src-tauri/` runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand — the hook stays JavaScript-only. Vitest runs in plain Node: kernel code never touches the DOM or Tauri directly.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on port 5173 (browser mode; the Tauri CLI starts it too) |
| `npm run build` | `tsc --noEmit && vite build` → `dist/` |
| `npm run test` | `vitest run` |
| `npm run check` | the commit gate |
| `npm run tauri` | the Tauri CLI (`dev`, `build`) |
| `node scripts/build-worker.mjs` | builds `media-worker` into `src-tauri/binaries/` |
| `node scripts/setup-python.mjs [--cuda]` | makes `src-tauri/python/.venv` |
| `node scripts/scaffold.mjs <id> "<Name>"` | stamps a new plugin |

## Docs

- **`docs/architecture/00-start-here.md`** — the architecture guide: one chapter per part of the program, each with its purpose, mechanism, decisions and invariants. Written for a CS student: every term defined, always the why.
- **`docs/handbook/`** — the platform reference for plugin authors and agents (commands, events, runs, the media plane, node types, plugins, settings, theming, workers, the agent gateway). Also rendered inside the app: the **Docs** tab, together with every plugin's own `docs/index.md`.
- **`CHANGELOG.md`** — what changed, by date. The only place history lives.
- **`CLAUDE.md`** — the working agreements for anyone, human or agent, changing the code.

## Repo layout

```text
src/                 the page: kernel/ (commands, events, runs, media, plugins, registries), state/, commands/, canvas/, inspector/, media/, sidebar/, navigator/, shell/, platform/
src/plugins/         the core plugins: studio, library, gen-kit + google-flow-nodes, python-models, sequence-node, prompts, processes, settings, terminal, docs-hub
src-tauri/           the Rust shell (main.rs, gateway.rs, supervisor.rs), tauri.conf.json, the capability file, workers/media-worker, python/worker
tests/               the vitest suites (Node; fake-indexeddb for storage)
scripts/             verify.sh, build-worker.mjs, setup-python.mjs, check-theme-tokens.mjs, sync-skills.mjs, scaffold.mjs
docs/                architecture/ (the guide), handbook/ (the reference, bundled into the app), design/ (design notes)
examples/plugins/    storm-theme — an installable plugin bundle to try the consent screen with
.claude/skills/      Claude Code skills; the bcv-plugin-* folders are generated mirrors of the plugins' docs
index.html · vite.config.ts · tsconfig.json · package.json      the page's entry, bundler, type check and scripts
CHANGELOG.md · CLAUDE.md · README.md
```

## Troubleshooting

- Port 5173 busy → close the other dev server (the port is strict on purpose so the Tauri window finds it).
- Processes → Workers says `unavailable` → run the script its tooltip names and restart the app.
- The commit is refused → read the hook's output and fix the first failing step. Never `--no-verify`.
