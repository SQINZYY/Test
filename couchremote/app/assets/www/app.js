'use strict';
/* CouchRemote – Oberfläche. Spricht über die Java-Brücke "Android" mit dem PC-Teil. */
(function () {
  const $ = (id) => document.getElementById(id);
  const B = window.Android;
  const LS = window.localStorage;

  // ------------------------------------------------------------------ Brücke
  let seq = 0;
  const pending = {};
  window.__cb = function (id, status, text) {
    const f = pending[id];
    if (f) {
      delete pending[id];
      f({ status: status, text: text });
    }
  };
  function bridge(fn) {
    const args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function (resolve) {
      const id = ++seq;
      pending[id] = resolve;
      B[fn].apply(B, [id].concat(args));
    });
  }
  function parse(t) {
    try { return t ? JSON.parse(t) : null; } catch (e) { return null; }
  }
  async function api(method, path, body, timeout) {
    const r = await bridge('request', method, path, body ? JSON.stringify(body) : '', timeout || 6000);
    return { status: r.status, json: parse(r.text) || {} };
  }

  // ------------------------------------------------------------------ Zustand
  const S = {
    server: parse(B.getServer()) || {},
    st: null,
    at: 0,
    online: null,
    fails: 0,
    tab: 'remote',
    paused: false,
    dragging: false,
    volDragging: false,
    volUntil: 0,
    prefs: Object.assign({ seekStep: 10, introDefault: 85, haptics: true }, parse(LS.getItem('cr.prefs')) || {}),
    history: parse(LS.getItem('cr.history')) || [],
    recognizing: false,
    lastEventAt: 0,
    keysHintShown: false,
    profiles: [],
    editingId: null,
    skipFormFor: null,
  };
  const native = Object.assign({ volumeKeys: true, notification: false, keepScreenOn: false, version: '' }, parse(B.getSettings()) || {});

  function savePrefs() { LS.setItem('cr.prefs', JSON.stringify(S.prefs)); }
  function savedPins() { return parse(LS.getItem('cr.pins')) || {}; }
  function savePin(pc, pin) {
    const all = savedPins();
    all[pc.id || pc.host] = pin;
    LS.setItem('cr.pins', JSON.stringify(all));
  }

  // ------------------------------------------------------------------ Hilfen
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(sec) {
    if (sec == null || !isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const ss = (s < 10 ? '0' : '') + s;
    if (h > 0) return h + ':' + (m < 10 ? '0' : '') + m + ':' + ss;
    return m + ':' + ss;
  }
  function parseTime(text) {
    text = String(text || '').trim().replace(',', '.');
    if (!text || text === '–' || text === '-') return null;
    const parts = text.split(':').map(Number);
    if (parts.some(function (p) { return !isFinite(p) || p < 0; })) return NaN;
    let v = 0;
    parts.forEach(function (p) { v = v * 60 + p; });
    return v;
  }
  function haptic(ms) {
    if (S.prefs.haptics) B.vibrate(ms || 12);
  }
  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function svg(name, cls) {
    return '<svg class="i ' + (cls || '') + '"><use href="#i-' + name + '"/></svg>';
  }
  function timeAgo(ts) {
    const d = (Date.now() - ts) / 1000;
    if (d < 60) return 'gerade';
    if (d < 3600) return 'vor ' + Math.floor(d / 60) + ' min';
    if (d < 86400) return 'vor ' + Math.floor(d / 3600) + ' h';
    const date = new Date(ts);
    return date.getDate() + '.' + (date.getMonth() + 1) + '.';
  }

  // ------------------------------------------------------------------ Blatt
  let sheetOnClose = null;
  function openSheet(html, onClose) {
    $('sheetCard').innerHTML = html;
    $('sheet').classList.remove('hidden');
    $('sheet').setAttribute('aria-hidden', 'false');
    sheetOnClose = onClose || null;
    $('sheetCard').scrollTop = 0;
  }
  function closeSheet() {
    if ($('sheet').classList.contains('hidden')) return false;
    $('sheet').classList.add('hidden');
    $('sheet').setAttribute('aria-hidden', 'true');
    const f = sheetOnClose;
    sheetOnClose = null;
    if (f) f();
    return true;
  }
  $('sheetBack').addEventListener('click', closeSheet);
  function sheetOpen() { return !$('sheet').classList.contains('hidden'); }

  // ================================================================== Verbinden
  let scanning = false;

  function showConnect() {
    stopPolling();
    $('main').classList.add('hidden');
    $('connect').classList.remove('hidden');
    scan();
  }

  async function scan() {
    if (scanning) return;
    scanning = true;
    $('scanState').classList.remove('hidden');
    $('scanState').innerHTML = '<span class="spinner"></span>Suche nach PCs …';
    const r = await bridge('discover', true);
    scanning = false;
    const list = parse(r.text) || [];
    renderPcList(list);
    if (list.length) {
      $('scanState').classList.add('hidden');
    } else {
      $('scanState').innerHTML = 'Kein PC gefunden. Läuft CouchRemote auf dem PC und sind beide im selben WLAN? Sonst unten die IP-Adresse eingeben.';
    }
  }

  function renderPcList(list) {
    const box = $('pcList');
    box.innerHTML = '';
    list.forEach(function (pc) {
      const b = document.createElement('button');
      b.className = 'pc-item';
      b.innerHTML = svg('pc') + '<span><b>' + esc(pc.name || pc.host) + '</b><small>' + esc(pc.host) + '</small></span><span class="go">›</span>';
      b.addEventListener('click', function () { choosePc(pc); });
      box.appendChild(b);
    });
  }

  async function choosePc(pc) {
    pc.port = pc.port || 8765;
    const known = savedPins()[pc.id || pc.host];
    if (known && (await tryConnect(pc, known)) === true) return;
    if (pc.pinRequired === false && (await tryConnect(pc, '')) === true) return;
    askPin(pc);
  }

  async function tryConnect(pc, pin) {
    const r = await bridge('testConnection', pc.host, pc.port || 8765, pin);
    if (r.status === 200) {
      const st = parse(r.text) || {};
      B.setServer(pc.host, pc.port || 8765, pin, st.name || pc.name || pc.host, pc.id || '');
      savePin(pc, pin);
      S.server = parse(B.getServer()) || {};
      closeSheet();
      showMain();
      if (st.ok) applyState(st);
      return true;
    }
    return r.status;
  }

  function askPin(pc, message) {
    openSheet(
      '<h2>PIN eingeben</h2>' +
      '<p class="hint">' + esc(message || 'Die 4-stellige PIN steht im Fenster von CouchRemote auf „' + (pc.name || pc.host) + '“.') + '</p>' +
      '<input id="pinInput" class="pin-input" type="text" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="••••">' +
      '<p id="pinError" class="pin-error"></p>' +
      '<button id="pinOk" class="btn primary block">Verbinden</button>'
    );
    const input = $('pinInput');
    setTimeout(function () { input.focus(); }, 150);
    async function submit() {
      const pin = input.value.replace(/\D/g, '');
      if (pin.length !== 4) {
        $('pinError').textContent = 'Bitte 4 Ziffern eingeben.';
        return;
      }
      $('pinError').textContent = 'Verbinde …';
      const res = await tryConnect(pc, pin);
      if (res === true) return;
      input.value = '';
      $('pinError').textContent = res === 401 ? 'PIN falsch – bitte nochmal.'
        : res === 429 ? 'Zu viele Versuche. Bitte eine Minute warten.'
          : 'PC nicht erreichbar. Läuft CouchRemote dort noch?';
      haptic(40);
    }
    input.addEventListener('input', function () {
      input.value = input.value.replace(/\D/g, '').slice(0, 4);
      if (input.value.length === 4) submit();
    });
    $('pinOk').addEventListener('click', submit);
  }

  $('btnRescan').addEventListener('click', scan);
  $('ipForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    let text = $('ipInput').value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!text) return;
    let port = 8765;
    const m = text.match(/^(.*):(\d+)$/);
    if (m && m[1].indexOf(':') < 0) {
      text = m[1];
      port = parseInt(m[2], 10);
    }
    toast('Verbinde mit ' + text + ' …');
    const r = await bridge('hello', text, port);
    const hello = parse(r.text);
    if (r.status === 200 && hello) {
      choosePc(hello);
    } else {
      toast('Unter ' + text + ' antwortet kein CouchRemote.');
    }
  });

  // ================================================================== Hauptansicht
  let pollTimer = null, tickTimer = null, polling = false;

  function showMain() {
    $('connect').classList.add('hidden');
    $('main').classList.remove('hidden');
    $('pcName').textContent = S.server.name || S.server.host || 'PC';
    renderMore();
    startPolling();
  }

  function startPolling() {
    stopPolling();
    poll();
    pollTimer = setInterval(poll, 1000);
    tickTimer = setInterval(tick, 250);
  }
  function stopPolling() {
    clearInterval(pollTimer);
    clearInterval(tickTimer);
    pollTimer = tickTimer = null;
  }

  async function poll() {
    if (S.paused || polling || !S.server.host) return;
    polling = true;
    const r = await api('GET', '/api/state', null, 4000);
    polling = false;
    if (r.status === 200 && r.json.ok) {
      S.fails = 0;
      setOnline(true);
      applyState(r.json);
    } else if (r.status === 401) {
      stopPolling();
      askPin(S.server, 'Die PIN auf dem PC hat sich geändert. Bitte die neue PIN eingeben.');
    } else {
      S.fails++;
      if (S.fails >= 2) setOnline(false);
    }
  }

  function setOnline(on) {
    if (S.online === on) return;
    S.online = on;
    $('dot').className = 'dot ' + (on ? 'on' : 'off');
    $('offline').classList.toggle('hidden', on);
  }

  function applyState(st) {
    S.st = st;
    S.at = performance.now();
    render();
    const ev = st.skip && st.skip.event;
    if (ev && ev.at !== S.lastEventAt) {
      if (S.lastEventAt !== 0 || (st.serverTime || Date.now()) - ev.at < 5000) toast(ev.text);
      S.lastEventAt = ev.at;
    }
  }

  function media() { return S.st && S.st.media; }

  function currentPos() {
    const m = media();
    if (!m) return 0;
    let p = m.position;
    if (m.status === 'playing') p += (performance.now() - S.at) / 1000 * (m.rate || 1);
    if (m.duration > 0) p = Math.min(p, m.duration);
    return Math.max(0, p);
  }

  let lastThumb = null;
  function render() {
    const st = S.st;
    if (!st) return;
    const m = st.media;
    const sessions = st.sessions || [];
    $('sessionApp').textContent = m ? m.app : (sessions.length ? 'Auswählen' : 'Nichts aktiv');
    $('sessionChip').querySelector('.caret').style.display = sessions.length > 1 || st.selected ? '' : 'none';

    if (!m) {
      $('title').textContent = 'Am PC läuft gerade nichts';
      $('subtitle').textContent = 'Starte ein Video oder Musik am PC.';
    } else {
      $('title').textContent = m.title || m.app;
      const sub = [m.artist, m.album].filter(Boolean).join(' · ');
      $('subtitle').textContent = sub ? sub + ' · ' + m.app : m.app;
    }
    const thumb = m && m.thumb ? m.thumb : null;
    if (thumb !== lastThumb) {
      lastThumb = thumb;
      if (thumb) {
        const url = B.thumbUrl(thumb);
        $('artImg').src = url;
        $('artBlur').style.backgroundImage = 'url("' + url + '")';
      } else {
        $('artImg').removeAttribute('src');
        $('artBlur').style.backgroundImage = '';
      }
      showArt(false);
    }
    const isMusic = m && m.type === 'music';
    $('art').classList.toggle('square', !!isMusic);
    $('artFallback').innerHTML = svg(isMusic ? 'music' : 'video');
    $('typeBadge').classList.toggle('hidden', !m || m.type === 'unknown');
    $('typeBadge').textContent = isMusic ? 'Musik' : 'Video';

    const playing = m && m.status === 'playing';
    $('playIcon').innerHTML = '<use href="#i-' + (playing ? 'pause' : 'play') + '"/>';
    $('btnPrev').disabled = !!m && !m.canPrev;
    $('btnNext').disabled = !!m && !m.canNext;
    $('seek').disabled = !m || !m.canSeek;
    $('stepBack').textContent = S.prefs.seekStep;
    $('stepFwd').textContent = S.prefs.seekStep;

    const v = st.volume;
    if (v && !S.volDragging && performance.now() > S.volUntil) setVolumeUi(v.level, v.muted);
    $('btnMute').disabled = !v;
    $('vol').disabled = !v;

    renderSkipBanner();
    tick();
    if (S.tab === 'skip') renderSkip();
    if (S.recognizing) renderLevel();
  }

  function showArt(on) {
    $('artImg').classList.toggle('hidden', !on);
    $('artFallback').classList.toggle('hidden', on);
  }
  $('artImg').addEventListener('load', function () { if ($('artImg').getAttribute('src')) showArt(true); });
  $('artImg').addEventListener('error', function () {
    showArt(false);
    $('artBlur').style.backgroundImage = '';
  });

  function setVolumeUi(level, muted) {
    const pct = Math.round(level * 100);
    $('vol').value = pct;
    $('vol').style.setProperty('--p', pct + '%');
    $('volPct').textContent = muted ? 'aus' : pct;
    $('volIcon').innerHTML = '<use href="#i-' + (muted || pct === 0 ? 'mute' : 'vol') + '"/>';
  }

  function renderSkipBanner() {
    const sk = S.st && S.st.skip;
    const banner = $('skipBanner');
    if (!sk || !media() || (!sk.inIntro && !sk.inCredits)) {
      banner.classList.add('hidden');
      return;
    }
    const p = sk.profile || {};
    banner.dataset.what = sk.inIntro ? 'intro' : 'credits';
    $('skipBannerText').textContent = sk.inIntro ? 'Intro überspringen'
      : (p.creditsAction === 'end' ? 'Abspann überspringen' : 'Abspann überspringen · nächste Folge');
    banner.classList.remove('hidden');
  }

  function tick() {
    const m = media();
    const pos = currentPos();
    if (!S.dragging) {
      const dur = m ? m.duration : 0;
      const permille = dur > 0 ? Math.round(pos / dur * 1000) : 0;
      $('seek').value = permille;
      $('seek').style.setProperty('--p', permille / 10 + '%');
      $('tPos').textContent = fmt(pos);
      $('tDur').textContent = dur > 0 ? '-' + fmt(dur - pos) : (m ? '–:–' : '0:00');
    }
    const nowText = fmt(pos);
    document.querySelectorAll('.nowpos').forEach(function (e) { e.textContent = nowText; });
  }

  // ------------------------------------------------------------------ Befehle
  async function control(body, timeout) {
    haptic();
    const r = await api('POST', '/api/control', body, timeout || 8000);
    if (r.status === 200) {
      if (r.json.state) applyState(r.json.state);
      if (!r.json.ok && r.json.error) toast(r.json.error);
      if (r.json.via === 'keys' && body.action !== 'key' && !S.keysHintShown) {
        S.keysHintShown = true;
        toast('Über die Tastatur gesteuert – das Player-Fenster muss am PC vorne sein');
      }
    } else if (r.status === 0) {
      toast('PC nicht erreichbar');
    } else if (r.json && r.json.error) {
      toast(r.json.error);
    }
    return r;
  }

  function seekBy(seconds) {
    const m = media();
    if (m && m.canSeek) {
      m.position = Math.max(0, currentPos() + seconds);
      S.at = performance.now();
      tick();
    }
    control({ action: 'seekBy', seconds: seconds });
  }

  $('btnPlay').addEventListener('click', function () {
    const m = media();
    if (m) {
      m.position = currentPos();
      S.at = performance.now();
      m.status = m.status === 'playing' ? 'paused' : 'playing';
      render();
    }
    control({ action: 'toggle' });
  });
  $('btnBack').addEventListener('click', function () { seekBy(-S.prefs.seekStep); });
  $('btnFwd').addEventListener('click', function () { seekBy(S.prefs.seekStep); });
  $('btnPrev').addEventListener('click', function () { control({ action: 'previous' }); });
  $('btnNext').addEventListener('click', function () { control({ action: 'next' }); });
  document.querySelectorAll('[data-seek]').forEach(function (b) {
    b.addEventListener('click', function () { seekBy(parseFloat(b.dataset.seek)); });
  });
  $('btnFullscreen').addEventListener('click', function () { control({ action: 'key', key: 'f' }); });

  async function skip(what) {
    haptic(20);
    const r = await api('POST', '/api/skip', { what: what, defaultSeconds: S.prefs.introDefault }, 8000);
    if (r.status === 200) {
      if (r.json.state) applyState(r.json.state);
      toast(r.json.message || (r.json.ok ? 'Übersprungen' : 'Ging nicht'));
    } else {
      toast('PC nicht erreichbar');
    }
  }
  $('btnIntro').addEventListener('click', function () { skip('intro'); });
  $('btnCredits').addEventListener('click', function () { skip('credits'); });
  $('skipBanner').addEventListener('click', function () { skip($('skipBanner').dataset.what || 'intro'); });

  // Zeitleiste
  const seek = $('seek');
  function seekTarget() {
    const m = media();
    return m && m.duration > 0 ? seek.value / 1000 * m.duration : 0;
  }
  seek.addEventListener('input', function () {
    S.dragging = true;
    const t = seekTarget();
    const b = $('bubble');
    b.textContent = fmt(t);
    b.classList.remove('hidden');
    b.style.left = (seek.value / 10) + '%';
    seek.style.setProperty('--p', seek.value / 10 + '%');
    $('tPos').textContent = fmt(t);
  });
  seek.addEventListener('change', function () {
    const t = seekTarget();
    $('bubble').classList.add('hidden');
    const m = media();
    if (m) {
      m.position = t;
      S.at = performance.now();
    }
    S.dragging = false;
    control({ action: 'seek', position: Math.round(t * 10) / 10 });
  });

  // Lautstärke
  let volSendTimer = null;
  const vol = $('vol');
  vol.addEventListener('input', function () {
    S.volDragging = true;
    const pct = parseInt(vol.value, 10);
    setVolumeUi(pct / 100, false);
    if (!volSendTimer) {
      volSendTimer = setTimeout(function () {
        volSendTimer = null;
        api('POST', '/api/control', { action: 'volume', level: parseInt(vol.value, 10) / 100 });
      }, 120);
    }
  });
  vol.addEventListener('change', function () {
    S.volDragging = false;
    S.volUntil = performance.now() + 1500;
    control({ action: 'volume', level: parseInt(vol.value, 10) / 100 });
  });
  $('btnMute').addEventListener('click', function () {
    S.volUntil = performance.now() + 1200;
    const v = S.st && S.st.volume;
    if (v) setVolumeUi(v.level, !v.muted);
    control({ action: 'mute' });
  });
  window.onVolumeKey = function (dir) {
    const v = S.st && S.st.volume;
    if (!v) return;
    v.level = Math.max(0, Math.min(1, v.level + dir * 0.04));
    if (dir > 0) v.muted = false;
    S.volUntil = performance.now() + 1500;
    setVolumeUi(v.level, v.muted);
  };

  // Wiedergabe wählen
  $('sessionChip').addEventListener('click', function () {
    const st = S.st;
    if (!st) return;
    const list = st.sessions || [];
    let html = '<h2>Was soll gesteuert werden?</h2><div class="sheet-list">';
    html += '<button class="sheet-item ' + (!st.selected ? 'on' : '') + '" data-id=""><span class="txt"><b>Automatisch</b><small>Was gerade läuft</small></span></button>';
    list.forEach(function (s) {
      const statusText = { playing: 'läuft', paused: 'pausiert', stopped: 'gestoppt' }[s.status] || s.status;
      html += '<button class="sheet-item ' + (st.selected === s.id ? 'on' : '') + '" data-id="' + esc(s.id) + '"><span class="txt"><b>' +
        esc(s.app) + '</b><small>' + esc(s.title || '–') + '</small></span><span class="st ' + esc(s.status) + '">' + esc(statusText) + '</span></button>';
    });
    if (!list.length) html += '<p class="empty">Am PC läuft gerade nichts, das Windows meldet.</p>';
    html += '</div>';
    openSheet(html);
    $('sheetCard').querySelectorAll('[data-id]').forEach(function (b) {
      b.addEventListener('click', function () {
        closeSheet();
        control({ action: 'select', id: b.dataset.id || null });
      });
    });
  });

  $('pcChip').addEventListener('click', function () {
    openSheet(
      '<h2>' + esc(S.server.name || 'PC') + '</h2>' +
      '<p class="hint">' + esc(S.server.host + ':' + S.server.port) + ' · ' + (S.online ? 'verbunden' : 'nicht erreichbar') + '</p>' +
      '<div class="btn-row"><button id="shSwitch" class="btn">Anderen PC wählen</button><button id="shDisc" class="btn danger">Trennen</button></div>'
    );
    $('shSwitch').addEventListener('click', function () { closeSheet(); showConnect(); });
    $('shDisc').addEventListener('click', disconnect);
  });

  function disconnect() {
    closeSheet();
    B.clearServer();
    S.server = {};
    S.st = null;
    S.online = null;
    showConnect();
  }

  // ================================================================== Song-Erkennung
  function setListening(on) {
    $('btnListen').classList.toggle('listening', on);
    $('listenText').textContent = on ? 'Hört am PC mit …' : 'Tippen, um zu erkennen, was gerade am PC läuft – auch Musik in Videos, Serien und Filmen.';
  }

  function renderLevel() {
    const el = $('levelBar');
    if (el) el.style.width = Math.round(((S.st && S.st.level) || 0) * 100) + '%';
  }

  let fastPoll = null;
  async function recognize() {
    if (S.recognizing) {
      showListeningSheet();
      return;
    }
    if (S.st && S.st.recognitionAvailable === false) {
      toast('Die Song-Erkennung ist auf diesem PC nicht verfügbar');
      return;
    }
    S.recognizing = true;
    haptic(25);
    setListening(true);
    showListeningSheet();
    fastPoll = setInterval(poll, 500);
    const r = await api('POST', '/api/recognize', null, 45000);
    clearInterval(fastPoll);
    S.recognizing = false;
    setListening(false);
    if (r.status === 200 && r.json.ok && r.json.song) {
      const song = r.json.song;
      song.at = Date.now();
      S.history = [song].concat(S.history.filter(function (h) {
        return !(h.title === song.title && h.artist === song.artist && Date.now() - h.at < 600000);
      })).slice(0, 100);
      LS.setItem('cr.history', JSON.stringify(S.history));
      renderHistory();
      haptic(40);
      showSong(song);
    } else {
      showRecognizeFailed(r.status === 0 ? 'Der PC ist nicht erreichbar.' : (r.json.error || 'Kein Song erkannt.'));
    }
  }

  function showListeningSheet() {
    openSheet(
      '<div class="listening-big"><div class="listen-btn listening"><span class="ring r1"></span><span class="ring r2"></span><span class="ring r3"></span>' + svg('music') + '</div>' +
      '<h2 style="margin-top:26px">Hört am PC mit …</h2><p class="hint">Meist dauert es 4–11 Sekunden.</p>' +
      '<div class="level"><div id="levelBar"></div></div></div>'
    );
    renderLevel();
  }

  function showRecognizeFailed(message) {
    openSheet(
      '<h2>Nicht erkannt</h2><p class="hint">' + esc(message) + '</p>' +
      '<p class="hint">Tipps: Läuft am PC gerade Musik? Bei Gesprächen oder sehr leiser Musik klappt es oft nicht. Es funktioniert auch mit Kopfhörern.</p>' +
      '<div class="btn-row"><button id="reAgain" class="btn primary">Nochmal</button><button id="reShazam" class="btn">Mit Handy-Mikrofon</button></div>'
    );
    $('reAgain').addEventListener('click', function () { closeSheet(); recognize(); });
    $('reShazam').addEventListener('click', function () { closeSheet(); B.openShazam(); });
  }

  function songQuery(s) { return (s.artist ? s.artist + ' ' : '') + s.title; }

  function showSong(s) {
    const cover = s.coverUrl
      ? '<img class="big-cover" src="' + esc(s.coverUrl) + '" alt="">'
      : '<div class="big-cover ph">' + svg('music') + '</div>';
    const info = [s.album, s.year, s.genre].filter(Boolean).join(' · ');
    const q = encodeURIComponent(songQuery(s));
    const links = [
      ['spotify', 'Spotify', s.spotifyUrl && s.spotifyUrl.indexOf('http') === 0 ? s.spotifyUrl : 'https://open.spotify.com/search/' + q],
      ['youtube', 'YouTube', s.youTubeUrl || 'https://www.youtube.com/results?search_query=' + q],
    ];
    if (s.appleMusicUrl) links.push(['apple', 'Apple Music', s.appleMusicUrl]);
    if (s.shazamUrl) links.push(['shazam', 'Shazam', s.shazamUrl]);
    let html = '<div class="result">' + cover + '<h2>' + esc(s.title) + '</h2><p class="artist">' + esc(s.artist) + '</p>' +
      (info ? '<p class="info">' + esc(info) + '</p>' : '') + '<div class="links">';
    links.forEach(function (l, i) {
      html += '<button class="' + l[0] + '" data-link="' + i + '">' + esc(l[1]) + '</button>';
    });
    html += '<button id="songCopy">Kopieren</button><button id="songShare">Teilen</button></div></div>';
    openSheet(html);
    $('sheetCard').querySelectorAll('[data-link]').forEach(function (b) {
      b.addEventListener('click', function () { B.openUrl(links[parseInt(b.dataset.link, 10)][2]); });
    });
    $('songCopy').addEventListener('click', function () { B.copy(s.artist + ' – ' + s.title); toast('Kopiert'); });
    $('songShare').addEventListener('click', function () {
      B.share(s.artist + ' – ' + s.title + (s.shazamUrl ? '\n' + s.shazamUrl : ''));
    });
  }

  function renderHistory() {
    const box = $('history');
    if (!S.history.length) {
      box.innerHTML = '<p class="empty">Noch keine Songs erkannt.</p>';
      $('btnClearHistory').classList.add('hidden');
      return;
    }
    $('btnClearHistory').classList.remove('hidden');
    box.innerHTML = '';
    S.history.forEach(function (s) {
      const b = document.createElement('button');
      b.className = 'song';
      b.innerHTML = (s.coverUrl ? '<img class="cover" loading="lazy" src="' + esc(s.coverUrl) + '" alt="">' : '<span class="cover">' + svg('music') + '</span>') +
        '<span class="txt"><b>' + esc(s.title) + '</b><small>' + esc(s.artist) + '</small></span><span class="when">' + esc(timeAgo(s.at || Date.now())) + '</span>';
      b.addEventListener('click', function () { showSong(s); });
      box.appendChild(b);
    });
  }

  $('btnRecognize').addEventListener('click', recognize);
  $('btnListen').addEventListener('click', recognize);
  $('btnClearHistory').addEventListener('click', function () {
    openSheet('<h2>Verlauf leeren?</h2><p class="hint">Alle erkannten Songs werden aus der Liste entfernt.</p>' +
      '<div class="btn-row"><button id="hcNo" class="btn">Abbrechen</button><button id="hcYes" class="btn danger">Leeren</button></div>');
    $('hcNo').addEventListener('click', closeSheet);
    $('hcYes').addEventListener('click', function () {
      S.history = [];
      LS.setItem('cr.history', '[]');
      renderHistory();
      closeSheet();
    });
  });

  // ================================================================== Intro & Abspann
  function currentProfile() {
    // Die Profil-Liste ist nach dem Speichern aktueller als der letzte PC-Zustand
    const live = S.st && S.st.skip ? S.st.skip.profile : null;
    const id = S.editingId || (live ? live.id : null);
    if (!id) return null;
    const p = S.profiles.find(function (x) { return x.id === id; });
    return p || (live && live.id === id ? live : null);
  }

  function isEditing(el) { return document.activeElement === el; }

  function renderSkip() {
    const st = S.st;
    const sk = st && st.skip;
    const m = media();
    $('skNow').textContent = m ? (m.title || m.app) : 'Am PC läuft gerade nichts';
    const p = currentProfile();
    const key = p ? 'p:' + p.id : 'g:' + (sk ? sk.series : '');
    if (S.skipFormFor !== key) {
      S.skipFormFor = key;
      if (!isEditing($('skName'))) $('skName').value = p ? p.name : (sk ? sk.series : '');
      if (!isEditing($('skMatch'))) $('skMatch').value = p ? p.match : (sk ? sk.series : '');
      fillProfileForm(p);
    }
    $('skProfileCard').classList.toggle('hidden', !p);
    document.querySelectorAll('.mark').forEach(function (b) { b.disabled = !m; });
    renderProfileList();
  }

  function fillProfileForm(p) {
    if (!p) return;
    $('skProfileName').textContent = p.name;
    $('skIntroStart').value = p.introStart != null ? fmt(p.introStart) : (p.introEnd != null ? '0:00' : '');
    $('skIntroEnd').value = p.introEnd != null ? fmt(p.introEnd) : '';
    $('skCredits').value = p.creditsLength != null ? fmt(p.creditsLength) : '';
    $('skAutoIntro').checked = !!p.autoSkipIntro;
    $('skAutoCredits').checked = !!p.autoSkipCredits;
    setSeg($('skCreditsAction'), p.creditsAction || 'next');
  }

  function setSeg(seg, value) {
    seg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', String(b.dataset.v) === String(value)); });
  }

  async function loadProfiles() {
    const r = await api('GET', '/api/profiles');
    if (r.status === 200 && r.json.profiles) {
      S.profiles = r.json.profiles;
      renderProfileList();
    }
  }

  function describe(p) {
    const parts = [];
    if (p.introEnd != null) parts.push('Intro ' + fmt(p.introStart || 0) + '–' + fmt(p.introEnd));
    if (p.creditsLength != null) parts.push('Abspann ' + fmt(p.creditsLength));
    return parts.join(' · ') || 'noch keine Zeiten';
  }

  function renderProfileList() {
    const box = $('profiles');
    const activeId = S.st && S.st.skip && S.st.skip.profile ? S.st.skip.profile.id : null;
    if (!S.profiles.length) {
      box.innerHTML = '<p class="empty">Noch keine Serie gespeichert.</p>';
      return;
    }
    box.innerHTML = '';
    S.profiles.forEach(function (p) {
      const b = document.createElement('button');
      b.className = 'profile';
      const auto = p.autoSkipIntro || p.autoSkipCredits;
      b.innerHTML = '<span class="txt"><b>' + esc(p.name) + '</b><small>' + esc(describe(p)) + (auto ? ' · automatisch' : '') + '</small></span>' +
        (p.id === activeId ? '<span class="tag">läuft</span>' : '');
      b.addEventListener('click', function () {
        S.editingId = p.id;
        S.skipFormFor = null;
        renderSkip();
        $('tab-skip').scrollTop = 0;
      });
      box.appendChild(b);
    });
  }

  document.querySelectorAll('.mark').forEach(function (b) {
    b.addEventListener('click', async function () {
      haptic(20);
      const what = b.dataset.mark;
      const pos = currentPos();
      const r = await api('POST', '/api/profiles/mark', { what: what, position: Math.round(pos * 10) / 10, name: $('skName').value.trim(), match: $('skMatch').value.trim() });
      if (r.status === 200 && r.json.ok) {
        S.editingId = null;
        S.skipFormFor = null;
        if (r.json.profile) upsertProfile(r.json.profile);
        if (r.json.state) applyState(r.json.state);
        const label = { introStart: 'Intro-Anfang', introEnd: 'Intro-Ende', creditsStart: 'Abspann-Beginn' }[what];
        toast(label + ' gespeichert (' + fmt(pos) + ')');
        loadProfiles().then(renderSkip);
      } else {
        toast(r.json.error || 'Konnte nicht speichern');
      }
    });
  });

  function upsertProfile(p) {
    const i = S.profiles.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) S.profiles[i] = p;
    else S.profiles.push(p);
  }

  async function saveProfile(p, quiet) {
    const r = await api('POST', '/api/profiles/save', { profile: p });
    if (r.status === 200 && r.json.ok) {
      if (r.json.profile) upsertProfile(r.json.profile);
      if (!quiet) toast('Gespeichert');
      await loadProfiles();
      await poll();
      return true;
    }
    toast(r.json.error || 'Konnte nicht speichern');
    return false;
  }

  function formProfile() {
    const p = Object.assign({}, currentProfile());
    p.name = $('skName').value.trim() || p.name;
    p.match = $('skMatch').value.trim() || p.match;
    const is = parseTime($('skIntroStart').value), ie = parseTime($('skIntroEnd').value), cl = parseTime($('skCredits').value);
    if ([is, ie, cl].some(function (v) { return v !== null && isNaN(v); })) {
      toast('Zeiten bitte als Minuten:Sekunden eingeben, z. B. 1:25');
      return null;
    }
    if (ie !== null && is !== null && ie <= is) {
      toast('Das Intro-Ende muss nach dem Anfang liegen');
      return null;
    }
    p.introStart = is;
    p.introEnd = ie;
    p.creditsLength = cl;
    p.autoSkipIntro = $('skAutoIntro').checked;
    p.autoSkipCredits = $('skAutoCredits').checked;
    const on = $('skCreditsAction').querySelector('.on');
    p.creditsAction = on ? on.dataset.v : 'next';
    return p;
  }

  $('skSave').addEventListener('click', function () {
    const p = formProfile();
    if (p && p.id) saveProfile(p).then(function () { S.skipFormFor = null; renderSkip(); });
  });
  ['skAutoIntro', 'skAutoCredits'].forEach(function (id) {
    $(id).addEventListener('change', function () {
      const p = formProfile();
      if (p && p.id) saveProfile(p, true).then(function () { toast($(id).checked ? 'Automatisch an' : 'Automatisch aus'); });
    });
  });
  $('skCreditsAction').querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () {
      setSeg($('skCreditsAction'), b.dataset.v);
      const p = formProfile();
      if (p && p.id) saveProfile(p, true);
    });
  });
  $('skDelete').addEventListener('click', function () {
    const p = currentProfile();
    if (!p) return;
    openSheet('<h2>„' + esc(p.name) + '“ löschen?</h2><p class="hint">Die gespeicherten Intro- und Abspann-Zeiten gehen verloren.</p>' +
      '<div class="btn-row"><button id="pdNo" class="btn">Abbrechen</button><button id="pdYes" class="btn danger">Löschen</button></div>');
    $('pdNo').addEventListener('click', closeSheet);
    $('pdYes').addEventListener('click', async function () {
      closeSheet();
      await api('POST', '/api/profiles/delete', { id: p.id });
      S.editingId = null;
      S.skipFormFor = null;
      await loadProfiles();
      await poll();
      renderSkip();
      toast('Gelöscht');
    });
  });
  setSeg($('introDefault'), S.prefs.introDefault);
  $('introDefault').querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () {
      S.prefs.introDefault = parseInt(b.dataset.v, 10);
      savePrefs();
      setSeg($('introDefault'), S.prefs.introDefault);
    });
  });

  // ================================================================== Mehr
  function renderMore() {
    $('moreServer').textContent = (S.server.name || '–') + (S.server.host ? '  (' + S.server.host + ')' : '');
    setSeg($('seekStep'), S.prefs.seekStep);
    $('setVolumeKeys').checked = !!native.volumeKeys;
    $('setNotification').checked = !!native.notification;
    $('setKeepOn').checked = !!native.keepScreenOn;
    $('setHaptics').checked = !!S.prefs.haptics;
    $('about').textContent = 'CouchRemote ' + (native.version || '') + (S.st && S.st.version ? ' · PC-Teil ' + S.st.version : '');
  }
  document.querySelectorAll('[data-key]').forEach(function (b) {
    b.addEventListener('click', function () { control({ action: 'key', key: b.dataset.key }); });
  });
  $('seekStep').querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () {
      S.prefs.seekStep = parseInt(b.dataset.v, 10);
      savePrefs();
      renderMore();
      render();
    });
  });
  [['setVolumeKeys', 'volumeKeys'], ['setNotification', 'notification'], ['setKeepOn', 'keepScreenOn']].forEach(function (pair) {
    $(pair[0]).addEventListener('change', function () {
      native[pair[1]] = $(pair[0]).checked;
      B.setSetting(pair[1], $(pair[0]).checked);
    });
  });
  $('setHaptics').addEventListener('change', function () {
    S.prefs.haptics = $('setHaptics').checked;
    savePrefs();
  });
  $('btnSwitchPc').addEventListener('click', showConnect);
  $('btnDisconnect').addEventListener('click', disconnect);

  // ================================================================== Tabs & Lebenszyklus
  function switchTab(name) {
    S.tab = name;
    document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === name); });
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.id === 'tab-' + name); });
    if (name === 'skip') {
      S.skipFormFor = null;
      renderSkip();
      loadProfiles();
    }
    if (name === 'songs') renderHistory();
    if (name === 'more') renderMore();
  }
  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.addEventListener('click', function () { switchTab(b.dataset.tab); });
  });

  window.onBack = function () {
    if (closeSheet()) return true;
    if (!$('main').classList.contains('hidden') && S.tab !== 'remote') {
      switchTab('remote');
      return true;
    }
    if (!$('connect').classList.contains('hidden') && S.server.host) {
      showMain();
      return true;
    }
    return false;
  };
  window.onAppPause = function () { S.paused = true; };
  window.onAppResume = function () {
    S.paused = false;
    native.notification = (parse(B.getSettings()) || native).notification;
    if (!$('main').classList.contains('hidden')) poll();
  };

  // Für Tests
  window.CouchRemote = { S: S, switchTab: switchTab, showSong: showSong, recognize: recognize, poll: poll, sheetOpen: sheetOpen };

  renderHistory();
  if (S.server.host) showMain();
  else showConnect();
})();
