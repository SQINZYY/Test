//! Halcyon, the Rust version: a calm web browser built with tao (window) and wry (system web view).
//!
//! Layout: one window, a "chrome" web view on top (tabs, toolbar, rows, the hub overlay; src/chrome.html)
//! and one child web view per tab below it. Rust owns all state and sends it to the chrome as JSON.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod breaks;
mod platform;
mod store;
mod web;

use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use serde_json::{json, Value};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Fullscreen, Icon, Window, WindowBuilder};
use wry::http::{header::CONTENT_TYPE, Request, Response};
use wry::{NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder};

use breaks::BreakTimer;
use store::{Session, Settings, Store, BREAK_CHOICES};
use web::Blocklist;

const START_HTML: &str = include_str!("../../shared/start.html");
const BLOCKLIST: &str = include_str!("../../shared/blocklist.txt");
const FAVICON: &[u8] = include_bytes!("../../shared/halcyon.ico");
const CHROME_HTML: &str = include_str!("chrome.html");
const TAB_JS: &str = include_str!("tab.js");
const ICON_RGBA: &[u8] = include_bytes!("../assets/icon-64.rgba");

/// Heights in logical pixels; they must match chrome.html.
const TAB_ROW: f64 = 38.0;
const TOOLBAR: f64 = 46.0;
const ROW: f64 = 44.0;

const TICK: Duration = Duration::from_secs(30);
const IDLE_MS: u64 = 60_000;
const ZOOMS: &[f64] = &[0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];
const CALM_PANELS: &[&str] = &["breathe", "sounds", "stretch", "focus"];
const HUB_PAGES: &[&str] = &["menu", "calm", "bookmarks", "history", "settings", "about"];

/// On these systems wry registers custom protocols and download handlers on the shared web context, so only once.
const SHARED_CONTEXT_HANDLERS: bool =
    cfg!(any(target_os = "linux", target_os = "dragonfly", target_os = "freebsd", target_os = "netbsd", target_os = "openbsd"));

enum Ev {
    Chrome(String),
    Content(u64, String),
    Title(u64, String),
    Load(u64, bool, String),
    NewWindow(u64, String),
    DownloadStarted(PathBuf),
    DownloadDone(Option<PathBuf>, bool),
    Blocked(u64),
    FindCount(u64, usize),
    Tick,
}

struct Tab {
    id: u64,
    /// Created when the tab is first shown (restored tabs load lazily).
    view: Option<WebView>,
    url: String,
    title: String,
    private: bool,
    loading: bool,
    blocked: u32,
    zoom: f64,
    /// The page the user is opening in this tab; the tracker blocker lets it through.
    top_nav: Rc<RefCell<String>>,
}

struct Download {
    name: String,
    path: Option<PathBuf>,
    done: bool,
    ok: bool,
}

struct App {
    window: Window,
    chrome: WebView,
    chrome_ready: bool,
    tabs: Vec<Tab>,
    active: usize,
    next_id: u64,
    store: Store,
    context: WebContext,
    shared_handlers_done: bool,
    proxy: EventLoopProxy<Ev>,
    blocklist: Rc<Blocklist>,
    blocking: Rc<Cell<bool>>,
    closed: Vec<String>,
    hub: Option<&'static str>,
    find_open: bool,
    find_text: String,
    download: Option<Download>,
    fullscreen: bool,
    token: String,
    breaks: BreakTimer,
    last_session: String,
}

