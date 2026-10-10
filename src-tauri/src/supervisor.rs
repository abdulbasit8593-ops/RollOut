// Phase 11: the OS-worker supervisor. Spawns worker processes FROM RUST
// (tokio::process — capabilities gate only webview→Rust IPC, so this needs ZERO
// entries in the capability file, C23), reads their NDJSON stdout, watches the
// 500 ms heartbeat (3 missed → `unresponsive`, a flag — heartbeats resuming
// clear it), collects a stderr tail ring, and on exit reports
// `crashed {code, stderrTail}` and restarts with backoff (500 ms / 2 s / 8 s,
// max 3 strikes → `dead`). A MANUAL kill (the Processes Kill button) resets
// the strike counter — the user asked for a fresh start, not a funeral.
//
// PY-1 (2026-09-13): a TABLE of workers, one supervise loop each —
//   • media-worker: the Rust binary (hashFile, probeMeta)
//   • python-worker: a Python interpreter running python/worker/broll_worker.py
//     (transcribe, probeAudio, pyInfo) — the interpreter is DISCOVERED here
//     (a venv next to the app / in the resources / the repo in debug builds /
//     PYTHON_WORKER_EXE), never named by the webview, and never a system
//     Python in release.
// Tasks route by KIND: every worker declares its kinds in `hello`, and
// worker_task finds the worker that answers the kind. `cancel {taskId}` goes
// to whichever worker holds the task.
//
// Everything the webview learns arrives as the Tauri event `worker://event`
// (the protocol's SupervisorEvent union) plus 1 Hz `worker://metrics` via
// sysinfo. No stdout logging here — release builds have no console; narration
// happens webview-side from the forwarded events.
//
// App exit: nothing special. A worker exits ITSELF when its stdin hits EOF
// (the pipe closes when this process dies), so there are no orphans — logged
// as a deliberate simplification in chapter 17.
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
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
pub const MEDIA_WORKER_ID: &str = "media-worker";
pub const PYTHON_WORKER_ID: &str = "python-worker";
/// The kinds the media worker answered before workers declared them — a task
/// for one of these goes to the media worker even before its hello landed.
const LEGACY_MEDIA_KINDS: [&str; 2] = ["hashFile", "probeMeta"];
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const TRIPLE_EXE: &str = "media-worker-x86_64-pc-windows-msvc.exe";
#[cfg(not(all(target_os = "windows", target_arch = "x86_64")))]
const TRIPLE_EXE: &str = "media-worker";
const PY_SCRIPT_REL: &str = "python/worker/broll_worker.py";
#[cfg(windows)]
const PY_VENV_EXE_REL: &str = "python/.venv/Scripts/python.exe";
#[cfg(not(windows))]
const PY_VENV_EXE_REL: &str = "python/.venv/bin/python";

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

/// What to run for one worker: the executable, its arguments, its working
/// directory — or the honest reason it cannot run.
#[derive(Clone, Debug)]
pub struct WorkerSpec {
    pub id: String,
    pub exe: Option<PathBuf>,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    pub unavailable: Option<String>,
}

pub struct Supervisor {
    table: Mutex<HashMap<String, Row>>,
    ctl: Mutex<HashMap<String, mpsc::UnboundedSender<Ctl>>>,
    /// taskId → the worker that holds it (for cancel); cleared when the result is forwarded
    tasks: Mutex<HashMap<String, String>>,
}

