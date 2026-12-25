'use strict';
/* Elgato Key Light, Key Light Air/Mini, Ring Light und Light Strip: lokale Schnittstelle auf Port 9123. */
const { http, Meldung, klemm } = require('../util.js');
const { color } = require('./zuhause-drivers.js');

const KMIN = 2900, KMAX = 7000;

module.exports = () => {
  const basis = v => `http://${v.host}:${v.port || 9123}/elgato/`;
  async function frag(v, pfad, body) {
    const r = await http({ url: basis(v) + pfad, method: body ? 'PUT' : 'GET', body: body && JSON.stringify(body), headers: body ? { 'Content-Type': 'application/json' } : {}, timeout: 3500 });
    if (r.error || r.status >= 400) throw new Meldung('Key Light nicht erreichbar. Ist es eingesteckt und im WLAN?');
    return r.body ? JSON.parse(r.body) : {};
  }
  function zuStand(l) {
    const st = { ok: true, on: !!l.on, bri: klemm(Math.round(l.brightness ?? 0), 1, 100), color: null, ct: null };
    if (l.temperature) st.ct = klemm(Math.round(1e6 / l.temperature / 50) * 50, KMIN, KMAX);
    else if (l.hue !== undefined) st.color = color.normHex(color.rgbToHex(...color.hsvToRgb(l.hue, l.saturation ?? 100, 100)));
    return st;
  }
  return {
    label: 'Elgato Licht',
    async geraete(v) {
      const info = await frag(v, 'accessory-info'), licht = await frag(v, 'lights');
      const streifen = /strip/i.test(info.productName || '') || (licht.lights[0] || {}).hue !== undefined;
      return licht.lights.map((l, i) => ({
        ref: String(i), name: (info.displayName || info.productName || 'Key Light') + (licht.lights.length > 1 ? ` ${i + 1}` : ''), room: '',
        kind: streifen ? 'strip' : 'light', caps: { dim: true, ct: true, ctMin: KMIN, ctMax: KMAX, ...(streifen ? { color: true } : {}) }, st: zuStand(l), pick: true
      }));
    },
    async stand(v) {
      const j = await frag(v, 'lights');
      return Object.fromEntries(j.lights.map((l, i) => [String(i), zuStand(l)]));
    },
    async setze(v, g, ch) {
      const l = { on: ch.on ? 1 : 0 };
      if (ch.bri !== undefined) l.brightness = klemm(ch.bri, 3, 100);
      if (ch.color) { const [h, s] = color.rgbToHsv(...color.hexToRgb(ch.color)); Object.assign(l, { hue: h, saturation: s }); }
      else if (ch.ct) l.temperature = klemm(Math.round(1e6 / ch.ct), 143, 344);
      const lights = [];
      for (let i = 0; i <= +g.ref; i++) lights.push(i === +g.ref ? l : {});
      const j = await frag(v, 'lights', { numberOfLights: lights.length, lights });
      const neu = j.lights && j.lights[+g.ref];
      return neu ? zuStand(neu) : null;
    },
    async befehl() { throw new Meldung('Das kann ein Licht nicht.'); }
  };
};
