'use strict';
/*
 * Prüft die Android-App ohne PC: Die Zentrale läuft im Handy selbst (Emulator) und steuert ein nachgemachtes Key Light auf diesem Rechner.
 * node app-allein-test.js <Zentrale.apk>
 */
const A = require('./attrappen.js'), { P, auf, pause, adb, sh, sag, ok, bis, baum, texte, siehe, tipp, foto, protokoll, los } = require('./emulator.js'), WIRT = '10.0.2.2';
los(async () => {
  const licht = await A.keylight({ name: 'Key Light', an: 0 }), B = 'http://127.0.0.1:18490'; let cookie = '';
  const api = async (name, d = {}) => { const r = await fetch(`${B}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(d), signal: AbortSignal.timeout(45000) }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return r.json(); }, info = () => fetch(B + '/api/info', { signal: AbortSignal.timeout(2500) }).then(r => r.json());
  const pid = async () => (await sh('pidof', P + ':kern').catch(() => '')).trim();
  await adb('install', '-r', process.argv[2]); await adb('forward', 'tcp:18490', 'tcp:8440'); await adb('logcat', '-c'); const t0 = Date.now(); await sh('am', 'start', '-W', '-n', auf);
  const i = await bis(info, 45000, 200), start = Date.now() - t0; if (!ok('Die Zentrale startet im Handy', i && i.wo === 'handy', i ? `nach ${start} ms, Version ${i.version}` : await protokoll(60))) throw new Error('Ohne Kern geht nichts weiter');
  let b = await siehe(/Geräte suchen/, 30000); ok('Die Oberfläche ist ohne PC, ohne PIN und ohne Adresse da', b, texte(b || await baum()).slice(0, 600)); await foto('start');
  await tipp(/^\s*Mehr\s*$/); b = await siehe(/\b\d{6}\b/, 15000); const pin = (/\b(\d{6})\b/.exec(texte(b)) || [])[1]; await foto('mehr'); ok('PIN für weitere Geräte steht unter „Mehr“', pin, texte(b || await baum()).slice(0, 1500));
  const k = await api('koppeln', { pin, name: 'Prüfer', art: 'handy' }), z = await api('zustand'); ok('Anmelden und Zustand lesen', k.ok && z.einstellungen, JSON.stringify(z.einstellungen || k)); ok('Eigene WLAN-Adresse erkannt', /http:\/\/(10|192\.168|172)\./.test(z.einstellungen.adresse), z.einstellungen.adresse);
  ok('Fremde Apps kommen ohne Anmeldung nicht hinein', (await fetch(B + '/api/zustand', { method: 'POST', headers: { 'X-Zentrale': 'jarvis' }, body: '{}' }).then(r => r.json())).anmelden);
  const v = await api('verbinde', { typ: 'keylight', host: WIRT, port: licht.port }); ok('Key Light verbunden', (v.geraete || []).length === 1, JSON.stringify(v));
  const s = await api('sag', { text: 'Key Light auf 40 Prozent' }); ok('Satz mit Umlaut-Regeln verstanden und ausgeführt', s.ok && licht.licht.on === 1 && licht.licht.brightness === 40, JSON.stringify([s, licht.licht])); const s2 = await api('sag', { text: 'Schalte das Licht aus' }); ok('Licht aus', s2.ok && !licht.licht.on, JSON.stringify([s2, licht.licht]));
  await tipp(/^\s*Zimmer\s*$/); await tipp(/^\s*Key Light: /); ok('Antippen in der App schaltet das Licht', await bis(() => licht.licht.on === 1, 6000), JSON.stringify(licht.licht)); await foto('zimmer');
  const y = await api('suche', { q: 'Daft Punk Around the World', art: 'youtube' }), r = await api('suche', { q: 'WDR 2', art: 'radio' }), o = await api('ortSuche', { q: 'Köln' }); ok('Internet im Kern: YouTube, Radio, Orte', (y.treffer || []).length && (r.treffer || []).length && (o.orte || []).length, [y, r, o].map(x => JSON.stringify(x).slice(0, 160)).join('\n'));
  await api('alexaAnmelden'); const al = await bis(async () => { const x = (await api('zustand')).alexa; return x.zustand === 'anmelden' && x; }, 20000); await adb('forward', 'tcp:8441', 'tcp:8441'); const am = al ? await fetch(al.link, { signal: AbortSignal.timeout(25000) }).then(async x => `${x.status} ${(await x.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`, e => String(e.cause || e)) : ''; ok('Anmeldeseite von Amazon öffnet sich', al && /^200/.test(am), am || JSON.stringify((await api('zustand')).alexa)); await api('alexaAbmelden');
  // Absturz des Kerns: Die App soll sich von selbst fangen
  await adb('root').catch(() => {}); await pause(2500); await adb('wait-for-device'); await adb('forward', 'tcp:18490', 'tcp:8440'); const alt = await pid(); await sh('kill', '-9', alt).catch(() => {}); const neu = await bis(async () => { const n = await pid(); return n && n !== alt && await info() && n; }, 30000); ok('Nach einem Absturz startet der Kern allein neu', neu, `${alt} → ${neu || await protokoll(40)}`); ok('… und kennt das Key Light noch', (await api('zustand')).geraete.some(g => g.name === 'Key Light'));
  await pause(3500); licht.licht.on = 1; await tipp(/^\s*Key Light: /); ok('… und die offene Seite bedient ihn wieder', await bis(() => !licht.licht.on, 8000), JSON.stringify(licht.licht));
  // Timer, wenn Android die App längst beendet hat
  licht.licht.on = 1; await api('timer', { s: 45, text: 'Key Light aus' }); await pause(3500); await sh('input', 'keyevent', '3'); await pause(2500); await sh('am', 'kill', P); await pause(1500); const weg = await pid(); ok('Verlassen: Android darf die App beenden', !weg, weg || 'beendet'); const t = Date.now(); const lief = await bis(() => !licht.licht.on, 75000); ok('Der Timer weckt die Zentrale und schaltet das Licht', lief, lief ? `nach weiteren ${Math.round((Date.now() - t) / 1000)} s` : await protokoll(40));
  ok('Danach beendet sie sich wieder', await bis(async () => !(await pid()), 45000, 1500), await pid()); const dienst = await sh('dumpsys', 'activity', 'services', P); sag('notice', 'Dienste danach', dienst.replace(/\s+/g, ' ').slice(0, 300));
  await sh('am', 'start', '-W', '-n', auf); b = await siehe(/Key Light/, 30000); ok('Wieder geöffnet: alles da', b, texte(b || await baum()).slice(0, 300)); await foto('wieder');
  const log = await adb('logcat', '-d', '-v', 'brief', 'AndroidRuntime:E', 'DEBUG:F', '*:S'); ok('Kein Absturz im Protokoll', !/Process: de\.zentrale\.app|>>> de\.zentrale\.app/.test(log), log.slice(0, 4000));
});