impl Supervisor {
    fn lock_table(&self) -> MutexGuard<'_, HashMap<String, Row>> {
        self.table.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn lock_ctl(&self) -> MutexGuard<'_, HashMap<String, mpsc::UnboundedSender<Ctl>>> {
        self.ctl.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn lock_tasks(&self) -> MutexGuard<'_, HashMap<String, String>> {
        self.tasks.lock().unwrap_or_else(|e| e.into_inner())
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

/// Where the media-worker binary lives. Dev and bundle differ (the harvest's
/// named risk), so every plausible spot is tried in order:
///   1. next to the app exe, plain name (Tauri renames bundled sidecars)
///   2. next to the app exe, triple name (tauri dev copies it verbatim)
///   3. DEBUG BUILDS ONLY: src-tauri/binaries/<triple> relative to a dev exe
///      (target/debug/../..) — in a bundled install that path escapes the
///      install directory (often to a user-writable root), so release builds
///      never look outside their own folder
///   4. next to the app exe from a plain `cargo build` of the workspace
fn worker_candidates(exe_dir: &Path) -> Vec<PathBuf> {
    let mut c = vec![exe_dir.join(format!("{MEDIA_WORKER_ID}.exe")), exe_dir.join(TRIPLE_EXE)];
    #[cfg(debug_assertions)]
    c.push(exe_dir.join("../../binaries").join(TRIPLE_EXE));
    c.push(exe_dir.join(MEDIA_WORKER_ID));
    c
}

pub fn find_worker_exe() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    worker_candidates(&exe_dir).into_iter().find(|p| p.is_file())
}

/// The roots a Python environment / the worker script may live under, in
/// order: next to the app exe, the app's resource dir, and — DEBUG BUILDS ONLY
/// — the repo's src-tauri (target/debug/../..). Release builds never look
/// outside their install (the same stance as the media worker).
fn python_roots(exe_dir: &Path, resource_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut roots = vec![exe_dir.to_path_buf()];
    if let Some(r) = resource_dir {
        roots.push(r.to_path_buf());
    }
    #[cfg(debug_assertions)]
    roots.push(exe_dir.join("../.."));
    roots
}

/// The interpreter: a venv under one of the roots, else the PYTHON_WORKER_EXE
/// environment variable (a file that must exist). Never a bare "python" on PATH
/// — an unknown interpreter with unknown packages is not a worker.
fn find_python_exe(roots: &[PathBuf]) -> Option<PathBuf> {
    for r in roots {
        let p = r.join(PY_VENV_EXE_REL);
        if p.is_file() {
            return Some(p);
        }
    }
    std::env::var_os("PYTHON_WORKER_EXE").map(PathBuf::from).filter(|p| p.is_file())
}

fn find_python_script(roots: &[PathBuf]) -> Option<PathBuf> {
    roots.iter().map(|r| r.join(PY_SCRIPT_REL)).find(|p| p.is_file())
}

fn media_worker_spec() -> WorkerSpec {
    match find_worker_exe() {
        Some(exe) => WorkerSpec { id: MEDIA_WORKER_ID.into(), exe: Some(exe), args: vec![], cwd: None, unavailable: None },
        None => WorkerSpec {
            id: MEDIA_WORKER_ID.into(),
            exe: None,
            args: vec![],
            cwd: None,
            unavailable: Some("no media-worker binary found — run scripts/build-worker.mjs (the webview fallback carries on)".into()),
        },
    }
}

fn python_worker_spec(resource_dir: Option<&Path>) -> WorkerSpec {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default();
    let roots = python_roots(&exe_dir, resource_dir);
    let unavailable = |why: &str| WorkerSpec { id: PYTHON_WORKER_ID.into(), exe: None, args: vec![], cwd: None, unavailable: Some(why.into()) };
    let Some(script) = find_python_script(&roots) else {
        return unavailable("the Python worker script (python/worker/broll_worker.py) is not installed with the app");
    };
    let Some(py) = find_python_exe(&roots) else {
        return unavailable("no Python environment for the model nodes — run scripts/setup-python.mjs once (it makes src-tauri/python/.venv), or point PYTHON_WORKER_EXE at a python.exe that has the requirements installed");
    };
    WorkerSpec {
        id: PYTHON_WORKER_ID.into(),
        exe: Some(py),
        args: vec!["-u".into(), script.to_string_lossy().into_owned()],
        cwd: script.parent().map(Path::to_path_buf),
        unavailable: None,
    }
}

