/*
 * Nachgebaute Smart-Home-Geräte zum Testen ohne echte Hardware.
 * Jedes Gerät bekommt einen eigenen Port auf 127.0.0.1 und antwortet wie das Original
 * (soweit die App es nutzt). Alle Antworten erlauben CORS, damit auch die Browser-Vorschau sie erreicht.
 *
 *   node zuhause/tools/mock-devices.js        → startet alle Geräte und zeigt die Adressen
 *   require('./mock-devices').start()         → für die Tests
 */
'use strict';
const http = require('http');

const HA_TOKEN = 'test-token';
const HUE_USER = 'hueuser123';

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS'
  });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise(r => {
    let b = '';
    req.on('data', c => { b += c; });
    req.on('end', () => r(b));
  });
}

// ---------------- Home Assistant ----------------
function homeAssistant() {
  const S = {
    'light.wohnzimmer_decke': { state: 'on', attributes: { friendly_name: 'Wohnzimmer Decke', supported_color_modes: ['color_temp', 'xy'], color_mode: 'xy', brightness: 128, rgb_color: [255, 120, 0], min_color_temp_kelvin: 2202, max_color_temp_kelvin: 6535 } },
    'light.kuche': { state: 'off', attributes: { friendly_name: 'Küche', supported_color_modes: ['brightness'], color_mode: null, brightness: null } },
    'light.flur': { state: 'on', attributes: { friendly_name: 'Flur', supported_color_modes: ['onoff'], color_mode: 'onoff' } },
    'switch.kaffeemaschine': { state: 'off', attributes: { friendly_name: 'Kaffeemaschine', device_class: 'outlet' } },
    'fan.schlafzimmer': { state: 'on', attributes: { friendly_name: 'Ventilator', supported_features: 1, percentage: 33 } },
    'media_player.fernseher': { state: 'standby', attributes: { friendly_name: 'Fernseher', device_class: 'tv' } },
    'input_boolean.urlaub': { state: 'off', attributes: { friendly_name: 'Urlaubsmodus' } },
    'sensor.temperatur': { state: '21.5', attributes: { friendly_name: 'Temperatur' } },
    'light.garten': { state: 'unavailable', attributes: { friendly_name: 'Garten', supported_color_modes: ['brightness'] } }
  };
  const AREAS = { 'light.wohnzimmer_decke': 'Wohnzimmer', 'light.kuche': 'Küche', 'switch.kaffeemaschine': 'Küche', 'fan.schlafzimmer': 'Schlafzimmer', 'media_player.fernseher': 'Wohnzimmer' };
  const calls = [];
  const out = id => Object.assign({ entity_id: id, last_changed: new Date().toISOString() }, S[id]);
  const handler = async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    const body = await readBody(req);
    if (req.url === '/manifest.json') return send(res, 200, { name: 'Home Assistant', short_name: 'Home Assistant' });
    if (req.headers.authorization !== 'Bearer ' + HA_TOKEN) return send(res, 401, '401: Unauthorized', 'text/plain');
    if (req.url === '/api/') return send(res, 200, { message: 'API running.' });
    if (req.url === '/api/states') return send(res, 200, Object.keys(S).map(out));
    if (req.url === '/api/template') {
      const tpl = JSON.parse(body).template;
      if (!/area_name/.test(tpl)) return send(res, 400, 'bad');
      const pairs = Object.keys(S).filter(id => /^(light|switch|fan|input_boolean|media_player|climate|humidifier)\./.test(id)).map(id => [id, AREAS[id] || '']);
      return send(res, 200, JSON.stringify(pairs), 'text/plain');
    }
    const m = /^\/api\/services\/(\w+)\/(\w+)$/.exec(req.url);
    if (m && req.method === 'POST') {
      const data = JSON.parse(body);
      calls.push({ domain: m[1], service: m[2], data });
      const e = S[data.entity_id];
      if (!e) return send(res, 200, []);
      const a = e.attributes;
      if (m[2] === 'turn_off') { e.state = m[1] === 'media_player' ? 'off' : 'off'; if (m[1] === 'light') a.brightness = null; }
      if (m[2] === 'turn_on') {
        e.state = m[1] === 'media_player' ? 'on' : 'on';
        if (m[1] === 'light') {
          if (data.brightness_pct !== undefined) a.brightness = Math.round(data.brightness_pct * 2.55);
          else if (a.brightness == null && a.supported_color_modes[0] !== 'onoff') a.brightness = 255;
          if (data.rgb_color) { a.color_mode = 'xy'; a.rgb_color = data.rgb_color; delete a.color_temp_kelvin; }
          if (data.color_temp_kelvin) { a.color_mode = 'color_temp'; a.color_temp_kelvin = data.color_temp_kelvin; a.rgb_color = [255, 180, 107]; }
        }
      }
      if (m[2] === 'set_percentage') { e.state = data.percentage > 0 ? 'on' : 'off'; a.percentage = data.percentage; }
      return send(res, 200, [out(data.entity_id)]);
    }
    return send(res, 404, { message: 'not found' });
  };
  return { handler, S, calls };
}

