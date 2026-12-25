'use strict';
/* Macht aus hub/web/icon.svg alle Symbole für Browser, Windows und Android. Braucht Playwright: node tools/symbole.js */
const fs = require('node:fs'), path = require('node:path'), { chromium } = require('playwright'), W = path.join(__dirname, '..');
(async () => {
  const b = await chromium.launch(), p = await b.newPage(), svg = fs.readFileSync(path.join(W, 'hub/web/icon.svg'), 'utf8');
  const male = async (px, rund) => { await p.setViewportSize({ width: px, height: px }); await p.setContent(`<style>*{margin:0}body{background:none}svg{display:block;width:${px}px;height:${px}px;border-radius:${rund * 100}%}</style>${svg}`); return p.screenshot({ omitBackground: true }); };
  const schreib = (f, d) => { fs.mkdirSync(path.dirname(path.join(W, f)), { recursive: true }); fs.writeFileSync(path.join(W, f), d); };
  for (const px of [192, 512]) schreib(`hub/web/icon-${px}.png`, await male(px, 0));
  const g = []; for (const px of [16, 20, 24, 32, 48, 64, 256]) g.push([px, await male(px, 0.22)]);
  const kopf = Buffer.alloc(6 + 16 * g.length); kopf.writeUInt16LE(1, 2); kopf.writeUInt16LE(g.length, 4); let ab = kopf.length;
  g.forEach(([px, d], i) => { const o = 6 + 16 * i; kopf[o] = kopf[o + 1] = px % 256; kopf.writeUInt16LE(1, o + 4); kopf.writeUInt16LE(32, o + 6); kopf.writeUInt32LE(d.length, o + 8); kopf.writeUInt32LE(ab, o + 12); ab += d.length; });
  schreib('windows/zentrale.ico', Buffer.concat([kopf, ...g.map(x => x[1])]));
  for (const [n, px] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) schreib(`android/res/mipmap-${n}/ic_launcher.png`, await male(px, 0.24));
  // Neuere Androids schneiden das Symbol selbst zu: volle Fläche als Hintergrund, das Haus liegt im sicheren Bereich
  schreib('android/res/drawable-xxxhdpi/symbol.png', await male(432, 0));
  // Kachel auf der Startseite von Android-Fernsehern
  const schrift = fs.readFileSync(path.join(W, 'hub/web/fonts/gabarito-latin-700-normal.woff2')).toString('base64');
  await p.setViewportSize({ width: 640, height: 360 }); await p.setContent(`<style>@font-face{font-family:G;font-weight:700;src:url(data:font/woff2;base64,${schrift})}*{margin:0}body{width:640px;height:360px;background:#1b1517;display:flex;align-items:center;gap:34px;overflow:hidden;font:700 84px G;color:#fdf1e9}svg{width:360px;height:360px;flex:none}</style>${svg}<span>Zentrale</span>`); await p.evaluate(() => document.fonts.ready); schreib('android/res/drawable-xhdpi/banner.png', await p.screenshot());
  await b.close();
})();