fn main() {
    // Child web views on Linux need X11 (XWayland on Wayland desktops).
    #[cfg(all(unix, not(target_os = "macos")))]
    if std::env::var_os("GDK_BACKEND").is_none() {
        std::env::set_var("GDK_BACKEND", "x11");
    }

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let store = Store::open();
    let window = WindowBuilder::new()
        .with_title("Halcyon")
        .with_inner_size(LogicalSize::new(1280.0, 820.0))
        .with_min_inner_size(LogicalSize::new(520.0, 360.0))
        .with_window_icon(Icon::from_rgba(ICON_RGBA.to_vec(), 64, 64).ok())
        .with_background_color((11, 16, 32, 255))
        .build(&event_loop)
        .expect("could not open a window");

    let token = make_token();
    let chrome = {
        let p = proxy.clone();
        let builder = WebViewBuilder::new()
            .with_html(CHROME_HTML)
            .with_initialization_script(TAB_JS.replace("__HALCYON_TOKEN__", &token))
            .with_bounds(rect(0.0, 0.0, 1280.0, TAB_ROW + TOOLBAR))
            .with_background_color((11, 16, 32, 255))
            .with_hotkeys_zoom(false)
            .with_devtools(cfg!(debug_assertions))
            .with_drag_drop_handler(|_| true)
            .with_navigation_handler(|url| url.starts_with("about:") || url.starts_with("data:"))
            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
            .with_ipc_handler(move |req: Request<String>| {
                let _ = p.send_event(Ev::Chrome(req.into_body()));
            });
        #[cfg(windows)]
        let builder = {
            use wry::WebViewBuilderExtWindows;
            builder.with_browser_accelerator_keys(false)
        };
        match builder.build_as_child(&window) {
            Ok(view) => view,
            Err(e) => {
                platform::fatal(&format!(
                    "Halcyon could not start its web engine.\n\n{e}\n\n{}",
                    if cfg!(windows) {
                        "Please install the Microsoft Edge WebView2 Runtime (included in Windows 10 and 11) and try again."
                    } else {
                        "Please make sure WebKitGTK 4.1 is installed."
                    }
                ));
                return;
            }
        }
    };

    let blocking = Rc::new(Cell::new(store.settings.block_trackers));
    let mut app = App {
        window,
        chrome,
        chrome_ready: false,
        tabs: Vec::new(),
        active: 0,
        next_id: 1,
        context: WebContext::new(Some(store.dir().join("webview"))),
        store,
        shared_handlers_done: false,
        proxy: proxy.clone(),
        blocklist: Rc::new(Blocklist::parse(BLOCKLIST)),
        blocking,
        closed: Vec::new(),
        hub: None,
        find_open: false,
        find_text: String::new(),
        download: None,
        fullscreen: false,
        token,
        breaks: BreakTimer::default(),
        last_session: String::new(),
    };
    app.restore();

    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        if proxy.send_event(Ev::Tick).is_err() {
            break;
        }
    });

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(ev) => app.on_event(ev),
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => app.layout(),
            Event::WindowEvent { event: WindowEvent::ScaleFactorChanged { .. }, .. } => app.layout(),
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                app.save();
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}

fn rect(x: f64, y: f64, w: f64, h: f64) -> Rect {
    Rect { position: LogicalPosition::new(x, y).into(), size: LogicalSize::new(w.max(0.0), h.max(0.0)).into() }
}

/// A per-run secret for the shortcut bridge (std's RandomState is seeded from the OS).
fn make_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    (0..2u8)
        .map(|i| {
            let mut h = RandomState::new().build_hasher();
            h.write_u128(nanos);
            h.write_u8(i);
            format!("{:016x}", h.finish())
        })
        .collect()
}

/// Serves the start page (halcyon://localhost/ or https://halcyon.localhost/ on Windows).
fn serve(request: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let (body, mime): (&'static [u8], &str) = match request.uri().path() {
        "/" | "/start.html" => (START_HTML.as_bytes(), "text/html; charset=utf-8"),
        "/favicon.ico" => (FAVICON, "image/x-icon"),
        _ => (b"Not found", "text/plain"),
    };
    let status = if mime == "text/plain" { 404 } else { 200 };
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, mime)
        .header("Cache-Control", "no-store")
        .body(Cow::Borrowed(body))
        .unwrap_or_else(|_| Response::new(Cow::Borrowed(&b""[..])))
}

fn str_field<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

impl App {
    // ---------- tabs ----------

    fn restore(&mut self) {
        let engine = self.store.settings.engine.clone();
        let session: Session = if self.store.settings.restore_tabs { self.store.load_session() } else { Session::default() };
        for (n, url) in session.urls.iter().enumerate() {
            let url = if web::is_start(url) { web::start_url(&engine, None) } else { url.clone() };
            let i = self.push_tab(url, false, self.tabs.len());
            self.tabs[i].title = session.titles.get(n).cloned().unwrap_or_default();
        }
        // a web address or search passed on the command line opens in a new tab
        if let Some(url) = std::env::args().skip(1).find(|a| !a.starts_with('-')).and_then(|a| web::to_url(&a, &engine)) {
            let i = self.push_tab(url, false, self.tabs.len());
            self.active = i;
        } else if self.tabs.is_empty() {
            self.push_tab(web::start_url(&engine, None), false, 0);
        } else {
            self.active = session.active.min(self.tabs.len() - 1);
        }
        self.ensure_view(self.active);
        self.layout();
    }

