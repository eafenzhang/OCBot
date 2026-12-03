//! The one browser surface Open Bot shows.
//!
//! `browser-pane` already owns the CEF process, the private profile, the frame
//! transport and the engine download/verify path. This crate only adds Open Bot's
//! policy on top: one loopback origin, no external navigation, no downloads.
//!
//! `TODO(P1)`: hold a `browser_pane::BrowserHost` in the app state, call
//! `host.open_tab(url)` once, and render `host.surface_el(...)` full-window. Both are
//! public: `BrowserHost::new/open_tab/status/tab` in `client/mod.rs`, and
//! `surface_el` as an `impl BrowserHost` method in `surface.rs`.
//!
//! The accessor argument (`fn(&mut S) -> &mut BrowserHost`) means the shell's app
//! struct must own the host directly rather than hiding it behind a session pane.

/// Query parameter carrying the one-shot engine token on first navigation.
pub const TOKEN_PARAM: &str = "token";

/// Builds the URL the CEF tab opens. The engine exchanges the token for an
/// `HttpOnly` cookie and redirects to `/`, so the token never stays in history.
pub fn surface_url(port: u16, token: &str) -> String {
    if token.is_empty() {
        format!("http://127.0.0.1:{port}/")
    } else {
        format!("http://127.0.0.1:{port}/?{TOKEN_PARAM}={token}")
    }
}

/// Origins the surface may navigate to. Anything else opens in the OS browser.
pub fn allows_navigation(url: &str, port: u16) -> bool {
    url.starts_with(&format!("http://127.0.0.1:{port}/"))
}

#[cfg(any())]
mod tests_are_not_used_here {
    // No automated tests in this workspace (opencode-rune convention).
}