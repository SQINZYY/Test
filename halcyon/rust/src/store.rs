//! Settings, bookmarks, history and open tabs as small JSON files in the local app-data folder.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::web;

pub const MAX_HISTORY: usize = 2000;
pub const BREAK_CHOICES: &[u32] = &[0, 20, 30, 45, 60, 90];

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Settings {
    pub engine: String,
    /// Minutes of active browsing before the break reminder; 0 = off.
    pub break_minutes: u32,
    /// Windows only: the Rust version blocks trackers through the WebView2 API.
    pub block_trackers: bool,
    pub restore_tabs: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { engine: "duckduckgo".into(), break_minutes: 45, block_trackers: true, restore_tabs: true }
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Entry {
    #[serde(rename = "t")]
    pub title: String,
    #[serde(rename = "u")]
    pub url: String,
    #[serde(rename = "at")]
    pub time: u64,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Session {
    pub urls: Vec<String>,
    /// Titles shown for restored tabs until they are opened.
    pub titles: Vec<String>,
    pub active: usize,
}

pub struct Store {
    dir: PathBuf,
    pub settings: Settings,
    pub bookmarks: Vec<Entry>,
    pub history: Vec<Entry>,
    history_dirty: bool,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn read<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

fn write<T: Serialize>(path: &Path, value: &T) {
    let tmp = path.with_extension("tmp");
    if let Ok(json) = serde_json::to_string(value) {
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, path);
        }
    }
}

impl Store {
    pub fn open() -> Store {
        let dir = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir).join("HalcyonRust");
        let _ = fs::create_dir_all(&dir);
        Store {
            settings: read(&dir.join("settings.json")).unwrap_or_default(),
            bookmarks: read(&dir.join("bookmarks.json")).unwrap_or_default(),
            history: read(&dir.join("history.json")).unwrap_or_default(),
            history_dirty: false,
            dir,
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn save_settings(&self) {
        write(&self.dir.join("settings.json"), &self.settings);
    }

    pub fn is_bookmarked(&self, url: &str) -> bool {
        self.bookmarks.iter().any(|b| b.url == url)
    }

    pub fn toggle_bookmark(&mut self, title: &str, url: &str) {
        if self.is_bookmarked(url) {
            self.bookmarks.retain(|b| b.url != url);
        } else {
            self.bookmarks.insert(0, Entry { title: title.into(), url: url.into(), time: now() });
        }
        write(&self.dir.join("bookmarks.json"), &self.bookmarks);
    }

    pub fn remove_bookmark(&mut self, url: &str) {
        self.bookmarks.retain(|b| b.url != url);
        write(&self.dir.join("bookmarks.json"), &self.bookmarks);
    }

    pub fn visit(&mut self, title: &str, url: &str) {
        if url.is_empty() || web::is_start(url) || url.starts_with("about:") || url.starts_with("data:") {
            return;
        }
        // the same page again (title update, reload): refresh the newest entry
        if self.history.first().is_some_and(|e| e.url == url) {
            self.history.remove(0);
        }
        let title = if title.is_empty() { web::display(url) } else { title.to_string() };
        self.history.insert(0, Entry { title, url: url.into(), time: now() });
        self.history.truncate(MAX_HISTORY);
        self.history_dirty = true;
    }

    pub fn remove_history(&mut self, url: &str, time: u64) {
        self.history.retain(|e| !(e.url == url && e.time == time));
        self.history_dirty = true;
        self.flush_history();
    }

    pub fn clear_history(&mut self) {
        self.history.clear();
        self.history_dirty = true;
        self.flush_history();
    }

    /// History is written in batches (every tick of the timer thread and on exit).
    pub fn flush_history(&mut self) {
        if self.history_dirty {
            self.history_dirty = false;
            write(&self.dir.join("history.json"), &self.history);
        }
    }

    pub fn load_session(&self) -> Session {
        read(&self.dir.join("session.json")).unwrap_or_default()
    }

    pub fn save_session(&self, session: &Session) {
        write(&self.dir.join("session.json"), session);
    }
}
