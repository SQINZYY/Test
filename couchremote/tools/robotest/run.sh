#!/usr/bin/env bash
# Robolectric-Smoke-Test der Android-Teile: App-Start, Oberfläche aus den Assets, Java-Brücke,
# Lautstärketasten und Medien-Benachrichtigung – gegen einen kleinen Schein-PC im Test.
# Braucht Gradle 8, JDK 21 und Internet (Maven Central, GitHub für androidx.test:monitor).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
"$DIR/../build.sh"
if [ ! -d "$DIR/.android-test/runner/monitor" ]; then
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/android/android-test.git "$DIR/.android-test"
  git -C "$DIR/.android-test" sparse-checkout set runner/monitor
fi
cd "$DIR" && gradle --no-daemon -q test "$@"
