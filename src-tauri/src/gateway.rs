// Phase 10: the MCP agent gateway. A tiny HTTP server that runs INSIDE the app
// process so external agents (Claude Code, any MCP client, plain curl) can talk
// to B-Roll Canvas. It listens on 127.0.0.1 only — never on a network address —
// and every route except GET /health requires a bearer token that is freshly
// generated on each launch (see Settings → Agent for the copyable value).
//
// The server never answers questions itself: it forwards each call to the
// webview over the Tauri event `agent://request` and waits (max 30 s) for the
// webview to answer via the `agent_response` command.
//
// SESSIONS (the agent door v2): every MCP `initialize` answers a fresh
// `Mcp-Session-Id` header (32 lowercase hex characters, from the same random
// source as the bearer token). The client sends it back on every call, and the
// gateway forwards it to the webview as `session` (null when absent), so the
// app knows WHICH connection is calling — its role and its notices. A session id
// is not a secret and grants nothing: the bearer token stays the only gate. A "oneshot channel" is a
// single-use mailbox: the HTTP handler holds the receiving end, and the
// `agent_response` command drops the webview's answer into the sending end.
//
// SECURITY (the Q2 chain, logged in chapter 17): the capability file widens
// nothing, but this ingress makes the bearer token the single gate to every
// agent-visible command — including fs-backed ones — so the token never appears
// in logs, events or storage, and rotates every launch. Release builds have no
// console (windows_subsystem = "windows"), so nothing here logs to stdout.

use std::collections::HashMap;
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use axum::extract::State;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// The newest MCP protocol revision this server speaks.
const PROTOCOL_VERSION: &str = "2025-06-18";
/// Older revisions we also accept (we echo the client's when we know it).
const KNOWN_VERSIONS: [&str; 3] = ["2024-11-05", "2025-03-26", "2025-06-18"];
/// How long a forwarded call may wait for the webview before giving up.
const FORWARD_TIMEOUT_SECS: u64 = 30;
/// How many ports to try above the base before giving up (8517, 8518, …).
const PORT_TRIES: u16 = 10;
/// Cap on concurrent forwarded calls — an authenticated client cannot fan
/// unbounded requests into the webview.
const MAX_PENDING: usize = 256;
/// The MCP streamable-HTTP session header (HTTP header names are case-insensitive).
const SESSION_HEADER: &str = "mcp-session-id";
/// A forwarded session id longer than this is dropped (treated as none).
const MAX_SESSION_LEN: usize = 128;

pub struct Shared {
    pub token: String,
    pub port: u16,
    /// Flips false if the server thread dies, so `get_agent_info` never lies.
    running: AtomicBool,
    /// reqId → the oneshot sender the matching HTTP handler is waiting on.
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
}

impl Shared {
    /// A poisoned mutex (a panic while held) must not kill the gateway for the
    /// rest of the session — take the data anyway.
    fn lock_pending(&self) -> MutexGuard<'_, HashMap<String, oneshot::Sender<Value>>> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Removes the pending entry on drop. This is the leak-proofing: if the HTTP
/// client disconnects, axum DROPS the handler future mid-await and no ordinary
/// cleanup line runs — only destructors do.
struct PendingGuard<'a> {
    shared: &'a Shared,
    req_id: String,
}
impl Drop for PendingGuard<'_> {
    fn drop(&mut self) {
        self.shared.lock_pending().remove(&self.req_id);
    }
}

/// Managed by Tauri so the `agent_response` / `get_agent_info` commands can see
/// the server. `None` = the gateway is off (BCV_AGENT_DISABLE=1, or no free port).
pub struct GatewayHandle(pub Option<Arc<Shared>>);

/// Called once from `.setup()`. Picks the port synchronously (so `get_agent_info`
/// can answer immediately), then hands the listener to a dedicated thread that
/// owns the tokio runtime — `main()` stays synchronous.
pub fn start(app: &mut tauri::App) {
    if std::env::var("BCV_AGENT_DISABLE").ok().as_deref() == Some("1") {
        app.manage(GatewayHandle(None));
        return;
    }
    let base: u16 = std::env::var("BCV_AGENT_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8517);
    let Some((listener, port)) = pick_port(base) else {
        app.manage(GatewayHandle(None));
        return;
    };
    let shared = Arc::new(Shared {
        token: uuid::Uuid::new_v4().to_string(),
        port,
        running: AtomicBool::new(true),
        pending: Mutex::new(HashMap::new()),
    });
    app.manage(GatewayHandle(Some(shared.clone())));
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        if let Ok(rt) = tokio::runtime::Builder::new_multi_thread().enable_all().build() {
            rt.block_on(serve(listener, shared.clone(), handle));
        }
        // serve returned (or the runtime failed to build): the gateway is gone
        // for this session; Settings must say so instead of showing a dead port.
        shared.running.store(false, Ordering::Relaxed);
    });
}