    fn push_tab(&mut self, url: String, private: bool, at: usize) -> usize {
        let id = self.next_id;
        self.next_id += 1;
        let at = at.min(self.tabs.len());
        self.tabs.insert(
            at,
            Tab { id, view: None, url, title: String::new(), private, loading: false, blocked: 0, zoom: 1.0, top_nav: Rc::default() },
        );
        if at <= self.active && self.tabs.len() > 1 {
            self.active += 1;
        }
        at
    }

    fn index_of(&self, id: u64) -> Option<usize> {
        self.tabs.iter().position(|t| t.id == id)
    }

    fn tab_mut(&mut self, id: u64) -> Option<&mut Tab> {
        self.tabs.iter_mut().find(|t| t.id == id)
    }

    fn active_view(&self) -> Option<&WebView> {
        self.tabs.get(self.active).and_then(|t| t.view.as_ref())
    }

    fn ensure_view(&mut self, i: usize) {
        if self.tabs[i].view.is_some() {
            return;
        }
        let url = self.tabs[i].url.clone();
        *self.tabs[i].top_nav.borrow_mut() = url.clone();
        match self.create_view(i, &url) {
            Ok(view) => {
                let zoom = self.tabs[i].zoom;
                if zoom != 1.0 {
                    let _ = view.zoom(zoom);
                }
                self.tabs[i].view = Some(view);
            }
            Err(e) => eprintln!("halcyon: could not create a web view: {e}"),
        }
    }

    fn create_view(&mut self, i: usize, url: &str) -> wry::Result<WebView> {
        let tab = &self.tabs[i];
        let (id, private, top_nav) = (tab.id, tab.private, tab.top_nav.clone());
        let bounds = self.content_rect();
        let handlers = private || !SHARED_CONTEXT_HANDLERS || !self.shared_handlers_done;
        let p = self.proxy.clone();

        let builder = if private && SHARED_CONTEXT_HANDLERS {
            // WebKitGTK gives a private tab its own throwaway context
            WebViewBuilder::new().with_incognito(true)
        } else {
            // WebView2 keeps the profile folder and runs the tab InPrivate
            WebViewBuilder::new_with_web_context(&mut self.context).with_incognito(private)
        };
        let mut builder = builder
            .with_url(url)
            .with_bounds(bounds)
            .with_visible(false)
            .with_initialization_script(TAB_JS.replace("__HALCYON_TOKEN__", &self.token))
            .with_devtools(true)
            // Ctrl+wheel zoom on Windows; zoom keys go through tab.js everywhere
            .with_hotkeys_zoom(cfg!(windows))
            .with_ipc_handler({
                let p = p.clone();
                move |req: Request<String>| {
                    let _ = p.send_event(Ev::Content(id, req.into_body()));
                }
            })
            .with_document_title_changed_handler({
                let p = p.clone();
                move |title| {
                    let _ = p.send_event(Ev::Title(id, title));
                }
            })
            .with_on_page_load_handler({
                let p = p.clone();
                move |event, url| {
                    let _ = p.send_event(Ev::Load(id, matches!(event, PageLoadEvent::Started), url));
                }
            })
            .with_new_window_req_handler({
                let p = p.clone();
                move |url, _| {
                    let _ = p.send_event(Ev::NewWindow(id, url));
                    NewWindowResponse::Deny
                }
            })
            .with_navigation_handler({
                let top = top_nav.clone();
                move |url| {
                    *top.borrow_mut() = url;
                    true
                }
            });
        if handlers {
            let (p1, p2) = (p.clone(), p.clone());
            builder = builder
                .with_custom_protocol("halcyon".into(), |_, request| serve(request))
                .with_download_started_handler(move |_url, path| {
                    // both platforms suggest a free name in the Downloads folder
                    let _ = p1.send_event(Ev::DownloadStarted(path.clone()));
                    true
                })
                .with_download_completed_handler(move |_url, path, ok| {
                    let _ = p2.send_event(Ev::DownloadDone(path, ok));
                });
        }
        #[cfg(windows)]
        {
            use wry::WebViewBuilderExtWindows;
            builder = builder.with_https_scheme(true).with_browser_accelerator_keys(false);
        }
        let view = builder.build_as_child(&self.window)?;
        if handlers && !private {
            self.shared_handlers_done = true;
        }
        let _ = platform::install_blocker(&view, self.blocklist.clone(), self.blocking.clone(), top_nav, move || {
            let _ = p.send_event(Ev::Blocked(id));
        });
        Ok(view)
    }

