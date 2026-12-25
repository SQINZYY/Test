/* Läuft auch auf alten Fernsehern: kein ?., ??, padStart, Zerlegen oder Vorgabewerte in Parametern.
 *
 * Das gezeichnete Zimmer: Lampen, Key Lights, Fernseher, PC und Echo leuchten so, wie die echten Geräte gerade eingestellt sind. */
(function () {
  'use strict';
  const kelvin = k => { const t = Math.min(10000, Math.max(1500, k)) / 100, z = v => Math.round(Math.min(255, Math.max(0, v))); return [t <= 66 ? 255 : z(329.7 * Math.pow(t - 60, -0.1332)), t <= 66 ? z(99.47 * Math.log(t) - 161.12) : z(288.12 * Math.pow(t - 60, -0.0755)), t >= 66 ? 255 : t <= 19 ? 0 : z(138.52 * Math.log(t - 10) - 305.04)]; };
  const zuHex = c => '#' + c.map(v => ('0' + Math.round(v).toString(16)).slice(-2)).join(''), ausHex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const misch = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  /** Farbe, in der ein Gerät leuchtet */
  const farbe = st => (st && st.color ? st.color : zuHex(kelvin((st && st.ct) || 3000)));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

  /** geraete: alle sichtbaren mit st · himmel: {tag, bild} */
  function zeichne(geraete, himmel) {
    const frei = [...geraete], nimm = f => { const i = frei.findIndex(f); return i < 0 ? null : frei.splice(i, 1)[0]; }, da = g => g && g.st && g.st.ok !== false, an = g => !!(da(g) && g.st.on);
    const tv = nimm(g => g.kind === 'tv' && !g.caps.nurAbspielen) || nimm(g => g.kind === 'tv'), pc = nimm(g => g.typ === 'pc'), echo = nimm(g => g.typ === 'alexa') || nimm(g => g.kind === 'speaker'), k1 = nimm(g => g.typ === 'keylight'), k2 = nimm(g => g.typ === 'keylight'), led = nimm(g => g.kind === 'strip'), hang = nimm(g => g.kind === 'light'), steh = nimm(g => g.kind === 'lamp') || nimm(g => g.kind === 'light');
    const knopf = (g, inhalt, name) => (g ? `<g role="button" tabindex="0" data-raum="${esc(g.id)}" aria-label="${esc(g.name)}, ${an(g) ? 'an' : 'aus'}">${inhalt}</g>` : `<g opacity=".55" aria-hidden="true" data-leer="${name}">${inhalt}</g>`);
    const schein = (g, x, y, r, st) => { if (!an(g)) return ''; const f = farbe(g.st), h = 0.35 + 0.65 * (g.st.bri || 100) / 100, id = 'g' + x + y; return `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${f}" stop-opacity="${(st * h).toFixed(2)}"/><stop offset=".45" stop-color="${f}" stop-opacity="${(st * h * 0.36).toFixed(2)}"/><stop offset="1" stop-color="${f}" stop-opacity="0"/></radialGradient></defs><circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id})" pointer-events="none"/>`; };
    // Wie hell und in welcher Farbe das Zimmer insgesamt ist
    const lichter = [led, hang, steh, k1, k2].filter(an); let raum = [38, 29, 33];
    if (lichter.length) { const s = lichter.reduce((a, g) => { const w = (g.st.bri || 100) / 100, c = ausHex(farbe(g.st)); return [a[0] + c[0] * w, a[1] + c[1] * w, a[2] + c[2] * w, a[3] + w]; }, [0, 0, 0, 0]); raum = misch(raum, s.slice(0, 3).map(v => v / s[3]), Math.min(0.3, 0.1 * s[3])); }
    const wand = zuHex(raum), wand2 = zuHex(misch(raum, [18, 13, 16], 0.42)), boden = zuHex(misch(raum, [58, 34, 26], 0.5)), boden2 = zuHex(misch(raum, [26, 16, 16], 0.72)), holz = zuHex(misch([92, 58, 42], raum, 0.4)), holz2 = zuHex(misch([62, 38, 30], raum, 0.4)), hol3 = zuHex(misch([128, 84, 58], raum, 0.35));
    const h = himmel || {}, tag = !!h.tag, trueb = h.bild && h.bild !== 'klar', oben = tag ? (trueb ? '#7f97a6' : '#4aa3df') : trueb ? '#2a3040' : '#1c2550', unten = tag ? (trueb ? '#b9c6cc' : '#b8e2f5') : trueb ? '#3c4253' : '#4b4a86';
    const nieder = h.bild === 'regen' || h.bild === 'gewitter' ? [0, 1, 2, 3, 4, 5, 6].map(i => `<path d="M${104 + i * 13} ${70 + (i * 37) % 50}l-5 16" stroke="#dcebf2" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/>`).join('') : h.bild === 'schnee' ? [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => `<circle cx="${102 + i * 10}" cy="${66 + (i * 41) % 74}" r="2.4" fill="#fff"/>`).join('') : '';
    const gestirn = tag ? (trueb ? '' : '<circle cx="164" cy="80" r="12" fill="#ffe27a"/>') : trueb ? '' : '<path d="M168 68a13 13 0 1 0 8 22a11 11 0 0 1-8-22z" fill="#f4ecd0"/><circle cx="112" cy="74" r="1.6" fill="#fff"/><circle cx="130" cy="98" r="1.3" fill="#fff"/><circle cx="146" cy="70" r="1.3" fill="#fff"/>';
    const tvSpielt = an(tv) && tv.st.title, bildlink = tvSpielt && /^https:\/\/i\.ytimg\.com\//.test(tv.st.img || '') ? tv.st.img : '';
    const keyl = (g, x, seite) => `<path d="M${x} 212V128" stroke="${holz2}" stroke-width="4"/><g transform="rotate(${seite * 7} ${x} 118)"><rect x="${x - 21}" y="100" width="42" height="30" rx="4" fill="#2b2528"/><rect x="${x - 18}" y="103" width="36" height="24" rx="2.5" fill="${an(g) ? zuHex(misch(ausHex(farbe(g.st)), [255, 255, 255], 0.35)) : '#4c4448'}"/></g>`;
    const pcAn = an(pc);
    return `<svg viewBox="0 0 800 340" preserveAspectRatio="xMidYMax meet" role="group" aria-label="Dein Zimmer">
<defs><linearGradient id="wand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${wand2}"/><stop offset="1" stop-color="${wand}"/></linearGradient><linearGradient id="boden" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${boden}"/><stop offset="1" stop-color="${boden2}"/></linearGradient><linearGradient id="himmel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${oben}"/><stop offset="1" stop-color="${unten}"/></linearGradient><linearGradient id="tvbild" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3f7bd9"/><stop offset=".55" stop-color="#6a4bc4"/><stop offset="1" stop-color="#d8587a"/></linearGradient><linearGradient id="pcbild" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2fa3a0"/><stop offset="1" stop-color="#2b4f9e"/></linearGradient><clipPath id="tvclip"><rect x="272" y="104" width="168" height="94" rx="2"/></clipPath></defs>
<rect x="-1600" y="-600" width="4000" height="601" fill="${wand2}"/><rect x="-1600" width="4000" height="270" fill="url(#wand)"/><rect x="-1600" y="264" width="4000" height="76" fill="url(#boden)"/><path d="M-1600 264H2400" stroke="${boden2}" stroke-width="5"/>
<g><rect x="92" y="54" width="100" height="104" rx="4" fill="${holz2}"/><rect x="98" y="60" width="88" height="92" fill="url(#himmel)"/>${gestirn}${nieder}<path d="M142 60v92M98 106h88" stroke="${holz2}" stroke-width="4"/><rect x="86" y="156" width="112" height="7" rx="2" fill="${hol3}"/></g>
<ellipse cx="350" cy="303" rx="190" ry="20" fill="${zuHex(misch(raum, [150, 74, 66], 0.42))}"/><ellipse cx="350" cy="301" rx="150" ry="13" fill="${zuHex(misch(raum, [198, 112, 86], 0.42))}"/>
${schein(led, 356, 150, 210, 0.85)}${schein(steh, 232, 120, 200, 0.75)}${schein(hang, 520, 96, 250, 0.7)}${schein(k1, 570, 116, 130, 0.7)}${schein(k2, 708, 116, 130, 0.7)}
${tvSpielt || an(tv) ? '<ellipse cx="356" cy="284" rx="150" ry="24" fill="#5b6fd0" opacity=".22"/>' : ''}
${led ? knopf(led, `<rect x="262" y="94" width="188" height="114" rx="8" fill="${an(led) ? farbe(led.st) : 'transparent'}" opacity="${an(led) ? 0.9 : 0}"/>`) : ''}
${knopf(tv, `<rect x="266" y="98" width="180" height="106" rx="5" fill="#141012"/><rect x="272" y="104" width="168" height="94" rx="2" fill="${an(tv) ? 'url(#tvbild)' : '#221b1f'}"/>${bildlink ? `<image href="${esc(bildlink)}" x="272" y="104" width="168" height="94" preserveAspectRatio="xMidYMid slice" clip-path="url(#tvclip)"/>` : an(tv) ? '' : '<path d="M272 104h70l-54 94h-16z" fill="#fff" opacity=".035"/>'}<path d="M330 204h52l8 10h-68z" fill="#141012"/>`, 'tv')}
<g><rect x="236" y="214" width="248" height="46" rx="4" fill="${holz}"/><rect x="236" y="214" width="248" height="7" rx="3" fill="${hol3}"/><path d="M318 222v36M402 222v36" stroke="${holz2}" stroke-width="3"/><path d="M252 260v10M468 260v10" stroke="${holz2}" stroke-width="6"/></g>
${knopf(echo, `<path d="M456 192a13 6 0 0 1 26 0v17a13 6 0 0 1-26 0z" fill="#3a3336"/><ellipse cx="469" cy="192" rx="13" ry="6" fill="#4d4549"/><ellipse cx="469" cy="192" rx="10" ry="4.2" fill="none" stroke="${echo && echo.st.playing ? '#43d6ff' : da(echo) ? '#2d6f86' : '#5a5155'}" stroke-width="2.4"/>`, 'echo')}
${knopf(steh, `<path d="M232 268V118" stroke="${holz2}" stroke-width="5"/><ellipse cx="232" cy="269" rx="24" ry="5" fill="${holz2}"/><path d="M212 84h40l15 42h-70z" fill="${an(steh) ? zuHex(misch(ausHex(farbe(steh.st)), [255, 255, 255], 0.3)) : '#5e5054'}"/>`, 'steh')}
${knopf(hang, `<path d="M520 -600V62" stroke="${holz2}" stroke-width="3"/><path d="M488 92a32 32 0 0 1 64 0z" fill="${hol3}"/><ellipse cx="520" cy="92" rx="32" ry="6" fill="${an(hang) ? zuHex(misch(ausHex(farbe(hang.st)), [255, 255, 255], 0.45)) : '#4a3f43'}"/>`, 'hang')}
<g><path d="M560 218v48M722 218v48" stroke="${holz2}" stroke-width="7"/><rect x="544" y="210" width="194" height="11" rx="3" fill="${hol3}"/><rect x="544" y="217" width="194" height="5" rx="2" fill="${holz2}"/></g>
${knopf(k1, keyl(k1, 570, -1), 'k1')}${knopf(k2, keyl(k2, 708, 1), 'k2')}
${knopf(pc, `<path d="M632 192h14l4 18h-22z" fill="#141012"/><rect x="595" y="134" width="88" height="58" rx="4" fill="#141012"/><rect x="599" y="138" width="80" height="48" rx="2" fill="${pcAn ? 'url(#pcbild)' : '#241d21'}"/>${pcAn ? '<path d="M606 146h30M606 153h44M606 160h24" stroke="#fff" stroke-opacity=".6" stroke-width="3" stroke-linecap="round"/>' : ''}`, 'pc')}
</svg>`;
  }
  window.Raum = { zeichne, farbe, misch, ausHex, zuHex, kelvin };
})();
