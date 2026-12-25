'use strict';
/* Die Zentrale direkt in der App: gleicher Kern, aber ohne PC, ohne Unicode-Tabellen und mit strengerem Zugang */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const H = path.join(__dirname, '..', '..', 'hub'), Hub = require(path.join(H, 'lib', 'hub.js')), Server = require(path.join(H, 'lib', 'server.js')), handy = require(path.join(H, 'lib', 'handy.js')), { BUCHSTABEN, textAus } = require(path.join(H, 'lib', 'util.js'));
const ordner = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zentrale-handy-')), warte = ms => new Promise(r => setTimeout(r, ms)), bis = async (f, ms = 8000) => { const e = Date.now() + ms; for (;;) { const w = await f(); if (w) return w; if (Date.now() > e) return w; await warte(50); } };
const post = (basis, name, d = {}, kopf = {}) => fetch(`${basis}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...kopf }, body: JSON.stringify(d) }).then(r => r.json());
const anmelden = async (basis, k) => { const r = await fetch(`${basis}/?k=${k}`, { redirect: 'manual' }); return { cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };

test('Kein Code im Kern braucht die Unicode-Tabellen, die Node für Android nicht hat', () => {
  const alle = [path.join(H, 'start.js'), ...fs.readdirSync(path.join(H, 'lib'), { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join(H, 'lib', f))]; assert.ok(alle.length > 10);
  for (const f of alle) { const ohne = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); assert.doesNotMatch(ohne, /\\p\{|\bIntl\b|new TextDecoder|localeCompare|toLocale/, path.basename(f)); }
  const b = new RegExp(`^[${BUCHSTABEN}]+$`); for (const w of ['Küche', 'Straße', 'Señor', 'Привет', 'Ελλάδα', '日本語', 'Büro2']) assert.match(w, b); for (const w of ['a b', 'a-b', 'x!', '„a“', '×', '÷', '…']) assert.doesNotMatch(w, b);
  assert.equal(textAus(Buffer.from('Küche €')), 'Küche €'); assert.equal(textAus(Buffer.from([0x4b, 0xfc, 0x63, 0x68, 0x65, 0x20, 0x80])), 'Küche €'); assert.equal(textAus(Buffer.from('\ufeffa')), 'a');
});

test('Startet ohne PC, meldet sich bei der App, lässt fremde Apps nicht hinein und endet sauber', async t => {
  const d = ordner(); fs.writeFileSync(path.join(d, 'netz.json'), JSON.stringify([{ name: 'wlan0', ip: '192.168.77.5', maske: '255.255.255.0' }]));
  const p = spawn(process.execPath, [path.join(H, 'start.js')], { env: { ...process.env, ZENTRALE_ORT: 'handy', ZENTRALE_DATEN: d, ZENTRALE_PORT: '18470', ZENTRALE_SUCHPORT: '18471', ZENTRALE_MEDIEN: path.join(d, 'Musik') }, stdio: 'ignore' }); t.after(() => { p.kill('SIGKILL'); fs.rmSync(d, { recursive: true, force: true }); });
  const l = await bis(() => { try { return JSON.parse(fs.readFileSync(path.join(d, 'laufend.json'))); } catch { return null; } }); assert.ok(l && l.port, 'laufend.json'); const basis = `http://127.0.0.1:${l.port}`;
  assert.equal((await (await fetch(basis + '/api/info')).json()).wo, 'handy');
  assert.equal((await post(basis, 'zustand', {}, { 'X-Zentrale': 'programm' })).anmelden, true, 'Der Kopf reicht am Handy nicht');
  const k = await anmelden(basis, l.schluessel), z = await post(basis, 'zustand', {}, k); assert.equal(z.ich.name, 'Handy'); assert.equal(z.ich.lokal, true); assert.equal(z.einstellungen.wo, 'handy'); assert.equal(z.einstellungen.pcDa, false); assert.equal(z.einstellungen.adresse, `http://192.168.77.5:${l.port}`); assert.deepEqual(z.einstellungen.ordner, [path.join(d, 'Musik')]); assert.ok(!z.geraete.some(g => g.typ === 'pc'));
  // Timer: Die App erfährt, wann sie die Zentrale wecken muss
  const bedarf = () => { try { return JSON.parse(fs.readFileSync(path.join(d, 'bedarf.json'))); } catch { return {}; } };
  await post(basis, 'timer', { s: 3600, text: 'Licht aus' }, k); const b = await bis(() => bedarf().naechster && bedarf()); assert.ok(Math.abs(b.naechster - Date.now() - 3600e3) < 5000); assert.equal(b.wach, '');
  await post(basis, 'einstellung', { hintergrund: true }, k); assert.ok(await bis(() => bedarf().wach)); await post(basis, 'einstellung', { hintergrund: false }, k); assert.ok(await bis(() => bedarf().wach === ''));
  // Ein zweites Gerät verbindet sich: weiterlaufen
  const z2 = await fetch(basis + '/api/koppeln', { method: 'POST', body: JSON.stringify({ pin: z.zugang.pin, name: 'Fernseher', art: 'tv' }) }), { WebSocket } = require(path.join(H, 'node_modules', 'ws')), ws = new WebSocket(basis.replace('http', 'ws') + '/ws', { headers: { Cookie: z2.headers.get('set-cookie').split(';')[0] } }); assert.match(await bis(() => bedarf().wach), /Fernseher/); ws.close(); assert.ok(await bis(() => bedarf().wach === ''));
  if (process.platform === 'win32') return; // Windows kennt kein SIGTERM, dort beendet sich nichts selbst. In der App läuft das nur unter Android.
  const zu = new Promise(r => p.on('exit', (code, sig) => r(sig))); p.kill('SIGTERM'); assert.equal(await zu, 'SIGKILL'); assert.ok(!fs.existsSync(path.join(d, 'laufend.json'))); assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'config.json'))).timer.length, 1);
});

