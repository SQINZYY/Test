#![windows_subsystem = "windows"]
//! Zentrale.exe: startet die Zentrale im Hintergrund, sitzt als Symbol neben der Uhr und erledigt für sie, was nur Windows kann.
mod helfer;
mod symbol;

use std::{
    fs, io::{BufRead, BufReader, Write}, os::windows::process::CommandExt, path::PathBuf,
    process::{ChildStdin, Command, Stdio}, sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc, Mutex}, thread, time::{Duration, Instant},
};
use serde_json::{json, Value};
use windows::{core::{w, HSTRING, PCWSTR}, Win32::{Foundation::*, System::Threading::CreateMutexW, UI::{Shell::ShellExecuteW, WindowsAndMessaging::*}}};

pub static ENDE: AtomicBool = AtomicBool::new(false);
type Leitung = Arc<Mutex<Option<ChildStdin>>>;
const OHNE_FENSTER: u32 = 0x0800_0000;

pub fn ordner() -> PathBuf { std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf())).unwrap_or_default() }
pub fn daten() -> PathBuf { std::env::var_os("ZENTRALE_DATEN").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("Zentrale")) }
fn still() -> bool { std::env::var_os("ZENTRALE_STILL").is_some() }
pub fn melde(text: &str) { if !still() { unsafe { MessageBoxW(None, &HSTRING::from(text), w!("Zentrale"), MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND); } } }

pub fn starte_ziel(ziel: &str) -> bool { unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(ziel), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL).0 as isize > 32 } }

