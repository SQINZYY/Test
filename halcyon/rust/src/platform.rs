//! Platform-specific pieces.
//! Windows: tracker blocking through the WebView2 API, and "is the user at the computer" detection for the break reminder.
//! Elsewhere: no tracker blocking (wry has no request interception for http/https), and a simpler activity check.

#[cfg(windows)]
mod imp {
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2Environment, ICoreWebView2_22, COREWEBVIEW2_WEB_RESOURCE_CONTEXT,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
        COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
    };
    use windows::core::Interface;
    use webview2_com::{take_pwstr, WebResourceRequestedEventHandler};
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    use wry::WebViewExtWindows;

    use crate::web::{self, Blocklist};

    pub const TRACKER_BLOCKING: bool = true;

    /// Registers a request filter for every blocklisted domain and answers matching requests with 403.
    /// `top_navigation` holds the page the user is opening: going to such a site on purpose still works.
    pub fn install_blocker(
        webview: &wry::WebView,
        list: Rc<Blocklist>,
        enabled: Rc<Cell<bool>>,
        top_navigation: Rc<RefCell<String>>,
        on_block: impl Fn() + 'static,
    ) -> windows::core::Result<()> {
        let core: ICoreWebView2 = webview.webview();
        let env: ICoreWebView2Environment = webview.environment();
        unsafe {
            // newer runtimes also report requests from iframes and workers, where many trackers live
            let core22 = core.cast::<ICoreWebView2_22>().ok();
            for domain in list.domains() {
                for pattern in [format!("*://{domain}/*"), format!("*://*.{domain}/*")] {
                    let pattern = HSTRING::from(pattern);
                    match &core22 {
                        Some(c) => c.AddWebResourceRequestedFilterWithRequestSourceKinds(
                            &pattern,
                            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                        )?,
                        None => core.AddWebResourceRequestedFilter(&pattern, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
                    }
                }
            }
            let mut token = 0i64;
            core.add_WebResourceRequested(
                &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    if !enabled.get() {
                        return Ok(());
                    }
                    let request = args.Request()?;
                    let mut uri = PWSTR::null();
                    request.Uri(&mut uri)?;
                    let uri = take_pwstr(uri);
                    // wry's own handler (start page) sees the same events: only touch blocklisted hosts
                    if !list.is_blocked(web::host(&uri)) {
                        return Ok(());
                    }
                    let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
                    args.ResourceContext(&mut context)?;
                    if context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT && *top_navigation.borrow() == uri {
                        return Ok(());
                    }
                    let response = env.CreateWebResourceResponse(None, 403, &HSTRING::from("Blocked by Halcyon"), &HSTRING::new())?;
                    args.SetResponse(&response)?;
                    on_block();
                    Ok(())
                })),
                &mut token,
            )?;
        }
        Ok(())
    }

    /// Milliseconds since the last keyboard or mouse input anywhere in Windows.
    pub fn idle_ms() -> u64 {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        unsafe {
            if GetLastInputInfo(&mut info).as_bool() {
                GetTickCount().wrapping_sub(info.dwTime) as u64
            } else {
                0
            }
        }
    }

    /// True if Halcyon is the window in front (a web page having keyboard focus counts too).
    pub fn is_foreground(window: &tao::window::Window) -> bool {
        use tao::platform::windows::WindowExtWindows;
        unsafe { GetForegroundWindow().0 as isize == window.hwnd() }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;

    use crate::web::Blocklist;

    pub const TRACKER_BLOCKING: bool = false;

    pub fn install_blocker(
        _webview: &wry::WebView,
        _list: Rc<Blocklist>,
        _enabled: Rc<Cell<bool>>,
        _top_navigation: Rc<RefCell<String>>,
        _on_block: impl Fn() + 'static,
    ) -> Result<(), std::convert::Infallible> {
        Ok(())
    }

    pub fn idle_ms() -> u64 {
        0
    }

    pub fn is_foreground(window: &tao::window::Window) -> bool {
        window.is_focused() || window.is_visible()
    }
}

pub use imp::*;

/// Shows a startup error where the user can see it (a message box on Windows, where there is no console).
pub fn fatal(message: &str) {
    #[cfg(windows)]
    unsafe {
        use windows::core::HSTRING;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        MessageBoxW(None, &HSTRING::from(message), &HSTRING::from("Halcyon"), MB_OK | MB_ICONERROR);
    }
    #[cfg(not(windows))]
    eprintln!("halcyon: {message}");
}

/// Opens the folder that holds a downloaded file (selecting it on Windows).
pub fn show_in_folder(file: &std::path::Path) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", file.display())).spawn();
    }
    #[cfg(not(windows))]
    if let Some(dir) = file.parent() {
        open_path(dir);
    }
}

/// Opens a folder or file with the system's file manager.
pub fn open_path(path: &std::path::Path) {
    #[cfg(windows)]
    let cmd = "explorer";
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    let _ = std::process::Command::new(cmd).arg(path).spawn();
}
