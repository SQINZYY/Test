#!/usr/bin/env bash
# Baut tiefenuhr/release/Tiefenuhr.apk ohne Android Studio / Android SDK – mit denselben Werkzeugen wie die anderen Apps.
# Benötigt: Java (JDK 17+), Python 3 mit "cryptography", curl, unzip, tar.
# Lädt außerdem die Motiv-Erkennung (MediaPipe, Apache-2.0) nach www/vendor – die Dateien sind zu groß fürs Repo.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/tiefenuhr"
TOOLS="$ROOT/.build-tools"
OUT="$ROOT/build/tiefenuhr"
VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-1.0}"
MAVEN="https://repo1.maven.org/maven2"
MP_VERSION="0.10.35"
MP_TGZ_SHA="84597a25e13d123b5f4cbe768bb72e97a2c28c7a465f0ace287d8cbe5246bff0"
MODEL_URL="https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite"
MODEL_SHA="e24338a717c1b7ad8d159666677ef400babb7f33b8ad60c4d96db4ecf694cd25"

fetch() { # url ziel [sha256]
  if [ -s "$2" ] && { [ -z "${3:-}" ] || echo "$3  $2" | sha256sum -c --quiet - 2>/dev/null; }; then return; fi
  echo "Lade $(basename "$2") …"
  for i in 1 2 3 4; do curl -sSfL -o "$2.tmp" "$1" && mv "$2.tmp" "$2" && break; sleep $((i * 2)); done
  [ -s "$2" ] || { echo "Download fehlgeschlagen: $1" >&2; exit 1; }
  if [ -n "${3:-}" ] && ! echo "$3  $2" | sha256sum -c --quiet -; then echo "Prüfsumme falsch: $2" >&2; rm -f "$2"; exit 1; fi
}

mkdir -p "$TOOLS"
fetch "$MAVEN/org/apktool/apktool-lib/3.0.3/apktool-lib-3.0.3.jar" "$TOOLS/apktool-lib.jar"
fetch "$MAVEN/com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar" "$TOOLS/dx.jar"
fetch "$MAVEN/org/robolectric/android-all/9-robolectric-4913185-2/android-all-9-robolectric-4913185-2.jar" "$TOOLS/android-all.jar"
if [ ! -x "$TOOLS/aapt2" ]; then
  unzip -oqj "$TOOLS/apktool-lib.jar" prebuilt/linux/aapt2 prebuilt/android-framework.jar -d "$TOOLS"
  chmod +x "$TOOLS/aapt2"
fi

# Motiv-Erkennung: MediaPipe Tasks Vision (WebAssembly) + Modell „Magic Touch“ (Antippen → Objekt-Maske)
MP="$TOOLS/mediapipe-$MP_VERSION"
fetch "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-$MP_VERSION.tgz" "$TOOLS/tasks-vision-$MP_VERSION.tgz" "$MP_TGZ_SHA"
fetch "$MODEL_URL" "$TOOLS/magic_touch.tflite" "$MODEL_SHA"
if [ ! -d "$MP" ]; then
  mkdir -p "$MP"
  tar xzf "$TOOLS/tasks-vision-$MP_VERSION.tgz" -C "$MP"
fi
mkdir -p "$APP/www/vendor"
cp "$MP/package/vision_bundle.mjs" "$MP/package/wasm/vision_wasm_internal.js" "$MP/package/wasm/vision_wasm_internal.wasm" \
   "$TOOLS/magic_touch.tflite" "$APP/www/vendor/"

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/assets" "$APP/release"
cp -r "$APP/www" "$OUT/assets/www"

echo "Ressourcen …"
"$TOOLS/aapt2" compile --dir "$APP/android/res" -o "$OUT/res.zip"
"$TOOLS/aapt2" link -o "$OUT/base.apk" -I "$TOOLS/android-framework.jar" \
  --manifest "$APP/android/AndroidManifest.xml" -A "$OUT/assets" \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$OUT/res.zip"

echo "Java …"
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 \
  -classpath "$TOOLS/android-all.jar" -d "$OUT/classes" \
  $(find "$APP/android/java" -name '*.java')
java -cp "$TOOLS/dx.jar" com.android.dx.command.Main --dex --min-sdk-version=24 \
  --output="$OUT/classes.dex" "$OUT/classes"

echo "Packen & signieren …"
python3 "$ROOT/tools/sign_apk.py" "$OUT/base.apk" "$OUT/classes.dex" "$APP/release/Tiefenuhr.apk" \
  "$ROOT/tools/debug-signing.p12" android

echo "Fertig: tiefenuhr/release/Tiefenuhr.apk ($(du -h "$APP/release/Tiefenuhr.apk" | cut -f1))"
