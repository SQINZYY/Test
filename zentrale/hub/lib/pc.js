'use strict';
/*
 * Der PC selbst als Gerät: Lautstärke, laufende Musik, Sperren, Herunterfahren, Programme, Player auf einem Bildschirm.
 * Was nur Windows kann, erledigt Zentrale.exe. Sie startet die Zentrale und beantwortet Aufträge als JSON-Zeilen über stdin/stdout.
 */
const fs = require('node:fs'), path = require('node:path'), readline = require('node:readline'), os = require('node:os');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { Meldung, liesJson, http, klemm, BUCHSTABEN } = require('./util.js');

const NURWORT = new RegExp(`[^${BUCHSTABEN}]`, 'g');
const TASTEN = ['hoch', 'runter', 'links', 'rechts', 'ok', 'zurueck', 'leertaste', 'vollbild', 'tab', 'home'];
const SYSTEM = { sperren: 'PC gesperrt.', monitorAus: 'Bildschirme sind aus.', schlafen: 'PC geht schlafen.', aus: 'PC fährt in 30 Sekunden herunter. „Herunterfahren abbrechen“ stoppt das.', neustart: 'PC startet in 30 Sekunden neu. „Herunterfahren abbrechen“ stoppt das.', abbrechen: 'Herunterfahren abgebrochen.' };

