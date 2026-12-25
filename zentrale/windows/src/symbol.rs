//! Das Symbol neben der Uhr mit seinem Menü, der Autostart und die Taste Strg+Alt+Z.
use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
use windows::{core::{w, HSTRING, PCWSTR}, Win32::{Foundation::*, System::{LibraryLoader::GetModuleHandleW, Registry::*}, UI::{Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::*}}};

pub const KLASSE: PCWSTR = w!("ZentraleSymbol");
const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const KLICK: u32 = WM_APP + 1;
static FENSTER: AtomicIsize = AtomicIsize::new(0);
static LEISTE_NEU: AtomicU32 = AtomicU32::new(0);

pub fn fenster() -> HWND { HWND(FENSTER.load(Ordering::SeqCst) as *mut _) }
pub fn beende() { unsafe { let _ = PostMessageW(fenster(), WM_CLOSE, WPARAM(0), LPARAM(0)); } }

fn hat_autostart() -> bool { unsafe { RegGetValueW(HKEY_CURRENT_USER, RUN, w!("Zentrale"), RRF_RT_REG_SZ, None, None, None).is_ok() } }
pub fn autostart(an: bool) {
    unsafe {
        if an {
            let Ok(exe) = std::env::current_exe() else { return };
            let wert: Vec<u16> = format!("\"{}\" --hintergrund\0", exe.display()).encode_utf16().collect();
            let _ = RegSetKeyValueW(HKEY_CURRENT_USER, RUN, w!("Zentrale"), REG_SZ.0, Some(wert.as_ptr() as *const _), (wert.len() * 2) as u32);
        } else { let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, w!("Zentrale")); }
    }
}

fn daten(h: HWND, text: &str) -> NOTIFYICONDATAW {
    let mut n = NOTIFYICONDATAW { cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32, hWnd: h, uID: 1, uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP, uCallbackMessage: KLICK, ..Default::default() };
    for (z, q) in n.szTip.iter_mut().take(127).zip(text.encode_utf16()) { *z = q; }
    unsafe { if let Ok(m) = GetModuleHandleW(None) { if let Ok(i) = LoadImageW(m, PCWSTR(1 as _), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED) { n.hIcon = HICON(i.0); } } }
    n
}
pub fn bereit() { unsafe { let _ = Shell_NotifyIconW(NIM_MODIFY, &daten(fenster(), "Zentrale")); } }

unsafe fn menue(h: HWND) {
    let Ok(m) = CreatePopupMenu() else { return };
    let _ = AppendMenuW(m, MF_STRING, 1, w!("Zentrale öffnen\tStrg+Alt+Z"));
    let _ = AppendMenuW(m, if hat_autostart() { MF_STRING | MF_CHECKED } else { MF_STRING }, 2, w!("Mit Windows starten"));
    let _ = AppendMenuW(m, MF_STRING, 3, w!("Ordner mit den Daten"));
    let _ = AppendMenuW(m, MF_SEPARATOR, 0, PCWSTR::null());
    let _ = AppendMenuW(m, MF_STRING, 4, w!("Beenden"));
    let _ = SetMenuDefaultItem(m, 1, 0);
    let mut p = POINT::default(); let _ = GetCursorPos(&mut p);
    let _ = SetForegroundWindow(h);
    let wahl = TrackPopupMenu(m, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, p.x, p.y, 0, h, None);
    let _ = DestroyMenu(m);
    match wahl.0 { 1 => { std::thread::spawn(crate::oeffne); } 2 => autostart(!hat_autostart()), 3 => { crate::starte_ziel(&crate::daten().to_string_lossy()); } 4 => { let _ = DestroyWindow(h); } _ => {} }
}

unsafe extern "system" fn nachricht(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match m {
        KLICK => { match l.0 as u32 & 0xffff { WM_LBUTTONUP => { std::thread::spawn(crate::oeffne); } WM_RBUTTONUP | WM_CONTEXTMENU => menue(h), _ => {} } LRESULT(0) }
        WM_HOTKEY => { std::thread::spawn(crate::oeffne); LRESULT(0) }
        WM_CLOSE => { let _ = DestroyWindow(h); LRESULT(0) }
        WM_ENDSESSION if w.0 != 0 => { let _ = DestroyWindow(h); LRESULT(0) }
        WM_DESTROY => { let _ = Shell_NotifyIconW(NIM_DELETE, &daten(h, "")); PostQuitMessage(0); LRESULT(0) }
        // Der Explorer wurde neu gestartet: Symbol wieder anlegen
        _ if m != 0 && m == LEISTE_NEU.load(Ordering::Relaxed) => { let _ = Shell_NotifyIconW(NIM_ADD, &daten(h, "Zentrale")); LRESULT(0) }
        _ => DefWindowProcW(h, m, w, l),
    }
}

pub fn erstelle() -> Option<HWND> {
    unsafe {
        let modul = GetModuleHandleW(None).ok()?;
        let k = WNDCLASSW { lpfnWndProc: Some(nachricht), hInstance: modul.into(), lpszClassName: KLASSE, ..Default::default() };
        if RegisterClassW(&k) == 0 { return None; }
        let h = CreateWindowExW(WS_EX_TOOLWINDOW, KLASSE, &HSTRING::from("Zentrale"), WS_OVERLAPPED, 0, 0, 0, 0, None, None, modul, None).ok()?;
        FENSTER.store(h.0 as isize, Ordering::SeqCst);
        LEISTE_NEU.store(RegisterWindowMessageW(w!("TaskbarCreated")), Ordering::Relaxed);
        // Beim Anmelden ist die Leiste manchmal noch nicht da. Dann kommt das Symbol über TaskbarCreated.
        let _ = Shell_NotifyIconW(NIM_ADD, &daten(h, "Zentrale startet …"));
        let _ = RegisterHotKey(h, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 'Z' as u32);
        Some(h)
    }
}
pub fn schleife(_h: HWND) { unsafe { let mut m = MSG::default(); while GetMessageW(&mut m, None, 0, 0).0 > 0 { let _ = TranslateMessage(&m); DispatchMessageW(&m); } } }