// ---------------- Philips Hue Bridge ----------------
function hueBridge() {
  let pairTries = 0;
  const L = {
    1: { name: 'Sofa', type: 'Extended color light', config: { archetype: 'sultanbulb' }, capabilities: { control: { ct: { min: 153, max: 500 } } }, state: { on: true, bri: 254, xy: [0.4573, 0.41], ct: 366, colormode: 'ct', reachable: true } },
    2: { name: 'Lightstrip', type: 'Extended color light', config: { archetype: 'huelightstrip' }, state: { on: false, bri: 100, xy: [0.17, 0.7], ct: 153, colormode: 'xy', reachable: true } },
    3: { name: 'Flurlampe', type: 'Dimmable light', config: { archetype: 'classicbulb' }, state: { on: false, bri: 1, reachable: false } },
    4: { name: 'Smart Plug', type: 'On/Off plug-in unit', config: { archetype: 'plug' }, state: { on: true, reachable: true } }
  };
  const G = { 1: { name: 'Wohnzimmer', type: 'Room', lights: ['1', '2'] }, 2: { name: 'Alles', type: 'Zone', lights: ['1', '2', '3', '4'] }, 3: { name: 'Flur', type: 'Room', lights: ['3', '4'] } };
  const puts = [];
  const handler = async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    const body = await readBody(req);
    if (req.url === '/api/config') return send(res, 200, { name: 'Philips hue', bridgeid: '001788FFFE123456', modelid: 'BSB002', apiversion: '1.65.0' });
    if (req.url === '/api' && req.method === 'POST') {
      pairTries++;
      if (pairTries === 1) return send(res, 200, [{ error: { type: 101, address: '', description: 'link button not pressed' } }]);
      return send(res, 200, [{ success: { username: HUE_USER } }]);
    }
    const m = /^\/api\/([^/]+)\/(lights|groups)(?:\/(\d+)\/state)?$/.exec(req.url);
    if (!m) return send(res, 404, 'nope', 'text/plain');
    if (m[1] !== HUE_USER) return send(res, 200, [{ error: { type: 1, address: '/', description: 'unauthorized user' } }]);
    if (m[2] === 'groups') return send(res, 200, G);
    if (!m[3]) return send(res, 200, L);
    const l = L[m[3]], data = JSON.parse(body);
    puts.push({ id: m[3], data });
    if (!l.state.reachable) return send(res, 200, [{ error: { type: 201, description: 'parameter, bri, is not modifiable. Device is set to off.' } }]);
    Object.assign(l.state, data);
    if (data.xy) l.state.colormode = 'xy';
    if (data.ct) l.state.colormode = 'ct';
    return send(res, 200, Object.keys(data).map(k => ({ success: { ['/lights/' + m[3] + '/state/' + k]: data[k] } })));
  };
  return { handler, L, puts };
}

// ---------------- Shelly Gen 1 (2 Relais) ----------------
function shelly1() {
  const st = { relays: [{ ison: true }, { ison: false }] };
  const handler = (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/shelly') return send(res, 200, { type: 'SHSW-25', mac: 'AABBCCDDEEFF', auth: false, fw: '20230913-112003/v1.14.0' });
    if (u.pathname === '/settings') return send(res, 200, { device: { type: 'SHSW-25' }, name: 'Shelly Flur', mode: 'relay', relays: [{ name: 'Deckenlicht Flur' }, { name: null }] });
    if (u.pathname === '/status') return send(res, 200, st);
    const m = /^\/relay\/(\d)$/.exec(u.pathname);
    if (m) {
      const r = st.relays[+m[1]];
      if (u.searchParams.get('turn')) r.ison = u.searchParams.get('turn') === 'on';
      return send(res, 200, Object.assign({ has_timer: false }, r));
    }
    send(res, 404, 'Not Found', 'text/plain');
  };
  return { handler, st };
}