    fn open_tab(&mut self, url: String, private: bool, next_to_active: bool) {
        let at = if next_to_active { self.active + 1 } else { self.tabs.len() };
        let i = self.push_tab(url, private, at);
        self.select(i);
    }

    fn new_tab(&mut self, private: bool) {
        let url = web::start_url(&self.store.settings.engine, None);
        self.open_tab(url, private, false);
        self.focus_address();
    }

    fn select(&mut self, i: usize) {
        if i >= self.tabs.len() {
            return;
        }
        self.active = i;
        self.ensure_view(i);
        self.hub = None;
        self.layout();
        self.render();
        if let Some(v) = self.active_view() {
            let _ = v.focus();
        }
    }

    fn close_tab(&mut self, i: usize) {
        if i >= self.tabs.len() {
            return;
        }
        let tab = self.tabs.remove(i);
        if !tab.private && !tab.url.is_empty() && !web::is_start(&tab.url) {
            self.closed.push(tab.url.clone());
        }
        drop(tab);
        if self.tabs.is_empty() {
            // closing the last tab leaves a fresh start page instead of quitting
            self.push_tab(web::start_url(&self.store.settings.engine, None), false, 0);
            self.active = 0;
        } else if i < self.active || self.active >= self.tabs.len() {
            self.active = self.active.saturating_sub(1).min(self.tabs.len() - 1);
        }
        let active = self.active;
        self.select(active);
    }

    fn navigate(&mut self, url: String) {
        let i = self.active;
        *self.tabs[i].top_nav.borrow_mut() = url.clone();
        self.tabs[i].url = url.clone();
        match &self.tabs[i].view {
            Some(v) => {
                let _ = v.load_url(&url);
                let _ = v.focus();
            }
            None => self.ensure_view(i),
        }
        self.hub = None;
        self.layout();
        self.render();
    }

    // ---------- layout and state ----------

    fn chrome_height(&self) -> f64 {
        if self.fullscreen {
            return 0.0;
        }
        let rows = [self.breaks.is_due(), self.find_open, self.download.is_some()].iter().filter(|r| **r).count();
        TAB_ROW + TOOLBAR + ROW * rows as f64
    }

    fn window_size(&self) -> (f64, f64) {
        let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
        (size.width, size.height)
    }

    fn content_rect(&self) -> Rect {
        let (w, h) = self.window_size();
        let top = self.chrome_height();
        rect(0.0, top, w, h - top)
    }

    fn layout(&self) {
        let (w, h) = self.window_size();
        let chrome_h = if self.hub.is_some() { h } else { self.chrome_height() };
        let _ = self.chrome.set_bounds(rect(0.0, 0.0, w, chrome_h));
        let _ = self.chrome.set_visible(chrome_h > 0.0);
        let content = self.content_rect();
        for (i, tab) in self.tabs.iter().enumerate() {
            if let Some(v) = &tab.view {
                let show = i == self.active && self.hub.is_none();
                // show first, then size: on Linux a view that is not mapped yet ignores its new size
                let _ = v.set_visible(show);
                if show {
                    let _ = v.set_bounds(content);
                }
            }
        }
    }

    fn tab_title(tab: &Tab) -> String {
        if tab.url.is_empty() || web::is_start(&tab.url) {
            if tab.private { "Private tab".into() } else { "New tab".into() }
        } else if !tab.title.is_empty() && tab.title != tab.url {
            tab.title.clone()
        } else {
            web::display(&tab.url)
        }
    }

