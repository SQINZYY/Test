'use strict';
/*
 * Das Herz der Zentrale: kennt alle Geräte, alle Orte zum Abspielen, Szenen und Automationen.
 * Handy, PC, Fernseher, Jarvis, Alexa und eigene Programme benutzen alle dieselben Funktionen.
 */
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Meldung, liesJson, schreibJson, neueId, klemm, adressen, adresseFuer, wecke, http, istPrivat, BUCHSTABEN } = require('./util.js');
const Z = require('./treiber/zuhause-drivers.js');
const baueTreiber = require('./treiber/index.js');
const sprache = require('./sprache.js');
const Musik = require('./musik.js'), Alexa = require('./alexa.js'), Jarvis = require('./jarvis.js'), Pc = require('./pc.js'), Draussen = require('./draussen.js');
const suche = require('./suche.js');

const WOERTER = new RegExp(`[${BUCHSTABEN}]+`, 'g');
const MEDIEN = ['play', 'pause', 'toggle', 'stop', 'next', 'prev'];
const uhrzeit = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const liste = n => (n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' und ' + n[n.length - 1]);
const kurz = (s, n = 60) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const text = (w, n = 80) => String(w ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

const STUMM = new Set(['url', 'demo']);
class Hub extends EventEmitter {
  /** ort: Wo läuft dieser Kern? pc, handy oder tv */
  constructor({ daten, port, ort = 'pc', module = {} }) {
    super(); this.setMaxListeners(50); this.ort = ort;
    this.daten = daten; this.datei = path.join(daten, 'config.json');
    const k = this.konf = liesJson(this.datei, {});
    for (const [f, w] of Object.entries({ port: port || 8440, name: 'Zentrale', id: neueId(8), pin: String(require('node:crypto').randomInt(0, 1e6)).padStart(6, '0'), clients: [], verbindungen: [], geraete: [], szenen: null, automationen: [], timer: [], alexa: {}, jarvis: {}, medien: {}, standard: {}, hook: neueId(12), hueAn: false, favoriten: [], zuletzt: [] })) if (k[f] === undefined) k[f] = w;
    if (port) k.port = port;
    if (!k.szenen) k.szenen = [
      { id: neueId(4), name: 'Filmabend', symbol: 'film', farbe: '#7a5cff', schritte: ['Licht auf 10 Prozent', 'Key Lights aus'] },
      { id: neueId(4), name: 'Stream', symbol: 'stream', farbe: '#ff4d6d', schritte: ['Key Lights auf 40 Prozent', 'Key Lights 5000 Kelvin'] },
      { id: neueId(4), name: 'Gute Nacht', symbol: 'mond', farbe: '#3d6bff', schritte: ['alles aus'] }
    ];
    this.stand = new Map(); this.schirme = new Map(); this.laeuft = new Map(); this.erweiterungen = new Map(); this.regeln = []; this.eben = new Map(); this.fehlerZahl = new Map();
    const env = { sichern: () => this.sichern(), standVon: g => this.stand.get(g.id), geraetVon: vid => k.geraete.find(g => g.verb === vid) };
    this.treiber = baueTreiber(env);
    this.musik = module.musik || new Musik({ konf: k.medien, daten });
    this.alexa = module.alexa || new Alexa({ konf: k.alexa, sichern: () => this.sichern(), proxyPort: k.port + 1 });
    this.jarvis = module.jarvis || new Jarvis({ konf: k.jarvis, sichern: () => this.sichern() });
    this.pc = module.pc || new Pc({ daten });
    this.draussen = module.draussen || new Draussen({ konf: k });
    this.alexa.on('stand', s => this.emit('teil', 'alexa', s)); this.alexa.on('echos', () => { this.liesAlexa(); this.geaendert('geraete'); });
    this.alexa.on('aenderung', ref => this.spaeterLesen(`alexa/${ref}`, 700));
    this.jarvis.on('stand', s => this.emit('teil', 'jarvis', s)); this.jarvis.on('zeile', (z, w) => this.emit('teil', 'jarvisZeile', { ...z, weiter: w })); this.jarvis.on('routinen', () => this.geaendert('szenen'));
    this.pc.on('spielerZu', nr => this.schirmWeg(`player${nr}`));
    this.uhren = [];
  }

  // ---------- Leben ----------
  async start() {
    this.beginn = Date.now();
    this.sichern(); this.alexa.start(); this.jarvis.start();
    await this.pc.start().catch(() => {});
    const alle = (ms, f) => { const u = setInterval(() => Promise.resolve().then(f).catch(() => {}), ms); u.unref(); this.uhren.push(u); };
    alle(4000, () => this.frischeAuf()); alle(5000, () => this.pruefeZeit());
    this.kenneStumme(); this.frischeAuf(true); this.musik.liesOrdner().catch(() => {}); alle(15 * 60e3, () => this.musik.liesOrdner());
    if (!this.stillerStart) setTimeout(() => this.loese('start'), 4000).unref();
  }
  ende() { this.uhren.forEach(clearInterval); clearTimeout(this.sichernUhr); schreibJson(this.datei, this.konf); this.alexa.schliesse(); this.jarvis.ende(); this.pc.ende(); for (const v of this.konf.verbindungen) { const t = this.treiber[v.typ]; if (t && t.ende) t.ende(v); } }
  sichern() { clearTimeout(this.sichernUhr); this.sichernUhr = setTimeout(() => { try { schreibJson(this.datei, this.konf); } catch (e) { console.error('Einstellungen nicht gespeichert:', e.message); } }, 250); }
  /** Sagt allen offenen Oberflächen Bescheid */
  geaendert(...was) { for (const w of was) (this.offen ||= new Set()).add(w); if (!this.meldeUhr) this.meldeUhr = setTimeout(() => { this.meldeUhr = null; const w = [...this.offen]; this.offen.clear(); this.emit('geaendert', w); }, 40); }

  // ---------- Geräte ----------
  liesAlexa() { this.echos = this.alexa.geraete().map(g => ({ ...g, id: `alexa/${g.ref}`, typ: 'alexa', verb: 'alexa', ...this.anpassung(`alexa/${g.ref}`) })); for (const g of this.echos) if (!this.stand.has(g.id)) this.stand.set(g.id, g.st); }
  /** Name, Raum und Sichtbarkeit, die der Nutzer selbst eingestellt hat (auch für Geräte ohne eigenen Eintrag) */
  anpassung(id) { return (this.konf.anpassung || {})[id] || {}; }
  pcGeraet() { return this.pc.an ? { id: 'pc', ref: 'pc', typ: 'pc', verb: 'pc', name: 'PC', room: '', kind: 'pc', caps: this.pc.caps(), aliase: ['Computer', 'Rechner'], ...this.anpassung('pc') } : null; }
  schirmGeraete() { const doppelt = n => this.konf.geraete.some(g => !g.versteckt && g.name === n); return [...this.schirme.values()].map(s => ({ id: `schirm/${s.id}`, ref: s.id, typ: 'schirm', verb: 'schirm', name: doppelt(s.name) ? `${s.name} (Browser)` : s.name, room: '', kind: s.art === 'tv' ? 'tv' : 'schirm', art: s.art, caps: { vol: true, mute: true, media: true, seek: true, yt: true, url: true, say: true, nurAbspielen: true } })); }
  /** Alle Geräte mit ihrem Zustand */
  geraete() {
    const raus = [this.pcGeraet(), ...this.konf.geraete, ...(this.echos || []), ...[...this.erweiterungen.values()].map(e => ({ ...e.geraet, ...this.anpassung(e.geraet.id) })), ...this.schirmGeraete()].filter(Boolean);
    return raus.map(g => ({ ...g, st: this.stand.get(g.id) || { ok: false, on: false } }));
  }
  geraet(id) { const g = this.geraete().find(x => x.id === id); if (!g) throw new Meldung('Dieses Gerät gibt es nicht mehr.'); return g; }
  verb(g) { const v = this.konf.verbindungen.find(x => x.id === g.verb); if (!v) throw new Meldung('Dieses Gerät gibt es nicht mehr.'); return v; }
  // Eigene Web-Schalter und ausgedachte Geräte melden ihren Zustand nicht. Es gilt, was zuletzt geschaltet wurde, auch nach einem Neustart.
  merkeStumm(id, { on, bri, color, ct }) { const g = this.konf.geraete.find(x => x.id === id); if (g && STUMM.has(g.typ)) { g.zuletzt = { on, bri, color, ct }; this.sichern(); } }
  kenneStumme() { for (const g of this.konf.geraete) if (STUMM.has(g.typ) && !this.stand.has(g.id)) this.setzeStand(g.id, { ok: true, on: false, bri: 100, color: null, ct: null, ...(g.zuletzt || {}) }); }
  setzeStand(id, neu) {
    if (!neu) return;
    const alt = this.stand.get(id) || {}, st = { ...alt, ...neu }; if (neu.ok === undefined) st.ok = true;
    if (JSON.stringify(alt) === JSON.stringify(st)) return;
    this.stand.set(id, st); this.merkeStumm(id, st);
    if (alt.on !== undefined && alt.ok && st.ok && !!alt.on !== !!st.on) this.loese('geraet', { id, an: !!st.on });
    if (st.title && (st.title !== alt.title || st.playing !== alt.playing)) this.emit('spielt', id, st);
    this.geaendert('stand');
  }
  /** Zustand aller Geräte lesen. Ohne offene Oberfläche nur alle 30 Sekunden (Automationen brauchen ihn auch dann). */
  async frischeAuf(sofort) {
    const jetzt = Date.now(); if (!sofort && !this.zuschauer && jetzt - (this.letzteRunde || 0) < 29e3) return; this.letzteRunde = jetzt;
    const eins = async (schluessel, f) => {
      if (this.eben.get(schluessel) > jetzt) return; // gerade erst geschaltet: das Gerät braucht einen Moment
      if ((this.inArbeit ||= new Set()).has(schluessel)) return;
      this.inArbeit.add(schluessel);
      try { await f(); this.fehlerZahl.delete(schluessel); } catch { return true; } finally { this.inArbeit.delete(schluessel); }
    };
    await Promise.all([
      ...this.konf.verbindungen.map(async v => {
        const t = this.treiber[v.typ], gs = this.konf.geraete.filter(g => g.verb === v.id); if (!t || !gs.length) return;
        const fehler = await eins(v.id, async () => { const alle = await t.stand(v, gs.map(g => ({ ...g, st: this.stand.get(g.id) }))); if (this.eben.get(v.id) > Date.now()) return; for (const g of gs) if (alle && alle[g.ref]) this.setzeStand(g.id, alle[g.ref]); });
        // Ein verlorenes Paket macht ein Gerät noch nicht „nicht erreichbar“
        if (fehler) { const n = (this.fehlerZahl.get(v.id) || 0) + 1; this.fehlerZahl.set(v.id, n); if (n >= 2) for (const g of gs) this.setzeStand(g.id, { ok: false }); }
      }),
      this.pc.an && eins('pc', async () => { const vorher = this.pc.prozesse, st = await this.pc.stand().catch(e => { if (this.pcFehler !== e.message) console.error('PC-Zustand:', this.pcFehler = e.message); throw e; }); this.setzeStand('pc', st); this.pruefeProgramme(vorher); }),
      ...(this.zuschauer ? (this.echos || []).slice(0, 6).map(g => eins(g.id, async () => { if (jetzt - (g.gelesen || 0) > 25e3 || (this.stand.get(g.id) || {}).playing) { g.gelesen = jetzt; this.setzeStand(g.id, await this.alexa.lies(g.ref)); } })) : [])
    ]);
  }
  spaeterLesen(id, ms) { setTimeout(async () => { const g = (this.echos || []).find(x => x.id === id); if (g) { try { this.setzeStand(id, await this.alexa.lies(g.ref)); } catch { /* nächste Runde */ } } }, ms).unref(); }

  /** Licht oder Schalter ändern: {on, bri, color, ct} */
  async setze(id, ch) {
    const g = this.geraet(id), st = g.st || {}, k = g.caps || {};
    let an = ch.on; if (an === undefined) an = ch.bri === undefined || ch.bri > 0;
    const c = { on: !!an };
    if (an) {
      if (ch.bri !== undefined && k.dim) c.bri = klemm(Math.round(+ch.bri) || 1, 1, 100);
      if (ch.color && k.color) c.color = Z.color.normHex(String(ch.color)) || undefined;
      else if (ch.ct && k.ct) c.ct = klemm(Math.round(+ch.ct), k.ctMin || 2000, k.ctMax || 6500);
      else if (ch.ct && k.color) c.color = Z.color.normHex(Z.color.kelvinToHex(+ch.ct));
    }
    const vorher = { ...st };
    // Sofort anzeigen, dann nachsehen, ob es geklappt hat
    const sicht = { ...c }; if (c.color) sicht.ct = null; if (c.ct) sicht.color = null;
    this.setzeStand(id, sicht);
    try {
      let neu;
      if (g.typ === 'pc') { if (an) throw new Meldung('Der PC ist schon an.'); throw new Meldung('Zum Herunterfahren tipp in der PC-Karte auf „Herunterfahren“ oder sag „PC herunterfahren“.'); }
      else if (g.typ === 'alexa') { if (!an) neu = await this.alexa.befehl(g.ref, 'stop'); }
      else if (g.typ === 'schirm') { if (!an) this.anSchirm(g.ref, { tun: 'stop' }); }
      else if (g.typ === 'erweiterung') neu = await this.erweiterungen.get(id).setze(c);
      else { const v = this.verb(g); this.eben.set(v.id, Date.now() + 6000); neu = await this.treiber[v.typ].setze(v, { ...g, st: vorher }, c); this.eben.set(v.id, Date.now() + 2500); }
      this.setzeStand(id, neu);
    } catch (e) { this.eben.delete(g.verb); this.setzeStand(id, { ...vorher, ok: vorher.ok !== false }); throw this.sauber(e, g); }
  }
  sauber(e, g) { if (e instanceof Meldung) return e; if (e instanceof Z.DevError) return new Meldung(`${g ? g.name + ': ' : ''}${e.message}`); console.error(e); return new Meldung(`${g ? g.name + ' ' : ''}hat nicht reagiert.`); }

  /** Lautstärke, Tasten, Wiedergabe, Apps … */
  async befehl(id, name, wert) {
    const g = this.geraet(id), k = g.caps || {};
    if (name === 'volStep' && !k.volStep && k.vol) { name = 'vol'; wert = (g.st.vol ?? 30) + +wert; }
    if (name === 'vol') { wert = Math.round(+wert); if (!Number.isFinite(wert)) throw new Meldung('Die Lautstärke geht von 0 bis 100.'); wert = klemm(wert, 0, 100); if (!k.vol && k.volStep) { name = 'volStep'; wert = Math.sign(wert - (g.st.vol ?? 30)) * 5; } }
    if (name === 'volStep') wert = klemm(Math.round(+wert) || 0, -100, 100);
    if ((MEDIEN.includes(name) && !k.media) || (['vol', 'volStep'].includes(name) && !k.vol && !k.volStep) || (name === 'key' && !k.keys) || (name === 'app' && !k.apps) || (['open', 'yt', 'url', 'say', 'text', 'seek', 'alexa'].includes(name) && !k[name] && g.typ !== 'pc')) throw new Meldung(`Das kann ${g.name} nicht.`);
    if (name === 'open' && !/^https?:\/\//i.test(wert)) throw new Meldung('Das ist keine Internetadresse.');
    // „Nächstes“ mit Warteschlange: die Zentrale spielt selbst weiter
    if (name === 'next' && (this.laeuft.get(id) || {}).warten && this.laeuft.get(id).warten.length) return this.naechstes(id);
    try {
      let neu;
      if (g.typ === 'pc') neu = await this.pc.befehl(name, wert, g.st);
      else if (g.typ === 'alexa') { neu = await this.alexa.befehl(g.ref, name, wert, g.st); if (name !== 'vol') this.spaeterLesen(id, 2500); }
      else if (g.typ === 'schirm') neu = this.schirmBefehl(g, name, wert);
      else if (g.typ === 'erweiterung') neu = await this.erweiterungen.get(id).befehl(name, wert);
      else { const v = this.verb(g); neu = await this.treiber[v.typ].befehl(v, g, name, wert); this.eben.set(v.id, Date.now() + 1500); }
      this.setzeStand(id, neu); if (name === 'stop') this.laeuft.delete(id);
    } catch (e) { throw this.sauber(e, g); }
  }

  // ---------- Verbindungen einrichten ----------
  async suche(melde) {
    const funde = await suche.suche(melde), da = this.konf.verbindungen;
    return funde.map(f => ({ ...f, schon: da.some(v => v.typ === f.typ && (v.host === f.ip || (v.url && v.url === f.url))) }));
  }
  async verbinde(v) {
    const t = this.treiber[v.typ]; if (!t) throw new Meldung('Diese Geräteart kenne ich nicht.');
    const erlaubt = ['typ', 'host', 'port', 'url', 'token', 'user', 'pass', 'password', 'name', 'modell', 'mac', 'dlna', 'dial', 'gen', 'key', 'id2', 'onUrl', 'offUrl', 'dimUrl', 'method'];
    const neu = Object.fromEntries(erlaubt.filter(f => v[f] !== undefined && v[f] !== '').map(f => [f, v[f]]));
    if (neu.host) { neu.host = String(neu.host).trim().replace(/^\w+:\/\//, '').replace(/\/.*$/, ''); if (!istPrivat(neu.host.replace(/:\d+$/, ''))) throw new Meldung('Das ist keine Adresse im Heimnetz.'); }
    const alt = this.konf.verbindungen.find(x => x.typ === neu.typ && ((neu.host && x.host === neu.host) || (neu.url && x.url === neu.url)) && neu.typ !== 'url');
    neu.id = alt ? alt.id : neueId(4); if (alt) Object.assign(neu, { token: neu.token || alt.token, key: neu.key || alt.key });
    let gs; try { if (t.pruefe) await t.pruefe(neu); gs = await t.geraete(neu); } catch (e) { throw this.sauber(e); }
    if (!gs.length) throw new Meldung('Dort habe ich keine Geräte gefunden.');
    if (alt) Object.assign(alt, neu); else this.konf.verbindungen.push(neu);
    this.uebernimm(alt || neu, gs); this.sichern(); this.geaendert('geraete', 'szenen'); this.frischeAuf(true);
    return this.konf.geraete.filter(g => g.verb === neu.id).map(g => ({ id: g.id, name: g.name }));
  }
  uebernimm(v, gs) {
    for (const g of gs) {
      const id = `${v.id}/${g.ref}`, alt = this.konf.geraete.find(x => x.id === id);
      if (alt) Object.assign(alt, { caps: g.caps, kind: alt.eigeneArt ? alt.kind : g.kind });
      else { let name = g.name, i = 2; while (this.konf.geraete.some(x => x.name === name && (x.room || '') === (g.room || ''))) name = `${g.name} ${i++}`; this.konf.geraete.push({ id, verb: v.id, ref: g.ref, typ: v.typ, name, room: g.room || '', kind: g.kind, caps: g.caps, ...(g.pick === false ? { versteckt: true } : {}) }); }
      this.setzeStand(id, g.st);
    }
  }
  async leseNeu(vid) { const v = this.konf.verbindungen.find(x => x.id === vid); if (!v) throw new Meldung('Diese Verbindung gibt es nicht mehr.'); try { this.uebernimm(v, await this.treiber[v.typ].geraete(v)); } catch (e) { throw this.sauber(e); } this.sichern(); this.geaendert('geraete'); }
  trenne(vid) {
    const v = this.konf.verbindungen.find(x => x.id === vid); if (!v) return;
    const t = this.treiber[v.typ]; if (t && t.ende) t.ende(v);
    for (const g of this.konf.geraete.filter(x => x.verb === vid)) this.stand.delete(g.id);
    this.konf.verbindungen = this.konf.verbindungen.filter(x => x.id !== vid); this.konf.geraete = this.konf.geraete.filter(x => x.verb !== vid); this.sichern(); this.geaendert('geraete');
  }
  // ---------- Umzug vom PC aufs Handy ----------
  /** Alles, was die Zentrale auf einem anderen Gerät braucht. Die Anmeldung bei Amazon bleibt hier. */
  packe() { const k = this.konf; return { verbindungen: k.verbindungen, geraete: k.geraete, szenen: k.szenen, automationen: k.automationen, favoriten: k.favoriten, anpassung: k.anpassung || {}, ort: k.ort || null }; }
  async ziehEin(d) {
    const k = this.konf, l = x => (Array.isArray(x) ? x.filter(y => y && typeof y === 'object') : []), neu = new Map(); let gs = 0, sz = 0;
    for (const v of l(d.verbindungen)) {
      if (!this.treiber[v.typ] || typeof v.id !== 'string') continue;
      const da = k.verbindungen.find(x => x.id === v.id || (v.typ !== 'url' && x.typ === v.typ && (v.typ === 'demo' || (v.host && x.host === v.host) || (v.url && x.url === v.url))));
      if (da) neu.set(v.id, da.id); else { k.verbindungen.push(v); neu.set(v.id, v.id); }
    }
    const umbenannt = id => { const m = /^([^/]+)\/(.*)$/.exec(String(id)); return m && neu.has(m[1]) ? `${neu.get(m[1])}/${m[2]}` : id; };
    for (const g of l(d.geraete)) { const id = umbenannt(g.id), da = k.geraete.find(x => x.id === id); if (!neu.has(g.verb)) continue; gs++; if (da) Object.assign(da, { name: g.name, room: g.room, aliase: g.aliase, versteckt: g.versteckt }); else k.geraete.push({ ...g, id, verb: neu.get(g.verb) }); }
    for (const s of l(d.szenen)) { if (!s.name || !Array.isArray(s.schritte)) continue; sz++; const x = { ...s, schritte: s.schritte.map(y => (y && y.lichter ? { lichter: y.lichter.map(z => ({ ...z, id: umbenannt(z.id) })) } : y)) }, i = k.szenen.findIndex(y => sprache.schlicht(y.name) === sprache.schlicht(s.name)); if (i >= 0) k.szenen[i] = { ...x, id: k.szenen[i].id }; else k.szenen.push(x); }
    for (const a of l(d.automationen)) { if (!a.wenn || !Array.isArray(a.dann) || a.wenn.art === 'programm' || k.automationen.some(x => x.id === a.id)) continue; k.automationen.push({ ...a, wenn: { ...a.wenn, ...(a.wenn.id ? { id: umbenannt(a.wenn.id) } : {}) } }); }
    for (const f of l(d.favoriten)) if (f.art !== 'datei' && !k.favoriten.some(x => (x.id || x.url) === (f.id || f.url))) k.favoriten.push(f);
    k.anpassung = { ...(d.anpassung || {}), ...(k.anpassung || {}) }; delete k.anpassung.pc; if (!k.ort && d.ort) k.ort = d.ort;
    this.sichern(); this.geaendert('geraete', 'szenen', 'automationen', 'zuletzt', 'einstellungen'); this.kenneStumme(); this.frischeAuf(true);
    return `${gs} ${gs === 1 ? 'Gerät' : 'Geräte'} und ${sz} ${sz === 1 ? 'Szene' : 'Szenen'} sind jetzt auch hier.`;
  }
  aendereGeraet(id, a) {
    this.geraet(id); const neu = {};
    if (a.name !== undefined) { neu.name = text(a.name, 40); if (!neu.name) throw new Meldung('Ein Gerät braucht einen Namen.'); }
    if (a.room !== undefined) neu.room = text(a.room, 40);
    if (a.kind !== undefined && Z.KINDS && (Array.isArray(Z.KINDS) ? Z.KINDS.includes(a.kind) : a.kind in Z.KINDS)) Object.assign(neu, { kind: a.kind, eigeneArt: true });
    if (a.aliase !== undefined) neu.aliase = (Array.isArray(a.aliase) ? a.aliase : String(a.aliase).split(',')).map(x => text(x, 40)).filter(Boolean).slice(0, 8);
    for (const f of ['versteckt', 'favorit', 'hue', 'bleibtAn']) if (a[f] !== undefined) neu[f] = !!a[f];
    const g = this.konf.geraete.find(x => x.id === id);
    if (g) Object.assign(g, neu); else { this.konf.anpassung = this.konf.anpassung || {}; Object.assign(this.konf.anpassung[id] ||= {}, neu); if (id.startsWith('alexa/')) this.liesAlexa(); }
    this.sichern(); this.geaendert('geraete');
  }

  // ---------- Bildschirme ----------
  /** Eine offene Seite (Fernseher, PC-Player, Handy, Browser) meldet sich als Ort zum Abspielen an */
  schirmDa(s) { const alt = this.schirme.get(s.id); this.schirme.set(s.id, s); if (!alt) this.stand.set(`schirm/${s.id}`, { ok: true, on: true, playing: false, title: '' }); this.geaendert('geraete'); const w = (this.wartendeSchirme || new Map()).get(s.id); if (w) { this.wartendeSchirme.delete(s.id); w(); } }
  schirmWeg(id, sende) { const s = this.schirme.get(id); if (!s || (sende && s.sende !== sende)) return; this.schirme.delete(id); this.stand.delete(`schirm/${id}`); this.laeuft.delete(`schirm/${id}`); this.geaendert('geraete'); }
  anSchirm(id, daten) { const s = this.schirme.get(id); if (!s) throw new Meldung('Dieser Bildschirm ist nicht mehr da.'); s.sende({ typ: 'spieler', ...daten }); }
  schirmBefehl(g, name, w) {
    if (name === 'stop') { this.anSchirm(g.ref, { tun: 'stop' }); return { playing: false, title: '', pos: 0, dur: 0 }; }
    if (name === 'say') { this.anSchirm(g.ref, { tun: 'sage', text: w }); return null; }
    this.anSchirm(g.ref, { tun: name, wert: w });
    return name === 'vol' ? { vol: w } : name === 'mute' ? { mute: !!w } : name === 'toggle' ? { playing: !g.st.playing } : name === 'play' ? { playing: true } : name === 'pause' ? { playing: false } : name === 'seek' ? { pos: w } : null;
  }
  schirmStand(id, s) {
    if (!this.schirme.has(id)) return; const gid = `schirm/${id}`;
    this.setzeStand(gid, { ok: true, on: true, playing: !!s.playing, title: text(s.title, 200), artist: text(s.artist, 120), img: /^https?:\/\//.test(s.img || '') ? String(s.img).slice(0, 500) : '', pos: Math.max(0, +s.pos || 0), dur: Math.max(0, +s.dur || 0), vol: klemm(Math.round(+s.vol || 0), 0, 100), mute: !!s.mute, live: !!s.live });
    if (s.zuEnde) this.naechstes(gid).catch(() => {});
    if (s.fehler) this.spielFehler(gid, s.fehler, +s.code || 0);
  }
  /** Dasselbe Lied in einer anderen Fassung (Lyrics, Audio …): mindestens zwei Drittel der Wörter im Titel müssen passen */
  async andereFassung(was) {
    const woerter = s => String(s).toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]|\b(official|offizielles?|music|musik|video|audio|lyrics?|hd|4k)\b/g, ' ').match(WOERTER) || [], soll = [...new Set(woerter(was.titel))]; if (!soll.length) return [];
    const l = await this.musik.sucheYoutube(`${was.titel} ${was.kanal || ''}`.trim()).catch(() => []);
    return l.filter(x => { const da = new Set(woerter(`${x.titel} ${x.kanal || ''}`)); return x.id !== was.id && soll.filter(w => da.has(w)).length >= soll.length * 2 / 3; }).slice(0, 4);
  }
  /** Ein Video darf nicht eingebettet werden: am PC öffnen wir dann YouTube selbst, sonst eine andere Fassung */
  async spielFehler(gid, art, code) {
    const l = this.laeuft.get(gid); if (!l) return; if (this.pc.an) console.error(`Abspielen ging nicht: ${l.was.art} ${l.was.id || l.was.url || ''} auf ${gid}: ${art} ${code || ''}`);
    if (art === 'gesperrt' && l.ersatz && l.ersatz.length) { const [n, ...rest] = l.ersatz; return this.starteAuf(gid, n, { warten: l.warten, ersatz: rest }).catch(() => {}); }
    if (art === 'gesperrt' && /^schirm\/player\d+$/.test(gid) && l.was.art === 'youtube' && this.pc.an) {
      this.pc.schliesseSpieler(+gid.slice(13)); this.schirmWeg(gid.slice(7));
      return this.pc.befehl('open', `https://www.youtube.com/watch?v=${l.was.id}`).then(() => this.emit('hinweis', 'Dieses Video läuft nur auf YouTube selbst. Ich habe es dort geöffnet.')).catch(() => {});
    }
    if (art === 'gesperrt' && l.was.art === 'youtube' && !l.ersatz) {
      const e = await this.andereFassung(l.was); if (this.laeuft.get(gid) !== l) return;
      if (e.length) { this.emit('hinweis', 'Dieses Video läuft nur auf YouTube selbst. Ich nehme eine andere Fassung.'); return this.starteAuf(gid, e[0], { warten: l.warten, ersatz: e.slice(1) }).catch(() => {}); }
    }
    this.emit('hinweis', art === 'gesperrt' ? 'Dieses Video darf nur auf YouTube selbst laufen. Nimm ein anderes oder öffne es am Gerät in der YouTube-App.' : 'Das ließ sich nicht abspielen.');
    this.naechstes(gid).catch(() => {}); // ohne Warteschlange räumt das den Bildschirm frei
  }

  // ---------- Wo abspielen? ----------
  /** Alle Orte zum Abspielen. art: tv, pc, lautsprecher, alexa, handy */
  ziele() {
    const raus = [], gs = this.geraete().filter(g => !g.versteckt);
    for (const g of gs) {
      const k = g.caps || {}; if (g.typ === 'pc' || !(k.yt || k.url || k.alexa)) continue;
      if (g.typ === 'schirm' && /^player\d+$/.test(g.ref)) continue; // steckt schon in „PC“
      raus.push({ id: g.id, name: g.name, aliase: g.aliase || [], room: g.room || '', art: g.typ === 'alexa' ? 'alexa' : g.typ === 'schirm' ? (g.art || 'handy') : g.kind === 'tv' ? 'tv' : 'lautsprecher', kann: { youtube: !!(k.yt || k.alexa), datei: !!k.url, radio: !!(k.url || k.alexa), seite: !!k.open }, da: g.st.ok !== false, spielt: !!g.st.playing });
    }
    if (this.pc.an) {
      const m = this.pc.monitore.length > 1 ? this.pc.monitore : [null];
      m.forEach((x, i) => { const st = this.stand.get(`schirm/player${i}`) || {}; raus.push({ id: `pc#${i}`, name: x ? `PC · ${x.name}` : 'PC', aliase: x ? [x.name, ...(x.haupt ? ['PC'] : [])] : ['PC'], room: '', art: 'pc', haupt: !x || !!x.haupt, kann: { youtube: true, datei: true, radio: true, seite: true }, da: true, spielt: !!st.playing }); });
      raus.sort((a, b) => (b.haupt ? 1 : 0) - (a.haupt ? 1 : 0) || 0);
    }
    return raus;
  }
  /** Ohne Angabe: Standard aus den Einstellungen, sonst zuletzt benutzt, sonst der erste passende Ort */
  standardZiel(art) {
    const z = this.ziele().filter(x => x.da), k = this.konf, f = art === 'video' ? 'video' : 'musik';
    return z.find(x => x.id === k.standard[f]) || z.find(x => x.id === (k.letztes || {})[f]) || (f === 'video' ? z.find(x => x.art === 'tv') : z.find(x => x.art === 'alexa')) || z.find(x => x.art === 'pc') || z[0] || null;
  }
  basisFuer(g) { const v = g && this.konf.verbindungen.find(x => x.id === g.verb); return `http://${v ? adresseFuer(v.host) : (adressen()[0] || { ip: '127.0.0.1' }).ip}:${this.konf.port}`; }

  /** Findet etwas Abspielbares zu einem Suchwort → [Treffer, Ausweichtreffer …] */
  async finde(q, art) {
    q = String(q || '').trim(); if (!q) throw new Meldung('Was soll ich spielen?');
    const link = await this.musik.ausLink(q); if (link) return [link];
    if (art === 'radio') { const r = await this.musik.sucheRadio(q.replace(/^radio$/i, '') || 'WDR 2'); if (!r.length) throw new Meldung(`Den Sender „${q}“ habe ich nicht gefunden.`); return r; }
    const eigene = this.musik.sucheDateien(q).filter(d => art !== 'song' || /^audio/.test(d.mime));
    if (eigene.length && q.length > 3) return eigene.slice(0, 1).concat(await this.musik.sucheYoutube(q).catch(() => []));
    if (/^(musik|etwas musik|was|irgendwas)$/i.test(q)) { const f = this.konf.favoriten.filter(x => x.art !== 'seite'); if (f.length) return [f[Math.floor(Math.random() * f.length)]]; q = 'Musik Mix'; }
    const y = await this.musik.sucheYoutube(art === 'song' && !/mix|playlist|album/i.test(q) ? `${q}` : q); if (!y.length) throw new Meldung(`Zu „${q}“ habe ich nichts gefunden.`);
    return y;
  }
  /** Wunsch von der Oberfläche oder Sprache: {suche | was, art, ziel, danach, pos} → Text für den Nutzer */
  async spiele({ suche: q, was, art = 'song', ziel, danach, pos, von }) {
    const z = ziel ? this.ziele().find(x => x.id === ziel) || (ziel === 'pc' && this.ziele().find(x => x.art === 'pc')) : this.standardZiel(art === 'video' || (was && was.art === 'youtube' && art !== 'song') ? 'video' : 'musik');
    if (!z) throw new Meldung(ziel ? 'Dieses Abspielgerät ist gerade nicht da.' : 'Es ist noch kein Abspielgerät da. Verbinde den Fernseher oder öffne die Zentrale auf einem Bildschirm.');
    // Alexa sucht selbst: sie braucht nur den Namen
    let treffer = was ? [this.pruefeWas(was)] : z.art === 'alexa' && !/https?:/i.test(q || '') ? [{ art: art === 'radio' ? 'radio' : 'song', titel: q }] : await this.finde(q, art);
    if (pos) treffer = [{ ...treffer[0], pos }, ...treffer.slice(1)];
    if (danach) {
      const l = this.laeuft.get(this.geraetZuZiel(z.id)); if (l && z.art !== 'alexa') { l.warten.push(treffer[0]); this.geaendert('stand'); return `„${kurz(treffer[0].titel)}“ kommt als Nächstes auf ${z.name}.`; }
    }
    await this.starteAuf(z.id, treffer[0], { ersatz: was ? null : treffer.slice(1, 4) });
    const k = this.konf; k.letztes = { ...(k.letztes || {}), [art === 'video' ? 'video' : 'musik']: z.id }; this.sichern();
    return `„${kurz(treffer[0].titel || q)}“ läuft auf ${z.name}.`;
  }
  /** Angaben von außen prüfen, bevor sie an Geräte gehen */
  pruefeWas(w) {
    const t = { art: w.art, titel: text(w.titel, 200) || 'Ohne Titel', kanal: text(w.kanal, 120), bild: /^https?:\/\//.test(w.bild || '') ? String(w.bild).slice(0, 500) : '', dauer: +w.dauer || 0 };
    if (w.pos > 0) t.pos = +w.pos;
    if (w.art === 'youtube' && /^[\w-]{11}$/.test(w.id || '')) return { ...t, id: w.id };
    if (w.art === 'datei' && /^[0-9a-f]{16}$/.test(w.id || '')) return { ...t, id: w.id, mime: (this.musik.dateien.get(w.id) || {}).mime };
    if ((w.art === 'url' || w.art === 'radio' || w.art === 'seite') && /^https?:\/\//i.test(w.url || '')) return { ...t, url: String(w.url).slice(0, 2000), mime: text(w.mime, 60) || undefined, live: w.art === 'radio' || !!w.live };
    if (w.art === 'song') return t;
    throw new Meldung('Das lässt sich nicht abspielen.');
  }
  geraetZuZiel(zid) { const m = /^pc#(\d+)$/.exec(zid); return m ? `schirm/player${m[1]}` : zid; }
  async starteAuf(zid, was, { warten = [], ersatz = null } = {}) {
    const m = /^pc#(\d+)$/.exec(zid); let gid = this.geraetZuZiel(zid);
    if (m && was.art === 'seite') { await this.pc.befehl('open', was.url); return this.merke('pc', was); }
    if (m && !this.schirme.has(`player${m[1]}`)) await this.oeffnePlayer(+m[1]);
    const g = this.geraet(gid), k = g.caps;
    if (g.typ === 'schirm') {
      if (was.art === 'seite') throw new Meldung('Webseiten gehen nur auf dem PC oder im Browser des Fernsehers auf.');
      if (was.art === 'song') was = (await this.finde(was.titel, 'song'))[0];
      const d = { ...was }; if (was.art === 'datei') d.url = this.musik.dateiUrl(was.id, '');
      this.anSchirm(g.ref, { tun: 'spiele', was: d });
      this.setzeStand(gid, { playing: true, title: was.titel, artist: was.kanal || '', img: was.bild || '', pos: was.pos || 0, dur: was.dauer || 0 });
    } else if (g.typ === 'alexa') { this.setzeStand(gid, await this.alexa.spiele(g.ref, was)); this.spaeterLesen(gid, 5000); }
    else {
      if (was.art === 'song') was = (await this.finde(was.titel, 'song'))[0];
      if (was.art === 'youtube') { if (!k.yt) throw new Meldung(`${g.name} kann kein YouTube. Nimm eine eigene Datei, Radio oder ein anderes Gerät.`); await this.befehl(gid, 'yt', { id: was.id, pos: was.pos || 0, titel: was.titel }); }
      else if (was.art === 'seite') await this.befehl(gid, 'open', was.url);
      else { if (!k.url) throw new Meldung(`${g.name} nimmt keine Dateien und kein Radio an.`); await this.befehl(gid, 'url', { url: was.art === 'datei' ? this.musik.dateiUrl(was.id, this.basisFuer(g)) : was.url, mime: was.mime, titel: was.titel, pos: was.pos || 0, live: was.live, bild: was.bild }); }
      this.setzeStand(gid, { title: was.titel, artist: was.kanal || '', img: was.bild || '', playing: true });
    }
    this.laeuft.set(gid, { was, warten, ersatz, am: Date.now() }); this.merke(gid, was); this.geaendert('stand');
  }
  merke(gid, was) { if (was.art === 'song') return; const { pos, ...w } = was, gleich = x => (x.id || x.url) === (w.id || w.url); this.konf.zuletzt = [w, ...this.konf.zuletzt.filter(x => !gleich(x))].slice(0, 24); this.sichern(); this.geaendert('zuletzt'); }
  async oeffnePlayer(nr) {
    if (!this.playerLink) throw new Meldung('Der Player ist noch nicht bereit.');
    const id = `player${nr}`; this.wartendeSchirme = this.wartendeSchirme || new Map();
    const da = new Promise((ok, nein) => { const u = setTimeout(() => { this.wartendeSchirme.delete(id); nein(new Meldung('Der Player am PC ist nicht aufgegangen.')); }, 20000); this.wartendeSchirme.set(id, () => { clearTimeout(u); ok(); }); });
    da.catch(() => {}); this.pc.oeffneSpieler(nr, this.playerLink(nr)); await da;
  }
  async naechstes(gid) {
    const l = this.laeuft.get(gid); if (!l) return;
    const [n, ...rest] = l.warten || [];
    if (!n) { this.laeuft.delete(gid); this.setzeStand(gid, { playing: false, title: '', artist: '', img: '', pos: 0, dur: 0 }); if (this.schirme.has(gid.slice(7))) this.anSchirm(gid.slice(7), { tun: 'stop' }); return; }
    await this.starteAuf(gid, n, { warten: rest });
  }
  /** „Hierhin übergeben“: läuft an derselben Stelle auf einem anderen Gerät weiter */
  async uebergib(von, zu) {
    const g = this.geraet(von), l = this.laeuft.get(von), z = this.ziele().find(x => x.id === zu); if (!z) throw new Meldung('Dieses Abspielgerät ist gerade nicht da.');
    if (!l && !g.st.title) throw new Meldung(`Auf ${g.name} läuft gerade nichts.`);
    const was = l ? l.was : (await this.finde([g.st.artist, g.st.title].filter(Boolean).join(' '), 'song'))[0], pos = !was.live && g.st.pos > 5 ? Math.floor(g.st.pos) : 0;
    await this.starteAuf(zu, { ...was, pos }, { warten: l ? l.warten : [] });
    if (g.typ === 'schirm') this.anSchirm(g.ref, { tun: 'stop' }); else await this.befehl(von, g.typ === 'pc' ? 'pause' : 'stop').catch(() => this.befehl(von, 'pause').catch(() => {}));
    this.laeuft.delete(von); this.setzeStand(von, { playing: false, ...(g.typ === 'schirm' ? { title: '', pos: 0, dur: 0, img: '', artist: '' } : {}) });
    return `„${kurz(was.titel)}“ läuft jetzt auf ${z.name} weiter.`;
  }
  async durchsage(t, ids) {
    t = text(t, 500); if (!t) throw new Meldung('Was soll ich sagen?');
    const alle = this.geraete(), gs = ids && ids.length ? alle.filter(g => ids.includes(g.id)) : alle.filter(g => (g.caps || {}).say && g.st.ok !== false && !g.versteckt && !(g.typ === 'schirm' && g.art === 'handy') && !(g.typ === 'pc' && [...this.schirme.values()].some(s => s.art === 'pc')));
    const r = await Promise.allSettled(gs.map(g => this.befehl(g.id, 'say', t))), gut = gs.filter((_, i) => r[i].status === 'fulfilled').map(g => g.name);
    if (!gut.length) throw new Meldung('Es ist gerade kein Gerät da, das sprechen kann.');
    return `Durchsage auf ${liste([...new Set(gut)])}.`;
  }

  // ---------- Szenen ----------
  /** Eigene Szenen und dazu die Routinen von Jarvis */
  szenen() { return [...this.konf.szenen, ...(this.jarvis.routinen || []).filter(n => !this.konf.szenen.some(s => sprache.schlicht(s.name) === sprache.schlicht(n))).map(n => ({ id: `jarvis:${n}`, name: n, symbol: 'jarvis', farbe: '#35c8ff', jarvis: true, schritte: [] }))]; }
  speichereSzene(s) {
    const name = text(s.name, 40), schritte = (s.schritte || []).slice(0, 40).map(x => (typeof x === 'string' ? text(x, 300) : this.pruefeSchnappschuss(x))).filter(Boolean);
    if (!name) throw new Meldung('Die Szene braucht einen Namen.'); if (!schritte.length) throw new Meldung('Die Szene braucht mindestens einen Schritt.');
    const alt = this.konf.szenen.find(x => x.id === s.id); if (this.konf.szenen.some(x => x !== alt && sprache.schlicht(x.name) === sprache.schlicht(name))) throw new Meldung('Eine Szene mit diesem Namen gibt es schon.');
    const neu = { id: alt ? alt.id : neueId(4), name, symbol: text(s.symbol, 20) || 'stern', farbe: /^#[0-9a-f]{6}$/i.test(s.farbe || '') ? s.farbe : '#ffb02e', schritte };
    if (alt) Object.assign(alt, neu); else this.konf.szenen.push(neu);
    this.sichern(); this.geaendert('szenen'); return neu;
  }
  pruefeSchnappschuss(x) { if (!x || !Array.isArray(x.lichter)) return null; return { lichter: x.lichter.slice(0, 60).filter(l => l && typeof l.id === 'string').map(l => ({ id: l.id, on: !!l.on, ...(l.bri ? { bri: klemm(+l.bri || 1, 1, 100) } : {}), ...(/^#[0-9a-f]{6}$/i.test(l.color || '') ? { color: l.color } : {}), ...(l.ct ? { ct: +l.ct } : {}) })) }; }
  /** Merkt sich, wie das Licht gerade eingestellt ist */
  schnappschuss() { return { lichter: this.geraete().filter(g => sprache.LICHT.has(g.kind) && g.st.ok !== false && !g.versteckt).map(g => ({ id: g.id, on: !!g.st.on, ...(g.st.on ? { bri: g.st.bri, ...(g.st.color ? { color: g.st.color } : g.st.ct ? { ct: g.st.ct } : {}) } : {}) })) }; }
  loescheSzene(id) { this.konf.szenen = this.konf.szenen.filter(s => s.id !== id); this.sichern(); this.geaendert('szenen'); }
  async starteSzene(id, quelle, tiefe = 0) {
    const s = this.szenen().find(x => x.id === id); if (!s) throw new Meldung('Diese Szene gibt es nicht mehr.');
    if (s.jarvis) { if (quelle === 'jarvis') throw new Meldung('Das ist deine eigene Routine.'); await this.jarvis.auftrag(s.name); return `Jarvis startet „${s.name}“.`; }
    const fehler = await this.fuehreSchritteAus(s.schritte, quelle, tiefe); this.emit('teil', 'szene', { id });
    if (fehler.length && tiefe) throw new Meldung(fehler[0]); // sonst ginge der Fehler in der äußeren Szene verloren
    return fehler.length ? `„${s.name}“ läuft, aber: ${fehler[0]}` : `„${s.name}“ läuft.`;
  }
  async fuehreSchritteAus(schritte, quelle, tiefe) {
    if (tiefe > 4) throw new Meldung('Diese Szenen starten sich gegenseitig.');
    const fehler = [];
    for (const x of schritte) {
      try {
        if (x.lichter) { const da = new Set(this.geraete().map(g => g.id)), r = await Promise.allSettled(x.lichter.filter(l => da.has(l.id)).map(({ id, ...ch }) => this.setze(id, ch))); const f = r.find(y => y.status === 'rejected'); if (f) throw f.reason; }
        else { const r = await this.sag(x, { quelle: quelle || 'szene', tiefe: tiefe + 1 }); if (!r.ok) fehler.push(r.text); }
      } catch (e) { fehler.push(this.sauber(e).message); }
    }
    return fehler;
  }

  // ---------- Automationen und Timer ----------
  speichereAutomation(a) {
    const w = a.wenn || {}, arten = { zeit: () => /^([01]\d|2[0-3]):[0-5]\d$/.test(w.uhr) && { uhr: w.uhr, tage: tage(w.tage) }, sonne: () => ['auf', 'unter'].includes(w.was) && { was: w.was, versatz: klemm(Math.round(+w.versatz) || 0, -180, 180), tage: tage(w.tage) }, geraet: () => typeof w.id === 'string' && w.id && { id: w.id, an: !!w.an }, start: () => ({}), programm: () => text(w.name, 60) && { name: text(w.name, 60).toLowerCase().replace(/\.exe$/, ''), an: w.an !== false } };
    const tage = t => (Array.isArray(t) ? [...new Set(t.map(Number).filter(n => n >= 0 && n < 7))] : []);
    const wenn = arten[w.art] && arten[w.art](); if (!wenn) throw new Meldung('Der Auslöser ist noch nicht vollständig.');
    const dann = (a.dann || []).slice(0, 20).map(x => text(x, 300)).filter(Boolean); if (!dann.length) throw new Meldung('Es fehlt noch, was passieren soll.');
    const alt = this.konf.automationen.find(x => x.id === a.id), neu = { id: alt ? alt.id : neueId(4), name: text(a.name, 60), an: a.an !== false, wenn: { art: w.art, ...wenn }, dann };
    if (alt) Object.assign(alt, neu); else this.konf.automationen.push(neu);
    this.sichern(); this.geaendert('automationen'); return neu;
  }
  loescheAutomation(id) { this.konf.automationen = this.konf.automationen.filter(a => a.id !== id); this.sichern(); this.geaendert('automationen'); }
  async loese(art, daten = {}) {
    for (const a of this.konf.automationen) {
      const w = a.wenn; if (!a.an || w.art !== art) continue;
      if (art === 'geraet' && (w.id !== daten.id || w.an !== daten.an)) continue;
      if (art === 'programm' && (w.name !== daten.name || w.an !== daten.an)) continue;
      if ((art === 'zeit' || art === 'sonne') && a.id !== daten.id) continue;
      // Zwei Geräte, die sich gegenseitig auslösen, dürfen nicht flackern
      const l = (this.ausgeloest ||= new Map()), jetzt = Date.now(); if (jetzt - (l.get(a.id) || 0) < 3000) continue; l.set(a.id, jetzt);
      const f = await this.arbeite(() => this.fuehreSchritteAus(a.dann, 'automation', 0)).catch(e => [e.message]); this.emit('teil', 'automation', { id: a.id, fehler: f[0] || '' });
    }
  }
  pruefeProgramme(vorher) { if (!vorher || !this.prozesseGesehen) { this.prozesseGesehen = true; return; } const jetzt = this.pc.prozesse, o = s => s.replace(/\.exe$/, ''); for (const p of jetzt) if (!vorher.has(p)) this.loese('programm', { name: o(p), an: true }); for (const p of vorher) if (!jetzt.has(p)) this.loese('programm', { name: o(p), an: false }); }
  /** Solange etwas von allein läuft, darf Android die App nicht schlafen legen */
  async arbeite(f) { this.arbeitet = (this.arbeitet || 0) + 1; this.emit('leitungen'); try { return await f(); } finally { this.arbeitet--; this.emit('leitungen'); } }
  pruefeZeit(jetzt = new Date()) {
    const minute = Math.floor(jetzt / 60e3), alt = this.minute ?? minute; this.minute = minute;
    for (const t of this.konf.timer.filter(x => x.am <= +jetzt)) { this.konf.timer = this.konf.timer.filter(x => x !== t); this.sichern(); this.geaendert('timer'); if (+jetzt - t.am < 10 * 60e3) this.arbeite(() => this.sag(t.text, { quelle: 'timer' })).then(r => this.emit('hinweis', `⏲ ${t.text}: ${r.text}`)).catch(() => {}); }
    if (minute === alt) return;
    // Nach dem Aufwachen des PCs nichts Uraltes nachholen, nur kleine Lücken
    for (let m = Math.max(alt + 1, minute - 3); m <= minute; m++) {
      const d = new Date(m * 60e3), hm = uhrzeit(d), so = this.draussen.sonne(d);
      for (const a of this.konf.automationen) {
        const w = a.wenn; if (!a.an || (w.tage && w.tage.length && !w.tage.includes(d.getDay()))) continue;
        if (w.art === 'zeit' && w.uhr === hm) this.loese('zeit', { id: a.id });
        if (w.art === 'sonne' && so && uhrzeit(new Date(+so[w.was] + w.versatz * 60e3)) === hm) this.loese('sonne', { id: a.id });
      }
    }
  }
  neuerTimer({ s, uhr, text: t }) {
    let am = Date.now() + s * 1000; if (uhr) { const [h, m] = uhr.split(':').map(Number), d = new Date(); d.setHours(h, m, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); am = +d; }
    if (!(am > Date.now()) || am > Date.now() + 7 * 864e5) throw new Meldung('Diese Zeit passt nicht.');
    const x = { id: neueId(4), am, text: t }; this.konf.timer.push(x); this.konf.timer.sort((a, b) => a.am - b.am); this.sichern(); this.geaendert('timer');
    return `Um ${uhrzeit(new Date(am))} Uhr: ${t}.`;
  }

  // ---------- Verstehen ----------
  welt() { return { geraete: this.geraete().filter(g => !g.versteckt), szenen: this.szenen(), ziele: this.ziele(), standard: { tv: this.konf.standard.tv, echo: this.konf.standard.echo } }; }
  /** Ein Satz in normaler Sprache. Was die Zentrale nicht kennt, übernimmt Jarvis. → {ok, text, jarvis?} */
  async sag(t, { quelle = 'app', client = null, tiefe = 0 } = {}) {
    t = text(t, 400); if (!t) return { ok: false, text: 'Ich habe nichts gehört.' };
    for (const r of this.regeln) { const m = r.muster.exec(t); if (m) { try { const a = await r.tu(m, { text: t, quelle }); return { ok: true, text: text(a, 500) || 'Erledigt.' }; } catch (e) { return { ok: false, text: this.sauber(e).message }; } } }
    const anJarvis = /^\s*(?:hey\s+)?jarvis\s*[,:]?\s+(.+)$/i.exec(t), a = sprache.verstehe(t, this.welt());
    if (a) {
      const texte = []; let ok = true;
      for (const x of a) { try { const r = await this.fuehreAus(x, { quelle, client, tiefe }); if (r) texte.push(r); } catch (e) { ok = false; texte.push(this.sauber(e).message); } }
      return { ok, text: [...new Set(texte)].join(' ') || 'Erledigt.', hier: a.find(x => x.fuerHier)?.fuerHier };
    }
    if (!['jarvis', 'szene', 'automation', 'timer', 'tv'].includes(quelle) || (anJarvis && !['jarvis', 'tv'].includes(quelle))) {
      if (this.jarvis.stand().da) { await this.jarvis.auftrag(anJarvis ? anJarvis[1] : t); return { ok: true, jarvis: true, text: 'Jarvis kümmert sich darum.' }; }
      return { ok: false, text: `„${kurz(t)}“ habe ich nicht verstanden.${this.jarvis.stand().gefunden ? ' Jarvis könnte helfen, läuft aber gerade nicht.' : ''}` };
    }
    return { ok: false, text: `„${kurz(t)}“ habe ich nicht verstanden.` };
  }
  async fuehreAus(x, { quelle, client, tiefe }) {
    const namen = ids => liste(ids.map(id => (this.geraete().find(g => g.id === id) || {}).name).filter(Boolean));
    switch (x.tun) {
      case 'setze': {
        const r = await Promise.allSettled(x.ids.map(id => this.setze(id, x.ch))), f = r.filter(y => y.status === 'rejected'); if (f.length === x.ids.length) throw f[0].reason;
        const c = x.ch, n = x.ids.length > 4 ? `${x.ids.length} Geräte` : namen(x.ids), v = x.ids.length > 1 ? 'sind' : 'ist';
        return `${n} ${v} ${c.on === false ? 'aus' : c.bri ? `auf ${c.bri} %` : 'an'}.${f.length ? ' ' + f[0].reason.message : ''}`;
      }
      case 'umschalten': { const gs = x.ids.map(id => this.geraet(id)), an = !gs.some(g => g.st.on); return this.fuehreAus({ tun: 'setze', ids: x.ids, ch: { on: an } }, { quelle, client, tiefe }); }
      case 'befehl': {
        if (x.name === 'system') { await this.pc.befehl('system', x.wert); return this.pc.systemText(x.wert); }
        const g = this.geraet(this.geraetZuZiel(x.id)); await this.befehl(g.id, x.name, x.wert);
        const st = (this.stand.get(g.id) || {}); return x.name === 'vol' || (x.name === 'volStep' && st.vol !== undefined) ? `${g.name}: Lautstärke ${st.vol ?? x.wert}.` : x.name === 'mute' ? `${g.name} ist ${x.wert ? 'stumm' : 'wieder laut'}.` : x.name === 'app' ? `${(g.caps.apps.find(a => a.id === x.wert) || {}).name || 'Die App'} startet auf ${g.name}.` : `${g.name}: erledigt.`;
      }
      case 'medien': { const g = this.amSpielen(x.name === 'play'); if (!g) throw new Meldung('Gerade läuft nirgends etwas.'); await this.befehl(g.id, x.name); return `${g.name}: ${{ play: 'weiter', pause: 'Pause', stop: 'gestoppt', next: 'nächstes', prev: 'zurück', toggle: 'erledigt' }[x.name]}.`; }
      case 'spiele': {
        let ziel = x.ziel; if (ziel === 'hier') { if (!client) ziel = null; else ziel = client.schirm ? `schirm/${client.schirm}` : null; }
        return this.spiele({ suche: x.suche, art: x.art, ziel, danach: x.danach });
      }
      case 'szene': return this.starteSzene(x.id, quelle, tiefe);
      case 'alexa': await this.befehl(x.id, 'alexa', x.text); return `Alexa: „${x.text}“`;
      case 'durchsage': return this.durchsage(x.text, x.ids);
      case 'spaeter': return this.neuerTimer(x);
      case 'warte': if (quelle === 'app') return ''; await new Promise(r => setTimeout(r, klemm(x.s, 0, 600) * 1000)); return '';
      case 'timerWeg': { const n = this.konf.timer.length; this.konf.timer = []; this.sichern(); this.geaendert('timer'); return n ? (n > 1 ? `${n} Timer gelöscht.` : 'Timer gelöscht.') : 'Es läuft kein Timer.'; }
      case 'wasLaeuft': { const l = this.geraete().filter(g => g.st.playing && g.st.title && !g.versteckt); return l.length ? l.map(g => `Auf ${g.name}: ${g.st.title}${g.st.artist ? ' von ' + g.st.artist : ''}.`).join(' ') : 'Gerade läuft nirgends etwas.'; }
      case 'songErkennen': { const s = await this.pc.erkenne(); this.emit('teil', 'erkannt', s); return `Das ist „${s.titel}“ von ${s.kuenstler}.`; }
      case 'stand': return x.ids.map(id => { const g = this.geraet(id); return `${g.name} ist ${g.st.ok === false ? 'nicht erreichbar' : g.st.on ? `an${g.st.bri && g.caps.dim ? `, ${g.st.bri} %` : ''}` : 'aus'}.`; }).join(' ');
      case 'allesAus': return this.allesAus();
      case 'programm': return `${await this.pc.starte(x.name)} startet.`;
      default: throw new Meldung('Das kann ich noch nicht.');
    }
  }
  amSpielen(auchPause) { const gs = this.geraete().filter(g => (g.caps || {}).media && !g.versteckt); return gs.filter(g => g.st.playing).sort((a, b) => ((this.laeuft.get(b.id) || {}).am || 0) - ((this.laeuft.get(a.id) || {}).am || 0))[0] || (auchPause && gs.find(g => g.st.title)) || null; }
  /** Alles außer dem PC (auf dem läuft ja die Zentrale) und außer Geräten, die anbleiben sollen (Router, Kühlschrank) */
  async allesAus() {
    const gs = this.geraete().filter(g => !g.versteckt && g.typ !== 'pc' && !g.bleibtAn), aus = gs.filter(g => g.typ !== 'alexa' && g.typ !== 'schirm' && !(g.caps || {}).nurAbspielen && g.st.on && g.st.ok !== false);
    const still = gs.filter(g => (g.caps || {}).media && g.st.playing && !aus.includes(g)); if (this.pc.an && (this.stand.get('pc') || {}).playing) still.push(this.geraet('pc'));
    const r = await Promise.allSettled([...aus.map(g => this.setze(g.id, { on: false })), ...still.map(g => this.befehl(g.id, g.typ === 'pc' ? 'pause' : 'stop'))]), f = r.filter(x => x.status === 'rejected').length;
    return aus.length + still.length ? `Alles aus.${f ? ` ${f} ${f > 1 ? 'Geräte haben' : 'Gerät hat'} nicht reagiert.` : ''}` : 'Es war schon alles aus.';
  }

  // ---------- Eigene Projekte ----------
  /** Ein Gerät, das ein Plugin oder ein anderes Programm mitbringt */
  erweitere(e, { setze, befehl }) {
    const id = `eigen/${text(e.id, 40).replace(/[^\w.-]/g, '-')}`; if (id === 'eigen/') throw new Meldung('Es fehlt eine id.');
    const c = e.caps || {}, caps = {}; for (const f of ['dim', 'color', 'ct', 'vol', 'volStep', 'mute', 'media', 'seek', 'yt', 'url', 'open', 'say', 'text']) if (c[f]) caps[f] = true; if (Array.isArray(c.apps)) caps.apps = c.apps.slice(0, 40).map(a => ({ id: text(a.id, 100), name: text(a.name, 40) })); if (Array.isArray(c.keys)) caps.keys = c.keys.map(k => text(k, 20)).slice(0, 40); if (c.nurAbspielen) caps.nurAbspielen = true; if (Array.isArray(c.knoepfe)) caps.apps = [...(caps.apps || []), ...c.knoepfe.slice(0, 12).map(k => ({ id: text(k.id || k, 100), name: text(k.name || k, 40) }))];
    if (caps.ct) { caps.ctMin = +c.ctMin || 2700; caps.ctMax = +c.ctMax || 6500; }
    const alt = this.erweiterungen.get(id); this.erweiterungen.set(id, { geraet: { id, ref: id, typ: 'erweiterung', verb: 'eigen', name: text(e.name, 40) || e.id, room: text(e.room || e.raum, 40), kind: text(e.kind || e.art, 20) || 'switch', caps, aliase: (e.aliase || []).map(a => text(a, 40)) }, setze: setze || (async () => null), befehl: befehl || (async () => null) });
    this.setzeStand(id, { ok: true, on: false, ...(e.st || e.stand || {}) }); if (!alt) this.geaendert('geraete'); return id;
  }
  /** Externes Programm: Befehle gehen per POST an seine Rückruf-Adresse auf diesem PC oder im Heimnetz */
  meldeProgramm(d) {
    let u = null; if (d.rueckruf) { try { u = new URL(d.rueckruf); } catch { throw new Meldung('Die Rückruf-Adresse stimmt nicht.'); } if (u.protocol !== 'http:' || !istPrivat(u.hostname)) throw new Meldung('Die Rückruf-Adresse muss im Heimnetz liegen.'); }
    const ruf = async b => { if (!u) return null; const r = await http({ method: 'POST', url: u.href, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b), timeout: 5000 }); if (r.error || r.status >= 400) throw new Meldung(`${text(d.name, 40)} antwortet nicht.`); try { return JSON.parse(r.body).stand || null; } catch { return null; } };
    return this.erweitere(d, { setze: ch => ruf({ tun: 'setze', id: d.id, ...ch }), befehl: (name, wert) => ruf({ tun: 'befehl', id: d.id, name, wert }) });
  }
  hilfe() {
    const g = this.geraete().filter(x => !x.versteckt);
    return { so: 'Schick einen deutschen Satz an /api/sag?text=… – mehr braucht es nicht.', geraete: g.map(x => ({ name: x.name, raum: x.room || undefined, zustand: x.st.ok === false ? 'nicht erreichbar' : x.st.on ? 'an' : 'aus', laeuft: x.st.title || undefined })), abspielen_auf: this.ziele().map(z => z.name), szenen: this.szenen().filter(s => !s.jarvis).map(s => s.name), beispiele: ['Key Light auf 40 Prozent', 'Alles aus', 'Spiel Blinding Lights auf dem Fernseher', 'Spiel Radio WDR 2 auf Alexa', 'Fernseher leiser', 'In 20 Minuten alles aus', 'Durchsage: Essen ist fertig', 'Was läuft gerade?', 'Alexa, wie wird das Wetter'] };
  }
  wecke(mac) { return wecke(mac); }
}
module.exports = Hub;