/// Try 127.0.0.1:base, then base+1 … base+9. Binding with std (not tokio) keeps
/// port selection synchronous; the listener converts to tokio inside `serve`.
fn pick_port(base: u16) -> Option<(TcpListener, u16)> {
    for offset in 0..PORT_TRIES {
        let port = base.checked_add(offset)?;
        if let Ok(l) = TcpListener::bind(("127.0.0.1", port)) {
            return Some((l, port));
        }
    }
    None
}

#[derive(Clone)]
struct GwState {
    shared: Arc<Shared>,
    app: AppHandle,
}

async fn serve(listener: TcpListener, shared: Arc<Shared>, app: AppHandle) {
    if listener.set_nonblocking(true).is_err() {
        return; // the caller flips `running` to false
    }
    let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
        return;
    };
    let router = axum::Router::new()
        .route("/health", axum::routing::get(health))
        .route("/mcp", axum::routing::post(mcp))
        .route("/rpc", axum::routing::post(rpc))
        .with_state(GwState { shared, app });
    // If serve ever returns the gateway is simply gone until the next launch;
    // there is no console to report to in release builds.
    let _ = axum::serve(listener, router).await;
}

// ---------- auth ----------

/// Constant-time byte comparison so response timing never leaks how much of a
/// guessed token matched. (Hand-rolled XOR fold — not worth a crate.)
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    diff == 0
}

fn authorized(shared: &Shared, headers: &HeaderMap) -> bool {
    let Some(v) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    // RFC 7235: the auth scheme is case-insensitive ("bearer x" must work).
    let Some((scheme, given)) = v.split_once(' ') else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("bearer") {
        return false;
    }
    ct_eq(given.trim().as_bytes(), shared.token.as_bytes())
}

/// DNS-rebinding hardening from the MCP streamable-HTTP spec: a browser page on
/// an attacker's domain sends its own Origin, which we refuse. CLI clients send
/// no Origin header at all and pass untouched.
fn origin_ok(headers: &HeaderMap) -> bool {
    match headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        None => true,
        Some(o) => allowed_origin(o),
    }
}

/// Exact HOST matching. A prefix check would be the classic origin bug —
/// "http://localhost.evil.com" starts with "http://localhost" but is an
/// attacker's page. `tauri.localhost` / `asset.localhost` are the webview's
/// own origins on Windows (WebView2).
fn allowed_origin(o: &str) -> bool {
    if o.starts_with("tauri://") {
        return true;
    }
    let rest = if let Some(r) = o.strip_prefix("http://") {
        r
    } else if let Some(r) = o.strip_prefix("https://") {
        r
    } else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    // strip a :port — minding the bracketed IPv6 form [::1]:port
    let host = if let Some(h) = authority.strip_prefix('[') {
        h.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1" | "tauri.localhost" | "asset.localhost")
}

// ---------- forwarding to the webview ----------

enum GwErr {
    Timeout,
    Emit(String),
    Busy,
}

impl GwErr {
    fn code(&self) -> &'static str {
        match self {
            GwErr::Timeout => "TIMEOUT",
            GwErr::Emit(_) => "EMIT_FAILED",
            GwErr::Busy => "BUSY",
        }
    }
    /// The agent's one error shape (FR-AGT-07): what it means, what to do next, whether anything was charged.
    fn body(&self) -> Value {
        let (meaning, next, charged) = match self {
            GwErr::Timeout => (
                "The app did not answer in time; the call may still be running there.",
                "Check get_runs and get_action_log before you retry, so nothing runs twice.",
                "unknown",
            ),
            GwErr::Emit(_) => (
                "The gateway could not reach the app window, so nothing ran.",
                "Make sure the app window is open, then retry; GET /health says whether the gateway is up.",
                "no",
            ),
            GwErr::Busy => (
                "Too many calls are waiting in the app, so this one was not sent.",
                "Wait a moment and retry; call notices with wait instead of polling.",
                "no",
            ),
        };
        gw_error(self.code(), &self.message(), meaning, next, charged)
    }
    fn message(&self) -> String {
        match self {
            GwErr::Timeout => format!(
                "the app window did not answer within {FORWARD_TIMEOUT_SECS}s (it may still be starting)"
            ),
            GwErr::Emit(e) => format!("could not reach the app window: {e}"),
            GwErr::Busy => format!("too many concurrent agent calls (over {MAX_PENDING}) — retry shortly"),
        }
    }
}

