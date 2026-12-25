'use strict';
/* Hält eine WebSocket-Verbindung zu einem Fernseher offen und baut sie bei Bedarf neu auf. */
class Leitungen {
  constructor(ruheMs = 5 * 60e3) { this.offen = new Map(); this.ruheMs = ruheMs; }
  /** Liefert die bestehende Leitung oder öffnet eine neue. oeffne() → {zu(), lebt()} */
  async hole(schluessel, oeffne) {
    let e = this.offen.get(schluessel);
    if (!e || (e.fertig && !e.fertig.lebt())) {
      e = {};
      e.warten = oeffne().then(l => (e.fertig = l), f => { if (this.offen.get(schluessel) === e) this.offen.delete(schluessel); throw f; });
      this.offen.set(schluessel, e);
    }
    const l = await e.warten;
    clearTimeout(e.uhr);
    e.uhr = setTimeout(() => this.zu(schluessel), this.ruheMs); e.uhr.unref();
    return l;
  }
  da(schluessel) { const e = this.offen.get(schluessel); return e && e.fertig && e.fertig.lebt() ? e.fertig : null; }
  zu(schluessel) { const e = this.offen.get(schluessel); this.offen.delete(schluessel); if (e) { clearTimeout(e.uhr); if (e.fertig) e.fertig.zu(); } }
}
module.exports = Leitungen;
