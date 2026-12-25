'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const A = require('../attrappen.js'), HUB = path.join(__dirname, '..', '..', 'hub');
const Hub = require(path.join(HUB, 'lib', 'hub.js')), Server = require(path.join(HUB, 'lib', 'server.js')), Musik = require(path.join(HUB, 'lib', 'musik.js')), Alexa = require(path.join(HUB, 'lib', 'alexa.js')), Jarvis = require(path.join(HUB, 'lib', 'jarvis.js')), Draussen = require(path.join(HUB, 'lib', 'draussen.js'));
const WebSocket = require(path.join(HUB, 'node_modules', 'ws'));
const dlna = require(path.join(HUB, 'lib', 'treiber', 'dlna.js'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const bis = async (f, ms = 3000) => { const t = Date.now(); for (;;) { const w = await f(); if (w) return w; if (Date.now() - t > ms) throw new Error('kam nicht: ' + f); await pause(15); } };

/** Zentrale mit nachgemachter Umgebung */
async function baue(t, { alexa = false, jarvis = false, pc = false } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zentrale-')), netz = await A.netz(), al = A.alexaKlasse({ anmelden: true }), o = {};
  if (jarvis) o.j = await A.jarvis(path.join(d, 'orte', 'Jarvis'));
  const konf = { alexa: alexa ? { anmeldung: { localCookie: 'x' } } : {} }; fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify(konf));
  const mod = { musik: new Musik({ konf: { ordner: [path.join(d, 'musik')] }, daten: d, youtube: netz.url, radio: netz.url }), jarvis: new Jarvis({ konf: {}, sichern() {}, orte: [path.join(d, 'orte')] }) };
  if (pc) { o.pc = A.pc({ daten: d, spielerAuf: (nr, url) => o.spielerAuf && o.spielerAuf(nr, url) }); mod.pc = o.pc.pc; }
  const hub = new Hub({ daten: d, port: 1, module: mod }); hub.alexa.lade = () => al.Klasse; hub.draussen = new Draussen({ konf: hub.konf, api: netz.url, orte: netz.url });
  const server = new Server(hub, { log: e => console.error(e) }); server.huePort = 0; server.ssdpPort = 0; const port = await server.start(0); hub.konf.port = port; await hub.start();
  const auf = []; t.after(() => { auf.forEach(f => f()); hub.ende(); server.ende(); netz.zu(); if (o.j) o.j.zu(); fs.rmSync(d, { recursive: true, force: true }); });
  const roh = (pfad, opt = {}) => fetch(`http://127.0.0.1:${port}${pfad}`, { redirect: 'manual', ...opt });
  const kopple = async (pin = hub.konf.pin, art = 'handy', name = 'Testhandy') => { const r = await roh('/api/koppeln', { method: 'POST', body: JSON.stringify({ pin, art, name }) }); return { r, keks: (r.headers.get('set-cookie') || '').split(';')[0], j: await r.json() }; };
  const ruf = async (name, daten = {}, keks = o.keks) => { const r = await roh('/api/' + name, { method: 'POST', body: JSON.stringify(daten), headers: { Cookie: keks } }); return { status: r.status, ...(await r.json()) }; };
  const horche = async (keks, schirm) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: keks } }), n = []; ws.on('message', x => n.push(JSON.parse(x))); await new Promise((ok, nein) => { ws.on('open', ok); ws.on('error', nein); }); auf.push(() => ws.terminate()); if (schirm) { ws.send(JSON.stringify({ typ: 'schirm', ...schirm })); await bis(() => n.find(x => x.typ === 'schirm')); } return { ws, n, id: (n.find(x => x.typ === 'schirm') || {}).id, sende: x => ws.send(JSON.stringify(x)) }; };
  o.keks = (await kopple()).keks;
  return Object.assign(o, { d, hub, server, port, netz, al, roh, kopple, ruf, horche, auf });
}

