// B-Roll Canvas — the Rust side is deliberately minimal. Everything (probing,
// thumbnails, storage) happens in the webview; Rust only provides the window,
// the asset protocol for local file playback, the file-open dialog and —
// since Phase 7 — the OS keychain for plugin secrets.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use keyring::{Entry, Error as KeyringError};

/// The only environment variables the webview may read (Phase 7, C30): the
/// generic reader became an allow-list so no plugin can read arbitrary
/// variables. `OPENROUTER_API_KEY` stays readable for the one-time import into
/// the keychain; the whole command is scheduled for removal in Phase 8.
const ENV_ALLOWLIST: &[&str] = &["OPENROUTER_API_KEY"];

/// Read an allow-listed environment variable. Returns None when unset or not allowed.
#[tauri::command]
fn env_var(name: String) -> Option<String> {
    if !ENV_ALLOWLIST.contains(&name.as_str()) {
        return None;
    }
    std::env::var(name).ok()
}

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
        .invoke_handler(tauri::generate_handler![env_var, secret_set, secret_get, secret_has, secret_delete])
        .run(tauri::generate_context!())
        .expect("error while running B-Roll Canvas");
}
