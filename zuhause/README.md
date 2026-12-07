# Zuhause

[← Alle Projekte](../README.md)

Smart-Home-App für Android: alle Geräte, die du willst, an einem Ort ein- und ausschalten und Lichter dimmen,
nach Räumen sortiert. Die App spricht **direkt im WLAN** mit deinen Geräten, ohne Cloud und ohne Konto.

**APK:** [`release/Zuhause.apk`](release/Zuhause.apk) (ab Android 7, ca. 90 KB).

## Installieren

1. `release/Zuhause.apk` aufs Handy laden und öffnen.
2. Wenn Android fragt: „Unbekannte Apps installieren“ für den Browser bzw. Dateimanager erlauben.
3. Play Protect warnt eventuell, weil die App nicht aus dem Play Store kommt. Dann „Trotzdem installieren“ wählen.

Zum Ausprobieren ohne echte Geräte: beim ersten Start auf **„Erst mal mit Demo-Geräten ausprobieren“** tippen.

## Bedienen

- **Kachel antippen**: Gerät an/aus.
- **Über die Kachel wischen** (nach links oder rechts): Licht dimmen bzw. Ventilator-Stufe ändern. Ganz nach links heißt aus.
- **Lange drücken** oder **⋯**: Details mit großem Helligkeitsregler, Farben, Weißton (warm bis kalt), Name, Raum,
  Symbol, Favorit.
- **Raum-Knopf ⏻** neben jedem Raum: ganzen Raum aus- bzw. einschalten. **„Alles aus“** oben schaltet alles ab.
  Geräte mit „Bei ‚Alles aus‘ anlassen“ (z. B. Kühlschrank, Router) bleiben dabei an.
- **Szenen**: z. B. „Filmabend“ speichert, welche Geräte an/aus sind, mit Helligkeit und Farbe. Ein Tipp stellt alles so ein.
  „So wie gerade“ übernimmt den aktuellen Zustand.
- **Geräte**: Hier legst du mit dem Schalter neben jedem Gerät fest, **welche Geräte auf der Startseite erscheinen**.
  Außerdem kannst du Verbindungen verwalten und Räume sortieren und umbenennen.

Die App fragt den Zustand der Geräte alle paar Sekunden ab, solange sie offen ist. Wenn also jemand am Wandschalter
schaltet, siehst du das. Einstellbar unter ⚙, dort gibt es auch Hell/Dunkel und Backup.

## Welche Geräte?

| Verbindung | Was geht | Einrichten |
|---|---|---|
| **Home Assistant** | Lichter (Helligkeit, Farbe, Weißton), Schalter, Steckdosen, Ventilatoren (Stufe), Fernseher, Heizungen; Räume werden übernommen | Adresse + langlebiges Zugangstoken (Profil → Sicherheit → Langlebige Zugangstoken) |
| **Philips Hue** | Lampen (Helligkeit, Farbe, Weißton), Hue-Steckdosen; Räume aus der Hue-App | IP der Bridge, dann den Knopf auf der Bridge drücken |
| **Shelly** Gen 1–4 | Relais/Schalter, Steckdosen, Dimmer, RGB/RGBW | IP-Adresse (Gen 1 auch mit Passwort) |
| **Tasmota** | Steckdosen, Mehrfach-Relais, dimmbare und farbige Lampen | IP-Adresse, ggf. Web-Passwort |
| **WLED** | LED-Streifen (Helligkeit, Farbe) | IP-Adresse |
| **Eigenes Gerät** | Alles, was sich per Web-Adresse schalten lässt (z. B. ESPHome, eigene Bastelprojekte) | Adressen für An, Aus und optional Dimmen (`{wert}` = 1–100, `{wert255}` = 1–255) |

**„Im WLAN suchen“** findet Shelly, Tasmota, WLED, Hue Bridges und Home Assistant automatisch. Nach dem Verbinden
wählst du aus, welche Geräte du sehen willst.

Geräte, die nur über eine Hersteller-Cloud laufen (z. B. Tapo, Tuya/Smart Life, IKEA Dirigera, Zigbee-Sticks),
bindest du am einfachsten über **Home Assistant** ein. Dann tauchen sie hier automatisch mit auf.

Noch nicht unterstützt: Shelly Gen 2+ mit eingeschaltetem Passwortschutz (dafür in der Shelly-App den Schutz ausschalten
oder das Gerät über Home Assistant einbinden).

## Daten

Alles bleibt auf dem Handy. Updates der APK (gleiche Signatur) behalten die Einstellungen. Das Backup (⚙ → Backup teilen)
enthält auch die Zugangsdaten (Home-Assistant-Token, Hue-Schlüssel, Passwörter). Schick es also nur an dich selbst.

## Aufbau

- `app/assets/www/drivers.js`: Anbindung der Geräte (Home Assistant, Hue, Shelly, Tasmota, WLED, eigene URL, Demo)
- `app/assets/www/app.js`, `index.html`, `styles.css`: Oberfläche
- `app/java/…/Net.java`: HTTP zu den Geräten (ohne CORS-Grenzen, selbst signierte Zertifikate nur im Heimnetz) und WLAN-Suche
- `app/java/…/MainActivity.java`: WebView-Hülle: Speicher, Vibration, Teilen, Zwischenablage, Hell/Dunkel
- `tools/mock-devices.js`: nachgebaute Geräte zum Testen. `node zuhause/tools/mock-devices.js` startet sie auf Port 9100 ff.
- `tools/test-drivers.js`: Tests aller Anbindungen gegen die nachgebauten Geräte: `node zuhause/tools/test-drivers.js`
- `tools/build.sh`: baut die APK ohne Android SDK (nutzt `tools/sign_apk.py` und die Werkzeuge des Repos)
- `tools/make_icons.py`: erzeugt die PNG-Icons
