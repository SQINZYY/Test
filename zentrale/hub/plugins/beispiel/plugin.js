'use strict';
/*
 * Beispiel für eine Erweiterung. Kopiere den Ordner „beispiel“ nach %APPDATA%\Zentrale\plugins und starte die Zentrale neu.
 * Danach gibt es das Gerät „Beispiel-Lampe“, und der Satz „wirf eine Münze“ geht überall: am Handy, über Jarvis, in Szenen.
 */
module.exports = zentrale => {
  // Ein Gerät. „melde“ sagt der Zentrale später Bescheid, wenn sich etwas ändert.
  const melde = zentrale.geraet({
    id: 'lampe', name: 'Beispiel-Lampe', art: 'lamp', caps: { dim: true }, stand: { on: false, bri: 50 },
    async setze(aenderung) {
      // Hier das echte Gerät schalten, zum Beispiel: await zentrale.http({ url: 'http://192.168.178.50/an' });
      return aenderung;
    }
  });

  // Ein eigener Satz
  zentrale.satz(/^wirf eine münze/i, () => (Math.random() < 0.5 ? 'Kopf.' : 'Zahl.'));

  // Etwas regelmäßig tun
  zentrale.alle(3600, () => melde({ ok: true }));
};
