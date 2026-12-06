//! Address-bar logic, search engines and the tracker blocklist.
//! Same rules as the Android (Web.java) and C# (Web.cs) versions.

use std::collections::HashSet;

/// Where the start page is served from. wry maps custom protocols to `https://<name>.localhost/` on Windows.
#[cfg(windows)]
pub const START_BASE: &str = "https://halcyon.localhost/";
#[cfg(not(windows))]
pub const START_BASE: &str = "halcyon://localhost/";

pub struct Engine {
    pub key: &'static str,
    pub name: &'static str,
    pub prefix: &'static str,
}

pub const ENGINES: &[Engine] = &[
    Engine { key: "duckduckgo", name: "DuckDuckGo", prefix: "https://duckduckgo.com/?q=" },
    Engine { key: "google", name: "Google", prefix: "https://www.google.com/search?q=" },
    Engine { key: "bing", name: "Bing", prefix: "https://www.bing.com/search?q=" },
    Engine { key: "brave", name: "Brave Search", prefix: "https://search.brave.com/search?q=" },
    Engine { key: "ecosia", name: "Ecosia", prefix: "https://www.ecosia.org/search?q=" },
    Engine { key: "startpage", name: "Startpage", prefix: "https://www.startpage.com/do/search?q=" },
];

pub fn engine(key: &str) -> &'static Engine {
    ENGINES.iter().find(|e| e.key == key).unwrap_or(&ENGINES[0])
}

/// Percent-encodes everything except unreserved characters (like JavaScript's encodeURIComponent).
pub fn encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn search_url(query: &str, engine_key: &str) -> String {
    format!("{}{}", engine(engine_key).prefix, encode_component(query))
}

fn has_scheme(s: &str) -> bool {
    // scheme://…  (letters, digits, + . - after the first letter)
    let Some(pos) = s.find("://") else { return false };
    let scheme = &s[..pos];
    let mut chars = scheme.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
}

fn special_scheme(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    ["about:", "data:", "view-source:", "mailto:", "tel:"].iter().any(|p| lower.starts_with(p))
}

/// host[:port][/path] split into (host, rest-is-valid)
fn split_host(s: &str) -> (&str, bool) {
    let end = s.find('/').unwrap_or(s.len());
    let host_port = &s[..end];
    let (host, port) = match host_port.rfind(':') {
        Some(i) => (&host_port[..i], Some(&host_port[i + 1..])),
        None => (host_port, None),
    };
    let port_ok = port.map_or(true, |p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    (host, port_ok)
}

fn is_ipv4(host: &str) -> bool {
    let parts: Vec<&str> = host.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && p.chars().all(|c| c.is_ascii_digit()))
}

fn is_domain(host: &str) -> bool {
    let Some(dot) = host.rfind('.') else { return false };
    let tld = &host[dot + 1..];
    dot > 0 && tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic()) && !host.contains(':')
}

/// A URL as typed, "example.com" as https, "localhost:8080" as http, anything else as a search. None for blank input.
pub fn to_url(input: &str, engine_key: &str) -> Option<String> {
    let s = input.trim();
    if s.is_empty() {
        return None;
    }
    if s.to_ascii_lowercase().starts_with("javascript:") {
        return Some(search_url(s, engine_key));
    }
    if has_scheme(s) || special_scheme(s) {
        return Some(s.to_string());
    }
    if !s.contains(char::is_whitespace) {
        let (host, port_ok) = split_host(s);
        if port_ok && (host.eq_ignore_ascii_case("localhost") || is_ipv4(host)) {
            return Some(format!("http://{s}"));
        }
        if port_ok && is_domain(host) {
            return Some(format!("https://{s}"));
        }
    }
    Some(search_url(s, engine_key))
}

pub fn start_url(engine_key: &str, panel: Option<&str>) -> String {
    let mut url = format!("{START_BASE}start.html?se={}", engine(engine_key).key);
    if let Some(p) = panel {
        url.push('#');
        url.push_str(p);
    }
    url
}

