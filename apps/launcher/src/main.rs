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

mod tray;

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

// 17832: the Rune plugin keeps 17831, so both distributions can run side by side.
const PORT: u16 = 17832;
const VERSION: &str = env!("CARGO_PKG_VERSION");
// A first run without a runtime may need to download ~230 MB; the online install is
// allowed to take a while, and the splash page keeps the user informed meanwhile.
const READY_TIMEOUT: Duration = Duration::from_secs(1800);

// Empty in normal builds; filled by build.rs when the embed feature is on.
static EMBEDDED_ENGINE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/engine.bin"));
static EMBEDDED_UI: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/ui.zip"));
const BUILD_ID_RAW: &str = include_str!(concat!(env!("OUT_DIR"), "/build-id.txt"));

fn build_id() -> &'static str { BUILD_ID_RAW.trim() }

const SPLASH_HTML: &str = r#"<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>OC Bot</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#d7dae0;font:15px/1.6 -apple-system,"Segoe UI",system-ui,sans-serif}
  .card{width:min(560px,86vw);padding:28px 32px;border:1px solid rgba(128,128,128,.28);border-radius:14px;background:#171a21;box-shadow:0 12px 40px rgba(0,0,0,.35)}
  h1{margin:0 0 14px;font-size:20px;font-weight:600;letter-spacing:.2px}
  #s{font-size:14px;opacity:.92;min-height:22px}
  #bar{height:6px;margin:14px 0 10px;background:rgba(128,128,128,.22);border-radius:999px;overflow:hidden}
  #fill{height:100%;width:0;background:linear-gradient(90deg,#4f7cff,#7aa2ff);transition:width .25s}
  #p{margin:0;font-size:12px;opacity:.65;white-space:pre-wrap}
  .hint{margin-top:14px;font-size:12px;opacity:.5}
</style></head>
<body><div class="card">
  <h1>OC Bot</h1>
  <div id="s">正在检测本机运行时…</div>
  <div id="bar"><div id="fill"></div></div>
  <pre id="p"></pre>
  <div class="hint">检测本机已安装的 OpenCode 运行时；未安装时会自动在线下载并安装。</div>
</div>
<script>
const s = document.getElementById('s');
const p = document.getElementById('p');
const fill = document.getElementById('fill');
function show(status, detail) {
  s.textContent = status;
  p.textContent = detail || '';
  if (!p.textContent) p.style.display = 'none'; else p.style.display = '';
}
async function tick() {
  try {
    const r = await fetch('/__ocbot_status', { cache: 'no-store' });
    if (!r.ok) throw new Error('splash gone');
    const j = await r.json();
    if (j.state === 'downloading') {
      const total = Number(j.total) || 0;
      const got = Number(j.received) || 0;
      const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((got / total) * 100))) : 0;
      fill.style.width = (total > 0 ? pct : 12) + '%';
      show('正在下载运行时…', total > 0
        ? pct + '%  ·  ' + (got / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB'
        : '已下载 ' + (got / 1048576).toFixed(1) + ' MB');
    } else if (j.state === 'extracting') {
      fill.style.width = '92%';
      show('正在安装运行时…', '');
    } else if (j.state === 'error') {
      fill.style.width = '100%';
      show('运行时安装失败', (j.message || '请检查网络后重试') + '\n可以重新打开 OC Bot 再试一次；日志在 %APPDATA%\\OCBot。');
    } else if (j.state === 'detected' || j.state === 'ready' || j.state === 'installed') {
      fill.style.width = '100%';
      show(j.state === 'detected' ? '已检测到本机运行时，正在启动…' : '运行时已就绪，正在启动…', '');
    } else {
      show(j.message || '正在检测本机运行时…', '');
    }
  } catch (_) {
    // The splash port was handed to the engine. Poll healthz until it is ready.
    try {
      const r = await fetch('/healthz', { cache: 'no-store' });
      const j = await r.json();
      if (j && j.opencode) { show('已就绪，正在打开窗口…', ''); fill.style.width = '100%'; setTimeout(() => location.reload(), 350); return; }
      if (j && j.runtime && j.runtime.state === 'error') {
        show('运行时安装失败', (j.runtime.message || '请检查网络后重试') + '\n日志：%APPDATA%\\OCBot');
      } else {
        show('正在启动 OpenCode 运行时…', '');
      }
    } catch (__) {
      show('正在启动…', '');
    }
  }
  setTimeout(tick, 750);
}
tick();
</script></body></html>"#;