test('Key Light: einrichten, schalten, Sprachbefehle, Grenzen', async t => {
  const u = await baue(t), k = await A.keylight({ name: 'Key Light links' }); t.after(k.zu);
  const r = await u.ruf('verbinde', { typ: 'keylight', host: '127.0.0.1', port: k.port }); assert.deepEqual(r.geraete.map(g => g.name), ['Key Light links']); const id = r.geraete[0].id;
  assert.equal((await u.ruf('setze', { id, on: true, bri: 40, ct: 4000 })).ok, true); assert.deepEqual(k.log.at(-1).lights[0], { on: 1, brightness: 40, temperature: 250 });
  assert.equal((await u.ruf('sag', { text: 'Mach das Key Light auf 75 Prozent' })).text, 'Key Light links ist auf 75 %.'); assert.equal(k.licht.brightness, 75);
  await u.ruf('sag', { text: 'Key Light kälter' }); assert.ok(k.licht.temperature < 250);
  await u.ruf('setze', { id, on: true, ct: 99999 }); assert.equal(k.licht.temperature, 143);
  assert.equal((await u.ruf('sag', { text: 'alles aus' })).text, 'Alles aus.'); assert.equal(k.licht.on, 0); assert.equal((await u.ruf('sag', { text: 'Ist das Key Light an?' })).text, 'Key Light links ist aus.');
  k.zu(); const f = await u.ruf('setze', { id, on: true }); assert.match(f.fehler, /nicht erreichbar/); assert.equal(u.hub.stand.get(id).on, false, 'nach einem Fehler zeigt die Kachel wieder den echten Zustand');
});

test('Samsung: koppeln, Tasten, Lautstärke, Apps, YouTube, Aus', async t => {
  const u = await baue(t), s = await A.samsung(), d = await A.dlnaDial(); t.after(() => { s.zu(); d.zu(); });
  const v = { typ: 'samsung', host: '127.0.0.1' }; u.hub.treiber.samsung.pruefe = async x => Object.assign(x, { infoPort: s.port, wsPort: s.port, dlna: await dlna.beschreibung(d.location), dial: d.apps });
  const r = await u.ruf('verbinde', v); assert.equal(r.geraete[0].name, 'Samsung Q60 (55)', JSON.stringify(r)); const id = r.geraete[0].id; await u.ruf('geraet', { id, name: 'Fernseher', room: 'Wohnzimmer' });
  assert.equal((await u.ruf('sag', { text: 'Fernseher Lautstärke auf 25' })).text, 'Fernseher: Lautstärke 25.'); assert.equal(d.z.vol, 25);
  await u.ruf('befehl', { id, name: 'key', wert: 'hoch' }); assert.deepEqual(s.log.slice(0, 2), [{ verbunden: 'Zentrale', token: null }, { taste: 'KEY_UP' }]); assert.equal(u.hub.konf.verbindungen[0].token, '12345678');
  await u.ruf('sag', { text: 'Öffne Netflix auf dem Fernseher' }); assert.equal(s.log.at(-1).app.appId, '3201907018807');
  const y = await u.ruf('sag', { text: 'Spiel das Video Blinding Lights auf dem Fernseher' }); assert.match(y.text, /^„Blinding Lights.*läuft auf Fernseher\.$/); assert.deepEqual(d.log.filter(x => x.yt), [{ yt: 'v=aaaaaaaaaa1' }]);
  assert.match((await u.ruf('sag', { text: 'mach den Fernseher aus' })).text, /ist aus/); assert.equal(s.log.at(-1).taste, 'KEY_POWER'); assert.equal(s.z.an, false);
});

