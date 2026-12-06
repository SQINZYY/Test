// Tests the shared start page in Chromium: search, speed dial, all four calm tools, hash links.
// Run: node halcyon/tools/test-start.js [screenshot-dir]
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');

// Served over HTTP like in the real browsers (they use https://halcyon.local/ or similar), not file://.
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(fs.readFileSync(path.resolve(__dirname, '../shared/start.html')));
});
let FILE;
const shots = process.argv[2];
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failures++; };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  FILE = 'http://127.0.0.1:' + server.address().port + '/start.html';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  for (const [label, viewport] of [['desktop', { width: 1280, height: 860 }], ['mobile', { width: 390, height: 844 }]]) {
    console.log(label);
    const page = await browser.newPage({ viewport, deviceScaleFactor: shots ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
    const navigations = [];
    await page.route((u) => !u.href.startsWith(FILE), (r) => { if (r.request().isNavigationRequest()) navigations.push(r.request().url()); r.abort(); });

    await page.goto(FILE + '?se=google');
    ok(await page.textContent('#engineLabel') === 'Searching with Google', 'engine comes from ?se=');
    ok(/^\d{1,2}:\d{2}/.test(await page.textContent('#clock')), 'clock shows the time');
    ok(await page.locator('.dial:not(.add)').count() === 7, 'seven default speed dials');
    if (shots) await page.screenshot({ path: `${shots}/start-${label}.png` });

    for (const [input, expected] of [
      ['example.com', 'https://example.com/'],
      ['calm breathing', 'https://www.google.com/search?q=calm%20breathing'],
      ['localhost:8080/x', 'http://localhost:8080/x'],
    ]) {
      await page.fill('#q', input);
      await Promise.all([page.waitForEvent('requestfailed').catch(() => {}), page.press('#q', 'Enter')]);
      await page.waitForTimeout(150);
      ok(navigations.at(-1) === expected, `"${input}" → ${navigations.at(-1)}`);
      await page.goto(FILE + '?se=google');
    }

    // Breathe
    await page.click('[data-open="breathe"]');
    ok(await page.isVisible('[data-panel="breathe"]'), 'breathe panel opens');
    await page.click('#breathStart');
    await page.waitForTimeout(1300);
    ok(await page.textContent('#phase') === 'Breathe in', 'breathing starts with "Breathe in"');
    if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: `${shots}/breathe-${label}.png` }); }
    await page.click('#breathStart');
    ok(await page.textContent('#phase') === 'Ready', 'breathing stops');
    await page.click('#closePanel');

    // Sounds
    await page.click('[data-open="sounds"]');
    const tiles = page.locator('#soundList .snd');
    ok(await tiles.count() === 8, 'eight sound layers');
    await tiles.nth(0).click();
    await tiles.nth(5).click();
    await page.waitForTimeout(300);
    ok(await page.locator('#soundList .snd.on').count() === 2, 'two layers playing');
    ok(await page.evaluate(() => typeof AudioContext === 'function'), 'Web Audio available');
    if (shots) await page.screenshot({ path: `${shots}/sounds-${label}.png` });
    await page.click('#stopAll');
    ok(await page.locator('#soundList .snd.on').count() === 0, 'stop all');
    await page.click('#closePanel');

    // Stretch
    await page.click('[data-open="stretch"]');
    await page.click('#stepGo');
    await page.waitForTimeout(2200);
    ok(/1[0-4] s/.test(await page.textContent('#stepTime')), 'stretch timer counts down: ' + await page.textContent('#stepTime'));
    await page.click('#stepNext');
    ok((await page.textContent('#stepTitle')).startsWith('2/7'), 'skip goes to step 2');
    if (shots) await page.screenshot({ path: `${shots}/stretch-${label}.png` });
    await page.click('#closePanel');

    // Focus
    await page.click('[data-open="focus"]');
    await page.click('#focusGo');
    await page.waitForTimeout(2200);
    ok(/^24:5\d$/.test(await page.textContent('#focusTime')), 'focus timer runs: ' + await page.textContent('#focusTime'));
    ok((await page.title()).startsWith('⏳'), 'tab title shows the timer');
    await page.click('#focusReset');
    ok(await page.title() === 'New Tab', 'title restored after reset');
    await page.click('#closePanel');

    // Customize: add a dial, persists after reload
    await page.click('#editBtn');
    await page.click('#dialAdd');
    const rows = page.locator('.dial-edit');
    const last = rows.nth((await rows.count()) - 1);
    await last.locator('input').nth(0).fill('Calm');
    await last.locator('input').nth(1).fill('calm.example.org');
    await page.fill('#nameIn', 'Max');
    await page.click('#editDone');
    await page.goto(FILE + '?se=google');
    ok(await page.locator('.dial span', { hasText: 'Calm' }).count() === 1, 'new speed dial saved');
    ok((await page.textContent('#greet')).endsWith(', Max'), 'greeting uses the name');
    await page.evaluate(() => localStorage.clear());

    // Hash link from the break reminder
    await page.goto(FILE + '?se=duckduckgo#stretch');
    ok(await page.isVisible('[data-panel="stretch"]'), '#stretch opens the stretch panel');
    ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    await page.close();
  }
  await browser.close();
  server.close();
  console.log(failures ? `${failures} check(s) failed` : 'All start page checks passed');
  process.exit(failures ? 1 : 0);
})();
