'use strict';
/* LG-Fernseher (webOS ab 2014). Beim ersten Verbinden fragt der Fernseher einmal nach Erlaubnis. */
const WebSocket = require('ws');
const { Meldung, wecke } = require('../util.js');
const Leitungen = require('./leitung.js');
const dlna = require('./dlna.js');
const KOPPLUNG = require('./lg-pairing.json');

const TASTEN = {
  hoch: 'UP', runter: 'DOWN', links: 'LEFT', rechts: 'RIGHT', ok: 'ENTER', zurueck: 'BACK', home: 'HOME', menue: 'MENU', quelle: 'INPUT_HUB', sender_plus: 'CHANNELUP', sender_minus: 'CHANNELDOWN',
  lauter: 'VOLUMEUP', leiser: 'VOLUMEDOWN', stumm: 'MUTE', info: 'INFO', guide: 'GUIDE', play: 'PLAY', pause: 'PAUSE', stop: 'STOP', next: 'FASTFORWARD', prev: 'REWIND',
  ...Object.fromEntries([...'0123456789'].map(z => [z, z]))
};

module.exports = env => {
  const leitungen = new Leitungen(10 * 60e3);

  function verbinde(v, url) {
    return new Promise((ok, nein) => {
      const ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: 4000 }), warten = new Map();
      let nr = 0, bereit = false;
      const uhr = setTimeout(() => { ws.terminate(); nein(new Meldung('Bitte am Fernseher die Anfrage bestätigen und noch einmal versuchen.')); }, v.token ? 8000 : 40000);
      const l = {
        lebt: () => ws.readyState === 1, zu: () => ws.close(),
        frag: (uri, payload = {}) => new Promise((gut, schlecht) => {
          const id = `z${++nr}`, t = setTimeout(() => { warten.delete(id); schlecht(new Meldung('Der Fernseher antwortet nicht.')); }, 5000);
          warten.set(id, n => { clearTimeout(t); if (n.type === 'error' || (n.payload && n.payload.returnValue === false)) schlecht(new Meldung('Der Fernseher hat den Befehl abgelehnt.')); else gut(n.payload || {}); });
          ws.send(JSON.stringify({ id, type: 'request', uri, payload }));
        })
      };
      ws.on('open', () => ws.send(JSON.stringify({ id: 'anmelden', type: 'register', payload: { ...KOPPLUNG, ...(v.token ? { 'client-key': v.token } : {}) } })));
      ws.on('message', roh => {
        let n; try { n = JSON.parse(roh); } catch { return; }
        if (n.id === 'anmelden') {
          if (n.type === 'registered') {
            clearTimeout(uhr); bereit = true;
            const k = n.payload && n.payload['client-key'];
            if (k && k !== v.token) { v.token = k; env.sichern(); }
            ok(l);
          } else if (n.type === 'error') { clearTimeout(uhr); if (v.token) { delete v.token; env.sichern(); } ws.close(); nein(new Meldung('Der Fernseher hat die Zentrale nicht zugelassen.')); }
          return;
        }
        const w = warten.get(n.id); if (w) { warten.delete(n.id); w(n); }
      });
      ws.on('error', e => { clearTimeout(uhr); if (!bereit) nein(Object.assign(new Meldung('Fernseher nicht erreichbar. Ist er an und im WLAN?'), { netz: true, code: e.code })); });
      ws.on('close', () => { clearTimeout(uhr); if (!bereit) nein(Object.assign(new Meldung('Der Fernseher hat die Verbindung beendet.'), { netz: true })); });
    });
  }
  const oeffne = async v => {
    if (v.wsUrl) return verbinde(v, v.wsUrl);
    // Neue Modelle nehmen nur noch die verschlüsselte Verbindung, alte nur die einfache
    try { return await verbinde(v, `wss://${v.host}:3001`); } catch (e) { if (!e.netz) throw e; return verbinde(v, `ws://${v.host}:3000`); }
  };
  const leitung = v => leitungen.hole(v.id, () => oeffne(v));
  const taste = async (v, t) => {
    const l = await leitung(v);
    if (!l.zeiger || l.zeiger.readyState !== 1) {
      const { socketPath } = await l.frag('ssap://com.webos.service.networkinput/getPointerInputSocket');
      l.zeiger = await new Promise((ok, nein) => { const z = new WebSocket(socketPath, { rejectUnauthorized: false, handshakeTimeout: 4000 }); z.on('open', () => ok(z)); z.on('error', () => nein(new Meldung('Die Fernbedienung des Fernsehers antwortet nicht.'))); });
    }
    l.zeiger.send(`type:button\nname:${t}\n\n`);
  };

  const T = {
    label: 'LG-Fernseher',
    async geraete(v) {
      const l = await leitung(v);
      let name = v.name || 'LG TV', apps = [];
      try { const a = await l.frag('ssap://com.webos.applicationManager/listLaunchPoints'); apps = (a.launchPoints || []).filter(x => x.title && !x.systemApp).map(x => ({ id: x.id, name: x.title })).slice(0, 40); } catch { /* ohne App-Liste */ }
      if (!v.mac) { try { const i = await l.frag('ssap://com.webos.service.connectionmanager/getinfo'); v.mac = (i.wiredInfo && i.wiredInfo.macAddress) || (i.wifiInfo && i.wifiInfo.macAddress); } catch { /* Einschalten geht dann nicht */ } }
      return [{ ref: 'tv', name, room: '', kind: 'tv', pick: true, st: await T.lies(v), caps: { vol: true, volStep: true, mute: true, media: true, keys: Object.keys(TASTEN), apps, yt: true, open: true, text: true, url: !!v.dlna } }];
    },
    async lies(v) {
      // Beim regelmäßigen Nachsehen nie neu koppeln: sonst ginge am Fernseher ständig die Frage auf
      if (!v.token && !leitungen.da(v.id)) return { ok: true, on: false };
      let l; try { l = await leitung(v); } catch (e) { return { ok: true, on: false }; }
      const st = { ok: true, on: true };
      try { const p = await l.frag('ssap://com.webos.service.tvpower/power/getPowerState'); if (p.state && !/^(Active|Active Standby Screen)$/i.test(p.state) && !/Screen (On|Off|Saver)/i.test(p.state)) st.on = false; } catch { /* ältere Modelle kennen das nicht */ }
      try { const a = await l.frag('ssap://audio/getVolume'), w = a.volumeStatus || a; st.vol = w.volume; st.mute = !!(w.muteStatus ?? w.muted); } catch { /* egal */ }
      try { const f = await l.frag('ssap://com.webos.applicationManager/getForegroundAppInfo'); const dev = env.geraetVon(v.id); const a = dev && (dev.caps.apps || []).find(x => x.id === f.appId); st.app = a ? a.name : f.appId === 'youtube.leanback.v4' ? 'YouTube' : ''; } catch { /* egal */ }
      return st;
    },
    stand: async v => ({ tv: await T.lies(v) }),
    async setze(v, g, ch) {
      if (ch.on) { await wecke(v.mac); return { ok: true, on: true }; }
      await (await leitung(v)).frag('ssap://system/turnOff'); setTimeout(() => leitungen.zu(v.id), 800).unref();
      return { ok: true, on: false };
    },
    async befehl(v, g, name, w) {
      const f = async (uri, p) => (await leitung(v)).frag('ssap://' + uri, p);
      switch (name) {
        case 'vol': await f('audio/setVolume', { volume: w }); return { vol: w };
        case 'volStep': for (let i = 0; i < Math.min(30, Math.abs(w)); i++) await f(w > 0 ? 'audio/volumeUp' : 'audio/volumeDown'); return null;
        case 'mute': await f('audio/setMute', { mute: !!w }); return { mute: !!w };
        case 'key': if (!TASTEN[w]) throw new Meldung('Diese Taste gibt es nicht.'); await taste(v, TASTEN[w]); return null;
        case 'app': await f('system.launcher/launch', { id: w }); return null;
        case 'open': await f('system.launcher/open', { target: w }); return null;
        case 'text': await f('system.notifications/createToast', { message: String(w).slice(0, 200) }); return null;
        case 'yt': await f('system.launcher/launch', { id: 'youtube.leanback.v4', params: { contentTarget: `https://www.youtube.com/tv?v=${w.id}${w.pos > 5 ? `&t=${Math.floor(w.pos)}` : ''}` } }); return { app: 'YouTube', title: w.titel || '' };
        case 'url': if (!v.dlna) throw new Meldung('Dieser Fernseher nimmt keine Dateien an.'); return dlna.befehl(v.dlna, 'url', w);
        case 'toggle': await taste(v, 'ENTER'); return null;
        case 'play': case 'pause': case 'stop': await f(`media.controls/${name}`); return { playing: name === 'play' };
        case 'next': await f('media.controls/fastForward'); return null;
        case 'prev': await f('media.controls/rewind'); return null;
        default: throw new Meldung('Das kann dieser Fernseher nicht.');
      }
    },
    ende: v => leitungen.zu(v.id)
  };
  return T;
};
