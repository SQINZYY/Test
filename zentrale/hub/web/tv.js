/* Die Zentrale auf dem Fernseher und der Player am PC (/spieler). Auf Android-Fernsehern läuft sie auch ganz ohne PC und Handy.
   Altes JavaScript, damit es auch auf Fernsehern von 2017 läuft. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); }, B = document.body, nurPlayer = location.pathname === '/spieler', S = { geraete: [], stand: {}, szenen: [], favoriten: [], zuletzt: [], einstellungen: {} };
  var ws = null, ich = null, wetter = null, reihe = 0, spalten = [0, 0, 0], schlafUhr, infoUhr, sp;
  var zwei = function (n) { return (n < 10 ? '0' : '') + n; }, zeit = function (s) { s = Math.max(0, Math.round(s || 0)); var h = Math.floor(s / 3600); return (h ? h + ':' + zwei(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + zwei(s % 60); };
  function frag(art, name, daten, fertig) { var x = new XMLHttpRequest(); x.open(art, '/api/' + name); x.timeout = 60000; x.onload = function () { var j = {}; try { j = JSON.parse(x.responseText); } catch (e) { /* leer */ } if (fertig) fertig(j); if (j.fehler && art === 'POST') hinweis(j.fehler); }; x.onerror = x.ontimeout = function () { if (fertig) fertig(null); }; x.send(daten ? JSON.stringify(daten) : null); }

  // ---------- Anmelden ----------
  function start() {
    frag('GET', 'info', null, function (i) { if (!i) return setTimeout(start, 4000); if (i.angemeldet) { $('#anmelden').hidden = true; return verbinde(); } if (nurPlayer) return; anfragen(); });
  }
  function anfragen() {
    frag('POST', 'anfragen', { art: 'tv', name: /SMART-?TV|Tizen|Web0S|webOS|AFT|BRAVIA|TV/i.test(navigator.userAgent) ? 'Fernseher' : 'Bildschirm' }, function (r) {
      if (!r || !r.id) return setTimeout(anfragen, 6000);
      var a = $('#anmelden'); a.hidden = false; a.innerHTML = '<p>Öffne die Zentrale am Handy oder PC und tipp auf „Zulassen“, wenn dort diese Zahl steht:</p><b>' + r.code + '</b>';
      var u = setInterval(function () { frag('GET', 'anfrageStand?id=' + r.id, null, function (s) { if (!s) return; if (s.ok) { clearInterval(u); a.hidden = true; verbinde(); } else if (s.weg) { clearInterval(u); anfragen(); } }); }, 1500);
    });
  }
  function verbinde() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = function () { ws.send(JSON.stringify({ typ: 'schirm', tv: !nurPlayer, tab: 'tv' })); if (sp.letzter) melde(sp.letzter); if (!wetter) holeWetter(); };
    ws.onclose = function () { setTimeout(start, 2500); };
    ws.onmessage = function (e) {
      var n = JSON.parse(e.data), k;
      if (n.typ === 'alles' || n.typ === 'neu') { for (k in n) if (k !== 'typ') S[k] = n[k]; male(); } else if (n.typ === 'schirm') ich = n.id; else if (n.typ === 'hinweis') hinweis(n.text);
      else if (n.typ === 'spieler') { sp.tu(n); if (n.tun === 'spiele') { $('#player').hidden = false; $('#player').className = n.was.art === 'youtube' || /^video/.test(n.was.mime || '') ? '' : 'ton'; zeigeInfo(); try { history.pushState({ spielt: 1 }, ''); } catch (f) { /* egal */ } } if (n.tun === 'stop') zu(); }
    };
  }
  function holeWetter() { frag('POST', 'wetter', {}, function (r) { if (r && r.wetter) { wetter = r.wetter; male(); } }); }

  // ---------- Abspielen ----------
  function melde(s) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ typ: 'spielstand', playing: s.playing, title: s.title, artist: s.artist, img: s.img, pos: s.pos, dur: s.dur, vol: s.vol, mute: s.mute, live: s.live, zuEnde: s.zuEnde, fehler: s.fehler, code: s.code })); var i = $('#info'); i.querySelector('strong').textContent = s.title || ''; i.querySelector('span').textContent = s.artist || ''; i.querySelector('i').style.width = (s.dur ? Math.min(100, s.pos / s.dur * 100) : 0) + '%'; i.querySelector('em').textContent = s.dur ? zeit(s.pos) + ' / ' + zeit(s.dur) : s.live ? 'Live' : ''; if (!s.playing) B.classList.add('zeigt'); else zeigeInfo(true); }
  function zeigeInfo(nurAus) { if (!nurAus) B.classList.add('zeigt'); clearTimeout(infoUhr); infoUhr = setTimeout(function () { if (sp.letzter && sp.letzter.playing) B.classList.remove('zeigt'); }, 4500); }
  function zu() { sp.stop(); $('#player').hidden = true; B.classList.remove('zeigt', 'tipp'); }
  function beende() { zu(); if (ich) frag('POST', 'befehl', { id: 'schirm/' + ich, name: 'stop' }); }
  sp = new window.Spieler($('#bild'), melde, function (an) { B.classList.toggle('tipp', an); });
  sp.zeige = function (t) { var d = $('#durchsage'); d.textContent = t; d.hidden = false; setTimeout(function () { d.hidden = true; }, Math.max(6000, t.length * 110)); };
  window.addEventListener('popstate', function () { if (!$('#player').hidden) beende(); });
  $('#schutz').onclick = function () { sp.toggle(); zeigeInfo(); };

  // ---------- Einrichten mit der Fernbedienung (nur, wenn die Zentrale auf diesem Fernseher selbst läuft) ----------
  var menue = null, app = /ZentraleApp\/[2-9]/.test(navigator.userAgent); function selbst() { return S.ich && S.ich.lokal && S.einstellungen.wo === 'tv'; }
  function zeigeMenue(m) { menue = m; m.i = m.i || 0; maleMenue(); }
  function maleMenue() { var e = $('#menue'); e.hidden = !menue; if (!menue) { e.innerHTML = ''; return; } e.innerHTML = '<h1>' + sicher(menue.titel) + '</h1>' + (menue.html || '') + '<ul>' + menue.punkte.map(function (p, i) { return '<li data-m="' + i + '" class="' + (i === menue.i ? 'da' : '') + '">' + sicher(p.t) + (p.u ? '<small>' + sicher(p.u) + '</small>' : '') + '</li>'; }).join('') + '</ul>'; var a = e.querySelector('li.da'); if (a) e.scrollTop = Math.max(0, a.offsetTop - window.innerHeight * 0.6); }
  var fertig = { t: 'Fertig', f: function () { menue = null; maleMenue(); wach(); } };
  function sucheGeraete() {
    zeigeMenue({ titel: 'Ich suche im WLAN', html: '<p>Das dauert etwa 15 Sekunden. Schalte Lampen und Lautsprecher ein.</p><div class="laeuft"><i></i></div>', punkte: [] }); var meins = menue;
    frag('POST', 'suchen', {}, function (r) {
      if (menue !== meins) return; var l = (r && r.funde) || [];
      zeigeMenue({ titel: l.length ? 'Gefunden' : 'Nichts gefunden', html: l.length ? '<p>Mit OK verbinden.</p>' : '<p>Sind die Geräte an und im selben WLAN wie der Fernseher?</p>', punkte: l.map(function (f) {
        var hand = f.typ === 'ha' || f.typ === 'hue', p = { t: f.name || f.art, u: f.art + (f.schon ? ' · Verbunden' : hand ? ' · Das richtest du am Handy ein, siehe „Handy dazuholen“' : ''), f: function () {
          if (f.schon || hand || p.an) return; p.an = true; p.u = f.typ === 'samsung' || f.typ === 'lg' ? 'Verbinde … Schau auf das Gerät und wähle „Zulassen“' : 'Verbinde …'; maleMenue();
          frag('POST', 'verbinde', f, function (a) { p.an = false; f.schon = !!(a && a.ok); p.u = f.schon ? 'Verbunden' : (a && a.fehler) || 'Das hat nicht geklappt. Noch einmal mit OK.'; if (menue && menue.punkte.indexOf(p) >= 0) maleMenue(); });
        } }; return p;
      }).concat([{ t: 'Noch einmal suchen', f: sucheGeraete }, fertig]) });
    });
  }
  function handyDazu() {
    var z = S.zugang || {}, a = (S.einstellungen.adresse || '').replace('http://', ''); zeigeMenue({ titel: 'Handy dazuholen', html: '<div class="qr"></div><p>Halte die Kamera deines Handys auf den Code. Oder öffne dort im Browser <b>' + sicher(a) + '</b> und gib die PIN <b>' + sicher(z.pin) + '</b> ein.</p><p>Danach steuerst du alles vom Handy aus, suchst dort Songs und Videos und richtest Szenen ein.</p>', punkte: [fertig] });
    var x = new XMLHttpRequest(); x.open('POST', '/api/qr'); x.onload = function () { var q = $('#menue .qr'); if (q && /^<svg/.test(x.responseText)) { menue.html = menue.html.replace('<div class="qr"></div>', '<div class="qr">' + x.responseText + '</div>'); maleMenue(); } }; x.send('{}');
  }
  var TUN = { suchen: ['Geräte suchen', sucheGeraete], handy: ['Handy dazuholen', handyDazu], pc: ['PC verbinden', function () { location.href = 'zentrale-app://pc'; }] };
  function maleZurueck() { if (!$('#durchsage').hidden) { $('#durchsage').hidden = true; return true; } if (!$('#player').hidden) { beende(); return true; } if (menue) { menue = null; maleMenue(); wach(); return true; } return false; }
  window.zentraleZurueck = maleZurueck;

  // ---------- Startseite ----------
  var hinweisUhr; function hinweis(t) { var h = $('#hinweis'); h.textContent = t; h.hidden = false; clearTimeout(hinweisUhr); hinweisUhr = setTimeout(function () { h.hidden = true; }, 6000); }
  function tick() {
    var d = new Date(), u = $('#uhr'); u.querySelector('b').textContent = zwei(d.getHours()) + ':' + zwei(d.getMinutes()); u.querySelector('span').textContent = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'][d.getDay()] + ', ' + d.getDate() + '. ' + ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][d.getMonth()];
    // Die Uhr wandert ein wenig, damit sich auf OLED-Fernsehern nichts einbrennt
    u.style.marginLeft = (d.getMinutes() % 7) * 0.35 + 'vw'; u.style.marginTop = (d.getMinutes() % 5) * 0.3 + 'vw';
  }
  function dinge() {
    var licht = S.geraete.filter(function (g) { return !g.versteckt && !g.caps.nurAbspielen && g.typ !== 'pc' && g.typ !== 'alexa' && g.typ !== 'schirm' && g.kind !== 'tv'; }), schon = {}, filme = S.favoriten.concat(S.zuletzt).filter(function (w) { var k = w.id || w.url; if (schon[k] || w.art === 'seite') return false; schon[k] = 1; return true; });
    return [S.szenen.slice(0, 8).map(function (s) { return { s: s }; }).concat(licht.slice(0, 16).map(function (g) { return { g: g }; })), filme.slice(0, 16).map(function (w) { return { w: w }; }), selbst() ? ['suchen', 'handy'].concat(app ? ['pc'] : []).map(function (t) { return { t: t }; }) : []].filter(function (r) { return r.length; });
  }
  var alt = {}; function setze(id, h) { if (alt[id] !== h) { alt[id] = h; $(id).innerHTML = h; } }
  function sicher(t) { var d = document.createElement('i'); d.textContent = t == null ? '' : t; return d.innerHTML.replace(/"/g, '&quot;'); }
  function male() {
    if (nurPlayer) return; var R = window.Raum, l = S.geraete.filter(function (g) { return !g.versteckt; }).map(function (g) { var k, n = {}; for (k in g) n[k] = g[k]; n.st = S.stand[g.id] || { ok: false }; return n; }), std = new Date().getHours();
    setze('#raum', R.zeichne(l, { tag: wetter ? wetter.tag : std > 7 && std < 19, bild: wetter && wetter.bild }));
    if (wetter) setze('#wetter', '<b>' + wetter.grad + '°</b><p>' + sicher(wetter.text) + ', ' + sicher(wetter.ort) + '</p>' + (wetter.tage[1] ? '<p>Morgen ' + wetter.tage[1].min + '° bis ' + wetter.tage[1].max + '°</p>' : ''));
    var d = dinge(); reihe = Math.min(reihe, Math.max(0, d.length - 1));
    setze('#regale', d.map(function (r, y) { return '<div class="regal">' + r.map(function (x, i) {
      var da = y === reihe && i === (spalten[y] || 0) ? ' da' : '', p = ' data-y="' + y + '" data-x="' + i + '"';
      if (x.s) return '<div class="ding kachel' + da + '"' + p + ' style="background:' + sicher(R.zuHex(R.misch(R.ausHex(x.s.farbe || '#6d5a60'), [36, 28, 31], 0.6))) + '"><b>' + sicher(x.s.name) + '</b><small>Szene</small></div>';
      if (x.t) return '<div class="ding kachel tu' + da + '"' + p + '><b>' + TUN[x.t][0] + '</b><small>Einrichten</small></div>';
      if (x.w) return '<div class="ding film' + da + '"' + p + '>' + (x.w.bild ? '<img src="' + sicher(x.w.bild) + '" alt="">' : '<img alt="">') + '<b>' + sicher(x.w.titel) + '</b></div>';
      var s = S.stand[x.g.id] || {}, an = s.on && s.ok !== false, f = an && (x.g.caps.dim || x.g.caps.color) ? R.zuHex(R.misch(R.ausHex(R.farbe(s)), [255, 255, 255], 0.38)) : '';
      return '<div class="ding kachel' + (f ? ' hell' : '') + da + '"' + p + (f ? ' style="background:' + f + '"' : an ? ' style="background:#6b525a"' : '') + '><b>' + sicher(x.g.name) + '</b><small>' + (s.ok === false ? 'Nicht erreichbar' : an ? (x.g.caps.dim && s.bri ? s.bri + ' %' : 'An') : 'Aus') + '</small></div>';
    }).join('') + '</div>'; }).join('')); rolle();
  }
  function rolle() { var r = document.querySelectorAll('.regal'), i; for (i = 0; i < r.length; i++) { var a = r[i].children[spalten[i] || 0]; if (a) r[i].style.transform = 'translateX(' + -Math.max(0, a.offsetLeft - window.innerWidth * 0.3) + 'px)'; } }
  function wach() { B.classList.add('wach'); clearTimeout(schlafUhr); schlafUhr = setTimeout(function () { B.classList.remove('wach'); }, 45000); }
  function waehle(x) {
    if (!x) return; if (x.t) TUN[x.t][1](); else if (x.s) { hinweis(x.s.name); frag('POST', 'szene', { id: x.s.id }, function (r) { if (r && r.text) hinweis(r.text); }); } else if (x.w) frag('POST', 'spiele', { was: x.w, ziel: 'schirm/' + ich, art: 'video' }); else { var s = S.stand[x.g.id] || {}; frag('POST', 'setze', { id: x.g.id, on: !(s.on && s.ok !== false) }); }
  }
  document.addEventListener('click', function (e) { var a = e.target, m = e.target; if (menue) { while (m && !(m.getAttribute && m.getAttribute('data-m'))) m = m.parentNode; if (m) { menue.i = +m.getAttribute('data-m'); menue.punkte[menue.i].f(); } return; } while (a && !(a.getAttribute && a.getAttribute('data-y'))) a = a.parentNode; if (B.classList.contains('wach') && a) { reihe = +a.getAttribute('data-y'); spalten[reihe] = +a.getAttribute('data-x'); male(); waehle(dinge()[reihe][spalten[reihe]]); } wach(); });
  document.addEventListener('mousemove', function () { if ($('#player').hidden) wach(); else zeigeInfo(); });
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode, ok = k === 13 || k === 32, zurueck = k === 27 || k === 8 || k === 461 || k === 10009;
    if (!$('#durchsage').hidden && (ok || zurueck)) { $('#durchsage').hidden = true; e.preventDefault(); return; }
    if (!$('#player').hidden) {
      if (ok || k === 10252 || k === 179) sp.toggle(); else if (k === 415) sp.play(); else if (k === 19) sp.pause(); else if (k === 37 || k === 412) sp.spring(-10); else if (k === 39 || k === 417) sp.spring(10); else if (k === 38) sp.vol(Math.min(100, sp.letzter.vol + 5)); else if (k === 40) sp.vol(Math.max(0, sp.letzter.vol - 5)); else if (zurueck || k === 413) beende(); else return;
      e.preventDefault(); zeigeInfo(); return;
    }
    if (menue) { if (zurueck) maleZurueck(); else if (k === 38 || k === 40) { menue.i = Math.max(0, Math.min(menue.punkte.length - 1, menue.i + (k === 38 ? -1 : 1))); maleMenue(); } else if (ok && menue.punkte[menue.i]) menue.punkte[menue.i].f(); else return; e.preventDefault(); return; }
    if (nurPlayer) return; var d = dinge(), warWach = B.classList.contains('wach'); if (zurueck) { if (warWach) { B.classList.remove('wach'); e.preventDefault(); } return; }
    if (!d.length || !(ok || (k >= 37 && k <= 40))) return; e.preventDefault(); wach(); if (!warWach) return;
    var x = spalten[reihe] || 0; if (k === 37) spalten[reihe] = Math.max(0, x - 1); else if (k === 39) spalten[reihe] = Math.min(d[reihe].length - 1, x + 1); else if (k === 38) reihe = Math.max(0, reihe - 1); else if (k === 40) reihe = Math.min(d.length - 1, reihe + 1); else waehle(d[reihe][x]); male();
  });
  document.addEventListener('error', function (e) { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
  // Der eingebettete Player darf die Fernbedienung nicht wegfangen
  setInterval(function () { if (document.activeElement && document.activeElement.tagName === 'IFRAME') { document.activeElement.blur(); window.focus(); } }, 1000);
  if (nurPlayer) B.className = 'nur'; else { tick(); setInterval(tick, 5000); setInterval(holeWetter, 15 * 60e3); wach(); male(); }
  start();
})();