// ---------------- Shelly Gen 1 Dimmer mit Passwort ----------------
function shellyDimmer() {
  const st = { lights: [{ ison: false, brightness: 60, mode: 'white' }] };
  const handler = (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/shelly') return send(res, 200, { type: 'SHDM-2', mac: '112233445566', auth: true });
    if (req.headers.authorization !== 'Basic ' + Buffer.from('admin:geheim').toString('base64')) return send(res, 401, '401 Unauthorized', 'text/plain');
    if (u.pathname === '/settings') return send(res, 200, { device: { type: 'SHDM-2' }, name: null, mode: 'white', lights: [{ name: 'Esstisch' }] });
    if (u.pathname === '/status') return send(res, 200, st);
    if (u.pathname === '/light/0') {
      const l = st.lights[0], p = u.searchParams;
      if (p.get('turn')) l.ison = p.get('turn') === 'on';
      if (p.get('brightness')) l.brightness = +p.get('brightness');
      return send(res, 200, l);
    }
    send(res, 404, 'Not Found', 'text/plain');
  };
  return { handler, st };
}

// ---------------- Shelly Gen 2 (Plus Plug S) ----------------
function shellyPlug() {
  const st = { 'switch:0': { id: 0, source: 'init', output: false, apower: 0 }, sys: { uptime: 100 }, wifi: { sta_ip: '127.0.0.1' } };
  const handler = async (req, res) => {
    const body = await readBody(req);
    if (req.url === '/shelly') return send(res, 200, { name: null, id: 'shellyplusplugs-aabb', mac: 'AABB', model: 'SNPL-00112EU', gen: 2, app: 'PlusPlugS', auth_en: false });
    if (req.url === '/rpc' && req.method === 'POST') {
      const j = JSON.parse(body);
      if (j.method === 'Shelly.GetConfig') return send(res, 200, { id: j.id, result: { sys: { device: { name: 'Waschmaschine' } }, 'switch:0': { id: 0, name: null } } });
      if (j.method === 'Shelly.GetStatus') return send(res, 200, { id: j.id, result: st });
      if (j.method === 'Switch.Set') {
        const was = st['switch:0'].output;
        st['switch:0'].output = !!j.params.on;
        return send(res, 200, { id: j.id, result: { was_on: was } });
      }
      return send(res, 200, { id: j.id, error: { code: 404, message: 'No handler for ' + j.method } });
    }
    send(res, 404, 'Not Found', 'text/plain');
  };
  return { handler, st };
}

// ---------------- Shelly Gen 2 RGBW ----------------
function shellyRgb() {
  const st = { 'rgb:0': { id: 0, output: true, brightness: 50, rgb: [0, 0, 255] } };
  const handler = async (req, res) => {
    const body = await readBody(req);
    if (req.url === '/shelly') return send(res, 200, { name: 'Regal LED', id: 'shellyrgbwpm-1', model: 'SNDC-0D4P10WW', gen: 2, app: 'PlusRGBWPM', auth_en: false });
    if (req.url === '/rpc' && req.method === 'POST') {
      const j = JSON.parse(body);
      if (j.method === 'Shelly.GetConfig') return send(res, 200, { id: j.id, result: { sys: { device: { name: 'Regal LED' } }, 'rgb:0': { id: 0, name: null } } });
      if (j.method === 'Shelly.GetStatus') return send(res, 200, { id: j.id, result: st });
      if (j.method === 'RGB.Set') {
        const c = st['rgb:0'];
        c.output = !!j.params.on;
        if (j.params.brightness !== undefined) c.brightness = j.params.brightness;
        if (j.params.rgb) c.rgb = j.params.rgb;
        return send(res, 200, { id: j.id, result: { was_on: true } });
      }
    }
    send(res, 404, 'Not Found', 'text/plain');
  };
  return { handler, st };
}

// ---------------- Tasmota RGBCCT-Lampe ----------------
function tasmotaBulb() {
  const st = { POWER: 'OFF', Dimmer: 40, Color: '6633000000', HSBColor: '30,100,40', White: 0, CT: 250, Channel: [40, 20, 0, 0, 0] };
  const cmds = [];
  const handler = (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname !== '/cm') return send(res, 404, 'nope', 'text/plain');
    const c = (u.searchParams.get('cmnd') || '').trim();
    cmds.push(c);
    const [cmd, arg] = c.split(/\s+/);
    const C = cmd.toUpperCase();
    if (C === 'STATUS' && arg === '0') return send(res, 200, { Status: { Module: 0, DeviceName: 'Tasmota Birne', FriendlyName: ['Tasmota'], Topic: 'birne', Power: st.POWER === 'ON' ? 1 : 0 }, StatusSTS: Object.assign({ Time: '2026-12-07T19:00:00' }, st) });
    if (C === 'STATUS') return send(res, 200, { Status: { Module: 0, DeviceName: 'Tasmota Birne', FriendlyName: ['Tasmota'] } });
    if (C === 'STATE') return send(res, 200, Object.assign({ Time: '2026-12-07T19:00:00' }, st));
    if (C === 'POWER1' || C === 'POWER') { st.POWER = arg.toUpperCase() === 'ON' ? 'ON' : 'OFF'; return send(res, 200, { POWER: st.POWER }); }
    if (C === 'DIMMER') { st.Dimmer = +arg; st.POWER = 'ON'; return send(res, 200, st); }
    if (C === 'HSBCOLOR') { const p = arg.split(',').map(Number); st.HSBColor = p.join(','); st.Dimmer = p[2]; st.White = 0; st.POWER = 'ON'; return send(res, 200, st); }
    if (C === 'CT') { st.CT = +arg; st.White = st.Dimmer; st.POWER = 'ON'; return send(res, 200, st); }
    send(res, 200, { Command: 'Unknown' });
  };
  return { handler, st, cmds };
}

