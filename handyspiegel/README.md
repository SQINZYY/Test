# Handy-Spiegel

[← Alle Projekte](../README.md)

Erweiterung für Opera, die dein **Android-Handy in der Seitenleiste** zeigt – und du bedienst es direkt dort mit Maus und Tastatur.
Das Handy hängt per USB-Kabel am PC; es läuft alles im Browser, ohne zusätzliches Programm und ohne Internet.

**Download:** [`release/HandySpiegel.zip`](release/HandySpiegel.zip) (ca. 200 KB)

Funktioniert auch in Chrome und Edge (dort als Seitenbereich über das Symbol in der Symbolleiste).

## Installieren (Opera)

1. [`HandySpiegel.zip`](release/HandySpiegel.zip) herunterladen und entpacken (Rechtsklick → „Alle extrahieren“).
   Es entsteht der Ordner `HandySpiegel`.
2. In Opera `opera://extensions` öffnen und oben rechts den **Entwicklermodus** einschalten.
3. **Entpackte Erweiterung laden** → den Ordner `HandySpiegel` auswählen (der, in dem `manifest.json` liegt).
4. Unten in der Seitenleiste auf **⋯** klicken (Seitenleiste anpassen) und unter **Erweiterungen** „Handy-Spiegel“ einschalten.
   Jetzt hat die Seitenleiste ein neues Symbol (blaues Handy).

Den Ordner nicht löschen – Opera lädt die Erweiterung von dort.

## Handy vorbereiten (einmalig)

1. **Entwickleroptionen freischalten:** Einstellungen → Über das Telefon
   (Samsung: Telefoninfo → Softwareinformationen) → 7× auf **Buildnummer** tippen.
2. **USB-Debugging einschalten:** Einstellungen → Entwickleroptionen → **USB-Debugging**.
3. Handy mit einem **Datenkabel** anschließen (reine Ladekabel gehen nicht).

## Benutzen

1. In der Seitenleiste auf das Handy-Symbol klicken → **Verbinden** → dein Handy in der Liste auswählen.
2. Auf dem Handy erscheint „USB-Debugging zulassen?“ → Haken bei **Immer von diesem Computer zulassen** → **Zulassen**.
3. Fertig – das Handy-Bild erscheint. Ab jetzt verbindet sich die Seitenleiste automatisch, sobald das Handy eingesteckt ist.

| Am PC | Auf dem Handy |
|---|---|
| Klicken | Tippen |
| Ziehen | Wischen |
| Mausrad | Scrollen |
| Rechtsklick oder Esc | Zurück |
| Mittelklick | Startbildschirm |
| Tippen auf der Tastatur (vorher ins Bild klicken) | Text eingeben, Enter, Pfeiltasten, Strg+A/C/X/Z … |
| Strg+V | Text vom PC einfügen |
| Am Handy etwas kopieren | landet in der Zwischenablage des PCs |
| Touchscreen am Laptop | Mehrfinger-Gesten (z. B. Zoomen) |

**Leiste unter dem Bild:** Leiser · Lauter · Drehen · Benachrichtigungen · Screenshot (landet im Download-Ordner) ·
Handy-Display aus (der Spiegel läuft weiter, spart Akku) · Ein-/Aus-Taste.
Ganz unten: **Zurück**, **Startbildschirm**, **Zuletzt verwendet**.

**Oben rechts:** ↗ öffnet den Spiegel in einem eigenen, größeren Fenster (beim Schließen kehrt er in die Seitenleiste zurück) ·
Einstellungen · Trennen.

**Einstellungen:** Bildqualität (720p bis Original), Datenrate, Bilder pro Sekunde, Handy-Display beim Spiegeln ausschalten,
Handy wach halten, Berührungen anzeigen, Zwischenablage abgleichen, automatisch verbinden, Zusatzleiste ein/aus.

Ist die Seitenleiste länger als eine Minute zu, pausiert die Übertragung (spart Akku) und startet beim Öffnen von selbst wieder.
Ton wird nicht übertragen – er kommt weiter aus dem Handy.

### Ohne Kabel oder mit iPhone

**„Ohne Kabel: Fenster einer Spiegel-App anzeigen“** zeigt ein beliebiges Fenster in der Seitenleiste an, z. B. von
*Smartphone-Link* (Windows), *scrcpy* oder einer AirPlay-Empfänger-App fürs iPhone. Das ist nur eine Ansicht – gesteuert wird
dann in der jeweiligen App.

## Probleme

- **Handy taucht in der Auswahl nicht auf** – unter „Verbinden“ auf **Handy wird nicht gefunden?** klicken. Dort zeigt der
  Browser *alle* USB-Geräte; nach Auswahl des Handys steht da, woran es liegt (USB-Debugging aus, Kabel lädt nur, iPhone,
  Fastboot-Modus …). Häufigster Grund: USB-Debugging ist (noch) aus. Nach dem Einschalten Kabel kurz ab- und wieder anstecken.