/// The stderr tail ring: keep the newest STDERR_TAIL_LINES lines.
/// One line of a worker's output, read as BYTES and decoded lossily: a line that is not valid UTF-8 (ONNX Runtime
/// logs UTF-16 on Windows — NUL bytes between the characters) is still a line, with its NULs dropped, never the end
/// of the stream. `tokio`'s `lines()` answered such a line with an error, the old loops took the error for EOF, the
/// pipe filled up and the worker blocked on its next write. `Ok(None)` is the real EOF.
async fn next_lossy_line<R: tokio::io::AsyncBufRead + Unpin>(reader: &mut R, buf: &mut Vec<u8>) -> std::io::Result<Option<String>> {
    buf.clear();
    let n = reader.read_until(b'\n', buf).await?;
    if n == 0 {
        return Ok(None);
    }
    buf.retain(|b| *b != 0);
    let text = String::from_utf8_lossy(buf);
    Ok(Some(text.trim_end_matches(['\r', '\n']).to_string()))
}

/// Terminate a worker's whole process tree. The venv's `python.exe` on Windows is a launcher that runs the real
/// interpreter as a child: killing the launcher alone left the interpreter alive (holding the GPU and the model)
/// while the supervisor already reported the worker dead. Elsewhere a worker is one process and the normal kill
/// is enough.
#[cfg(windows)]
async fn kill_tree(pid: Option<u32>) {
    let Some(pid) = pid else { return };
    let mut cmd = Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.status().await;
}

#[cfg(not(windows))]
async fn kill_tree(_pid: Option<u32>) {}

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

/// Which worker answers a kind: the one whose hello declared it; before any
/// hello, the legacy media kinds go to the media worker.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(windows)]
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

fn route_kind(table: &HashMap<String, Row>, kind: &str) -> Option<String> {
    if let Some((id, _)) = table.iter().find(|(_, r)| r.kinds.iter().any(|k| k == kind)) {
        return Some(id.clone());
    }
    if LEGACY_MEDIA_KINDS.contains(&kind) {
        return Some(MEDIA_WORKER_ID.to_string());
    }
    None
}

/// Called from `.setup()` (after the gateway). Manages state either way so the
/// commands always answer; spawns the supervise loops on their own thread+runtime
/// (the gateway pattern — no shared runtime handle exists).
pub fn start(app: &mut tauri::App) {
    if std::env::var("BCV_WORKER_DISABLE").ok().as_deref() == Some("1") {
        app.manage(SupervisorHandle(None));
        return;
    }
    let sup = Arc::new(Supervisor {
        table: Mutex::new(HashMap::new()),
        ctl: Mutex::new(HashMap::new()),
        tasks: Mutex::new(HashMap::new()),
    });
    app.manage(SupervisorHandle(Some(sup.clone())));
    let handle = app.handle().clone();
    let resource_dir = app.path().resource_dir().ok();
    let specs = vec![media_worker_spec(), python_worker_spec(resource_dir.as_deref())];
    std::thread::spawn(move || {
        if let Ok(rt) = tokio::runtime::Builder::new_multi_thread().enable_all().build() {
            rt.block_on(async move {
                let mut loops = Vec::new();
                for spec in specs {
                    loops.push(tokio::spawn(supervise(handle.clone(), sup.clone(), spec)));
                }
                for l in loops {
                    let _ = l.await;
                }
            });
        }
    });
}

