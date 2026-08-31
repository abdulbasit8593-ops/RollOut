// Phase 11: the OS-worker supervisor. Spawns the media-worker binary FROM RUST
// (tokio::process — capabilities gate only webview→Rust IPC, so this needs ZERO
// entries in the capability file, C23), reads its NDJSON stdout, watches the
// 500 ms heartbeat (3 missed → `unresponsive`, a flag — heartbeats resuming
// clear it), collects a stderr tail ring, and on exit reports
// `crashed {code, stderrTail}` and restarts with backoff (500 ms / 2 s / 8 s,
// max 3 strikes → `dead`). A MANUAL kill (the Processes Kill button) resets
// the strike counter — the user asked for a fresh start, not a funeral.
//
// Everything the webview learns arrives as the Tauri event `worker://event`
// (the protocol's SupervisorEvent union) plus 1 Hz `worker://metrics` via
// sysinfo. No stdout logging here — release builds have no console; narration
// happens webview-side from the forwarded events.
//
// App exit: nothing special. The worker exits ITSELF when its stdin hits EOF
// (the pipe closes when this process dies), so there are no orphans — logged
// as a deliberate simplification in chapter 17.
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

const HEARTBEAT_MS: u64 = 500;
const UNRESPONSIVE_AFTER_MS: u64 = 3 * HEARTBEAT_MS;
const MAX_STRIKES: u32 = 3;
const BACKOFF_MS: [u64; 3] = [500, 2000, 8000];
const STDERR_TAIL_LINES: usize = 40;
const WORKER_ID: &str = "media-worker";
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const TRIPLE_EXE: &str = "media-worker-x86_64-pc-windows-msvc.exe";
#[cfg(not(all(target_os = "windows", target_arch = "x86_64")))]
const TRIPLE_EXE: &str = "media-worker";

/// One row of the process table (what get_worker_info serves).
#[derive(Clone, Default)]
pub struct Row {
    pub pid: u32,
    pub state: String, // starting | running | unresponsive | crashed | dead | unavailable
    pub restarts: u32,
    pub kinds: Vec<String>,
    pub version: String,
    pub spawned_at_ms: u64,
    /// The honest sentence behind an `unavailable`/`dead` state — served to the
    /// webview seed so a missing binary is never blamed on BCV_WORKER_DISABLE.
    pub reason: String,
}

enum Ctl {
    Line(String),
    Kill,
}

pub struct Supervisor {
    table: Mutex<HashMap<String, Row>>,
    ctl: Mutex<HashMap<String, mpsc::UnboundedSender<Ctl>>>,
}

impl Supervisor {
    fn lock_table(&self) -> MutexGuard<'_, HashMap<String, Row>> {
        self.table.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn lock_ctl(&self) -> MutexGuard<'_, HashMap<String, mpsc::UnboundedSender<Ctl>>> {
        self.ctl.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn patch_row(&self, id: &str, f: impl FnOnce(&mut Row)) {
        let mut t = self.lock_table();
        f(t.entry(id.to_string()).or_default());
    }
}

pub struct SupervisorHandle(pub Option<Arc<Supervisor>>);

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn emit_event(app: &AppHandle, payload: Value) {
    let _ = app.emit("worker://event", payload);
}

/// Where the worker binary lives. Dev and bundle differ (the harvest's named
/// risk), so every plausible spot is tried in order:
///   1. next to the app exe, plain name (Tauri renames bundled sidecars)
///   2. next to the app exe, triple name (tauri dev copies it verbatim)
///   3. DEBUG BUILDS ONLY: src-tauri/binaries/<triple> relative to a dev exe
///      (target/debug/../..) — in a bundled install that path escapes the
///      install directory (often to a user-writable root), so release builds
///      never look outside their own folder
///   4. next to the app exe from a plain `cargo build` of the workspace
fn worker_candidates(exe_dir: &std::path::Path) -> Vec<PathBuf> {
    let mut c = vec![exe_dir.join(format!("{WORKER_ID}.exe")), exe_dir.join(TRIPLE_EXE)];
    #[cfg(debug_assertions)]
    c.push(exe_dir.join("../../binaries").join(TRIPLE_EXE));
    c.push(exe_dir.join(WORKER_ID));
    c
}

pub fn find_worker_exe() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    worker_candidates(&exe_dir).into_iter().find(|p| p.is_file())
}

/// The stderr tail ring: keep the newest STDERR_TAIL_LINES lines.
fn push_tail(ring: &mut VecDeque<String>, line: String) {
    if ring.len() >= STDERR_TAIL_LINES {
        ring.pop_front();
    }
    ring.push_back(line);
}

