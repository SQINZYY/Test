'use strict';
/*
 * Eigene Erweiterungen: Jeder Ordner in <Daten>/plugins mit einer plugin.js wird beim Start geladen.
 * plugins/beispiel zeigt, wie es geht.
 */
const fs = require('node:fs'), path = require('node:path');
const { http, holeJson, liesJson, schreibJson, Meldung } = require('./util.js');

function lade(hub, ordner) {
  const geladen = []; let l; try { l = fs.readdirSync(ordner, { withFileTypes: true }); } catch { return geladen; }
  for (const e of l) {
    const datei = path.join(ordner, e.name, 'plugin.js'); if (!e.isDirectory() || !fs.existsSync(datei)) continue;
    const merk = path.join(ordner, e.name, 'daten.json');
    try {
      require(datei)({
        /** Gerät anlegen: {id, name, art, caps, stand}, setze(aenderung) → stand, befehl(name, wert) → stand. Liefert eine Funktion, die den Zustand meldet. */
        geraet: ({ setze, befehl, ...g }) => { const id = hub.erweitere({ ...g, id: `${e.name}.${g.id || 'geraet'}` }, { setze, befehl }); return stand => hub.setzeStand(id, stand); },
        /** Eigener Sprachbefehl: Muster und Funktion, die den Antworttext liefert */
        satz: (muster, tu) => hub.regeln.push({ muster, tu }),
        /** Einen Satz ausführen, als hätte ihn jemand gesagt */
        sag: t => hub.sag(t, { quelle: 'programm' }),
        /** 'geaendert' (Liste), 'spielt' (Gerät, Zustand) */
        bei: (was, f) => hub.on(was, f), hinweis: t => hub.emit('hinweis', String(t)), geraete: () => hub.geraete(),
        merke: { lies: () => liesJson(merk, {}), schreib: d => schreibJson(merk, d) },
        alle: (sekunden, f) => { const u = setInterval(() => Promise.resolve().then(f).catch(x => console.error(`Plugin ${e.name}:`, x.message)), Math.max(1, sekunden) * 1000); u.unref(); },
        http, holeJson, Meldung
      });
      geladen.push(e.name);
    } catch (x) { console.error(`Plugin „${e.name}“ geht nicht:`, x); hub.emit('hinweis', `Die Erweiterung „${e.name}“ hat einen Fehler.`); }
  }
  return geladen;
}
module.exports = { lade };
