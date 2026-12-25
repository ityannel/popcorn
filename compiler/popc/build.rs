//! ランタイム（../poprt）を wasm32 向けにビルドして，popc に埋めこむ。
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let poprt = manifest.join("../poprt");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let target_dir = out.join("poprt-target");
    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
    let status = Command::new(cargo)
        .args(["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path"])
        .arg(poprt.join("Cargo.toml"))
        .arg("--target-dir")
        .arg(&target_dir)
        .env_remove("RUSTFLAGS")
        .env_remove("CARGO_ENCODED_RUSTFLAGS")
        .status()
        .expect("cargo build of poprt failed to start");
    assert!(status.success(), "building poprt for wasm32 failed");
    let wasm = target_dir.join("wasm32-unknown-unknown/release/poprt.wasm");
    println!("cargo:rustc-env=POPRT_WASM={}", wasm.display());
    println!("cargo:rerun-if-changed=../poprt/src");
    println!("cargo:rerun-if-changed=../poprt/Cargo.toml");
}
