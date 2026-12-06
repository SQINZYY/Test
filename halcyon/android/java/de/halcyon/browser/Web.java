package de.halcyon.browser;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.Reader;
import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URLEncoder;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Address-bar logic, search engines and the tracker blocklist.
 * Plain Java (no Android classes) so it can be unit-tested on the desktop: see android/test/WebTest.java.
 */
public final class Web {

    /** The start page is served by the app itself under this host (see MainActivity.serveAsset). */
    public static final String START_HOST = "halcyon.local";
    public static final String START_URL = "https://" + START_HOST + "/start.html";

    /** key, display name, query prefix */
    public static final String[][] ENGINES = {
        {"duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q="},
        {"google", "Google", "https://www.google.com/search?q="},
        {"bing", "Bing", "https://www.bing.com/search?q="},
        {"brave", "Brave Search", "https://search.brave.com/search?q="},
        {"ecosia", "Ecosia", "https://www.ecosia.org/search?q="},
        {"startpage", "Startpage", "https://www.startpage.com/do/search?q="},
    };

    private static final Pattern HAS_SCHEME = Pattern.compile("^[a-zA-Z][a-zA-Z0-9+.-]*://.*");
    private static final Pattern SPECIAL_SCHEME = Pattern.compile("^(?i)(about|data|view-source|mailto|tel|intent):.*");
    private static final Pattern LOCAL = Pattern.compile("^(?i)(localhost|\\d{1,3}(\\.\\d{1,3}){3})(:\\d+)?(/.*)?$");
    private static final Pattern DOMAIN = Pattern.compile("^(?i)[^\\s/:]+\\.[a-z]{2,}(:\\d+)?(/.*)?$");

    private final Set<String> blocked = new HashSet<>();

    private Web() {
    }

    public static Web empty() {
        return new Web();
    }

    public static Web withBlocklist(Reader reader) throws IOException {
        Web web = new Web();
        BufferedReader in = new BufferedReader(reader);
        String line;
        while ((line = in.readLine()) != null) {
            line = line.trim().toLowerCase(Locale.ROOT);
            if (!line.isEmpty() && !line.startsWith("#")) web.blocked.add(line);
        }
        return web;
    }

    public int blocklistSize() {
        return blocked.size();
    }

    /** True if the host or one of its parent domains is on the blocklist. */
    public boolean isBlocked(String host) {
        if (host == null || host.isEmpty()) return false;
        String h = host.toLowerCase(Locale.ROOT);
        while (true) {
            if (blocked.contains(h)) return true;
            int dot = h.indexOf('.');
            if (dot < 0) return false;
            h = h.substring(dot + 1);
        }
    }

    public static String engineKey(String key) {
        for (String[] e : ENGINES) if (e[0].equals(key)) return key;
        return ENGINES[0][0];
    }

    public static String engineName(String key) {
        for (String[] e : ENGINES) if (e[0].equals(key)) return e[1];
        return ENGINES[0][1];
    }

    public static String searchUrl(String query, String engine) {
        String prefix = ENGINES[0][2];
        for (String[] e : ENGINES) if (e[0].equals(engine)) prefix = e[2];
        try {
            return prefix + URLEncoder.encode(query, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * What the address bar should load for the typed text: a URL as is, "example.com" as https,
     * "localhost:8080" as http, anything else as a search. Returns null for blank input.
     */
    public static String toUrl(String input, String engine) {
        if (input == null) return null;
        String s = input.trim();
        if (s.isEmpty()) return null;
        if (s.toLowerCase(Locale.ROOT).startsWith("javascript:")) return searchUrl(s, engine);
        if (HAS_SCHEME.matcher(s).matches() || SPECIAL_SCHEME.matcher(s).matches()) return s;
        if (!s.contains(" ")) {
            if (LOCAL.matcher(s).matches()) return "http://" + s;
            if (DOMAIN.matcher(s).matches()) return "https://" + s;
        }
        return searchUrl(s, engine);
    }

    public static String startUrl(String engine, String panel) {
        return START_URL + "?se=" + engineKey(engine) + (panel == null ? "" : "#" + panel);
    }

    public static boolean isStart(String url) {
        return url != null && url.startsWith("https://" + START_HOST + "/");
    }

    public static String host(String url) {
        try {
            String h = new URI(url).getHost();
            return h == null ? "" : h;
        } catch (Exception e) {
            return "";
        }
    }

    /** Short form for the address bar while it is not being edited: the start page shows nothing, sites their host. */
    public static String display(String url) {
        if (url == null || isStart(url) || "about:blank".equals(url)) return "";
        String h = host(url);
        if (h.startsWith("www.")) h = h.substring(4);
        return h.isEmpty() ? url : h;
    }
}
