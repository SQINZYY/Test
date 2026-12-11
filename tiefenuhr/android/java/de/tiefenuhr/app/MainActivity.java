package de.tiefenuhr.app;

import android.Manifest;
import android.app.Activity;
import android.app.WallpaperInfo;
import android.app.WallpaperManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.text.format.DateFormat;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;

/**
 * Hält die Oberfläche (assets/www) in einer WebView. Die Freistellung läuft dort offline (MediaPipe),
 * Android speichert das fertige Design, das DepthWallpaper dann als Live-Hintergrund zeichnet.
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/www/index.html";
    private static final String SHARED_PATH = "/shared/";
    private static final String DESIGN_PATH = "/design/";
    private static final String GOOD_LOCK = "com.samsung.android.goodlock";
    private static final int PICK_FILES = 1;
    private static final int ASK_STORAGE = 2;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private boolean pageReady;
    private final List<Shared> pending = new ArrayList<>();
    private volatile List<Shared> served = new ArrayList<>();
    private int sharedCount;

    private static class Shared {
        final Uri uri;
        final String name;
        final String type;

        Shared(Uri uri, String name, String type) {
            this.uri = uri;
            this.name = name;
            this.type = type;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        web.setBackgroundColor(0xFF0E0F13);
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (HOST.equals(request.getUrl().getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (ActivityNotFoundException ignored) {
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!HOST.equals(url.getHost())) return null;
                String path = url.getPath();
                if (path == null) return notFound();
                if (path.startsWith(SHARED_PATH)) return sharedResponse(path.substring(SHARED_PATH.length()));
                if (path.startsWith(DESIGN_PATH)) return designResponse(path.substring(DESIGN_PATH.length()));
                return assetResponse(path);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                deliverShared();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(pick, "Foto wählen"), PICK_FILES);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        setContentView(web);
        handleIntent(getIntent());
        web.loadUrl(START);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // z. B. nach dem Festlegen als Hintergrund den Status auf der Startseite auffrischen
        if (pageReady) web.evaluateJavascript("window.Tiefenuhr && Tiefenuhr.refresh && Tiefenuhr.refresh()", null);
    }

    private WebResourceResponse assetResponse(String path) {
        if (path.contains("..")) return notFound();
        String file = path.startsWith("/") ? path.substring(1) : path;
        try {
            InputStream in = getAssets().open(file);
            String mime = mimeOf(file);
            WebResourceResponse r = new WebResourceResponse(mime, mime.startsWith("text/") || mime.endsWith("javascript") ? "utf-8" : null, in);
            HashMap<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            headers.put("Access-Control-Allow-Origin", "*");
            r.setResponseHeaders(headers);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse designResponse(String name) {
        if (!name.equals("bg.jpg") && !name.equals("fg.png")) return notFound();
        File f = new File(Scene.dir(this), name);
        try {
            WebResourceResponse r = new WebResourceResponse(name.endsWith(".png") ? "image/png" : "image/jpeg", null, new FileInputStream(f));
            HashMap<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            r.setResponseHeaders(headers);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse sharedResponse(String index) {
        List<Shared> list = served;
        Shared item;
        try {
            item = list.get(Integer.parseInt(index));
        } catch (Exception e) {
            return notFound();
        }
        try {
            InputStream in = getContentResolver().openInputStream(item.uri);
            if (in == null) return notFound();
            return new WebResourceResponse(item.type != null ? item.type : "application/octet-stream", null, in);
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeOf(String file) {
        if (file.endsWith(".html")) return "text/html";
        if (file.endsWith(".js") || file.endsWith(".mjs")) return "application/javascript";
        if (file.endsWith(".css")) return "text/css";
        if (file.endsWith(".wasm")) return "application/wasm";
        if (file.endsWith(".ttf")) return "font/ttf";
        if (file.endsWith(".png")) return "image/png";
        if (file.endsWith(".svg")) return "image/svg+xml";
        if (file.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        deliverShared();
    }

    /** Fotos (oder ein freigestelltes Motiv aus der Samsung-Galerie), die per „Teilen“ geschickt wurden. */
    private void handleIntent(Intent intent) {
        if (intent == null) return;
        List<Uri> uris = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uris.add(intent.getData());
        }
        if (uris.isEmpty()) return;
        List<Shared> items = new ArrayList<>();
        for (Uri u : uris) {
            String type = getContentResolver().getType(u);
            if (type == null) type = intent.getType();
            items.add(new Shared(u, displayName(u), type));
        }
        synchronized (pending) {
            pending.clear();
            pending.addAll(items);
        }
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && n.length() > 0) return n;
            }
        } catch (Exception ignored) {
        }
        String last = uri.getLastPathSegment();
        return last != null ? last : "Foto.jpg";
    }

    private void deliverShared() {
        if (pageReady && !pending.isEmpty()) {
            web.evaluateJavascript("window.Tiefenuhr && Tiefenuhr.openShared && Tiefenuhr.openShared()", null);
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.Tiefenuhr && Tiefenuhr.back ? Tiefenuhr.back() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_FILES || fileCallback == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null && data.getData() != null) result = new Uri[]{data.getData()};
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    private boolean wallpaperActive() {
        try {
            WallpaperInfo info = WallpaperManager.getInstance(this).getWallpaperInfo();
            return info != null && getPackageName().equals(info.getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private static void write(File f, byte[] data) throws IOException {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
            out.getFD().sync();
        }
    }

    /** Speichert ein Bild in Bilder/Tiefenuhr, damit es in der Galerie auftaucht. */
    private String saveToGallery(byte[] data, String name, String mime) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put("relative_path", Environment.DIRECTORY_PICTURES + "/Tiefenuhr");
            v.put("is_pending", 1);
            Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) return "error";
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) return "error";
                out.write(data);
            }
            v.clear();
            v.put("is_pending", 0);
            getContentResolver().update(uri, v, null, null);
            return "ok";
        }
        if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, ASK_STORAGE);
                }
            });
            return "permission";
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Tiefenuhr");
        if (!dir.isDirectory() && !dir.mkdirs()) return "error";
        File file = new File(dir, name);
        write(file, data);
        MediaScannerConnection.scanFile(this, new String[]{file.getPath()}, new String[]{mime}, null);
        return "ok";
    }

    private class Bridge {
        /** Bildschirmgröße in Pixeln (hochkant), 24-h-Format und Sprache. */
        @JavascriptInterface
        public String screen() {
            DisplayMetrics dm = new DisplayMetrics();
            getWindowManager().getDefaultDisplay().getRealMetrics(dm);
            try {
                return new JSONObject()
                        .put("w", Math.min(dm.widthPixels, dm.heightPixels))
                        .put("h", Math.max(dm.widthPixels, dm.heightPixels))
                        .put("is24", DateFormat.is24HourFormat(MainActivity.this))
                        .put("locale", Locale.getDefault().toLanguageTag())
                        .toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String loadDesign() {
            try {
                File sf = new File(Scene.dir(MainActivity.this), "settings.json");
                if (!sf.exists() || !new File(Scene.dir(MainActivity.this), "bg.jpg").exists()) {
                    return "{\"exists\":false}";
                }
                byte[] buf = new byte[(int) sf.length()];
                try (InputStream in = new FileInputStream(sf)) {
                    int n = 0;
                    while (n < buf.length) {
                        int r = in.read(buf, n, buf.length - n);
                        if (r < 0) break;
                        n += r;
                    }
                }
                return new JSONObject().put("exists", true).put("settings", new JSONObject(new String(buf, "UTF-8"))).toString();
            } catch (Exception e) {
                return "{\"exists\":false}";
            }
        }

        /** Hintergrund (JPEG), Motiv (PNG, leer = keins) und Einstellungen speichern. settings.json zuletzt, damit der Hintergrund komplett neu lädt. */
        @JavascriptInterface
        public String saveDesign(String bg, String fg, String settings) {
            try {
                File dir = Scene.dir(MainActivity.this);
                if (!dir.isDirectory() && !dir.mkdirs()) return "error";
                new JSONObject(settings); // gültig?
                File tbg = new File(dir, "bg.tmp"), tfg = new File(dir, "fg.tmp"), tset = new File(dir, "settings.tmp");
                write(tbg, Base64.decode(bg, Base64.DEFAULT));
                boolean hasFg = fg != null && fg.length() > 0;
                if (hasFg) write(tfg, Base64.decode(fg, Base64.DEFAULT));
                write(tset, settings.getBytes("UTF-8"));
                if (!tbg.renameTo(new File(dir, "bg.jpg"))) return "error";
                File ffg = new File(dir, "fg.png");
                if (hasFg) {
                    if (!tfg.renameTo(ffg)) return "error";
                } else if (ffg.exists() && !ffg.delete()) {
                    return "error";
                }
                File fset = new File(dir, "settings.json");
                if (!tset.renameTo(fset)) return "error";
                // Zeitstempel muss sich ändern, auch wenn zweimal in derselben Sekunde gespeichert wird
                fset.setLastModified(System.currentTimeMillis());
                return "ok";
            } catch (Exception | OutOfMemoryError e) {
                return "error";
            }
        }

        @JavascriptInterface
        public String isActive() {
            return wallpaperActive() ? "true" : "false";
        }

        /** Öffnet die Vorschau des Live-Hintergrunds mit „Als Hintergrund festlegen“. */
        @JavascriptInterface
        public String applyWallpaper() {
            Intent i = new Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER);
            i.putExtra(WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT, new ComponentName(MainActivity.this, DepthWallpaper.class));
            try {
                startActivity(i);
                return "ok";
            } catch (Exception e) {
                try {
                    startActivity(new Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER));
                    return "ok";
                } catch (Exception e2) {
                    return "error";
                }
            }
        }

        /** Good Lock (für LockStar) öffnen oder im Galaxy Store zeigen. */
        @JavascriptInterface
        public String openGoodLock() {
            try {
                Intent launch = getPackageManager().getLaunchIntentForPackage(GOOD_LOCK);
                if (launch != null) {
                    startActivity(launch);
                    return "ok";
                }
            } catch (Exception ignored) {
            }
            String[] stores = {"samsungapps://ProductDetail/" + GOOD_LOCK, "https://galaxystore.samsung.com/detail/" + GOOD_LOCK};
            for (String s : stores) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(s)));
                    return "store";
                } catch (Exception ignored) {
                }
            }
            return "error";
        }

        @JavascriptInterface
        public String saveImage(String base64, String name, String mime) {
            try {
                String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
                return saveToGallery(Base64.decode(base64, Base64.DEFAULT), safe, mime != null ? mime : "image/png");
            } catch (Exception e) {
                return "error";
            }
        }

        /** Liefert die geteilten Dateien einmalig als {items: [{url, name, type}]} oder "" */
        @JavascriptInterface
        public String shared() {
            List<Shared> list;
            synchronized (pending) {
                if (pending.isEmpty()) return "";
                list = new ArrayList<>(pending);
                pending.clear();
            }
            served = list;
            sharedCount++;
            try {
                JSONArray items = new JSONArray();
                for (int i = 0; i < list.size(); i++) {
                    JSONObject o = new JSONObject();
                    o.put("url", "https://" + HOST + SHARED_PATH + i + "?n=" + sharedCount);
                    o.put("name", list.get(i).name);
                    o.put("type", list.get(i).type != null ? list.get(i).type : "");
                    items.put(o);
                }
                return new JSONObject().put("items", items).toString();
            } catch (Exception e) {
                return "";
            }
        }
    }
}
