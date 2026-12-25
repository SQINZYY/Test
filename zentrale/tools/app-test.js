'use strict';
/* Bedient die Android-App in einem Emulator, die Zentrale mit nachgemachten Geräten läuft daneben: node app-test.js <Zentrale.apk> */
const { execFileSync } = require('node:child_process'), starte = require('./vorschau.js');
let schlecht = 0; const pause = ms => new Promise(r => setTimeout(r, ms)), adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }), sh = (...a) => adb('shell', ...a);
const sag = (art, t, x) => console.log(`::${art} title=${t}::${String(x).replace(/%/g, '%25').replace(/\r?\n/g, '%0A').slice(0, 3000)}`), ok = (t, w, x = '-') => { if (!w) schlecht++; sag(w ? 'notice' : 'error', (w ? 'OK ' : 'NEIN ') + t, x); };
const baum = () => { try { sh('uiautomator', 'dump', '/sdcard/b.xml'); return sh('cat', '/sdcard/b.xml').replace(/&quot;/g, '"').replace(/&#10;/g, ' '); } catch { return ''; } };
const texte = b => [...b.matchAll(/(?:text|content-desc)="([^"]+)"/g)].map(m => m[1]).join(' | ');
const mitte = (b, re) => { for (const k of b.match(/<node [^>]*>/g) || []) { const t = /text="([^"]*)"/.exec(k)[1] + ' ' + (/content-desc="([^"]*)"/.exec(k) || ['', ''])[1] + ' ' + (/hint="([^"]*)"/.exec(k) || ['', ''])[1] + ' ' + (/class="([^"]*)"/.exec(k) || ['', ''])[1], g = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(k); if (re.test(t) && g && g[3] > g[1] && g[4] > g[2]) return [(+g[1] + +g[3]) / 2, (+g[2] + +g[4]) / 2].map(Math.round).map(String); } return null; };
const siehe = async (re, ms = 20000) => { const e = Date.now() + ms; let b = ''; do { b = baum(); if (re.test(texte(b))) return b; await pause(500); } while (Date.now() < e); return ''; };
const tipp = async (re, b) => { const m = mitte(b || baum(), re); if (!m) throw new Error('Nicht gefunden: ' + re + ' in ' + texte(baum()).slice(0, 700)); sh('input', 'tap', ...m); await pause(700); };
(async () => {
  const v = await starte({ port: 8440 }), P = 'de.zentrale.app', auf = P + '/.MainActivity'; adb('install', '-r', process.argv[2]); adb('logcat', '-c');
  sh('am', 'start', '-W', '-n', auf); let b = await siehe(/suche deine Zentrale|Nichts gefunden|Noch einmal/i, 40000); ok('App startet und sucht die Zentrale', b, texte(b).slice(0, 500)); b = await siehe(/Noch einmal suchen/, 25000); ok('Ohne Fund erklärt sie, was zu tun ist', b, texte(b).slice(0, 700));
  await tipp(/EditText/, b); sh('input', 'text', '10.0.2.2'); sh('input', 'keyevent', '66'); b = await siehe(/PIN ein|6-stellige/, 25000); ok('Adresse von Hand führt zur PIN', b, texte(b || baum()).slice(0, 500)); await tipp(/EditText/, b); sh('input', 'text', v.hub.konf.pin); sh('input', 'keyevent', '66');
  b = await siehe(/Filmabend/, 25000); ok('Mit der PIN ist die Oberfläche da', b, texte(b || baum()).slice(0, 700));
  sh('am', 'start', '-W', '-a', 'android.intent.action.SEND', '-t', 'text/plain', '--es', 'android.intent.extra.TEXT', 'https://youtu.be/dQw4w9WgXcQ', '-n', auf); b = await siehe(/Wo abspielen/, 15000); ok('Geteilter Link fragt, wo er laufen soll', b, texte(b || baum()).slice(0, 500));
  sh('input', 'keyevent', '4'); await pause(1200); b = baum(); ok('Zurück-Taste schließt erst das Blatt', !/Wo abspielen/.test(texte(b)) && /Filmabend/.test(texte(b)), texte(b).slice(0, 300)); sh('input', 'keyevent', '4'); await pause(1500); ok('… und dann die App', !/Filmabend/.test(texte(baum())));
  sh('am', 'force-stop', P); sh('am', 'start', '-W', '-n', auf); b = await siehe(/Filmabend/, 25000); ok('Beim nächsten Start ist sie gleich verbunden', b, texte(b || baum()).slice(0, 300));
  sh('am', 'force-stop', P); v.server.ende(); await pause(500); sh('am', 'start', '-W', '-n', auf); b = await siehe(/antwortet nicht/, 25000); ok('Ist der PC aus, sagt sie das und bietet Aufwecken an', b && /aufwecken/.test(texte(b)), texte(b || baum()).slice(0, 500));
  const log = adb('logcat', '-d', '-v', 'brief', 'AndroidRuntime:E', '*:S'); ok('Kein Absturz im Protokoll', !/FATAL/.test(log), log.slice(0, 2500)); process.exit(schlecht ? 1 : 0);
})().catch(e => { sag('error', 'Abbruch', e.stack); try { sag('notice', 'Protokoll', adb('logcat', '-d', '-t', '60', 'AndroidRuntime:E', 'chromium:I', '*:S')); } catch { /* egal */ } process.exit(1); });
