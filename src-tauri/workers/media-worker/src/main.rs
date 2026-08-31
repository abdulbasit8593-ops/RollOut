// media-worker — the first B-Roll Canvas OS worker (Phase 11). Speaks the
// NDJSON protocol from src/kernel/protocol/worker.ts over stdio: it prints
// `hello` on start, a `heartbeat` every 500 ms from its own thread, answers
// `task` lines (hashFile, probeMeta stub), narrates via `log` lines (a worker
// has no console of its own in release), and exits on `shutdown`.
//
// hashFile MUST reproduce the library's fingerprint BYTE FOR BYTE
// (src/library/libraryFs.ts): SHA-256 over head ‖ tail ‖ size, where
//   head = the first min(128 KB, size) bytes,
//   tail = ONLY when size > 128 KB: the LAST 128 KB (overlapping the head for
//          sizes between 128 KB and 256 KB — reproduce the overlap, never
//          dedupe; at or under 128 KB the tail is EMPTY),
//   size = the CALLER's declared size as 8 bytes BIG-endian (the webview
//          trusts its stat the same way — parity requires trusting the input).
// The cross-language fixtures below pin five sizes around the 128 KB boundary
// plus a lying-size case; the same hex literals live in tests/workerHash.test.ts
// and tests/libraryFsFallback.test.ts.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{BufRead, Read, Seek, SeekFrom, Write};

const CHUNK: u64 = 128 * 1024;
const HEARTBEAT_MS: u64 = 500;

/// One NDJSON line, atomically (the stdout lock covers write + flush, so the
/// heartbeat thread and the task loop never interleave characters).
fn emit(v: &Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn main() {
    emit(&json!({
        "type": "hello",
        "workerId": "media-worker",
        "kinds": ["hashFile", "probeMeta"],
        "pid": std::process::id(),
        "version": env!("CARGO_PKG_VERSION"),
    }));
    std::thread::spawn(|| loop {
        emit(&json!({ "type": "heartbeat", "ts": now_ms() as u64 }));
        std::thread::sleep(std::time::Duration::from_millis(HEARTBEAT_MS));
    });
    let stdin = std::io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            emit(&json!({ "type": "log", "level": "warn", "text": "media-worker dropped an unparseable line" }));
            continue;
        };
        match msg.get("type").and_then(Value::as_str) {
            Some("shutdown") => break,
            Some("task") => handle_task(&msg),
            other => emit(&json!({ "type": "log", "level": "warn", "text": format!("media-worker ignored a message of type {other:?}") })),
        }
    }
}

fn handle_task(msg: &Value) {
    let task_id = msg.get("taskId").and_then(Value::as_str).unwrap_or("");
    let kind = msg.get("kind").and_then(Value::as_str).unwrap_or("");
    let payload = msg.get("payload").cloned().unwrap_or(Value::Null);
    let reply = match kind {
        "hashFile" => {
            // A missing size must NOT default to 0 — hashing head-of-nothing
            // plus 0u64 yields a perfectly-shaped digest no webview run would
            // ever produce, silently forking library item identity.
            let path = payload.get("path").and_then(Value::as_str).unwrap_or("");
            match payload.get("size").and_then(Value::as_u64) {
                _ if path.is_empty() => json!({ "type": "result", "taskId": task_id, "ok": false, "error": { "code": "BAD_PAYLOAD", "message": "hashFile needs a non-empty path" } }),
                None => json!({ "type": "result", "taskId": task_id, "ok": false, "error": { "code": "BAD_PAYLOAD", "message": "hashFile needs a u64 size (the caller's stat)" } }),
                Some(size) => match hash_file(std::path::Path::new(path), size) {
                    Ok(hash) => json!({ "type": "result", "taskId": task_id, "ok": true, "value": { "hash": hash } }),
                    Err(e) => json!({ "type": "result", "taskId": task_id, "ok": false, "error": { "code": "HASH_FAILED", "message": e.to_string(), "detail": path } }),
                },
            }
        }
        // the protocol slot exists; nothing consumes it yet (the plan's stated stub)
        "probeMeta" => json!({ "type": "result", "taskId": task_id, "ok": true, "value": { "notImplemented": true } }),
        other => json!({ "type": "result", "taskId": task_id, "ok": false, "error": { "code": "UNKNOWN_KIND", "message": format!("media-worker does not answer \"{other}\"") } }),
    };
    emit(&reply);
}