- **Die Auswahlliste erscheint in der Seitenleiste nicht** – auf „Auswahlfenster erscheint nicht? Hier öffnen“ klicken und das Handy
  im kleinen Fenster wählen. Das ist nur einmal nötig, danach verbindet die Seitenleiste direkt.
- **„Der Browser kommt nicht an die USB-Debugging-Schnittstelle“** – adb, scrcpy, Android Studio oder Samsung Smart Switch
  schließen. Läuft adb im Hintergrund, in der Eingabeaufforderung `adb kill-server` eingeben. Läuft nichts davon, ist es ein
  Treiber-Problem (nächster Punkt).
- **„Windows gibt den USB-Zugriff aufs Handy nicht frei“** – ein Hersteller-Treiber belegt das Handy, vor allem bei Samsung
  (der Treiber kommt oft mit Smart Switch mit). Lösung:
  - **Samsung:** Windows-Einstellungen → Apps → Installierte Apps → **SAMSUNG USB Driver for Mobile Phones** deinstallieren,
    dann das Handy ab- und wieder anstecken. Windows nimmt dann seinen eigenen Treiber, mit dem der Browser klarkommt.
    (Smart Switch braucht den Treiber nur zum Sichern übers Kabel und installiert ihn bei Bedarf neu.)
  - **Andere Hersteller oder wenn das nicht reicht:** die ADB-Schnittstelle auf den Windows-eigenen WinUSB-Treiber umstellen:

  1. [Zadig](https://zadig.akeo.ie/) herunterladen und starten (Handy eingesteckt, USB-Debugging an).
  2. *Options → List All Devices* anhaken.
  3. In der Liste den Eintrag mit **ADB Interface** wählen (z. B. „SAMSUNG Android ADB Interface“).
  4. Rechts **WinUSB** wählen → **Replace Driver**. Danach das Handy einmal aus- und wieder einstecken.

  Das normale `adb` funktioniert danach weiterhin.
- **Auf dem Handy kommt keine Nachfrage „USB-Debugging zulassen?“** – Kabel neu einstecken; sonst in den Entwickleroptionen
  „USB-Debugging-Autorisierungen widerrufen“ und nochmal verbinden.
- **Bild bleibt schwarz, ruckelt oder „Der Spiegel-Dienst ist abgestürzt“** – in den Einstellungen 720p und 4 Mbit/s wählen.
  Manche Handys schaffen hohe Auflösungen nicht. Die Fehlermeldung zeigt die letzten Zeilen vom Handy.
- **Fehler genauer ansehen** – Rechtsklick in die Seitenleiste → *Untersuchen* → Reiter *Konsole*.

## Wie es funktioniert

- Opera kann per **WebUSB** direkt mit USB-Geräten sprechen. Darüber spricht die Erweiterung **ADB** mit dem Handy – dieselbe
  Schnittstelle, die auch Android Studio nutzt (Bibliothek: [Tango / ya-webadb](https://github.com/yume-chan/ya-webadb), MIT).
- Sie kopiert den kleinen **[scrcpy](https://github.com/Genymobile/scrcpy)-Server** (90 KB, Apache 2.0) nach `/data/local/tmp`
  aufs Handy und startet ihn. Er nimmt den Bildschirm mit dem Video-Chip des Handys als H.264 auf (H.265 oder AV1, falls der
  Browser kein H.264 kann); der Browser dekodiert das Video per **WebCodecs** auf der Grafikkarte.
- Klicks und Tasten gehen als scrcpy-Steuerbefehle zurück ans Handy.
- Es geht nichts ins Internet. Den ADB-Schlüssel, den das Handy beim „Zulassen“ speichert, hebt die Erweiterung im Browser auf.
- Beim Trennen beendet sich der Server auf dem Handy und stellt Display und Einstellungen wieder her.

## Selbst bauen

```bash
npm install
```

```bash
npm run build
```

Ergebnis: `dist/HandySpiegel/` (entpackt ladbar) und `release/HandySpiegel.zip`. Die Icons erzeugt `node make_icons.mjs` aus
`src/icons/icon.svg`.

| Datei | Inhalt |
|---|---|
| `src/manifest.json` | Erweiterung: `sidebar_action` (Opera-Seitenleiste), `side_panel` (Chrome/Edge) |
| `src/panel.html`, `src/panel.css`, `src/panel.ts` | Oberfläche, Bedienung, Fenster-Absprache, Einstellungen |
| `src/mirror.ts` | Verbindung USB → ADB → scrcpy, Video-Dekodierung, Steuerbefehle |
| `src/keys.ts` | Welche PC-Taste was auf dem Handy auslöst |
| `src/settings.ts` | Einstellungen und Standardwerte |
| `src/diagnose.ts` | „Handy wird nicht gefunden?“: erklärt anhand der USB-Schnittstellen, woran es liegt |
| `src/background.js` | Klick aufs Symbol öffnet Seitenbereich bzw. Fenster |
| `vendor/scrcpy-server-v3.3.3` | unveränderter scrcpy-Server aus dem [offiziellen Release](https://github.com/Genymobile/scrcpy/releases/tag/v3.3.3) (SHA-256 `7e70323b…5354be0`) |