test('Nächster Termin: Uhrzeit mit Wochentagen, Sonne, Timer, Ausgeschaltetes zählt nicht', t => {
  const d = ordner(), hub = new Hub({ daten: d, ort: 'handy' }), jetzt = +new Date(2026, 11, 25, 12, 0, 30); t.after(() => { clearTimeout(hub.sichernUhr); fs.rmSync(d, { recursive: true, force: true }); }); // ein Freitag
  assert.equal(handy.naechster(hub, jetzt), 0);
  hub.konf.automationen = [{ an: true, wenn: { art: 'zeit', uhr: '07:00', tage: [1, 2, 3, 4, 5] }, dann: [] }, { an: false, wenn: { art: 'zeit', uhr: '13:00', tage: [] }, dann: [] }, { an: true, wenn: { art: 'geraet', id: 'x', an: true }, dann: [] }]; assert.equal(handy.naechster(hub, jetzt), +new Date(2026, 11, 28, 7, 0));
  hub.konf.ort = { name: 'Köln', lat: 50.94, lon: 6.96 }; hub.konf.automationen.push({ an: true, wenn: { art: 'sonne', was: 'unter', versatz: -15, tage: [] }, dann: [] }); const s = handy.naechster(hub, jetzt); assert.ok(s > jetzt && s < jetzt + 864e5 && s % 60e3 === 0);
  hub.konf.timer = [{ id: 'a', am: jetzt + 5000, text: 'x' }]; assert.equal(handy.naechster(hub, jetzt), jetzt + 5000);
});

test('Was fällig war, während Android die App schlafen ließ, wird beim Wecken nachgeholt', async t => {
  const d = ordner(), hub = new Hub({ daten: d, ort: 'handy' }), server = new Server(hub), uhr = new Date(Date.now() - 60e3), hm = `${String(uhr.getHours()).padStart(2, '0')}:${String(uhr.getMinutes()).padStart(2, '0')}`; t.after(() => { hub.ende(); clearTimeout(hub.sichernUhr); fs.rmSync(d, { recursive: true, force: true }); });
  hub.konf.automationen = [{ id: 'a', an: true, wenn: { art: 'zeit', uhr: hm, tage: [] }, dann: ['x'] }]; let n = 0; hub.loese = async art => { if (art === 'zeit') n++; };
  fs.writeFileSync(path.join(d, 'bedarf.json'), JSON.stringify({ wach: '', naechster: new Date(uhr).setSeconds(0, 0) })); handy.halteWach(hub, server, d); hub.pruefeZeit(); assert.equal(n, 1); hub.pruefeZeit(); assert.equal(n, 1);
});

