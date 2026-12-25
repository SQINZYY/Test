'use strict';
/* Nachgemachte Geräte für Tests und Vorführungen. Jede Attrappe merkt sich in „log“, was ankam. */
const http = require('node:http'), tls = require('node:tls'), fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process'), os = require('node:os');
const HUB = path.join(__dirname, '..', 'hub');
const { WebSocketServer } = require(path.join(HUB, 'node_modules', 'ws'));
const { EventEmitter } = require('node:events');
const { packe, entpacke } = require(path.join(HUB, 'lib', 'treiber', 'cast.js'));

const hoere = (s, port = 0) => new Promise(ok => s.listen(port, '127.0.0.1', () => ok(s.address().port)));
const lies = async req => { let t = ''; for await (const d of req) t += d; return t; };

/** Elgato Key Light, wie es auf Port 9123 antwortet */
async function keylight({ name = 'Key Light', port, an = 0, streifen = false } = {}) {
  const log = [], licht = streifen ? { on: an, hue: 200, saturation: 80, brightness: 30 } : { on: an, brightness: 20, temperature: 213 };
  const s = http.createServer(async (q, r) => {
    const json = d => { const b = JSON.stringify(d); r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(b); };
    if (q.url === '/elgato/accessory-info') return json({ productName: streifen ? 'Elgato Light Strip' : 'Elgato Key Light', hardwareBoardType: 53, firmwareVersion: '1.0.3', serialNumber: 'BW33J1A00000', displayName: name, features: ['lights'] });
    if (q.url === '/elgato/lights') { if (q.method === 'PUT') { const j = JSON.parse(await lies(q)); log.push(j); const l = j.lights[0]; if (l.brightness !== undefined && (l.brightness < 0 || l.brightness > 100)) { r.writeHead(400); return r.end(); } if (l.temperature !== undefined && (l.temperature < 143 || l.temperature > 344)) { r.writeHead(400); return r.end(); } Object.assign(licht, l); } return json({ numberOfLights: 1, lights: [licht] }); }
    r.writeHead(404); r.end();
  });
  return { port: await hoere(s, port), log, licht, zu: () => { s.close(); s.closeAllConnections(); } };
}

