/*
 * Tests der Geräte-Anbindung gegen nachgebaute Geräte (tools/mock-devices.js).
 * Aufruf: node zuhause/tools/test-drivers.js
 */
'use strict';
const assert = require('assert');
const path = require('path');
const D = require(path.join(__dirname, '..', 'app', 'assets', 'www', 'drivers.js'));
const mock = require('./mock-devices');

/** Wie die Java-Seite: {status, body} oder {error} */
async function http(o) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), o.timeout || 5000);
  try {
    const r = await fetch(o.url, { method: o.method || 'GET', headers: o.headers, body: o.body, signal: ctl.signal });
    return { status: r.status, body: await r.text() };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'timeout' : 'refused' };
  } finally {
    clearTimeout(t);
  }
}

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const byRef = (list, ref) => list.find(d => d.ref === ref);
const dev = (d) => Object.assign({ st: Object.assign({}, d.st), caps: d.caps }, d);

// ---------------- Hilfsfunktionen ----------------
test('Farben umrechnen', () => {
  const C = D.color;
  assert.deepStrictEqual(C.hexToRgb('#ff8000'), [255, 128, 0]);
  assert.strictEqual(C.rgbToHex(255, 128, 0), '#ff8000');
  assert.deepStrictEqual(C.rgbToHsv(255, 0, 0), [0, 100, 100]);
  assert.deepStrictEqual(C.hsvToRgb(120, 100, 100), [0, 255, 0]);
  assert.strictEqual(C.normHex('#800000'), '#ff0000');
  const xy = C.rgbToXy(255, 0, 0);
  const back = C.xyToRgb(xy[0], xy[1]);
  assert.ok(back[0] === 255 && back[1] < 40 && back[2] < 40, 'Rot über xy: ' + back);
  assert.strictEqual(C.miredToKelvin(370), 2700);
  assert.strictEqual(C.kelvinToMired(2700), 370);
  const warm = C.kelvinToRgb(2700);
  assert.ok(warm[0] === 255 && warm[2] < warm[1], 'Warmweiß ist rötlich');
});

test('Änderungen zusammenfassen', () => {
  assert.deepStrictEqual(D.normChange({ bri: 140 }), { bri: 100, on: true });
  assert.deepStrictEqual(D.normChange({ on: false, bri: 20 }), { on: false });
  assert.deepStrictEqual(D.mergeChange({ on: true, bri: 30 }, { bri: 40 }), { on: true, bri: 40 });
  assert.deepStrictEqual(D.mergeChange({ on: true, bri: 30 }, { on: false }), { on: false });
  assert.deepStrictEqual(D.mergeChange({ on: false }, { bri: 50 }), { on: true, bri: 50 });
  assert.deepStrictEqual(D.mergeChange({ on: true, ct: 2700 }, { color: '#00ff00' }), { on: true, color: '#00ff00' });
  const st = D.applyChange({ on: false, bri: 10, color: '#ff0000', ct: null }, { on: true, ct: 3000 });
  assert.deepStrictEqual(st, { on: true, bri: 10, color: null, ct: 3000 });
});

// ---------------- Home Assistant ----------------
test('Home Assistant: erkennen, Geräte, Räume', async (m) => {
  const host = '127.0.0.1:' + m.port.ha;
  const det = await D.DRIVERS.ha.detect(http, host);
  assert.strictEqual(det.type, 'ha');
  const conn = { type: 'ha', url: 'http://' + host, token: mock.HA_TOKEN };
  await D.DRIVERS.ha.check(http, conn);
  await assert.rejects(D.DRIVERS.ha.check(http, { url: conn.url, token: 'falsch' }), /Zugriff verweigert/);
  const list = await D.DRIVERS.ha.discover(http, conn);
  assert.strictEqual(list.length, 8, 'Sensoren werden nicht übernommen');
  const decke = byRef(list, 'light.wohnzimmer_decke');
  assert.strictEqual(decke.room, 'Wohnzimmer');
  assert.deepStrictEqual([decke.caps.dim, decke.caps.color, decke.caps.ct], [true, true, true]);
  assert.strictEqual(decke.st.bri, 50);
  assert.strictEqual(decke.st.color, '#ff7700');
  assert.strictEqual(byRef(list, 'light.flur').caps.dim, false);
  assert.strictEqual(byRef(list, 'switch.kaffeemaschine').kind, 'plug');
  assert.strictEqual(byRef(list, 'media_player.fernseher').kind, 'tv');
  assert.strictEqual(byRef(list, 'media_player.fernseher').st.on, false);
  assert.strictEqual(byRef(list, 'fan.schlafzimmer').caps.dim, true);
  assert.strictEqual(byRef(list, 'input_boolean.urlaub').pick, false);
  assert.strictEqual(byRef(list, 'light.garten').st.ok, false);
});

