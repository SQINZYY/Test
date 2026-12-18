package de.couchremote.app;

import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowWebView;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;

import javax.imageio.ImageIO;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

/** Startet die Android-Teile in Robolectric gegen einen kleinen Schein-PC (HTTP + UDP-Suche). */
@RunWith(org.robolectric.RobolectricTestRunner.class)
@Config(sdk = 34)
public class AppTest {

    private static final String PIN = "1234";
    private HttpServer pc;
    private int port;
    private byte[] png;
    private volatile String status = "playing";
    private final ConcurrentLinkedQueue<String> received = new ConcurrentLinkedQueue<>();

    @Before
    public void startPc() throws Exception {
        BufferedImage img = new BufferedImage(64, 36, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        ImageIO.write(img, "png", bo);
        png = bo.toByteArray();

        pc = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        pc.createContext("/", this::handle);
        pc.start();
        port = pc.getAddress().getPort();
        RemoteService.running = false;
    }

    @After
    public void stopPc() {
        try {
            pc.stop(0);
        } catch (Exception ignored) {
            // schon gestoppt
        }
    }

    private String state() throws Exception {
        JSONObject m = new JSONObject()
                .put("id", "chrome").put("app", "Google Chrome").put("title", "Nachtschicht S02E05").put("artist", "Krimiserie")
                .put("type", "video").put("status", status).put("position", 42.0).put("duration", 2640.0).put("rate", 1.0)
                .put("canSeek", true).put("canNext", true).put("canPrev", false).put("thumb", "t1");
        return new JSONObject().put("ok", true).put("name", "Test-PC").put("media", m)
                .put("volume", new JSONObject().put("level", 0.3).put("muted", false)).toString();
    }

    private void handle(HttpExchange ex) throws java.io.IOException {
        String path = ex.getRequestURI().getPath();
        String body = new String(readAll(ex.getRequestBody()), StandardCharsets.UTF_8);
        String pin = ex.getRequestHeaders().getFirst("X-Pin");
        received.add(ex.getRequestMethod() + " " + path + " " + body);
        byte[] out;
        String type = "application/json";
        int code = 200;
        try {
            if (path.equals("/api/hello")) {
                out = "{\"app\":\"CouchRemote\",\"name\":\"Test-PC\",\"version\":\"1.0.0\",\"id\":\"pc1\",\"pinRequired\":true}".getBytes(StandardCharsets.UTF_8);
            } else if (!PIN.equals(pin)) {
                code = 401;
                out = "{\"ok\":false,\"error\":\"pin\"}".getBytes(StandardCharsets.UTF_8);
            } else if (path.equals("/api/thumb")) {
                out = png;
                type = "image/png";
            } else if (path.equals("/api/control")) {
                if (body.contains("toggle") || body.contains("pause")) status = "paused";
                out = ("{\"ok\":true,\"state\":" + state() + "}").getBytes(StandardCharsets.UTF_8);
            } else {
                out = state().getBytes(StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            code = 500;
            out = new byte[0];
        }
        ex.getResponseHeaders().add("Content-Type", type);
        ex.sendResponseHeaders(code, out.length);
        try (OutputStream o = ex.getResponseBody()) {
            o.write(out);
        }
    }

    // ------------------------------------------------------------ Hilfen

    private static byte[] readAll(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    private static WebView findWebView(View v) {
        if (v instanceof WebView) return (WebView) v;
        if (v instanceof ViewGroup) {
            for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) {
                WebView w = findWebView(((ViewGroup) v).getChildAt(i));
                if (w != null) return w;
            }
        }
        return null;
    }

    private static Object call(Object target, String name, Object... args) throws Exception {
        for (Method m : target.getClass().getMethods()) {
            if (m.getName().equals(name) && m.getParameterTypes().length == args.length) return m.invoke(target, args);
        }
        throw new NoSuchMethodException(name);
    }

    private static WebResourceRequest request(final String url) {
        return new WebResourceRequest() {
            public Uri getUrl() { return Uri.parse(url); }
            public boolean isForMainFrame() { return false; }
            public boolean isRedirect() { return false; }
            public boolean hasGesture() { return false; }
            public String getMethod() { return "GET"; }
            public Map<String, String> getRequestHeaders() { return new HashMap<>(); }
        };
    }

    private static String waitForJs(ShadowWebView sw, String marker) throws Exception {
        for (int i = 0; i < 200; i++) {
            shadowOf(Looper.getMainLooper()).idle();
            String js = sw.getLastEvaluatedJavascript();
            if (js != null && js.contains(marker)) return js;
            Thread.sleep(25);
        }
        return String.valueOf(sw.getLastEvaluatedJavascript());
    }

    private boolean waitForRequest(String part) throws Exception {
        for (int i = 0; i < 200; i++) {
            shadowOf(Looper.getMainLooper()).idle();
            for (String r : received) if (r.contains(part)) return true;
            Thread.sleep(25);
        }
        return false;
    }

    private static Object field(Object o, String name) throws Exception {
        java.lang.reflect.Field f = o.getClass().getDeclaredField(name);
        f.setAccessible(true);
        return f.get(o);
    }

    private static final class Ui {
        ActivityController<MainActivity> controller;
        MainActivity activity;
        WebView web;
        ShadowWebView shadow;
        Object bridge;
    }

    private static Ui start() {
        Ui u = new Ui();
        u.controller = Robolectric.buildActivity(MainActivity.class).setup();
        u.activity = u.controller.get();
        u.web = findWebView(u.activity.getWindow().getDecorView());
        u.shadow = shadowOf(u.web);
        u.bridge = u.shadow.getJavascriptInterface("Android");
        return u;
    }

    // ------------------------------------------------------------ Tests

    @Test
    public void uiIsServedFromAssets() throws Exception {
        Ui u = start();
        assertEquals("https://appassets.androidplatform.net/www/index.html", u.shadow.getLastLoadedUrl());
        WebResourceResponse r = u.shadow.getWebViewClient().shouldInterceptRequest(u.web, request("https://appassets.androidplatform.net/www/index.html"));
        assertEquals("text/html", r.getMimeType());
        assertTrue(new String(readAll(r.getData()), StandardCharsets.UTF_8).contains("app.js"));
        r = u.shadow.getWebViewClient().shouldInterceptRequest(u.web, request("https://appassets.androidplatform.net/www/app.js"));
        assertTrue(new String(readAll(r.getData()), StandardCharsets.UTF_8).contains("window.__cb"));
        r = u.shadow.getWebViewClient().shouldInterceptRequest(u.web, request("https://appassets.androidplatform.net/www/icon.png"));
        assertEquals("image/png", r.getMimeType());
        assertEquals(null, u.shadow.getWebViewClient().shouldInterceptRequest(u.web, request("https://example.com/x.js")));
        WebResourceResponse up = u.shadow.getWebViewClient().shouldInterceptRequest(u.web, request("https://appassets.androidplatform.net/www/../../secret"));
        assertTrue(up == null || up.getStatusCode() == 404);

        // Ohne gespeicherten PC: kein Dienst
        assertEquals("{}", new JSONObject((String) call(u.bridge, "getServer")).toString());
        assertEquals(null, shadowOf(RuntimeEnvironment.getApplication()).getNextStartedService());
        JSONObject settings = new JSONObject((String) call(u.bridge, "getSettings"));
        assertTrue(settings.getBoolean("volumeKeys"));
        assertTrue(settings.getString("version").matches("\\d+\\.\\d+\\.\\d+"));
        assertFalse("Sperrbildschirm-Steuerung ist standardmäßig aus", settings.getBoolean("notification"));
        u.controller.pause().stop().destroy();
    }

    @Test
    public void bridgeTalksToPc() throws Exception {
        Ui u = start();
        // Verbindung prüfen: falsche PIN → 401, richtige → 200
        call(u.bridge, "testConnection", 1, "127.0.0.1", port, "0000");
        assertTrue(waitForJs(u.shadow, "__cb(1,").contains("__cb(1,401"));
        call(u.bridge, "testConnection", 2, "127.0.0.1", port, PIN);
        String js = waitForJs(u.shadow, "__cb(2,");
        assertTrue(js, js.contains("__cb(2,200") && js.contains("Nachtschicht"));
        call(u.bridge, "hello", 3, "127.0.0.1", port);
        js = waitForJs(u.shadow, "__cb(3,");
        assertTrue(js, js.contains("__cb(3,200") && js.contains("Test-PC") && js.contains("127.0.0.1"));

        // Speichern → ohne eingeschaltete Sperrbildschirm-Steuerung kein Dienst
        call(u.bridge, "setServer", "127.0.0.1", port, PIN, "Test-PC", "pc1");
        shadowOf(Looper.getMainLooper()).idle();
        JSONObject server = new JSONObject((String) call(u.bridge, "getServer"));
        assertEquals("127.0.0.1", server.getString("host"));
        assertEquals(PIN, server.getString("pin"));
        assertEquals("Standard: keine Benachrichtigung", null, shadowOf(RuntimeEnvironment.getApplication()).getNextStartedService());
        assertFalse(new JSONObject((String) call(u.bridge, "getSettings")).getBoolean("notification"));
        // Unter „Mehr“ eingeschaltet → Dienst startet
        call(u.bridge, "setSetting", "notification", true);
        shadowOf(Looper.getMainLooper()).idle();
        Intent started = shadowOf(RuntimeEnvironment.getApplication()).getNextStartedService();
        assertNotNull("Dienst gestartet", started);
        assertEquals(RemoteService.ACTION_START, started.getAction());

        // Anfragen laufen mit PIN zum gespeicherten PC
        call(u.bridge, "request", 4, "POST", "/api/control", "{\"action\":\"toggle\"}", 3000);
        js = waitForJs(u.shadow, "__cb(4,");
        assertTrue(js, js.contains("__cb(4,200") && js.contains("paused"));
        assertTrue(waitForRequest("POST /api/control {\"action\":\"toggle\"}"));

        // Vorschaubild über die feste App-Adresse
        String url = (String) call(u.bridge, "thumbUrl", "t1");
        WebResourceResponse r = u.shadow.getWebViewClient().shouldInterceptRequest(u.web, request(url));
        assertEquals("image/png", r.getMimeType());
        assertEquals(png.length, readAll(r.getData()).length);

        // Einstellungen
        call(u.bridge, "setSetting", "volumeKeys", false);
        shadowOf(Looper.getMainLooper()).idle();
        assertFalse(new JSONObject((String) call(u.bridge, "getSettings")).getBoolean("volumeKeys"));

        // Trennen
        RemoteService.running = true;
        call(u.bridge, "clearServer");
        shadowOf(Looper.getMainLooper()).idle();
        Intent stop = shadowOf(RuntimeEnvironment.getApplication()).getNextStartedService();
        assertEquals(RemoteService.ACTION_STOP, stop.getAction());
        assertEquals("{}", call(u.bridge, "getServer"));
        u.controller.pause().stop().destroy();
    }

    @Test
    public void volumeKeysControlPc() throws Exception {
        new PcClient(RuntimeEnvironment.getApplication()).setServer("127.0.0.1", port, PIN, "Test-PC", "pc1");
        Ui u = start();
        assertTrue(u.activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_UP)));
        assertTrue(u.activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_VOLUME_UP)));
        assertTrue(waitForRequest("\"action\":\"volumeBy\",\"delta\":0.04"));
        assertTrue(waitForJs(u.shadow, "onVolumeKey(1)").contains("onVolumeKey(1)"));
        u.activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_DOWN));
        assertTrue(waitForRequest("\"delta\":-0.04"));
        u.controller.pause().stop().destroy();
    }

    @Test
    public void discoveryFindsPcByBroadcast() throws Exception {
        final DatagramSocket responder = new DatagramSocket(null);
        responder.setReuseAddress(true);
        responder.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PcClient.DISCOVERY_PORT));
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                byte[] buf = new byte[256];
                try {
                    while (!responder.isClosed()) {
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        responder.receive(p);
                        if (!new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).equals(PcClient.PROBE)) continue;
                        byte[] reply = ("{\"app\":\"CouchRemote\",\"name\":\"Test-PC\",\"port\":" + port + ",\"version\":\"1.0.0\",\"id\":\"pc1\"}")
                                .getBytes(StandardCharsets.UTF_8);
                        responder.send(new DatagramPacket(reply, reply.length, p.getSocketAddress()));
                    }
                } catch (Exception ignored) {
                }
            }
        });
        t.start();
        try {
            JSONArray found = new PcClient(RuntimeEnvironment.getApplication()).discover(false);
            assertEquals(found.toString(), 1, found.length());
            assertEquals("Test-PC", found.getJSONObject(0).getString("name"));
            assertEquals("127.0.0.1", found.getJSONObject(0).getString("host"));
            assertEquals(port, found.getJSONObject(0).getInt("port"));
        } finally {
            responder.close();
        }
    }

    @Test
    public void remoteServiceShowsMediaNotification() throws Exception {
        Context ctx = RuntimeEnvironment.getApplication();
        new PcClient(ctx).setServer("127.0.0.1", port, PIN, "Test-PC", "pc1");
        new PcClient(ctx).setBool("notification", true);
        Intent start = new Intent(ctx, RemoteService.class).setAction(RemoteService.ACTION_START);
        ServiceController<RemoteService> sc = Robolectric.buildService(RemoteService.class, start).create().startCommand(0, 1);
        RemoteService service = sc.get();
        assertTrue(RemoteService.running);
        Notification first = shadowOf(service).getLastForegroundNotification();
        assertNotNull("Vordergrund-Benachrichtigung", first);
        assertEquals(5, first.actions.length);

        // Zustand vom PC landet in Benachrichtigung und MediaSession
        android.app.NotificationManager nm = (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        Notification n = null;
        for (int i = 0; i < 200; i++) {
            shadowOf(Looper.getMainLooper()).idle();
            n = shadowOf(nm).getNotification(7);
            if (n != null && "Nachtschicht S02E05".equals(String.valueOf(n.extras.getCharSequence(Notification.EXTRA_TITLE)))
                    && n.getLargeIcon() != null) break;
            Thread.sleep(25);
        }
        assertNotNull(n);
        assertEquals("Nachtschicht S02E05", String.valueOf(n.extras.getCharSequence(Notification.EXTRA_TITLE)));
        assertEquals("Krimiserie · Google Chrome", String.valueOf(n.extras.getCharSequence(Notification.EXTRA_TEXT)));
        assertNotNull("Vorschaubild als großes Symbol", n.getLargeIcon());
        assertNotNull("MediaStyle mit Sitzung", n.extras.getParcelable(Notification.EXTRA_MEDIA_SESSION));
        assertEquals("Pause", String.valueOf(n.actions[1].title));
        assertTrue(waitForRequest("GET /api/thumb"));
        assertEquals(true, field(service, "playing"));
        assertEquals(2640000L, field(service, "durationMs"));
        assertEquals(true, field(service, "canSeek"));

        // Knöpfe auf Sperrbildschirm / Kopfhörer → Befehle an den PC
        service.sessionCallback.onSeekTo(90500);
        assertTrue(waitForRequest("{\"action\":\"seek\",\"position\":90.50}"));
        service.sessionCallback.onCustomAction("intro", null);
        assertTrue(waitForRequest("POST /api/skip {\"what\":\"intro\"}"));
        service.sessionCallback.onSkipToNext();
        assertTrue(waitForRequest("{\"action\":\"next\"}"));
        // Knöpfe der Benachrichtigung
        service.onStartCommand(new Intent(ctx, RemoteService.class).setAction("de.couchremote.app.FORWARD"), 0, 2);
        assertTrue(waitForRequest("{\"action\":\"seekBy\",\"seconds\":10}"));
        service.onStartCommand(new Intent(ctx, RemoteService.class).setAction("de.couchremote.app.TOGGLE"), 0, 3);
        assertTrue(waitForRequest("{\"action\":\"toggle\"}"));
        String action = "";
        for (int i = 0; i < 200 && !action.equals("Abspielen"); i++) {
            shadowOf(Looper.getMainLooper()).idle();
            Notification cur = shadowOf(nm).getNotification(7);
            action = String.valueOf(cur.actions[1].title);
            Thread.sleep(25);
        }
        assertEquals("Nach Pause zeigt die Benachrichtigung „Abspielen“", "Abspielen", action);

        // Lautstärketasten bei gesperrtem Bildschirm → PC-Lautstärke
        service.volumeProvider.onAdjustVolume(1);
        assertTrue(waitForRequest("{\"action\":\"volume\",\"level\":0.34}"));

        // PC nicht erreichbar → Hinweis in der Benachrichtigung
        pc.stop(0);
        String title = "";
        for (int i = 0; i < 400 && !title.equals("PC nicht erreichbar"); i++) {
            shadowOf(Looper.getMainLooper()).idle();
            title = String.valueOf(shadowOf(nm).getNotification(7).extras.getCharSequence(Notification.EXTRA_TITLE));
            Thread.sleep(25);
        }
        assertEquals("PC nicht erreichbar", title);

        // Beenden
        service.onStartCommand(new Intent(ctx, RemoteService.class).setAction(RemoteService.ACTION_STOP), 0, 4);
        shadowOf(Looper.getMainLooper()).idle();
        assertTrue(shadowOf(service).isStoppedBySelf());
        sc.destroy();
        assertFalse(RemoteService.running);
    }
}