// A single-file build carries its engine and UI inside this exe. Unpack them once per
// version under <APPDATA>\OCBot\app\<version> and return the paths to use.
fn materialize_embedded(data_dir: &PathBuf) -> Option<(PathBuf, PathBuf)> {
  if EMBEDDED_ENGINE.is_empty() || EMBEDDED_UI.is_empty() { return None; }
  let safe_id: String = build_id().chars().filter(|c| c.is_ascii_alphanumeric()).take(18).collect();
  let folder = if safe_id.is_empty() { VERSION.to_string() } else { format!("{VERSION}-{safe_id}") };
  let app_dir = data_dir.join("app").join(&folder);
  let engine = app_dir.join("ocbot-engine.exe");
  let resources = app_dir.join("resources");
  let ui_dir = resources.join("ui");
  let marker = app_dir.join("ready");
  if marker.is_file() && marker_content(&marker) == build_id() && engine.is_file() && ui_dir.join("index.html").is_file() {
    return Some((engine, ui_dir));
  }
  log_line("unpacking embedded engine and UI");
  if let Err(error) = std::fs::create_dir_all(&resources) {
    log_line(&format!("cannot create {}: {error}", resources.display()));
    return None;
  }
  let tmp_engine = app_dir.join("ocbot-engine.exe.tmp");
  if let Err(error) = std::fs::write(&tmp_engine, EMBEDDED_ENGINE) {
    log_line(&format!("cannot write embedded engine: {error}"));
    return None;
  }
  if let Err(error) = std::fs::rename(&tmp_engine, &engine) {
    log_line(&format!("cannot place embedded engine: {error}"));
    return None;
  }
  let zip = app_dir.join("ui.zip");
  if let Err(error) = std::fs::write(&zip, EMBEDDED_UI) {
    log_line(&format!("cannot write embedded UI: {error}"));
    return None;
  }
  if ui_dir.exists() {
    let _ = std::fs::remove_dir_all(&ui_dir);
  }
  let _ = std::fs::create_dir_all(&ui_dir);
  let mut tar = Command::new("tar.exe");
  hide_console(&mut tar);
  let ok = tar
    .args(["-xf", &zip.to_string_lossy(), "-C", &ui_dir.to_string_lossy()])
    .stdout(Stdio::null())
    .stderr(Stdio::null())
    .status()
    .map(|status| status.success())
    .unwrap_or(false);
  let extracted = ok && ui_dir.join("index.html").is_file();
  if !extracted {
    let script = format!(
      "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
      zip.display().to_string().replace('\'', "''"),
      ui_dir.display().to_string().replace('\'', "''"),
    );
    let mut ps = Command::new("powershell.exe");
    hide_console(&mut ps);
    let _ = ps
      .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status();
  }
  let _ = std::fs::remove_file(&zip);
  if !ui_dir.join("index.html").is_file() {
    log_line("embedded UI did not extract");
    return None;
  }
  let _ = std::fs::write(&marker, build_id());
  // Old extracted versions are best-effort cleanup; a running old engine keeps its exe.
  if let Ok(entries) = std::fs::read_dir(data_dir.join("app")) {
    for entry in entries.flatten() {
      if entry.file_name().to_string_lossy() == folder { continue }
      let _ = std::fs::remove_dir_all(entry.path());
    }
  }
  Some((engine, ui_dir))
}