    fn state(&self) -> Value {
        let tab = &self.tabs[self.active];
        let view = tab.view.as_ref();
        let s = &self.store;
        let tabs: Vec<Value> = self
            .tabs
            .iter()
            .map(|t| {
                json!({
                    "id": t.id, "title": Self::tab_title(t), "private": t.private, "loading": t.loading,
                    "isStart": t.url.is_empty() || web::is_start(&t.url), "host": web::display(&t.url),
                })
            })
            .collect();
        let engines: Vec<Value> = web::ENGINES.iter().map(|e| json!({"key": e.key, "name": e.name})).collect();
        json!({
            "tabs": tabs,
            "active": tab.id,
            "url": tab.url,
            "isStart": tab.url.is_empty() || web::is_start(&tab.url),
            "canBack": view.and_then(|v| v.can_go_back().ok()).unwrap_or(false),
            "canForward": view.and_then(|v| v.can_go_forward().ok()).unwrap_or(false),
            "bookmarked": s.is_bookmarked(&tab.url),
            "private": tab.private,
            "blocked": tab.blocked,
            "blocking": platform::TRACKER_BLOCKING,
            "blocklistSize": self.blocklist.len(),
            "zoom": (tab.zoom * 100.0).round() as u32,
            "rows": {
                "brk": if self.breaks.is_due() { s.settings.break_minutes } else { 0 },
                "find": self.find_open,
                "dl": self.download.as_ref().map(|d| json!({"name": d.name, "done": d.done, "ok": d.ok})),
            },
            "hub": self.hub,
            "settings": s.settings,
            "engines": engines,
            "breakChoices": BREAK_CHOICES,
            "bookmarks": if self.hub == Some("bookmarks") { &s.bookmarks[..] } else { &[] },
            "history": if self.hub == Some("history") { &s.history[..s.history.len().min(1000)] } else { &[] },
            "version": env!("CARGO_PKG_VERSION"),
            "dataDir": s.dir().display().to_string(),
            "engineName": if cfg!(windows) { "Microsoft Edge WebView2" } else if cfg!(target_os = "macos") { "WebKit" } else { "WebKitGTK" },
        })
    }

    fn render(&self) {
        let tab = &self.tabs[self.active];
        let title = Self::tab_title(tab);
        self.window.set_title(&format!("{title} – Halcyon"));
        if self.chrome_ready {
            let _ = self.chrome.evaluate_script(&format!("window.ui && ui.render({})", self.state()));
        }
    }

    fn focus_address(&mut self) {
        if self.fullscreen {
            self.toggle_fullscreen();
        }
        let _ = self.chrome.focus();
        let _ = self.chrome.evaluate_script("window.ui && ui.focusAddress()");
    }

    fn toggle_fullscreen(&mut self) {
        self.fullscreen = !self.fullscreen;
        self.hub = None;
        self.window.set_fullscreen(if self.fullscreen { Some(Fullscreen::Borderless(None)) } else { None });
        self.layout();
        self.render();
    }

    fn set_hub(&mut self, page: Option<&str>) {
        self.hub = page.and_then(|p| HUB_PAGES.iter().find(|h| **h == p).copied());
        if self.hub.is_some() && self.fullscreen {
            self.fullscreen = false;
            self.window.set_fullscreen(None);
        }
        self.layout();
        self.render();
        if self.hub.is_some() {
            let _ = self.chrome.focus();
        } else if let Some(v) = self.active_view() {
            let _ = v.focus();
        }
    }

    // ---------- page tools ----------

    fn zoom(&mut self, step: i32) {
        let tab = &mut self.tabs[self.active];
        let current = ZOOMS.iter().position(|z| (*z - tab.zoom).abs() < 0.01).unwrap_or(5) as i32;
        tab.zoom = if step == 0 { 1.0 } else { ZOOMS[(current + step).clamp(0, ZOOMS.len() as i32 - 1) as usize] };
        if let Some(v) = &tab.view {
            let _ = v.zoom(tab.zoom);
        }
        self.render();
    }

    fn open_find(&mut self) {
        self.find_open = true;
        self.hub = None;
        self.layout();
        self.render();
        let _ = self.chrome.focus();
        let _ = self.chrome.evaluate_script("window.ui && ui.focusFind()");
    }

