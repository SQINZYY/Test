package de.zentrale.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Binder;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.PowerManager;
import android.os.Process;
import android.os.RemoteException;
import android.system.Os;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Lässt die Zentrale auf diesem Gerät selbst laufen, ohne PC. Es ist dasselbe Programm wie am PC (zentrale/hub), ausgeführt von Node.js.
 * Der Dienst hat einen eigenen Prozess: Endet Node, bleibt die Oberfläche stehen, und Android startet den Dienst neu.
 * Verlässt man die App, läuft er nur weiter, wenn es nötig ist (bedarf.json, siehe hub/lib/handy.js). Für Timer und Uhrzeiten stellt er sich einen Wecker.
 */
public class HubDienst extends Service {
    static final String WECKER = "de.zentrale.app.WECKER", BLEIB = "de.zentrale.app.BLEIB", BEENDEN = "de.zentrale.app.BEENDEN", ENDE = "de.zentrale.app.ENDE";
    private static final String TAG = "Zentrale", KANAL = "laeuft";
    private static boolean nodeLief; // Node lässt sich je Prozess nur einmal starten

    private final Handler haupt = new Handler(Looper.getMainLooper());
    private File daten;
    private boolean gebunden, alsDienst, vorn;
    private volatile boolean ruhig;
    private long zuletztNoetig, geweckt, gestellt = -1;
    private volatile long gescheitert;
    private String grund = "", netz = "";
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock funk;
    private WifiManager.MulticastLock rundruf;
    private final Runnable takt = new Runnable() { @Override public void run() { pruefe(); haupt.postDelayed(this, gebunden || vorn ? 2000 : 10000); } };

    static File daten(Context c) { return new File(c.getFilesDir(), "zentrale"); }
    static JSONObject lies(Context c, String name) {
        try {
            InputStream e = new FileInputStream(new File(daten(c), name));
            try { byte[] b = new byte[8192]; int n = 0, r; while (n < b.length && (r = e.read(b, n, b.length - n)) > 0) n += r; return new JSONObject(new String(b, 0, n, "UTF-8")); } finally { e.close(); }
        } catch (Exception e) { return new JSONObject(); }
    }

