package de.zuhause.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.Charset;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Netzwerk für die Oberfläche: HTTP-Anfragen an Geräte im Heimnetz und die Suche nach Geräten.
 * Nutzt nur Java-Klassen (plus org.json), damit es sich auch ohne Android testen lässt.
 */
final class Net {
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final int MAX_BODY = 4 * 1024 * 1024;

    private Net() {
    }

    /**
     * Anfrage {method, url, headers, body, timeout} → {status, body} oder {error}.
     * Selbst signierte Zertifikate (Hue Bridge, Home Assistant im Heimnetz) werden nur für Adressen im
     * eigenen Netz akzeptiert, nie für Adressen im Internet.
     */
    static JSONObject http(JSONObject req) {
        JSONObject res = new JSONObject();
        HttpURLConnection c = null;
        try {
            URL url = new URL(req.getString("url"));
            String proto = url.getProtocol();
            if (!"http".equals(proto) && !"https".equals(proto)) return put(res, "error", "bad-url");
            int timeout = req.optInt("timeout", 6000);
            c = (HttpURLConnection) url.openConnection();
            if (c instanceof HttpsURLConnection && isLocal(url.getHost())) relax((HttpsURLConnection) c);
            c.setConnectTimeout(Math.min(timeout, 5000));
            c.setReadTimeout(timeout);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(true);
            c.setRequestMethod(req.optString("method", "GET"));
            c.setRequestProperty("Accept", "application/json, text/plain, */*");
            JSONObject h = req.optJSONObject("headers");
            if (h != null) {
                Iterator<String> it = h.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    c.setRequestProperty(k, h.getString(k));
                }
            }
            if (req.has("body") && !req.isNull("body")) {
                byte[] b = req.getString("body").getBytes(UTF8);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(b.length);
                OutputStream os = c.getOutputStream();
                try {
                    os.write(b);
                } finally {
                    os.close();
                }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            put(res, "status", status);
            put(res, "body", in == null ? "" : read(in));
        } catch (SocketTimeoutException e) {
            put(res, "error", "timeout");
        } catch (UnknownHostException e) {
            put(res, "error", "unknown-host");
        } catch (ConnectException e) {
            String m = String.valueOf(e.getMessage());
            put(res, "error", m.contains("ETIMEDOUT") || m.contains("timed out") ? "timeout" : m.contains("EHOSTUNREACH") || m.contains("ENETUNREACH") ? "unreachable" : "refused");
        } catch (NoRouteToHostException e) {
            put(res, "error", "unreachable");
        } catch (SSLException e) {
            put(res, "error", "ssl");
        } catch (java.net.MalformedURLException e) {
            put(res, "error", "bad-url");
        } catch (Exception e) {
            put(res, "error", "unreachable");
        } finally {
            if (c != null) c.disconnect();
        }
        return res;
    }

