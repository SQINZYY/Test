//! Was nur Windows kann. Jeder Auftrag kommt als JSON-Zeile von der Zentrale: {id, tun, …}. Beschreibung der Aufträge: hub/lib/pc.js
use std::{collections::BTreeSet, mem::size_of, os::windows::process::CommandExt, process::Command, thread, time::{Duration, Instant}};
use serde_json::{json, Value};
use windows::{
    core::{Result as WinResult, HSTRING, PWSTR},
    Foundation::TypedEventHandler,
    Media::{Control::*, Core::MediaSource, Playback::MediaPlayer, SpeechSynthesis::SpeechSynthesizer},
    Win32::{
        Devices::Display::*, Foundation::*, Graphics::Gdi::*, Media::Audio::{eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator},
        System::{Com::*, Diagnostics::ToolHelp::*, Power::SetSuspendState, Shutdown::LockWorkStation, SystemInformation::GetSystemTimeAsFileTime},
        UI::{Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::*},
    },
};

type R = Result<Value, String>;
fn weil(text: &'static str) -> impl Fn(windows::core::Error) -> String { move |_| text.to_string() }

/// Jeder Faden muss sich einmal anmelden. Die Programmliste braucht die Art „ein Faden, ein Apartment“.
pub fn com(allein: bool) { unsafe { let _ = CoInitializeEx(None, if allein { COINIT_APARTMENTTHREADED } else { COINIT_MULTITHREADED }); } }

pub fn tu(n: &Value) -> R {
    let text = |k: &str| n[k].as_str().unwrap_or("").to_string();
    let zahl = |k: &str| n[k].as_f64().unwrap_or(0.0);
    match n["tun"].as_str().unwrap_or("") {
        "stand" => Ok(stand()),
        "monitore" => Ok(json!({ "liste": monitore() })),
        "programme" => programme().map(|l| json!({ "liste": l })).map_err(weil("Die Programmliste ließ sich nicht lesen.")),
        "programm" => { let z = text("ziel"); if !z.is_empty() && crate::starte_ziel(&format!("shell:AppsFolder\\{z}")) { Ok(json!({})) } else { Err("Das Programm ließ sich nicht starten.".into()) } }
        "laut" => ton().and_then(|t| unsafe { let w = zahl("wert").clamp(0.0, 100.0); t.SetMasterVolumeLevelScalar((w / 100.0) as f32, std::ptr::null())?; if w > 0.0 { t.SetMute(false, std::ptr::null())?; } Ok(json!({})) }).map_err(weil("Am PC ist kein Lautsprecher aktiv.")),
        "stumm" => ton().and_then(|t| unsafe { t.SetMute(n["an"] == json!(true), std::ptr::null())?; Ok(json!({})) }).map_err(weil("Am PC ist kein Lautsprecher aktiv.")),
        "medien" => medien(&text("was"), zahl("wert")),
        "taste" => taste(&text("name")),
        "sprich" => sprich(&text("text")).map(|_| json!({})).map_err(weil("Windows konnte das nicht vorlesen.")),
        "oeffne" => { let z = text("ziel"); if (z.starts_with("https://") || z.starts_with("http://")) && crate::starte_ziel(&z) { Ok(json!({})) } else { Err("Die Seite ließ sich nicht öffnen.".into()) } }
        "system" => system(&text("was")),
        "fenster" => fenster(n["pid"].as_u64().unwrap_or(0) as u32, RECT { left: zahl("x") as i32, top: zahl("y") as i32, right: (zahl("x") + zahl("b")) as i32, bottom: (zahl("y") + zahl("h")) as i32 }),
        _ => Err("Diesen Auftrag kennt Zentrale.exe nicht.".into()),
    }
}

// ---------- Ton und Musik ----------
fn ton() -> WinResult<IAudioEndpointVolume> { unsafe { let e: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?; e.GetDefaultAudioEndpoint(eRender, eMultimedia)?.Activate(CLSCTX_ALL, None) } }

type Sitzung = GlobalSystemMediaTransportControlsSession;
fn sitzung() -> WinResult<Sitzung> { GlobalSystemMediaTransportControlsSessionManager::RequestAsync()?.get()?.GetCurrentSession() }
fn laeuft(s: &Sitzung) -> WinResult<Value> {
    let (m, z) = (s.TryGetMediaPropertiesAsync()?.get()?, s.GetTimelineProperties()?);
    let spielt = s.GetPlaybackInfo()?.PlaybackStatus()? == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;
    let (anfang, dauer) = (z.StartTime()?.Duration, z.EndTime()?.Duration - z.StartTime()?.Duration);
    let mut pos = z.Position()?.Duration - anfang;
    // Programme melden die Stelle nur ab und zu. Dazwischen zählt die Uhr weiter.
    if spielt && dauer > 0 { let f = unsafe { GetSystemTimeAsFileTime() }; let jetzt = ((f.dwHighDateTime as i64) << 32) | f.dwLowDateTime as i64; let seit = jetzt - z.LastUpdatedTime()?.UniversalTime; if seit > 0 && seit < dauer { pos += seit; } }
    let sek = |t: i64| (t.max(0) as f64 / 1e7).round();
    Ok(json!({ "app": s.SourceAppUserModelId()?.to_string(), "titel": m.Title()?.to_string(), "kuenstler": m.Artist()?.to_string(), "spielt": spielt, "pos": sek(if dauer > 0 { pos.min(dauer) } else { 0 }), "dauer": sek(dauer) }))
}
fn stand() -> Value {
    let (vol, stumm) = match ton() { Ok(t) => unsafe { (t.GetMasterVolumeLevelScalar().ok().map(|v| (v * 100.0).round() as i64), t.GetMute().map(|b| b.as_bool()).unwrap_or(false)) }, Err(_) => (None, false) };
    json!({ "vol": vol, "mute": stumm, "medien": sitzung().and_then(|s| laeuft(&s)).ok(), "prozesse": prozesse() })
}
fn medien(was: &str, wert: f64) -> R {
    if let Ok(s) = sitzung() {
        let r = match was {
            "play" => s.TryPlayAsync(), "pause" => s.TryPauseAsync(), "toggle" => s.TryTogglePlayPauseAsync(), "stop" => s.TryStopAsync(), "next" => s.TrySkipNextAsync(), "prev" => s.TrySkipPreviousAsync(),
            "seek" => s.TryChangePlaybackPositionAsync((wert * 1e7) as i64 + s.GetTimelineProperties().and_then(|t| t.StartTime()).map(|t| t.Duration).unwrap_or(0)),
            _ => return Err("Das kenne ich nicht.".into()),
        };
        if r.and_then(|a| a.get()).unwrap_or(false) { return Ok(json!({})); }
    }
    // Programme ohne Windows-Mediensteuerung hören oft trotzdem auf die Medientasten
    let vk = match was { "toggle" => VK_MEDIA_PLAY_PAUSE, "stop" => VK_MEDIA_STOP, "next" => VK_MEDIA_NEXT_TRACK, "prev" => VK_MEDIA_PREV_TRACK, _ => return Err("Am PC läuft gerade nichts, das sich steuern lässt.".into()) };
    druecke(vk); Ok(json!({}))
}

fn sprich(text: &str) -> WinResult<()> {
    let s = SpeechSynthesizer::new()?;
    if !s.Voice()?.Language()?.to_string().starts_with("de") { for v in SpeechSynthesizer::AllVoices()? { if v.Language()?.to_string().starts_with("de") { s.SetVoice(&v)?; break; } } }
    let ton = s.SynthesizeTextToStreamAsync(&HSTRING::from(text))?.get()?;
    let p = MediaPlayer::new()?;
    p.CommandManager()?.SetIsEnabled(false)?; // sonst stünde die Ansage als laufende Musik da
    let (sender, fertig) = std::sync::mpsc::channel::<()>();
    let zweiter = sender.clone();
    p.MediaEnded(&TypedEventHandler::new(move |_, _| { let _ = sender.send(()); Ok(()) }))?;
    p.MediaFailed(&TypedEventHandler::new(move |_, _| { let _ = zweiter.send(()); Ok(()) }))?;
    p.SetSource(&MediaSource::CreateFromStream(&ton, &ton.ContentType()?)?)?;
    p.Play()?;
    thread::spawn(move || { com(false); let _ = fertig.recv_timeout(Duration::from_secs(90)); let _ = p.Close(); drop((s, ton)); });
    Ok(())
}

// ---------- Tasten und System ----------
fn druecke(vk: VIRTUAL_KEY) {
    let e = |f: KEYBD_EVENT_FLAGS| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, dwFlags: f | KEYEVENTF_EXTENDEDKEY, ..Default::default() } } };
    unsafe { SendInput(&[e(KEYBD_EVENT_FLAGS(0)), e(KEYEVENTF_KEYUP)], size_of::<INPUT>() as i32); }
}
fn taste(name: &str) -> R {
    druecke(match name { "hoch" => VK_UP, "runter" => VK_DOWN, "links" => VK_LEFT, "rechts" => VK_RIGHT, "ok" => VK_RETURN, "zurueck" => VK_ESCAPE, "leertaste" => VK_SPACE, "vollbild" => VK_F11, "tab" => VK_TAB, "home" => VK_LWIN, _ => return Err("Diese Taste gibt es nicht.".into()) });
    Ok(json!({}))
}
fn system(was: &str) -> R {
    let shutdown = |a: &[&str]| { let p = format!("{}\\System32\\shutdown.exe", std::env::var("SystemRoot").unwrap_or("C:\\Windows".into())); Command::new(p).args(a).creation_flags(0x0800_0000).status().map(|s| s.success()).unwrap_or(false) };
    let gut = unsafe { match was {
        "sperren" => LockWorkStation().is_ok(),
        "monitorAus" => PostMessageW(crate::symbol::fenster(), WM_SYSCOMMAND, WPARAM(SC_MONITORPOWER as usize), LPARAM(2)).is_ok(),
        // Erst antworten, dann schlafen
        "schlafen" => { thread::spawn(|| { thread::sleep(Duration::from_secs(1)); let _ = SetSuspendState(false, false, false); }); true }
        "aus" => shutdown(&["/s", "/t", "30", "/c", "Von der Zentrale. „Herunterfahren abbrechen“ stoppt es."]),
        "neustart" => shutdown(&["/r", "/t", "30", "/c", "Von der Zentrale. „Herunterfahren abbrechen“ stoppt es."]),
        "abbrechen" => { if !shutdown(&["/a"]) { return Err("Es war kein Herunterfahren geplant.".into()); } true }
        _ => return Err("Das kenne ich nicht.".into()),
    } };
    if gut { Ok(json!({})) } else { Err("Das hat Windows nicht zugelassen.".into()) }
}
fn prozesse() -> Vec<String> {
    let mut l = BTreeSet::new();
    unsafe {
        let Ok(s) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return vec![] };
        let mut p = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut da = Process32FirstW(s, &mut p).is_ok();
        while da { l.insert(kette(&p.szExeFile).to_lowercase()); da = Process32NextW(s, &mut p).is_ok(); }
        let _ = CloseHandle(s);
    }
    l.into_iter().collect()
}
fn kette(z: &[u16]) -> String { String::from_utf16_lossy(&z[..z.iter().position(|c| *c == 0).unwrap_or(z.len())]) }

