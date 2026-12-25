'use strict';
/* HTTP und WebSocket: Oberfläche, Schnittstelle, Zugang. Nur fürs Heimnetz gedacht. */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), os = require('node:os'), dgram = require('node:dgram');
const { WebSocketServer } = require('ws');
const qrcode = require('qrcode-generator');
const { Meldung, ohneV6, istPrivat, istLoopback, adressen, adresseFuer, gleich, neueId, textAus, imSelbenNetz, http: hole } = require('./util.js');
const HueNachbau = require('./hue-nachbau.js');

const WEB = path.join(__dirname, '..', 'web');
const ARTEN = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', woff2: 'font/woff2', webmanifest: 'application/manifest+json', json: 'application/json' };
const KOPF = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com; img-src * data:; media-src * blob:; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const FERNSEHER = /smart-?tv|tizen|web0s|webos|netcast|hbbtv|bravia|\baft[a-z0-9]*\b|googletv|google tv|android tv|appletv|viera|philipstv|roku|crkey/i;
const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const VERSION = require('../package.json').version;

/** %E4 aus der Windows-Eingabeaufforderung ist Latin-1, %C3%A4 ist UTF-8: beides annehmen */
function entziffere(s) {
  const b = []; s = s.replace(/\+/g, ' ');
  for (let i = 0; i < s.length; i++) { const m = s[i] === '%' && /^[0-9a-f]{2}$/i.test(s.substr(i + 1, 2)); if (m) { b.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; } else b.push(...Buffer.from(s[i])); }
  return textAus(Buffer.from(b));
}
const frage = u => Object.fromEntries((u.split('?')[1] || '').split('&').filter(Boolean).map(t => { const i = t.indexOf('='); return i < 0 ? [entziffere(t), ''] : [entziffere(t.slice(0, i)), entziffere(t.slice(i + 1))]; }));