    private static String read(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > MAX_BODY) break;
            }
            return new String(out.toByteArray(), UTF8);
        } finally {
            in.close();
        }
    }

    private static JSONObject put(JSONObject o, String k, Object v) {
        try {
            o.put(k, v);
        } catch (JSONException ignored) {
            // kann bei String/Integer nicht passieren
        }
        return o;
    }

    /** Adresse im eigenen Netz? (private IPv4-Bereiche, .local, Namen ohne Punkt) */
    static boolean isLocal(String host) {
        if (host == null) return false;
        host = host.toLowerCase();
        if (host.equals("localhost") || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".home") || host.endsWith(".fritz.box")) return true;
        if (!host.contains(".")) return true;
        String[] p = host.split("\\.");
        if (p.length != 4) return false;
        int[] n = new int[4];
        try {
            for (int i = 0; i < 4; i++) n[i] = Integer.parseInt(p[i]);
        } catch (NumberFormatException e) {
            return false;
        }
        return n[0] == 10 || n[0] == 127 || (n[0] == 192 && n[1] == 168) || (n[0] == 172 && n[1] >= 16 && n[1] <= 31) || (n[0] == 169 && n[1] == 254);
    }

    private static SSLSocketFactory relaxed;

    private static synchronized void relax(HttpsURLConnection c) throws Exception {
        if (relaxed == null) {
            TrustManager[] all = new TrustManager[]{new X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] chain, String type) {
                }

                public void checkServerTrusted(X509Certificate[] chain, String type) {
                }

                public X509Certificate[] getAcceptedIssuers() {
                    return new X509Certificate[0];
                }
            }};
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, all, new SecureRandom());
            relaxed = ctx.getSocketFactory();
        }
        c.setSSLSocketFactory(relaxed);
        c.setHostnameVerifier(new HostnameVerifier() {
            public boolean verify(String hostname, SSLSession session) {
                return true;
            }
        });
    }

    /** Eigene IPv4-Netze (die ersten drei Zahlen), z. B. "192.168.178" – ohne Mobilfunk und VPN */
    static List<String> localPrefixes(List<String> own) {
        List<String> out = new ArrayList<String>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual() || ni.isPointToPoint()) continue;
                String name = ni.getName();
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun") || name.startsWith("dummy") || name.startsWith("v4-") || name.startsWith("ppp")) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    byte[] b = a.getAddress();
                    String prefix = (b[0] & 255) + "." + (b[1] & 255) + "." + (b[2] & 255);
                    if (!out.contains(prefix)) out.add(prefix);
                    if (own != null) own.add(a.getHostAddress());
                }
            }
        } catch (Exception ignored) {
            // keine Netzwerkschnittstellen lesbar
        }
        return out;
    }

    /**
     * Sucht in den eigenen /24-Netzen nach Adressen, die auf den gegebenen Ports antworten.
     * Ergebnis: {subnets: [...], hosts: [{ip, ports: [...]}]} oder {error: "no-wifi"}.
     */
    static JSONObject scan(List<String> prefixes, final int[] ports, final int timeoutMs) {
        List<String> own = new ArrayList<String>();
        if (prefixes == null) prefixes = localPrefixes(own);
        JSONObject res = new JSONObject();
        if (prefixes.isEmpty()) return put(res, "error", "no-wifi");
        if (prefixes.size() > 3) prefixes = prefixes.subList(0, 3);
        final Map<String, List<Integer>> found = new ConcurrentHashMap<String, List<Integer>>();
        ExecutorService pool = Executors.newFixedThreadPool(64);
        for (String prefix : prefixes) {
            for (int i = 1; i < 255; i++) {
                final String ip = prefix + "." + i;
                if (own.contains(ip)) continue;
                for (final int port : ports) {
                    pool.execute(new Runnable() {
                        @Override
                        public void run() {
                            Socket s = new Socket();
                            try {
                                s.connect(new InetSocketAddress(ip, port), timeoutMs);
                                List<Integer> l = found.get(ip);
                                if (l == null) {
                                    l = Collections.synchronizedList(new ArrayList<Integer>());
                                    found.put(ip, l);
                                }
                                l.add(port);
                            } catch (IOException ignored) {
                                // nichts da
                            } finally {
                                try {
                                    s.close();
                                } catch (IOException ignored) {
                                    // egal
                                }
                            }
                        }
                    });
                }
            }
        }
        pool.shutdown();
        try {
            pool.awaitTermination(40, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            pool.shutdownNow();
        }
        // nach letzter Zahl sortiert
        TreeMap<Long, String> sorted = new TreeMap<Long, String>();
        for (String ip : found.keySet()) {
            long key = 0;
            for (String part : ip.split("\\.")) key = key * 256 + Integer.parseInt(part);
            sorted.put(key, ip);
        }
        JSONArray hosts = new JSONArray();
        for (String ip : sorted.values()) {
            JSONObject h = new JSONObject();
            List<Integer> l = found.get(ip);
            Collections.sort(l);
            put(h, "ip", ip);
            put(h, "ports", new JSONArray(l));
            hosts.put(h);
        }
        put(res, "subnets", new JSONArray(prefixes));
        put(res, "hosts", hosts);
        return res;
    }
}
