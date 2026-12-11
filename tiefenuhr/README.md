# Tiefenuhr

[← Alle Projekte](../README.md)

Die Uhr hinter deinem Motiv, wie der Tiefeneffekt vom iPhone, nur fürs Samsung-Handy. Ohne die App braucht man dafür
Galerie-Freistellung, eine Widget-App und viel Pixel-Schieberei. Tiefenuhr macht das in einem Rutsch:
Foto wählen, aufs Motiv tippen, Uhr gestalten, als Hintergrund festlegen.

Statt ein Widget über die Samsung-Uhr zu schieben, ist Tiefenuhr ein **Live-Hintergrund**. Er zeichnet Foto, Uhr und
freigestelltes Motiv selbst übereinander. Dadurch passt alles pixelgenau, und die Uhr läuft jede Minute weiter.

- **Android:** [`release/Tiefenuhr.apk`](release/Tiefenuhr.apk) (ab Android 7, ca. 10 MB). Installation wie bei den anderen Apps:
  APK aufs Handy laden, öffnen, „Unbekannte Apps installieren“ erlauben.
- Alles läuft auf dem Handy, auch die Motiv-Erkennung. Es wird nichts hochgeladen.

## So geht's

1. **Foto wählen.** Am besten wirkt ein Motiv vor ruhigem Hintergrund (Person, Tier, Blüten, Gebäude vor Himmel).
   Fotos lassen sich auch per **Teilen → Tiefenuhr** aus der Galerie schicken.
2. **Motiv** (Reiter „Motiv“):
   - **Aufs Motiv tippen.** Die App erkennt das Objekt und stellt es frei. Weitere Teile antippen, um sie dazuzunehmen.
     Mit „Antippen: weg“ werden Teile entfernt.
   - **Pinsel / Radierer** für Feinarbeit. „Kanten verfeinern“ legt die Kante an die Konturen im Foto (z. B. Haare, Blütenblätter).
   - **Samsung-Freistellung übernehmen** (beste Qualität): In der Samsung-Galerie dasselbe Foto öffnen, das Motiv lange
     drücken, bis es leuchtet, dann „Als Bild speichern“ (oder „Teilen → Tiefenuhr“). Die App sucht selbst, wo das Motiv im
     Foto liegt, und legt es passgenau darauf.
   - Nach dem ersten Freistellen setzt die App die Uhr so, dass das Motiv etwa ein Viertel der Ziffern verdeckt, und wählt
     eine Farbe mit gutem Kontrast zum Hintergrund.
3. **Uhr** (Reiter „Uhr“): Uhr in der Vorschau ziehen, mit zwei Fingern die Größe ändern.
   - Anordnung: **gestapelt** (Stunden über Minuten, wie im Video) oder **eine Zeile**
   - 7 Schriften: Schmal, Kräftig, Fett, Fein, Klassisch, Retro, Rund
   - Füllung: **Farbe**, **Kontur** oder **Glas** (Milchglas: zeigt den weichgezeichneten Hintergrund in den Ziffern)
   - Farbe aus dem Foto oder frei wählbar, Deckkraft, Datum oben/unten, Schatten, Zeilenabstand
   - **Uhr zeigen auf:** Sperr- und Startbildschirm, nur Sperrbildschirm oder nur Startbildschirm
4. **Bild** (Reiter „Bild“): Ausschnitt verschieben und zoomen. Das freigestellte Motiv wandert mit.
5. **Fertig → Als Hintergrund festlegen.** Im Fenster danach „Als Hintergrund festlegen“ antippen und
   **Start- und Sperrbildschirm** wählen.

Später lässt sich das Design über **Bearbeiten** auf der Startseite ändern. Ist Tiefenuhr schon der Hintergrund, gelten die
Änderungen sofort, ohne ihn neu festzulegen.

### Die Samsung-Uhr auf dem Sperrbildschirm

Samsung blendet auf dem Sperrbildschirm immer zusätzlich die eigene Uhr ein, egal welcher Hintergrund gesetzt ist.
Damit nur die Tiefenuhr zu sehen ist, lässt sich die Samsung-Uhr mit **Good Lock → LockStar** ausblenden (kostenlos von
Samsung im Galaxy Store, in der App gibt es dafür einen Knopf). Ohne Good Lock: die Samsung-Uhr im Sperrbildschirm-Editor
möglichst klein stellen und die Tiefenuhr tiefer setzen, oder „Uhr zeigen auf: Nur Startbildschirm“ wählen.

„Motiv als PNG in der Galerie speichern“ gibt es zusätzlich, falls man doch lieber mit einem Foto-Widget arbeiten will.

## Aufbau

- `www/` – Oberfläche (läuft in einer WebView, lässt sich aber auch im Browser öffnen)
  - `js/app.js` – Ablauf, Vorschau, Gesten (ziehen, zoomen, malen), Speichern
  - `js/segment.js` – Motiv-Erkennung per Antippen: MediaPipe Interactive Segmenter („Magic Touch“, WebAssembly, offline).
    Erst auf dem ganzen Foto, dann ein zweites Mal auf einem Ausschnitt um das Motiv, für feinere Kanten.
  - `js/mask.js` – Farb-Guided-Filter für die Kanten, Pinsel, Ausrichten einer Samsung-Freistellung
    (Vorlagensuche über Lage und Größe, grob → fein), Farbpalette
  - `js/clock.js` – Uhr zeichnen: Maße hängen nur an der Bildschirmgröße
  - `fonts/` – Schriften (SIL Open Font License, siehe `fonts/OFL.txt`)
  - `vendor/` – MediaPipe und das Modell, lädt `build.sh` (nicht im Repo)
- `android/java/de/tiefenuhr/app/`
  - `MainActivity.java` – WebView, Fotoauswahl, „Teilen“, Design speichern, Live-Hintergrund-Auswahl öffnen, Good Lock öffnen
  - `DepthWallpaper.java` – der Live-Hintergrund. Zeichnet nur, wenn nötig: jede Minute, beim Sperren/Entsperren und wenn
    ein neues Design gespeichert wurde. Liefert Android die Farben des Fotos für die Design-Farben.
  - `Scene.java` – lädt das Design und zeichnet es. Dieselben Regeln wie `clock.js`: Foto → Uhr → Motiv.

Gespeichert wird ein bildschirmgroßes Hintergrundbild (`bg.jpg`), das freigestellte Motiv (`fg.png`, auf seinen Bereich
zugeschnitten) und die Einstellungen (`settings.json`) im privaten App-Speicher.

## Bauen

```bash
tiefenuhr/build.sh
```

Braucht Java (JDK 17+), Python 3 mit `cryptography`, `curl`, `unzip` und `tar`. Lädt beim ersten Mal die Android-Werkzeuge
(wie die anderen Apps), `@mediapipe/tasks-vision` 0.10.35 von npm und das Modell `magic_touch.tflite` von Google
(beides Apache-2.0, Prüfsummen im Skript) und schreibt `release/Tiefenuhr.apk`.

Zum Ausprobieren im Browser nach dem Bauen `tiefenuhr/www` über einen beliebigen lokalen Webserver öffnen
(z. B. `python3 -m http.server` im Ordner `www`). „Als Hintergrund festlegen“ geht nur in der Android-App.

Das App-Icon erzeugt `make_icons.py`.