fn marker_content(path: &PathBuf) -> String {
  std::fs::read_to_string(path).unwrap_or_default().trim().to_string()
}

// Read the engine's /healthz body to see which build is listening on a port.
fn healthz_build(port: u16) -> Option<String> {
  use std::io::{Read, Write};
  let addr = SocketAddr::from(([127, 0, 0, 1], port));
  let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(250)).ok()?;
  let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
  let _ = stream.set_write_timeout(Some(Duration::from_millis(600)));
  let request = format!("GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
  stream.write_all(request.as_bytes()).ok()?;
  let mut text = String::new();
  stream.read_to_string(&mut text).ok()?;
  json_string(&text, "build")
}

fn runtime_installed(data_dir: &PathBuf) -> bool {
  if let Some(value) = std::env::var_os("OCBOT_OPENCODE_BIN") {
    if !value.is_empty() && PathBuf::from(&value).is_file() { return true; }
  }
  let dir = exe_dir();
  let mut candidates = vec![
    dir.join("opencode-cli.exe"),
    dir.join("resources").join("opencode").join("opencode-cli.exe"),
    data_dir.join("runtime").join("opencode-cli.exe"),
  ];
  if let Some(local) = std::env::var_os("LOCALAPPDATA") {
    let root = PathBuf::from(local);
    candidates.push(root.join("Programs").join("OpenCode Rune").join("opencode-cli.exe"));
    candidates.push(root.join("Programs").join("opencode").join("opencode-cli.exe"));
    candidates.push(root.join("Programs").join("opencode").join("opencode.exe"));
    candidates.push(root.join("opencode").join("opencode-cli.exe"));
    candidates.push(root.join("opencode").join("opencode.exe"));
  }
  if let Some(appdata) = std::env::var_os("APPDATA") {
    let cli = PathBuf::from(appdata).join("rune-opencode").join("cli");
    if let Ok(entries) = std::fs::read_dir(&cli) {
      for entry in entries.flatten() {
        candidates.push(entry.path().join("opencode-cli.exe"));
      }
    }
  }
  if let Some(home) = std::env::var_os("USERPROFILE") {
    let root = PathBuf::from(home);
    candidates.push(root.join(".opencode").join("bin").join("opencode.exe"));
    candidates.push(root.join(".opencode").join("bin").join("opencode"));
  }
  if candidates.iter().any(|path| path.is_file()) { return true; }
  let path_value = std::env::var_os("PATH").or_else(|| std::env::var_os("Path"));
  if let Some(path_value) = path_value {
    for dir in std::env::split_paths(&path_value) {
      for name in ["opencode-cli.exe", "opencode.exe", "opencode-cli", "opencode"] {
        if dir.join(name).is_file() { return true; }
      }
    }
  }
  false
}

fn read_runtime_status(data_dir: &PathBuf) -> String {
  std::fs::read_to_string(data_dir.join("runtime-status.json"))
    .ok()
    .filter(|text| text.trim_start().starts_with('{'))
    .unwrap_or_else(|| "{\"state\":\"detecting\",\"message\":\"正在检测本机运行时…\"}".to_string())
}

fn http_reply(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
  let head = format!(
    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
    body.len()
  );
  let _ = stream.write_all(head.as_bytes());
  let _ = stream.write_all(body);
  let _ = stream.flush();
}

