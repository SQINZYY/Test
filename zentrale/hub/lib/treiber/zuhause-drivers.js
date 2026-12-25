/*
 * Zuhause – Anbindung der Geräte.
 *
 * Jede Verbindung (Home Assistant, Hue Bridge, Shelly, Tasmota, WLED, eigene URL, Demo) hat einen Treiber mit
 *   detect(http, host)            → Verbindungsdaten oder null (für die Netzwerksuche)
 *   discover(http, conn)          → Liste von Geräten {ref, name, room, kind, caps, st}
 *   poll(http, conn, devs)        → {ref: st} aktueller Zustand
 *   set(http, conn, dev, change)  → neuer Zustand st (oder null, wenn unbekannt)
 *
 * http(o) ist eine Funktion {method, url, headers, body, timeout} → Promise<{status, body} | {error}>.
 * Im Handy läuft sie über Java (keine CORS-Probleme, selbst signierte Zertifikate im Heimnetz),
 * im Browser und in den Tests über fetch.
 *
 * Zustand st: {on: bool, bri: 1–100, color: '#rrggbb'|null, ct: Kelvin|null, ok: erreichbar}
 * Änderung change: {on: false} oder {on: true, bri?, color?, ct?}
 */
(function (root) {
  'use strict';

  // ---------- Hilfen ----------
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const toPct = (v, max) => clamp(Math.round(v / max * 100), 1, 100);
  const fromPct = (p, max) => clamp(Math.round(p / 100 * max), 1, max);

  class DevError extends Error {
    constructor(msg, code) { super(msg); this.code = code || 'error'; }
  }

  const NET_MSG = {
    timeout: 'Keine Antwort – ist das Gerät an und im selben WLAN?',
    refused: 'Verbindung abgelehnt – stimmt die Adresse?',
    unreachable: 'Gerät nicht erreichbar',
    'unknown-host': 'Adresse nicht gefunden',
    ssl: 'Sichere Verbindung fehlgeschlagen',
    'bad-url': 'Ungültige Adresse'
  };

  async function request(http, o) {
    const r = await http(Object.assign({ method: 'GET', timeout: 5000 }, o));
    if (r.error) throw new DevError(NET_MSG[r.error] || 'Gerät nicht erreichbar', 'net');
    if (r.status === 401 || r.status === 403) throw new DevError('Zugriff verweigert – Passwort bzw. Token prüfen', 'auth');
    if (r.status === 404) throw new DevError('Nicht gefunden (404) – falscher Gerätetyp?', 'http');
    if (r.status >= 400) throw new DevError('Gerät meldet Fehler ' + r.status, 'http');
    return r;
  }

  async function getJson(http, o) {
    const r = await request(http, o);
    try { return JSON.parse(r.body); } catch (e) { throw new DevError('Unerwartete Antwort vom Gerät', 'parse'); }
  }

  function jsonBody(method, url, data, headers) {
    return {
      method, url, body: JSON.stringify(data),
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {})
    };
  }

  function b64(s) {
    if (typeof btoa === 'function') return btoa(unescape(encodeURIComponent(s)));
    return Buffer.from(s, 'utf8').toString('base64');
  }

  function cleanHost(h) {
    return String(h || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  }

  // ---------- Farben ----------
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [n >> 16 & 255, n >> 8 & 255, n & 255];
  }
  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [Math.round(h), Math.round(max ? d / max * 100 : 0), Math.round(max * 100)];
  }
  function hsvToRgb(h, s, v) {
    s /= 100; v /= 100;
    const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5) * 255, f(3) * 255, f(1) * 255].map(Math.round);
  }
  /** Farbe als volle Helligkeit (für Anzeige und Geräte, die Helligkeit getrennt führen) */
  function normHex(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    const [h, s] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
    return rgbToHex.apply(null, hsvToRgb(h, s, 100));
  }
  // Hue: Farbraum-Umrechnung (Wide RGB D65), Helligkeit wird getrennt gesetzt
  function rgbToXy(r, g, b) {
    const lin = c => { c /= 255; return c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92; };
    r = lin(r); g = lin(g); b = lin(b);
    const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
    const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
    const Z = r * 0.000088 + g * 0.072310 + b * 0.986039;
    const sum = X + Y + Z;
    if (!sum) return [0.3227, 0.329];
    return [+(X / sum).toFixed(4), +(Y / sum).toFixed(4)];
  }
  function xyToRgb(x, y) {
    if (!y) return [255, 255, 255];
    const Y = 1, X = (Y / y) * x, Z = (Y / y) * (1 - x - y);
    let r = X * 1.656492 - Y * 0.354851 - Z * 0.255038;
    let g = -X * 0.707196 + Y * 1.655397 + Z * 0.036152;
    let b = X * 0.051713 - Y * 0.121364 + Z * 1.011530;
    const gam = c => c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    r = Math.max(0, gam(r)); g = Math.max(0, gam(g)); b = Math.max(0, gam(b));
    const m = Math.max(r, g, b) || 1;
    return [r / m * 255, g / m * 255, b / m * 255].map(Math.round);
  }
  /** Ungefähre Farbe einer Weiß-Temperatur (für Anzeige und RGB-Geräte ohne Weißkanal) */
  function kelvinToRgb(k) {
    const t = clamp(k, 1000, 12000) / 100;
    let r, g, b;
    if (t <= 66) {
      r = 255;
      g = 99.4708025861 * Math.log(t) - 161.1195681661;
      b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
    } else {
      r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
      g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
      b = 255;
    }
    return [r, g, b].map(v => clamp(Math.round(v), 0, 255));
  }
  const kelvinToHex = k => rgbToHex.apply(null, kelvinToRgb(k));
  const miredToKelvin = m => Math.round(1e6 / m / 50) * 50;
  const kelvinToMired = k => Math.round(1e6 / k);

  /** Änderung vereinheitlichen: Helligkeit/Farbe heißt immer auch „an“ */
  function normChange(ch) {
    const c = {};
    if (ch.on === false) return { on: false };
    if (ch.bri !== undefined && ch.bri !== null) c.bri = clamp(Math.round(ch.bri), 1, 100);
    if (ch.color) c.color = normHex(ch.color);
    else if (ch.ct) c.ct = clamp(Math.round(ch.ct), 1500, 9000);
    c.on = true;
    return c;
  }
  /** Zwei Änderungen zusammenfassen (die neuere gewinnt, „aus“ verwirft Helligkeit/Farbe) */
  function mergeChange(a, b) {
    if (!a) return normChange(b);
    b = normChange(b);
    if (!b.on) return b;
    const r = a.on ? Object.assign({}, a) : { on: true };
    if (b.bri !== undefined) r.bri = b.bri;
    if (b.color) { r.color = b.color; delete r.ct; }
    if (b.ct) { r.ct = b.ct; delete r.color; }
    return r;
  }
  /** Zustand nach einer Änderung (für sofortige Anzeige) */
  function applyChange(st, ch) {
    const s = Object.assign({}, st);
    s.on = !!ch.on;
    if (ch.bri !== undefined) s.bri = ch.bri;
    if (ch.color) { s.color = ch.color; s.ct = null; }
    if (ch.ct) { s.ct = ch.ct; s.color = null; }
    return s;
  }

  const KINDS = ['light', 'lamp', 'strip', 'plug', 'switch', 'tv', 'speaker', 'fan', 'heater', 'coffee', 'other'];

  // =====================================================================
  // Home Assistant (REST-API mit langlebigem Zugangstoken)
  // =====================================================================
  const HA_DOMAINS = ['light', 'switch', 'fan', 'input_boolean', 'media_player', 'climate', 'humidifier'];
  const HA_COLOR_MODES = ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'];
  const HA_AREA_TEMPLATE =
    "{% set ns = namespace(o=[]) %}{% for s in states %}{% if s.domain in " + JSON.stringify(HA_DOMAINS).replace(/"/g, "'") +
    " %}{% set ns.o = ns.o + [[s.entity_id, area_name(s.entity_id) or '']] %}{% endif %}{% endfor %}{{ ns.o | tojson }}";

  const ha = {
    label: 'Home Assistant',
    base(conn) {
      let u = String(conn.url || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
      if (!/:\d+$/.test(u.replace(/^https?:\/\//i, '')) && /^http:/i.test(u)) u += ':8123';
      return u;
    },
    headers(conn) { return { Authorization: 'Bearer ' + String(conn.token || '').trim(), 'Content-Type': 'application/json' }; },

    async detect(http, host) {
      try {
        const r = await http({ method: 'GET', url: 'http://' + host + '/manifest.json', timeout: 2500 });
        if (!r.error && r.status === 200 && /Home Assistant/i.test(r.body)) return { type: 'ha', url: 'http://' + host, name: 'Home Assistant' };
      } catch (e) { /* nichts */ }
      return null;
    },

    async check(http, conn) {
      const j = await getJson(http, { url: ha.base(conn) + '/api/', headers: ha.headers(conn), timeout: 8000 });
      if (!j || !j.message) throw new DevError('Das ist keine Home-Assistant-Adresse', 'parse');
      return true;
    },

    kindOf(s) {
      const d = s.entity_id.split('.')[0], dc = (s.attributes || {}).device_class;
      if (d === 'light') return /strip|band|led/i.test(s.attributes.friendly_name || '') ? 'strip' : 'light';
      if (d === 'switch') return dc === 'outlet' ? 'plug' : 'switch';
      if (d === 'fan') return 'fan';
      if (d === 'media_player') return dc === 'speaker' || dc === 'receiver' ? 'speaker' : 'tv';
      if (d === 'climate') return 'heater';
      return 'switch';
    },

    caps(s) {
      const d = s.entity_id.split('.')[0], a = s.attributes || {};
      if (d === 'light') {
        const modes = a.supported_color_modes || [];
        const c = {
          dim: modes.some(m => m !== 'onoff') || (!modes.length && !!((a.supported_features || 0) & 1)),
          color: modes.some(m => HA_COLOR_MODES.includes(m)),
          ct: modes.includes('color_temp')
        };
        if (c.ct) {
          c.ctMin = a.min_color_temp_kelvin || (a.max_mireds ? miredToKelvin(a.max_mireds) : 2000);
          c.ctMax = a.max_color_temp_kelvin || (a.min_mireds ? miredToKelvin(a.min_mireds) : 6500);
        }
        return c;
      }
      if (d === 'fan') return { dim: !!((a.supported_features || 0) & 1) };
      if (d === 'media_player') return { vol: true, mute: true, media: true, url: true };
      return {};
    },

    state(s) {
      const d = s.entity_id.split('.')[0], a = s.attributes || {};
      const st = { ok: s.state !== 'unavailable', on: false, bri: null, color: null, ct: null };
      if (d === 'media_player') st.on = !['off', 'standby', 'unavailable', 'unknown'].includes(s.state);
      else if (d === 'climate') st.on = !['off', 'unavailable', 'unknown'].includes(s.state);
      else st.on = s.state === 'on';
      if (d === 'light') {
        if (typeof a.brightness === 'number') st.bri = toPct(a.brightness, 255);
        if (HA_COLOR_MODES.includes(a.color_mode) && Array.isArray(a.rgb_color)) st.color = normHex(rgbToHex.apply(null, a.rgb_color));
        else if (a.color_mode === 'color_temp') {
          if (a.color_temp_kelvin) st.ct = a.color_temp_kelvin;
          else if (a.color_temp) st.ct = miredToKelvin(a.color_temp);
        }
      }
      if (d === 'media_player') {
        if (typeof a.volume_level === 'number') st.vol = Math.round(a.volume_level * 100);
        st.mute = !!a.is_volume_muted;
        st.playing = s.state === 'playing';
        st.title = a.media_title || '';
        st.artist = a.media_artist || '';
      }
      if (d === 'fan' && typeof a.percentage === 'number' && a.percentage > 0) st.bri = clamp(a.percentage, 1, 100);
      return st;
    },

    async discover(http, conn) {
      const base = ha.base(conn), headers = ha.headers(conn);
      const states = await getJson(http, { url: base + '/api/states', headers, timeout: 10000 });
      if (!Array.isArray(states)) throw new DevError('Unerwartete Antwort von Home Assistant', 'parse');
      let areas = {};
      try {
        const r = await request(http, jsonBody('POST', base + '/api/template', { template: HA_AREA_TEMPLATE }, headers));
        JSON.parse(r.body).forEach(p => { if (p[1]) areas[p[0]] = p[1]; });
      } catch (e) { areas = {}; }
      return states
        .filter(s => HA_DOMAINS.includes(s.entity_id.split('.')[0]))
        .map(s => {
          const d = s.entity_id.split('.')[0];
          return {
            ref: s.entity_id,
            name: (s.attributes && s.attributes.friendly_name) || s.entity_id,
            room: areas[s.entity_id] || '',
            kind: ha.kindOf(s),
            caps: ha.caps(s),
            st: ha.state(s),
            // Was man typischerweise schalten will, ist vorausgewählt
            pick: ['light', 'switch', 'fan'].includes(d)
          };
        });
    },

    async poll(http, conn) {
      const states = await getJson(http, { url: ha.base(conn) + '/api/states', headers: ha.headers(conn), timeout: 8000 });
      const out = {};
      if (Array.isArray(states)) states.forEach(s => { out[s.entity_id] = ha.state(s); });
      return out;
    },

    async set(http, conn, dev, ch) {
      const d = dev.ref.split('.')[0];
      const data = { entity_id: dev.ref };
      let service = ch.on ? 'turn_on' : 'turn_off';
      if (ch.on && d === 'light') {
        if (ch.bri !== undefined) data.brightness_pct = ch.bri;
        if (ch.color) data.rgb_color = hexToRgb(ch.color);
        else if (ch.ct) data.color_temp_kelvin = ch.ct;
      } else if (ch.on && d === 'fan' && ch.bri !== undefined) {
        service = 'set_percentage';
        data.percentage = ch.bri;
      }
      const r = await request(http, jsonBody('POST', ha.base(conn) + '/api/services/' + d + '/' + service, data, ha.headers(conn)));
      try {
        const changed = JSON.parse(r.body);
        const mine = Array.isArray(changed) && changed.find(s => s.entity_id === dev.ref);
        if (mine) return ha.state(mine);
      } catch (e) { /* ohne Antwort weiter */ }
      return null;
    }
  };

  // =====================================================================
  // Philips Hue Bridge (lokale API v1)
  // =====================================================================
  const hue = {
    label: 'Philips Hue',
    base(conn) { return (conn.scheme || 'https') + '://' + cleanHost(conn.host) + '/api/' + conn.user; },

    async detect(http, host) {
      try {
        const r = await http({ method: 'GET', url: 'http://' + host + '/api/config', timeout: 2500 });
        if (r.error || r.status !== 200) return null;
        const j = JSON.parse(r.body);
        if (j && j.bridgeid) return { type: 'hue', host, name: j.name || 'Hue Bridge' };
      } catch (e) { /* kein Hue */ }
      return null;
    },

    /** Kopplung: Knopf auf der Bridge muss kurz vorher gedrückt worden sein */
    async pair(http, host) {
      host = cleanHost(host);
      let lastErr = null;
      for (const scheme of ['https', 'http']) {
        const r = await http(jsonBody('POST', scheme + '://' + host + '/api', { devicetype: 'zuhause#handy' }));
        if (r.error) { lastErr = r.error; continue; }
        let j;
        try { j = JSON.parse(r.body); } catch (e) { throw new DevError('Das ist keine Hue Bridge', 'parse'); }
        const first = Array.isArray(j) && j[0];
        if (first && first.success && first.success.username) return { scheme, user: first.success.username };
        if (first && first.error && first.error.type === 101) throw new DevError('Bitte zuerst den runden Knopf auf der Bridge drücken', 'link');
        throw new DevError((first && first.error && first.error.description) || 'Kopplung fehlgeschlagen', 'pair');
      }
      throw new DevError(NET_MSG[lastErr] || 'Bridge nicht erreichbar', 'net');
    },

    hueErr(j) {
      const e = Array.isArray(j) && j.find(x => x && x.error);
      if (!e) return null;
      if (e.error.type === 1) return new DevError('Bridge kennt die App nicht mehr – bitte neu koppeln', 'auth');
      if (e.error.type === 201) return new DevError('Lampe ist aus oder nicht erreichbar', 'http');
      return new DevError(e.error.description || 'Bridge meldet Fehler', 'http');
    },

    kindOf(l) {
      const type = String(l.type || ''), arch = String((l.config && l.config.archetype) || '');
      if (/plug|on\/off/i.test(type) || /plug/i.test(arch)) return 'plug';
      if (/strip|lightbar|gradient/i.test(arch)) return 'strip';
      if (/floor|table|desk|lamp|go|iris|shade|bollard|lantern/i.test(arch) && !/bulb/i.test(arch)) return 'lamp';
      return 'light';
    },

    state(l) {
      const s = l.state || {};
      const st = { ok: s.reachable !== false, on: !!s.on, bri: 100, color: null, ct: null };
      if (typeof s.bri === 'number') st.bri = toPct(s.bri, 254);
      if ((s.colormode === 'xy' || s.colormode === 'hs') && Array.isArray(s.xy)) st.color = rgbToHex.apply(null, xyToRgb(s.xy[0], s.xy[1]));
      else if (s.colormode === 'ct' && s.ct) st.ct = miredToKelvin(s.ct);
      return st;
    },

    async discover(http, conn) {
      const base = hue.base(conn);
      const [lights, groups] = await Promise.all([
        getJson(http, { url: base + '/lights', timeout: 8000 }),
        getJson(http, { url: base + '/groups', timeout: 8000 }).catch(() => ({}))
      ]);
      const err = hue.hueErr(lights);
      if (err) throw err;
      const roomOf = {};
      Object.values(groups || {}).forEach(g => {
        if (g && g.type === 'Room') (g.lights || []).forEach(id => { roomOf[id] = g.name; });
      });
      return Object.keys(lights).map(id => {
        const l = lights[id], s = l.state || {};
        const ct = l.capabilities && l.capabilities.control && l.capabilities.control.ct;
        const caps = { dim: typeof s.bri === 'number', color: Array.isArray(s.xy), ct: typeof s.ct === 'number' };
        if (caps.ct) {
          caps.ctMin = ct && ct.max ? miredToKelvin(ct.max) : 2200;
          caps.ctMax = ct && ct.min ? miredToKelvin(ct.min) : 6500;
        }
        return { ref: id, name: l.name || 'Hue ' + id, room: roomOf[id] || '', kind: hue.kindOf(l), caps, st: hue.state(l), pick: true };
      });
    },

    async poll(http, conn) {
      const lights = await getJson(http, { url: hue.base(conn) + '/lights', timeout: 6000 });
      const err = hue.hueErr(lights);
      if (err) throw err;
      const out = {};
      Object.keys(lights).forEach(id => { out[id] = hue.state(lights[id]); });
      return out;
    },

    async set(http, conn, dev, ch) {
      const body = { on: !!ch.on };
      if (ch.on) {
        if (ch.bri !== undefined && dev.caps.dim) body.bri = fromPct(ch.bri, 254);
        if (ch.color && dev.caps.color) { const rgb = hexToRgb(ch.color); body.xy = rgbToXy(rgb[0], rgb[1], rgb[2]); }
        else if (ch.ct && dev.caps.ct) body.ct = clamp(kelvinToMired(ch.ct), 153, 500);
      }
      const j = await getJson(http, jsonBody('PUT', hue.base(conn) + '/lights/' + dev.ref + '/state', body));
      const err = hue.hueErr(j);
      if (err) throw err;
      return null;
    }
  };

  // =====================================================================
  // Shelly (Gen 1 per HTTP, Gen 2/3/4 per RPC)
  // =====================================================================
  const shelly = {
    label: 'Shelly',
    url(conn, path) { return 'http://' + cleanHost(conn.host) + path; },
    headers(conn) {
      return conn.password ? { Authorization: 'Basic ' + b64((conn.user || 'admin') + ':' + conn.password) } : {};
    },

    async info(http, host, timeout) {
      const r = await http({ method: 'GET', url: 'http://' + cleanHost(host) + '/shelly', timeout: timeout || 4000 });
      if (r.error) throw new DevError(NET_MSG[r.error] || 'Gerät nicht erreichbar', 'net');
      let j = null;
      try { j = JSON.parse(r.body); } catch (e) { j = null; }
      if (!j || !(j.type || j.gen || j.app)) throw new DevError('Das ist kein Shelly', 'parse');
      return j;
    },

    async detect(http, host) {
      try {
        const j = await shelly.info(http, host, 2500);
        return { type: 'shelly', host, name: j.name || shelly.modelName(j), gen: j.gen || 1 };
      } catch (e) { return null; }
    },

    modelName(j) {
      if (j.app) return 'Shelly ' + String(j.app).replace(/([a-z])([A-Z0-9])/g, '$1 $2');
      return 'Shelly ' + (j.type || '');
    },

    async rpc(http, conn, method, params) {
      const r = await http(jsonBody('POST', shelly.url(conn, '/rpc'), { id: 1, method, params: params || {} }));
      if (r.error) throw new DevError(NET_MSG[r.error] || 'Gerät nicht erreichbar', 'net');
      if (r.status === 401) throw new DevError('Shelly ist mit Passwort geschützt – Passwortschutz in der Shelly-App ausschalten', 'auth');
      let j;
      try { j = JSON.parse(r.body); } catch (e) { throw new DevError('Unerwartete Antwort vom Shelly', 'parse'); }
      if (j.error) throw new DevError(j.error.message || 'Shelly meldet Fehler', 'http');
      return j.result !== undefined ? j.result : j;
    },

    async discover(http, conn) {
      const info = await shelly.info(http, conn.host);
      conn.gen = info.gen || 1;
      return conn.gen >= 2 ? shelly.discover2(http, conn, info) : shelly.discover1(http, conn, info);
    },

    // ----- Gen 1 -----
    async discover1(http, conn, info) {
      const h = shelly.headers(conn);
      const [settings, status] = await Promise.all([
        getJson(http, { url: shelly.url(conn, '/settings'), headers: h }),
        getJson(http, { url: shelly.url(conn, '/status'), headers: h })
      ]);
      const type = (settings.device && settings.device.type) || info.type || '';
      const devName = settings.name || conn.name || shelly.modelName(info);
      const out = [];
      if (settings.mode !== 'roller') {
        (status.relays || []).forEach((r, i, all) => {
          const nm = (settings.relays && settings.relays[i] && settings.relays[i].name) || (all.length > 1 ? devName + ' ' + (i + 1) : devName);
          out.push({ ref: 'relay:' + i, name: nm, room: '', kind: /PLG/i.test(type) ? 'plug' : 'switch', caps: {}, st: shelly.state1('relay', r), pick: true });
        });
      }
      (status.lights || []).forEach((l, i, all) => {
        const nm = (settings.lights && settings.lights[i] && settings.lights[i].name) || (all.length > 1 ? devName + ' ' + (i + 1) : devName);
        const caps = { dim: true, color: l.mode === 'color' || /SHCB|SHRGBW/i.test(type), ct: typeof l.temp === 'number' };
        if (caps.ct) { caps.ctMin = 2700; caps.ctMax = 6500; }
        out.push({ ref: 'light:' + i, name: nm, room: '', kind: /RGBW/i.test(type) ? 'strip' : 'light', caps, st: shelly.state1('light', l), pick: true });
      });
      return out;
    },

    state1(kind, o) {
      const st = { ok: true, on: !!o.ison, bri: 100, color: null, ct: null };
      if (kind === 'light') {
        if (o.mode === 'color') {
          if (typeof o.gain === 'number') st.bri = clamp(o.gain, 1, 100);
          st.color = normHex(rgbToHex(o.red || 0, o.green || 0, o.blue || 0));
        } else {
          if (typeof o.brightness === 'number') st.bri = clamp(o.brightness, 1, 100);
          if (typeof o.temp === 'number') st.ct = o.temp;
        }
      }
      return st;
    },

    // ----- Gen 2+ -----
    async discover2(http, conn, info) {
      const [cfg, status] = await Promise.all([shelly.rpc(http, conn, 'Shelly.GetConfig'), shelly.rpc(http, conn, 'Shelly.GetStatus')]);
      const devName = (cfg.sys && cfg.sys.device && cfg.sys.device.name) || info.name || conn.name || shelly.modelName(info);
      const keys = Object.keys(status).filter(k => /^(switch|light|rgb|rgbw|cct):\d+$/.test(k)).sort();
      const isPlug = /plug/i.test(info.app || '') || /plug/i.test(info.model || '');
      return keys.map(k => {
        const comp = k.split(':')[0];
        const own = cfg[k] && cfg[k].name;
        const sameKind = keys.filter(x => x.split(':')[0] === comp);
        const nm = own || (sameKind.length > 1 ? devName + ' ' + (+k.split(':')[1] + 1) : devName);
        let caps = {};
        if (comp !== 'switch') caps = { dim: true, color: comp === 'rgb' || comp === 'rgbw', ct: comp === 'cct' };
        if (caps.ct) {
          const c = cfg[k] || {};
          caps.ctMin = (c.ct_range && c.ct_range[0]) || 2700;
          caps.ctMax = (c.ct_range && c.ct_range[1]) || 6500;
        }
        const kind = comp === 'switch' ? (isPlug ? 'plug' : 'switch') : (comp === 'light' || comp === 'cct' ? 'light' : 'strip');
        return { ref: k, name: nm, room: '', kind, caps, st: shelly.state2(status[k]), pick: true };
      });
    },

    state2(o) {
      const st = { ok: true, on: !!(o && o.output), bri: 100, color: null, ct: null };
      if (o && typeof o.brightness === 'number') st.bri = clamp(o.brightness, 1, 100);
      if (o && Array.isArray(o.rgb)) st.color = normHex(rgbToHex(o.rgb[0], o.rgb[1], o.rgb[2]));
      if (o && typeof o.ct === 'number') st.ct = o.ct;
      return st;
    },

    async poll(http, conn, devs) {
      if ((conn.gen || 1) >= 2) {
        const status = await shelly.rpc(http, conn, 'Shelly.GetStatus');
        const out = {};
        devs.forEach(d => { if (status[d.ref]) out[d.ref] = shelly.state2(status[d.ref]); });
        return out;
      }
      const status = await getJson(http, { url: shelly.url(conn, '/status'), headers: shelly.headers(conn) });
      const out = {};
      devs.forEach(d => {
        const [kind, i] = d.ref.split(':');
        const list = kind === 'relay' ? status.relays : status.lights;
        if (list && list[+i]) out[d.ref] = shelly.state1(kind, list[+i]);
      });
      return out;
    },

    async set(http, conn, dev, ch) {
      const [comp, idx] = dev.ref.split(':');
      const id = +idx;
      if ((conn.gen || 1) >= 2) {
        const M = { switch: 'Switch', light: 'Light', rgb: 'RGB', rgbw: 'RGBW', cct: 'CCT' }[comp];
        const p = { id, on: !!ch.on };
        if (ch.on && comp !== 'switch') {
          if (ch.bri !== undefined) p.brightness = ch.bri;
          if (ch.color && (comp === 'rgb' || comp === 'rgbw')) p.rgb = hexToRgb(ch.color);
          if (ch.ct && comp === 'cct') p.ct = clamp(ch.ct, dev.caps.ctMin || 2700, dev.caps.ctMax || 6500);
        }
        await shelly.rpc(http, conn, M + '.Set', p);
        return null;
      }
      const q = ['turn=' + (ch.on ? 'on' : 'off')];
      if (ch.on && comp === 'light') {
        if (ch.color) {
          const rgb = hexToRgb(ch.color);
          q.push('mode=color', 'red=' + rgb[0], 'green=' + rgb[1], 'blue=' + rgb[2]);
          if (ch.bri !== undefined) q.push('gain=' + ch.bri);
        } else if (dev.st && dev.st.color && !ch.ct) {
          if (ch.bri !== undefined) q.push('gain=' + ch.bri);
        } else {
          if (ch.ct) q.push('mode=white', 'temp=' + clamp(ch.ct, 2700, 6500));
          if (ch.bri !== undefined) q.push('brightness=' + ch.bri);
        }
      }
      const j = await getJson(http, { url: shelly.url(conn, '/' + comp + '/' + id + '?' + q.join('&')), headers: shelly.headers(conn) });
      return typeof j.ison === 'boolean' ? shelly.state1(comp, j) : null;
    }
  };

  // =====================================================================
  // Tasmota (HTTP-Befehle /cm?cmnd=…)
  // =====================================================================
  const tasmota = {
    label: 'Tasmota',
    async cmd(http, conn, c, timeout) {
      let url = 'http://' + cleanHost(conn.host) + '/cm?';
      if (conn.password) url += 'user=' + encodeURIComponent(conn.user || 'admin') + '&password=' + encodeURIComponent(conn.password) + '&';
      const j = await getJson(http, { url: url + 'cmnd=' + encodeURIComponent(c), timeout: timeout || 5000 });
      if (j && j.WARNING && /password/i.test(j.WARNING)) throw new DevError('Tasmota braucht ein Passwort', 'auth');
      return j;
    },

    async detect(http, host) {
      try {
        const r = await http({ method: 'GET', url: 'http://' + host + '/cm?cmnd=Status', timeout: 2500 });
        if (r.error || r.status !== 200) return null;
        const j = JSON.parse(r.body);
        if (j && j.Status) return { type: 'tasmota', host, name: j.Status.DeviceName || (j.Status.FriendlyName || [])[0] || 'Tasmota' };
        if (j && j.WARNING) return { type: 'tasmota', host, name: 'Tasmota (Passwort)' };
      } catch (e) { /* kein Tasmota */ }
      return null;
    },

    powerKeys(sts) {
      const keys = Object.keys(sts).filter(k => /^POWER\d*$/.test(k));
      return keys.sort((a, b) => (+a.slice(5) || 1) - (+b.slice(5) || 1));
    },

    async discover(http, conn) {
      const j = await tasmota.cmd(http, conn, 'Status 0', 8000);
      if (!j || !j.Status) throw new DevError('Das ist kein Tasmota-Gerät', 'parse');
      const sts = j.StatusSTS || {};
      const names = j.Status.FriendlyName || [];
      const devName = j.Status.DeviceName || names[0] || conn.name || 'Tasmota';
      const keys = tasmota.powerKeys(sts);
      const hasLight = 'Dimmer' in sts;
      return keys.map((k, i) => {
        const n = +k.slice(5) || 1;
        // Bei Tasmota hängt das Licht am letzten POWER-Ausgang
        const isLight = hasLight && i === keys.length - 1;
        const caps = isLight ? { dim: true, color: 'HSBColor' in sts, ct: 'CT' in sts } : {};
        if (caps.ct) { caps.ctMin = 2000; caps.ctMax = 6500; }
        const own = names[n - 1] && !/^Tasmota\d*$/.test(names[n - 1]) ? names[n - 1] : '';
        const nm = keys.length > 1 ? (own || devName + ' ' + n) : devName;
        return { ref: 'POWER' + n, name: nm, room: '', kind: isLight ? 'light' : 'plug', caps, st: tasmota.state(sts, 'POWER' + n, caps), pick: true };
      });
    },

    state(sts, ref, caps, prev) {
      let v = sts[ref];
      if (v === undefined && ref === 'POWER1') v = sts.POWER;
      const st = Object.assign({ ok: true, on: false, bri: 100, color: null, ct: null }, prev || {}, { ok: true });
      if (v !== undefined) st.on = v === 'ON' || v === 1;
      if (caps && caps.dim) {
        if (typeof sts.Dimmer === 'number') st.bri = clamp(sts.Dimmer, 1, 100);
        const hsb = typeof sts.HSBColor === 'string' ? sts.HSBColor.split(',').map(Number) : null;
        const white = typeof sts.White === 'number' && sts.White > 0;
        if (caps.color && hsb && hsb[1] > 0 && !white) { st.color = rgbToHex.apply(null, hsvToRgb(hsb[0], hsb[1], 100)); st.ct = null; }
        else if (caps.ct && typeof sts.CT === 'number') { st.ct = miredToKelvin(sts.CT); st.color = null; }
      }
      return st;
    },

    async poll(http, conn, devs) {
      const sts = await tasmota.cmd(http, conn, 'State');
      const out = {};
      devs.forEach(d => { out[d.ref] = tasmota.state(sts, d.ref, d.caps); });
      return out;
    },

    async set(http, conn, dev, ch) {
      const res = {};
      const run = async c => Object.assign(res, await tasmota.cmd(http, conn, c));
      const light = !!dev.caps.dim;
      if (!ch.on) await run(dev.ref + ' OFF');
      else if (light && ch.color && dev.caps.color) {
        // HSBColor setzt Farbe und Helligkeit in einem Rutsch und schaltet ein
        const rgb = hexToRgb(ch.color), hsv = rgbToHsv(rgb[0], rgb[1], rgb[2]);
        const b = ch.bri !== undefined ? ch.bri : (dev.st && dev.st.bri) || 100;
        await run('HSBColor ' + hsv[0] + ',' + hsv[1] + ',' + b);
      } else {
        if (light && ch.ct && dev.caps.ct) await run('CT ' + clamp(kelvinToMired(ch.ct), 153, 500));
        if (light && ch.bri !== undefined) await run('Dimmer ' + ch.bri);
        else await run(dev.ref + ' ON');
      }
      if (!Object.keys(res).some(k => /^POWER\d*$/.test(k))) return null;
      return tasmota.state(res, dev.ref, dev.caps, dev.st);
    }
  };

  // =====================================================================
  // WLED (JSON-API)
  // =====================================================================
  const wled = {
    label: 'WLED',
    url(conn, p) { return 'http://' + cleanHost(conn.host) + p; },

    async detect(http, host) {
      try {
        const r = await http({ method: 'GET', url: 'http://' + host + '/json/info', timeout: 2500 });
        if (r.error || r.status !== 200) return null;
        const j = JSON.parse(r.body);
        if (j && j.leds && j.ver) return { type: 'wled', host, name: j.name || 'WLED' };
      } catch (e) { /* kein WLED */ }
      return null;
    },

    state(s) {
      const st = { ok: true, on: !!s.on, bri: typeof s.bri === 'number' ? toPct(s.bri, 255) : 100, color: null, ct: null };
      const seg = Array.isArray(s.seg) ? s.seg[0] : null;
      const c = seg && seg.col && seg.col[0];
      if (Array.isArray(c) && c.length >= 3) st.color = normHex(rgbToHex(c[0], c[1], c[2]));
      return st;
    },

    async discover(http, conn) {
      const j = await getJson(http, { url: wled.url(conn, '/json'), timeout: 8000 });
      if (!j || !j.info || !j.state) throw new DevError('Das ist kein WLED-Gerät', 'parse');
      return [{ ref: 'main', name: j.info.name || conn.name || 'WLED', room: '', kind: 'strip', caps: { dim: true, color: true }, st: wled.state(j.state), pick: true }];
    },

    async poll(http, conn) {
      const s = await getJson(http, { url: wled.url(conn, '/json/state') });
      return { main: wled.state(s) };
    },

    async set(http, conn, dev, ch) {
      const body = { on: !!ch.on, v: true };
      if (ch.on) {
        if (ch.bri !== undefined) body.bri = fromPct(ch.bri, 255);
        if (ch.color) body.seg = [{ col: [hexToRgb(ch.color)] }];
        else if (ch.ct) body.seg = [{ col: [kelvinToRgb(ch.ct)] }];
      }
      const j = await getJson(http, jsonBody('POST', wled.url(conn, '/json/state'), body));
      return j && typeof j.on === 'boolean' ? wled.state(j) : null;
    }
  };

  // =====================================================================
  // Eigenes Gerät: beliebige URLs zum Ein-/Ausschalten und Dimmen
  // =====================================================================
  const url = {
    label: 'Eigenes Gerät',
    async discover(http, conn) {
      return [{
        ref: 'main', name: conn.name || 'Eigenes Gerät', room: '', kind: conn.kind || (conn.dimUrl ? 'light' : 'plug'),
        caps: { dim: !!conn.dimUrl }, st: { ok: true, on: false, bri: 100, color: null, ct: null }, pick: true
      }];
    },
    async poll() { return {}; },
    async set(http, conn, dev, ch) {
      let u;
      if (!ch.on) u = conn.offUrl;
      else if (ch.bri !== undefined && conn.dimUrl) {
        u = conn.dimUrl.replace(/\{wert255\}/g, fromPct(ch.bri, 255)).replace(/\{wert\}/g, ch.bri);
      } else u = conn.onUrl;
      if (!u) throw new DevError('Für diese Aktion ist keine URL eingetragen', 'config');
      const o = { method: conn.method || 'GET', url: u.trim() };
      if (o.method === 'POST' && conn.body) {
        o.body = conn.body.replace(/\{an\}/g, ch.on ? 'true' : 'false').replace(/\{wert\}/g, ch.bri || 100);
        o.headers = { 'Content-Type': /^\s*[{[]/.test(o.body) ? 'application/json' : 'text/plain' };
      }
      await request(http, o);
      return null;
    }
  };

  // =====================================================================
  // Demo: ausgedachte Geräte zum Ausprobieren
  // =====================================================================
  const DEMO = [
    ['wz-decke', 'Deckenlampe', 'Wohnzimmer', 'light', { dim: true, color: true, ct: true, ctMin: 2200, ctMax: 6500 }, { on: true, bri: 70, ct: 2700 }],
    ['wz-steh', 'Stehlampe', 'Wohnzimmer', 'lamp', { dim: true }, { on: true, bri: 40 }],
    ['wz-led', 'LED-Streifen TV', 'Wohnzimmer', 'strip', { dim: true, color: true }, { on: false, bri: 80, color: '#7a5cff' }],
    ['wz-tv', 'Fernseher', 'Wohnzimmer', 'tv', {}, { on: false }],
    ['ku-licht', 'Küchenlicht', 'Küche', 'light', { dim: true, ct: true, ctMin: 2700, ctMax: 6500 }, { on: false, bri: 100, ct: 4000 }],
    ['ku-kaffee', 'Kaffeemaschine', 'Küche', 'coffee', {}, { on: false }],
    ['sz-nacht', 'Nachttischlampe', 'Schlafzimmer', 'lamp', { dim: true, color: true, ct: true, ctMin: 2200, ctMax: 6500 }, { on: false, bri: 30, ct: 2200 }],
    ['sz-vent', 'Ventilator', 'Schlafzimmer', 'fan', { dim: true }, { on: false, bri: 50 }],
    ['bad-licht', 'Spiegelschrank', 'Bad', 'light', { dim: true }, { on: false, bri: 100 }],
    ['fl-dose', 'Steckdose Flur', 'Flur', 'plug', {}, { on: true }]
  ];
  const demo = {
    label: 'Demo',
    async discover() {
      return DEMO.map(([ref, name, room, kind, caps, st]) => ({
        ref, name, room, kind, caps,
        st: Object.assign({ ok: true, on: false, bri: 100, color: null, ct: null }, st), pick: true
      }));
    },
    async poll() { return {}; },
    async set(http, conn, dev, ch) {
      await new Promise(r => setTimeout(r, 120));
      return Object.assign(applyChange(dev.st || {}, ch), { ok: true });
    }
  };

  const DRIVERS = { ha, hue, shelly, tasmota, wled, url, demo };

  /** Netzwerksuche: findet heraus, was hinter einer Adresse steckt */
  async function detectHost(http, host, probe) {
    if (probe === 'ha') return ha.detect(http, host);
    const tries = [shelly, wled, tasmota, hue].map(d => d.detect(http, host).catch(() => null));
    const res = await Promise.all(tries);
    return res.find(Boolean) || null;
  }

  const api = {
    DRIVERS, KINDS, DevError, detectHost, request, cleanHost,
    normChange, mergeChange, applyChange,
    color: { hexToRgb, rgbToHex, rgbToHsv, hsvToRgb, normHex, rgbToXy, xyToRgb, kelvinToRgb, kelvinToHex, miredToKelvin, kelvinToMired },
    HA_AREA_TEMPLATE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Drivers = api;
})(typeof window !== 'undefined' ? window : globalThis);
