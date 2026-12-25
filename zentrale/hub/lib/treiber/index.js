'use strict';
/*
 * Alle Treiber. Ein Treiber verbindet eine Art von Gerät mit der Zentrale:
 *
 *   label                               Name für die Oberfläche
 *   geraete(verb)                       → [{ref, name, room, kind, caps, st}]
 *   stand(verb, geraete)                → {ref: zustand}
 *   setze(verb, geraet, aenderung)      → neuer Zustand oder null     (an/aus, Helligkeit, Farbe, Weißton)
 *   befehl(verb, geraet, name, wert)    → neuer Zustand oder null     (Lautstärke, Tasten, Abspielen …)
 *
 * caps sagt, was ein Gerät kann: dim, color, ct, vol, volStep, mute, media, seek, keys, apps, yt, url, open, say, text
 */
const Z = require('./zuhause-drivers.js');
const { Meldung, http } = require('../util.js');

/** Treiber aus der App „Zuhause“ in die Form der Zentrale bringen */
function ausZuhause(typ) {
  const d = Z.DRIVERS[typ];
  return {
    label: d.label,
    async pruefe(verb) { if (d.check) await d.check(http, verb); },
    geraete: verb => d.discover(http, verb),
    stand: (verb, geraete) => d.poll(http, verb, geraete),
    setze: (verb, g, ch) => d.set(http, verb, g, ch),
    async befehl(verb, g, name, wert) {
      if (typ !== 'ha' || !g.ref.startsWith('media_player.')) throw new Meldung('Das kann dieses Gerät nicht.');
      const dienst = { vol: 'volume_set', mute: 'volume_mute', toggle: 'media_play_pause', play: 'media_play', pause: 'media_pause', stop: 'media_stop', next: 'media_next_track', prev: 'media_previous_track', url: 'play_media' }[name];
      if (!dienst) throw new Meldung('Das kann dieses Gerät nicht.');
      const daten = { entity_id: g.ref };
      if (name === 'vol') daten.volume_level = wert / 100;
      if (name === 'mute') daten.is_volume_muted = !!wert;
      if (name === 'url') Object.assign(daten, { media_content_id: wert.url, media_content_type: /^video/.test(wert.mime || '') ? 'video' : 'music' });
      const r = await http({ method: 'POST', url: `${d.base(verb)}/api/services/media_player/${dienst}`, headers: d.headers(verb), body: JSON.stringify(daten), timeout: 8000 });
      if (r.error || r.status >= 400) throw new Meldung('Home Assistant hat den Befehl nicht angenommen.');
      return null;
    }
  };
}

module.exports = env => ({
  keylight: require('./keylight.js')(env),
  samsung: require('./samsung.js')(env),
  lg: require('./lg.js')(env),
  cast: require('./cast.js')(env),
  dlna: require('./dlna.js')(env),
  dial: require('./dial.js')(env),
  ...Object.fromEntries(['ha', 'hue', 'shelly', 'tasmota', 'wled', 'url', 'demo'].map(t => [t, ausZuhause(t)]))
});
module.exports.zuhause = Z;
