# CouchRemote

[← Alle Projekte](../README.md)

Fernbedienung für deinen Windows-PC – vom Sofa aus. Die App erkennt, welches Video oder welche Musik gerade am PC läuft,
und steuert es: abspielen, pausieren, vor- und zurückspulen, an jede Stelle springen, Lautstärke, nächste Folge.
Dazu gibt es einen Knopf **„Song erkennen“** (auch für Musik in Serien, Filmen und YouTube-Videos) und
**Intro und Abspann überspringen** – auf Wunsch ganz automatisch.

![Fernbedienung, erkannter Song, Intro-Zeiten einer Serie und Abspann-Knopf](tools/vorschau.png)

| Teil | Datei | Läuft auf |
|---|---|---|
| Handy-App | [`release/CouchRemote.apk`](release/CouchRemote.apk) (108 KB) | Android 7 oder neuer |
| PC-Programm | [`release/CouchRemote-PC.exe`](release/CouchRemote-PC.exe) (40 MB, nichts zu installieren) | Windows 10 (ab 1809) und Windows 11, 64 Bit |

## Einrichten (einmalig, ca. 2 Minuten)

**Am PC**

1. `CouchRemote-PC.exe` herunterladen und starten. Windows zeigt vielleicht „Der Computer wurde durch Windows geschützt“,
   weil das Programm nicht signiert ist: **„Weitere Informationen“ → „Trotzdem ausführen“**.
2. Fragt die Windows-Firewall nach: **Zugriff zulassen** (Haken bei „Private Netzwerke“).
3. Im Fenster stehen jetzt PC-Name, Adresse und eine **4-stellige PIN**. Das Fenster offen lassen (minimieren geht).

**Am Handy**

1. `CouchRemote.apk` aufs Handy laden und öffnen. Wenn Android fragt: „Unbekannte Apps installieren“ erlauben;
   warnt Play Protect: „Trotzdem installieren“.
2. Handy und PC müssen im **selben WLAN** sein. Die App sucht den PC von selbst – antippen, PIN eingeben, fertig.

Im PC-Fenster gibt es außerdem diese Tasten: **[A]** Autostart mit Windows an/aus (startet dann minimiert),
**[F]** Firewall nachträglich freigeben, **[P]** neue PIN, **[I]** Adresse und PIN erneut anzeigen, **[Q]** beenden.

### Der PC wird nicht gefunden?

- **IP-Adresse eintippen:** Sie steht im PC-Fenster (z. B. `192.168.178.20`) – unten in der App unter „Oder Adresse eingeben“.
- **Firewall:** Im PC-Fenster **F** drücken und die Windows-Abfrage bestätigen.
- **Netzwerkprofil:** Steht das WLAN in Windows auf „Öffentlich“, blockiert Windows oft alles. Einstellungen → Netzwerk und
  Internet → WLAN → dein Netz → Netzwerkprofil **„Privat“**.
- **Gäste-WLAN** oder „AP-Isolation“ am Router trennen Geräte voneinander – dann geht es nur im normalen WLAN.

## Funktionen

### Steuerung

- Zeigt, was am PC läuft: Titel, Serie/Künstler, Programm (Chrome, Spotify …) und das **Vorschaubild**, dazu die Zeit.
- **Abspielen/Pause**, **10 s zurück/vor** (Sprungweite 5/10/15/30 s einstellbar), **±30 s**, Zeitleiste zum Springen
  an jede Stelle, **Zurück/Weiter** (vorheriges/nächstes Video bzw. Lied).
- **Lautstärke** des PCs mit Schieberegler und Stumm-Taste. Die **Lautstärketasten des Handys** regeln ebenfalls den PC
  (abschaltbar).
- Laufen mehrere Sachen gleichzeitig (z. B. Netflix und Spotify), oben rechts antippen und auswählen – oder „Automatisch“:
  dann wird gesteuert, was gerade spielt.
- **Benachrichtigung und Sperrbildschirm** (aus, einschalten unter „Mehr“): Play/Pause, Spulen und Weiter, mit Titel und
  Bild – auch über Bluetooth-Kopfhörer und Smartwatch. Die Lautstärketasten steuern dort ebenfalls den PC.
- **Tastatur am PC** (Reiter „Mehr“): Vollbild (F), Leertaste, Esc, Pfeiltasten, Ton aus, Untertitel, Nächstes (⇧N) –
  für Player, die sich nicht direkt steuern lassen. „Vollbild“ gibt es auch direkt auf der Fernbedienung.

