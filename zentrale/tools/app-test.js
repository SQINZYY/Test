'use strict';
/* Bedient die Android-App in einem Emulator, die Zentrale mit nachgemachten Geräten läuft daneben: node app-test.js <Zentrale.apk> */
const { execFile } = require('node:child_process'), starte = require('./vorschau.js');
let schlecht = 0; const pause = ms => new Promise(r => setTimeout(r, ms)), 
  // Nicht blockierend: Die Zentrale läuft im selben Prozess und muss der App währenddessen antworten
  adb = (...a) => new Promise((gut, nicht) => execFile('adb', a, { encoding: 'utf8', timeout: 60000, maxBuffer: 2e7 }, (e, aus) => (e ? nicht(e) : gut(aus)))), sh = (...a) => adb('shell', ...a);
// GitHub zeigt je Schritt nur zehn Hinweise. Darum kommt am Ende alles in einem.
const zeilen = [], sag = (art, t, x) => { const z = `${t}: ${String(x).slice(0, art === 'error' ? 9000 : 1800)}`; zeilen.push(z); console.log(z); if (art === 'error') console.log(`::error title=${t}::${z.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`); }, bericht = () => console.log(`::notice title=${process.env.TITEL || 'App'}::${zeilen.join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`), ok = (t, w, x = '-') => { if (!w) schlecht++; sag(w ? 'notice' : 'error', (w ? 'OK ' : 'NEIN ') + t, x); };
const baum = async () => { try { await sh('uiautomator', 'dump', '/sdcard/b.xml'); return (await sh('cat', '/sdcard/b.xml')).replace(/&quot;/g, '"').replace(/&#10;/g, ' '); } catch { return ''; } };
const texte = b => [...b.matchAll(/(?:text|content-desc)="([^"]+)"/g)].map(m => m[1]).join(' | ');
const mitte = (b, re) => { for (const k of b.match(/<node [^>]*>/g) || []) { const t = /text="([^"]*)"/.exec(k)[1] + ' ' + (/content-desc="([^"]*)"/.exec(k) || ['', ''])[1] + ' ' + (/hint="([^"]*)"/.exec(k) || ['', ''])[1] + ' ' + (/class="([^"]*)"/.exec(k) || ['', ''])[1], g = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(k); if (re.test(t) && g && +g[3] > +g[1] && +g[4] > +g[2]) return [(+g[1] + +g[3]) / 2, (+g[2] + +g[4]) / 2].map(Math.round).map(String); } return null; };
const siehe = async (re, ms = 20000) => { const e = Date.now() + ms; let b = ''; do { b = await baum(); if (re.test(texte(b))) return b; await pause(500); } while (Date.now() < e); return ''; };
const tipp = async (re, b) => {
  // Während die Tastatur auf- oder zugeht, stimmen die Maße kurz nicht: noch einmal hinsehen
  let m = b && mitte(b, re); for (let i = 0; !m && i < 8; i++) { await pause(700); m = mitte(b = await baum(), re); }
  if (!m) { await foto('fehlt'); throw new Error('Nicht gefunden: ' + re + ' in ' + (b.match(/<node [^>]*>/g) || []).filter(k => /webkit|EditText|WebView|Button/.test(k)).map(k => k.replace(/ (?:index|package|checkable|checked|clickable|enabled|focusable|scrollable|long-clickable|password|selected)="[^"]*"/g, '')).join('\n').slice(0, 3000)); }
  await sh('input', 'tap', ...m); await pause(700);
};
let nr = 0; const foto = async name => { try { await sh('screencap', '-p', '/sdcard/b.png'); await adb('pull', '/sdcard/b.png', `${process.env.BILDER || '.'}/${String(++nr).padStart(2, '0')}-${name}.png`); } catch { /* nur zur Ansicht */ } };
(async () => {
  const v = await starte({ port: 8440 }), P = 'de.zentrale.app', auf = P + '/.MainActivity'; await adb('install', '-r', process.argv[2]); await adb('logcat', '-c');
  await sh('am', 'start', '-W', '-n', auf); let b = await siehe(/suche deine Zentrale|Nichts gefunden|Noch einmal/i, 40000); ok('App startet und sucht die Zentrale', b, texte(b).slice(0, 500)); b = await siehe(/Noch einmal suchen/, 25000); ok('Ohne Fund erklärt sie, was zu tun ist', b, texte(b).slice(0, 700)); await foto('suche');
  await tipp(/EditText/, b); await sh('input', 'text', '10.0.2.2:1'); await sh('input', 'keyevent', '66'); b = await siehe(/Keine Antwort/, 15000); ok('Falsche Adresse wird erklärt', b, texte(b || await baum()).slice(0, 400));
  await tipp(/EditText/, b); for (let i = 0; i < 12; i++) await sh('input', 'keyevent', '67'); await sh('input', 'text', '10.0.2.2'); await sh('input', 'keyevent', '66'); b = await siehe(/PIN ein|6-stellige/, 25000); ok('Adresse von Hand führt zur PIN', b, texte(b || await baum()).slice(0, 500)); await foto('pin'); await tipp(/EditText/, b); await sh('input', 'text', v.hub.konf.pin); await sh('input', 'keyevent', '66');
  b = await siehe(/Filmabend/, 25000); ok('Mit der PIN ist die Oberfläche da', b, texte(b || await baum()).slice(0, 700)); await foto('zimmer');
  await sh('am', 'start', '-W', '-a', 'android.intent.action.SEND', '-t', 'text/plain', '--es', 'android.intent.extra.TEXT', 'https://youtu.be/dQw4w9WgXcQ', '-n', auf); b = await siehe(/Wo abspielen/, 15000); ok('Geteilter Link fragt, wo er laufen soll', b, texte(b || await baum()).slice(0, 500)); await foto('teilen');
  await sh('input', 'keyevent', '4'); await pause(1200); b = await baum(); ok('Zurück-Taste schließt erst das Blatt', !/Wo abspielen/.test(texte(b)) && /Filmabend/.test(texte(b)), texte(b).slice(0, 300)); await sh('input', 'keyevent', '4'); await pause(1500); ok('… und dann die App', !/Filmabend/.test(texte(await baum())));
  const starteApp = () => sh('am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-n', auf);
  // Was Android rund um einen Start protokolliert, ohne das übliche Rauschen
  const ablauf = async n => (await adb('logcat', '-d', '-v', 'time')).split('\n').filter(z => (z.includes(P) || /chromium|AwBrowser|cr_|WebView|libc +\(|F\/DEBUG|lowmemory|am_|Zentrale/.test(z)) && !/uiautomator|AccessibilityNode|BackupManager|AppsFilter|PackageManager/.test(z)).slice(-n).map(z => z.slice(6, 330)).join('\n');
  const vorn = async () => { const t = await sh('dumpsys', 'activity', 'activities').catch(() => ''); return (/(?:topResumedActivity|mResumedActivity)[^\n]*? ([\w.]+\/[\w.]+)/.exec(t) || ['', '?'])[1]; };
  await starteApp(); b = await siehe(/Filmabend/, 25000); ok('Nach „Zurück“ wieder angetippt: sofort wieder da', b, b ? '-' : texte(await baum()).slice(0, 200) + '\n' + await ablauf(25));
  // Der Alltagsfall gleich sechsmal: App ganz beendet, PC an, antippen
  const male = []; let play = 0; while (male.length < 6) {
    await sh('am', 'force-stop', P); await pause(1000); await adb('logcat', '-c'); await starteApp(); b = await siehe(/Filmabend/, 20000); await pause(1500); const oben = await vorn(), da = b && oben.startsWith(P + '/'); if (da) { male.push('da'); continue; }
    const a = await ablauf(400), grund = a.split('\n').filter(z => /Browser-Teil|has died|Killing|Force finishing|F\/libc|F\/DEBUG|F\/chromium|crash/i.test(z)).slice(0, 6).join(' || ');
    // Starten sich die Google-Play-Dienste neu (im frischen Emulator üblich), beendet Android jede App mit, die sie gerade benutzt. Dafür kann die App nichts: diesen Start wiederholen
    if (/Killing \d+:de\.zentrale\.app.*in dying proc com\.google\.android\.gms/.test(a) && play++ < 3) { sag('notice', 'Play-Dienste starteten neu, Start wiederholt', grund); continue; }
    await foto('neustart'); male.push(`WEG · vorn ${oben} · ${texte(await baum()).slice(0, 250)} · ${grund || 'nichts Auffälliges'}`);
  }
  ok('Sechsmal ganz neu gestartet, sechsmal gleich verbunden', male.every(z => z === 'da'), male.join('\n'));
  await sh('am', 'force-stop', P); v.server.ende(); await pause(1500); await sh('am', 'start', '-W', '-n', auf); b = await siehe(/antwortet nicht/, 25000); ok('Ist der PC aus, sagt sie das und bietet Aufwecken an', b && /aufwecken/.test(texte(b)), texte(b || await baum()).slice(0, 500));
  const log = await adb('logcat', '-d', '-v', 'brief', 'AndroidRuntime:E', '*:S'); ok('Kein Absturz im Protokoll', !/Process: de\.zentrale\.app/.test(log), log.slice(0, 2500));  bericht(); process.exit(schlecht ? 1 : 0);
})().catch(async e => { sag('error', 'Abbruch', e.stack); await foto('abbruch'); try { sag('notice', 'Protokoll', await adb('logcat', '-d', '-t', '60', 'AndroidRuntime:E', 'chromium:I', '*:S')); } catch { /* egal */ } bericht(); process.exit(1); });
