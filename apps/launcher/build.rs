// Copies the optional embedded payload into OUT_DIR and writes a build id so a
// single-file exe never reuses an older extracted engine/UI cached under %APPDATA%.
use std::fs;
use std::path::Path;

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in bytes {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn main() {
    println!("cargo:rerun-if-env-changed=OCBOT_EMBED_ENGINE");
    println!("cargo:rerun-if-env-changed=OCBOT_EMBED_UI_ZIP");
    println!("cargo:rerun-if-env-changed=OCBOT_BUILD_ID");
    let out = std::env::var("OUT_DIR").expect("OUT_DIR");
    let engine_out = Path::new(&out).join("engine.bin");
    let ui_out = Path::new(&out).join("ui.zip");
    let embed = std::env::var_os("CARGO_FEATURE_EMBED").is_some();
    let mut hash: u64 = 0xcbf29ce484222325;
    if embed {
        let engine = std::env::var("OCBOT_EMBED_ENGINE").expect("the embed feature needs OCBOT_EMBED_ENGINE");
        let ui = std::env::var("OCBOT_EMBED_UI_ZIP").expect("the embed feature needs OCBOT_EMBED_UI_ZIP");
        fs::copy(&engine, &engine_out).unwrap_or_else(|e| panic!("copy {engine}: {e}"));
        fs::copy(&ui, &ui_out).unwrap_or_else(|e| panic!("copy {ui}: {e}"));
        let engine_bytes = fs::read(&engine_out).expect("embedded engine read");
        let ui_bytes = fs::read(&ui_out).expect("embedded ui read");
        hash ^= fnv1a(&engine_bytes);
        hash = hash.wrapping_mul(0x100000001b3);
        hash ^= fnv1a(&ui_bytes);
    } else {
        let _ = fs::write(&engine_out, []);
        let _ = fs::write(&ui_out, []);
    }
    let base = std::env::var("OCBOT_BUILD_ID")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string());
    let id = if embed {
        format!("{}-{:016x}", base.trim(), hash)
    } else {
        base.trim().to_string()
    };
    fs::write(Path::new(&out).join("build-id.txt"), id).expect("write build id");
}
