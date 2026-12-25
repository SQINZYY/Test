'use strict';
/*
 * Versteht deutsche Befehle: „Key Light auf 40 Prozent“, „spiel Blinding Lights auf dem Fernseher“, „in 20 Minuten alles aus“.
 *
 * verstehe(text, welt) → [{tun, …}] oder null, wenn der Satz nicht eindeutig ist.
 * welt: {geraete: [{id, name, aliase, room, kind, caps, st, typ}], szenen: [{id, name}], ziele: [{id, name, aliase, art}], standard: {tv, echo}}
 * Dieselbe Sprache nutzen Suchfeld, Mikrofon am Handy, Jarvis, Alexa, Stream Deck, Szenen und Automationen.
 */
const { color } = require('./treiber/zuhause-drivers.js');
const { BUCHSTABEN } = require('./util.js');

const ZAHLEN = { null: 0, ein: 1, eine: 1, einer: 1, eins: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, fünfzehn: 15, zwanzig: 20, fünfundzwanzig: 25, dreißig: 30, vierzig: 40, fünfundvierzig: 45, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90, hundert: 100 };
const FARBEN = {
  rot: '#ff1a1a', dunkelrot: '#c00000', orange: '#ff7a00', gelb: '#ffd000', grün: '#18e03c', mint: '#4dffb8', türkis: '#00e5d0', cyan: '#00d5ff', hellblau: '#5ab4ff', blau: '#1a4dff', lila: '#8a2be2', violett: '#8a2be2', pink: '#ff2fa0', rosa: '#ff7ab8', magenta: '#ff00c8'
};
const WEISS = { warmweiß: 2900, warm: 2900, gemütlich: 2700, neutralweiß: 4200, neutral: 4200, weiß: 4500, kaltweiß: 6500, kalt: 6500, tageslicht: 5600 };
const FUELL = /\b(bitte|mal|doch|eben|kurz|schnell|jetzt|sofort|einfach|gerade|endlich|gleich|noch|auch|ganz|danke|dann|mir|uns|meine[nmrs]?|unsere[nmrs]?|kannst du|könntest du|würdest du|ich (?:möchte|will|hätte gern)|hey|ok|okay|also)\b/g;