test('LG: koppeln, Lautstärke, Fernbedienung, YouTube, Text', async t => {
  const u = await baue(t), s = await A.lg(); t.after(s.zu); u.hub.treiber.lg.pruefe = async x => { x.wsUrl = s.url; };
  const r = await u.ruf('verbinde', { typ: 'lg', host: '127.0.0.1', name: 'LG TV' }), id = r.geraete[0].id; assert.equal(u.hub.konf.verbindungen[0].token, 'lgkey1'); assert.equal(u.hub.konf.verbindungen[0].mac, 'aa:bb:cc:dd:ee:ff');
  await u.ruf('sag', { text: 'LG TV lauter' }); await u.ruf('befehl', { id, name: 'vol', wert: 33 }); assert.equal(s.z.vol, 33); await u.ruf('befehl', { id, name: 'key', wert: 'ok' }); await bis(() => s.log.some(x => x.zeiger === 'type:button\nname:ENTER'));
  await u.ruf('spiele', { was: { art: 'youtube', id: 'dQw4w9WgXcQ', titel: 'X' }, ziel: id }); assert.equal(s.log.filter(x => x.uri === 'system.launcher/launch').at(-1).p.params.contentTarget, 'https://www.youtube.com/tv?v=dQw4w9WgXcQ');
  assert.equal((await u.ruf('befehl', { id, name: 'text', wert: 'Hallo' })).ok, true); await u.hub.frischeAuf(true); await pause(1600); await u.hub.frischeAuf(true); await bis(() => u.hub.stand.get(id).app === 'YouTube');
});

test('Cast und eigene Dateien: abspielen, Pause, Spulen, Übergabe', async t => {
  const u = await baue(t), c = await A.cast(), d = await A.dlnaDial({ name: 'Küchenradio' }); t.after(() => { c.zu(); d.zu(); });
  fs.mkdirSync(path.join(u.d, 'musik')); fs.writeFileSync(path.join(u.d, 'musik', 'Mein_Lied.mp3'), Buffer.from('0123456789')); await u.hub.musik.liesOrdner();
  const id = (await u.ruf('verbinde', { typ: 'cast', host: '127.0.0.1', port: c.port, name: 'Nest Küche' })).geraete[0].id; u.hub.treiber.dlna.pruefe = async x => { x.dlna = await dlna.beschreibung(d.location); }; const did = (await u.ruf('verbinde', { typ: 'dlna', host: '127.0.0.1', name: 'Küchenradio' })).geraete[0].id;
  assert.equal((await u.ruf('sag', { text: 'spiel Mein Lied auf Nest Küche' })).text, '„Mein Lied“ läuft auf Nest Küche.'); const url = c.z.medien.media.contentId; assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/medien\/[0-9a-f]{16}\.mp3\?bis=/);
  const teil = await fetch(url, { headers: { Range: 'bytes=2-4' } }); assert.equal(teil.status, 206); assert.equal(await teil.text(), '234'); assert.equal((await fetch(url.replace(/s=./, 's=!'))).status, 404); assert.equal((await fetch(url, { headers: { Range: 'bytes=99-' } })).status, 416);
  await u.ruf('befehl', { id, name: 'pause' }); assert.equal(c.z.medien.playerState, 'PAUSED'); await u.ruf('befehl', { id, name: 'seek', wert: 42 }); assert.equal(c.z.medien.currentTime, 42); await u.ruf('befehl', { id, name: 'vol', wert: 20 }); assert.equal(c.z.vol, 0.2);
  await pause(1600); await u.hub.frischeAuf(true); assert.equal(u.hub.stand.get(id).pos, 42);
  assert.match((await u.ruf('uebergib', { von: id, zu: did })).text, /läuft jetzt auf Küchenradio weiter/); assert.equal(c.z.app, null); assert.match(d.z.uri, /\/medien\//); assert.equal(d.z.state, 'PLAYING'); await bis(() => d.log.some(x => x.ziel === '00:00:42'), 4000);
  await u.ruf('sag', { text: 'spiel Radio WDR 2 auf dem Küchenradio' }); assert.equal(d.z.uri, 'http://wdr.example/2.mp3');
});

