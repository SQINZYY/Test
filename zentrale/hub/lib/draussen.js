'use strict';
/* Wetter (Open-Meteo, ohne Konto) und Sonnenstand für den eingestellten Ort */
const { holeJson } = require('./util.js');

const TEXTE = { 0: 'Klar', 1: 'Fast klar', 2: 'Wolkig', 3: 'Bedeckt', 45: 'Nebel', 48: 'Nebel', 51: 'Niesel', 53: 'Niesel', 55: 'Niesel', 56: 'Eisregen', 57: 'Eisregen', 61: 'Leichter Regen', 63: 'Regen', 65: 'Starker Regen', 66: 'Eisregen', 67: 'Eisregen', 71: 'Leichter Schnee', 73: 'Schnee', 75: 'Viel Schnee', 77: 'Schneegriesel', 80: 'Schauer', 81: 'Schauer', 82: 'Starke Schauer', 85: 'Schneeschauer', 86: 'Schneeschauer', 95: 'Gewitter', 96: 'Gewitter', 99: 'Gewitter' };
const bild = c => (c <= 1 ? 'klar' : c <= 3 ? 'wolken' : c < 50 ? 'nebel' : c >= 95 ? 'gewitter' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'schnee' : 'regen');

/** Sonnenauf- und -untergang als Zeitpunkte (Näherung, auf wenige Minuten genau). null in Polarnacht/-tag */
function sonne(lat, lon, tag = new Date()) {
  const rad = Math.PI / 180, mittag = Date.UTC(tag.getFullYear(), tag.getMonth(), tag.getDate(), 12), n = mittag / 864e5 + 2440587.5 - 2451545.0 - lon / 360 + 0.0008;
  const M = (357.5291 + 0.98560028 * n) % 360, C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad), L = (M + C + 282.9372) % 360;
  const t = 2451545.0 + n + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * L * rad), d = Math.asin(Math.sin(L * rad) * Math.sin(23.44 * rad));
  const w = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(d)) / (Math.cos(lat * rad) * Math.cos(d));
  if (Math.abs(w) > 1) return null;
  const h = Math.acos(w) / rad / 360, zu = j => new Date((j - 2440587.5) * 864e5);
  return { auf: zu(t - h), unter: zu(t + h) };
}

class Draussen {
  constructor({ konf, api = 'https://api.open-meteo.com', orte = 'https://geocoding-api.open-meteo.com' }) { Object.assign(this, { konf, api, orte }); this.letztes = null; this.am = 0; }
  sonne(tag) { return this.konf.ort ? sonne(this.konf.ort.lat, this.konf.ort.lon, tag) : null; }
  async sucheOrt(q) {
    const j = await holeJson({ url: `${this.orte}/v1/search?count=6&language=de&name=${encodeURIComponent(q)}`, timeout: 6000 });
    return (j.results || []).map(o => ({ name: o.name, zusatz: [o.admin1, o.country].filter(Boolean).join(', '), lat: o.latitude, lon: o.longitude }));
  }
  /** Wetter, höchstens 15 Minuten alt. Ob es Tag ist, sagt der Sonnenstand von jetzt */
  async wetter() {
    const w = await this.holeWetter(), s = w && this.sonne(), j = Date.now(); return s ? { ...w, tag: j > +s.auf && j < +s.unter } : w;
  }
  async holeWetter() {
    const o = this.konf.ort; if (!o) return null;
    if (this.letztes && Date.now() - this.am < 15 * 60e3) return this.letztes;
    try {
      const j = await holeJson({ url: `${this.api}/v1/forecast?latitude=${o.lat}&longitude=${o.lon}&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto`, timeout: 7000 });
      this.letztes = { ort: o.name, grad: Math.round(j.current.temperature_2m), text: TEXTE[j.current.weather_code] || '', bild: bild(j.current.weather_code), tag: !!j.current.is_day, tage: j.daily.time.map((t, i) => ({ tag: t, max: Math.round(j.daily.temperature_2m_max[i]), min: Math.round(j.daily.temperature_2m_min[i]), regen: j.daily.precipitation_probability_max[i], bild: bild(j.daily.weather_code[i]) })) };
      this.am = Date.now();
    } catch { this.am = Date.now() - 12 * 60e3; }
    return this.letztes;
  }
}
module.exports = Object.assign(Draussen, { sonne });
