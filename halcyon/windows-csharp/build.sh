#!/usr/bin/env bash
# Builds halcyon/release/Halcyon-Windows-CSharp.zip (needs the .NET SDK 8+; works on Windows, macOS and Linux).
# On Windows you can also just run: dotnet build -c Release   and start bin\Release\Halcyon.exe
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
HALCYON="$(cd "$DIR/.." && pwd)"
ROOT="$(cd "$HALCYON/.." && pwd)"
STAGE="$ROOT/build/halcyon-csharp/Halcyon"

echo "Tests …"
dotnet run --project "$DIR/tests" | tail -1

echo "Build …"
rm -rf "$DIR/bin" "$DIR/obj"
dotnet build "$DIR/Halcyon.csproj" -c Release -nologo -v quiet

echo "Pack …"
rm -rf "$STAGE" && mkdir -p "$STAGE/runtimes/win-x64/native" "$HALCYON/release"
OUT="$DIR/bin/Release"
cp "$OUT/Halcyon.exe" "$OUT/Halcyon.exe.config" "$OUT/Microsoft.Web.WebView2.Core.dll" "$OUT/WebView2Loader.dll" "$STAGE/"
cp "$OUT/runtimes/win-x64/native/WebView2Loader.dll" "$STAGE/runtimes/win-x64/native/"
rm -f "$HALCYON/release/Halcyon-Windows-CSharp.zip"
(cd "$STAGE/.." && zip -qr -X "$HALCYON/release/Halcyon-Windows-CSharp.zip" Halcyon)
echo "Done: halcyon/release/Halcyon-Windows-CSharp.zip ($(du -h "$HALCYON/release/Halcyon-Windows-CSharp.zip" | cut -f1))"