**Welche Player gehen?** Alles, was Windows im Lautstärke-Popup mit Titel anzeigt: YouTube, Netflix, Prime Video, Disney+,
Twitch, Crunchyroll usw. in **Chrome, Edge, Firefox, Opera, Brave**, dazu **Spotify**, **Medienwiedergabe/Media Player**,
**Filme & TV**, Apple Music und viele mehr. **VLC 3** kennt diese Schnittstelle nicht – dort klappt Play/Pause und
Weiter über die Medientasten, Spulen über die Pfeiltasten (VLC muss dafür am PC vorne sein).
Lässt eine Seite das direkte Spulen nicht zu, spult CouchRemote automatisch mit den Pfeiltasten und sagt das einmal an.

### Song erkennen

Knopf **„Song erkennen“** (Fernbedienung oder Reiter „Songs“): Der PC hört **seinen eigenen Ton** mit – auch mit Kopfhörern,
ohne Mikrofon und ohne Störgeräusche aus dem Raum – und fragt Shazam. Nach 4–11 Sekunden stehen Titel, Künstler, Album und
Cover da, mit Knöpfen für **Spotify, YouTube, Apple Music, Shazam**, Kopieren und Teilen. Alle erkannten Songs landen im
**Verlauf**. Klappt es nicht (Gerede, sehr leise Musik), gibt es den Knopf „Mit Handy-Mikrofon“, der die Shazam-App
bzw. die Google-Songsuche auf dem Handy öffnet.

Der PC hört dabei **alle aktiven Ausgabegeräte gleichzeitig** ab (Lautsprecher, Headset, Monitor/TV per HDMI …) und nimmt
das, auf dem gerade Ton läuft – auch wenn der Browser nicht über das Windows-Standardgerät spielt.
Kommt **„kein Ton zu hören“**, steht in der Meldung, welche Geräte abgehört wurden und was dort ankam
(„nur Stille“, „spielt nichts ab“, „Fehler: …“). Häufige Ursachen: Video pausiert, Tab stummgeschaltet, Lautstärke im
Player auf 0 – oder ein Gerät wird von einem anderen Programm exklusiv belegt (Windows-Sound → Gerät → Eigenschaften →
Erweitert → „Anwendungen haben alleinige Kontrolle“ ausschalten).
Zum Nachprüfen gibt es den **Ton-Test**: `CouchRemote-PC.exe --audio-check` (z. B. über Win+R) spielt auf jedem
Ausgabegerät kurz einen leisen Piepton und zeigt, ob CouchRemote ihn mithört.

### Intro und Abspann überspringen

- **Ohne Einrichtung:** Knopf „Intro“ springt 85 s vor (einstellbar: 60/85/90/120 s), „Abspann“ geht zur nächsten Folge.
- **Einmal pro Serie markieren** (Reiter „Intro“): während das Intro läuft „Intro beginnt“ und „Intro endet“ tippen, beim
  Abspann „Abspann beginnt“. CouchRemote erkennt die Serie am Titel (z. B. „Nachtschicht S02E05 – …“, „Folge 3“, „Episode 7“)
  und kennt die Zeiten ab dann **in jeder Folge**. Die Zeiten lassen sich auch von Hand eintragen (Minuten:Sekunden).
- Läuft das Intro bzw. der Abspann, erscheint auf der Fernbedienung ein großer Knopf **„Intro überspringen“** /
  **„Abspann überspringen · nächste Folge“**.
- Mit **„automatisch überspringen“** macht der PC das ganz allein, auch wenn das Handy gesperrt oder aus ist –
  pro Folge einmal, und man kann jederzeit zurückspulen.
- Nach dem Abspann: **nächste Folge** (über „Weiter“ des Players, sonst ⇧N wie bei YouTube/Netflix) oder **ans Ende springen**.

## Datenschutz & Sicherheit

- Alles läuft direkt zwischen Handy und PC im eigenen WLAN; es gibt kein Konto und keinen Server dazwischen.
- Der PC antwortet nur mit der richtigen **PIN**. Nach 5 falschen Versuchen ist eine Minute Sperre. Die Tastatur-Funktion
  kennt nur eine feste Auswahl an Player-Tasten (Pfeile, Leertaste, Esc, einzelne Buchstaben wie F/M/C, Medientasten,
  Umschalt+N) – keine Strg-/Alt-Kürzel.