async fn supervise(app: AppHandle, sup: Arc<Supervisor>, spec: WorkerSpec) {
    let id = spec.id.clone();
    let Some(exe) = spec.exe.clone() else {
        let reason = spec.unavailable.clone().unwrap_or_else(|| "this worker cannot run".into());
        sup.patch_row(&id, |r| {
            r.state = "unavailable".into();
            r.reason = reason.clone();
        });
        emit_event(&app, json!({ "type": "unavailable", "workerId": id, "reason": reason }));
        return;
    };
    let (ctl_tx, mut ctl_rx) = mpsc::unbounded_channel::<Ctl>();
    sup.lock_ctl().insert(id.clone(), ctl_tx);

    let mut restarts: u32 = 0;
    let mut strikes: u32 = 0;
    loop {
        // Drain ctl messages queued while no child was alive (e.g. a Kill
        // clicked during the backoff sleep, or a task submitted in the
        // crash window). A stale Kill must NOT murder the fresh child, and
        // a stale task was already rejected WORKER_GONE by the client.
        while ctl_rx.try_recv().is_ok() {}
        let mut cmd = Command::new(&exe);
        cmd.args(&spec.args)
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        if let Some(cwd) = &spec.cwd {
            cmd.current_dir(cwd);
        }
        #[cfg(windows)]
        {
            // A console-subsystem child under a GUI parent flashes a black
            // window per spawn in RELEASE builds (dev never shows it — the
            // debug parent owns a console children inherit). CREATE_NO_WINDOW.
            // 2026-09-16: BELOW_NORMAL_PRIORITY_CLASS too — a model saturating
            // every core must never starve the webview (the user's UI and
            // laptop froze during a transcription). Windows lets a child of a
            // below-normal parent inherit the class, so the venv launcher's
            // real interpreter runs below normal as well.
            cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let reason = format!("could not start {id}: {e}");
                sup.patch_row(&id, |r| {
                    r.state = "unavailable".into();
                    r.reason = reason.clone();
                });
                emit_event(&app, json!({ "type": "unavailable", "workerId": id, "reason": reason }));
                sup.lock_ctl().remove(&id);
                return;
            }
        };
        let pid = child.id().unwrap_or(0);
        let spawned_at = now_ms();
        // "starting" until the hello arrives — kinds/version are still empty,
        // and the webview seed must not synthesise a hollow hello from this.
        sup.patch_row(&id, |r| {
            r.pid = pid;
            r.state = "starting".into();
            r.restarts = restarts;
            r.spawned_at_ms = spawned_at;
            r.reason = String::new();
        });
        emit_event(&app, json!({ "type": "spawned", "workerId": id, "pid": pid, "restarts": restarts }));

        // stderr → a bounded tail ring (the honest "why" when it crashes)
        let stderr_ring: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));
        if let Some(stderr) = child.stderr.take() {
            let ring = stderr_ring.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr);
                let mut buf: Vec<u8> = Vec::new();
                while let Ok(Some(line)) = next_lossy_line(&mut reader, &mut buf).await {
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
                    if w.write_all(s.as_bytes()).await.is_err() {
                        return;
                    }
                    if w.write_all(b"\n").await.is_err() {
                        return;
                    }
                    let _ = w.flush().await;
                }
            });
        }
        let mut stdout_reader = child.stdout.take().map(BufReader::new);
        let mut stdout_buf: Vec<u8> = Vec::new();
        let mut last_beat = now_ms();
        let mut unresponsive = false;
        let mut manual_kill = false;
        let mut watchdog = tokio::time::interval(std::time::Duration::from_millis(HEARTBEAT_MS));

        // metrics: 1 Hz for THIS pid, straight to worker://metrics
        let metrics_stop = Arc::new(AtomicBool::new(false));
        {
            let app2 = app.clone();
            let stop = metrics_stop.clone();
            let wid = id.clone();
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
                            json!({ "workerId": wid, "pid": pid, "cpu": p.cpu_usage(), "rssBytes": p.memory(), "uptimeMs": now_ms().saturating_sub(spawned_at) }),
                        );
                    }
                }
            });
        }

        // the exit code, decided by whichever select arm sees the process end
        let exit_code: Option<i32> = loop {
            tokio::select! {
                line = async {
                    match stdout_reader.as_mut() {
                        Some(r) => next_lossy_line(r, &mut stdout_buf).await,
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
                                        sup.patch_row(&id, |r| r.state = "running".into());
                                        emit_event(&app, json!({ "type": "responsive", "workerId": id }));
                                    }
                                }
                                Some("hello") => {
                                    last_beat = now_ms();
                                    let kinds = msg.get("kinds").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
                                    let version = msg.get("version").and_then(Value::as_str).unwrap_or("").to_string();
                                    sup.patch_row(&id, |r| { r.kinds = kinds; r.version = version; r.state = "running".into(); });
                                    emit_event(&app, msg);
                                }
                                Some("result") => {
                                    if let Some(tid) = msg.get("taskId").and_then(Value::as_str) {
                                        sup.lock_tasks().remove(tid);
                                    }
                                    emit_event(&app, msg);
                                }
                                Some("progress" | "log" | "started") => emit_event(&app, msg),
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
                            kill_tree(child.id()).await;
                            let _ = child.start_kill();
                        }
                        None => { kill_tree(child.id()).await; let _ = child.start_kill(); break child.wait().await.ok().and_then(|s| s.code()); }
                    }
                }
                _ = watchdog.tick() => {
                    if !unresponsive && now_ms().saturating_sub(last_beat) > UNRESPONSIVE_AFTER_MS {
                        unresponsive = true;
                        sup.patch_row(&id, |r| r.state = "unresponsive".into());
                        emit_event(&app, json!({ "type": "unresponsive", "workerId": id, "missedMs": now_ms().saturating_sub(last_beat) }));
                    }
                }
                status = child.wait() => {
                    break status.ok().and_then(|s| s.code());
                }
            }
        };
        metrics_stop.store(true, Ordering::Relaxed);
        // every task this worker held is gone with it
        sup.lock_tasks().retain(|_, w| w != &id);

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
        sup.patch_row(&id, |r| {
            r.state = if will_restart { "crashed".into() } else { "dead".into() };
            r.restarts = restarts;
            if !will_restart {
                r.reason = format!("gave up after {MAX_STRIKES} restarts (exit code {exit_code:?})");
            }
        });
        // `manual`: the page narrates a Kill as a kill (not a crash) and keeps the queued tasks for the restart
        emit_event(&app, json!({ "type": "crashed", "workerId": id, "code": exit_code, "stderrTail": tail, "willRestart": will_restart, "restarts": restarts, "manual": manual_kill }));
        if !will_restart {
            emit_event(&app, json!({ "type": "dead", "workerId": id }));
            sup.lock_ctl().remove(&id);
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(backoff_for(manual_kill, strikes))).await;
    }
}

