'use strict';
/* Was man abspielen kann: YouTube-Suche, Radiosender, eigene Musik- und Videodateien. */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { http, holeJson, Meldung } = require('./util.js');

const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime' };
const text = x => (!x ? '' : x.simpleText || x.content || (x.runs || []).map(r => r.text).join(''));
const dauer = s => String(s || '').split(':').reduce((a, t) => a * 60 + (+t || 0), 0);

/** YouTube-Nummer aus einem Link (auch aus geteiltem Text) */
function youtubeId(s) {
  const m = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/|embed\/|v\/))([\w-]{11})/i.exec(String(s || ''));
  return m ? m[1] : null;
}
/** Zeitangabe aus einem Link: ?t=90 oder ?t=1m30s */
function linkZeit(s) { const m = /[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(\d+)?s?/.exec(String(s || '')); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; }

/** Sammelt Videos aus der Antwort, egal wo YouTube sie gerade einbaut */
function liesYoutube(j) {
  const raus = [], schon = new Set();
  const dazu = v => { if (v.id && v.titel && !schon.has(v.id)) { schon.add(v.id); raus.push({ art: 'youtube', bild: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, ...v }); } };
  const zeitBadge = o => { let z = ''; const g = x => { if (z || !x || typeof x !== 'object') return; if (typeof x.text === 'string' && /^\d+(:\d\d)+$/.test(x.text)) { z = x.text; return; } Object.values(x).forEach(g); }; g(o); return z; };
  const geh = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(geh);
    if (o.videoRenderer) { const v = o.videoRenderer; dazu({ id: v.videoId, titel: text(v.title), kanal: text(v.ownerText || v.longBylineText), dauer: dauer(text(v.lengthText)), live: !v.lengthText }); return; }
    if (o.lockupViewModel) {
      const v = o.lockupViewModel, m = (v.metadata || {}).lockupMetadataViewModel || {};
      if (/VIDEO/.test(v.contentType || '')) { const zeile = (((m.metadata || {}).contentMetadataViewModel || {}).metadataRows || [])[0]; dazu({ id: v.contentId, titel: text(m.title), kanal: zeile ? text(((zeile.metadataParts || [])[0] || {}).text) : '', dauer: dauer(zeitBadge(v.contentImage)) }); }
      return;
    }
    Object.values(o).forEach(geh);
  };
  geh(j); return raus;
}