/// Öffnet die Oberfläche als eigenes Fenster (Edge ist auf jedem Windows dabei und kann Spracheingabe), sonst im Standardbrowser.
pub fn oeffne() {
    let Some(l) = fs::read(daten().join("laufend.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { return melde("Die Zentrale startet noch. Versuch es gleich noch einmal.") };
    let (Some(port), Some(k)) = (l["port"].as_u64(), l["schluessel"].as_str()) else { return };
    let url = format!("http://127.0.0.1:{port}/?k={k}");
    for v in ["ProgramFiles(x86)", "ProgramFiles"] {
        let Some(p) = std::env::var_os(v) else { continue };
        let edge = PathBuf::from(p).join("Microsoft\\Edge\\Application\\msedge.exe");
        if edge.exists() && Command::new(edge).arg(format!("--app={url}")).spawn().is_ok() { return; }
    }
    starte_ziel(&url);
}

fn antworte(leitung: &Leitung, id: &Value, r: Result<Value, String>) {
    let mut a = match r { Ok(Value::Object(m)) => Value::Object(m), Ok(_) => json!({}), Err(e) => json!({ "fehler": e }) };
    a["id"] = id.clone();
    a["ok"] = json!(a.get("fehler").is_none());
    if let Ok(mut l) = leitung.lock() { if let Some(l) = l.as_mut() { let _ = l.write_all(format!("{a}\n").as_bytes()).and_then(|_| l.flush()); } }
}
fn arbeiter(leitung: Leitung) -> mpsc::Sender<Value> {
    let (s, e) = mpsc::channel::<Value>();
    thread::spawn(move || { helfer::com(false); for n in e { let r = helfer::tu(&n); antworte(&leitung, &n["id"], r); } });
    s
}

/// Läuft in einem eigenen Faden: startet die Zentrale, beantwortet ihre Aufträge und startet sie neu, falls sie abstürzt.
fn begleite(leitung: Leitung, mut zeigen: bool) {
    let app = ordner().join("app");
    let mut abstuerze = 0;
    while !ENDE.load(Ordering::SeqCst) {
        let _ = fs::create_dir_all(daten());
        let fehler = fs::File::create(daten().join("start-fehler.txt")).map(Stdio::from).unwrap_or_else(|_| Stdio::null());
        let kind = Command::new(ordner().join("node").join("node.exe")).arg("start.js").current_dir(&app).env("ZENTRALE_HELFER", "1").env_remove("NODE_OPTIONS")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(fehler).creation_flags(OHNE_FENSTER).spawn();
        let Ok(mut kind) = kind else { melde("Neben Zentrale.exe fehlen Dateien. Entpack bitte die ganze ZIP-Datei in einen Ordner und starte sie von dort."); symbol::beende(); return };
        let seit = Instant::now();
        *leitung.lock().unwrap() = kind.stdin.take();
        // Abfragen und Befehle laufen getrennt, damit ein Befehl nie auf eine langsame Abfrage wartet
        let (abfragen, befehle) = (arbeiter(leitung.clone()), arbeiter(leitung.clone()));
        for zeile in BufReader::new(kind.stdout.take().unwrap()).lines() {
            let Ok(zeile) = zeile else { break };
            let Ok(n) = serde_json::from_str::<Value>(&zeile) else { continue };
            if n["bereit"] == json!(true) { symbol::bereit(); if std::mem::take(&mut zeigen) { oeffne(); } continue; }
            match n["tun"].as_str() {
                Some("stand" | "monitore") => { let _ = abfragen.send(n); }
                Some("programme" | "sprich" | "fenster") => { let l = leitung.clone(); thread::spawn(move || { helfer::com(n["tun"] == "programme"); let r = helfer::tu(&n); antworte(&l, &n["id"], r); }); }
                Some(_) => { let _ = befehle.send(n); }
                None => {}
            }
        }
        *leitung.lock().unwrap() = None;
        let code = kind.wait().ok().and_then(|s| s.code());
        if ENDE.load(Ordering::SeqCst) { return; }
        match code {
            Some(3) => { if zeigen { oeffne(); } symbol::beende(); return; }
            Some(4) => { melde("Alle Anschlüsse für die Zentrale sind belegt. Starte den PC neu und versuch es noch einmal."); symbol::beende(); return; }
            _ => {}
        }
        abstuerze = if seit.elapsed() > Duration::from_secs(300) { 1 } else { abstuerze + 1 };
        if abstuerze > 4 { melde(&format!("Die Zentrale startet nicht. Was los war, steht hier:\n{}", daten().join("protokoll.txt").display())); symbol::beende(); return; }
        thread::sleep(Duration::from_secs(2 * abstuerze));
    }
}

fn main() {
    let arg: Vec<String> = std::env::args().skip(1).collect();
    let hat = |a: &str| arg.iter().any(|x| x == a);
    unsafe {
        if hat("--beenden") { if let Ok(h) = FindWindowW(symbol::KLASSE, None) { let _ = PostMessageW(h, WM_CLOSE, WPARAM(0), LPARAM(0)); } return; }
        // Zweiter Start: nur die Oberfläche der laufenden Zentrale zeigen
        let _einmal = CreateMutexW(None, true, w!("Local\\ZentraleLaeuft"));
        if GetLastError() == ERROR_ALREADY_EXISTS { if !hat("--hintergrund") { oeffne(); } return; }
        let Some(fenster) = symbol::erstelle() else { return melde("Das Symbol neben der Uhr ließ sich nicht anlegen.") };
        let erster = !daten().join("config.json").exists();
        if erster && !hat("--hintergrund") && !still() && MessageBoxW(None, w!("Soll die Zentrale mit Windows starten?\n\nDann funktionieren Handy, Fernseher und Automationen immer, wenn der PC an ist. Ändern kannst du das jederzeit über das Symbol neben der Uhr."), w!("Zentrale"), MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND) == IDYES { symbol::autostart(true); }
        let leitung: Leitung = Arc::new(Mutex::new(None));
        let l = leitung.clone();
        let zeigen = !hat("--hintergrund");
        let faden = thread::spawn(move || begleite(l, zeigen));
        symbol::schleife(fenster);
        // Die geschlossene Leitung ist für die Zentrale das Zeichen, sich ordentlich zu beenden
        ENDE.store(true, Ordering::SeqCst);
        if let Ok(mut l) = leitung.lock() { *l = None; }
        let bis = Instant::now() + Duration::from_secs(4);
        while !faden.is_finished() && Instant::now() < bis { thread::sleep(Duration::from_millis(50)); }
    }
}