const DLNA_XML = (name, basis) => `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>${name}</friendlyName><manufacturer>Test</manufacturer><serviceList><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/upnp/control/RenderingControl1</controlURL></service><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/upnp/control/AVTransport1</controlURL></service></serviceList></device></root>`;
/** DLNA-Empfänger mit YouTube-App (DIAL) */
async function dlnaDial({ name = 'Wohnzimmer TV', port } = {}) {
  const log = [], z = { vol: 12, mute: 0, state: 'NO_MEDIA_PRESENT', uri: '', meta: '', pos: '00:00:10', yt: false };
  const s = http.createServer(async (q, r) => {
    const antw = (aktion, felder) => { r.writeHead(200, { 'Content-Type': 'text/xml' }); r.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${aktion}Response xmlns:u="x">${Object.entries(felder).map(([k, v]) => `<${k}>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${k}>`).join('')}</u:${aktion}Response></s:Body></s:Envelope>`); };
    if (q.url === '/dmr') { r.writeHead(200, { 'Content-Type': 'text/xml', 'Application-URL': `http://127.0.0.1:${s.address().port}/apps/` }); return r.end(DLNA_XML(name)); }
    if (q.url === '/apps/YouTube') { if (q.method === 'POST') { const t = await lies(q); log.push({ yt: t }); z.yt = true; r.writeHead(201, { Location: '/apps/YouTube/run' }); return r.end(); } r.writeHead(200, { 'Content-Type': 'text/xml' }); return r.end(`<service xmlns="urn:dial-multiscreen-org:schemas:dial"><name>YouTube</name><state>${z.yt ? 'running' : 'stopped'}</state></service>`); }
    if (q.url.startsWith('/upnp/control/')) {
      const t = await lies(q), a = /#(\w+)"/.exec(q.headers.soapaction || '')[1], w = n => { const m = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(t); return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&') : ''; };
      log.push({ soap: a, uri: w('CurrentURI') || undefined, vol: w('DesiredVolume') || undefined, ziel: w('Target') || undefined });
      if (a === 'GetVolume') return antw(a, { CurrentVolume: z.vol }); if (a === 'SetVolume') { z.vol = +w('DesiredVolume'); return antw(a, {}); } if (a === 'SetMute') { z.mute = +w('DesiredMute'); return antw(a, {}); }
      if (a === 'SetAVTransportURI') { z.uri = w('CurrentURI'); z.meta = w('CurrentURIMetaData'); return antw(a, {}); } if (a === 'Play') { z.state = 'PLAYING'; return antw(a, {}); } if (a === 'Pause') { z.state = 'PAUSED_PLAYBACK'; return antw(a, {}); } if (a === 'Stop') { z.state = 'STOPPED'; return antw(a, {}); }
      if (a === 'GetTransportInfo') return antw(a, { CurrentTransportState: z.state }); if (a === 'GetPositionInfo') return antw(a, { TrackDuration: '00:03:20', TrackMetaData: z.meta, RelTime: z.pos }); return antw(a, {});
    }
    r.writeHead(404); r.end();
  });
  const p = await hoere(s, port); return { port: p, location: `http://127.0.0.1:${p}/dmr`, apps: `http://127.0.0.1:${p}/apps/`, log, z, zu: () => { s.close(); s.closeAllConnections(); } };
}

/** Samsung-Fernseher ab 2016 */
async function samsung({ an = true, port } = {}) {
  const log = [], z = { an, token: '12345678', zulassen: true };
  const s = http.createServer((q, r) => { if (q.url === '/api/v2/' && z.an !== null) { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(JSON.stringify({ device: { name: '[TV] Samsung Q60 (55)', modelName: 'QE55Q60', PowerState: z.an ? 'on' : 'standby', TokenAuthSupport: 'false', wifiMac: '12:34:56:78:9a:bc', type: 'Samsung SmartTV' }, type: 'Samsung SmartTV' })); } r.writeHead(404); r.end(); });
  const w = new WebSocketServer({ server: s });
  w.on('connection', (ws, q) => {
    const u = new URL(q.url, 'http://x'); log.push({ verbunden: Buffer.from(u.searchParams.get('name') || '', 'base64').toString(), token: u.searchParams.get('token') });
    if (!z.zulassen) return ws.send(JSON.stringify({ event: 'ms.channel.unauthorized' }));
    ws.send(JSON.stringify({ event: 'ms.channel.connect', data: { clients: [], id: 'a', token: z.token } }));
    ws.on('message', d => { const n = JSON.parse(d); log.push(n.method === 'ms.remote.control' ? { taste: n.params.DataOfCmd } : { app: n.params.data }); if (n.params.DataOfCmd === 'KEY_POWER') z.an = !z.an; });
  });
  return { port: await hoere(s, port), log, z, zu: () => { for (const c of w.clients) c.terminate(); s.close(); s.closeAllConnections(); } };
}

/** LG-Fernseher mit webOS */
async function lg({ port } = {}) {
  const log = [], z = { vol: 10, mute: false, app: 'com.webos.app.livetv', an: true };
  const s = http.createServer((q, r) => r.end('Hello world\n')), w = new WebSocketServer({ server: s });
  w.on('connection', (ws, q) => {
    if (q.url === '/zeiger') return ws.on('message', d => log.push({ zeiger: String(d).trim() }));
    let drin = false;
    ws.on('message', roh => {
      const n = JSON.parse(roh), gut = p => ws.send(JSON.stringify({ type: 'response', id: n.id, payload: { returnValue: true, ...p } }));
      if (n.type === 'register') { if (!n.payload['client-key']) ws.send(JSON.stringify({ type: 'response', id: n.id, payload: { pairingType: 'PROMPT', returnValue: true } })); drin = true; return ws.send(JSON.stringify({ type: 'registered', id: n.id, payload: { 'client-key': 'lgkey1' } })); }
      if (!drin) return ws.close(); const u = n.uri.replace('ssap://', ''); log.push({ uri: u, p: n.payload });
      if (u === 'com.webos.applicationManager/listLaunchPoints') return gut({ launchPoints: [{ id: 'netflix', title: 'Netflix' }, { id: 'youtube.leanback.v4', title: 'YouTube' }] });
      if (u === 'com.webos.service.connectionmanager/getinfo') return gut({ wifiInfo: { macAddress: 'aa:bb:cc:dd:ee:ff' } });
      if (u === 'com.webos.service.tvpower/power/getPowerState') return gut({ state: z.an ? 'Active' : 'Suspend' });
      if (u === 'audio/getVolume') return gut({ volumeStatus: { volume: z.vol, muteStatus: z.mute } }); if (u === 'audio/setVolume') { z.vol = n.payload.volume; return gut(); } if (u === 'audio/setMute') { z.mute = n.payload.mute; return gut(); }
      if (u === 'com.webos.applicationManager/getForegroundAppInfo') return gut({ appId: z.app }); if (u === 'system.launcher/launch') { z.app = n.payload.id; return gut({ sessionId: 'x' }); }
      if (u === 'com.webos.service.networkinput/getPointerInputSocket') return gut({ socketPath: `ws://127.0.0.1:${s.address().port}/zeiger` }); if (u === 'unbekannt') return ws.send(JSON.stringify({ type: 'error', id: n.id, error: '404' })); return gut();
    });
  });
  const p = await hoere(s, port); return { port: p, url: `ws://127.0.0.1:${p}`, log, z, zu: () => { for (const c of w.clients) c.terminate(); s.close(); s.closeAllConnections(); } };
}

/** Selbst signiertes Zertifikat, wie es Cast-Geräte haben */
function zertifikat() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zert-')); execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=cast', '-keyout', path.join(d, 'k'), '-out', path.join(d, 'c')], { stdio: 'ignore' }); const r = { key: fs.readFileSync(path.join(d, 'k')), cert: fs.readFileSync(path.join(d, 'c')) }; fs.rmSync(d, { recursive: true }); return r; }
/** Google Cast */
async function cast({ port } = {}) {
  const log = [], z = { vol: 0.5, mute: false, app: null, medien: null }, NS = 'urn:x-cast:com.google.cast.';
  const s = tls.createServer(zertifikat(), c => {
    let p = Buffer.alloc(0); c.on('error', () => {});
    c.on('data', d => {
      p = Buffer.concat([p, d]);
      while (p.length >= 4 && p.length >= 4 + p.readUInt32BE(0)) {
        const n = p.readUInt32BE(0), m = entpacke(p.subarray(4, 4 + n)); p = p.subarray(4 + n); const j = JSON.parse(m.text); log.push({ an: m.an, ...j });
        const zurueck = o => c.write(packe(m.an, m.von, m.bereich, JSON.stringify({ requestId: j.requestId, ...o })));
        const rs = () => zurueck({ type: 'RECEIVER_STATUS', status: { volume: { level: z.vol, muted: z.mute }, applications: z.app ? [{ appId: 'CC1AD845', displayName: 'Default Media Receiver', sessionId: 's1', transportId: 't1', namespaces: [{ name: NS + 'media' }] }] : [] } }), ms = () => zurueck({ type: 'MEDIA_STATUS', status: z.medien ? [z.medien] : [] });
        if (m.bereich === NS + 'receiver') { if (j.type === 'SET_VOLUME') { if (j.volume.level !== undefined) z.vol = j.volume.level; if (j.volume.muted !== undefined) z.mute = j.volume.muted; } if (j.type === 'LAUNCH') z.app = j.appId; if (j.type === 'STOP') { z.app = null; z.medien = null; } rs(); }
        if (m.bereich === NS + 'media') { if (j.type === 'LOAD') z.medien = { mediaSessionId: 7, playerState: 'PLAYING', currentTime: j.currentTime, media: { ...j.media, duration: 200 } }; else if (j.type !== 'GET_STATUS' && j.mediaSessionId !== 7) return zurueck({ type: 'INVALID_REQUEST' }); if (j.type === 'PAUSE') z.medien.playerState = 'PAUSED'; if (j.type === 'PLAY') z.medien.playerState = 'PLAYING'; if (j.type === 'SEEK') z.medien.currentTime = j.currentTime; ms(); }
      }
    });
    setTimeout(() => { if (!c.destroyed) c.write(packe('receiver-0', 'Tr@n$p0rt-0', NS + 'tp.heartbeat', '{"type":"PING"}')); }, 200);
  });
  return { port: await hoere(s, port), log, z, zu: () => s.close() };
}

