'use strict';
/* Chromecast, Google TV und Lautsprecher mit Google Cast (Protokoll „Cast V2“, Port 8009). */
const tls = require('node:tls');
const { Meldung } = require('../util.js');
const Leitungen = require('./leitung.js');
const dial = require('./dial.js');

const NS = 'urn:x-cast:com.google.cast.', PLAYER = 'CC1AD845';

// Nachricht: 1 Version, 2 von, 3 an, 4 Bereich, 5 Art (0 = Text), 6 Text
const varint = n => { const b = []; while (n > 127) { b.push((n & 127) | 128); n = Math.floor(n / 128); } b.push(n); return Buffer.from(b); };
function packe(von, an, bereich, text) {
  const feld = (nr, s) => { const d = Buffer.from(s); return Buffer.concat([Buffer.from([nr << 3 | 2]), varint(d.length), d]); };
  const m = Buffer.concat([Buffer.from([8, 0]), feld(2, von), feld(3, an), feld(4, bereich), Buffer.from([40, 0]), feld(6, text)]);
  const k = Buffer.alloc(4); k.writeUInt32BE(m.length); return Buffer.concat([k, m]);
}
function entpacke(b) {
  const r = {}; let o = 0;
  const lies = () => { let n = 0, f = 1, x; do { x = b[o++]; n += (x & 127) * f; f *= 128; } while (x & 128); return n; };
  while (o < b.length) { const t = lies(), nr = t >> 3; if ((t & 7) === 0) r[nr] = lies(); else if ((t & 7) === 2) { const n = lies(); r[nr] = b.toString('utf8', o, o + n); o += n; } else break; }
  return { von: r[2], an: r[3], bereich: r[4], text: r[6] };
}