fn start_splash(
  data_dir: PathBuf,
  port: u16,
) -> Option<(Arc<AtomicBool>, Arc<AtomicUsize>, std::thread::JoinHandle<()>)> {
  let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).ok()?;
  listener.set_nonblocking(true).ok()?;
  let stop = Arc::new(AtomicBool::new(false));
  let hits = Arc::new(AtomicUsize::new(0));
  let stop_thread = Arc::clone(&stop);
  let hits_thread = Arc::clone(&hits);
  let handle = std::thread::spawn(move || {
    let mut buffer = [0u8; 4096];
    while !stop_thread.load(Ordering::Relaxed) {
      match listener.accept() {
        Ok((mut stream, _)) => {
          let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
          let read = stream.read(&mut buffer).unwrap_or(0);
          let request = String::from_utf8_lossy(&buffer[..read]);
          let path = request.lines().next()
            .and_then(|line| line.split_whitespace().nth(1))
            .unwrap_or("/");
          hits_thread.fetch_add(1, Ordering::Relaxed);
          if path.starts_with("/__ocbot_status") || path.starts_with("/healthz") {
            let body = read_runtime_status(&data_dir);
            http_reply(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes());
          } else {
            http_reply(&mut stream, "200 OK", "text/html; charset=utf-8", SPLASH_HTML.as_bytes());
          }
        }
        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
          std::thread::sleep(Duration::from_millis(20));
        }
        Err(_) => std::thread::sleep(Duration::from_millis(50)),
      }
    }
  });
  Some((stop, hits, handle))
}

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

const DEFAULT_UPDATE_URL: &str = "https://github.com/eafenzhang/OCBot/releases/latest/download/manifest.json";

fn settings_update_url(data_dir: &PathBuf) -> Option<String> {
    if let Some(url) = std::env::var_os("OCBOT_UPDATE_URL") {
        if !url.is_empty() {
            return Some(url.to_string_lossy().into_owned());
        }
    }
    if let Ok(text) = std::fs::read_to_string(data_dir.join("settings.json")) {
        if let Some(url) = json_string(&text, "updateUrl").filter(|url| !url.trim().is_empty()) {
            return Some(url);
        }
    }
    Some(DEFAULT_UPDATE_URL.to_string())
}

// Console-subsystem children (curl, powershell, tar) must never flash a console window
// when the GUI launcher runs them.
fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
}

