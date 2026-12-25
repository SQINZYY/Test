'use strict';
/* Spielt ein echtes YouTube-Video in der Fernseher-Seite ab und meldet, was YouTube dazu sagt. Braucht playwright-core und Chrome: node tools/youtube-test.js */
const { chromium } = require('playwright-core'), starte = require('./vorschau.js');
(async () => {
  const v = await starte(), b = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] }), c = await b.newContext({ viewport: { width: 1280, height: 720 }, locale: 'de-DE' }), p = await c.newPage(), raus = [];
  const kopf = []; p.on('request', r => { if (/youtube\.com\/embed/.test(r.url())) kopf.push(`${r.url().slice(0, 160)} Referer: ${r.headers().referer}`); }); p.on('console', m => { if (m.type() === 'error') raus.push('Konsole: ' + m.text().slice(0, 200)); });
  await p.goto(`http://127.0.0.1:${v.port}/?k=${v.server.schluessel}`); await p.goto(`http://127.0.0.1:${v.port}/tv`); await p.waitForSelector('.ding'); const fehler = []; const alt = v.hub.spielFehler.bind(v.hub); v.hub.spielFehler = (g, art, code) => { fehler.push(`${art} ${code}`); }; void alt;
  for (const [id, titel] of [['M7lc1UVf-VE', 'YouTube Developers Live'], ['4NRXx6U8ABQ', 'Blinding Lights'], ['aqz-KE-bpKQ', 'Big Buck Bunny']]) {
    fehler.length = 0; const ziel = v.hub.ziele().find(z => z.id.startsWith('schirm/') && z.art === 'tv'); await v.hub.spiele({ was: { art: 'youtube', id, titel }, ziel: ziel.id, art: 'video' }); let s; for (let i = 0; i < 24; i++) { await p.waitForTimeout(500); s = v.hub.stand.get(ziel.id); if (fehler.length || (s.playing && s.pos > 2)) break; }
    const f = p.frames().find(x => /youtube\.com\/embed/.test(x.url())); const t = f ? await f.evaluate(() => ({ fehler: (document.querySelector('.ytp-error') || {}).innerText || '', video: (v => v && { zeit: v.currentTime, pause: v.paused })(document.querySelector('video')), text: document.body.innerText.slice(0, 200) })).catch(e => e.message) : 'kein Rahmen';
    raus.push(`${titel}: Fehler ${fehler.join(',') || 'keiner'}, spielt ${s.playing}, Stelle ${s.pos}, Rahmen ${JSON.stringify(t)}`);
  }
  console.log(`::notice title=YouTube im Player::${[...kopf, ...raus].join('\n').replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`); await b.close(); v.ende(); process.exit();
})().catch(e => { console.log('::error title=YouTube im Player::' + e.stack.replace(/\r?\n/g, '%0A')); process.exit(1); });
