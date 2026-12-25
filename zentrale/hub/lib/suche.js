'use strict';
/* Sucht im WLAN nach allem, was die Zentrale steuern kann, und fasst zusammen, was zum selben Gerät gehört. */
const { ssdp, mdns, portsuche, http } = require('./util.js');
const Z = require('./treiber/zuhause-drivers.js'), dlna = require('./treiber/dlna.js'), dial = require('./treiber/dial.js');

const DIENSTE = ['_elg._tcp', '_googlecast._tcp', '_hue._tcp', '_home-assistant._tcp', '_wled._tcp', '_shelly._tcp', '_amzn-wplay._tcp', '_airplay._tcp'];
const RANG = ['samsung', 'lg', 'cast', 'ha', 'hue', 'keylight', 'shelly', 'tasmota', 'wled', 'dial', 'dlna'];
const ART = { samsung: 'Samsung-Fernseher', lg: 'LG-Fernseher', cast: 'Google Cast', ha: 'Home Assistant', hue: 'Philips Hue Bridge', keylight: 'Elgato Licht', shelly: 'Shelly', tasmota: 'Tasmota', wled: 'WLED', dial: 'YouTube auf dem Fernseher', dlna: 'Musik- und Videoempfänger' };

const ipZahl = ip => ip.split('.').reduce((s, t) => s * 256 + (+t || 0), 0);
async function suche(melde = () => {}) {
  const orte = new Map(); // ip → {typen: {typ: verbindung}}
  const dazu = (ip, typ, v) => { const o = orte.get(ip) || {}; o[typ] = { ...(o[typ] || {}), typ, host: ip, ...v }; orte.set(ip, o); };
  melde('Höre ins WLAN …');
  const [namen, abspieler, dials, offen] = await Promise.all([
    mdns(DIENSTE, 3000).catch(() => []), ssdp('urn:schemas-upnp-org:device:MediaRenderer:1', 3000).catch(() => []), ssdp('urn:dial-multiscreen-org:service:dial:1', 3000).catch(() => []),
    portsuche([80, 3000, 3001, 8001, 8009, 8123, 9123], { ms: 800 }).catch(() => [])
  ]);
  melde('Schaue nach, was die Geräte können …');
  for (const n of namen) {
    if (n.dienst === '_elg._tcp') dazu(n.ip, 'keylight', { port: n.port || 9123, name: n.name });
    if (n.dienst === '_googlecast._tcp') dazu(n.ip, 'cast', { port: n.port || 8009, name: n.txt.fn || n.name, modell: n.txt.md || '' });
    if (n.dienst === '_home-assistant._tcp') dazu(n.ip, 'ha', { url: `http://${n.ip}:${n.port || 8123}`, name: 'Home Assistant' });
  }
  const pruefe = [];
  for (const a of abspieler) pruefe.push(dlna.beschreibung(a.location).then(d => d && dazu(a.ip, 'dlna', { dlna: d, name: d.name })));
  for (const a of dials) pruefe.push(dial.beschreibung(a.location).then(d => d && d.apps && dazu(a.ip, 'dial', { dial: d.apps, name: d.name, modell: d.modell })));
  for (const { ip, ports } of offen) {
    if (ports.includes(9123)) pruefe.push(http({ url: `http://${ip}:9123/elgato/accessory-info`, timeout: 2500 }).then(r => { if (r.status === 200) { let i = {}; try { i = JSON.parse(r.body); } catch { return; } dazu(ip, 'keylight', { port: 9123, name: i.displayName || i.productName }); } }));
    if (ports.includes(8001)) pruefe.push(http({ url: `http://${ip}:8001/api/v2/`, timeout: 2500 }).then(r => { let i; try { i = JSON.parse(r.body).device; } catch { return; } if (i) dazu(ip, 'samsung', { name: (i.name || 'Samsung TV').replace(/^\[TV\]\s*/, ''), modell: i.modelName, mac: i.wifiMac }); }));
    if (ports.includes(3000) || ports.includes(3001)) pruefe.push((async () => {
      const d = [...abspieler, ...dials].filter(a => a.ip === ip).map(a => a.server).join(' ');
      if (/webos|lge/i.test(d)) return dazu(ip, 'lg', { name: 'LG TV' });
      const r = await http({ url: `http://${ip}:3000/`, timeout: 2000 }); if (/hello world/i.test(r.body || '')) dazu(ip, 'lg', { name: 'LG TV' });
    })());
    if (ports.includes(8123)) pruefe.push(Z.detectHost(http, `${ip}:8123`, 'ha').then(t => t && dazu(ip, 'ha', { url: t.url, name: 'Home Assistant' })));
    if (ports.includes(80)) pruefe.push(Z.detectHost(http, ip).then(t => { if (t && t.name !== 'Zentrale') { const { type, ...v } = t; dazu(ip, type, v); } }));
    if (ports.includes(8009) && !namen.some(n => n.ip === ip && n.dienst === '_googlecast._tcp')) pruefe.push(http({ url: `http://${ip}:8008/setup/eureka_info`, timeout: 2000 }).then(r => { try { const i = JSON.parse(r.body); if (i.name) dazu(ip, 'cast', { port: 8009, name: i.name }); } catch { /* kein Cast */ } }));
  }
  await Promise.all(pruefe.map(p => p.catch(() => {})));
  const raus = [];
  for (const [ip, o] of orte) {
    // DLNA und die YouTube-App gehören zum Fernseher selbst: eine Kachel statt drei
    const haupt = o.samsung || o.lg || o.cast;
    if (haupt) { if (o.dlna) haupt.dlna = o.dlna.dlna; if (o.dial) haupt.dial = o.dial.dial; if (o.dlna && /^(LG TV|Samsung TV)$/.test(haupt.name || '')) haupt.name = o.dlna.name; delete o.dlna; delete o.dial; if (o.samsung || o.lg) delete o.cast; }
    for (const typ of Object.keys(o)) raus.push({ ...o[typ], art: ART[typ] || typ, ip });
  }
  return raus.sort((a, b) => RANG.indexOf(a.typ) - RANG.indexOf(b.typ) || ipZahl(a.ip) - ipZahl(b.ip));
}
module.exports = { suche, ART };