test('Alexa: Anmeldung, Musik, Sprachbefehl, Durchsage, Lautstärke', async t => {
  const u = await baue(t); await u.ruf('alexaAnmelden'); await bis(() => u.hub.alexa.stand().link === `http://127.0.0.1:2/`, 400).catch(() => {}); await bis(() => u.hub.alexa.zustand === 'da'); assert.equal(u.hub.konf.alexa.anmeldung.localCookie, 'x'); const erst = u.al.log[0].init; assert.equal(erst.proxyListenBind, '127.0.0.1');
  assert.deepEqual(u.hub.geraete().filter(g => g.typ === 'alexa').map(g => g.name), ['Echo Wohnzimmer', 'Echo Dot Bad']);
  assert.equal((await u.ruf('sag', { text: 'Spiel Blinding Lights auf Alexa' })).text, '„blinding lights“ läuft auf Echo Wohnzimmer.'); assert.deepEqual(u.al.log.at(-1), { id: 'E1', was: 'textCommand', w: 'spiele blinding lights' });
  await u.ruf('einstellung', { alexaDienst: 'SPOTIFY' }); await u.ruf('spiele', { was: { art: 'youtube', id: 'aaaaaaaaaa1', titel: 'Blinding Lights (Official Video)', kanal: 'X' }, ziel: 'alexa/E2' }); assert.deepEqual(u.al.log.at(-1), { id: 'E2', dienst: 'SPOTIFY', t: 'Blinding Lights' });
  await u.ruf('sag', { text: 'Alexa, wie wird das Wetter morgen?' }); assert.equal(u.al.log.at(-1).w, 'wie wird das Wetter morgen?'); await u.ruf('sag', { text: 'Durchsage: Essen ist fertig' }); assert.deepEqual(u.al.log.slice(-2).map(x => [x.id, x.was, x.w]), [['E1', 'speak', 'Essen ist fertig'], ['E2', 'speak', 'Essen ist fertig']]);
  await u.ruf('sag', { text: 'Echo Wohnzimmer lauter' }); assert.equal(u.al.log.at(-1).was, 'volume');
});

test('Alexa: abgelaufene Anmeldung wird erklärt', async t => { const u = await baue(t); u.hub.alexa.konf.anmeldung = 'kaputt'; u.hub.alexa.start(); await bis(() => u.hub.alexa.zustand === 'fehler'); assert.match(u.hub.alexa.stand().fehler, /abgelaufen/); assert.match((await u.ruf('spiele', { suche: 'x', ziel: 'alexa/E1' })).fehler, /nicht da/); });

test('Jarvis: übernimmt Unbekanntes, Rückfragen, Routinen, keine Schleife', async t => {
  const u = await baue(t, { jarvis: true }); await bis(() => u.hub.jarvis.stand().da); const h = await u.horche(u.keks);
  const r = await u.ruf('sag', { text: 'Fass mir meine Mails zusammen' }); assert.deepEqual([r.ok, r.jarvis], [true, true]); await bis(() => h.n.some(x => x.typ === 'jarvisZeile' && x.d.text.includes('Erledigt.'))); assert.deepEqual(u.hub.jarvis.verlauf.map(z => [z.wer, z.text]), [['du', 'Fass mir meine Mails zusammen'], ['jarvis', 'Klar, mache ich. Erledigt.']]);
  await u.ruf('sag', { text: 'Jarvis, lösche die Datei' }); await bis(() => u.hub.jarvis.stand().frage); assert.equal(u.hub.jarvis.stand().frage.frage, 'Darf ich das löschen?'); await u.ruf('jarvis', { frage: 5, ja: true }); await bis(() => u.j.log.some(x => x.typ === 'antwort' && x.id === 5 && x.ja === true));
  assert.ok(u.hub.szenen().some(s => s.name === 'Showtime' && s.jarvis)); assert.match((await u.ruf('sag', { text: 'Starte Showtime' })).text, /Jarvis startet/); await bis(() => u.j.log.at(-1).text === 'Showtime');
  const n = u.j.log.length, vonJ = await (await u.roh('/api/sag?text=' + encodeURIComponent('erzähl einen Witz'), { headers: { 'X-Zentrale': 'jarvis' } })).json(); assert.equal(vonJ.ok, false); assert.equal(u.j.log.length, n, 'Jarvis bekommt seine eigene Frage nicht zurück');
  await u.ruf('jarvisLernen'); await bis(() => /curl\.exe -s -H "X-Zentrale: jarvis"/.test(u.j.log.at(-1).text));
});

