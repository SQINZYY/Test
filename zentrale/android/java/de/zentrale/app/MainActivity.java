package de.zentrale.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognizerIntent;
import android.util.Log;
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
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Zeigt die Oberfläche, die die Zentrale am PC ausliefert. Die App selbst findet den PC im WLAN, weckt ihn auf,
 * nimmt Geteiltes aus anderen Apps an und reicht die Spracheingabe des Handys weiter.
 * Die Seite spricht über Adressen wie zentrale-app://sprich mit der App. Eine JavaScript-Schnittstelle gibt es absichtlich nicht.
 */
public class MainActivity extends Activity {
    private static final String LOKAL = "file:///android_asset/verbinden.html";
    private static final int SPRECHEN = 7;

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

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        merk = getSharedPreferences("zentrale", MODE_PRIVATE);
        rahmen = new FrameLayout(this); rahmen.setBackgroundColor(0xFF1B1517); setContentView(rahmen);
        baueWeb();
        nimmAn(getIntent());
        verbinde();
    }
    private void baueWeb() {
        web = new WebView(this); web.setBackgroundColor(0xFF1B1517); rahmen.addView(web, voll());
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setSupportMultipleWindows(false); s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " ZentraleApp/1.0");
        web.setWebViewClient(new Seiten()); web.setWebChromeClient(new Rahmen());
    }
    private static FrameLayout.LayoutParams voll() { return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT); }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); nimmAn(i); if (!host.isEmpty()) erledige(); }
    private void nimmAn(Intent i) {
        if (i == null) return;
        if (Intent.ACTION_SEND.equals(i.getAction())) { CharSequence t = i.getCharSequenceExtra(Intent.EXTRA_TEXT); if (t != null && t.length() > 0) geteilt = t.length() > 2000 ? t.toString().substring(0, 2000) : t.toString(); }
        else if ("de.zentrale.app.SPRECHEN".equals(i.getAction())) gleichSprechen = true;
        i.setAction(Intent.ACTION_MAIN); // beim Drehen oder Zurückkommen nicht noch einmal
    }
    /** Was aus anderen Apps oder vom Kurzbefehl kam, sobald die Oberfläche da ist */
    private void erledige() {
        if (geteilt != null) { js("location.hash=" + JSONObject.quote("teilen=" + Uri.encode(geteilt))); geteilt = null; }
        if (gleichSprechen) { gleichSprechen = false; sprich(); }
    }
    private void js(String code) { web.evaluateJavascript(code, null); }

    // ---------- Verbinden ----------
    private void verbinde() {
        final String adresse = merk.getString("adresse", "");
        if (adresse.isEmpty()) { zeigeSuche(); return; }
        new Thread() { @Override public void run() {
            final boolean da = Funk.antwortet(adresse);
            haupt.post(new Runnable() { @Override public void run() { if (isFinishing()) return; if (da) oeffne(adresse); else zeigeSuche(); } });
        } }.start();
    }
    private void oeffne(String adresse) { suchlauf++; host = adresse; web.loadUrl("http://" + adresse + "/"); }
    private void zeigeSuche() { host = ""; web.loadUrl(LOKAL); }
    private void suche(final int ms) {
        final int lauf = ++suchlauf; final String id = merk.getString("id", ""), name = merk.getString("name", "");
        if (ms < 10000) js("suche(" + JSONObject.quote(name) + "," + !merk.getString("macs", "").isEmpty() + ")");
        new Thread() { @Override public void run() {
            final List<JSONObject> alle = Funk.suche(ms, new Funk.Treffer() { @Override public void gefunden(final List<JSONObject> l) { haupt.post(new Runnable() { @Override public void run() {
                if (lauf != suchlauf || !host.isEmpty()) return;
                // Die eigene Zentrale unter der gemerkten Adresse: gleich hinein. Alles andere entscheidet der Mensch.
                for (JSONObject j : l) if (!id.isEmpty() && id.equals(j.optString("id")) && j.optString("adresse").equals(merk.getString("adresse", ""))) { oeffne(j.optString("adresse")); return; }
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
            haupt.post(new Runnable() { @Override public void run() { if (isFinishing()) return; if (da) { merk.edit().putString("adresse", adresse).apply(); oeffne(adresse); } else if (host.isEmpty()) { suchlauf++; js("meldung(" + JSONObject.quote("Unter " + adresse + " antwortet keine Zentrale. Stimmt die Adresse, und sind Handy und PC im selben WLAN?") + ")"); } } });
        } }.start();
    }
    private void sag(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

    // ---------- Aufträge der Seite ----------
    private void auftrag(Uri u, boolean lokal) {
        String was = String.valueOf(u.getHost());
        if (was.equals("sprich") && !lokal) sprich();
        else if (was.equals("merke") && !lokal) {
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
    @Override protected void onActivityResult(int nr, int ergebnis, Intent d) {
        super.onActivityResult(nr, ergebnis, d); if (nr != SPRECHEN || ergebnis != RESULT_OK || d == null) return;
        ArrayList<String> l = d.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (l != null && !l.isEmpty() && !host.isEmpty()) js("window.zentraleGehoert&&zentraleGehoert(" + JSONObject.quote(l.get(0)) + ")");
    }

    @Override public void onBackPressed() {
        if (vollbild != null) { web.getWebChromeClient().onHideCustomView(); return; }
        if (host.isEmpty()) { super.onBackPressed(); return; }
        web.evaluateJavascript("!!(window.zentraleZurueck&&zentraleZurueck())", new ValueCallback<String>() { @Override public void onReceiveValue(String r) { if (!"true".equals(r)) moveTaskToBack(true); } });
    }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { suchlauf++; rahmen.removeAllViews(); web.destroy(); super.onDestroy(); }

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
        @Override public void onPageFinished(WebView v, String url) { if (url.equals(LOKAL) && host.isEmpty()) suche(6000); else if (!host.isEmpty() && url.startsWith("http://" + host)) haupt.postDelayed(new Runnable() { @Override public void run() { erledige(); } }, 600); }
        /** Android beendet den Browser-Teil bei wenig Speicher. Ohne das hier ginge die ganze App mit zu. */
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            Log.w("Zentrale", "Browser-Teil beendet, abgestürzt: " + d.didCrash());
            if (v != web || isFinishing()) return true;
            suchlauf++; rahmen.removeAllViews(); vollbild = null; vollbildEnde = null; web.destroy(); baueWeb();
            long jetzt = System.currentTimeMillis(); boolean oft = jetzt - letzterAusfall < 10000; letzterAusfall = jetzt;
            if (oft) zeigeSuche(); else verbinde();
            return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError f) { if (r.isForMainFrame() && !host.isEmpty()) zeigeSuche(); }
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
