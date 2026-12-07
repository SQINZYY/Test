/* Zuhause – Oberfläche */
(function () {
  'use strict';

  const D = window.Drivers;
  const A = window.Android || null;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const C = D.color;

  // =====================================================================
  // Symbole
  // =====================================================================
  const P = {
    home: '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
    scenes: '<path d="M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9z"/><path d="M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
    devices: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><path d="M12 19.6h.01" stroke-width="2.6"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    power: '<path d="M12 3v8M7.1 6.3a7 7 0 1 0 9.8 0"/>',
    more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    up: '<path d="m6 15 6-6 6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>',
    paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    room: '<path d="M4 21V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16M2 21h20M14 12h.01" /><path d="M14 12h.01" stroke-width="2.6"/>',
    // Szenen
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    bed: '<path d="M3 19V6M3 15h18v4M21 15v-2.5a3 3 0 0 0-3-3h-7V15"/><circle cx="7" cy="11.5" r="1.8"/>',
    book: '<path d="M12 6.5C10 5 7 4.5 3.5 5v14c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v14"/>',
    food: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17.5 21V3c-2 0-3.5 2.5-3.5 6v4h3.5"/>',
    door: '<path d="M3 21h18M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21"/><path d="M14.5 12.5h.01" stroke-width="2.6"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
    // Gerätearten
    bulb: '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1.1 1.2 1.1 2V16h5v-.2c0-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/>',
    lamp: '<path d="M8.5 3h7l3.5 8H5z"/><path d="M12 11v9M8 21h8"/>',
    strip: '<path d="M2.5 15.5c3.2-6 6.3-6 9.5 0s6.3 6 9.5 0"/><path d="M5.2 11.6h.01M12 15.5h.01M18.8 11.6h.01" stroke-width="2.8"/>',
    plug: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4.6"/><path d="M10.1 12h.01M13.9 12h.01" stroke-width="2.4"/>',
    switch: '<rect x="6" y="3" width="12" height="18" rx="3"/><rect x="9" y="6.5" width="6" height="6" rx="1.5"/>',
    tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>',
    speaker: '<rect x="6" y="3" width="12" height="18" rx="2.5"/><circle cx="12" cy="14" r="3"/><path d="M12 7.5h.01" stroke-width="2.4"/>',
    fan: '<circle cx="12" cy="12" r="1.8"/><path d="M12 10.2c-1.2-4.2.1-7.2 2.6-7.2 3 0 3.1 4-.3 6.2zM13.6 12.9c4.3-.9 7.2.7 6.9 3.2-.3 3-4.2 2.6-5.9-.7zM10.4 12.9c-3.1 3.1-6.4 3.4-7.4 1.1-1.2-2.7 2.3-4.6 5.4-2.6z"/>',
    heater: '<rect x="4" y="4.5" width="4" height="14" rx="2"/><rect x="10" y="4.5" width="4" height="14" rx="2"/><rect x="16" y="4.5" width="4" height="14" rx="2"/><path d="M6 18.5V21M18 18.5V21"/>',
    coffee: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/>',
    other: '<path d="M12 3v8M7.1 6.3a7 7 0 1 0 9.8 0"/>'
  };
  const ico = (n, cls) => '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (cls ? ' class="' + cls + '"' : '') + '>' + (P[n] || P.other) + '</svg>';

  // =====================================================================
  // Stammdaten
  // =====================================================================
  const KIND = {
    light: { n: 'Licht', i: 'bulb', dim: 'Helligkeit' },
    lamp: { n: 'Lampe', i: 'lamp', dim: 'Helligkeit' },
    strip: { n: 'LED-Streifen', i: 'strip', dim: 'Helligkeit' },
    plug: { n: 'Steckdose', i: 'plug', c: '110,160,255' },
    switch: { n: 'Schalter', i: 'switch', c: '110,160,255' },
    tv: { n: 'Fernseher', i: 'tv', c: '160,130,255' },
    speaker: { n: 'Lautsprecher', i: 'speaker', c: '160,130,255' },
    fan: { n: 'Ventilator', i: 'fan', c: '80,205,215', dim: 'Stufe' },
    heater: { n: 'Heizung', i: 'heater', c: '255,128,96' },
    coffee: { n: 'Kaffee', i: 'coffee', c: '214,160,110' },
    other: { n: 'Sonstiges', i: 'other', c: '110,160,255' }
  };
  const isLight = k => k === 'light' || k === 'lamp' || k === 'strip';
  const TYPES = {
    ha: { n: 'Home Assistant', d: 'Alle Geräte aus deinem Home Assistant – auch Zigbee, IKEA, Tapo, Tuya, Sonoff …', b: 'HA', bg: '#1d8fc9' },
    hue: { n: 'Philips Hue', d: 'Lampen und Steckdosen an der Hue Bridge', b: 'hue', bg: '#5a49c9' },
    shelly: { n: 'Shelly', d: 'Schalter, Steckdosen, Dimmer und RGBW (Gen 1–4)', b: 'S', bg: '#2a66d9' },
    tasmota: { n: 'Tasmota', d: 'Steckdosen, Schalter und Lampen mit Tasmota', b: 'T', bg: '#11806f' },
    wled: { n: 'WLED', d: 'LED-Streifen mit WLED', b: 'W', bg: '#b8327f' },
    url: { n: 'Eigenes Gerät', d: 'Alles, was sich über eine Web-Adresse schalten lässt', b: '</>', bg: '#596170' },
    demo: { n: 'Demo-Geräte', d: 'Zum Ausprobieren – ganz ohne echte Geräte', b: 'D', bg: '#c77a06' }
  };
  const badge = t => '<span class="badge" style="background:' + TYPES[t].bg + '">' + esc(TYPES[t].b) + '</span>';
  const COLORS = ['#ff3b30', '#ff8a00', '#ffd60a', '#34c759', '#00c7be', '#0a84ff', '#5e5ce6', '#bf5af2', '#ff2d78', '#ffb3c7', '#a5d8ff', '#ffd6a5'];
  const WHITES = [[2700, 'Warm'], [4000, 'Neutral'], [6000, 'Kalt']];
  const ROOM_IDEAS = ['Wohnzimmer', 'Küche', 'Schlafzimmer', 'Bad', 'Flur', 'Büro', 'Kinderzimmer', 'Esszimmer', 'Garten', 'Keller'];
  const SCENE_ICONS = ['film', 'moon', 'sun', 'bed', 'book', 'food', 'door', 'heart', 'scenes', 'power'];
  const EVERY = [3, 5, 10, 30];

  // =====================================================================
  // Anbindung ans Handy (oder Browser)
  // =====================================================================
  const pend = new Map();
  let seq = 0;
  function nativeCall(method, arg) {
    return new Promise(res => {
      const id = 'n' + (++seq);
      pend.set(id, res);
      if (arg === undefined) A[method](id); else A[method](id, arg);
    });
  }
  async function httpFetch(o) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), o.timeout || 6000);
    try {
      const r = await fetch(o.url, { method: o.method || 'GET', headers: o.headers, body: o.body, signal: ctl.signal });
      return { status: r.status, body: await r.text() };
    } catch (e) {
      return { error: e.name === 'AbortError' ? 'timeout' : 'unreachable' };
    } finally { clearTimeout(t); }
  }
  const http = o => (A && A.http ? nativeCall('http', JSON.stringify(o)).then(r => r || { error: 'unreachable' }) : httpFetch(o));

  async function scanNetwork() {
    if (A && A.scan) {
      if (A.askLocalNetwork) {
        const p = await nativeCall('askLocalNetwork');
        if (p && p.granted === false) return { error: 'Ohne die Berechtigung „Geräte im lokalen Netzwerk“ kann die App nicht suchen.' };
      }
      const r = await nativeCall('scan');
      if (!r || r.error) return { error: r && r.error === 'no-wifi' ? 'Kein WLAN gefunden – bitte mit dem WLAN zu Hause verbinden.' : 'Suche fehlgeschlagen.' };
      const hosts = [];
      (r.hosts || []).forEach(h => {
        if (h.ports.indexOf(80) >= 0) hosts.push({ host: h.ip, probe: 'web' });
        if (h.ports.indexOf(8123) >= 0) hosts.push({ host: h.ip + ':8123', probe: 'ha' });
      });
      return { hosts, net: (r.subnets || []).map(s => s + '.x').join(', ') };
    }
    await sleep(900);
    return { hosts: (window.DEV_SCAN || []).slice(), net: 'Browser-Vorschau' };
  }

  function haptic() {
    try { if (A && A.haptic) A.haptic(); else if (navigator.vibrate) navigator.vibrate(8); } catch (e) { /* egal */ }
  }
  function copyText(t) {
    if (A && A.copy) { A.copy(t); return true; }
    try { navigator.clipboard.writeText(t); return true; } catch (e) { return false; }
  }
  async function readClipboard() {
    if (A && A.getClipboard) return A.getClipboard() || '';
    try { return await navigator.clipboard.readText(); } catch (e) { return ''; }
  }

  // =====================================================================
  // Daten
  // =====================================================================
  const DEF = () => ({ v: 1, conns: [], devs: [], rooms: [], scenes: [], set: { theme: 'system', every: 5 } });
  let S = DEF();
  const UI = { tab: 'home', room: 'all' };

  function load() {
    let raw = null;
    try { raw = A ? A.load('data') : localStorage.getItem('zuhause'); } catch (e) { raw = null; }
    if (!raw) return;
    try {
      const j = JSON.parse(raw);
      S = Object.assign(DEF(), j);
      S.set = Object.assign(DEF().set, j.set || {});
      S.devs.forEach(d => { d.caps = d.caps || {}; d.st = Object.assign({ on: false, bri: 100, color: null, ct: null, ok: true }, d.st || {}); d._good = Object.assign({}, d.st); });
    } catch (e) { S = DEF(); }
  }
  const serialize = () => JSON.stringify(S, (k, v) => (k[0] === '_' ? undefined : v));
  let saveT = null;
  function saveNow() {
    clearTimeout(saveT);
    try { if (A) A.save('data', serialize()); else localStorage.setItem('zuhause', serialize()); } catch (e) { /* voll? */ }
  }
  function save() { clearTimeout(saveT); saveT = setTimeout(saveNow, 400); }

  const byId = id => S.devs.find(d => d.id === id);
  const connById = id => S.conns.find(c => c.id === id);
  const connOf = d => connById(d.conn);
  const devsOfConn = id => S.devs.filter(d => d.conn === id);
  const visible = () => S.devs.filter(d => !d.hidden && connOf(d));
  const reachable = d => d.st.ok !== false;

  function addRoom(r) {
    r = String(r || '').trim();
    if (r && S.rooms.indexOf(r) < 0) S.rooms.push(r);
    return r;
  }
  /** Räume in der gespeicherten Reihenfolge, „Ohne Raum“ zuletzt */
  function roomsOf(devs) {
    const names = [];
    S.rooms.forEach(r => { if (devs.some(d => d.room === r)) names.push(r); });
    devs.forEach(d => { if (d.room && names.indexOf(d.room) < 0) names.push(d.room); });
    const out = names.map(n => ({ name: n, devs: devs.filter(d => d.room === n) }));
    const rest = devs.filter(d => !d.room || names.indexOf(d.room) < 0);
    if (rest.length) out.push({ name: '', devs: rest });
    return out;
  }

  // =====================================================================
  // Anzeige-Hilfen
  // =====================================================================
  function devRgb(d) {
    if (isLight(d.kind) || !KIND[d.kind]) {
      if (d.st.color) return C.hexToRgb(d.st.color).join(',');
      if (d.st.ct) return C.kelvinToRgb(clamp(d.st.ct, 2200, 6500)).map(v => Math.round(v * 0.85 + 255 * 0.15)).join(',');
      return '255,184,77';
    }
    return KIND[d.kind].c || '110,160,255';
  }
  function stText(d) {
    if (!reachable(d)) return 'Nicht erreichbar';
    if (!d.st.on) return 'Aus';
    if (d.caps.dim) return (d.kind === 'fan' ? 'Stufe ' : '') + d.st.bri + ' %';
    return 'An';
  }
  function summary() {
    const v = visible().filter(d => d.st.on && reachable(d));
    const l = v.filter(d => isLight(d.kind)).length, o = v.length - l;
    const parts = [];
    if (l) parts.push(l + (l === 1 ? ' Licht an' : ' Lichter an'));
    if (o) parts.push(o + (o === 1 ? ' Gerät an' : ' Geräte an'));
    if (!S.devs.length) return 'Willkommen';
    return parts.length ? parts.join(' · ') : 'Alles aus';
  }
  const roomLabel = r => r || 'Ohne Raum';

  // =====================================================================
  // Schalten
  // =====================================================================
  function command(d, change) {
    const conn = connOf(d);
    if (!conn) return;
    // Weißton an einer reinen Farblampe: als passende Farbe schicken
    if (change.ct && !d.caps.ct && d.caps.color && !change.color) change = Object.assign({}, change, { color: C.kelvinToHex(change.ct), ct: undefined });
    const ch = D.normChange(change);
    d.st = Object.assign(D.applyChange(d.st, ch), { ok: d.st.ok });
    d._t = Date.now();
    d._pending = D.mergeChange(d._pending, ch);
    paint(d);
    if (!d._busy) flush(d);
  }

  async function flush(d) {
    d._busy = true;
    paint(d);
    while (d._pending) {
      const ch = d._pending;
      d._pending = null;
      const conn = connOf(d);
      if (!conn) break;
      try {
        const res = await D.DRIVERS[conn.type].set(http, conn, d, ch);
        // Der Wunsch des Nutzers bleibt sichtbar, auch wenn ein Gerät kurz noch den alten Stand meldet
        const st = Object.assign(D.applyChange(res ? fullSt(res, d.st) : d.st, ch), { ok: true });
        d._good = st;
        if (!d._pending) d.st = st;
        conn._err = null;
      } catch (e) {
        if (!d._pending) {
          d.st = Object.assign({}, d._good || d.st);
          if (e.code === 'net') d.st.ok = false;
          toast(d.name + ': ' + e.message);
        }
      }
      d._t = Date.now();
    }
    d._busy = false;
    paint(d);
    save();
  }

  function toggle(d) {
    command(d, { on: !d.st.on });
  }

  /** Mehrere Geräte schalten (Raum, alles aus …) – Geräte mit „nicht ausschalten“ bleiben an */
  function switchMany(devs, on) {
    let n = 0;
    devs.forEach(d => {
      if (!on && d.keep) return;
      if (!!d.st.on === on && !d._busy) return;
      command(d, { on });
      n++;
    });
    return n;
  }

  // =====================================================================
  // Abfragen (regelmäßig den echten Zustand holen)
  // =====================================================================
  let pollT = null, polling = false, paused = false;
  function pollSoon(ms) {
    clearTimeout(pollT);
    if (paused) return;
    pollT = setTimeout(pollAll, ms === undefined ? S.set.every * 1000 : ms);
  }
  async function pollAll() {
    if (polling || paused) return;
    polling = true;
    const spin = $('#refresh');
    if (spin) spin.classList.add('spin');
    await Promise.all(S.conns.map(pollConn));
    polling = false;
    if ($('#refresh')) $('#refresh').classList.remove('spin');
    chrome();
    if (UI.tab === 'devices' && !sh.open) renderMain();
    pollSoon();
  }
  async function pollConn(c) {
    const drv = D.DRIVERS[c.type];
    const devs = devsOfConn(c.id);
    if (!devs.length || c.type === 'demo' || c.type === 'url') return;
    try {
      const map = await drv.poll(http, c, devs);
      c._err = null;
      devs.forEach(d => {
        if (d._busy || d._pending || Date.now() - (d._t || 0) < 2500) return;
        const st = map[d.ref] ? fullSt(map[d.ref], d.st) : Object.assign({}, d.st, { ok: false });
        const was = JSON.stringify(d.st);
        d._good = st;
        d.st = st;
        if (JSON.stringify(st) !== was) paint(d);
      });
    } catch (e) {
      c._err = e.message;
      devs.forEach(d => {
        if (d._busy || d.st.ok === false) return;
        d.st = Object.assign({}, d.st, { ok: false });
        paint(d);
      });
    }
  }

  // =====================================================================
  // Rendern
  // =====================================================================
  const elTop = $('#top'), elMain = $('#main'), elNav = $('#nav');

  function render() {
    renderTop();
    renderMain();
    renderNav();
  }

  function renderTop() {
    const T = { home: 'Zuhause', scenes: 'Szenen', devices: 'Geräte' }[UI.tab];
    let sub = '';
    if (UI.tab === 'home') sub = '<div class="sub" id="sum">' + esc(summary()) + '</div>';
    if (UI.tab === 'scenes') sub = '<div class="sub">Mehrere Geräte mit einem Tipp</div>';
    if (UI.tab === 'devices') {
      const n = S.devs.length, v = visible().length;
      sub = '<div class="sub">' + (n ? v + ' von ' + n + ' Geräten angezeigt' : 'Noch nichts verbunden') + '</div>';
    }
    const live = S.conns.some(c => c.type !== 'demo' && c.type !== 'url');
    elTop.innerHTML = '<div class="top-row"><div class="top-title"><h1>' + T + '</h1>' + sub + '</div>' +
      (UI.tab !== 'scenes' && live ? '<button class="icon-btn" id="refresh" data-act="refresh" aria-label="Aktualisieren">' + ico('refresh') + '</button>' : '') +
      '<button class="icon-btn" data-act="settings" aria-label="Einstellungen">' + ico('gear') + '</button></div>';
  }

  function renderNav() {
    const items = [['home', 'Zuhause', 'home'], ['scenes', 'Szenen', 'scenes'], ['devices', 'Geräte', 'devices']];
    elNav.innerHTML = items.map(([k, n, i]) =>
      '<button class="' + (UI.tab === k ? 'sel' : '') + '" data-act="tab" data-tab="' + k + '"' + (UI.tab === k ? ' aria-current="page"' : '') + '><span class="ni">' + ico(i) + '</span>' + n + '</button>').join('');
  }

  function renderMain() {
    const y = window.scrollY;
    elMain.innerHTML = '<div class="wrap">' + (UI.tab === 'home' ? homeHtml() : UI.tab === 'scenes' ? scenesHtml() : devicesHtml()) + '</div>';
    $$('.tile', elMain).forEach(t => { const d = byId(t.dataset.id); if (d) paintTile(t, d); });
    window.scrollTo(0, y);
  }

  function setTab(t) {
    if (UI.tab === t) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    UI.tab = t;
    render();
    window.scrollTo(0, 0);
  }

  // ---------- Startseite ----------
  function emptyHtml() {
    return '<div class="empty"><div class="big">' + ico('home') + '</div><h2>Willkommen zu Hause</h2>' +
      '<p>Verbinde deine Lampen, Steckdosen und Schalter. Danach schaltest du hier alles mit einem Tipp – und dimmst Lichter, indem du über die Kachel wischst.</p>' +
      '<div class="btns"><button class="btn primary" data-act="scan">' + ico('search') + 'Im WLAN suchen</button>' +
      '<button class="btn" data-act="add">' + ico('plus') + 'Gerät hinzufügen</button>' +
      '<button class="link" data-act="demo">Erst mal mit Demo-Geräten ausprobieren</button></div></div>';
  }

  function tileHtml(d) {
    const K = KIND[d.kind] || KIND.other;
    return '<div class="tile" data-id="' + d.id + '" role="button" tabindex="0" aria-label="' + esc(d.name) + '">' +
      '<div class="fill"></div><span class="ic">' + ico(K.i) + '</span><span class="busy"></span>' +
      '<div class="nm">' + esc(d.name) + '</div><div class="st"></div>' +
      '<button class="more" data-act="dev" data-id="' + d.id + '" aria-label="' + esc(d.name) + ' öffnen">' + ico('more') + '</button></div>';
  }

  function paintTile(t, d) {
    const on = !!d.st.on;
    t.classList.toggle('on', on);
    t.classList.toggle('offline', !reachable(d));
    t.classList.toggle('busy', !!d._busy);
    t.style.setProperty('--c', devRgb(d));
    t.style.setProperty('--p', on ? (d.caps.dim ? d.st.bri : 100) + '%' : '0%');
    t.setAttribute('aria-pressed', on ? 'true' : 'false');
    const st = $('.st', t);
    if (st) st.textContent = stText(d);
  }

  function homeHtml() {
    if (!S.devs.length) return emptyHtml();
    const vis = visible();
    if (!vis.length) {
      return '<div class="empty"><div class="big">' + ico('eye') + '</div><h2>Alle Geräte ausgeblendet</h2><p>Unter „Geräte“ legst du fest, was hier erscheint.</p>' +
        '<div class="btns"><button class="btn primary" data-act="tab" data-tab="devices">Zu den Geräten</button></div></div>';
    }
    const rooms = roomsOf(vis);
    const favs = vis.filter(d => d.fav);
    if (UI.room === 'fav' && !favs.length) UI.room = 'all';
    if (UI.room !== 'all' && UI.room !== 'fav' && !rooms.some(r => r.name === UI.room)) UI.room = 'all';

    let h = '';
    if (rooms.length > 1 || favs.length) {
      h += '<div class="chips" role="tablist">' + chip('all', 'Alle') + (favs.length ? chip('fav', ico('star') + 'Favoriten', true) : '') +
        rooms.map(r => chip(r.name || '-', esc(roomLabel(r.name)), true)).join('') + '</div>';
    }
    h += '<div class="quick">' +
      '<button class="qa" data-act="all-off"><span class="qi">' + ico('power') + '</span>Alles aus</button>' +
      S.scenes.map(s => '<button class="qa" data-act="scene" data-id="' + s.id + '"><span class="qi">' + ico(s.icon) + '</span>' + esc(s.name) + '</button>').join('') +
      (S.scenes.length ? '' : '<button class="qa add" data-act="scene-new">' + ico('plus') + 'Szene</button>') + '</div>';

    if (UI.room === 'fav') h += section('Favoriten', favs, null);
    else if (UI.room !== 'all') {
      const r = rooms.find(x => (x.name || '-') === UI.room);
      h += section(roomLabel(r.name), r.devs, r.name);
    } else {
      if (rooms.length === 1 && !rooms[0].name) h += section('Alle Geräte', rooms[0].devs, '');
      else rooms.forEach(r => { h += section(roomLabel(r.name), r.devs, r.name); });
    }
    return h;
  }

  function chip(key, label, raw) {
    return '<button class="chip' + (UI.room === key ? ' sel' : '') + '" role="tab" aria-selected="' + (UI.room === key) + '" data-act="room-filter" data-room="' + esc(key) + '">' + (raw ? label : esc(label)) + '</button>';
  }

  function section(title, devs, room) {
    const key = room === null ? '*fav' : room;
    return '<section class="room" data-room="' + esc(key) + '"><div class="room-head"><h2>' + esc(title) + '</h2><span class="cnt"></span>' +
      '<button class="pwr" data-act="room-power" data-room="' + esc(key) + '" aria-label="' + esc(title) + ' ein- oder ausschalten">' + ico('power') + '</button></div>' +
      '<div class="grid">' + devs.map(tileHtml).join('') + '</div></section>';
  }

  function sectionDevs(key) {
    const vis = visible();
    if (key === '*fav') return vis.filter(d => d.fav);
    const rooms = roomsOf(vis);
    const r = rooms.find(x => x.name === key);
    return r ? r.devs : [];
  }

  /** Kopfzeile und Raum-Zähler aktualisieren, ohne alles neu zu zeichnen */
  let chromeQ = false;
  function chrome() {
    if (chromeQ) return;
    chromeQ = true;
    requestAnimationFrame(() => {
      chromeQ = false;
      const sum = $('#sum');
      if (sum) sum.textContent = summary();
      $$('.room', elMain).forEach(sec => {
        const devs = sectionDevs(sec.dataset.room);
        const on = devs.filter(d => d.st.on).length;
        $('.cnt', sec).textContent = on ? on + ' von ' + devs.length + ' an' : devs.length === 1 ? 'aus' : 'alle aus';
        $('.pwr', sec).classList.toggle('on', on > 0);
      });
    });
  }

  function paint(d) {
    $$('.tile[data-id="' + d.id + '"]', elMain).forEach(t => paintTile(t, d));
    if (sh.open && sh.devId === d.id) syncDevSheet(d);
    chrome();
  }

  // ---------- Szenen ----------
  function scenesHtml() {
    let h = '<div class="scene-grid">' +
      sceneCard('all-off', 'power', 'Alles aus', 'Alle angezeigten Geräte') +
      sceneCard('lights-off', 'moon', 'Lichter aus', 'Nur die Lampen') +
      sceneCard('lights-on', 'sun', 'Lichter an', 'Alle Lampen an') + '</div>';
    h += '<div class="sec-title">Meine Szenen</div><div class="scene-grid">' +
      S.scenes.map(s => '<div class="scene" role="button" tabindex="0" data-act="scene" data-id="' + s.id + '"><span class="ic">' + ico(s.icon) + '</span>' +
        '<span class="nm">' + esc(s.name) + '</span><span class="st">' + s.items.length + (s.items.length === 1 ? ' Gerät' : ' Geräte') + '</span>' +
        '<button class="more" data-act="scene-edit" data-id="' + s.id + '" aria-label="' + esc(s.name) + ' bearbeiten">' + ico('more') + '</button></div>').join('') +
      '<button class="scene add" data-act="scene-new">' + ico('plus') + 'Neue Szene</button></div>';
    if (!S.scenes.length) h += '<p class="help" style="margin-top:14px">Eine Szene merkt sich, wie mehrere Geräte stehen sollen – z. B. „Filmabend“: Deckenlampe 20 %, LED-Streifen lila, Fernseher an.</p>';
    return h;
  }
  function sceneCard(act, icon, name, sub) {
    return '<button class="scene" data-act="' + act + '"><span class="ic">' + ico(icon) + '</span><span class="nm">' + name + '</span><span class="st">' + sub + '</span></button>';
  }

  function runScene(sc, el) {
    sc.items.forEach(it => {
      const d = byId(it.dev);
      if (!d || !connOf(d)) return;
      if (!it.on) command(d, { on: false });
      else command(d, { on: true, bri: d.caps.dim ? it.bri : undefined, color: d.caps.color ? it.color : undefined, ct: d.caps.ct || (d.caps.color && it.ct) ? it.ct : undefined });
    });
    haptic();
    if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    toast('„' + sc.name + '“ ausgeführt');
  }

  // ---------- Geräte-Reiter ----------
  function devicesHtml() {
    let h = '<div class="btn-row" style="margin:6px 0 4px"><button class="btn" data-act="scan">' + ico('search') + 'Im WLAN suchen</button>' +
      '<button class="btn primary" data-act="add">' + ico('plus') + 'Hinzufügen</button></div>';
    if (!S.conns.length) {
      h += '<p class="help" style="margin-top:16px">Tippe auf „Im WLAN suchen“ – die App findet Shelly, Tasmota, WLED, Hue Bridges und Home Assistant von selbst. ' +
        'Alles andere (z. B. IKEA, Tapo, Tuya, Zigbee) verbindest du am einfachsten über Home Assistant.</p>' +
        '<button class="link" data-act="demo">Demo-Geräte zum Ausprobieren laden</button>';
      return h;
    }
    h += '<div class="sec-title">Verbindungen</div>';
    S.conns.forEach(c => {
      const devs = devsOfConn(c.id);
      const shown = devs.filter(d => !d.hidden).length;
      const info = c._err ? '<small class="neg">' + esc(c._err) + '</small>' :
        '<small>' + esc(TYPES[c.type].n) + (c.host ? ' · ' + esc(c.host) : '') + ' · ' + shown + ' von ' + devs.length + ' angezeigt</small>';
      h += '<div class="card"><div class="card-head">' + badge(c.type) + '<div class="ttl"><b>' + esc(c.name) + '</b>' + info + '</div>' +
        '<button class="icon-btn" data-act="conn" data-id="' + c.id + '" aria-label="' + esc(c.name) + ' verwalten">' + ico('more') + '</button></div>' +
        devs.map(d => {
          const K = KIND[d.kind] || KIND.other;
          return '<div class="row' + (d.hidden ? ' dim' : '') + '"><button class="row-main" data-act="dev" data-id="' + d.id + '">' +
            '<span class="ri' + (d.st.on && reachable(d) ? ' on' : '') + '" style="--c:' + devRgb(d) + '">' + ico(K.i) + '</span>' +
            '<span class="rt"><b>' + esc(d.name) + '</b><small>' + esc(roomLabel(d.room)) + ' · ' + esc(stText(d)) + '</small></span></button>' +
            '<button class="sw-btn" data-act="vis" data-id="' + d.id + '" role="switch" aria-checked="' + !d.hidden + '" aria-label="' + esc(d.name) + ' auf der Startseite zeigen"><span class="sw' + (d.hidden ? '' : ' on') + '"></span></button></div>';
        }).join('') + '</div>';
    });
    h += '<div class="sec-title">Ordnung</div><div class="card">' +
      '<button class="row" style="border-top:0" data-act="rooms"><span class="ri">' + ico('room') + '</span><span class="rt"><b>Räume</b><small>' +
      (S.rooms.length ? esc(S.rooms.join(', ')) : 'Noch keine Räume') + '</small></span>' + ico('chev', 'chev') + '</button></div>';
    return h;
  }

  // =====================================================================
  // Bottom Sheets
  // =====================================================================
  const elSheet = $('#sheet');
  const sh = { open: false, token: 0, acts: {}, onInput: null, onChange: null, back: null, devId: null };

  function openSheet(o) {
    const swap = sh.open;
    sh.token++;
    sh.open = true;
    sh.acts = o.acts || {};
    sh.onInput = o.onInput || null;
    sh.onChange = o.onChange || null;
    sh.back = o.back || null;
    sh.devId = o.devId || null;
    elSheet.hidden = false;
    elSheet.classList.remove('closing');
    elSheet.classList.toggle('swap', swap);
    document.body.classList.add('locked', 'sheet-open');
    elSheet.innerHTML = '<div class="scrim" data-act="sheet-close"></div><div class="panel" role="dialog" aria-modal="true" aria-label="' + esc(o.title) + '">' +
      '<div class="grab"></div><div class="head">' + (o.icon || '') + '<div style="flex:1;min-width:0"><h2 id="sh-title">' + esc(o.title) + '</h2>' +
      (o.sub ? '<div class="hs" id="sh-sub">' + o.sub + '</div>' : '') + '</div>' +
      '<button class="icon-btn" data-act="sheet-close" aria-label="Schließen">' + ico('x') + '</button></div>' +
      '<div class="body">' + o.body + '</div>' + (o.foot ? '<div class="foot">' + o.foot + '</div>' : '') + '</div>';
    if (swap) { const p = $('.panel', elSheet); p.style.animation = 'none'; $('.scrim', elSheet).style.animation = 'none'; }
    return sh.token;
  }
  function closeSheet() {
    if (!sh.open) return;
    sh.open = false;
    sh.token++;
    sh.devId = null;
    elSheet.classList.add('closing');
    document.body.classList.remove('locked', 'sheet-open');
    setTimeout(() => { if (!sh.open) { elSheet.hidden = true; elSheet.innerHTML = ''; } }, 170);
    if (UI.tab === 'devices' || UI.tab === 'scenes') renderMain();
  }
  const body = () => $('.body', elSheet);
  const setErr = (msg, kind) => {
    const box = $('#sh-msg', elSheet);
    if (box) { box.className = kind === 'note' ? 'note' : 'err'; box.textContent = msg; box.hidden = !msg; }
  };

  elSheet.addEventListener('click', e => {
    // Klicks im Sheet nie an die Startseite weiterreichen (der Knopf kann danach schon ersetzt sein)
    e.stopPropagation();
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'sheet-close') return closeSheet();
    const f = sh.acts[a];
    if (f) f(b, e);
  });
  elSheet.addEventListener('input', e => { if (sh.onInput) sh.onInput(e); });
  elSheet.addEventListener('change', e => { if (sh.onChange) sh.onChange(e); });

  function confirmSheet(title, text, okLabel, back) {
    return new Promise(res => {
      let done = false;
      openSheet({
        title, body: '<p class="muted" style="margin:0 0 6px">' + text + '</p>',
        foot: '<button class="btn" data-act="no">Abbrechen</button><button class="btn danger" data-act="yes">' + esc(okLabel) + '</button>',
        acts: {
          yes: () => { done = true; res(true); },
          no: () => { done = true; res(false); if (back) back(); else closeSheet(); }
        },
        back: () => { if (!done) { done = true; res(false); } if (back) back(); else closeSheet(); }
      });
    });
  }

  // ---------- Gerät ----------
  function openDevice(id, note) {
    const d = byId(id);
    if (!d) return;
    const conn = connOf(d);
    const K = KIND[d.kind] || KIND.other;
    let h = '<div id="sh-msg" class="note"' + (note ? '' : ' hidden') + '>' + esc(note || '') + '</div>';
    if (conn && conn._err) h += '<div class="err">' + esc(conn._err) + '</div>';
    h += '<button class="power" id="dv-power" data-act="power"><span class="pi">' + ico('power') + '</span><span class="pt"></span><span class="pv"></span></button>';
    if (d.caps.dim) {
      h += '<div class="ctl"><div class="ctl-head">' + (K.dim || 'Helligkeit') + '<b id="dv-bri-v"></b></div>' +
        '<input type="range" class="slider" id="dv-bri" min="1" max="100" step="1" aria-label="' + (K.dim || 'Helligkeit') + '"></div>';
    }
    if (d.caps.ct) {
      const lo = d.caps.ctMin || 2200, hi = d.caps.ctMax || 6500;
      h += '<div class="ctl"><div class="ctl-head">Weißton<b id="dv-ct-v"></b></div>' +
        '<input type="range" class="slider ct" id="dv-ct" min="' + lo + '" max="' + hi + '" step="50" aria-label="Weißton" style="background:linear-gradient(90deg,' +
        C.kelvinToHex(lo) + ',' + C.kelvinToHex((lo + hi) / 2) + ',' + C.kelvinToHex(hi) + ')"></div>';
    }
    if (d.caps.color) {
      h += '<div class="ctl"><div class="ctl-head">Farbe</div><div class="swatches" id="dv-colors">' +
        COLORS.map(c => '<button class="sw-c" data-act="color" data-c="' + c + '" style="background:' + c + '" aria-label="Farbe ' + c + '"></button>').join('') +
        (d.caps.ct ? '' : WHITES.map(([k, n]) => '<button class="sw-c" data-act="color" data-c="' + C.kelvinToHex(k) + '" style="background:' + C.kelvinToHex(k) + '" aria-label="' + n + 'weiß"></button>').join('')) +
        '</div><input type="range" class="slider hue" id="dv-hue" min="0" max="359" step="1" aria-label="Farbton"></div>';
    }
    // Einstellungen
    h += '<div class="sec-title">Einstellungen</div>' +
      '<label class="field"><span>Name</span><input class="input" id="dv-name" maxlength="40" value="' + esc(d.name) + '"></label>' +
      '<div class="field"><span>Raum</span></div><div class="chips wrap-chips" id="dv-rooms">' + roomChips(d.room) + '</div>' +
      '<div class="input-row" id="dv-newroom" hidden style="margin:-4px 0 14px"><input class="input" id="dv-roomname" maxlength="30" placeholder="Name des Raums"><button class="btn primary" data-act="room-ok">OK</button></div>' +
      '<div class="field"><span>Symbol</span></div><div class="pick" id="dv-kinds">' +
      Object.keys(KIND).map(k => '<button class="' + (d.kind === k ? 'sel' : '') + '" data-act="kind" data-k="' + k + '">' + ico(KIND[k].i) + KIND[k].n + '</button>').join('') + '</div>' +
      '<div class="box">' +
      opt('show', 'Auf der Startseite zeigen', '', !d.hidden) +
      opt('fav', 'Favorit', 'Erscheint oben unter „Favoriten“', !!d.fav) +
      opt('keep', 'Bei „Alles aus“ anlassen', 'z. B. für Kühlschrank oder Router', !!d.keep) + '</div>' +
      '<p class="help">' + esc(conn ? TYPES[conn.type].n + ' · ' + conn.name : '') + (d.ref && conn && conn.type !== 'demo' && conn.type !== 'url' ? ' · ' + esc(d.ref) : '') + '</p>' +
      '<button class="btn danger" style="width:100%" data-act="remove">' + ico('trash') + 'Gerät entfernen</button>';

    openSheet({
      title: d.name, sub: esc(roomLabel(d.room)), devId: d.id,
      icon: '<span class="hic" id="dv-ic">' + ico(K.i) + '</span>',
      body: h,
      acts: {
        power: () => { haptic(); command(d, { on: !d.st.on }); },
        color: b => command(d, { color: b.dataset.c }),
        kind: b => {
          d.kind = b.dataset.k;
          $$('#dv-kinds button', elSheet).forEach(x => x.classList.toggle('sel', x === b));
          $('#dv-ic', elSheet).innerHTML = ico(KIND[d.kind].i);
          save(); renderMainSoft(); syncDevSheet(d);
        },
        room: b => {
          if (b.dataset.new) { $('#dv-newroom', elSheet).hidden = false; $('#dv-roomname', elSheet).focus(); return; }
          setDevRoom(d, b.dataset.room);
        },
        'room-ok': () => {
          const n = $('#dv-roomname', elSheet).value.trim();
          if (!n) return;
          setDevRoom(d, n);
          $('#dv-newroom', elSheet).hidden = true;
        },
        opt: b => {
          const k = b.dataset.k, sw = $('.sw', b);
          if (k === 'show') d.hidden = !d.hidden;
          else d[k] = !d[k];
          const v = k === 'show' ? !d.hidden : d[k];
          sw.classList.toggle('on', v);
          b.setAttribute('aria-checked', v);
          save(); renderMainSoft();
        },
        remove: async () => {
          const ok = await confirmSheet('„' + d.name + '“ entfernen?',
            conn && conn.type !== 'url' && conn.type !== 'demo' ? 'Das Gerät verschwindet aus der App. Beim nächsten „Neu einlesen“ der Verbindung taucht es ausgeblendet wieder auf.' : 'Das Gerät wird aus der App gelöscht.',
            'Entfernen', () => openDevice(d.id));
          if (!ok) return;
          S.devs = S.devs.filter(x => x !== d);
          if (conn && conn.type === 'url') S.conns = S.conns.filter(c => c !== conn);
          S.scenes.forEach(s => { s.items = s.items.filter(i => i.dev !== d.id); });
          save(); closeSheet(); render();
          toast('„' + d.name + '“ entfernt');
        }
      },
      onInput: e => {
        const t = e.target;
        if (t.id === 'dv-bri') { t.style.setProperty('--p', t.value + '%'); $('#dv-bri-v', elSheet).textContent = t.value + ' %'; command(d, { bri: +t.value }); }
        if (t.id === 'dv-hue') command(d, { color: C.rgbToHex.apply(null, C.hsvToRgb(+t.value, 100, 100)) });
        if (t.id === 'dv-ct') command(d, { ct: +t.value });
        if (t.id === 'dv-name') { $('#sh-title', elSheet).textContent = t.value || d.name; }
      },
      onChange: e => {
        if (e.target.id === 'dv-name') {
          const v = e.target.value.trim();
          if (v) { d.name = v; save(); renderMainSoft(); } else e.target.value = d.name;
        }
      }
    });
    syncDevSheet(d);
  }

  function opt(k, title, sub, on) {
    return '<button class="opt" data-act="opt" data-k="' + k + '" role="switch" aria-checked="' + on + '"><span class="ot"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span><span class="sw' + (on ? ' on' : '') + '"></span></button>';
  }

  function roomChips(cur) {
    const used = S.rooms.slice();
    let h = '<button class="chip' + (!cur ? ' sel' : '') + '" data-act="room" data-room="">Ohne Raum</button>';
    h += used.map(r => '<button class="chip' + (cur === r ? ' sel' : '') + '" data-act="room" data-room="' + esc(r) + '">' + esc(r) + '</button>').join('');
    const ideas = ROOM_IDEAS.filter(r => used.indexOf(r) < 0).slice(0, used.length ? 3 : 6);
    h += ideas.map(r => '<button class="chip dashed" data-act="room" data-room="' + esc(r) + '">' + esc(r) + '</button>').join('');
    h += '<button class="chip dashed" data-act="room" data-new="1">' + ico('plus') + 'Neuer Raum</button>';
    return h;
  }

  function setDevRoom(d, r) {
    d.room = addRoom(r);
    $('#dv-rooms', elSheet).innerHTML = roomChips(d.room);
    const sub = $('#sh-sub', elSheet);
    if (sub) sub.textContent = roomLabel(d.room);
    setErr('');
    save(); renderMainSoft();
  }

  /** Inhalt neu zeichnen, wenn sich Namen/Räume ändern (Sheet bleibt offen) */
  function renderMainSoft() { renderTop(); renderMain(); }

  function syncDevSheet(d) {
    if (!sh.open || sh.devId !== d.id) return;
    const rgb = devRgb(d), on = !!d.st.on;
    const pw = $('#dv-power', elSheet);
    if (pw) {
      pw.style.setProperty('--c', rgb);
      pw.classList.toggle('on', on);
      $('.pt', pw).textContent = !reachable(d) ? 'Nicht erreichbar' : on ? 'An' : 'Aus';
      $('.pv', pw).textContent = on ? (d.caps.dim ? d.st.bri + ' %' : '') : 'Tippen zum Einschalten';
      pw.setAttribute('aria-pressed', on);
    }
    const ic = $('#dv-ic', elSheet);
    if (ic) { ic.style.setProperty('--c', rgb); ic.classList.toggle('on', on); }
    const active = document.activeElement;
    const bri = $('#dv-bri', elSheet);
    if (bri) {
      bri.style.setProperty('--c', on ? rgb : '150,156,168');
      if (active !== bri) { bri.value = d.st.bri; bri.style.setProperty('--p', d.st.bri + '%'); $('#dv-bri-v', elSheet).textContent = d.st.bri + ' %'; }
    }
    const hue = $('#dv-hue', elSheet);
    if (hue && active !== hue && d.st.color) { const rgbA = C.hexToRgb(d.st.color); hue.value = C.rgbToHsv(rgbA[0], rgbA[1], rgbA[2])[0]; }
    $$('#dv-colors .sw-c', elSheet).forEach(b => b.classList.toggle('sel', on && !!d.st.color && C.normHex(b.dataset.c) === d.st.color));
    if (hue) hue.classList.toggle('idle', !d.st.color);
    const ct = $('#dv-ct', elSheet);
    if (ct) {
      if (active !== ct && d.st.ct) ct.value = d.st.ct;
      ct.classList.toggle('idle', !d.st.ct);
      $('#dv-ct-v', elSheet).textContent = d.st.ct ? d.st.ct + ' K' : '';
    }
  }

  // ---------- Hinzufügen ----------
  function openAdd() {
    const order = ['ha', 'hue', 'shelly', 'tasmota', 'wled', 'url', 'demo'];
    openSheet({
      title: 'Gerät hinzufügen', sub: 'Womit sind deine Geräte verbunden?',
      body: '<button class="btn" style="width:100%;margin-bottom:12px" data-act="scan">' + ico('search') + 'Automatisch im WLAN suchen</button><div class="box">' +
        order.map(t => '<button class="opt" data-act="type" data-t="' + t + '">' + badge(t) + '<span class="ot"><b>' + TYPES[t].n + '</b><small>' + TYPES[t].d + '</small></span>' + ico('chev') + '</button>').join('') + '</div>',
      acts: {
        type: b => (b.dataset.t === 'demo' ? addDemo() : openConnForm(b.dataset.t)),
        scan: () => openScan()
      }
    });
  }

  function addDemo() {
    if (S.conns.some(c => c.type === 'demo')) { toast('Die Demo-Geräte sind schon da'); closeSheet(); setTab('home'); return; }
    const conn = { type: 'demo', name: 'Demo-Geräte' };
    D.DRIVERS.demo.discover().then(list => {
      addConnection(conn, list, list.map(() => true));
      closeSheet();
      UI.tab = 'home';
      render();
      toast('Demo-Geräte geladen – tippe zum Schalten, wische zum Dimmen');
    });
  }

  function field(id, label, value, attrs) {
    return '<label class="field"><span>' + label + '</span><input class="input" id="' + id + '" value="' + esc(value || '') + '" ' + (attrs || '') + '></label>';
  }

  function openConnForm(type, pre, editId) {
    pre = pre || {};
    const T = TYPES[type];
    const ipAttrs = 'inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="z. B. 192.168.178.40"';
    let h = '<div id="sh-msg" class="err" hidden></div>';
    let go = 'Verbinden';
    if (type === 'ha') {
      h += field('f-url', 'Adresse von Home Assistant', pre.url || 'http://homeassistant.local:8123', 'inputmode="url" autocapitalize="off" spellcheck="false"') +
        '<p class="help">Falls „homeassistant.local“ nicht klappt: die IP-Adresse nehmen, z. B. <code>http://192.168.178.20:8123</code></p>' +
        '<label class="field"><span>Langlebiges Zugangstoken</span><textarea class="input" id="f-token" autocapitalize="off" spellcheck="false" placeholder="eyJhbGciOi…">' + esc(pre.token || '') + '</textarea></label>' +
        '<button class="btn small" style="margin:-4px 0 14px" data-act="paste">' + ico('paste') + 'Aus Zwischenablage einfügen</button>' +
        '<ol class="steps"><li>Home Assistant öffnen, unten links auf <b>deinen Namen</b> tippen</li><li>Reiter <b>Sicherheit</b> → ganz unten <b>Langlebige Zugangstoken</b></li>' +
        '<li><b>Token erstellen</b>, Namen „Zuhause“ eingeben, Token kopieren und hier einfügen</li></ol>';
    } else if (type === 'hue') {
      h += field('f-host', 'IP-Adresse der Hue Bridge', pre.host, ipAttrs) +
        '<p class="help">Steht in der Hue-App unter Einstellungen → Bridges → ⓘ.</p>' +
        '<ol class="steps"><li>Auf <b>Koppeln</b> tippen</li><li>Dann innerhalb von 30 Sekunden den <b>runden Knopf</b> oben auf der Bridge drücken</li></ol>';
      go = 'Koppeln';
    } else if (type === 'shelly' || type === 'tasmota' || type === 'wled') {
      h += field('f-host', 'IP-Adresse', pre.host, ipAttrs) +
        '<p class="help">Steht in der ' + (type === 'shelly' ? 'Shelly-App bei den Geräteinfos' : type === 'wled' ? 'WLED-App' : 'Tasmota-Weboberfläche unter „Information“') + ' oder in der Geräteliste deines Routers.</p>';
      if (type !== 'wled') {
        h += field('f-pass', 'Passwort (nur falls gesetzt)', pre.password, 'type="password" autocomplete="off"') +
          (type === 'shelly' ? '<p class="help">Bei Shelly Gen 2 und neuer bitte den Passwortschutz ausschalten – das unterstützt die App noch nicht.</p>' : '');
      }
    } else if (type === 'url') {
      const kinds = ['light', 'lamp', 'strip', 'plug', 'switch', 'tv', 'fan', 'heater', 'coffee', 'other'];
      h += field('f-name', 'Name', pre.name, 'maxlength="40" placeholder="z. B. Gartenpumpe"') +
        '<div class="field"><span>Art</span></div><div class="chips wrap-chips" id="f-kinds">' + kinds.map(k => '<button class="chip' + ((pre.kind || 'plug') === k ? ' sel' : '') + '" data-act="f-kind" data-k="' + k + '">' + KIND[k].n + '</button>').join('') + '</div>' +
        field('f-on', 'Adresse zum Einschalten', pre.onUrl, 'inputmode="url" autocapitalize="off" spellcheck="false" placeholder="http://192.168.178.50/relay?on=1"') +
        field('f-off', 'Adresse zum Ausschalten', pre.offUrl, 'inputmode="url" autocapitalize="off" spellcheck="false" placeholder="http://192.168.178.50/relay?on=0"') +
        field('f-dim', 'Adresse zum Dimmen (optional)', pre.dimUrl, 'inputmode="url" autocapitalize="off" spellcheck="false" placeholder="http://…/licht?hell={wert}"') +
        '<p class="help"><code>{wert}</code> wird durch die Helligkeit 1–100 ersetzt, <code>{wert255}</code> durch 1–255.</p>' +
        '<div class="field"><span>Methode</span></div><div class="seg" id="f-method" style="margin-bottom:14px">' +
        ['GET', 'POST'].map(m => '<button class="' + ((pre.method || 'GET') === m ? 'sel' : '') + '" data-act="f-method" data-m="' + m + '">' + m + '</button>').join('') + '</div>' +
        '<label class="field" id="f-body-wrap"' + (pre.method === 'POST' ? '' : ' hidden') + '><span>Inhalt bei POST (optional)</span><textarea class="input" id="f-body" placeholder=\'{"on": {an}, "brightness": {wert}}\'>' + esc(pre.body || '') + '</textarea></label>';
      go = editId ? 'Speichern' : 'Hinzufügen';
    }
    let kind = pre.kind || 'plug', method = pre.method || 'GET';

    openSheet({
      title: (editId ? '' : '') + T.n, sub: editId ? 'Verbindung bearbeiten' : esc(T.d), icon: badge(type),
      body: h,
      foot: '<button class="btn primary" id="f-go" data-act="go">' + go + '</button>',
      back: editId ? () => openConnMenu(editId) : () => openAdd(),
      acts: {
        paste: async () => { const t = (await readClipboard()).trim(); if (t) $('#f-token', elSheet).value = t; else toast('Zwischenablage ist leer'); },
        'f-kind': b => { kind = b.dataset.k; $$('#f-kinds .chip', elSheet).forEach(x => x.classList.toggle('sel', x === b)); },
        'f-method': b => { method = b.dataset.m; $$('#f-method button', elSheet).forEach(x => x.classList.toggle('sel', x === b)); $('#f-body-wrap', elSheet).hidden = method !== 'POST'; },
        go: () => submitConn(type, editId, { kind, method })
      }
    });
  }

  const val = id => { const el = $('#' + id, elSheet); return el ? el.value.trim() : ''; };

  async function submitConn(type, editId, extra) {
    const tok = sh.token;
    const btn = $('#f-go', elSheet);
    const label = btn.textContent;
    const busy = (t) => { btn.disabled = !!t; btn.textContent = t || label; };
    setErr('');
    let conn;
    try {
      if (type === 'ha') {
        conn = { type, name: 'Home Assistant', url: val('f-url'), token: val('f-token').replace(/\s+/g, '') };
        if (!conn.url) throw new D.DevError('Bitte die Adresse eintragen');
        if (!conn.token) throw new D.DevError('Bitte das Zugangstoken einfügen');
        conn.url = D.DRIVERS.ha.base(conn);
        busy('Verbinde …');
        await D.DRIVERS.ha.check(http, conn);
      } else if (type === 'hue') {
        const host = D.cleanHost(val('f-host'));
        if (!host) throw new D.DevError('Bitte die IP-Adresse eintragen');
        conn = { type, name: 'Hue Bridge', host };
        const det = await D.DRIVERS.hue.detect(http, host);
        if (det) conn.name = det.name === 'Philips hue' ? 'Hue Bridge' : det.name;
        const until = Date.now() + 35000;
        for (;;) {
          if (tok !== sh.token) return;
          try {
            Object.assign(conn, await D.DRIVERS.hue.pair(http, host));
            break;
          } catch (e) {
            if (e.code !== 'link' || Date.now() > until) throw e;
            const left = Math.ceil((until - Date.now()) / 1000);
            busy('Warte auf Knopfdruck … ' + left + ' s');
            setErr('Drücke jetzt den runden Knopf oben auf der Hue Bridge.', 'note');
            await sleep(2000);
          }
        }
        setErr('');
      } else if (type === 'url') {
        conn = { type, name: val('f-name') || 'Eigenes Gerät', kind: extra.kind, onUrl: val('f-on'), offUrl: val('f-off'), dimUrl: val('f-dim'), method: extra.method, body: val('f-body') };
        if (!conn.onUrl || !conn.offUrl) throw new D.DevError('Bitte die Adressen zum Ein- und Ausschalten eintragen');
        [conn.onUrl, conn.offUrl, conn.dimUrl].forEach(u => { if (u && !/^https?:\/\//i.test(u)) throw new D.DevError('Adressen müssen mit http:// oder https:// beginnen'); });
      } else {
        const host = D.cleanHost(val('f-host'));
        if (!host) throw new D.DevError('Bitte die IP-Adresse eintragen');
        conn = { type, name: TYPES[type].n, host };
        if (val('f-pass')) conn.password = val('f-pass');
      }
      if (!editId) {
        const dup = S.conns.find(c => c.type === type && ((c.host && c.host === conn.host) || (c.url && c.url === conn.url)));
        if (dup) throw new D.DevError('Diese Verbindung gibt es schon („' + dup.name + '“)');
      }
      busy('Lade Geräte …');
      const list = await D.DRIVERS[type].discover(http, conn);
      if (tok !== sh.token) return;
      if (!list.length) throw new D.DevError('Keine schaltbaren Geräte gefunden');
      if (type === 'shelly' || type === 'tasmota' || type === 'wled') conn.name = list.length === 1 ? list[0].name : (list[0].name.replace(/ \d+$/, '') || conn.name);
      busy('');
      if (editId) return finishEdit(editId, conn, list);
      if (list.length > 1) openSelect(conn, list);
      else {
        const [d] = addConnection(conn, list, [true]);
        UI.tab = 'home';
        render();
        openDevice(d.id, 'Verbunden! Gib dem Gerät noch einen Namen und Raum.');
      }
    } catch (e) {
      if (tok !== sh.token) return;
      busy('');
      setErr(e.message || 'Das hat nicht geklappt');
      body().scrollTop = 0;
    }
  }

  /** Zustand vervollständigen; unbekannte Helligkeit (z. B. Lampe aus) behält den letzten Wert */
  function fullSt(st, prev) {
    const s = Object.assign({ on: false, bri: 100, color: null, ct: null, ok: true }, prev || {}, st || {});
    if (s.bri == null) s.bri = (prev && prev.bri) || 100;
    return s;
  }

  function addConnection(conn, list, show) {
    conn.id = uid();
    S.conns.push(conn);
    const out = list.map((x, i) => {
      const d = {
        id: uid(), conn: conn.id, ref: x.ref, name: x.name, room: addRoom(x.room), kind: x.kind || 'other',
        caps: x.caps || {}, st: fullSt(x.st), hidden: !show[i], fav: false, keep: false
      };
      d._good = Object.assign({}, d.st);
      S.devs.push(d);
      return d;
    });
    saveNow();
    pollSoon(1500);
    return out;
  }

  /** Verbindung neu einlesen oder Zugangsdaten geändert: Geräte abgleichen, eigene Namen/Räume behalten */
  function mergeDevices(c, list) {
    let added = 0;
    list.forEach(x => {
      const d = S.devs.find(y => y.conn === c.id && y.ref === x.ref);
      if (d) {
        d.caps = x.caps || {};
        d.st = fullSt(x.st, d.st);
        d._good = Object.assign({}, d.st);
        if (!d.room && x.room) d.room = addRoom(x.room);
      } else {
        S.devs.push({
          id: uid(), conn: c.id, ref: x.ref, name: x.name, room: addRoom(x.room), kind: x.kind || 'other', caps: x.caps || {},
          st: fullSt(x.st), hidden: true, fav: false, keep: false
        });
        added++;
      }
    });
    return added;
  }

  function finishEdit(id, fresh, list) {
    const c = connById(id);
    if (!c) return;
    const keepName = c.name;
    Object.keys(fresh).forEach(k => { if (k !== 'name' || c.type === 'url') c[k] = fresh[k]; });
    if (c.type !== 'url') c.name = keepName;
    c.id = id;
    c._err = null;
    if (c.type === 'url') {
      const d = devsOfConn(id)[0];
      if (d) { d.caps = list[0].caps; d.name = fresh.name; d.kind = fresh.kind; }
    }
    const n = c.type === 'url' ? 0 : mergeDevices(c, list);
    saveNow();
    openConnMenu(id);
    toast('Gespeichert' + (n ? ' – ' + n + ' neue Geräte (ausgeblendet)' : ''));
    pollSoon(500);
  }

  // ---------- Auswahl nach dem Verbinden ----------
  function openSelect(conn, list) {
    const sel = new Set(list.filter(x => x.pick).map(x => x.ref));
    const groups = {};
    list.forEach(x => { (groups[x.room || ''] = groups[x.room || ''] || []).push(x); });
    const keys = Object.keys(groups).sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b, 'de'));
    const row = x => '<button class="check' + (sel.has(x.ref) ? ' sel' : '') + '" data-act="t" data-ref="' + esc(x.ref) + '"><span class="cb">' + ico('check') + '</span>' +
      '<span class="rt"><b>' + esc(x.name) + '</b><small>' + esc((KIND[x.kind] || KIND.other).n) + (x.st && x.st.ok === false ? ' · nicht erreichbar' : '') + '</small></span></button>';
    const listHtml = () => keys.map(k => '<div class="grp">' + esc(roomLabel(k)) + '</div>' + groups[k].map(row).join('')).join('');
    const count = () => { $('#sel-go', elSheet).textContent = sel.size ? sel.size + ' übernehmen' : 'Ohne Auswahl übernehmen'; };
    openSheet({
      title: list.length + ' Geräte gefunden', sub: 'Wähle aus, was du in der App sehen willst. Den Rest kannst du später unter „Geräte“ einblenden.',
      icon: badge(conn.type),
      body: '<div class="btn-row" style="margin-bottom:6px"><button class="btn small" data-act="all">Alle</button><button class="btn small" data-act="none">Keine</button></div><div id="sel-list">' + listHtml() + '</div>',
      foot: '<button class="btn primary" id="sel-go" data-act="go"></button>',
      acts: {
        t: b => { const r = b.dataset.ref; if (sel.has(r)) sel.delete(r); else sel.add(r); b.classList.toggle('sel', sel.has(r)); count(); },
        all: () => { list.forEach(x => sel.add(x.ref)); $('#sel-list', elSheet).innerHTML = listHtml(); count(); },
        none: () => { sel.clear(); $('#sel-list', elSheet).innerHTML = listHtml(); count(); },
        go: () => {
          addConnection(conn, list, list.map(x => sel.has(x.ref)));
          closeSheet();
          UI.tab = 'home';
          UI.room = 'all';
          render();
          toast(sel.size + ' Geräte hinzugefügt');
        }
      }
    });
    count();
  }

  // ---------- Netzwerksuche ----------
  async function openScan() {
    const tok = openSheet({
      title: 'Im WLAN suchen', sub: 'Shelly, Tasmota, WLED, Hue Bridge und Home Assistant',
      body: '<div id="scan-state"><div class="scan-anim"><div class="radar">' + ico('search') + '</div></div><p class="muted" style="text-align:center;margin:0 0 8px" id="scan-msg">Suche läuft …</p></div><div class="box" id="scan-list" hidden></div>',
      foot: '<button class="btn" data-act="manual">Manuell hinzufügen</button>',
      back: () => openAdd(),
      acts: { manual: () => openAdd(), add: b => addFound(found[+b.dataset.i], b) }
    });
    const found = [];
    const r = await scanNetwork();
    if (tok !== sh.token) return;
    if (r.error) { $('#scan-state', elSheet).innerHTML = '<div class="err">' + esc(r.error) + '</div>'; return; }
    $('#scan-msg', elSheet).textContent = r.hosts.length ? 'Prüfe ' + r.hosts.length + ' Adressen …' : 'Suche läuft …';
    const queue = r.hosts.slice();
    const worker = async () => {
      while (queue.length) {
        const h = queue.shift();
        const det = await D.detectHost(http, h.host, h.probe).catch(() => null);
        if (tok !== sh.token) return;
        if (det) { found.push(det); showFound(); }
      }
    };
    await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
    if (tok !== sh.token) return;
    $('#scan-state', elSheet).innerHTML = found.length
      ? '<p class="help" style="margin:4px 2px 12px">' + found.length + (found.length === 1 ? ' Gerät' : ' Geräte') + ' gefunden in ' + esc(r.net || 'deinem WLAN') + '.</p>'
      : '<div class="note">Nichts gefunden in ' + esc(r.net || 'deinem WLAN') + '.</div><p class="help">Ist das Handy im selben WLAN wie die Geräte? Geräte, die über eine Hersteller-App laufen (z. B. Tapo, Tuya, IKEA), verbindest du am besten über Home Assistant – oder trage die IP-Adresse manuell ein.</p>';

    function known(det) {
      return S.conns.some(c => c.type === det.type && ((c.host && D.cleanHost(c.host) === det.host) || (c.url && c.url.indexOf(det.host) >= 0)));
    }
    function showFound() {
      const box = $('#scan-list', elSheet);
      if (!box) return;
      box.hidden = false;
      const i = found.length - 1, f = found[i];
      const row = document.createElement('div');
      row.className = 'found';
      row.innerHTML = badge(f.type) + '<span class="rt"><b>' + esc(f.name) + '</b><small>' + esc(TYPES[f.type].n) + ' · ' + esc(f.host || f.url) + '</small></span>' +
        (known(f) ? '<span class="muted" aria-label="Schon verbunden">' + ico('check') + '</span>' : '<button class="btn small primary" data-act="add" data-i="' + i + '">' + (f.type === 'hue' ? 'Koppeln' : 'Hinzufügen') + '</button>');
      box.appendChild(row);
    }
  }

  async function addFound(f, btn) {
    if (f.type === 'ha') return openConnForm('ha', { url: f.url });
    if (f.type === 'hue') return openConnForm('hue', { host: f.host });
    btn.disabled = true;
    btn.textContent = '…';
    const tok = sh.token;
    const conn = { type: f.type, name: f.name, host: f.host };
    try {
      const list = await D.DRIVERS[f.type].discover(http, conn);
      if (tok !== sh.token) return;
      if (!list.length) throw new D.DevError('Keine schaltbaren Ausgänge gefunden');
      conn.name = list.length === 1 ? list[0].name : f.name;
      const added = addConnection(conn, list, list.map(() => true));
      if (list.length === 1) {
        UI.tab = 'home';
        render();
        openDevice(added[0].id, 'Verbunden! Gib dem Gerät noch einen Namen und Raum.');
      } else {
        btn.outerHTML = '<span class="muted">' + ico('check') + '</span>';
        toast(list.length + ' Geräte von „' + conn.name + '“ hinzugefügt');
        render();
      }
    } catch (e) {
      if (tok !== sh.token) return;
      if (e.code === 'auth') return openConnForm(f.type, { host: f.host });
      btn.disabled = false;
      btn.textContent = 'Nochmal';
      toast(e.message);
    }
  }

  // ---------- Verbindung verwalten ----------
  function openConnMenu(id) {
    const c = connById(id);
    if (!c) return closeSheet();
    const devs = devsOfConn(id);
    const can = c.type !== 'demo';
    openSheet({
      title: c.name, sub: esc(TYPES[c.type].n) + (c.host ? ' · ' + esc(c.host) : c.url ? ' · ' + esc(c.url) : ''), icon: badge(c.type),
      body: (c._err ? '<div class="err">' + esc(c._err) + '</div>' : '') +
        '<label class="field"><span>Name der Verbindung</span><input class="input" id="c-name" maxlength="40" value="' + esc(c.name) + '"></label><div class="box">' +
        (c.type !== 'url' && c.type !== 'demo' ? '<button class="opt" data-act="resync">' + ico('refresh') + '<span class="ot"><b>Geräte neu einlesen</b><small>Neue Geräte kommen ausgeblendet dazu</small></span></button>' : '') +
        (can ? '<button class="opt" data-act="edit">' + ico('edit') + '<span class="ot"><b>' + (c.type === 'url' ? 'Adressen ändern' : 'Adresse / Zugang ändern') + '</b></span></button>' : '') +
        (devs.length > 1 ? '<button class="opt" data-act="showall">' + ico('eye') + '<span class="ot"><b>Alle ' + devs.length + ' Geräte zeigen</b></span></button>' : '') +
        '<button class="opt danger" data-act="del">' + ico('trash') + '<span class="ot"><b>Verbindung entfernen</b><small>Löscht ' + (devs.length === 1 ? 'das Gerät' : 'alle ' + devs.length + ' Geräte') + ' aus der App</small></span></button></div>',
      acts: {
        resync: async b => {
          const tok = sh.token;
          $('small', b).textContent = 'Lade …';
          try {
            const list = await D.DRIVERS[c.type].discover(http, c);
            if (tok !== sh.token) return;
            const n = mergeDevices(c, list);
            c._err = null;
            saveNow();
            $('small', b).textContent = n ? n + ' neue Geräte – unter „Geräte“ einblenden' : 'Alles aktuell';
            renderMain();
          } catch (e) {
            if (tok !== sh.token) return;
            $('small', b).textContent = e.message;
          }
        },
        edit: () => openConnForm(c.type, c, c.id),
        showall: () => { devs.forEach(d => { d.hidden = false; }); save(); closeSheet(); render(); toast('Alle Geräte werden angezeigt'); },
        del: async () => {
          const ok = await confirmSheet('„' + c.name + '“ entfernen?', 'Die Geräte dieser Verbindung verschwinden aus der App und aus deinen Szenen. Am Gerät selbst ändert sich nichts.', 'Entfernen', () => openConnMenu(id));
          if (!ok) return;
          const ids = new Set(devs.map(d => d.id));
          S.conns = S.conns.filter(x => x !== c);
          S.devs = S.devs.filter(d => !ids.has(d.id));
          S.scenes.forEach(s => { s.items = s.items.filter(i => !ids.has(i.dev)); });
          saveNow(); closeSheet(); render();
          toast('Verbindung entfernt');
        }
      },
      onChange: e => { if (e.target.id === 'c-name' && e.target.value.trim()) { c.name = e.target.value.trim(); save(); $('#sh-title', elSheet).textContent = c.name; } }
    });
  }

  // ---------- Räume verwalten ----------
  function openRooms() {
    const rowsHtml = () => S.rooms.map((r, i) => {
      const n = S.devs.filter(d => d.room === r).length;
      return '<div class="opt" style="gap:6px"><span class="ot"><input class="input" data-i="' + i + '" value="' + esc(r) + '" maxlength="30" aria-label="Raumname" style="height:44px"><small style="margin:4px 2px 0">' + n + (n === 1 ? ' Gerät' : ' Geräte') + '</small></span>' +
        '<button class="icon-btn" data-act="up" data-i="' + i + '" aria-label="Nach oben"' + (i ? '' : ' disabled style="opacity:.3"') + '>' + ico('up') + '</button>' +
        '<button class="icon-btn" data-act="down" data-i="' + i + '" aria-label="Nach unten"' + (i < S.rooms.length - 1 ? '' : ' disabled style="opacity:.3"') + '>' + ico('down') + '</button>' +
        '<button class="icon-btn" data-act="del" data-i="' + i + '" aria-label="Raum löschen">' + ico('trash') + '</button></div>';
    }).join('');
    const redraw = () => { $('#rooms-box', elSheet).innerHTML = rowsHtml() || '<p class="help" style="margin:12px 0">Noch keine Räume.</p>'; };
    const move = (i, j) => { const t = S.rooms[i]; S.rooms[i] = S.rooms[j]; S.rooms[j] = t; save(); redraw(); };
    openSheet({
      title: 'Räume', sub: 'Reihenfolge wie auf der Startseite',
      body: '<div class="box" id="rooms-box"></div><div class="input-row"><input class="input" id="room-new" maxlength="30" placeholder="Neuer Raum"><button class="btn primary" data-act="add">Hinzufügen</button></div>',
      acts: {
        up: b => move(+b.dataset.i, +b.dataset.i - 1),
        down: b => move(+b.dataset.i, +b.dataset.i + 1),
        del: b => {
          const r = S.rooms[+b.dataset.i];
          S.devs.forEach(d => { if (d.room === r) d.room = ''; });
          S.rooms.splice(+b.dataset.i, 1);
          save(); redraw();
        },
        add: () => { const n = val('room-new'); if (n) { addRoom(n); $('#room-new', elSheet).value = ''; save(); redraw(); } }
      },
      onChange: e => {
        const i = e.target.dataset.i;
        if (i === undefined) return;
        const old = S.rooms[+i], nu = e.target.value.trim();
        if (!nu || nu === old) { e.target.value = old; return; }
        if (S.rooms.indexOf(nu) >= 0) { S.devs.forEach(d => { if (d.room === old) d.room = nu; }); S.rooms.splice(+i, 1); }
        else { S.rooms[+i] = nu; S.devs.forEach(d => { if (d.room === old) d.room = nu; }); }
        if (UI.room === old) UI.room = nu;
        save(); redraw();
      }
    });
    redraw();
  }

  // ---------- Szene bearbeiten ----------
  function openScene(id) {
    const orig = S.scenes.find(s => s.id === id);
    const sc = orig ? JSON.parse(JSON.stringify(orig)) : { id: null, name: '', icon: 'film', items: [] };
    const items = new Map(sc.items.map(i => [i.dev, i]));
    const devs = visible();
    const fromState = d => {
      const it = { dev: d.id, on: !!d.st.on };
      if (d.st.on && d.caps.dim) it.bri = d.st.bri;
      if (d.st.on && d.st.color && d.caps.color) it.color = d.st.color;
      if (d.st.on && d.st.ct && (d.caps.ct || d.caps.color)) it.ct = d.st.ct;
      return it;
    };
    const ctlHtml = (d, it) => {
      let h = '<div class="scene-ctl"><div class="seg"><button class="' + (it.on ? 'sel' : '') + '" data-act="on" data-id="' + d.id + '">An</button><button class="' + (!it.on ? 'sel' : '') + '" data-act="off" data-id="' + d.id + '">Aus</button></div>';
      if (it.on && d.caps.dim) {
        const b = it.bri || 100;
        h += '<input type="range" class="slider" min="1" max="100" value="' + b + '" data-id="' + d.id + '" style="--p:' + b + '%;--c:' + sceneRgb(d, it) + '" aria-label="Helligkeit von ' + esc(d.name) + '">';
      }
      if (it.on && (d.caps.color || d.caps.ct)) {
        const opts = [];
        if (d.caps.ct || d.caps.color) WHITES.forEach(([k]) => opts.push({ ct: k, c: C.kelvinToHex(k) }));
        if (d.caps.color) COLORS.slice(0, 9).forEach(c => opts.push({ color: c, c }));
        h += '<div class="swatches">' + opts.map(o => '<button class="sw-c' + ((o.color && C.normHex(o.color) === it.color) || (o.ct && o.ct === it.ct) ? ' sel' : '') + '" data-act="col" data-id="' + d.id + '" ' + (o.color ? 'data-color="' + o.color + '"' : 'data-ct="' + o.ct + '"') + ' style="background:' + o.c + '"></button>').join('') + '</div>';
      }
      return h + '</div>';
    };
    const listHtml = () => roomsOf(devs).map(r => '<div class="grp">' + esc(roomLabel(r.name)) + '</div>' + r.devs.map(d => {
      const it = items.get(d.id);
      return '<div class="scene-item"><button class="check' + (it ? ' sel' : '') + '" data-act="t" data-id="' + d.id + '"><span class="cb">' + ico('check') + '</span><span class="rt"><b>' + esc(d.name) + '</b><small>' +
        (it ? (it.on ? 'An' + (d.caps.dim && it.bri ? ' · ' + it.bri + ' %' : '') : 'Aus') : 'Nicht in der Szene') + '</small></span></button>' + (it ? ctlHtml(d, it) : '') + '</div>';
    }).join('')).join('');
    const redraw = () => { $('#sc-list', elSheet).innerHTML = listHtml(); };

    openSheet({
      title: orig ? 'Szene bearbeiten' : 'Neue Szene', sub: 'Wähle Geräte und wie sie stehen sollen',
      body: '<div id="sh-msg" class="err" hidden></div><label class="field"><span>Name</span><input class="input" id="sc-name" maxlength="30" placeholder="z. B. Filmabend" value="' + esc(sc.name) + '"></label>' +
        '<div class="field"><span>Symbol</span></div><div class="chips wrap-chips" id="sc-icons">' + SCENE_ICONS.map(i => '<button class="chip' + (sc.icon === i ? ' sel' : '') + '" data-act="icon" data-i="' + i + '" aria-label="Symbol ' + i + '">' + ico(i) + '</button>').join('') + '</div>' +
        '<div class="btn-row" style="align-items:center;margin:6px 0 2px"><div class="field" style="margin:0;flex:1"><span style="margin:0">Geräte</span></div><button class="btn small" data-act="now">So wie gerade</button></div>' +
        (devs.length ? '<div id="sc-list"></div>' : '<p class="help">Noch keine Geräte – füge zuerst welche hinzu.</p>'),
      foot: (orig ? '<button class="btn danger" data-act="del" aria-label="Szene löschen">' + ico('trash') + '</button>' : '') + '<button class="btn primary" data-act="save">Speichern</button>',
      acts: {
        icon: b => { sc.icon = b.dataset.i; $$('#sc-icons .chip', elSheet).forEach(x => x.classList.toggle('sel', x === b)); },
        t: b => { const d = byId(b.dataset.id); if (items.has(d.id)) items.delete(d.id); else items.set(d.id, fromState(d)); redraw(); },
        on: b => { const d = byId(b.dataset.id), it = items.get(d.id); it.on = true; if (d.caps.dim && !it.bri) it.bri = d.st.bri || 100; redraw(); },
        off: b => { items.get(b.dataset.id).on = false; redraw(); },
        col: b => { const it = items.get(b.dataset.id); delete it.color; delete it.ct; if (b.dataset.color) it.color = C.normHex(b.dataset.color); else it.ct = +b.dataset.ct; redraw(); },
        now: () => { if (!items.size) devs.filter(d => d.st.on).forEach(d => items.set(d.id, fromState(d))); else items.forEach((it, k) => { const d = byId(k); if (d) items.set(k, fromState(d)); }); redraw(); toast(items.size ? 'Aktueller Zustand übernommen' : 'Gerade ist nichts an'); },
        save: () => {
          const name = val('sc-name');
          if (!name) { setErr('Bitte gib der Szene einen Namen'); body().scrollTop = 0; return; }
          if (!items.size) { setErr('Wähle mindestens ein Gerät aus'); body().scrollTop = 0; return; }
          sc.name = name;
          sc.items = Array.from(items.values());
          if (orig) Object.assign(orig, sc);
          else { sc.id = uid(); S.scenes.push(sc); }
          saveNow(); closeSheet(); render();
          toast('Szene „' + name + '“ gespeichert');
        },
        del: async () => {
          const ok = await confirmSheet('Szene „' + sc.name + '“ löschen?', 'Die Geräte bleiben, nur die Szene verschwindet.', 'Löschen', () => openScene(id));
          if (!ok) return;
          S.scenes = S.scenes.filter(s => s !== orig);
          saveNow(); closeSheet(); render();
        }
      },
      onInput: e => {
        const t = e.target;
        if (t.classList.contains('slider') && t.dataset.id) {
          const it = items.get(t.dataset.id);
          it.bri = +t.value;
          t.style.setProperty('--p', t.value + '%');
          const small = t.closest('.scene-item').querySelector('.rt small');
          if (small) small.textContent = 'An · ' + t.value + ' %';
        }
      }
    });
    if (devs.length) redraw();
  }
  function sceneRgb(d, it) {
    if (it.color) return C.hexToRgb(it.color).join(',');
    if (it.ct) return C.kelvinToRgb(it.ct).join(',');
    return devRgb(d);
  }

  // ---------- Einstellungen ----------
  function openSettings() {
    const seg = (act, opts, cur) => '<div class="seg">' + opts.map(([v, n]) => '<button class="' + (String(cur) === String(v) ? 'sel' : '') + '" data-act="' + act + '" data-v="' + v + '">' + n + '</button>').join('') + '</div>';
    openSheet({
      title: 'Einstellungen',
      body: '<div class="field"><span>Design</span></div>' + seg('theme', [['system', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']], S.set.theme) +
        '<div class="field" style="margin-top:18px"><span>Zustand der Geräte abfragen</span></div>' + seg('every', EVERY.map(s => [s, 'alle ' + s + ' s']), S.set.every) +
        '<p class="help" style="margin-top:8px">Nur solange die App offen ist. Kürzer heißt: Änderungen von Schaltern an der Wand siehst du schneller.</p>' +
        '<div class="field" style="margin-top:18px"><span>Sicherung</span></div><div class="box">' +
        '<button class="opt" data-act="backup-share">' + ico('share') + '<span class="ot"><b>Backup teilen</b><small>Enthält auch Zugangsdaten – nur an dich selbst schicken</small></span></button>' +
        '<button class="opt" data-act="backup-copy">' + ico('copy') + '<span class="ot"><b>Backup kopieren</b></span></button>' +
        '<button class="opt" data-act="restore">' + ico('paste') + '<span class="ot"><b>Backup einfügen</b><small>Ersetzt alle Geräte und Szenen</small></span></button></div>' +
        '<div class="box"><button class="opt danger" data-act="reset">' + ico('trash') + '<span class="ot"><b>Alles löschen</b></span></button></div>' +
        '<p class="help" style="text-align:center;margin-top:18px">Zuhause ' + esc(A && A.version ? A.version() : '1.0') + ' · Alle Daten bleiben auf deinem Handy.<br>Die App spricht direkt mit deinen Geräten im WLAN – ohne Cloud.</p>',
      acts: {
        theme: b => { S.set.theme = b.dataset.v; applyTheme(); save(); openSettings(); },
        every: b => { S.set.every = +b.dataset.v; save(); pollSoon(); openSettings(); },
        'backup-share': () => { if (A && A.share) A.share(serialize(), 'Zuhause-Backup'); else if (copyText(serialize())) toast('Backup kopiert'); },
        'backup-copy': () => { if (copyText(serialize())) toast('Backup in die Zwischenablage kopiert'); },
        restore: () => openRestore(),
        reset: async () => {
          const ok = await confirmSheet('Wirklich alles löschen?', 'Alle Verbindungen, Geräte, Räume und Szenen werden aus der App gelöscht. Deine Geräte selbst bleiben unverändert.', 'Alles löschen', () => openSettings());
          if (!ok) return;
          const theme = S.set.theme;
          S = DEF();
          S.set.theme = theme;
          UI.tab = 'home'; UI.room = 'all';
          saveNow(); closeSheet(); render();
        }
      }
    });
  }

  function openRestore() {
    openSheet({
      title: 'Backup einfügen', back: () => openSettings(),
      body: '<div id="sh-msg" class="err" hidden></div><label class="field"><span>Backup-Text</span><textarea class="input" id="rs-text" style="height:140px" placeholder="{&quot;v&quot;:1,…}"></textarea></label>' +
        '<button class="btn small" data-act="paste">' + ico('paste') + 'Aus Zwischenablage einfügen</button>',
      foot: '<button class="btn primary" data-act="go">Wiederherstellen</button>',
      acts: {
        paste: async () => { $('#rs-text', elSheet).value = await readClipboard(); },
        go: () => {
          let j;
          try { j = JSON.parse(val('rs-text')); } catch (e) { j = null; }
          if (!j || !Array.isArray(j.devs) || !Array.isArray(j.conns)) { setErr('Das ist kein gültiges Backup von Zuhause'); return; }
          const raw = JSON.stringify(j);
          if (A) A.save('data', raw); else localStorage.setItem('zuhause', raw);
          load();
          applyTheme();
          UI.tab = 'home'; UI.room = 'all';
          closeSheet(); render(); pollSoon(300);
          toast('Backup wiederhergestellt: ' + S.devs.length + ' Geräte');
        }
      }
    });
  }

  // =====================================================================
  // Bedienung der Startseite
  // =====================================================================
  document.addEventListener('click', e => {
    if (e.target.closest('#sheet')) return;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    const d = b.dataset.id ? byId(b.dataset.id) : null;
    switch (a) {
      case 'tab': setTab(b.dataset.tab); break;
      case 'settings': openSettings(); break;
      case 'refresh': pollSoon(0); break;
      case 'scan': openScan(); break;
      case 'add': openAdd(); break;
      case 'demo': addDemo(); break;
      case 'dev': if (d) openDevice(d.id); break;
      case 'room-filter': UI.room = b.dataset.room; renderMain(); break;
      case 'room-power': {
        const devs = sectionDevs(b.dataset.room).filter(x => reachable(x) || x.st.on);
        const anyOn = devs.some(x => x.st.on);
        haptic();
        const n = switchMany(devs, !anyOn);
        if (!n && !anyOn) toast('Nichts zu schalten');
        break;
      }
      case 'all-off': {
        haptic();
        const n = switchMany(visible(), false);
        toast(n ? (n === 1 ? '1 Gerät ausgeschaltet' : n + ' Geräte ausgeschaltet') : 'Es ist schon alles aus');
        if (UI.tab === 'scenes') runFlash(b);
        break;
      }
      case 'lights-off': {
        haptic();
        const n = switchMany(visible().filter(x => isLight(x.kind)), false);
        toast(n ? n + (n === 1 ? ' Licht' : ' Lichter') + ' ausgeschaltet' : 'Alle Lichter sind schon aus');
        runFlash(b);
        break;
      }
      case 'lights-on': {
        haptic();
        const n = switchMany(visible().filter(x => isLight(x.kind) && reachable(x)), true);
        toast(n ? n + (n === 1 ? ' Licht' : ' Lichter') + ' eingeschaltet' : 'Alle Lichter sind schon an');
        runFlash(b);
        break;
      }
      case 'scene': { const sc = S.scenes.find(s => s.id === b.dataset.id); if (sc && !e.target.closest('.more')) runScene(sc, b.classList.contains('scene') ? b : null); break; }
      case 'scene-edit': e.stopPropagation(); openScene(b.dataset.id); break;
      case 'scene-new': openScene(null); break;
      case 'vis': if (d) { d.hidden = !d.hidden; save(); renderTop(); renderMain(); } break;
      case 'conn': openConnMenu(b.dataset.id); break;
      case 'rooms': openRooms(); break;
    }
  });
  function runFlash(el) { if (el && el.classList.contains('scene')) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } }

  // Kachel: tippen = schalten, waagerecht wischen = dimmen, lange drücken = Details
  let G = null;
  elMain.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = e.target.closest('.tile');
    if (!t || e.target.closest('.more')) return;
    const d = byId(t.dataset.id);
    if (!d) return;
    G = { t, d, id: e.pointerId, x: e.clientX, y: e.clientY, w: t.offsetWidth, mode: null, b0: d.st.on ? d.st.bri : 0, b: null };
    t.classList.add('press');
    G.timer = setTimeout(() => {
      if (G && !G.mode) { G.mode = 'long'; t.classList.remove('press'); haptic(); openDevice(d.id); }
    }, 520);
  });
  elMain.addEventListener('pointermove', e => {
    if (!G || e.pointerId !== G.id) return;
    const dx = e.clientX - G.x, dy = e.clientY - G.y;
    if (!G.mode) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3 && G.d.caps.dim) {
        G.mode = 'drag';
        G.x = e.clientX;
        clearTimeout(G.timer);
        G.t.classList.remove('press');
        G.t.classList.add('drag');
        try { G.t.setPointerCapture(G.id); } catch (err) { /* egal */ }
      } else if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        G.mode = 'none';
        clearTimeout(G.timer);
        G.t.classList.remove('press');
      }
    }
    if (G.mode === 'drag') {
      e.preventDefault();
      const b = clamp(Math.round(G.b0 + (e.clientX - G.x) / G.w * 120), 0, 100);
      if (b !== G.b) {
        if ((G.b === null || G.b === 0) !== (b === 0) || b === 100 || b === 0) haptic();
        G.b = b;
        command(G.d, b ? { bri: b } : { on: false });
      }
    }
  });
  function endGesture(e, cancel) {
    if (!G || (e && e.pointerId !== G.id)) return;
    clearTimeout(G.timer);
    G.t.classList.remove('press', 'drag');
    if (!G.mode && !cancel) { haptic(); toggle(G.d); }
    G = null;
  }
  elMain.addEventListener('pointerup', e => endGesture(e, false));
  elMain.addEventListener('pointercancel', e => endGesture(e, true));
  elMain.addEventListener('contextmenu', e => { if (e.target.closest('.tile')) e.preventDefault(); });
  elMain.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest('.tile');
    if (t && e.target === t) { e.preventDefault(); toggle(byId(t.dataset.id)); return; }
    const s = e.target.closest('.scene[role="button"]');
    if (s && e.target === s) { e.preventDefault(); s.click(); }
  });

  // =====================================================================
  // Design, Hinweise, Lebenszyklus
  // =====================================================================
  function systemDark() {
    if (A && A.isDark) return A.isDark();
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function applyTheme() {
    const dark = S.set.theme === 'dark' || (S.set.theme === 'system' && systemDark());
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (A && A.setDark) A.setDark(dark);
  }

  let toastT = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 2800);
  }

  window.Z = {
    native(id, json) {
      const f = pend.get(id);
      if (!f) return;
      pend.delete(id);
      let v = null;
      try { v = JSON.parse(json); } catch (e) { v = null; }
      f(v);
    },
    back() {
      if (sh.open) { if (sh.back) sh.back(); else closeSheet(); return true; }
      if (UI.tab !== 'home') { setTab('home'); return true; }
      if (UI.room !== 'all') { UI.room = 'all'; renderMain(); return true; }
      return false;
    },
    pause() { paused = true; clearTimeout(pollT); saveNow(); },
    resume() { paused = false; pollSoon(100); },
    systemTheme() { applyTheme(); }
  };

  document.addEventListener('visibilitychange', () => { if (document.hidden) window.Z.pause(); else window.Z.resume(); });
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
  }

  load();
  applyTheme();
  render();
  pollSoon(300);
})();