/** Jarvis: Ordner mit daten/laufend.json und ein WebSocket, der wie der echte antwortet */
async function jarvis(ordner, { port } = {}) {
  const log = [], z = { frage: null }; const schluessel = 'geheim123', offen = new Set();
  const s = http.createServer(), w = new WebSocketServer({ noServer: true });
  s.on('upgrade', (q, sock, kopf) => { const p = s.address().port; if (q.headers.origin !== `http://127.0.0.1:${p}` || q.headers.cookie !== `jarvis=${schluessel}`) return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); w.handleUpgrade(q, sock, kopf, ws => w.emit('connection', ws, q)); });
  const alle = d => { for (const x of offen) x.send(JSON.stringify(d)); };
  w.on('connection', (ws, q) => {
    const deck = q.url.includes('deck=1'); offen.add(ws); ws.on('close', () => offen.delete(ws)); ws.send(JSON.stringify({ typ: 'start', zustand: 'bereit', stumm: false, ...(deck ? {} : { routinen: [{ name: 'Showtime', schritte: 3 }], frage: z.frage }) }));
    ws.on('message', d => { const n = JSON.parse(d); log.push({ deck, ...n }); if (n.typ === 'text') { if (deck) return; alle({ typ: 'nutzer', text: n.text }); alle({ typ: 'zustand', wert: 'denkt' }); setTimeout(() => { if (/lösch/.test(n.text)) { z.frage = { id: 5, frage: 'Darf ich das löschen?', details: 'datei.txt' }; alle({ typ: 'frage', ...z.frage }); alle({ typ: 'zustand', wert: 'fragt' }); return; } alle({ typ: 'antwort_neu' }); alle({ typ: 'antwort', text: 'Klar, mache ich.' }); alle({ typ: 'antwort', text: 'Erledigt.' }); alle({ typ: 'zustand', wert: 'bereit' }); }, 40); } if (n.typ === 'antwort') { z.frage = null; alle({ typ: 'frage_ende' }); alle({ typ: 'zustand', wert: 'bereit' }); } });
  });
  const p = await hoere(s, port); fs.mkdirSync(path.join(ordner, 'daten'), { recursive: true }); fs.mkdirSync(path.join(ordner, 'programm'), { recursive: true }); fs.writeFileSync(path.join(ordner, 'programm', 'jarvis.exe'), ''); fs.writeFileSync(path.join(ordner, 'daten', 'laufend.json'), JSON.stringify({ port: p, schluessel })); fs.writeFileSync(path.join(ordner, 'daten', 'routinen.json'), JSON.stringify([{ name: 'Showtime', schritte: ['OBS starten'] }]));
  return { port: p, log, z, zu: () => { for (const x of offen) x.terminate(); s.close(); s.closeAllConnections(); } };
}

