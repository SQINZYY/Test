package de.couchremote.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.wifi.WifiManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Verbindung zum PC-Teil: gespeicherte Adresse + PIN, HTTP-Anfragen und die Suche im WLAN
 * (UDP-Rundruf, notfalls Durchprobieren des eigenen /24-Netzes).
 */
public final class PcClient {

    public static final int DEFAULT_PORT = 8765;
    public static final int DISCOVERY_PORT = 8766;
    public static final String PROBE = "COUCHREMOTE_DISCOVER";
    private static final String PREFS = "couchremote";

    /** Antwort einer HTTP-Anfrage (status 0 = keine Verbindung). */
    public static final class Response {
        public final int status;
        public final String body;
        public final byte[] bytes;
        public final String contentType;

        Response(int status, String body, byte[] bytes, String contentType) {
            this.status = status;
            this.body = body;
            this.bytes = bytes;
            this.contentType = contentType;
        }

        public boolean ok() {
            return status >= 200 && status < 300;
        }
    }

    private final Context context;
    private final SharedPreferences prefs;

    public PcClient(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ------------------------------------------------------------ gespeicherter PC

    public boolean hasServer() {
        return prefs.getString("host", null) != null;
    }

    public String host() {
        return prefs.getString("host", null);
    }

    public int port() {
        return prefs.getInt("port", DEFAULT_PORT);
    }

    public String pin() {
        return prefs.getString("pin", "");
    }

    public String name() {
        return prefs.getString("name", "");
    }

    public void setServer(String host, int port, String pin, String name, String id) {
        prefs.edit()
                .putString("host", host)
                .putInt("port", port > 0 ? port : DEFAULT_PORT)
                .putString("pin", pin == null ? "" : pin)
                .putString("name", name == null ? "" : name)
                .putString("id", id == null ? "" : id)
                .apply();
    }

    public void clearServer() {
        prefs.edit().remove("host").remove("port").remove("pin").remove("name").remove("id").apply();
    }

    public JSONObject serverJson() {
        JSONObject o = new JSONObject();
        try {
            if (hasServer()) {
                o.put("host", host());
                o.put("port", port());
                o.put("pin", pin());
                o.put("name", name());
                o.put("id", prefs.getString("id", ""));
            }
        } catch (Exception ignored) {
        }
        return o;
    }

    /** Steuerung in Benachrichtigung und Sperrbildschirm – nur, wenn man sie unter „Mehr“ einschaltet. */
    public boolean notificationEnabled() {
        return getBool("notification", false);
    }

    public boolean getBool(String key, boolean def) {
        return prefs.getBoolean(key, def);
    }

    public void setBool(String key, boolean value) {
        prefs.edit().putBoolean(key, value).apply();
    }

    public String baseUrl() {
        String h = host();
        if (h == null) return null;
        if (h.contains(":") && !h.startsWith("[")) h = "[" + h + "]";
        return "http://" + h + ":" + port();
    }

    // ------------------------------------------------------------ HTTP

    public Response request(String method, String path, String body, int readTimeoutMs) {
        String base = baseUrl();
        if (base == null) return new Response(0, "{\"ok\":false,\"error\":\"Kein PC gewählt\"}", null, null);
        return requestUrl(method, base + path, body, pin(), readTimeoutMs);
    }

    public static Response requestUrl(String method, String url, String body, String pin, int readTimeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(2500);
            c.setReadTimeout(readTimeoutMs);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            if (pin != null && pin.length() > 0) c.setRequestProperty("X-Pin", pin);
            if (body != null && !"GET".equals(method)) {
                byte[] data = body.getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                c.setFixedLengthStreamingMode(data.length);
                try (OutputStream o = c.getOutputStream()) {
                    o.write(data);
                }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            byte[] bytes = in == null ? new byte[0] : readAll(in, 16 * 1024 * 1024);
            String type = c.getContentType();
            String text = type != null && type.startsWith("image/") ? "" : new String(bytes, StandardCharsets.UTF_8);
            return new Response(status, text, bytes, type);
        } catch (SocketTimeoutException e) {
            return new Response(0, "{\"ok\":false,\"error\":\"Zeitüberschreitung\"}", null, null);
        } catch (Exception e) {
            return new Response(0, "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}", null, null);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static byte[] readAll(InputStream in, int max) throws java.io.IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > max) throw new java.io.IOException("Antwort zu groß");
        }
        in.close();
        return out.toByteArray();
    }

    // ------------------------------------------------------------ Suche im WLAN

