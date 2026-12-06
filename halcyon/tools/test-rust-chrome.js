// Tests the Rust version's toolbar page (rust/src/chrome.html) in Chromium, the engine WebView2 uses on Windows.
// The Rust side is replaced by a stub that records the messages the page sends and renders states the way main.rs does.
// Run: node halcyon/tools/test-rust-chrome.js [screenshot-dir]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.resolve(__dirname, '../rust/src/chrome.html'), 'utf8');
const tabJs = fs.readFileSync(path.resolve(__dirname, '../rust/src/tab.js'), 'utf8').replace('__HALCYON_TOKEN__', 'secret');
const shots = process.argv[2];
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failures++; };

const base = {
  tabs: [
    { id: 1, title: 'Kingfisher notes', private: false, loading: false, isStart: false, host: 'example.org' },
    { id: 2, title: 'New tab', private: false, loading: true, isStart: true, host: '' },
    { id: 3, title: 'Private tab', private: true, loading: false, isStart: true, host: '' },
  ],
  active: 1, url: 'https://example.org/birds', isStart: false, canBack: true, canForward: false, bookmarked: true, private: false,
  blocked: 4, blocking: true, blocklistSize: 79, zoom: 110,
  rows: { brk: 0, find: false, dl: null }, hub: null,
  settings: { engine: 'duckduckgo', break_minutes: 45, block_trackers: true, restore_tabs: true },
  engines: [{ key: 'duckduckgo', name: 'DuckDuckGo' }, { key: 'google', name: 'Google' }, { key: 'brave', name: 'Brave Search' }],
  breakChoices: [0, 20, 30, 45, 60, 90],
  bookmarks: [], history: [], version: '1.0.0', dataDir: 'C:\\Users\\me\\AppData\\Local\\HalcyonRust', engineName: 'Microsoft Edge WebView2',
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: shots ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // wry defines window.ipc before the page's own scripts; tab.js is injected the same way
  await page.addInitScript(() => {
    window.sent = [];
    Object.defineProperty(window, 'ipc', { value: Object.freeze({ postMessage: (m) => window.sent.push(JSON.parse(m)) }) });
  });
  await page.addInitScript(tabJs);
  await page.route('http://toolbar.test/', (r) => r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }));
  await page.goto('http://toolbar.test/');
  const sent = () => page.evaluate(() => window.sent.splice(0));
  const render = (patch) => page.evaluate((s) => window.ui.render(s), Object.assign({}, base, patch));
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };

  ok((await sent()).some((m) => m.cmd === 'ready'), 'announces itself with "ready"');

  console.log('toolbar');
  await render({});
  ok((await page.locator('.tab').count()) === 3, 'three tabs');
  ok(await page.locator('.tab.on .ttl').textContent() === 'Kingfisher notes', 'active tab title');
  ok(await page.locator('.tab.priv').count() === 1, 'private tab marked');
  ok(await page.locator('.tab .spin').count() === 1, 'loading spinner');
  ok(await page.inputValue('#url') === 'https://example.org/birds', 'address shows the page URL');
  ok(await page.locator('#star.on').count() === 1, 'bookmark star filled');
  ok((await page.textContent('#shield')).trim() === '4', 'blocked tracker count');
  ok(await page.isDisabled('#fwd') && !(await page.isDisabled('#back')), 'back/forward state');
  await shot('rust-toolbar');

  await page.click('.tab:nth-child(2)');
  await page.click('.tab:nth-child(3) .x');
  await page.click('#back');
  let m = await sent();
  ok(m.some((x) => x.cmd === 'select' && x.id === 2), 'click selects a tab');
  ok(m.some((x) => x.cmd === 'closeTab' && x.id === 3), 'x closes that tab');
  ok(m.some((x) => x.cmd === 'back'), 'back button');

  await page.click('#url');
  await page.fill('#url', 'calm rain sounds');
  await page.press('#url', 'Enter');
  m = await sent();
  ok(m.some((x) => x.cmd === 'go' && x.text === 'calm rain sounds' && !x.newTab), 'Enter sends the address');
  await render({ url: 'https://duckduckgo.com/?q=calm%20rain%20sounds' });
  const shown = await page.inputValue('#url');
  ok(shown === 'https://duckduckgo.com/?q=calm%20rain%20sounds', 'address updates after Enter' + (shown.startsWith('https://duck') ? '' : ' (shows "' + shown + '", focused: ' + (await page.evaluate(() => document.activeElement.id)) + ')'));

  await page.keyboard.press('Control+t');
  await page.keyboard.press('Control+Shift+N');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Control+3');
  m = await sent();
  ok(['newTab', 'newPrivateTab', 'back', 'tab3'].every((k) => m.some((x) => x.key === k && x.token === 'secret')), 'shortcuts carry the token');
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true })));
  ok(!(await sent()).some((x) => x.key), 'synthetic key events are ignored');

  console.log('rows');
  await render({ rows: { brk: 45, find: true, dl: { name: 'notes.pdf', done: true, ok: true } } });
  ok(await page.isVisible('#brk') && (await page.textContent('#brkmsg')).includes('45 minutes'), 'break reminder row');
  ok(await page.isVisible('#find') && await page.isVisible('#dl'), 'find and download rows');
  ok((await page.textContent('#dlmsg')) === 'Saved notes.pdf' && await page.isVisible('#dlshow'), 'download finished');
  await page.evaluate(() => window.ui.focusFind());
  await page.keyboard.type('heron');
  await page.keyboard.press('Shift+Enter');
  await page.evaluate(() => window.ui.findCount(3));
  ok((await page.textContent('#findn')) === '3 matches', 'match count');
  await shot('rust-rows');
  await page.click('text=In 10 min');
  await page.click('#brk >> text=Breathe');
  m = await sent();
  ok(m.some((x) => x.cmd === 'find' && x.text === 'heron' && !x.again) && m.some((x) => x.cmd === 'find' && x.back && x.again), 'find as you type, Shift+Enter goes back');
  ok(m.some((x) => x.cmd === 'breakSnooze') && m.some((x) => x.cmd === 'breakBreathe'), 'break buttons');

  console.log('hub');
  await render({ hub: 'menu' });
  ok(await page.isVisible('#hub') && (await page.textContent('.zoom b')) === '110%', 'menu with zoom level');
  await shot('rust-menu');
  await page.click('.act:has-text("New private tab")');
  ok((await sent()).some((x) => x.cmd === 'newPrivateTab'), 'menu action');

  await render({ hub: 'calm' });
  await page.click('.calm button:has-text("Stretch")');
  ok((await sent()).some((x) => x.cmd === 'calm' && x.panel === 'stretch'), 'calm tool');

  const now = Date.now();
  await render({
    hub: 'history',
    history: [
      { t: 'Herons of Europe', u: 'https://birds.example/herons', at: now },
      { t: 'Kingfisher notes', u: 'https://example.org/birds', at: now - 1000 },
      { t: 'Old page', u: 'https://old.example/', at: now - 3 * 86400000 },
    ],
  });
  ok(await page.locator('.day').count() === 2, 'history grouped by day');
  await page.keyboard.type('heron');
  ok(await page.locator('.item:visible').count() === 1, 'search filters history');
  await page.click('.item:visible');
  await page.fill('.search', '');
  await page.dispatchEvent('.search', 'input');
  await page.hover('.item >> nth=2');
  await page.click('.item >> nth=2 >> .x');
  m = await sent();
  ok(m.some((x) => x.cmd === 'open' && x.url === 'https://birds.example/herons'), 'click opens an entry');
  ok(m.some((x) => x.cmd === 'removeHistory' && x.url === 'https://old.example/' && x.at === now - 3 * 86400000), 'x removes an entry');
  await shot('rust-history');

  await render({ hub: 'settings' });
  await page.selectOption('#s-engine', 'brave');
  await page.selectOption('#s-break', '20');
  await page.click('#s-track');
  m = await sent();
  ok(m.some((x) => x.cmd === 'settings' && x.engine === 'brave'), 'engine change');
  ok(m.some((x) => x.cmd === 'settings' && x.break_minutes === 20), 'break change');
  ok(m.some((x) => x.cmd === 'settings' && x.block_trackers === false), 'tracker switch');
  await page.click('#s-clear');
  ok(!(await sent()).some((x) => x.cmd === 'clearData'), 'clearing data asks first');
  await page.click('#s-clear');
  ok((await sent()).some((x) => x.cmd === 'clearData'), 'second click clears');
  await shot('rust-settings');
  await page.keyboard.press('Escape');
  ok((await sent()).some((x) => x.cmd === 'hub' && x.page === null), 'Escape closes the hub');

  await render({ hub: 'about' });
  ok((await page.textContent('.about h2')) === 'Halcyon 1.0.0', 'about page');

  ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  await browser.close();
  console.log(failures ? failures + ' failed' : 'all passed');
  process.exit(failures ? 1 : 0);
})();