/// Does this exit earn another spawn? A manual kill (strikes were reset to 0)
/// always revives; crashes get MAX_STRIKES tries, then the funeral.
fn restart_verdict(manual_kill: bool, strikes: u32) -> bool {
    manual_kill || strikes <= MAX_STRIKES
}

/// How long to wait before that spawn. Manual kills revive fast; crash
/// backoff grows with the strike count and clamps at the last step.
fn backoff_for(manual_kill: bool, strikes: u32) -> u64 {
    if manual_kill {
        200
    } else {
        BACKOFF_MS[(strikes.saturating_sub(1) as usize).min(BACKOFF_MS.len() - 1)]
    }
}

/// Called from `.setup()` (after the gateway). Manages state either way so the
/// commands always answer; spawns the supervise loop on its own thread+runtime
/// (the gateway pattern — no shared runtime handle exists).
pub fn start(app: &mut tauri::App) {
    if std::env::var("BCV_WORKER_DISABLE").ok().as_deref() == Some("1") {
        app.manage(SupervisorHandle(None));
        return;
    }
    let sup = Arc::new(Supervisor {
        table: Mutex::new(HashMap::new()),
        ctl: Mutex::new(HashMap::new()),
    });
    app.manage(SupervisorHandle(Some(sup.clone())));
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        if let Ok(rt) = tokio::runtime::Builder::new_multi_thread().enable_all().build() {
            rt.block_on(supervise(handle, sup));
        }
    });
}

