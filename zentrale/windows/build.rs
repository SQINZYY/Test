// Bindet Symbol, Versionsangaben und Manifest ein. Unter Linux macht das windres aus mingw-w64, unter Windows dasselbe Programm aus MSYS2.
use std::{env, path::Path, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=zentrale.rc");
    println!("cargo:rerun-if-changed=zentrale.manifest");
    println!("cargo:rerun-if-changed=zentrale.ico");
    if env::var("CARGO_CFG_WINDOWS").is_err() { return; }
    let ziel = Path::new(&env::var("OUT_DIR").unwrap()).join("res.o");
    let fertig = ["x86_64-w64-mingw32-windres", "windres"].iter().any(|w| Command::new(w).arg("zentrale.rc").arg("-O").arg("coff").arg("-o").arg(&ziel).status().map(|s| s.success()).unwrap_or(false));
    assert!(fertig, "windres fehlt (Paket binutils-mingw-w64)");
    println!("cargo:rustc-link-arg-bins={}", ziel.display());
}
