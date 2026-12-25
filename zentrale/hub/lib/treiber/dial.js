'use strict';
/* YouTube-App auf fast jedem Fernseher (Fire TV, Samsung, LG, Sony, Google TV, Konsolen) über das DIAL-Protokoll starten. */
const { http, Meldung, xmlWert } = require('../util.js');

/** Startet ein Video in der YouTube-App. apps ist die Application-URL aus der Gerätebeschreibung. */
async function youtube(apps, id, sekunden = 0) {
  const url = apps.replace(/\/+$/, '') + '/YouTube';
  const r = await http({ method: 'POST', url, headers: { 'Content-Type': 'text/plain; charset=utf-8', Origin: 'https://www.youtube.com' }, body: `v=${encodeURIComponent(id)}${sekunden > 5 ? `&t=${Math.floor(sekunden)}` : ''}`, timeout: 12000 });
  if (r.error || r.status >= 400) throw new Meldung('Die YouTube-App ließ sich nicht starten. Ist der Fernseher an und YouTube installiert?');
}
/** Liest Name und Application-URL aus einer SSDP-Antwort */
async function beschreibung(location) {
  const r = await http({ url: location, timeout: 3500 });
  if (r.error || r.status !== 200) return null;
  return { name: xmlWert(r.body, 'friendlyName'), hersteller: xmlWert(r.body, 'manufacturer'), modell: xmlWert(r.body, 'modelName'), apps: r.headers['application-url'] || '' };
}

module.exports = () => ({
  label: 'YouTube auf dem Fernseher',
  async geraete(v) {
    return [{ ref: 'tv', name: v.name || 'Fernseher', room: '', kind: 'tv', caps: { yt: true, nurAbspielen: true }, st: await this.lies(v), pick: true }];
  },
  async lies(v) {
    const r = await http({ url: v.dial.replace(/\/+$/, '') + '/YouTube', timeout: 3000 });
    if (r.error) return { ok: true, on: false };
    const laeuft = r.status === 200 && xmlWert(r.body, 'state') === 'running';
    return { ok: true, on: true, app: laeuft ? 'YouTube' : '' };
  },
  async stand(v) { return { tv: await this.lies(v) }; },
  async setze() { throw new Meldung('Dieses Gerät kann nur Videos abspielen, nicht schalten. Über Alexa geht es: „schalte den Fernseher aus“.'); },
  async befehl(v, g, name, w) {
    if (name !== 'yt') throw new Meldung('Dieses Gerät kann nur YouTube-Videos starten.');
    await youtube(v.dial, w.id, w.pos);
    return { ok: true, on: true, app: 'YouTube', title: w.titel || '' };
  }
});
module.exports.youtube = youtube;
module.exports.beschreibung = beschreibung;