test('Umzug: Geräte und Szenen vom PC einmal abholen, Amazon-Anmeldung bleibt dort', async t => {
  const da = ordner(), db = ordner(), pc = new Hub({ daten: da }), sp = new Server(pc), hy = new Hub({ daten: db, ort: 'handy' }), sh = new Server(hy); sp.huePort = sh.huePort = 0; pc.konf.port = await sp.start(0); hy.konf.port = await sh.start(0);
  t.after(() => { for (const x of [pc, hy]) x.ende(); for (const x of [sp, sh]) x.ende(); for (const x of [da, db]) fs.rmSync(x, { recursive: true, force: true }); });
  const A = `http://127.0.0.1:${pc.konf.port}`, B = `http://127.0.0.1:${hy.konf.port}`, ka = await anmelden(A, sp.schluessel), kb = await anmelden(B, sh.schluessel);
  await pc.verbinde({ typ: 'demo' }); const lampe = pc.konf.geraete.find(g => g.kind === 'light' || g.kind === 'lamp'); pc.aendereGeraet(lampe.id, { name: 'Leselicht', room: 'Leseecke' }); pc.konf.alexa.anmeldung = { geheim: 1 }; pc.konf.szenen = pc.konf.szenen.filter(s => s.name !== 'Stream'); pc.konf.szenen.find(s => s.name === 'Filmabend').schritte = ['Leselicht aus', { lichter: [{ id: lampe.id, on: true }] }]; pc.konf.automationen = [{ id: 'p', an: true, wenn: { art: 'programm', name: 'obs64', an: true }, dann: ['x'] }, { id: 'g', an: true, wenn: { art: 'geraet', id: lampe.id, an: true }, dann: ['x'] }];
  await hy.verbinde({ typ: 'demo' }); // Das Handy kennt die Geräte schon, unter anderer Nummer
  assert.match((await post(A, 'umzugHolen', { code: 'falsch' })).fehler, /abgelaufen/); const { code } = await post(A, 'umzug', {}, ka); assert.ok(code);
  const zahl = hy.konf.geraete.length, r = await post(B, 'uebernimm', { adresse: `127.0.0.1:${pc.konf.port}`, code }, kb); assert.match(r.text || r.fehler, /Geräte und \d+ Szenen/); const g = hy.konf.geraete.find(x => x.name === 'Leselicht'); assert.equal(g.room, 'Leseecke'); assert.notEqual(g.id, lampe.id); assert.equal(hy.konf.geraete.length, zahl); assert.equal(hy.konf.szenen.find(s => s.name === 'Filmabend').schritte[1].lichter[0].id, g.id); assert.ok(hy.konf.szenen.some(s => s.name === 'Stream'));
  assert.deepEqual(hy.konf.automationen.map(a => [a.id, a.wenn.id]), [['g', g.id]]); assert.equal(hy.konf.alexa.anmeldung, undefined); assert.match((await post(B, 'uebernimm', { adresse: `127.0.0.1:${pc.konf.port}`, code }, kb)).fehler, /abgelaufen/); assert.match((await post(B, 'uebernimm', { adresse: 'example.com:80', code }, kb)).fehler, /Heimnetz/);
  // Zweimal umziehen verdoppelt nichts
  const vorher = hy.konf.geraete.length; await post(B, 'uebernimm', { adresse: `127.0.0.1:${pc.konf.port}`, code: (await post(A, 'umzug', {}, ka)).code }, kb); assert.equal(hy.konf.geraete.length, vorher);
});

test('Geräte ohne Rückmeldung bleiben nach Neustart und Umzug erreichbar, im letzten Zustand', async t => {
  const da = ordner(), db = ordner(); let a = new Hub({ daten: da }); const b = new Hub({ daten: db, ort: 'handy' }); t.after(() => { a.ende(); b.ende(); for (const x of [da, db]) fs.rmSync(x, { recursive: true, force: true }); });
  await a.verbinde({ typ: 'demo' }); const id = a.konf.geraete.find(g => g.name === 'Ventilator').id, stand = h => { const { ok, on, bri } = h.geraete().find(g => g.id === id).st; return { ok, on, bri }; }; await a.setze(id, { on: true, bri: 70 }); assert.deepEqual(stand(a), { ok: true, on: true, bri: 70 });
  await b.ziehEin(JSON.parse(JSON.stringify(a.packe()))); assert.deepEqual(stand(b), { ok: true, on: true, bri: 70 });
  a.ende(); await new Promise(r => setTimeout(r, 50)); a = new Hub({ daten: da }); await a.start(); assert.deepEqual(stand(a), { ok: true, on: true, bri: 70 });
});

test('Android-Fernseher ohne PC: darf sich selbst einrichten, ein angemeldeter fremder Fernseher nicht', async t => {
  const d = ordner(), hub = new Hub({ daten: d, ort: 'tv' }), s = new Server(hub); s.huePort = 0; hub.konf.port = await s.start(0); t.after(() => { hub.ende(); s.ende(); fs.rmSync(d, { recursive: true, force: true }); }); const B = `http://127.0.0.1:${hub.konf.port}`;
  const k = await anmelden(B, s.schluessel), z = await post(B, 'zustand', {}, k); assert.equal(z.ich.art, 'tv'); assert.ok(z.zugang.pin); assert.ok((await post(B, 'verbinde', { typ: 'demo' }, k)).geraete.length);
  const r = await fetch(B + '/api/koppeln', { method: 'POST', body: JSON.stringify({ pin: hub.konf.pin, art: 'tv' }) }); assert.match((await post(B, 'verbinde', { typ: 'demo' }, { cookie: r.headers.get('set-cookie').split(';')[0] })).fehler, /nicht vom Fernseher/);
});
