'use strict';
/*
 * Samsung-Fernseher ab 2016 (Tizen): Fernbedienung über WebSocket (8001/8002), Apps, Browser, YouTube.
 * Beim ersten Befehl fragt der Fernseher einmal „Zentrale zulassen?“. Danach merkt sich die Zentrale den Schlüssel.
 */
const WebSocket = require('ws');
const { http, Meldung, wecke, pause } = require('../util.js');
const Leitungen = require('./leitung.js');
const dlna = require('./dlna.js'), dial = require('./dial.js');

const APPS = [
  ['111299001912', 'YouTube'], ['3201907018807', 'Netflix'], ['3201910019365', 'Prime Video'], ['3201901017640', 'Disney+'],
  ['3201606009684', 'Spotify'], ['3202203026841', 'Twitch'], ['3201807016597', 'Apple TV'], ['org.tizen.browser', 'Internet']
];
const TASTEN = {
  hoch: 'KEY_UP', runter: 'KEY_DOWN', links: 'KEY_LEFT', rechts: 'KEY_RIGHT', ok: 'KEY_ENTER', zurueck: 'KEY_RETURN', home: 'KEY_HOME', menue: 'KEY_MENU',
  quelle: 'KEY_SOURCE', sender_plus: 'KEY_CHUP', sender_minus: 'KEY_CHDOWN', lauter: 'KEY_VOLUP', leiser: 'KEY_VOLDOWN', stumm: 'KEY_MUTE', info: 'KEY_INFO', guide: 'KEY_GUIDE',
  play: 'KEY_PLAY', pause: 'KEY_PAUSE', stop: 'KEY_STOP', next: 'KEY_FF', prev: 'KEY_REWIND', hdmi: 'KEY_HDMI', tv: 'KEY_TV',
  ...Object.fromEntries([...'0123456789'].map(z => [z, 'KEY_' + z]))
};