/// Emit `agent://request` and await the webview's `agent_response` for this
/// reqId. The PendingGuard removes the map entry on EVERY exit — timeout,
/// emit failure, success (a no-op then) and, crucially, this future being
/// dropped because the HTTP client disconnected. Late replies are ignored.
async fn forward(st: &GwState, method: &str, params: Value, session: Option<&str>) -> Result<Value, GwErr> {
    if st.shared.lock_pending().len() >= MAX_PENDING {
        return Err(GwErr::Busy);
    }
    let req_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    st.shared.lock_pending().insert(req_id.clone(), tx);
    let _guard = PendingGuard { shared: &st.shared, req_id: req_id.clone() };
    let payload = request_payload(&req_id, method, params, session);
    if let Err(e) = st.app.emit("agent://request", payload) {
        return Err(GwErr::Emit(e.to_string()));
    }
    let waited =
        tokio::time::timeout(std::time::Duration::from_secs(FORWARD_TIMEOUT_SECS), rx).await;
    match waited {
        Ok(Ok(v)) => Ok(v),
        // Elapsed, or the sender was dropped without an answer — same outcome.
        _ => Err(GwErr::Timeout),
    }
}

// ---------- routes ----------

/// Unauthenticated on purpose (the spec's one open route). Leaks only the app
/// name, version and where the MCP endpoint lives — never the token or state.
/// Still origin-checked: a hostile web page should not even fingerprint us.
async fn health(headers: HeaderMap) -> Response {
    if !origin_ok(&headers) {
        return status_json(403, json!({ "error": "forbidden origin" }));
    }
    status_json(
        200,
        json!({
            "ok": true,
            "app": "b-roll-canvas",
            "version": env!("CARGO_PKG_VERSION"),
            "mcp": "/mcp",
        }),
    )
}

/// MCP streamable-HTTP endpoint. Rust owns the JSON-RPC/MCP envelope and
/// answers `initialize`/`ping` itself; `tools/list` and `tools/call` are
/// forwarded to the webview, which owns the tool registry and semantics.
async fn mcp(State(st): State<GwState>, headers: HeaderMap, body: String) -> Response {
    if !origin_ok(&headers) {
        return status_json(403, json!({ "error": "forbidden origin" }));
    }
    if !authorized(&st.shared, &headers) {
        return unauthorized();
    }
    let Ok(msg) = serde_json::from_str::<Value>(&body) else {
        return status_json(400, rpc_error(Value::Null, -32700, "parse error: body must be JSON"));
    };
    if msg.is_array() {
        // JSON-RPC batching was removed in MCP 2025-06-18.
        return status_json(400, rpc_error(Value::Null, -32600, "batching is not supported"));
    }
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    // A message without an id is a notification (e.g. notifications/initialized):
    // acknowledge with 202 Accepted and no body, per the MCP transport spec.
    let Some(id) = msg.get("id").cloned() else {
        return StatusCode::ACCEPTED.into_response();
    };
    if method == "initialize" {
        return initialize_response(id, &params);
    }
    let session = session_of(&headers);
    let session = session.as_deref();

    let reply = match method {
        "ping" => rpc_ok(id, json!({})),
        "tools/list" => match forward(&st, "tools/list", json!({}), session).await {
            Ok(v) if is_ok(&v) => {
                rpc_ok(id, v.get("value").cloned().unwrap_or_else(|| json!({ "tools": [] })))
            }
            Ok(v) => rpc_error_data(id, -32603, "tools/list failed in the app", v.get("error").cloned()),
            Err(e) => rpc_error_data(id, -32001, &e.message(), Some(e.body())),
        },
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            if name.is_empty() || name.starts_with("tools/") {
                rpc_error(id, -32602, "tools/call needs params.name (a tool name, not a protocol method)")
            } else {
                match forward(&st, name, args, session).await {
                    Ok(v) => rpc_ok(id, call_result(&v)),
                    Err(e) => rpc_error_data(id, -32001, &e.message(), Some(e.body())),
                }
            }
        }
        _ => rpc_error(id, -32601, &format!("unknown method \"{method}\"")),
    };
    status_json(200, reply)
}