/// Read up to `len` bytes at `offset`, stopping early at EOF (the webview's
/// readAt loop does the same — a file shorter than its declared size hashes
/// fewer bytes but still encodes the DECLARED size).
fn read_at(f: &mut std::fs::File, offset: u64, len: usize) -> std::io::Result<Vec<u8>> {
    f.seek(SeekFrom::Start(offset))?;
    let mut buf = vec![0u8; len];
    let mut got = 0;
    while got < len {
        let n = f.read(&mut buf[got..])?;
        if n == 0 {
            break;
        }
        got += n;
    }
    buf.truncate(got);
    Ok(buf)
}

pub fn hash_file(path: &std::path::Path, size: u64) -> std::io::Result<String> {
    let mut f = std::fs::File::open(path)?;
    let head = read_at(&mut f, 0, CHUNK.min(size) as usize)?;
    let tail = if size > CHUNK {
        read_at(&mut f, size - CHUNK, CHUNK.min(size) as usize)?
    } else {
        Vec::new() // ≤128 KB: the head is hashed ONCE — never read both ends
    };
    let mut h = Sha256::new();
    h.update(&head);
    h.update(&tail);
    h.update(size.to_be_bytes());
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The SAME generator as tests/workerHash.test.ts: xorshift32 seeded with
    /// the size (JS `<<`/`>>>` on u32 == wrapping shl / logical shr here).
    fn xorshift_bytes(size: usize) -> Vec<u8> {
        let mut x = size as u32;
        let mut out = Vec::with_capacity(size);
        for _ in 0..size {
            x ^= x.wrapping_shl(13);
            x ^= x >> 17;
            x ^= x.wrapping_shl(5);
            out.push((x & 0xff) as u8);
        }
        out
    }

    /// Pinned in BOTH languages — the byte-for-byte parity gate. The sizes
    /// bracket the real boundary (128 KB): under, exactly (empty tail), one
    /// over (maximum head/tail overlap), the overlap band, and past 256 KB.
    const FIXTURES: [(u64, &str); 5] = [
        (65536, "9b8b04319cf198790cff1384d7889fabb27535ef52097e8eadda51ff99ce2fb7"),
        (131072, "de631eb105d99b7a34ae34297609ec714208128d94ea96f72fd958e5503cf38f"),
        (131073, "9ae908d2f13f1d94dc579196aa394b33c13d1fdcf259bb457fe4667c052f24a1"),
        (204800, "d2024d0555eda1670fb15d87927fb4b03a7a618afdd4ba681624257c612f89e2"),
        (307200, "ce3f4d643469360f4213bd9b5d3a2b8d33d5c8a77461d026e0ce21a927463508"),
    ];

    #[test]
    fn hash_parity_with_the_webview_fingerprint() {
        for (size, expect) in FIXTURES {
            let p = std::env::temp_dir().join(format!("bcv-parity-{size}.bin"));
            std::fs::write(&p, xorshift_bytes(size as usize)).unwrap();
            let got = hash_file(&p, size).unwrap();
            let _ = std::fs::remove_file(&p);
            assert_eq!(got, expect, "size {size} must match the webview digest");
        }
    }

    #[test]
    fn a_missing_file_is_an_error_not_a_panic() {
        assert!(hash_file(std::path::Path::new("Z:/definitely/not/here.bin"), 10).is_err());
    }

    /// The stale-stat lane: 100 000 real bytes, a DECLARED size of 300 000.
    /// Both languages truncate the short reads (never zero-pad) and encode the
    /// declared size — that agreement is load-bearing and this pins it. The
    /// same literal lives in tests/workerHash.test.ts.
    #[test]
    fn a_lying_size_still_matches_the_webview() {
        let p = std::env::temp_dir().join("bcv-parity-lying-size.bin");
        std::fs::write(&p, xorshift_bytes(100_000)).unwrap();
        let got = hash_file(&p, 300_000).unwrap();
        let _ = std::fs::remove_file(&p);
        assert_eq!(got, "4aecca6eb841f8dcc2bcc8c2c02a783b9d3b75ebabc7aa31dfc73d02db426fc9");
    }
}