// ---------- Tauri commands ----------

/// The webview hands one task over; the supervisor routes it by KIND to the
/// worker that declared it and writes it to that worker's stdin. Answers land
/// as worker://event result lines (the client correlates by taskId).
#[tauri::command]
pub fn worker_task(state: tauri::State<'_, SupervisorHandle>, task_id: String, kind: String, payload: Value) -> Result<(), String> {
    let Some(sup) = state.0.as_ref() else {
        return Err("the worker supervisor is disabled (BCV_WORKER_DISABLE)".into());
    };
    let worker_id = {
        let t = sup.lock_table();
        route_kind(&t, &kind)
    };
    let Some(worker_id) = worker_id else {
        return Err(format!("no worker answers \"{kind}\""));
    };
    let line = json!({ "type": "task", "taskId": task_id, "kind": kind, "payload": payload }).to_string();
    let ctl = sup.lock_ctl();
    let Some(tx) = ctl.get(&worker_id) else {
        return Err(format!("{worker_id} is not running"));
    };
    tx.send(Ctl::Line(line)).map_err(|_| "the worker channel is closed".to_string())?;
    sup.lock_tasks().insert(task_id, worker_id);
    Ok(())
}

/// PY-1: ask the worker holding a task to stop it (the wire's `cancel` line).
/// A task the supervisor does not know (already settled, or never routed) is
/// a no-op that says so.
#[tauri::command]
pub fn worker_cancel(state: tauri::State<'_, SupervisorHandle>, task_id: String) -> Result<bool, String> {
    let Some(sup) = state.0.as_ref() else {
        return Err("the worker supervisor is disabled (BCV_WORKER_DISABLE)".into());
    };
    let worker_id = sup.lock_tasks().get(&task_id).cloned();
    let Some(worker_id) = worker_id else {
        return Ok(false);
    };
    let ctl = sup.lock_ctl();
    let Some(tx) = ctl.get(&worker_id) else {
        return Ok(false);
    };
    let line = json!({ "type": "cancel", "taskId": task_id }).to_string();
    tx.send(Ctl::Line(line)).map_err(|_| "the worker channel is closed".to_string())?;
    Ok(true)
}