test('Bildschirme: Fernsehseite spielt, Warteschlange, gesperrtes Video, Übergabe zum PC', async t => {
  const u = await baue(t, { pc: true }), tv = (await u.kopple(undefined, 'tv', 'Fernseher')).keks, s = await u.horche(tv, { tv: true }), sp = () => s.n.filter(x => x.typ === 'spieler'); assert.equal(u.hub.ziele().find(z => z.art === 'tv').name, 'Fernseher');
  assert.match((await u.ruf('sag', { text: 'Zeig das Video Katzen auf dem Fernseher' })).text, /läuft auf Fernseher/); await bis(() => sp().length); assert.deepEqual([sp()[0].tun, sp()[0].was.id], ['spiele', 'aaaaaaaaaa1']);
  assert.match((await u.ruf('spiele', { was: { art: 'youtube', id: 'bbbbbbbbbbb', titel: 'Danach' }, ziel: `schirm/${s.id}`, danach: true })).text, /kommt als Nächstes/); s.sende({ typ: 'spielstand', playing: true, title: 'Katzen', pos: 33, dur: 100, vol: 80 }); await bis(() => (u.hub.stand.get(`schirm/${s.id}`) || {}).pos === 33);
  s.sende({ typ: 'spielstand', fehler: 'gesperrt' }); await bis(() => sp().some(x => x.was && x.was.id === 'aaaaaaaaaa2')); assert.equal(u.hub.laeuft.get(`schirm/${s.id}`).warten.length, 1, 'die Warteschlange bleibt');
  s.sende({ typ: 'spielstand', zuEnde: true }); await bis(() => sp().some(x => x.was && x.was.id === 'bbbbbbbbbbb')); s.sende({ typ: 'spielstand', playing: true, title: 'Danach', pos: 50, dur: 100, vol: 80 }); await bis(() => u.hub.stand.get(`schirm/${s.id}`).pos === 50);
  let link; u.spielerAuf = async (nr, url) => { link = url; const r = await fetch(url, { redirect: 'manual' }), k = r.headers.get('set-cookie').split(';')[0]; u.pcSchirm = await u.horche(k, {}); };
  assert.match((await u.ruf('uebergib', { von: `schirm/${s.id}`, zu: 'pc#1' })).text, /PC · SAMSUNG/); assert.match(link, /\/spieler\?nr=1&e=/); await bis(() => u.pcSchirm); assert.equal(u.pcSchirm.id, 'player1'); const p = await bis(() => u.pcSchirm.n.find(x => x.tun === 'spiele')); assert.equal(p.was.pos, 50); await bis(() => sp().at(-1).tun === 'stop'); assert.equal((await fetch(link, { redirect: 'manual' })).headers.get('set-cookie'), null, 'der Link gilt nur einmal');
  assert.equal((await u.ruf('sag', { text: 'Pause' })).ok, true); s.sende({ typ: 'keinSchirm' }); await bis(() => !u.hub.schirme.has(s.id));
});

test('PC: Lautstärke, Medien, Programme, System, Fernseher darf nicht herunterfahren', async t => {
  const u = await baue(t, { pc: true }); await bis(() => u.hub.stand.get('pc')); assert.equal((await u.ruf('sag', { text: 'Was läuft gerade?' })).text, 'Auf PC: Blinding Lights von The Weeknd.');
  await u.ruf('sag', { text: 'PC leiser' }); assert.equal(u.pc.z.vol, 30); assert.equal((await u.ruf('sag', { text: 'Starte OBS' })).text, 'OBS Studio startet.'); assert.equal(u.pc.log.at(-1).ziel, 'OBS'); assert.match((await u.ruf('sag', { text: 'Starte Photoshop' })).text, /nicht gefunden/);
  assert.match((await u.ruf('sag', { text: 'PC herunterfahren' })).text, /30 Sekunden/); assert.deepEqual(u.pc.log.at(-1), { tun: 'system', was: 'aus' }); await u.ruf('sag', { text: 'Herunterfahren abbrechen' }); assert.equal(u.pc.log.at(-1).was, 'abbrechen');
  const tv = (await u.kopple(undefined, 'tv')).keks, n = u.pc.log.length; assert.match((await u.ruf('befehl', { id: 'pc', name: 'system', wert: 'aus' }, tv)).fehler, /nur am Handy/); assert.equal(u.pc.log.slice(n).some(x => x.tun === 'system'), false);
});

