package de.zentrale.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.RemoteException;
import android.os.SystemClock;
import android.speech.RecognizerIntent;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Zeigt die Oberfläche der Zentrale. Die läuft entweder auf diesem Gerät selbst (HubDienst) oder am PC. Den findet die App im WLAN und weckt ihn auf.
 * Sie nimmt außerdem Geteiltes aus anderen Apps an und reicht die Spracheingabe des Handys weiter.
 * Die Seite spricht über Adressen wie zentrale-app://sprich mit der App. Eine JavaScript-Schnittstelle gibt es absichtlich nicht.
 */
public class MainActivity extends Activity {
    private static final String LOKAL = "file:///android_asset/verbinden.html";
    private static final int SPRECHEN = 7, DATEIEN = 8, MELDUNGEN = 9;

    private final Handler haupt = new Handler(Looper.getMainLooper());
    private SharedPreferences merk;
    private FrameLayout rahmen;
    private WebView web;
    private View vollbild;
    private WebChromeClient.CustomViewCallback vollbildEnde;
    private String host = "";         // Adresse der offenen Zentrale, leer = Verbinden-Seite
    private String geteilt;           // wartet, bis die Seite da ist
    private boolean gleichSprechen;
    private volatile int suchlauf;
    private long letzterAusfall;
    private boolean gebunden, fernseher;
    private IBinder draht;            // Verbindung zur Zentrale auf diesem Gerät
    private volatile int startlauf;
    private View warten;
    private TextView warteText;
    private boolean sucht;            // die Verbinden-Seite ist offen
    private String startFehler;
    private String umzug = "";        // „adresse/code“ der Zentrale am PC, von der Geräte und Szenen mitkommen

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        merk = getSharedPreferences("zentrale", MODE_PRIVATE);
        fernseher = HubDienst.istFernseher(this);
        rahmen = new FrameLayout(this); rahmen.setBackgroundColor(0xFF1B1517); setContentView(rahmen);
        baueWeb();
        nimmAn(getIntent());
        // Wer die App schon mit dem PC benutzt, wird nach der Aktualisierung einmal gefragt. Alle anderen fangen ohne PC an.
        if (merk.contains("art")) verbinde(); else if (merk.getString("adresse", "").isEmpty()) { merk.edit().putString("art", "allein").apply(); verbinde(); } else frageArt();
    }
    private boolean allein() { return "allein".equals(merk.getString("art", "")); }
    private void frageArt() {
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert).setTitle("Mit oder ohne PC?").setMessage("Die App läuft jetzt auch ohne PC: Dann steuert dieses Gerät alles selbst. Mit PC gelten die Geräte und Szenen von dort. Unter „Mehr“ kannst du jederzeit wechseln.")
            .setPositiveButton("Ohne PC", new DialogInterface.OnClickListener() { @Override public void onClick(DialogInterface d, int i) { wechsle("allein"); } })
            .setNegativeButton("Mit PC", new DialogInterface.OnClickListener() { @Override public void onClick(DialogInterface d, int i) { wechsle("pc"); } })
            .setOnCancelListener(new DialogInterface.OnCancelListener() { @Override public void onCancel(DialogInterface d) { if (host.isEmpty()) verbinde(); } }).show();
    }
    private void wechsle(String art) {
        boolean war = allein(); merk.edit().putString("art", art).apply(); startlauf++; suchlauf++; host = ""; if (war && !allein()) beendeEigene();
        verbinde();
    }
    /** Ab jetzt gilt die Zentrale am PC: Die eigene hört auf, samt Wecker. Ihre Einstellungen bleiben liegen. */
    private void beendeEigene() { startlauf++; try { startService(new Intent(this, HubDienst.class).setAction(HubDienst.ENDE)); } catch (RuntimeException e) { Log.w("Zentrale", e); } loese(); }
    private void nimmPc(String adresse) { boolean war = allein(); merk.edit().putString("adresse", adresse).putString("art", "pc").apply(); if (war) beendeEigene(); oeffne(adresse); }
    private void baueWeb() {
        web = new WebView(this); web.setBackgroundColor(0xFF1B1517); rahmen.addView(web, voll());
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setSupportMultipleWindows(false); s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " ZentraleApp/2.0");
        web.setWebViewClient(new Seiten()); web.setWebChromeClient(new Rahmen());
    }
    private static FrameLayout.LayoutParams voll() { return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT); }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); nimmAn(i); if (!host.isEmpty()) erledige(); }
    private void nimmAn(Intent i) {
        if (i == null) return;
        if (Intent.ACTION_SEND.equals(i.getAction())) { CharSequence t = i.getCharSequenceExtra(Intent.EXTRA_TEXT); if (t != null && t.length() > 0) geteilt = t.length() > 2000 ? t.toString().substring(0, 2000) : t.toString(); }
        else if ("de.zentrale.app.SPRECHEN".equals(i.getAction())) gleichSprechen = true;
        else if ("de.zentrale.app.WAHL".equals(i.getAction()) && merk.contains("art")) frageArt();
        i.setAction(Intent.ACTION_MAIN); // beim Drehen oder Zurückkommen nicht noch einmal
    }
    /** Was aus anderen Apps oder vom Kurzbefehl kam, sobald die Oberfläche da ist */
    private void erledige() {
        if (geteilt != null) { js("location.hash=" + JSONObject.quote("teilen=" + Uri.encode(geteilt))); geteilt = null; }
        if (gleichSprechen) { gleichSprechen = false; sprich(); }
    }
    private void js(String code) { web.evaluateJavascript(code, null); }

    // ---------- Ohne PC: die Zentrale auf diesem Gerät ----------
    private final ServiceConnection leitung = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName n, IBinder b) { draht = b; zuSehen(); folge(); }
        @Override public void onServiceDisconnected(ComponentName n) { draht = null; } // Android startet den Dienst gleich neu
    };
    private void zuSehen() { if (draht != null) { Parcel p = Parcel.obtain(); try { draht.transact(HubDienst.ZU_SEHEN, p, null, IBinder.FLAG_ONEWAY); } catch (RemoteException e) { /* endet gerade */ } p.recycle(); } }
    private void binde() { if (!gebunden) gebunden = bindService(new Intent(this, HubDienst.class), leitung, BIND_AUTO_CREATE); }
    private void loese() { if (gebunden) { gebunden = false; draht = null; unbindService(leitung); } }
    private void starteAllein() { host = ""; sucht = false; suchlauf++; zeigeWarten(true); if (gebunden) folge(); else binde(); }
    /** Wartet, bis die Zentrale auf diesem Gerät antwortet, und öffnet sie dann. Läuft sie nach einem Neustart unter derselben Adresse, findet die Seite allein zurück. */
    private void folge() {
        final int lauf = ++startlauf;
        new Thread() { @Override public void run() {
            final long ab = System.currentTimeMillis(), ende = ab + 90000; boolean gesagt = false;
            while (lauf == startlauf) {
                final JSONObject j = HubDienst.lies(MainActivity.this, "laufend.json"); final String adresse = "127.0.0.1:" + j.optInt("port"); final boolean da = j.optInt("port") > 0 && Funk.antwortet(adresse), aus = System.currentTimeMillis() > ende;
                if (da || aus) { haupt.post(new Runnable() { @Override public void run() {
                    if (lauf != startlauf || isFinishing() || !allein() || sucht) return;
                    if (!da) { startFehler = "Die Zentrale auf diesem Gerät ist nicht gestartet. Versuch es noch einmal. Hilft das nicht, starte das Gerät neu."; zeigeSuche(); return; } if (adresse.equals(host)) return;
                    suchlauf++; host = adresse; String mit = umzug; umzug = ""; web.loadUrl("http://" + adresse + (fernseher ? "/tv" : "/") + "?k=" + j.optString("schluessel") + (mit.isEmpty() ? "" : "#umzug=" + mit));
                } }); return; }
                if (!gesagt && System.currentTimeMillis() - ab > 12000) { gesagt = true; haupt.post(new Runnable() { @Override public void run() { if (lauf == startlauf && warteText != null) warteText.setText("Die Zentrale startet\nBeim ersten Mal dauert das etwas länger."); } }); }
                SystemClock.sleep(120);
            }
        } }.start();
    }
    private void zeigeWarten(boolean an) {
        if (warten != null) { rahmen.removeView(warten); warten = null; warteText = null; } if (!an) return;
        LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setGravity(Gravity.CENTER); l.setBackgroundColor(0xFF1B1517);
        ProgressBar k = new ProgressBar(this); TextView t = new TextView(this); t.setText("Die Zentrale startet"); t.setTextColor(0xFFDCC9C1); t.setTextSize(17); t.setGravity(Gravity.CENTER); t.setPadding(0, 36, 0, 0);
        l.addView(k); l.addView(t); rahmen.addView(l, voll()); warten = l; warteText = t;
    }
    private final Runnable lassLos = new Runnable() { @Override public void run() { loese(); } };
    @Override protected void onStart() { super.onStart(); haupt.removeCallbacks(lassLos); if (allein()) { if (gebunden) zuSehen(); else if (!host.isEmpty()) binde(); } }
    // Eine Weile nach dem Verlassen darf die Zentrale enden, wenn sie nichts mehr zu tun hat. Beim Zurückkommen startet sie in ein, zwei Sekunden neu.
    @Override protected void onStop() { super.onStop(); haupt.postDelayed(lassLos, 3 * 60000); }

    // ---------- Verbinden mit dem PC ----------
    private void verbinde() {
        if (allein()) { starteAllein(); return; }
        final String adresse = merk.getString("adresse", "");
        if (adresse.isEmpty()) { zeigeSuche(); return; }
        new Thread() { @Override public void run() {
            final boolean da = Funk.antwortet(adresse);
            haupt.post(new Runnable() { @Override public void run() { if (isFinishing() || allein()) return; if (da) oeffne(adresse); else zeigeSuche(); } });
        } }.start();
    }
    /** Gewechselt wird erst, wenn der PC antwortet. Den vom letzten Mal nimmt sie gleich wieder. */
    private void zumPc() {
        final String adresse = merk.getString("adresse", ""); if (adresse.isEmpty()) { zeigeSuche(); return; }
        new Thread() { @Override public void run() {
            final boolean da = Funk.antwortet(adresse);
            haupt.post(new Runnable() { @Override public void run() { if (isFinishing() || !allein()) return; if (da) nimmPc(adresse); else zeigeSuche(); } });
        } }.start();
    }
    private void oeffne(String adresse) { suchlauf++; startlauf++; sucht = false; host = adresse; web.loadUrl("http://" + adresse + (fernseher ? "/tv" : "/")); }
    private void zeigeSuche() { host = ""; sucht = true; zeigeWarten(false); web.loadUrl(LOKAL); }
    private void suche(final int ms) {
        final int lauf = ++suchlauf; final String id = merk.getString("id", ""), name = merk.getString("name", "");
        if (ms < 10000) js("suche(" + JSONObject.quote(name) + "," + !merk.getString("macs", "").isEmpty() + ")");
        new Thread() { @Override public void run() {
            final List<JSONObject> alle = Funk.suche(ms, new Funk.Treffer() { @Override public void gefunden(final List<JSONObject> l) { haupt.post(new Runnable() { @Override public void run() {
                if (lauf != suchlauf || !host.isEmpty()) return;
                // Die eigene Zentrale unter der gemerkten Adresse: gleich hinein. Alles andere entscheidet der Mensch.
                for (JSONObject j : l) if (!id.isEmpty() && id.equals(j.optString("id")) && j.optString("adresse").equals(merk.getString("adresse", ""))) { nimmPc(j.optString("adresse")); return; }
                js("gefunden(" + new JSONArray(l) + ")");
            } }); } });
            haupt.post(new Runnable() { @Override public void run() { if (lauf == suchlauf && host.isEmpty()) js("fertig(" + alle.size() + ")"); } });
        } }.start();
    }
    private void pruefe(String eingabe) {
        final String adresse = eingabe.matches(".*:\\d{1,5}") ? eingabe : eingabe + ":8440";
        if (!adresse.matches("[A-Za-z0-9.\\-]{1,253}:\\d{1,5}")) { sag("Das ist keine Adresse."); return; }
        new Thread() { @Override public void run() {
            final boolean da = Funk.antwortet(adresse);
            haupt.post(new Runnable() { @Override public void run() { if (isFinishing()) return; if (da) nimmPc(adresse); else if (host.isEmpty()) { suchlauf++; js("meldung(" + JSONObject.quote("Unter " + adresse + " antwortet keine Zentrale. Stimmt die Adresse, und sind beide im selben WLAN?") + ")"); } } });
        } }.start();
    }
    private void sag(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

    // ---------- Aufträge der Seite ----------
    private void auftrag(Uri u, boolean lokal) {
        String was = String.valueOf(u.getHost());
        if (was.equals("sprich") && !lokal) sprich();
        else if (was.equals("pc") && !lokal) zumPc();
        else if (was.equals("allein")) { String c = u.getQueryParameter("code"); if (c != null && c.matches("[0-9a-f]{8,64}") && !lokal) umzug = host + "/" + c; wechsle("allein"); }
        else if (was.equals("dateien") && !lokal) {
            ArrayList<String> fehlt = new ArrayList<String>();
            for (String p : Build.VERSION.SDK_INT >= 33 ? new String[]{"android.permission.READ_MEDIA_AUDIO", "android.permission.READ_MEDIA_VIDEO"} : new String[]{"android.permission.READ_EXTERNAL_STORAGE"}) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) fehlt.add(p);
            if (fehlt.isEmpty()) js("window.zentraleDateien&&zentraleDateien(true)"); else requestPermissions(fehlt.toArray(new String[0]), DATEIEN);
        }
        else if (was.equals("meldungen") && !lokal) { if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, MELDUNGEN); }
        else if (was.equals("merke") && !lokal) {
            if (allein()) { CookieManager.getInstance().flush(); return; }
            SharedPreferences.Editor e = merk.edit().putString("adresse", host);
            String name = u.getQueryParameter("name"), mac = u.getQueryParameter("mac"), id = u.getQueryParameter("id");
            if (name != null) e.putString("name", name); if (mac != null) e.putString("macs", mac); if (id != null) e.putString("id", id); e.apply();
            CookieManager.getInstance().flush(); // sonst ist die Anmeldung weg, wenn Android die App gleich danach beendet
        }
        else if (was.equals("suche")) { if (lokal) suche(6000); else zeigeSuche(); }
        else if (was.equals("oeffne") && lokal) { String a = u.getQueryParameter("adresse"); if (a != null) pruefe(a); }
        else if (was.equals("wecke") && lokal) { final String m = merk.getString("macs", ""); new Thread() { @Override public void run() { Funk.wecke(m); } }.start(); js("geweckt()"); suche(90000); }
    }
    private void sprich() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM).putExtra(RecognizerIntent.EXTRA_LANGUAGE, "de-DE").putExtra(RecognizerIntent.EXTRA_PROMPT, "Was soll passieren?");
        try { startActivityForResult(i, SPRECHEN); } catch (ActivityNotFoundException e) { sag("Auf diesem Handy fehlt eine Spracheingabe, zum Beispiel die Google-App."); }
    }
    @Override public void onRequestPermissionsResult(int nr, String[] was, int[] wie) {
        boolean eins = false; for (int w : wie) eins |= w == PackageManager.PERMISSION_GRANTED;
        if (nr == DATEIEN && wie.length > 0) js("window.zentraleDateien&&zentraleDateien(" + eins + ")");
    }
    @Override protected void onActivityResult(int nr, int ergebnis, Intent d) {
        super.onActivityResult(nr, ergebnis, d); if (nr != SPRECHEN || ergebnis != RESULT_OK || d == null) return;
        ArrayList<String> l = d.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (l != null && !l.isEmpty() && !host.isEmpty()) js("window.zentraleGehoert&&zentraleGehoert(" + JSONObject.quote(l.get(0)) + ")");
    }

    @Override public void onBackPressed() {
        if (vollbild != null) { web.getWebChromeClient().onHideCustomView(); return; }
        if (sucht && allein() && startFehler == null) { starteAllein(); return; }
        if (host.isEmpty()) { super.onBackPressed(); return; }
        web.evaluateJavascript("!!(window.zentraleZurueck&&zentraleZurueck())", new ValueCallback<String>() { @Override public void onReceiveValue(String r) { if (!"true".equals(r)) moveTaskToBack(true); } });
    }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { suchlauf++; startlauf++; haupt.removeCallbacks(lassLos); loese(); rahmen.removeAllViews(); web.destroy(); super.onDestroy(); }

    private final class Seiten extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl(); String art = String.valueOf(u.getScheme()), jetzt = String.valueOf(v.getUrl());
            boolean lokal = jetzt.equals(LOKAL), zentrale = !host.isEmpty() && jetzt.startsWith("http://" + host + "/");
            if (art.equals("zentrale-app")) { if (r.isForMainFrame() && (lokal || zentrale)) auftrag(u, lokal); return true; }
            boolean netz = art.equals("http") || art.equals("https");
            if (!r.isForMainFrame()) return !netz;
            if (netz && host.equals(u.getAuthority())) return false;
            // Alles, was nicht zur Zentrale gehört, macht der Browser auf (zum Beispiel die Anmeldung bei Amazon)
            if (netz) try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { sag("Kein Browser gefunden."); }
            return true;
        }
        @Override public void onPageFinished(WebView v, String url) { if (url.equals(LOKAL) && host.isEmpty()) { if (startFehler != null) { js("fehler(" + JSONObject.quote(startFehler) + ")"); startFehler = null; } else suche(6000); } else if (!host.isEmpty() && url.startsWith("http://" + host)) { zeigeWarten(false); haupt.postDelayed(new Runnable() { @Override public void run() { erledige(); } }, 600); } }
        /** Android beendet den Browser-Teil bei wenig Speicher. Ohne das hier ginge die ganze App mit zu. */
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            Log.w("Zentrale", "Browser-Teil beendet, abgestürzt: " + d.didCrash());
            if (v != web || isFinishing()) return true;
            suchlauf++; startlauf++; rahmen.removeAllViews(); warten = null; vollbild = null; vollbildEnde = null; web.destroy(); baueWeb();
            long jetzt = System.currentTimeMillis(); boolean oft = jetzt - letzterAusfall < 10000; letzterAusfall = jetzt;
            if (oft) zeigeSuche(); else verbinde();
            return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError f) { if (r.isForMainFrame() && !host.isEmpty()) { if (allein() && gebunden) starteAllein(); else zeigeSuche(); } }
    }
    private final class Rahmen extends WebChromeClient {
        @Override public void onShowCustomView(View v, CustomViewCallback ende) {
            if (vollbild != null) { ende.onCustomViewHidden(); return; }
            vollbild = v; vollbildEnde = ende; rahmen.addView(v, voll()); web.setVisibility(View.GONE);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
        @Override public void onHideCustomView() {
            if (vollbild == null) return;
            rahmen.removeView(vollbild); vollbild = null; web.setVisibility(View.VISIBLE); getWindow().getDecorView().setSystemUiVisibility(0);
            if (vollbildEnde != null) vollbildEnde.onCustomViewHidden(); vollbildEnde = null;
        }
    }
}
