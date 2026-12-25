'use strict';
/* Findet die App die Zentrale im WLAN und weckt sie den PC richtig auf? Läuft nach tools/baue-app.sh: node tools/funk-test.js. Braucht eine Heimnetz-Adresse (10.x, 192.168.x). */
const { execFileSync, spawn } = require('node:child_process'), path = require('node:path'), fs = require('node:fs'), os = require('node:os'), starte = require('./vorschau.js');
(async () => {
  const jar = path.join(__dirname, '../../.build-tools/android-all-14.jar'), aus = fs.mkdtempSync(path.join(os.tmpdir(), 'funk-'));
  execFileSync('javac', ['-nowarn', '-cp', jar, '-d', aus, path.join(__dirname, 'tests/FunkTest.java'), path.join(__dirname, '../android/java/de/zentrale/app/Funk.java')], { stdio: 'inherit' });
  const v = await starte(); v.server.startSuche(8442); let t = '';
  const p = spawn('java', ['-cp', aus + path.delimiter + jar, 'de.zentrale.app.FunkTest', String(v.port)]); p.stdout.on('data', d => { t += d; }); p.stderr.on('data', d => { t += d; });
  p.on('exit', () => { const gut = /antwortet: true falsch: false/.test(t) && t.includes(v.hub.konf.id) && /wecken: 102 Bytes, ff aa/.test(t); console.log(`::${gut ? 'notice' : 'error'} title=${gut ? 'OK' : 'NEIN'} Suche und Aufwecken der App::${t.replace(/\r?\n/g, '%0A')}`); v.ende(); process.exit(gut ? 0 : 1); });
})();
