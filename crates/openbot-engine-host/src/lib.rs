//! Supervises the `openbot-engine` sidecar.
//!
//! Contract with the engine (see `apps/engine/src/index.mjs`):
//!
//! - the shell passes `OPENBOT_PORT=0`, `OPENBOT_TOKEN`, `OPENBOT_DATA_DIR`,
//!   `OPENBOT_UI_DIR`, `OPENBOT_OPENCODE_URL`, `OPENBOT_OPENCODE_AUTH`;
//! - the engine writes exactly one line of JSON to stdout once it is bound;
//! - the shell then polls `GET /healthz` until it answers.
//!
//! Only the pure parts live here for now: the handshake type and parser. Process
//! spawning, restart backoff and shutdown mirror Rune's
//! `opencode-servers/sidecar/process.rs` (detached spawn, liveness, terminated group)
//! and are `TODO(P1)`.

/// The engine's one-line readiness handshake.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Handshake {
    pub pid: u32,
    pub host: String,
    pub port: u16,
    /// Milliseconds from process start to bound socket; useful in startup logs.
    pub ms: u64,
}

/// Parses the readiness line. Unknown fields are ignored so the engine can grow.
pub fn parse_handshake(line: &str) -> Option<Handshake> {
    let line = line.trim();
    let body = line.strip_prefix('{')?.strip_suffix('}')?;
    let field = |key: &str| -> Option<&str> {
        let needle = format!("\"{key}\":");
        let start = body.find(&needle)? + needle.len();
        let rest = body[start..].trim_start();
        let rest = rest.strip_prefix('"')?;
        let end = rest.find('"')?;
        Some(&rest[..end])
    };
    let number = |key: &str| -> Option<u64> {
        let needle = format!("\"{key}\":");
        let start = body.find(&needle)? + needle.len();
        let rest = body[start..].trim_start();
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        digits.parse().ok()
    };

    Some(Handshake {
        pid: u32::try_from(number("pid")?).ok()?,
        host: field("host")?.to_string(),
        port: u16::try_from(number("port")?).ok()?,
        ms: number("ms").unwrap_or(0),
    })
}

#[cfg(any())]
mod tests_are_not_used_here {
    // This workspace follows opencode-rune: no automated tests. Kept as a reminder,
    // not a test module, and never compiled.
}