async fn supervise(app: AppHandle, sup: Arc<Supervisor>) {
    let Some(exe) = find_worker_exe() else {
        let reason = "no media-worker binary found — run scripts/build-worker.mjs (the webview fallback carries on)";
        sup.patch_row(WORKER_ID, |r| { r.state = "unavailable".into(); r.reason = reason.into(); });
        emit_event(&app, json!({ "type": "unavailable", "reason": reason }));
        return;
    };
    let (ctl_tx, mut ctl_rx) = mpsc::unbounded_channel::<Ctl>();
    sup.lock_ctl().insert(WORKER_ID.into(), ctl_tx);

    let mut restarts: u32 = 0;
    let mut strikes: u32 = 0;
    loop {
        // Drain ctl messages queued while no child was alive (e.g. a Kill
        // clicked during the backoff sleep, or a task submitted in the
        // crash window). A stale Kill must NOT murder the fresh child, and
        // a stale task was already rejected WORKER_GONE by the client.
        while ctl_rx.try_recv().is_ok() {}
        let mut cmd = Command::new(&exe);
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        #[cfg(windows)]
        {
            // A console-subsystem child under a GUI parent flashes a black
            // window per spawn in RELEASE builds (dev never shows it — the
            // debug parent owns a console children inherit). CREATE_NO_WINDOW.
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let reason = format!("could not start the worker: {e}");
                sup.patch_row(WORKER_ID, |r| { r.state = "unavailable".into(); r.reason = reason.clone(); });
                emit_event(&app, json!({ "type": "unavailable", "reason": reason }));
                sup.lock_ctl().remove(WORKER_ID);
                return;
            }
        };
        let pid = child.id().unwrap_or(0);
        let spawned_at = now_ms();
        // "starting" until the hello arrives — kinds/version are still empty,
        // and the webview seed must not synthesise a hollow hello from this.
        sup.patch_row(WORKER_ID, |r| {
            r.pid = pid;
            r.state = "starting".into();
            r.restarts = restarts;
            r.spawned_at_ms = spawned_at;
            r.reason = String::new();
        });
        emit_event(&app, json!({ "type": "spawned", "workerId": WORKER_ID, "pid": pid, "restarts": restarts }));

        // stderr → a bounded tail ring (the honest "why" when it crashes)
        let stderr_ring: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));
        if let Some(stderr) = child.stderr.take() {
            let ring = stderr_ring.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut r = ring.lock().unwrap_or_else(|e| e.into_inner());
                    push_tail(&mut r, line);
                }
            });
        }

        // stdin gets its OWN task: a write to a full pipe must never block the
        // select loop below, or a wedged worker would also wedge the watchdog
        // that exists to report it. The select loop forwards lines through
        // this channel; dropping line_tx at the end of the iteration (or the
        // write failing on a dead child) ends the task.
        let (line_tx, mut line_rx) = mpsc::unbounded_channel::<String>();
        if let Some(mut w) = child.stdin.take() {
            tokio::spawn(async move {
                while let Some(s) = line_rx.recv().await {
                    if w.write_all(s.as_bytes()).await.is_err() { return; }
                    if w.write_all(b"\n").await.is_err() { return; }
                    let _ = w.flush().await;
                }
            });
        }
        let mut stdout_lines = child.stdout.take().map(|o| BufReader::new(o).lines());
        let mut last_beat = now_ms();
        let mut unresponsive = false;
        let mut manual_kill = false;
        let mut watchdog = tokio::time::interval(std::time::Duration::from_millis(HEARTBEAT_MS));

        // metrics: 1 Hz for THIS pid, straight to worker://metrics
        let metrics_stop = Arc::new(AtomicBool::new(false));
        {
            let app2 = app.clone();
            let stop = metrics_stop.clone();
            tokio::spawn(async move {
                let mut sys = sysinfo::System::new();
                let spid = sysinfo::Pid::from_u32(pid);
                let mut tick = tokio::time::interval(std::time::Duration::from_secs(1));
                loop {
                    tick.tick().await;
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[spid]), true);
                    if let Some(p) = sys.process(spid) {
                        let _ = app2.emit(
                            "worker://metrics",
                            json!({ "workerId": WORKER_ID, "pid": pid, "cpu": p.cpu_usage(), "rssBytes": p.memory(), "uptimeMs": now_ms().saturating_sub(spawned_at) }),
                        );
                    }
                }
            });
        }

        // the exit code, decided by whichever select arm sees the process end
        let exit_code: Option<i32> = loop {
            tokio::select! {
                line = async {
                    match stdout_lines.as_mut() {
                        Some(l) => l.next_line().await,
                        None => Ok(None),
                    }
                } => {
                    match line {
                        Ok(Some(line)) => {
                            if line.trim().is_empty() { continue; }
                            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                            match msg.get("type").and_then(Value::as_str) {
                                Some("heartbeat") => {
                                    last_beat = now_ms();
                                    if unresponsive {
                                        unresponsive = false;
                                        sup.patch_row(WORKER_ID, |r| r.state = "running".into());
                                        emit_event(&app, json!({ "type": "responsive", "workerId": WORKER_ID }));
                                    }
                                }
                                Some("hello") => {
                                    last_beat = now_ms();
                                    let kinds = msg.get("kinds").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
                                    let version = msg.get("version").and_then(Value::as_str).unwrap_or("").to_string();
                                    sup.patch_row(WORKER_ID, |r| { r.kinds = kinds; r.version = version; r.state = "running".into(); });
                                    emit_event(&app, msg);
                                }
                                Some("result" | "progress" | "log") => emit_event(&app, msg),
                                _ => {}
                            }
                        }
                        Ok(None) | Err(_) => {
                            // stdout closed — the process is going down; reap it
                            break child.wait().await.ok().and_then(|s| s.code());
                        }
                    }
                }
                ctl = ctl_rx.recv() => {
                    match ctl {
                        Some(Ctl::Line(s)) => { let _ = line_tx.send(s); }
                        Some(Ctl::Kill) => {
                            manual_kill = true;
                            let _ = child.start_kill();
                        }
                        None => { let _ = child.start_kill(); break child.wait().await.ok().and_then(|s| s.code()); }
                    }
                }
                _ = watchdog.tick() => {
                    if !unresponsive && now_ms().saturating_sub(last_beat) > UNRESPONSIVE_AFTER_MS {
                        unresponsive = true;
                        sup.patch_row(WORKER_ID, |r| r.state = "unresponsive".into());
                        emit_event(&app, json!({ "type": "unresponsive", "workerId": WORKER_ID, "missedMs": now_ms().saturating_sub(last_beat) }));
                    }
                }
                status = child.wait() => {
                    break status.ok().and_then(|s| s.code());
                }
            }
        };
        metrics_stop.store(true, Ordering::Relaxed);

        // the crash verdict + restart policy
        restarts += 1;
        if manual_kill {
            strikes = 0; // the user asked for a fresh start — not a strike
        } else {
            strikes += 1;
        }
        let will_restart = restart_verdict(manual_kill, strikes);
        let tail = {
            let r = stderr_ring.lock().unwrap_or_else(|e| e.into_inner());
            r.iter().cloned().collect::<Vec<_>>().join("\n")
        };
        sup.patch_row(WORKER_ID, |r| {
            r.state = if will_restart { "crashed".into() } else { "dead".into() };
            r.restarts = restarts;
            if !will_restart {
                r.reason = format!("gave up after {MAX_STRIKES} restarts (exit code {exit_code:?})");
            }
        });
        emit_event(&app, json!({ "type": "crashed", "workerId": WORKER_ID, "code": exit_code, "stderrTail": tail, "willRestart": will_restart, "restarts": restarts }));
        if !will_restart {
            emit_event(&app, json!({ "type": "dead", "workerId": WORKER_ID }));
            sup.lock_ctl().remove(WORKER_ID);
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(backoff_for(manual_kill, strikes))).await;
    }
}

// ---------- Tauri commands ----------