    /** Sucht PCs mit laufendem CouchRemote. Dauert ca. 1,5 s (bzw. bis 5 s mit Netz-Durchsuchung). */
    public JSONArray discover(boolean allowScan) {
        Map<String, JSONObject> found = Collections.synchronizedMap(new LinkedHashMap<String, JSONObject>());
        WifiManager.MulticastLock lock = null;
        try {
            WifiManager wifi = (WifiManager) context.getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                lock = wifi.createMulticastLock("couchremote-discovery");
                lock.setReferenceCounted(false);
                lock.acquire();
            }
        } catch (Throwable ignored) {
            // ohne Multicast-Sperre klappt der Rundruf meist trotzdem
        }
        try {
            broadcastProbe(found, 1600);
        } finally {
            try {
                if (lock != null) lock.release();
            } catch (Exception ignored) {
            }
        }
        if (found.isEmpty() && allowScan) scanSubnet(found);
        JSONArray arr = new JSONArray();
        synchronized (found) {
            for (JSONObject o : found.values()) arr.put(o);
        }
        return arr;
    }

    private void broadcastProbe(Map<String, JSONObject> found, int totalMs) {
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(250);
            byte[] probe = PROBE.getBytes(StandardCharsets.UTF_8);
            List<InetAddress> targets = broadcastTargets();
            long end = System.currentTimeMillis() + totalMs;
            long nextSend = 0;
            int sends = 0;
            byte[] buf = new byte[2048];
            while (System.currentTimeMillis() < end) {
                if (sends < 3 && System.currentTimeMillis() >= nextSend) {
                    for (InetAddress t : targets) {
                        try {
                            sock.send(new DatagramPacket(probe, probe.length, t, DISCOVERY_PORT));
                        } catch (Exception ignored) {
                        }
                    }
                    sends++;
                    nextSend = System.currentTimeMillis() + 450;
                }
                try {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    sock.receive(p);
                    String text = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                    JSONObject o = new JSONObject(text);
                    if (!"CouchRemote".equals(o.optString("app"))) continue;
                    String host = p.getAddress().getHostAddress();
                    o.put("host", host);
                    String key = o.optString("id", host);
                    if (!found.containsKey(key)) found.put(key, o);
                } catch (SocketTimeoutException ignored) {
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (sock != null) sock.close();
        }
    }

    static List<InetAddress> broadcastTargets() {
        List<InetAddress> list = new ArrayList<>();
        try {
            list.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception ignored) {
        }
        try {
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs != null && ifs.hasMoreElements()) {
                NetworkInterface ni = ifs.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b != null && !list.contains(b)) list.add(b);
                }
            }
        } catch (Exception ignored) {
        }
        try {
            // Für Tests und Emulatoren: auch den eigenen Rechner fragen
            list.add(InetAddress.getByName("127.0.0.1"));
        } catch (Exception ignored) {
        }
        return list;
    }

    /** Eigene IPv4-Adressen im lokalen Netz (z. B. 192.168.178.23). */
    static List<Inet4Address> localAddresses() {
        List<Inet4Address> list = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs != null && ifs.hasMoreElements()) {
                NetworkInterface ni = ifs.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) list.add((Inet4Address) a);
                }
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    /** Probiert alle Adressen des eigenen /24-Netzes auf Port 8765 durch (falls Rundrufe blockiert sind). */
    private void scanSubnet(final Map<String, JSONObject> found) {
        List<Inet4Address> own = localAddresses();
        if (own.isEmpty()) return;
        ExecutorService pool = Executors.newFixedThreadPool(48);
        for (Inet4Address me : own) {
            byte[] b = me.getAddress();
            final String prefix = (b[0] & 255) + "." + (b[1] & 255) + "." + (b[2] & 255) + ".";
            final int self = b[3] & 255;
            for (int i = 1; i < 255; i++) {
                if (i == self) continue;
                final String host = prefix + i;
                pool.execute(new Runnable() {
                    @Override
                    public void run() {
                        try (Socket s = new Socket()) {
                            s.connect(new InetSocketAddress(host, DEFAULT_PORT), 350);
                        } catch (Exception e) {
                            return;
                        }
                        JSONObject hello = hello(host, DEFAULT_PORT);
                        if (hello != null) found.put(hello.optString("id", host), hello);
                    }
                });
            }
        }
        pool.shutdown();
        try {
            pool.awaitTermination(6, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
        }
        pool.shutdownNow();
    }

    /** Fragt /api/hello eines bestimmten PCs ab (null, wenn dort kein CouchRemote läuft). */
    public static JSONObject hello(String host, int port) {
        String h = host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : host;
        Response r = requestUrl("GET", "http://" + h + ":" + port + "/api/hello", null, null, 1500);
        if (!r.ok()) return null;
        try {
            JSONObject o = new JSONObject(r.body);
            if (!"CouchRemote".equals(o.optString("app"))) return null;
            o.put("host", host);
            o.put("port", port);
            return o;
        } catch (Exception e) {
            return null;
        }
    }
}
