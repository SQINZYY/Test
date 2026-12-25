#!/usr/bin/env bash
# Baut zentrale/release/Zentrale.apk ohne Android Studio und NDK. Braucht: Java 17+, Node.js 20+, Python 3 mit "cryptography", clang, lld, llvm, curl, unzip, zip.
# ABIS="x86_64" ZIEL=/pfad/Test.apk baut stattdessen für den Emulator.
set -euo pipefail
Z="$(cd "$(dirname "$0")/.." && pwd)"; REPO="$(cd "$Z/.." && pwd)"; TOOLS="$REPO/.build-tools"; OUT="$REPO/build/zentrale-app"
VERSION_CODE="${VERSION_CODE:-2}"; VERSION_NAME="${VERSION_NAME:-1.1}"; ABIS="${ABIS:-arm64-v8a armeabi-v7a}"; ZIEL="${ZIEL:-$Z/release/Zentrale.apk}"; MAVEN="https://repo1.maven.org/maven2"
SPIEGEL="https://maven-central.storage-download.googleapis.com/maven2" # Googles Spiegel von Maven Central, falls das Original gerade bremst
# Node.js für Android (MIT, Ausgabe des CoMapeo-Projekts mit 16-KB-Speicherseiten) und die C++-Bibliothek dazu (aus fbjni, Apache 2.0)
NODE_SHA=152bfc41aed25951ada96757bce26dbffb1772a7dafe7b935660e0e9e387a2b1; CPP_SHA=7e319ae110ac5e5ef18904170aea5c3e753e915d196699d7fd39d36c8e1dfe36; ESBUILD=0.25.12
fetch() { [ -s "$2" ] || { echo "Lade $(basename "$2") …"; for i in 1 2 3 4 5 6; do u="$1"; [ $((i % 2)) = 1 ] || u="${1/#$MAVEN/$SPIEGEL}"; curl -sSfL -o "$2.tmp" "$u" && mv "$2.tmp" "$2" && break; sleep $((i * 2)); done; }; [ -s "$2" ] || { echo "Download fehlgeschlagen: $1" >&2; exit 1; }; [ -z "${3:-}" ] || echo "$3  $2" | sha256sum -c --quiet; }
mkdir -p "$TOOLS"; laeufe=()
fetch "$MAVEN/org/apktool/apktool-lib/3.0.3/apktool-lib-3.0.3.jar" "$TOOLS/apktool-lib.jar" 983773879fd89ede2cd938858e3efce2a90ac1123f6a5140e9d949dcf4464e3e & laeufe+=($!)
fetch "$MAVEN/com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar" "$TOOLS/dx.jar" 1e4b645628e3bdb097b5331d669e177ef235a551582a8c646dbe36865e541907 & laeufe+=($!)
fetch "$MAVEN/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar" "$TOOLS/android-all-14.jar" 6be2218c6a53fe3c57bc22ebdc723edcb7270a8a6f187545708aa5c0ed813977 & laeufe+=($!)
fetch "https://registry.npmjs.org/@comapeo/nodejs-mobile-react-native/-/nodejs-mobile-react-native-18.20.4-2.tgz" "$TOOLS/node-android-18.20.4-2.tgz" $NODE_SHA & laeufe+=($!)
fetch "$MAVEN/com/facebook/fbjni/fbjni/0.7.0/fbjni-0.7.0.aar" "$TOOLS/fbjni-0.7.0.aar" $CPP_SHA & laeufe+=($!)
fetch "https://raw.githubusercontent.com/nodejs/node/v18.20.4/LICENSE" "$TOOLS/node-18.20.4-LICENSE" & laeufe+=($!)
([ -x "$TOOLS/esbuild-$ESBUILD/node_modules/.bin/esbuild" ] || npm install --prefix "$TOOLS/esbuild-$ESBUILD" --ignore-scripts --no-audit --no-fund --silent "esbuild@$ESBUILD") & laeufe+=($!)
for l in "${laeufe[@]}"; do wait "$l"; done
[ -x "$TOOLS/aapt2" ] || { unzip -oqj "$TOOLS/apktool-lib.jar" prebuilt/linux/aapt2 prebuilt/android-framework.jar -d "$TOOLS"; chmod +x "$TOOLS/aapt2"; }
rm -rf "$OUT"; mkdir -p "$OUT/classes" "$OUT/gen" "$OUT/assets" "$OUT/kern/app" "$OUT/kern/lizenzen" "$(dirname "$ZIEL")"

