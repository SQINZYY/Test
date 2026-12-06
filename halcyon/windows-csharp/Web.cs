using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;

namespace Halcyon
{
    public sealed class Engine
    {
        public Engine(string key, string name, string prefix)
        {
            Key = key;
            Name = name;
            Prefix = prefix;
        }

        public string Key { get; }
        public string Name { get; }
        public string Prefix { get; }
    }

    /// <summary>Address-bar logic and search engines. Same rules as the Android (Web.java) and Rust (web.rs) versions.</summary>
    public static class Web
    {
        /// <summary>The start page is served from a local folder under this host name (SetVirtualHostNameToFolderMapping).</summary>
        public const string StartHost = "halcyon.local";

        public static readonly Engine[] Engines =
        {
            new Engine("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q="),
            new Engine("google", "Google", "https://www.google.com/search?q="),
            new Engine("bing", "Bing", "https://www.bing.com/search?q="),
            new Engine("brave", "Brave Search", "https://search.brave.com/search?q="),
            new Engine("ecosia", "Ecosia", "https://www.ecosia.org/search?q="),
            new Engine("startpage", "Startpage", "https://www.startpage.com/do/search?q="),
        };

        private static readonly Regex HasScheme = new Regex(@"^[a-zA-Z][a-zA-Z0-9+.-]*://", RegexOptions.Compiled);
        private static readonly Regex SpecialScheme = new Regex(@"^(about|data|view-source|mailto|tel|edge):", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly Regex Local = new Regex(@"^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(/.*)?$", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly Regex Domain = new Regex(@"^[^\s/:]+\.[a-z]{2,}(:\d+)?(/.*)?$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        public static Engine EngineFor(string key)
        {
            foreach (var e in Engines)
                if (e.Key == key) return e;
            return Engines[0];
        }

        public static string SearchUrl(string query, string engine) => EngineFor(engine).Prefix + Uri.EscapeDataString(query);

        /// <summary>A URL as typed, "example.com" as https, "localhost:8080" as http, anything else as a search. Null for blank input.</summary>
        public static string ToUrl(string input, string engine)
        {
            var s = (input ?? "").Trim();
            if (s.Length == 0) return null;
            if (s.StartsWith("javascript:", StringComparison.OrdinalIgnoreCase)) return SearchUrl(s, engine);
            if (HasScheme.IsMatch(s) || SpecialScheme.IsMatch(s)) return s;
            if (s.IndexOf(' ') < 0)
            {
                if (Local.IsMatch(s)) return "http://" + s;
                if (Domain.IsMatch(s)) return "https://" + s;
            }
            return SearchUrl(s, engine);
        }

        public static string StartUrl(string engine, string panel = null) =>
            "https://" + StartHost + "/start.html?se=" + EngineFor(engine).Key + (panel == null ? "" : "#" + panel);

        public static bool IsStart(string url) => url != null && url.StartsWith("https://" + StartHost + "/", StringComparison.OrdinalIgnoreCase);

        public static string Host(string url) => Uri.TryCreate(url, UriKind.Absolute, out var u) ? u.Host : "";

        /// <summary>Short title for a page without one.</summary>
        public static string Display(string url)
        {
            if (string.IsNullOrEmpty(url) || IsStart(url) || url == "about:blank") return "";
            var h = Host(url);
            if (h.StartsWith("www.", StringComparison.OrdinalIgnoreCase)) h = h.Substring(4);
            return h.Length == 0 ? url : h;
        }
    }

    /// <summary>Tracker blocklist (shared/blocklist.txt): a host is blocked if it or a parent domain is listed.</summary>
    public sealed class Blocklist
    {
        private readonly HashSet<string> domains = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        public IEnumerable<string> Domains => domains;
        public int Count => domains.Count;

        public static Blocklist Load(TextReader reader)
        {
            var list = new Blocklist();
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length > 0 && !line.StartsWith("#")) list.domains.Add(line);
            }
            return list;
        }

        public bool IsBlocked(string host)
        {
            if (string.IsNullOrEmpty(host)) return false;
            var h = host;
            while (true)
            {
                if (domains.Contains(h)) return true;
                int dot = h.IndexOf('.');
                if (dot < 0) return false;
                h = h.Substring(dot + 1);
            }
        }
    }
}
