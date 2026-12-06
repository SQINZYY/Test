#!/usr/bin/env bash
# Builds halcyon/release/Halcyon.apk without the Android SDK – same tools and signing key as the other apps in this repo
# (aapt2, dx and the Android classes come from Maven Central and are cached in .build-tools/).
set -euo pipefail

APP="$(cd "$(dirname "$0")" && pwd)"
HALCYON="$(cd "$APP/.." && pwd)"
ROOT="$(cd "$HALCYON/.." && pwd)"
TOOLS="$ROOT/.build-tools"
OUT="$ROOT/build/halcyon-android"
VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-1.0}"
MAVEN="https://repo1.maven.org/maven2"

fetch() { # url target
  [ -s "$2" ] && return
  echo "Downloading $(basename "$2") …"
  for i in 1 2 3 4; do curl -sSfL -o "$2.tmp" "$1" && mv "$2.tmp" "$2" && return; sleep $((i * 2)); done
  echo "Download failed: $1" >&2; exit 1
}

mkdir -p "$TOOLS"
fetch "$MAVEN/org/apktool/apktool-lib/3.0.3/apktool-lib-3.0.3.jar" "$TOOLS/apktool-lib.jar"
fetch "$MAVEN/com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar" "$TOOLS/dx.jar"
fetch "$MAVEN/org/robolectric/android-all/9-robolectric-4913185-2/android-all-9-robolectric-4913185-2.jar" "$TOOLS/android-all.jar"
if [ ! -x "$TOOLS/aapt2" ]; then
  unzip -oqj "$TOOLS/apktool-lib.jar" prebuilt/linux/aapt2 prebuilt/android-framework.jar -d "$TOOLS"
  chmod +x "$TOOLS/aapt2"
fi

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/test" "$OUT/assets" "$HALCYON/release"

echo "Tests …"
javac -nowarn -d "$OUT/test" "$APP/java/de/halcyon/browser/Web.java" "$APP/test/WebTest.java"
java -cp "$OUT/test" WebTest "$HALCYON/shared/blocklist.txt" | tail -1
if node -e "require('playwright')" 2>/dev/null; then node "$HALCYON/tools/test-start.js" | tail -1; fi

# The start page and blocklist are shared with the Windows versions
cp "$HALCYON/shared/start.html" "$HALCYON/shared/blocklist.txt" "$OUT/assets/"

echo "Resources …"
"$TOOLS/aapt2" compile --dir "$APP/res" -o "$OUT/res.zip"
"$TOOLS/aapt2" link -o "$OUT/base.apk" -I "$TOOLS/android-framework.jar" \
  --manifest "$APP/AndroidManifest.xml" -A "$OUT/assets" \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$OUT/res.zip"

echo "Java …"
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 \
  -classpath "$TOOLS/android-all.jar" -d "$OUT/classes" \
  $(find "$APP/java" -name '*.java')
java -cp "$TOOLS/dx.jar" com.android.dx.command.Main --dex --min-sdk-version=24 \
  --output="$OUT/classes.dex" "$OUT/classes"

echo "Packing & signing …"
python3 "$ROOT/tools/sign_apk.py" "$OUT/base.apk" "$OUT/classes.dex" "$HALCYON/release/Halcyon.apk" \
  "$ROOT/tools/debug-signing.p12" android

echo "Done: halcyon/release/Halcyon.apk ($(du -h "$HALCYON/release/Halcyon.apk" | cut -f1))"