test('Home Assistant: schalten und dimmen', async (m) => {
  const conn = { type: 'ha', url: '127.0.0.1:' + m.port.ha, token: mock.HA_TOKEN };
  const H = D.DRIVERS.ha;
  const list = await H.discover(http, conn);
  const kueche = dev(byRef(list, 'light.kuche'));
  let st = await H.set(http, conn, kueche, D.normChange({ bri: 30 }));
  assert.deepStrictEqual([st.on, st.bri], [true, 30]);
  assert.deepStrictEqual(m.dev.ha.calls.pop(), { domain: 'light', service: 'turn_on', data: { entity_id: 'light.kuche', brightness_pct: 30 } });
  st = await H.set(http, conn, kueche, { on: false });
  assert.strictEqual(st.on, false);
  const decke = dev(byRef(list, 'light.wohnzimmer_decke'));
  st = await H.set(http, conn, decke, D.normChange({ ct: 2700 }));
  assert.strictEqual(st.ct, 2700);
  assert.strictEqual(st.color, null);
  st = await H.set(http, conn, decke, D.normChange({ color: '#00ff00', bri: 80 }));
  assert.deepStrictEqual(m.dev.ha.calls.pop().data, { entity_id: 'light.wohnzimmer_decke', brightness_pct: 80, rgb_color: [0, 255, 0] });
  assert.strictEqual(st.color, '#00ff00');
  const fan = dev(byRef(list, 'fan.schlafzimmer'));
  await H.set(http, conn, fan, D.normChange({ bri: 66 }));
  assert.deepStrictEqual(m.dev.ha.calls.pop(), { domain: 'fan', service: 'set_percentage', data: { entity_id: 'fan.schlafzimmer', percentage: 66 } });
  const tv = dev(byRef(list, 'media_player.fernseher'));
  st = await H.set(http, conn, tv, { on: true });
  assert.strictEqual(st.on, true);
  const polled = await H.poll(http, conn);
  assert.strictEqual(polled['light.wohnzimmer_decke'].bri, 80);
  assert.strictEqual(polled['media_player.fernseher'].on, true);
});

// ---------------- Philips Hue ----------------
test('Hue: koppeln, Geräte, Räume, schalten', async (m) => {
  const host = '127.0.0.1:' + m.port.hue;
  assert.strictEqual((await D.DRIVERS.hue.detect(http, host)).type, 'hue');
  // Erster Versuch: Knopf nicht gedrückt
  await assert.rejects(D.DRIVERS.hue.pair(http, host), /Knopf/);
  const p = await D.DRIVERS.hue.pair(http, host);
  assert.deepStrictEqual(p, { scheme: 'http', user: mock.HUE_USER }, 'https geht nicht, also http');
  const conn = Object.assign({ type: 'hue', host }, p);
  const list = await D.DRIVERS.hue.discover(http, conn);
  assert.strictEqual(list.length, 4);
  const sofa = byRef(list, '1');
  assert.strictEqual(sofa.room, 'Wohnzimmer', 'Räume kommen aus den Hue-Räumen, nicht aus Zonen');
  assert.deepStrictEqual([sofa.caps.dim, sofa.caps.color, sofa.caps.ct, sofa.caps.ctMin, sofa.caps.ctMax], [true, true, true, 2000, 6550]);
  assert.strictEqual(sofa.st.ct, 2750);
  assert.strictEqual(sofa.st.bri, 100);
  assert.strictEqual(byRef(list, '2').kind, 'strip');
  assert.strictEqual(byRef(list, '3').st.ok, false);
  assert.strictEqual(byRef(list, '4').kind, 'plug');
  assert.strictEqual(byRef(list, '4').caps.dim, false);
  await D.DRIVERS.hue.set(http, conn, dev(sofa), D.normChange({ bri: 50, color: '#ff0000' }));
  const put = m.dev.hue.puts.pop();
  assert.strictEqual(put.data.on, true);
  assert.strictEqual(put.data.bri, 127);
  assert.ok(put.data.xy[0] > 0.6, 'Rot hat großes x');
  const polled = await D.DRIVERS.hue.poll(http, conn);
  assert.strictEqual(polled['1'].bri, 50);
  assert.ok(polled['1'].color, 'jetzt im Farbmodus');
  await assert.rejects(D.DRIVERS.hue.set(http, conn, dev(byRef(list, '3')), D.normChange({ bri: 20 })), /nicht erreichbar/);
  await assert.rejects(D.DRIVERS.hue.poll(http, Object.assign({}, conn, { user: 'alt' })), /neu koppeln/);
});