class Musik {
  constructor({ konf, daten, youtube = 'https://www.youtube.com', radio = 'https://de1.api.radio-browser.info' }) {
    Object.assign(this, { konf, youtube, radio, cacheDatei: path.join(daten, 'medien.json') });
    this.dateien = new Map(); this.geheim = crypto.randomBytes(24);
    this.zuletzt = new Map();
  }
  async sucheYoutube(q) {
    const key = q.toLowerCase(), alt = this.zuletzt.get(key);
    if (alt && Date.now() - alt.am < 10 * 60e3) return alt.liste;
    const r = await http({ method: 'POST', url: `${this.youtube}/youtubei/v1/search?prettyPrint=false`, timeout: 9000, headers: { 'Content-Type': 'application/json', Origin: 'https://www.youtube.com' },
      body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20261201.00.00', hl: 'de', gl: 'DE' } }, query: q, params: 'EgIQAQ==' }) });
    if (r.error || r.status !== 200) throw new Meldung('YouTube ist gerade nicht erreichbar.');
    let liste; try { liste = liesYoutube(JSON.parse(r.body)).slice(0, 24); } catch { throw new Meldung('YouTube hat unerwartet geantwortet.'); }
    if (this.zuletzt.size > 60) this.zuletzt.clear();
    if (liste.length) this.zuletzt.set(key, { am: Date.now(), liste });
    return liste;
  }
  async ausLink(link) {
    const id = youtubeId(link);
    if (id) {
      const v = { art: 'youtube', id, titel: 'YouTube-Video', bild: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, pos: linkZeit(link) };
      try { const j = await holeJson({ url: `${this.youtube}/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`, timeout: 4000 }); v.titel = j.title || v.titel; v.kanal = j.author_name || ''; } catch { /* Titel ist nicht wichtig */ }
      return v;
    }
    const m = /https?:\/\/[^\s<>"]+/i.exec(link || ''); if (!m) return null;
    const endung = (/\.(\w{3,4})(?:[?#]|$)/.exec(m[0]) || [])[1], mime = MIME[(endung || '').toLowerCase()];
    if (mime) return { art: 'url', url: m[0], mime, titel: decodeURIComponent(m[0].split(/[?#]/)[0].split('/').pop() || 'Datei') };
    return { art: 'seite', url: m[0], titel: m[0].replace(/^https?:\/\/(www\.)?/, '').slice(0, 80) };
  }
  async sucheRadio(q) {
    const j = await holeJson({ url: `${this.radio}/json/stations/search?limit=20&hidebroken=true&order=clickcount&reverse=true&name=${encodeURIComponent(q)}`, headers: { 'User-Agent': 'Zentrale/1.0' }, timeout: 8000 });
    const schon = new Set();
    return j.filter(s => s.url_resolved && !s.hls && /MP3|AAC|OGG|UNKNOWN/i.test(s.codec || 'MP3')).map(s => ({ art: 'radio', url: s.url_resolved, titel: s.name.trim(), kanal: [s.country, s.bitrate ? s.bitrate + ' kbit/s' : ''].filter(Boolean).join(' · '), bild: /^https?:/.test(s.favicon || '') ? s.favicon : '', mime: /AAC/i.test(s.codec) ? 'audio/aac' : /OGG/i.test(s.codec) ? 'audio/ogg' : 'audio/mpeg', live: true }))
      .filter(s => !schon.has(s.url) && schon.add(s.url));
  }

  // ---------- eigene Dateien ----------
  ordner() { return this.konf.ordner && this.konf.ordner.length ? this.konf.ordner : process.env.ZENTRALE_MEDIEN ? process.env.ZENTRALE_MEDIEN.split(path.delimiter) : [path.join(os.homedir(), 'Music'), path.join(os.homedir(), 'Videos')]; }
  async liesOrdner() {
    const neu = new Map();
    const geh = async (o, tiefe) => {
      let l; try { l = await fs.promises.readdir(o, { withFileTypes: true }); } catch { return; }
      for (const e of l) {
        if (neu.size >= 20000 || e.name.startsWith('.')) continue;
        const p = path.join(o, e.name);
        if (e.isDirectory()) { if (tiefe < 8) await geh(p, tiefe + 1); continue; }
        const mime = MIME[path.extname(e.name).slice(1).toLowerCase()];
        if (e.isFile() && mime) neu.set(crypto.createHash('sha1').update(p).digest('hex').slice(0, 16), { pfad: p, mime, titel: path.basename(e.name, path.extname(e.name)).replace(/_/g, ' '), ordner: path.basename(o) });
      }
    };
    for (const o of this.ordner()) await geh(o, 0);
    this.dateien = neu; return neu.size;
  }
  sucheDateien(q) {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean), raus = [];
    for (const [id, d] of this.dateien) { const h = `${d.titel} ${d.ordner}`.toLowerCase(); if (w.every(x => h.includes(x))) { raus.push({ art: 'datei', id, titel: d.titel, kanal: d.ordner, mime: d.mime }); if (raus.length >= 40) break; } }
    return raus;
  }
  /** Adresse mit Unterschrift: Fernseher und Lautsprecher können sich nicht anmelden */
  unterschrift(id, bis) { return crypto.createHmac('sha256', this.geheim).update(`${id}.${bis}`).digest('base64url').slice(0, 32); }
  dateiUrl(id, basis) { const bis = Math.floor(Date.now() / 1000) + 12 * 3600, d = this.dateien.get(id); if (!d) throw new Meldung('Diese Datei gibt es nicht mehr.'); return `${basis}/medien/${id}${path.extname(d.pfad).toLowerCase()}?bis=${bis}&s=${this.unterschrift(id, bis)}`; }
  liefere(req, res, id, bis, s) {
    id = id.replace(/\.\w+$/, '');
    const d = this.dateien.get(id), soll = this.unterschrift(id, bis);
    if (!d || !(+bis > Date.now() / 1000) || String(s).length !== soll.length || !crypto.timingSafeEqual(Buffer.from(String(s)), Buffer.from(soll))) { res.writeHead(404); return res.end(); }
    let groesse; try { groesse = fs.statSync(d.pfad).size; } catch { res.writeHead(404); return res.end(); }
    const kopf = { 'Content-Type': d.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'transferMode.dlna.org': 'Streaming', 'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); let von = 0, ende = groesse - 1, status = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { von = +m[1]; if (m[2]) ende = Math.min(ende, +m[2]); } else von = Math.max(0, groesse - +m[2]);
      if (von > ende || von >= groesse) { res.writeHead(416, { 'Content-Range': `bytes */${groesse}` }); return res.end(); }
      status = 206; kopf['Content-Range'] = `bytes ${von}-${ende}/${groesse}`;
    }
    kopf['Content-Length'] = groesse ? ende - von + 1 : 0;
    res.writeHead(status, kopf);
    if (req.method === 'HEAD' || !groesse) return res.end();
    const strom = fs.createReadStream(d.pfad, { start: von, end: ende });
    strom.on('error', () => res.destroy()); res.on('close', () => strom.destroy()); strom.pipe(res);
  }
}
module.exports = Object.assign(Musik, { youtubeId, linkZeit, liesYoutube, MIME });
