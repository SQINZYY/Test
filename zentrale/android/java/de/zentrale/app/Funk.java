package de.zentrale.app;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Findet die Zentrale im WLAN und weckt den PC auf. */
final class Funk {
    static final int SUCHPORT = 8442;

    interface Treffer { void gefunden(List<JSONObject> alle); }

    /** Fragt, ob unter dieser Adresse eine Zentrale antwortet. */
    static boolean antwortet(String adresse) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("http://" + adresse + "/api/info").openConnection();
            c.setConnectTimeout(2500); c.setReadTimeout(5000); c.setInstanceFollowRedirects(false);
            if (c.getResponseCode() != 200) return false;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            char[] b = new char[4096]; int n = r.read(b);
            return n > 0 && new String(b, 0, n).contains("\"zentrale\":1");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static Set<InetAddress> rundrufe() {
        Set<InetAddress> l = new LinkedHashSet<InetAddress>();
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback()) continue;
                for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) l.add(a.getBroadcast());
            }
            l.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception e) { /* dann eben ohne */ }
        return l;
    }

    /** Ruft ins WLAN und meldet jede Zentrale, die sich meldet. Blockiert so lange wie angegeben. */
    static List<JSONObject> suche(int ms, Treffer melde) {
        Map<String, JSONObject> alle = new LinkedHashMap<String, JSONObject>();
        DatagramSocket s = null;
        try {
            s = new DatagramSocket(); s.setBroadcast(true); s.setSoTimeout(400);
            byte[] frage = "ZENTRALE?".getBytes("US-ASCII"), puffer = new byte[2048];
            long ende = System.currentTimeMillis() + ms, naechster = 0;
            while (System.currentTimeMillis() < ende) {
                if (System.currentTimeMillis() >= naechster) {
                    for (InetAddress a : rundrufe()) try { s.send(new DatagramPacket(frage, frage.length, a, SUCHPORT)); } catch (Exception e) { /* Netz ohne Rundruf */ }
                    naechster = System.currentTimeMillis() + 1000;
                }
                DatagramPacket p = new DatagramPacket(puffer, puffer.length);
                try { s.receive(p); } catch (SocketTimeoutException e) { continue; }
                try {
                    JSONObject j = new JSONObject(new String(p.getData(), 0, p.getLength(), "UTF-8"));
                    int port = j.optInt("port"); if (j.optInt("zentrale") != 1 || port < 1 || port > 65535) continue;
                    if (!j.optString("wo", "pc").equals("pc") && NetworkInterface.getByInetAddress(p.getAddress()) != null) continue; // die Zentrale auf diesem Gerät selbst
                    String adresse = p.getAddress().getHostAddress() + ":" + port;
                    if (!alle.containsKey(adresse)) {
                        alle.put(adresse, new JSONObject().put("adresse", adresse).put("name", j.optString("name", "Zentrale")).put("id", j.optString("id")));
                        melde.gefunden(new ArrayList<JSONObject>(alle.values()));
                    }
                } catch (Exception e) { /* etwas anderes hat geantwortet */ }
            }
        } catch (Exception e) { /* kein WLAN */ } finally { if (s != null) s.close(); }
        return new ArrayList<JSONObject>(alle.values());
    }

    /** Wake-on-LAN: ein Paket mit sechsmal FF und sechzehnmal der MAC-Adresse. */
    static void wecke(String macs) {
        try {
            DatagramSocket s = new DatagramSocket(); s.setBroadcast(true);
            for (String mac : macs.split(",")) {
                String h = mac.replaceAll("[^0-9A-Fa-f]", ""); if (h.length() != 12) continue;
                byte[] p = new byte[102]; for (int i = 0; i < 6; i++) p[i] = (byte) 0xff;
                for (int i = 0; i < 96; i++) p[6 + i] = (byte) Integer.parseInt(h.substring(i % 6 * 2, i % 6 * 2 + 2), 16);
                for (int mal = 0; mal < 3; mal++) for (InetAddress a : rundrufe()) for (int port : new int[]{9, 7}) try { s.send(new DatagramPacket(p, p.length, a, port)); } catch (Exception e) { /* nächstes Netz */ }
            }
            s.close();
        } catch (Exception e) { /* kein WLAN */ }
    }
}