/** Ersatz für das Paket alexa-remote2 */
function alexaKlasse({ anmelden = false } = {}) {
  const log = [];
  class Ersatz extends EventEmitter {
    init(o, f) { log.push({ init: { ...o } }); if (o.proxyOnly) { setTimeout(() => f(new Error(`Please open http://${o.proxyOwnIp}:${o.proxyPort}/ with your browser and login to Amazon.`)), 20); setTimeout(() => { if (anmelden) { this.cookieData = { localCookie: 'x', macDms: { a: 1 } }; this.emit('cookie', 'x', 'csrf', { a: 1 }); f(null); } }, 200); return; } setTimeout(() => { if (o.cookie === 'kaputt') return f(new Error('401 Unauthorized')); this.cookieData = o.cookie; f(null); }, 20); }
    getDevices(f) { f(null, { devices: [{ serialNumber: 'E1', accountName: 'Echo Wohnzimmer', deviceFamily: 'ECHO', capabilities: ['AUDIO_PLAYER'], online: true }, { serialNumber: 'E2', accountName: 'Echo Dot Bad', deviceFamily: 'KNIGHT', capabilities: [], online: true }, { serialNumber: 'F1', accountName: 'Fire TV', deviceFamily: 'FIRE_TV', capabilities: ['AUDIO_PLAYER'] }] }); }
    getPlayerInfo(id, f) { f(null, { playerInfo: { state: this.spielt ? 'PLAYING' : 'IDLE', infoText: this.spielt ? { title: this.spielt, subText1: 'Künstler' } : null, volume: { volume: 33, muted: false }, progress: { mediaProgress: 12, mediaLength: 180 } } }); }
    sendSequenceCommand(id, was, w, f) { log.push({ id, was, w }); if (was === 'textCommand' && /^spiele/.test(w)) this.spielt = w.slice(7); if (was === 'deviceStop') this.spielt = ''; f(null, {}); } sendCommand(id, was, w, f) { log.push({ id, was }); f(null, {}); } playMusicProvider(id, d, t, f) { log.push({ id, dienst: d, t }); this.spielt = t; f(null, {}); } stop() {} stopProxyServer(f) { f(); }
  }
  return { Klasse: Ersatz, log };
}

