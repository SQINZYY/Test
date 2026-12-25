'use strict';
/*
 * Prüft die App auf einem Android-Fernseher, nur mit der Fernbedienung und ohne PC und Handy: node app-tv-test.js <Zentrale.apk>
 * Der Emulator ist ein Handy, dem wir vorher sagen, es sei ein Fernseher (Merkmal „Fire TV“, denn mit „leanback“ stürzt die Oberfläche eines Handy-Emulators ab). Dafür startet Android einmal neu.
 */
const A = require('./attrappen.js'), { P, auf, pause, adb, sh, ok, bis, baum, texte, siehe, foto, protokoll, los } = require('./emulator.js'), B = 'http://127.0.0.1:18490';
const taste = async (...k) => { for (const x of k) { await sh('input', 'keyevent', String(x)); await pause(450); } }, HOCH = 19, RUNTER = 20, RECHTS = 22, OK = 23, ZURUECK = 4;
los(async () => {
  await adb('root').catch(() => {}); await pause(2500); await adb('wait-for-device'); await sh('setenforce', '0');
  await sh('mkdir -p /data/local/tmp/tv && cp /system/etc/permissions/* /data/local/tmp/tv/ && echo \'<permissions><feature name="amazon.hardware.fire_tv"/></permissions>\' > /data/local/tmp/tv/tv.xml && chmod 644 /data/local/tmp/tv/* && mount --bind /data/local/tmp/tv /system/etc/permissions && stop && start');
  const merkmal = await bis(async () => /fire_tv/.test(await sh('pm', 'list', 'features')), 60000, 1500); if (!ok('Der Emulator gilt als Fernseher', merkmal)) throw new Error('Ohne Fernseher-Merkmal sagt die Prüfung nichts'); await bis(async () => /1/.test(await sh('getprop', 'sys.boot_completed')) && /^package/.test(await sh('pm', 'path', 'android')), 60000, 1000); await pause(6000);
  await sh('settings', 'put', 'system', 'accelerometer_rotation', '0'); await sh('settings', 'put', 'system', 'user_rotation', '1'); const licht = await A.keylight({ name: 'Key Light', an: 0 });
  await adb('install', '-r', process.argv[2]); await adb('forward', 'tcp:18490', 'tcp:8440'); await adb('logcat', '-c'); const start = await sh('cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LEANBACK_LAUNCHER', P); ok('Steht im Menü des Fernsehers', start.includes(auf), start.trim());
  await sh('am', 'start', '-W', '-n', auf); const i = await bis(() => fetch(B + '/api/info', { signal: AbortSignal.timeout(2500) }).then(r => r.json()), 45000); if (!ok('Die Zentrale startet im Fernseher', i && i.wo === 'tv', i ? JSON.stringify(i) : await protokoll(60))) throw new Error('Ohne Kern geht nichts weiter');
  let b = await siehe(/Geräte suchen/, 30000); ok('Die Fernseher-Seite ist ohne Handy und ohne Freigabe da', b && /Handy dazuholen/.test(texte(b)), texte(b || await baum()).slice(0, 500)); await foto('start');
  await taste(RUNTER, RUNTER, RUNTER, RECHTS, OK); b = await siehe(/PIN/, 10000); const pin = (/\b(\d{6})\b/.exec(texte(b)) || [])[1]; ok('„Handy dazuholen“ mit der Fernbedienung geöffnet', pin, texte(b || await baum()).slice(0, 500)); await foto('handy');
  await taste(ZURUECK); b = await baum(); ok('Zurück schließt nur das Menü', /Geräte suchen/.test(texte(b)) && !/Halte die Kamera/.test(texte(b)), texte(b).slice(0, 300));
  // Ein Handy meldet sich mit der PIN an und richtet das Licht ein. Danach schaltet es die Fernbedienung.
  let cookie = ''; const api = async (name, d = {}) => { const r = await fetch(`${B}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(d), signal: AbortSignal.timeout(30000) }), c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return r.json(); };
  const k = await api('koppeln', { pin, name: 'Prüfer', art: 'handy' }), v = await api('verbinde', { typ: 'keylight', host: '10.0.2.2', port: licht.port }); ok('Ein Handy richtet am Fernseher ein Licht ein', k.ok && (v.geraete || []).length === 1, JSON.stringify([k, v]));
  await siehe(/Key Light/, 8000); await taste(HOCH, HOCH, HOCH, RECHTS, RECHTS, RECHTS); await foto('licht'); await taste(OK); ok('Die Fernbedienung schaltet das Licht', await bis(() => licht.licht.on === 1, 5000), JSON.stringify(licht.licht) + ' ' + texte(await baum()).slice(0, 300));
  const z = await api('zustand'), ziel = (z.ziele || []).find(x => x.art === 'tv'), s = ziel && await api('spiele', { was: { art: 'radio', url: 'http://10.0.2.2:9/x.mp3', titel: 'Probesender' }, ziel: ziel.id, art: 'musik' }); ok('Der Fernseher ist ein Ort zum Abspielen', s && s.ok, JSON.stringify([z.ziele, s])); await foto('spielt');
  await taste(ZURUECK, ZURUECK); await pause(1500); await taste(ZURUECK); await pause(1500); const akt = await sh('dumpsys', 'activity', 'activities'); ok('Zurück verlässt am Ende die App', !new RegExp(`(topResumedActivity|mResumedActivity)[^\\n]*${P}`).test(akt), (/(?:topResumedActivity|mResumedActivity)[^\n]*/.exec(akt) || [''])[0]);
  const log = await adb('logcat', '-d', '-v', 'brief', 'AndroidRuntime:E', 'DEBUG:F', '*:S'); ok('Kein Absturz im Protokoll', !/Process: de\.zentrale\.app|>>> de\.zentrale\.app/.test(log), log.slice(0, 3000));
});