// ---------------- Shelly ----------------
test('Shelly Gen 1 mit zwei Relais', async (m) => {
  const host = m.host.shelly1;
  const det = await D.DRIVERS.shelly.detect(http, host);
  assert.deepStrictEqual([det.type, det.gen], ['shelly', 1]);
  const conn = { type: 'shelly', host };
  const list = await D.DRIVERS.shelly.discover(http, conn);
  assert.deepStrictEqual(list.map(d => d.name), ['Deckenlicht Flur', 'Shelly Flur 2']);
  assert.strictEqual(list[0].st.on, true);
  let st = await D.DRIVERS.shelly.set(http, conn, dev(list[1]), { on: true });
  assert.strictEqual(st.on, true);
  assert.strictEqual(m.dev.shelly1.st.relays[1].ison, true);
  const polled = await D.DRIVERS.shelly.poll(http, conn, list);
  assert.strictEqual(polled['relay:1'].on, true);
});

test('Shelly Dimmer mit Passwort', async (m) => {
  const conn = { type: 'shelly', host: m.host.shellyDimmer };
  await assert.rejects(D.DRIVERS.shelly.discover(http, conn), /Passwort/);
  conn.password = 'geheim';
  const list = await D.DRIVERS.shelly.discover(http, conn);
  assert.strictEqual(list.length, 1);
  assert.deepStrictEqual([list[0].name, list[0].caps.dim, list[0].st.bri], ['Esstisch', true, 60]);
  const st = await D.DRIVERS.shelly.set(http, conn, dev(list[0]), D.normChange({ bri: 25 }));
  assert.deepStrictEqual([st.on, st.bri], [true, 25]);
});

test('Shelly Gen 2 Steckdose und RGB', async (m) => {
  const plug = { type: 'shelly', host: m.host.shellyPlug };
  assert.strictEqual((await D.DRIVERS.shelly.detect(http, plug.host)).gen, 2);
  const list = await D.DRIVERS.shelly.discover(http, plug);
  assert.strictEqual(plug.gen, 2);
  assert.deepStrictEqual([list[0].ref, list[0].name, list[0].kind], ['switch:0', 'Waschmaschine', 'plug']);
  await D.DRIVERS.shelly.set(http, plug, dev(list[0]), { on: true });
  assert.strictEqual(m.dev.shellyPlug.st['switch:0'].output, true);
  assert.strictEqual((await D.DRIVERS.shelly.poll(http, plug, list))['switch:0'].on, true);

  const rgb = { type: 'shelly', host: m.host.shellyRgb };
  const l2 = await D.DRIVERS.shelly.discover(http, rgb);
  assert.deepStrictEqual([l2[0].kind, l2[0].caps.color, l2[0].st.color, l2[0].st.bri], ['strip', true, '#0000ff', 50]);
  await D.DRIVERS.shelly.set(http, rgb, dev(l2[0]), D.normChange({ color: '#ff8800', bri: 90 }));
  assert.deepStrictEqual(m.dev.shellyRgb.st['rgb:0'].rgb, [255, 136, 0]);
  assert.strictEqual(m.dev.shellyRgb.st['rgb:0'].brightness, 90);
});

// ---------------- Tasmota ----------------
test('Tasmota RGBCCT-Lampe', async (m) => {
  const host = m.host.tasmotaBulb;
  assert.strictEqual((await D.DRIVERS.tasmota.detect(http, host)).name, 'Tasmota Birne');
  const conn = { type: 'tasmota', host };
  const T = D.DRIVERS.tasmota;
  const list = await T.discover(http, conn);
  assert.strictEqual(list.length, 1);
  const b = dev(list[0]);
  assert.deepStrictEqual([b.ref, b.name, b.caps.dim, b.caps.color, b.caps.ct, b.st.on, b.st.bri], ['POWER1', 'Tasmota Birne', true, true, true, false, 40]);
  assert.strictEqual(b.st.color, '#ff8000');
  let st = await T.set(http, conn, b, D.normChange({ bri: 75 }));
  assert.deepStrictEqual([st.on, st.bri], [true, 75]);
  b.st = st;
  st = await T.set(http, conn, b, D.normChange({ color: '#00ff00' }));
  assert.strictEqual(m.dev.tasmotaBulb.cmds.pop(), 'HSBColor 120,100,75');
  assert.strictEqual(st.color, '#00ff00');
  st = await T.set(http, conn, b, D.normChange({ ct: 2700 }));
  assert.strictEqual(st.ct, 2700);
  st = await T.set(http, conn, b, { on: false });
  assert.strictEqual(st.on, false);
  assert.strictEqual(st.bri, 75, 'Helligkeit bleibt beim Ausschalten');
  const polled = await T.poll(http, conn, [b]);
  assert.strictEqual(polled.POWER1.on, false);
});