/// The Processes Kill button (via the worker.kill command): terminate the
/// child; the normal loop revives it with the strike counter reset.
#[tauri::command]
pub fn worker_kill(state: tauri::State<'_, SupervisorHandle>, worker_id: String) -> Result<(), String> {
    let Some(sup) = state.0.as_ref() else {
        return Err("the worker supervisor is disabled".into());
    };
    let ctl = sup.lock_ctl();
    let Some(tx) = ctl.get(&worker_id) else {
        return Err(format!("no worker \"{worker_id}\" is running"));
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
mod lossy_tests {
    use super::next_lossy_line;

    #[tokio::test]
    async fn a_utf16_log_line_is_a_line_not_the_end() {
        // hello (UTF-8), an ONNX Runtime log line (UTF-16LE: NULs between the characters), a progress line after it
        let mut bytes = b"{\"type\":\"hello\"}\n".to_vec();
        for b in "[W:onnxruntime] warn\n".bytes() {
            bytes.push(b);
            bytes.push(0);
        }
        bytes.extend_from_slice(b"{\"type\":\"progress\"}\r\n");
        bytes.extend_from_slice(&[0xff, 0xfe, b'x', b'\n']); // not UTF-8 at all
        let mut reader = tokio::io::BufReader::new(&bytes[..]);
        let mut buf = Vec::new();
        let mut lines = Vec::new();
        while let Some(l) = next_lossy_line(&mut reader, &mut buf).await.unwrap() {
            lines.push(l);
        }
        assert_eq!(lines[0], "{\"type\":\"hello\"}");
        assert_eq!(lines[1], "[W:onnxruntime] warn");
        assert_eq!(lines[2], "{\"type\":\"progress\"}");
        assert!(lines[3].ends_with('x'), "{:?}", lines[3]);
        assert_eq!(lines.len(), 4);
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
        let exe_dir = Path::new("app-dir");
        let c = worker_candidates(exe_dir);
        // order: plain sidecar name first (a bundled install), triple second
        assert_eq!(c[0], exe_dir.join("media-worker.exe"));
        assert_eq!(c[1], exe_dir.join(TRIPLE_EXE));
        let dev_fallback = c.iter().any(|p| p.starts_with(exe_dir.join("../../binaries")));
        // the src-tauri/binaries fallback exists ONLY in debug builds — in a
        // bundled install that path escapes the install directory
        assert_eq!(dev_fallback, cfg!(debug_assertions));
    }

    #[test]
    fn python_roots_stay_inside_the_install_in_release() {
        let exe_dir = Path::new("app-dir");
        let res = Path::new("res-dir");
        let roots = python_roots(exe_dir, Some(res));
        assert_eq!(roots[0], exe_dir);
        assert_eq!(roots[1], res);
        let repo = roots.iter().any(|p| p.starts_with(exe_dir.join("../..")));
        assert_eq!(repo, cfg!(debug_assertions), "the repo root is a DEBUG-only root");
        // nothing on PATH is ever a candidate: an absent venv + no env var = no interpreter
        let none: Vec<PathBuf> = vec![PathBuf::from("no-such-dir-xyz")];
        std::env::remove_var("PYTHON_WORKER_EXE");
        assert!(find_python_exe(&none).is_none());
        assert!(find_python_script(&none).is_none());
    }

    #[test]
    fn tasks_route_by_declared_kinds_with_the_legacy_media_fallback() {
        let mut t: HashMap<String, Row> = HashMap::new();
        assert_eq!(route_kind(&t, "hashFile").as_deref(), Some(MEDIA_WORKER_ID), "before any hello the legacy kinds go to the media worker");
        assert_eq!(route_kind(&t, "transcribe"), None, "an undeclared kind has no worker");
        t.insert(PYTHON_WORKER_ID.into(), Row { kinds: vec!["transcribe".into(), "pyInfo".into()], ..Default::default() });
        t.insert(MEDIA_WORKER_ID.into(), Row { kinds: vec!["hashFile".into(), "probeMeta".into()], ..Default::default() });
        assert_eq!(route_kind(&t, "transcribe").as_deref(), Some(PYTHON_WORKER_ID));
        assert_eq!(route_kind(&t, "probeMeta").as_deref(), Some(MEDIA_WORKER_ID));
    }
}