    fn find(&mut self, text: &str, back: bool, again: bool) {
        self.find_text = text.to_string();
        let tab = &self.tabs[self.active];
        let Some(view) = &tab.view else { return };
        let (id, p) = (tab.id, self.proxy.clone());
        let js = format!(
            r#"(function (q, back, again) {{
  var sel = window.getSelection();
  if (!again && sel) sel.removeAllRanges();
  if (!q) return 0;
  try {{ window.find(q, false, back, true, false, false, false); }} catch (e) {{}}
  var text = (document.body ? document.body.innerText : '').toLowerCase(), n = 0, i = text.indexOf(q.toLowerCase());
  while (i >= 0 && n < 9999) {{ n++; i = text.indexOf(q.toLowerCase(), i + q.length); }}
  return n;
}})({}, {back}, {again})"#,
            serde_json::to_string(text).unwrap_or_else(|_| "''".into())
        );
        let _ = view.evaluate_script_with_callback(&js, move |result| {
            let n = result.trim().parse::<f64>().unwrap_or(0.0) as usize;
            let _ = p.send_event(Ev::FindCount(id, n));
        });
    }

    fn close_find(&mut self) {
        self.find_open = false;
        self.layout();
        self.render();
        if let Some(v) = self.active_view() {
            let _ = v.focus();
        }
    }

    fn calm(&mut self, panel: &str) {
        if !CALM_PANELS.contains(&panel) {
            return;
        }
        let tab = &self.tabs[self.active];
        if web::is_start(&tab.url) && tab.view.is_some() && !tab.private {
            if let Some(v) = &tab.view {
                let _ = v.evaluate_script(&format!("location.hash = '{panel}'"));
            }
            self.set_hub(None);
        } else {
            let url = web::start_url(&self.store.settings.engine, Some(panel));
            self.open_tab(url, false, true);
        }
    }

    fn take_break(&mut self, panel: Option<&str>) {
        self.breaks.reset();
        self.layout();
        self.render();
        if let Some(p) = panel {
            self.calm(p);
        }
    }

    // ---------- events ----------

    fn on_event(&mut self, ev: Ev) {
        match ev {
            Ev::Chrome(msg) => {
                let Ok(v) = serde_json::from_str::<Value>(&msg) else { return };
                if let Some(key) = v.get("key").and_then(Value::as_str) {
                    if str_field(&v, "token") == self.token {
                        self.on_key(key);
                    }
                } else {
                    self.on_command(str_field(&v, "cmd"), &v);
                }
            }
            Ev::Content(id, msg) => {
                // web pages may only send keyboard shortcuts, with this run's token, from the visible tab
                let Ok(v) = serde_json::from_str::<Value>(&msg) else { return };
                if self.tabs[self.active].id == id && self.hub.is_none() && str_field(&v, "token") == self.token {
                    if let Some(key) = v.get("key").and_then(Value::as_str) {
                        self.on_key(key);
                    }
                }
            }
            Ev::Title(id, title) => {
                let Some(tab) = self.tab_mut(id) else { return };
                tab.title = title.chars().take(300).collect();
                if let Some(url) = tab.view.as_ref().and_then(|v| v.url().ok()) {
                    tab.url = url;
                }
                let (private, title, url) = (tab.private, tab.title.clone(), tab.url.clone());
                if !private {
                    self.store.visit(&title, &url);
                }
                self.render();
            }
            Ev::Load(id, started, url) => {
                let Some(tab) = self.tab_mut(id) else { return };
                tab.loading = started;
                if started {
                    tab.blocked = 0;
                }
                let url = tab.view.as_ref().and_then(|v| v.url().ok()).filter(|u| !u.is_empty()).unwrap_or(url);
                tab.url = url;
                let (private, title, url) = (tab.private, tab.title.clone(), tab.url.clone());
                if !started && !private {
                    self.store.visit(&title, &url);
                }
                if started {
                    self.layout();
                }
                self.render();
            }
            Ev::NewWindow(opener, url) => {
                let lower = url.to_ascii_lowercase();
                if !(lower.starts_with("http://") || lower.starts_with("https://")) {
                    return;
                }
                let private = self.tab_mut(opener).is_some_and(|t| t.private);
                if let Some(i) = self.index_of(opener) {
                    self.active = i;
                }
                self.open_tab(url, private, true);
            }
            Ev::DownloadStarted(path) => {
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
                self.download = Some(Download { name, path: Some(path), done: false, ok: false });
                self.layout();
                self.render();
            }
            Ev::DownloadDone(path, ok) => {
                let d = self.download.get_or_insert(Download { name: "file".into(), path: None, done: false, ok: false });
                d.done = true;
                d.ok = ok;
                if let Some(p) = path {
                    d.name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    d.path = Some(p);
                }
                self.layout();
                self.render();
            }
            Ev::Blocked(id) => {
                let active = self.tabs[self.active].id == id;
                if let Some(tab) = self.tab_mut(id) {
                    tab.blocked += 1;
                    if active {
                        self.render();
                    }
                }
            }
            Ev::FindCount(id, n) => {
                if self.tabs[self.active].id == id {
                    let _ = self.chrome.evaluate_script(&format!("window.ui && ui.findCount({n})"));
                }
            }
            Ev::Tick => self.tick(),
        }
    }

    fn on_key(&mut self, key: &str) {
        let active = self.active;
        match key {
            "newTab" => self.new_tab(false),
            "newPrivateTab" => self.new_tab(true),
            "closeTab" => self.close_tab(active),
            "reopenTab" => {
                if let Some(url) = self.closed.pop() {
                    self.open_tab(url, false, false);
                }
            }
            "nextTab" => self.select((active + 1) % self.tabs.len()),
            "prevTab" => self.select((active + self.tabs.len() - 1) % self.tabs.len()),
            "focusAddress" => self.focus_address(),
            "reload" => {
                if let Some(v) = self.active_view() {
                    let _ = v.reload();
                }
            }
            "back" => {
                if let Some(v) = self.active_view() {
                    let _ = v.go_back();
                }
            }
            "forward" => {
                if let Some(v) = self.active_view() {
                    let _ = v.go_forward();
                }
            }
            "home" => self.navigate(web::start_url(&self.store.settings.engine, None)),
            "bookmark" => {
                let tab = &self.tabs[active];
                if !tab.url.is_empty() && !web::is_start(&tab.url) {
                    let (title, url) = (Self::tab_title(tab), tab.url.clone());
                    self.store.toggle_bookmark(&title, &url);
                    self.render();
                }
            }
            "history" => self.set_hub(Some("history")),
            "bookmarks" => self.set_hub(Some("bookmarks")),
            "downloads" => platform::open_path(&dirs::download_dir().unwrap_or_else(std::env::temp_dir)),
            "find" => self.open_find(),
            "findNext" | "findPrev" => {
                if self.find_open && !self.find_text.is_empty() {
                    let text = self.find_text.clone();
                    self.find(&text, key == "findPrev", true);
                } else {
                    self.open_find();
                }
            }
            "print" => {
                if let Some(v) = self.active_view() {
                    let _ = v.print();
                }
            }
            "zoomIn" => self.zoom(1),
            "zoomOut" => self.zoom(-1),
            "zoomReset" => self.zoom(0),
            "fullscreen" => self.toggle_fullscreen(),
            "escape" => {
                if self.find_open {
                    self.close_find();
                }
            }
            k if k.len() == 4 && k.starts_with("tab") => {
                if let Some(n) = k[3..].parse::<usize>().ok().filter(|n| (1..=9).contains(n)) {
                    // Ctrl+9 is always the last tab
                    self.select(if n == 9 { self.tabs.len() - 1 } else { n - 1 });
                }
            }
            _ => {}
        }
    }

    fn on_command(&mut self, cmd: &str, v: &Value) {
        let id = v.get("id").and_then(Value::as_u64);
        match cmd {
            "ready" => {
                self.chrome_ready = true;
                // web views created before the window was shown may not have their final size yet
                self.layout();
                self.render();
                if let Some(v) = self.active_view() {
                    let _ = v.focus();
                }
            }
            "go" => {
                if let Some(url) = web::to_url(str_field(v, "text"), &self.store.settings.engine) {
                    if v.get("newTab").and_then(Value::as_bool).unwrap_or(false) {
                        let private = self.tabs[self.active].private;
                        self.open_tab(url, private, true);
                    } else {
                        self.navigate(url);
                    }
                }
            }
            "open" => {
                let url = str_field(v, "url").to_string();
                if url.is_empty() || url.trim_start().to_ascii_lowercase().starts_with("javascript:") {
                    return;
                }
                if v.get("newTab").and_then(Value::as_bool).unwrap_or(false) {
                    self.open_tab(url, false, true);
                } else {
                    self.navigate(url);
                }
            }
            "select" => {
                if let Some(i) = id.and_then(|id| self.index_of(id)) {
                    self.select(i);
                }
            }
            "closeTab" => {
                if let Some(i) = id.and_then(|id| self.index_of(id)) {
                    self.close_tab(i);
                }
            }
            "hub" => self.set_hub(v.get("page").and_then(Value::as_str)),
            "calm" => self.calm(str_field(v, "panel")),
            "find" => {
                if v.get("open").and_then(Value::as_bool).unwrap_or(false) {
                    self.open_find();
                } else {
                    let again = v.get("again").and_then(Value::as_bool).unwrap_or(false);
                    let back = v.get("back").and_then(Value::as_bool).unwrap_or(false);
                    self.find(str_field(v, "text"), back, again);
                }
            }
            "findClose" => self.close_find(),
            "focusPage" => {
                if let Some(v) = self.active_view() {
                    let _ = v.focus();
                }
            }
            "removeBookmark" => {
                self.store.remove_bookmark(str_field(v, "url"));
                self.render();
            }
            "removeHistory" => {
                let at = v.get("at").and_then(Value::as_u64).unwrap_or(0);
                self.store.remove_history(str_field(v, "url"), at);
                self.render();
            }
            "clearHistory" => {
                self.store.clear_history();
                self.closed.clear();
                self.render();
            }
            "clearData" => {
                for view in self.tabs.iter().filter_map(|t| t.view.as_ref()) {
                    let _ = view.clear_all_browsing_data();
                }
                self.store.clear_history();
                self.closed.clear();
                self.render();
            }
            "settings" => {
                let Ok(mut settings) = serde_json::from_value::<Settings>(v.clone()) else { return };
                settings.engine = web::engine(&settings.engine).key.to_string();
                if !BREAK_CHOICES.contains(&settings.break_minutes) {
                    settings.break_minutes = self.store.settings.break_minutes;
                }
                let engine_changed = settings.engine != self.store.settings.engine;
                self.blocking.set(settings.block_trackers);
                self.store.settings = settings;
                self.store.save_settings();
                if engine_changed {
                    let start = web::start_url(&self.store.settings.engine, None);
                    for tab in self.tabs.iter_mut().filter(|t| web::is_start(&t.url)) {
                        tab.url = start.clone();
                        if let Some(view) = &tab.view {
                            let _ = view.load_url(&start);
                        }
                    }
                }
                self.render();
            }
            "breakBreathe" => self.take_break(Some("breathe")),
            "breakStretch" => self.take_break(Some("stretch")),
            "breakDismiss" => self.take_break(None),
            "breakSnooze" => {
                self.breaks.snooze(self.store.settings.break_minutes);
                self.layout();
                self.render();
            }
            "showDownload" => {
                if let Some(path) = self.download.as_ref().and_then(|d| d.path.clone()) {
                    platform::show_in_folder(&path);
                }
            }
            "dismissDownload" => {
                self.download = None;
                self.layout();
                self.render();
            }
            "openDownloads" => platform::open_path(&dirs::download_dir().unwrap_or_else(std::env::temp_dir)),
            "openDataDir" => platform::open_path(self.store.dir()),
            "newTab" | "newPrivateTab" | "back" | "forward" | "reload" | "home" | "bookmark" | "print" | "fullscreen" | "zoomIn"
            | "zoomOut" | "zoomReset" => self.on_key(cmd),
            _ => {}
        }
    }

    /// Every 30 seconds: break reminder, and saving history and open tabs.
    fn tick(&mut self) {
        let present = platform::is_foreground(&self.window) && platform::idle_ms() < IDLE_MS;
        if self.breaks.tick(TICK.as_millis() as u64, present, self.store.settings.break_minutes) {
            self.layout();
            self.render();
        }
        self.save();
    }

    fn save(&mut self) {
        self.store.flush_history();
        let mut session = Session::default();
        for (i, tab) in self.tabs.iter().enumerate() {
            if tab.private || tab.url.is_empty() {
                continue;
            }
            if i == self.active {
                session.active = session.urls.len();
            }
            session.urls.push(tab.url.clone());
            session.titles.push(tab.title.clone());
        }
        let key = format!("{}|{}|{}", session.active, session.urls.join("\n"), session.titles.join("\n"));
        if key != self.last_session {
            self.store.save_session(&session);
            self.last_session = key;
        }
    }
}
