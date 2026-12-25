'use strict';
/*
 * Echo-Geräte steuern: Musik, beliebige Sprachbefehle, Durchsagen, Lautstärke.
 * Amazon bietet dafür keine offizielle Schnittstelle. Das Paket alexa-remote2 nutzt dieselbe, die auch die Alexa-App nutzt.
 * Angemeldet wird auf der echten Amazon-Seite; Passwort und Code sieht und speichert die Zentrale nicht, nur den Anmeldeschlüssel.
 */
const { EventEmitter } = require('node:events');
const { Meldung, klemm } = require('./util.js');

const DIENSTE = { AMAZON_MUSIC: 'Amazon Music', SPOTIFY: 'Spotify', APPLE_MUSIC: 'Apple Music', DEEZER: 'Deezer', TUNEIN: 'Radio (TuneIn)', CLOUDPLAYER: 'Meine Bibliothek' };

class Alexa extends EventEmitter {
  constructor({ konf, sichern, lade = () => require('alexa-remote2'), proxyPort = 8441 }) {
    super(); Object.assign(this, { konf, sichern, lade, proxyPort }); this.zustand = 'aus'; this.fehler = ''; this.link = ''; this.echos = new Map();
  }
  stand() { return { zustand: this.zustand, fehler: this.fehler, link: this.link, dienst: this.konf.dienst || '', dienste: DIENSTE, echos: [...this.echos.values()].map(e => ({ id: e.serialNumber, name: e.accountName })) }; }
  melde(zustand, mehr = {}) { this.zustand = zustand; this.fehler = ''; this.link = ''; Object.assign(this, mehr); this.emit('stand', this.stand()); }
  start() { if (this.konf.anmeldung) this.verbinde({}); }

