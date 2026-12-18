#!/usr/bin/env bash
# Baut couchremote/release/CouchRemote-PC.exe (Windows 10/11, 64 Bit) – geht auch unter Linux/macOS.
# Benötigt: .NET 8 SDK. Die exe bringt .NET selbst mit; auf dem PC muss nichts installiert werden.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"   # couchremote/
OUT="$(cd "$ROOT/.." && pwd)/build/couchremote-pc"

echo "Tests …"
dotnet test "$ROOT/pc/Tests" -v q --nologo

echo "Windows-Programm …"
rm -rf "$OUT"
dotnet publish "$ROOT/pc/Windows/CouchRemote.PC.csproj" -c Release -o "$OUT" --nologo -v q
mkdir -p "$ROOT/release"
cp "$OUT/CouchRemote-PC.exe" "$ROOT/release/CouchRemote-PC.exe"
echo "Fertig: couchremote/release/CouchRemote-PC.exe ($(du -h "$ROOT/release/CouchRemote-PC.exe" | cut -f1))"
