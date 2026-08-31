// Phase 10: the MCP agent gateway. A tiny HTTP server that runs INSIDE the app
// process so external agents (Claude Code, any MCP client, plain curl) can talk
// to B-Roll Canvas. It listens on 127.0.0.1 only — never on a network address —
// and every route except GET /health requires a bearer token that is freshly
// generated on each launch (see Settings → Agent for the copyable value).
//
// The server never answers questions itself: it forwards each call to the
// webview over the Tauri event `agent://request` and waits (max 30 s) for the
// webview to answer via the `agent_response` command. A "oneshot channel" is a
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
use std::sync::{Arc, Mutex};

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

pub struct Shared {
    pub token: String,
    pub port: u16,
    /// reqId → the oneshot sender the matching HTTP handler is waiting on.
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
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
        pending: Mutex::new(HashMap::new()),
    });
    app.manage(GatewayHandle(Some(shared.clone())));
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("agent gateway: tokio runtime");
        rt.block_on(serve(listener, shared, handle));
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
    listener
        .set_nonblocking(true)
        .expect("agent gateway: nonblocking listener");
    let listener =
        tokio::net::TcpListener::from_std(listener).expect("agent gateway: tokio listener");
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
    let Some(given) = v.strip_prefix("Bearer ") else {
        return false;
    };
    ct_eq(given.as_bytes(), shared.token.as_bytes())
}

/// DNS-rebinding hardening from the MCP streamable-HTTP spec: a browser page on
/// an attacker's domain sends its own Origin, which we refuse. CLI clients send
/// no Origin header at all and pass untouched.
fn origin_ok(headers: &HeaderMap) -> bool {
    match headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        None => true,
        Some(o) => {
            o.starts_with("http://127.0.0.1")
                || o.starts_with("http://localhost")
                || o.starts_with("tauri://")
                || o.starts_with("https://tauri.")
        }
    }
}

// ---------- forwarding to the webview ----------

enum GwErr {
    Timeout,
    Emit(String),
}

impl GwErr {
    fn code(&self) -> &'static str {
        match self {
            GwErr::Timeout => "TIMEOUT",
            GwErr::Emit(_) => "EMIT_FAILED",
        }
    }
    fn message(&self) -> String {
        match self {
            GwErr::Timeout => format!(
                "the app window did not answer within {FORWARD_TIMEOUT_SECS}s (it may still be starting)"
            ),
            GwErr::Emit(e) => format!("could not reach the app window: {e}"),
        }
    }
}

/// Emit `agent://request` and await the webview's `agent_response` for this
/// reqId. On timeout the pending entry is removed, so a late reply is ignored.
async fn forward(st: &GwState, method: &str, params: Value) -> Result<Value, GwErr> {
    let req_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    st.shared.pending.lock().unwrap().insert(req_id.clone(), tx);
    let payload = json!({ "reqId": req_id, "method": method, "params": params });
    if let Err(e) = st.app.emit("agent://request", payload) {
        st.shared.pending.lock().unwrap().remove(&req_id);
        return Err(GwErr::Emit(e.to_string()));
    }
    let waited =
        tokio::time::timeout(std::time::Duration::from_secs(FORWARD_TIMEOUT_SECS), rx).await;
    match waited {
        Ok(Ok(v)) => Ok(v),
        // Elapsed, or the sender was dropped without an answer — same outcome.
        _ => {
            st.shared.pending.lock().unwrap().remove(&req_id);
            Err(GwErr::Timeout)
        }
    }
}

// ---------- routes ----------

/// Unauthenticated on purpose (the spec's one open route). Leaks only the app
/// name, version and where the MCP endpoint lives — never the token or state.
async fn health() -> axum::Json<Value> {
    axum::Json(json!({
        "ok": true,
        "app": "b-roll-canvas",
        "version": env!("CARGO_PKG_VERSION"),
        "mcp": "/mcp",
    }))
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

    let reply = match method {
        "initialize" => rpc_ok(id, initialize_result(&params)),
        "ping" => rpc_ok(id, json!({})),
        "tools/list" => match forward(&st, "tools/list", json!({})).await {
            Ok(v) if is_ok(&v) => {
                rpc_ok(id, v.get("value").cloned().unwrap_or_else(|| json!({ "tools": [] })))
            }
            Ok(v) => rpc_error_data(id, -32603, "tools/list failed in the app", v.get("error").cloned()),
            Err(e) => rpc_error(id, -32001, &e.message()),
        },
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            if name.is_empty() {
                rpc_error(id, -32602, "tools/call needs params.name")
            } else {
                match forward(&st, name, args).await {
                    Ok(v) => rpc_ok(id, call_result(&v)),
                    Err(e) => rpc_error(id, -32001, &e.message()),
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
            json!({ "ok": false, "error": { "code": "BAD_JSON", "message": "body must be JSON" } }),
        );
    };
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    if method.is_empty() {
        return status_json(
            400,
            json!({ "ok": false, "error": { "code": "BAD_REQUEST", "message": "give { method, params? }" } }),
        );
    }
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    match forward(&st, method, params).await {
        Ok(v) => status_json(200, v),
        Err(e) => status_json(
            200,
            json!({ "ok": false, "error": { "code": e.code(), "message": e.message() } }),
        ),
    }
}

// ---------- envelope helpers ----------

fn is_ok(v: &Value) -> bool {
    v.get("ok").and_then(Value::as_bool) == Some(true)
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
/// transport problems become JSON-RPC errors.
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
        if let Some(tx) = shared.pending.lock().unwrap().remove(&req_id) {
            let _ = tx.send(result);
        }
    }
}

/// Feeds Settings → Agent. This is the ONLY place the token leaves Rust, and it
/// is a plain invoke result — never an event, never a log line (M4/M12).
#[tauri::command]
pub fn get_agent_info(state: tauri::State<'_, GatewayHandle>) -> Value {
    match state.0.as_ref() {
        Some(s) => json!({ "running": true, "port": s.port, "token": s.token }),
        None => json!({ "running": false }),
    }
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
        assert!(port > base && port < base + PORT_TRIES);
        drop(l);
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
    fn call_result_wraps_ok_and_error() {
        let ok = call_result(&json!({ "ok": true, "value": { "n": 1 } }));
        assert_eq!(ok["content"][0]["type"], "text");
        assert!(ok.get("isError").is_none());
        let err = call_result(&json!({ "ok": false, "error": { "code": "NO_PROJECT" } }));
        assert_eq!(err["isError"], json!(true));
        assert!(err["content"][0]["text"].as_str().unwrap().contains("NO_PROJECT"));
    }
}