module.exports = env => {
  const leitungen = new Leitungen();
  const info = async v => {
    const r = await http({ url: `http://${v.host}:${v.infoPort || 8001}/api/v2/`, timeout: 2500 });
    if (r.error || r.status !== 200) return null;
    try { return JSON.parse(r.body).device || {}; } catch { return null; }
  };
  const mitDlna = v => (v.dlna && v.dlna.rc ? v.dlna : { rc: `http://${v.host}:9197/upnp/control/RenderingControl1`, avt: `http://${v.host}:9197/upnp/control/AVTransport1` });

  function oeffne(v) {
    const name = Buffer.from('Zentrale').toString('base64');
    const url = v.schluesselNoetig === false ? `ws://${v.host}:${v.wsPort || 8001}` : `wss://${v.host}:${v.wsPort || 8002}`;
    return new Promise((ok, nein) => {
      const ws = new WebSocket(`${url}/api/v2/channels/samsung.remote.control?name=${name}${v.token ? `&token=${encodeURIComponent(v.token)}` : ''}`, { rejectUnauthorized: false, handshakeTimeout: 5000 });
      const uhr = setTimeout(() => { ws.terminate(); nein(new Meldung('Bitte am Fernseher „Zentrale“ zulassen und dann noch einmal versuchen.')); }, v.token ? 8000 : 30000);
      ws.on('message', roh => {
        let n; try { n = JSON.parse(roh); } catch { return; }
        if (n.event === 'ms.channel.connect') {
          clearTimeout(uhr);
          if (n.data && n.data.token && String(n.data.token) !== v.token) { v.token = String(n.data.token); env.sichern(); }
          ok({ sende: d => ws.send(JSON.stringify(d)), lebt: () => ws.readyState === 1, zu: () => ws.close() });
        } else if (n.event === 'ms.channel.unauthorized') {
          clearTimeout(uhr); delete v.token; ws.close();
          nein(new Meldung('Der Fernseher lehnt die Zentrale ab. Am Fernseher unter Einstellungen → Allgemein → Geräteverbindungsmanager → Geräteliste erlauben.'));
        } else if (n.event === 'ms.channel.timeOut') { clearTimeout(uhr); ws.close(); nein(new Meldung('Am Fernseher wurde nicht bestätigt. Versuch es noch einmal und wähle „Zulassen“.')); }
      });
      ws.on('error', () => { clearTimeout(uhr); nein(new Meldung('Fernseher nicht erreichbar. Ist er an und im WLAN?')); });
      ws.on('close', () => { clearTimeout(uhr); nein(new Meldung('Der Fernseher hat die Verbindung beendet.')); });
    });
  }
  const leitung = v => leitungen.hole(v.id, () => oeffne(v));
  const taste = async (v, t, mal = 1) => {
    const l = await leitung(v);
    for (let i = 0; i < mal; i++) {
      l.sende({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: t, Option: 'false', TypeOfRemote: 'SendRemoteKey' } });
      if (i + 1 < mal) await pause(110);
    }
  };
  const starteApp = async (v, appId, art, metaTag) => (await leitung(v)).sende({ method: 'ms.channel.emit', params: { event: 'ed.apps.launch', to: 'host', data: { appId, action_type: art, ...(metaTag ? { metaTag } : {}) } } });

  const T = {
    label: 'Samsung-Fernseher',
    apps: APPS,
    async geraete(v) {
      const i = await info(v);
      if (!i) throw new Meldung('Kein Samsung-Fernseher unter dieser Adresse. Schalte ihn zum Einrichten ein.');
      v.mac = i.wifiMac || v.mac; v.schluesselNoetig = i.TokenAuthSupport !== 'false' && i.TokenAuthSupport !== undefined;
      return [{
        ref: 'tv', name: (i.name || 'Samsung TV').replace(/^\[TV\]\s*/, ''), room: '', kind: 'tv', pick: true, st: await T.lies(v, i),
        caps: { vol: true, volStep: true, mute: true, media: true, keys: Object.keys(TASTEN), apps: APPS.map(([id, name]) => ({ id, name })), yt: true, open: true, url: !!v.dlna }
      }];
    },
    async lies(v, i) {
      i = i || await info(v);
      if (!i || (i.PowerState && i.PowerState !== 'on')) { leitungen.zu(v.id); return { ok: true, on: false }; }
      const st = { ok: true, on: true };
      try { const d = await dlna.lies(mitDlna(v)); if (d.on) { st.vol = d.vol; if (d.title) Object.assign(st, { title: d.title, playing: d.playing, pos: d.pos, dur: d.dur }); else st.title = ''; } } catch { /* ältere Modelle ohne Lautstärkewert */ }
      return st;
    },
    stand: async v => ({ tv: await T.lies(v) }),
    async setze(v, g, ch) {
      const an = await T.lies(v);
      if (ch.on === an.on) return an;
      if (ch.on) { await wecke(v.mac); const i = await info(v); if (i) await taste(v, 'KEY_POWER').catch(() => {}); return { ok: true, on: true }; }
      await taste(v, 'KEY_POWER'); setTimeout(() => leitungen.zu(v.id), 1500).unref();
      return { ok: true, on: false };
    },
    async befehl(v, g, name, w) {
      switch (name) {
        case 'vol': try { return await dlna.befehl(mitDlna(v), 'vol', w); } catch { throw new Meldung('Dieser Fernseher nimmt nur „lauter“ und „leiser“.'); }
        case 'volStep': await taste(v, w > 0 ? 'KEY_VOLUP' : 'KEY_VOLDOWN', Math.min(30, Math.abs(w))); return null;
        case 'mute': await taste(v, 'KEY_MUTE'); return { mute: !!w };
        case 'key': if (!TASTEN[w]) throw new Meldung('Diese Taste gibt es nicht.'); await taste(v, TASTEN[w]); return null;
        case 'app': { const a = APPS.find(x => x[0] === w); await starteApp(v, w, a && a[0] === 'org.tizen.browser' ? 'NATIVE_LAUNCH' : 'DEEP_LINK'); return { app: a ? a[1] : '' }; }
        case 'open': await starteApp(v, 'org.tizen.browser', 'NATIVE_LAUNCH', w); return { app: 'Internet' };
        case 'yt':
          try { await dial.youtube(v.dial || `http://${v.host}:8080/ws/apps`, w.id, w.pos); } catch { await starteApp(v, '111299001912', 'DEEP_LINK', `v=${w.id}`); }
          return { app: 'YouTube', title: w.titel || '' };
        case 'url': return dlna.befehl(mitDlna(v), 'url', w);
        case 'toggle': case 'play': case 'pause': case 'stop': case 'next': case 'prev': case 'seek':
          if ((env.standVon(g) || {}).title && (env.standVon(g) || {}).dur) return dlna.befehl(mitDlna(v), name, w);
          await taste(v, name === 'toggle' ? 'KEY_ENTER' : TASTEN[name]); return null;
        default: throw new Meldung('Das kann dieser Fernseher nicht.');
      }
    },
    ende: v => leitungen.zu(v.id)
  };
  return T;
};