  /** Anmeldung beginnen. Die Anmeldeseite ist nur am PC selbst erreichbar, damit das Passwort nie durchs WLAN geht. */
  anmelden() { this.verbinde({ proxyOnly: true, proxyOwnIp: '127.0.0.1', proxyListenBind: '127.0.0.1', proxyPort: this.proxyPort, neu: true }); }
  verbinde({ neu, ...mehr }) {
    this.schliesse(); this.melde('verbindet');
    let R; try { R = this.lade(); } catch (e) { return this.melde('fehler', { fehler: 'Der Alexa-Baustein fehlt.' }); }
    const a = this.remote = new R();
    a.on('cookie', (cookie, csrf, macDms) => { if (a !== this.remote) return; if (a.cookieData) { this.konf.anmeldung = a.cookieData; if (macDms) this.konf.macDms = macDms; this.sichern(); } });
    for (const e of ['ws-volume-change', 'ws-audio-player-state-change', 'ws-media-change']) a.on(e, n => { if (n && n.deviceSerialNumber) this.emit('aenderung', n.deviceSerialNumber, e, n); });
    const alt = neu ? {} : { cookie: this.konf.anmeldung, formerRegistrationData: this.konf.anmeldung, macDms: this.konf.macDms };
    a.init({ ...alt, ...mehr, amazonPage: 'amazon.de', acceptLanguage: 'de-DE', deviceAppName: 'Zentrale', usePushConnection: true, bluetooth: false, notifications: false, cookieRefreshInterval: 4 * 24 * 3600e3 }, f => {
      if (a !== this.remote) return;
      if (f) {
        const t = String(f.message || f), link = /https?:\/\/[\w.-]+:\d+\/?/.exec(t);
        if (link) return this.melde('anmelden', { link: link[0] });
        return this.melde('fehler', { fehler: /cookie|auth|login|csrf|401|403/i.test(t) ? 'Die Anmeldung bei Amazon ist abgelaufen. Bitte neu anmelden.' : 'Amazon antwortet nicht. Ich versuche es später noch einmal.' }), this.spaeter();
      }
      if (a.cookieData) { this.konf.anmeldung = a.cookieData; this.sichern(); }
      this.liesEchos();
    });
  }
  spaeter() { clearTimeout(this.uhr); if (this.konf.anmeldung) { this.uhr = setTimeout(() => this.verbinde({}), 10 * 60e3); this.uhr.unref(); } }
  liesEchos() {
    const a = this.remote;
    a.getDevices((f, r) => {
      if (a !== this.remote) return;
      if (f || !r) return this.melde('fehler', { fehler: 'Die Echo-Geräte ließen sich nicht lesen.' }), this.spaeter();
      const liste = r.devices || [];
      this.echos = new Map(liste.filter(d => /ECHO|KNIGHT|ROOK|WHA|THIRD_PARTY_AVS_SONOS/.test(d.deviceFamily || '') || (d.capabilities || []).includes('AUDIO_PLAYER')).filter(d => d.deviceFamily !== 'FIRE_TV').map(d => [d.serialNumber, d]));
      this.melde('da'); this.emit('echos');
    });
  }
  schliesse() { clearTimeout(this.uhr); const a = this.remote; this.remote = null; if (a) { try { a.stopProxyServer && a.stopProxyServer(() => {}); } catch { /* lief nicht */ } try { a.stop && a.stop(); } catch { /* war nie an */ } } }
  abmelden() { this.schliesse(); delete this.konf.anmeldung; delete this.konf.macDms; this.sichern(); this.echos.clear(); this.melde('aus'); this.emit('echos'); }
  ruf(name, ...args) {
    if (!this.remote || this.zustand !== 'da') throw new Meldung('Alexa ist nicht verbunden. Melde dich in den Einstellungen bei Amazon an.');
    return new Promise((ok, nein) => {
      const uhr = setTimeout(() => nein(new Meldung('Alexa antwortet nicht.')), 15000);
      this.remote[name](...args, (f, r) => { clearTimeout(uhr); if (f) nein(new Meldung('Alexa hat den Befehl nicht angenommen.')); else ok(r); });
    });
  }
  // ---------- Treiber-Form ----------
  geraete() {
    return [...this.echos.values()].map(d => ({ ref: d.serialNumber, name: d.accountName, room: '', kind: 'speaker', pick: true, caps: { vol: true, volStep: true, media: true, say: true, alexa: true, nurAbspielen: true }, st: { ok: d.online !== false, on: false } }));
  }
  async lies(ref) {
    const r = await this.ruf('getPlayerInfo', ref), p = (r && r.playerInfo) || {}, i = p.infoText || {};
    const st = { ok: true, playing: p.state === 'PLAYING', title: p.state && p.state !== 'IDLE' ? i.title || '' : '', artist: i.subText1 || '', app: (p.provider || {}).providerDisplayName || '', img: ((p.mainArt || {}).url || '').replace(/^http:/, 'https:') };
    st.on = st.playing; if (p.volume && typeof p.volume.volume === 'number') { st.vol = p.volume.volume; st.mute = !!p.volume.muted; }
    if (p.progress) { st.pos = p.progress.mediaProgress || 0; st.dur = p.progress.mediaLength || 0; }
    return st;
  }
  async befehl(ref, name, w, st = {}) {
    switch (name) {
      case 'vol': await this.ruf('sendSequenceCommand', ref, 'volume', klemm(Math.round(w), 0, 100)); return { vol: klemm(Math.round(w), 0, 100) };
      case 'volStep': return this.befehl(ref, 'vol', (st.vol ?? 40) + w);
      case 'mute': return this.befehl(ref, 'vol', w ? 0 : 35);
      case 'say': await this.ruf('sendSequenceCommand', ref, 'speak', String(w).slice(0, 240)); return null;
      case 'alexa': await this.ruf('sendSequenceCommand', ref, 'textCommand', String(w).slice(0, 240)); return null;
      case 'stop': await this.ruf('sendSequenceCommand', ref, 'deviceStop', null); return { playing: false, title: '' };
      case 'play': case 'pause': case 'next': await this.ruf('sendCommand', ref, name, null); return name === 'next' ? null : { playing: name === 'play' };
      case 'prev': await this.ruf('sendCommand', ref, 'previous', null); return null;
      case 'toggle': return this.befehl(ref, st.playing ? 'pause' : 'play');
      default: throw new Meldung('Das kann Alexa nicht.');
    }
  }
  /** Musik auf dem eingestellten Dienst. Ohne Dienst sagt die Zentrale Alexa den Satz „Spiele …“, wie ein Mensch. */
  async spiele(ref, w) {
    const suche = [w.titel || w.text, w.art === 'youtube' ? '' : w.kanal && w.art !== 'radio' ? w.kanal : ''].filter(Boolean).join(' ').replace(/[([](official|offiziell|lyrics?|audio|video|hd|4k|musikvideo|visualizer)[^)\]]*[)\]]/gi, '').replace(/\s+/g, ' ').trim();
    if (!suche) throw new Meldung('Was soll Alexa spielen?');
    if (this.konf.dienst && w.art !== 'radio') await this.ruf('playMusicProvider', ref, this.konf.dienst, suche);
    else await this.befehl(ref, 'alexa', `spiele ${w.art === 'radio' ? 'den Radiosender ' : ''}${suche}`);
    return { on: true, playing: true, title: suche, artist: '' };
  }
  async durchsage(text, refs) { for (const r of refs) await this.befehl(r, 'say', text); }
}
module.exports = Alexa;
