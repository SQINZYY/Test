'use strict';
/*
 * „Alexa, schalte Filmabend ein“ ganz ohne Skill und ohne Cloud-Konto: Die Zentrale gibt sich im WLAN als Philips-Hue-Bridge aus.
 * Echo-Geräte finden sie mit „Alexa, suche nach Geräten“ und können dann alles schalten, was der Nutzer freigegeben hat.
 * Echos verlangen Port 80. Ist der belegt, geht dieser Teil nicht.
 */
const http = require('node:http'), dgram = require('node:dgram'), crypto = require('node:crypto');
const { adresseFuer, adressen, ohneV6, istPrivat, zuXml, klemm } = require('./util.js');

const GRUPPE = '239.255.255.250', SCHLUESSEL = 'zentrale0nachbau0hue0bridge00000';
const xy = require('./treiber/zuhause-drivers.js').color;

class HueNachbau {
  /** quelle(): [{id, name, an, bri, farbig, weiss, st}] · schalte(id, {on, bri, color, ct}) · sonst(req, res): alles, was keine Hue-Anfrage ist */
  constructor({ kennung, quelle, schalte, sonst, port = 80, ssdpPort = 1900 }) {
    Object.assign(this, { quelle, schalte, sonst, port, ssdpPort });
    this.serie = crypto.createHash('sha1').update(String(kennung)).digest('hex').slice(0, 12);
    this.bridge = (this.serie.slice(0, 6) + 'fffe' + this.serie.slice(6)).toUpperCase();
    this.uuid = `2f402f80-da50-11e1-9b23-${this.serie}`; this.an = false; this.fehler = ''; this.eben = new Map();
  }
  async start() {
    if (this.an) return;
    this.server = http.createServer((q, s) => this.anfrage(q, s).catch(() => { if (!s.headersSent) s.writeHead(500); s.end(); }));
    try { await new Promise((ok, nein) => { this.server.once('error', nein); this.server.listen(this.port, () => ok()); }); } catch (e) {
      this.server = null; this.fehler = e.code === 'EADDRINUSE' ? 'Port 80 ist auf diesem PC schon belegt (zum Beispiel durch einen Webserver).' : 'Port 80 ließ sich nicht öffnen.'; return;
    }
    this.port = this.server.address().port; this.fehler = '';
    const s = this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', () => { this.fehler = 'Die Suche im WLAN (SSDP) ist blockiert.'; });
    s.on('message', (b, von) => {
      const t = b.toString('utf8'); if (!/^M-SEARCH/i.test(t) || !/ssdp:discover/i.test(t)) return;
      const st = (/^ST:\s*(.+?)\s*$/im.exec(t) || [])[1] || '';
      if (!/^(ssdp:all|upnp:rootdevice|urn:schemas-upnp-org:device:basic:1)$/i.test(st)) return;
      for (const [a, u] of [['upnp:rootdevice', `uuid:${this.uuid}::upnp:rootdevice`], ['urn:schemas-upnp-org:device:basic:1', `uuid:${this.uuid}`]]) s.send(this.antwort(von.address, a, u), von.port, von.address, () => {});
    });
    await new Promise(ok => { s.once('error', ok); s.bind(this.ssdpPort, () => { for (const a of adressen()) { try { s.addMembership(GRUPPE, a.ip); } catch { /* Karte ohne Multicast */ } } ok(); }); });
    this.an = true;
  }
  antwort(ip, st, usn) {
    return Buffer.from(['HTTP/1.1 200 OK', 'CACHE-CONTROL: max-age=60', 'EXT:', `LOCATION: http://${adresseFuer(ip)}:${this.port}/description.xml`, 'SERVER: FreeRTOS/6.0.5, UPnP/1.0, IpBridge/1.56.0', `hue-bridgeid: ${this.bridge}`, `ST: ${st}`, `USN: ${usn}`, '', ''].join('\r\n'));
  }
  stoppe() { this.an = false; if (this.server) { this.server.close(); this.server.closeAllConnections(); this.server = null; } if (this.udp) { try { this.udp.close(); } catch { /* zu */ } this.udp = null; } }

