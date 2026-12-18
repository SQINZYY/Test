// Oberflächentest der App (assets/www) gegen den DevHost (PC-Teil mit Schein-Player).
// Die Java-Brücke "Android" wird hier nachgebildet; HTTP läuft über Node zum DevHost.
// Aufruf: node couchremote/tools/uitest.js [screenshot-ordner]
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WWW = path.join(ROOT, 'app', 'assets', 'www');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'couchremote-ui');
const PORT = 18765, DPORT = 18766, PIN = '4711';
const HOST = 'https://appassets.androidplatform.net';
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0;
function check(cond, text) {
  console.log((cond ? 'OK   ' : 'FAIL ') + text);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpReq(method, host, port, p, body, pin, timeout) {
  return new Promise((resolve) => {
    const headers = { 'Content-Type': 'application/json' };
    if (pin) headers['X-Pin'] = pin;
    if (body) headers['Content-Length'] = Buffer.byteLength(body);
    const req = http.request({ host, port, path: p, method, headers, timeout: timeout || 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks), type: res.headers['content-type'] }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 0, body: Buffer.from('') }));
    if (body) req.write(body);
    req.end();
  });
}

function startHost(tmp) {
  const dll = path.join(ROOT, 'pc', 'DevHost', 'bin', 'Debug', 'net8.0', 'CouchRemote.DevHost.dll');
  const args = [dll, 'serve', '--config-dir', tmp, '--port', String(PORT), '--discovery-port', String(DPORT),
    '--pin', PIN, '--name', 'Wohnzimmer-PC', '--fake-shazam'];
  if (process.env.THUMB) args.push('--thumb', process.env.THUMB);
  if (process.env.AUDIO) args.push('--audio', process.env.AUDIO);
  const proc = spawn('dotnet', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const log = [];
  return new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => {
      const s = d.toString();
      log.push(s);
      if (s.includes('READY')) resolve({ proc, log });
    });
    proc.on('exit', (c) => reject(new Error('DevHost beendet: ' + c)));
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-ui-'));
  const host = await startHost(tmp);
  const api = (method, p, body) => httpReq(method, '127.0.0.1', PORT, p, body ? JSON.stringify(body) : null, PIN)
    .then((r) => JSON.parse(r.body.toString() || '{}'));

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: Number(process.env.DSF || 1), hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // ---- Nachbildung der Java-Brücke
  let server = null; // {host, port, pin, name, id}
  const calls = [];
  await page.exposeFunction('__nodeBridge', async (fn, args) => {
    calls.push([fn].concat(args));
    switch (fn) {
      case 'request': {
        if (!server) return [0, ''];
        const [method, p, body, timeout] = args;
        const r = await httpReq(method, server.host, server.port, p, body || null, server.pin, timeout);
        return [r.status, r.body.toString()];
      }
      case 'testConnection': {
        const [h, port, pin] = args;
        const r = await httpReq('GET', h, port, '/api/state', null, pin, 4000);
        return [r.status, r.body.toString()];
      }
      case 'hello': {
        const [h, port] = args;
        const r = await httpReq('GET', h, port, '/api/hello', null, null, 2500);
        if (r.status !== 200) return [0, ''];
        const o = JSON.parse(r.body.toString());
        o.host = h; o.port = port;
        return [200, JSON.stringify(o)];
      }
      case 'discover': {
        const r = await httpReq('GET', '127.0.0.1', PORT, '/api/hello', null, null, 2500);
        if (r.status !== 200) return [200, '[]'];
        const o = JSON.parse(r.body.toString());
        o.host = '127.0.0.1'; o.port = PORT;
        await sleep(400);
        return [200, JSON.stringify([o])];
      }
      case 'setServer': server = { host: args[0], port: args[1], pin: args[2], name: args[3], id: args[4] }; return null;
      case 'clearServer': server = null; return null;
      case 'getServer': return JSON.stringify(server ? { host: server.host, port: server.port, pin: server.pin, name: server.name, id: server.id } : {});
      default: return null;
    }
  });
  await page.addInitScript(() => {
    const call = (fn, args) => window.__nodeBridge(fn, args);
    const async = (fn) => function (id) {
      const args = Array.prototype.slice.call(arguments, 1);
      call(fn, args).then((r) => window.__cb(id, r[0], r[1]));
    };
    let serverJson = localStorage.getItem('shim.server') || '{}'; // wie SharedPreferences
    window.__calls = [];
    const rec = (name) => function () { window.__calls.push([name].concat(Array.prototype.slice.call(arguments))); };
    window.Android = {
      request: async('request'), testConnection: async('testConnection'), hello: async('hello'), discover: async('discover'),
      getServer: () => serverJson,
      setServer: (h, p, pin, name, id) => { serverJson = JSON.stringify({ host: h, port: p, pin: pin, name: name, id: id }); localStorage.setItem('shim.server', serverJson); call('setServer', [h, p, pin, name, id]); },
      clearServer: () => { serverJson = '{}'; localStorage.removeItem('shim.server'); call('clearServer', []); },
      thumbUrl: (id) => '/pc/thumb?id=' + encodeURIComponent(id),
      getSettings: () => JSON.stringify({ volumeKeys: true, notification: false, keepScreenOn: false, version: '1.0.0' }),
      setSetting: rec('setSetting'), openUrl: rec('openUrl'), openShazam: rec('openShazam'), copy: rec('copy'),
      share: rec('share'), toast: rec('toast'), vibrate: rec('vibrate'),
    };
  });
  await page.route(HOST + '/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/pc/thumb')) {
      const r = await httpReq('GET', '127.0.0.1', PORT, '/api/thumb?id=' + url.searchParams.get('id'), null, PIN);
      return route.fulfill({ status: r.status, body: r.body, contentType: r.type });
    }
    const file = path.join(WWW, url.pathname.replace(/^\/www\//, ''));
    if (!file.startsWith(WWW) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(file)];
    route.fulfill({ status: 200, body: fs.readFileSync(file), contentType: type });
  });
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  const text = (sel) => page.locator(sel).innerText();
  const toastText = async () => (await page.locator('#toast.show').count()) ? text('#toast') : '';

  try {
    // ---------------------------------------------------------------- Verbinden
    await page.goto(HOST + '/www/index.html');
    await page.locator('.pc-item').first().waitFor({ timeout: 5000 });
    check((await text('.pc-item')).includes('Wohnzimmer-PC'), 'PC wird gefunden');
    await shot('01-verbinden');
    await page.locator('.pc-item').first().click();
    await page.locator('#pinInput').waitFor();
    await shot('02-pin');
    await page.locator('#pinInput').fill('0000');
    await page.locator('#pinInput').dispatchEvent('input');
    await page.waitForFunction(() => document.getElementById('pinError').textContent.includes('falsch'));
    check(true, 'Falsche PIN wird erkannt');
    await page.locator('#pinInput').fill(PIN);
    await page.locator('#pinInput').dispatchEvent('input');
    await page.locator('#main:not(.hidden)').waitFor({ timeout: 5000 });
    check(server && server.pin === PIN, 'Richtige PIN verbindet und speichert');

    // ---------------------------------------------------------------- Fernbedienung
    await page.waitForFunction(() => document.getElementById('title').textContent.includes('Nachtschicht'));
    check((await text('#subtitle')).includes('Google Chrome'), 'Untertitel zeigt App');
    check((await text('#pcName')) === 'Wohnzimmer-PC', 'PC-Name in Kopfzeile');
    if (process.env.THUMB) {
      await page.waitForFunction(() => { const i = document.getElementById('artImg'); return i.complete && i.naturalWidth > 0 && !i.classList.contains('hidden') && document.getElementById('artFallback').classList.contains('hidden'); }, null, { timeout: 4000 });
      check(true, 'Vorschaubild wird geladen');
    }
    const p1 = await text('#tPos');
    await sleep(1300);
    check((await text('#tPos')) !== p1, 'Zeit läuft weiter (' + p1 + ' → ' + (await text('#tPos')) + ')');
    await shot('03-steuerung');

    await page.locator('#btnPlay').click();
    await sleep(300);
    let st = await api('GET', '/api/state');
    check(st.media.status === 'paused', 'Play/Pause pausiert');
    check((await page.locator('#playIcon use').getAttribute('href')) === '#i-play', 'Symbol wechselt auf Play');
    const before = st.media.position;
    await page.locator('#btnFwd').click();
    await sleep(300);
    st = await api('GET', '/api/state');
    check(Math.abs(st.media.position - before - 10) < 0.6, 'Vorspulen +10 s (' + before + ' → ' + st.media.position + ')');
    await page.locator('#btnBack').click();
    await sleep(300);
    st = await api('GET', '/api/state');
    check(Math.abs(st.media.position - before) < 0.6, 'Zurückspulen −10 s');
    await page.locator('[data-seek="30"]').click();
    await sleep(300);
    st = await api('GET', '/api/state');
    check(Math.abs(st.media.position - before - 30) < 0.6, '+30 s');

    // Zeitleiste ziehen: 50 %
    await page.evaluate(() => {
      const s = document.getElementById('seek');
      s.value = 500;
      s.dispatchEvent(new Event('input'));
      s.dispatchEvent(new Event('change'));
    });
    await sleep(300);
    st = await api('GET', '/api/state');
    check(Math.abs(st.media.position - 1320) < 2, 'Zeitleiste springt auf die Hälfte (' + st.media.position + ')');

    // Lautstärke
    await page.evaluate(() => {
      const s = document.getElementById('vol');
      s.value = 62;
      s.dispatchEvent(new Event('input'));
      s.dispatchEvent(new Event('change'));
    });
    await sleep(400);
    st = await api('GET', '/api/state');
    check(Math.abs(st.volume.level - 0.62) < 0.011, 'Lautstärke 62 %');
    await page.locator('#btnMute').click();
    await sleep(300);
    st = await api('GET', '/api/state');
    check(st.volume.muted === true, 'Stumm schalten');
    await page.locator('#btnMute').click();
    await sleep(200);
    await page.evaluate(() => window.onVolumeKey(1));
    check((await text('#volPct')) === '66', 'Lautstärketaste aktualisiert Anzeige sofort');

    // Wiedergabe wählen
    await page.locator('#sessionChip').click();
    await page.locator('.sheet-item').first().waitFor();
    check((await page.locator('.sheet-item').count()) === 3, 'Auswahl zeigt Automatisch + 2 Wiedergaben');
    await shot('04-auswahl');
    await page.locator('.sheet-item', { hasText: 'Spotify' }).click();
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Sommerregen');
    check(true, 'Spotify gewählt → Titel „Sommerregen“');
    check(await page.locator('#art.square').count() === 1, 'Musik: quadratisches Cover');
    await shot('05-musik');
    await page.locator('#sessionChip').click();
    await page.locator('.sheet-item', { hasText: 'Automatisch' }).click();
    await page.waitForFunction(() => document.getElementById('title').textContent.includes('Nachtschicht'));
    check(true, 'Zurück auf Automatisch');

    // Intro überspringen (ohne Profil → Standard 85 s)
    await page.locator('#btnPlay').click(); // wieder abspielen
    await page.evaluate(() => { const s = document.getElementById('seek'); s.value = 10; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
    await sleep(300);
    const posA = (await api('GET', '/api/state')).media.position;
    await page.locator('#btnIntro').click();
    await sleep(500);
    const posB = (await api('GET', '/api/state')).media.position;
    check(posB - posA > 80 && posB - posA < 90, 'Intro-Taste ohne Profil spult ~85 s (' + posA.toFixed(1) + ' → ' + posB.toFixed(1) + ')');
    check((await toastText()).length > 0, 'Meldung nach Überspringen: „' + (await toastText()) + '“');

    // ---------------------------------------------------------------- Song-Erkennung
    await page.locator('#btnRecognize').click();
    await page.locator('.listening-big').waitFor();
    await sleep(700);
    await shot('06-hoert-zu');
    await page.locator('.result').waitFor({ timeout: 20000 });
    check((await text('.result h2')).length > 0, 'Song erkannt: ' + (await text('.result h2')) + ' – ' + (await text('.result .artist')));
    await shot('07-song');
    await page.locator('.links .spotify').click();
    const opened = await page.evaluate(() => window.__calls.filter((c) => c[0] === 'openUrl').map((c) => c[1]));
    check(opened.length === 1 && opened[0].includes('spotify'), 'Spotify-Link öffnet ' + opened[0]);
    check(await page.evaluate(() => window.onBack()) === true, 'Zurück-Taste schließt Blatt');
    check(!(await page.evaluate(() => window.CouchRemote.sheetOpen())), 'Blatt ist zu');

    await page.locator('.tabs [data-tab="songs"]').click();
    check((await page.locator('#history .song').count()) === 1, 'Verlauf enthält den Song');
    await shot('08-songs');

    // ---------------------------------------------------------------- Intro & Abspann
    await page.locator('.tabs [data-tab="skip"]').click();
    await page.waitForFunction(() => document.getElementById('skName').value.length > 0);
    check((await page.locator('#skName').inputValue()) === 'Nachtschicht', 'Serienname erkannt: ' + (await page.locator('#skName').inputValue()));
    await api('POST', '/api/control', { action: 'seek', position: 30 });
    await sleep(1200);
    await page.locator('[data-mark="introStart"]').click();
    await page.locator('#skProfileCard:not(.hidden)').waitFor({ timeout: 4000 });
    await api('POST', '/api/control', { action: 'seek', position: 95 });
    await sleep(1200);
    await page.locator('[data-mark="introEnd"]').click();
    await sleep(600);
    await api('POST', '/api/control', { action: 'seek', position: 2580 });
    await sleep(1200);
    await page.locator('[data-mark="creditsStart"]').click();
    await sleep(800);
    let prof = (await api('GET', '/api/profiles')).profiles[0];
    check(prof && Math.abs(prof.introStart - 30) < 2 && Math.abs(prof.introEnd - 95) < 2, 'Intro markiert: ' + (prof && prof.introStart) + '–' + (prof && prof.introEnd));
    check(prof && Math.abs(prof.creditsLength - 60) < 3, 'Abspann markiert: Länge ' + (prof && prof.creditsLength));
    const shownEnd = await page.locator('#skIntroEnd').inputValue();
    check(/^1:3[4-8]$/.test(shownEnd) && shownEnd === '1:' + Math.floor(prof.introEnd - 60), 'Formular zeigt Intro-Ende ' + shownEnd);
    await page.locator('label.toggle:has(#skAutoIntro)').click();
    await sleep(600);
    prof = (await api('GET', '/api/profiles')).profiles[0];
    check(prof.autoSkipIntro === true, 'Automatisch überspringen gespeichert');
    check(prof.creditsLength > 50 && prof.introEnd > 90, 'Schalter überschreibt keine markierten Zeiten');
    await page.locator('#skIntroEnd').fill('1:40');
    await page.locator('#skSave').click();
    await sleep(600);
    prof = (await api('GET', '/api/profiles')).profiles[0];
    check(prof.introEnd === 100, 'Zeit von Hand geändert: ' + prof.introEnd);
    await sleep(1200); // auch nach dem nächsten Abruf vom PC
    check((await page.locator('#skIntroEnd').inputValue()) === '1:40', 'Formular behält gespeicherte Zeit: ' + (await page.locator('#skIntroEnd').inputValue()));
    await page.waitForFunction(() => !document.getElementById('toast').classList.contains('show'), null, { timeout: 4000 }).catch(() => {});
    await sleep(300);
    await shot('09-intro');
    await page.locator('#skIntroEnd').fill('abc');
    await page.locator('#skSave').click();
    check((await toastText()).includes('Minuten'), 'Ungültige Zeit wird abgelehnt');
    check((await page.locator('#profiles .profile').count()) === 1, 'Profil in Liste');

    // Auto-Skip: ins Intro springen → PC springt selbst ans Ende
    await page.locator('.tabs [data-tab="remote"]').click();
    await api('POST', '/api/control', { action: 'seek', position: 40 });
    await sleep(1800);
    st = await api('GET', '/api/state');
    check(st.media.position >= 99, 'Intro automatisch übersprungen (Position ' + st.media.position.toFixed(1) + ')');
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('show'), null, { timeout: 3000 }).catch(() => {});
    check((await toastText()).includes('Intro'), 'Meldung „' + (await toastText()) + '“');

    // Abspann-Banner
    await api('POST', '/api/control', { action: 'seek', position: 2600 });
    await page.locator('#skipBanner:not(.hidden)').waitFor({ timeout: 4000 });
    check((await text('#skipBannerText')).includes('Abspann'), 'Banner „' + (await text('#skipBannerText')) + '“');
    await shot('10-abspann');
    await page.locator('#skipBanner').click();
    await page.waitForFunction(() => document.getElementById('title').textContent.includes('S02E06'), null, { timeout: 4000 });
    check(true, 'Abspann → nächste Folge (S02E06)');

    // ---------------------------------------------------------------- Mehr
    await page.locator('.tabs [data-tab="more"]').click();
    await page.locator('[data-key="f"]').click();
    await sleep(400);
    check(host.log.join('').includes('[Taste] f ×1'), 'Taste F wird am PC gedrückt');
    await page.locator('#seekStep [data-v="30"]').click();
    check((await text('#stepFwd')) === '30', 'Sprungweite 30 s');
    await page.locator('label.toggle:has(#setVolumeKeys)').click();
    const settings = await page.evaluate(() => window.__calls.filter((c) => c[0] === 'setSetting'));
    check(settings.length === 1 && settings[0][1] === 'volumeKeys' && settings[0][2] === false, 'Einstellung an Brücke');
    check((await text('#about')).includes('1.0.0'), 'Versionsanzeige: ' + (await text('#about')));
    await shot('11-mehr');

    // ---------------------------------------------------------------- Neu laden: bleibt verbunden
    await page.reload();
    await page.locator('#main:not(.hidden)').waitFor({ timeout: 4000 });
    check(true, 'Nach Neustart direkt verbunden');

    // ---------------------------------------------------------------- PC weg
    host.proc.kill();
    await page.locator('#offline:not(.hidden)').waitFor({ timeout: 6000 });
    check(true, 'Banner „Verbindung unterbrochen“');
    await shot('12-offline');
    await page.locator('.tabs [data-tab="more"]').click();
    await page.locator('#btnDisconnect').click();
    await page.locator('#connect:not(.hidden)').waitFor();
    check(server === null, 'Trennen löscht Server');
  } catch (e) {
    failures++;
    console.log('FAIL Ausnahme: ' + e.message);
    await shot('fehler').catch(() => {});
  }
  check(errors.length === 0, 'Keine JS-Fehler' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  try { host.proc.kill(); } catch (e) { /* schon beendet */ }
  console.log(failures ? failures + ' Fehler' : 'Alles OK');
  console.log('Bildschirmfotos: ' + SHOTS);
  process.exit(failures ? 1 : 0);
})();
