'use strict';
/* Kleine Helfer: HTTP zu Geräten, Suche im WLAN (SSDP, mDNS), Aufwecken, Dateien. */
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const dgram = require('node:dgram');
const net = require('node:net');
const crypto = require('node:crypto');

const pause = ms => new Promise(r => setTimeout(r, ms));
const klemm = (v, a, b) => Math.min(b, Math.max(a, v));
const neueId = (n = 6) => crypto.randomBytes(n).toString('hex');
const gleich = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

/** Fehler, dessen Text man dem Nutzer zeigen darf */
class Meldung extends Error {}

/**
 * Node für Android kommt ohne die Unicode-Tabellen (ICU): kein \\p{L}, kein strenger TextDecoder, kein Intl.
 * Darum stehen Buchstaben und Ziffern hier als Bereich, zum Einsetzen in eckige Klammern, und das Entziffern von Text gleich darunter.
 */
const BUCHSTABEN = 'a-zA-Z0-9\\u00aa\\u00b5\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u02c1\\u0300-\\u0374\\u0376-\\u037d\\u0386\\u0388-\\u1fff\\u2c00-\\u2dff\\u3005-\\u3007\\u3031-\\ud7ff\\uf900-\\ufdff\\ufe70-\\ufefc\\uff10-\\uff19\\uff21-\\uff3a\\uff41-\\uff5a\\uff66-\\uffdc';
const W1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
/** Text aus Bytes: UTF-8, und wenn es das nicht ist, Windows-1252 */
function textAus(b) {
  const s = b.toString('utf8'); if (!s.includes('\ufffd') || Buffer.from(s).equals(b)) return s.replace(/^\ufeff/, '');
  return b.toString('latin1').replace(/[\u0080-\u009f]/g, c => W1252[c.charCodeAt(0) - 128]);
}

const ohneV6 = ip => String(ip || '').replace(/^::ffff:/i, '');
function istPrivat(host) {
  const h = ohneV6(host).replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.fritz.box')) return true;
  if (/^f[cd][0-9a-f]{2}:|^fe80:/.test(h)) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return !h.includes('.') && !h.includes(':');
  const [a, b] = [+m[1], +m[2]];
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128);
}
const istLoopback = ip => /^(127\.|::1$)/.test(ohneV6(ip));

/**
 * HTTP zu einem Gerät. Wirft nie, sondern liefert {status, body, headers} oder {error}, so erwarten es die Treiber.
 * Selbst signierte Zertifikate (Hue, Samsung, LG) sind nur im Heimnetz erlaubt.
 */
function http1(o) {
  return new Promise(fertig => {
    let u;
    try { u = new URL(o.url); } catch { return fertig({ error: 'bad-url' }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fertig({ error: 'bad-url' });
    const body = o.body === undefined || o.body === null ? null : Buffer.from(o.body);
    const headers = Object.assign({}, o.headers);
    if (body) headers['Content-Length'] = body.length;
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: o.method || 'GET', headers, rejectUnauthorized: !istPrivat(u.hostname), agent: false }, res => {
      const teile = []; let n = 0;
      res.on('data', d => { n += d.length; if (n > 8e6) req.destroy(new Error('zu groß')); else teile.push(d); });
      res.on('end', () => { clearTimeout(uhr); const b = Buffer.concat(teile); fertig({ status: res.statusCode, headers: res.headers, body: o.roh ? b : b.toString('utf8') }); });
      res.on('error', () => fertig({ error: 'unreachable' }));
    });
    const uhr = setTimeout(() => { req.destroy(); fertig({ error: 'timeout' }); }, o.timeout || 5000);
    req.on('error', e => {
      clearTimeout(uhr);
      const c = e.code || '';
      fertig({ error: c === 'ECONNREFUSED' ? 'refused' : c === 'ENOTFOUND' || c === 'EAI_AGAIN' ? 'unknown-host' : /CERT|SSL|TLS|EPROTO/.test(c) ? 'ssl' : c === 'ETIMEDOUT' ? 'timeout' : 'unreachable' });
    });
    req.end(body || undefined);
  });
}
async function holeJson(o) {
  const r = await http1(typeof o === 'string' ? { url: o } : o);
  if (r.error || r.status >= 400) throw new Meldung(r.error ? 'Keine Verbindung' : `Fehler ${r.status}`);
  try { return JSON.parse(r.body); } catch { throw new Meldung('Unerwartete Antwort'); }
}