class Pc extends EventEmitter {
  constructor({ daten, ein = process.stdin, aus = process.stdout, an = process.env.ZENTRALE_HELFER === '1', couch = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'CouchRemote', 'config.json'), edge }) {
    super(); Object.assign(this, { daten, aus, an, couch, edge }); this.nr = 0; this.warten = new Map(); this.monitore = []; this.programme = []; this.prozesse = new Set(); this.spieler = new Map();
    if (!an) return;
    readline.createInterface({ input: ein }).on('line', z => {
      let n; try { n = JSON.parse(z); } catch { return; }
      const w = this.warten.get(n.id); if (w) { this.warten.delete(n.id); w(n); } else if (n.ereignis) this.emit('ereignis', n);
    }).on('close', () => this.emit('weg'));
  }
  /** Auftrag an Zentrale.exe */
  tu(tun, daten = {}, ms = 8000) {
    if (!this.an) return Promise.reject(new Meldung('Das geht nur, wenn die Zentrale auf einem Windows-PC läuft.'));
    return new Promise((ok, nein) => {
      const id = ++this.nr, uhr = setTimeout(() => { this.warten.delete(id); nein(new Meldung('Windows antwortet nicht.')); }, ms);
      this.warten.set(id, n => { clearTimeout(uhr); if (n.ok) ok(n); else nein(new Meldung(n.fehler || 'Das hat Windows nicht angenommen.')); });
      this.aus.write(JSON.stringify({ id, tun, ...daten }) + '\n');
    });
  }
  async start() {
    if (!this.an) return;
    await Promise.all([this.liesMonitore(), this.tu('programme', {}, 20000).then(r => { this.programme = r.liste.filter(p => p.name && p.id); }).catch(() => {})]);
  }
  async liesMonitore() { try { this.monitore = (await this.tu('monitore')).liste; } catch { /* dann ohne Auswahl */ } return this.monitore; }
  get kannErkennen() { return fs.existsSync(this.couch); }
  caps() { return { vol: true, volStep: true, mute: true, media: true, seek: true, keys: TASTEN, system: Object.keys(SYSTEM), programme: true, say: true, erkennen: this.kannErkennen }; }
  async stand() {
    const r = await this.tu('stand'), m = r.medien || {};
    this.prozesse = new Set((r.prozesse || []).map(p => p.toLowerCase()));
    return { ok: true, on: true, vol: r.vol, mute: !!r.mute, playing: !!m.spielt, title: m.titel || '', artist: m.kuenstler || '', app: m.app || '', pos: m.pos || 0, dur: m.dauer || 0 };
  }
  async befehl(name, w, st = {}) {
    switch (name) {
      case 'vol': w = klemm(Math.round(w), 0, 100); await this.tu('laut', { wert: w }); return { vol: w, ...(w ? { mute: false } : {}) };
      case 'volStep': return this.befehl('vol', (st.vol ?? 50) + w);
      case 'mute': await this.tu('stumm', { an: !!w }); return { mute: !!w };
      case 'toggle': case 'play': case 'pause': case 'stop': case 'next': case 'prev': await this.tu('medien', { was: name }); return name === 'toggle' ? { playing: !st.playing } : name === 'play' ? { playing: true } : name === 'pause' || name === 'stop' ? { playing: false } : null;
      case 'seek': await this.tu('medien', { was: 'seek', wert: Math.max(0, +w || 0) }); return { pos: +w || 0 };
      case 'key': if (!TASTEN.includes(w)) throw new Meldung('Diese Taste gibt es nicht.'); await this.tu('taste', { name: w }); return null;
      case 'say': await this.tu('sprich', { text: String(w).slice(0, 500) }, 20000); return null;
      case 'open': if (!/^https?:\/\//i.test(w)) throw new Meldung('Das ist keine Internetadresse.'); await this.tu('oeffne', { ziel: w }); return null;
      case 'system': if (!SYSTEM[w]) throw new Meldung('Das kann der PC nicht.'); await this.tu('system', { was: w }); return null;
      default: throw new Meldung('Das kann der PC nicht.');
    }
  }
  systemText(w) { return SYSTEM[w] || ''; }
  /** Programm aus dem Startmenü, möglichst genau getroffen */
  findeProgramm(name) {
    const s = x => x.toLowerCase().normalize('NFC').replace(NURWORT, ''), n = s(name); if (!n) return null;
    const l = this.programme.map(p => ({ p, s: s(p.name) })), kurz = f => l.filter(f).sort((a, b) => a.s.length - b.s.length)[0];
    const t = l.find(x => x.s === n) || kurz(x => x.s.startsWith(n)) || (n.length > 2 && kurz(x => x.s.includes(n))); return t ? t.p : null;
  }
  async starte(name) {
    const p = this.findeProgramm(name); if (!p) throw new Meldung(`„${name}“ habe ich auf dem PC nicht gefunden.`);
    await this.tu('programm', { ziel: p.id }); return p.name;
  }
  async erkenne() {
    const k = liesJson(this.couch, null); if (!k || !k.pin) throw new Meldung('Die Song-Erkennung braucht CouchRemote auf dem PC.');
    const r = await http({ method: 'POST', url: `http://127.0.0.1:${k.port || 8765}/api/recognize`, headers: { 'X-Pin': String(k.pin) }, timeout: 45000 });
    if (r.error) throw new Meldung('CouchRemote läuft gerade nicht. Starte es am PC, dann erkenne ich Songs.');
    let j; try { j = JSON.parse(r.body); } catch { throw new Meldung('CouchRemote hat unerwartet geantwortet.'); }
    if (!j.ok || !j.song) throw new Meldung(j.error || 'Den Song habe ich nicht erkannt.');
    return { titel: j.song.title || '', kuenstler: j.song.artist || '' };
  }

  // ---------- Player auf einem Bildschirm ----------
  edgePfad() {
    if (this.edge) return this.edge;
    for (const b of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]) for (const p of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) if (b && fs.existsSync(path.join(b, p))) return path.join(b, p);
    return null;
  }
  /** Öffnet den Player randlos auf einem Bildschirm. Ein eigenes Profil sorgt dafür, dass Ton ohne Klick startet und nichts mit dem Browser des Nutzers gemischt wird. */
  oeffneSpieler(nr, url) {
    const alt = this.spieler.get(nr); if (alt && alt.exitCode === null) return;
    const exe = this.edgePfad(); if (!exe) throw new Meldung('Auf dem PC fehlt Microsoft Edge oder Google Chrome.');
    const m = this.monitore[nr] || this.monitore[0] || { x: 0, y: 0, b: 1280, h: 720 };
    const p = spawn(exe, [`--app=${url}`, `--user-data-dir=${path.join(this.daten, 'player', String(nr))}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeSidebarV2,TranslateUI,HardwareMediaKeyHandling', `--window-position=${m.x + 40},${m.y + 40}`, `--window-size=${Math.min(1280, m.b)},${Math.min(720, m.h)}`, '--start-fullscreen'], { stdio: 'ignore', windowsHide: false });
    p.on('error', () => {}); p.on('exit', () => { if (this.spieler.get(nr) === p) this.spieler.delete(nr); this.emit('spielerZu', nr); });
    this.spieler.set(nr, p);
    if (this.an && this.monitore.length) this.tu('fenster', { pid: p.pid, x: m.x, y: m.y, b: m.b, h: m.h }, 25000).then(() => this.emit('spielerSitzt', nr), e => console.error('Player-Fenster:', e.message));
  }
  schliesseSpieler(nr) { const p = this.spieler.get(nr); if (p) p.kill(); }
  ende() { for (const nr of this.spieler.keys()) this.schliesseSpieler(nr); }
}
module.exports = Object.assign(Pc, { TASTEN });