class Server {
  constructor(hub, { schluessel = neueId(24), log = () => {} } = {}) {
    this.hub = hub; this.schluessel = schluessel; this.log = log; this.fluechtig = new Map(); this.einmal = new Map(); this.anfragen = new Map(); this.falsch = new Map(); this.leitungen = new Set();
    hub.playerLink = nr => { const k = neueId(24); this.einmal.set(k, { bis: Date.now() + 60e3, client: { id: `player${nr}`, name: 'PC-Player', art: 'player' } }); return `http://127.0.0.1:${this.port}/spieler?nr=${nr}&e=${k}`; };
    hub.on('geaendert', w => this.verteile(w)); hub.on('teil', (typ, d) => this.anAlle({ typ, d })); hub.on('hinweis', t => this.anAlle({ typ: 'hinweis', text: t }));
    this.api = this.baueApi();
  }
  async start(port) {
    this.http = http.createServer((q, s) => this.anfrage(q, s).catch(e => { this.log(e); if (!s.headersSent) s.writeHead(500); s.end(); }));
    this.http.on('clientError', (e, s) => s.destroy());
    await new Promise((ok, nein) => { this.http.once('error', nein); this.http.listen(port, () => ok()); });
    this.port = this.http.address().port;
    const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    this.http.on('upgrade', (req, sock, kopf) => { const w = this.wer(req); if (!w || !req.url.startsWith('/ws') || !this.hostOk(req) || !this.herkunftOk(req)) { sock.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; } wss.handleUpgrade(req, sock, kopf, ws => this.leitung(ws, w)); });
    this.puls = setInterval(() => { for (const l of this.leitungen) { if (!l.lebt) { l.ws.terminate(); continue; } l.lebt = false; try { l.ws.ping(); } catch { /* zu */ } } }, 20e3); this.puls.unref();
    this.hue = new HueNachbau({ kennung: this.hub.konf.id, port: this.huePort ?? 80, ssdpPort: this.ssdpPort ?? 1900, quelle: () => this.hueGeraete(), schalte: (id, ch) => this.hueSchalte(id, ch), sonst: (q, s) => { s.writeHead(302, { Location: `http://${(q.headers.host || '').replace(/:\d+$/, '') || adresseFuer(ohneV6(q.socket.remoteAddress))}:${this.port}/` }); s.end(); } });
    if (this.hub.konf.hueAn) await this.hue.start();
    return this.port;
  }
  /** Antwortet der Handy-App, die im WLAN „Wo ist die Zentrale?“ ruft */
  startSuche(port = 8442) { const s = this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true }); s.on('error', () => {}); s.on('message', (b, von) => { if (b.toString() === 'ZENTRALE?' && istPrivat(von.address)) s.send(JSON.stringify({ zentrale: 1, id: this.hub.konf.id, name: this.hub.konf.name, port: this.port, wo: this.hub.ort }), von.port, von.address, () => {}); }); s.bind(port, () => { try { s.setBroadcast(true); } catch { /* egal */ } }); }
  ende() { clearInterval(this.puls); if (this.hue) this.hue.stoppe(); if (this.udp) try { this.udp.close(); } catch { /* zu */ } for (const l of this.leitungen) l.ws.terminate(); if (this.http) { this.http.close(); this.http.closeAllConnections(); } }

  // ---------- Zugang ----------
  /** Schutz gegen DNS-Rebinding: Die Zentrale antwortet nur unter Adressen aus dem Heimnetz */
  hostOk(req) { const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, ''); return !!h && (istPrivat(h) || h === os.hostname().toLowerCase()); }
  herkunftOk(req) { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } }
  /** Wer fragt? → {client, quelle, kopf} oder null. kopf = nicht über Cookie angemeldet (kein CSRF möglich) */
  wer(req) {
    // Am Handy und am Fernseher könnte jede andere App so tun, als wäre sie Jarvis. Dort gilt das nicht.
    const x = req.headers['x-zentrale']; if (x && this.hub.ort === 'pc' && istLoopback(req.socket.remoteAddress)) return { client: { id: 'lokal', name: 'Programm auf dem PC', art: 'api' }, quelle: x === 'jarvis' ? 'jarvis' : 'programm', kopf: true };
    const b = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || ''), c = /(?:^|;\s*)zentrale=([\w-]+)/.exec(req.headers.cookie || ''), t = b ? b[1] : c && c[1]; if (!t) return null;
    const f = this.fluechtig.get(t); if (f) return { client: f, quelle: 'tv', kopf: !!b };
    const h = Buffer.from(hash(t)), cl = this.hub.konf.clients.find(k => [k.token, ...(k.mehr || [])].some(x => x.length === h.length && crypto.timingSafeEqual(Buffer.from(x), h))); if (!cl) return null;
    if (Date.now() - (cl.zuletzt || 0) > 3600e3) { cl.zuletzt = Date.now(); this.hub.sichern(); }
    return { client: cl, quelle: cl.id === this.hub.konf.pcClient ? 'app' : cl.art === 'tv' ? 'tv' : cl.art === 'api' ? 'programm' : 'app', kopf: !!b };
  }
  neuerClient(name, art) {
    const token = crypto.randomBytes(32).toString('base64url'), c = { id: neueId(4), name: String(name || 'Gerät').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Gerät', art: ['handy', 'pc', 'tv', 'api'].includes(art) ? art : 'handy', token: hash(token), seit: Date.now(), zuletzt: Date.now() };
    this.hub.konf.clients.push(c); this.hub.sichern(); this.verteile(['clients']); return { token, c };
  }
  keks(token) { return `zentrale=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`; }
  sperre(ip) { const f = this.falsch.get(ip) || { n: 0, bis: 0 }; if (f.bis > Date.now()) throw new Meldung(`Zu viele Versuche. Warte ${Math.ceil((f.bis - Date.now()) / 1000)} Sekunden.`); return f; }
  pruefePin(ip, pin) {
    const f = this.sperre(ip), g = this.sperre('alle');
    if (gleich(String(pin || '').replace(/\D/g, ''), this.hub.konf.pin)) { this.falsch.delete(ip); return; }
    for (const [k, x, max] of [[ip, f, 5], ['alle', g, 20]]) { x.n++; if (x.n >= max) { x.bis = Date.now() + 60e3 * 2 ** Math.min(6, Math.floor(x.n / max) - 1); } this.falsch.set(k, x); }
    throw new Meldung('Diese PIN stimmt nicht.');
  }

  // ---------- Anfragen ----------
  async anfrage(req, res) {
    const ip = ohneV6(req.socket.remoteAddress), pfad = req.url.split('?')[0], q = frage(req.url), json = (d, status = 200, kopf = {}) => { const b = Buffer.from(JSON.stringify(d)); res.writeHead(status, { ...KOPF, 'Content-Type': ARTEN.json + '; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length, ...kopf }); res.end(b); };
    if (!istPrivat(ip) || !this.hostOk(req) || (this.hub.ort !== 'pc' && !imSelbenNetz(ip))) return json({ fehler: 'Nur aus dem Heimnetz.' }, 403);
    // Bilder, Musik, Videos für Fernseher und Lautsprecher: Zugang steckt in der unterschriebenen Adresse
    const med = /^\/medien\/([0-9a-f]{16}(?:\.\w+)?)$/.exec(pfad); if (med && (req.method === 'GET' || req.method === 'HEAD')) return this.hub.musik.liefere(req, res, med[1], q.bis, q.s);
    const hk = /^\/hook\/([0-9a-f]+)\/(.+)$/.exec(pfad);
    if (hk) { if (!gleich(hk[1], this.hub.konf.hook)) return json({ fehler: 'Unbekannt.' }, 404); return json(await this.hub.sag(entziffere(hk[2]), { quelle: 'programm' })); }

    if (pfad.startsWith('/api/')) {
      const name = pfad.slice(5).replace(/\/$/, ''), wer = this.wer(req), offen = { info: 1, koppeln: 1, anfragen: 1, anfrageStand: 1, umzugHolen: 1 };
      if (!this.herkunftOk(req)) return json({ fehler: 'Fremde Seite.' }, 403);
      if (!wer && !offen[name]) return json({ fehler: 'Nicht angemeldet.', anmelden: true }, 401);
      const f = Object.hasOwn(this.api, name) && this.api[name]; if (!f) return json({ fehler: 'Das gibt es nicht.' }, 404);
      let d = q;
      if (req.method === 'POST') { let t = Buffer.alloc(0); for await (const x of req) { t = Buffer.concat([t, x]); if (t.length > 200e3) return json({ fehler: 'Zu groß.' }, 413); } const typ = req.headers['content-type'] || ''; const s = textAus(t); if (/x-www-form-urlencoded/.test(typ)) d = { ...q, ...frage('?' + s) }; else { try { d = { ...q, ...JSON.parse(s || '{}') }; } catch { if (name !== 'sag') return json({ fehler: 'Das ist kein gültiges JSON.' }, 400); d = { ...q, text: s }; } } }
      // Lesen darf GET; ändern nur, wer sich nicht über ein Cookie ausweist (sonst könnte ein fremder Link schalten)
      else if (!['info', 'zustand', 'hilfe', 'qr', 'anfrageStand'].includes(name) && !(wer && wer.kopf)) return json({ fehler: 'Bitte als POST.' }, 405);
      try {
        const r = await f(d, { ...(wer || {}), ip, req, keks: k => res.setHeader('Set-Cookie', k) });
        if (r && r.roh) { res.writeHead(200, { ...KOPF, 'Content-Type': r.typ, 'Cache-Control': 'no-store' }); return res.end(r.roh); }
        return json(r === undefined ? { ok: true } : r);
      } catch (e) { const m = this.hub.sauber(e); return json({ fehler: m.message }, 400); }
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return json({ fehler: 'Das gibt es nicht.' }, 405);
    // Anmeldung per Link: vom Programm auf dem PC (k) oder mit einem einmaligen Code (QR-Code, Player)
    if (q.k && istLoopback(ip) && gleich(q.k, this.schluessel)) { const w = this.wer(req); if (!w || w.quelle !== 'app') { let c = this.hub.konf.clients.find(x => x.id === this.hub.konf.pcClient), token; if (c) { token = crypto.randomBytes(32).toString('base64url'); c.mehr = [hash(token), ...(c.mehr || [])].slice(0, 6); this.hub.sichern(); } else { ({ token, c } = this.neuerClient(...{ pc: ['Dieser PC', 'pc'], handy: ['Handy', 'handy'], tv: ['Fernseher', 'tv'] }[this.hub.ort])); this.hub.konf.pcClient = c.id; } res.setHeader('Set-Cookie', this.keks(token)); } res.writeHead(302, { ...KOPF, Location: pfad }); return res.end(); }
    if (q.e) {
      const e = this.einmal.get(q.e); this.einmal.delete(q.e); const { e: _, ...rest } = q, ziel = pfad + (Object.keys(rest).length ? '?' + new URLSearchParams(rest) : '');
      if (e && e.bis > Date.now() && !(e.client ? false : this.wer(req))) { let token; if (e.client) { token = crypto.randomBytes(32).toString('base64url'); this.fluechtig.set(token, e.client); } else ({ token } = this.neuerClient(this.rateName(req), FERNSEHER.test(req.headers['user-agent'] || '') ? 'tv' : 'handy')); res.setHeader('Set-Cookie', this.keks(token)); }
      res.writeHead(302, { ...KOPF, Location: ziel }); return res.end();
    }
    let datei = pfad === '/' ? (FERNSEHER.test(req.headers['user-agent'] || '') && !/ZentraleApp/.test(req.headers['user-agent'] || '') ? '/tv.html' : '/index.html') : pfad === '/tv' || pfad === '/spieler' ? '/tv.html' : pfad;
    if (!/^\/[\w./-]+$/.test(datei) || datei.includes('..')) return json({ fehler: 'Das gibt es nicht.' }, 404);
    return this.statisch(req, res, path.join(WEB, datei));
  }
  rateName(req) { const u = req.headers['user-agent'] || ''; return FERNSEHER.test(u) ? 'Fernseher' : /iPhone/.test(u) ? 'iPhone' : /iPad|Tablet/.test(u) ? 'Tablet' : /Android/.test(u) ? 'Handy' : /Windows/.test(u) ? 'Windows-PC' : /Mac/.test(u) ? 'Mac' : 'Gerät'; }
  statisch(req, res, datei) {
    let s; try { s = fs.statSync(datei); if (!s.isFile()) throw 0; } catch { res.writeHead(404, KOPF); return res.end('Nicht gefunden'); }
    const etag = `"${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}"`, kopf = { ...KOPF, ETag: etag, 'Cache-Control': 'no-cache', 'Content-Type': ARTEN[path.extname(datei).slice(1)] || 'application/octet-stream' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, kopf); return res.end(); }
    res.writeHead(200, { ...kopf, 'Content-Length': s.size }); if (req.method === 'HEAD') return res.end(); fs.createReadStream(datei).on('error', () => res.destroy()).pipe(res);
  }

  // ---------- Schnittstelle ----------
  baueApi() {
    const h = this.hub, nurMensch = k => { if (k.quelle !== 'app') throw new Meldung('Das geht nur am Handy oder PC, nicht vom Fernseher aus.'); };
    const ok = t => ({ ok: true, ...(t ? { text: t } : {}) });
    return {
      info: (d, k) => ({ zentrale: 1, name: h.konf.name, id: h.konf.id, version: VERSION, wo: h.ort, angemeldet: !!k.client, ...(k.client ? { client: { id: k.client.id, name: k.client.name, art: k.client.art }, macs: adressen().filter(a => a.rang < 10 && !/^(00:)*00$/.test(a.mac)).map(a => a.mac).slice(0, 2) } : {}) }),
      koppeln: (d, k) => { this.pruefePin(k.ip, d.pin); const { token, c } = this.neuerClient(d.name || this.rateName(k.req), d.art); k.keks(this.keks(token)); return { ok: true, id: c.id }; },
      // Fernseher ohne Tastatur: Er zeigt einen Code, ein angemeldetes Gerät lässt ihn zu
      anfragen: (d, k) => {
        for (const [i, a] of this.anfragen) if (a.bis < Date.now() || a.ip === k.ip) this.anfragen.delete(i);
        if (this.anfragen.size >= 4) throw new Meldung('Es warten schon andere Geräte.');
        const id = neueId(16), a = { id, code: String(crypto.randomInt(1000, 10000)), name: String(d.name || this.rateName(k.req)).slice(0, 40), art: d.art === 'tv' ? 'tv' : 'handy', ip: k.ip, bis: Date.now() + 5 * 60e3 }; this.anfragen.set(id, a); this.verteile(['anfragen']); return { id, code: a.code };
      },
      anfrageStand: (d, k) => { const a = this.anfragen.get(d.id); if (!a || a.bis < Date.now() || a.ip !== k.ip) return { weg: true }; if (!a.token) return { warte: true }; this.anfragen.delete(d.id); k.keks(this.keks(a.token)); return { ok: true }; },
      zulassen: (d, k) => { nurMensch(k); const a = [...this.anfragen.values()].find(x => x.code === d.code); if (!a) throw new Meldung('Diese Anfrage ist abgelaufen.'); if (d.ja) { a.token = this.neuerClient(a.name, a.art).token; a.bis = Date.now() + 60e3; } else this.anfragen.delete(a.id); this.verteile(['anfragen']); return ok(); },
      zustand: (d, k) => this.alles(k),
      hilfe: () => h.hilfe(),
      sag: (d, k) => h.sag(d.text ?? d.q, { quelle: k.quelle, client: { ...k.client, schirm: d.schirm } }),
      setze: async d => { await h.setze(d.id, { on: d.on, bri: d.bri, color: d.color, ct: d.ct }); return ok(); },
      setzeAlle: async d => { const r = await Promise.allSettled((d.ids || []).slice(0, 60).map(id => h.setze(id, { on: d.on, bri: d.bri, color: d.color, ct: d.ct }))), f = r.find(x => x.status === 'rejected'); if (f) throw f.reason; return ok(); },
      allesAus: async () => ok(await h.allesAus()),
      befehl: async (d, k) => { if (d.name === 'system' && k.quelle === 'tv') nurMensch(k); await h.befehl(d.id, String(d.name), d.wert); return ok(); },
      suche: async d => { const q = String(d.q || '').trim(); if (!q) return { treffer: [] }; const l = await h.musik.ausLink(q); if (l) return { treffer: [l] }; if (d.art === 'radio') return { treffer: await h.musik.sucheRadio(q) }; if (d.art === 'dateien') return { treffer: h.musik.sucheDateien(q), anzahl: h.musik.dateien.size }; return { treffer: await h.musik.sucheYoutube(q) }; },
      spiele: async d => ok(await h.spiele(d)),
      uebergib: async d => ok(await h.uebergib(d.von, d.zu)),
      warteschlange: async d => { const l = h.laeuft.get(d.id); if (!l) throw new Meldung('Dort läuft gerade nichts.'); if (d.weg !== undefined) l.warten.splice(+d.weg, 1); if (d.jetzt !== undefined) { const [x] = l.warten.splice(+d.jetzt, 1); if (x) await h.starteAuf(d.id, x, { warten: l.warten }); } h.geaendert('stand'); return ok(); },
      spielerZu: d => { const m = /^schirm\/player(\d+)$/.exec(d.id || ''); if (m) h.pc.schliesseSpieler(+m[1]); return ok(); },
      favorit: d => { const w = h.pruefeWas(d.was), g = x => (x.id || x.url || x.titel) === (w.id || w.url || w.titel); delete w.pos; const da = h.konf.favoriten.some(g); h.konf.favoriten = da ? h.konf.favoriten.filter(x => !g(x)) : [w, ...h.konf.favoriten].slice(0, 200); h.sichern(); h.geaendert('zuletzt'); return { ok: true, an: !da }; },
      durchsage: async d => ok(await h.durchsage(d.text, d.ids)),
      erkenne: async () => { const s = await h.pc.erkenne(); return { ok: true, ...s }; },
      // Szenen, Automationen, Timer
      szene: async (d, k) => ok(await h.starteSzene(d.id, k.quelle)),
      szeneSichern: (d, k) => { nurMensch(k); return { ok: true, szene: h.speichereSzene(d) }; }, szeneWeg: (d, k) => { nurMensch(k); h.loescheSzene(d.id); return ok(); }, schnappschuss: () => h.schnappschuss(),
      probiere: (d, k) => { const a = require('./sprache.js').verstehe(String(d.text || ''), h.welt()); return { versteht: !!a, jarvis: !a && h.jarvis.stand().gefunden }; },
      automationSichern: (d, k) => { nurMensch(k); return { ok: true, automation: h.speichereAutomation(d) }; }, automationWeg: (d, k) => { nurMensch(k); h.loescheAutomation(d.id); return ok(); }, automationAn: d => { const a = h.konf.automationen.find(x => x.id === d.id); if (a) { a.an = !!d.an; h.sichern(); h.geaendert('automationen'); } return ok(); }, automationTest: async d => { const a = h.konf.automationen.find(x => x.id === d.id); if (!a) throw new Meldung('Die Automation gibt es nicht mehr.'); const f = await h.fuehreSchritteAus(a.dann, 'automation', 0); if (f.length) throw new Meldung(f[0]); return ok('Hat geklappt.'); },
      timer: d => ok(h.neuerTimer({ s: +d.s, uhr: d.uhr, text: String(d.text || '').slice(0, 300) })), timerWeg: d => { h.konf.timer = h.konf.timer.filter(t => t.id !== d.id); h.sichern(); h.geaendert('timer'); return ok(); },
      // Einrichten
      suchen: async (d, k) => { nurMensch(k); if (this.sucht) return { laeuft: true }; this.sucht = true; try { return { funde: (await h.suche(t => this.anAlle({ typ: 'suche', text: t }))).map(({ token, key, ...f }) => f) }; } finally { this.sucht = false; } },
      verbinde: async (d, k) => { nurMensch(k); return { ok: true, geraete: await h.verbinde(d) }; }, trenne: (d, k) => { nurMensch(k); h.trenne(d.id); return ok(); }, leseNeu: async (d, k) => { nurMensch(k); await h.leseNeu(d.id); return ok(); },
      geraet: (d, k) => { nurMensch(k); const { id, ...a } = d; h.aendereGeraet(id, a); return ok(); },
      wecke: async d => { await h.wecke(d.mac); return ok(); },
      einstellung: async (d, k) => {
        nurMensch(k); const c = h.konf;
        if (d.name !== undefined) c.name = String(d.name).trim().slice(0, 30) || 'Zentrale';
        if (d.ort !== undefined) { c.ort = d.ort && Number.isFinite(+d.ort.lat) && Number.isFinite(+d.ort.lon) ? { name: String(d.ort.name || '').slice(0, 60), lat: +d.ort.lat, lon: +d.ort.lon } : null; h.draussen.letztes = null; }
        if (d.standard) for (const f of ['tv', 'echo', 'musik', 'video']) if (d.standard[f] !== undefined) c.standard[f] = String(d.standard[f] || '');
        if (d.alexaDienst !== undefined) c.alexa.dienst = Object.hasOwn(h.alexa.stand().dienste, d.alexaDienst) ? d.alexaDienst : '';
        if (d.ordner !== undefined) { c.medien.ordner = (d.ordner || []).map(String).filter(Boolean).slice(0, 12); await h.musik.liesOrdner(); }
        if (d.hueAn !== undefined) { c.hueAn = !!d.hueAn; if (c.hueAn) await this.hue.start(); else this.hue.stoppe(); if (c.hueAn && this.hue.fehler) { c.hueAn = false; h.sichern(); throw new Meldung(this.hue.fehler); } }
        if (d.hintergrund !== undefined) c.hintergrund = !!d.hintergrund;
        if (d.jarvisAus !== undefined) { c.jarvis.aus = !!d.jarvisAus; }
        h.sichern(); h.geaendert('einstellungen'); return ok();
      },
      ortSuche: async d => ({ orte: await h.draussen.sucheOrt(String(d.q || '').slice(0, 60)) }),
      wetter: async () => ({ wetter: await h.draussen.wetter() }),
      alexaAnmelden: async (d, k) => { nurMensch(k); h.alexa.anmelden(); return ok(); }, alexaAmPc: async (d, k) => { nurMensch(k); const l = h.alexa.stand().link; if (!l) throw new Meldung('Die Anmeldeseite ist noch nicht bereit.'); await h.pc.befehl('open', l); return ok('Die Anmeldeseite ist am PC offen.'); }, alexaAbmelden: (d, k) => { nurMensch(k); h.alexa.abmelden(); return ok(); },
      jarvis: async (d, k) => { nurMensch(k); if (d.text) await h.jarvis.auftrag(d.text); else if (d.frage !== undefined) await h.jarvis.antworte(d.frage, d.ja); else await h.jarvis.tu(d.tu); return ok(); },
      jarvisLernen: async (d, k) => { nurMensch(k); await h.jarvis.auftrag(this.lernText()); return ok('Jarvis lernt die Zentrale kennen.'); },
      // Geräte, die hinein dürfen
      clients: (d, k) => { nurMensch(k); return this.clients(k); }, clientWeg: (d, k) => { nurMensch(k); h.konf.clients = h.konf.clients.filter(c => c.id !== d.id); h.sichern(); for (const l of this.leitungen) if (l.wer.client.id === d.id) l.ws.close(); this.verteile(['clients']); return ok(); },
      pinNeu: (d, k) => { nurMensch(k); h.konf.pin = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); h.sichern(); this.verteile(['clients']); return ok(); },
      apiSchluessel: (d, k) => { nurMensch(k); return { ok: true, schluessel: this.neuerClient(d.name || 'Eigenes Programm', 'api').token }; },
      qr: (d, k) => { nurMensch(k); const e = neueId(16); this.einmal.set(e, { bis: Date.now() + 10 * 60e3 }); const url = `http://${this.meineIp()}:${this.port}/?e=${e}`, c = qrcode(0, 'M'); c.addData(url); c.make(); return { roh: c.createSvgTag({ cellSize: 8, margin: 16, scalable: true }), typ: ARTEN.svg }; },
      // Umzug: Die Zentrale am PC gibt einen Code aus, mit dem die Zentrale am Handy einmal Geräte, Szenen und Gemerktes abholt
      umzug: (d, k) => { nurMensch(k); const code = neueId(16); this.umzug = { code, bis: Date.now() + 5 * 60e3 }; return { ok: true, code }; },
      umzugHolen: d => { const u = this.umzug; if (!u || u.bis < Date.now() || !gleich(String(d.code || ''), u.code)) throw new Meldung('Dieser Umzug ist abgelaufen.'); this.umzug = null; return { ok: true, daten: h.packe() }; },
      uebernimm: async (d, k) => {
        nurMensch(k); const a = String(d.adresse || ''); if (!/^[\w.-]{1,253}:\d{1,5}$/.test(a) || !istPrivat(a.replace(/:\d+$/, ''))) throw new Meldung('Das ist keine Adresse im Heimnetz.');
        const r = await hole({ url: `http://${a}/api/umzugHolen`, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: d.code }), timeout: 8000 }); let j = {}; try { j = JSON.parse(r.body); } catch { /* unten */ }
        if (!j.daten) throw new Meldung(j.fehler || 'Die Zentrale am PC antwortet nicht.'); return ok(await h.ziehEin(j.daten));
      },
      // Eigene Programme melden sich als Gerät an
      programm: (d, k) => { if (k.quelle === 'tv') nurMensch(k); return { ok: true, id: h.meldeProgramm(d) }; }
    };
  }
  meineIp() { return (adressen()[0] || { ip: '127.0.0.1' }).ip; }
  lernText() {
    return `Merk dir dauerhaft: Auf diesem PC läuft „Zentrale“. Damit steuerst du meine Wohnung (Licht, Key Lights, Fernseher, Alexa, Musik, Videos, Szenen). Schick dafür einen kurzen deutschen Satz mit genau diesem Befehl: curl.exe -s -H "X-Zentrale: jarvis" -G http://127.0.0.1:${this.port}/api/sag --data-urlencode "text=Key Light auf 40 Prozent" – die Antwort ist JSON, "text" kannst du mir vorlesen. Welche Geräte, Szenen und Abspielorte es gibt, zeigt: curl.exe -s -H "X-Zentrale: jarvis" http://127.0.0.1:${this.port}/api/hilfe. Nimm für alles in der Wohnung und für „spiel … auf …“ immer die Zentrale.`;
  }
  clients(k) { return { pin: this.hub.konf.pin, clients: this.hub.konf.clients.map(({ token, mehr, ...c }) => ({ ...c, ich: c.id === k.client.id })) }; }

  // ---------- Alexa ohne Skill ----------
  hueGeraete() {
    const h = this.hub, gs = h.geraete().filter(g => !g.versteckt && g.hue !== false && ['light', 'lamp', 'strip', 'plug', 'switch', 'fan', 'coffee', 'other', 'tv'].includes(g.kind) && !(g.caps || {}).nurAbspielen);
    return [...gs.map(g => ({ id: g.id, name: g.name, farbig: !!g.caps.color, weiss: !!g.caps.ct, st: g.st })), ...h.szenen().filter(s => s.hue !== false).map(s => ({ id: `szene:${s.id}`, name: s.name, st: { on: false, bri: 100 } }))].slice(0, 49);
  }
  hueSchalte(id, ch) { const p = id.startsWith('szene:') ? (ch.on ? this.hub.starteSzene(id.slice(6), 'alexa') : Promise.resolve()) : this.hub.setze(id, ch); p.catch(e => this.hub.emit('hinweis', `Alexa: ${this.hub.sauber(e).message}`)); }

  // ---------- Live-Verbindung ----------
  teile(was, k) {
    const h = this.hub, c = h.konf, d = {}; for (const w of was) {
      if (w === 'geraete' || w === 'stand') { if (w === 'geraete') { d.geraete = h.geraete().map(({ st, aliase, ...g }) => ({ ...g, ...(aliase && aliase.length ? { aliase } : {}) })); } d.stand = Object.fromEntries(h.geraete().map(g => [g.id, g.st])); d.ziele = h.ziele(); d.laeuft = Object.fromEntries([...h.laeuft].map(([i, l]) => [i, { was: l.was, warten: l.warten }])); }
      if (w === 'szenen') d.szenen = h.szenen(); if (w === 'automationen') d.automationen = c.automationen; if (w === 'timer') d.timer = c.timer;
      if (w === 'zuletzt') { d.zuletzt = c.zuletzt; d.favoriten = c.favoriten; }
      if (w === 'einstellungen') d.einstellungen = { name: c.name, ort: c.ort || null, standard: c.standard, ordner: h.musik.ordner(), dateien: h.musik.dateien.size, hueAn: !!c.hueAn, hueFehler: this.hue ? this.hue.fehler : '', jarvisAus: !!c.jarvis.aus, wo: h.ort, hintergrund: !!c.hintergrund, pcDa: h.pc.an, erkennen: h.pc.an && h.pc.kannErkennen, adresse: `http://${this.meineIp()}:${this.port}`, version: VERSION, sonne: h.draussen.sonne() };
      if (w === 'verbindungen' || w === 'geraete') d.verbindungen = c.verbindungen.map(v => ({ id: v.id, typ: v.typ, name: v.name || '', host: v.host || v.url || '' }));
      if (w === 'anfragen' && k.quelle === 'app') d.anfragen = [...this.anfragen.values()].filter(a => !a.token && a.bis > Date.now()).map(a => ({ code: a.code, name: a.name, art: a.art }));
      if (w === 'clients' && k.quelle === 'app') Object.assign(d, { zugang: this.clients(k) }), this.hub.konf.hook && (d.hook = `http://127.0.0.1:${this.port}/hook/${c.hook}/`);
    }
    return d;
  }
  alles(k) { return { ...this.teile(['geraete', 'szenen', 'automationen', 'timer', 'zuletzt', 'einstellungen', 'anfragen', 'clients'], k), alexa: this.hub.alexa.stand(), jarvis: this.hub.jarvis.stand(), jarvisVerlauf: k.quelle === 'app' ? this.hub.jarvis.verlauf.slice(-30) : [], ich: { id: k.client.id, art: k.client.art, name: k.client.name, lokal: k.client.id === this.hub.konf.pcClient } }; }
  verteile(was) { for (const l of this.leitungen) l.sende({ typ: 'neu', ...this.teile(was, l.wer) }); }
  anAlle(d) { for (const l of this.leitungen) { if (d.typ === 'jarvisZeile' && l.wer.quelle !== 'app') continue; l.sende(d); } }
  leitung(ws, wer) {
    const l = { ws, wer, lebt: true, sende: d => { if (ws.readyState === 1 && ws.bufferedAmount < 2e6) ws.send(JSON.stringify(d)); } };
    this.leitungen.add(l); this.hub.zuschauer = this.leitungen.size; this.hub.emit('leitungen'); l.sende({ typ: 'alles', ...this.alles(wer) }); if (this.leitungen.size === 1) this.hub.frischeAuf(true).catch(() => {});
    let schirm = null; const sende = d => l.sende(d);
    ws.on('pong', () => { l.lebt = true; });
    ws.on('message', roh => {
      l.lebt = true; let n; try { n = JSON.parse(roh); } catch { return; }
      if (n.typ === 'schirm') {
        const id = wer.client.art === 'player' ? wer.client.id : `${wer.client.id}${n.tab ? '-' + String(n.tab).replace(/\W/g, '').slice(0, 8) : ''}`;
        if (schirm && schirm !== id) this.hub.schirmWeg(schirm, sende); schirm = id;
        const art = wer.client.art === 'player' ? 'player' : n.tv ? 'tv' : wer.client.art === 'pc' ? 'pc' : 'handy';
        this.hub.schirmDa({ id, name: art === 'player' ? 'PC' + (this.hub.pc.monitore.length > 1 ? ` · ${(this.hub.pc.monitore[+id.slice(6)] || {}).name || ''}` : '') : (wer.client.name || 'Bildschirm') + (art === 'tv' && !/fernseh|tv/i.test(wer.client.name) ? ' (Vollbild)' : ''), art, sende }); l.sende({ typ: 'schirm', id });
      } else if (n.typ === 'keinSchirm') { if (schirm) this.hub.schirmWeg(schirm, sende); schirm = null; } else if (n.typ === 'spielstand' && schirm) this.hub.schirmStand(schirm, n);
    });
    ws.on('error', () => {});
    ws.on('close', () => { this.leitungen.delete(l); this.hub.zuschauer = this.leitungen.size; this.hub.emit('leitungen'); if (schirm) this.hub.schirmWeg(schirm, sende); });
  }
}
module.exports = Object.assign(Server, { entziffere, frage });
