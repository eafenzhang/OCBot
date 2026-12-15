//! OC Bot launcher.
//!
//! The product's UI is a web app served by `ocbot-engine`; the window is Edge in app
//! mode. So the "program" is only this: make sure the engine runs, then open the window.
//! No Rune, no CEF, no tray yet.
//!
//! Behaviour:
//! - If something already listens on the fixed loopback port, reuse it.
//! - Otherwise start `ocbot-engine.exe` detached (it outlives this process) and wait for
//!   the port, then open Edge.
//! - The engine exits on its own after a long idle period, so closing the window leaves
//!   no permanent background process.

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

// 17832: the Rune plugin keeps 17831, so both distributions can run side by side.
const PORT: u16 = 17832;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const READY_TIMEOUT: Duration = Duration::from_secs(20);

// A tiny JSON reader: the manifest has three flat string fields, and pulling in a
// parser for that would be more code than this.
fn json_string(text: &str, key: &str) -> Option<String> {
    let at = text.find(&format!("\"{key}\""))?;
    let rest = &text[at + key.len() + 2..];
    let colon = rest.find(':')?;
    let after = &rest[colon + 1..];
    let start = after.find('"')?;
    let tail = &after[start + 1..];
    let end = tail.find('"')?;
    Some(tail[..end].to_string())
}