- Bei der Song-Erkennung schickt der PC nur einen **Klang-Fingerabdruck** (wenige Kilobyte, kein Ton) an Shazam.

## Hinweise

- Die Song-Erkennung nutzt dieselbe **inoffizielle Schnittstelle** wie die Shazam-Webseite bzw. bekannte Open-Source-Projekte
  ([shazamio](https://github.com/shazamio/shazamio), [SongRec](https://github.com/marin-m/SongRec)). Ändert Shazam etwas, kann sie
  ausfallen. Für diesen Fall lässt sich als Ersatz ein eigener [AudD](https://audd.io)-Schlüssel eintragen (siehe unten).
- Einstellungen des PC-Programms stehen in `%APPDATA%\CouchRemote\config.json`:
  `pin`, `port` (Standard 8765, Suche über UDP 8766), `name` (wie der PC in der App heißt), `keySeekSeconds`
  (wie weit eine Pfeiltaste im Player spult, Standard 5), `auddToken`, `requirePin`.
  Die Intro-Zeiten stehen in `skip-profiles.json` im selben Ordner. Nach Änderungen das Programm neu starten.
- Ein Windows-PC und beliebig viele Handys: Jedes Handy verbindet sich mit derselben PIN.

## Technik

```
app/                 Android-App: Java (MainActivity, RemoteService, PcClient) + Oberfläche in assets/www (HTML/CSS/JS)
pc/Core/             PC-Teil ohne Windows-Abhängigkeit: HTTP-Server + API, UDP-Suche, Intro/Abspann-Logik,
                     Shazam-Signatur (Port des Algorithmus von shazamio-core/SongRec), Resampler
pc/Windows/          Windows: Medienschnittstelle (GlobalSystemMediaTransportControls), WASAPI-Loopback und
                     Lautstärke (NAudio), Tastatur (SendInput), Konsolenfenster
pc/DevHost/          Test-PC ohne Windows (Schein-Player) für die Tests der Oberfläche; Kommandos sign/recognize
pc/Tests/            xUnit-Tests (Signatur, Resampler, Titel-Erkennung, Intro/Abspann, API, PIN-Sperre, UDP-Suche)
tools/               Bauen und Testen (siehe unten), Icon-Generator
```

Die App fragt den PC per HTTP (`/api/state`, `/api/control`, `/api/skip`, `/api/recognize`, `/api/profiles…`) mit der PIN im
Header `X-Pin`. Die Signatur für Shazam wurde gegen die Referenz-Implementierung (shazamio-core) geprüft: gleiche Kopfdaten,
gleiche Anzahl Spitzen je Frequenzband, über 80 % identische Spitzen (Rest durch anderes Resampling).

### Bauen

```bash
couchremote/tools/build.sh        # → release/CouchRemote.apk     (JDK 17+, Python 3 mit "cryptography")
couchremote/tools/build-pc.sh     # → release/CouchRemote-PC.exe  (.NET 8 SDK; geht auch unter Linux/macOS)
```

### Tests

```bash
dotnet test couchremote/pc/Tests                       # PC-Teil (33 Tests)
dotnet build couchremote/pc/DevHost && node couchremote/tools/uitest.js   # Oberfläche gegen den Test-PC (Playwright)
couchremote/tools/robotest/run.sh                       # Android-Teile in Robolectric (Gradle 8, JDK 21)
```

Die GitHub-Action [`couchremote.yml`](../.github/workflows/couchremote.yml) startet die exe auf echtem Windows (Start, API,
PIN-Sperre, Suche im Netz) und prüft die Song-Erkennung gegen den echten Shazam-Dienst mit Musik von Kevin MacLeod
(CC BY 4.0) – „Monkeys Spinning Monkeys“ wird über den ganzen Weg der App nach 4 Sekunden erkannt. Ein weiterer Lauf
richtet auf Windows eine **virtuelle Soundkarte** ein, spielt die Musik dort ab und vergleicht das Mithören der exe mit
einer unabhängigen Gegenprobe (Python `soundcard`): Hört die Gegenprobe Ton, muss CouchRemote den Song erkennen. Auf den
gehosteten GitHub-Runnern kommt beim Mithören allerdings auch bei der Gegenprobe nur Stille an – dort wird deshalb nur
geprüft, dass die Meldung alle Geräte und ihren Zustand nennt.
