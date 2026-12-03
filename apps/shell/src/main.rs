//! Open Bot's native entry point.
//!
//! Skeleton only: this binary proves the crate graph links and prints the startup
//! banner. The real window is a trimmed `opencode-rune` `apps/desktop`: Rune owns the
//! window, tray, menus and updater, and the only surface is the CEF page served by the
//! engine. See `docs/architecture.md` §5.1.

use openbot_engine_host::parse_handshake;
use openbot_surface::surface_url;

fn main() {
    let port = std::env::var("OPENBOT_ENGINE_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok());
    let token = std::env::var("OPENBOT_TOKEN").unwrap_or_default();

    println!("Open Bot {}", env!("CARGO_PKG_VERSION"));
    match port {
        Some(port) => println!("engine surface: {}", surface_url(port, &token)),
        None => println!("engine not started (skeleton): run `pwsh scripts/dev.ps1` first"),
    }

    // The shell reads this line from the engine's stdout once the supervisor lands.
    let sample = r#"{"type":"ready","pid":1,"host":"127.0.0.1","port":51234,"ms":12}"#;
    if let Some(handshake) = parse_handshake(sample) {
        println!(
            "handshake parser ok: {}:{} (pid {})",
            handshake.host, handshake.port, handshake.pid
        );
    }
}