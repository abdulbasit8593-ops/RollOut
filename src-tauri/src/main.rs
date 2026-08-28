// B-Roll Canvas — the Rust side is deliberately minimal. Everything (probing,
// thumbnails, storage) happens in the webview; Rust only provides the window,
// the asset protocol for local file playback, and the file-open dialog.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Read an environment variable (the Documents tab uses OPENROUTER_API_KEY
/// for optional AI script structuring). Returns None when unset.
#[tauri::command]
fn env_var(name: String) -> Option<String> {
    std::env::var(name).ok()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![env_var])
        .run(tauri::generate_context!())
        .expect("error while running B-Roll Canvas");
}
