package de.zentrale.app;
/** Probiert den Funk-Teil der App (suchen, aufwecken) ohne Handy aus. Gestartet von tools/funk-test.js */
import org.json.JSONObject; import java.util.List;
public class FunkTest { public static void main(String[] a) throws Exception {
  System.out.println("antwortet: " + Funk.antwortet("127.0.0.1:" + a[0]) + " falsch: " + Funk.antwortet("127.0.0.1:1"));
  long t = System.currentTimeMillis(); final long[] erst = {0}; final long t0 = t; List<JSONObject> l = Funk.suche(3000, new Funk.Treffer() { public void gefunden(List<JSONObject> x) { if (erst[0] == 0) erst[0] = System.currentTimeMillis() - t0; } }); System.out.println("suche: " + l + " erste Antwort nach ms " + erst[0]);
  java.net.DatagramSocket s = new java.net.DatagramSocket(9); s.setSoTimeout(3000); Funk.wecke("AA:BB:CC:DD:EE:FF"); java.net.DatagramPacket p = new java.net.DatagramPacket(new byte[300], 300); s.receive(p); System.out.printf("wecken: %d Bytes, %02x %02x … %02x%n", p.getLength(), p.getData()[0], p.getData()[6], p.getData()[101]); } }