fn newer(remote: &str, local: &str) -> bool {
    let parse = |value: &str| value.split('.').map(|part| part.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let mut a = parse(remote);
    let mut b = parse(local);
    while a.len() < b.len() { a.push(0); }
    while b.len() < a.len() { b.push(0); }
    a > b
}

fn settings_update_url(data_dir: &PathBuf) -> Option<String> {
    if let Some(url) = std::env::var_os("OCBOT_UPDATE_URL") {
        if !url.is_empty() {
            return Some(url.to_string_lossy().into_owned());
        }
    }
    let text = std::fs::read_to_string(data_dir.join("settings.json")).ok()?;
    json_string(&text, "updateUrl").filter(|url| !url.trim().is_empty())
}

fn curl(args: &[String]) -> bool {
    Command::new("curl.exe")
        .args(["-s", "-L", "--max-time", "60"])
        .args(args)
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

// Checks the manifest and stages a verified download. Applying it is a separate,
// explicit step (scripts/apply-update.ps1): replacing the running launcher under itself
// is not something to do silently at startup.
fn check_update(data_dir: PathBuf) {
    let Some(url) = settings_update_url(&data_dir) else { return };
    let updates = data_dir.join("updates");
    let _ = std::fs::create_dir_all(&updates);
    let manifest = updates.join("manifest.json");
    if !curl(&["-o".into(), manifest.to_string_lossy().into_owned(), url.clone()]) {
        log_line("update check: manifest fetch failed");
        return;
    }
    let Ok(text) = std::fs::read_to_string(&manifest) else { return };
    let (Some(version), Some(zip_url), Some(sha)) = (
        json_string(&text, "version"),
        json_string(&text, "url"),
        json_string(&text, "sha256"),
    ) else {
        log_line("update check: manifest is missing version, url or sha256");
        return;
    };
    if !newer(&version, VERSION) {
        log_line(&format!("update check: {VERSION} is current"));
        return;
    }
    let zip = updates.join(format!("OCBot-{version}.zip"));
    if !curl(&["-o".into(), zip.to_string_lossy().into_owned(), zip_url]) {
        log_line(&format!("update {version}: download failed"));
        return;
    }
    let command = format!("(Get-FileHash -Algorithm SHA256 -LiteralPath '{}').Hash", zip.display());
    let hash = Command::new("powershell")
        .args(["-NoProfile", "-Command", &command])
        .output()
        .ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_lowercase())
        .unwrap_or_default();
    if hash != sha.to_lowercase() {
        log_line(&format!("update {version}: checksum mismatch"));
        let _ = std::fs::remove_file(&zip);
        return;
    }
    log_line(&format!("update {version} staged at {}", zip.display()));
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn first_existing(paths: &[PathBuf]) -> Option<PathBuf> {
    paths.iter().find(|path| path.is_file()).cloned()
}

fn log_line(message: &str) {
    let Some(appdata) = std::env::var_os("APPDATA") else { return };
    let dir = PathBuf::from(appdata).join("OCBot");
    let _ = std::fs::create_dir_all(&dir);
    let line = format!("{} {}\n", timestamp(), message);
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("launcher.log")) {
        let _ = file.write_all(line.as_bytes());
    }
}

fn timestamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn wait_for_port(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if port_open(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    false
}

// Some Windows setups reserve wide port blocks for WSL/Hyper-V, which can cover the
// preferred port. If the OS refuses to bind it, let the OS pick a free one instead.
fn pick_port() -> u16 {
    if TcpListener::bind((Ipv4Addr::LOCALHOST, PORT)).is_ok() {
        return PORT;
    }
    match TcpListener::bind((Ipv4Addr::LOCALHOST, 0)) {
        Ok(listener) => listener.local_addr().map(|addr| addr.port()).unwrap_or(PORT),
        Err(_) => PORT,
    }
}

fn save_port(data_dir: &PathBuf, port: u16) {
    let _ = std::fs::write(data_dir.join("port.txt"), port.to_string());
}

fn previous_port(data_dir: &PathBuf) -> Option<u16> {
    std::fs::read_to_string(data_dir.join("port.txt"))
        .ok()
        .and_then(|text| text.trim().parse::<u16>().ok())
}

fn start_engine(engine: &PathBuf, data_dir: &PathBuf, ui_dir: &PathBuf, port: u16) -> std::io::Result<()> {
    let mut command = Command::new(engine);
    command
        .env("OCBOT_HOST", "127.0.0.1")
        .env("OCBOT_PORT", port.to_string())
        .env("OCBOT_DATA_DIR", data_dir)
        .env("OCBOT_UI_DIR", ui_dir)
        .env("OCBOT_IDLE_EXIT_SECONDS", "900")
        // No terminal in this launch shape; keep the engine's log lines on disk.
        .env("OCBOT_LOG_FILE", data_dir.join("engine.log"))
        // The engine reports this version in its update check.
        .env("OCBOT_VERSION", VERSION)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW | DETACHED_PROCESS: no console, and it outlives this process.
        command.creation_flags(0x0800_0000 | 0x0000_0008);
    }

    command.spawn().map(|_| ())
}

fn find_edge() -> Option<PathBuf> {
    let mut roots = Vec::new();
    for key in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        if let Some(root) = std::env::var_os(key) {
            roots.push(PathBuf::from(root));
        }
    }
    for root in roots {
        let candidate = root
            .join("Microsoft")
            .join("Edge")
            .join("Application")
            .join("msedge.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn open_window(port: u16) {
    let url = format!("http://127.0.0.1:{port}/");
    // Spawn the browser directly: routing "start" through cmd mangles its empty-title
    // quotes. Edge lives at a known App Paths location on every Windows install.
    let program = find_edge().unwrap_or_else(|| PathBuf::from("msedge.exe"));
    match Command::new(&program)
        .arg(format!("--app={url}"))
        .arg("--window-size=1280,840")
        .spawn()
    {
        Ok(child) => log_line(&format!("window opened by {} (pid {})", program.display(), child.id())),
        Err(error) => log_line(&format!("window failed ({}): {error}", program.display())),
    }
}

fn main() {
    // `--no-window` starts the engine and exits without opening Edge: handy for
    // autostart or when another surface already shows the UI.
    let headless = std::env::args().any(|arg| arg == "--no-window");

    if std::env::args().any(|arg| arg == "--version" || arg == "-V") {
        // The windowless subsystem has no console to print to; the log is the record.
        log_line(&format!("version {VERSION}"));
        println!("OCBot {VERSION}");
        return;
    }

    let dir = exe_dir();
    let data_dir = std::env::var_os("APPDATA")
        .map(|appdata| PathBuf::from(appdata).join("OCBot"))
        .unwrap_or_else(|| dir.join("data"));
    let _ = std::fs::create_dir_all(&data_dir);
    log_line(&format!("version {VERSION}"));

    // Reuse an engine recorded by the previous run, or the preferred port.
    let reused = previous_port(&data_dir).filter(|port| port_open(*port)).or_else(|| {
        if port_open(PORT) { Some(PORT) } else { None }
    });

    if let Some(port) = reused {
        log_line(if headless { "engine already running" } else { "engine already running; opening window" });
        if !headless { open_window(port); }
        // The window is up; the check runs before the launcher exits so a fresh download
        // does not die with this process.
        check_update(data_dir);
        return;
    }

    let engine = first_existing(&[
        dir.join("ocbot-engine.exe"),
        dir.join("resources").join("ocbot-engine.exe"),
    ])
    .or_else(|| {
        // Development fallback: the repo's engine entry next to this binary.
        Some(dir.join("ocbot-engine.exe"))
    });

    let ui_dir = first_existing(&[dir.join("resources").join("ui").join("index.html"), dir.join("ui").join("index.html")])
        .and_then(|path| path.parent().map(PathBuf::from))
        .unwrap_or_else(|| dir.join("resources").join("ui"));

    let Some(engine) = engine else {
        log_line("ocbot-engine.exe not found");
        return;
    };
    if !engine.is_file() {
        log_line(&format!("engine missing at {}", engine.display()));
        return;
    }

    let port = pick_port();
    save_port(&data_dir, port);
    log_line(&format!("starting {} with ui {} on port {port}", engine.display(), ui_dir.display()));
    if let Err(error) = start_engine(&engine, &data_dir, &ui_dir, port) {
        log_line(&format!("engine spawn failed: {error}"));
        return;
    }

    if !wait_for_port(port, READY_TIMEOUT) {
        log_line("engine did not open its port in time");
        return;
    }

    log_line(if headless { "engine ready; window skipped" } else { "engine ready; opening window" });
    if !headless { open_window(port); }
    check_update(data_dir);
}