/// Plain-JSON sibling of /mcp for curl and scripts: `{"method","params"}` in,
/// the webview's raw `{ok,value}`/`{ok:false,error}` out — no MCP envelope.
async fn rpc(State(st): State<GwState>, headers: HeaderMap, body: String) -> Response {
    if !origin_ok(&headers) {
        return status_json(403, json!({ "error": "forbidden origin" }));
    }
    if !authorized(&st.shared, &headers) {
        return unauthorized();
    }
    let Ok(msg) = serde_json::from_str::<Value>(&body) else {
        return status_json(
            400,
            json!({ "ok": false, "error": gw_error("BAD_JSON", "body must be JSON", "The request body is not JSON, so nothing ran.", "Send a JSON body: { \"method\": \"get_state\", \"params\": {} }.", "no") }),
        );
    };
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    if method.is_empty() {
        return status_json(
            400,
            json!({ "ok": false, "error": gw_error("BAD_REQUEST", "give { method, params? }", "The request names no tool, so nothing ran.", "Send { \"method\": <a tool name>, \"params\": {} }; tools/list names the tools.", "no") }),
        );
    }
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    let session = session_of(&headers);
    match forward(&st, method, params, session.as_deref()).await {
        Ok(v) => status_json(200, v),
        Err(e) => status_json(200, json!({ "ok": false, "error": e.body() })),
    }
}

// ---------- sessions ----------

/// A fresh session id: 32 lowercase hex characters — a v4 UUID without its
/// dashes, the same random source the bearer token uses (no new crate).
fn new_session_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// The caller's `Mcp-Session-Id`, when it is a plausible id (visible ASCII
/// letters, digits, `-` or `_`, at most 128 characters); anything else = none.
fn session_of(headers: &HeaderMap) -> Option<String> {
    let v = headers.get(SESSION_HEADER)?.to_str().ok()?.trim();
    let plausible = !v.is_empty()
        && v.len() <= MAX_SESSION_LEN
        && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    plausible.then(|| v.to_string())
}

/// What `agent://request` carries: the call and the caller's session (null without one).
fn request_payload(req_id: &str, method: &str, params: Value, session: Option<&str>) -> Value {
    json!({ "reqId": req_id, "method": method, "params": params, "session": session })
}

/// `initialize`, answered here with a fresh `Mcp-Session-Id` header.
fn initialize_response(id: Value, params: &Value) -> Response {
    let mut r = status_json(200, rpc_ok(id, initialize_result(params)));
    if let Ok(v) = HeaderValue::from_str(&new_session_id()) {
        r.headers_mut().insert(SESSION_HEADER, v);
    }
    r
}

// ---------- envelope helpers ----------

fn is_ok(v: &Value) -> bool {
    v.get("ok").and_then(Value::as_bool) == Some(true)
}

/// The agent's one error shape, for the errors the gateway makes itself.
fn gw_error(code: &str, message: &str, meaning: &str, next: &str, charged: &str) -> Value {
    json!({ "code": code, "message": message, "meaning": meaning, "next": next, "charged": charged })
}

fn initialize_result(params: &Value) -> Value {
    let requested = params
        .get("protocolVersion")
        .and_then(Value::as_str)
        .unwrap_or(PROTOCOL_VERSION);
    let version = if KNOWN_VERSIONS.contains(&requested) { requested } else { PROTOCOL_VERSION };
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "b-roll-canvas", "version": env!("CARGO_PKG_VERSION") },
    })
}

/// Wrap the webview's `{ok,value}`/`{ok:false,error}` into an MCP CallToolResult.
/// Tool failures ride INSIDE the result with `isError` (MCP semantics) — only
/// transport problems become JSON-RPC errors. The session's new-notice count
/// rides in `_meta.notices`, and as a second text block when it is not 0 (the
/// first block stays the answer's JSON).
fn call_result(v: &Value) -> Value {
    let ok = is_ok(v);
    let inner = if ok {
        v.get("value").cloned().unwrap_or(Value::Null)
    } else {
        v.get("error").cloned().unwrap_or_else(|| json!({ "code": "UNKNOWN" }))
    };
    let text = serde_json::to_string(&inner).unwrap_or_default();
    let mut out = json!({ "content": [ { "type": "text", "text": text } ] });
    if !ok {
        out["isError"] = json!(true);
    }
    if let Some(n) = v.get("notices").and_then(Value::as_u64) {
        out["_meta"] = json!({ "notices": n });
        if n > 0 {
            if let Some(content) = out["content"].as_array_mut() {
                content.push(json!({ "type": "text", "text": format!("notices: {n} new (the notices tool reads them)") }));
            }
        }
    }
    out
}