test('Szenen, Automationen, Timer', async t => {
  const u = await baue(t, { pc: true }), k = await A.keylight({ name: 'Key Light' }); t.after(k.zu); const id = (await u.ruf('verbinde', { typ: 'keylight', host: '127.0.0.1', port: k.port })).geraete[0].id;
  const s = await u.ruf('szeneSichern', { name: 'Zocken', symbol: 'pad', farbe: '#ff0000', schritte: ['Key Light auf 15 Prozent', 'PC Lautstärke auf 60'] }); assert.equal(s.ok, true); assert.equal((await u.ruf('sag', { text: 'Starte Zocken' })).text, '„Zocken“ läuft.'); assert.deepEqual([k.licht.brightness, u.pc.z.vol], [15, 60]); assert.match((await u.ruf('szeneSichern', { name: 'zocken', schritte: ['x'] })).fehler, /gibt es schon/);
  const foto = await u.ruf('schnappschuss'); await u.ruf('szeneSichern', { name: 'Wie eben', schritte: [{ lichter: foto.lichter }] }); await u.ruf('setze', { id, on: false }); await u.ruf('sag', { text: 'Wie eben' }); assert.deepEqual([k.licht.on, k.licht.brightness], [1, 15]);
  await u.ruf('szeneSichern', { name: 'Kreis', schritte: ['Starte Kreis'] }); assert.match((await u.ruf('sag', { text: 'Starte Kreis' })).text, /gegenseitig|aber/);
  await u.ruf('automationSichern', { wenn: { art: 'programm', name: 'obs64.exe' }, dann: ['Key Light auf 90 Prozent'] }); await u.hub.frischeAuf(true); u.pc.z.prozesse.push('obs64.exe'); await u.hub.frischeAuf(true); await bis(() => k.licht.brightness === 90);
  await u.ruf('automationSichern', { wenn: { art: 'zeit', uhr: '07:30', tage: [1] }, dann: ['Key Light auf 33 Prozent'] }); const mo = new Date(2026, 11, 28, 7, 29, 58); u.hub.minute = undefined; u.hub.pruefeZeit(mo); u.hub.pruefeZeit(new Date(+mo + 864e5)); await pause(50); assert.equal(k.licht.brightness, 90, 'Dienstag gilt nicht'); u.hub.minute = Math.floor(mo / 6e4); u.hub.pruefeZeit(new Date(+mo + 5000)); await bis(() => k.licht.brightness === 33);
  await u.ruf('einstellung', { ort: { name: 'Köln', lat: 50.94, lon: 6.96 } }); await u.ruf('automationSichern', { wenn: { art: 'sonne', was: 'unter', versatz: -30 }, dann: ['Key Light auf 44 Prozent'] }); const so = u.hub.draussen.sonne(new Date(2026, 5, 1)).unter; u.hub.minute = Math.floor((+so - 31 * 6e4) / 6e4); u.hub.pruefeZeit(new Date(+so - 30 * 6e4 + 999)); await bis(() => k.licht.brightness === 44);
  assert.match((await u.ruf('automationSichern', { wenn: { art: 'zeit', uhr: '25:00' }, dann: ['x'] })).fehler, /Auslöser/);
  assert.match((await u.ruf('sag', { text: 'In 20 Minuten Key Light aus' })).text, /^Um \d\d:\d\d Uhr: key light aus\.$/); assert.equal(u.hub.konf.timer.length, 1); u.hub.pruefeZeit(new Date(Date.now() + 20 * 6e4 + 500)); await bis(() => k.licht.on === 0); assert.equal(u.hub.konf.timer.length, 0);
});