/** YouTube-Suche und Radiosender */
async function netz({ port } = {}) {
  const log = [], v = (id, t, k, d) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: t }] }, ownerText: { runs: [{ text: k }] }, lengthText: { simpleText: d } } });
  const s = http.createServer(async (q, r) => {
    const json = d => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(d)); };
    if (q.url.startsWith('/youtubei/v1/search')) { const j = JSON.parse(await lies(q)); log.push({ q: j.query }); if (/nichtsda/.test(j.query)) return json({ contents: {} }); const t = j.query.replace(/(^|\s)\S/g, x => x.toUpperCase()); return json({ contents: { x: { contents: [v('aaaaaaaaaa1', `${t} (Official Video)`, 'The Weeknd', '4:22'), { lockupViewModel: { contentId: 'aaaaaaaaaa2', contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', contentImage: { b: [{ text: '3:20' }] }, metadata: { lockupMetadataViewModel: { title: { content: `${t} (Lyrics)` }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'Songtexte' } }] }] } } } } } }, v('aaaaaaaaaa3', `${t} – Live`, 'Konzertkanal', '5:01'), v('aaaaaaaaaa4', `${t} – Akustik`, 'Studio Sessions', '3:48')] } } }); }
    if (q.url.startsWith('/oembed')) return json({ title: 'Geteiltes Video', author_name: 'Ein Kanal' });
    if (q.url.startsWith('/json/stations/search')) return json([{ name: 'WDR 2 Rheinland ', url_resolved: 'http://wdr.example/2.mp3', codec: 'MP3', bitrate: 128, country: 'Germany', favicon: '' }, { name: 'WDR 2 Ruhr', url_resolved: 'http://wdr.example/3.mp3', codec: 'MP3', bitrate: 128, country: 'Germany', favicon: '' }]);
    if (q.url.startsWith('/v1/forecast')) return json({ current: { temperature_2m: 3.4, weather_code: 3, is_day: 1 }, daily: { time: ['2026-12-25', '2026-12-26', '2026-12-27'], temperature_2m_max: [4.4, 6, 2.1], temperature_2m_min: [0.2, 1, -2.4], weather_code: [3, 61, 71], precipitation_probability_max: [10, 80, 60] } });
    if (q.url.startsWith('/v1/search')) return json({ results: [{ name: 'Köln', admin1: 'Nordrhein-Westfalen', country: 'Deutschland', latitude: 50.94, longitude: 6.96 }] });
    r.writeHead(404); r.end();
  });
  const p = await hoere(s, port); return { port: p, url: `http://127.0.0.1:${p}`, log, zu: () => { s.close(); s.closeAllConnections(); } };
}

/** Ersatz für den Windows-Teil: ein PC mit zwei Bildschirmen */
function pc({ daten, spielerAuf = () => {} }) {
  const Pc = require(path.join(HUB, 'lib', 'pc.js')), p = new Pc({ daten, an: false, couch: path.join(daten, 'couch.json') }), log = [];
  const z = { vol: 40, mute: false, medien: { app: 'Spotify', titel: 'Blinding Lights', kuenstler: 'The Weeknd', spielt: true, pos: 61, dauer: 200 }, prozesse: ['explorer.exe', 'spotify.exe'] };
  p.an = true;
  p.tu = async (tun, d = {}) => {
    log.push({ tun, ...d });
    if (tun === 'stand') return { ok: true, ...z }; if (tun === 'laut') z.vol = d.wert; if (tun === 'stumm') z.mute = d.an;
    if (tun === 'monitore') return { ok: true, liste: [{ id: 'A', name: 'LG ULTRAGEAR+', x: 0, y: 0, b: 2560, h: 1440, haupt: true }, { id: 'B', name: 'SAMSUNG', x: 2560, y: 0, b: 1920, h: 1080, haupt: false }] };
    if (tun === 'programme') return { ok: true, liste: [{ name: 'Discord', id: 'Discord' }, { name: 'OBS Studio', id: 'OBS' }, { name: 'Spotify', id: 'Spotify.AB' }, { name: 'Steam', id: 'Steam' }] };
    if (tun === 'medien') { if (d.was === 'pause' || (d.was === 'toggle' && z.medien.spielt)) z.medien.spielt = false; else if (d.was === 'play' || d.was === 'toggle') z.medien.spielt = true; } return { ok: true };
  };
  p.oeffneSpieler = (nr, url) => { log.push({ spieler: nr }); spielerAuf(nr, url); }; p.schliesseSpieler = nr => { log.push({ spielerZu: nr }); p.emit('spielerZu', nr); };
  return { pc: p, log, z };
}
module.exports = { keylight, dlnaDial, samsung, lg, cast, jarvis, alexaKlasse, netz, pc };