    // ---------- Leben ----------
    @Override public void onCreate() {
        super.onCreate(); daten = daten(this); daten.mkdirs(); new File(daten, "laufend.json").delete();
        cpu = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zentrale:laeuft"); cpu.setReferenceCounted(false);
        WifiManager w = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (w != null) {
            funk = w.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "zentrale"); funk.setReferenceCounted(false);
            // Ohne diese Erlaubnis verwirft Android die Antworten von Fernsehern und Lampen bei der Suche
            rundruf = w.createMulticastLock("zentrale"); rundruf.setReferenceCounted(false); try { rundruf.acquire(); } catch (RuntimeException e) { Log.w(TAG, e); }
        }
        schreibNetz(); haupt.post(takt);
    }
    /** Die App meldet sich darüber, wenn sie wieder zu sehen ist: Dann gilt ein „Beenden“ aus der Mitteilung nicht mehr. */
    private final Binder draht = new Binder() { @Override protected boolean onTransact(int code, Parcel d, Parcel a, int f) throws RemoteException { if (code != ZU_SEHEN) return super.onTransact(code, d, a, f); ruhig = false; gescheitert = 0; return true; } };
    static final int ZU_SEHEN = IBinder.FIRST_CALL_TRANSACTION;
    @Override public IBinder onBind(Intent i) { gebunden = true; ruhig = false; starte(false); return draht; }
    @Override public void onRebind(Intent i) { gebunden = true; ruhig = false; }
    @Override public boolean onUnbind(Intent i) { gebunden = false; pruefe(); return true; }
    @Override public int onStartCommand(Intent i, int f, int id) {
        String was = i == null ? "" : String.valueOf(i.getAction());
        if (was.equals(ENDE) || was.equals(BEENDEN)) { ruhig = true; if (was.equals(ENDE)) stelleWecker(this, 0); geheZurueck(); hoerAuf(); return START_NOT_STICKY; }
        alsDienst = true;
        if (!was.equals(BLEIB)) { geweckt = System.currentTimeMillis(); ruhig = false; if (!vorn) zeigeVorn("Führt gerade etwas aus."); starte(true); }
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() {
        haupt.removeCallbacks(takt); loslassen(); if (rundruf != null && rundruf.isHeld()) rundruf.release();
        // Die Zentrale speichert beim Signal 15 und beendet dann den Prozess. Falls nicht, hilft der Nachsatz.
        Process.sendSignal(Process.myPid(), 15); haupt.postDelayed(new Runnable() { @Override public void run() { Process.killProcess(Process.myPid()); } }, 1500);
        super.onDestroy();
    }

    // ---------- Node.js ----------
    private boolean gestartet;
    private void starte(final boolean still) {
        if (gestartet) return; gestartet = true;
        if (nodeLief) { Process.killProcess(Process.myPid()); return; } // alter Prozess, der gerade endet: Android macht einen neuen auf
        nodeLief = true;
        // Node braucht viel mehr Stapelspeicher, als ein Java-Thread sonst bekommt
        new Thread(null, new Runnable() { @Override public void run() {
            try {
                File kern = packeAus(), speicher = Environment.getExternalStorageDirectory(); StringBuilder medien = new StringBuilder();
                for (String o : new String[]{"Music", "Movies", "Download", "DCIM"}) medien.append(medien.length() > 0 ? ":" : "").append(new File(speicher, o));
                Os.setenv("ZENTRALE_START", new File(kern, "app/zentrale.js").getPath(), true); Os.setenv("ZENTRALE_ORT", istFernseher(HubDienst.this) ? "tv" : "handy", true); Os.setenv("ZENTRALE_DATEN", daten.getPath(), true);
                Os.setenv("ZENTRALE_MEDIEN", medien.toString(), true); Os.setenv("ZENTRALE_STILL", still ? "1" : "0", true); Os.setenv("HOME", daten.getPath(), true); Os.setenv("TMPDIR", getCacheDir().getPath(), true);
                Log.i(TAG, "Kern startet"); Log.w(TAG, "Kern zu Ende: " + Kern.starte());
            } catch (Throwable t) { Log.e(TAG, "Kern startet nicht", t); schreib("fehler.txt", String.valueOf(t)); android.os.SystemClock.sleep(1500); }
            Process.killProcess(Process.myPid());
        } }, "zentrale", 16L << 20).start();
    }
    /** Legt das mitgelieferte Programm ab, nach jeder Aktualisierung der App neu. */
    private File packeAus() throws Exception {
        PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0); File ziel = new File(getFilesDir(), "kern-" + p.versionCode + "-" + p.lastUpdateTime), fertig = new File(ziel, "fertig");
        if (fertig.exists()) return ziel;
        File[] alt = getFilesDir().listFiles(); if (alt != null) for (File f : alt) if (f.getName().startsWith("kern-")) loesche(f);
        ZipInputStream z = new ZipInputStream(getAssets().open("kern.zip"));
        try {
            byte[] b = new byte[65536]; String wurzel = ziel.getCanonicalPath() + File.separator;
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
                File f = new File(ziel, e.getName()); if (!f.getCanonicalPath().startsWith(wurzel)) throw new IOException("Falscher Pfad"); if (e.isDirectory()) { f.mkdirs(); continue; }
                f.getParentFile().mkdirs(); OutputStream a = new FileOutputStream(f); try { for (int n; (n = z.read(b)) > 0; ) a.write(b, 0, n); } finally { a.close(); }
            }
        } finally { z.close(); }
        if (!fertig.createNewFile()) throw new IOException("Kein Platz"); return ziel;
    }
    private static void loesche(File f) { File[] l = f.listFiles(); if (l != null) for (File k : l) loesche(k); f.delete(); }
    static boolean istFernseher(Context c) {
        android.content.pm.PackageManager p = c.getPackageManager();
        return p.hasSystemFeature("android.software.leanback") || p.hasSystemFeature("amazon.hardware.fire_tv") || (c.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_TYPE_MASK) == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION;
    }

    // ---------- Netz ----------
    /** Eigene Adressen im WLAN oder am Kabel. Mobilfunk und VPN gehören nicht dazu. */
    static JSONArray adressen() {
        JSONArray l = new JSONArray();
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback() || n.isPointToPoint() || n.getName().matches("(rmnet|ccmni|pdp|ppp|tun|tap|wg|dummy|clat|v4-|seth|rev_|ip6|sit).*")) continue;
                for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getAddress() instanceof Inet4Address) {
                    int laenge = a.getNetworkPrefixLength(); long m = laenge <= 0 ? 0 : 0xffffffffL << (32 - laenge) & 0xffffffffL;
                    l.put(new JSONObject().put("name", n.getName()).put("ip", a.getAddress().getHostAddress()).put("maske", (m >> 24) + "." + (m >> 16 & 255) + "." + (m >> 8 & 255) + "." + (m & 255)));
                }
            }
        } catch (Exception e) { Log.w(TAG, "Netz nicht lesbar", e); }
        return l;
    }
    private void schreibNetz() { String s = adressen().toString(); if (!s.equals(netz) && schreib("netz.json", s)) netz = s; }
    private boolean schreib(String name, String text) {
        File neu = new File(daten, name + ".teil");
        try { OutputStream a = new FileOutputStream(neu); try { a.write(text.getBytes("UTF-8")); } finally { a.close(); } return neu.renameTo(new File(daten, name)); } catch (IOException e) { return false; }
    }

    // ---------- Weiterlaufen ----------
    private void pruefe() {
        schreibNetz(); JSONObject b = lies(this, "bedarf.json"); long jetzt = System.currentTimeMillis(), naechster = b.optLong("naechster"); String wach = ruhig || b.optInt("pid") != Process.myPid() ? "" : b.optString("wach"); boolean voll = b.optBoolean("voll");
        if (!wach.isEmpty()) { zuletztNoetig = jetzt; grund = wach; }
        // Nach dem Wecker bleiben, bis das Fällige erledigt ist, höchstens eine Minute
        boolean weckerLaeuft = geweckt > 0 && jetzt - geweckt < 60000 && (jetzt - geweckt < 10000 || (naechster > 0 && naechster <= jetzt)), noetig = !ruhig && (!wach.isEmpty() || weckerLaeuft || (vorn && jetzt - zuletztNoetig < 20000));
        if (noetig) { if (!vorn || !grund.equals(gezeigt)) zeigeVorn(grund.isEmpty() ? "Führt gerade etwas aus." : grund); halteWach(voll || weckerLaeuft); }
        else if (vorn) { geheZurueck(); hoerAuf(); } else if (!gebunden) hoerAuf();
        if (naechster == 0 || naechster > jetzt) if (naechster != gestellt) { stelleWecker(this, naechster); gestellt = naechster; }
    }
    private String gezeigt = "";
    private void zeigeVorn(String text) {
        if (System.currentTimeMillis() - gescheitert < 60000) return;
        try {
            if (!alsDienst) startService(new Intent(this, HubDienst.class).setAction(BLEIB)); // sonst endet der Dienst mit der App
            NotificationManager m = (NotificationManager) getSystemService(NOTIFICATION_SERVICE); int fest = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE; Notification.Builder n;
            if (Build.VERSION.SDK_INT >= 26) { m.createNotificationChannel(new NotificationChannel(KANAL, "Läuft im Hintergrund", NotificationManager.IMPORTANCE_LOW)); n = new Notification.Builder(this, KANAL); } else n = new Notification.Builder(this).setPriority(Notification.PRIORITY_LOW);
            n.setSmallIcon(R.drawable.meldung).setContentTitle("Die Zentrale läuft weiter").setContentText(text).setOngoing(true).setShowWhen(false).setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), fest))
                .addAction(new Notification.Action.Builder(null, "Beenden", PendingIntent.getService(this, 1, new Intent(this, HubDienst.class).setAction(BEENDEN), fest)).build());
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, n.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE); else startForeground(1, n.build());
            vorn = true; gezeigt = text;
        } catch (RuntimeException e) { gescheitert = System.currentTimeMillis(); Log.w(TAG, "Kann nicht im Hintergrund weiterlaufen", e); } // ab Android 12 nur erlaubt, solange die App zu sehen ist
    }
    private void hoerAuf() { alsDienst = false; stopSelf(); }
    private void geheZurueck() { stopForeground(true); vorn = false; geweckt = 0; gezeigt = grund = ""; loslassen(); }
    private void halteWach(boolean an) {
        if (!an) { loslassen(); return; }
        try { if (!cpu.isHeld()) cpu.acquire(); if (funk != null && !funk.isHeld()) funk.acquire(); } catch (RuntimeException e) { Log.w(TAG, e); }
    }
    private void loslassen() { if (cpu.isHeld()) cpu.release(); if (funk != null && funk.isHeld()) funk.release(); }

    /** Stellt den Wecker für den nächsten Timer oder die nächste Automation, 0 = keiner */
    static void stelleWecker(Context c, long wann) {
        AlarmManager a = (AlarmManager) c.getSystemService(ALARM_SERVICE); Intent i = new Intent(c, HubDienst.class).setAction(WECKER); int art = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent p = Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(c, 2, i, art) : PendingIntent.getService(c, 2, i, art);
        if (wann <= 0) { a.cancel(p); return; }
        try { if (Build.VERSION.SDK_INT < 31 || a.canScheduleExactAlarms()) a.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, wann, p); else a.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, wann, p); } catch (SecurityException e) { a.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, wann, p); }
    }

    /** Nach einem Neustart des Geräts oder einer Aktualisierung der App sind alle Wecker weg: neu stellen. */
    public static class Neustart extends android.content.BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            String was = String.valueOf(i.getAction()); if (!was.equals(Intent.ACTION_BOOT_COMPLETED) && !was.equals(Intent.ACTION_MY_PACKAGE_REPLACED)) return;
            if (!"allein".equals(c.getSharedPreferences("zentrale", MODE_PRIVATE).getString("art", ""))) return;
            JSONObject b = lies(c, "bedarf.json");
            if (!b.optBoolean("immer")) { stelleWecker(c, b.optLong("naechster")); return; }
            Intent d = new Intent(c, HubDienst.class).setAction(WECKER); try { if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(d); else c.startService(d); } catch (RuntimeException e) { Log.w(TAG, e); }
        }
    }
}