// ---------------- Tasmota mit 2 Relais und Passwort ----------------
function tasmotaDual() {
  const st = { POWER1: 'ON', POWER2: 'OFF' };
  const handler = (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname !== '/cm') return send(res, 404, 'nope', 'text/plain');
    if (u.searchParams.get('password') !== 'pw') return send(res, 200, { WARNING: 'Need user=<username>&password=<password>' });
    const [cmd, arg] = (u.searchParams.get('cmnd') || '').split(/\s+/);
    const C = cmd.toUpperCase();
    if (C === 'STATUS') return send(res, 200, { Status: { DeviceName: 'Sonoff Dual', FriendlyName: ['Pumpe', 'Tasmota2'] }, StatusSTS: Object.assign({}, st) });
    if (C === 'STATE') return send(res, 200, st);
    if (/^POWER[12]$/.test(C)) { st[C] = arg.toUpperCase() === 'ON' ? 'ON' : 'OFF'; return send(res, 200, { [C]: st[C] }); }
    send(res, 200, { Command: 'Unknown' });
  };
  return { handler, st };
}

// ---------------- WLED ----------------
function wledStrip() {
  const st = { on: true, bri: 128, transition: 7, seg: [{ id: 0, col: [[255, 0, 128], [0, 0, 0], [0, 0, 0]] }] };
  const handler = async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    const body = await readBody(req);
    const info = { ver: '0.15.0', name: 'WLED Bett', leds: { count: 60, rgbw: false }, brand: 'WLED' };
    if (req.url === '/json/info') return send(res, 200, info);
    if (req.url === '/json') return send(res, 200, { state: st, info });
    if (req.url === '/json/state' && req.method === 'GET') return send(res, 200, st);
    if (req.url === '/json/state' && req.method === 'POST') {
      const j = JSON.parse(body);
      if ('on' in j) st.on = j.on;
      if ('bri' in j) st.bri = j.bri;
      if (j.seg) st.seg[0].col[0] = j.seg[0].col[0];
      return send(res, 200, j.v ? st : { success: true });
    }
    send(res, 404, 'nope', 'text/plain');
  };
  return { handler, st };
}

// ---------------- Eigenes Gerät (Web-Befehle) ----------------
function webhookDevice() {
  const hits = [];
  const handler = (req, res) => {
    hits.push(req.method + ' ' + req.url);
    send(res, 200, 'OK', 'text/plain');
  };
  return { handler, hits };
}

const FACTORIES = { ha: homeAssistant, hue: hueBridge, shelly1, shellyDimmer, shellyPlug, shellyRgb, tasmotaBulb, tasmotaDual, wled: wledStrip, web: webhookDevice };

async function start(basePort) {
  const out = { servers: [], dev: {}, port: {}, host: {} };
  let p = basePort || 0;
  for (const [name, f] of Object.entries(FACTORIES)) {
    const d = f();
    const srv = http.createServer((req, res) => Promise.resolve(d.handler(req, res)).catch(e => send(res, 500, String(e), 'text/plain')));
    await new Promise(r => srv.listen(p ? p++ : 0, '127.0.0.1', r));
    out.servers.push(srv);
    out.dev[name] = d;
    out.port[name] = srv.address().port;
    out.host[name] = '127.0.0.1:' + srv.address().port;
  }
  out.close = () => Promise.all(out.servers.map(s => new Promise(r => s.close(r))));
  return out;
}

module.exports = { start, HA_TOKEN, HUE_USER };

if (require.main === module) {
  start(+process.argv[2] || 9100).then(m => {
    console.log('Testgeräte laufen:');
    Object.entries(m.host).forEach(([k, v]) => console.log('  ' + k.padEnd(14) + v));
    console.log('Home-Assistant-Token: ' + HA_TOKEN + ' · Shelly-Dimmer-Passwort: geheim · Tasmota-Dual-Passwort: pw');
  });
}
