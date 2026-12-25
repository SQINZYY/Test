/*
 * Spielt YouTube, Musik, Videos und Radio ab: auf dem Fernseher, im Player am PC und am Handy.
 * Absichtlich in altem JavaScript geschrieben: Browser in Fernsehern sind oft viele Jahre alt.
 */
(function () {
  'use strict';
  var ytLaedt = null;
  function ladeYoutube(fertig) {
    if (window.YT && window.YT.Player) return fertig(true);
    if (ytLaedt) return ytLaedt.push(fertig);
    ytLaedt = [fertig];
    var ende = function (gut) { var l = ytLaedt; ytLaedt = null; if (l) l.forEach(function (f) { f(gut); }); };
    window.onYouTubeIframeAPIReady = function () { ende(true); };
    var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = function () { s.parentNode.removeChild(s); ende(false); }; document.head.appendChild(s);
    setTimeout(function () { if (ytLaedt) ende(!!(window.YT && window.YT.Player)); }, 15000);
  }
  /** feld: Element für das Bild. melde(stand): wird bei jeder Änderung und alle 4 Sekunden gerufen. brauchtTipp(an): Browser verlangt einen Klick */
  function Spieler(feld, melde, brauchtTipp) {
    var ich = this, was = null, yt = null, ytBereit = false, m = null, laut = 100, stumm = false, wartet = false, uhr = null, nr = 0;
    try { laut = +localStorage.getItem('laut') || 100; } catch (e) { /* ohne Merken */ }
    function stand(mehr) {
      if (!was) return; var s = { playing: false, title: was.titel, artist: was.kanal || '', img: was.bild || '', pos: 0, dur: was.dauer || 0, vol: laut, mute: stumm, live: !!was.live };
      try {
        if (yt && ytBereit) { var z = yt.getPlayerState(); s.playing = z === 1 || z === 3; s.pos = yt.getCurrentTime() || 0; s.dur = yt.getDuration() || s.dur; } else if (m) { s.playing = !m.paused && !m.ended; s.pos = m.currentTime || 0; if (isFinite(m.duration)) s.dur = m.duration; }
      } catch (e) { /* Player baut sich gerade auf */ }
      ich.letzter = s; for (var k in mehr || {}) s[k] = mehr[k]; melde(s);
    }
    function tipp(an) { if (wartet !== an) { wartet = an; if (brauchtTipp) brauchtTipp(an); } }
    function weg() { clearInterval(uhr); nr++; tipp(false); if (yt) { try { yt.destroy(); } catch (e) { /* schon weg */ } yt = null; ytBereit = false; } if (m) { m.onended = m.onerror = null; m.pause(); m.removeAttribute('src'); try { m.load(); } catch (e) { /* egal */ } m = null; } feld.innerHTML = ''; }
    function spieleYoutube(w, meine) {
      var ziel = document.createElement('div'); feld.appendChild(ziel);
      ladeYoutube(function (gut) {
        if (meine !== nr) return; if (!gut) return stand({ fehler: 'netz' });
        var gestartet = false;
        yt = new window.YT.Player(ziel, {
          width: '100%', height: '100%', videoId: w.id, playerVars: { autoplay: 1, controls: 1, rel: 0, playsinline: 1, hl: 'de', iv_load_policy: 3, start: Math.floor(w.pos || 0), origin: location.origin },
          events: {
            onReady: function () { if (meine !== nr) return; ytBereit = true; yt.setVolume(laut); if (stumm) yt.mute(); yt.playVideo(); setTimeout(function () { if (meine === nr && !gestartet) { var z = yt.getPlayerState(); if (z !== 1 && z !== 3 && z !== 0) tipp(true); } }, 4000); },
            onStateChange: function (e) { if (meine !== nr) return; if (e.data === 1) { gestartet = true; tipp(false); } if (e.data === 0) stand({ playing: false, zuEnde: true }); else stand(); },
            onError: function (e) { if (meine !== nr) return; stand({ playing: false, fehler: [100, 101, 150, 153].indexOf(e.data) >= 0 ? 'gesperrt' : 'fehler', code: e.data }); }
          }
        });
      });
    }
    function spieleDatei(w, meine) {
      var video = /^video/.test(w.mime || ''); m = document.createElement(video ? 'video' : 'audio'); m.autoplay = true; m.controls = video; m.setAttribute('playsinline', '');
      if (!video) { var b = document.createElement('div'); b.className = 'hoerbild'; if (w.bild) { var i = new Image(); i.src = w.bild; i.onerror = function () { i.style.display = 'none'; }; b.appendChild(i); } var t = document.createElement('strong'); t.textContent = w.titel; b.appendChild(t); if (w.kanal) { var k = document.createElement('span'); k.textContent = w.kanal; b.appendChild(k); } feld.appendChild(b); }
      feld.appendChild(m); m.volume = laut / 100; m.muted = stumm; m.src = w.url;
      m.onloadedmetadata = function () { if (w.pos > 3 && isFinite(m.duration)) m.currentTime = w.pos; }; m.onplay = m.onpause = m.onseeked = function () { if (meine === nr) stand(); }; m.onplaying = function () { tipp(false); }; m.onended = function () { if (meine === nr) stand({ playing: false, zuEnde: true }); }; m.onerror = function () { if (meine === nr) stand({ playing: false, fehler: 'fehler' }); };
      var p = m.play(); if (p && p.catch) p.catch(function (e) { if (meine === nr && e.name === 'NotAllowedError') tipp(true); });
    }
    ich.spiele = function (w) { weg(); was = w; if (w.art === 'youtube') spieleYoutube(w, nr); else spieleDatei(w, nr); stand({ playing: true, pos: w.pos || 0 }); uhr = setInterval(function () { stand(); }, 4000); };
    ich.stop = function () { weg(); was = null; ich.letzter = null; };
    ich.play = function () { tipp(false); if (yt && ytBereit) yt.playVideo(); else if (m) { var p = m.play(); if (p && p.catch) p.catch(function () { tipp(true); }); } };
    ich.pause = function () { if (yt && ytBereit) yt.pauseVideo(); else if (m) m.pause(); };
    ich.toggle = function () { if (ich.letzter && ich.letzter.playing && !wartet) ich.pause(); else ich.play(); };
    ich.seek = function (s) { if (yt && ytBereit) yt.seekTo(Math.max(0, s), true); else if (m && isFinite(m.duration)) m.currentTime = Math.max(0, Math.min(m.duration, s)); setTimeout(function () { stand(); }, 300); };
    ich.spring = function (d) { ich.seek(((ich.letzter || {}).pos || 0) + d); };
    ich.vol = function (v) { laut = Math.max(0, Math.min(100, v)); try { localStorage.setItem('laut', laut); } catch (e) { /* egal */ } if (yt && ytBereit) yt.setVolume(laut); if (m) m.volume = laut / 100; if (laut && stumm) ich.mute(false); stand(); };
    ich.mute = function (an) { stumm = !!an; if (yt && ytBereit) { if (stumm) yt.mute(); else yt.unMute(); } if (m) m.muted = stumm; stand(); };
    ich.spielt = function () { return was; };
    ich.wartet = function () { return wartet; };
    /** Befehl der Zentrale ausführen */
    ich.tu = function (n) {
      if (n.tun === 'spiele') ich.spiele(n.was); else if (n.tun === 'stop') ich.stop(); else if (n.tun === 'sage') ich.sage(n.text); else if (n.tun === 'prev') ich.seek(0); else if (n.tun === 'next') stand({ playing: false, zuEnde: true }); else if (ich[n.tun]) ich[n.tun](n.wert);
    };
    /** Durchsage: laufende Musik leiser, vorlesen, wieder lauter */
    ich.sage = function (text) {
      if (ich.zeige) ich.zeige(text); var alt = laut, leise = function (v) { if (yt && ytBereit) yt.setVolume(v); if (m) m.volume = v / 100; };
      if (!('speechSynthesis' in window)) return; leise(Math.min(alt, 15)); var u = new SpeechSynthesisUtterance(text), fertig = false, zurueck = function () { if (!fertig) { fertig = true; leise(alt); } }; u.lang = 'de-DE';
      var st = speechSynthesis.getVoices().filter(function (v) { return /^de/i.test(v.lang); }); if (st.length) u.voice = st.filter(function (v) { return /natural|online|google/i.test(v.name); })[0] || st[0]; u.onend = u.onerror = zurueck; setTimeout(zurueck, 15000); speechSynthesis.speak(u);
    };
  }
  window.Spieler = Spieler;
})();
