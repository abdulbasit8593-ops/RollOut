# Phase 10: Agent Gateway (MCP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A localhost MCP gateway inside the Tauri Rust process so external agents (Claude Code, any MCP client, plain curl) can read app state and dispatch commands — plus recipes (saved command sequences with `{{param}}` templating).

**Architecture:** axum HTTP server on 127.0.0.1 spawned from a new `.setup()` hook; per-launch bearer token (uuid v4); Rust forwards MCP `tools/list`/`tools/call` and `/rpc` calls to the webview via `emit("agent://request")` and a oneshot-channel correlation map resolved by an `agent_response` invoke; the webview answers through a split bridge (Tauri transport in `src/platform/agentBridge.ts`, pure router in `src/kernel/agent/bridge.ts`, tool implementations in a new app-layer `src/agent/`); mutations go through `bus.dispatch` with `source:"agent"`; recipes live in a new `broll-kernel` v4 `recipes` store.

**Tech Stack:** Rust (axum 0.8, tokio, uuid), Tauri 2 events/invoke, TypeScript kernel, zod v4 `z.toJSONSchema`, IndexedDB (`broll-kernel`).

**Spec:** `docs/BCV_PLATFORM_PROMPT.md` §Phase 10 (P10.1–P10.4 + Gate), pre-verified in `docs/BCV_PREFLIGHT.md` §B10. Read-first chapters: 03 (commands), 05 (events), 17 (decisions).

## What the harvest corrected or confirmed (vs. spec + pre-flight)

1. **`main.rs` is 60 lines, synchronous, with NO `.setup()` hook and no `use tauri::` at all.** No `AppHandle`, no `Manager`, no `.emit` anywhere in `src-tauri`. Every piece of Rust→webview plumbing is greenfield. `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` means release builds have no console — never rely on stdout for gateway logging.
2. **Only `axum` is a genuinely new crate.** Cargo.lock already resolves tokio 1.52.3 (with mio+socket2, i.e. the `net` feature compiled), uuid 1.23.4, hyper 1.10.1, tower 0.5.3, http 1.4.2 — all transitive via tauri's own reqwest/hyper stack. Promoting tokio/uuid to direct deps reuses locked versions; axum 0.8 pins onto the existing hyper 1.x/tower 0.5 stack.
3. **`src/platform/` is in the `SLICES` set of `tests/kernelImports.test.ts`** — `src/kernel/agent/bridge.ts` may import neither `@tauri-apps/*` nor `src/platform/`. The transport must be **injected into** the kernel bridge (precedent: `createTauriSecretStore(invoke)` injected from `settingsWiring.ts:19`). This is the load-bearing structural constraint.
4. **`agent://request` cannot be a kernel hub event** (`EVENT_NAME_RE` requires `namespace.noun`) and must NOT be added to `EVENT_NAMES`/`events.md` — it is a Tauri event only. Also `token` is a poisoned key: `SECRET_KEY_RE` includes it and `assertPayloadSerializable` throws on any hub-event payload carrying a `token` string. The bearer travels only as a Tauri invoke result and HTTP header.
5. **`NO_PROJECT` does not exist today.** The bus fails unavailable commands with `NOT_AVAILABLE`. The gateway's guard (spec P10.2: every tool but the status tool returns `{code:"NO_PROJECT"}` when no project is open) is net-new JS logic in the bridge.
6. **There is no error ring.** `KernelSnapshot` has no `errors` key; `get_state`'s "last 3 errors" must be derived from `commandBus.actionLog.entries().filter(e => !e.ok).slice(-3)`.
7. **`describe_command` is nearly free:** `describeCommand` already emits JSON Schema via zod v4's `z.toJSONSchema` (`{io:"input"}` for params). `commands.list`, `nodes.describe`, `run.cancel`, `canvas.undo`, `docsHub.search` all exist and are agent-visible.
8. **No terminal read API takes `{level, limit, pluginId}`** — the tool reads `useTerminal.getState().entries` (ring of 600) and filters itself via `e.level` and `channelOf(e)` (= `ctx.pluginId ?? "core"`).
9. **`docs_list`/`docs_get` have no command wrappers** — the assembled index (with `.body`) lives in the docs-hub plugin store (`getDocsHub()`), so those tools read the store; `docs_search` reuses `searchDocs` over the same entries.
10. **The ⚡ badge is net-new rendering only** — `ActionEntry.source` already records `"agent"`; `ActionsPanel.tsx:45` and `ProcessesView.tsx:231` render plain text with class `src-${e.source}` and no per-source CSS exists.
11. **The action log is a summary, not a replay log** — `summarizeParams` cuts strings at 200 chars, arrays at 5, depth 3, and masks secret-named keys as `<secret>`. "Save last N actions as recipe" inherits those params; the save flow must refuse steps containing `<secret>` and accept the truncation caveat.
12. **The dispatch default source is `"ui"`** (`bus.ts:188`) — every gateway dispatch must pass `{source:"agent"}` explicitly. `COMMAND_SOURCES` already contains `"agent"`; no protocol change.
13. **`verify.sh` runs no cargo today** and no Rust gate exists anywhere (husky is JS-only, no CI). Phase 10 adds a cargo step to `verify.sh`; the pre-commit hook stays JS-only (a cargo build per commit would be minutes).
14. **A `recipes` store is a STORE bump, not a DB**: `KERNEL_STORES` + `KERNEL_DB_VERSION` 3→4 through the idempotent `upgradeKernelDb`; the `openDB(CONST,)` call-site count pinned to exactly 2 by `mediaPlane.test.ts:590` must not change.
15. **CSP is `null` and the webview can fetch localhost** — the Settings panel can offer a live `/health` check button with no CSP change.

