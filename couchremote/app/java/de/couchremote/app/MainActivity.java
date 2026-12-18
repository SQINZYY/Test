package de.couchremote.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Hält die Oberfläche (assets/www) in einer WebView. Netzwerk, Suche im WLAN, Lautstärketasten,
 * Benachrichtigung und Links laufen über die Java-Brücke "Android".
 */
public class MainActivity extends Activity {

    static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/www/index.html";
    private static final int BG = 0xFF0B0E17;

    private WebView web;
    private PcClient client;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private boolean volumeKeys = true;
    private boolean pageReady;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        client = new PcClient(this);
        volumeKeys = client.getBool("volumeKeys", true);
        if (client.getBool("keepScreenOn", false)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (HOST.equals(request.getUrl().getHost())) return false;
                openExternal(request.getUrl().toString());
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!HOST.equals(url.getHost())) return null;
                String path = url.getPath();
                if (path != null && path.startsWith("/pc/thumb")) return thumbResponse(url.getQueryParameter("id"));
                return assetResponse(path);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
            }
        });
        setContentView(web);
        web.loadUrl(START);

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && client.getBool("notification", true) && !client.getBool("askedNotify", false)) {
            client.setBool("askedNotify", true);
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        syncService();
    }

    @Override
    protected void onResume() {
        super.onResume();
        js("window.onAppResume && window.onAppResume()");
    }

    @Override
    protected void onPause() {
        super.onPause();
        js("window.onAppPause && window.onAppPause()");
    }

    @Override
    protected void onDestroy() {
        pool.shutdownNow();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    /** Startet oder beendet die Steuerung in Benachrichtigung/Sperrbildschirm. */
    private void syncService() {
        Intent i = new Intent(this, RemoteService.class);
        if (client.hasServer() && client.getBool("notification", true)) {
            i.setAction(RemoteService.ACTION_START);
            try {
                if (Build.VERSION.SDK_INT >= 26) startForegroundService(i);
                else startService(i);
            } catch (Exception ignored) {
                // z. B. Hintergrund-Start nicht erlaubt – beim nächsten Öffnen erneut
            }
        } else if (RemoteService.running) {
            i.setAction(RemoteService.ACTION_STOP);
            try {
                startService(i);
            } catch (Exception ignored) {
            }
        }
    }

    private WebResourceResponse assetResponse(String path) {
        if (path == null || path.contains("..")) return null;
        String file = path.startsWith("/") ? path.substring(1) : path;
        try {
            InputStream in = getAssets().open(file);
            String mime = mimeOf(file);
            WebResourceResponse r = new WebResourceResponse(mime, mime.startsWith("text/") || mime.endsWith("javascript") ? "utf-8" : null, in);
            HashMap<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            r.setResponseHeaders(headers);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse thumbResponse(String id) {
        if (id == null || !client.hasServer()) return notFound();
        PcClient.Response r = client.request("GET", "/api/thumb?id=" + Uri.encode(id), null, 5000);
        if (!r.ok() || r.bytes == null) return notFound();
        String mime = r.contentType != null ? r.contentType : "image/jpeg";
        WebResourceResponse resp = new WebResourceResponse(mime, null, new ByteArrayInputStream(r.bytes));
        HashMap<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "max-age=86400");
        resp.setResponseHeaders(headers);
        return resp;
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeOf(String file) {
        if (file.endsWith(".html")) return "text/html";
        if (file.endsWith(".js")) return "application/javascript";
        if (file.endsWith(".css")) return "text/css";
        if (file.endsWith(".png")) return "image/png";
        if (file.endsWith(".svg")) return "image/svg+xml";
        if (file.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    private void js(final String code) {
        handler.post(new Runnable() {
            @Override
            public void run() {
                if (web != null) web.evaluateJavascript(code, null);
            }
        });
    }

    private void callback(int id, int status, String body) {
        js("window.__cb && window.__cb(" + id + "," + status + "," + JSONObject.quote(body == null ? "" : body) + ")");
    }

    void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            // spotify:… ohne Spotify-App → Webversion
            if (url.startsWith("spotify:")) {
                openExternal("https://open.spotify.com/search/" + Uri.encode(url.replaceFirst("^spotify:search:", "")));
            } else {
                Toast.makeText(this, "Keine App für diesen Link gefunden", Toast.LENGTH_SHORT).show();
            }
        }
    }

    // ------------------------------------------------------------ Tasten

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (volumeKeys && client.hasServer() && (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                final double delta = code == KeyEvent.KEYCODE_VOLUME_UP ? 0.04 : -0.04;
                js("window.onVolumeKey && window.onVolumeKey(" + (delta > 0 ? 1 : -1) + ")");
                pool.execute(new Runnable() {
                    @Override
                    public void run() {
                        client.request("POST", "/api/control", "{\"action\":\"volumeBy\",\"delta\":" + delta + "}", 4000);
                    }
                });
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (web == null || !pageReady) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("window.onBack ? window.onBack() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (!"true".equals(value)) moveTaskToBack(true);
            }
        });
    }

    // ------------------------------------------------------------ Brücke für die Oberfläche

    final class Bridge {

        /** HTTP-Anfrage an den gespeicherten PC; Antwort über window.__cb(id, status, text). */
        @JavascriptInterface
        public void request(final int id, final String method, final String path, final String body, final int timeoutMs) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    PcClient.Response r = client.request(method, path, body == null || body.isEmpty() ? null : body,
                            timeoutMs > 0 ? timeoutMs : 6000);
                    callback(id, r.status, r.body);
                }
            });
        }

        /** Verbindung mit Adresse/PIN prüfen, ohne sie zu speichern. */
        @JavascriptInterface
        public void testConnection(final int id, final String host, final int port, final String pin) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    String h = host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : host;
                    PcClient.Response r = PcClient.requestUrl("GET", "http://" + h + ":" + port + "/api/state", null, pin, 4000);
                    callback(id, r.status, r.body);
                }
            });
        }

        /** /api/hello eines PCs (für die manuelle IP-Eingabe). */
        @JavascriptInterface
        public void hello(final int id, final String host, final int port) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    JSONObject o = PcClient.hello(host.trim(), port);
                    callback(id, o == null ? 0 : 200, o == null ? "" : o.toString());
                }
            });
        }

        @JavascriptInterface
        public void discover(final int id, final boolean allowScan) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    callback(id, 200, client.discover(allowScan).toString());
                }
            });
        }

        @JavascriptInterface
        public String getServer() {
            return client.serverJson().toString();
        }

        @JavascriptInterface
        public void setServer(String host, int port, String pin, String name, String serverId) {
            client.setServer(host, port, pin, name, serverId);
            handler.post(new Runnable() {
                @Override
                public void run() {
                    syncService();
                }
            });
        }

        @JavascriptInterface
        public void clearServer() {
            client.clearServer();
            handler.post(new Runnable() {
                @Override
                public void run() {
                    syncService();
                }
            });
        }

        @JavascriptInterface
        public String thumbUrl(String thumbId) {
            return "https://" + HOST + "/pc/thumb?id=" + Uri.encode(thumbId);
        }

        @JavascriptInterface
        public String getSettings() {
            JSONObject o = new JSONObject();
            try {
                o.put("volumeKeys", client.getBool("volumeKeys", true));
                o.put("notification", client.getBool("notification", true));
                o.put("keepScreenOn", client.getBool("keepScreenOn", false));
                o.put("version", BuildInfo.version(MainActivity.this));
            } catch (Exception ignored) {
            }
            return o.toString();
        }

        @JavascriptInterface
        public void setSetting(final String key, final boolean value) {
            client.setBool(key, value);
            handler.post(new Runnable() {
                @Override
                public void run() {
                    switch (key) {
                        case "volumeKeys":
                            volumeKeys = value;
                            break;
                        case "keepScreenOn":
                            if (value) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            break;
                        case "notification":
                            if (value && Build.VERSION.SDK_INT >= 33
                                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
                            }
                            syncService();
                            break;
                        default:
                            break;
                    }
                }
            });
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            handler.post(new Runnable() {
                @Override
                public void run() {
                    openExternal(url);
                }
            });
        }

        /** Shazam auf dem Handy starten (hört über das Mikrofon mit), sonst Google-Songsuche. */
        @JavascriptInterface
        public void openShazam() {
            handler.post(new Runnable() {
                @Override
                public void run() {
                    String[][] tries = {
                            {"com.shazam.android.intent.actions.START_TAGGING", null},
                            {null, "com.shazam.android"},
                            {null, "com.shazam.encore.android"},
                            {"com.google.android.googlequicksearchbox.MUSIC_SEARCH", null},
                    };
                    for (String[] t : tries) {
                        try {
                            Intent i = t[0] != null ? new Intent(t[0]) : getPackageManager().getLaunchIntentForPackage(t[1]);
                            if (i == null) continue;
                            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(i);
                            return;
                        } catch (Exception ignored) {
                        }
                    }
                    openExternal("https://play.google.com/store/apps/details?id=com.shazam.android");
                }
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("CouchRemote", text));
        }

        @JavascriptInterface
        public void share(final String text) {
            handler.post(new Runnable() {
                @Override
                public void run() {
                    Intent i = new Intent(Intent.ACTION_SEND);
                    i.setType("text/plain");
                    i.putExtra(Intent.EXTRA_TEXT, text);
                    try {
                        startActivity(Intent.createChooser(i, "Teilen"));
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public void toast(final String text) {
            handler.post(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, text, Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(Math.max(1, ms), VibrationEffect.DEFAULT_AMPLITUDE));
                else v.vibrate(ms);
            } catch (Exception ignored) {
            }
        }
    }
}