test('Zugang: PIN-Sperre, Fernseher-Freigabe, QR, Links, fremde Seiten', async t => {
  const u = await baue(t); assert.equal((await u.roh('/api/zustand')).status, 401); assert.equal((await u.roh('/api/info')).status, 200);
  for (let i = 0; i < 5; i++) assert.match((await u.kopple('000')).j.fehler, /PIN stimmt nicht/); assert.match((await u.kopple()).j.fehler, /Zu viele Versuche/, 'auch die richtige PIN muss warten');
  assert.equal((await u.roh('/api/sag', { method: 'POST', body: '{"text":"x"}', headers: { Cookie: u.keks, Origin: 'http://boese.example' } })).status, 403); assert.equal((await u.roh('/api/sag?text=alles+aus', { headers: { Cookie: u.keks } })).status, 405, 'ein Link darf nichts schalten');
  await assert.rejects(new Promise((ok, nein) => { const w = new WebSocket(`ws://127.0.0.1:${u.port}/ws`, { headers: { Cookie: u.keks, Origin: 'http://boese.example' } }); w.on('open', ok); w.on('error', nein); }));
  const q = await (await u.roh('/api/anfragen', { method: 'POST', body: '{"name":"Fernseher","art":"tv"}' })).json(); assert.match(q.code, /^\d{4}$/); assert.deepEqual(await (await u.roh('/api/anfrageStand?id=' + q.id)).json(), { warte: true }); assert.equal((await u.ruf('zustand')).anfragen[0].code, q.code); await u.ruf('zulassen', { code: q.code, ja: true }); const r = await u.roh('/api/anfrageStand?id=' + q.id), tvk = r.headers.get('set-cookie').split(';')[0]; assert.equal((await u.ruf('zustand', {}, tvk)).ich.art, 'tv');
  assert.match((await u.ruf('pinNeu', {}, tvk)).fehler, /nur am Handy/); const z = await u.ruf('zustand', {}, tvk); assert.equal(z.zugang, undefined); assert.equal(z.hook, undefined);
  const svg = await (await u.roh('/api/qr', { headers: { Cookie: u.keks } })).text(); assert.match(svg, /^<svg/); const e = [...u.server.einmal.keys()][0], l = await u.roh('/?e=' + e); assert.equal(l.status, 302); assert.ok(l.headers.get('set-cookie')); assert.equal((await u.roh('/?e=' + e)).headers.get('set-cookie'), null);
  const k = await u.roh('/?k=' + u.server.schluessel); assert.ok(k.headers.get('set-cookie')); assert.equal((await u.roh('/?k=falsch')).headers.get('set-cookie'), null);
  const hook = (await u.ruf('zustand')).hook.replace(/^http:\/\/[^/]+/, ''); assert.equal((await (await u.roh(hook + encodeURIComponent('Was läuft gerade'))).json()).text, 'Gerade läuft nirgends etwas.'); assert.equal((await u.roh('/hook/abc/alles%20aus')).status, 404);
  const s = (await u.ruf('apiSchluessel', { name: 'Skript' })).schluessel; assert.equal((await (await u.roh('/api/sag?text=alles%20aus', { headers: { Authorization: 'Bearer ' + s } })).json()).ok, true); assert.equal((await u.roh('/../config.json')).status, 404); assert.equal((await u.roh('/..%2f..%2fpackage.json')).status, 404);
  const zu = u.hub.konf.clients.find(c => c.name === 'Skript').id; await u.ruf('clientWeg', { id: zu }); assert.equal((await u.roh('/api/hilfe', { headers: { Authorization: 'Bearer ' + s } })).status, 401);
});

