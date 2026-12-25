'use strict';
/*
 * Startet die Zentrale. Daten liegen in %APPDATA%\Zentrale (oder in ZENTRALE_DATEN).
 * Am PC startet sie Zentrale.exe, am Handy und am Android-Fernseher die App selbst (ZENTRALE_ORT=handy oder tv).
 */
// Die App gibt ihre Angaben beim Aufruf mit (zentrale.js ZENTRALE_ORT=handy …). Muss vor allem anderen stehen.
for (const a of process.argv.slice(2)) { const m = /^(ZENTRALE_[A-Z_]+|HOME|TMPDIR)=(.*)$/s.exec(a); if (m) process.env[m[1]] = m[2]; }
const path = require('node:path'), os = require('node:os'), fs = require('node:fs');
const Hub = require('./lib/hub.js'), Server = require('./lib/server.js'), { lade } = require('./lib/plugins.js'), { schreibJson, http } = require('./lib/util.js'), handy = require('./lib/handy.js');

const daten = process.env.ZENTRALE_DATEN || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'Zentrale');
const helfer = process.env.ZENTRALE_HELFER === '1', ort = ['handy', 'tv'].includes(process.env.ZENTRALE_ORT) ? process.env.ZENTRALE_ORT : 'pc';
// In der App würde ein normales Ende Androids eigene Threads mitreißen und als Absturz gelten
const beende = code => (ort === 'pc' ? process.exit(code) : process.kill(process.pid, 'SIGKILL'));
// stdout gehört dem Gespräch mit Zentrale.exe. Alles Lesbare geht ins Protokoll.
fs.mkdirSync(daten, { recursive: true });
const protokoll = path.join(daten, 'protokoll.txt');
try { if (fs.statSync(protokoll).size > 1e6) fs.renameSync(protokoll, protokoll + '.alt'); } catch { /* neu */ }
if (ort !== 'pc') handy.bereiteVor(daten);
if (helfer || ort !== 'pc') for (const f of ['log', 'info', 'warn', 'error']) console[f] = (...a) => fs.appendFile(protokoll, `${new Date().toISOString()} ${a.map(x => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : x)).join(' ')}\n`, () => {});
process.on('unhandledRejection', e => console.error('Unerwartet:', e)); process.on('uncaughtException', e => console.error('Unerwartet:', e));

(async () => {
  const hub = new Hub({ daten, port: +process.env.ZENTRALE_PORT || undefined, ort }), server = new Server(hub, { log: e => console.error(e) });
  if (process.env.ZENTRALE_HUE_PORT) server.huePort = +process.env.ZENTRALE_HUE_PORT;
  let port = 0;
  for (const p of [...new Set([hub.konf.port, 8440, 8450, 8460])]) {
    try { port = await server.start(p); break; } catch (e) {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
      const r = await http({ url: `http://127.0.0.1:${p}/api/info`, timeout: 1500 }); if (r.status === 200 && /"zentrale":1/.test(r.body)) { console.error('Die Zentrale läuft schon.'); beende(3); return; }
    }
  }
  if (!port) { console.error('Kein freier Anschluss gefunden.'); beende(4); return; }
  hub.konf.port = port; server.startSuche(+process.env.ZENTRALE_SUCHPORT || 8442);
  if (ort !== 'pc') { hub.stillerStart = process.env.ZENTRALE_STILL === '1'; handy.halteWach(hub, server, daten); }
  const laufend = path.join(daten, 'laufend.json'); schreibJson(laufend, { port, schluessel: server.schluessel, pid: process.pid });
  hub.plugins = lade(hub, path.join(daten, 'plugins')); await hub.start();
  if (helfer) process.stdout.write(JSON.stringify({ bereit: true, port }) + '\n');
  console.log(`Zentrale läuft: http://${server.meineIp()}:${port}  PIN ${hub.konf.pin}`);
  let zu = false; const ende = () => { if (zu) return; zu = true; try { fs.unlinkSync(laufend); } catch { /* weg */ } hub.ende(); server.ende(); setTimeout(() => beende(0), 200); };
  process.on('SIGINT', ende); process.on('SIGTERM', ende); hub.pc.on('weg', ende);
})().catch(e => { console.error('Start fehlgeschlagen:', e); setTimeout(() => beende(1), 100); });
