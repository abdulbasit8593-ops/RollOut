// The close handshake (canvas rebuild step C5): the webview's last save must
// land before the window goes. A close request on the main window is held,
// the webview is told through the `app://close-requested` event, and the
// window is destroyed when the webview answers `app_close_ready` (its save is
// written) — or after CLOSE_GRACE on its own, so a hung page never makes the
// app impossible to close. A second close click while waiting is ignored.
//
// No capability entry is involved: `app_close_ready` is an app command and
// the webview only listens to an event (`core:event:default`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use tauri::{Emitter, Window, WindowEvent};

/// How long the webview gets to write its last save.
const CLOSE_GRACE: Duration = Duration::from_secs(4);

/// The webview answered (or the grace ran out): the next close goes through.
static CLOSE_ALLOWED: AtomicBool = AtomicBool::new(false);
/// A close is being held and the webview was asked once.
static CLOSE_ASKED: AtomicBool = AtomicBool::new(false);

/// `Builder::on_window_event` — only the main window's close request is held.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if window.label() != "main" || CLOSE_ALLOWED.load(Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    if CLOSE_ASKED.swap(true, Ordering::SeqCst) {
        return; // already asked: the answer or the grace closes it
    }
    if window.emit("app://close-requested", ()).is_err() {
        release(window);
        return;
    }
    let w = window.clone();
    thread::spawn(move || {
        thread::sleep(CLOSE_GRACE);
        release(&w);
    });
}

fn release(window: &Window) {
    if CLOSE_ALLOWED.swap(true, Ordering::SeqCst) {
        return; // the other path already closed it
    }
    let _ = window.destroy();
}

/// The webview's answer: its save is written, the window may go. Only an
/// answer to a close that was actually held counts — the command is not a
/// way for page code to destroy the window at any other time.
#[tauri::command]
pub fn app_close_ready(window: Window) {
    if window.label() != "main" || !CLOSE_ASKED.load(Ordering::SeqCst) {
        return;
    }
    release(&window);
}

#[cfg(test)]
mod tests {
    use super::CLOSE_GRACE;

    #[test]
    fn the_grace_is_short_but_long_enough_for_a_save() {
        assert!(CLOSE_GRACE.as_millis() >= 1000 && CLOSE_GRACE.as_millis() <= 10_000);
    }
}