/** Eigene IPv4-Adressen, die wahrscheinlichste Heimnetz-Adresse zuerst */
function adressen() {
  const raus = [];
  for (const [name, liste] of Object.entries(os.networkInterfaces())) {
    for (const a of liste || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      const kuenstlich = /virtual|vethernet|vmware|vbox|docker|wsl|hyper-v|hamachi|tailscale|zerotier|vpn|tun|tap|wireguard|loopback|br-/i.test(name);
      const rang = (kuenstlich ? 10 : 0) + (a.address.startsWith('192.168.') ? 0 : a.address.startsWith('10.') ? 1 : 2);
      raus.push({ name, ip: a.address, maske: a.netmask, mac: a.mac, rang });
    }
  }
  return raus.sort((x, y) => x.rang - y.rang);
}
/** Gehört die Adresse zu einem Netz, in dem dieses Gerät gerade hängt? Am Handy zählt das Mobilfunknetz nicht dazu. */
function imSelbenNetz(ip) {
  const z = ohneV6(ip); if (istLoopback(z)) return true; if (!net.isIPv4(z)) return istPrivat(z);
  const zahl = x => x.split('.').reduce((s, t) => s * 256 + +t, 0); return adressen().some(a => { const m = zahl(a.maske); return ((zahl(z) & m) >>> 0) === ((zahl(a.ip) & m) >>> 0); });
}
/** Die eigene Adresse, unter der ein bestimmtes Gerät uns erreicht */
function adresseFuer(ziel) {
  const zahl = ip => ip.split('.').reduce((s, t) => s * 256 + +t, 0);
  const alle = adressen();
  if (net.isIPv4(ohneV6(ziel || ''))) {
    const z = zahl(ohneV6(ziel));
    for (const a of alle) { const m = zahl(a.maske); if (((z & m) >>> 0) === ((zahl(a.ip) & m) >>> 0)) return a.ip; }
    if (istLoopback(ziel)) return '127.0.0.1';
  }
  return alle.length ? alle[0].ip : '127.0.0.1';
}
function rundruf(a) {
  const ip = a.ip.split('.').map(Number), m = a.maske.split('.').map(Number);
  return ip.map((x, i) => (x & m[i]) | (~m[i] & 255)).join('.');
}

/** Weckt ein Gerät per Wake-on-LAN */
async function wecke(mac) {
  const hex = String(mac || '').replace(/[^0-9a-f]/gi, '');
  if (hex.length !== 12 || /^0+$/.test(hex)) throw new Meldung('Zum Einschalten fehlt die Netzwerkadresse (MAC) des Geräts.');
  const paket = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(Buffer.from(hex, 'hex'))]);
  const ziele = [...new Set(['255.255.255.255', ...adressen().map(rundruf)])];
  const s = dgram.createSocket('udp4');
  await new Promise((ok, nein) => { s.once('error', nein); s.bind(0, () => { s.setBroadcast(true); ok(); }); });
  try {
    for (let i = 0; i < 3; i++) {
      for (const z of ziele) for (const p of [9, 7]) await new Promise(ok => s.send(paket, p, z, () => ok()));
      await pause(60);
    }
  } finally { s.close(); }
}

/** Fragt per Multicast auf jeder Netzwerkkarte und sammelt die Antworten */
async function multicast(paket, port, gruppe, ms, nimm) {
  const socks = [];
  const karten = adressen().map(a => a.ip);
  if (!karten.length) karten.push('0.0.0.0');
  await Promise.all(karten.map(ip => new Promise(ok => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', () => { try { s.close(); } catch { /* schon zu */ } ok(); });
    s.on('message', (b, von) => { try { nimm(b, von.address); } catch { /* kaputte Antwort */ } });
    s.bind(0, ip, () => {
      try { if (ip !== '0.0.0.0') s.setMulticastInterface(ip); s.setMulticastTTL(3); } catch { /* egal */ }
      socks.push(s);
      const senden = () => s.send(paket, port, gruppe, () => {});
      senden(); setTimeout(() => { try { senden(); } catch { /* zu */ } }, Math.min(500, ms / 3));
      ok();
    });
  })));
  await pause(ms);
  for (const s of socks) { try { s.close(); } catch { /* zu */ } }
}

/** SSDP: liefert [{ip, st, usn, location, server}] */
async function ssdp(st, ms = 2500) {
  const paket = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
  const raus = new Map();
  await multicast(paket, 1900, '239.255.255.250', ms, (b, ip) => {
    const k = {};
    for (const z of b.toString('utf8').split('\r\n').slice(1)) { const i = z.indexOf(':'); if (i > 0) k[z.slice(0, i).trim().toLowerCase()] = z.slice(i + 1).trim(); }
    if (k.location && (st === 'ssdp:all' || k.st === st)) raus.set(k.location + k.st, { ip, st: k.st, usn: k.usn, location: k.location, server: k.server || '' });
  });
  return [...raus.values()];
}