  // Nummern bleiben über Neustarts gleich, damit Alexa ihre Geräte wiederfindet
  nummer(id) { return String(parseInt(crypto.createHash('md5').update(id).digest('hex').slice(0, 7), 16) % 900000 + 1000); }
  als(g) {
    const h = crypto.createHash('md5').update(g.id).digest('hex'), e = this.eben.get(g.id), st = e && Date.now() - e.am < 3500 ? { ...g.st, ...e.st } : g.st || {};
    const an = !!st.on, bri = klemm(Math.round((st.bri || 100) * 2.54), 1, 254), state = { on: an, bri, alert: 'none', mode: 'homeautomation', reachable: true };
    let typ = 'Dimmable light', modell = 'LWB010';
    if (g.weiss) { typ = 'Color temperature light'; modell = 'LTW010'; Object.assign(state, { colormode: 'ct', ct: klemm(Math.round(1e6 / (st.ct || 4000)), 153, 500) }); }
    if (g.farbig) {
      typ = 'Extended color light'; modell = 'LCT015';
      const [hu, sa] = xy.rgbToHsv(...(xy.hexToRgb(st.color || '#ffffff') || [255, 255, 255]));
      Object.assign(state, { colormode: st.color ? 'hs' : 'ct', hue: Math.round(hu / 360 * 65535), sat: Math.round(sa * 2.54), xy: xy.rgbToXy(...(xy.hexToRgb(st.color || '#ffffff'))), ct: klemm(Math.round(1e6 / (st.ct || 4000)), 153, 500), effect: 'none' });
    }
    return { state, type: typ, name: g.name, modelid: modell, manufacturername: 'Signify Netherlands B.V.', productname: typ, uniqueid: `00:17:88:01:${h.slice(0, 2)}:${h.slice(2, 4)}:${h.slice(4, 6)}:${h.slice(6, 8)}-0b`, swversion: '1.50.2_r30933' };
  }
  async anfrage(req, res) {
    const ip = ohneV6(req.socket.remoteAddress), pfad = req.url.split('?')[0].replace(/\/+$/, '');
    const json = (d, status = 200) => { const b = JSON.stringify(d); res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b) }); res.end(b); };
    if (!istPrivat(ip)) { res.writeHead(403); return res.end(); }
    if (pfad === '/description.xml') {
      const basis = `http://${adresseFuer(ip)}:${this.port}/`;
      const x = `<?xml version="1.0" encoding="UTF-8" ?><root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><URLBase>${zuXml(basis)}</URLBase><device><deviceType>urn:schemas-upnp-org:device:Basic:1</deviceType><friendlyName>Philips hue (${adresseFuer(ip)})</friendlyName><manufacturer>Signify</manufacturer><manufacturerURL>http://www.philips-hue.com</manufacturerURL><modelDescription>Philips hue Personal Wireless Lighting</modelDescription><modelName>Philips hue bridge 2015</modelName><modelNumber>BSB002</modelNumber><modelURL>http://www.philips-hue.com</modelURL><serialNumber>${this.serie}</serialNumber><UDN>uuid:${this.uuid}</UDN></device></root>`;
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(x) }); return res.end(x);
    }
    const m = /^\/api(?:\/([^/]+))?(?:\/(.*))?$/.exec(pfad);
    // Eigene Schnittstelle der Zentrale beginnt auch mit /api, kommt aber nur über den Hauptport
    if (!m) return this.sonst ? this.sonst(req, res) : (res.writeHead(404), res.end());
    let body = {};
    if (req.method === 'POST' || req.method === 'PUT') { let t = ''; for await (const d of req) { t += d; if (t.length > 1e5) return json([], 413); } try { body = JSON.parse(t || '{}'); } catch { return json([{ error: { type: 2, address: '/', description: 'body contains invalid json' } }]); } }
    if (!m[1]) return req.method === 'POST' ? json([{ success: { username: SCHLUESSEL } }]) : json([{ error: { type: 4, address: '/', description: 'method, GET, not available' } }]);
    const konfig = { name: 'Zentrale', bridgeid: this.bridge, modelid: 'BSB002', apiversion: '1.56.0', swversion: '1956178040', mac: this.serie.match(/../g).join(':'), linkbutton: true, ipaddress: `${adresseFuer(ip)}:${this.port}` };
    if (m[1] === 'config') return json(konfig);
    const alle = this.quelle(), teile = (m[2] || '').split('/').filter(Boolean), lichter = () => Object.fromEntries(alle.map(g => [this.nummer(g.id), this.als(g)]));
    if (!teile.length) return json({ lights: lichter(), groups: {}, config: konfig, scenes: {}, schedules: {}, sensors: {}, rules: {} });
    if (teile[0] === 'config') return json(konfig);
    if (teile[0] !== 'lights') return json({});
    if (teile.length === 1) return json(lichter());
    const g = alle.find(x => this.nummer(x.id) === teile[1]);
    if (!g) return json([{ error: { type: 3, address: `/lights/${teile[1]}`, description: `resource, /lights/${teile[1]}, not available` } }], 404);
    if (teile.length === 2) return json(this.als(g));
    if (teile[2] !== 'state' || req.method !== 'PUT') return json([]);
    const ch = {};
    if (body.on === false) ch.on = false;
    else {
      ch.on = true;
      if (typeof body.bri === 'number') ch.bri = klemm(Math.round(body.bri / 2.54), 1, 100);
      if (typeof body.ct === 'number') ch.ct = Math.round(1e6 / body.ct);
      if (Array.isArray(body.xy)) ch.color = xy.rgbToHex(...xy.xyToRgb(...body.xy));
      else if (typeof body.hue === 'number') ch.color = xy.rgbToHex(...xy.hsvToRgb(Math.round(body.hue / 65535 * 360), Math.round((body.sat ?? 254) / 2.54), 100));
    }
    // Alexa fragt sofort nach, ob es geklappt hat. Bis das Gerät antwortet, zählt der gewünschte Zustand.
    this.eben.set(g.id, { am: Date.now(), st: ch });
    this.schalte(g.id, ch);
    json(Object.keys(body).map(k => ({ success: { [`/lights/${teile[1]}/state/${k}`]: body[k] } })));
  }
}
module.exports = HueNachbau;