fn curl(args: &[String]) -> bool {
    let mut command = Command::new("curl.exe");
    hide_console(&mut command);
    command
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
    let mut hasher = Command::new("powershell");
    hide_console(&mut hasher);
    let hash = hasher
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

pub(crate) fn log_line(message: &str) {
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

pub(crate) fn port_open(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn wait_for_ready(port: u16, timeout: Duration, child: &mut Child) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if port_open(port) {
            return true;
        }
        if let Ok(Some(status)) = child.try_wait() {
            log_line(&format!("engine exited before opening its port: {status}"));
            return false;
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

fn start_engine(engine: &PathBuf, data_dir: &PathBuf, ui_dir: &PathBuf, port: u16) -> std::io::Result<Child> {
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
        .env("OCBOT_BUILD_ID", build_id())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW | DETACHED_PROCESS: no console, and it outlives this process.
        command.creation_flags(0x0800_0000 | 0x0000_0008);
    }

    command.spawn()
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

pub(crate) fn open_window(port: u16, profile_dir: &std::path::Path) {
    let url = format!("http://127.0.0.1:{port}/");
    // Spawn the browser directly: routing "start" through cmd mangles its empty-title
    // quotes. Edge lives at a known App Paths location on every Windows install.
    let program = find_edge().unwrap_or_else(|| PathBuf::from("msedge.exe"));
    match Command::new(&program)
        .arg(format!("--app={url}"))
        .arg("--window-size=1280,840")
        .arg(format!("--user-data-dir={}", profile_dir.display()))
        .spawn()
    {
        Ok(child) => {
            log_line(&format!("window opened by {} (pid {})", program.display(), child.id()));
            tray::apply_window_icon_when_ready();
        }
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

    // Serialize simultaneous launches so only one engine/tray starts. The second launch
    // waits briefly for the first tray window, then hands over to it.
    let _launch_lock = if headless {
        None
    } else {
        match tray::acquire_launch_lock() {
            tray::LaunchLock::Owned(lock) => Some(lock),
            tray::LaunchLock::Existing => {
                for _ in 0..80 {
                    if tray::signal_existing() {
                        log_line("handed launch to existing tray");
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(150));
                }
                if tray::focus_existing_window() {
                    log_line("focused existing window");
                } else {
                    log_line("another instance is still starting");
                }
                return;
            }
        }
    };

    // A running tray owns the single instance: ask it to focus or reopen the window.
    if !headless && tray::signal_existing() {
        log_line("handed launch to existing tray");
        return;
    }

    // Unpack the embedded payload first so a new exe never reuses an older build.
    let embedded = materialize_embedded(&data_dir);

    // Reuse an engine recorded by the previous run, or the preferred port, but only when
    // it is the same build; an older engine must not hide an updated UI/engine.
    let same_build = |port: u16| healthz_build(port).map(|build| build == build_id()).unwrap_or(false);
    let reused = previous_port(&data_dir).filter(|port| port_open(*port) && same_build(*port)).or_else(|| {
        if port_open(PORT) && same_build(PORT) { Some(PORT) } else { None }
    });

    if let Some(port) = reused {
        if headless {
            log_line("engine already running");
        } else if tray::focus_existing_window() {
            log_line("engine already running; focused existing window");
        } else {
            log_line("engine already running; opening window");
            open_window(port, &data_dir.join("edge"));
        }
        // The window is up; the check runs before the launcher exits so a fresh download
        // does not die with this process.
        check_update(data_dir.clone());
        if !headless {
            let _ = tray::run(port, data_dir.join("edge"));
        }
        return;
    }
    let engine = embedded.as_ref().map(|(engine, _)| engine.clone()).or_else(|| {
        first_existing(&[
            dir.join("ocbot-engine.exe"),
            dir.join("resources").join("ocbot-engine.exe"),
        ])
    })
    .or_else(|| {
        // Development fallback: the repo's engine entry next to this binary.
        Some(dir.join("ocbot-engine.exe"))
    });

    let ui_dir = embedded.as_ref().map(|(_, ui)| ui.clone()).unwrap_or_else(|| {
        first_existing(&[dir.join("resources").join("ui").join("index.html"), dir.join("ui").join("index.html")])
            .and_then(|path| path.parent().map(PathBuf::from))
            .unwrap_or_else(|| dir.join("resources").join("ui"))
    });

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

    // First run on a machine without a runtime: show a splash window while the engine
    // downloads and installs opencode, then hand the same port to the engine.
    let mut splash_opened = false;
    if !headless && !runtime_installed(&data_dir) {
        log_line("runtime missing; showing install splash");
        if let Some((stop, hits, handle)) = start_splash(data_dir.clone(), port) {
            open_window(port, &data_dir.join("edge"));
            let start = Instant::now();
            while hits.load(Ordering::Relaxed) == 0 && start.elapsed() < Duration::from_secs(5) {
                std::thread::sleep(Duration::from_millis(50));
            }
            splash_opened = hits.load(Ordering::Relaxed) > 0;
            stop.store(true, Ordering::Relaxed);
            let _ = handle.join();
            log_line(if splash_opened { "splash shown; handing port to engine" } else { "splash did not load; starting engine directly" });
        }
    }

    log_line(&format!("starting {} with ui {} on port {port}", engine.display(), ui_dir.display()));
    let mut child = match start_engine(&engine, &data_dir, &ui_dir, port) {
        Ok(child) => child,
        Err(error) => {
            log_line(&format!("engine spawn failed: {error}"));
            return;
        }
    };

    if !wait_for_ready(port, READY_TIMEOUT, &mut child) {
        log_line("engine did not open its port in time");
        return;
    }

    log_line(if headless { "engine ready; window skipped" } else { "engine ready; opening window" });
    if !headless && !splash_opened { open_window(port, &data_dir.join("edge")); }
    check_update(data_dir.clone());
    if !headless {
        let _ = tray::run(port, data_dir.join("edge"));
    }
}
