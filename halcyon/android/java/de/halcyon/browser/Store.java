package de.halcyon.browser;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Settings, bookmarks, history and the open tabs, kept in SharedPreferences. Nothing leaves the phone. */
final class Store {
    static final int MAX_HISTORY = 500;
    static final int[] BREAK_CHOICES = {0, 20, 30, 45, 60, 90};

    static final class Entry {
        final String title;
        final String url;
        final long time;

        Entry(String title, String url, long time) {
            this.title = title;
            this.url = url;
            this.time = time;
        }
    }

    private final SharedPreferences prefs;
    private final List<Entry> bookmarks;
    private final List<Entry> history;

    Store(Context context) {
        prefs = context.getSharedPreferences("halcyon", Context.MODE_PRIVATE);
        bookmarks = read("bookmarks");
        history = read("history");
    }

    // ---- settings ----

    String engine() {
        return Web.engineKey(prefs.getString("engine", "duckduckgo"));
    }

    void setEngine(String key) {
        prefs.edit().putString("engine", Web.engineKey(key)).apply();
    }

    /** Minutes of browsing before the break reminder; 0 = off. */
    int breakMinutes() {
        return prefs.getInt("breakMinutes", 45);
    }

    void setBreakMinutes(int minutes) {
        prefs.edit().putInt("breakMinutes", minutes).apply();
    }

    boolean blockTrackers() {
        return prefs.getBoolean("blockTrackers", true);
    }

    void setBlockTrackers(boolean on) {
        prefs.edit().putBoolean("blockTrackers", on).apply();
    }

    boolean restoreTabs() {
        return prefs.getBoolean("restoreTabs", true);
    }

    void setRestoreTabs(boolean on) {
        prefs.edit().putBoolean("restoreTabs", on).apply();
    }

    // ---- bookmarks ----

    List<Entry> bookmarks() {
        return bookmarks;
    }

    boolean isBookmarked(String url) {
        for (Entry e : bookmarks) if (e.url.equals(url)) return true;
        return false;
    }

    void addBookmark(String title, String url) {
        if (isBookmarked(url)) return;
        bookmarks.add(0, new Entry(title, url, System.currentTimeMillis()));
        write("bookmarks", bookmarks);
    }

    void removeBookmark(String url) {
        for (int i = bookmarks.size() - 1; i >= 0; i--) if (bookmarks.get(i).url.equals(url)) bookmarks.remove(i);
        write("bookmarks", bookmarks);
    }

    // ---- history ----

    List<Entry> history() {
        return history;
    }

    void visit(String title, String url) {
        if (url == null || Web.isStart(url) || url.startsWith("about:") || url.startsWith("data:")) return;
        // Same page again (reload, title update): refresh the newest entry instead of adding a new one
        if (!history.isEmpty() && history.get(0).url.equals(url)) history.remove(0);
        history.add(0, new Entry(title == null || title.isEmpty() ? Web.display(url) : title, url, System.currentTimeMillis()));
        while (history.size() > MAX_HISTORY) history.remove(history.size() - 1);
        write("history", history);
    }

    void removeHistory(Entry entry) {
        history.remove(entry);
        write("history", history);
    }

    void clearHistory() {
        history.clear();
        write("history", history);
    }

    // ---- open tabs ----

    void saveSession(List<String> urls, int active) {
        JSONArray arr = new JSONArray();
        for (String u : urls) arr.put(u);
        prefs.edit().putString("session", arr.toString()).putInt("sessionActive", active).apply();
    }

    List<String> session() {
        List<String> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString("session", "[]"));
            for (int i = 0; i < arr.length(); i++) out.add(arr.getString(i));
        } catch (JSONException ignored) {
            // corrupt session: start fresh
        }
        return out;
    }

    int sessionActive() {
        return prefs.getInt("sessionActive", 0);
    }

    // ---- json ----

    private List<Entry> read(String key) {
        List<Entry> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs.getString(key, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                out.add(new Entry(o.optString("t"), o.getString("u"), o.optLong("at")));
            }
        } catch (JSONException ignored) {
            // corrupt list: start fresh
        }
        return out;
    }

    private void write(String key, List<Entry> list) {
        JSONArray arr = new JSONArray();
        try {
            for (Entry e : list) arr.put(new JSONObject().put("t", e.title).put("u", e.url).put("at", e.time));
        } catch (JSONException ignored) {
            // only thrown for NaN numbers
        }
        prefs.edit().putString(key, arr.toString()).apply();
    }
}