// ---------- Programme aus dem Startmenü ----------
fn programme() -> WinResult<Vec<Value>> {
    unsafe {
        let name = |i: &IShellItem, art: SIGDN| -> WinResult<String> { let p: PWSTR = i.GetDisplayName(art)?; let s = p.to_string().unwrap_or_default(); CoTaskMemFree(Some(p.0 as *const _)); Ok(s) };
        let ordner: IShellItem = SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)?;
        let alle: IEnumShellItems = ordner.BindToHandler(None, &BHID_EnumItems)?;
        let mut l = vec![];
        loop {
            let (mut a, mut n) = ([None], 0u32);
            let _ = alle.Next(&mut a, Some(&mut n));
            let (1, Some(i)) = (n, a[0].take()) else { break };
            let (Ok(titel), Ok(id)) = (name(&i, SIGDN_NORMALDISPLAY), name(&i, SIGDN_PARENTRELATIVEPARSING)) else { continue };
            let klein = titel.to_lowercase();
            // Deinstallations-Programme und Internetseiten gehören nicht dazu
            if klein.contains("uninstall") || klein.contains("deinstall") || id.starts_with("http") { continue; }
            l.push(json!({ "name": titel, "id": id }));
        }
        Ok(l)
    }
}

// ---------- Bildschirme und Fenster ----------
fn namen() -> Vec<(String, String)> {
    unsafe {
        let (mut a, mut b) = (0u32, 0u32);
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut a, &mut b) != ERROR_SUCCESS { return vec![]; }
        let (mut wege, mut arten) = (vec![DISPLAYCONFIG_PATH_INFO::default(); a as usize], vec![DISPLAYCONFIG_MODE_INFO::default(); b as usize]);
        if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut a, wege.as_mut_ptr(), &mut b, arten.as_mut_ptr(), None) != ERROR_SUCCESS { return vec![]; }
        wege.truncate(a as usize);
        wege.iter().map(|w| {
            let mut q = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            q.header = DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, size: size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32, adapterId: w.sourceInfo.adapterId, id: w.sourceInfo.id };
            let mut z = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            z.header = DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, size: size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32, adapterId: w.targetInfo.adapterId, id: w.targetInfo.id };
            DisplayConfigGetDeviceInfo(&mut q.header); DisplayConfigGetDeviceInfo(&mut z.header);
            (kette(&q.viewGdiDeviceName), kette(&z.monitorFriendlyDeviceName))
        }).collect()
    }
}
fn monitore() -> Vec<Value> {
    unsafe extern "system" fn einer(m: HMONITOR, _: HDC, _: *mut RECT, l: LPARAM) -> BOOL { (*(l.0 as *mut Vec<HMONITOR>)).push(m); TRUE }
    let mut l: Vec<HMONITOR> = vec![];
    unsafe { let _ = EnumDisplayMonitors(None, None, Some(einer), LPARAM(&mut l as *mut _ as isize)); }
    let namen = namen();
    let mut r: Vec<Value> = l.iter().enumerate().filter_map(|(i, m)| unsafe {
        let mut d = MONITORINFOEXW::default(); d.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if !GetMonitorInfoW(*m, &mut d as *mut _ as *mut MONITORINFO).as_bool() { return None; }
        let (id, f) = (kette(&d.szDevice), d.monitorInfo.rcMonitor);
        let name = namen.iter().find(|n| n.0 == id && !n.1.is_empty()).map(|n| n.1.clone()).unwrap_or(format!("Bildschirm {}", i + 1));
        Some(json!({ "id": id, "name": name, "x": f.left, "y": f.top, "b": f.right - f.left, "h": f.bottom - f.top, "haupt": d.monitorInfo.dwFlags & 1 == 1 }))
    }).collect();
    r.sort_by_key(|m| m["haupt"] != json!(true));
    r
}
/// Bringt das Player-Fenster auf den gewünschten Bildschirm und nach vorn.
fn fenster(pid: u32, ziel: RECT) -> R {
    struct Suche { pid: u32, h: HWND }
    unsafe extern "system" fn eins(h: HWND, l: LPARAM) -> BOOL {
        let s = &mut *(l.0 as *mut Suche); let mut p = 0; GetWindowThreadProcessId(h, Some(&mut p));
        let mut k = [0u16; 64]; let n = GetClassNameW(h, &mut k) as usize;
        if p == s.pid && IsWindowVisible(h).as_bool() && String::from_utf16_lossy(&k[..n]).starts_with("Chrome_WidgetWin") { s.h = h; return FALSE; } TRUE
    }
    let bis = Instant::now() + Duration::from_secs(12);
    let mut s = Suche { pid, h: HWND::default() };
    while s.h.is_invalid() { if Instant::now() > bis { return Err("Das Player-Fenster ist nicht aufgegangen.".into()); } thread::sleep(Duration::from_millis(150)); unsafe { let _ = EnumWindows(Some(eins), LPARAM(&mut s as *mut _ as isize)); } }
    let (b, h) = (ziel.right - ziel.left, ziel.bottom - ziel.top);
    // Edge ordnet sein Fenster beim Start noch ein paar Mal selbst an. Darum prüfen, bis es sitzt.
    let mut ruhig = 0;
    for _ in 0..24 {
        unsafe {
            let mut r = RECT::default(); if GetWindowRect(s.h, &mut r).is_err() { return Err("Das Player-Fenster ist schon wieder zu.".into()); }
            if (r.left - ziel.left).abs() < 3 && (r.top - ziel.top).abs() < 3 && (r.right - ziel.right).abs() < 3 && (r.bottom - ziel.bottom).abs() < 3 { ruhig += 1; if ruhig > 3 { break; } }
            else { ruhig = 0; let _ = SetWindowPos(s.h, HWND_TOPMOST, ziel.left, ziel.top, b, h, SWP_NOACTIVATE | SWP_FRAMECHANGED); }
        }
        thread::sleep(Duration::from_millis(250));
    }
    unsafe { let _ = SetWindowPos(s.h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE); let _ = SetWindowPos(s.h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE); }
    if ruhig > 3 { Ok(json!({})) } else { Err("Der Player ließ sich nicht auf diesen Bildschirm schieben.".into()) }
}
