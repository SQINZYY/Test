#!/usr/bin/env bash
# Builds halcyon/release/Halcyon-Rust-Windows.zip.
# From Linux this cross-compiles with MinGW (rustup target add x86_64-pc-windows-gnu; apt install mingw-w64).
# On Windows just run:  cargo build --release   and start target\release\halcyon.exe
# On Linux (needs libwebkit2gtk-4.1-dev):  cargo run --release
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
HALCYON="$(cd "$DIR/.." && pwd)"
ROOT="$(cd "$HALCYON/.." && pwd)"
STAGE="$ROOT/build/halcyon-rust/Halcyon"
TARGET=x86_64-pc-windows-gnu

cd "$DIR"
echo "Tests …"
cargo test --quiet 2>&1 | grep "test result" | head -1

echo "Build ($TARGET) …"
cargo build --release --target "$TARGET" --quiet

echo "Pack …"
# The GNU toolchain links the WebView2 loader dynamically, so its DLL ships next to the exe.
LOADER="$(find "$DIR/target/$TARGET/release/build" -path "*webview2-com-sys*/out/x64/WebView2Loader.dll" | head -1)"
rm -rf "$STAGE" && mkdir -p "$STAGE" "$HALCYON/release"
cp "$DIR/target/$TARGET/release/halcyon.exe" "$STAGE/Halcyon.exe"
cp "$LOADER" "$STAGE/WebView2Loader.dll"
rm -f "$HALCYON/release/Halcyon-Rust-Windows.zip"
(cd "$STAGE/.." && zip -qr -X "$HALCYON/release/Halcyon-Rust-Windows.zip" Halcyon)
echo "Done: halcyon/release/Halcyon-Rust-Windows.zip ($(du -h "$HALCYON/release/Halcyon-Rust-Windows.zip" | cut -f1))"