module.exports = () => {
  const leitungen = new Leitungen(10 * 60e3);
  function oeffne(v) {
    return new Promise((ok, nein) => {
      const s = tls.connect({ host: v.host, port: v.port || 8009, rejectUnauthorized: false, timeout: 5000 });
      let puffer = Buffer.alloc(0), nr = 0, offen = false; const warten = new Map(), verbunden = new Set();
      const l = {
        stand: null, medien: null,
        lebt: () => !s.destroyed, zu: () => s.destroy(),
        sende(an, bereich, daten) {
          if (!verbunden.has(an)) { verbunden.add(an); s.write(packe('sender-0', an, NS + 'tp.connection', JSON.stringify({ type: 'CONNECT', origin: {} }))); }
          s.write(packe('sender-0', an, bereich, JSON.stringify(daten)));
        },
        frag(an, bereich, daten, ms = 6000) {
          return new Promise((gut, schlecht) => {
            const requestId = ++nr, uhr = setTimeout(() => { warten.delete(requestId); schlecht(new Meldung('Das Gerät antwortet nicht.')); }, ms);
            warten.set(requestId, n => { clearTimeout(uhr); gut(n); });
            l.sende(an, bereich, { ...daten, requestId });
          });
        }
      };
      s.on('secureConnect', () => { offen = true; s.setTimeout(0); ok(l); });
      s.on('data', d => {
        puffer = Buffer.concat([puffer, d]);
        while (puffer.length >= 4) {
          const n = puffer.readUInt32BE(0); if (n > 1e6) return s.destroy(); if (puffer.length < 4 + n) break;
          const m = entpacke(puffer.subarray(4, 4 + n)); puffer = puffer.subarray(4 + n);
          let j; try { j = JSON.parse(m.text); } catch { continue; }
          if (j.type === 'PING') { l.sende(m.von, NS + 'tp.heartbeat', { type: 'PONG' }); continue; }
          if (j.type === 'CLOSE') { verbunden.delete(m.von); l.medien = null; continue; }
          if (j.type === 'RECEIVER_STATUS') l.stand = j.status;
          if (j.type === 'MEDIA_STATUS') l.medien = (j.status || [])[0] || null;
          const w = warten.get(j.requestId); if (w) { warten.delete(j.requestId); w(j); }
        }
      });
      const weg = () => { s.destroy(); if (!offen) nein(new Meldung('Cast-Gerät nicht erreichbar.')); };
      s.on('error', weg); s.on('timeout', weg); s.on('close', weg);
    });
  }
  const leitung = v => leitungen.hole(v.id, () => oeffne(v));
  const app = st => ((st && st.applications) || []).find(a => !a.isIdleScreen) || null;

  const T = {
    label: 'Google Cast',
    async geraete(v) {
      return [{ ref: 'cast', name: v.name || 'Chromecast', room: '', kind: /tv|chromecast|shield/i.test(v.modell || v.name || '') ? 'tv' : 'speaker', pick: true, st: await T.lies(v), caps: { vol: true, mute: true, media: true, seek: true, url: true, yt: !!v.dial, nurAbspielen: true } }];
    },
    async lies(v) {
      const l = await leitung(v), r = await l.frag('receiver-0', NS + 'receiver', { type: 'GET_STATUS' }), a = app(r.status);
      const st = { ok: true, on: !!a, vol: Math.round(((r.status.volume || {}).level || 0) * 100), mute: !!(r.status.volume || {}).muted, app: a ? a.displayName : '', playing: false, title: '', pos: 0, dur: 0 };
      if (a && (a.namespaces || []).some(n => n.name === NS + 'media')) {
        const m = await l.frag(a.transportId, NS + 'media', { type: 'GET_STATUS' }).catch(() => null), s = m && (m.status || [])[0];
        if (s) { const i = (s.media || (l.medien && l.medien.media) || {}), md = i.metadata || {}; Object.assign(st, { playing: s.playerState === 'PLAYING' || s.playerState === 'BUFFERING', pos: s.currentTime || 0, dur: i.duration || 0, title: md.title || '', artist: md.artist || md.subtitle || '', img: md.images && md.images[0] ? md.images[0].url : '' }); }
      }
      return st;
    },
    stand: async v => ({ cast: await T.lies(v) }),
    async setze(v, g, ch) { if (ch.on) throw new Meldung('Schick einfach etwas zum Abspielen hin, dann geht das Gerät an.'); return T.befehl(v, g, 'stop'); },
    async befehl(v, g, name, w) {
      if (name === 'yt') { if (!v.dial) throw new Meldung('YouTube geht auf diesem Gerät nur über die YouTube-App.'); await dial.youtube(v.dial, w.id, w.pos); return { on: true, app: 'YouTube', title: w.titel || '' }; }
      const l = await leitung(v), receiver = d => l.frag('receiver-0', NS + 'receiver', d);
      if (name === 'vol') { await receiver({ type: 'SET_VOLUME', volume: { level: w / 100 } }); return { vol: w }; }
      if (name === 'mute') { await receiver({ type: 'SET_VOLUME', volume: { muted: !!w } }); return { mute: !!w }; }
      if (name === 'url') {
        const r = await l.frag('receiver-0', NS + 'receiver', { type: 'LAUNCH', appId: PLAYER }, 15000), a = r.status && r.status.applications && r.status.applications[0];
        if (!a) throw new Meldung('Das Cast-Gerät konnte den Player nicht starten.');
        const m = await l.frag(a.transportId, NS + 'media', { type: 'LOAD', autoplay: true, currentTime: w.pos || 0, media: { contentId: w.url, contentType: w.mime || 'video/mp4', streamType: w.live ? 'LIVE' : 'BUFFERED', metadata: { metadataType: 0, title: w.titel || '', subtitle: w.kuenstler || '', images: w.bild ? [{ url: w.bild }] : [] } } }, 15000);
        if (/FAILED|CANCELLED|INVALID/.test(m.type)) throw new Meldung('Dieses Format kann das Cast-Gerät nicht abspielen.');
        return { on: true, playing: true, title: w.titel || '' };
      }
      const r = await receiver({ type: 'GET_STATUS' }), a = app(r.status);
      if (name === 'stop') { if (a) await receiver({ type: 'STOP', sessionId: a.sessionId }); return { on: false, playing: false, title: '', app: '' }; }
      if (!a) throw new Meldung('Dort läuft gerade nichts.');
      const m = await l.frag(a.transportId, NS + 'media', { type: 'GET_STATUS' }), s = (m.status || [])[0];
      if (!s) throw new Meldung('Dort läuft gerade nichts.');
      if (name === 'toggle') name = s.playerState === 'PLAYING' ? 'pause' : 'play';
      const typ = { play: 'PLAY', pause: 'PAUSE', next: 'QUEUE_UPDATE', prev: 'QUEUE_UPDATE', seek: 'SEEK' }[name];
      if (!typ) throw new Meldung('Das kann dieses Gerät nicht.');
      await l.frag(a.transportId, NS + 'media', { type: typ, mediaSessionId: s.mediaSessionId, ...(name === 'seek' ? { currentTime: w } : name === 'next' ? { jump: 1 } : name === 'prev' ? { jump: -1 } : {}) });
      return name === 'seek' ? { pos: w } : { playing: name !== 'pause' };
    },
    ende: v => leitungen.zu(v.id)
  };
  return T;
};
Object.assign(module.exports, { packe, entpacke });