/// The webview hands one task over; the supervisor writes it to the worker's
/// stdin. Answers land as worker://event result lines (the client correlates).
#[tauri::command]
pub fn worker_task(state: tauri::State<'_, SupervisorHandle>, task_id: String, kind: String, payload: Value) -> Result<(), String> {
    let Some(sup) = state.0.as_ref() else {
        return Err("the worker supervisor is disabled (BCV_WORKER_DISABLE)".into());
    };
    let line = json!({ "type": "task", "taskId": task_id, "kind": kind, "payload": payload }).to_string();
    let ctl = sup.lock_ctl();
    let Some(tx) = ctl.get(WORKER_ID) else {
        return Err("no worker is running".into());
    };
    tx.send(Ctl::Line(line)).map_err(|_| "the worker channel is closed".into())
}

/// The Processes Kill button (via the worker.kill command): terminate the
/// child; the normal loop revives it with the strike counter reset.
#[tauri::command]
pub fn worker_kill(state: tauri::State<'_, SupervisorHandle>, worker_id: String) -> Result<(), String> {
    let Some(sup) = state.0.as_ref() else {
        return Err("the worker supervisor is disabled".into());
    };
    if worker_id != WORKER_ID {
        return Err(format!("no worker \"{worker_id}\""));
    }
    let ctl = sup.lock_ctl();
    let Some(tx) = ctl.get(WORKER_ID) else {
        return Err("no worker is running".into());
    };
    tx.send(Ctl::Kill).map_err(|_| "the worker channel is closed".into())
}

/// The process table snapshot — the Processes Workers section's first paint,
/// and how the boot wiring seeds the client before any event has fired.
/// `running` means "the supervisor is ENABLED" (false only under
/// BCV_WORKER_DISABLE) — a missing binary or a dead worker still serves its
/// row, with the honest reason, so the webview never invents the wrong story.
#[tauri::command]
pub fn get_worker_info(state: tauri::State<'_, SupervisorHandle>) -> Value {
    match state.0.as_ref() {
        Some(sup) => {
            let t = sup.lock_table();
            let rows: Vec<Value> = t
                .iter()
                .map(|(id, r)| {
                    json!({
                        "workerId": id,
                        "pid": r.pid,
                        "state": r.state,
                        "restarts": r.restarts,
                        "kinds": r.kinds,
                        "version": r.version,
                        "uptimeMs": if r.spawned_at_ms > 0 { now_ms().saturating_sub(r.spawned_at_ms) } else { 0 },
                        "reason": r.reason,
                    })
                })
                .collect();
            json!({ "running": true, "workers": rows })
        }
        None => json!({ "running": false, "workers": [] }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_and_strikes_follow_the_policy() {
        // the REAL policy functions, not a re-typed copy of them
        assert_eq!(backoff_for(false, 1), 500);
        assert_eq!(backoff_for(false, 2), 2000);
        assert_eq!(backoff_for(false, 3), 8000);
        assert_eq!(backoff_for(false, 99), 8000, "backoff clamps at the last step");
        assert_eq!(backoff_for(true, 3), 200, "a manual kill revives fast");
        for strikes in 1..=MAX_STRIKES {
            assert!(restart_verdict(false, strikes), "strike {strikes} restarts");
        }
        assert!(!restart_verdict(false, MAX_STRIKES + 1), "the 4th crash is death");
        assert!(restart_verdict(true, MAX_STRIKES + 1), "a manual kill always revives");
    }

    #[test]
    fn the_stderr_ring_is_bounded() {
        let mut ring: VecDeque<String> = VecDeque::new();
        for i in 0..100 {
            push_tail(&mut ring, format!("line {i}"));
        }
        assert_eq!(ring.len(), STDERR_TAIL_LINES);
        assert_eq!(ring.front().unwrap(), "line 60");
        assert_eq!(ring.back().unwrap(), "line 99");
    }

    #[test]
    fn unresponsive_threshold_is_three_missed_heartbeats() {
        // the invariant is "3 missed beats", whatever the beat interval is
        assert_eq!(UNRESPONSIVE_AFTER_MS, 3 * HEARTBEAT_MS);
    }

    #[test]
    fn worker_candidates_stay_inside_the_exe_dir_in_release() {
        let exe_dir = std::path::Path::new("app-dir");
        let c = worker_candidates(exe_dir);
        // order: plain sidecar name first (a bundled install), triple second
        assert_eq!(c[0], exe_dir.join("media-worker.exe"));
        assert_eq!(c[1], exe_dir.join(TRIPLE_EXE));
        let dev_fallback = c.iter().any(|p| p.starts_with(exe_dir.join("../../binaries")));
        // the src-tauri/binaries fallback exists ONLY in debug builds — in a
        // bundled install that path escapes the install directory
        assert_eq!(dev_fallback, cfg!(debug_assertions));
    }
}