const LICHT = new Set(['light', 'lamp', 'strip']);
const schlicht = s => String(s || '').toLowerCase().normalize('NFC').replace(/ß/g, 'ß').replace(/[„“"'’!?;]/g, ' ').replace(/[,.:](?=\s|$)/g, ' ').replace(/(\d)\s*%/g, '$1 prozent').replace(/[-_/+]/g, ' ').replace(/\s+/g, ' ').trim();
const ohneFuellung = s => s.replace(FUELL, ' ').replace(/\s+/g, ' ').trim();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Muster für einen Namen: Leerzeichen sind egal („keylight“ = „key light“), Mehrzahl und Beugung am Ende auch */
const namensmuster = n => { const w = schlicht(n).replace(/\s/g, ''); return w ? new RegExp(`(?<![${BUCHSTABEN}])${[...w].map(esc).join('\\s?')}(?:e?[ns]|e)?(?![${BUCHSTABEN}])`, 'u') : null; };
const ZAHL = new RegExp(`(?<![${BUCHSTABEN}])(\\d{1,3})(?:[.,]\\d+)?(?![${BUCHSTABEN}])`);
const zahlIn = t => {
  const m = ZAHL.exec(t); if (m) return +m[1];
  for (const w of t.split(' ')) if (w in ZAHLEN && !/^eine?r?$/.test(w)) return ZAHLEN[w];
  if (/\b(hälfte|halb)\b/.test(t)) return 50;
  return null;
};
const zahlwort = s => (/^\d+$/.test(s) ? +s : ZAHLEN[s]);
const EINHEIT = { sekunde: 1, sekunden: 1, minute: 60, minuten: 60, min: 60, stunde: 3600, stunden: 3600 };

const gemerkteMuster = new Map();
const muster = n => { if (!gemerkteMuster.has(n)) { if (gemerkteMuster.size > 3000) gemerkteMuster.clear(); gemerkteMuster.set(n, namensmuster(n)); } return gemerkteMuster.get(n); };
const kommtVor = (t, name) => { const m = muster(name); const r = m && m.exec(t); return r ? { von: r.index, bis: r.index + r[0].length, laenge: r[0].length } : null; };

/** Alle Dinge, deren Name im Satz steckt. Längere Namen schlagen kürzere, die darin liegen. */
function nenne(t, liste) {
  const funde = [];
  for (const g of liste) {
    let best = null;
    for (const n of [g.name, ...(g.aliase || [])]) { const f = kommtVor(t, n); if (f && (!best || f.laenge > best.laenge)) best = f; }
    if (best) funde.push({ g, ...best });
  }
  return funde.filter(a => !funde.some(b => b !== a && b.von <= a.von && b.bis >= a.bis && b.laenge > a.laenge)).sort((a, b) => a.von - b.von);
}

/** Welche Geräte sind gemeint? → {geraete, rest, gruppe} */
function gemeint(t, welt) {
  const alle = welt.geraete, namen = nenne(t, alle);
  const ohne = f => f.reduceRight((s, x) => s.slice(0, x.von) + ' ' + s.slice(x.bis), t).replace(/\s+/g, ' ').trim();
  const raeume = [...new Set(alle.map(g => g.room).filter(Boolean))].map(name => ({ name })), raum = nenne(t, raeume)[0];
  const imRaum = g => !raum || g.room === raum.g.name;
  if (namen.length) {
    // „Key Lights“ oder „beide Key Lights“ meint alle, die so heißen
    if (/\b(alle|beide)\b/.test(t) || namen.some(f => /s$/.test(t.slice(f.von, f.bis)) && !/s$/.test(schlicht(f.g.name)))) {
      const stamm = schlicht(namen[0].g.name).replace(/\s?\d+$/, '').replace(/\s(links|rechts|oben|unten)$/, '');
      const mehr = alle.filter(g => schlicht(g.name).startsWith(stamm) && g.kind === namen[0].g.kind);
      if (mehr.length > 1) return { geraete: mehr, rest: ohne(namen), gruppe: true };
    }
    return { geraete: namen.map(f => f.g), rest: ohne(namen), gruppe: false };
  }
  const rest = raum ? (t.slice(0, raum.von) + ' ' + t.slice(raum.bis)).replace(/\b(im|in|in der|in dem|vom|von der)\s+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim() : t;
  const w = m => m.test(rest);
  const gruppe = (g, m) => ({ geraete: g, rest: rest.replace(m, ' ').replace(/\s+/g, ' ').trim(), gruppe: true });
  const KEY = /\b(key ?lights?|ring ?lights?|elgatos?)\b/, LAMPEN = /\b(lichter|licht|lichts|lampen?|beleuchtung)\b/;
  if (w(KEY)) { const g = alle.filter(x => x.typ === 'keylight' && imRaum(x)); if (g.length) return gruppe(g, KEY); }
  if (w(LAMPEN)) { const g = alle.filter(x => LICHT.has(x.kind) && imRaum(x)); if (g.length) return gruppe(g, LAMPEN); }
  const TV = /\b(fernseher|fernsehers|fernsehn?|tv|glotze)\b/;
  if (w(TV)) { const g = einTv(welt, imRaum); if (g) return gruppe([g], TV); }
  const PC = /\b(pc|computer|rechner|computers|rechners)\b/;
  if (w(PC)) { const g = alle.filter(x => x.kind === 'pc'); if (g.length) return gruppe(g, PC); }
  const ECHO = /\b(alexa|echo|echos)\b/;
  if (w(ECHO)) { const g = einEcho(welt); if (g) return gruppe([g], ECHO); }
  if (raum) return { geraete: alle.filter(g => g.room === raum.g.name && !(g.caps || {}).nurAbspielen), rest, gruppe: true, raum: raum.g.name };
  return { geraete: [], rest: t, gruppe: false };
}
const einTv = (welt, filter = () => true) => {
  const tvs = welt.geraete.filter(x => x.kind === 'tv' && filter(x));
  return tvs.find(x => x.id === (welt.standard || {}).tv) || tvs.find(x => !(x.caps || {}).nurAbspielen) || tvs[0];
};
const einEcho = welt => { const e = welt.geraete.filter(x => x.typ === 'alexa'); return e.find(x => x.id === (welt.standard || {}).echo) || e[0]; };
/** Was gerade läuft, sonst das übliche Gerät */
const amSpielen = welt => welt.geraete.find(g => g.st && g.st.playing && (g.caps || {}).media) || null;

/** Findet am Satzende, wo etwas abgespielt werden soll: „… auf dem Fernseher“ → {ziel, rest} */
function zielAmEnde(t, welt) {
  const re = /(?<=^|\s)(auf|am|an|im|in|bei|über|zum|via)\s+(?:(?:dem|den|der|das|die)\s+)?/g; let m; const stellen = [];
  while ((m = re.exec(t))) stellen.push([m.index, re.lastIndex]);
  for (const [von, bis] of stellen) {
    const ende = t.slice(bis).replace(/\s+(ab|laufen|an)$/, '').trim();
    if (!ende) continue;
    const ganz = z => [z.name, ...(z.aliase || [])].some(n => { const f = kommtVor(ende, n); return f && f.von === 0 && f.bis === ende.length; });
    let ziel = welt.ziele.find(ganz);
    if (!ziel && /^(fernseher|fernsehn?|tv|glotze)$/.test(ende)) { const g = einTv(welt); ziel = welt.ziele.find(z => z.id === (welt.standard || {}).tv) || (g && welt.ziele.find(z => z.id === g.id)) || welt.ziele.find(z => z.art === 'tv'); }
    if (!ziel && /^(pc|computer|rechner)$/.test(ende)) ziel = welt.ziele.find(z => z.art === 'pc');
    if (!ziel && /^(alexa|echo)$/.test(ende)) { const g = einEcho(welt); ziel = g && welt.ziele.find(z => z.id === g.id); }
    if (!ziel && /^(handy|smartphone|telefon)$/.test(ende)) ziel = welt.ziele.find(z => z.art === 'handy');
    if (!ziel && /^(diesem gerät|hier|dieses gerät)$/.test(ende)) ziel = { id: 'hier', name: 'diesem Gerät' };
    if (!ziel) { const g = welt.geraete.filter(x => x.room && kommtVor(ende, x.room) && welt.ziele.some(z => z.id === x.id)); if (g.length) ziel = welt.ziele.find(z => z.id === g[0].id); }
    if (ziel) return { ziel, rest: t.slice(0, von).trim() };
  }
  return { ziel: null, rest: t };
}

function licht(t, geraete) {
  const c = {}, zahl = zahlIn(t.replace(/\b\d{4}\s?(k|kelvin)\b/, ''));
  const kelvin = /\b(\d{4})\s?(k|kelvin)\b/.exec(t);
  if (kelvin) c.ct = +kelvin[1];
  const farbe = t.split(' ').find(w => FARBEN[w.replace(/e[nsr]?$/, '')] || FARBEN[w]); if (farbe) c.color = FARBEN[farbe] || FARBEN[farbe.replace(/e[nsr]?$/, '')];
  const weiss = t.split(' ').find(w => WEISS[w]); if (weiss && !c.color && !c.ct) c.ct = WEISS[weiss];
  const mit = g => ({ tun: 'setze', ids: [g.id], ch: null });
  if (/\b(heller|dunkler|wärmer|kälter)\b/.test(t)) {
    const schritt = zahl || 20;
    return geraete.map(g => {
      const st = g.st || {}, a = mit(g);
      if (/heller|dunkler/.test(t)) a.ch = { on: true, bri: Math.min(100, Math.max(1, (st.bri || 50) + (/heller/.test(t) ? schritt : -schritt))) };
      else a.ch = { on: true, ct: Math.min(g.caps.ctMax || 6500, Math.max(g.caps.ctMin || 2700, (st.ct || 4500) + (/kälter/.test(t) ? 700 : -700))) };
      return a;
    });
  }
  if (zahl !== null && zahl <= 100) { if (zahl === 0) return [{ tun: 'setze', ids: geraete.map(g => g.id), ch: { on: false } }]; c.bri = zahl; }
  else if (/\b(voll|volle|maximum|maximal|hell|ganz hell)\b/.test(t)) c.bri = 100;
  else if (/\b(gedimmt|dimmen|dunkel|dimm)\b/.test(t)) c.bri = 20;
  if (!Object.keys(c).length) return null;
  return [{ tun: 'setze', ids: geraete.map(g => g.id), ch: { on: true, ...c } }];
}

const AUS = /\b(aus|ausschalten|ausmachen|abschalten|ausstellen|abdrehen|ausgehen)\b/, AN = /\b(an|ein|einschalten|anmachen|anschalten|anstellen|anknipsen|aufdrehen)\b/;

function einSatz(roh, welt, vorher) {
  let t = ohneFuellung(schlicht(roh)), m;
  if (!t) return null;
  t = t.replace(/^(jarvis|zentrale|computer)\s+(?=.)/, '');

  // ---- später
  if ((m = /^(?:(?:in|nach)\s+)(\S+)\s+(sekunden?|minuten?|min|stunden?)\s+(.+)$/.exec(t)) || (m = /^(.+?)\s+(?:in|nach)\s+(\S+)\s+(sekunden?|minuten?|min|stunden?)(?:\s+(.*))?$/.exec(t) && (() => { const x = /^(.+?)\s+(?:in|nach)\s+(\S+)\s+(sekunden?|minuten?|min|stunden?)(?:\s+(.*))?$/.exec(t); return [0, x[2], x[3], (x[1] + ' ' + (x[4] || '')).trim()]; })())) {
    const n = m[1] === 'einer' && m[2] === 'stunde' ? 1 : zahlwort(m[1]);
    if (n !== undefined) { const dann = verstehe(m[3], welt); return dann ? [{ tun: 'spaeter', s: n * EINHEIT[m[2]], text: m[3] }] : null; }
  }
  if ((m = /^(.*?)\s*\bum\s+(\d{1,2})(?:\s*uhr(?:\s*(\d{1,2}))?|:(\d{2})(?:\s*uhr)?)\s*(.*)$/.exec(t)) && +m[2] < 24) {
    const text = `${m[1]} ${m[5]}`.trim();
    if (text && verstehe(text, welt)) return [{ tun: 'spaeter', uhr: `${m[2].padStart(2, '0')}:${(m[3] || m[4] || '0').padStart(2, '0')}`, text }];
  }
  if ((m = /^(?:warte|pause von)\s+(\S+)\s+(sekunden?|minuten?|min)$/.exec(t)) && zahlwort(m[1]) !== undefined) return [{ tun: 'warte', s: zahlwort(m[1]) * EINHEIT[m[2]] }];
  if (/^(?:timer|abschalttimer|zeitplan) (?:löschen|abbrechen|stoppen)$/.test(t)) return [{ tun: 'timerWeg' }];

  // ---- Reden
  const original = String(roh).trim();
  if ((m = /^\s*(?:durchsage|ansage|überall|sag (?:es )?(?:allen|überall))\s*[:,]?\s+(?:dass\s+)?(.+)$/i.exec(original))) return [{ tun: 'durchsage', text: m[1] }];
  if ((m = /^\s*(?:hey\s+)?alexa\s*[,:]?\s+(.+)$/i.exec(original)) && einEcho(welt) && !/^(an|aus|lauter|leiser|stumm|pause|stopp?|weiter|lautstärke.*)$/i.test(m[1].trim())) return [{ tun: 'alexa', id: einEcho(welt).id, text: m[1] }];
  if ((m = /^\s*sag(?:e)?\s+(?:zu\s+)?alexa\s*[,:]?\s+(?:dass\s+)?(?:sie soll\s+)?(.+)$/i.exec(original)) && einEcho(welt)) return [{ tun: 'alexa', id: einEcho(welt).id, text: m[1] }];
  if ((m = /^\s*sag(?:e)?\s+(?:auf|über|am|im|in der|in)\s+(?:dem\s+|der\s+)?(.+?)\s*[:,]\s*(.+)$/i.exec(original))) {
    const g = gemeint(schlicht(m[1]), welt).geraete.filter(x => x.caps.say); if (g.length) return [{ tun: 'durchsage', text: m[2], ids: g.map(x => x.id) }];
  }

  // ---- Szenen
  const szene = (t2 => welt.szenen.find(s => schlicht(s.name) === t2) || welt.szenen.find(s => schlicht(s.name).replace(/\s/g, '') === t2.replace(/\s/g, '')));
  // Erst der ganze Satz, dann ohne Füllwörter: eine Szene darf auch „Wie eben“ heißen
  let s = null;
  for (const x of [schlicht(roh).replace(/\s+bitte$/, ''), t]) {
    const kern = x.replace(/^(?:bitte\s+)?(?:starte|start|aktiviere|mach|schalte|setz|führ)\s+/, '').replace(/^(?:die\s+|den\s+|das\s+)?(?:szene|routine|modus)\s+/, '').replace(/\s+(?:an|ein|aus führen|aktivieren|starten|einschalten)$/, '').trim();
    s = s || szene(x) || szene(kern) || szene(kern.replace(/^(?:die|den|das)\s+/, ''));
  }
  if (s) return [{ tun: 'szene', id: s.id }];

  // ---- Fragen
  if (/^was (läuft|spielt)( da| hier)?( .*)?$|^welche[sr]? (song|lied|video) (läuft|ist das).*$/.test(t)) return [{ tun: 'wasLaeuft' }];
  if (/^(erkenne?|erkennen) (den |das |diesen |dieses )?(song|lied|musik)$|^(song|lied|musik) erkennen$|^wie heißt (der|das|dieser|dieses) (song|lied)$/.test(t)) return [{ tun: 'songErkennen' }];
  if ((m = /^(?:ist|sind|läuft|brennt|brennen)\s+(.+)$/.exec(t)) && !/\b(uhr|wetter)\b/.test(t)) { const g = gemeint(m[1], welt); if (g.geraete.length && /^\W*(der|die|das|den)?\s*(an|aus|ein|eingeschaltet|ausgeschaltet)?\s*$/.test(g.rest)) return [{ tun: 'stand', ids: g.geraete.map(x => x.id) }]; }

  if (/^(alles|alle geräte|komplett) (aus|ausschalten|ausmachen)$|^(mach|schalte?) (alles|alle geräte) aus$|^gute nacht$/.test(t)) return [{ tun: 'allesAus' }];

  // ---- Abspielen
  // Titel nicht um Füllwörter kürzen: „Auf uns“ soll „Auf uns“ bleiben
  const wort = schlicht(roh).replace(/^(?:(?:jarvis|zentrale|hey|bitte|kannst du|könntest du)\s+)+/, '').replace(/\s+bitte$/, '');
  if (!/^spiele?\s+(weiter|ab)$/.test(t) && (m = /^(?:spiele?|spielt|abspielen|zeige?|lass|streame?|hör(?:e|en)?)\s+(?:(?:mir|uns|bitte|mal|doch|jetzt|kurz)\s+)*(.+?)$/.exec(wort))) {
    let { ziel, rest } = zielAmEnde(m[1], welt);
    rest = rest.replace(/\s+(ab|laufen|abspielen)$/, '').trim();
    if (!rest || /^(weiter|ab)$/.test(rest)) return ziel ? [{ tun: 'befehl', id: ziel.id, name: 'play' }] : [{ tun: 'medien', name: 'play' }];
    const danach = /\s+als nächstes$/.test(rest); rest = rest.replace(/\s+als nächstes$/, '');
    let art = null;
    const nimm = (re, a) => { const n = rest.replace(re, ''); if (n !== rest) { art = a; rest = n.trim(); } };
    nimm(/^(?:den |das |ein |eine |einen |die )?(?:radiosender|sender|radio)\s+(?=\S)/, 'radio');
    if (!art) nimm(/^(?:das |ein |die |den |einen )?(?:youtube ?)?(?:videos?|clip|trailer|musikvideo)\s+(?:von |zu |über |mit )?(?=\S)/, 'video');
    if (!art) nimm(/^(?:den |das |die |ein |einen |etwas )?(?:song|lied|titel|musik|album|playlist|künstler)\s+(?:von )?(?=\S)/, 'song');
    if (!art && /\b(trailer|musikvideo|video|folge|gameplay|tutorial|let s play)\b/.test(rest)) art = 'video';
    if (/^(?:musik|etwas musik|was|irgendwas|radio)$/.test(rest)) { art = rest === 'radio' ? 'radio' : 'song'; }
    rest = rest.replace(/^(?:den|das|die|ein|einen)\s+(?=\S+\s)/, '').replace(/\s+(?:auf|bei|von)\s+youtube$/, () => { art = art || 'video'; return ''; });
    return [{ tun: 'spiele', suche: rest, art: art || 'song', ziel: ziel ? ziel.id : null, danach }];
  }

  const { geraete, rest, gruppe, raum } = (() => {
    const g = gemeint(t, welt);
    return !g.geraete.length && vorher && vorher.length ? { geraete: vorher, rest: t, gruppe: true } : g;
  })();
  const ids = geraete.map(g => g.id), erst = geraete[0], alleinPc = geraete.length === 1 && erst.kind === 'pc';

  // ---- PC
  const pc = welt.geraete.find(g => g.kind === 'pc');
  if (pc) {
    const meintPc = alleinPc || !geraete.length;
    if (/^(?:herunterfahren|shutdown|runterfahren) (?:abbrechen|stoppen)$|^(?:brich|stopp|stoppe) (?:das )?(?:herunterfahren|runterfahren)(?: ab)?$|^nicht (?:herunterfahren|runterfahren)$/.test(t)) return [{ tun: 'befehl', id: pc.id, name: 'system', wert: 'abbrechen' }];
    if (alleinPc && /\b(herunter|runter|herunterfahren|runterfahren|shutdown)\b/.test(rest) || (alleinPc && AUS.test(rest) && !/\b(bildschirm|monitor|ton)/.test(t))) return [{ tun: 'befehl', id: pc.id, name: 'system', wert: 'aus' }];
    if (alleinPc && /\b(neu ?start(en)?|neu)\b/.test(rest)) return [{ tun: 'befehl', id: pc.id, name: 'system', wert: 'neustart' }];
    if (meintPc && /\b(sperr(e|en)?|gesperrt)\b/.test(t)) return [{ tun: 'befehl', id: pc.id, name: 'system', wert: 'sperren' }];
    if (alleinPc && /\b(schlafen|standby|energie sparen|energiesparmodus|ruhezustand|schlaf|schlafmodus)\b/.test(rest)) return [{ tun: 'befehl', id: pc.id, name: 'system', wert: 'schlafen' }];
    if (meintPc && /\b(bildschirme?|monitore?)\b/.test(t) && AUS.test(t)) return [{ tun: 'befehl', id: pc.id, name: 'system', wert: 'monitorAus' }];
  }

  // ---- Apps und Programme
  if ((m = /^(?:öffne|starte|start|ruf)\s+(.+?)(?:\s+auf)?$/.exec(t))) {
    const z = zielAmEnde(m[1], welt), was = z.rest.replace(/^(die|das|den)\s+/, '').replace(/^(?:app|programm)\s+/, '');
    const g = z.ziel && welt.geraete.find(x => x.id === z.ziel.id);
    const app = g && (g.caps.apps || []).find(a => schlicht(a.name) === was || schlicht(a.name).startsWith(was));
    if (app) return [{ tun: 'befehl', id: g.id, name: 'app', wert: app.id }];
    if (g && g.kind !== 'pc') return null;
    if (pc) return [{ tun: 'programm', id: pc.id, name: was }];
    return null;
  }

  // ---- Lautstärke
  if (/\b(laut|lauter|leiser|leise|lautstärke|ton|stumm|stummschalten|volume)\b/.test(t)) {
    const g = geraete.filter(x => x.caps.vol || x.caps.volStep || x.caps.mute);
    const ziele = g.length ? g : [amSpielen(welt) || pc || einTv(welt)].filter(Boolean);
    if (!ziele.length) return null;
    const zahl = zahlIn(rest), bau = (name, wert) => ziele.map(x => ({ tun: 'befehl', id: x.id, name, wert }));
    if (/\b(stumm|stummschalten)\b/.test(t) || (/\bton\b/.test(t) && AUS.test(t))) return bau('mute', !/\b(aufheben|nicht|weg)\b/.test(t));
    if (/\bton\b/.test(t) && AN.test(t)) return bau('mute', false);
    if (/\blauter\b/.test(t)) return bau('volStep', zahl || 10);
    if (/\bleiser\b/.test(t)) return bau('volStep', -(zahl || 10));
    if (zahl !== null) return bau('vol', Math.min(100, zahl));
    if (/\bleise\b/.test(t)) return bau('vol', 15);
    if (/\blaut\b/.test(t)) return bau('vol', 60);
    return null;
  }

  // ---- Wiedergabe
  const medien = (() => {
    if (/\b(pause|pausiere|pausieren|anhalten|halt an)\b/.test(t)) return 'pause';
    if (/^(stopp?|stoppe|beende|hör auf)\b/.test(t)) return 'stop';
    if (/(?<=^|\s)(nächste[rsn]?|überspringe?n?|skip|weiterschalten)(?=\s|$)/.test(t)) return 'next';
    if (/\b(vorherige[rsn]?|letzte[rsn]? (song|lied|titel|video)|zurückspringen)\b/.test(t)) return 'prev';
    if (/^(weiter|weiterspielen|spiele? (weiter|ab)|fortsetzen|play|weiter machen)\b/.test(t) || /\b(weiterspielen|fortsetzen)\b/.test(t)) return 'play';
    return null;
  })();
  if (medien && (!geraete.length || geraete.some(g => g.caps.media))) { const g = geraete.find(x => x.caps.media); return g ? [{ tun: 'befehl', id: g.id, name: medien }] : [{ tun: 'medien', name: medien }]; }

  if (!geraete.length) return null;

  // ---- Licht und Schalter
  const lichter = geraete.filter(g => g.caps.dim || g.caps.ct || g.caps.color);
  if (lichter.length) { const l = licht(rest, lichter); if (l && !(AUS.test(rest) && zahlIn(rest) === null)) return l; }
  // „PC auf 30 Prozent“: Was kein Licht ist, hat nur die Lautstärke
  const prozent = /^(?:auf )?\d{1,3} ?(?:%|prozent)$/.test(rest.trim()) && zahlIn(rest); if (prozent !== false && prozent <= 100 && geraete.every(g => g.caps.vol && !g.caps.dim)) return geraete.map(g => ({ tun: 'befehl', id: g.id, name: 'vol', wert: prozent }));
  const schaltbar = geraete.filter(g => !(g.caps || {}).nurAbspielen || geraete.length === 1);
  const kannSchalten = schaltbar.filter(g => g.kind !== 'pc' && g.typ !== 'alexa');
  if (AUS.test(rest) || AUS.test(t.split(' ').pop())) return kannSchalten.length ? [{ tun: 'setze', ids: kannSchalten.map(g => g.id), ch: { on: false } }] : null;
  if (AN.test(rest)) return kannSchalten.length ? [{ tun: 'setze', ids: (raum ? kannSchalten.filter(g => LICHT.has(g.kind)) : kannSchalten).map(g => g.id), ch: { on: true } }] : alleinPc ? null : null;
  if (/\b(umschalten|toggle|wechsle|schalte um)\b/.test(rest)) return [{ tun: 'umschalten', ids }];
  const key = /(?<=^|\s)(hoch|runter|links|rechts|ok|zurück|home|menü|quelle)(?=\s|$)/.exec(rest);
  if (key && geraete.length === 1 && erst.caps.keys) return [{ tun: 'befehl', id: erst.id, name: 'key', wert: key[1].replace('zurück', 'zurueck').replace('menü', 'menue') }];
  // Nur der Name eines einzelnen Schalters: umschalten
  if (!rest && !gruppe && kannSchalten.length === 1) return [{ tun: 'umschalten', ids: [kannSchalten[0].id] }];
  return null;
}

/** Ganze Befehle, auch mehrere mit „und“ dazwischen */
function verstehe(text, welt) {
  const t = String(text || '').trim();
  if (!t || t.length > 400) return null;
  const teile = t.split(/\s+und\s+(?:dann\s+)?|\s*,\s*(?:und\s+)?dann\s+|\s*;\s*/i).filter(Boolean);
  const ganz = einSatz(t, welt);
  if (teile.length < 2) return ganz;
  // Titel wie „Simon und Garfunkel“, Durchsagen und Timer gehören zusammen
  if (ganz && ['spiele', 'durchsage', 'alexa', 'szene'].includes(ganz[0].tun)) {
    if (ganz[0].tun !== 'spiele') return ganz;
    const rest = teile.slice(1).map(x => einSatz(x, welt));
    if (!rest.every(Boolean)) return ganz;
  }
  if (ganz && ganz[0].tun === 'spaeter' && teile.slice(1).every(x => einSatz(x, welt, []))) return [{ ...ganz[0] }];
  const raus = []; let vorher = null, offen = '';
  for (let i = 0; i < teile.length; i++) {
    const satz = (offen ? offen + ' und ' : '') + teile[i];
    const g = gemeint(ohneFuellung(schlicht(satz)), welt).geraete;
    const a = einSatz(satz, welt, vorher);
    // „Licht und Fernseher aus“: der erste Teil hat nur einen Namen, das Verb kommt später
    const nurName = !a || (a.length === 1 && a[0].tun === 'umschalten' && !/umschalt/i.test(satz));
    if (nurName) { if (i === teile.length - 1 || !g.length) return ganz && !nurNameDrin(ganz) ? ganz : null; offen = satz; continue; }
    if (offen) { const verb = a.find(x => x.tun === 'setze'); if (verb) { const vorne = gemeint(ohneFuellung(schlicht(offen)), welt).geraete.map(x => x.id); verb.ids = [...new Set([...vorne, ...verb.ids])]; } offen = ''; }
    raus.push(...a); if (g.length) vorher = g;
  }
  return raus.length ? raus : null;
}
const nurNameDrin = a => a.length === 1 && a[0].tun === 'umschalten';

module.exports = { verstehe, schlicht, gemeint, zielAmEnde, FARBEN, LICHT, normHex: color.normHex };
