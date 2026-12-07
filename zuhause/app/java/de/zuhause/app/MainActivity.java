package de.zuhause.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Zeigt die Oberfläche aus assets/www in einer WebView und stellt ihr bereit:
 * Speicher (SharedPreferences), HTTP zu den Geräten im Heimnetz, Netzwerksuche,
 * Vibration, Teilen, Zwischenablage und das Hell/Dunkel-Design von Android.
 */
public class MainActivity extends Activity {

    private static final String START = "file:///android_asset/www/index.html";
    private static final String LOCAL_NET = "android.permission.ACCESS_LOCAL_NETWORK";
    private static final int REQ_LOCAL_NET = 7;
    private static final int BG_LIGHT = 0xFFF3F4F6;
    private static final int BG_DARK = 0xFF0E1014;
    private static final int NAV_LIGHT = 0xFFFFFFFF;
    private static final int NAV_DARK = 0xFF191C22;

    private WebView web;
    private SharedPreferences prefs;
    private final ExecutorService io = Executors.newCachedThreadPool();
    private String permissionCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("zuhause", Context.MODE_PRIVATE);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("file".equals(url.getScheme())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException ignored) {
                    // kein Browser installiert
                }
                return true;
            }
        });
        applyBars(systemDark());
        setContentView(web);
        web.loadUrl(START);
    }

    private boolean systemDark() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    /** Status- und Navigationsleiste an das Design der Oberfläche anpassen */
    private void applyBars(boolean dark) {
        Window w = getWindow();
        w.setStatusBarColor(dark ? BG_DARK : BG_LIGHT);
        w.setNavigationBarColor(dark ? NAV_DARK : NAV_LIGHT);
        View decor = w.getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (dark) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        else flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (Build.VERSION.SDK_INT >= 26) {
            if (dark) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            else flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        decor.setSystemUiVisibility(flags);
        decor.setBackgroundColor(dark ? BG_DARK : BG_LIGHT);
        if (web != null) web.setBackgroundColor(dark ? BG_DARK : BG_LIGHT);
    }

    /** Ergebnis an JavaScript zurückgeben: Z.native(id, json) */
    private void deliver(final String id, final String json) {
        if (web == null) return;
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript("window.Z&&Z.native(" + JSONObject.quote(id) + "," + JSONObject.quote(json) + ")", null);
            }
        });
    }

    /** Gibt es die Berechtigung für das lokale Netzwerk auf diesem Android überhaupt (ab Android 17)? */
    private boolean localNetPermissionExists() {
        if (Build.VERSION.SDK_INT < 33) return false;
        try {
            getPackageManager().getPermissionInfo(LOCAL_NET, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_LOCAL_NET || permissionCallback == null) return;
        boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        deliver(permissionCallback, "{\"granted\":" + ok + "}");
        permissionCallback = null;
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (web != null) web.evaluateJavascript("window.Z && Z.systemTheme()", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.Z && Z.resume()", null);
        }
    }

    @Override
    protected void onPause() {
        // Abfragen anhalten, solange die App nicht sichtbar ist
        if (web != null) {
            web.evaluateJavascript("window.Z && Z.pause()", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.Z ? Z.back() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) finish();
            }
        });
    }

    /** Wird von JavaScript als "Android" aufgerufen */
    private class Bridge {
        @JavascriptInterface
        public String load(String key) {
            return prefs.getString(key, null);
        }

        @JavascriptInterface
        public void save(String key, String value) {
            prefs.edit().putString(key, value).apply();
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (PackageManager.NameNotFoundException e) {
                return "1.0";
            }
        }

        /** HTTP-Anfrage an ein Gerät; Antwort kommt über Z.native(id, …) */
        @JavascriptInterface
        public void http(final String id, final String json) {
            io.execute(new Runnable() {
                @Override
                public void run() {
                    String out;
                    try {
                        out = Net.http(new JSONObject(json)).toString();
                    } catch (JSONException e) {
                        out = "{\"error\":\"bad-url\"}";
                    }
                    deliver(id, out);
                }
            });
        }

        /** Sucht im WLAN nach Geräten (Port 80) und Home Assistant (Port 8123) */
        @JavascriptInterface
        public void scan(final String id) {
            io.execute(new Runnable() {
                @Override
                public void run() {
                    deliver(id, Net.scan(null, new int[]{80, 8123}, 600).toString());
                }
            });
        }

        @JavascriptInterface
        public void askLocalNetwork(final String id) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (!localNetPermissionExists() || checkSelfPermission(LOCAL_NET) == PackageManager.PERMISSION_GRANTED) {
                        deliver(id, "{\"granted\":true}");
                        return;
                    }
                    permissionCallback = id;
                    requestPermissions(new String[]{LOCAL_NET}, REQ_LOCAL_NET);
                }
            });
        }

        @JavascriptInterface
        public void haptic() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    web.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                }
            });
        }

        @JavascriptInterface
        public boolean isDark() {
            return systemDark();
        }

        @JavascriptInterface
        public void setDark(final boolean dark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyBars(dark);
                }
            });
        }

        @JavascriptInterface
        public void share(final String text, final String title) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("text/plain");
                    send.putExtra(Intent.EXTRA_TEXT, text);
                    send.putExtra(Intent.EXTRA_SUBJECT, title);
                    try {
                        startActivity(Intent.createChooser(send, title));
                    } catch (ActivityNotFoundException ignored) {
                        // keine App zum Teilen vorhanden
                    }
                }
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Zuhause", text));
        }

        @JavascriptInterface
        public String getClipboard() {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip()) return null;
            ClipData clip = cm.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return null;
            CharSequence t = clip.getItemAt(0).coerceToText(MainActivity.this);
            return t == null ? null : t.toString();
        }
    }
}
