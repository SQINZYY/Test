#!/usr/bin/env bash
# Baut zentrale/release/Zentrale.apk ohne Android Studio. Braucht: Java 17+, Python 3 mit "cryptography", curl, unzip.
set -euo pipefail
Z="$(cd "$(dirname "$0")/.." && pwd)"; REPO="$(cd "$Z/.." && pwd)"; TOOLS="$REPO/.build-tools"; OUT="$REPO/build/zentrale-app"
VERSION_CODE="${VERSION_CODE:-1}"; VERSION_NAME="${VERSION_NAME:-1.0}"; MAVEN="https://repo1.maven.org/maven2"
fetch() { [ -s "$2" ] && return; echo "Lade $(basename "$2") …"; for i in 1 2 3 4; do curl -sSfL -o "$2.tmp" "$1" && mv "$2.tmp" "$2" && return; sleep $((i * 2)); done; echo "Download fehlgeschlagen: $1" >&2; exit 1; }
mkdir -p "$TOOLS"
fetch "$MAVEN/org/apktool/apktool-lib/3.0.3/apktool-lib-3.0.3.jar" "$TOOLS/apktool-lib.jar" & fetch "$MAVEN/com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar" "$TOOLS/dx.jar" &
fetch "$MAVEN/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar" "$TOOLS/android-all-14.jar" & wait
[ -s "$TOOLS/android-all-14.jar" ] && [ -s "$TOOLS/dx.jar" ] || exit 1
[ -x "$TOOLS/aapt2" ] || { unzip -oqj "$TOOLS/apktool-lib.jar" prebuilt/linux/aapt2 prebuilt/android-framework.jar -d "$TOOLS"; chmod +x "$TOOLS/aapt2"; }
rm -rf "$OUT"; mkdir -p "$OUT/classes" "$OUT/gen" "$OUT/assets" "$Z/release"
cp "$Z"/android/assets/* "$Z"/hub/web/fonts/{gabarito-latin-700-normal,instrument-sans-latin-wght-normal}.woff2 "$Z"/hub/web/fonts/*-OFL.txt "$OUT/assets"; cp "$Z/hub/web/icon-192.png" "$OUT/assets/icon.png"
"$TOOLS/aapt2" compile --dir "$Z/android/res" -o "$OUT/res.zip"
"$TOOLS/aapt2" link -o "$OUT/base.apk" -I "$TOOLS/android-framework.jar" --manifest "$Z/android/AndroidManifest.xml" -A "$OUT/assets" --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" --java "$OUT/gen" "$OUT/res.zip"
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 -classpath "$TOOLS/android-all-14.jar" -d "$OUT/classes" $(find "$Z/android/java" "$OUT/gen" -name '*.java')
java -cp "$TOOLS/dx.jar" com.android.dx.command.Main --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"
python3 "$REPO/tools/sign_apk.py" "$OUT/base.apk" "$OUT/classes.dex" "$Z/release/Zentrale.apk" "$REPO/tools/debug-signing.p12" android
echo "Fertig: zentrale/release/Zentrale.apk ($(du -h "$Z/release/Zentrale.apk" | cut -f1))"