fn rpc_ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn rpc_error_data(id: Value, code: i64, message: &str, data: Option<Value>) -> Value {
    let mut err = json!({ "code": code, "message": message });
    if let Some(d) = data {
        err["data"] = d;
    }
    json!({ "jsonrpc": "2.0", "id": id, "error": err })
}

fn status_json(code: u16, v: Value) -> Response {
    (StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), axum::Json(v))
        .into_response()
}

fn unauthorized() -> Response {
    let mut r = status_json(401, json!({ "error": "missing or wrong bearer token" }));
    r.headers_mut()
        .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
    r
}

// ---------- Tauri commands ----------

/// The webview's answer to one `agent://request`. An unknown reqId means the
/// 30s timeout already fired and cleaned up — a late reply is silently ignored.
#[tauri::command]
pub fn agent_response(state: tauri::State<'_, GatewayHandle>, req_id: String, result: Value) {
    if let Some(shared) = state.0.as_ref() {
        if let Some(tx) = shared.lock_pending().remove(&req_id) {
            let _ = tx.send(result);
        }
    }
}

/// Feeds Settings → Agent. This is the ONLY place the token leaves Rust, and it
/// is a plain invoke result — never an event, never a log line (M4/M12).
/// `running` reflects the SERVER THREAD, not just startup — a dead thread must
/// not leave Settings showing a port that answers nothing.
#[tauri::command]
pub fn get_agent_info(state: tauri::State<'_, GatewayHandle>) -> Value {
    match state.0.as_ref() {
        Some(s) if s.running.load(Ordering::Relaxed) => {
            json!({ "running": true, "port": s.port, "token": s.token })
        }
        _ => json!({ "running": false }),
    }
}

