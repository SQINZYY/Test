#!/usr/bin/env bash
# Baut zentrale/release/Zentrale-Windows.zip. Braucht: Rust mit Ziel x86_64-pc-windows-gnu, mingw-w64, Node.js 20+, curl, unzip, zip.
set -euo pipefail
Z="$(cd "$(dirname "$0")/.." && pwd)"; REPO="$(cd "$Z/.." && pwd)"; TOOLS="$REPO/.build-tools"; OUT="$REPO/build/zentrale-windows"; ZIEL="$OUT/Zentrale"
NODE=v22.24.0; NODE_SHA=4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366
mkdir -p "$TOOLS"; N="$TOOLS/node-$NODE-win-x64.zip"
[ -s "$N" ] || { curl -sSfL --retry 4 -o "$N.tmp" "https://nodejs.org/dist/$NODE/node-$NODE-win-x64.zip"; mv "$N.tmp" "$N"; }
echo "$NODE_SHA  $N" | sha256sum -c --quiet
(cd "$Z/windows" && CARGO_TARGET_DIR="$REPO/build/zentrale-win" cargo build --release --locked --target x86_64-pc-windows-gnu)
rm -rf "$OUT"; mkdir -p "$ZIEL/node" "$ZIEL/app" "$Z/release"
cp "$REPO/build/zentrale-win/x86_64-pc-windows-gnu/release/Zentrale.exe" "$ZIEL/"
unzip -qj "$N" "node-$NODE-win-x64/node.exe" "node-$NODE-win-x64/LICENSE" -d "$ZIEL/node"
cp -r "$Z"/hub/{start.js,package.json,package-lock.json,lib,plugins,web} "$ZIEL/app/"
(cd "$ZIEL/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent)
# Was im Betrieb niemand braucht: Tests, Beispiele, Karten. Die Lizenzen bleiben.
find "$ZIEL/app/node_modules" \( -name '*.map' -o -name '*.md' -not -iname 'licen*' -o -name '*.d.ts' \) -type f -delete
find "$ZIEL/app/node_modules" -type d \( -name test -o -name tests -o -name example -o -name examples -o -name docs \) -prune -exec rm -rf {} +
cp "$Z/tools/lies-mich.txt" "$ZIEL/Zuerst lesen.txt"; sed -i 's/$/\r/' "$ZIEL/Zuerst lesen.txt"
rm -f "$Z/release/Zentrale-Windows.zip"; (cd "$OUT" && zip -qr9X "$Z/release/Zentrale-Windows.zip" Zentrale)
echo "Fertig: zentrale/release/Zentrale-Windows.zip ($(du -h "$Z/release/Zentrale-Windows.zip" | cut -f1))"