## Global constraints (from CLAUDE.md + spec, binding on every task)

- All user-initiated mutations via `dispatch()`; new user actions = commands with zod schemas in `src/commands/defs/`, catalogued in `docs/handbook/command-catalog.md`.
- Kernel folder rule: nothing under `src/kernel/` imports react/@xyflow/@tauri-apps/zustand or slice folders (including `src/platform/`).
- Media moves as MediaHandles only; no Blobs in events/commands (agent tools return handles/keys, never bytes).
- Colours are tokens only (`:root` + `DEFAULT_TOKENS`); the theme gate refuses raw literals.
- Secrets (and the bearer token) never in hub events, logs, or snapshots. The token additionally never appears in terminal lines or the action log.
- One user action = one snapshot (recipes: each inner step snapshots per its own spec — logged as an accepted deviation, see M11).
- Saved-shape changes bump versions with migration + test in the same commit (here: `KERNEL_DB_VERSION` 4).
- `npm run check` before every commit; small commits `phase-10: <what> (<why>)`; `bash scripts/verify.sh` + `npm run build` at session end.
- Ask-first honoured: new Rust deps (Q1) and the gateway security posture (Q2) are blocked on explicit approval before Task 1 starts.

## Decision table

| # | Decision | Why |
|---|----------|-----|
| M1 | Add `axum = "0.8"`; promote `tokio = { version = "1", features = ["rt-multi-thread", "macros", "net", "time", "sync"] }` and `uuid = { version = "1", features = ["v4"] }` to direct deps. Nothing else. | `sync` is needed for `tokio::sync::oneshot`; everything resolves against versions already in Cargo.lock. **Ask-first Q1.** |
| M2 | Rust layout: new `src-tauri/src/gateway.rs` module; `main()` stays synchronous and gains `.manage(GatewayHandle)` + `.setup(|app| gateway::start(app))`. `start` picks the port with a **std** `TcpListener` bind loop (8517, or `BCV_AGENT_PORT`, +1 up to +9 on conflict), then spawns one `std::thread` that builds a tokio runtime and `block_on`s `axum::serve` over the listener converted via `from_std`. | Port and token are known synchronously before the window exists; no async `main`, no second runtime in the main thread. |
| M3 | Gateway is default-ON per spec, with an env kill switch `BCV_AGENT_DISABLE=1` (skip startup; `get_agent_info` reports `running:false`). | **Ask-first Q2** — the spec mandates stating the full attack-surface chain and logging the decision. |
| M4 | Token = Rust-side `uuid::Uuid::new_v4()` per launch. Surfaced to the webview only through the `get_agent_info` Tauri invoke; shown only in Settings→Agent; compared constant-time (hand-rolled XOR fold, no new crate); never logged, never on a hub event, never persisted. | JS `newId()` is `Math.random`-based — unsuitable. `token` is a poisoned hub-event key anyway (harvest #4). |
| M5 | Rust owns the HTTP + JSON-RPC/MCP envelope; JS owns tool semantics. Rust answers `initialize` (protocolVersion `2025-06-18`, `capabilities:{tools:{}}`, serverInfo) and `ping` statically, returns 202 for `notifications/initialized`, and forwards `tools/list` (method `"tools/list"`) and `tools/call` (method = tool name, params = arguments) over the bridge. JS returns plain `{ok,value}`/`{ok:false,error}`; Rust wraps into MCP `content:[{type:"text",text:JSON}]` + `isError` for `/mcp`, and passes it through raw for `/rpc`. | One tool registry (JS), no duplicated schemas in Rust; curl users get undecorated JSON. |
| M6 | Bridge split per spec + kernel rule: `src/kernel/agent/bridge.ts` = pure router (transport injected, correlation trivial reqId echo, guard, timeout, always-respond invariant); `src/platform/agentBridge.ts` = Tauri `listen`/`invoke` transport + `getAgentInfo()`; new app-layer `src/agent/` holds `tools.ts` (implementations touch kernel singleton, canvasStore, terminal store, docs-hub store, action log) and `wiring.ts` (`startAgentBridge()`, isTauri-gated, called from the boot shell like other wiring). | The kernel may not import `src/platform/` (harvest #3); tools touch plugin stores so they cannot live in the kernel either. |
| M7 | NO_PROJECT guard lives in the kernel bridge: every tool except `get_state` responds `{ok:false,error:{code:"NO_PROJECT",message:"Open a project first.",detail:"Call get_state to see status; enter a project via dispatch project.enter."}}` when the injected `projectOpen()` probe is false. Deliberately spec-verbatim (even `docs_search`/`list_commands` are guarded). | Spec P10.2 says "every tool but the status tool"; a crisp uniform signal beats per-tool nuance in v0. |
| M8 | Read tools (`get_state`, `get_graph`, `list_commands`, `describe_command`, `describe_node_types`, `get_runs`, `get_terminal`, `get_action_log`, `docs_*`) call the kernel/stores directly and write **no** action-log entries. Mutating tools (`dispatch`, `cancel_run`, `undo`) go through `bus.dispatch(..., {source:"agent"})`. The `dispatch` tool refuses commands whose descriptor is not `agentVisible` with `{code:"FORBIDDEN"}` before dispatching. | Polling reads must not flood the 200-entry action log; `uiOnly` handlers are the second defence layer. |
| M9 | JS enforces a 25s per-tool timeout (Promise.race → `{code:"TIMEOUT"}` response) under Rust's 30s oneshot timeout. The bridge responds exactly once per request on every path (success, tool throw, guard, timeout). | Rust's timeout is the backstop; the JS timeout is deterministic and vitest-testable with fake timers. |
| M10 | ⚡ badge: `ActionsPanel.tsx` and `ProcessesView.tsx` prefix the source span with `⚡ ` when `e.source === "agent"`, plus a `.src-agent` CSS rule using an existing colour token. | Data already present; rendering only (harvest #10). Theme gate forbids raw literals. |
| M11 | Recipes = 4 new **core** commands in `src/commands/defs/recipes.ts`: `recipes.list` (always, agent-visible), `recipes.apply {id, params?}` (projectOpen, agent-visible), `recipes.save {name, count}` (projectOpen, agent-visible), `recipes.delete {id}` (always, agent-visible, refuses built-ins). Store: `KERNEL_STORES.recipes`, `KERNEL_DB_VERSION = 4`, adapter mirroring `pluginStateIdb` over `openKernelDb()`. Templating: a param value that is exactly `"{{p}}"` substitutes `params.p` verbatim (any JSON type, missing → `MISSING_PARAM`); `{{p}}` inside a longer string string-interpolates; recurse objects/arrays. `apply` runs steps sequentially via `bus.dispatch` passing the caller's source through, stops on first failure, and returns `{completed, total, failed?:{index,name,error}}` as an ok result. `save` takes the last N `ok:true` action-log entries excluding `recipes.*`, refuses any step whose params contain `"<secret>"` (`SECRET_IN_PARAMS`), and stores steps as-is (truncation caveat documented). Built-in `recipe.imageBatch` is code-backed (an `expand(params) => steps[]` in the defs file; `recipes.list` merges it; `recipes.delete` refuses it). Recipe = N snapshots (one per inner mutating step) — logged accepted deviation from "one action = one snapshot". No dedicated recipes browser UI this phase; the Actions panel gets a minimal inline save form (name + N — **no `window.prompt`**, still unverified in the Tauri webview). | Core commands mean agents reach recipes through the existing `dispatch` tool — no extra MCP tools. Count 88 → **92** (coreCommands EXPECTED + catalog `_92 commands._`). |
| M12 | `get_agent_info` is a plain Tauri `#[tauri::command]` (like `secret_*`), NOT a kernel command. | Keeps the token out of the command bus/action log entirely; no catalog/EXPECTED churn. Free commands need no ACL entry. |
| M13 | `verify.sh` gains a Rust step: `(cd src-tauri && cargo check && cargo clippy -- -D warnings && cargo test)`. Pre-commit hook unchanged (JS-only); Rust-touching commits run cargo manually before committing. | The spec gate demands cargo check/clippy clean; per-commit cargo would make every commit minutes long. |
| M14 | Every bridge request is logged to the terminal JS-side (tag `agent`, info on success / warn on error) as `name`, duration, ok — never params, never the token. | Observability without leaking; `agent://log` from the spec sketch is satisfied in JS (the Rust side has no console in release anyway). |
| M15 | Settings→Agent section registered by the settings plugin (`ctx.settingsSections.add({id:"agent", title:"Agent", order:60, component:AgentSection})`): status + port, copyable token (monospace + Copy button, `navigator.clipboard` precedent), a ready-made `claude mcp add` snippet, a `/health` check button (plain `fetch`, CSP null allows it), the rotates-per-launch note and a security warning. Browser mode: the `lib-note` desktop-only line (PluginsCard precedent). | Spec P10 names the panel; the token must be copyable, so it is the opposite of a masked `SecretField`. |
| M16 | Origin check: requests carrying an `Origin` header that is not localhost/tauri are rejected 403 (DNS-rebinding hardening from the MCP streamable-HTTP spec); CLI clients send no Origin and are unaffected. No CORS headers at all (browsers being blocked is a feature). Axum's default 2MB body limit kept. | Cheap, real hardening with zero client impact. |

## Ask-first questions (blocking Task 1)

**Q1 — New Rust dependencies.** Add `axum = "0.8"` (genuinely new) and promote `tokio` (features `rt-multi-thread, macros, net, time, sync`) and `uuid` (feature `v4`) from transitive to direct in `src-tauri/Cargo.toml`. All three resolve against versions already in Cargo.lock (tokio 1.52.3, uuid 1.23.4, hyper 1.10.1/tower 0.5.3 reused by axum) — no version churn expected. OK?

**Q2 — Security posture (the spec-mandated review, stated in full).** The gateway is a **new localhost HTTP ingress in front of a webview that has `csp: null`, asset scope `**`, and fs read/write/copy/mkdir at `**`**. "The ACL file widens nothing" is true — free `#[tauri::command]`s need no capability entries and `capabilities/default.json` is untouched — but the **attack surface** does widen: anything on this machine that can speak HTTP to 127.0.0.1 and present the bearer token can dispatch any agent-visible command, and via fs-backed commands that is arbitrary file read/write as the user. Mitigations shipped: bind 127.0.0.1 only (never 0.0.0.0); bearer required on `/mcp` and `/rpc` (401 otherwise, constant-time compare); `GET /health` is the only unauthenticated route and returns just `{ok, app, version, mcp}`; token is uuid v4, rotates every launch, is shown only in Settings→Agent, and is never logged, evented, or persisted; Origin-header check against DNS rebinding; `BCV_AGENT_DISABLE=1` kill switch. **Proposed: gateway default-ON with the kill switch (spec's stance).** Alternative: a Settings toggle, default OFF (breaks the spec's plug-and-play story; agents would need a human to flip it first). Which?

## File map

**Rust (Task 1)**
- Modify: `src-tauri/Cargo.toml` — M1 deps.
- Create: `src-tauri/src/gateway.rs` — state, token, port pick, router (`/health`, `/mcp`, `/rpc`), auth + origin layers, forward/oneshot map, MCP methods, 3 unit tests (port pick, auth compare, initialize shape).
- Modify: `src-tauri/src/main.rs` — `mod gateway;`, `.manage`, `.setup`, `agent_response` + `get_agent_info` in `generate_handler!`.
- Modify: `scripts/verify.sh` — cargo step (M13).

**Kernel + platform + app layer (Tasks 2–4)**
- Create: `src/kernel/agent/bridge.ts` — `AgentTransport`, `AgentTool`, `createAgentBridge` (router, guard, 25s timeout, always-respond, terminal log hook).
- Create: `src/agent/tools.ts` — `buildAgentTools()` returning the 14 tools with hand-written JSON-Schema literals.
- Create: `src/agent/wiring.ts` — `startAgentBridge()` (isTauri-gated dynamic imports, availability probe, terminal logging).
- Create: `src/platform/agentBridge.ts` — `createTauriAgentTransport()` (listen with async-unlisten/disposed guard, `invoke("agent_response")`), `getAgentInfo()`.
- Modify: `src/BrollCanvasApp.tsx` — call `startAgentBridge()` beside the other wiring.
- Modify: `src/plugins/terminal/ActionsPanel.tsx`, `src/plugins/processes/ProcessesView.tsx` — ⚡ prefix (M10); `src/styles.css` — `.src-agent` token rule; ActionsPanel inline "save recipe" form (M11).
- Test: `tests/agentBridge.test.ts`; modify `tests/kernelImports.test.ts` (pin `src/kernel/agent/bridge.ts`).

**Recipes (Task 5)**
- Modify: `src/kernel/services/kernelDb.ts` — `recipes` store, version 4.
- Create: `src/kernel/services/recipesIdb.ts` — adapter mirroring `pluginStateIdb`.
- Create: `src/commands/defs/recipes.ts` — 4 specs + templating + `recipe.imageBatch` expansion; register in the defs barrel.
- Test: `tests/recipes.test.ts`; modify `tests/coreCommands.test.ts` (EXPECTED 92).

**Settings + docs (Tasks 6–7)**
- Create: `src/plugins/settings/AgentSection.tsx`; modify `src/plugins/settings/index.ts` (register, order 60).
- Create: `docs/handbook/agent-gateway.md` (frontmatter `name: bcv-handbook-agent-gateway`; connect snippet, curl examples, tool table, NO_PROJECT, recipes, security section).
- Modify: `docs/handbook/command-catalog.md` (`## recipes.*`, `_92 commands._`), `docs/handbook/index.md`, `docs/architecture/17-kernel-and-plugins.md` (M-table + migration log), `docs/architecture/03/05/16` touchpoints, `CHANGELOG.md`, `CLAUDE.md` ("After Phase 10" paragraph), `.claude/skills/bcv-kernel` (bridge section). `docs/handbook/events.md` is **untouched** (no new hub events — `agent://request` is a Tauri event, harvest #4).

## Tasks

### Task 1: Rust gateway (P10.1)

**Interfaces produced:** `GET /health` → `{ok,app,version,mcp}`; `POST /mcp` (JSON-RPC: initialize, ping, notifications/initialized, tools/list, tools/call); `POST /rpc` `{method,params}` → raw bridge result; Tauri commands `agent_response {reqId, result}` and `get_agent_info` → `{running, port, token}`; Tauri event `agent://request` `{reqId, method, params}`.

- [ ] **Step 1:** Add M1 deps to `Cargo.toml`; `cargo check` (expect clean resolve, no lock churn beyond the three promotions + axum tree).
- [ ] **Step 2:** Write `gateway.rs`:

```rust
// The MCP agent gateway (Phase 10). One std thread owns a tokio runtime;
// axum handlers forward to the webview and await a oneshot with a 30s timeout.
pub struct Shared {
    pub token: String,
    pub port: u16,
    pub pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
}
pub struct GatewayHandle(pub Option<Arc<Shared>>); // None when BCV_AGENT_DISABLE=1

pub fn start(app: &mut tauri::App) { /* env check → pick_port (std bind loop
    8517/BCV_AGENT_PORT..+9, keep the listener) → Shared with uuid v4 token →
    app.manage(GatewayHandle) → std::thread::spawn(runtime.block_on(serve(...))) */ }

async fn forward(shared: &Shared, app: &AppHandle, method: &str, params: Value) -> Result<Value, GwErr> {
    // reqId = uuid v4; insert oneshot tx into pending; app.emit("agent://request", {...});
    // tokio::time::timeout(30s, rx) — on timeout REMOVE the pending entry and
    // return TIMEOUT ("the app window may still be starting").
}

#[tauri::command] fn agent_response(state: State<GatewayHandle>, req_id: String, result: Value) { /* remove+send; unknown reqId = late reply after timeout → ignore */ }
#[tauri::command] fn get_agent_info(state: State<GatewayHandle>) -> Value { /* {running, port, token} */ }
```

Auth = middleware comparing `Authorization: Bearer <t>` constant-time (XOR fold), 401 + `WWW-Authenticate: Bearer` otherwise; Origin check per M16; `/health` bypasses both. MCP handler per M5 (single JSON-RPC object; batches rejected — removed in protocol 2025-06-18; unknown method → -32601). Three `#[cfg(test)]` unit tests: port increments past a taken port, auth compare accepts/rejects, initialize result shape.
- [ ] **Step 3:** Wire `main.rs` (`mod gateway;`, `.setup`, `.manage` happens inside `start`, extend `generate_handler!`). Note: `dispatch → invoke` arg mapping relies on Tauri 2's camelCase→snake_case (`reqId` → `req_id`) — keep arg names verbatim.
- [ ] **Step 4:** `cargo check && cargo clippy -- -D warnings && cargo test` clean; add the cargo step to `scripts/verify.sh`.
- [ ] **Step 5:** ACL audit: `git diff src-tauri/capabilities/` is empty; `gen/schemas` may regenerate — commit whatever `cargo` regenerates, nothing hand-edited.
- [ ] **Step 6:** Commit `phase-10: the MCP gateway server - axum on 127.0.0.1, per-launch bearer, /health /mcp /rpc, oneshot bridge to the webview (P10.1, M1-M5, Q1/Q2 approved)`.

### Task 2: Kernel bridge (P10.2)

**Interfaces produced:** `createAgentBridge({transport, tools, projectOpen, toolTimeoutMs?, log?}) => {stop()}`; `AgentTool {name, description, inputSchema, guarded, run(params)}`; response shape to Rust `{ok:true, value} | {ok:false, error:{code,message,detail?}}`.

- [ ] **Step 1:** Write failing tests in `tests/agentBridge.test.ts` with a hand-rolled fake transport (captured `respond` calls, manual request injection): reqId correlation with two interleaved requests answered out of order; `tools/list` returns `{tools:[{name,description,inputSchema}]}`; unknown tool → `METHOD_NOT_FOUND`; guarded tool with `projectOpen:false` → `NO_PROJECT` and `get_state` exempt; throwing tool → `TOOL_ERROR` (KernelError-shaped errors pass their own code through); fake-timers 25s → `TIMEOUT` and exactly one respond per request on every path; `stop()` unsubscribes.
- [ ] **Step 2:** Implement `src/kernel/agent/bridge.ts` (pure: no imports beyond kernel-internal types). Every handler path funnels through a single `respondOnce` guard.
- [ ] **Step 3:** Pin `src/kernel/agent/bridge.ts` in `tests/kernelImports.test.ts`.
- [ ] **Step 4:** `npm run check`; commit `phase-10: the kernel agent bridge - injected transport, NO_PROJECT guard, 25s always-respond router (P10.2, M6/M7/M9)`.

### Task 3: The 14 tools + ⚡ badge (P10.3)

**Interfaces produced:** `buildAgentTools(deps) => AgentTool[]` where deps = `{kernel, listCommands, actionLog, terminalEntries, docsHub, canvasGraph}` (injected for tests). Tools: `get_state` (snapshot + `recentErrors` last 3 from action log, unguarded), `get_graph` (canvasStore nodes/edges, node data bounded via `summarizeParams`), `list_commands` (agentVisible descriptors), `describe_command {name}`, `dispatch {name, params}` (agentVisible check → `FORBIDDEN`, then `bus.dispatch(..., {source:"agent"})`), `describe_node_types {query?}`, `get_runs` (active + recent), `cancel_run {runId}` (via dispatch), `get_terminal {level?, limit?, pluginId?}` (default limit 100 over the 600-ring), `get_action_log {limit?}`, `undo` (dispatch `canvas.undo`), `docs_list`, `docs_get {id}`, `docs_search {query, limit?}`.

- [ ] **Step 1:** Failing tests (same file, new describe): tools built over a fake kernel/stores — `dispatch` refuses non-agentVisible; `dispatch` passes `{source:"agent"}` (spy assert); read tools add no action-log entries (spy assert); `get_state.recentErrors` = last 3 `ok:false`; `get_terminal` filters level+pluginId+limit; `docs_get` unknown id → `NOT_FOUND`.
- [ ] **Step 2:** Implement `src/agent/tools.ts` (JSON-Schema literals hand-written per tool — plain `{type:"object", properties, required}`).
- [ ] **Step 3:** ⚡ badge: prefix in `ActionsPanel.tsx` + `ProcessesView.tsx` (`{e.source === "agent" ? "⚡ " : ""}`), `.src-agent` rule in `styles.css` using an existing token.
- [ ] **Step 4:** `npm run check`; commit `phase-10: the 14 agent tools + the lightning badge on agent actions (P10.3, M8/M10)`.

### Task 4: Transport + wiring + boot

- [ ] **Step 1:** `src/platform/agentBridge.ts` — `createTauriAgentTransport()` using `listen` from `@tauri-apps/api/event` (first use in the codebase; async-unlisten + `disposed` guard copied from `listenForOsFileDrops`), `respond` via `invoke("agent_response", {reqId, result})`, plus `getAgentInfo()`.
- [ ] **Step 2:** `src/agent/wiring.ts` — `startAgentBridge()`: `if (!isTauri) return;` then dynamic-import the platform transport, build tools with real deps, `createAgentBridge`, log each call to the terminal per M14.
- [ ] **Step 3:** Call it from `src/BrollCanvasApp.tsx` beside the existing wiring calls.
- [ ] **Step 4:** `npm run check`; commit `phase-10: agent bridge wiring - Tauri transport injected into the kernel router, browser no-op (P10.2, M6)`.

### Task 5: Recipes (P10.4)

- [ ] **Step 1:** Failing tests in `tests/recipes.test.ts`: v4 upgrade idempotent + store present; adapter CRUD over fake IDB (pluginStateIdb harness precedent); templating (exact-match any-type, embedded string, missing param → `MISSING_PARAM`, deep recursion); `apply` dispatches in order with pass-through source and stops on first failure returning `{completed,total,failed}`; `save` excludes `recipes.*`, refuses `<secret>` params, caps at the log; `delete` refuses built-ins; `imageBatch` expansion yields `count` × its step pair; `list` merges built-ins + store.
- [ ] **Step 2:** `kernelDb.ts` v4 + `recipesIdb.ts` + `defs/recipes.ts` (implementer reads `src/commands/defs/canvas.ts`/`gen.ts` to pick the exact add-image-node + start-generation command names for `imageBatch`).
- [ ] **Step 3:** `tests/coreCommands.test.ts` EXPECTED += the 4 names (92); regenerate catalog rows + `_92 commands._`.
- [ ] **Step 4:** Actions panel inline save form (name + N inputs + button dispatching `recipes.save`; no `window.prompt`).
- [ ] **Step 5:** `npm run check`; commit `phase-10: recipes - broll-kernel v4 store, list/apply/save/delete, {{param}} templating, built-in imageBatch (P10.4, M11)`.

### Task 6: Settings → Agent

- [ ] **Step 1:** `AgentSection.tsx` per M15 (getAgentInfo on mount, running/port line, monospace token + Copy, `claude mcp add --transport http broll-canvas http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"` snippet + Copy, health-check button via `fetch`, rotate note, security warning; browser → desktop-only `lib-note`).
- [ ] **Step 2:** Register in the settings plugin, order 60; `npm run check`; commit `phase-10: Settings -> Agent - status, copyable token + connect snippet, health check (M15)`.

### Task 7: Docs + skills + decision log

- [ ] **Step 1:** `docs/handbook/agent-gateway.md` (Agent-Skills frontmatter; connect walkthrough for Claude Code + curl; the 14-tool table; NO_PROJECT semantics; recipes section incl. the truncation/`<secret>` caveat; the full Q2 security chain, kill switch, token rules). Docs Hub picks it up via the glob automatically.
- [ ] **Step 2:** Catalog + handbook index rows; ch17 M-table + migration log entry + the "reads bypass dispatch" and "recipe = N snapshots" decisions; ch03/05/16 touchpoints; CHANGELOG; CLAUDE.md "After Phase 10" paragraph; bcv-kernel skill touch.
- [ ] **Step 3:** `npm run check`; commit `phase-10: docs current - agent-gateway handbook page, catalog at 92, ch17 decisions (I14)`.

### Task 8: Review round + close

- [ ] Three-lens review (design/UX, tests/regressions, spec conformance) via background agents; one fix commit; `bash scripts/verify.sh` → `PASS: gate green` (now including cargo); `npm run build`; memory update; final report with manual smokes.

## Gate (spec §Phase 10)

- `tests/agentBridge.test.ts` green (correlation, timeout, NO_PROJECT) — plus `tests/recipes.test.ts`.
- `cargo check`, `cargo clippy -- -D warnings`, `cargo test` clean; step added to `verify.sh`.
- ACL audit: `capabilities/default.json` diff empty; the security-review chain stated (Q2) and logged in ch17.
- End-to-end: curl `/health` (no auth), curl `/rpc` get_state (bearer), 401 without bearer; real MCP client = Claude Code via the Settings snippet (manual smoke).
- `docs/handbook/agent-gateway.md` exists and indexes.

## Manual smokes (user, after Task 8)

1. `curl http://127.0.0.1:8517/health` → `{ok:true,...}` with the app running.
2. Same URL `POST /rpc` without the header → 401; with `Authorization: Bearer <token from Settings>` and body `{"method":"get_state","params":{}}` → snapshot JSON.
3. Settings→Agent: token visible + both Copy buttons work + health check shows ✓; in a browser tab (npm run dev) the section says desktop-only.
4. `claude mcp add` with the snippet, then from Claude Code: list tools, call get_state, dispatch a small command — the Actions panel shows the entry with ⚡.
5. With no project open, any tool but get_state returns NO_PROJECT.
6. Save a recipe from the Actions panel after a few actions; `recipes.list` / `recipes.apply` round-trips (via the agent or the console).
7. Set `BCV_AGENT_DISABLE=1`, relaunch: /health refuses to connect, Settings says not running.
8. Restart the app: the token in Settings changed (rotation).
9. (Carried from Phase 9) Studio rename still pending its `window.prompt`-in-Tauri check.
