'use strict';
/* DLNA/UPnP: Musik und Videos an Fernseher, Lautsprecher und Receiver schicken (die meisten Smart-TVs können das). */
const { http, Meldung, xmlWert, zuXml, klemm } = require('../util.js');

const AVT = 'urn:schemas-upnp-org:service:AVTransport:1', RC = 'urn:schemas-upnp-org:service:RenderingControl:1';
const zeit = s => [s / 3600, s / 60 % 60, s % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':');
const sek = t => { const m = /^(\d+):(\d+):(\d+)/.exec(t || ''); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; };

/** Liest die Beschreibung eines Abspielgeräts: {name, hersteller, avt, rc} */
async function beschreibung(location) {
  const r = await http({ url: location, timeout: 3500 });
  if (r.error || r.status !== 200) return null;
  const basis = xmlWert(r.body, 'URLBase') || location, d = { location, name: xmlWert(r.body, 'friendlyName'), hersteller: xmlWert(r.body, 'manufacturer') };
  for (const s of r.body.match(/<service>[\s\S]*?<\/service>/gi) || []) {
    const typ = xmlWert(s, 'serviceType'), url = xmlWert(s, 'controlURL');
    if (!url) continue;
    if (/AVTransport/.test(typ)) d.avt = new URL(url, basis).href;
    if (/RenderingControl/.test(typ)) d.rc = new URL(url, basis).href;
  }
  return d.avt || d.rc ? d : null;
}
async function soap(url, dienst, aktion, felder = {}) {
  if (!url) throw new Meldung('Das kann dieses Gerät nicht.');
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${aktion} xmlns:u="${dienst}"><InstanceID>0</InstanceID>${Object.entries(felder).map(([k, w]) => `<${k}>${zuXml(w)}</${k}>`).join('')}</u:${aktion}></s:Body></s:Envelope>`;
  const r = await http({ method: 'POST', url, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${dienst}#${aktion}"` }, body, timeout: 6000 });
  if (r.error || r.status >= 400) throw new Meldung('Das Gerät hat nicht reagiert. Ist es an?');
  return r.body;
}
async function spiele(d, w) {
  const mime = w.mime || 'video/mp4', klasse = /^audio/.test(mime) ? 'object.item.audioItem.musicTrack' : /^image/.test(mime) ? 'object.item.imageItem.photo' : 'object.item.videoItem.movie';
  const didl = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>${zuXml(w.titel || 'Zentrale')}</dc:title><upnp:class>${klasse}</upnp:class><res protocolInfo="http-get:*:${mime}:DLNA.ORG_OP=01;DLNA.ORG_CI=0">${zuXml(w.url)}</res></item></DIDL-Lite>`;
  await soap(d.avt, AVT, 'Stop').catch(() => {});
  await soap(d.avt, AVT, 'SetAVTransportURI', { CurrentURI: w.url, CurrentURIMetaData: didl });
  await soap(d.avt, AVT, 'Play', { Speed: 1 });
  if (w.pos > 5) setTimeout(() => soap(d.avt, AVT, 'Seek', { Unit: 'REL_TIME', Target: zeit(w.pos) }).catch(() => {}), 2500).unref();
}
const lautstaerke = async d => +xmlWert(await soap(d.rc, RC, 'GetVolume', { Channel: 'Master' }), 'CurrentVolume');
const stelleLaut = (d, v) => soap(d.rc, RC, 'SetVolume', { Channel: 'Master', DesiredVolume: klemm(Math.round(v), 0, 100) });
const stumm = (d, an) => soap(d.rc, RC, 'SetMute', { Channel: 'Master', DesiredMute: an ? 1 : 0 });

async function lies(d) {
  const st = { ok: true, on: true };
  try { st.vol = await lautstaerke(d); } catch { return { ok: true, on: false }; }
  try {
    const z = xmlWert(await soap(d.avt, AVT, 'GetTransportInfo'), 'CurrentTransportState');
    st.playing = z === 'PLAYING' || z === 'TRANSITIONING';
    if (st.playing || z === 'PAUSED_PLAYBACK') {
      const p = await soap(d.avt, AVT, 'GetPositionInfo');
      Object.assign(st, { pos: sek(xmlWert(p, 'RelTime')), dur: sek(xmlWert(p, 'TrackDuration')), title: xmlWert(xmlWert(p, 'TrackMetaData'), 'title') });
    } else Object.assign(st, { title: '', pos: 0, dur: 0 });
  } catch { /* nur Lautstärke */ }
  return st;
}
async function befehl(d, name, w) {
  if (name === 'vol') { await stelleLaut(d, w); return { vol: klemm(Math.round(w), 0, 100) }; }
  if (name === 'mute') { await stumm(d, w); return { mute: !!w }; }
  if (name === 'url') { await spiele(d, w); return { on: true, playing: true, title: w.titel || '' }; }
  if (name === 'toggle') name = (await lies(d)).playing ? 'pause' : 'play';
  if (name === 'seek') { await soap(d.avt, AVT, 'Seek', { Unit: 'REL_TIME', Target: zeit(w) }); return { pos: w }; }
  const a = { play: 'Play', pause: 'Pause', stop: 'Stop', next: 'Next', prev: 'Previous' }[name];
  if (!a) throw new Meldung('Das kann dieses Gerät nicht.');
  await soap(d.avt, AVT, a, a === 'Play' ? { Speed: 1 } : {});
  return a === 'Play' ? { playing: true } : a === 'Pause' ? { playing: false } : a === 'Stop' ? { playing: false, title: '' } : null;
}

module.exports = () => ({
  label: 'DLNA-Abspielgerät',
  async geraete(v) {
    return [{ ref: 'dlna', name: v.name || 'Abspielgerät', room: '', kind: /tv|fernseh/i.test(v.name || '') ? 'tv' : 'speaker', caps: { vol: true, mute: true, media: true, seek: true, url: true, nurAbspielen: true }, st: await lies(v.dlna), pick: true }];
  },
  stand: async v => ({ dlna: await lies(v.dlna) }),
  async setze(v, g, ch) { if (!ch.on) return befehl(v.dlna, 'stop'); throw new Meldung('Dieses Gerät lässt sich nicht aus der Ferne einschalten.'); },
  befehl: (v, g, name, w) => befehl(v.dlna, name, w)
});
Object.assign(module.exports, { beschreibung, befehl, lies });
