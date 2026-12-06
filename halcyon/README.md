# Halcyon – a calm web browser

[← All projects](../README.md)

Halcyon is an original browser inspired by the idea of a *calm* browser: one that helps you take breaks instead of keeping you
scrolling. It is **not** Opera Air and contains no Opera code, name or design. Opera's browser is closed-source, so it can't be
ported. Halcyon is a new browser built around the same idea, on the web engine each system already ships with.

It comes in three versions with the same features and the same start page:

| Version | Language and engine | Download |
|---|---|---|
| **Android** | Java, Android System WebView (Chromium) | [`release/Halcyon.apk`](release/Halcyon.apk) (100 KB, Android 7+) |
| **Windows (C#)** | C# on .NET Framework 4.8, Microsoft Edge WebView2 (Chromium) | [`release/Halcyon-Windows-CSharp.zip`](release/Halcyon-Windows-CSharp.zip) (0.5 MB) |
| **Windows (Rust)** | Rust with [tao](https://github.com/tauri-apps/tao) + [wry](https://github.com/tauri-apps/wry), WebView2 (Chromium) | [`release/Halcyon-Rust-Windows.zip`](release/Halcyon-Rust-Windows.zip) (0.6 MB) |

The Rust version also builds and runs on Linux (WebKitGTK); see [Building](#building).

## What it does

**Calm tools** (start page, and the leaf button in each version)
- **Breathe**: guided breathing with an animated circle. Box 4-4-4-4, Relax 4-7-8, Balance 5-5 and Unwind 4-6, for 1, 3 or 5 minutes, with an optional soft tone.
- **Sounds**: rain, ocean, wind, brown and pink noise, and 14/10/6 Hz binaural beats. All generated live in the browser, no downloads.
- **Stretch**: short guided desk and eye routines.
- **Focus**: Pomodoro timer (25/5, 50/10, 15/3).
- **Break reminder**: after 20–90 minutes of *active* browsing (you choose, or turn it off), a gentle bar suggests a pause: *Breathe*, *Stretch* or *In 10 min*. Being away for 5 minutes counts as a break and resets the timer.
- Start page with clock, greeting, speed dial (editable), day/night scenes, a daily prompt and a daily intention.

**Browser**
- Tabs (restored on next start), bookmarks, history with search, find on page, zoom, downloads, full screen, print.
- Six search engines: DuckDuckGo (default), Google, Bing, Brave Search, Ecosia, Startpage.
- **Tracker blocking**: 79 known ad and tracking domains (`shared/blocklist.txt`). Requests from pages to these domains are blocked; a site you open yourself still loads. The shield in the address bar (Windows) or the menu (Android) shows how many were blocked on the page.
- **Popup blocker**: new windows only open after a click or key press; they open as tabs.
- **Private tabs** on Windows (Ctrl+Shift+N): no history, cookies are forgotten when the tab closes.
- Dark, quiet design. Everything stays on your device: there is no account, sync or telemetry.

### Keyboard (Windows)

| Keys | Action | Keys | Action |
|---|---|---|---|
| Ctrl+T | New tab | Ctrl+L / F6 | Address bar |
| Ctrl+Shift+N | New private tab | Ctrl+F, F3 | Find on page |
| Ctrl+W | Close tab | Ctrl+D | Bookmark |
| Ctrl+Shift+T | Reopen closed tab | Ctrl+H | History |
| Ctrl+Tab, Ctrl+1…9 | Switch tab | Ctrl+J | Downloads |
| Alt+← / Alt+→ | Back / forward | Ctrl+ + / − / 0 | Zoom |
| F5 | Reload | F11 | Full screen |

## Installing

**Android:** copy `release/Halcyon.apk` to the phone and open it. Allow "Install unknown apps" for your browser or file
manager if Android asks. Play Protect may warn because the app isn't from the Play Store; choose "Install anyway".
To make Halcyon your default browser: Settings → Apps → Default apps → Browser app.

**Windows (either version):** unzip, open the `Halcyon` folder and start `Halcyon.exe`. Nothing else needs to be installed:
Windows 10 and 11 already include the WebView2 Runtime and .NET Framework 4.8. If the WebView2 Runtime is missing (some older
Windows 10 builds), Halcyon tells you so; get it free from Microsoft ("Evergreen Bootstrapper"). The exe isn't code-signed, so
SmartScreen may warn: choose "More info" → "Run anyway". Keep the DLLs next to the exe.

Data folders: `%LOCALAPPDATA%\Halcyon` (C#), `%LOCALAPPDATA%\HalcyonRust` (Rust). Delete the folder to start fresh.

## Why these languages

- **Android: Java.** It is the system language for an Android WebView app and needs no extra runtime, so the APK is only ~100 KB.
- **My pick: C# with WinForms on .NET Framework 4.8.** Opera Air is a Windows browser, so the free choice went to the platform it
  runs on. .NET Framework 4.8 is part of every Windows 10 and 11, so the exe runs without installing anything. WebView2 gives
  it the same Chromium engine that Edge (and Opera) use, so websites behave exactly as in those browsers. C# has first-class
  WebView2 support (private mode, request filtering for the tracker blocker, find API, downloads), and the whole browser is
  about 2,300 lines.
- **Rust: tao + wry.** These are the window and web-view libraries behind Tauri. On Windows wry uses WebView2, so the Rust
  version renders pages exactly like the C# one. The toolbar is a small HTML page (`rust/src/chrome.html`) driven from Rust;
  each tab is its own native web view. The result is a ~1 MB exe.

## Building

All three versions can be built on Linux (that's how the files in `release/` were made); the Windows ones also on Windows.

```bash
halcyon/android/build.sh          # → release/Halcyon.apk (needs a JDK; downloads aapt2/dx like the other apps here)
halcyon/windows-csharp/build.sh   # → release/Halcyon-Windows-CSharp.zip (.NET SDK 8+)
halcyon/rust/build.sh             # → release/Halcyon-Rust-Windows.zip (Rust + MinGW: x86_64-pc-windows-gnu)
```

On Windows: `dotnet build -c Release` in `windows-csharp`, or `cargo build --release` in `rust`.
On Linux, `cargo run --release` in `rust` starts the Rust version (needs `libwebkit2gtk-4.1-dev`; tracker blocking is Windows-only
there because WebKitGTK offers no request filter).

Tests:

```bash
node halcyon/tools/test-start.js          # start page in Chromium (desktop + phone size)
node halcyon/tools/test-rust-chrome.js    # Rust toolbar page in Chromium
cd halcyon/rust && cargo test              # address bar, blocklist, break timer
dotnet run --project halcyon/windows-csharp/tests
```

The Android build script runs its own unit tests (`android/test/WebTest.java`).

## Project layout

```
shared/          start.html (start page and calm tools), blocklist.txt, icons; used by all three versions
android/         Java app (MainActivity, Web, Store, Icon) and build.sh
windows-csharp/  WinForms app (MainForm, Controls, Dialogs, Web, Store), tests/, build.sh
rust/            main.rs (window, tabs, events), chrome.html (toolbar), tab.js (shortcuts and popup guard in pages),
                 web.rs, store.rs, breaks.rs, platform.rs (WebView2 tracker blocking, idle detection), build.sh
tools/           icon generator and the browser tests
release/         the finished apps
```

## Status

Every version was compiled and its unit tests pass. The start page and the Rust toolbar were tested in Chromium. The Rust
version was run on Linux and clicked through (tabs, links into new tabs, find, bookmarks, history, settings, downloads,
private tab, session restore).
The Android APK and the two Windows builds haven't run on a real phone or Windows PC yet: if something misbehaves there,
please report it.
