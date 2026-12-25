'use strict';
/*
 * Die Zentrale direkt in der App, ohne PC: Was am Handy und am Android-Fernseher anders ist.
 * Der Austausch mit der App (HubDienst.java) läuft über zwei kleine Dateien im Datenordner:
 *   netz.json    schreibt die App: eigene Adressen im WLAN. Android lässt Programme die Netzwerkkarten nicht selbst lesen.
 *   bedarf.json  schreibt die Zentrale: warum sie weiterlaufen muss, wenn man die App verlässt (wach), ob das Handy dafür auch bei dunklem
 *                Bildschirm rechnen muss (voll), ob das dauerhaft gewünscht ist (immer), und wann das Nächste ansteht (naechster).
 */
const os = require('node:os'), path = require('node:path');
const { liesJson, schreibJson } = require('./util.js');

/** Muss vor allem anderen laufen */
function bereiteVor(daten) {
  const datei = path.join(daten, 'netz.json'); let stand = {}, gelesen = 0;
  os.networkInterfaces = () => {
    if (Date.now() - gelesen > 1000) { gelesen = Date.now(); stand = {}; const l = liesJson(datei, []); for (const { name, ip, maske } of Array.isArray(l) ? l : []) (stand[name] = stand[name] || []).push({ address: ip, netmask: maske, family: 'IPv4', mac: '00:00:00:00:00:00', internal: false }); }
    return stand;
  };
}

/** Wann ist der nächste Timer oder die nächste Automation dran? 0 = nichts geplant */
function naechster(hub, jetzt = Date.now()) {
  const alle = hub.konf.timer.map(t => t.am);
  for (const { an, wenn: w } of hub.konf.automationen) {
    if (!an || (w.art !== 'zeit' && w.art !== 'sonne')) continue;
    for (let i = 0; i < 8; i++) {
      const d = new Date(jetzt); d.setDate(d.getDate() + i); if (w.tage && w.tage.length && !w.tage.includes(d.getDay())) continue;
      if (w.art === 'zeit') { const [h, m] = w.uhr.split(':').map(Number); d.setHours(h, m, 0, 0); } else { const s = hub.draussen.sonne(d); if (!s) break; d.setTime(Math.floor((+s[w.was] + w.versatz * 60e3) / 60e3) * 60e3); }
      if (+d > jetzt) { alle.push(+d); break; }
    }
  }
  return alle.length ? Math.min(...alle) : 0;
}
/** Warum die Zentrale weiterlaufen soll, wenn man die App verlässt. wach leer = Android darf sie schlafen legen */
function bedarf(hub, server) {
  const immer = !!hub.konf.hintergrund, ja = (wach, voll = true) => ({ wach, voll, immer, naechster: naechster(hub), pid: process.pid });
  const andere = new Set([...server.leitungen].filter(l => l.wer.client.id !== hub.konf.pcClient).map(l => l.wer.client.name)), spielt = [...hub.laeuft].find(([id, l]) => !id.startsWith('schirm/') && (l.was.art === 'datei' || (l.warten || []).length) && (hub.stand.get(id) || {}).playing);
  if (immer) return ja('Timer, Automationen und andere Geräte laufen weiter.');
  if (hub.arbeitet) return ja('Führt gerade etwas aus.');
  if (hub.alexa.stand().zustand === 'anmelden') return ja('Anmeldung bei Amazon läuft.');
  if (spielt) return ja(`Spielt „${spielt[1].was.titel}“ ab.`);
  return andere.size ? ja(`Verbunden: ${[...andere].slice(0, 3).join(', ')}${andere.size > 3 ? ' …' : ''}`, [...hub.schirme.keys()].some(id => (hub.stand.get(`schirm/${id}`) || {}).playing)) : ja('', false);
}

/** Meldet der App laufend den Bedarf und holt nach, was beim Start gerade fällig war */
function halteWach(hub, server, daten) {
  const datei = path.join(daten, 'bedarf.json'), vorher = liesJson(datei, {}), faellig = +vorher.naechster || 0, jetzt = Date.now(); let letzter = '', uhr = null;
  if (faellig && faellig <= jetzt && jetzt - faellig < 10 * 60e3) hub.minute = Math.floor(faellig / 60e3) - 1;
  const schreibe = () => { uhr = null; const d = bedarf(hub, server), s = JSON.stringify(d); if (s !== letzter) { try { schreibJson(datei, d); letzter = s; } catch (e) { console.error('Bedarf nicht gespeichert:', e.message); } } };
  const bald = () => { if (!uhr) uhr = setTimeout(schreibe, 150); };
  hub.on('geaendert', bald); hub.on('leitungen', bald); hub.on('teil', bald); const takt = setInterval(schreibe, 15e3); takt.unref(); bald();
  return schreibe;
}
module.exports = { bereiteVor, halteWach, naechster, bedarf };
