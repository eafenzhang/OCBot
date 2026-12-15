// Copies the optional embedded payload into OUT_DIR so include_bytes! never depends on
// build order in development builds.
use std::fs;
use std::path::Path;

fn main() {
    println!("cargo:rerun-if-env-changed=OCBOT_EMBED_ENGINE");
    println!("cargo:rerun-if-env-changed=OCBOT_EMBED_UI_ZIP");
    let out = std::env::var("OUT_DIR").expect("OUT_DIR");
    let engine = Path::new(&out).join("engine.bin");
    let ui = Path::new(&out).join("ui.zip");
    let embed = std::env::var_os("CARGO_FEATURE_EMBED").is_some();
    if embed {
        if let Ok(source) = std::env::var("OCBOT_EMBED_ENGINE") {
            fs::copy(&source, &engine).unwrap_or_else(|e| panic!("copy {source}: {e}"));
        } else {
            panic!("the embed feature needs OCBOT_EMBED_ENGINE");
        }
        if let Ok(source) = std::env::var("OCBOT_EMBED_UI_ZIP") {
            fs::copy(&source, &ui).unwrap_or_else(|e| panic!("copy {source}: {e}"));
        } else {
            panic!("the embed feature needs OCBOT_EMBED_UI_ZIP");
        }
    } else {
        let _ = fs::write(&engine, []);
        let _ = fs::write(&ui, []);
    }
}
