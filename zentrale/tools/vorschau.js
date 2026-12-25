'use strict';
/* Startet die Zentrale mit nachgemachten Geräten, für Bilder und zum Ausprobieren: node tools/vorschau.js [port] */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const A = require('./attrappen.js'), H = path.join(__dirname, '..', 'hub', 'lib'), Hub = require(path.join(H, 'hub.js')), Server = require(path.join(H, 'server.js')), Musik = require(path.join(H, 'musik.js')), Jarvis = require(path.join(H, 'jarvis.js')), Draussen = require(path.join(H, 'draussen.js')), dlna = require(path.join(H, 'treiber', 'dlna.js'));
/** ort: 'handy' oder 'tv' zeigt die Zentrale, wie sie ohne PC in der App läuft */
async function starte({ port = 0, leer = false, ort = 'pc', spielerAuf } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zentrale-vorschau-')), netz = await A.netz(), al = A.alexaKlasse({ anmelden: true }), zu = [netz.zu];
  fs.mkdirSync(path.join(d, 'musik')); fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify(leer ? {} : { alexa: { anmeldung: { localCookie: 'x' } }, ort: { name: 'Köln', lat: 50.94, lon: 6.96 } }));
  const o = { lichter: [] }, pc = A.pc({ daten: d, spielerAuf: (n, u) => (o.spielerAuf || spielerAuf || (() => {}))(n, u) }), j = leer || ort !== 'pc' ? null : await A.jarvis(path.join(d, 'orte', 'Jarvis')); if (j) zu.push(j.zu);
  const hub = new Hub({ daten: d, port: 1, ort, module: { ...(ort === 'pc' ? { pc: pc.pc } : {}), musik: new Musik({ konf: { ordner: [path.join(d, 'musik')] }, daten: d, youtube: netz.url, radio: netz.url }), jarvis: new Jarvis({ konf: {}, sichern() {}, orte: [path.join(d, 'orte')] }) } });
  hub.alexa.lade = () => al.Klasse; hub.draussen = new Draussen({ konf: hub.konf, api: netz.url, orte: netz.url });
  const server = new Server(hub, { log: e => console.error(e) }); server.huePort = 0; server.ssdpPort = 0; hub.konf.port = await server.start(port); await hub.start();
  if (!leer) {
    const l = await A.keylight({ name: 'Key Light links', an: 1 }), r = await A.keylight({ name: 'Key Light rechts', an: 1 }), s = await A.samsung(), t = await A.dlnaDial(); t.z.vol = 18; l.licht.brightness = 45; r.licht.brightness = 30; zu.push(l.zu, r.zu, s.zu, t.zu); o.lichter = [l.licht, r.licht]; o.samsung = s; o.dlna = t;
    // Beide laufen hier auf demselben Rechner. Echte haben eigene Adressen.
    await hub.verbinde({ typ: 'keylight', host: '127.0.0.1', port: l.port }); await hub.verbinde({ typ: 'keylight', host: 'localhost', port: r.port });
    hub.treiber.samsung.pruefe = async x => Object.assign(x, { infoPort: s.port, wsPort: s.port, dlna: await dlna.beschreibung(t.location), dial: t.apps }); await hub.verbinde({ typ: 'samsung', host: '127.0.0.1' }); await hub.verbinde({ typ: 'demo' });
    const g = n => hub.konf.geraete.find(x => x.name === n), weg = ['Fernseher', 'Küchenlicht', 'Spiegelschrank', 'Ventilator', 'Steckdose Flur']; for (const n of weg) hub.aendereGeraet(g(n).id, { versteckt: true });
    hub.aendereGeraet(g('Samsung Q60 (55)').id, { name: 'Fernseher', room: 'Wohnzimmer' }); for (const n of ['Key Light links', 'Key Light rechts']) hub.aendereGeraet(g(n).id, { room: 'Schreibtisch' }); if (ort === 'pc') hub.aendereGeraet('pc', { room: 'Schreibtisch' });
    await hub.setze(g('LED-Streifen TV').id, { on: true, color: '#7a5cff', bri: 80 }); await hub.frischeAuf(true); for (const e of hub.echos) hub.aendereGeraet(e.id, { room: /Bad/.test(e.name) ? 'Bad' : 'Wohnzimmer' });
    hub.konf.automationen.push(...(ort !== 'pc' ? [] : [{ id: 'a1', name: '', an: true, wenn: { art: 'programm', name: 'obs64', an: true }, dann: ['Key Lights auf 40 Prozent'] }]), { id: 'a2', name: 'Feierabend', an: true, wenn: { art: 'sonne', was: 'unter', versatz: -15, tage: [] }, dann: ['Stehlampe auf 40 Prozent', 'Deckenlampe aus'] });
  }
  return Object.assign(o, { hub, server, port: hub.konf.port, pcLog: pc.log, netz, jarvis: j, al, link: `http://127.0.0.1:${hub.konf.port}/?k=${server.schluessel}`, ende() { hub.ende(); server.ende(); zu.forEach(f => f()); fs.rmSync(d, { recursive: true, force: true }); } });
}
module.exports = starte;
if (require.main === module) starte({ port: +process.argv[2] || 18440, ort: process.argv[3] }).then(v => console.log(v.link, 'PIN', v.hub.konf.pin));