test('Alexa ohne Skill: Hue-Nachbau zeigt Lichter und Szenen und schaltet sie', async t => {
  const u = await baue(t), k = await A.keylight({ name: 'Key Light' }); t.after(k.zu); await u.ruf('verbinde', { typ: 'keylight', host: '127.0.0.1', port: k.port }); assert.equal((await u.ruf('einstellung', { hueAn: true })).ok, true); const b = `http://127.0.0.1:${u.server.hue.port}`;
  assert.match(await (await fetch(b + '/description.xml')).text(), /Philips hue bridge 2015/); const [{ success }] = await (await fetch(b + '/api', { method: 'POST', body: '{"devicetype":"Echo"}' })).json(), l = await (await fetch(`${b}/api/${success.username}/lights`)).json(), [nr, licht] = Object.entries(l).find(x => x[1].name === 'Key Light'); assert.equal(licht.type, 'Color temperature light'); assert.match(licht.uniqueid, /^00:17:88:01:.*-0b$/); assert.ok(Object.values(l).some(x => x.name === 'Filmabend'));
  const p = await (await fetch(`${b}/api/x/lights/${nr}/state`, { method: 'PUT', body: '{"on":true,"bri":127}' })).json(); assert.deepEqual(p[1], { success: { [`/lights/${nr}/state/bri`]: 127 } }); assert.equal((await (await fetch(`${b}/api/x/lights/${nr}`)).json()).state.bri, 127); await bis(() => k.licht.brightness === 50 && k.licht.on === 1);
  const sz = Object.entries(l).find(x => x[1].name === 'Gute Nacht')[0]; await fetch(`${b}/api/x/lights/${sz}/state`, { method: 'PUT', body: '{"on":true}' }); await bis(() => k.licht.on === 0);
  const m = await fetch(b + '/', { redirect: 'manual' }); assert.equal(m.status, 302); assert.equal(m.headers.get('location'), `http://127.0.0.1:${u.port}/`);
});

test('Eigene Programme: melden sich als Gerät an und werden gerufen', async t => {
  const u = await baue(t), rufe = [], s = require('node:http').createServer(async (q, r) => { let b = ''; for await (const x of q) b += x; rufe.push(JSON.parse(b)); r.end(JSON.stringify({ stand: { on: true, title: 'läuft' } })); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.close(); s.closeAllConnections(); });
  const lokal = (n, d) => u.roh('/api/' + n, { method: 'POST', headers: { 'X-Zentrale': 'meinprojekt' }, body: JSON.stringify(d) }).then(r => r.json()); const r = await lokal('programm', { id: 'roboter', name: 'Roboter', art: 'other', caps: { knoepfe: ['Tanz'] }, rueckruf: `http://127.0.0.1:${s.address().port}/z` }); assert.equal(r.id, 'eigen/roboter');
  assert.equal((await u.ruf('sag', { text: 'Roboter an' })).text, 'Roboter ist an.'); assert.deepEqual(rufe[0], { tun: 'setze', id: 'roboter', on: true }); await u.ruf('befehl', { id: 'eigen/roboter', name: 'app', wert: 'Tanz' }); assert.deepEqual(rufe[1], { tun: 'befehl', id: 'roboter', name: 'app', wert: 'Tanz' });
  assert.match((await lokal('programm', { id: 'x', name: 'x', rueckruf: 'http://example.com/' })).fehler, /Heimnetz/); assert.equal((await lokal('programm', { id: 'nur-anzeige', name: 'Waage', stand: { on: true } })).ok, true);
});

test('Umlaute aus der Windows-Eingabeaufforderung', () => { const { entziffere } = Server; assert.equal(entziffere('M%FCnze+werfen'), 'Münze werfen'); assert.equal(entziffere('M%C3%BCnze'), 'Münze'); assert.equal(entziffere('100%25 an'), '100% an'); });

test('Tag und Nacht nach dem Sonnenstand, nicht nach altem Wetter', async t => {
  const D = require('../../hub/lib/draussen.js'), d = new D({ konf: { ort: { name: 'Köln', lat: 50.94, lon: 6.96 } } }); d.holeWetter = async () => ({ grad: 3, tag: true });
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 25, 2, 40) }); assert.deepEqual(await d.wetter(), { grad: 3, tag: false });
  t.mock.timers.setTime(Date.UTC(2026, 11, 25, 12)); assert.equal((await d.wetter()).tag, true);
  d.holeWetter = async () => null; assert.equal(await d.wetter(), null);
});