pub fn is_start(url: &str) -> bool {
    url.starts_with(START_BASE)
}

pub fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or("", |(_, r)| r);
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let authority = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    match authority.rfind(':') {
        Some(i) if !authority.starts_with('[') => &authority[..i],
        _ => authority,
    }
}

/// Short title for a page without one.
pub fn display(url: &str) -> String {
    if url.is_empty() || is_start(url) || url == "about:blank" {
        return String::new();
    }
    let h = host(url);
    let h = h.strip_prefix("www.").unwrap_or(h);
    if h.is_empty() { url.to_string() } else { h.to_string() }
}

/// Tracker blocklist (shared/blocklist.txt): a host is blocked if it or a parent domain is listed.
pub struct Blocklist {
    domains: HashSet<String>,
}

impl Blocklist {
    pub fn parse(text: &str) -> Self {
        let domains = text
            .lines()
            .map(|l| l.trim().to_ascii_lowercase())
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .collect();
        Blocklist { domains }
    }

    pub fn len(&self) -> usize {
        self.domains.len()
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn domains(&self) -> impl Iterator<Item = &String> {
        self.domains.iter()
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn is_blocked(&self, host: &str) -> bool {
        let mut h = host.to_ascii_lowercase();
        loop {
            if self.domains.contains(&h) {
                return true;
            }
            match h.find('.') {
                Some(i) => h = h[i + 1..].to_string(),
                None => return false,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_bar() {
        let t = |s: &str, e: &str| to_url(s, e);
        assert_eq!(t("example.com", "duckduckgo").unwrap(), "https://example.com");
        assert_eq!(t("  example.com/a?b=1 ", "duckduckgo").unwrap(), "https://example.com/a?b=1");
        assert_eq!(t("localhost:8080/x", "duckduckgo").unwrap(), "http://localhost:8080/x");
        assert_eq!(t("192.168.0.10", "google").unwrap(), "http://192.168.0.10");
        assert_eq!(t("https://en.wikipedia.org/wiki/Kingfisher", "google").unwrap(), "https://en.wikipedia.org/wiki/Kingfisher");
        assert_eq!(t("mailto:someone@example.com", "google").unwrap(), "mailto:someone@example.com");
        assert_eq!(t("calm breathing", "duckduckgo").unwrap(), "https://duckduckgo.com/?q=calm%20breathing");
        assert_eq!(t("what is example.com", "google").unwrap(), "https://www.google.com/search?q=what%20is%20example.com");
        assert_eq!(t("javascript:alert(1)", "bing").unwrap(), "https://www.bing.com/search?q=javascript%3Aalert(1)");
        assert_eq!(t("über uns", "ecosia").unwrap(), "https://www.ecosia.org/search?q=%C3%BCber%20uns");
        assert_eq!(t("hello", "unknown").unwrap(), "https://duckduckgo.com/?q=hello");
        assert_eq!(t("example.com:abc", "google").unwrap(), "https://www.google.com/search?q=example.com%3Aabc");
        assert!(t("   ", "google").is_none());
    }

    #[test]
    fn start_page() {
        assert_eq!(start_url("brave", Some("breathe")), format!("{START_BASE}start.html?se=brave#breathe"));
        assert!(is_start(&start_url("nonsense", None)));
        assert_eq!(display(&start_url("google", None)), "");
        assert_eq!(display("https://www.github.com/some/path"), "github.com");
        assert_eq!(host("https://user@example.org:8443/x?y#z"), "example.org");
    }

    #[test]
    fn blocklist() {
        let list = Blocklist::parse(include_str!("../../shared/blocklist.txt"));
        assert!(list.len() > 50);
        assert!(list.is_blocked("doubleclick.net"));
        assert!(list.is_blocked("stats.g.DoubleClick.net"));
        assert!(list.is_blocked("www.google-analytics.com"));
        assert!(!list.is_blocked("google.com"));
        assert!(!list.is_blocked("notdoubleclick.net"));
        assert!(!list.is_blocked("facebook.net"));
        assert!(!list.is_blocked(""));
    }
}
