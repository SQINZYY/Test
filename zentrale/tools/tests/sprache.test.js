'use strict';
const test = require('node:test'), assert = require('node:assert');
const { verstehe } = require('../../hub/lib/sprache.js');

const L = { dim: true, ct: true, ctMin: 2900, ctMax: 7000 };
const geraete = [
  { id: 'kl', name: 'Key Light Links', kind: 'light', typ: 'keylight', room: 'Büro', caps: L, st: { on: true, bri: 40, ct: 4000 } },
  { id: 'kr', name: 'Key Light Rechts', kind: 'light', typ: 'keylight', room: 'Büro', caps: L, st: { on: false, bri: 40, ct: 4000 } },
  { id: 'sofa', name: 'Sofalampe', kind: 'lamp', typ: 'hue', room: 'Wohnzimmer', caps: { dim: true, color: true }, st: { on: false, bri: 80 } },
  { id: 'tv', name: 'Samsung QLED', kind: 'tv', typ: 'samsung', room: 'Wohnzimmer', caps: { vol: true, volStep: true, mute: true, media: true, keys: ['hoch'], apps: [{ id: 'n', name: 'Netflix' }], yt: true }, st: { on: true } },
  { id: 'pc', name: 'PC', kind: 'pc', typ: 'pc', room: 'Büro', caps: { vol: true, volStep: true, mute: true, media: true, say: true }, st: { on: true } },
  { id: 'echo', name: 'Echo Dot', kind: 'speaker', typ: 'alexa', room: 'Küche', caps: { vol: true, volStep: true, media: true, say: true }, st: {} },
  { id: 'kaffee', name: 'Kaffeemaschine', kind: 'coffee', typ: 'shelly', room: 'Küche', caps: {}, st: {} }
];
const welt = {
  geraete, szenen: [{ id: 's1', name: 'Filmabend' }, { id: 's2', name: 'Stream-Modus' }, { id: 'j1', name: 'Showtime' }], standard: { tv: 'tv' },
  ziele: [{ id: 'tv', name: 'Samsung QLED', art: 'tv' }, { id: 'pc', name: 'PC', art: 'pc' }, { id: 'pc#LG', name: 'LG Monitor', art: 'pc' }, { id: 'echo', name: 'Echo Dot', art: 'echo' }, { id: 'h', name: 'Handy', art: 'handy' }]
};
const alle = ['kl', 'kr'], lichter = ['kl', 'kr', 'sofa'];
const F = {
  // Licht
  'Mach das Licht aus': [{ tun: 'setze', ids: lichter, ch: { on: false } }],
  'Licht im Wohnzimmer an': [{ tun: 'setze', ids: ['sofa'], ch: { on: true } }],
  'Schalte bitte das Key Light links ein': [{ tun: 'setze', ids: ['kl'], ch: { on: true } }],
  'Keylights auf 40 %': [{ tun: 'setze', ids: alle, ch: { on: true, bri: 40 } }],
  'Key Light auf fünfzig Prozent': [{ tun: 'setze', ids: alle, ch: { on: true, bri: 50 } }],
  'Key Lights kaltweiß': [{ tun: 'setze', ids: alle, ch: { on: true, ct: 6500 } }],
  'Sofalampe auf rot': [{ tun: 'setze', ids: ['sofa'], ch: { on: true, color: '#ff1a1a' } }],
  'Sofalampe heller': [{ tun: 'setze', ids: ['sofa'], ch: { on: true, bri: 100 } }],
  'Key Light rechts 4500 Kelvin': [{ tun: 'setze', ids: ['kr'], ch: { on: true, ct: 4500 } }],
  'Kaffeemaschine an': [{ tun: 'setze', ids: ['kaffee'], ch: { on: true } }],
  'Kaffeemaschine': [{ tun: 'umschalten', ids: ['kaffee'] }],
  'mach das Licht an und auf 30 Prozent': [{ tun: 'setze', ids: lichter, ch: { on: true } }, { tun: 'setze', ids: lichter, ch: { on: true, bri: 30 } }],
  'Sofalampe und Kaffeemaschine aus': [{ tun: 'setze', ids: ['sofa', 'kaffee'], ch: { on: false } }],
  'Büro aus': [{ tun: 'setze', ids: ['kl', 'kr'], ch: { on: false } }],
  'Alles aus': [{ tun: 'allesAus' }],
  // Fernseher
  'Fernseher aus': [{ tun: 'setze', ids: ['tv'], ch: { on: false } }],
  'Mach den Fernseher an': [{ tun: 'setze', ids: ['tv'], ch: { on: true } }],
  'Fernseher lauter': [{ tun: 'befehl', id: 'tv', name: 'volStep', wert: 10 }],
  'Lautstärke vom Fernseher auf 25': [{ tun: 'befehl', id: 'tv', name: 'vol', wert: 25 }],
  'Öffne Netflix auf dem Fernseher': [{ tun: 'befehl', id: 'tv', name: 'app', wert: 'n' }],
  // Abspielen
  'Spiel Blinding Lights auf dem Fernseher': [{ tun: 'spiele', suche: 'blinding lights', art: 'song', ziel: 'tv', danach: false }],
  'Spiele das Video von Gronkh auf dem Fernseher ab': [{ tun: 'spiele', suche: 'gronkh', art: 'video', ziel: 'tv', danach: false }],
  'spiel Musik von Rammstein über Alexa': [{ tun: 'spiele', suche: 'rammstein', art: 'song', ziel: 'echo', danach: false }],
  'Spiel Radio 1Live am PC': [{ tun: 'spiele', suche: '1live', art: 'radio', ziel: 'pc', danach: false }],
  'Spiel Simon und Garfunkel': [{ tun: 'spiele', suche: 'simon und garfunkel', art: 'song', ziel: null, danach: false }],
  'Spiel Auf uns auf dem LG Monitor': [{ tun: 'spiele', suche: 'auf uns', art: 'song', ziel: 'pc#LG', danach: false }],
  'Zeig mir mal bitte den Trailer zu Dune auf dem TV': [{ tun: 'spiele', suche: 'dune', art: 'video', ziel: 'tv', danach: false }],
  'spiel weiter': [{ tun: 'medien', name: 'play' }],
  'Nächstes Lied': [{ tun: 'medien', name: 'next' }],
  'Pause am Fernseher': [{ tun: 'befehl', id: 'tv', name: 'pause' }],
  // PC
  'Fahr den PC herunter': [{ tun: 'befehl', id: 'pc', name: 'system', wert: 'aus' }],
  'PC in 30 Minuten herunterfahren': [{ tun: 'spaeter', s: 1800, text: 'pc herunterfahren' }],
  'PC neu starten': [{ tun: 'befehl', id: 'pc', name: 'system', wert: 'neustart' }],
  'Sperr den PC': [{ tun: 'befehl', id: 'pc', name: 'system', wert: 'sperren' }],
  'PC auf 30 Prozent': [{ tun: 'befehl', id: 'pc', name: 'vol', wert: 30 }],
  'PC stumm': [{ tun: 'befehl', id: 'pc', name: 'mute', wert: true }],
  'Öffne Steam': [{ tun: 'programm', id: 'pc', name: 'steam' }],
  // Alexa, Durchsage, Szenen, Zeit
  'Alexa, wie wird das Wetter morgen?': [{ tun: 'alexa', id: 'echo', text: 'wie wird das Wetter morgen?' }],
  'Durchsage: Essen ist fertig': [{ tun: 'durchsage', text: 'Essen ist fertig' }],
  'Filmabend': [{ tun: 'szene', id: 's1' }],
  'Starte den Stream Modus': [{ tun: 'szene', id: 's2' }],
  'Szene Showtime an': [{ tun: 'szene', id: 'j1' }],
  'In 20 Minuten alles aus': [{ tun: 'spaeter', s: 1200, text: 'alles aus' }],
  'Um 7 Uhr 30 Kaffeemaschine an': [{ tun: 'spaeter', uhr: '07:30', text: 'kaffeemaschine an' }],
  'Warte 5 Sekunden': [{ tun: 'warte', s: 5 }],
  'Was läuft gerade?': [{ tun: 'wasLaeuft' }],
  'Ist das Licht an?': [{ tun: 'stand', ids: lichter }],
  // Nichts für die Zentrale: das soll Jarvis bekommen
  'Schreib mir eine Mail an Tim': null,
  'Wechsle in OBS auf Fullcam': null,
  'Wie alt ist Angela Merkel?': null,
  'Mach die Kamera 1700 mal 200': null,
  'Lösche die Datei auf dem PC': null
};
for (const [satz, soll] of Object.entries(F)) test(satz, () => assert.deepStrictEqual(verstehe(satz, welt), soll));
