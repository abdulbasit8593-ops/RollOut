// B-Roll Canvas — the Rust side is deliberately minimal. Everything (probing,
// thumbnails, storage) happens in the webview; Rust only provides the window,
// the asset protocol for local file playback, the file-open dialog, the OS
// keychain for plugin secrets (Phase 7), the localhost MCP agent gateway
// (Phase 10, `gateway.rs`), the OS-worker supervisor (`supervisor.rs`) and
// the close handshake that lets the last canvas save land (`closing.rs`).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod closing;
mod gateway;
mod supervisor;

use keyring::{Entry, Error as KeyringError};

// Phase 8 (Q3): the `env_var` command and its OPENROUTER_API_KEY allow-list are
// GONE — the webview no longer reads the environment at all. The one key that
// used it lives as the declared secret `docs.openrouterApiKey` in the keychain
// (Settings → Plugins → Documents).

/// Every secret lives under a service named `bcv/<pluginId>` (Windows Credential Manager).
fn entry(service: &str, key: &str) -> Result<Entry, String> {
    if !service.starts_with("bcv/") || key.is_empty() {
        return Err(format!("secrets live under bcv/<pluginId>, not \"{service}\""));
    }
    Entry::new(service, key).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_set(service: String, key: String, value: String) -> Result<(), String> {
    entry(&service, &key)?.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_get(service: String, key: String) -> Result<Option<String>, String> {
    match entry(&service, &key)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_has(service: String, key: String) -> Result<bool, String> {
    match entry(&service, &key)?.get_password() {
        Ok(_) => Ok(true),
        Err(KeyringError::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_delete(service: String, key: String) -> Result<(), String> {
    match entry(&service, &key)?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // Phase 10: the agent gateway starts here (default ON per Q2; set
        // BCV_AGENT_DISABLE=1 to keep it off). `start` also manages the state
        // the two gateway commands read, so it runs even when disabled.
        .setup(|app| {
            gateway::start(app);
            // Phase 11: the OS-worker supervisor (BCV_WORKER_DISABLE=1 skips it;
            // the webview falls back to its own hashing either way, I1)
            supervisor::start(app);
            Ok(())
        })
        // the close handshake: the webview's last canvas save lands before the window goes (closing.rs)
        .on_window_event(closing::on_window_event)
        .invoke_handler(tauri::generate_handler![
            closing::app_close_ready,
            secret_set,
            secret_get,
            secret_has,
            secret_delete,
            gateway::agent_response,
            gateway::get_agent_info,
            gateway::agent_selftest,
            supervisor::worker_task,
            supervisor::worker_cancel,
            supervisor::worker_kill,
            supervisor::get_worker_info
        ])
        .run(tauri::generate_context!())
        .expect("error while running B-Roll Canvas");
}