test('Tasmota mit zwei Relais und Passwort', async (m) => {
  const conn = { type: 'tasmota', host: m.host.tasmotaDual };
  await assert.rejects(D.DRIVERS.tasmota.discover(http, conn), /Passwort/);
  conn.password = 'pw';
  const list = await D.DRIVERS.tasmota.discover(http, conn);
  assert.deepStrictEqual(list.map(d => [d.ref, d.name, d.st.on, d.kind]), [['POWER1', 'Pumpe', true, 'plug'], ['POWER2', 'Sonoff Dual 2', false, 'plug']]);
  const st = await D.DRIVERS.tasmota.set(http, conn, dev(list[1]), { on: true });
  assert.strictEqual(st.on, true);
  assert.strictEqual(m.dev.tasmotaDual.st.POWER2, 'ON');
});

// ---------------- WLED ----------------
test('WLED', async (m) => {
  const host = m.host.wled;
  assert.strictEqual((await D.DRIVERS.wled.detect(http, host)).name, 'WLED Bett');
  const conn = { type: 'wled', host };
  const list = await D.DRIVERS.wled.discover(http, conn);
  assert.deepStrictEqual([list[0].name, list[0].st.bri, list[0].st.color], ['WLED Bett', 50, '#ff0080']);
  const st = await D.DRIVERS.wled.set(http, conn, dev(list[0]), D.normChange({ bri: 100, color: '#0000ff' }));
  assert.deepStrictEqual([st.on, st.bri, st.color], [true, 100, '#0000ff']);
  assert.strictEqual(m.dev.wled.st.bri, 255);
  const off = await D.DRIVERS.wled.set(http, conn, dev(list[0]), { on: false });
  assert.strictEqual(off.on, false);
});

// ---------------- Eigenes Gerät ----------------
test('Eigenes Gerät per URL', async (m) => {
  const b = 'http://' + m.host.web;
  const conn = { type: 'url', name: 'Pool-Pumpe', onUrl: b + '/an', offUrl: b + '/aus', dimUrl: b + '/dim?v={wert}&raw={wert255}' };
  const list = await D.DRIVERS.url.discover(http, conn);
  assert.strictEqual(list[0].caps.dim, true);
  await D.DRIVERS.url.set(http, conn, dev(list[0]), { on: true });
  await D.DRIVERS.url.set(http, conn, dev(list[0]), D.normChange({ bri: 50 }));
  await D.DRIVERS.url.set(http, conn, dev(list[0]), { on: false });
  assert.deepStrictEqual(m.dev.web.hits, ['GET /an', 'GET /dim?v=50&raw=128', 'GET /aus']);
});

// ---------------- Netzwerksuche ----------------
test('Netzwerksuche erkennt jedes Gerät', async (m) => {
  const want = { shelly1: 'shelly', shellyDimmer: 'shelly', shellyPlug: 'shelly', tasmotaBulb: 'tasmota', tasmotaDual: 'tasmota', wled: 'wled', hue: 'hue' };
  for (const [k, type] of Object.entries(want)) {
    const r = await D.detectHost(http, m.host[k], 'web');
    assert.strictEqual(r && r.type, type, k);
  }
  assert.strictEqual((await D.detectHost(http, m.host.ha, 'ha')).type, 'ha');
  assert.strictEqual(await D.detectHost(http, m.host.web, 'web'), null);
  assert.strictEqual(await D.detectHost(http, '127.0.0.1:1', 'web'), null);
});

test('Nicht erreichbar gibt verständliche Meldung', async () => {
  await assert.rejects(D.DRIVERS.wled.poll(http, { host: '127.0.0.1:1' }), /Verbindung abgelehnt/);
});

(async () => {
  const m = await mock.start();
  try {
    for (const [name, fn] of tests) {
      try {
        await fn(m);
        passed++;
      } catch (e) {
        console.error('✗ ' + name + '\n  ' + (e.stack || e));
        process.exitCode = 1;
      }
    }
  } finally {
    await m.close();
  }
  console.log(passed + '/' + tests.length + ' Tests bestanden');
})();
