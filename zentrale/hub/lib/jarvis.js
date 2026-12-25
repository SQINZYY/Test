'use strict';
/*
 * Verbindung zu Jarvis auf demselben PC.
 *
 * Jarvis legt Anschluss und Schlüssel in daten/laufend.json ab, solange er läuft. Die Zentrale hört dauerhaft leise mit
 * (wie das Stream Deck, ?deck=1: das zählt für Jarvis nicht als offenes Fenster) und öffnet erst für einen Auftrag ein volles Gespräch.
 */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');
const { liesJson, Meldung } = require('./util.js');

const NAMEN = { startet: 'Startet', bereit: 'Bereit', hoert: 'Hört zu', gespraech: 'Hört noch zu', denkt: 'Arbeitet', spricht: 'Spricht', fragt: 'Braucht dein Ja', aus: 'Aus' };

class Jarvis extends EventEmitter {
  constructor({ konf, sichern, orte }) {
    super();
    Object.assign(this, { konf, sichern, orte: orte || [path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Dokumente'), path.join(os.homedir(), 'OneDrive', 'Documents'), path.join(os.homedir(), 'OneDrive', 'Dokumente'), path.join(os.homedir(), 'Desktop'), os.homedir()] });
    this.zustand = 'aus'; this.stumm = false; this.frage = null; this.verlauf = []; this.leise = null; this.laut = null; this.routinenStand = '';
  }
  /** Sucht Jarvis' Datenordner: ein Unterordner mit daten/laufend.json oder daten/einstellungen.json neben programm/jarvis.exe */
  finde() {
    const passt = o => { try { return fs.existsSync(path.join(o, 'daten', 'laufend.json')) || (fs.existsSync(path.join(o, 'daten')) && fs.existsSync(path.join(o, 'programm', 'jarvis.exe'))); } catch { return false; } };
    if (this.konf.pfad && passt(this.konf.pfad)) return this.konf.pfad;
    for (const ort of this.orte) {
      let liste; try { liste = fs.readdirSync(ort, { withFileTypes: true }); } catch { continue; }
      for (const e of liste) if (e.isDirectory() && !e.name.startsWith('.') && passt(path.join(ort, e.name))) { this.konf.pfad = path.join(ort, e.name); this.sichern(); return this.konf.pfad; }
    }
    return null;
  }
  start() { const runde = () => { try { this.schau(); } catch { /* nächster Versuch */ } }; runde(); this.uhr = setInterval(runde, 4000); this.uhr.unref(); }
  ende() { clearInterval(this.uhr); for (const w of [this.leise, this.laut]) if (w) w.terminate(); }
  schau() {
    if (this.konf.aus) { if (this.leise) this.leise.close(); return; }
    if (!this.pfad || !fs.existsSync(this.pfad)) { if (this.naechsteSuche > Date.now()) return; this.naechsteSuche = Date.now() + 60e3; this.pfad = this.finde(); if (!this.pfad) return; }
    this.liesRoutinen();
    if (!this.leise) this.verbinde('/ws?deck=1', 'leise');
  }
  liesRoutinen(roh = liesJson(path.join(this.pfad, 'daten', 'routinen.json'), [])) {
    if (roh && Array.isArray(roh.routinen)) roh = roh.routinen;
    const namen = (Array.isArray(roh) ? roh.map(r => (typeof r === 'string' ? r : r && r.name)) : Object.keys(roh || {})).filter(n => typeof n === 'string' && n.trim());
    if (JSON.stringify(namen) !== this.routinenStand) { this.routinenStand = JSON.stringify(namen); this.routinen = namen; this.emit('routinen', namen); }
  }
  verbinde(pfad, feld) {
    const l = liesJson(path.join(this.pfad, 'daten', 'laufend.json'), null);
    if (!l || !l.port || !l.schluessel) return null;
    const ws = new WebSocket(`ws://127.0.0.1:${l.port}${pfad}`, { headers: { Origin: `http://127.0.0.1:${l.port}`, Cookie: `jarvis=${l.schluessel}` }, handshakeTimeout: 4000 });
    this[feld] = ws;
    ws.on('message', d => { let n; try { n = JSON.parse(d); } catch { return; } this.empfange(n, feld); });
    ws.on('error', () => {});
    ws.on('close', () => { if (this[feld] === ws) this[feld] = null; if (feld === 'leise') this.setze({ zustand: 'aus', frage: null }); });
    return ws;
  }
  setze(neu) { const vorher = JSON.stringify(this.stand()); Object.assign(this, neu); if (JSON.stringify(this.stand()) !== vorher) this.emit('stand', this.stand()); }
  stand() { return { da: this.zustand !== 'aus', gefunden: !!this.pfad, zustand: this.zustand, text: NAMEN[this.zustand] || this.zustand, stumm: this.stumm, frage: this.frage }; }
  zeile(wer, text, weiter) {
    const l = this.verlauf[this.verlauf.length - 1];
    if (weiter && l && l.wer === wer) { l.text += ' ' + text; this.emit('zeile', l, true); return; }
    const z = { wer, text, am: Date.now() }; this.verlauf.push(z); if (this.verlauf.length > 60) this.verlauf.shift(); this.emit('zeile', z, false);
  }
  empfange(n, feld) {
    if (n.typ === 'start') this.setze({ zustand: n.zustand, stumm: !!n.stumm, ...(feld === 'laut' ? { frage: n.frage || null } : {}) });
    else if (n.typ === 'zustand') this.setze({ zustand: n.wert });
    else if (n.typ === 'stumm') this.setze({ stumm: !!n.an });
    if (feld !== 'laut') return;
    if (Array.isArray(n.routinen)) this.liesRoutinen(n.routinen);
    if (n.typ === 'nutzer') this.zeile('du', n.text);
    else if (n.typ === 'antwort_neu') this.neu = true;
    else if (n.typ === 'antwort') { this.zeile('jarvis', n.text, !this.neu); this.neu = false; }
    else if (n.typ === 'fehler') this.zeile('fehler', n.text);
    else if (n.typ === 'frage') this.setze({ frage: { id: n.id, frage: n.frage, details: n.details || '' } });
    else if (n.typ === 'frage_ende') this.setze({ frage: null });
    this.ruhe();
  }
  /** Das volle Gespräch schließt sich, wenn zwei Minuten nichts war */
  ruhe() { clearTimeout(this.ruheUhr); this.ruheUhr = setTimeout(() => this.laut && this.laut.close(), 120e3); this.ruheUhr.unref(); }
  async gespraech() {
    if (this.laut && this.laut.readyState === 1) return this.laut;
    if (!this.pfad) this.pfad = this.finde();
    const ws = this.pfad && (this.laut || this.verbinde('/ws', 'laut'));
    if (!ws) throw new Meldung('Jarvis läuft gerade nicht. Starte ihn am PC.');
    await new Promise((ok, nein) => { ws.once('open', ok); const f = () => nein(new Meldung('Jarvis läuft gerade nicht. Starte ihn am PC.')); ws.once('error', f); ws.once('close', f); });
    this.ruhe(); return ws;
  }
  async sende(typ, daten = {}) { (await this.gespraech()).send(JSON.stringify({ typ, ...daten })); }
  auftrag(text) { this.neu = true; return this.sende('text', { text: String(text).slice(0, 2000) }); }
  antworte(id, ja) { this.setze({ frage: null }); return this.sende('antwort', { id, ja: !!ja }); }
  tu(was) {
    if (was === 'stopp' || was === 'zuhoeren') { if (this.leise && this.leise.readyState === 1) { this.leise.send(JSON.stringify({ typ: was })); return Promise.resolve(); } return this.sende(was); }
    if (was === 'stumm') return this.sende('stumm', { an: !this.stumm });
    throw new Meldung('Das kann Jarvis nicht.');
  }
}
module.exports = Jarvis;