// ---------- mDNS (Bonjour) ----------
function dnsName(name) {
  return Buffer.concat([...name.split('.').map(t => Buffer.concat([Buffer.from([Buffer.byteLength(t)]), Buffer.from(t)])), Buffer.from([0])]);
}
function liesDns(b) {
  const name = (o, tiefe = 0) => {
    const teile = []; let ende = -1;
    while (o < b.length && tiefe < 20) {
      const n = b[o];
      if (n === 0) { o++; break; }
      if ((n & 0xc0) === 0xc0) { if (ende < 0) ende = o + 2; o = ((n & 0x3f) << 8) | b[o + 1]; tiefe++; continue; }
      teile.push(b.toString('utf8', o + 1, o + 1 + n)); o += n + 1;
    }
    return [teile, ende < 0 ? o : ende];
  };
  let o = 12;
  for (let i = b.readUInt16BE(4); i > 0; i--) o = name(o)[1] + 4;
  const anzahl = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10), raus = [];
  for (let i = 0; i < anzahl && o + 10 < b.length; i++) {
    let n; [n, o] = name(o);
    const typ = b.readUInt16BE(o), len = b.readUInt16BE(o + 8), d = o + 10; o = d + len;
    const e = { name: n.join('.'), erster: n[0], typ };
    if (typ === 12) { const z = name(d)[0]; e.ziel = z.join('.'); e.instanz = z[0]; }
    else if (typ === 33) { e.port = b.readUInt16BE(d + 4); e.ziel = name(d + 6)[0].join('.'); }
    else if (typ === 1) e.ip = [...b.subarray(d, d + 4)].join('.');
    else if (typ === 16) { e.txt = {}; for (let p = d; p < d + len;) { const l = b[p]; const [k, ...w] = b.toString('utf8', p + 1, p + 1 + l).split('='); if (k) e.txt[k.toLowerCase()] = w.join('='); p += l + 1; } }
    else continue;
    raus.push(e);
  }
  return raus;
}
/** mDNS: sucht Dienste wie "_elg._tcp" und liefert [{dienst, name, ip, port, txt}] */
async function mdns(dienste, ms = 2500) {
  const kopf = Buffer.alloc(12); kopf.writeUInt16BE(dienste.length, 4);
  const paket = Buffer.concat([kopf, ...dienste.map(d => Buffer.concat([dnsName(d + '.local'), Buffer.from([0, 12, 0, 1])]))]);
  const raus = new Map();
  await multicast(paket, 5353, '224.0.0.251', ms, (b, von) => {
    const e = liesDns(b);
    for (const p of e.filter(x => x.typ === 12)) {
      const dienst = dienste.find(d => p.name.toLowerCase() === d + '.local');
      if (!dienst) continue;
      const srv = e.find(x => x.typ === 33 && x.name === p.ziel), txt = e.find(x => x.typ === 16 && x.name === p.ziel);
      const a = srv && e.find(x => x.typ === 1 && x.name === srv.ziel);
      const alt = raus.get(p.ziel) || {};
      raus.set(p.ziel, { dienst, name: p.instanz, ip: a ? a.ip : alt.ip || von, port: srv ? srv.port : alt.port, txt: txt ? txt.txt : alt.txt || {} });
    }
  });
  return [...raus.values()];
}

/** Welche Adressen im Heimnetz haben einen dieser Ports offen? → [{ip, ports}] */
async function portsuche(ports, { ms = 700, gleichzeitig = 128 } = {}) {
  const netze = [...new Set(adressen().filter(a => a.rang < 10).map(a => a.ip.split('.').slice(0, 3).join('.')))].slice(0, 2);
  const eigene = new Set(adressen().map(a => a.ip)), auftraege = [], funde = new Map();
  for (const n of netze) for (let i = 1; i < 255; i++) if (!eigene.has(`${n}.${i}`)) for (const p of ports) auftraege.push([`${n}.${i}`, p]);
  const arbeiter = async () => {
    for (let a; (a = auftraege.pop());) {
      const offen = await new Promise(ok => {
        const s = net.connect({ host: a[0], port: a[1] });
        const ende = w => { s.destroy(); ok(w); };
        s.setTimeout(ms, () => ende(false)); s.once('connect', () => ende(true)); s.once('error', () => ende(false));
      });
      if (offen) funde.set(a[0], [...(funde.get(a[0]) || []), a[1]]);
    }
  };
  await Promise.all(Array.from({ length: gleichzeitig }, arbeiter));
  return [...funde].map(([ip, p]) => ({ ip, ports: p.sort((x, y) => x - y) }));
}

// ---------- XML ganz einfach ----------
const entXml = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const zuXml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlWert = (xml, tag) => { const m = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'i').exec(xml || ''); return m ? entXml(m[1].trim()) : ''; };

// ---------- Dateien ----------
function liesJson(datei, sonst) {
  try { return JSON.parse(fs.readFileSync(datei, 'utf8').replace(/^\ufeff/, '')); } catch { return sonst; }
}
/** Erst daneben schreiben, dann umbenennen: ein Absturz hinterlässt nie eine halbe Datei */
function schreibJson(datei, wert) {
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const neu = datei + '.neu';
  fs.writeFileSync(neu, JSON.stringify(wert, null, 2), { mode: 0o600 });
  fs.renameSync(neu, datei);
}

module.exports = { BUCHSTABEN, textAus, imSelbenNetz, pause, klemm, neueId, gleich, Meldung, ohneV6, istPrivat, istLoopback, http: http1, holeJson, adressen, adresseFuer, wecke, ssdp, mdns, liesDns, dnsName, portsuche, entXml, zuXml, xmlWert, liesJson, schreibJson };