/// The Settings "Check gateway" button. A webview fetch to 127.0.0.1 is
/// CROSS-ORIGIN (the page origin is tauri.localhost) and the gateway sends no
/// CORS headers, so the browser would always report failure — the loopback
/// probe happens here in Rust instead, where no CORS exists.
#[tauri::command]
pub async fn agent_selftest(state: tauri::State<'_, GatewayHandle>) -> Result<Value, String> {
    let (port, alive) = match state.0.as_ref() {
        Some(s) => (s.port, s.running.load(Ordering::Relaxed)),
        None => return Ok(json!({ "ok": false, "detail": "the gateway is not running" })),
    };
    if !alive {
        return Ok(json!({ "ok": false, "detail": "the gateway server thread stopped" }));
    }
    let attempt = async move {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .map_err(|e| e.to_string())?;
        s.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .await
            .map_err(|e| e.to_string())?;
        let mut buf = [0u8; 64];
        let n = s.read(&mut buf).await.map_err(|e| e.to_string())?;
        Ok::<String, String>(String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string())
    };
    Ok(match tokio::time::timeout(std::time::Duration::from_secs(3), attempt).await {
        Ok(Ok(line)) if line.contains("200") => json!({ "ok": true, "detail": line }),
        Ok(Ok(line)) => json!({ "ok": false, "detail": line }),
        Ok(Err(e)) => json!({ "ok": false, "detail": e }),
        Err(_) => json!({ "ok": false, "detail": "no answer within 3s" }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pick_port_skips_a_taken_port() {
        // Occupy an ephemeral port, then ask pick_port to start exactly there.
        let taken = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let base = taken.local_addr().unwrap().port();
        let (l, port) = pick_port(base).expect("a nearby port should be free");
        assert_ne!(port, base, "the taken port must be skipped");
        assert!(port > base && port < base.saturating_add(PORT_TRIES));
        drop(l);
    }

    #[test]
    fn allowed_origin_matches_hosts_exactly_never_by_prefix() {
        for good in [
            "http://127.0.0.1",
            "http://127.0.0.1:8517",
            "http://localhost:5173",
            "http://[::1]:8517",
            "http://tauri.localhost",
            "https://tauri.localhost",
            "http://asset.localhost",
            "tauri://localhost",
        ] {
            assert!(allowed_origin(good), "{good} should be allowed");
        }
        for evil in [
            "http://localhost.evil.com",       // the classic prefix bypass
            "http://127.0.0.1.evil.com",
            "https://tauri.evil.com",
            "http://localhostile.io",
            "http://evil.com",
            "file://localhost",
            "null",
        ] {
            assert!(!allowed_origin(evil), "{evil} must be refused");
        }
    }

    #[test]
    fn authorized_requires_a_bearer_token_scheme_case_insensitive() {
        let shared = Shared {
            token: "tok-123".into(),
            port: 1,
            running: AtomicBool::new(true),
            pending: Mutex::new(HashMap::new()),
        };
        let with = |v: Option<&str>| {
            let mut h = HeaderMap::new();
            if let Some(v) = v {
                h.insert(header::AUTHORIZATION, HeaderValue::from_str(v).unwrap());
            }
            authorized(&shared, &h)
        };
        assert!(with(Some("Bearer tok-123")));
        assert!(with(Some("bearer tok-123")), "RFC 7235: scheme is case-insensitive");
        assert!(!with(Some("Bearer tok-124")));
        assert!(!with(Some("Basic tok-123")));
        assert!(!with(Some("tok-123")), "a bare token has no scheme");
        assert!(!with(None));
    }

    #[test]
    fn ct_eq_matches_only_equal_bytes() {
        assert!(ct_eq(b"abc123", b"abc123"));
        assert!(!ct_eq(b"abc123", b"abc124"));
        assert!(!ct_eq(b"abc", b"abc123"));
        assert!(!ct_eq(b"", b"x"));
    }

    #[test]
    fn initialize_echoes_known_versions_and_falls_back() {
        let known = initialize_result(&json!({ "protocolVersion": "2025-03-26" }));
        assert_eq!(known["protocolVersion"], "2025-03-26");
        let unknown = initialize_result(&json!({ "protocolVersion": "2099-01-01" }));
        assert_eq!(unknown["protocolVersion"], PROTOCOL_VERSION);
        assert_eq!(known["serverInfo"]["name"], "b-roll-canvas");
    }

    #[test]
    fn initialize_answers_a_session_id() {
        let r = initialize_response(json!(1), &json!({ "protocolVersion": "2025-06-18" }));
        assert_eq!(r.status(), StatusCode::OK);
        let id = r.headers().get(SESSION_HEADER).expect("an Mcp-Session-Id header").to_str().unwrap().to_string();
        assert_eq!(id.len(), 32);
        assert!(id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)), "lowercase hex: {id}");
        let again = initialize_response(json!(2), &json!({}));
        assert_ne!(again.headers().get(SESSION_HEADER).unwrap().to_str().unwrap(), id, "a fresh id per initialize");
    }

    #[test]
    fn a_call_forwards_its_session_id() {
        let mut h = HeaderMap::new();
        h.insert("Mcp-Session-Id", HeaderValue::from_static("0123456789abcdef0123456789abcdef"));
        let session = session_of(&h);
        assert_eq!(session.as_deref(), Some("0123456789abcdef0123456789abcdef"));
        let p = request_payload("r1", "get_state", json!({}), session.as_deref());
        assert_eq!(p["session"], "0123456789abcdef0123456789abcdef");
        assert_eq!(p["reqId"], "r1");
        assert_eq!(p["method"], "get_state");
        // no header (or a junk one) = null: the call still goes through, unrestricted
        let none = request_payload("r2", "get_state", json!({}), session_of(&HeaderMap::new()).as_deref());
        assert!(none["session"].is_null());
        let mut junk = HeaderMap::new();
        junk.insert("mcp-session-id", HeaderValue::from_static("a b<script>"));
        assert_eq!(session_of(&junk), None);
    }

    #[test]
    fn call_result_carries_the_notice_count() {
        let quiet = call_result(&json!({ "ok": true, "value": 1, "notices": 0 }));
        assert_eq!(quiet["_meta"]["notices"], 0);
        assert_eq!(quiet["content"].as_array().unwrap().len(), 1);
        let news = call_result(&json!({ "ok": true, "value": 1, "notices": 3 }));
        assert_eq!(news["content"].as_array().unwrap().len(), 2);
        assert!(news["content"][1]["text"].as_str().unwrap().contains("3"));
    }

    #[test]
    fn call_result_wraps_ok_and_error() {
        let ok = call_result(&json!({ "ok": true, "value": { "n": 1 } }));
        assert_eq!(ok["content"][0]["type"], "text");
        assert!(ok.get("isError").is_none());
        let err = call_result(&json!({ "ok": false, "error": { "code": "NO_PROJECT" } }));
        assert_eq!(err["isError"], json!(true));
        assert!(err["content"][0]["text"].as_str().unwrap().contains("NO_PROJECT"));
    }
}