# ---------- Die Zentrale selbst: ein Bündel statt tausend Dateien, dazu die Oberfläche ----------
[ -d "$Z/hub/node_modules/alexa-remote2" ] || (cd "$Z/hub" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent)
"$TOOLS/esbuild-$ESBUILD/node_modules/.bin/esbuild" "$Z/hub/start.js" --bundle --platform=node --target=node18 --format=cjs --minify-whitespace --minify-syntax --legal-comments=none --log-level=error --outfile="$OUT/kern/app/zentrale.js"
cp -r "$Z/hub/web" "$OUT/kern/web"
# Lizenztexte aller mitgelieferten Teile
(cd "$Z/hub/node_modules" && for d in */ @*/*/; do [ -f "$d/package.json" ] || continue; f=$(find "$d" -maxdepth 1 -type f -iname 'licen[cs]e*' | head -1); echo "===== ${d%/} ====="; if [ -n "$f" ]; then cat "$f"; else node -p "'Lizenz: ' + (require('./${d}package.json').license || 'siehe Paket')"; fi; echo; done) > "$OUT/kern/lizenzen/pakete.txt"
cp "$TOOLS/node-18.20.4-LICENSE" "$OUT/kern/lizenzen/node.txt"
printf 'Node.js 18.20.4 für Android: https://www.npmjs.com/package/@comapeo/nodejs-mobile-react-native (MIT)\nlibc++_shared.so: LLVM-Projekt (Apache 2.0 mit LLVM-Ausnahme), aus com.facebook.fbjni:fbjni:0.7.0 (Apache 2.0)\n' > "$OUT/kern/lizenzen/bibliotheken.txt"
(cd "$OUT/kern" && zip -qr9X "$OUT/assets/kern.zip" .)

# ---------- Bibliotheken ----------
werkzeug() { local d; for d in "$(command -v "$1" || true)" /usr/lib/llvm-*/bin/"$1"; do [ -x "$d" ] && { echo "$d"; return; }; done; echo "Es fehlt: $1" >&2; exit 1; }
STRIP="$(werkzeug llvm-strip)"; extras=(); LIB="$OUT/lib"; mkdir -p "$LIB"
baue_abi() {
  local a="$1" z f o="$LIB/$1"; case "$a" in arm64-v8a) z=aarch64-linux-android24;; armeabi-v7a) z=armv7a-linux-androideabi24;; x86_64) z=x86_64-linux-android24;; esac; mkdir -p "$o"
  tar -xzOf "$TOOLS/node-android-18.20.4-2.tgz" "package/android/libnode/bin/$a/libnode.so" > "$o/libnode.so"; "$STRIP" --strip-unneeded "$o/libnode.so"; unzip -oqj "$TOOLS/fbjni-0.7.0.aar" "jni/$a/libc++_shared.so" -d "$o"
  f=(--target="$z" -Os -fPIC -ffreestanding -fno-builtin -fno-stack-protector -Wall -Wextra -shared -nostdlib -fuse-ld=lld -Wl,-z,max-page-size=16384 -Wl,--build-id=none -Wl,-s)
  clang "${f[@]}" -fvisibility=hidden -Wl,-soname,libkern.so -Wl,-z,defs -Wl,--allow-shlib-undefined -o "$o/libkern.so" "$Z/android/kern/kern.c" "$o/libnode.so"
}
laeufe=(); for a in $ABIS; do baue_abi "$a" & laeufe+=($!); done; for l in "${laeufe[@]}"; do wait "$l"; done
for a in $ABIS; do for b in libnode.so libc++_shared.so libkern.so; do extras+=("lib/$a/$b=$LIB/$a/$b"); done; done

# ---------- App ----------
cp "$Z"/android/assets/* "$Z"/hub/web/fonts/{gabarito-latin-700-normal,instrument-sans-latin-wght-normal}.woff2 "$Z"/hub/web/fonts/*-OFL.txt "$OUT/assets"; cp "$Z/hub/web/icon-192.png" "$OUT/assets/icon.png"
"$TOOLS/aapt2" compile --dir "$Z/android/res" -o "$OUT/res.zip"
"$TOOLS/aapt2" link -o "$OUT/base.apk" -I "$TOOLS/android-framework.jar" --manifest "$Z/android/AndroidManifest.xml" -A "$OUT/assets" --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" --java "$OUT/gen" "$OUT/res.zip"
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 -classpath "$TOOLS/android-all-14.jar" -d "$OUT/classes" $(find "$Z/android/java" "$OUT/gen" -name '*.java')
java -cp "$TOOLS/dx.jar" com.android.dx.command.Main --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"
python3 "$REPO/tools/sign_apk.py" "$OUT/base.apk" "$OUT/classes.dex" "$ZIEL" "$REPO/tools/debug-signing.p12" android "${extras[@]}"
echo "Fertig: $ZIEL ($(du -h "$ZIEL" | cut -f1))"
