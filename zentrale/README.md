# Zentrale: die ganze Wohnung an einem Ort

[← Alle Projekte](../README.md)

Fernseher, PC, Elgato Key Lights, Lampen, Lautsprecher und Alexa in einer Oberfläche. Bei jedem Song und jedem Video
fragt die Zentrale: **Wo soll es laufen?** Und wenn du den Raum wechselst, nimmst du es mit.

**Du brauchst nur eins davon.** Die Zentrale läuft für sich allein auf dem Handy, auf dem PC oder auf einem Android-Fernseher:

| Wo sie läuft | Womit | Was dort dazukommt |
|---|---|---|
| **Handy oder Tablet** | [`Zentrale.apk`](release/Zentrale.apk) (ab Android 7, 32 MB) | immer dabei, der PC kann aus sein |
| **PC** | [`Zentrale-Windows.zip`](release/Zentrale-Windows.zip) (Windows 10/11, 34 MB, keine Installation) | den PC selbst steuern, Jarvis, „Alexa, schalte Filmabend ein“, Stream Deck |
| **Fernseher** mit Google TV oder Android TV | dieselbe [`Zentrale.apk`](release/Zentrale.apk) | Einrichten mit der Fernbedienung |

Alle anderen Geräte in der Wohnung holst du dir als Fenster dazu, wenn du magst: Handys und Tablets über den QR-Code, Samsung- und
LG-Fernseher über ihren Browser (`Adresse:8440/tv`, sie steht unter *Mehr*).

## Einrichten am Handy, ohne PC

1. App installieren und öffnen. Eine PIN brauchst du nicht.
2. Lampen und Fernseher einschalten, **Geräte suchen**, verbinden. Ein Samsung- oder LG-Fernseher fragt einmal nach: „Zulassen“.
3. Wenn du willst: unter *Mehr* bei Amazon anmelden, Wohnort eintragen, Musik und Videos vom Handy freigeben.

Timer, Uhrzeiten und Sonnenuntergang klappen auch, wenn die App zu ist: Sie wacht dafür kurz auf. Automationen wie
„wenn der Fernseher angeht“ brauchen *Mehr → Immer weiterlaufen*, das kostet etwas Akku. Manche Hersteller (Samsung, Xiaomi, Huawei)
beenden Apps besonders streng. Dann hilft: Android-Einstellungen → Apps → Zentrale → Akku → „Nicht eingeschränkt“.

**Später doch mit dem PC?** *Mehr → Mit dem PC verbinden*. Zurück geht es genauso, und deine Geräte und Szenen vom PC kannst du dabei mitnehmen.
Jede Seite merkt sich ihre Einrichtung. Bei Amazon meldest du dich auf jeder Seite einmal an.

## Einrichten am Android-Fernseher

`Zentrale.apk` auf den Fernseher bringen (USB-Stick oder die App „Send files to TV“), öffnen, dann mit der Fernbedienung in der untersten Reihe
**Geräte suchen**. Mit **Handy dazuholen** erscheint ein QR-Code, und das Handy wird zur bequemen Fernbedienung.
Auf Samsung- und LG-Fernseher lassen sich keine Android-Apps installieren. Dort läuft die Zentrale im Browser, von Handy oder PC aus.

## Einrichten am PC

1. ZIP entpacken, den Ordner an einen festen Platz legen, **`Zentrale.exe`** starten.
   Bei „Der Computer wurde durch Windows geschützt“: *Weitere Informationen → Trotzdem ausführen* (das Programm ist nicht signiert).
2. Fragt die Firewall nach **Node.js**: für **private Netzwerke** erlauben. Sonst erreicht dich weder Handy noch Fernseher.
   Dein WLAN muss in Windows als „Privates Netzwerk“ eingestellt sein.
3. Lampen und Fernseher einschalten, **Geräte suchen**, verbinden. Ein Samsung- oder LG-Fernseher fragt einmal nach: „Zulassen“.
4. **Handy dazu:** App installieren, *Die Zentrale läuft schon auf meinem PC* antippen. Die PIN steht am PC unter *Mehr*.
   Der PC muss dafür an sein. Die App kann ihn aufwecken, wenn „Wake on LAN“ im BIOS eingeschaltet ist.
5. **Fernseher:** unter dem Fernseher in der Zentrale „Zentrale auf dem Fernseher öffnen“ antippen und die Zahl freigeben, die dort erscheint.
6. **Alexa** (wenn du willst), siehe unten. **Wohnort** unter *Mehr* für Wetter und Sonnenuntergang.

## Was man sagen oder tippen kann

Dieselben Sätze gehen am Handy, am PC, über Jarvis (mit PC), in Szenen, auf Stream-Deck-Tasten und in eigenen Programmen:

- „Key Light auf 40 Prozent“, „Licht im Wohnzimmer blau“, „Licht wärmer“, „alles aus“
- „Spiel Blinding Lights auf dem Fernseher“, „spiel Radio WDR 2 auf Alexa“, „spiel das auf dem Handy weiter“
- „Fernseher leiser“, „starte Netflix auf dem Fernseher“, „Pause“, „was läuft gerade?“
- „Starte Discord“, „PC sperren“, „in 20 Minuten alles aus“
- „Durchsage: Essen ist fertig“, „Alexa, wie wird das Wetter?“, „starte Filmabend“

Was die Zentrale am PC nicht versteht, gibt sie an Jarvis weiter.

## Was drinsteckt

- **Dein Zimmer:** Oben siehst du ein gezeichnetes Zimmer. Die Lampen darin leuchten in der Farbe, die deine echten gerade haben. Antippen schaltet.
- **Kacheln:** antippen schaltet, seitlich wischen dimmt, gedrückt halten öffnet alles Weitere.
- **Abspielen:** YouTube, Internetradio und eigene Dateien auf Fernseher, jeden PC-Bildschirm, Handy, Chromecast und Lautsprecher.
  Mit Warteschlange, „Woanders weiter“ an derselben Stelle und „Welcher Song ist das?“ (braucht CouchRemote auf dem PC).
- **Teilen:** in der YouTube-App auf *Teilen → Woanders abspielen*, dann den Bildschirm wählen.
- **Szenen** sind Listen von Sätzen, dazu „Licht, wie es gerade ist“.
- **Von allein:** nach Uhrzeit, bei Sonnenuntergang, wenn der Fernseher angeht oder wenn am PC ein Programm startet
  (OBS geht auf, die Key Lights gehen an).
- **Fernseher als Wanduhr:** Uhr, Wetter und Zimmer, wenn nichts läuft.

## Geräte

| Gerät | Verbindung |
|---|---|
| Elgato Key Light (auch Air, Mini, Ring Light) | direkt im WLAN |
| Samsung-Fernseher (Tizen, ab 2016), LG-Fernseher (webOS) | direkt im WLAN, zum Einschalten über WLAN muss das im Fernseher erlaubt sein |
| Chromecast, Google TV, Google-Lautsprecher | direkt im WLAN |
| DLNA-Fernseher und -Lautsprecher, YouTube-App auf Fernsehern | direkt im WLAN |
| Philips Hue, Home Assistant, Shelly, Tasmota, WLED, schaltbare Web-Adressen | direkt im WLAN |
| Amazon Echo | über dein Amazon-Konto |

Kein Gerät zur Hand? *Mehr → Von Hand hinzufügen → Ausgedachte Geräte* zeigt alles mit Beispielen.

## Alexa

Es gibt zwei Richtungen, beide sind freiwillig:

- **Zentrale → Alexa** („Mit Amazon verbinden“): Musik und Radio auf den Echos, Durchsagen und jeder Satz, den du ihr sonst zurufst.
  Du meldest dich dort, wo die Zentrale läuft, auf der Amazon-Seite an. Dein Passwort speichert sie nicht, aber einen Zugangsschlüssel bei ihren Einstellungen.
  Amazon bietet diesen Weg nicht offiziell an. Er entspricht dem der Alexa-App und kann jederzeit ausfallen.
- **Alexa → Zentrale** („Alexa darf die Zentrale steuern“, nur mit PC): Die Zentrale gibt sich als Philips-Hue-Bridge aus. Einmal „Alexa, suche nach Geräten“ sagen,
  danach „Alexa, schalte Filmabend ein“ oder „Alexa, Key Light auf 40 Prozent“. Dafür muss am PC Port 80 frei sein. Solange das an ist,
  kann jedes Gerät im WLAN diese Lampen und Szenen schalten. Darum ist es ab Werk aus.

Videos kann die Zentrale auf einem Echo nicht starten, nur Musik und Radio.

## Eigenes anschließen

Dieser Teil gilt für die Zentrale am PC.

**Einen Satz ausführen** (Stream Deck: Aktion „Website“, im Hintergrund öffnen). Die Adresse steht unter *Mehr* und geht nur am PC selbst:

```
http://127.0.0.1:8440/hook/<geheim>/Key%20Light%20umschalten
```

**Ein eigenes Programm** (jede Sprache, mit JSON über HTTP). Auf dem PC reicht der Kopf `X-Zentrale: mein-programm`:

```bash
curl -H "X-Zentrale: mein-programm" --json '{"text":"Licht aus"}' http://127.0.0.1:8440/api/sag
curl -H "X-Zentrale: mein-programm" http://127.0.0.1:8440/api/hilfe        # Geräte, Szenen, Beispielsätze
```

Ein Programm kann sich auch selbst **als Gerät anmelden**. Dann hat es eine Kachel und reagiert auf Sprache, Szenen und Automationen:

```bash
curl -H "X-Zentrale: mein-programm" http://127.0.0.1:8440/api/programm --json '
  {"id":"aquarium","name":"Aquarium","art":"light","caps":{"dim":true},"stand":{"on":true,"bri":60},"rueckruf":"http://127.0.0.1:9000/zentrale"}'
```

Beim Schalten bekommt die Rückruf-Adresse per POST `{"tun":"setze","id":"aquarium","on":false}`. Antwortet sie mit `{"stand":{…}}`,
zeigt die Zentrale genau das an. Die Anmeldung gilt, bis die Zentrale neu startet: am besten jede Minute wiederholen.

**Ein Plugin** ist ein Ordner mit einer `plugin.js` in `%APPDATA%\Zentrale\plugins`. [`hub/plugins/beispiel`](hub/plugins/beispiel/plugin.js)
zeigt ein Gerät und einen eigenen Satz in 20 Zeilen.

Wenn du mit Claude etwas Neues baust, reicht der Satz: „Häng es an die Zentrale an, siehe `zentrale/README.md`.“

## Sicherheit

- Nur Geräte im Heimnetz kommen heran, und nur nach PIN, QR-Code oder Freigabe. Nach fünf falschen PINs ist erst einmal Pause.
- Der Fernseher kann schalten und abspielen, aber nicht den PC herunterfahren, nichts einstellen und nicht mit Jarvis reden.
- Die Verbindung im WLAN ist nicht verschlüsselt (`http`). Öffne die Zentrale nicht zum Internet hin.
- Einstellungen und Schlüssel liegen nur auf dem Gerät, auf dem die Zentrale läuft (am PC in `%APPDATA%\Zentrale`). Am Handy und Fernseher
  muss sich auch jede andere App auf demselben Gerät erst anmelden. Ins Internet gehen nur YouTube-, Radio- und Wetter-Anfragen
  und, wenn du es einschaltest, Amazon.
- **Sprache:** Die App nutzt die Spracheingabe des Handys (meist Google), der Browser die von Microsoft oder Google. Dort wird erkannt, was du sagst.

## Wenn etwas nicht geht

- **Die Suche findet nichts:** Gerät an, dasselbe WLAN, VPN-Apps aus. Mit *Von Hand hinzufügen* geht es auch über die IP-Adresse.
- **Handy findet den PC nicht:** Firewall (Punkt 2 beim PC), WLAN auf „Privat“, Gast-WLAN vermeiden. In der App geht auch die Adresse von Hand.
- **Samsung-Fernseher reagiert nicht:** *Einstellungen → Verbindung → Externe Geräte verwalten → Zugriffsbenachrichtigung* auf „Nur beim ersten Mal“ und die Zentrale erlauben.
- **„Dieses Video darf nur auf YouTube selbst laufen“:** Manche Musikvideos sind für andere Seiten gesperrt.
  Die Zentrale nimmt dann eine andere Fassung oder öffnet am PC YouTube.
- **Auf dem Fernseher startet das Video nicht von allein:** einmal **OK** drücken. Alte Fernseh-Browser verlangen das.
- Protokoll: `%APPDATA%\Zentrale\protokoll.txt`

## Selbst bauen und prüfen

```bash
cd zentrale/hub && npm ci && npm test      # Tests mit nachgemachten Geräten
node zentrale/tools/vorschau.js            # Oberfläche mit nachgemachten Geräten ansehen
node zentrale/tools/ui-test.js             # klickt Handy, Fernseher und PC durch (braucht Playwright)
node zentrale/tools/ui-allein-test.js      # dasselbe ohne PC, auf Handy und Android-Fernseher
./zentrale/tools/baue-windows.sh           # Zentrale-Windows.zip (Rust, mingw-w64)
./zentrale/tools/baue-app.sh               # Zentrale.apk (clang, lld, llvm)
```

`hub/` ist die Zentrale selbst (Node.js), `hub/web/` die Oberfläche, `hub/lib/treiber/` die Geräte, `windows/` das Programm neben der Uhr (Rust),
`android/` die App. In der App steckt dieselbe Zentrale: Node.js läuft dort als Bibliothek in einem eigenen Prozess (`android/kern/`). Der Ablauf [`zentrale.yml`](../.github/workflows/zentrale.yml) prüft beides auf echtem Windows und in drei Android-Emulatoren (ohne PC, mit PC, als Fernseher).

**Fremde Teile:** Node.js (MIT und weitere), für Android gebaut von [nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile), alexa-remote2, ws, qrcode-generator (MIT), der Anmeldetext für LG-Fernseher aus lgtv2 (MIT),
Schriften Gabarito und Instrument Sans (OFL, Lizenztexte in `hub/web/fonts/`). YouTube, Alexa, Samsung und die anderen Namen gehören ihren Firmen;
das Projekt hat mit ihnen nichts zu tun.
